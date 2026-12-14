#!/bin/sh
# Starts the upload endpoint next to ttyd, then runs the given command (ttyd).
# The endpoint is restarted if it stops; the health check reports it while it is down.
(
	while true; do
		python3 /opt/claude-web/upload_server.py
		echo "upload_server.py stopped with status $?, restarting in 2 seconds" >&2
		sleep 2
	done
) &
exec "$@"
