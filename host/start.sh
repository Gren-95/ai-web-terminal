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
#        start.sh --new name agent   start a session running that agent (not attached)
#        start.sh --agents           print id, installed (1/0) and place among the chosen (1 the
#                                    default, 0 not chosen) per known agent
#        start.sh --choose id...     save the agents chosen for this server, the first the default
#        start.sh --wait-for-page session   (used in a new session) wait until its page is there
#
# The name comes from the page URL (?arg=name), so it is checked before use.
# Settings: copy start.conf.example to start.conf next to this script (host/).
# This script inherits the container's environment through nsenter. Keep the login name
# the auth proxy passed to ttyd, then drop the container's settings, so they do not end
# up in the tmux session and in every shell and program started there.
# The proxy may add the visitor's address and port: "name|address|port".
WEB_USER="${TTYD_USER:-unknown}"
# ttyd sets TTYD_USER for every browser tab. Only the upload server, which never sets it, may
# list, end or rename sessions: from a tab, ?arg=--kill in a link would end a session.
VIA_TTYD=${TTYD_USER+yes}
WEB_ADDRESS= WEB_PORT=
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
	PASTE_SOCKET TTYD_SOCKET ALLOWED_DEVICES SEEN_DEVICES

WORKDIR=/root
SESSION=claude-web
EXTRA_PATH=/root/.local/bin
ON_ATTACH=
AUDIT_LOG=
STATUS_DIR=
STATUSLINE_NEXT=
AGENTS_FILE="$(dirname "$0")/agents"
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

# The terminal AI agents a session can run: id and the command that starts it. In start.conf,
# AGENT_COMMAND_<id> replaces the command (options, a full path). The ids, names and usage
# commands the page shows are in src/upload_server.py (AGENTS); keep the two lists in step.
KNOWN_AGENTS="claude codex gemini copilot opencode qwen grok amp crush aider"

is_known_agent() {
	case " $KNOWN_AGENTS " in
		*" $1 "*) [ -n "$1" ] ;;
		*) return 1 ;;
	esac
}

# Only for a known id: it becomes part of a variable name.
agent_command() {
	eval "override=\${AGENT_COMMAND_$1:-}"
	if [ -n "$override" ]; then
		printf '%s' "$override"
		return
	fi
	# Each agent starts with a command named as its id.
	printf '%s' "$1"
}

# The agents chosen for this server (AGENTS_FILE, one id per line), the first one the default.
chosen_agents() {
	[ -f "$AGENTS_FILE" ] || return 0
	while read -r id _; do
		is_known_agent "$id" && printf '%s\n' "$id"
	done < "$AGENTS_FILE"
}

# Until agents are chosen, a session runs Claude Code, as it always did.
default_agent() {
	first=$(chosen_agents | head -n 1)
	printf '%s' "${first:-claude}"
}

# Whether Claude Code in this directory has its wheel acceleration off (wheelScrollAccelerationEnabled
# in its settings, the closest file first), so the page can scroll it by exact lines. Claude Code reads
# that only as it starts: one that has run for $2 seconds must have started after the file was saved.
scrolls_evenly() {
	for file in "$1/.claude/settings.local.json" "$1/.claude/settings.json" "$HOME/.claude/settings.json"; do
		value=$(sed -n 's/.*"wheelScrollAccelerationEnabled"[[:space:]]*:[[:space:]]*\([a-z]*\).*/\1/p' "$file" 2>/dev/null | head -n 1)
		[ -z "$value" ] || break
	done
	[ "$value" = false ] && [ "$(stat -c %Y "$file")" -le $(($(date +%s) - $2)) ]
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
		# After the session's own activity: when its window last changed, and whether
		# Claude Code runs in it (1 or 0; 2 if it also scrolls one line per wheel step, see
		# scrolls_evenly). tmux itself may name the shell that started it.
		# The agent comes last: a path could hold a tab, an agent id cannot. It is read with an
		# "a" in front: read joins tabs as it does spaces, so an empty field would vanish.
		tmux list-sessions -F '#{session_name}	#{session_attached}	#{session_activity}	#{window_activity}	#{pane_tty}	a#{@agent}	#{session_path}' 2>/dev/null |
			while IFS='	' read -r name attached activity output tty agent path; do
				# For how many seconds, the longest if there are several.
				age=$(ps -o comm=,etimes= -t "${tty#/dev/}" 2>/dev/null | awk '$1 == "claude" && $2 + 0 >= age + 0 { age = $2 } END { print age }')
				[ -n "$age" ] && runs=1 || runs=0
				[ "$runs" = 0 ] || ! scrolls_evenly "$path" "$age" || runs=2
				agent=${agent#a}
				case "$name" in
					"$SESSION") printf '\t%s\t%s\t%s\t%s\t%s\t%s\n' "$attached" "$activity" "$output" "$runs" "$path" "$agent" ;;
					"$SESSION"-*) printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "${name#"$SESSION"-}" "$attached" "$activity" "$output" "$runs" "$path" "$agent" ;;
				esac
			done
		exit 0
		;;
	--agents)
		chosen=$(chosen_agents)
		for id in $KNOWN_AGENTS; do
			program=$(agent_command "$id")
			installed=0
			command -v "${program%% *}" >/dev/null 2>&1 && installed=1
			# Its place among the chosen ones: 1 is the default, 0 not chosen.
			place=$(printf '%s\n' "$chosen" | grep -n -x -m 1 "$id" | cut -d: -f1)
			printf '%s\t%s\t%s\n' "$id" "$installed" "${place:-0}"
		done
		exit 0
		;;
	--choose)
		shift
		if [ "$#" -eq 0 ]; then
			echo "Choose at least one agent."
			exit 1
		fi
		for id in "$@"; do
			if ! is_known_agent "$id"; then
				echo "Unknown agent: $(printf '%s' "$id" | tr -cd 'a-z0-9' | cut -c1-20)"
				exit 1
			fi
		done
		printf '%s\n' "$@" > "$AGENTS_FILE.new" && mv "$AGENTS_FILE.new" "$AGENTS_FILE"
		exit
		;;
	--wait-for-page)
		# An agent asks once, as it starts, which terminal it is in, and shows no pictures when
		# tmux cannot tell yet. So wait for the page to attach and give its name: ten seconds at
		# most, and one and a half for a terminal that never tells.
		tries=0 unnamed=0
		while [ "$tries" -lt 100 ] && [ "$unnamed" -lt 15 ]; do
			terminals=$(tmux list-clients -t "=$2" -F 'name=#{client_termtype}' 2>/dev/null)
			if printf '%s\n' "$terminals" | grep -q '^name=.'; then
				exit 0
			fi
			[ -z "$terminals" ] || unnamed=$((unnamed + 1))
			tries=$((tries + 1))
			sleep 0.1
		done
		exit 0
		;;
	--kill)
		check_name "$2"
		# "=" makes tmux match the name exactly instead of by prefix.
		tmux kill-session -t "=$(full_name "$2")" || exit 1
		# Its numbers and state (host/statusline.py, host/notify.py) end with it.
		[ -z "$STATUS_DIR" ] || rm -f "$STATUS_DIR/${2:-_default}.json" "$STATUS_DIR/${2:-_default}.state" "$STATUS_DIR/${2:-_default}.pictures"
		exit 0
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
		tmux rename-session -t "=$(full_name "$2")" "$(full_name "$3")" || exit 1
		for kind in json state pictures; do
			[ ! -f "$STATUS_DIR/$2.$kind" ] || mv -f "$STATUS_DIR/$2.$kind" "$STATUS_DIR/$3.$kind"
		done
		exit 0
		;;
esac

SCOPE="$SESSION-tmux"
AGENT=
NEW_ONLY=
if [ "$1" = "--new" ]; then
	NEW_ONLY=yes
	AGENT="$3"
	# A session that runs an agent nobody chose here is not started (any known one until a
	# choice is saved).
	if ! is_known_agent "$AGENT" || { [ -n "$(chosen_agents)" ] && ! chosen_agents | grep -qx "$AGENT"; }; then
		echo "That agent is not one chosen for this server."
		exit 1
	fi
	shift
fi
NAME="$1"
check_name "$NAME"
if [ -n "$NAME" ]; then
	# NAME is safe to use in a variable name: it passed the check above.
	eval "NAMED_WORKDIR=\${WORKDIR_$NAME:-}"
	WORKDIR="${NAMED_WORKDIR:-$WORKDIR}"
	SESSION="$SESSION-$NAME"
fi
cd "$WORKDIR" || exit 1

# Pictures in the terminal (src/web/pictures.js): tmux has to pass them on to the page, and to tell
# the program when the page has the focus, which makes Claude Code send its pictures again. Also for
# sessions that run already; a tmux without these options (before 3.3) goes on without pictures.
allow_pictures() {
	tmux set-option -s focus-events on 2>/dev/null
	tmux set-option -w -t "=$SESSION:" allow-passthrough on 2>/dev/null
	return 0
}
# "=" makes tmux match the name exactly; without it "claude-web" would also match
# "claude-web-blog".
if tmux has-session -t "=$SESSION" 2>/dev/null; then
	if [ -n "$AGENT" ]; then
		echo "A session with that name already exists."
		exit 1
	fi
else
	AGENT="${AGENT:-$(default_agent)}"
	# When the agent exits, leave a root shell in the window instead of closing it.
	CMD="sh '$(readlink -f "$0")' --wait-for-page '$SESSION'; $(agent_command "$AGENT"); exec $SHELL -l"
	# The first session starts the tmux server inside the scope; later ones join it.
	systemd-run --scope --quiet --collect --unit "$SCOPE" \
		tmux new-session -d -s "$SESSION" -c "$WORKDIR" "$CMD" 2>/dev/null ||
		tmux new-session -d -s "$SESSION" -c "$WORKDIR" "$CMD"
	tmux set-option -t "=$SESSION:" @agent "$AGENT"
	tmux set-option -t "=$SESSION:" mouse on
	tmux set-option -t "=$SESSION:" history-limit 50000
fi
allow_pictures
# --new only starts the session; the page then opens it.
[ -z "$NEW_ONLY" ] || exit 0
if [ -n "$AUDIT_LOG" ]; then
	# Same file and line format as the upload server. The login name comes from a
	# request header, so only harmless characters are kept.
	AUDIT_USER=$(printf '%s' "$WEB_USER" | tr -cd 'A-Za-z0-9._@-' | cut -c1-100)
	( umask 077; printf '{"time": "%s", "user": "%s", "action": "attach", "session": "%s", "address": "%s"}\n' \
		"$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$AUDIT_USER" "$NAME" "$WEB_ADDRESS" >> "$AUDIT_LOG" )
fi
if [ -n "$ON_ATTACH" ]; then
	# The command decides about allowed devices itself (it knows how to recognise one); it gets
	# the list and where to note what it saw.
	( CLAUDE_WEB_USER="$WEB_USER" CLAUDE_WEB_SESSION="$SESSION" \
		CLAUDE_WEB_ADDRESS="$WEB_ADDRESS" CLAUDE_WEB_PORT="$WEB_PORT" \
		CLAUDE_WEB_ALLOWED_DEVICES="$ALLOWED_DEVICES" CLAUDE_WEB_SEEN_DEVICES="$SEEN_DEVICES" \
		sh -c "$ON_ATTACH" >/dev/null 2>&1 & )
fi
# The page can follow links in the text (src/web/links.js); tmux drops them unless told so. A tmux
# that does not know the option goes on without.
if tmux -T hyperlinks -V >/dev/null 2>&1; then
	exec tmux -T hyperlinks attach-session -t "=$SESSION"
fi
exec tmux attach-session -t "=$SESSION"
