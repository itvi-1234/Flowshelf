#!/usr/bin/env python3
"""Finds the Go modules to release in this repository and the tag each one needs.

  python3 go-modules.py plan --out plan.tsv [--packages dir1,dir2]
  python3 go-modules.py card --base SHA --out card.json

A module releases when its folder has a go.mod and a VERSION file that git
tracks. VERSION holds one version, for example v1.2.0. A module without a
VERSION file is never tagged.

It reads only the git checkout: run it after a checkout with all tags
(fetch-depth: 0). It never asks proxy.golang.org about a version before its
tag exists: the proxy can then take up to 30 minutes to see the tag.

Needs Python 3.9 or later and git. Put this file at .github/scripts/go-modules.py.
"""
import argparse
import json
import os
import posixpath
import re
import subprocess
import sys

# A semantic version with a leading v, as Go tags need. No +build part.
IDENT = r"(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)"
VERSION = re.compile(rf"^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-{IDENT}(?:\.{IDENT})*)?$")
MODULE_LINE = re.compile(r'^\s*module\s+["`]?([^\s"`]+)["`]?\s*(?://.*)?$', re.M)
SUFFIX = re.compile(r"^(.*)/v([0-9]+)$")


def fail(message):
    print(f"::error::{message}")
    sys.exit(1)


def git(*args):
    return subprocess.run(["git", *args], check=True, capture_output=True, text=True).stdout


def find_modules(repo):
    """Every folder with a go.mod and a VERSION file, with its tag and any problem."""
    files = set(filter(None, git("ls-files", "-z", "--", "go.mod", "*/go.mod", "VERSION", "*/VERSION").split("\0")))
    tags = set(git("tag", "--list").split())
    modules, seen = [], {}
    for gomod in sorted(f for f in files if posixpath.basename(f) == "go.mod"):
        folder = posixpath.dirname(gomod) or "."
        version_file = "VERSION" if folder == "." else f"{folder}/VERSION"
        if version_file not in files or "testdata" in folder.split("/") or "vendor" in folder.split("/"):
            continue
        with open(gomod, encoding="utf-8") as f:
            match = MODULE_LINE.search(f.read())
        with open(version_file, encoding="utf-8") as f:
            version = f.read().strip()
        module = match.group(1) if match else ""
        problems, also_in = [], None
        if not module:
            problems.append(("no-module-line", f"{gomod} has no module line."))
        elif module in seen:
            problems.append(("duplicate", f"{module} is also in {seen[module]}."))
            also_in = seen[module]
        seen[module] = folder

        # The tag prefix is the folder, without a /vN folder that matches the module's /vN.
        suffix = SUFFIX.match(module)
        prefix = "" if folder == "." else folder
        if suffix and (prefix == f"v{suffix.group(2)}" or prefix.endswith(f"/v{suffix.group(2)}")):
            prefix = prefix[: -len(f"v{suffix.group(2)}")].rstrip("/")
        tag = f"{prefix}/{version}" if prefix else version

        good = VERSION.match(version)
        if not good:
            problems.append(("bad-version", f"{version_file} must hold one version like v1.2.0, not {version!r}."))
        elif module and not module.startswith("gopkg.in/"):
            major = int(good.group(1))
            has = int(suffix.group(2)) if suffix and int(suffix.group(2)) >= 2 else None
            if major >= 2 and has != major:
                problems.append(("needs-suffix", f"{version} needs a module path that ends in /v{major}. Change the module line in {gomod} and the imports inside the module."))
            elif major < 2 and has:
                problems.append(("no-suffix", f"{version} can't have /v{has} at the end of the module path. Use v{has}.0.0 or later, or drop /v{has}."))
        base = suffix.group(1) if suffix and int(suffix.group(2)) >= 2 else module
        if module and prefix and not base.endswith("/" + prefix):
            problems.append(("folder", f"The module path {module} must end in /{prefix}, the folder it is in."))
        if module and base.lower().startswith("github.com/"):
            want = f"github.com/{repo}" + (f"/{prefix}" if prefix else "")
            if base.lower() != want.lower():
                problems.append(("repo", f"The module path {module} must start with {want}."))

        first = not any(t.startswith(prefix + "/v") if prefix else VERSION.match(t) for t in tags)
        modules.append({"dir": folder, "module": module, "version": version, "tag": tag, "version_file": version_file,
                        "exists": tag in tags, "first": first, "problems": problems, "also_in": also_in})
    return modules


def changed_since_tag(m):
    """True when the module folder differs from what its existing tag points at."""
    path = "" if m["dir"] == "." else m["dir"]
    old = subprocess.run(["git", "rev-parse", f"refs/tags/{m['tag']}^{{commit}}:{path}"], capture_output=True, text=True).stdout
    new = subprocess.run(["git", "rev-parse", f"HEAD:{path}"], capture_output=True, text=True).stdout
    return old.strip() != new.strip()


def plan(args, repo):
    modules = find_modules(repo)
    if not modules:
        fail("No Go modules to release. Add a VERSION file (for example v0.1.0) next to each go.mod to release.")
    wanted = None
    if args.packages.strip():
        wanted = [posixpath.normpath(d.strip()).rstrip("/") or "." for d in args.packages.split(",") if d.strip()]
        for d in wanted:
            if not any(m["dir"] == d for m in modules):
                fail(f"{d} is not a module folder with a VERSION file. Found: {', '.join(m['dir'] for m in modules)}")
    rows, errors = [], []
    summary = ["## Go modules", "", "| Module | Folder | Tag | What happens |", "| --- | --- | --- | --- |"]
    for m in modules:
        if wanted is not None and m["dir"] not in wanted:
            status, note = "not-selected", "not selected"
        elif m["exists"]:
            status, note = "published", "tag exists, skipped"
            if changed_since_tag(m):
                note += ". ⚠️ The module changed since this tag: set a new version in VERSION to release it"
                print(f"::warning::{m['module']}: {m['tag']} exists and the module changed since. Set a new version in {m['version_file']} to release it.")
        else:
            status, note = "new", "tested, then tagged"
            for _, problem in m["problems"]:
                errors.append(f"{m['dir']}: {problem}")
        rows.append("\t".join([m["dir"], m["module"], m["version"], m["tag"], status]))
        summary.append(f"| {m['module']} | {m['dir']} | {m['tag']} | {note} |")
    with open(os.environ.get("GITHUB_STEP_SUMMARY") or "/dev/stdout", "a", encoding="utf-8") as f:
        f.write("\n".join(summary) + "\n")
    for error in errors:
        print(f"::error::{error}")
    if errors:
        sys.exit(1)
    with open(args.out, "w", encoding="utf-8") as f:
        f.write("\n".join(rows) + "\n")


def card(args, repo):
    """Writes the changed modules as JSON data, never as Markdown.

    go-setup-card-comment.yml checks this data and writes the comment itself.
    """
    changed = set(filter(None, git("diff", "--name-only", "-z", f"{args.base}...HEAD").split("\0")))
    rows = []
    for m in find_modules(repo):
        if m["version_file"] not in changed:
            continue
        codes = [code for code, _ in m["problems"]]
        if m["exists"]:
            codes.insert(0, "tag-exists")
        version = m["version"]
        if "bad-version" in codes and not re.fullmatch(r"[0-9A-Za-z.+-]{0,64}", version):
            version = ""
        row = {"dir": m["dir"], "module": m["module"], "version": version,
               "state": "blocked" if codes else ("first" if m["first"] else "ready"), "problems": codes}
        if m["also_in"] is not None:
            row["also_in"] = m["also_in"]
        rows.append(row)
    data = json.dumps({"schema": 1, "modules": rows}, indent=2)
    with open(args.out, "w", encoding="utf-8") as f:
        f.write(data + "\n")
    print(data)


def main():
    parser = argparse.ArgumentParser(description="Find the Go modules to release.")
    parser.add_argument("command", choices=["plan", "card"])
    parser.add_argument("--out", required=True)
    parser.add_argument("--packages", default="")
    parser.add_argument("--base")
    parser.add_argument("--repo", default=os.environ.get("GITHUB_REPOSITORY", ""))
    args = parser.parse_args()
    if not re.fullmatch(r"[\w.-]+/[\w.-]+", args.repo):
        fail("set GITHUB_REPOSITORY (owner/repo) or pass --repo.")
    if args.command == "card" and not args.base:
        fail("card needs --base.")
    try:
        (plan if args.command == "plan" else card)(args, args.repo)
    except subprocess.CalledProcessError as error:
        fail(f"git {' '.join(error.cmd[1:])} failed: {error.stderr.strip()}")


if __name__ == "__main__":
    main()
