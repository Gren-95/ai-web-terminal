"""Tests for host/notify.py. Run from the repository root: python3 -m unittest discover -s tests"""
import contextlib
import http.server
import importlib.util
import io
import json
import os
import shutil
import sys
import tempfile
import threading
import unittest
import urllib.parse
from unittest import mock

HOST = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "host")
sys.path.insert(0, HOST)
spec = importlib.util.spec_from_file_location("notify", os.path.join(HOST, "notify.py"))
notify = importlib.util.module_from_spec(spec)
spec.loader.exec_module(notify)

PROMPT = {"hook_event_name": "UserPromptSubmit"}
STOP = {"hook_event_name": "Stop"}
QUESTION = {"hook_event_name": "PreToolUse", "tool_name": "AskUserQuestion"}
PERMISSION = {"hook_event_name": "Notification", "notification_type": "permission_prompt"}
TOOL_DONE = {"hook_event_name": "PostToolUse", "tool_name": "Bash"}


class NotifyTest(unittest.TestCase):
    def setUp(self):
        self.work = tempfile.mkdtemp(prefix="claude-web-notify-")
        self.addCleanup(shutil.rmtree, self.work)
        self.status = os.path.join(self.work, "status")
        self.conf = os.path.join(self.work, "start.conf")
        self.keys = os.path.join(self.work, "telegram.env")
        with open(self.keys, "w") as handle:
            handle.write("# keys\nTELEGRAM_TOKEN='12:secret'\nTELEGRAM_CHAT_ID=7\n")
        self.write_conf()

    def write_conf(self, extra=""):
        with open(self.conf, "w") as handle:
            handle.write("SESSION=claude-web\nSTATUS_DIR=%s\nTELEGRAM_FILE=%s\n%s" % (self.status, self.keys, extra))

    def run_events(self, *events, session="claude-web-blog", in_pane=True):
        """Each event as (seconds, event); returns the messages it would send."""
        with mock.patch.object(notify, "CONF_PATH", self.conf), \
                mock.patch.object(notify.statusline, "tmux_session_name", return_value=session), \
                mock.patch.object(notify, "runs_in_pane", return_value=in_pane), \
                mock.patch.object(notify, "send_later") as later:
            for seconds, event in events:
                with mock.patch("sys.stdin", io.StringIO(json.dumps(event))), \
                        mock.patch.object(notify.time, "time", return_value=1000 + seconds):
                    self.assertEqual(notify.main([]), 0)
        return [call[0][0] for call in later.call_args_list]

    def state(self, name="blog"):
        return notify.read_state(notify.state_path(self.status, name)).get("state")

    def test_should_follow_a_turn_from_prompt_to_done(self):
        for events, expected in (([(0, PROMPT)], "working"), ([(1, QUESTION)], "waiting"),
                                 ([(2, TOOL_DONE)], "working"), ([(3, PERMISSION)], "waiting"),
                                 ([(4, TOOL_DONE)], "working"), ([(5, STOP)], "idle"),
                                 ([(6, {"hook_event_name": "SessionEnd"})], None)):
            self.run_events(*events)
            self.assertEqual(self.state(), expected, events)

    def test_should_note_that_there_is_an_answer_to_read(self):
        path = notify.state_path(self.status, "blog")
        self.run_events((0, {"hook_event_name": "SessionStart", "source": "startup"}))
        self.assertFalse(notify.read_state(path)["isDone"])
        self.run_events((1, PROMPT), (5, STOP))
        self.assertTrue(notify.read_state(path)["isDone"])

    def test_should_note_the_pictures_claude_read(self):
        def read(path, **more):
            return dict({"hook_event_name": "PostToolUse", "tool_name": "Read", "cwd": "/srv", "tool_input": {"file_path": path}}, **more)
        self.run_events((0, PROMPT), (1, read("/srv/a.png")), (2, read("b.JPG")), (3, read("/srv/notes.txt")),
                        (4, read("/srv/c.png", agent_id="a1")), (5, read("/srv/a.png")), (6, TOOL_DONE))
        noted = notify.read_state(os.path.join(self.status, "blog.pictures"))["pictures"]
        self.assertEqual(noted, [{"path": "/srv/b.JPG", "read": 1002}, {"path": "/srv/a.png", "read": 1005}])
        self.run_events(*[(10 + i, read("/srv/%d.png" % i)) for i in range(notify.MAX_PICTURES + 5)])
        self.assertEqual(len(notify.read_state(os.path.join(self.status, "blog.pictures"))["pictures"]), notify.MAX_PICTURES)

    def test_should_tell_when_claude_needs_you_or_is_done_after_a_while(self):
        self.assertEqual(self.run_events((0, PROMPT), (5, QUESTION), (6, TOOL_DONE), (7, PERMISSION), (9, TOOL_DONE), (250, STOP)),
                         ["Claude has a question for you in session blog.",
                          "Claude needs your permission in session blog.",
                          "Claude is done in session blog, after 4 min."])

    def test_should_not_tell_about_a_short_turn(self):
        self.assertEqual(self.run_events((0, PROMPT), (59, STOP)), [])
        self.write_conf("NOTIFY_AFTER_SECONDS=10\n")
        self.assertEqual(len(self.run_events((100, PROMPT), (159, STOP))), 1)

    def test_should_tell_once_for_a_question_that_also_asks_permission(self):
        self.assertEqual(len(self.run_events((0, PROMPT), (1, QUESTION), (2, PERMISSION))), 1)

    def test_should_link_to_the_session(self):
        self.write_conf("PAGE_URL=https://claude.example.com/\n")
        self.assertIn("\nhttps://claude.example.com/?arg=blog", self.run_events((0, PERMISSION))[0])
        self.assertTrue(self.run_events((0, PERMISSION), session="claude-web")[0].endswith("\nhttps://claude.example.com/?arg="))

    def test_should_send_nothing_while_switched_off_but_keep_the_state(self):
        os.makedirs(self.status)
        open(os.path.join(self.status, "telegram.off"), "w").close()
        self.assertEqual(self.run_events((0, PROMPT), (1, PERMISSION)), [])
        self.assertEqual(self.state(), "waiting")

    def test_should_leave_out_other_sessions_background_ones_and_subagents(self):
        self.run_events((0, PROMPT), session="mine")
        self.run_events((0, PROMPT), session=None)
        self.run_events((0, PROMPT), in_pane=False)
        self.assertFalse(os.path.exists(self.status))
        self.run_events((0, PROMPT), (1, STOP), (2, dict(TOOL_DONE, agent_id="a1")))
        self.assertEqual(self.state(), "idle")

    def test_should_stay_at_work_while_compacting_and_go_idle_after_an_interrupt(self):
        self.run_events((0, PROMPT), (1, {"hook_event_name": "SessionStart", "source": "compact"}))
        self.assertEqual(self.state(), "working")
        self.assertEqual(self.run_events((90, {"hook_event_name": "Notification", "notification_type": "idle_prompt"})), [])
        self.assertEqual(self.state(), "idle")

    def test_should_ignore_input_that_is_not_an_event(self):
        for raw in ("", "nonsense", "[]"):
            with mock.patch("sys.stdin", io.StringIO(raw)):
                self.assertEqual(notify.main([]), 0)

    def test_should_send_only_when_nobody_was_there_to_see_it(self):
        asked = {"state": "waiting", "since": 1000}
        # The state by then, and when somebody last did something: at 1020, then at each look after.
        for now, inputs, expected in ((asked, [0], 1), ({"state": "working", "since": 1010}, [0], 0),
                                      (asked, [1005], 0), (asked, [990] * 20, 1), (asked, [990, 990, 1050], 0)):
            clock = [1000]

            def wait(seconds, clock=clock):
                clock[0] += seconds

            path = notify.state_path(self.status, "blog")
            notify.write_state(path, now)
            with mock.patch.object(notify.os, "fork", return_value=0), mock.patch.object(notify.os, "setsid"), \
                    mock.patch.object(notify.os, "dup2"), mock.patch.object(notify.os, "_exit"), \
                    mock.patch.object(notify.time, "sleep", wait), mock.patch.object(notify.time, "time", lambda c=clock: c[0]), \
                    mock.patch.object(notify, "last_input", side_effect=inputs), mock.patch.object(notify, "send") as send:
                notify.send_later("text", path, asked, {})
            self.assertEqual(send.call_count, expected, (now, inputs))
            if len(inputs) == 20:
                self.assertGreaterEqual(clock[0], 990 + notify.AWAY_SECONDS)

    def send(self, answer=200):
        got = []

        class Telegram(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                body = self.rfile.read(int(self.headers["Content-Length"])).decode()
                got.append((self.path, dict(urllib.parse.parse_qsl(body))))
                self.send_response(answer)
                self.end_headers()

            def log_message(self, *_):
                pass

        server = http.server.HTTPServer(("127.0.0.1", 0), Telegram)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        errors = io.StringIO()
        with mock.patch.object(notify, "CONF_PATH", self.conf), contextlib.redirect_stderr(errors), \
                mock.patch.object(notify, "API_URL", "http://127.0.0.1:%d" % server.server_port):
            code = notify.main(["send", "Hi & bye"])
        server.shutdown()
        server.server_close()
        return code, got, errors.getvalue()

    def test_should_send_to_telegram(self):
        code, got, _ = self.send()
        self.assertEqual(code, 0)
        self.assertEqual(got[0][0], "/bot12:secret/sendMessage")
        self.assertEqual((got[0][1]["chat_id"], got[0][1]["text"]), ("7", "Hi & bye"))

    def test_should_say_why_nothing_was_sent_without_the_token(self):
        code, _, errors = self.send(answer=401)
        self.assertEqual(code, 1)
        self.assertIn("refused", errors)
        self.assertNotIn("secret", errors)
        os.remove(self.keys)
        code, got, errors = self.send()
        self.assertEqual((code, got), (1, []))
        self.assertIn("TELEGRAM_TOKEN", errors)


if __name__ == "__main__":
    unittest.main()
