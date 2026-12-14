#!/usr/bin/env python3
"""File upload endpoint for the claude-web terminal page.

Listens on a unix socket that only Caddy can reach. The page posts a pasted, dropped
or picked file here; the file is saved under UPLOAD_DIR and its path is returned, which the page
then types into the terminal for Claude Code to pick up.
"""
import json
import os
import re
import secrets
import socketserver
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler

SOCKET_PATH = os.environ.get("PASTE_SOCKET", "/sock/paste.sock")
UPLOAD_DIR = os.environ["UPLOAD_DIR"]
ALLOWED_ORIGIN = os.environ["ALLOWED_ORIGIN"]
WEB_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "web")
IDLE_MINUTES = int(os.environ.get("IDLE_MINUTES", "0"))
URL_PREFIX = "/_paste/"
WEB_FILE_NAME = re.compile(r"^[a-z0-9][a-z0-9.-]*$")
CONTENT_TYPES = {
    ".js": "text/javascript; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json",
    ".webmanifest": "application/manifest+json",
    ".png": "image/png",
    ".svg": "image/svg+xml",
}
MAX_BYTES = 500 * 1024 * 1024
MAX_NAME_LENGTH = 80
UNSAFE_NAME_CHARS = re.compile(r"[^A-Za-z0-9._-]+")
KEEP_SECONDS = 7 * 24 * 3600
READ_CHUNK = 1024 * 1024


def detect_extension(head):
    """Return the file extension for a supported image, judged by its content."""
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if head.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if head[:6] in (b"GIF87a", b"GIF89a"):
        return "gif"
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return "webp"
    return None


def safe_name(raw_name):
    """Reduce a client file name to letters, digits, dot, dash and underscore.

    The saved path is typed into a root terminal, so nothing else may get through.
    """
    name = os.path.basename(urllib.parse.unquote(raw_name).replace("\\", "/"))
    name = UNSAFE_NAME_CHARS.sub("_", name).strip("._-")
    return name[-MAX_NAME_LENGTH:].lstrip("._-")


def build_file_name(raw_name, head):
    stamp = "%s-%s" % (time.strftime("%Y%m%d-%H%M%S"), secrets.token_hex(4))
    name = safe_name(raw_name)
    image_extension = detect_extension(head)
    if not name:
        return "paste-%s.%s" % (stamp, image_extension or "bin")
    return "paste-%s-%s" % (stamp, name)


def prune_old_uploads():
    cutoff = time.time() - KEEP_SECONDS
    for entry in os.scandir(UPLOAD_DIR):
        if entry.is_file() and entry.name.startswith("paste-") and entry.stat().st_mtime < cutoff:
            os.unlink(entry.path)


def page_config():
    """Settings the browser scripts read at start."""
    return {"idleMinutes": IDLE_MINUTES}


class Handler(BaseHTTPRequestHandler):
    server_version = "claude-web-paste"

    def address_string(self):
        return "caddy"

    def send_json(self, status, payload):
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def send_failure(self, status, code, message):
        self.close_connection = True
        self.send_json(status, {"success": False, "error": {"message": message, "code": code}})

    def send_web_file(self, name):
        extension = os.path.splitext(name)[1]
        path = os.path.join(WEB_DIR, name)
        is_known = WEB_FILE_NAME.match(name) and extension in CONTENT_TYPES and os.path.isfile(path)
        if not is_known:
            self.send_failure(404, "not_found", "Not found.")
            return
        with open(path, "rb") as handle:
            body = handle.read()
        self.send_response(200)
        self.send_header("Content-Type", CONTENT_TYPES[extension])
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        route = urllib.parse.urlsplit(self.path).path
        if not route.startswith(URL_PREFIX):
            self.send_failure(404, "not_found", "Not found.")
            return
        name = route[len(URL_PREFIX):]
        if name == "config.json":
            self.send_json(200, page_config())
            return
        self.send_web_file(name)

    def do_POST(self):
        if self.path != "/_paste/upload":
            self.send_failure(404, "not_found", "Not found.")
            return
        if not self.headers.get("Remote-User"):
            self.send_failure(401, "unauthorized", "Sign in again, then retry.")
            return
        if self.headers.get("Origin") != ALLOWED_ORIGIN:
            self.send_failure(403, "bad_origin", "Upload refused.")
            return
        try:
            length = int(self.headers.get("Content-Length", ""))
        except ValueError:
            self.send_failure(411, "length_required", "Upload refused.")
            return
        if length <= 0 or length > MAX_BYTES:
            self.send_failure(413, "too_large", "File is empty or too large (limit 500 MB).")
            return
        first = self.rfile.read(min(length, 16))
        name = build_file_name(self.headers.get("X-File-Name", ""), first)
        path = os.path.join(UPLOAD_DIR, name)
        remaining = length - len(first)
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "wb") as out:
            out.write(first)
            while remaining > 0:
                chunk = self.rfile.read(min(remaining, READ_CHUNK))
                if not chunk:
                    break
                out.write(chunk)
                remaining -= len(chunk)
        if remaining > 0:
            os.unlink(path)
            self.send_failure(400, "incomplete", "Upload was cut short. Please try again.")
            return
        prune_old_uploads()
        self.send_json(200, {"success": True, "path": path})


class Server(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
    daemon_threads = True


def main():
    if os.path.exists(SOCKET_PATH):
        os.unlink(SOCKET_PATH)
    with Server(SOCKET_PATH, Handler) as server:
        os.chmod(SOCKET_PATH, 0o660)
        server.serve_forever()


if __name__ == "__main__":
    main()
