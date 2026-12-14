<p align="center">
  <img src="web/icon-192.png" width="96" height="96" alt="claude-web-terminal icon: a terminal prompt">
</p>

<h1 align="center">claude-web-terminal</h1>

<p align="center">Use Claude Code on your server from a browser, without SSH.</p>

<p align="center">
  <a href="https://github.com/Gren-95/claude-web-terminal/actions/workflows/ci.yml"><img src="https://github.com/Gren-95/claude-web-terminal/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/Gren-95/claude-web-terminal" alt="Licence: GPL-3.0"></a>
  <a href="https://github.com/Gren-95/claude-web-terminal/releases"><img src="https://img.shields.io/github/v/release/Gren-95/claude-web-terminal" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/ttyd-1.7.7-blue" alt="ttyd 1.7.7">
  <img src="https://img.shields.io/badge/open%20ports-0-brightgreen" alt="No open ports">
</p>

![The terminal page in a desktop browser, with the tool bar below the terminal](docs/screenshot-desktop.png)

A small Docker container serves a terminal page ([ttyd](https://github.com/tsl0922/ttyd)).
Each browser tab attaches to a tmux session on the **host**, running `claude` as root.
Close the tab and the session keeps going. Open it again, on any device, and you are back
where you left off.

| Sessions | Phone |
|---|---|
| ![Session picker dialog listing three sessions](docs/screenshot-sessions.png) | <img src="docs/screenshot-phone.png" width="260" alt="The page on a phone, with Esc, Tab, Ctrl+C and arrow buttons under the terminal"> |

The screenshots show a plain shell in a test container. On a real install the terminal
runs Claude Code.

## Contents

- [Warning](#warning)
- [Features](#features)
- [How it works](#how-it-works)
- [Setup](#setup)
- [Hardening](#hardening)
- [Downloads](#downloads), [Notifications](#notifications), [Uploads](#uploads)
- [Health](#health), [Updating](#updating), [Development](#development)

## Warning

This page is a root shell on your server. Anyone who can open it owns the machine.

- Never publish a TCP port for it. The container has no network on purpose.
- Put it behind a reverse proxy that requires a login (Authelia, Authentik, or similar),
  and limit it to your own account.
- Use a second factor. See [Hardening](#hardening).

## Features

- Persistent tmux session in its own systemd scope. It survives container restarts.
- No TCP port. ttyd and the upload endpoint listen on unix sockets that only the reverse
  proxy can read.
- Several sessions: `/?arg=name` opens its own tmux session, each with its own working
  directory if you set one. The Sessions button lists and creates them.
- Paste an image with Ctrl+V and Claude Code attaches it as `[Image #1]`.
- Upload any file by drag and drop or with the File button. The saved path is typed into
  the prompt.
- Tool bar with Esc, Tab, Shift+Tab, Ctrl+C, arrow and Enter buttons for phones. Shown on
  touch devices, switched with the Keys button.
- Text size buttons and an optional screen wake lock (Awake), remembered per browser.
- Notification when Claude finishes or needs input, in the browser or as a push message.
- Reconnects by itself after a container restart, a network change or phone sleep.
- Installable as an app (PWA): add it to the home screen for a fullscreen terminal.
- Download a file from the server with the Get button, from directories you allow.
- ttyd refuses requests that lack the `Remote-User` header set by the auth proxy. The
  upload endpoint also checks the `Origin` header.

## How it works

```
browser -> reverse proxy (TLS + login) -> unix socket -> ttyd -> nsenter -> host tmux -> claude
                                       -> unix socket -> upload_server.py -> uploads/
```

| File | Role |
|---|---|
| `Dockerfile` | Alpine image with ttyd. Adds the scripts in `web/` to ttyd's page at build time |
| `entrypoint.sh` | Starts the upload endpoint next to ttyd |
| `start.sh` | Runs on the host (through `nsenter`). Creates or attaches the tmux session |
| `healthcheck.sh` | Container health check: both sockets must answer |
| `upload_server.py` | Saves uploaded files and returns the path |
| `web/` | Browser side: shared helpers, tool bar and phone keys, text size and wake lock, session picker, bell notification, reconnect, download, upload (paste, drop, File button, Ctrl+V), idle detach |
| `tools/make_icons.py` | Draws the app icons in `web/` |
| `tests/` | Tests for `upload_server.py` |
| `inject_script.py` | Build step that adds the script tag to ttyd's page |

## Requirements

- Linux host with Docker, systemd and tmux
- Claude Code installed and logged in for root on the host
- A reverse proxy with forward auth that sets a `Remote-User` header

## Setup

1. Clone this repository on the host, for example to `/srv/claude-web`.
2. Copy `start.conf.example` to `start.conf` and set the working directory.
3. Create the uploads directory: `mkdir -m 700 uploads`.
4. Build the image: `docker build -t claude-web:latest .`
5. Start the container. See `compose.example.yaml` and replace the example paths.
6. Add the reverse proxy route.

### Caddy with Authelia

The socket directory from the compose file must be mounted into the Caddy container
(here as `/sockets`).

```
claude.example.com {
	@upload path /_paste/*
	route {
		forward_auth authelia:9091 {
			uri /api/authz/forward-auth
			copy_headers Remote-User
		}
		reverse_proxy @upload unix//sockets/paste.sock
		reverse_proxy unix//sockets/ttyd.sock
	}
}
```

Keep everything inside one `route` block. Caddy runs `handle` blocks before `route`, so
a nested `handle` would skip the login.

### Other proxies and login systems

The examples below are starting points. This project is only tested with Caddy and
Authelia.

**Header name.** The login name header appears in two places that must agree: the ttyd
`-H` option in the container command and the `AUTH_HEADER` variable.

| Login system | Header |
|---|---|
| Authelia | `Remote-User` |
| Authentik (proxy provider) | `X-authentik-username` |
| oauth2-proxy (`--set-xauthrequest`) | `X-Auth-Request-User` |

Whatever sets the header, the proxy must drop a copy sent by the client.

**nginx.** Mount the socket directory into nginx. The login redirect for signed-out users
is left out here; take it from your login system's nginx guide.

```nginx
upstream claude_ttyd  { server unix:/sockets/ttyd.sock; }
upstream claude_paste { server unix:/sockets/paste.sock; }

server {
    listen 443 ssl;
    server_name claude.example.com;

    location = /internal/auth {
        internal;
        proxy_pass http://authelia:9091/api/authz/auth-request;
        proxy_pass_request_body off;
        proxy_set_header Content-Length "";
        proxy_set_header X-Original-Method $request_method;
        proxy_set_header X-Original-URL $scheme://$http_host$request_uri;
    }

    location / {
        auth_request /internal/auth;
        auth_request_set $login_name $upstream_http_remote_user;
        proxy_set_header Remote-User $login_name;
        proxy_set_header Host $host;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 1d;
        proxy_pass http://claude_ttyd;
    }

    location /_paste/ {
        auth_request /internal/auth;
        auth_request_set $login_name $upstream_http_remote_user;
        proxy_set_header Remote-User $login_name;
        proxy_set_header Host $host;
        client_max_body_size 500m;
        proxy_request_buffering off;
        proxy_pass http://claude_paste;
    }
}
```

**Traefik.** At the time of writing Traefik cannot proxy HTTP to a unix socket. Put a
small Caddy or nginx container between Traefik and the sockets, on a Docker network that
only those two share, and keep the forward-auth middleware on the Traefik router.

## Hardening

A password alone should not open a root shell. Checklist:

- [ ] No published TCP port. The container runs with `network_mode: none`
- [ ] The route requires a login and allows only your own account or an admin group
- [ ] The route requires a second factor
- [ ] The socket directory is readable only by root and the reverse proxy
- [ ] The uploads directory is outside any network share

### Session lifetime

A browser that stays logged in is a standing root shell. Two layers limit that:

**Auth proxy session.** In Authelia the timeouts belong to the session cookie, so they
apply to every host under that cookie domain:

```yaml
session:
  cookies:
    - domain: example.com
      authelia_url: https://auth.example.com
      inactivity: 15m      # signed out after this long without a request
      expiration: 4h       # signed out after this long, whatever happens
      remember_me: -1      # no "remember me" on this cookie domain
```

An open terminal sends requests while it is connected, so `inactivity` alone does not end
it. That is what the second layer is for.

**Idle detach in the page.** Set `IDLE_MINUTES` on the container. After that many minutes
without keyboard, pointer or terminal input the tab closes its connection and shows a
"Terminal detached" page. The tmux session keeps running. `0` or unset turns it off.

### Attach notification

Set `ON_ATTACH` in `start.conf` to a command that sends you a message. It runs every time
a browser tab attaches, with the login name in `CLAUDE_WEB_USER`. A message you did not
cause means someone else is in your terminal. `start.conf.example` has ntfy and Telegram
examples.

### Second factor with Authelia

Give the terminal host its own rule with `two_factor`, above any wider rule:

```yaml
access_control:
  default_policy: deny
  rules:
    - domain: claude.example.com
      subject: 'group:admins'
      policy: two_factor
```

Then register a device for your account in the Authelia portal, under Settings:

- **Passkey / security key (WebAuthn):** phishing resistant, one touch on a phone or laptop.
- **One-time password (TOTP):** works with any authenticator app.

Register the device before you switch the rule to `two_factor`, or the page locks you out
until you do. SSH still works as the way back in.

## Downloads

The Get button asks for a path on the server and downloads that file. Only files inside
the directories in `DOWNLOAD_ROOTS` are served (default: the uploads directory). Symlinks
are resolved first, so a link that points outside is refused.

Each directory must be mounted into the container at the same path as on the host. Ask
Claude to copy or write a file into one of them, then fetch it. The direct link works too:
`https://claude.example.com/_paste/get?path=/srv/exports/report.pdf`.

## Notifications

Long tasks should not need a watched tab. Two ways to hear about the end of one:

**In the browser.** When the terminal rings its bell while the tab is in the background,
the tab title gets a dot. Turn on the Notify button to also get a browser notification.
Claude Code rings the bell when it finishes or needs input once its notification channel
is set to the terminal bell (`/config` in Claude Code, Notifications).

**As a push message.** Works with the browser closed. Add hooks to
`~/.claude/settings.json` on the host. This example uses ntfy; any command works:

```json
{
  "hooks": {
    "Stop": [
      { "hooks": [ { "type": "command", "command": "curl -s -d 'Claude finished' https://ntfy.sh/your-topic" } ] }
    ],
    "Notification": [
      { "hooks": [ { "type": "command", "command": "curl -s -d 'Claude needs input' https://ntfy.sh/your-topic" } ] }
    ]
  }
}
```

`Stop` runs each time Claude ends a turn, `Notification` when it waits for permission or
input. The hooks apply to every Claude Code session of that user, including ones over SSH.

## Uploads

- Limit: 500 MB per file. Files older than `KEEP_DAYS` days (default 7) are removed on the
  next upload.
- Files are created with mode 600. Keep the uploads directory outside any network share:
  on filesystems with inherited ACLs (ZFS or SMB share datasets) other users can be
  granted access whatever the mode says. The server checks the directory at start and the
  first uploaded file, and logs a warning if anyone but the owner can read them.
- Saved as `paste-<time>-<random>-<name>`. Only letters, digits, `.`, `_` and `-` are
  kept from the original name, because the path is typed into a root prompt.

## Health

The image has a health check that requests both sockets every 30 seconds. `docker ps`
shows `healthy` or `unhealthy`, and `docker inspect --format '{{json .State.Health}}' claude-web`
gives the reason. If ttyd listens on another socket path, set `TTYD_SOCKET` to match.

## Updating

Rebuild the image and recreate the container. The tmux session is not affected.

The page scripts are tied to the ttyd version, which the Dockerfile pins
(`TTYD_VERSION`). If a new ttyd changes its page layout or stops exposing the terminal
object, the build stops with an error instead of producing a broken page.

## Development

```sh
python3 -m unittest discover -s tests    # upload server tests
for f in web/*.js; do node --check "$f"; done
docker build -t claude-web:latest .
```

The tests need only the Python standard library. CI runs them, the syntax checks and the
image build on every push and pull request.

## Licence

GPL-3.0. See [LICENSE](LICENSE).

Security reports: see [SECURITY.md](SECURITY.md).
