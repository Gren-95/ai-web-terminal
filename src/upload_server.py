#!/usr/bin/env python3
"""File upload endpoint for the claude-web terminal page.

Listens on a unix socket that only Caddy can reach. The page posts a pasted, dropped
or picked file here; the file is saved under UPLOAD_DIR and its path is returned, which the page
then types into the terminal for Claude Code to pick up.
"""
import codecs
import json
import os
import re
import secrets
import socketserver
import stat
import struct
import subprocess
import sys
import threading
import time
import urllib.parse
import zipfile
from http.server import BaseHTTPRequestHandler

SOCKET_PATH = os.environ.get("PASTE_SOCKET", "/sock/paste.sock")
UPLOAD_DIR = os.environ["UPLOAD_DIR"]
ALLOWED_ORIGIN = os.environ["ALLOWED_ORIGIN"]
# Header the auth proxy sets to the login name. Must match the ttyd -H option.
AUTH_HEADER = os.environ.get("AUTH_HEADER", "Remote-User")
WEB_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "web")
IDLE_MINUTES = int(os.environ.get("IDLE_MINUTES", "0"))
# Directories files may be downloaded from, separated by ":". Each must be mounted in the
# container at the same path as on the host.
DOWNLOAD_ROOTS = [os.path.realpath(root) for root in
                  os.environ.get("DOWNLOAD_ROOTS", UPLOAD_DIR).split(":") if root]
# Directories the file browser may upload into, separated by ":". Each must be mounted
# writable in the container at the same path as on the host.
UPLOAD_ROOTS = [os.path.realpath(root) for root in
                os.environ.get("UPLOAD_ROOTS", UPLOAD_DIR).split(":") if root]
# File that records who uploaded, downloaded and changed what, one JSON object per line.
# Empty turns it off. start.sh writes its attach lines to the same file (see start.conf).
AUDIT_LOG = os.environ.get("AUDIT_LOG", "")
AUDIT_MAX_BYTES = 5 * 1024 * 1024
AUDIT_LOCK = threading.Lock()
MAX_LOGGED_TEXT = 300
# Directory where host/statusline.py saves the context and usage numbers of each session
# (same path as STATUS_DIR in host/start.conf). Empty turns the tool bar meters off.
STATUS_DIR = os.environ.get("STATUS_DIR", "")
DEFAULT_STATUS_FILE = "_default"
# Claude Code animates while it works. A window that has been still for longer than this was
# interrupted, which no hook tells.
STILL_SECONDS = 20
# And one that waits for an answer is still. One that moves, this long after it asked, was given
# the answer and is at work: the hooks only tell when the approved command is done.
MOVING_SECONDS = 3
ANSWERED_SECONDS = 10
SESSION_STATES = ("working", "waiting", "idle")
# host/notify.py sends no Telegram messages while this file is in STATUS_DIR.
TELEGRAM_OFF_FILE = "telegram.off"
# The newest usage limit numbers of any Claude Code on the host (host/statusline.py).
SHARED_USAGE_FILE = "_usage"
MAX_STATUS_BYTES = 4096
MAX_PICTURE_LIST_BYTES = 256 * 1024
MAX_PICTURES = 60
START_SCRIPT = os.environ.get("START_SCRIPT", "")


def start_conf_value(name):
    """A plain NAME=value line of host/start.conf, next to START_SCRIPT, for settings the host
    side owns; quotes around the value are dropped. Empty when there is none."""
    if not START_SCRIPT:
        return ""
    try:
        with open(os.path.join(os.path.dirname(START_SCRIPT), "start.conf"), encoding="utf-8") as handle:
            for line in handle:
                match = re.match(r"^%s=(.*)$" % name, line.strip())
                if match:
                    return match.group(1).strip().strip("'\"")
    except OSError:
        pass
    return ""


# Devices that attach without the ON_ATTACH message: one entry per line (a MAC address, an
# address or a device name, then an optional note), edited in the menu or by hand. The
# ON_ATTACH command does the matching, as only it knows how to recognise a device, and may
# write what it saw to SEEN_DEVICES (one JSON object per line), which the menu offers to allow.
ALLOWED_DEVICES = os.environ.get("ALLOWED_DEVICES") or start_conf_value("ALLOWED_DEVICES")
# Only whether it is set: host/notify.py on the host reads the keys and sends the messages.
TELEGRAM_FILE = os.environ.get("TELEGRAM_FILE") or start_conf_value("TELEGRAM_FILE")
SEEN_DEVICES = os.environ.get("SEEN_DEVICES") or start_conf_value("SEEN_DEVICES")
DEVICE_ENTRY = re.compile(r"^[A-Za-z0-9][A-Za-z0-9.:_-]{0,63}$")
MAX_DEVICE_NOTE = 80
MAX_SEEN_SHOWN = 10
MAX_SEEN_READ = 64 * 1024
HOST_NAMESPACES = ["nsenter", "-t", "1", "-m", "-u", "-i", "-n", "-p", "--"]
SESSION_NAME = re.compile(r"^[A-Za-z0-9_]{0,32}$")
MAX_JSON_BYTES = 1024
MAX_DRAINED_BYTES = 64 * 1024
LIST_TIMEOUT_SECONDS = 5
# The terminal AI agents a session can run, in the order the page offers them. The ids and the
# commands that start them are in host/start.sh (KNOWN_AGENTS); keep the two lists in step.
# usage: what to type in a session to see its usage or limits (None: it has nothing for it).
AGENTS = [
    {"id": "claude", "name": "Claude Code", "maker": "Anthropic", "usage": "/usage",
     "install": "curl -fsSL https://claude.ai/install.sh | bash"},
    {"id": "codex", "name": "Codex CLI", "maker": "OpenAI", "usage": "/status",
     "install": "npm install -g @openai/codex"},
    {"id": "gemini", "name": "Gemini CLI", "maker": "Google", "usage": "/stats",
     "install": "npm install -g @google/gemini-cli"},
    {"id": "copilot", "name": "Copilot CLI", "maker": "GitHub", "usage": "/usage",
     "install": "npm install -g @github/copilot"},
    {"id": "opencode", "name": "OpenCode", "maker": "Anomaly", "usage": "/stats",
     "install": "curl -fsSL https://opencode.ai/v2/install | bash"},
    {"id": "qwen", "name": "Qwen Code", "maker": "Alibaba", "usage": "/stats",
     "install": "npm install -g @qwen-code/qwen-code@latest"},
    {"id": "grok", "name": "Grok Build", "maker": "xAI", "usage": "/usage",
     "install": "curl -fsSL https://x.ai/cli/unified/install.sh | bash"},
    {"id": "amp", "name": "Amp", "maker": "Sourcegraph", "usage": None,
     "install": "curl -fsSL https://ampcode.com/install.sh | bash"},
    {"id": "crush", "name": "Crush", "maker": "Charm", "usage": None,
     "install": "npm install -g @charmland/crush"},
    {"id": "aider", "name": "Aider", "maker": "Aider", "usage": "/tokens",
     "install": "python -m pip install aider-install && aider-install"},
]
AGENT_IDS = [agent["id"] for agent in AGENTS]
MAX_LISTED_ENTRIES = 2000
MAX_ZIP_BYTES = int(os.environ.get("MAX_ZIP_MB", "2048")) * 1024 * 1024
MAX_ZIP_FILES = 20000
URL_PREFIX = "/_paste/"
VERSION_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "version.txt")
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
KEEP_SECONDS = int(os.environ.get("KEEP_DAYS", "7")) * 24 * 3600
READ_CHUNK = 1024 * 1024
POSIX_ACL_XATTR = "system.posix_acl_access"
NFS4_ACL_XATTR = "system.nfs4_acl_xdr"
NFS4_ACE_ALLOW = 0
NFS4_READ_DATA = 0x1
NFS4_WHO_OWNER = 1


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


def nfs4_acl_lets_others_read(raw):
    """True if a ZFS NFSv4 ACL (XDR form) lets anyone but the owner read.

    Layout: acl flags and entry count, then five 32-bit words per entry:
    type, flags, is-special-who, access mask, who.
    """
    count = struct.unpack(">I", raw[4:8])[0]
    for index in range(count):
        ace_type, _, is_special, mask, who = struct.unpack_from(">5I", raw, 8 + index * 20)
        is_owner = is_special == 1 and who == NFS4_WHO_OWNER
        if ace_type == NFS4_ACE_ALLOW and mask & NFS4_READ_DATA and not is_owner:
            return True
    return False


def others_can_read(path):
    """True if mode bits or an ACL let users other than the owner read path."""
    if stat.S_IMODE(os.stat(path).st_mode) & 0o077:
        return True
    names = os.listxattr(path)
    if POSIX_ACL_XATTR in names:
        return True
    if NFS4_ACL_XATTR in names:
        return nfs4_acl_lets_others_read(os.getxattr(path, NFS4_ACL_XATTR))
    return False


def warn_if_exposed(path):
    if others_can_read(path):
        print("WARNING: %s is readable by users other than its owner (mode bits or an "
              "inherited ACL). Move UPLOAD_DIR out of any shared dataset or fix its ACL."
              % path, file=sys.stderr, flush=True)
        return True
    return False


def prune_old_uploads():
    cutoff = time.time() - KEEP_SECONDS
    for entry in os.scandir(UPLOAD_DIR):
        if entry.is_file() and entry.name.startswith("paste-") and entry.stat().st_mtime < cutoff:
            os.unlink(entry.path)


def resolve_inside(requested, roots):
    """Return the real path if it lies inside one of the root directories, else None."""
    if not requested.startswith("/"):
        return None
    real = os.path.realpath(requested)
    is_inside_root = any(os.path.commonpath([real, root]) == root for root in roots)
    return real if is_inside_root else None


def resolve_inside_roots(requested):
    """Return the real path if it lies inside a download directory, else None."""
    return resolve_inside(requested, DOWNLOAD_ROOTS)


def resolve_upload_dir(requested):
    """Return the real path of a folder that may be uploaded into, else None."""
    real = resolve_inside(requested, UPLOAD_ROOTS)
    if real is None or not os.path.isdir(real):
        return None
    return real


def resolve_download(requested):
    """Return the real path of a downloadable file, or None if it is not allowed."""
    real = resolve_inside_roots(requested)
    if real is None or not os.path.isfile(real):
        return None
    return real


# What the page shows itself, by the end of the name. Nothing a browser would run belongs here:
# web pages and SVG go out as plain text, like every other text.
VIEW_TYPES = {
    "png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg", "gif": "image/gif",
    "webp": "image/webp", "avif": "image/avif", "bmp": "image/bmp",
    "mp4": "video/mp4", "m4v": "video/mp4", "mov": "video/mp4", "webm": "video/webm",
    "mp3": "audio/mpeg", "wav": "audio/wav", "ogg": "audio/ogg", "opus": "audio/ogg",
    "m4a": "audio/mp4", "aac": "audio/aac", "flac": "audio/flac",
    "pdf": "application/pdf",
}
UNKNOWN_TYPE = "application/octet-stream"
TEXT_SAMPLE_BYTES = 8192


def view_type(path):
    """The content type to show a file with; UNKNOWN_TYPE when the page cannot show it."""
    known = VIEW_TYPES.get(os.path.splitext(path)[1][1:].lower())
    if known:
        return known
    with open(path, "rb") as handle:
        sample = handle.read(TEXT_SAMPLE_BYTES)
    if b"\0" in sample:
        return UNKNOWN_TYPE
    try:
        # The sample may end in the middle of a character.
        codecs.getincrementaldecoder("utf-8")().decode(sample)
    except UnicodeDecodeError:
        return UNKNOWN_TYPE
    return "text/plain; charset=utf-8"


def parse_range(header, size):
    """(first, last) byte of a Range header with one range, None to send the whole file, or False
    when nothing in the file matches."""
    match = re.match(r"^bytes=(\d*)-(\d*)$", header or "")
    if not match or not (match.group(1) or match.group(2)):
        return None
    if not match.group(1):
        first, last = max(0, size - int(match.group(2))), size - 1
    else:
        first = int(match.group(1))
        last = min(int(match.group(2)), size - 1) if match.group(2) else size - 1
        if match.group(2) and int(match.group(2)) < first:
            return None
    return (first, last) if first <= last else False


def describe_entry(directory, name):
    """Listing entry for one name in a directory, or None if it must not be shown."""
    try:
        name.encode("utf-8")
        path = os.path.join(directory, name)
        target = resolve_inside_roots(path)
        if target is None:
            return None
        info = os.stat(target)
    except (OSError, UnicodeEncodeError):
        return None
    if stat.S_ISDIR(info.st_mode):
        return {"name": name, "path": path, "type": "dir"}
    if stat.S_ISREG(info.st_mode):
        return {"name": name, "path": path, "type": "file", "size": info.st_size,
                "modified": int(info.st_mtime)}
    return None


def list_directory(requested):
    """Folders and files of a directory inside the download directories.

    An empty path lists the download directories themselves. Returns None if the path is
    not an allowed directory. Links that lead outside are left out.
    """
    if requested == "":
        roots = [{"name": root, "path": root, "type": "dir"} for root in DOWNLOAD_ROOTS]
        return {"path": "", "parent": None, "entries": roots, "isTruncated": False,
                "canUpload": False}
    real = resolve_inside_roots(requested)
    if real is None or not os.path.isdir(real):
        return None
    entries = [entry for entry in (describe_entry(real, name) for name in os.listdir(real))
               if entry is not None]
    entries.sort(key=lambda entry: (entry["type"] != "dir", entry["name"].lower()))
    parent = "" if real in DOWNLOAD_ROOTS else os.path.dirname(real)
    return {"path": real, "parent": parent, "entries": entries[:MAX_LISTED_ENTRIES],
            "isTruncated": len(entries) > MAX_LISTED_ENTRIES,
            "canUpload": resolve_upload_dir(real) is not None}


class ZipTooLarge(Exception):
    """The folder is over the size or file-count limit for a zip download."""


def collect_zip_files(folder):
    """Files of a folder tree as (path, name inside the zip) pairs.

    Links are left out, so the zip cannot reach outside the folder. Raises ZipTooLarge
    over the limits.
    """
    base = os.path.dirname(folder)
    files = []
    total = 0
    for directory, subdirectories, names in os.walk(folder, followlinks=False):
        subdirectories[:] = sorted(name for name in subdirectories
                                   if not os.path.islink(os.path.join(directory, name)))
        for name in sorted(names):
            path = os.path.join(directory, name)
            info = os.lstat(path)
            if not stat.S_ISREG(info.st_mode):
                continue
            total += info.st_size
            files.append((path, os.path.relpath(path, base)))
            if total > MAX_ZIP_BYTES or len(files) > MAX_ZIP_FILES:
                raise ZipTooLarge()
    return files


def write_audit(user, action, **details):
    """Append one line to the audit log. Values are JSON-encoded, so text taken from a
    request cannot break out of its line or forge another entry."""
    if not AUDIT_LOG:
        return
    entry = {"time": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
             "user": str(user or "unknown")[:MAX_LOGGED_TEXT], "action": action}
    for key, value in details.items():
        entry[key] = value[:MAX_LOGGED_TEXT] if isinstance(value, str) else value
    line = json.dumps(entry, ensure_ascii=True) + "\n"
    with AUDIT_LOCK:
        try:
            if os.path.exists(AUDIT_LOG) and os.path.getsize(AUDIT_LOG) > AUDIT_MAX_BYTES:
                os.replace(AUDIT_LOG, AUDIT_LOG + ".1")
            fd = os.open(AUDIT_LOG, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
            with os.fdopen(fd, "w") as handle:
                handle.write(line)
        except OSError as error:
            print("audit log failed: %r" % error, file=sys.stderr, flush=True)


def read_version():
    with open(VERSION_FILE, encoding="utf-8") as handle:
        return handle.read().strip()


def read_ttyd_version():
    """Version of the ttyd binary in the image, or an empty string if it cannot be read."""
    try:
        output = subprocess.run(["ttyd", "--version"], capture_output=True, text=True,
                                timeout=LIST_TIMEOUT_SECONDS).stdout
    except (subprocess.SubprocessError, OSError):
        return ""
    match = re.search(r"\d+\.\d+\.\d+", output)
    return match.group(0) if match else ""


VERSION = read_version()
TTYD_VERSION = read_ttyd_version()


def has_telegram():
    return bool(TELEGRAM_FILE and STATUS_DIR)


def telegram_off_path():
    return os.path.join(STATUS_DIR, TELEGRAM_OFF_FILE)


def page_config(user):
    """Settings and facts the browser scripts read at start."""
    return {"idleMinutes": IDLE_MINUTES, "hasSessions": bool(START_SCRIPT),
            "hasStatus": bool(STATUS_DIR), "hasDevices": bool(ALLOWED_DEVICES),
            "hasAgents": bool(START_SCRIPT),
            # Paths are for a request that came through the proxy.
            "fileRoots": DOWNLOAD_ROOTS if user else [],
            "hasTelegram": has_telegram(),
            "isTelegramOn": has_telegram() and not os.path.exists(telegram_off_path()),
            "version": VERSION, "ttydVersion": TTYD_VERSION, "user": user}


def allowed_lines():
    try:
        with open(ALLOWED_DEVICES, encoding="utf-8") as handle:
            return handle.read().splitlines()
    except FileNotFoundError:
        return []


def allowed_entries(lines):
    """The entries of the list, without comments: (entry, note), entries in lower case."""
    entries = []
    for line in lines:
        words = line.strip().split(None, 1)
        if words and not words[0].startswith("#"):
            entries.append((words[0].lower(), words[1].strip() if len(words) > 1 else ""))
    return entries


def write_allowed(lines):
    """Replaces the list in one step, keeping the file's mode (it is the owner's to edit)."""
    try:
        mode = stat.S_IMODE(os.stat(ALLOWED_DEVICES).st_mode)
    except FileNotFoundError:
        mode = 0o600
    temporary = ALLOWED_DEVICES + ".new"
    fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        handle.write("".join(line + "\n" for line in lines))
    os.chmod(temporary, mode)
    os.replace(temporary, ALLOWED_DEVICES)


def clean_note(text):
    return re.sub(r"[\x00-\x1f\x7f]", " ", str(text or ""))[:MAX_DEVICE_NOTE].strip()


def seen_devices(allowed):
    """The devices ON_ATTACH saw lately, newest first, each once."""
    if not SEEN_DEVICES:
        return []
    try:
        with open(SEEN_DEVICES, "rb") as handle:
            handle.seek(0, os.SEEK_END)
            handle.seek(max(0, handle.tell() - MAX_SEEN_READ))
            lines = handle.read().decode("utf-8", "replace").splitlines()
    except OSError:
        return []
    shown, known = [], set()
    for line in reversed(lines):
        try:
            item = json.loads(line)
        except ValueError:
            continue
        entry = str(item.get("entry") or "").lower() if isinstance(item, dict) else ""
        if not DEVICE_ENTRY.match(entry) or entry in known:
            continue
        known.add(entry)
        shown.append({"entry": entry, "where": clean_note(item.get("where")), "time": clean_note(item.get("time")),
                      "allowed": entry in allowed})
        if len(shown) == MAX_SEEN_SHOWN:
            break
    return shown


def clean_number(value, low, high):
    """The value if it is a number in range, else None. The file is not trusted blindly."""
    is_number = isinstance(value, (int, float)) and not isinstance(value, bool)
    return value if is_number and low <= value <= high else None


def clean_window(window):
    if not isinstance(window, dict) or clean_number(window.get("percent"), 0, 100) is None:
        return None
    return {"percent": window["percent"], "resetsAt": clean_number(window.get("resetsAt"), 0, 1e11)}


def read_status_file(name, kind="json", limit=MAX_STATUS_BYTES):
    try:
        with open(os.path.join(STATUS_DIR, "%s.%s" % (name, kind)), encoding="utf-8") as handle:
            data = json.loads(handle.read(limit))
    except (OSError, ValueError):
        return None
    return data if isinstance(data, dict) else None


def picture_size(path):
    """(width, height) from the start of a PNG, GIF or JPEG file; (None, None) for others."""
    with open(path, "rb") as handle:
        head = handle.read(26)
        if head.startswith(b"\x89PNG\r\n\x1a\n") and len(head) >= 24:
            return struct.unpack(">II", head[16:24])
        if head[:4] == b"GIF8" and len(head) >= 10:
            return struct.unpack("<HH", head[6:10])
        if head[:2] != b"\xff\xd8":
            return None, None
        handle.seek(2)
        while True:
            block = handle.read(4)
            if len(block) < 4 or block[0] != 0xff:
                return None, None
            kind, length = block[1], struct.unpack(">H", block[2:])[0]
            # The start of a frame holds the size; C4, C8 and CC are other tables.
            if 0xc0 <= kind <= 0xcf and kind not in (0xc4, 0xc8, 0xcc):
                frame = handle.read(5)
                if len(frame) < 5:
                    return None, None
                height, width = struct.unpack(">HH", frame[1:])
                return width, height
            handle.seek(max(0, length - 2), os.SEEK_CUR)


def list_pictures(session):
    """The picture files a session may have shown, newest first: those Claude read
    (host/notify.py notes them) and the uploads."""
    found = {}
    noted = (read_status_file(session or DEFAULT_STATUS_FILE, "pictures", MAX_PICTURE_LIST_BYTES) or {}) \
        if STATUS_DIR else {}
    entries = noted.get("pictures")
    for one in entries if isinstance(entries, list) else []:
        if isinstance(one, dict) and isinstance(one.get("path"), str) and isinstance(one.get("read"), int):
            found[one["path"]] = one["read"]
    for entry in os.scandir(UPLOAD_DIR):
        if entry.name.startswith("paste-") and entry.is_file():
            found.setdefault(entry.path, int(entry.stat().st_mtime))
    pictures = []
    for path, seen in sorted(found.items(), key=lambda one: one[1], reverse=True):
        real = resolve_download(path)
        if real is None or not VIEW_TYPES.get(os.path.splitext(real)[1][1:].lower(), "").startswith("image/"):
            continue
        try:
            status = os.stat(real)
            # Written again since, so no longer the picture that was shown.
            if status.st_mtime >= seen + 1:
                continue
            width, height = picture_size(real)
        except OSError:
            continue
        pictures.append({"path": path, "size": status.st_size, "width": width, "height": height})
        if len(pictures) == MAX_PICTURES:
            break
    return pictures


def clean_usage(data):
    usage = data.get("usage") if isinstance(data.get("usage"), dict) else {}
    return {"fiveHour": clean_window(usage.get("fiveHour")), "sevenDay": clean_window(usage.get("sevenDay"))}


def read_status(session):
    """Context and usage numbers saved for a session, or None if there are none. The usage
    limits are the account's, so the newest numbers any Claude Code on the host saw
    (SHARED_USAGE_FILE) are used when they are newer than the session's own."""
    data = read_status_file(session or DEFAULT_STATUS_FILE)
    shared = read_status_file(SHARED_USAGE_FILE)
    if data is None and shared is None:
        return None
    data = data or {}
    context = data.get("context") if isinstance(data.get("context"), dict) else {}
    session_totals = data.get("session") if isinstance(data.get("session"), dict) else {}
    model = data.get("model")
    effort = data.get("effort")
    updated = clean_number(data.get("updated"), 0, 1e11)
    usage, usage_updated = clean_usage(data), updated
    shared_updated = clean_number(shared.get("updated"), 0, 1e11) if shared else None
    if shared_updated and (usage_updated is None or shared_updated > usage_updated):
        usage, usage_updated = clean_usage(shared), shared_updated
    return {
        "updated": updated,
        "usageUpdated": usage_updated,
        "model": model[:MAX_LOGGED_TEXT] if isinstance(model, str) else None,
        "effort": effort[:MAX_LOGGED_TEXT] if isinstance(effort, str) else None,
        "context": {"percent": clean_number(context.get("percent"), 0, 100),
                    "size": clean_number(context.get("size"), 0, 1e11),
                    "tokens": clean_number(context.get("tokens"), 0, 1e11)},
        "session": {key: clean_number(session_totals.get(key), 0, 1e13)
                    for key in ("costUsd", "durationMs", "linesAdded", "linesRemoved")},
        "usage": usage,
    }


def session_state(name, output, is_running):
    """What Claude Code does in a session (host/notify.py notes it) and how full its context
    window is, None when it does not run there or nothing is known; and since when there is an
    answer to read, 0 if there is none."""
    if not STATUS_DIR or not is_running:
        return None, None, 0
    name = name or DEFAULT_STATUS_FILE
    noted = read_status_file(name, "state") or {}
    state = noted.get("state")
    if state not in SESSION_STATES:
        state = None
    if state == "working" and time.time() - output > STILL_SECONDS:
        state = "idle"
    since = clean_number(noted.get("since"), 0, 1e11) or 0
    if state == "waiting" and time.time() - output <= MOVING_SECONDS and output - since > ANSWERED_SECONDS:
        state = "working"
    context = (read_status_file(name) or {}).get("context")
    percent = clean_number(context.get("percent"), 0, 100) if isinstance(context, dict) else None
    return state, percent, since if state == "idle" and noted.get("isDone") is True else 0


def list_sessions():
    """Ask start.sh on the host for the running sessions."""
    result = run_start_script("--list")
    sessions = []
    for line in result.stdout.splitlines():
        fields = line.split("\t", 5)
        if len(fields) != 6:
            continue
        name, attached, activity, output, runs, rest = fields
        # The agent is last, after the folder: an id never holds a tab, a folder may. A session
        # started before agents were known has none.
        path, _, agent = rest.rpartition("\t") if "\t" in rest else (rest, "", "")
        if SESSION_NAME.match(name) and attached.isdigit() and activity.isdigit() and output.isdigit():
            state, context, done_since = session_state(name, int(output), runs in ("1", "2"))
            sessions.append({"name": name, "attached": int(attached), "activity": int(activity),
                             "path": path, "agent": agent if agent in AGENT_IDS else None,
                             "state": state, "contextPercent": context, "doneSince": done_since,
                             "scrollsEvenly": runs == "2"})
    return sessions


def list_agents():
    """The known agents, whether each is installed on the host, and their place among the ones
    chosen for this server (1 is the default, 0 not chosen)."""
    result = run_start_script("--agents")
    found = {}
    for line in result.stdout.splitlines():
        fields = line.split("\t")
        if len(fields) == 3 and fields[0] in AGENT_IDS and fields[2].isdigit():
            found[fields[0]] = (fields[1] == "1", int(fields[2]))
    agents = []
    for agent in AGENTS:
        installed, place = found.get(agent["id"], (False, 0))
        agents.append(dict(agent, installed=installed, place=place))
    return {"success": True, "agents": agents, "isSetUp": any(agent["place"] for agent in agents)}


def run_start_script(*arguments):
    """Run start.sh on the host. Raises CalledProcessError if it reports a failure."""
    return subprocess.run(HOST_NAMESPACES + [START_SCRIPT] + list(arguments), capture_output=True,
                          text=True, timeout=LIST_TIMEOUT_SECONDS, check=True)


class Handler(BaseHTTPRequestHandler):
    server_version = "claude-web-paste"
    # No Python version in the Server header.
    sys_version = ""

    def audit(self, action, **details):
        write_audit(self.headers.get(AUTH_HEADER), action, **details)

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

    def send_web_file(self, name, query=""):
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
        # Asked for with this version (index.html does): the same address never changes.
        is_versioned = urllib.parse.parse_qs(query).get("v", [""])[0] == VERSION
        self.send_header("Cache-Control", "max-age=31536000, immutable" if is_versioned else "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def send_download(self, query, with_body):
        if not self.headers.get(AUTH_HEADER):
            self.send_failure(401, "unauthorized", "Sign in again, then retry.")
            return
        requested = urllib.parse.parse_qs(query).get("path", [""])[0]
        path = resolve_download(requested)
        if path is None:
            self.audit("denied", what="download", path=requested)
            self.send_failure(404, "not_found", "No such file in a download directory.")
            return
        if with_body:
            self.audit("download", path=path)
        download_name = safe_name(os.path.basename(path)) or "download"
        with open(path, "rb") as handle:
            size = os.fstat(handle.fileno()).st_size
            self.send_response(200)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Length", str(size))
            self.send_header("Content-Disposition", 'attachment; filename="%s"' % download_name)
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            if not with_body:
                return
            while True:
                chunk = handle.read(READ_CHUNK)
                if not chunk:
                    break
                self.wfile.write(chunk)

    def send_kind(self, query):
        """Whether a path is a file or a folder that can be shown, for links in the terminal. Not in
        the audit log: the page asks for whatever looks like a path under the pointer."""
        if not self.headers.get(AUTH_HEADER):
            self.send_failure(401, "unauthorized", "Sign in again, then retry.")
            return
        requested = urllib.parse.parse_qs(query).get("path", [""])[0]
        try:
            real = resolve_inside_roots(requested)
        except (OSError, ValueError):
            real = None
        kind = None
        if real is not None:
            kind = "file" if os.path.isfile(real) else "dir" if os.path.isdir(real) else None
        self.send_json(200, {"success": True, "kind": kind})

    def send_view(self, query, with_body):
        """A file to look at in the page, whole or a part of it (video players ask for parts)."""
        if not self.headers.get(AUTH_HEADER):
            self.send_failure(401, "unauthorized", "Sign in again, then retry.")
            return
        requested = urllib.parse.parse_qs(query).get("path", [""])[0]
        path = resolve_download(requested)
        if path is None:
            self.audit("denied", what="view", path=requested)
            self.send_failure(404, "not_found", "No such file in a download directory.")
            return
        try:
            content_type = view_type(path)
            handle = open(path, "rb")
        except OSError:
            self.send_failure(404, "not_found", "The file could not be read.")
            return
        with handle:
            size = os.fstat(handle.fileno()).st_size
            part = parse_range(self.headers.get("Range"), size) if with_body else None
            if part is False:
                self.send_response(416)
                self.send_header("Content-Range", "bytes */%d" % size)
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            first, last = part or (0, size - 1)
            if with_body and first == 0:
                self.audit("view", path=path)
            self.send_response(206 if part else 200)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(last - first + 1))
            self.send_header("Accept-Ranges", "bytes")
            if part:
                self.send_header("Content-Range", "bytes %d-%d/%d" % (first, last, size))
            self.send_header("Content-Disposition", "inline; filename=\"%s\"" % (safe_name(os.path.basename(path)) or "file"))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Cross-Origin-Resource-Policy", "same-origin")
            self.end_headers()
            if not with_body:
                return
            handle.seek(first)
            left = last - first + 1
            try:
                while left > 0:
                    chunk = handle.read(min(left, READ_CHUNK))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    left -= len(chunk)
            except ConnectionError:
                # A player that jumps to another place drops the part it was getting.
                self.close_connection = True

    def send_zip(self, query, with_body):
        if not self.headers.get(AUTH_HEADER):
            self.send_failure(401, "unauthorized", "Sign in again, then retry.")
            return
        requested = urllib.parse.parse_qs(query).get("path", [""])[0]
        folder = resolve_inside_roots(requested)
        if folder is None or not os.path.isdir(folder):
            self.audit("denied", what="zip", path=requested)
            self.send_failure(404, "not_found", "No such folder in a download directory.")
            return
        try:
            files = collect_zip_files(folder)
        except ZipTooLarge:
            self.send_failure(413, "too_large", "This folder is too large to download as a zip.")
            return
        except OSError:
            self.send_failure(404, "not_found", "No such folder in a download directory.")
            return
        zip_name = (safe_name(os.path.basename(folder)) or "download") + ".zip"
        # The size is not known in advance, so the response ends when the connection closes.
        self.close_connection = True
        self.send_response(200)
        self.send_header("Content-Type", "application/zip")
        self.send_header("Content-Disposition", 'attachment; filename="%s"' % zip_name)
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        if not with_body:
            return
        self.audit("zip", path=folder, files=len(files))
        with zipfile.ZipFile(self.wfile, "w", zipfile.ZIP_DEFLATED) as archive:
            for path, name in files:
                try:
                    archive.write(path, name)
                except OSError:
                    continue

    def send_status(self, query):
        if not self.headers.get(AUTH_HEADER):
            self.send_failure(401, "unauthorized", "Sign in again, then retry.")
            return
        session = urllib.parse.parse_qs(query).get("session", [""])[0]
        if not SESSION_NAME.match(session):
            self.send_failure(400, "bad_name", "Session names may only contain letters, digits "
                              "and underscores, at most 32.")
            return
        self.send_json(200, {"success": True, "status": read_status(session)})

    def send_pictures(self, query):
        if not self.headers.get(AUTH_HEADER):
            self.send_failure(401, "unauthorized", "Sign in again, then retry.")
            return
        session = urllib.parse.parse_qs(query).get("session", [""])[0]
        if not SESSION_NAME.match(session):
            self.send_failure(400, "bad_name", "No such session.")
            return
        self.send_json(200, {"success": True, "pictures": list_pictures(session)})

    def send_listing(self, query):
        if not self.headers.get(AUTH_HEADER):
            self.send_failure(401, "unauthorized", "Sign in again, then retry.")
            return
        requested = urllib.parse.parse_qs(query).get("path", [""])[0]
        try:
            listing = list_directory(requested)
        except OSError:
            listing = None
        if listing is None:
            self.audit("denied", what="list", path=requested)
            self.send_failure(404, "not_found", "No such folder in a download directory.")
            return
        self.send_json(200, dict(listing, success=True))

    def send_sessions(self):
        try:
            sessions = list_sessions()
        except (subprocess.SubprocessError, OSError) as error:
            print("session list failed: %r" % error, file=sys.stderr, flush=True)
            self.send_failure(500, "list_failed", "Could not list the sessions. Please try again.")
            return
        self.send_json(200, {"success": True, "sessions": sessions})

    def send_agents(self):
        try:
            self.send_json(200, list_agents())
        except (subprocess.SubprocessError, OSError) as error:
            print("agent list failed: %r" % error, file=sys.stderr, flush=True)
            self.send_failure(500, "list_failed", "Could not list the agents. Please try again.")

    def choose_agents(self):
        """Saves the agents chosen for this server, in order: the first is the default."""
        body = self.read_json_body()
        if body is None:
            return
        chosen = body.get("chosen")
        is_valid = (isinstance(chosen, list) and 0 < len(chosen) <= len(AGENT_IDS)
                    and all(agent in AGENT_IDS for agent in chosen) and len(set(chosen)) == len(chosen))
        if not START_SCRIPT or not is_valid:
            self.send_failure(400, "bad_agents", "Choose at least one of the agents listed.")
            return
        try:
            run_start_script("--choose", *chosen)
        except (subprocess.SubprocessError, OSError) as error:
            print("choosing agents failed: %r" % error, file=sys.stderr, flush=True)
            self.send_failure(500, "not_saved", "The choice could not be saved. Please try again.")
            return
        self.audit("choose_agents", agents=",".join(chosen))
        self.send_agents()

    def new_session(self):
        """Starts a session that runs the given agent; the page opens it next."""
        body = self.read_json_body()
        if body is None:
            return
        name = body.get("name")
        agent = body.get("agent")
        if not START_SCRIPT or not (isinstance(name, str) and name and SESSION_NAME.match(name)):
            self.send_failure(400, "bad_name", "Session names may only contain letters, digits "
                              "and underscores, at most 32.")
            return
        if agent not in AGENT_IDS:
            self.send_failure(400, "bad_agent", "Choose one of the agents listed.")
            return
        try:
            run_start_script("--new", name, agent)
        except (subprocess.SubprocessError, OSError) as error:
            print("new session failed: %r" % error, file=sys.stderr, flush=True)
            self.send_failure(409, "session_failed", "The session could not be started. The name "
                              "may be taken, or the agent not chosen for this server.")
            return
        self.audit("session_new", session=name, agent=agent)
        self.send_json(200, {"success": True})

    def do_HEAD(self):
        url = urllib.parse.urlsplit(self.path)
        if url.path == URL_PREFIX + "get":
            self.send_download(url.query, with_body=False)
            return
        if url.path == URL_PREFIX + "view":
            self.send_view(url.query, with_body=False)
            return
        if url.path == URL_PREFIX + "zip":
            self.send_zip(url.query, with_body=False)
            return
        self.send_failure(404, "not_found", "Not found.")

    def do_GET(self):
        url = urllib.parse.urlsplit(self.path)
        route = url.path
        if not route.startswith(URL_PREFIX):
            self.send_failure(404, "not_found", "Not found.")
            return
        name = route[len(URL_PREFIX):]
        if name == "get":
            self.send_download(url.query, with_body=True)
            return
        if name == "view":
            self.send_view(url.query, with_body=True)
            return
        if name == "zip":
            self.send_zip(url.query, with_body=True)
            return
        if name == "status.json" and STATUS_DIR:
            self.send_status(url.query)
            return
        if name == "pictures.json":
            self.send_pictures(url.query)
            return
        if name == "kind.json":
            self.send_kind(url.query)
            return
        if name == "list.json":
            self.send_listing(url.query)
            return
        if name == "config.json":
            self.send_json(200, page_config((self.headers.get(AUTH_HEADER) or "")[:MAX_LOGGED_TEXT]))
            return
        if name == "devices.json" and ALLOWED_DEVICES:
            if not self.headers.get(AUTH_HEADER):
                self.send_failure(401, "unauthorized", "Sign in again, then retry.")
                return
            self.send_json(200, self.devices_state())
            return
        if name == "agents.json" and START_SCRIPT:
            if not self.headers.get(AUTH_HEADER):
                self.send_failure(401, "unauthorized", "Sign in again, then retry.")
                return
            self.send_agents()
            return
        if name == "sessions.json" and START_SCRIPT:
            # Names and folders of the sessions: only for a request that came through the proxy.
            if not self.headers.get(AUTH_HEADER):
                self.send_failure(401, "unauthorized", "Sign in again, then retry.")
                return
            self.send_sessions()
            return
        self.send_web_file(name, url.query)

    def choose_upload_path(self, head):
        """Where to save the upload. Sends the error and returns None if it is refused.

        Without X-Target-Dir the file goes to UPLOAD_DIR under a generated name. With it,
        the file keeps its cleaned name inside that folder, which must be an upload root.
        """
        client_name = self.headers.get("X-File-Name", "")
        target = self.headers.get("X-Target-Dir")
        if target is None:
            return os.path.join(UPLOAD_DIR, build_file_name(client_name, head))
        folder = resolve_upload_dir(urllib.parse.unquote(target))
        if folder is None:
            self.audit("denied", what="upload", path=urllib.parse.unquote(target))
            self.send_failure(404, "not_found", "Files cannot be uploaded into that folder.")
            return None
        name = safe_name(client_name)
        if not name:
            self.send_failure(400, "bad_name", "The file needs a name with letters or digits.")
            return None
        return os.path.join(folder, name)

    def discard_body(self):
        """Takes a small refused body off the wire before answering: a client still sending it
        would otherwise find the connection closed (a broken pipe) instead of reading the answer."""
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return
        if 0 < length <= MAX_DRAINED_BYTES:
            self.rfile.read(length)

    def read_json_body(self):
        """The request body as a dict, or None (error already sent) if it is not usable."""
        try:
            length = int(self.headers.get("Content-Length", ""))
            if not 0 < length <= MAX_JSON_BYTES:
                # Take a modestly oversized body off the wire first, so the client is not
                # cut off mid-send and can read the answer.
                if 0 < length <= MAX_DRAINED_BYTES:
                    self.rfile.read(length)
                raise ValueError("unexpected length")
            body = json.loads(self.rfile.read(length))
            if not isinstance(body, dict):
                raise ValueError("not an object")
        except ValueError:
            self.send_failure(400, "bad_request", "The request could not be read.")
            return None
        return body

    def change_session(self, action):
        """End or rename a session through start.sh on the host."""
        body = self.read_json_body()
        if body is None:
            return
        name = body.get("name")
        new_name = body.get("newName")
        is_name_valid = isinstance(name, str) and SESSION_NAME.match(name)
        if action == "rename":
            is_new_valid = isinstance(new_name, str) and new_name and SESSION_NAME.match(new_name)
            is_name_valid = is_name_valid and name and is_new_valid
        if not START_SCRIPT or not is_name_valid:
            self.send_failure(400, "bad_name", "Session names may only contain letters, digits "
                              "and underscores, at most 32.")
            return
        arguments = ["--kill", name] if action == "end" else ["--rename", name, new_name]
        try:
            run_start_script(*arguments)
        except (subprocess.SubprocessError, OSError) as error:
            print("session %s failed: %r" % (action, error), file=sys.stderr, flush=True)
            self.send_failure(409, "session_failed", "The session could not be changed. It may "
                              "be gone, or the new name may be taken.")
            return
        self.audit("session_" + action, session=name, **({"newName": new_name} if action == "rename" else {}))
        self.send_json(200, {"success": True})

    def do_POST(self):
        routes = {"/_paste/upload": "upload", "/_paste/sessions/end": "end",
                  "/_paste/sessions/rename": "rename", "/_paste/devices": "devices",
                  "/_paste/sessions/new": "new", "/_paste/agents": "agents",
                  "/_paste/telegram": "telegram"}
        action = routes.get(self.path)
        if action is None:
            self.discard_body()
            self.send_failure(404, "not_found", "Not found.")
            return
        if not self.headers.get(AUTH_HEADER):
            self.discard_body()
            self.send_failure(401, "unauthorized", "Sign in again, then retry.")
            return
        if self.headers.get("Origin") != ALLOWED_ORIGIN:
            self.audit("denied", what=action, origin=self.headers.get("Origin", ""))
            self.discard_body()
            self.send_failure(403, "bad_origin", "Request refused.")
            return
        if action == "upload":
            self.receive_upload()
        elif action == "devices":
            self.change_devices()
        elif action == "agents":
            self.choose_agents()
        elif action == "telegram":
            self.switch_telegram()
        elif action == "new":
            self.new_session()
        else:
            self.change_session(action)

    def switch_telegram(self):
        """Turns the host's Telegram messages on or off."""
        body = self.read_json_body()
        if body is None:
            return
        is_on = body.get("isOn")
        if not has_telegram() or not isinstance(is_on, bool):
            self.send_failure(400, "bad_request", "Telegram messages are not set up on the server.")
            return
        try:
            if not is_on:
                with open(telegram_off_path(), "w", encoding="utf-8"):
                    pass
            elif os.path.exists(telegram_off_path()):
                os.remove(telegram_off_path())
        except OSError as error:
            print("telegram switch: %s" % error, file=sys.stderr, flush=True)
            self.send_failure(500, "not_saved", "The setting could not be saved.")
            return
        self.audit("telegram_on" if is_on else "telegram_off")
        self.send_json(200, {"success": True})

    def devices_state(self):
        entries = allowed_entries(allowed_lines())
        names = {entry for entry, _ in entries}
        return {"allowed": [{"entry": entry, "note": note} for entry, note in entries], "seen": seen_devices(names)}

    def change_devices(self):
        """Adds an entry to the list of allowed devices, or removes one (comments stay)."""
        if not ALLOWED_DEVICES:
            self.send_failure(404, "not_found", "Not found.")
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            body = json.loads(self.rfile.read(min(length, MAX_JSON_BYTES))) if 0 < length <= MAX_JSON_BYTES else None
        except ValueError:
            body = None
        action = body.get("action") if isinstance(body, dict) else None
        entry = str(body.get("entry") or "").strip().lower() if isinstance(body, dict) else ""
        if action not in ("add", "remove") or not DEVICE_ENTRY.match(entry):
            self.send_failure(400, "bad_entry", "A device is a MAC address, an address or a name, without spaces.")
            return
        lines = allowed_lines()
        kept = [line for line in lines if (line.strip().split(None, 1) or [""])[0].lower() != entry]
        if action == "add":
            note = clean_note(body.get("note"))
            kept.append(entry + ("   " + note if note else ""))
        try:
            write_allowed(kept)
        except OSError as error:
            print("allowed devices: %s" % error, file=sys.stderr)
            self.send_failure(500, "not_saved", "The list of allowed devices could not be saved.")
            return
        self.audit("allow_device" if action == "add" else "disallow_device", entry=entry)
        self.send_json(200, self.devices_state())

    def receive_upload(self):
        try:
            length = int(self.headers.get("Content-Length", ""))
        except ValueError:
            self.send_failure(411, "length_required", "Upload refused.")
            return
        if length <= 0 or length > MAX_BYTES:
            self.send_failure(413, "too_large", "File is empty or too large (limit 500 MB).")
            return
        first = self.rfile.read(min(length, 16))
        path = self.choose_upload_path(first)
        if path is None:
            return
        remaining = length - len(first)
        try:
            fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        except FileExistsError:
            self.send_failure(409, "exists", "A file with that name is already there.")
            return
        except OSError as error:
            print("upload: cannot create %s: %s" % (path, error), file=sys.stderr)
            self.send_failure(500, "not_saved", "The file could not be saved.")
            return
        # A write that fails (a full disk, say) leaves no half file behind.
        try:
            # Inherited ACLs can widen the mode asked for above; set it again explicitly.
            os.fchmod(fd, 0o600)
            with os.fdopen(fd, "wb") as out:
                out.write(first)
                while remaining > 0:
                    chunk = self.rfile.read(min(remaining, READ_CHUNK))
                    if not chunk:
                        break
                    out.write(chunk)
                    remaining -= len(chunk)
        except OSError as error:
            print("upload: cannot write %s: %s" % (path, error), file=sys.stderr)
            remove_quietly(path)
            self.send_failure(500, "not_saved", "The file could not be saved.")
            return
        if remaining > 0:
            remove_quietly(path)
            self.send_failure(400, "incomplete", "Upload was cut short. Please try again.")
            return
        # The file is saved: tidying up and the exposure warning must not turn that into a failure.
        try:
            prune_old_uploads()
            # A folder chosen in the file browser may be shared on purpose; only the private
            # uploads directory is checked.
            is_private_upload = self.headers.get("X-Target-Dir") is None
            if is_private_upload and not self.server.has_warned_exposed:
                self.server.has_warned_exposed = warn_if_exposed(path)
        except OSError as error:
            print("upload: tidying up after %s: %s" % (path, error), file=sys.stderr)
        self.audit("upload", path=path, size=length)
        self.send_json(200, {"success": True, "path": path})


def remove_quietly(path):
    try:
        os.unlink(path)
    except OSError:
        pass


class Server(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
    daemon_threads = True
    # A page asks for all its scripts at once. With the default queue of 5 some were refused,
    # and the page came up without parts of its tools.
    request_queue_size = 128
    has_warned_exposed = False


def main():
    if os.path.exists(SOCKET_PATH):
        os.unlink(SOCKET_PATH)
    warn_if_exposed(UPLOAD_DIR)
    with Server(SOCKET_PATH, Handler) as server:
        os.chmod(SOCKET_PATH, 0o660)
        server.serve_forever()


if __name__ == "__main__":
    main()
