"""host/start.sh: listing, ending and renaming sessions only for the upload server. From a browser
tab (ttyd sets TTYD_USER) a link with ?arg=--kill must not end a session. A copy of the script runs
in a temporary folder. The script sets its own PATH, so a tmux it reached would be the real one:
the names used can never exist, so even a broken refusal ends nothing."""
import os
import pathlib
import re
import shutil
import subprocess
import tempfile
import time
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


class Attach(unittest.TestCase):
    """A tab attaches with links passed on, or without them when tmux does not know how."""

    def attach_with(self, knows_links):
        folder = pathlib.Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, folder)
        shutil.copy(SCRIPT, folder / "start.sh")
        (folder / "start.conf").write_text(f"WORKDIR={folder}\nEXTRA_PATH={folder}\n")
        fake = folder / "tmux"
        refusal = "" if knows_links else '[ "$1" = -T ] && exit 1\n'
        fake.write_text(f'#!/bin/sh\n{refusal}echo "$@" >> "{folder}/log"\n')
        fake.chmod(0o755)
        try:
            subprocess.run([str(fake), "try"], timeout=5, check=False)
        except PermissionError:
            self.skipTest("the temporary folder does not let programs run (noexec)")
        env = {"PATH": f"{folder}:/usr/bin:/bin", "HOME": str(folder), "TTYD_USER": "alice"}
        subprocess.run(["sh", str(folder / "start.sh")], env=env, capture_output=True, timeout=10)
        return (folder / "log").read_text().splitlines()[-1]

    def test_should_pass_links_on_when_tmux_can(self):
        self.assertEqual(self.attach_with(True), "-T hyperlinks attach-session -t =claude-web")
        self.assertEqual(self.attach_with(False), "attach-session -t =claude-web")


class WaitForPage(unittest.TestCase):
    """--wait-for-page: a new session starts its agent once the page has told tmux its name."""

    def setUp(self):
        self.dir = pathlib.Path(tempfile.mkdtemp())
        shutil.copy(SCRIPT, self.dir / "start.sh")
        (self.dir / "bin").mkdir()

    def tearDown(self):
        shutil.rmtree(self.dir)

    def seconds_with(self, terminals):
        fake = self.dir / "bin" / "tmux"
        fake.write_text("#!/bin/sh\n" + terminals + "\n")
        fake.chmod(0o755)
        try:
            subprocess.run([str(fake)], capture_output=True, timeout=5)
        except PermissionError:
            self.skipTest("the temporary folder does not let programs run (noexec)")
        # The script sets its own PATH, with EXTRA_PATH first.
        (self.dir / "start.conf").write_text(f"EXTRA_PATH={self.dir / 'bin'}\n")
        started = time.monotonic()
        result = subprocess.run(["sh", str(self.dir / "start.sh"), "--wait-for-page", "claude-web"],
                                env={"PATH": "/usr/bin:/bin"}, capture_output=True, text=True, timeout=20)
        self.assertEqual((result.returncode, result.stdout), (0, ""))
        return time.monotonic() - started

    def test_should_go_on_at_once_when_the_terminal_has_a_name(self):
        self.assertLess(self.seconds_with("echo 'name=kitty(0.40.0)'"), 1)

    def test_should_not_wait_long_for_a_terminal_without_a_name(self):
        taken = self.seconds_with("echo name=")
        self.assertGreater(taken, 1)
        self.assertLess(taken, 6)


class AgentCommands(unittest.TestCase):
    """--agents, --choose and --new: which agents are installed and chosen, and that only a known,
    chosen agent can be started. The fake tmux fails, so nothing is ever started for real."""

    def setUp(self):
        self.dir = pathlib.Path(tempfile.mkdtemp())
        shutil.copy(SCRIPT, self.dir / "start.sh")
        bin_dir = self.dir / "bin"
        bin_dir.mkdir()
        for program in ("codex", "tmux"):
            (bin_dir / program).write_text("#!/bin/sh\nexit 1\n")
            (bin_dir / program).chmod(0o755)
        (self.dir / "start.conf").write_text(f"EXTRA_PATH={bin_dir}\n")

    def tearDown(self):
        shutil.rmtree(self.dir)

    def run_script(self, *args, from_tab=False):
        env = {"PATH": "/usr/bin:/bin", "HOME": str(self.dir)}
        if from_tab:
            env["TTYD_USER"] = "alice"
        return subprocess.run(["sh", str(self.dir / "start.sh"), *args], env=env, capture_output=True,
                              text=True, timeout=10)

    def agents(self):
        rows = [line.split("\t") for line in self.run_script("--agents").stdout.splitlines()]
        return {row[0]: (row[1], row[2]) for row in rows}

    def test_should_list_installed_and_chosen_agents_in_order(self):
        self.assertEqual(self.agents()["codex"], ("1", "0"))
        self.assertEqual(self.agents()["gemini"], ("0", "0"))
        self.assertEqual(self.run_script("--choose", "codex", "gemini").returncode, 0)
        self.assertEqual((self.dir / "agents").read_text(), "codex\ngemini\n")
        listed = self.agents()
        self.assertEqual((listed["codex"][1], listed["gemini"][1], listed["claude"][1]), ("1", "2", "0"))

    def test_should_refuse_unknown_agents_and_tabs(self):
        self.assertEqual(self.run_script("--choose", "claude", "rm").returncode, 1)
        self.assertEqual(self.run_script("--choose").returncode, 1)
        self.assertEqual(self.run_script("--choose", "claude", from_tab=True).returncode, 1)
        self.assertFalse((self.dir / "agents").exists())

    def test_should_not_start_an_agent_that_was_not_chosen(self):
        self.run_script("--choose", "codex")
        result = self.run_script("--new", "zz_never_a_session", "gemini")
        self.assertEqual(result.returncode, 1)
        self.assertIn("not one chosen", result.stdout)
        self.assertEqual(self.run_script("--new", "zz_never_a_session", "$(id)").returncode, 1)
        self.assertEqual(self.run_script("--new", "zz_never_a_session", "").returncode, 1)

    def test_should_list_sessions_with_their_agent_even_when_it_has_none(self):
        fake = self.dir / "bin" / "tmux"
        try:
            subprocess.run([str(fake)], capture_output=True, timeout=5)
        except PermissionError:
            self.skipTest("the temporary folder does not let programs run (noexec)")
        fake.write_text("#!/bin/sh\nprintf 'claude-web\\t1\\t5\\t7\\t/dev/none1\\ta\\t/srv/my dir\\nclaude-web-w\\t0\\t6\\t8\\t/dev/none2\\tacodex\\t/w\\n'\n")
        lines = self.run_script("--list").stdout.splitlines()
        self.assertEqual(lines, ["\t1\t5\t7\t0\t/srv/my dir\t", "w\t0\t6\t8\t0\t/w\tcodex"])

    def test_should_tell_which_claude_scrolls_by_exact_lines(self):
        fake = self.dir / "bin" / "tmux"
        try:
            subprocess.run([str(fake)], capture_output=True, timeout=5)
        except PermissionError:
            self.skipTest("the temporary folder does not let programs run (noexec)")
        folder = self.dir / "project"
        (folder / ".claude").mkdir(parents=True)
        fake.write_text(f"#!/bin/sh\nprintf 'claude-web\\t1\\t5\\t7\\t/dev/none1\\ta\\t{folder}\\n'\n")
        ps = self.dir / "bin" / "ps"

        def runs(age, saved_ago, project, local=None):
            ps.write_text(f"#!/bin/sh\necho 'zsh 900'\necho 'claude {age}'\n")
            ps.chmod(0o755)
            for name, text in (("settings.json", project), ("settings.local.json", local)):
                path = folder / ".claude" / name
                path.unlink(missing_ok=True)
                if text is not None:
                    path.write_text(text)
                    os.utime(path, (time.time() - saved_ago,) * 2)
            return self.run_script("--list").stdout.split("\t")[4]

        even = '{\n  "wheelScrollAccelerationEnabled": false,\n  "hooks": {}\n}'
        self.assertEqual(runs(60, 600, even), "2")
        self.assertEqual(runs(600, 60, even), "1", "started before it was saved")
        self.assertEqual(runs(60, 600, "{}"), "1")
        self.assertEqual(runs(60, 600, even, '{"wheelScrollAccelerationEnabled":true}'), "1", "the closest one counts")
        self.assertEqual(runs(60, 600, None, '{"a":1,"wheelScrollAccelerationEnabled":false}'), "2")

    def test_should_move_and_remove_the_status_files_with_their_session(self):
        fake = self.dir / "bin" / "tmux"
        try:
            subprocess.run([str(fake)], capture_output=True, timeout=5)
        except PermissionError:
            self.skipTest("the temporary folder does not let programs run (noexec)")
        fake.write_text("#!/bin/sh\n[ \"$1\" != has-session ]\n")
        status = self.dir / "status"
        status.mkdir()
        with open(self.dir / "start.conf", "a") as handle:
            handle.write(f"STATUS_DIR={status}\n")
        for name in ("old.json", "old.pictures", "old.state", "other.json"):
            (status / name).write_text("{}")
        self.assertEqual(self.run_script("--rename", "old", "new").returncode, 0)
        self.assertEqual(sorted(path.name for path in status.iterdir()), ["new.json", "new.pictures", "new.state", "other.json"])
        self.assertEqual(self.run_script("--kill", "new").returncode, 0)
        self.assertEqual([path.name for path in status.iterdir()], ["other.json"])

    def test_should_know_the_same_agents_as_the_upload_server(self):
        script = SCRIPT.read_text()
        known = re.search(r'^KNOWN_AGENTS="([^"]*)"', script, re.M).group(1).split()
        server = (SCRIPT.parent.parent / "src" / "upload_server.py").read_text()
        self.assertEqual(known, re.findall(r'\{"id": "([a-z]+)"', server))


if __name__ == "__main__":
    unittest.main()
