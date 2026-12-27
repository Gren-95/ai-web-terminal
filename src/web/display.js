// Display settings: the text size, a slider in the tool bar (on phones, in the menu); in the menu, the tool bar above or
// below the terminal and an optional screen wake lock. All are remembered per browser.
(function () {
  'use strict';

  // Phones keep a size of their own: small by default (PHONE_FONT, about 80 columns on most),
  // under a new name since that default was halved, so a size chosen before does not hold.
  var IS_PHONE = window.matchMedia('(max-width: 480px)').matches;
  var FONT_SETTING = IS_PHONE ? 'claude-web-font-size-phone' : 'claude-web-font-size';
  var WAKE_SETTING = 'claude-web-wake-lock';
  var MIN_FONT = 6;
  var MAX_FONT = 32;
  var PHONE_FONT = 8;
  var menu = window.claudeWeb.menu;
  var bar = window.claudeWeb.bar;
  var wakeLock = null;

  function setFontSize(term, size) {
    var clamped = Math.max(MIN_FONT, Math.min(MAX_FONT, size));
    term.options.fontSize = clamped;
    term.fit();
    window.localStorage.setItem(FONT_SETTING, String(clamped));
  }

  // The slider follows while dragged: the terminal is fitted at each step, and tmux with it.
  var size = document.createElement('label');
  size.id = 'cw-size';
  size.title = 'Text size';
  var slider = document.createElement('input');
  slider.type = 'range';
  slider.min = String(MIN_FONT);
  slider.max = String(MAX_FONT);
  slider.step = '1';
  slider.setAttribute('aria-label', 'Text size');
  var sizeText = document.createElement('span');
  sizeText.className = 'cw-size-text';
  sizeText.textContent = 'Text size';
  size.appendChild(window.claudeWeb.icon('text'));
  size.appendChild(sizeText);
  size.appendChild(slider);
  slider.addEventListener('input', function () {
    if (window.term) {
      setFontSize(window.term, Number(slider.value));
    }
    slider.setAttribute('aria-valuetext', slider.value + ' pixels');
  });
  // Let go: the keyboard goes back to the terminal (a phone keeps its keyboard away until then).
  slider.addEventListener('change', function () {
    if (window.term && window.matchMedia('(pointer: fine)').matches) {
      window.term.focus();
    }
  });
  bar.onLayout(function (isPhone) {
    size.classList.toggle('cw-menu-item', isPhone);
    if (isPhone) {
      menu.addControl(size);
    } else {
      bar.addWidget(size, 'start');
    }
  });

  // Drawn as text instead of on a canvas, the terminal stays sharp when it is zoomed with two
  // fingers (touch.js). xterm.js does so by itself once the drawing add-on is gone.
  function drawAsText(term) {
    var addons = term._addonManager && term._addonManager._addons;
    (addons || []).slice().forEach(function (addon) {
      if (addon.instance && 'clearTextureAtlas' in addon.instance) {
        addon.instance.dispose();
      }
    });
  }

  function showSize(term) {
    slider.value = String(term.options.fontSize);
    slider.setAttribute('aria-valuetext', slider.value + ' pixels');
  }

  function applyChosenSize(term) {
    if (window.matchMedia('(pointer: coarse)').matches) {
      drawAsText(term);
    }
    var saved = parseInt(window.localStorage.getItem(FONT_SETTING), 10);
    if (saved) {
      setFontSize(term, saved);
    } else if (IS_PHONE && term.options.fontSize > PHONE_FONT) {
      // A phone, until a size is chosen, without saving it as a choice.
      term.options.fontSize = PHONE_FONT;
      term.fit();
    }
    showSize(term);
  }

  window.claudeWeb.whenTerminalReady(applyChosenSize);

  // ttyd sends its own settings (a fontSize given with ttyd -t among them) each time the
  // connection opens, often after the terminal is ready, and they would replace the size chosen
  // here. Once ttyd has applied them, the chosen size goes back.
  var SET_PREFERENCES = '2';
  function isPreferences(data) {
    if (typeof data === 'string') {
      return data.charAt(0) === SET_PREFERENCES;
    }
    return data instanceof ArrayBuffer && data.byteLength > 0 &&
      new Uint8Array(data, 0, 1)[0] === SET_PREFERENCES.charCodeAt(0);
  }
  window.claudeWebSocket.onMessage(function (event) {
    if (isPreferences(event.data)) {
      setTimeout(function () {
        if (window.term) {
          applyChosenSize(window.term);
        }
      }, 0);
    }
  });

  // The bar is above the terminal unless this is on.
  menu.addToggle('Tool bar below the terminal', 'down', !bar.isOnTop(), function (isOn) {
    bar.setOnTop(!isOn);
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
