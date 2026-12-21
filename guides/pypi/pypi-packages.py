#!/usr/bin/env python3
"""Find the Python packages in this repository and look each one up on PyPI.

It reads only public PyPI data, so it needs no token.

  python pypi-packages.py plan --out plan.tsv [--packages dir1,dir2]
  python pypi-packages.py built --dir DIR --name NAME
  python pypi-packages.py card --out card.json

A package is every pyproject.toml that git tracks and that has a [project]
name, except the ones in test, fixture and example folders. To leave a package
out, give it the classifier "Private :: Do Not Upload".

Needs Python 3.11 or later. Put this file at .github/scripts/pypi-packages.py.
"""

from __future__ import annotations

import email.parser
import json
import os
import re
import subprocess
import sys
import tarfile
import time
import tomllib
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path, PurePosixPath

PYPI = "https://pypi.org"
SKIP_FOLDERS = {"test", "tests", "fixtures", "examples", "example", "node_modules"}


def fail(message: str) -> None:
    print(f"::error::{message}", file=sys.stderr)
    sys.exit(1)


def option(name: str, default: str | None = None) -> str | None:
    argv = sys.argv[2:]
    if f"--{name}" in argv:
        index = argv.index(f"--{name}")
        return argv[index + 1] if index + 1 < len(argv) else ""
    return default


REPO = os.environ.get("GITHUB_REPOSITORY") or option("repo", "")
WORKFLOW = os.environ.get("PUBLISH_WORKFLOW") or option("workflow", "pypi-publish.yml")
ENVIRONMENT = os.environ.get("PUBLISH_ENVIRONMENT", option("env", "pypi"))


def normalize(name: str) -> str:
    """The name PyPI uses in its URLs."""
    return re.sub(r"[-_.]+", "-", name).lower()


def find_packages() -> list[dict]:
    """Every package in the repository, sorted by folder."""
    files = subprocess.run(
        ["git", "ls-files", "-z", "--", "pyproject.toml", "**/pyproject.toml"],
        check=True, capture_output=True, text=True,
    ).stdout.split("\0")
    found: dict[str, dict] = {}
    for file in filter(None, files):
        folder = str(PurePosixPath(file).parent)
        if SKIP_FOLDERS & set(folder.split("/")):
            continue
        try:
            project = tomllib.loads(Path(file).read_text(encoding="utf-8")).get("project") or {}
        except tomllib.TOMLDecodeError as error:
            fail(f"{file} is not valid TOML: {error}")
        name = project.get("name")
        if not isinstance(name, str) or not name:
            continue
        if any(str(c).startswith("Private ::") for c in project.get("classifiers", [])):
            continue
        if "version" in project:
            version = str(project["version"])
        elif "version" in project.get("dynamic", []):
            version = "dynamic"  # known only after the build
        else:
            fail(f"{file} has no version. Set [project] version, or list it in [project] dynamic.")
        if normalize(name) in found:
            fail(f"{name} is in both {found[normalize(name)]['dir']} and {folder}.")
        found[normalize(name)] = {"dir": folder, "name": name, "version": version}
    return sorted(found.values(), key=lambda p: p["dir"])


def get(path: str, soft: bool = False, accept: str = "application/json") -> dict | None:
    """A PyPI JSON document, or None when PyPI has no such page. Asks again when PyPI is busy.
    With soft, an error also gives None instead of stopping the run."""
    url = PYPI + path
    request = urllib.request.Request(url, headers={"Accept": accept, "User-Agent": "pypi-packages"})
    for attempt in range(1, 5):
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            if error.code == 404:
                return None
            if error.code not in (429, 500, 502, 503, 504) or attempt == 4:
                if soft:
                    return None
                fail(f"PyPI answered HTTP {error.code} for {url}")
        except (urllib.error.URLError, TimeoutError) as error:
            if attempt == 4:
                if soft:
                    return None
                fail(f"could not reach PyPI for {url}: {error}")
        time.sleep(5 * attempt)
    return None


def quote(*parts: str) -> str:
    return "/".join(urllib.parse.quote(part, safe="") for part in parts)


def empty_project(name: str) -> bool:
    """Whether PyPI has the project with no files yet. A run whose upload failed can leave one:
    PyPI made the project from a pending publisher. It has a simple page, but no JSON page."""
    return get(f"/simple/{quote(name)}/", accept="application/vnd.pypi.simple.v1+json") is not None


def trusted(name: str, project: dict) -> bool:
    """Whether the latest release was uploaded by trusted publishing from this repository and workflow file.

    PyPI shows this only through the attestations of a file. A trusted publisher that was added
    but not used yet, or one used without attestations, looks the same as none.
    The publisher's environment must be empty (any) or the one the publish job uses.
    """
    version = (project.get("info") or {}).get("version")
    for file in project.get("urls") or []:
        path = f"/integrity/{quote(normalize(name), version, file['filename'])}/provenance"
        provenance = version and get(path, soft=True)
        for bundle in (provenance or {}).get("attestation_bundles", []):
            publisher = bundle.get("publisher") or {}
            if (
                publisher.get("kind") == "GitHub"
                and str(publisher.get("repository", "")).lower() == REPO.lower()
                and publisher.get("workflow") == WORKFLOW
                and str(publisher.get("environment") or "").lower() in ("", ENVIRONMENT.lower())
            ):
                return True
    return False


def look_up(package: dict) -> dict:
    """new: the project is not on PyPI. published: this version is on PyPI.
    update: a new version of a project that is on PyPI (also when the version is dynamic)."""
    name, version = normalize(package["name"]), package["version"]
    project = get(f"/pypi/{quote(name)}/json")
    if project is None and empty_project(name):
        return {**package, "status": "update", "trust": "no"}
    if project is None:
        return {**package, "status": "new", "trust": "-"}
    if version != "dynamic" and get(f"/pypi/{quote(name, version)}/json") is not None:
        return {**package, "status": "published", "trust": "-"}
    return {**package, "status": "update", "trust": "yes" if trusted(name, project) else "no"}


def look_up_all(packages: list[dict]) -> list[dict]:
    with ThreadPoolExecutor(max_workers=8) as pool:
        return list(pool.map(look_up, packages))


NOTE = {
    "published": "already on PyPI, skipped",
    "new": "not on PyPI yet: needs a pending publisher on pypi.org",
    "update": "publishes with trusted publishing",
    "not-selected": "not selected",
}


def plan() -> None:
    packages = find_packages()
    if not packages:
        fail("No Python packages found. Each needs a pyproject.toml with a [project] name.")
    wanted = [str(PurePosixPath(d.strip())) for d in (option("packages") or "").split(",") if d.strip()]
    folders = [p["dir"] for p in packages]
    for folder in wanted:
        if folder not in folders:
            fail(f"{folder} is not a package folder. Found: {', '.join(folders)}")
    selected = [p for p in packages if not wanted or p["dir"] in wanted]
    checked = {p["name"]: p for p in look_up_all(selected)}
    rows = [checked.get(p["name"]) or {**p, "status": "not-selected", "trust": "-"} for p in packages]
    with open(option("out"), "w", encoding="utf-8") as out:
        for r in rows:
            out.write("\t".join([r["dir"], r["name"], r["version"], r["status"], r["trust"]]) + "\n")
    summary = ["## PyPI", "", "| Package | Folder | Version | What happens |", "| --- | --- | --- | --- |"]
    for r in rows:
        note = NOTE[r["status"]]
        if r["version"] == "dynamic" and r["status"] != "not-selected":
            note = "version is known after the build; " + note
        if r["status"] == "update" and r["trust"] == "no":
            note += f". ⚠️ If PyPI refuses, add a trusted publisher for {WORKFLOW} in the project's Publishing settings"
            print(f"::warning::{r['name']}: no upload from {WORKFLOW} found on PyPI. If PyPI refuses the upload, "
                  f"add a trusted publisher: {PYPI}/manage/project/{normalize(r['name'])}/settings/publishing/")
        summary.append(f"| {r['name']} | {r['dir']} | {r['version']} | {note} |")
    with open(os.environ.get("GITHUB_STEP_SUMMARY") or "/dev/stdout", "a", encoding="utf-8") as out:
        out.write("\n".join(summary) + "\n")


def metadata(path: Path) -> dict:
    """Name and version from a built wheel or sdist."""
    if path.name.endswith(".whl"):
        with zipfile.ZipFile(path) as archive:
            files = [n for n in archive.namelist() if re.fullmatch(r"[^/]+\.dist-info/METADATA", n)]
            text = archive.read(files[0]).decode() if len(files) == 1 else ""
    else:
        with tarfile.open(path) as archive:
            files = [m for m in archive.getmembers() if re.fullmatch(r"[^/]+/PKG-INFO", m.name)]
            text = archive.extractfile(files[0]).read().decode() if len(files) == 1 else ""
    if not text:
        fail(f"{path.name} has no metadata.")
    message = email.parser.Parser().parsestr(text, headersonly=True)
    return {"name": message["Name"], "version": message["Version"]}


def built() -> None:
    """Check the files built for one package, and print: name, version, status (new, update or published)."""
    files = sorted(p for p in Path(option("dir")).iterdir() if p.name.endswith((".whl", ".tar.gz")))
    if not files:
        fail(f"nothing was built in {option('dir')}.")
    found = {(normalize(m["name"]), m["version"]) for m in map(metadata, files)}
    if len(found) != 1:
        fail(f"the built files disagree on name or version: {sorted(found)}")
    name, version = found.pop()
    if name != normalize(option("name")):
        fail(f"built {name}, but pyproject.toml says {option('name')}.")
    if get(f"/pypi/{quote(name)}/json") is None:
        status = "update" if empty_project(name) else "new"
    elif get(f"/pypi/{quote(name, version)}/json") is not None:
        status = "published"
    else:
        status = "update"
    print(f"{option('name')}\t{version}\t{status}")


def card() -> None:
    """Data for the pull request card: one entry per package, no text.
    pypi-setup-card-comment.yml checks it and writes the card itself."""
    packages = [
        {"name": r["name"], "version": r["version"], "path": r["dir"], "state": r["status"], "trust": r["trust"]}
        for r in look_up_all(find_packages())
    ]
    text = json.dumps({"packages": packages}, indent=2)
    Path(option("out")).write_text(text + "\n", encoding="utf-8")
    print(text)


COMMANDS = {"plan": plan, "built": built, "card": card}
if __name__ == "__main__":
    command = sys.argv[1] if len(sys.argv) > 1 else ""
    if (
        command not in COMMANDS
        or (command in ("plan", "card") and not option("out"))
        or (command == "built" and not (option("dir") and option("name")))
    ):
        fail("usage: pypi-packages.py plan --out FILE [--packages dirs] | built --dir DIR --name NAME"
             " | card --out FILE")
    if command != "built" and not re.fullmatch(r"[\w.-]+/[\w.-]+", REPO or ""):
        fail("set GITHUB_REPOSITORY (owner/repo) or pass --repo.")
    COMMANDS[command]()
