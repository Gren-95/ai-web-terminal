#!/bin/sh
# Runs on the HOST as root (entered with nsenter from the claude-web container).
# Attaches the browser tab to a tmux session, creating it if needed. The tmux server
# lives in its own systemd scope, so sessions survive a restart of the container.
#
# usage: start.sh [name]    attach to the session called name (default session if empty)
#        start.sh --list    print "name<TAB>attached clients" for each session
#
# The name comes from the page URL (?arg=name), so it is checked before use.
# Settings: copy start.conf.example to start.conf next to this script (host/).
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

if [ "$1" = "--list" ]; then
	tmux list-sessions -F '#{session_name}	#{session_attached}' 2>/dev/null |
		while IFS='	' read -r name attached; do
			case "$name" in
				"$SESSION") printf '\t%s\n' "$attached" ;;
				"$SESSION"-*) printf '%s\t%s\n' "${name#"$SESSION"-}" "$attached" ;;
			esac
		done
	exit 0
fi

NAME="$1"
case "$NAME" in
	*[!A-Za-z0-9_]*)
		echo "Session names may only contain letters, digits and underscores."
		exit 1
		;;
esac
if [ "${#NAME}" -gt 32 ]; then
	echo "Session names may be at most 32 characters long."
	exit 1
fi
SCOPE="$SESSION-tmux"
if [ -n "$NAME" ]; then
	# NAME is safe to use in a variable name: it passed the check above.
	eval "NAMED_WORKDIR=\${WORKDIR_$NAME:-}"
	WORKDIR="${NAMED_WORKDIR:-$WORKDIR}"
	SESSION="$SESSION-$NAME"
fi
cd "$WORKDIR" || exit 1
if ! tmux has-session -t "$SESSION" 2>/dev/null; then
	# When Claude exits, leave a root shell in the window instead of closing it.
	CMD="claude; exec $SHELL -l"
	# The first session starts the tmux server inside the scope; later ones join it.
	systemd-run --scope --quiet --collect --unit "$SCOPE" \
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
