#!/usr/bin/env python3
"""Claude Code status line command for ai-web-terminal.

Claude Code pipes a JSON description of the session to this script after every reply.
The script saves the context window and usage limit numbers to a small file per tmux
session, where the web page's tool bar meters read them, and prints a one-line summary
that Claude Code shows as its status line.

Set it up in Claude Code's settings.json (user or project level):

    "statusLine": { "type": "command", "command": "/srv/claude-web/host/statusline.py" }

Settings come from start.conf next to this script: SESSION, STATUS_DIR and, to keep a
status line command you already use, STATUSLINE_NEXT (it gets the same JSON and its
output is shown instead of the summary).
"""
import json
import os
import re
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
CONF_PATH = os.path.join(HERE, "start.conf")
DEFAULT_FILE = "_default"
# The usage limits are the account's: whichever Claude Code on the host saw them last, in or
# out of a web session, writes them here too, so every page shows the newest.
SHARED_USAGE_FILE = "_usage"
SAFE_NAME = re.compile(r"^[A-Za-z0-9_]{1,32}$")
TMUX_TIMEOUT_SECONDS = 2
NEXT_TIMEOUT_SECONDS = 5


def read_conf(path):
    """KEY=value lines of start.conf, with one layer of quotes removed."""
    values = {}
    try:
        with open(path, encoding="utf-8") as handle:
            for line in handle:
                match = re.match(r"^([A-Z_][A-Z0-9_]*)=(.*)$", line.rstrip("\n"))
                if match:
                    value = match.group(2)
                    if len(value) >= 2 and value[0] == value[-1] and value[0] in "'\"":
                        value = value[1:-1]
                    values[match.group(1)] = value
    except OSError:
        pass
    return values


def tmux_session_name():
    """Name of the tmux session this Claude Code runs in, or None outside tmux."""
    pane = os.environ.get("TMUX_PANE")
    if not os.environ.get("TMUX") or not pane:
        return None
    try:
        result = subprocess.run(["tmux", "display-message", "-p", "-t", pane, "#{session_name}"],
                                capture_output=True, text=True, timeout=TMUX_TIMEOUT_SECONDS)
    except (OSError, subprocess.SubprocessError):
        return None
    return result.stdout.strip() or None


def file_name_for(session, base):
    """File name for a web session: the default one, or the part after "<base>-"."""
    if session == base:
        return DEFAULT_FILE
    prefix = base + "-"
    if session and session.startswith(prefix) and SAFE_NAME.match(session[len(prefix):]):
        return session[len(prefix):]
    return None


def number(value):
    return value if isinstance(value, (int, float)) and not isinstance(value, bool) else None


def limit_window(limits, key):
    window = limits.get(key) if isinstance(limits, dict) else None
    if not isinstance(window, dict) or number(window.get("used_percentage")) is None:
        return None
    return {"percent": window["used_percentage"], "resetsAt": number(window.get("resets_at"))}


def context_tokens(context):
    """Tokens the last request filled the context window with, or None before the first one."""
    usage = context.get("current_usage")
    if not isinstance(usage, dict):
        return None
    parts = [number(usage.get(key)) for key in
             ("input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens")]
    return None if all(part is None for part in parts) else sum(part or 0 for part in parts)


def build_status(data):
    """What the tool bar meters and their dialog show, taken from Claude Code's status line JSON."""
    context = data.get("context_window") if isinstance(data.get("context_window"), dict) else {}
    model = data.get("model") if isinstance(data.get("model"), dict) else {}
    cost = data.get("cost") if isinstance(data.get("cost"), dict) else {}
    effort = data.get("effort") if isinstance(data.get("effort"), dict) else {}
    limits = data.get("rate_limits")
    return {
        "updated": int(time.time()),
        "model": model.get("display_name") if isinstance(model.get("display_name"), str) else None,
        "context": {"percent": number(context.get("used_percentage")),
                    "size": number(context.get("context_window_size")),
                    "tokens": context_tokens(context)},
        "effort": effort.get("level") if isinstance(effort.get("level"), str) else None,
        "session": {"costUsd": number(cost.get("total_cost_usd")),
                    "durationMs": number(cost.get("total_duration_ms")),
                    "linesAdded": number(cost.get("total_lines_added")),
                    "linesRemoved": number(cost.get("total_lines_removed"))},
        "usage": {"fiveHour": limit_window(limits, "five_hour"),
                  "sevenDay": limit_window(limits, "seven_day")},
    }


def save(status, directory, name):
    """Write the file in one step, so a reader never sees half of it."""
    os.makedirs(directory, mode=0o700, exist_ok=True)
    path = os.path.join(directory, name + ".json")
    temporary = "%s.%d.tmp" % (path, os.getpid())
    fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        json.dump(status, handle)
    os.replace(temporary, path)


def summary(status):
    parts = []
    if status["context"]["percent"] is not None:
        parts.append("ctx %d%%" % round(status["context"]["percent"]))
    for label, key in (("5h", "fiveHour"), ("7d", "sevenDay")):
        if status["usage"][key]:
            parts.append("%s %d%%" % (label, round(status["usage"][key]["percent"])))
    return " · ".join(parts)


def run_next(command, raw):
    """Output of the user's own status line command, or None if it fails."""
    try:
        result = subprocess.run(command, shell=True, input=raw, capture_output=True, text=True,
                                timeout=NEXT_TIMEOUT_SECONDS)
    except (OSError, subprocess.SubprocessError):
        return None
    return result.stdout.rstrip("\n") if result.returncode == 0 else None


def main():
    raw = sys.stdin.read()
    conf = read_conf(CONF_PATH)
    try:
        data = json.loads(raw)
    except ValueError:
        data = {}
    status = build_status(data if isinstance(data, dict) else {})
    directory = conf.get("STATUS_DIR")
    name = file_name_for(tmux_session_name(), conf.get("SESSION", "claude-web"))
    if directory and name:
        try:
            save(status, directory, name)
        except OSError:
            pass
    if directory and (status["usage"]["fiveHour"] or status["usage"]["sevenDay"]):
        try:
            save({"updated": status["updated"], "usage": status["usage"]}, directory, SHARED_USAGE_FILE)
        except OSError:
            pass
    line = run_next(conf["STATUSLINE_NEXT"], raw) if conf.get("STATUSLINE_NEXT") else None
    print(line if line is not None else summary(status))


if __name__ == "__main__":
    main()
