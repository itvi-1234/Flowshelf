#!/usr/bin/env python3
"""Build the data file for the workflow builder from the guide files.

The builder page (builder.html) does not keep its own copy of any workflow.
Its blocks use the files in guides/: the pinned action versions, and for the
npm block the jobs from guides/npm/npm-publish.yml as they are. This script
reads those files and writes assets/builder/blocks-data.js. Run it after you
edit a guide file:

    python3 tools/sync-blocks.py           # rewrite the data file
    python3 tools/sync-blocks.py --check   # exit 1 if the data file is out of date

It stops with an error when a guide file no longer has the shape the builder
expects, so a change in a guide is never dropped without notice.
"""
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
GUIDES = ROOT / "guides"
OUT = ROOT / "assets" / "builder" / "blocks-data.js"

USES = re.compile(r"uses:\s*([\w.-]+/[\w.-]+)@([0-9a-f]{40})\s*#\s*(\S+)")
JOB_KEY = re.compile(r"^  ([A-Za-z_][\w-]*):\s*$")


def fail(msg: str) -> None:
    raise SystemExit(f"sync-blocks: {msg}")


def pinned_actions() -> dict:
    """Every action the guides use, pinned to one commit SHA."""
    found: dict = {}
    for path in sorted(GUIDES.glob("*/*.yml")):
        for m in USES.finditer(path.read_text(encoding="utf-8")):
            repo, sha, tag = m.groups()
            ref = f"{repo}@{sha} # {tag}"
            if found.setdefault(repo, ref) != ref:
                fail(f"{repo} is pinned to two different versions ({found[repo]} and {ref}); use one")
    return found


def block_lines(lines: list, start: int, indent: int) -> list:
    """The lines after lines[start] that are indented more than `indent` (blank lines kept)."""
    out = []
    for line in lines[start + 1:]:
        if line.strip() and len(line) - len(line.lstrip(" ")) <= indent:
            break
        out.append(line)
    while out and not out[-1].strip():
        out.pop()
    return out


def find(lines: list, pattern: str, what: str, after: int = 0) -> int:
    rx = re.compile(pattern)
    for i in range(after, len(lines)):
        if rx.match(lines[i]):
            return i
    fail(f"guides/npm/npm-publish.yml: {what} not found")
    return -1


def npm_block() -> dict:
    src = GUIDES / "npm" / "npm-publish.yml"
    lines = src.read_text(encoding="utf-8").rstrip("\n").split("\n")

    # The comment block under `name:`, without the lines about this file's own name:
    # the builder writes those itself, for the file name the user picks.
    on_at = find(lines, r"^on:\s*$", "the on: block")
    header = [l for l in lines[1:on_at] if l.strip()]
    if not all(l.startswith("#") for l in header):
        fail("guides/npm/npm-publish.yml: expected only comments between name: and on:")
    put = next((i for i, l in enumerate(header) if l.startswith("# Put this file at")), None)
    if put is None or put + 1 >= len(header) or "trusts one workflow file name" not in header[put + 1]:
        fail("guides/npm/npm-publish.yml: the 'Put this file at ... trusts one workflow file name' lines changed")
    header = header[:put] + header[put + 2:]

    # compile.js writes on:, permissions: and concurrency: itself, so the guide must have
    # only the keys and values it knows. Anything else would be dropped without notice.
    top = [m.group(1) for m in (re.match(r"^([A-Za-z_][\w-]*):", l) for l in lines) if m]
    if sorted(top) != sorted(["name", "on", "permissions", "concurrency", "jobs"]):
        fail(f"guides/npm/npm-publish.yml: top-level keys are {top}; the builder knows name, on, permissions, concurrency and jobs")
    on_keys = [m.group(1) for m in (re.match(r"^  ([A-Za-z_][\w-]*):", l) for l in block_lines(lines, on_at, 0)) if m]
    if on_keys != ["push", "workflow_dispatch"]:
        fail(f"guides/npm/npm-publish.yml: on: has {on_keys}; the builder knows push and workflow_dispatch")
    perm = [l for l in block_lines(lines, find(lines, r"^permissions:\s*$", "permissions:"), 0) if l.strip()]
    if perm != ["  contents: read"]:
        fail("guides/npm/npm-publish.yml: top-level permissions changed; compile.js writes 'contents: read'")
    conc = block_lines(lines, find(lines, r"^concurrency:\s*$", "concurrency:"), 0)
    if not any(l.strip() == "cancel-in-progress: false" for l in conc):
        fail("guides/npm/npm-publish.yml: concurrency changed; compile.js writes 'cancel-in-progress: false'")

    push_at = find(lines, r"^  push:\s*$", "on.push", on_at)
    push = block_lines(lines, push_at, 2)
    push_keys = [m.group(1) for m in (re.match(r"^    ([A-Za-z_][\w-]*):", l) for l in push) if m]
    if push_keys != ["branches", "paths"]:
        fail(f"guides/npm/npm-publish.yml: on.push has {push_keys}; the builder knows branches and paths")
    paths_line = next((l for l in push if l.strip().startswith("paths:")), "")
    if not re.fullmatch(r"\s*paths:\s*\[\s*'[^']+'(\s*,\s*'[^']+')*\s*\]\s*", paths_line):
        fail("guides/npm/npm-publish.yml: on.push.paths must stay a one-line list of quoted patterns")
    paths = re.findall(r"'([^']+)'", paths_line)

    disp_at = find(lines, r"^  workflow_dispatch:\s*$", "on.workflow_dispatch", on_at)
    inputs_at = find(lines, r"^    inputs:\s*$", "on.workflow_dispatch.inputs", disp_at)
    inputs = [l[6:] if l.strip() else "" for l in block_lines(lines, inputs_at, 4)]

    jobs_at = find(lines, r"^jobs:\s*$", "the jobs: block")
    jobs, current = [], None
    for line in lines[jobs_at + 1:]:
        m = JOB_KEY.match(line)
        if m:
            current = {"id": m.group(1), "body": []}
            jobs.append(current)
        elif current is not None:
            current["body"].append(line)
        elif line.strip():
            fail("guides/npm/npm-publish.yml: unexpected line before the first job")
    for job in jobs:
        while job["body"] and not job["body"][-1].strip():
            job["body"].pop()
        job["body"] = "\n".join(job["body"])
    if [j["id"] for j in jobs] != ["build", "publish"]:
        fail("guides/npm/npm-publish.yml: expected the jobs build and publish")

    env = re.search(r"^    environment:\s*(\S+)\s*$", jobs[1]["body"], re.M)
    if not env:
        fail("guides/npm/npm-publish.yml: the publish job has no environment")

    # Extra files the npm jobs need, with the path they go to in the user's repository.
    comment_src = (GUIDES / "npm" / "npm-setup-card-comment.yml").read_text(encoding="utf-8")
    wf_line = "PUBLISH_WORKFLOW: npm-publish.yml"
    if comment_src.count(wf_line) != 1:
        fail(f"guides/npm/npm-setup-card-comment.yml: expected one '{wf_line}' line")
    files = [
        {"path": ".github/scripts/npm-packages.mjs", "lang": "js",
         "text": (GUIDES / "npm" / "npm-packages.mjs").read_text(encoding="utf-8")},
        {"path": ".github/workflows/npm-setup-card.yml", "lang": "yaml",
         "text": (GUIDES / "npm" / "npm-setup-card.yml").read_text(encoding="utf-8")},
        {"path": ".github/workflows/npm-setup-card-comment.yml", "lang": "yaml",
         "text": comment_src, "workflowNameLine": wf_line},
    ]

    return {
        "source": "guides/npm/npm-publish.yml",
        "guide": "guides/npm.html",
        "header": header,
        "pushPaths": paths,
        "dispatchInputs": "\n".join(inputs),
        "environment": env.group(1),
        "jobs": jobs,
        "files": files,
    }


def render() -> str:
    data = {"actions": pinned_actions(), "npm": npm_block()}
    for need in ("actions/checkout", "actions/setup-node", "actions/setup-python", "actions/setup-java", "actions/setup-go"):
        if need not in data["actions"]:
            fail(f"no guide uses {need}, so the builder has no pinned version for it")
    body = json.dumps(data, indent=1, ensure_ascii=True)
    return ("// Made by tools/sync-blocks.py from the files in guides/. Do not edit by hand.\n"
            "window.FLOWSHELF_BLOCKS_DATA = " + body + ";\n")


def main() -> int:
    new = render()
    old = OUT.read_text(encoding="utf-8") if OUT.exists() else None
    if new == old:
        return 0
    if "--check" in sys.argv:
        print(f"out of date: {OUT.relative_to(ROOT)}")
        return 1
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(new, encoding="utf-8")
    print(f"updated: {OUT.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
