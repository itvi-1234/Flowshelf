#!/usr/bin/env python3
"""Copy workflow files into the guide pages.

A guide shows the full workflow inline and also links the same file for
download. To keep the two the same, the page holds a marker pair:

    <code><!-- include: npm/npm-publish.yml --> ... <!-- /include --></code>

This script replaces everything between the markers with the HTML-escaped
contents of the named file (path relative to the page). Run it after you edit
a workflow file:

    python3 tools/sync-code.py           # rewrite pages
    python3 tools/sync-code.py --check   # exit 1 if a page is out of date
"""
import html
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
MARK = re.compile(r"(<!-- include: (?P<file>[^ ]+) -->)(?P<body>.*?)(<!-- /include -->)", re.S)


def sync(page: pathlib.Path) -> bool:
    text = page.read_text(encoding="utf-8")

    def repl(m: re.Match) -> str:
        src = (page.parent / m.group("file")).resolve()
        if ROOT not in src.parents:
            raise SystemExit(f"{page}: {m.group('file')} is outside the site")
        body = html.escape(src.read_text(encoding="utf-8").rstrip("\n"), quote=False)
        return m.group(1) + body + m.group(4)

    new = MARK.sub(repl, text)
    if new != text:
        if "--check" not in sys.argv:
            page.write_text(new, encoding="utf-8")
        return True
    return False


def main() -> int:
    changed = [p for p in sorted(ROOT.rglob("*.html")) if sync(p)]
    for p in changed:
        print(("out of date: " if "--check" in sys.argv else "updated: ") + str(p.relative_to(ROOT)))
    return 1 if changed and "--check" in sys.argv else 0


if __name__ == "__main__":
    sys.exit(main())
