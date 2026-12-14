# Security

This project puts a root shell behind a web page, so security reports are welcome and
taken seriously.

## Reporting a problem

Please do not open a public issue for a vulnerability. Use GitHub's private reporting:
the **Report a vulnerability** button under the repository's Security tab.

Include what you did, what happened, and the version (commit or release) you tested.

## What counts

- Reaching the terminal or the upload and download endpoints without the login header
- Writing or reading files outside the upload and download directories
- Getting anything but a cleaned file name or session name into the root shell
- Cross-site requests that upload, download or attach

## What does not

The page gives a logged-in user a root shell by design. A setup that publishes the
sockets on a TCP port, or a reverse proxy without a login, is a configuration problem,
not a bug here. See the [hardening checklist](../docs/hardening.md).
