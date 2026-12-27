<p align="center">
  <img src="src/web/icon-192.png" width="96" height="96" alt="ai-web-terminal icon: a terminal prompt">
</p>

<h1 align="center">ai-web-terminal</h1>

<p align="center">Claude Code, Codex, Gemini CLI and other terminal AI agents on your own server, in a browser tab. On a laptop or a phone, without SSH.</p>

<p align="center">
  <a href="https://github.com/Gren-95/ai-web-terminal/actions/workflows/ci.yml"><img src="https://github.com/Gren-95/ai-web-terminal/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/Gren-95/ai-web-terminal" alt="Licence: GPL-3.0"></a>
  <a href="https://github.com/Gren-95/ai-web-terminal/releases"><img src="https://img.shields.io/github/v/release/Gren-95/ai-web-terminal" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/ttyd-1.7.7-blue" alt="ttyd 1.7.7">
  <img src="https://img.shields.io/badge/open%20ports-0-brightgreen" alt="No open ports">
  <a href="https://paypal.me/gren9559"><img src="https://img.shields.io/badge/donate-PayPal-blue" alt="Donate with PayPal"></a>
</p>

![The terminal in a desktop browser: the tool bar with Menu, Sessions, Keys, a text size slider, context and usage meters and File, above the terminal](docs/screenshot-desktop.png)

A small Docker container serves a terminal page. Each tab attaches to a tmux session on the
**host**, and each session runs the AI agent you picked for it. Close the tab and the agent keeps
working; open the page again, on any device, and you are back where you left off.

> [!CAUTION]
> **The page is a root shell on your server.** Anyone who can open it owns the machine.
> It has no TCP port on purpose: put it behind a reverse proxy that requires a login
> (Authelia, Authentik or similar), limit it to your own account, and use a second factor.
> See [Hardening](docs/hardening.md).

## Agents

| Agent | Maker | Usage command |
|---|---|---|
| Claude Code | Anthropic | `/usage` |
| Codex CLI | OpenAI | `/status` |
| Gemini CLI | Google | `/stats` |
| Copilot CLI | GitHub | `/usage` |
| OpenCode | Anomaly | `/stats` |
| Qwen Code | Alibaba | `/stats` |
| Grok Build | xAI | `/usage` |
| Amp | Sourcegraph | none |
| Crush | Charm | none |
| Aider | Aider | `/tokens` |

- **First run:** the menu opens on its Agents tab. It shows which agents are installed on the
  host and gives the install command for the others. Tick the ones this server should offer and
  pick the default.
- **Switching:** new sessions start the default. With two or more chosen, the Sessions dialog lets a
  new session start any of them, and lists which agent each session runs. A session keeps its
  agent; when the agent exits, a shell is left in its place.
- **Usage:** a press on the tool bar meters opens the details; from there, the session agent's own usage command.
- **Commands:** each agent starts with the command named as its id (`claude`, `codex`,
  `gemini`...). `AGENT_COMMAND_<id>` in `host/start.conf` adds options or a full path.

## What it does

**Wherever you are**

- A Sessions button switches between the running ones, or starts another.
- Sessions outlive the tab, the container and the network: tmux runs on the host in its own
  systemd scope, and the page reconnects by itself after a restart, a network change or a phone
  waking up.
- Each device keeps to its own session. A device that opens the page while another one is using
  the default session gets a session of its own instead of sharing a screen. Named sessions
  (`/?arg=name`) can have their own working directory.
- Installable as an app (PWA), full screen on a phone's home screen.

**On a phone**

- A text box at the bottom for the phone keyboard as you know it: autocorrect, dictation, swipe
  typing. Send types the message and presses Enter.
- Claude Code's questions come with their answers as buttons, and two fingers zoom the terminal.
- A row of the keys phone keyboards lack: Esc, Shift+Tab, arrows, Enter, Ctrl+C, Tab, and sticky
  Ctrl and Alt.
- Small text by default (about 80 columns), a text size slider in the tool bar, and an optional
  swipe for arrow keys. The page stays above the on-screen keyboard.

**With Claude Code**

- Paste an image with Ctrl+V and Claude gets it as `[Image #1]`. Drop or pick any file and its
  path is typed into the prompt.
- Pictures show in the conversation, as in kitty or Ghostty, also through tmux.
- Context window and usage limit meters in the tool bar, from Claude Code's status line.
- A notification when Claude finishes or needs you, in the browser or as a Telegram message, and
  the Sessions list shows which session is working, needs you or is idle. A red number on its button
  counts the other sessions that need a look.

**Everywhere**

- Links open in a new tab, also named ones and long ones over several rows; on a phone a tap shows
  the address with Open, Copy and Share.
- Selecting copies: drag (tmux takes it) or Shift+drag (the browser's own selection), and the
  text is on the clipboard when you let go.
- A file browser that shows pictures, video, sound and text, downloads files, or whole folders as
  zip, and uploads into folders you allow. Paths in the terminal open with a click or tap.

**The menu** is a panel beside the terminal (below it on a phone), and the terminal makes room
for it: tmux gets the new size, and you can keep typing with it open.

| Menu tab | What is in it |
|---|---|
| Settings | Theme (as the browser is set, light or dark), font, tool bar below the terminal, swipe keys, bell notifications, Telegram messages, meters, screen wake lock |
| Agents | The agents this server offers, which are installed, and the default |
| Files | The file browser; below it, the screen as plain text to copy |
| Devices | The devices allowed to attach without an attach notification |
| About | Version, signed-in user, links |

| Agents tab | Phone |
|---|---|
| ![The menu panel beside the terminal, open on the Agents tab: Claude Code and Codex CLI chosen, Claude Code the default, Copilot CLI not installed with its install command](docs/screenshot-agents.png) | <img src="docs/screenshot-phone.png" width="260" alt="The page on a phone: the tool bar and the row of keys above the terminal, the File button and the text box for messages below it"> |

The screenshots show a plain shell in a test container; on a real install the terminal runs the
session's agent.

## How it works

```mermaid
flowchart LR
  B[Browser] -->|HTTPS + login| P[Reverse proxy]
  P -->|unix socket| T[ttyd]
  P -->|unix socket| U[upload_server.py]
  T -->|nsenter| S[host/start.sh]
  S --> X[tmux on the host]
  X --> C[claude, codex, gemini...]
  U --> F[uploads, files, sessions, agents, meters]
```

- **No TCP port.** ttyd and the upload endpoint listen on unix sockets that only the reverse
  proxy can reach. The container has no network at all.
- **The proxy decides who gets in.** ttyd refuses requests without the `Remote-User` header the
  proxy sets after login, and the upload endpoint also checks the `Origin` header.
- **Only known agents run.** The page sends an agent's id; `start.sh` starts it only if it is one
  of its own list and chosen for the server.
- **Every attach can be announced** (an `ON_ATTACH` command, such as a chat message), except from
  devices you allow. An optional audit log records attaches, uploads, downloads, agent choices
  and refusals.

## Quick start

You need a Linux host with Docker, systemd and tmux, at least one agent installed and signed in
for root, and a reverse proxy with forward auth that sets a `Remote-User` header.

1. Clone this repository on the host, for example to `/srv/ai-web-terminal`.
2. Copy `host/start.conf.example` to `host/start.conf` and set the working directory.
3. Create the uploads directory: `mkdir -m 700 uploads`.
4. Build the image: `docker build -t claude-web:latest .`
5. Start the container from `compose.example.yaml`, with your own paths.
6. Add a route in your reverse proxy, behind a login.
7. Open the page and choose your agents.

Full steps, with Caddy, Authelia and nginx examples, are in [Setup](docs/setup.md). The image,
container and tmux session keep their `claude-web` names from before the project took in other
agents, so existing installs update in place.

## Documentation

| Page | What is in it |
|---|---|
| [Setup](docs/setup.md) | Requirements, install steps, reverse proxy and login examples |
| [Hardening](docs/hardening.md) | Checklist, second factor, session lifetime, attach notification, allowed devices |
| [Usage](docs/usage.md) | Sessions, agents, phones, meters, copying, uploads, downloads, notifications |
| [Operations and development](docs/operations.md) | The parts and how they fit, health check, updating, tests |
| [Security policy](.github/SECURITY.md) | How to report a vulnerability |

## Support

If this saves you time, you can [donate with PayPal](https://paypal.me/gren9559).

## Licence

GPL-3.0. See [LICENSE](LICENSE). Code in the file preview is coloured by
[highlight.js](https://highlightjs.org), under the [BSD 3-Clause licence](src/web/highlight-LICENSE.txt).
