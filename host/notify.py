#!/usr/bin/env python3
"""Claude Code hook for ai-web-terminal: what each session is doing, and Telegram messages.

As a hook (Claude Code pipes a JSON description of the event to it) it notes whether the session
works, waits for you or is idle, which the page's Sessions dialog shows. With TELEGRAM_FILE set
it also sends a message when Claude needs you, or is done after working for a while. Only
sessions of the web terminal count. It also notes which picture files Claude read, so the page can
show them in full. The messages name the session; they never hold what was said.

By hand, or in ON_ATTACH, it sends any text:

    notify.py send "Hello"

Settings come from start.conf next to this script: SESSION, STATUS_DIR, TELEGRAM_FILE, PAGE_URL
and NOTIFY_AFTER_SECONDS. docs/usage.md has the hooks for Claude Code's settings.json.
"""
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.realpath(__file__)))
import statusline  # noqa: E402  (its folder has to be on the path first)

CONF_PATH = statusline.CONF_PATH
API_URL = "https://api.telegram.org"
SEND_TIMEOUT_SECONDS = 10
# A message waits this long, and is dropped when the session has moved on by then: you were there.
GRACE_SECONDS = 20
# While somebody uses the web terminal, in any session, a message waits until they have done
# nothing for this long. Anything they do after the event drops it: they were there to see it.
AWAY_SECONDS = 180
DEFAULT_NOTIFY_AFTER_SECONDS = 60
# The page's switch in the menu: this file is there while the messages are off.
OFF_FILE = "telegram.off"
QUESTION_TOOLS = ("AskUserQuestion", "ExitPlanMode")
PICTURE_ENDS = (".png", ".jpg", ".jpeg", ".gif", ".webp")
MAX_PICTURES = 30
WAITING_NOTIFICATIONS = ("permission_prompt", "elicitation_dialog")


def state_path(directory, name):
    return os.path.join(directory, name + ".state")


def read_state(path):
    try:
        with open(path, encoding="utf-8") as handle:
            state = json.load(handle)
    except (OSError, ValueError):
        return {}
    return state if isinstance(state, dict) else {}


def write_state(path, state):
    """In one step, so a reader never sees half of it."""
    os.makedirs(os.path.dirname(path), mode=0o700, exist_ok=True)
    temporary = "%s.%d.tmp" % (path, os.getpid())
    fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        json.dump(state, handle)
    os.replace(temporary, path)


def next_state(event, before, now):
    """The state after an event: a dict, None to forget the session, or before if nothing changed.
    "since" is when the state began, "started" when Claude began to work."""
    kind = event.get("hook_event_name")
    current = before.get("state")
    if kind == "SessionEnd":
        return None
    if kind == "UserPromptSubmit":
        return {"state": "working", "since": now, "started": now}
    if kind == "PreToolUse" and event.get("tool_name") in QUESTION_TOOLS or \
            kind == "Notification" and event.get("notification_type") in WAITING_NOTIFICATIONS:
        if current == "waiting":
            return before
        return {"state": "waiting", "since": now, "started": before.get("started", now)}
    if kind in ("PostToolUse", "PostToolUseFailure") and current != "working":
        # Answered; or at work again by itself, after a background task.
        started = before.get("started", now) if current == "waiting" else now
        return {"state": "working", "since": now, "started": started}
    # Compacting starts a session too, in the middle of the work.
    if kind == "Stop" or kind == "SessionStart" and event.get("source") != "compact" or \
            kind == "Notification" and event.get("notification_type") == "idle_prompt":
        if current == "idle":
            return before
        # Done with something, so there is an answer to read; not so when it just started.
        return {"state": "idle", "since": now, "started": before.get("started", now), "isDone": kind == "Stop"}
    return before


def note_picture(event, directory, name, now):
    """Keeps the paths of the pictures Claude read last: the terminal only gets small copies."""
    given = event.get("tool_input")
    path = given.get("file_path") if isinstance(given, dict) else None
    if event.get("hook_event_name") != "PostToolUse" or event.get("tool_name") != "Read" or \
            not isinstance(path, str) or not path.lower().endswith(PICTURE_ENDS):
        return
    path = os.path.normpath(os.path.join(event.get("cwd") or "/", path))
    noted = os.path.join(directory, name + ".pictures")
    before = [one for one in read_state(noted).get("pictures", []) if one["path"] != path]
    write_state(noted, {"pictures": (before + [{"path": path, "read": now}])[-MAX_PICTURES:]})


def duration(seconds):
    minutes = round(seconds / 60)
    if minutes < 1:
        return "%d s" % seconds
    return "%d min" % minutes if minutes < 60 else "%d h %d min" % (minutes // 60, minutes % 60)


def message_for(event, state, name, conf):
    """The message an event calls for, or None."""
    session = "the default session" if name == statusline.DEFAULT_FILE else "session " + name
    if state["state"] == "waiting":
        what = "has a question for you" if event.get("tool_name") == "AskUserQuestion" else \
            "has a plan for you to approve" if event.get("tool_name") == "ExitPlanMode" else "needs your permission"
        text = "Claude %s in %s." % (what, session)
    elif event.get("hook_event_name") == "Stop":
        worked = state["since"] - state["started"]
        try:
            least = int(conf.get("NOTIFY_AFTER_SECONDS") or DEFAULT_NOTIFY_AFTER_SECONDS)
        except ValueError:
            least = DEFAULT_NOTIFY_AFTER_SECONDS
        if worked < least:
            return None
        text = "Claude is done in %s, after %s." % (session, duration(worked))
    else:
        return None
    page = conf.get("PAGE_URL", "").rstrip("/")
    if page:
        # Also for the default session: without a name the page opens the device's own one.
        text += "\n%s/?arg=%s" % (page, "" if name == statusline.DEFAULT_FILE else name)
    return text


def send(text, conf):
    """Sends a Telegram message. Raises OSError or ValueError with a reason that holds no token."""
    keys = statusline.read_conf(conf.get("TELEGRAM_FILE", ""))
    token, chat = keys.get("TELEGRAM_TOKEN", "").strip(), keys.get("TELEGRAM_CHAT_ID", "").strip()
    if not token or not chat:
        raise ValueError("TELEGRAM_FILE has to name a file that sets TELEGRAM_TOKEN and TELEGRAM_CHAT_ID")
    body = urllib.parse.urlencode({"chat_id": chat, "text": text,
                                   "link_preview_options": '{"is_disabled": true}'}).encode()
    try:
        with urllib.request.urlopen("%s/bot%s/sendMessage" % (API_URL, token), body, SEND_TIMEOUT_SECONDS):
            pass
    except urllib.error.HTTPError as error:
        raise OSError("Telegram refused the message (%d)" % error.code) from None


def runs_in_pane():
    """Whether this Claude Code runs inside the pane its environment names. A background session
    keeps the environment of the terminal it was started from, but does not run there."""
    try:
        result = subprocess.run(["tmux", "display-message", "-p", "-t", os.environ.get("TMUX_PANE", ""), "#{pane_pid}"],
                                capture_output=True, text=True, timeout=statusline.TMUX_TIMEOUT_SECONDS)
        wanted, pid = int(result.stdout), os.getppid()
        while pid > 1 and pid != wanted:
            with open("/proc/%d/stat" % pid, encoding="utf-8", errors="replace") as handle:
                # The program's name, in brackets, may hold spaces.
                pid = int(handle.read().rpartition(")")[2].split()[1])
        return pid == wanted
    except (OSError, ValueError, IndexError, subprocess.SubprocessError):
        return False


def last_input(base):
    """When somebody last pressed or typed something in a session of the web terminal; 0 when no
    page is open."""
    try:
        result = subprocess.run(["tmux", "list-clients", "-F", "#{client_activity} #{session_name}"],
                                capture_output=True, text=True, timeout=statusline.TMUX_TIMEOUT_SECONDS)
    except (OSError, subprocess.SubprocessError):
        return 0
    times = [0]
    for line in result.stdout.splitlines():
        activity, _, session = line.partition(" ")
        if activity.isdigit() and statusline.file_name_for(session, base):
            times.append(int(activity))
    return max(times)


def is_worth_sending(path, state, base):
    """Waits until nobody is at the web terminal; False when somebody saw it for themselves."""
    while True:
        time.sleep(GRACE_SECONDS)
        last = last_input(base)
        if read_state(path) != state or last > state["since"]:
            return False
        if time.time() - last >= AWAY_SECONDS:
            return True


def send_later(text, path, state, conf):
    """In a process of its own, as Claude Code waits for its hooks."""
    if os.fork():
        return
    try:
        os.setsid()
        nothing = os.open(os.devnull, os.O_RDWR)
        for stream in (0, 1, 2):
            os.dup2(nothing, stream)
        if is_worth_sending(path, state, conf.get("SESSION", "claude-web")):
            send(text, conf)
    except (OSError, ValueError):
        pass
    finally:
        os._exit(0)


def on_event(event, conf):
    directory = conf.get("STATUS_DIR")
    name = statusline.file_name_for(statusline.tmux_session_name(), conf.get("SESSION", "claude-web"))
    # A subagent's tools say nothing about the session, except when they need permission.
    is_subagent_tool = event.get("agent_id") and event.get("hook_event_name") != "Notification"
    if not directory or not name or is_subagent_tool or not runs_in_pane():
        return
    note_picture(event, directory, name, int(time.time()))
    path = state_path(directory, name)
    before = read_state(path)
    state = next_state(event, before, int(time.time()))
    if state is None:
        if os.path.exists(path):
            os.remove(path)
        return
    if state == before:
        return
    write_state(path, state)
    text = message_for(event, state, name, conf)
    if text and conf.get("TELEGRAM_FILE") and not os.path.exists(os.path.join(directory, OFF_FILE)):
        send_later(text, path, state, conf)


def main(arguments):
    conf = statusline.read_conf(CONF_PATH)
    if arguments:
        if len(arguments) != 2 or arguments[0] != "send":
            print('usage: notify.py send "text"', file=sys.stderr)
            return 2
        try:
            send(arguments[1], conf)
        except (OSError, ValueError) as error:
            print("Not sent: %s" % error, file=sys.stderr)
            return 1
        return 0
    # Never an error for Claude Code: a hook that fails would show up in the conversation.
    try:
        event = json.loads(sys.stdin.read())
        if isinstance(event, dict):
            on_event(event, conf)
    except (OSError, ValueError):
        pass
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
