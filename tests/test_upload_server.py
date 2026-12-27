"""Tests for upload_server.py. Run from the repository root: python3 -m unittest discover -s tests"""
import http.client
import io
import json
import os
import socket
import struct
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.parse
import zipfile
from unittest import mock

WORK_DIR = tempfile.mkdtemp(prefix="claude-web-test-")
UPLOAD_DIR = os.path.join(WORK_DIR, "uploads")
os.mkdir(UPLOAD_DIR, 0o700)
ORIGIN = "https://claude.example.com"
# The server reads its settings from the environment at import. Start from a clean slate,
# so settings of the machine running the tests cannot leak in.
for name in ("UPLOAD_ROOTS", "DOWNLOAD_ROOTS", "AUTH_HEADER", "KEEP_DAYS", "MAX_ZIP_MB"):
    os.environ.pop(name, None)
os.environ.update({
    "UPLOAD_DIR": UPLOAD_DIR,
    "ALLOWED_ORIGIN": ORIGIN,
    "PASTE_SOCKET": os.path.join(WORK_DIR, "paste.sock"),
    "IDLE_MINUTES": "25",
    "START_SCRIPT": "/srv/claude-web/start.sh",
    "AUDIT_LOG": os.path.join(WORK_DIR, "audit.log"),
    "STATUS_DIR": os.path.join(WORK_DIR, "status"),
    "ALLOWED_DEVICES": os.path.join(WORK_DIR, "allowed-devices"),
    "SEEN_DEVICES": os.path.join(WORK_DIR, "seen-devices"),
})
os.mkdir(os.environ["STATUS_DIR"], 0o700)
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "src"))
import upload_server  # noqa: E402  (needs the environment above)

PNG_HEAD = b"\x89PNG\r\n\x1a\n" + b"\x00" * 16
SIGNED_IN = {"Remote-User": "tester", "Origin": ORIGIN}


class UnixConnection(http.client.HTTPConnection):
    def __init__(self, path):
        super().__init__("localhost")
        self.socket_path = path

    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX)
        self.sock.connect(self.socket_path)


class SafeNameTest(unittest.TestCase):
    def test_should_keep_simple_name(self):
        self.assertEqual(upload_server.safe_name("report.csv"), "report.csv")

    def test_should_drop_directories_when_name_has_path_traversal(self):
        self.assertEqual(upload_server.safe_name("../../etc/cron.d/job.sh"), "job.sh")

    def test_should_drop_directories_when_name_uses_backslashes(self):
        self.assertEqual(upload_server.safe_name("C:\\Users\\me\\notes.txt"), "notes.txt")

    def test_should_decode_percent_encoding_before_cleaning(self):
        self.assertEqual(upload_server.safe_name("..%2F..%2Fsecret%20file.txt"), "secret_file.txt")

    def test_should_remove_shell_characters(self):
        cleaned = upload_server.safe_name("$(reboot);`id` && rm -rf x.sh")
        self.assertRegex(cleaned, r"^[A-Za-z0-9._-]+$")
        self.assertTrue(cleaned.endswith("x.sh"))

    def test_should_return_empty_when_name_is_only_unicode(self):
        self.assertEqual(upload_server.safe_name("\u2713\u2713\u2713"), "")

    def test_should_return_empty_when_name_is_empty_or_dots(self):
        self.assertEqual(upload_server.safe_name(""), "")
        self.assertEqual(upload_server.safe_name(".."), "")

    def test_should_not_start_with_dot_or_dash(self):
        self.assertEqual(upload_server.safe_name(".bashrc"), "bashrc")
        self.assertEqual(upload_server.safe_name("-rf"), "rf")

    def test_should_keep_extension_when_name_is_too_long(self):
        cleaned = upload_server.safe_name("a" * 300 + ".tar.gz")
        self.assertLessEqual(len(cleaned), upload_server.MAX_NAME_LENGTH)
        self.assertTrue(cleaned.endswith(".tar.gz"))


class FileNameTest(unittest.TestCase):
    def test_should_use_image_extension_when_client_sends_no_name(self):
        self.assertRegex(upload_server.build_file_name("", PNG_HEAD), r"^paste-\d{8}-\d{6}-[0-9a-f]{8}\.png$")

    def test_should_use_bin_extension_when_content_is_unknown_and_unnamed(self):
        self.assertTrue(upload_server.build_file_name("", b"plain text").endswith(".bin"))

    def test_should_append_cleaned_client_name(self):
        self.assertTrue(upload_server.build_file_name("my notes.txt", b"x").endswith("-my_notes.txt"))

    def test_should_detect_supported_image_types(self):
        self.assertEqual(upload_server.detect_extension(PNG_HEAD), "png")
        self.assertEqual(upload_server.detect_extension(b"\xff\xd8\xff\xe0rest"), "jpg")
        self.assertEqual(upload_server.detect_extension(b"GIF89a....."), "gif")
        self.assertEqual(upload_server.detect_extension(b"RIFF\x00\x00\x00\x00WEBPVP8 "), "webp")
        self.assertIsNone(upload_server.detect_extension(b"<svg>"))


class DownloadPathTest(unittest.TestCase):
    def setUp(self):
        self.inside = os.path.join(UPLOAD_DIR, "inside.txt")
        self.outside = os.path.join(WORK_DIR, "outside.txt")
        for path in (self.inside, self.outside):
            with open(path, "w") as handle:
                handle.write("data")

    def test_should_allow_file_inside_root(self):
        self.assertEqual(upload_server.resolve_download(self.inside), os.path.realpath(self.inside))

    def test_should_refuse_file_outside_root(self):
        self.assertIsNone(upload_server.resolve_download(self.outside))
        self.assertIsNone(upload_server.resolve_download("/etc/passwd"))

    def test_should_refuse_traversal_out_of_root(self):
        self.assertIsNone(upload_server.resolve_download(os.path.join(UPLOAD_DIR, "..", "outside.txt")))

    def test_should_refuse_symlink_pointing_outside_root(self):
        link = os.path.join(UPLOAD_DIR, "link.txt")
        os.symlink(self.outside, link)
        self.addCleanup(os.unlink, link)
        self.assertIsNone(upload_server.resolve_download(link))

    def test_should_refuse_relative_path_directory_and_empty_path(self):
        self.assertIsNone(upload_server.resolve_download("inside.txt"))
        self.assertIsNone(upload_server.resolve_download(UPLOAD_DIR))
        self.assertIsNone(upload_server.resolve_download(""))

    def test_should_refuse_sibling_directory_sharing_the_root_prefix(self):
        sibling = UPLOAD_DIR + "-other"
        os.makedirs(sibling, exist_ok=True)
        path = os.path.join(sibling, "file.txt")
        with open(path, "w") as handle:
            handle.write("data")
        self.assertIsNone(upload_server.resolve_download(path))


class ListDirectoryTest(unittest.TestCase):
    def setUp(self):
        self.root = os.path.realpath(UPLOAD_DIR)
        self.folder = os.path.join(self.root, "browse")
        os.makedirs(os.path.join(self.folder, "Zeta"), exist_ok=True)
        os.makedirs(os.path.join(self.folder, "alpha"), exist_ok=True)
        for name, content in (("b.txt", "12345"), ("A.txt", "1")):
            with open(os.path.join(self.folder, name), "w") as handle:
                handle.write(content)

    def names(self, listing):
        return [entry["name"] for entry in listing["entries"]]

    def test_should_list_download_directories_when_path_is_empty(self):
        listing = upload_server.list_directory("")
        self.assertIsNone(listing["parent"])
        self.assertEqual([entry["path"] for entry in listing["entries"]], upload_server.DOWNLOAD_ROOTS)

    def test_should_list_folders_first_then_files_ignoring_case(self):
        listing = upload_server.list_directory(self.folder)
        self.assertEqual(self.names(listing), ["alpha", "Zeta", "A.txt", "b.txt"])
        self.assertEqual(listing["parent"], self.root)

    def test_should_report_size_for_files(self):
        listing = upload_server.list_directory(self.folder)
        sizes = {entry["name"]: entry.get("size") for entry in listing["entries"]}
        self.assertEqual(sizes["b.txt"], 5)
        self.assertIsNone(sizes["alpha"])

    def test_should_say_whether_folder_accepts_uploads(self):
        self.assertTrue(upload_server.list_directory(self.folder)["canUpload"])
        self.assertFalse(upload_server.list_directory("")["canUpload"])
        with mock.patch.object(upload_server, "UPLOAD_ROOTS", [os.path.join(self.root, "elsewhere")]):
            self.assertFalse(upload_server.list_directory(self.folder)["canUpload"])

    def test_should_point_parent_of_root_at_the_directory_list(self):
        self.assertEqual(upload_server.list_directory(self.root)["parent"], "")

    def test_should_refuse_folder_outside_roots(self):
        self.assertIsNone(upload_server.list_directory("/etc"))
        self.assertIsNone(upload_server.list_directory(WORK_DIR))
        self.assertIsNone(upload_server.list_directory(os.path.join(self.folder, "..", "..", "..")))

    def test_should_refuse_file_and_relative_path(self):
        self.assertIsNone(upload_server.list_directory(os.path.join(self.folder, "b.txt")))
        self.assertIsNone(upload_server.list_directory("browse"))

    def test_should_leave_out_links_that_lead_outside(self):
        outside = os.path.join(WORK_DIR, "outside-dir")
        os.makedirs(outside, exist_ok=True)
        for name, target in (("escape", outside), ("shadow", "/etc/shadow"), ("dangling", "/nonexistent")):
            link = os.path.join(self.folder, name)
            os.symlink(target, link)
            self.addCleanup(os.unlink, link)
        self.assertEqual(self.names(upload_server.list_directory(self.folder)), ["alpha", "Zeta", "A.txt", "b.txt"])

    def test_should_mark_listing_truncated_when_over_limit(self):
        with mock.patch.object(upload_server, "MAX_LISTED_ENTRIES", 2):
            listing = upload_server.list_directory(self.folder)
        self.assertEqual(len(listing["entries"]), 2)
        self.assertTrue(listing["isTruncated"])


class AclTest(unittest.TestCase):
    @staticmethod
    def acl(*entries):
        raw = struct.pack(">II", 0, len(entries))
        for entry in entries:
            raw += struct.pack(">5I", *entry)
        return raw

    def test_should_accept_acl_where_only_owner_reads(self):
        owner_all = (0, 0, 1, 0x1F01FF, 1)
        group_no_read = (0, 0, 1, 0x120080, 2)
        self.assertFalse(upload_server.nfs4_acl_lets_others_read(self.acl(owner_all, group_no_read)))

    def test_should_flag_acl_where_named_user_reads(self):
        owner_all = (0, 0, 1, 0x1F01FF, 1)
        named_user = (0, 0, 0, 0x1F01FF, 3000)
        self.assertTrue(upload_server.nfs4_acl_lets_others_read(self.acl(owner_all, named_user)))

    def test_should_ignore_deny_entries(self):
        deny_everyone = (1, 0, 1, 0x1, 3)
        self.assertFalse(upload_server.nfs4_acl_lets_others_read(self.acl(deny_everyone)))

    def test_should_flag_group_readable_mode(self):
        path = os.path.join(WORK_DIR, "wide.txt")
        with open(path, "w") as handle:
            handle.write("x")
        os.chmod(path, 0o640)
        self.assertTrue(upload_server.others_can_read(path))
        os.chmod(path, 0o600)
        self.assertFalse(upload_server.others_can_read(path))


UNKNOWN = {"state": None, "contextPercent": None, "doneSince": 0, "scrollsEvenly": False}


class SessionListTest(unittest.TestCase):
    def run_with_output(self, output):
        finished = subprocess.CompletedProcess([], 0, stdout=output, stderr="")
        with mock.patch.object(upload_server.subprocess, "run", return_value=finished) as run:
            sessions = upload_server.list_sessions()
        return sessions, run

    def test_should_parse_default_and_named_sessions(self):
        sessions, run = self.run_with_output(
            "\t1\t1700000000\t5\t1\t/srv\tclaude\nblog\t0\t1700000100\t5\t0\t/srv/my\tblog\tcodex\nold\t0\t5\t5\t0\t/x\t\n")
        self.assertEqual(sessions, [
            {"name": "", "attached": 1, "activity": 1700000000, "path": "/srv", "agent": "claude", **UNKNOWN},
            {"name": "blog", "attached": 0, "activity": 1700000100, "path": "/srv/my\tblog", "agent": "codex", **UNKNOWN},
            {"name": "old", "attached": 0, "activity": 5, "path": "/x", "agent": None, **UNKNOWN}])
        self.assertEqual(run.call_args[0][0][-2:], ["/srv/claude-web/start.sh", "--list"])

    def test_should_skip_lines_with_unexpected_names_or_counts(self):
        sessions, _ = self.run_with_output(
            "bad name\t1\t1\t1\t0\t/\n<script>\t0\t1\t1\t0\t/\nok\tmany\t1\t1\t0\t/\nshort\t1\nfine\t2\t5\t5\t0\t/x\n")
        self.assertEqual(sessions, [{"name": "fine", "attached": 2, "activity": 5, "path": "/x", "agent": None, **UNKNOWN}])

    def test_should_tell_what_claude_code_does_in_each_session(self):
        folder = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, folder)
        for name, state in (("_default", "working"), ("still", "working"), ("asks", "waiting"), ("approved", "waiting"), ("gone", "waiting"), ("odd", "<b>")):
            with open(os.path.join(folder, name + ".state"), "w") as handle:
                json.dump({"state": state, "since": 1}, handle)
        for name, is_done in (("done", True), ("fresh", False)):
            with open(os.path.join(folder, name + ".state"), "w") as handle:
                json.dump({"state": "idle", "since": 77, "isDone": is_done}, handle)
        with open(os.path.join(folder, "asks.json"), "w") as handle:
            json.dump({"context": {"percent": 41.6}}, handle)
        now = int(time.time())
        lines = [("", now, 1), ("still", now - 60, 1), ("asks", now - 900, 1), ("approved", now, 1),
                 ("gone", now, 0), ("odd", now, 1), ("done", now - 60, 1), ("fresh", now - 60, 1)]
        with mock.patch.object(upload_server, "STATUS_DIR", folder):
            sessions, _ = self.run_with_output("".join("%s\t0\t1\t%d\t%d\t/x\tclaude\n" % line for line in lines))
        self.assertEqual([(one["state"], one["contextPercent"]) for one in sessions],
                         [("working", None), ("idle", None), ("waiting", 41.6), ("working", None), (None, None), (None, None), ("idle", None), ("idle", None)])
        self.assertEqual([one["doneSince"] for one in sessions][-2:], [77, 0])

    def test_should_take_only_known_agents(self):
        sessions, _ = self.run_with_output("a\t0\t1\t1\t2\t/x\tclaude\nb\t0\t1\t1\t1\t/x\tclaude\n")
        self.assertEqual([one["scrollsEvenly"] for one in sessions], [True, False])
        sessions, _ = self.run_with_output("a\t0\t1\t1\t0\t/x\t$(reboot)\n")
        self.assertEqual(sessions[0]["agent"], None)

    def test_should_return_empty_list_when_no_sessions(self):
        sessions, _ = self.run_with_output("")
        self.assertEqual(sessions, [])


class HttpTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = upload_server.Server(upload_server.SOCKET_PATH, upload_server.Handler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def request(self, method, path, body=None, headers=None):
        connection = UnixConnection(upload_server.SOCKET_PATH)
        connection.request(method, path, body=body, headers=headers or {})
        response = connection.getresponse()
        data = response.read()
        connection.close()
        return response, data

    def upload(self, body, headers):
        response, data = self.request("POST", "/_paste/upload", body=body, headers=headers)
        return response.status, json.loads(data)

    def test_should_save_file_and_return_path_when_request_is_valid(self):
        status, result = self.upload(b"hello", dict(SIGNED_IN, **{"X-File-Name": "note.txt"}))
        self.assertEqual(status, 200)
        self.assertTrue(result["success"])
        self.assertEqual(os.path.dirname(result["path"]), UPLOAD_DIR)
        self.assertTrue(result["path"].endswith("-note.txt"))
        with open(result["path"], "rb") as handle:
            self.assertEqual(handle.read(), b"hello")
        self.assertEqual(os.stat(result["path"]).st_mode & 0o777, 0o600)

    def test_should_keep_file_inside_upload_dir_when_name_is_hostile(self):
        status, result = self.upload(b"x", dict(SIGNED_IN, **{"X-File-Name": "..%2F..%2F$(reboot).sh"}))
        self.assertEqual(status, 200)
        self.assertEqual(os.path.dirname(result["path"]), UPLOAD_DIR)
        self.assertRegex(os.path.basename(result["path"]), r"^[A-Za-z0-9._-]+$")

    def test_should_save_into_chosen_folder_under_cleaned_name(self):
        folder = os.path.join(UPLOAD_DIR, "target")
        os.makedirs(folder, exist_ok=True)
        headers = dict(SIGNED_IN, **{"X-File-Name": "my%20report.csv", "X-Target-Dir": folder})
        status, result = self.upload(b"a,b", headers)
        self.assertEqual(status, 200)
        self.assertEqual(result["path"], os.path.join(os.path.realpath(folder), "my_report.csv"))
        status, result = self.upload(b"again", headers)
        self.assertEqual(status, 409)
        self.assertEqual(result["error"]["code"], "exists")
        with open(os.path.join(folder, "my_report.csv"), "rb") as handle:
            self.assertEqual(handle.read(), b"a,b")

    def test_should_refuse_target_folder_outside_upload_roots(self):
        for folder in ("/etc", WORK_DIR, os.path.join(UPLOAD_DIR, "..", ".."), "relative", ""):
            headers = dict(SIGNED_IN, **{"X-File-Name": "x.txt", "X-Target-Dir": folder})
            status, result = self.upload(b"x", headers)
            self.assertEqual(status, 404, folder)
        self.assertFalse(os.path.exists("/etc/x.txt"))
        self.assertFalse(os.path.exists(os.path.join(WORK_DIR, "x.txt")))

    def test_should_refuse_target_folder_reached_through_link_leading_outside(self):
        outside = os.path.join(WORK_DIR, "outside-upload")
        os.makedirs(outside, exist_ok=True)
        link = os.path.join(UPLOAD_DIR, "link-out")
        os.symlink(outside, link)
        self.addCleanup(os.unlink, link)
        status, _ = self.upload(b"x", dict(SIGNED_IN, **{"X-File-Name": "x.txt", "X-Target-Dir": link}))
        self.assertEqual(status, 404)
        self.assertEqual(os.listdir(outside), [])

    def test_should_refuse_upload_into_folder_without_usable_name(self):
        folder = os.path.join(UPLOAD_DIR, "target")
        os.makedirs(folder, exist_ok=True)
        status, result = self.upload(b"x", dict(SIGNED_IN, **{"X-File-Name": "%E2%9C%93", "X-Target-Dir": folder}))
        self.assertEqual(status, 400)
        self.assertEqual(result["error"]["code"], "bad_name")

    def test_should_refuse_upload_without_login_header(self):
        status, result = self.upload(b"hello", {"Origin": ORIGIN})
        self.assertEqual(status, 401)
        self.assertEqual(result["error"]["code"], "unauthorized")

    def test_should_refuse_upload_from_other_origin(self):
        status, result = self.upload(b"hello", {"Remote-User": "tester", "Origin": "https://evil.example"})
        self.assertEqual(status, 403)
        self.assertEqual(result["error"]["code"], "bad_origin")

    def test_should_refuse_upload_without_origin(self):
        status, _ = self.upload(b"hello", {"Remote-User": "tester"})
        self.assertEqual(status, 403)

    def test_should_refuse_empty_upload(self):
        status, result = self.upload(b"", SIGNED_IN)
        self.assertEqual(status, 413)
        self.assertEqual(result["error"]["code"], "too_large")

    def test_should_refuse_upload_over_size_limit(self):
        with mock.patch.object(upload_server, "MAX_BYTES", 10):
            status, result = self.upload(b"x" * 11, SIGNED_IN)
        self.assertEqual(status, 413)
        self.assertEqual(result["error"]["code"], "too_large")

    def test_should_accept_upload_at_size_limit(self):
        with mock.patch.object(upload_server, "MAX_BYTES", 10):
            status, _ = self.upload(b"x" * 10, SIGNED_IN)
        self.assertEqual(status, 200)

    def test_should_remove_old_uploads_after_new_upload(self):
        old = os.path.join(UPLOAD_DIR, "paste-old.txt")
        unrelated = os.path.join(UPLOAD_DIR, "keep-me.txt")
        long_ago = time.time() - upload_server.KEEP_SECONDS - 60
        for path in (old, unrelated):
            with open(path, "w") as handle:
                handle.write("x")
            os.utime(path, (long_ago, long_ago))
        self.upload(b"new", SIGNED_IN)
        self.assertFalse(os.path.exists(old))
        self.assertTrue(os.path.exists(unrelated))

    def test_should_switch_telegram_messages_off_and_on(self):
        def switch(body, headers=SIGNED_IN):
            response, _ = self.request("POST", "/_paste/telegram", json.dumps(body).encode(), headers)
            _, data = self.request("GET", "/_paste/config.json", headers={"Remote-User": "tester"})
            config = json.loads(data)
            return response.status, config["hasTelegram"], config["isTelegramOn"]

        self.assertEqual(switch({"isOn": False}), (400, False, False))
        with mock.patch.object(upload_server, "TELEGRAM_FILE", "/on/the/host"):
            self.assertEqual(switch({"isOn": False}), (200, True, False))
            self.assertTrue(os.path.exists(os.path.join(upload_server.STATUS_DIR, "telegram.off")))
            self.assertEqual(switch({"isOn": "yes"}), (400, True, False))
            self.assertEqual(switch({"isOn": True}, {"Remote-User": "tester", "Origin": "https://evil.example"}), (403, True, False))
            self.assertEqual(switch({"isOn": True}), (200, True, True))

    def view(self, name, content, **headers):
        path = os.path.join(upload_server.UPLOAD_DIR, name)
        with open(path, "wb") as handle:
            handle.write(content)
        self.addCleanup(upload_server.remove_quietly, path)
        method = headers.pop("method", "GET")
        return self.request(method, "/_paste/view?path=" + urllib.parse.quote(path), headers=dict({"Remote-User": "tester"}, **headers))

    def test_should_show_only_harmless_kinds_of_files(self):
        for name, content, expected in (
                ("a.PNG", b"x", "image/png"), ("a.mp4", b"x", "video/mp4"), ("a.pdf", b"x", "application/pdf"),
                ("a.html", b"<script>1</script>", "text/plain; charset=utf-8"), ("a.svg", b"<svg/>", "text/plain; charset=utf-8"),
                ("notes", "\u00f5".encode() * 5000, "text/plain; charset=utf-8"), ("odd", b"x" + "\u00f5".encode() * 5000, "text/plain; charset=utf-8"),
                ("a.bin", b"a\0b", "application/octet-stream"), ("latin", b"\xff\xfe x", "application/octet-stream")):
            response, data = self.view(name, content)
            self.assertEqual((response.status, response.getheader("Content-Type"), data), (200, expected, content), name)
            self.assertEqual(response.getheader("X-Content-Type-Options"), "nosniff")

    def test_should_send_parts_of_a_file(self):
        for wanted, status, expected in (("bytes=2-4", 206, b"234"), ("bytes=7-", 206, b"789"), ("bytes=-2", 206, b"89"),
                                         ("bytes=5-99", 206, b"56789"), ("bytes=10-", 416, b""), ("bytes=4-2", 200, b"0123456789"),
                                         ("bytes=0-1,3-4", 200, b"0123456789"), ("lines=1-2", 200, b"0123456789")):
            response, data = self.view("ten.bin", b"0123456789", Range=wanted)
            self.assertEqual((response.status, data), (status, expected), wanted)
        response, _ = self.view("ten.bin", b"0123456789", Range="bytes=2-4")
        self.assertEqual(response.getheader("Content-Range"), "bytes 2-4/10")
        response, data = self.view("empty.txt", b"", Range="bytes=0-9")
        self.assertEqual((response.status, response.getheader("Content-Range")), (416, "bytes */0"))
        response, data = self.view("ten.bin", b"0123456789", method="HEAD")
        self.assertEqual((response.status, response.getheader("Content-Length"), data), (200, "10", b""))

    def test_should_tell_files_and_folders_from_what_is_not_there(self):
        self.view("there.txt", b"x")
        folder = upload_server.UPLOAD_DIR
        for path, expected in ((folder + "/there.txt", "file"), (folder, "dir"), (folder + "/none.png", None),
                               ("/etc/passwd", None), (folder + "/../../etc/passwd", None), ("there.txt", None), ("/a\0b", None)):
            response, data = self.request("GET", "/_paste/kind.json?path=" + urllib.parse.quote(path), headers={"Remote-User": "tester"})
            self.assertEqual((response.status, json.loads(data)["kind"]), (200, expected), path)
        self.assertEqual(self.request("GET", "/_paste/kind.json?path=" + folder)[0].status, 401)

    def test_should_not_show_files_outside_or_to_strangers(self):
        self.assertEqual(self.request("GET", "/_paste/view?path=/etc/passwd", headers={"Remote-User": "tester"})[0].status, 404)
        self.assertEqual(self.request("GET", "/_paste/view?path=/etc/passwd")[0].status, 401)
        _, data = self.request("GET", "/_paste/config.json")
        self.assertEqual(json.loads(data)["fileRoots"], [])

    def test_should_return_page_config(self):
        response, data = self.request("GET", "/_paste/config.json", headers={"Remote-User": "tester"})
        self.assertEqual(response.status, 200)
        config = json.loads(data)
        self.assertEqual(config["idleMinutes"], 25)
        self.assertTrue(config["hasStatus"])
        self.assertTrue(config["hasSessions"])
        self.assertEqual(config["user"], "tester")
        self.assertRegex(config["version"], r"^\d+\.\d+\.\d+$")
        self.assertIn("ttydVersion", config)

    def test_should_report_empty_user_in_config_without_login_header(self):
        _, data = self.request("GET", "/_paste/config.json")
        self.assertEqual(json.loads(data)["user"], "")

    def test_should_serve_known_static_file(self):
        response, data = self.request("GET", "/_paste/common.js")
        self.assertEqual(response.status, 200)
        self.assertIn("javascript", response.getheader("Content-Type"))
        self.assertIn(b"claudeWeb", data)

    def test_should_refuse_static_paths_outside_web_dir(self):
        for path in ("/_paste/../upload_server.py", "/_paste/..%2Fupload_server.py",
                     "/_paste/sub/common.js", "/_paste/.hidden.js", "/_paste/nope.js", "/other"):
            response, _ = self.request("GET", path)
            self.assertEqual(response.status, 404, path)

    def test_should_download_allowed_file_as_attachment(self):
        path = os.path.join(UPLOAD_DIR, "export.csv")
        with open(path, "w") as handle:
            handle.write("a,b\n")
        response, data = self.request("GET", "/_paste/get?path=" + path, headers={"Remote-User": "tester"})
        self.assertEqual(response.status, 200)
        self.assertEqual(data, b"a,b\n")
        self.assertEqual(response.getheader("Content-Disposition"), 'attachment; filename="export.csv"')
        self.assertEqual(response.getheader("Cache-Control"), "no-store")

    def test_should_refuse_download_without_login_header(self):
        response, _ = self.request("GET", "/_paste/get?path=" + os.path.join(UPLOAD_DIR, "export.csv"))
        self.assertEqual(response.status, 401)

    def test_should_refuse_download_outside_roots(self):
        response, _ = self.request("GET", "/_paste/get?path=/etc/passwd", headers={"Remote-User": "tester"})
        self.assertEqual(response.status, 404)

    def test_should_answer_head_for_download_without_body(self):
        path = os.path.join(UPLOAD_DIR, "head.txt")
        with open(path, "w") as handle:
            handle.write("12345")
        response, data = self.request("HEAD", "/_paste/get?path=" + path, headers={"Remote-User": "tester"})
        self.assertEqual(response.status, 200)
        self.assertEqual(response.getheader("Content-Length"), "5")
        self.assertEqual(data, b"")

    def test_should_list_folder_when_signed_in(self):
        response, data = self.request("GET", "/_paste/list.json?path=", headers={"Remote-User": "tester"})
        self.assertEqual(response.status, 200)
        result = json.loads(data)
        self.assertTrue(result["success"])
        self.assertEqual(result["entries"][0]["path"], os.path.realpath(UPLOAD_DIR))

    def test_should_refuse_listing_without_login_header(self):
        response, _ = self.request("GET", "/_paste/list.json?path=")
        self.assertEqual(response.status, 401)

    def test_should_refuse_listing_outside_roots(self):
        response, data = self.request("GET", "/_paste/list.json?path=/etc", headers={"Remote-User": "tester"})
        self.assertEqual(response.status, 404)
        self.assertFalse(json.loads(data)["success"])

    def make_tree(self):
        tree = os.path.join(UPLOAD_DIR, "tree")
        os.makedirs(os.path.join(tree, "sub"), exist_ok=True)
        for name, content in (("a.txt", "alpha"), (os.path.join("sub", "b.txt"), "beta")):
            with open(os.path.join(tree, name), "w") as handle:
                handle.write(content)
        return tree

    def test_should_download_folder_as_zip_without_links(self):
        tree = self.make_tree()
        outside = os.path.join(WORK_DIR, "zip-outside")
        os.makedirs(outside, exist_ok=True)
        with open(os.path.join(outside, "secret.txt"), "w") as handle:
            handle.write("secret")
        for name, target in (("link-file", os.path.join(outside, "secret.txt")), ("link-dir", outside)):
            link = os.path.join(tree, name)
            if not os.path.islink(link):
                os.symlink(target, link)
        response, data = self.request("GET", "/_paste/zip?path=" + tree, headers={"Remote-User": "tester"})
        self.assertEqual(response.status, 200)
        self.assertEqual(response.getheader("Content-Disposition"), 'attachment; filename="tree.zip"')
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            self.assertEqual(sorted(archive.namelist()), ["tree/a.txt", "tree/sub/b.txt"])
            self.assertEqual(archive.read("tree/sub/b.txt"), b"beta")

    def test_should_refuse_zip_without_login_header_or_outside_roots(self):
        tree = self.make_tree()
        response, _ = self.request("GET", "/_paste/zip?path=" + tree)
        self.assertEqual(response.status, 401)
        for path in ("/etc", WORK_DIR, os.path.join(tree, "a.txt"), ""):
            response, _ = self.request("GET", "/_paste/zip?path=" + path, headers={"Remote-User": "tester"})
            self.assertEqual(response.status, 404, path)

    def test_should_refuse_zip_over_size_or_count_limit(self):
        tree = self.make_tree()
        for limit in ("MAX_ZIP_BYTES", "MAX_ZIP_FILES"):
            with mock.patch.object(upload_server, limit, 1):
                response, data = self.request("HEAD", "/_paste/zip?path=" + tree, headers={"Remote-User": "tester"})
            self.assertEqual(response.status, 413, limit)
    def post_json(self, path, body, headers=None):
        payload = json.dumps(body).encode() if not isinstance(body, bytes) else body
        response, data = self.request("POST", path, body=payload, headers=SIGNED_IN if headers is None else headers)
        return response.status, json.loads(data)

    def test_should_end_and_rename_sessions_through_start_script(self):
        finished = subprocess.CompletedProcess([], 0, stdout="", stderr="")
        with mock.patch.object(upload_server.subprocess, "run", return_value=finished) as run:
            status, result = self.post_json("/_paste/sessions/end", {"name": "blog"})
            self.assertEqual((status, result), (200, {"success": True}))
            self.assertEqual(run.call_args[0][0][-2:], ["--kill", "blog"])
            status, _ = self.post_json("/_paste/sessions/end", {"name": ""})
            self.assertEqual(status, 200)
            status, _ = self.post_json("/_paste/sessions/rename", {"name": "blog", "newName": "notes_2"})
            self.assertEqual(status, 200)
            self.assertEqual(run.call_args[0][0][-3:], ["--rename", "blog", "notes_2"])

    def test_should_refuse_session_changes_with_bad_names_without_running_anything(self):
        with mock.patch.object(upload_server.subprocess, "run") as run:
            for path, body in (("/_paste/sessions/end", {"name": "a;reboot"}),
                               ("/_paste/sessions/end", {"name": "$(id)"}),
                               ("/_paste/sessions/end", {"name": "x" * 33}),
                               ("/_paste/sessions/end", {"name": ["blog"]}),
                               ("/_paste/sessions/end", {}),
                               ("/_paste/sessions/rename", {"name": "", "newName": "x"}),
                               ("/_paste/sessions/rename", {"name": "blog", "newName": ""}),
                               ("/_paste/sessions/rename", {"name": "blog", "newName": "new name"}),
                               ("/_paste/sessions/rename", {"name": "blog"})):
                status, result = self.post_json(path, body)
                self.assertEqual((status, result["error"]["code"]), (400, "bad_name"), body)
            for raw in (b"not json", b"[1]", b"x" * 2000):
                status, result = self.post_json("/_paste/sessions/end", raw)
                self.assertEqual((status, result["error"]["code"]), (400, "bad_request"))
            run.assert_not_called()

    def test_should_refuse_session_changes_without_login_or_from_other_origin(self):
        with mock.patch.object(upload_server.subprocess, "run") as run:
            status, _ = self.post_json("/_paste/sessions/end", {"name": "blog"}, headers={"Origin": ORIGIN})
            self.assertEqual(status, 401)
            status, _ = self.post_json("/_paste/sessions/end", {"name": "blog"},
                                       headers={"Remote-User": "tester", "Origin": "https://evil.example"})
            self.assertEqual(status, 403)
            run.assert_not_called()

    def test_should_list_agents_with_install_state_and_order(self):
        output = "claude\t1\t2\ncodex\t1\t1\ngemini\t0\t0\nnope\t1\t3\n"
        finished = subprocess.CompletedProcess([], 0, stdout=output, stderr="")
        with mock.patch.object(upload_server.subprocess, "run", return_value=finished) as run:
            response, data = self.request("GET", "/_paste/agents.json", headers={"Remote-User": "tester"})
        result = json.loads(data)
        self.assertEqual(response.status, 200)
        self.assertEqual(run.call_args[0][0][-1], "--agents")
        self.assertTrue(result["isSetUp"])
        by_id = {agent["id"]: agent for agent in result["agents"]}
        self.assertEqual([agent["id"] for agent in result["agents"]], upload_server.AGENT_IDS)
        self.assertEqual((by_id["codex"]["place"], by_id["claude"]["place"], by_id["gemini"]["place"]), (1, 2, 0))
        self.assertEqual((by_id["gemini"]["installed"], by_id["claude"]["usage"]), (False, "/usage"))
        response, _ = self.request("GET", "/_paste/agents.json")
        self.assertEqual(response.status, 401)

    def test_should_report_not_set_up_when_nothing_is_chosen(self):
        finished = subprocess.CompletedProcess([], 0, stdout="claude\t1\t0\n", stderr="")
        with mock.patch.object(upload_server.subprocess, "run", return_value=finished):
            _, data = self.request("GET", "/_paste/agents.json", headers={"Remote-User": "tester"})
        self.assertFalse(json.loads(data)["isSetUp"])

    def test_should_save_chosen_agents_in_order_and_refuse_others(self):
        finished = subprocess.CompletedProcess([], 0, stdout="", stderr="")
        with mock.patch.object(upload_server.subprocess, "run", return_value=finished) as run:
            status, _ = self.post_json("/_paste/agents", {"chosen": ["codex", "claude"]})
            self.assertEqual(status, 200)
            self.assertIn(["--choose", "codex", "claude"], [call[0][0][-3:] for call in run.call_args_list])
        with mock.patch.object(upload_server.subprocess, "run") as run:
            for body in ({"chosen": []}, {"chosen": ["claude", "claude"]}, {"chosen": ["$(id)"]},
                         {"chosen": "claude"}, {"chosen": ["--list"]}, {}):
                status, result = self.post_json("/_paste/agents", body)
                self.assertEqual((status, result["error"]["code"]), (400, "bad_agents"), body)
            status, _ = self.post_json("/_paste/agents", {"chosen": ["claude"]}, headers={"Origin": ORIGIN})
            self.assertEqual(status, 401)
            run.assert_not_called()

    def test_should_start_a_session_with_a_known_agent_only(self):
        finished = subprocess.CompletedProcess([], 0, stdout="", stderr="")
        with mock.patch.object(upload_server.subprocess, "run", return_value=finished) as run:
            status, result = self.post_json("/_paste/sessions/new", {"name": "work", "agent": "gemini"})
            self.assertEqual((status, result), (200, {"success": True}))
            self.assertEqual(run.call_args[0][0][-3:], ["--new", "work", "gemini"])
        with mock.patch.object(upload_server.subprocess, "run") as run:
            for body, code in (({"name": "work", "agent": "sh"}, "bad_agent"),
                               ({"name": "work", "agent": None}, "bad_agent"),
                               ({"name": "", "agent": "claude"}, "bad_name"),
                               ({"name": "a b", "agent": "claude"}, "bad_name")):
                status, result = self.post_json("/_paste/sessions/new", body)
                self.assertEqual((status, result["error"]["code"]), (400, code), body)
            run.assert_not_called()
        failure = subprocess.CalledProcessError(1, ["start.sh"])
        with mock.patch.object(upload_server.subprocess, "run", side_effect=failure):
            status, result = self.post_json("/_paste/sessions/new", {"name": "taken", "agent": "claude"})
        self.assertEqual((status, result["error"]["code"]), (409, "session_failed"))

    def test_should_report_conflict_when_start_script_fails(self):
        failure = subprocess.CalledProcessError(1, ["start.sh"])
        with mock.patch.object(upload_server.subprocess, "run", side_effect=failure):
            status, result = self.post_json("/_paste/sessions/rename", {"name": "blog", "newName": "taken"})
        self.assertEqual((status, result["error"]["code"]), (409, "session_failed"))

    def audit_lines(self):
        with open(upload_server.AUDIT_LOG) as handle:
            return [json.loads(line) for line in handle]

    def test_should_record_upload_download_and_refusals_in_audit_log(self):
        open(upload_server.AUDIT_LOG, "w").close()
        _, result = self.upload(b"hello", dict(SIGNED_IN, **{"X-File-Name": "audit.txt"}))
        self.request("GET", "/_paste/get?path=" + result["path"], headers={"Remote-User": "tester"})
        self.request("HEAD", "/_paste/get?path=" + result["path"], headers={"Remote-User": "tester"})
        self.request("GET", "/_paste/get?path=/etc/shadow", headers={"Remote-User": "tester"})
        self.upload(b"x", {"Remote-User": "tester", "Origin": "https://evil.example"})
        lines = self.audit_lines()
        self.assertEqual([line["action"] for line in lines], ["upload", "download", "denied", "denied"])
        self.assertEqual(lines[0]["user"], "tester")
        self.assertEqual(lines[0]["path"], result["path"])
        self.assertEqual(lines[0]["size"], 5)
        self.assertEqual(lines[2]["path"], "/etc/shadow")
        self.assertEqual(lines[3]["origin"], "https://evil.example")
        self.assertRegex(lines[0]["time"], r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$")
        self.assertEqual(os.stat(upload_server.AUDIT_LOG).st_mode & 0o777, 0o600)

    def test_should_keep_hostile_text_inside_one_audit_line(self):
        open(upload_server.AUDIT_LOG, "w").close()
        hostile = '/etc/x","action":"upload"}\n{"user":"root'
        upload_server.write_audit('eve"\n{"action":"forged"}', "denied", what="download", path=hostile)
        with open(upload_server.AUDIT_LOG) as handle:
            raw = handle.read()
        self.assertEqual(raw.count("\n"), 1)
        entry = json.loads(raw)
        self.assertEqual(entry["action"], "denied")
        self.assertEqual(entry["path"], hostile)

    def test_should_rotate_audit_log_when_it_grows_too_large(self):
        with open(upload_server.AUDIT_LOG, "w") as handle:
            handle.write("x" * 50)
        with mock.patch.object(upload_server, "AUDIT_MAX_BYTES", 10):
            upload_server.write_audit("tester", "upload", path="/a")
        self.assertEqual(len(self.audit_lines()), 1)
        self.assertTrue(os.path.exists(upload_server.AUDIT_LOG + ".1"))

    def test_should_record_session_changes_in_audit_log(self):
        open(upload_server.AUDIT_LOG, "w").close()
        finished = subprocess.CompletedProcess([], 0, stdout="", stderr="")
        with mock.patch.object(upload_server.subprocess, "run", return_value=finished):
            self.post_json("/_paste/sessions/rename", {"name": "blog", "newName": "notes"})
            self.post_json("/_paste/sessions/end", {"name": "notes"})
        lines = self.audit_lines()
        self.assertEqual([(line["action"], line["session"]) for line in lines],
                         [("session_rename", "blog"), ("session_end", "notes")])
        self.assertEqual(lines[0]["newName"], "notes")

    def write_status(self, name, content):
        path = os.path.join(upload_server.STATUS_DIR, name + ".json")
        with open(path, "w") as handle:
            handle.write(content if isinstance(content, str) else json.dumps(content))
        self.addCleanup(lambda: os.path.exists(path) and os.unlink(path))

    def get_status(self, query="", headers=None):
        response, data = self.request("GET", "/_paste/status.json" + query,
                                      headers={"Remote-User": "tester"} if headers is None else headers)
        return response.status, json.loads(data)

    def test_should_return_saved_status_for_default_and_named_session(self):
        full = {"updated": 1700000000, "model": "Opus", "effort": "high",
                "context": {"percent": 41.5, "size": 200000, "tokens": 83000},
                "session": {"costUsd": 1.5, "durationMs": 60000, "linesAdded": 4, "linesRemoved": "many"},
                "usage": {"fiveHour": {"percent": 17, "resetsAt": 1700003600}, "sevenDay": None}}
        self.write_status("_default", full)
        self.write_status("blog", dict(full, context={"percent": 80}))
        status, result = self.get_status()
        self.assertEqual(status, 200)
        self.assertEqual(result["status"], {
            "updated": 1700000000, "usageUpdated": 1700000000, "model": "Opus", "effort": "high",
            "context": {"percent": 41.5, "size": 200000, "tokens": 83000},
            "session": {"costUsd": 1.5, "durationMs": 60000, "linesAdded": 4, "linesRemoved": None},
            "usage": {"fiveHour": {"percent": 17, "resetsAt": 1700003600}, "sevenDay": None}})
        _, result = self.get_status("?session=blog")
        self.assertEqual(result["status"]["context"]["percent"], 80)

    def test_should_list_the_pictures_a_session_has_seen(self):
        folder = upload_server.UPLOAD_DIR
        png = b"\x89PNG\r\n\x1a\n" + struct.pack(">I4sII", 13, b"IHDR", 640, 480) + bytes(5)
        jpeg = b"\xff\xd8\xff\xe0\x00\x04ab\xff\xc2\x00\x0b\x08" + struct.pack(">HH", 300, 200) + bytes(6)
        made = {"seen.png": png, "photo.jpg": jpeg, "changed.png": png, "paste-1-x.gif": b"GIF89a" + struct.pack("<HH", 9, 8),
                "paste-2-x.txt": b"text", "unseen.png": png, "broken.jpg": b"\xff\xd8\xff"}
        for name, content in made.items():
            path = os.path.join(folder, name)
            with open(path, "wb") as handle:
                handle.write(content)
            os.utime(path, (1000, 5000 if name == "changed.png" else 1000))
            self.addCleanup(os.unlink, path)
        noted = [{"path": os.path.join(folder, name), "read": 2000 + i} for i, name in
                 enumerate(["broken.jpg", "seen.png", "changed.png", "photo.jpg", "gone.png"])]
        with open(os.path.join(upload_server.STATUS_DIR, "blog.pictures"), "w") as handle:
            json.dump({"pictures": noted + [{"path": "/etc/hostname.png", "read": 3000}, {"path": 5}, None]}, handle)
        self.addCleanup(os.unlink, os.path.join(upload_server.STATUS_DIR, "blog.pictures"))

        def get(query, headers):
            response, data = self.request("GET", "/_paste/pictures.json" + query, headers=headers)
            return response.status, json.loads(data)
        status, result = get("?session=blog", {"Remote-User": "tester"})
        self.assertEqual(status, 200)
        self.assertEqual([(os.path.basename(one["path"]), one["width"], one["height"]) for one in result["pictures"]
                          if one["path"] in [os.path.join(folder, name) for name in made]],
                         [("photo.jpg", 200, 300), ("seen.png", 640, 480), ("broken.jpg", None, None), ("paste-1-x.gif", 9, 8)])
        self.assertEqual(get("?session=blog", {})[0], 401)
        self.assertEqual(get("?session=../x", {"Remote-User": "tester"})[0], 400)

    def test_should_return_no_status_when_nothing_is_saved(self):
        status, result = self.get_status("?session=nothing_here")
        self.assertEqual((status, result), (200, {"success": True, "status": None}))

    def test_should_drop_values_that_are_not_sane_numbers(self):
        self.write_status("_default", {"updated": "soon", "model": ["x"], "context": {"percent": 250},
                                       "usage": {"fiveHour": {"percent": "<b>9</b>"},
                                                 "sevenDay": {"percent": 5, "resetsAt": -1}}})
        _, result = self.get_status()
        self.assertEqual(result["status"], {
            "updated": None, "usageUpdated": None, "model": None, "effort": None,
            "context": {"percent": None, "size": None, "tokens": None},
            "session": {"costUsd": None, "durationMs": None, "linesAdded": None, "linesRemoved": None},
            "usage": {"fiveHour": None, "sevenDay": {"percent": 5, "resetsAt": None}}})

    def test_should_take_the_newest_usage_limits_of_any_session(self):
        self.write_status("_default", {"updated": 1700000000, "context": {"percent": 30},
                                       "usage": {"fiveHour": {"percent": 10, "resetsAt": 1700003600}}})
        self.write_status("_usage", {"updated": 1700000500, "usage": {"fiveHour": {"percent": 25, "resetsAt": 1700003600}}})
        _, result = self.get_status()
        self.assertEqual((result["status"]["usage"]["fiveHour"]["percent"], result["status"]["usageUpdated"]), (25, 1700000500))
        self.assertEqual((result["status"]["context"]["percent"], result["status"]["updated"]), (30, 1700000000))
        # Older shared numbers do not replace the session's own.
        self.write_status("_usage", {"updated": 1690000000, "usage": {"fiveHour": {"percent": 99}}})
        _, result = self.get_status()
        self.assertEqual(result["status"]["usage"]["fiveHour"]["percent"], 10)

    def test_should_show_shared_usage_for_a_session_with_no_numbers_of_its_own(self):
        self.write_status("_usage", {"updated": 1700000500, "usage": {"sevenDay": {"percent": 3, "resetsAt": None}}})
        _, result = self.get_status("?session=nothing_here")
        self.assertEqual((result["status"]["context"]["percent"], result["status"]["usage"]["sevenDay"]["percent"]), (None, 3))

    def test_should_return_no_status_for_unreadable_file(self):
        for content in ("not json", "[1, 2]", ""):
            self.write_status("_default", content)
            _, result = self.get_status()
            self.assertIsNone(result["status"], content)

    def test_should_refuse_status_without_login_or_with_bad_session_name(self):
        status, _ = self.get_status(headers={})
        self.assertEqual(status, 401)
        for name in ("../audit", "a/b", "x" * 33, "a.b"):
            status, result = self.get_status("?session=" + urllib.parse.quote(name, safe=""))
            self.assertEqual((status, result["error"]["code"]), (400, "bad_name"), name)

    def test_should_report_error_when_session_list_fails(self):
        with mock.patch.object(upload_server.subprocess, "run", side_effect=OSError("no nsenter")):
            response, data = self.request("GET", "/_paste/sessions.json", headers=SIGNED_IN)
        self.assertEqual(response.status, 500)
        self.assertEqual(json.loads(data)["error"]["code"], "list_failed")

    def test_should_refuse_the_session_list_without_login(self):
        response, data = self.request("GET", "/_paste/sessions.json")
        self.assertEqual(response.status, 401)

    def test_should_leave_no_half_file_when_writing_fails(self):
        before = set(os.listdir(UPLOAD_DIR))
        with mock.patch.object(upload_server.os, "fchmod", side_effect=OSError("disk full")):
            status, result = self.upload(b"hello", dict(SIGNED_IN, **{"X-File-Name": "half.txt"}))
        self.assertEqual((status, result["error"]["code"]), (500, "not_saved"))
        self.assertEqual(set(os.listdir(UPLOAD_DIR)), before)

    def test_should_not_tell_the_python_version(self):
        response, _ = self.request("GET", "/_paste/config.json", headers=SIGNED_IN)
        self.assertNotIn("Python", response.getheader("Server", ""))


class AllowedDevices(unittest.TestCase):
    """The Devices tab: the list of allowed devices, and the devices seen lately."""

    @classmethod
    def setUpClass(cls):
        if os.path.exists(upload_server.SOCKET_PATH):
            os.unlink(upload_server.SOCKET_PATH)  # left by the class before
        cls.server = upload_server.Server(upload_server.SOCKET_PATH, upload_server.Handler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        os.unlink(upload_server.SOCKET_PATH)  # for the class after

    def setUp(self):
        with open(upload_server.ALLOWED_DEVICES, "w") as handle:
            handle.write("# my devices\nAA:BB:CC:DD:EE:FF  laptop\n")
        os.chmod(upload_server.ALLOWED_DEVICES, 0o644)
        with open(upload_server.SEEN_DEVICES, "w") as handle:
            for entry, where in (("phone-7", "Tailscale"), ("aa:bb:cc:dd:ee:ff", "home"), ("phone-7", "again"), ("bad entry", "x")):
                handle.write(json.dumps({"time": "2026-12-21T10:00:00Z", "entry": entry, "where": where}) + "\n")
            handle.write("not json\n")

    def call(self, method, path, body=None, headers=SIGNED_IN):
        connection = UnixConnection(upload_server.SOCKET_PATH)
        connection.request(method, path, body=None if body is None else json.dumps(body), headers=dict(headers, **{"Content-Type": "application/json"}))
        response = connection.getresponse()
        data = response.read()
        connection.close()
        return response.status, json.loads(data) if data else None

    def test_should_list_allowed_and_seen_devices_newest_first_each_once(self):
        status, state = self.call("GET", "/_paste/devices.json")
        self.assertEqual(status, 200)
        self.assertEqual(state["allowed"], [{"entry": "aa:bb:cc:dd:ee:ff", "note": "laptop"}])
        self.assertEqual([(s["entry"], s["where"], s["allowed"]) for s in state["seen"]],
                         [("phone-7", "again", False), ("aa:bb:cc:dd:ee:ff", "home", True)])

    def test_should_add_and_remove_keeping_comments_and_the_mode(self):
        status, state = self.call("POST", "/_paste/devices", {"action": "add", "entry": "Phone-7", "note": "my phone\nwith\ttabs"})
        self.assertEqual(status, 200)
        self.assertIn({"entry": "phone-7", "note": "my phone with tabs"}, state["allowed"])
        status, state = self.call("POST", "/_paste/devices", {"action": "remove", "entry": "aa:bb:cc:dd:ee:ff"})
        self.assertEqual([a["entry"] for a in state["allowed"]], ["phone-7"])
        with open(upload_server.ALLOWED_DEVICES) as handle:
            self.assertEqual(handle.read(), "# my devices\nphone-7   my phone with tabs\n")
        self.assertEqual(os.stat(upload_server.ALLOWED_DEVICES).st_mode & 0o777, 0o644)

    def test_should_refuse_bad_entries_strangers_and_other_sites(self):
        for entry in ("", "two words", "a;rm -rf /", "x" * 65, "-leading"):
            status, _ = self.call("POST", "/_paste/devices", {"action": "add", "entry": entry})
            self.assertEqual(status, 400, entry)
        self.assertEqual(self.call("POST", "/_paste/devices", {"action": "add", "entry": "ok"}, {"Origin": ORIGIN})[0], 401)
        self.assertEqual(self.call("POST", "/_paste/devices", {"action": "add", "entry": "ok"}, {"Remote-User": "x", "Origin": "https://evil.example"})[0], 403)
        self.assertEqual(self.call("GET", "/_paste/devices.json", headers={})[0], 401)
        with open(upload_server.ALLOWED_DEVICES) as handle:
            self.assertNotIn("ok", handle.read().split())

    def test_should_read_the_paths_from_start_conf_next_to_the_start_script(self):
        folder = tempfile.mkdtemp()
        with open(os.path.join(folder, "start.conf"), "w") as handle:
            handle.write("# settings\nALLOWED_DEVICES='/srv/x/allowed'\nSEEN_DEVICES=/srv/x/seen\n")
        with mock.patch.object(upload_server, "START_SCRIPT", os.path.join(folder, "start.sh")):
            self.assertEqual(upload_server.start_conf_value("ALLOWED_DEVICES"), "/srv/x/allowed")
            self.assertEqual(upload_server.start_conf_value("SEEN_DEVICES"), "/srv/x/seen")
            self.assertEqual(upload_server.start_conf_value("NOTHING"), "")


if __name__ == "__main__":
    unittest.main()
