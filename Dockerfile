# Web terminal for Claude Code running as root on the Docker host.
# ttyd serves a terminal on a unix socket (no TCP port); each browser tab runs
# start.sh in the HOST namespaces via nsenter, which attaches to a host tmux session.
# src/upload_server.py (second unix socket) takes pasted and uploaded files; the scripts in src/web/ are added to
# ttyd's page at build time and served as /opt/claude-web/index.html (ttyd -I).
# Pinned by digest; Dependabot proposes new ones (.github/dependabot.yml).
FROM alpine:3.22@sha256:49340b346798875b5592e5d420241f2f9cfba5f47e62ebb1446a1b34734e898f
# The page scripts patch ttyd's own page and use its window.term, so the ttyd version is
# pinned. To move to a new one: change it here, rebuild, and check the page in a browser.
ARG TTYD_VERSION=1.7.7
# Security fixes released since the base image was made, then what the terminal needs.
RUN apk upgrade --no-cache && apk add --no-cache "ttyd~${TTYD_VERSION}" util-linux tini python3 curl
COPY src /opt/claude-web/
RUN chmod 755 /opt/claude-web/entrypoint.sh /opt/claude-web/healthcheck.sh \
 && (ttyd -i /tmp/build.sock true & ) \
 && sleep 2 \
 && curl -sf --compressed --unix-socket /tmp/build.sock http://ttyd/ -o /tmp/ttyd-index.html \
 && python3 /opt/claude-web/inject_script.py /tmp/ttyd-index.html /opt/claude-web/index.html \
 && pkill ttyd; rm -f /tmp/build.sock /tmp/ttyd-index.html; test -s /opt/claude-web/index.html
HEALTHCHECK --interval=30s --timeout=10s --start-period=10s --retries=3 \
  CMD ["/opt/claude-web/healthcheck.sh"]
ENTRYPOINT ["/sbin/tini", "--", "/opt/claude-web/entrypoint.sh"]
