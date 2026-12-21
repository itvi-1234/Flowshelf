#!/usr/bin/env python3
"""Finds the crates in this repository and looks each one up on crates.io.

It reads only public crates.io data, so it needs no token.

    python3 crates-packages.py plan --out plan.tsv [--packages dir1,dir2]
    python3 crates-packages.py card --out card.json
    python3 crates-packages.py published NAME VERSION   (exit 0 when on crates.io)

A crate is every package that `cargo metadata` finds from a Cargo.toml that
git tracks, except packages with `publish = false` (or a `publish` list without
crates-io) and the ones in test, fixture, example and vendor folders.

Needs python3 and cargo. Put this file at .github/scripts/crates-packages.py.
"""

import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import PurePosixPath

API = "https://crates.io/api/v1/crates"
SKIP_FOLDERS = {"target", "test", "tests", "fixtures", "examples", "example", "vendor"}

repo = os.environ.get("GITHUB_REPOSITORY", "")
workflow = os.environ.get("PUBLISH_WORKFLOW") or "crates-publish.yml"
environment = os.environ.get("PUBLISH_ENVIRONMENT", "crates-io")


def fail(message):
    print(f"::error::{message}", file=sys.stderr)
    sys.exit(2)


def args():
    out, rest = {}, iter(sys.argv[2:])
    for arg in rest:
        if arg.startswith("--"):
            out[arg[2:]] = next(rest, "")
    return out


def folder(path):
    return PurePosixPath(os.path.relpath(path, ".").replace(os.sep, "/"))


def skipped(path):
    return any(part in SKIP_FOLDERS for part in folder(path).parts)


def publishable(package):
    return package["publish"] is None or "crates-io" in package["publish"]


def find_crates():
    """Every crate in the repository, dependencies before the crates that use them."""
    listed = subprocess.run(
        ["git", "ls-files", "-z", "--", "Cargo.toml", "**/Cargo.toml"], capture_output=True, text=True, check=True
    ).stdout
    manifests = sorted((m for m in listed.split("\0") if m), key=lambda m: (m.count("/"), m))
    seen, found = set(), {}
    for manifest in manifests:
        if os.path.abspath(manifest) in seen or skipped(os.path.dirname(manifest) or "."):
            continue
        run = subprocess.run(
            ["cargo", "metadata", "--no-deps", "--format-version", "1", "--manifest-path", manifest],
            capture_output=True,
            text=True,
        )
        if run.returncode != 0:
            fail(f"cargo metadata failed for {manifest}:\n{run.stderr.strip()}")
        for package in json.loads(run.stdout)["packages"]:
            path = os.path.abspath(package["manifest_path"])
            if path in seen:
                continue
            seen.add(path)
            directory = str(folder(os.path.dirname(path)))
            if skipped(os.path.dirname(path)) or not publishable(package):
                continue
            name = package["name"]
            if name in found:
                fail(f"{name} is in both {found[name]['dir']} and {directory}.")
            hard = {d["name"] for d in package["dependencies"] if d.get("path") and d["kind"] in (None, "build")}
            # A dev-dependency with a version stays in the published crate, so it goes first when it can.
            soft = {d["name"] for d in package["dependencies"] if d.get("path") and d["kind"] == "dev" and d["req"] != "*"}
            found[name] = {
                "dir": directory,
                "name": name,
                "version": package["version"],
                "manifest": str(folder(path)),
                "hard": hard,
                "soft": soft - hard,
            }

    ordered, state = [], {}

    def needs(name, seen=None):
        """The crate and every crate it needs through normal and build dependencies."""
        seen = seen if seen is not None else set()
        if name not in seen:
            seen.add(name)
            for dep in found[name]["hard"] & found.keys():
                needs(dep, seen)
        return seen

    def visit(name, trail):
        if state.get(name) == "done":
            return
        if state.get(name) == "busy":
            fail(f"dependency cycle: {' -> '.join(trail + [name])}")
        state[name] = "busy"
        crate = found[name]
        for dep in sorted(crate["hard"] & found.keys()):
            visit(dep, trail + [name])
        for dep in sorted(crate["soft"] & found.keys()):
            # Only when that makes no cycle.
            if not any(state.get(n) == "busy" for n in needs(dep)):
                visit(dep, trail + [name])
        state[name] = "done"
        ordered.append(crate)

    for name in sorted(found):
        visit(name, [])
    return ordered


_last_request = [0.0]


def get(name):
    """The crate's crates.io record, or None when there is no such crate. Asks again when crates.io is busy."""
    url = f"{API}/{urllib.parse.quote(name, safe='')}"
    agent = f"crates-packages.py (+https://github.com/{repo})"
    for attempt in range(1, 5):
        # crates.io asks API clients for at most 1 request per second.
        time.sleep(max(0.0, _last_request[0] + 1 - time.monotonic()))
        _last_request[0] = time.monotonic()
        try:
            request = urllib.request.Request(url, headers={"User-Agent": agent, "Accept": "application/json"})
            with urllib.request.urlopen(request, timeout=30) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            if error.code == 404:
                return None
            if error.code not in (429, 500, 502, 503, 504) or attempt == 4:
                fail(f"crates.io answered HTTP {error.code} for {url}")
        except (urllib.error.URLError, TimeoutError) as error:
            if attempt == 4:
                fail(f"could not reach crates.io for {url}: {error}")
        time.sleep(5 * attempt)
    return None


def has_version(record, version):
    """crates.io treats versions that differ only in build metadata (+...) as the same version."""
    plain = version.split("+", 1)[0]
    return any(v.get("num", "").split("+", 1)[0] == plain for v in (record or {}).get("versions") or [])


def look_up(crate):
    """published: this version is on crates.io. new: the crate is not on crates.io.
    update: a new version of a crate that is on crates.io."""
    record = get(crate["name"])
    if record is None:
        return {**crate, "status": "new", "trust": "-"}
    taken = (record.get("crate") or {}).get("name", crate["name"])
    if taken != crate["name"]:
        # crates.io finds a crate by name with - and _, and upper and lower case, seen as the same.
        fail(f"{crate['name']}: crates.io already has a crate named {taken}. Pick another name.")
    if has_version(record, crate["version"]):
        return {**crate, "status": "published", "trust": "-"}
    # A version that came from trusted publishing in this repository. crates.io does not show
    # trusted publisher settings, so one added but not used yet looks like none.
    trusted = any(
        (v.get("trustpub_data") or {}).get("provider") == "github"
        and str((v.get("trustpub_data") or {}).get("repository", "")).lower() == repo.lower()
        for v in record.get("versions") or []
    )
    return {**crate, "status": "update", "trust": "yes" if trusted else "no"}


def settings_url(name):
    return f"https://crates.io/crates/{name}/settings"


def trusted_publisher_values():
    """The fields of the crates.io Add form, as (label, value)."""
    owner, name = repo.split("/", 1)
    values = [("Publisher", "GitHub"), ("Repository owner", owner), ("Repository name", name), ("Workflow filename", workflow)]
    if environment:
        values.append(("Environment name", environment))
    return values


NOTE = {
    "published": "already on crates.io, skipped",
    "new": "not on crates.io yet: first release with the CRATES_IO_TOKEN secret",
    "update": "publishes with trusted publishing",
}


def plan():
    opts = args()
    crates = find_crates()
    if not crates:
        fail("No crates found. Each needs a Cargo.toml that git tracks, without publish = false.")
    wanted = [str(PurePosixPath(d.strip().rstrip("/"))) for d in (opts.get("packages") or "").split(",") if d.strip()]
    for directory in wanted:
        if not any(c["dir"] == directory for c in crates):
            fail(f"{directory} is not a crate folder. Found: {', '.join(c['dir'] for c in crates)}")
    rows = [
        look_up(c) if not wanted or c["dir"] in wanted else {**c, "status": "not-selected", "trust": "-"}
        for c in crates
    ]
    with open(opts["out"], "w", encoding="utf-8") as out:
        for r in rows:
            out.write("\t".join([r["dir"], r["name"], r["version"], r["status"], r["trust"], r["manifest"]]) + "\n")
    summary = ["## crates.io", "", "| Crate | Folder | Version | What happens |", "| --- | --- | --- | --- |"]
    for r in rows:
        note = NOTE.get(r["status"], "not selected, skipped")
        if r["status"] == "update" and r["trust"] == "no":
            note += f". ⚠️ If crates.io refuses, add the trusted publisher on {settings_url(r['name'])}"
            print(
                f"::warning::{r['name']}: no trusted publishing from {repo} seen yet. If crates.io refuses, open "
                f"{settings_url(r['name'])}, Trusted Publishing, Add: "
                + ", ".join(f"{label} {value}" for label, value in trusted_publisher_values())
            )
        summary.append(f"| {r['name']} | {r['dir']} | {r['version']} | {note} |")
    with open(os.environ.get("GITHUB_STEP_SUMMARY") or "/dev/stdout", "a", encoding="utf-8") as out:
        out.write("\n".join(summary) + "\n")


def card():
    """Saves only data for the card. The comment workflow checks it and writes the comment."""
    opts = args()
    rows = [look_up(c) for c in find_crates()]
    data = {
        "crates": [
            {"name": r["name"], "version": r["version"], "path": r["dir"], "state": r["status"], "trust": r["trust"]}
            for r in rows
        ]
    }
    with open(opts["out"], "w", encoding="utf-8") as out:
        json.dump(data, out, indent=1)
        out.write("\n")
    for r in rows:
        print(f"{r['name']} {r['version']}: {r['status']}, trust {r['trust']}")


def published():
    if len(sys.argv) != 4:
        fail("usage: crates-packages.py published NAME VERSION")
    # 0: on crates.io. 1: not on crates.io. 2: could not tell.
    sys.exit(0 if has_version(get(sys.argv[2]), sys.argv[3]) else 1)


def main():
    command = {"plan": plan, "card": card, "published": published}.get(sys.argv[1] if len(sys.argv) > 1 else "")
    opts = args()
    if not command or (command is not published and not opts.get("out")):
        fail("usage: crates-packages.py plan --out FILE [--packages dirs] | card --out FILE | published NAME VER")
    if not re.fullmatch(r"[\w.-]+/[\w.-]+", repo):
        fail("set GITHUB_REPOSITORY (owner/repo).")
    try:
        command()
    except Exception as error:  # exit 2, never 1: for `published`, 1 means "not on crates.io"
        fail(f"{type(error).__name__}: {error}")


if __name__ == "__main__":
    main()
