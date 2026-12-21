<p align="center">
  <img src="src/web/icon-192.png" width="96" height="96" alt="claude-web-terminal icon: a terminal prompt">
</p>

<h1 align="center">claude-web-terminal</h1>

<p align="center">Use Claude Code on your server from a browser, without SSH.</p>

<p align="center">
  <a href="https://github.com/Gren-95/claude-web-terminal/actions/workflows/ci.yml"><img src="https://github.com/Gren-95/claude-web-terminal/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/Gren-95/claude-web-terminal" alt="Licence: GPL-3.0"></a>
  <a href="https://github.com/Gren-95/claude-web-terminal/releases"><img src="https://img.shields.io/github/v/release/Gren-95/claude-web-terminal" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/ttyd-1.7.7-blue" alt="ttyd 1.7.7">
  <img src="https://img.shields.io/badge/open%20ports-0-brightgreen" alt="No open ports">
  <a href="https://paypal.me/gren9559"><img src="https://img.shields.io/badge/donate-PayPal-blue" alt="Donate with PayPal"></a>
</p>

![The terminal page in a desktop browser, with the tool bar above the terminal](docs/screenshot-desktop.png)

A small Docker container serves a terminal page ([ttyd](https://github.com/tsl0922/ttyd)).
Each browser tab attaches to a tmux session on the **host**, running `claude` as root.
Close the tab and the session keeps going. Open it again, on any device, and you are back
where you left off.

| Menu | Phone |
|---|---|
| ![Menu panel beside the terminal, with tabs for settings, sessions, files and about](docs/screenshot-menu.png) | <img src="docs/screenshot-phone.png" width="260" alt="The page on a phone, with Esc, Tab, Ctrl+C and arrow buttons under the terminal"> |

The screenshots show a plain shell in a test container. On a real install the terminal
runs Claude Code.

## Warning

> [!CAUTION]
> This page is a root shell on your server. Anyone who can open it owns the machine.
>
> - Never publish a TCP port for it. The container has no network on purpose.
> - Put it behind a reverse proxy that requires a login (Authelia, Authentik, or similar),
>   and limit it to your own account.
> - Use a second factor. See [Hardening](docs/hardening.md).

## Features

- Persistent tmux session in its own systemd scope. It survives container restarts.
- No TCP port. ttyd and the upload endpoint listen on unix sockets that only the reverse
  proxy can read.
- Several sessions: `/?arg=name` opens its own tmux session, each with its own working
  directory if you set one. The menu lists and creates them. Each device keeps to its own: a
  new device takes a session of its own while another device is using the default one.
- Paste an image with Ctrl+V and Claude Code attaches it as `[Image #1]`.
- Upload any file by drag and drop or with the File button. The saved path is typed into
  the prompt.
- Tool bar with a Keys button that opens Esc, Tab, Shift+Tab, Ctrl, Alt, arrow and Enter
  buttons for phones, and a tabbed Menu for everything else: a panel beside the terminal (below
  it on phones) that the terminal makes room for, so tmux gets the new size and stays usable.
- Text size (a slider in the tool bar), font, a light, dark or as-the-browser theme and an optional screen wake lock, remembered per
  browser.
- Notification when Claude finishes or needs input, in the browser or as a push message.
- Reconnects by itself after a container restart, a network change or phone sleep.
- Installable as an app (PWA): add it to the home screen for a fullscreen terminal.
- File browser to download files or whole folders (zip) and upload into folders, in directories
  you allow.
- Context window and usage limit meters in the tool bar, fed by Claude Code's status line. The
  usage limits are the account's, so the newest numbers any Claude Code on the host saw are shown.
- Optional audit log of attaches, uploads, downloads and refused requests.
- ttyd refuses requests that lack the `Remote-User` header set by the auth proxy. The
  upload endpoint also checks the `Origin` header.

## Quick start

1. Clone this repository on the host, for example to `/srv/claude-web`.
2. Copy `host/start.conf.example` to `host/start.conf` and set the working directory.
3. Build the image: `docker build -t claude-web:latest .`
4. Start the container from `compose.example.yaml`, with your own paths.
5. Add a route in your reverse proxy, behind a login.

Full steps, with Caddy, Authelia and nginx examples: [docs/setup.md](docs/setup.md).

## Documentation

| Page | What is in it |
|---|---|
| [Setup](docs/setup.md) | Requirements, install steps, reverse proxy and login system examples |
| [Hardening](docs/hardening.md) | Checklist, second factor, session lifetime, attach notification |
| [Usage](docs/usage.md) | Sessions, phones, uploads, downloads, notifications |
| [Operations and development](docs/operations.md) | How it works, health check, updating, tests |
| [Security policy](.github/SECURITY.md) | How to report a vulnerability |

## Support

If this saves you time, you can [donate with PayPal](https://paypal.me/gren9559).

## Licence

GPL-3.0. See [LICENSE](LICENSE).

Security reports: see [SECURITY.md](.github/SECURITY.md).
