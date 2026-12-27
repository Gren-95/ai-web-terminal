"""Tests for host/statusline.py. Run from the repository root: python3 -m unittest discover -s tests"""
import contextlib
import importlib.util
import io
import json
import os
import shutil
import tempfile
import unittest
from unittest import mock

SCRIPT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "host", "statusline.py")
spec = importlib.util.spec_from_file_location("statusline", SCRIPT)
statusline = importlib.util.module_from_spec(spec)
spec.loader.exec_module(statusline)

SAMPLE = {
    "session_id": "abc", "model": {"id": "m", "display_name": "Opus"},
    "context_window": {"context_window_size": 200000, "used_percentage": 41.6, "remaining_percentage": 58.4,
                       "current_usage": {"input_tokens": 200, "output_tokens": 900,
                                         "cache_creation_input_tokens": 3000, "cache_read_input_tokens": 80000}},
    "effort": {"level": "high"},
    "cost": {"total_cost_usd": 1.25, "total_duration_ms": 90000, "total_lines_added": 12, "total_lines_removed": 3},
    "rate_limits": {"five_hour": {"used_percentage": 17.2, "resets_at": 1700003600},
                    "seven_day": {"used_percentage": 5, "resets_at": 1700600000}},
}
SUMMARY = "ctx 42% · 5h 17% · 7d 5%"


class StatuslineTest(unittest.TestCase):
    def setUp(self):
        self.work = tempfile.mkdtemp(prefix="claude-web-statusline-")
        self.addCleanup(shutil.rmtree, self.work)
        self.status_dir = os.path.join(self.work, "status")
        self.conf = os.path.join(self.work, "start.conf")
        self.write_conf("SESSION=claude-web\nSTATUS_DIR='%s'\n" % self.status_dir)

    def write_conf(self, text):
        with open(self.conf, "w") as handle:
            handle.write("WORKDIR=/tmp\nON_ATTACH='echo \"$X\" > /dev/null'\n" + text)

    def run_main(self, data, session="claude-web"):
        """Runs the script's main() as Claude Code would, inside the given tmux session."""
        raw = data if isinstance(data, str) else json.dumps(data)
        output = io.StringIO()
        with mock.patch.object(statusline, "CONF_PATH", self.conf), \
                mock.patch.object(statusline, "tmux_session_name", return_value=session), \
                mock.patch("sys.stdin", io.StringIO(raw)), contextlib.redirect_stdout(output):
            statusline.main()
        return output.getvalue().strip()

    def saved(self, name):
        with open(os.path.join(self.status_dir, name + ".json")) as handle:
            return json.load(handle)

    def saved_files(self):
        return sorted(os.listdir(self.status_dir)) if os.path.isdir(self.status_dir) else []

    def test_should_save_numbers_for_default_session_and_print_summary(self):
        self.assertEqual(self.run_main(SAMPLE), SUMMARY)
        status = self.saved("_default")
        self.assertEqual(status["context"], {"percent": 41.6, "size": 200000, "tokens": 83200})
        self.assertEqual(status["effort"], "high")
        self.assertEqual(status["session"], {"costUsd": 1.25, "durationMs": 90000, "linesAdded": 12, "linesRemoved": 3})
        self.assertEqual(status["usage"]["fiveHour"], {"percent": 17.2, "resetsAt": 1700003600})
        self.assertEqual(status["usage"]["sevenDay"], {"percent": 5, "resetsAt": 1700600000})
        self.assertEqual(status["model"], "Opus")
        self.assertIsInstance(status["updated"], int)
        self.assertEqual(self.saved_files(), ["_default.json", "_usage.json"])

    def test_should_save_named_session_under_its_short_name(self):
        self.run_main(SAMPLE, session="claude-web-blog")
        self.assertEqual(self.saved_files(), ["_usage.json", "blog.json"])

    def test_should_not_save_outside_tmux_or_for_other_sessions(self):
        for session in (None, "someone-else", "claude-web-../../etc", "claude-web-a b", "claude-webby",
                        "claude-web-" + "x" * 33):
            self.assertEqual(self.run_main(SAMPLE, session=session), SUMMARY)
        # Only the account's usage limits, which every page shows: no session's own file.
        self.assertEqual(self.saved_files(), ["_usage.json"])
        self.assertEqual(set(self.saved("_usage")), {"updated", "usage"})

    def test_should_share_usage_limits_from_any_claude_code(self):
        self.run_main(SAMPLE, session=None)
        self.assertEqual(self.saved("_usage")["usage"]["fiveHour"], {"percent": 17.2, "resetsAt": 1700003600})

    def test_should_not_share_usage_when_there_are_no_limits(self):
        self.run_main(dict(SAMPLE, rate_limits=None), session=None)
        self.assertEqual(self.saved_files(), [])

    def test_should_not_save_without_a_status_directory(self):
        self.write_conf("SESSION=claude-web\nSTATUS_DIR=\n")
        self.assertEqual(self.run_main(SAMPLE), SUMMARY)
        self.assertEqual(self.saved_files(), [])

    def test_should_cope_with_missing_numbers_early_in_a_session(self):
        early = {"model": {"display_name": "Opus"},
                 "context_window": {"context_window_size": 200000, "used_percentage": None}}
        self.assertEqual(self.run_main(early), "")
        status = self.saved("_default")
        self.assertIsNone(status["context"]["percent"])
        self.assertEqual(status["usage"], {"fiveHour": None, "sevenDay": None})

    def test_should_not_fail_on_input_that_is_not_the_expected_json(self):
        for raw in ("", "not json", "[1]", '{"context_window": 5, "rate_limits": "x", "model": null}',
                    '{"context_window": {"used_percentage": "many"}, "rate_limits": {"five_hour": {"used_percentage": true}}}'):
            self.assertEqual(self.run_main(raw), "", raw)
            self.assertIsNone(self.saved("_default")["context"]["percent"])

    def test_should_show_output_of_the_next_command_when_one_is_set(self):
        self.write_conf("SESSION=claude-web\nSTATUS_DIR='%s'\nSTATUSLINE_NEXT='tr a-z A-Z | cut -c1-14'\n" % self.status_dir)
        self.assertEqual(self.run_main(SAMPLE), '{"SESSION_ID":')
        self.assertEqual(self.saved("_default")["context"]["percent"], 41.6)

    def test_should_fall_back_to_summary_when_the_next_command_fails(self):
        self.write_conf("SESSION=claude-web\nSTATUS_DIR='%s'\nSTATUSLINE_NEXT='exit 3'\n" % self.status_dir)
        self.assertEqual(self.run_main(SAMPLE), SUMMARY)

    def test_should_keep_file_private_and_leave_no_temporary_file(self):
        self.run_main(SAMPLE)
        mode = os.stat(os.path.join(self.status_dir, "_default.json")).st_mode & 0o777
        self.assertEqual(mode & 0o077, 0)
        self.assertEqual(self.saved_files(), ["_default.json", "_usage.json"])

    def test_should_read_quoted_and_plain_values_from_start_conf(self):
        self.write_conf("SESSION=web\nSTATUS_DIR=\"/a b\"\n# STATUSLINE_NEXT='x'\nnot a setting\n")
        conf = statusline.read_conf(self.conf)
        self.assertEqual((conf["SESSION"], conf["STATUS_DIR"]), ("web", "/a b"))
        self.assertNotIn("STATUSLINE_NEXT", conf)
        self.assertEqual(statusline.read_conf(os.path.join(self.work, "missing.conf")), {})


if __name__ == "__main__":
    unittest.main()
