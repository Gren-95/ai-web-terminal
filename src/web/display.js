// Display settings in the menu: text size, tool bar above or below
// the terminal, and an optional screen wake lock. All are remembered per browser.
(function () {
  'use strict';

  // Phones keep a size of their own: small by default (PHONE_FONT, about 90 columns on most),
  // under a new name since that default was halved, so a size chosen before does not hold.
  var IS_PHONE = window.matchMedia('(max-width: 480px)').matches;
  var FONT_SETTING = IS_PHONE ? 'claude-web-font-size-phone' : 'claude-web-font-size';
  var WAKE_SETTING = 'claude-web-wake-lock';
  var MIN_FONT = 6;
  var MAX_FONT = 32;
  var PHONE_FONT = 7;
  var menu = window.claudeWeb.menu;
  var bar = window.claudeWeb.bar;
  var wakeLock = null;

  function setFontSize(term, size) {
    var clamped = Math.max(MIN_FONT, Math.min(MAX_FONT, size));
    term.options.fontSize = clamped;
    term.fit();
    window.localStorage.setItem(FONT_SETTING, String(clamped));
  }

  menu.addStepper('Text size', 'text', 'Smaller text', 'Larger text', function (step) {
    if (window.term) {
      setFontSize(window.term, window.term.options.fontSize + step);
    }
  });
  window.claudeWeb.whenTerminalReady(function (term) {
    var saved = parseInt(window.localStorage.getItem(FONT_SETTING), 10);
    if (saved) {
      setFontSize(term, saved);
    } else if (IS_PHONE && term.options.fontSize > PHONE_FONT) {
      // A phone, until a size is chosen, without saving it as a choice.
      term.options.fontSize = PHONE_FONT;
      term.fit();
    }
  });

  menu.addToggle('Tool bar above the terminal', 'up', bar.isOnTop(), function (isOn) {
    bar.setOnTop(isOn);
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
  menu.addToggle('Keep the screen on', 'screen', isWanted, function (isOn) {
    isWanted = isOn;
    window.localStorage.setItem(WAKE_SETTING, isOn ? 'on' : 'off');
    if (isOn) {
      acquire();
    } else {
      release();
    }
  });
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
