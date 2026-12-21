# Hardening

> [!CAUTION]
> The page is a root shell. These steps keep it yours.

[Back to the README](../README.md)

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

Set `ON_ATTACH` in `host/start.conf` to a command that sends you a message. It runs every time
a browser tab attaches, with the login name in `CLAUDE_WEB_USER`. A message you did not
cause means someone else is in your terminal. `host/start.conf.example` has ntfy and Telegram
examples.

To also say where the visitor came from, let the proxy put the address and port after the name
in the one header ttyd passes on, `name|address|port`, for ttyd only (not for the upload
server). With Caddy, in the `reverse_proxy` to ttyd:

```
header_up Remote-User "{http.request.header.Remote-User}|{client_ip}|{remote_port}"
```

`ON_ATTACH` then gets `CLAUDE_WEB_ADDRESS` and `CLAUDE_WEB_PORT`, and the audit log the
address.

#### Trusted devices

So your own phone and computer do not send the message every time, set `TRUSTED_DEVICES` to a
file path in two places, the container environment and `host/start.conf`, as with the audit log
(the directory mounted at the same path). The menu then offers **Trust this device** in its
settings. It gives the browser a random key in a cookie that page scripts cannot read
(`HttpOnly`, `SameSite=Strict`), and writes only the key's SHA-256 to the file. Let the proxy pass
the cookie as a fourth field of the login header:

```
header_up Remote-User "{http.request.header.Remote-User}|{client_ip}|{remote_port}|{http.request.cookie.claude_web_device}"
```

`host/start.sh` then skips `ON_ATTACH` when the key's digest is in the file; the audit log still
records the attach, with `"trusted": true`. Every other browser still sends the message, and so
does the attach before a device is trusted: someone with your password cannot trust their own
browser without you hearing of it. Switching it off in the menu forgets the device; removing
its line from the file does the same from the server. A key stays in its browser for 400 days. Only characters of an address and a port are kept, and a plain name still works. A
visitor behind NAT, a VPN or Docker's network shows up as the gateway; the port helps to find the
real address in the gateway's connection table.

### Audit log

Set `AUDIT_LOG` to a file path in two places: the container environment and
`host/start.conf`. Mount the file's directory into the container at the same path. The
file then gets one JSON object per line for every attach, upload, download, zip download,
session rename or end, and for refused requests (paths outside the allowed directories,
requests from another origin):

```json
{"time": "2026-01-05T10:12:44Z", "user": "alice", "action": "attach", "session": ""}
{"time": "2026-01-05T10:13:02Z", "user": "alice", "action": "download", "path": "/srv/exports/report.pdf"}
{"time": "2026-01-05T10:13:40Z", "user": "alice", "action": "denied", "what": "download", "path": "/etc/shadow"}
```

The file is created with mode 600 and moved to `audit.log.1` when it passes 5 MB. It does
not record what is typed in the terminal. Someone with the root shell can edit the file,
so ship it elsewhere if you need a record they cannot change.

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
