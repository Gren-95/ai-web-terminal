#!/bin/sh
# Container health: both unix sockets must answer. Used by the Dockerfile HEALTHCHECK.
TTYD_SOCKET="${TTYD_SOCKET:-/sock/ttyd.sock}"
PASTE_SOCKET="${PASTE_SOCKET:-/sock/paste.sock}"
AUTH_HEADER="${AUTH_HEADER:-Remote-User}"

curl -sf -m 4 -o /dev/null --unix-socket "$PASTE_SOCKET" http://localhost/_paste/config.json || {
	echo "upload endpoint does not answer on $PASTE_SOCKET"
	exit 1
}
curl -sf -m 4 -o /dev/null -H "$AUTH_HEADER: healthcheck" --unix-socket "$TTYD_SOCKET" http://localhost/token || {
	echo "ttyd does not answer on $TTYD_SOCKET"
	exit 1
}
