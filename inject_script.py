#!/usr/bin/env python3
"""Build step: add this project's script tags to ttyd's own page.

Usage: inject_script.py <ttyd-index.html> <output.html>
"""
import sys

SCRIPTS = ["common.js", "upload.js", "idle.js"]
SCRIPT_TAGS = "".join('<script src="/_paste/%s"></script>' % name for name in SCRIPTS)
ANCHOR = "</body>"


def main():
    source, target = sys.argv[1], sys.argv[2]
    with open(source, encoding="utf-8") as handle:
        page = handle.read()
    if page.count(ANCHOR) != 1:
        sys.exit("ttyd page layout changed: expected exactly one </body>")
    with open(target, "w", encoding="utf-8") as handle:
        handle.write(page.replace(ANCHOR, SCRIPT_TAGS + ANCHOR))


if __name__ == "__main__":
    main()
