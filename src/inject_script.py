#!/usr/bin/env python3
"""Build step: add this project's script tags to ttyd's own page.

Usage: inject_script.py <ttyd-index.html> <output.html>
"""
import re
import sys

SCRIPTS = ["common.js", "icons.js", "bar.js", "menu.js", "upload.js", "sessions.js", "download.js",
           "display.js", "theme.js", "meters.js", "touch.js", "copy.js", "clipboard.js", "compose.js", "notify.js", "devices.js", "about.js", "reconnect.js", "idle.js"]
SCRIPT_TAGS = "".join('<script src="/_paste/%s"></script>' % name for name in SCRIPTS)
# ttyd's page has no viewport tag, so phones would lay it out at desktop width.
HEAD_TAGS = (
    '<meta name="viewport" content="width=device-width, initial-scale=1, '
    'interactive-widget=resizes-content">'
    '<link rel="stylesheet" href="/_paste/claude-web.css">'
    '<link rel="icon" type="image/png" sizes="32x32" href="/_paste/icon-32.png">'
    '<link rel="icon" type="image/png" sizes="192x192" href="/_paste/icon-192.png">'
    # The manifest sits behind the login, so the browser must send cookies for it.
    '<link rel="manifest" href="/_paste/manifest.webmanifest" crossorigin="use-credentials">'
    '<link rel="apple-touch-icon" href="/_paste/icon-180.png">'
    '<meta name="mobile-web-app-capable" content="yes">'
    '<meta name="theme-color" content="#111111">'
    # Must run before ttyd's own script in the body opens the websocket.
    '<script src="/_paste/socket.js"></script>'
)
# If the page scripts did not load (the upload endpoint was still starting when the page
# was fetched), the page has no tool bar. This inline check notices and loads the page
# again, a few times at most.
SELF_CHECK = (
    "<script>window.addEventListener('load',function(){setTimeout(function(){"
    "var key='claude-web-reloads',tries=Number(sessionStorage.getItem(key)||0);"
    "if(window.claudeWeb&&window.claudeWeb.bar){sessionStorage.removeItem(key);return;}"
    "if(tries<5){sessionStorage.setItem(key,String(tries+1));"
    "setTimeout(function(){location.reload();},1000*Math.pow(2,tries));}"
    "},2000);});</script>"
)
# ttyd's own favicon, replaced by the project icon above.
TTYD_FAVICON = re.compile(r'<link rel="icon"[^>]*>')
BODY_END = "</body>"
# The page scripts reach the terminal through this global, set by ttyd's own script.
TERMINAL_GLOBAL = "window.term="
HEAD_END = "</head>"


def main():
    source, target = sys.argv[1], sys.argv[2]
    with open(source, encoding="utf-8") as handle:
        page = handle.read()
    for anchor in (BODY_END, HEAD_END):
        if page.count(anchor) != 1:
            sys.exit("ttyd page layout changed: expected exactly one %s" % anchor)
    if len(TTYD_FAVICON.findall(page)) != 1:
        sys.exit("ttyd page layout changed: expected exactly one favicon link")
    page = TTYD_FAVICON.sub("", page)
    if TERMINAL_GLOBAL not in page:
        sys.exit("ttyd page changed: it no longer sets window.term")
    page = page.replace(HEAD_END, HEAD_TAGS + HEAD_END).replace(BODY_END, SCRIPT_TAGS + SELF_CHECK + BODY_END)
    with open(target, "w", encoding="utf-8") as handle:
        handle.write(page)

if __name__ == "__main__":
    main()
