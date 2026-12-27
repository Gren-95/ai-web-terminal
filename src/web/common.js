// Shared helpers for the claude-web page scripts. Loaded first.
(function () {
  'use strict';

  var NOTICE_MS = 4000;
  var TERM_POLL_MS = 50;
  var notice = null;
  var noticeTimer = null;

  function showNotice(text, isError) {
    if (!notice) {
      notice = document.createElement('div');
      notice.setAttribute('role', 'status');
      notice.style.cssText = 'position:fixed;top:12px;right:12px;z-index:1000;padding:8px 12px;' +
        'border-radius:8px;font:14px system-ui,sans-serif;color:#fff;max-width:80vw';
    }
    // An open dialog covers the rest of the page, so the notice goes inside it.
    (document.querySelector('dialog:modal') || document.querySelector('dialog[open]') || document.body).appendChild(notice);
    notice.textContent = text;
    notice.style.background = isError ? '#b3261e' : '#2f6f4f';
    notice.style.display = 'block';
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(function () { notice.style.display = 'none'; }, NOTICE_MS);
  }

  // ttyd creates the terminal after the page loads; call back once it exists. One timer
  // serves every caller, and claudeWeb.isTerminalReady tells when they have all run.
  var waiting = [];
  var poll = setInterval(function () {
    if (!window.term) {
      return;
    }
    clearInterval(poll);
    waiting.forEach(function (callback) { callback(window.term); });
    waiting = null;
    window.claudeWeb.isTerminalReady = true;
  }, TERM_POLL_MS);

  function whenTerminalReady(callback) {
    if (waiting) {
      waiting.push(callback);
    } else {
      callback(window.term);
    }
  }

  var configRequest = fetch('/_paste/config.json', { credentials: 'same-origin' })
    .then(function (response) { return response.json(); });

  window.claudeWeb = {
    showNotice: showNotice,
    whenTerminalReady: whenTerminalReady,
    isTerminalReady: false,
    config: configRequest
  };
})();
