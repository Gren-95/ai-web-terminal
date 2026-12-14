// Come back by itself after a dropped connection (container restart, phone sleep,
// network change, expired login). ttyd alone stops at "Press Enter to Reconnect".
// A normal end of the session (the command exited) is left alone: that was on purpose.
(function () {
  'use strict';

  var NORMAL_CLOSE = 1000;
  var FIRST_DELAY_MS = 1000;
  var MAX_DELAY_MS = 15000;
  var PROBE_URL = '/_paste/config.json';
  var delay = FIRST_DELAY_MS;
  var isWaiting = false;

  // Reloading is the dependable way back: it fetches a fresh page and token, and sends
  // the browser through the login again if the session there has expired.
  async function isServerBack() {
    try {
      var response = await fetch(PROBE_URL, { credentials: 'same-origin', redirect: 'manual', cache: 'no-store' });
      var isLoginRedirect = response.type === 'opaqueredirect' || response.status === 401 || response.status === 403;
      return response.ok || isLoginRedirect;
    } catch (error) {
      return false;
    }
  }

  async function tryAgain() {
    if (await isServerBack()) {
      window.location.reload();
      return;
    }
    delay = Math.min(delay * 2, MAX_DELAY_MS);
    window.claudeWeb.showNotice('Connection lost. Trying again...', true);
    setTimeout(tryAgain, delay);
  }

  window.claudeWebSocket.onClose(function (event) {
    if (event.code === NORMAL_CLOSE || isWaiting) {
      return;
    }
    isWaiting = true;
    window.claudeWeb.showNotice('Connection lost. Reconnecting...', true);
    setTimeout(tryAgain, delay);
  });
})();
