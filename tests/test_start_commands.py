"""host/start.sh: listing, ending and renaming sessions only for the upload server. From a browser
tab (ttyd sets TTYD_USER) a link with ?arg=--kill must not end a session. A copy of the script runs
in a temporary folder. The script sets its own PATH, so a tmux it reached would be the real one:
the names used can never exist, so even a broken refusal ends nothing."""
import os
import pathlib
import shutil
import subprocess
import tempfile
import unittest

SCRIPT = pathlib.Path(__file__).resolve().parent.parent / "host" / "start.sh"


class ManagementCommands(unittest.TestCase):
    def setUp(self):
        self.dir = pathlib.Path(tempfile.mkdtemp())
        shutil.copy(SCRIPT, self.dir / "start.sh")  # without start.conf: no attach alarm
        self.log = self.dir / "tmux.log"
        fake = self.dir / "bin" / "tmux"
        fake.parent.mkdir()
        fake.write_text(f'#!/bin/sh\necho "$@" >> "{self.log}"\nexit 1\n')
        fake.chmod(0o755)

    def tearDown(self):
        shutil.rmtree(self.dir)

    def run_script(self, *args, from_tab):
        env = {"PATH": f"{self.dir / 'bin'}:/usr/bin:/bin", "HOME": str(self.dir)}
        if from_tab:
            env["TTYD_USER"] = "alice"
        return subprocess.run(["sh", str(self.dir / "start.sh"), *args], env=env, capture_output=True, text=True, timeout=10)

    def asked(self):
        return self.log.read_text() if self.log.exists() else ""

    def test_a_tab_cannot_end_a_session(self):
        # The refusal happens before tmux is ever started.
        result = self.run_script("--kill", "zz_never_a_session", from_tab=True)
        self.assertEqual(result.returncode, 1)
        self.assertNotIn("kill-session", self.asked())

    def test_a_tab_cannot_rename_or_list(self):
        result = self.run_script("--rename", "zz_never_a", "zz_never_b", from_tab=True)
        self.assertIn("from the menu", result.stdout)
        self.run_script("--list", from_tab=True)
        self.assertNotIn("rename-session", self.asked())
        self.assertNotIn("list-sessions", self.asked())


if __name__ == "__main__":
    unittest.main()
