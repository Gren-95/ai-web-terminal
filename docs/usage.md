# Usage

Day-to-day use of the page: sessions, files and notifications.

[Back to the README](../README.md)

## Sessions

Every tab attaches to a tmux session on the host. Without an argument that is the default
session. `/?arg=name` opens a session of its own, called `<SESSION>-<name>` in tmux, and
creates it on first use. Names may contain letters, digits and underscores.

- The Sessions tab of the menu lists the running sessions with their working directory
  and last activity, opens or creates one, and can rename or end them.
- `WORKDIR_<name>` in `host/start.conf` gives a named session its own working directory.
- From SSH, attach to the same session with `tmux attach -t claude-web`.
- Closing a tab never ends a session. End one by leaving Claude and the shell, or with
  `tmux kill-session -t <name>`.

## Copy text

The Copy tab of the menu shows what is on the terminal screen as plain text that can be
selected like any other text, with a Copy all button. If text is
selected in the terminal, that selection is shown instead.

## Phones

- The Keys button in the tool bar opens the key buttons sideways: Esc, Tab, Shift+Tab,
  Ctrl, Alt, Ctrl+C, arrows and Enter. Press it again to fold them away.
- Swipe up or down on the terminal to scroll. In tmux or `less` the application scrolls;
  otherwise the terminal's own scrollback moves.
- Long-press the terminal to paste the clipboard. Some browsers ask for permission first.
- Swipe sideways for arrow keys can be turned on in the menu.
- Tool bar above the terminal, in the menu settings, moves the bar to the top.
- Ctrl and Alt are sticky: tap one, then type a character. Ctrl then R sends Ctrl+R.
- The Menu button opens a full-screen menu with tabs: Settings, Sessions, Files, Copy and
  About. Settings holds: text size, font, light theme, tool bar position, keep the screen on (where the browser allows it) and notifications.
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

## Downloads

The Files tab of the menu is a file browser. It starts at the download
directories; open folders, go up, and click a file to download it. A path can also be
typed.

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
