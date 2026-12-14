// Font size buttons and an optional screen wake lock. Both are remembered per browser.
(function () {
  'use strict';

  var FONT_SETTING = 'claude-web-font-size';
  var WAKE_SETTING = 'claude-web-wake-lock';
  var MIN_FONT = 8;
  var MAX_FONT = 32;
  var bar = window.claudeWeb.bar;
  var wakeLock = null;

  function setFontSize(term, size) {
    var clamped = Math.max(MIN_FONT, Math.min(MAX_FONT, size));
    term.options.fontSize = clamped;
    term.fit();
    window.localStorage.setItem(FONT_SETTING, String(clamped));
  }

  window.claudeWeb.whenTerminalReady(function (term) {
    var saved = parseInt(window.localStorage.getItem(FONT_SETTING), 10);
    if (saved) {
      setFontSize(term, saved);
    }
    bar.addButton('A−', 'Smaller text', function () {
      setFontSize(term, term.options.fontSize - 1);
    });
    bar.addButton('A+', 'Larger text', function () {
      setFontSize(term, term.options.fontSize + 1);
    });
  });

  if (!('wakeLock' in navigator)) {
    return;
  }

  async function acquire() {
    try {
      wakeLock = await navigator.wakeLock.request('screen');
    } catch (error) {
      wakeLock = null;
    }
  }

  function release() {
    if (wakeLock) {
      wakeLock.release();
      wakeLock = null;
    }
  }

  var isWanted = window.localStorage.getItem(WAKE_SETTING) === 'on';
  var toggle = bar.addButton('Awake', 'Keep the screen on', function () {
    isWanted = !isWanted;
    window.localStorage.setItem(WAKE_SETTING, isWanted ? 'on' : 'off');
    toggle.setAttribute('aria-pressed', String(isWanted));
    if (isWanted) {
      acquire();
    } else {
      release();
    }
  });
  toggle.setAttribute('aria-pressed', String(isWanted));
  if (isWanted) {
    acquire();
  }
  // The browser drops the lock when the tab is hidden; take it again on return.
  document.addEventListener('visibilitychange', function () {
    if (isWanted && document.visibilityState === 'visible') {
      acquire();
    }
  });
})();
