# Setup

Install the container and put it behind a reverse proxy with a login.

[Back to the README](../README.md)

## Requirements

- Linux host with Docker, systemd and tmux
- At least one terminal AI agent installed and signed in for root on the host (Claude Code,
  Codex CLI, Gemini CLI...; the page lists them all with their install commands)
- A reverse proxy with forward auth that sets a `Remote-User` header

## Setup

1. Clone this repository on the host, for example to `/srv/claude-web`.
2. Copy `host/start.conf.example` to `host/start.conf` and set the working directory.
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
	# No other site may show the terminal in a frame (where it could be made to look like
	# something else and typed into).
	header Content-Security-Policy "frame-ancestors 'none'"
	header X-Frame-Options DENY
	route {
		# Only the login system may set the login header.
		request_header -Remote-User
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
a nested `handle` would skip the login. The frame headers matter even though other sites
cannot sign in: every site under the same registrable domain counts as the same site to the
browser, so a page on a neighbouring subdomain could frame the terminal with your login.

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
