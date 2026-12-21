#!/bin/sh
# An ON_ATTACH command: a message for every browser that attaches, except from allowed devices.
#
# In host/start.conf:
#   ON_ATTACH=/srv/claude-web/host/on-attach.example.sh
#   ALLOWED_DEVICES=/srv/claude-web/log/allowed-devices
#   SEEN_DEVICES=/srv/claude-web/log/seen-devices
# and the ntfy topic below (or change send() for Telegram, mail and so on).
#
# A device is recognised by its Tailscale name, else its MAC address on the local network, else
# its address. That is what the message names, what this script notes in SEEN_DEVICES for the
# menu's Devices tab, and what an entry in ALLOWED_DEVICES matches.
NTFY_TOPIC_URL=${NTFY_TOPIC_URL:-https://ntfy.sh/your-topic}

send() {
	curl -s -m 10 -o /dev/null -d "$1" "$NTFY_TOPIC_URL"
}

address=$CLAUDE_WEB_ADDRESS
device= mac=
case "$address" in
	100.*) device=$(tailscale status 2>/dev/null | awk -v ip="$address" '$1 == ip { print $2; exit }') ;;
esac
mac=$(ip neigh show "$address" 2>/dev/null | awk '$5 ~ /:/ { print $5; exit }')
entry=$(printf '%s' "${device:-${mac:-$address}}" | tr 'A-Z' 'a-z' | tr -cd 'a-z0-9.:_-')
where="$address${device:+, $device}${mac:+, MAC $mac}"

allowed=false
if [ -n "$entry" ] && [ -f "$CLAUDE_WEB_ALLOWED_DEVICES" ]; then
	while read -r listed _; do
		case "$listed" in "" | "#"*) continue ;; esac
		if [ "$(printf '%s' "$listed" | tr 'A-Z' 'a-z')" = "$entry" ]; then
			allowed=true
			break
		fi
	done < "$CLAUDE_WEB_ALLOWED_DEVICES"
fi

if [ -n "$CLAUDE_WEB_SEEN_DEVICES" ] && [ -n "$entry" ]; then
	( umask 077; printf '{"time": "%s", "entry": "%s", "where": "%s", "allowed": %s}\n' \
		"$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$entry" "$(printf '%s' "$where" | tr -cd 'A-Za-z0-9.:_, -')" "$allowed" \
		>> "$CLAUDE_WEB_SEEN_DEVICES" )
fi

[ "$allowed" = true ] && exit 0
send "claude-web: $CLAUDE_WEB_USER attached to $CLAUDE_WEB_SESSION from $where. Yours? Allow $entry in the menu's Devices tab."
