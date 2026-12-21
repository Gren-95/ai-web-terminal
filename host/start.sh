#!/bin/sh
# Runs on the HOST as root (entered with nsenter from the claude-web container).
# Attaches the browser tab to a tmux session, creating it if needed. The tmux server
# lives in its own systemd scope, so sessions survive a restart of the container.
#
# usage: start.sh [name]             attach to the session called name (default if empty)
#        start.sh --list             print name, attached clients, last activity (epoch)
#                                    and working directory, tab separated, per session
#        start.sh --kill name        end a session
#        start.sh --rename old new   rename a session
#
# The name comes from the page URL (?arg=name), so it is checked before use.
# Settings: copy start.conf.example to start.conf next to this script (host/).
# This script inherits the container's environment through nsenter. Keep the login name
# the auth proxy passed to ttyd, then drop the container's settings, so they do not end
# up in the tmux session and in every shell and program started there.
# The proxy may add the visitor's address and port, and the browser's trusted-device key (see
# TRUSTED_DEVICES): "name|address|port" or "name|address|port|key".
WEB_USER="${TTYD_USER:-unknown}"
# ttyd sets TTYD_USER for every browser tab. Only the upload server, which never sets it, may
# list, end or rename sessions: from a tab, ?arg=--kill in a link would end a session.
VIA_TTYD=${TTYD_USER+yes}
WEB_ADDRESS= WEB_PORT= WEB_DEVICE=
# The key is 64 hex digits, or empty when the browser has none.
case "$WEB_USER" in
	*"|"*"|"*"|"*)
		LAST_FIELD=${WEB_USER##*|}
		case "$LAST_FIELD" in
			"") WEB_USER=${WEB_USER%|*} ;;
			*[!0-9a-f]*) ;;
			*)
				if [ "${#LAST_FIELD}" -eq 64 ]; then
					WEB_DEVICE=$LAST_FIELD
					WEB_USER=${WEB_USER%|*}
				fi
				;;
		esac
		;;
esac
case "$WEB_USER" in
	*"|"*"|"*)
		WEB_PORT=$(printf '%s' "${WEB_USER##*|}" | tr -cd '0-9' | cut -c1-5)
		WEB_USER=${WEB_USER%|*}
		WEB_ADDRESS=$(printf '%s' "${WEB_USER##*|}" | tr -cd '0-9A-Fa-f.:' | cut -c1-45)
		WEB_USER=${WEB_USER%|*}
		;;
esac
unset TTYD_USER UPLOAD_DIR UPLOAD_ROOTS DOWNLOAD_ROOTS ALLOWED_ORIGIN AUTH_HEADER \
	AUDIT_LOG STATUS_DIR START_SCRIPT IDLE_MINUTES KEEP_DAYS MAX_ZIP_MB \
	PASTE_SOCKET TTYD_SOCKET TRUSTED_DEVICES LAST_FIELD

# Whether the browser is one marked as trusted in the menu: the SHA-256 of its key is a line
# of TRUSTED_DEVICES (written by the upload server). Only the digest is kept there.
is_trusted() {
	[ -n "$WEB_DEVICE" ] && [ -n "$TRUSTED_DEVICES" ] && [ -f "$TRUSTED_DEVICES" ] || return 1
	DEVICE_DIGEST=$(printf '%s' "$WEB_DEVICE" | sha256sum | cut -c1-64)
	grep -q "^$DEVICE_DIGEST	" "$TRUSTED_DEVICES"
}

WORKDIR=/root
SESSION=claude-web
EXTRA_PATH=/root/.local/bin
ON_ATTACH=
AUDIT_LOG=
STATUS_DIR=
STATUSLINE_NEXT=
CONF="$(dirname "$0")/start.conf"
[ -f "$CONF" ] && . "$CONF"

export HOME=/root USER=root LOGNAME=root
export PATH="$EXTRA_PATH:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
export LANG=C.UTF-8 TERM=xterm-256color
SHELL=$(getent passwd root | cut -d: -f7)
export SHELL

# Session names come from the page, so they are checked before any use.
check_name() {
	case "$1" in
		*[!A-Za-z0-9_]*)
			echo "Session names may only contain letters, digits and underscores."
			exit 1
			;;
	esac
	if [ "${#1}" -gt 32 ]; then
		echo "Session names may be at most 32 characters long."
		exit 1
	fi
}

# tmux name of a session: the default one has no suffix.
full_name() {
	if [ -n "$1" ]; then
		printf '%s-%s' "$SESSION" "$1"
	else
		printf '%s' "$SESSION"
	fi
}

case "$1" in
	--*)
		if [ -n "$VIA_TTYD" ]; then
			echo "Sessions are listed, ended and renamed from the menu, not from the address."
			exit 1
		fi
		;;
esac

case "$1" in
	--list)
		tmux list-sessions -F '#{session_name}	#{session_attached}	#{session_activity}	#{session_path}' 2>/dev/null |
			while IFS='	' read -r name attached activity path; do
				case "$name" in
					"$SESSION") printf '\t%s\t%s\t%s\n' "$attached" "$activity" "$path" ;;
					"$SESSION"-*) printf '%s\t%s\t%s\t%s\n' "${name#"$SESSION"-}" "$attached" "$activity" "$path" ;;
				esac
			done
		exit 0
		;;
	--kill)
		check_name "$2"
		# "=" makes tmux match the name exactly instead of by prefix.
		exec tmux kill-session -t "=$(full_name "$2")"
		;;
	--rename)
		check_name "$2"
		check_name "$3"
		if [ -z "$2" ] || [ -z "$3" ]; then
			echo "The default session cannot be renamed, and the new name cannot be empty."
			exit 1
		fi
		if tmux has-session -t "=$(full_name "$3")" 2>/dev/null; then
			echo "A session with that name already exists."
			exit 1
		fi
		exec tmux rename-session -t "=$(full_name "$2")" "$(full_name "$3")"
		;;
esac

NAME="$1"
check_name "$NAME"
SCOPE="$SESSION-tmux"
if [ -n "$NAME" ]; then
	# NAME is safe to use in a variable name: it passed the check above.
	eval "NAMED_WORKDIR=\${WORKDIR_$NAME:-}"
	WORKDIR="${NAMED_WORKDIR:-$WORKDIR}"
	SESSION="$SESSION-$NAME"
fi
cd "$WORKDIR" || exit 1
# "=" makes tmux match the name exactly; without it "claude-web" would also match
# "claude-web-blog".
if ! tmux has-session -t "=$SESSION" 2>/dev/null; then
	# When Claude exits, leave a root shell in the window instead of closing it.
	CMD="claude; exec $SHELL -l"
	# The first session starts the tmux server inside the scope; later ones join it.
	systemd-run --scope --quiet --collect --unit "$SCOPE" \
		tmux new-session -d -s "$SESSION" -c "$WORKDIR" "$CMD" 2>/dev/null ||
		tmux new-session -d -s "$SESSION" -c "$WORKDIR" "$CMD"
	tmux set-option -t "=$SESSION:" mouse on
	tmux set-option -t "=$SESSION:" history-limit 50000
fi
TRUSTED=false
if is_trusted; then
	TRUSTED=true
fi
if [ -n "$AUDIT_LOG" ]; then
	# Same file and line format as the upload server. The login name comes from a
	# request header, so only harmless characters are kept.
	AUDIT_USER=$(printf '%s' "$WEB_USER" | tr -cd 'A-Za-z0-9._@-' | cut -c1-100)
	( umask 077; printf '{"time": "%s", "user": "%s", "action": "attach", "session": "%s", "address": "%s", "trusted": %s}\n' \
		"$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$AUDIT_USER" "$NAME" "$WEB_ADDRESS" "$TRUSTED" >> "$AUDIT_LOG" )
fi
# A trusted device attaches without the message; every other one sends it.
if [ -n "$ON_ATTACH" ] && [ "$TRUSTED" = false ]; then
	( CLAUDE_WEB_USER="$WEB_USER" CLAUDE_WEB_SESSION="$SESSION" \
		CLAUDE_WEB_ADDRESS="$WEB_ADDRESS" CLAUDE_WEB_PORT="$WEB_PORT" \
		sh -c "$ON_ATTACH" >/dev/null 2>&1 & )
fi
exec tmux attach-session -t "=$SESSION"
