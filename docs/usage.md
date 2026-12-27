# Usage

Day-to-day use of the page: sessions, files and notifications.

[Back to the README](../README.md)

## Sessions

Every tab attaches to a tmux session on the host. Without an argument that is the default
session. `/?arg=name` opens a session of its own, called `<SESSION>-<name>` in tmux, and
creates it on first use. Names may contain letters, digits and underscores.

Each device keeps to its own session. The first time a browser opens the plain address, it takes
the default session, unless another device is attached to it right then: it starts a session of
its own instead, named after the kind of device (`phone`, `tablet`, `desktop`, then `phone2` and
so on), so two devices never share one screen by surprise. From then on the plain address opens
that session again on that device. Opening a session by its address, or choosing one in the
Sessions dialog, makes it the device's session.

- A red number on the Sessions button counts the other sessions that need a look: Claude Code has a
  question there, or is done and nobody has looked since. It needs the same hooks as the next point.
- With the hooks from [Notifications](#notifications), the list shows whether Claude Code is
  working, needs you or is idle in each session, and how full its context window is.
- The Sessions button in the tool bar lists the running sessions with their working directory
  and last activity. A press on one switches to it; the dialog also creates, renames and ends them.
- `WORKDIR_<name>` in `host/start.conf` gives a named session its own working directory.
- From SSH, attach to the same session with `tmux attach -t claude-web`.
- Closing a tab never ends a session. End one by leaving the agent and the shell, or with
  `tmux kill-session -t <name>`.

## Agents

A session runs a terminal AI agent: Claude Code, Codex CLI, Gemini CLI, Copilot CLI, OpenCode,
Qwen Code, Grok Build, Amp, Crush or Aider. When the agent exits, a shell is left in its place.

- The first time the page opens, before any agent is chosen, the menu opens on its Agents tab.
  It lists every agent, whether it is installed on the host, and for one that is not, the command
  that installs it (copy it into a session). Tick the agents this server should offer and pick
  the default. Until a choice is saved, sessions run Claude Code.
- New sessions start the default agent. With two or more chosen, the Sessions dialog has an Agent
  choice next to the new session name, and the session list says which agent each one runs.
- A session keeps its agent; changing the choice affects only sessions started afterwards.
- The choice is saved on the host in `host/agents` (`AGENTS_FILE` in `host/start.conf`), one id
  per line, the default first.
- An agent starts with the command named as its id (`codex`, `gemini`...), found in `PATH` and
  `EXTRA_PATH`. `AGENT_COMMAND_<id>` in `host/start.conf` replaces it, for options or a full path.
- The meters (below) come from Claude Code only. The dialog they open has a button that types
  the usage command of the session's agent: `/usage` in Claude Code, Copilot CLI and Grok Build, `/status` in Codex CLI,
  `/stats` in Gemini CLI, Qwen Code and OpenCode, `/tokens` in Aider. Amp and Crush have none.

## Context and usage meters

Two small meters in the tool bar show how full Claude Code's context window is (`Ctx`) and
how much of the plan's usage limit is spent: `5h` or `7d`, whichever limit is closer to
full. Each has a bar and the number; the bar turns amber from 70% and red from 90%. Hover
for the details: model, reset times, and when the numbers were last updated. A press on the
meters opens a dialog with the details: tokens in the context window, both usage limits and when
they reset, model, effort, session time, lines changed, and what the session would cost at API
prices (a subscription is not billed for it). **Open /usage** in it types that command into the
terminal, for the agent's own full view (see Agents).

The numbers come from Claude Code itself, through its status line feature:

1. Set `STATUS_DIR` to a directory in `host/start.conf`, give the container the same path
   in its `STATUS_DIR` variable, and mount the directory there (read-only is enough).
2. Make `host/statusline.py` the status line command, in `~/.claude/settings.json` or in
   the `.claude/settings.json` of the directory the sessions start in:

   ```json
   { "statusLine": { "type": "command", "command": "/srv/claude-web/host/statusline.py" } }
   ```

Claude Code then runs the script after every reply. It saves the numbers for the session
and prints `ctx 42% · 5h 17% · 7d 5%`, which Claude Code shows as its status line. If you
already use a status line command, put it in `STATUSLINE_NEXT` in `host/start.conf`: it
gets the same input and its output is shown instead.

Good to know:

- The usage limits belong to the account, not the session: every Claude Code on the host that
  runs the script (in a web session or not, say over SSH) also saves them to `_usage.json`,
  and each page shows whichever numbers are newest. A limit whose reset time has passed shows
  0% until Claude Code reports it again.

- The usage limit numbers exist only for claude.ai subscription logins, and only after
  the first reply of a session. With an API key there is a context meter only.
- The meters update when Claude replies, so they stand still while a session is idle.
  Numbers older than 12 hours are shown dimmed.
- Context and usage in the tool bar, in the menu settings, hides the meters.
- On narrow screens the meters make Menu, Keys and File shrink to icons, and they step
  aside while the key buttons are open.

## Pictures

Claude Code shows small pictures in the conversation, for example of an image it has read, and a
press on one makes it larger. Most terminals cannot show them; this page does, using the kitty graphics
protocol (the kind with placeholder characters, which works through tmux).

- It needs tmux 3.3 or later. `start.sh` turns on the two tmux options it takes, `focus-events`
  (for the whole tmux server) and `allow-passthrough` (for the session's window).
- Claude Code asks about the terminal only when it starts. In a session that was running before,
  end it and continue the conversation with `claude --continue`.
- On a phone, a tap on a picture opens it over the whole page: pinch or double-tap to zoom, drag to
  move, the round arrow to turn it, the arrow out of the box to share or save it, and the close button, a tap beside it or Back to close. Claude Code sends the
  terminal only a small copy, so the page then loads the picture's own file. It finds files you
  uploaded, and those Claude read if the hooks under [Notifications](#notifications) are set up, as long as
  they are in a folder shown here. For others it asks Claude Code for its larger copy (about 1000
  pixels wide). Swipe for the other
  pictures of the conversation.
- Background sessions (`claude attach`) send no pictures.
- After a reload or on another device the pictures come back by themselves in a moment.
- `CLAUDE_CODE_IMAGE_THUMBNAILS=0` turns them off in Claude Code.

## Links

- On a computer a click opens a link in a new tab. Pointing at it shows where it leads, as a
  program can put any text over an address.
- On a phone a tap on a link opens a dialog with the whole address and Open, Copy and Share.
- Links with a name and addresses over several rows work in full (Claude Code marks its links;
  tmux 3.4 or newer passes them on).
- The path of a file or folder that is there opens too, in a folder the file browser shows: a file is shown in
  the page (see [Downloads](#downloads)), a folder in the file browser. Pictures, video, sound and PDFs are also
  found by a path from the folder the session started in, such as `out/chart.png`.

## Copy text

Drag over text in the terminal, or double-click a word: tmux copies it, and the page puts it on
the clipboard and says "Copied". This needs the page on HTTPS (or on localhost), as browsers keep
the clipboard from other pages. When a program inside has the mouse to itself, hold Shift while
dragging: the browser's own selection is copied when the button is let go.

On a phone, or to pick from more than the screen, the Copy text part of the menu's Files tab shows what is on the
terminal screen as plain text that can be selected like any other text, with a Copy all button.
If text is selected in the terminal, that selection is shown instead.

## Phones

- The text box at the bottom of the screen is for writing with the phone keyboard as anywhere
  else: autocorrect, dictation, swipe typing. Enter makes a new line; the Send button types the
  message and presses Enter (Ctrl+Enter does the same). Files attached with the File button wait above
  the box, each with a button to remove it, and go along with the message. Several lines go as one paste, so Claude
  Code takes them as one message. With the box empty, Send is the Enter key. An unsent message
  is kept when the page is loaded again. Only this box opens the phone's keyboard; the Ctrl and Alt
  keys do too, for the letter that goes with them.
- When Claude Code asks something (may it run a command, which of these do you want, is this the plan),
  a card above the text box shows what it is about and the answers as buttons. With a plain yes and
  no, the other answers are under More choices. The arrow in its corner folds it away.
- Pinch the terminal to zoom in on it, and drag to move around; the bar and the text box stay as they
  are. The size of the text, and with it how much fits on a line, only changes with the slider.
- The speech bubble beside it opens a row of quick replies (yes, continue, anything else, /compact), each sent with
  one press. The pencil at the end of the row changes them; they are kept in this browser.
- The key buttons have a row of their own above the bar, with what Claude Code is answered
  with first: Esc, Shift+Tab, Up, Down, Enter, Ctrl+C, then Tab, Ctrl, Alt, Left and Right.
  The Keys button folds the row away, and the choice is kept.
- The File button is beside the text box, and the text size slider in the menu settings; on wider
  screens both are in the tool bar.
- Swipe up or down on the terminal to scroll; a quick swipe glides on until you touch the screen. In
  tmux or `less` the application scrolls; otherwise the terminal's own scrollback moves.
- The highlighted strip along the right edge is there for scrolling with the thumb. It works like the
  rest of the terminal, but also scrolls when zoomed in, and resting a finger on it pastes nothing.
- For Claude Code, add `"wheelScrollAccelerationEnabled": false` to `~/.claude/settings.json` or the
  `.claude/settings.json` of the directory the sessions start in, and start Claude Code again. It then moves exactly one line per
  step, and the page sends as many steps as the finger, or the mouse wheel, went lines: the text
  stays under the finger. In another terminal, over SSH for example, each notch of the wheel then
  moves one line, however fast it turns.
- Long-press the terminal to paste the clipboard. Some browsers ask for permission first.
- Swipe sideways for arrow keys can be turned on in the menu.
- The tool bar is above the terminal; Tool bar below the terminal, in the menu settings, moves it down.
- Ctrl and Alt are sticky: tap one, then type a character. Ctrl then R sends Ctrl+R.
- The Menu button opens the menu as a panel over the lower part of the screen, with tabs:
  Settings, Agents, Files (with Copy text below), Devices and About. The terminal keeps the upper part, resized
  to fit, and can be typed into with the menu open; Menu again, the close button or Esc closes it. Settings holds: text size, theme (Browser, Light or Dark; Browser follows the device), font, tool bar position, keep the screen on (where the browser allows it) and notifications.
- Add the page to the home screen to run it fullscreen as an app.
- The terminal shrinks to stay above the on-screen keyboard.

## Uploads

- Limit: 500 MB per file. Files older than `KEEP_DAYS` days (default 7) are removed on the
  next upload.
- Files are created with mode 600. Keep the uploads directory outside any network share:
  on filesystems with inherited ACLs (ZFS or SMB share datasets) other users can be
  granted access whatever the mode says. The server checks the directory at start and the
  first uploaded file, and logs a warning if anyone but the owner can read them.
- Saved as `paste-<time>-<random>-<name>`. Only letters, digits, `.`, `_` and `-` are
  kept from the original name, because the path is typed into a root prompt.

Each upload shows how far it is, and its close button cancels it. Shrink big photos before upload,
in the menu settings, sends a copy of at most 2576 pixels, as JPEG also for an iPhone's HEIC where
the browser can read it. It starts on for phones and off for computers, and never applies to
Upload here.

## Downloads

The Files tab of the menu is a file browser. It starts at the download
directories; open folders, go up, and click a file to look at it. The arrow beside a file downloads
it, and a path can also be typed.

- Pictures open over the whole page in full size. Swipe, or use the arrow keys, for the others in
  the folder; the wheel zooms.
- Video, sound and text play and show in a dialog, code and configuration in colours (by the file's
  name, up to 200 KB). A PDF opens in a tab of its own.
- Web pages and SVG drawings show as text, so nothing in a file can run in this page. What cannot
  be shown can be downloaded.

Only files inside the directories in `DOWNLOAD_ROOTS` are shown and served (default: the
uploads directory). Links are resolved first, so one that points outside is hidden and
refused.

Each directory must be mounted into the container at the same path as on the host; a
read-only mount is enough. The direct link works too:
`https://claude.example.com/_paste/get?path=/srv/exports/report.pdf`.

### Folder as zip

Download folder as zip packs the folder shown, with its subfolders, into one zip. Links
are left out. Folders over `MAX_ZIP_MB` (default 2048) or 20000 files are refused.

### Upload into a folder

In folders listed in `UPLOAD_ROOTS` (default: the uploads directory) the file browser
shows an Upload here button. Files keep their name, cleaned to letters, digits, `.`, `_`
and `-`, and are never replaced: a second upload of the same name is refused. These
directories need a writable mount at the same path as on the host.

## Notifications

Long tasks should not need a watched tab. Two ways to hear about the end of one:

**In the browser.** When the terminal rings its bell while the tab is in the background,
the tab title gets a dot. Turn on Notify me on the terminal bell in the menu settings to also get a browser
notification.
Claude Code rings the bell when it finishes or needs input once its notification channel
is set to the terminal bell (`/config` in Claude Code, Notifications).

**As a Telegram message.** Works with the browser closed: one when Claude asks a question or
needs your permission, and one when it is done after working for a minute or more.

1. Make a bot with [@BotFather](https://t.me/BotFather), write it a message, and find your chat id
   at `https://api.telegram.org/bot<token>/getUpdates`.
2. Put both in a file on the host that only root can read (`chmod 600`):

   ```sh
   TELEGRAM_TOKEN=123456:your-token
   TELEGRAM_CHAT_ID=123456789
   ```

3. In `host/start.conf` set `TELEGRAM_FILE` to that file, and `PAGE_URL` to the page's address if
   the message should link to the session. `STATUS_DIR` has to be set too ([Meters](#context-and-usage-meters)).
   Restart the container. Try it: `host/notify.py send "Hello"`.
4. Add the hooks to `~/.claude/settings.json` on the host, or to the `.claude/settings.json` of the
   directory the sessions start in. They also fill in the Sessions list, with or without Telegram:

   ```json
   {
     "hooks": {
       "SessionStart": [{ "hooks": [{ "type": "command", "command": "/srv/claude-web/host/notify.py" }] }],
       "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "/srv/claude-web/host/notify.py" }] }],
       "PreToolUse": [{ "matcher": "AskUserQuestion|ExitPlanMode", "hooks": [{ "type": "command", "command": "/srv/claude-web/host/notify.py" }] }],
       "PostToolUse": [{ "hooks": [{ "type": "command", "command": "/srv/claude-web/host/notify.py" }] }],
       "PostToolUseFailure": [{ "hooks": [{ "type": "command", "command": "/srv/claude-web/host/notify.py" }] }],
       "Notification": [{ "hooks": [{ "type": "command", "command": "/srv/claude-web/host/notify.py" }] }],
       "Stop": [{ "hooks": [{ "type": "command", "command": "/srv/claude-web/host/notify.py" }] }],
       "SessionEnd": [{ "hooks": [{ "type": "command", "command": "/srv/claude-web/host/notify.py" }] }]
     }
   }
   ```

Messages are for when you are away. While somebody uses the web terminal, a message waits until they
have done nothing for three minutes, and is dropped if they do something after Claude stopped. With
no page open it goes after 20 seconds. It names the session and
never holds what was said. Only sessions of the web terminal count, not background ones or Claude
Code over SSH. Telegram when Claude is done or needs you, in the menu settings, turns the messages
off for the whole server. For another service, use hooks with a command of your own on `Stop` and
`Notification`.
