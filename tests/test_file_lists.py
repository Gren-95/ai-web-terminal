"""The lists of page scripts and browser tests match the files: a missing script is only a 404 in
the page, and node skips a test file that is not there. Run from the repository root:
python3 -m unittest discover -s tests"""
import json
import pathlib
import re
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent


# In the head of the page (inject_script.py), on a page of its own, or fetched when needed (code.js).
NOT_LISTED = {"device-session.js", "socket.js", "idle-page.js", "highlight.js"}


class FileLists(unittest.TestCase):
    def test_should_have_every_page_script_listed_once(self):
        source = (ROOT / "src" / "inject_script.py").read_text()
        listed = re.findall(r'"([\w-]+\.js)"', re.search(r"^SCRIPTS = \[(.*?)\]", source, re.S | re.M).group(1))
        files = {path.name for path in (ROOT / "src" / "web").glob("*.js")}
        self.assertEqual(len(listed), len(set(listed)))
        self.assertEqual(set(listed) - files, set(), "listed, but not there")
        self.assertEqual({name for name in files - set(listed) if name not in NOT_LISTED}, set(), "there, but not listed")

    def test_should_run_every_browser_test(self):
        command = json.loads((ROOT / "tests" / "browser" / "package.json").read_text())["scripts"]["test"]
        files = {path.name for path in (ROOT / "tests" / "browser").glob("*.test.mjs")}
        self.assertEqual(set(re.findall(r"[\w-]+\.test\.mjs", command)), files)


if __name__ == "__main__":
    unittest.main()
