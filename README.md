<p align="center">
  <img src="src/web/icon-192.png" width="96" height="96" alt="claude-web-terminal icon: a terminal prompt">
</p>

<h1 align="center">claude-web-terminal</h1>

<p align="center">Claude Code on your own server, in a browser tab. On a laptop or a phone, without SSH.</p>

<p align="center">
  <a href="https://github.com/Gren-95/claude-web-terminal/actions/workflows/ci.yml"><img src="https://github.com/Gren-95/claude-web-terminal/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/Gren-95/claude-web-terminal" alt="Licence: GPL-3.0"></a>
  <a href="https://github.com/Gren-95/claude-web-terminal/releases"><img src="https://img.shields.io/github/v/release/Gren-95/claude-web-terminal" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/ttyd-1.7.7-blue" alt="ttyd 1.7.7">
  <img src="https://img.shields.io/badge/open%20ports-0-brightgreen" alt="No open ports">
  <a href="https://paypal.me/gren9559"><img src="https://img.shields.io/badge/donate-PayPal-blue" alt="Donate with PayPal"></a>
</p>

![The terminal in a desktop browser: the tool bar with Menu, Keys, a text size slider, context and usage meters and File, above the terminal](docs/screenshot-desktop.png)

A small Docker container serves a terminal page. Each tab attaches to a tmux session on the
**host** that runs `claude`. Close the tab and Claude keeps working; open the page again, on any
device, and you are back where you left off.

> [!CAUTION]
> **The page is a root shell on your server.** Anyone who can open it owns the machine.
> It has no TCP port on purpose: put it behind a reverse proxy that requires a login
> (Authelia, Authentik or similar), limit it to your own account, and use a second factor.
> See [Hardening](docs/hardening.md).

## What it does

**Wherever you are**

- Sessions outlive the tab, the container and the network: tmux runs on the host in its own
  systemd scope, and the page reconnects by itself after a restart, a network change or a
  phone waking up.
- Each device keeps to its own session. A device that opens the page while another one is
  using the default session gets a session of its own instead of sharing a screen. Named
  sessions (`/?arg=name`) can have their own working directory; the menu lists, opens, renames
  and ends them.
- Installable as an app (PWA), full screen on a phone's home screen.

**On a phone**

- A row of keys phone keyboards lack: Esc, Shift+Tab, arrows, Enter, Ctrl+C, Tab, and sticky
  Ctrl and Alt.
- Small text by default (about 80 columns), a text size slider in the tool bar, and an optional
  swipe for arrow keys.
- The page stays above the on-screen keyboard.

**With any terminal AI agent**

- Claude Code, Codex CLI, Gemini CLI, Copilot CLI, OpenCode, Qwen Code, Grok Build, Amp, Crush
  or Aider. The first time, the menu asks which ones this server runs and which is the default;
  each new session can start any of them.

**With Claude Code**

- Paste an image with Ctrl+V and Claude gets it as `[Image #1]`. Drop or pick any file and its
  path is typed into the prompt.
- Context window and usage limit meters in the tool bar, from Claude Code's status line. Usage
  limits are the account's, so the newest numbers any Claude Code on the host saw are shown.
- A notification when Claude finishes or needs you, in the browser or as a push message.
- Selecting copies: drag (tmux takes it) or Shift+drag (the browser's own selection), and the
  text is on the clipboard when you let go.

**The menu** is a panel beside the terminal (below it on a phone), and the terminal makes room
for it: tmux gets the new size, and you can keep typing with it open.

| Menu tab | What is in it |
|---|---|
| Settings | Theme (as the browser is set, light or dark), font, tool bar below the terminal, swipe keys, bell notifications, meters, screen wake lock |
| Sessions | The running sessions; below them, the devices allowed to attach without an attach notification |
| Agents | The terminal AI agents this server offers, which are installed, and the default for new sessions |
| Files | A file browser to download files or whole folders as zip and upload into folders you allow; below it, the screen as plain text to copy |
| About | Version, signed-in user, links |

| Menu | Phone |
|---|---|
| ![The menu panel beside the terminal, open on Settings](docs/screenshot-menu.png) | <img src="docs/screenshot-phone.png" width="260" alt="The page on a phone: the tool bar and the row of keys above the terminal"> |

The screenshots show a plain shell in a test container; on a real install the terminal runs
Claude Code.

## How it works

```mermaid
flowchart LR
  B[Browser] -->|HTTPS + login| P[Reverse proxy]
  P -->|unix socket| T[ttyd]
  P -->|unix socket| U[upload_server.py]
  T -->|nsenter| S[host/start.sh]
  S --> X[tmux on the host]
  X --> C[claude]
  U --> F[uploads, file browser, session list, meters]
```

- **No TCP port.** ttyd and the upload endpoint listen on unix sockets that only the reverse
  proxy can reach. The container has no network at all.
- **The proxy decides who gets in.** ttyd refuses requests without the `Remote-User` header the
  proxy sets after login, and the upload endpoint also checks the `Origin` header.
- **Every attach can be announced** (an `ON_ATTACH` command, such as a chat message), except from
  devices you allow. An optional audit log records attaches, uploads, downloads and refusals.

## Quick start

You need a Linux host with Docker, systemd and tmux, Claude Code installed and signed in for
root, and a reverse proxy with forward auth that sets a `Remote-User` header.

1. Clone this repository on the host, for example to `/srv/claude-web`.
2. Copy `host/start.conf.example` to `host/start.conf` and set the working directory.
3. Create the uploads directory: `mkdir -m 700 uploads`.
4. Build the image: `docker build -t claude-web:latest .`
5. Start the container from `compose.example.yaml`, with your own paths.
6. Add a route in your reverse proxy, behind a login.

Full steps, with Caddy, Authelia and nginx examples, are in [Setup](docs/setup.md).

## Documentation

| Page | What is in it |
|---|---|
| [Setup](docs/setup.md) | Requirements, install steps, reverse proxy and login examples |
| [Hardening](docs/hardening.md) | Checklist, second factor, session lifetime, attach notification, allowed devices |
| [Usage](docs/usage.md) | Sessions, phones, meters, copying, uploads, downloads, notifications |
| [Operations and development](docs/operations.md) | The parts and how they fit, health check, updating, tests |
| [Security policy](.github/SECURITY.md) | How to report a vulnerability |

## Support

If this saves you time, you can [donate with PayPal](https://paypal.me/gren9559).

## Licence

GPL-3.0. See [LICENSE](LICENSE).
