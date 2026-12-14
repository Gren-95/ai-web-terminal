#!/usr/bin/env python3
"""Build step: add the image-paste script tag to ttyd's own page.

Usage: inject_script.py <ttyd-index.html> <output.html>
"""
import sys

SCRIPT_TAG = '<script src="/_paste/paste.js"></script>'
ANCHOR = "</body>"


def main():
    source, target = sys.argv[1], sys.argv[2]
    with open(source, encoding="utf-8") as handle:
        page = handle.read()
    if page.count(ANCHOR) != 1:
        sys.exit("ttyd page layout changed: expected exactly one </body>")
    with open(target, "w", encoding="utf-8") as handle:
        handle.write(page.replace(ANCHOR, SCRIPT_TAG + ANCHOR))


if __name__ == "__main__":
    main()
