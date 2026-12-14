#!/bin/sh
# Starts the image upload endpoint next to ttyd, then runs the given command (ttyd).
(
	while true; do
		python3 /opt/claude-web/upload_server.py
		sleep 2
	done
) &
exec "$@"
