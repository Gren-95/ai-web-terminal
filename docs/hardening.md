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

**Keep the whole value under 30 characters.** ttyd 1.7.7 copies the login header into a 30-byte
buffer and refuses the connection when it does not fit: `alice|192.168.1.20|51234` (24) works,
but a long login name or an IPv6 address may not. Then leave out the port, or the address.
 Only characters of an address and a port are kept, and a plain name still works. A
visitor behind NAT, a VPN or Docker's network shows up as the gateway; the port helps to find the
real address in the gateway's connection table.

#### Allowed devices

So your own phone and computer do not send the message every time, keep a list of allowed
devices. Set `ALLOWED_DEVICES` (and, for the menu's suggestions, `SEEN_DEVICES`) in
`host/start.conf` to files inside a directory the container can reach. The menu's Sessions tab then has a
**Devices** part: the devices seen lately, each with **Allow**, the allowed ones with **Remove**,
and a field to add one by hand. The file can be edited by hand too: one entry per line, then an
optional note; lines starting with `#` are comments, and stay when the menu changes the list.

`host/start.sh` passes both paths to `ON_ATTACH` as `CLAUDE_WEB_ALLOWED_DEVICES` and
`CLAUDE_WEB_SEEN_DEVICES`. The command decides, because only it knows how to recognise a device
on your network: `host/on-attach.example.sh` uses the Tailscale name, else the MAC address on
the local network, else the address, skips the message for a listed device, and notes each
attach in the seen file as `{"time", "entry", "where", "allowed"}` for the menu.

An allowed device is recognised by what the network says about it, so it is a convenience, not
a security boundary: someone on your network could take an allowed address. Anyone who can open
the menu can also change the list, but only after an attach that already sent the message.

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
