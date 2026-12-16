# Operations and development

How the parts fit together, and how to keep them running.

[Back to the README](../README.md)

## How it works

```
browser -> reverse proxy (TLS + login) -> unix socket -> ttyd -> nsenter -> host tmux -> claude
                                       -> unix socket -> upload_server.py -> uploads/
```

| File | Role |
|---|---|
| `Dockerfile` | Alpine image with ttyd. Adds the scripts in `src/web/` to ttyd's page at build time |
| `src/entrypoint.sh` | Starts the upload endpoint next to ttyd |
| `host/statusline.py` | Claude Code status line command that saves context and usage numbers for the tool bar meters |
| `host/start.sh` | Runs on the host (through `nsenter`). Creates or attaches the tmux session |
| `src/healthcheck.sh` | Container health check: both sockets must answer |
| `src/upload_server.py` | Saves uploaded files and returns the path |
| `src/web/` | Browser side: shared helpers, tool bar and phone keys, menu, icons, file browser, text size and wake lock, session picker, context and usage meters, bell notification, reconnect, download, upload (paste, drop, File button, Ctrl+V), idle detach |
| `tools/make_icons.py` | Draws the app icons in `src/web/` |
| `tests/` | Tests for `upload_server.py` |
| `src/inject_script.py` | Build step that adds the script tag to ttyd's page |

## Health

The image has a health check that requests both sockets every 30 seconds. `docker ps`
shows `healthy` or `unhealthy`, and `docker inspect --format '{{json .State.Health}}' claude-web`
gives the reason. If ttyd listens on another socket path, set `TTYD_SOCKET` to match.

## Version

`src/version.txt` holds the version shown on the About tab of the menu. Raise it with each
release.

If the page scripts cannot be fetched when the page loads (the upload endpoint is still
starting), the page has no tool bar. A small inline check notices that and loads the page
again, up to five times.

## Updating

Rebuild the image and recreate the container. The tmux session is not affected.

The page scripts are tied to the ttyd version, which the Dockerfile pins
(`TTYD_VERSION`). If a new ttyd changes its page layout or stops exposing the terminal
object, the build stops with an error instead of producing a broken page.

## Development

```sh
python3 -m unittest discover -s tests    # upload server tests
for f in src/web/*.js; do node --check "$f"; done
docker build -t claude-web:latest .
```

The unit tests need only the Python standard library.

Browser tests drive the real page in headless Chrome, against the image behind a small
Caddy proxy:

```sh
cd tests/browser
npm ci
./harness.sh up      # builds the image, starts the rig on 127.0.0.1:18080
BROWSER_CHANNEL=chrome npm test
./harness.sh down
```

`npm test` runs the test files side by side, each with its own browser, and the container
restart test last, on its own. `BROWSER_CHANNEL=chrome` uses the Chrome installed on the
machine; without it, install Playwright's own build first with
`npx playwright-core install chromium`.

On a machine that cannot run a browser, `WITH_BROWSER=1 BASE_URL=http://cwt-proxy:8080
./harness.sh up` adds a headless Chrome container. Run the tests with
`CDP_URL=http://127.0.0.1:9333`, the same `BASE_URL`, and `npm run test:serial`: all files
then share that one browser, which only keeps the page in front fully alive, so they must
run one after another.

The tests wait for conditions (prompt back, text on screen, element visible) instead of
fixed pauses. `pageReady`, `typeLine` and `waitForScreen` in `helpers.mjs` are the building
blocks.

CI runs the unit tests, the syntax checks and the browser tests (which build the image)
on every push and pull request.
