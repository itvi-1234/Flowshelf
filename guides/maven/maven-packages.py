#!/usr/bin/env python3
"""Finds the Maven builds in this repository and looks each one up on Maven Central.

It reads only public data from Maven Central, so it needs no token.

  python3 maven-packages.py plan --out plan.tsv [--packages dir1,dir2] [--changed files.txt]
  python3 maven-packages.py card --out card.json [--changed files.txt]

A build is a pom.xml that git tracks and that is not a module of another one.
It is published when its pom.xml, or a parent pom.xml in this repository, has
the release profile. Its modules are published with it. Folders named test,
tests, fixtures, examples, example, src, target and node_modules are left out.

Needs Python 3.11 or later. Put this file at .github/scripts/maven-packages.py.
"""

from __future__ import annotations

import json
import os
import posixpath
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor

CENTRAL = "https://repo1.maven.org/maven2"
SKIP_FOLDERS = {"test", "tests", "fixtures", "examples", "example", "src", "target", "node_modules"}
PROPERTY = re.compile(r"\$\{([^}]+)\}")


def fail(message: str) -> None:
    print(f"::error::{message}", file=sys.stderr)
    sys.exit(1)


def arguments() -> dict[str, str]:
    args, rest = {}, sys.argv[2:]
    for i, arg in enumerate(rest):
        if arg.startswith("--"):
            args[arg[2:]] = rest[i + 1] if i + 1 < len(rest) else ""
    return args


def local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def child(node: ET.Element | None, name: str) -> ET.Element | None:
    if node is None:
        return None
    return next((c for c in node if local(c.tag) == name), None)


def children(node: ET.Element | None, name: str) -> list[ET.Element]:
    return [c for c in node if local(c.tag) == name] if node is not None else []


def text(node: ET.Element | None, *path: str) -> str:
    for name in path:
        node = child(node, name)
    return (node.text or "").strip() if node is not None else ""


def read_pom(file: str) -> dict:
    try:
        root = ET.parse(file).getroot()
    except ET.ParseError as error:
        fail(f"{file} is not valid XML: {error}")
    parent = child(root, "parent")
    profiles = children(child(root, "profiles"), "profile")
    release = any(
        text(p, "id") == "release"
        and any(text(pl, "artifactId") == "central-publishing-maven-plugin" for pl in children(child(child(p, "build"), "plugins"), "plugin"))
        for p in profiles
    )
    developers = children(child(root, "developers"), "developer")
    return {
        "file": file,
        "dir": posixpath.dirname(file) or ".",
        "groupId": text(root, "groupId"),
        "artifactId": text(root, "artifactId"),
        "version": text(root, "version"),
        "packaging": text(root, "packaging") or "jar",
        "parent": None if parent is None else {
            "groupId": text(parent, "groupId"),
            "artifactId": text(parent, "artifactId"),
            "version": text(parent, "version"),
            "relativePath": text(parent, "relativePath") if child(parent, "relativePath") is not None else "../pom.xml",
        },
        "modules": [(m.text or "").strip() for m in children(child(root, "modules"), "module") if (m.text or "").strip()],
        "properties": {local(p.tag): (p.text or "").strip() for section in children(root, "properties") for p in section},
        "release": release,
        "name": text(root, "name"),
        "description": text(root, "description") if child(root, "description") is not None else None,
        "url": text(root, "url") if child(root, "url") is not None else None,
        "license": text(child(child(root, "licenses"), "license"), "name") if child(root, "licenses") is not None else None,
        "developer": any(any((c.text or "").strip() for c in d) for d in developers) if child(root, "developers") is not None else None,
        # Each scm part is inherited on its own.
        "scm url": text(root, "scm", "url") if child(child(root, "scm"), "url") is not None else None,
        "scm connection": text(root, "scm", "connection") if child(child(root, "scm"), "connection") is not None else None,
        "scm developerConnection": (
            text(root, "scm", "developerConnection") if child(child(root, "scm"), "developerConnection") is not None else None
        ),
        # Dependencies, and BOMs it imports. Other dependencyManagement entries only pin versions.
        "dependencies": [
            (text(d, "groupId"), text(d, "artifactId"))
            for section, imports_only in ((root, False), (child(root, "dependencyManagement"), True))
            for d in children(child(section, "dependencies"), "dependency")
            if not imports_only or text(d, "scope") == "import"
        ],
    }


# Inherited from a parent pom (https://maven.apache.org/pom.html#Inheritance). name is not inherited.
INHERITED = ["description", "url", "license", "developer", "scm url", "scm connection", "scm developerConnection"]


class Repo:
    def __init__(self) -> None:
        files = subprocess.run(
            ["git", "ls-files", "-z", "--", "pom.xml", "**/pom.xml"], check=True, capture_output=True, text=True
        ).stdout.split("\0")
        files = [f for f in files if f and not SKIP_FOLDERS & set(posixpath.dirname(f).split("/"))]
        self.poms = {f: read_pom(f) for f in files}
        for pom in self.poms.values():
            pom["parentFile"] = self.find_parent(pom)
        self.effective = {f: self.resolve(f) for f in self.poms}

    def find_parent(self, pom: dict) -> str | None:
        parent = pom["parent"]
        if not parent:
            return None
        rel = posixpath.normpath(posixpath.join(pom["dir"], parent["relativePath"] or "."))
        for candidate in (rel, posixpath.join(rel, "pom.xml")):
            found = self.poms.get(candidate)
            if found and found["artifactId"] == parent["artifactId"]:
                return candidate
        for file, other in self.poms.items():
            if other["artifactId"] == parent["artifactId"] and (other["groupId"] or (other["parent"] or {}).get("groupId")) == parent["groupId"]:
                return file
        return None

    def chain(self, file: str) -> list[dict]:
        seen, out = set(), []
        while file and file not in seen:
            seen.add(file)
            out.append(self.poms[file])
            file = self.poms[file]["parentFile"]
        return out

    def resolve(self, file: str) -> dict:
        chain = self.chain(file)
        pom = chain[0]
        external = bool(chain[-1]["parent"]) and not chain[-1]["parentFile"]
        props: dict[str, str] = {}
        for p in reversed(chain):
            props.update(p["properties"])
        group = pom["groupId"] or (pom["parent"] or {}).get("groupId", "")
        version = pom["version"] or (pom["parent"] or {}).get("version", "")
        props.update({
            "project.groupId": group, "pom.groupId": group, "project.artifactId": pom["artifactId"],
            "project.version": version, "pom.version": version,
            "project.parent.version": (pom["parent"] or {}).get("version", ""),
            "project.parent.groupId": (pom["parent"] or {}).get("groupId", ""),
        })

        def interpolate(value: str) -> str:
            for _ in range(10):
                value = PROPERTY.sub(lambda m: props.get(m.group(1), m.group(0)), value)
            return value

        coordinate = tuple(interpolate(v) for v in (group, pom["artifactId"], version))
        missing = [] if pom["name"] else ["name"]
        for key in INHERITED:
            value = next((p[key] for p in chain if p[key] is not None), None)
            # A parent outside this repository may set it, so only a value that is there and empty counts as missing.
            if (value is None and not external) or value in ("", False):
                missing.append(key)
        return {
            "coordinate": coordinate,
            "packaging": pom["packaging"],
            "missing": missing,
            "release": any(p["release"] for p in chain),
            "dependencies": [tuple(interpolate(x) for x in dep) for dep in pom["dependencies"]],
            "parent": (pom["parent"]["groupId"], pom["parent"]["artifactId"]) if pom["parent"] else None,
        }

    def modules(self, file: str, seen: set[str] | None = None) -> list[str]:
        seen = seen if seen is not None else set()
        if file in seen:
            return []
        seen.add(file)
        out = [file]
        for module in self.poms[file]["modules"]:
            path = posixpath.normpath(posixpath.join(self.poms[file]["dir"], module))
            target = path if path.endswith(".xml") else posixpath.join(path, "pom.xml")
            if target.startswith("./"):
                target = target[2:]
            if target in self.poms:
                out += self.modules(target, seen)
        return out

    def builds(self) -> list[dict]:
        listed = {m for f in self.poms for m in self.modules(f)[1:]}
        found = []
        for file in sorted(self.poms):
            if file in listed or not self.effective[file]["release"]:
                continue
            files = self.modules(file)
            artifacts = [self.effective[f] for f in files]
            for f, art in zip(files, artifacts):
                if any("${" in part or not part for part in art["coordinate"]):
                    fail(f"cannot read the coordinates of {f}: {':'.join(art['coordinate'])}")
            found.append({"dir": self.poms[file]["dir"], "files": files, "artifacts": artifacts})
        return order(found)


def order(builds: list[dict]) -> list[dict]:
    """Builds that others depend on come first."""
    owner = {art["coordinate"][:2]: b["dir"] for b in builds for art in b["artifacts"]}
    by_dir = {b["dir"]: b for b in builds}
    for b in builds:
        needs = set()
        for art in b["artifacts"]:
            for dep in art["dependencies"] + ([art["parent"]] if art["parent"] else []):
                if owner.get(dep) not in (None, b["dir"]):
                    needs.add(owner[dep])
        b["needs"] = sorted(needs)
    out, state = [], {}

    def visit(d: str, path: list[str]) -> None:
        if state.get(d) == "done":
            return
        if state.get(d) == "busy":
            fail("dependency cycle: " + " -> ".join(path + [d]))
        state[d] = "busy"
        for n in by_dir[d]["needs"]:
            visit(n, path + [d])
        state[d] = "done"
        out.append(by_dir[d])

    for d in sorted(by_dir):
        visit(d, [])
    return out


def get(url: str) -> bytes | None:
    """A file from Maven Central, or None when it is not there. Asks again when Central is busy."""
    for attempt in range(1, 5):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "maven-packages"}), timeout=30) as response:
                return response.read()
        except urllib.error.HTTPError as error:
            if error.code == 404:
                return None
            if error.code not in (429, 500, 502, 503, 504) or attempt == 4:
                fail(f"Maven Central answered HTTP {error.code} for {url}")
        except (urllib.error.URLError, TimeoutError) as error:
            if attempt == 4:
                fail(f"could not reach Maven Central for {url}: {error}")
        time.sleep(5 * attempt)
    return None


def look_up(art: dict) -> dict:
    group, artifact, version = art["coordinate"]
    base = f"{CENTRAL}/{group.replace('.', '/')}/{artifact}"
    on_central = get(f"{base}/{version}/{artifact}-{version}.pom") is not None
    new = not on_central and get(f"{base}/maven-metadata.xml") is None
    return {**art, "onCentral": on_central, "new": new}


def look_up_all(builds: list[dict]) -> None:
    arts = [art for b in builds if not b["version"].endswith("-SNAPSHOT") for art in b["artifacts"]]
    with ThreadPoolExecutor(8) as pool:
        found = dict(zip([id(a) for a in arts], pool.map(look_up, arts)))
    for b in builds:
        b["artifacts"] = [found.get(id(a), a) for a in b["artifacts"]]
        if b["version"].endswith("-SNAPSHOT"):
            b["status"] = "snapshot"
        elif all(a["onCentral"] for a in b["artifacts"]):
            b["status"] = "published"
        else:
            b["status"] = "upload"


def label(art: dict) -> str:
    return ":".join(art["coordinate"])


def load() -> list[dict]:
    builds = Repo().builds()
    if not builds:
        fail("No Maven builds found. Add the release profile to the pom.xml of each build you publish.")
    for b in builds:
        b["version"] = b["artifacts"][0]["coordinate"][2]
    look_up_all(builds)
    return builds


def problems(b: dict) -> list[str]:
    out = []
    for f, art in zip(b["files"], b["artifacts"]):
        missing = list(art["missing"])
        if not art["release"]:
            missing.append("the release profile (make the build's pom.xml its parent)")
        if missing:
            out.append(f"{f}: {', '.join(missing)}")
    return out


NOTE = {
    "published": "already on Maven Central, skipped",
    "snapshot": "SNAPSHOT version, skipped",
    "not-selected": "not selected",
    "unchanged": "pom.xml not changed since the last good run, skipped. To upload it, run this workflow by hand",
}


def mark_unchanged(builds: list[dict], args: dict[str, str]) -> None:
    """A merge uploads only the builds whose pom.xml it changes."""
    if not args.get("changed"):
        return
    with open(args["changed"], encoding="utf-8") as f:
        changed = {line.strip() for line in f if line.strip()}
    for b in builds:
        if b["status"] == "upload" and not changed & set(b["files"]):
            b["status"] = "unchanged"


def plan(args: dict[str, str]) -> None:
    builds = load()
    wanted = [posixpath.normpath(d.strip()) for d in args.get("packages", "").split(",") if d.strip()]
    for d in wanted:
        if not any(b["dir"] == d for b in builds):
            fail(f"{d} is not a build folder. Found: {', '.join(b['dir'] for b in builds)}")
    for b in builds:
        if wanted and b["dir"] not in wanted:
            b["status"] = "not-selected"
    mark_unchanged(builds, args)
    by_dir = {b["dir"]: b for b in builds}
    needed: set[str] = set()

    def need(d: str) -> None:
        for n in by_dir[d]["needs"]:
            if n not in needed:
                needed.add(n)
                need(n)

    bad = []
    for b in builds:
        if b["status"] == "upload":
            need(b["dir"])
            bad += problems(b)
    if bad:
        fail("Maven Central needs these in pom.xml: " + "; ".join(bad))
    rows, summary = [], ["## Maven Central", "", "| Build | Folder | Version | What happens |", "| --- | --- | --- | --- |"]
    for b in builds:
        build = "yes" if b["dir"] in needed and b["status"] != "upload" else "no"
        coords = ",".join(label(a) for a in b["artifacts"])
        rows.append("\t".join([b["dir"], b["status"], build, coords]))
        note = "uploads to the Central Portal" if b["status"] == "upload" else NOTE[b["status"]]
        if b["status"] == "upload":
            for n in b["needs"]:
                if by_dir[n]["status"] != "upload" and not all(a.get("onCentral") for a in by_dir[n]["artifacts"]):
                    note += f". ⚠️ Needs {n}, which is not on Maven Central yet"
                    print(f"::warning::{b['dir']} needs {n}, which is not on Maven Central yet. Publish it in the same run.")
        summary.append(f"| {':'.join(b['artifacts'][0]['coordinate'][:2])} | {b['dir']} | {b['version']} | {note} |")
    with open(args["out"], "w", encoding="utf-8") as out:
        out.write("\n".join(rows) + "\n")
    with open(os.environ.get("GITHUB_STEP_SUMMARY") or "/dev/stdout", "a", encoding="utf-8") as out:
        out.write("\n".join(summary) + "\n")


def card(args: dict[str, str]) -> None:
    """Saves the card as data only. maven-setup-card-comment.yml checks it and writes the comment."""
    builds = load()
    mark_unchanged(builds, args)
    items = []
    for state, status in (("upload", "upload"), ("waiting", "unchanged")):
        for b in builds:
            if b["status"] != status:
                continue
            for f, art in zip(b["files"], b["artifacts"]):
                missing = list(art["missing"]) + ([] if art["release"] else ["release profile"])
                group, artifact, version = art["coordinate"]
                central = "present" if art.get("onCentral") else "new" if art.get("new") else "known"
                items.append({
                    "group": group, "artifact": artifact, "version": version, "path": f,
                    "state": state, "central": central, "missing": missing,
                })
    with open(args["out"], "w", encoding="utf-8") as out:
        json.dump({"schema": 1, "items": items}, out, indent=1)
        out.write("\n")
    print(json.dumps(items, indent=1))


def main() -> None:
    command = {"plan": plan, "card": card}.get(sys.argv[1] if len(sys.argv) > 1 else "")
    args = arguments()
    if not command or not args.get("out"):
        fail("usage: maven-packages.py plan --out FILE [--packages dirs] [--changed FILE] | card --out FILE [--changed FILE]")
    command(args)


if __name__ == "__main__":
    main()
