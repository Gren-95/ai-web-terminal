#!/bin/sh
# Runs on the HOST as root (entered with nsenter from the claude-web container).
# Attaches the browser tab to a tmux session, creating it if needed. The session
# lives in its own systemd scope, so it survives a restart of the container.
#
# Settings: copy start.conf.example to start.conf next to this script.
WORKDIR=/root
SESSION=claude-web
EXTRA_PATH=/root/.local/bin
ON_ATTACH=
CONF="$(dirname "$0")/start.conf"
[ -f "$CONF" ] && . "$CONF"

export HOME=/root USER=root LOGNAME=root
export PATH="$EXTRA_PATH:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
export LANG=C.UTF-8 TERM=xterm-256color
SHELL=$(getent passwd root | cut -d: -f7)
export SHELL
cd "$WORKDIR" || exit 1
if ! tmux has-session -t "$SESSION" 2>/dev/null; then
	# When Claude exits, leave a root shell in the window instead of closing it.
	CMD="claude; exec $SHELL -l"
	systemd-run --scope --quiet --collect --unit "$SESSION-tmux" \
		tmux new-session -d -s "$SESSION" -c "$WORKDIR" "$CMD" 2>/dev/null ||
		tmux new-session -d -s "$SESSION" -c "$WORKDIR" "$CMD"
	tmux set-option -t "$SESSION" mouse on
	tmux set-option -t "$SESSION" history-limit 50000
fi
if [ -n "$ON_ATTACH" ]; then
	# TTYD_USER is the login name the auth proxy passed to ttyd.
	( CLAUDE_WEB_USER="${TTYD_USER:-unknown}" CLAUDE_WEB_SESSION="$SESSION" \
		sh -c "$ON_ATTACH" >/dev/null 2>&1 & )
fi
exec tmux attach-session -t "$SESSION"
