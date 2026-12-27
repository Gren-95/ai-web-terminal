#!/bin/sh
# Test rig for the browser tests: the image under test behind a small Caddy proxy that
# plays the auth proxy (sets Remote-User: tester).
#
#   harness.sh up      build the image and start the rig
#   harness.sh down    remove it
#
# BASE_URL is the address the browser will use (default http://127.0.0.1:18080).
# WITH_BROWSER=1 also starts a headless Chrome container for machines that cannot run
# a browser themselves; it reaches the proxy as http://cwt-proxy:8080 and is driven over
# CDP on 127.0.0.1:9333 (set CDP_URL=http://127.0.0.1:9333 for the tests).
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/../.." && pwd)
BASE_URL=${BASE_URL:-http://127.0.0.1:18080}
STATE=${CWT_STATE:-${TMPDIR:-/tmp}/claude-web-browser-test}

down() {
	docker rm -f cwt-app cwt-proxy cwt-browser >/dev/null 2>&1 || true
	docker network rm cwt-net >/dev/null 2>&1 || true
	rm -rf "$STATE"
}

up() {
	down
	mkdir -p "$STATE/sock" "$STATE/files/reports/2026" "$STATE/files/inbox" "$STATE/status"
	chmod 700 "$STATE/files"
	echo "a,b" > "$STATE/files/reports/summary.csv"
	echo "hi" > "$STATE/files/notes.txt"
	head -c 300000 /dev/zero > "$STATE/files/reports/2026/backup.tar"
	ln -s /etc/shadow "$STATE/files/shadow-link"
	# Two devices the attach command saw, for the Devices tab.
	printf '%s\n' '{"time": "2026-12-21T10:00:00Z", "entry": "aa:bb:cc:dd:ee:01", "where": "192.168.1.30 (MAC aa:bb:cc:dd:ee:01)", "allowed": false}' \
		'{"time": "2026-12-21T10:05:00Z", "entry": "phone-7", "where": "100.64.0.7 (phone-7, Tailscale)", "allowed": false}' > "$STATE/status/seen-devices"
	docker build -q -t claude-web:test "$REPO" >/dev/null
	docker network create cwt-net >/dev/null
	# The command prints the URL argument (ttyd -a) and then leaves a shell to type into.
	docker run -d --name cwt-app --network none --hostname server \
		-e UPLOAD_DIR="$STATE/files" -e ALLOWED_ORIGIN="$BASE_URL" \
		-e START_SCRIPT=/nonexistent/start.sh -e UPLOAD_ROOTS="$STATE/files/inbox" \
		-e STATUS_DIR="$STATE/status" -e TELEGRAM_FILE=/on/the/host -v "$STATE/status:$STATE/status" \
		-e ALLOWED_DEVICES="$STATE/status/allowed-devices" -e SEEN_DEVICES="$STATE/status/seen-devices" \
		-v "$STATE/sock:/sock" -v "$STATE/files:$STATE/files" \
		claude-web:test \
		ttyd -W -a -H Remote-User -I /opt/claude-web/index.html -i /sock/ttyd.sock \
		-t rendererType=dom \
		-t fontSize=15 \
		sh -c 'echo "session-arg=${1:-none}"; PS1="server:~# " exec sh' rig >/dev/null
	docker run -d --name cwt-proxy --network cwt-net -p 127.0.0.1:18080:8080 \
		-v "$HERE/Caddyfile:/etc/caddy/Caddyfile:ro" -v "$STATE/sock:/sock" \
		caddy:2 >/dev/null
	if [ "${WITH_BROWSER:-0}" = "1" ]; then
		docker run -d --name cwt-browser --network cwt-net -p 127.0.0.1:9333:9222 \
			chromedp/headless-shell:latest >/dev/null
	fi
	for _ in $(seq 30); do
		[ -S "$STATE/sock/ttyd.sock" ] && [ -S "$STATE/sock/paste.sock" ] && break
		sleep 0.5
	done
	echo "$STATE" > "$HERE/.state-dir"
	echo "rig up, files in $STATE/files"
}

case "$1" in
	up) up ;;
	down) down ;;
	*) echo "usage: $0 up|down" >&2; exit 2 ;;
esac
