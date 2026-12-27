// Tool bar by the terminal. Other scripts add buttons with claudeWeb.bar; most settings
// live in the menu instead (menu.js).
// Also holds the key buttons for phones, whose keyboards lack Esc, Tab, Ctrl and arrows.
(function () {
  'use strict';

  var KEYS_SETTING = 'claude-web-keys';
  // Where the bar goes. Above the terminal unless chosen otherwise; a new name since the top
  // became the default, so an old choice of the bottom (then the default) does not hold it there.
  var TOP_SETTING = 'claude-web-bar-place';
  var KEYS = [
    { label: 'Esc', name: 'Escape', sequence: '\x1b' },
    { label: 'Tab', name: 'Tab', sequence: '\t' },
    { label: '⇧Tab', name: 'Shift Tab', sequence: '\x1b[Z' },
    { label: 'Ctrl', name: 'Control, for the next key', modifier: 'ctrl' },
    { label: 'Alt', name: 'Alt, for the next key', modifier: 'alt' },
    { label: '^C', name: 'Control C', sequence: '\x03' },
    { label: '↑', name: 'Up', sequence: '\x1b[A' },
    { label: '↓', name: 'Down', sequence: '\x1b[B' },
    { label: '←', name: 'Left', sequence: '\x1b[D' },
    { label: '→', name: 'Right', sequence: '\x1b[C' },
    { label: '⏎', name: 'Enter', sequence: '\r' }
  ];

  var bar = document.createElement('div');
  bar.id = 'cw-bar';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Terminal tools');
  // Three parts: buttons at the start (Menu, Keys), the key buttons that Keys expands,
  // and buttons at the end (File).
  var start = document.createElement('div');
  start.className = 'cw-bar-start';
  var keyGroup = document.createElement('div');
  keyGroup.id = 'cw-keys';
  keyGroup.setAttribute('role', 'group');
  keyGroup.setAttribute('aria-label', 'Key buttons');
  var end = document.createElement('div');
  end.className = 'cw-bar-end';
  // On phones the key buttons get a row of their own, so they are in reach without unfolding
  // (see the stylesheet).
  bar.appendChild(start);
  bar.appendChild(keyGroup);
  bar.appendChild(end);
  var PHONE = window.matchMedia('(pointer: coarse), (max-width: 480px)');
  document.body.appendChild(bar);

  function refit() {
    if (window.term && window.term.fit) {
      window.term.fit();
    }
  }

  // Buttons must not take focus from the terminal, or a phone closes its keyboard.
  function keepTerminalFocus(event) {
    event.preventDefault();
  }

  function makeButton(label, name, onClick, iconName) {
    var button = document.createElement('button');
    button.type = 'button';
    if (iconName) {
      // With an icon the text can be hidden on narrow screens; see the stylesheet.
      var text = document.createElement('span');
      text.className = 'cw-bar-label';
      text.textContent = label;
      button.appendChild(window.claudeWeb.icon(iconName));
      button.appendChild(text);
    } else {
      button.appendChild(document.createTextNode(label));
    }
    button.title = name;
    button.setAttribute('aria-label', name);
    button.addEventListener('pointerdown', keepTerminalFocus);
    button.addEventListener('click', onClick);
    return button;
  }

  // zone is 'start' (before the Keys button) or 'end' (the default, at the far end).
  function addButton(label, name, onClick, iconName, zone) {
    var button = makeButton(label, name, onClick, iconName);
    if (zone === 'start') {
      start.insertBefore(button, keysToggle);
    } else {
      end.appendChild(button);
    }
    refit();
    return button;
  }

  // Sticky modifiers: tap Ctrl or Alt, then type one character on any keyboard. The
  // change is made to the message ttyd sends, because phone keyboards deliver text
  // without usable key events.
  var TTYD_INPUT = 0x30;
  var ESCAPE = 0x1b;
  var armed = { ctrl: null, alt: null };

  // Told when Ctrl or Alt starts or stops waiting for the letter that goes with it.
  var onModifier = function () {};

  function disarm(modifier) {
    armed[modifier].setAttribute('aria-pressed', 'false');
  }

  function isArmed(modifier) {
    return armed[modifier] && armed[modifier].getAttribute('aria-pressed') === 'true';
  }

  function controlCode(code) {
    if (code >= 0x40 && code <= 0x7e) {
      return code & 0x1f;
    }
    if (code === 0x20) {
      return 0;
    }
    return code === 0x3f ? 0x7f : code;
  }

  function applyModifiers(message) {
    var isOneCharacter = message instanceof Uint8Array && message.length === 2 && message[0] === TTYD_INPUT;
    if (!isOneCharacter || !(isArmed('ctrl') || isArmed('alt'))) {
      return message;
    }
    var code = isArmed('ctrl') ? controlCode(message[1]) : message[1];
    var bytes = isArmed('alt') ? [TTYD_INPUT, ESCAPE, code] : [TTYD_INPUT, code];
    disarm('ctrl');
    disarm('alt');
    onModifier(false);
    return Uint8Array.from(bytes);
  }
  window.claudeWebSocket.setOutgoingFilter(applyModifiers);

  function addKey(key) {
    var button = makeButton(key.label, key.name, function () {
      if (key.modifier) {
        button.setAttribute('aria-pressed', String(!isArmed(key.modifier)));
        onModifier(isArmed('ctrl') || isArmed('alt'));
      } else if (window.term) {
        window.term.input(key.sequence, true);
      }
    });
    button.className = 'cw-key';
    // For the order on phones (see the stylesheet).
    button.dataset.key = key.name;
    if (key.modifier) {
      button.setAttribute('aria-pressed', 'false');
      armed[key.modifier] = button;
    }
    keyGroup.appendChild(button);
  }

  function areKeysShown() {
    return document.body.classList.contains('cw-keys');
  }

  // The Keys button expands the key buttons sideways. Collapsed, they are out of reach
  // of the keyboard and of screen readers too.
  function setKeysShown(isShown, shouldRemember) {
    document.body.classList.toggle('cw-keys', isShown);
    keysToggle.setAttribute('aria-expanded', String(isShown));
    keyGroup.inert = !isShown;
    if (shouldRemember) {
      window.localStorage.setItem(KEYS_SETTING, isShown ? 'on' : 'off');
    }
  }

  var keysToggle = makeButton('Keys', 'Show or hide the key buttons', function () {
    setKeysShown(!areKeysShown(), true);
  }, 'keyboard');
  keysToggle.setAttribute('aria-controls', 'cw-keys');
  start.appendChild(keysToggle);

  function isOnTop() {
    return document.body.classList.contains('cw-bar-top');
  }

  function setOnTop(isTop, shouldRemember) {
    document.body.classList.toggle('cw-bar-top', isTop);
    if (shouldRemember) {
      window.localStorage.setItem(TOP_SETTING, isTop ? 'top' : 'bottom');
    }
    refit();
  }

  KEYS.forEach(addKey);
  // Phones start with the key buttons shown (Esc, Shift+Tab, arrows and Enter are how Claude
  // Code is answered), wider screens with them folded; a choice made with Keys is kept.
  var savedKeys = window.localStorage.getItem(KEYS_SETTING);
  setKeysShown(savedKeys ? savedKeys === 'on' : PHONE.matches, false);
  setOnTop(window.localStorage.getItem(TOP_SETTING) !== 'bottom', false);

  // Pin the page to the visible area, so the terminal and the bar stay above a phone
  // keyboard. Android shrinks the page itself; iOS keeps the page and moves the visible
  // area inside it, so both its height and its position are followed.
  var isFollowQueued = false;

  function followVisibleArea() {
    var viewport = window.visualViewport;
    var root = document.documentElement;
    isFollowQueued = false;
    // A tab in the background, or one coming back, can report almost no height for a moment.
    // Taken as it is, the page would shrink to that and the bar would be gone until the next
    // change; the next real measurement follows anyway.
    if (viewport.height < 120) {
      return;
    }
    // Zoomed in with two fingers: less is visible, but the page has not become smaller.
    if (viewport.scale > 1.01) {
      return;
    }
    root.style.setProperty('--cw-viewport-height', viewport.height + 'px');
    root.style.setProperty('--cw-viewport-top', viewport.offsetTop + 'px');
    refit();
    if (window.term) {
      // Fewer rows fit now; keep the line being typed in view.
      window.term.scrollToBottom();
    }
  }

  function queueFollow() {
    if (!isFollowQueued) {
      isFollowQueued = true;
      window.requestAnimationFrame(followVisibleArea);
    }
  }

  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', queueFollow);
    window.visualViewport.addEventListener('scroll', queueFollow);
    // The visible area can also change while nobody tells us: a tab coming back from the
    // background, a rotated phone, a reconnect. Measure again on each of those, so the
    // bar is never left below the screen.
    ['resize', 'orientationchange', 'pageshow', 'focus'].forEach(function (name) {
      window.addEventListener(name, queueFollow);
    });
    document.addEventListener('visibilitychange', queueFollow);
    window.claudeWebSocket.onOpen(queueFollow);
    queueFollow();
  }
  window.claudeWeb.whenTerminalReady(refit);

  // Something that is not a button, such as the status meters: placed before the buttons
  // at the end of the bar, or with zone 'start' after Menu and Keys.
  function addWidget(element, zone) {
    if (zone === 'start') {
      start.appendChild(element);
    } else {
      end.insertBefore(element, end.firstChild);
    }
    refit();
  }

  // Calls back now and whenever it changes with whether this is a phone's layout, for what has
  // its place in the bar only on wider screens.
  function onLayout(callback) {
    PHONE.addEventListener('change', function () {
      callback(PHONE.matches);
      refit();
    });
    callback(PHONE.matches);
    refit();
  }

  window.claudeWeb.bar = {
    onLayout: onLayout,
    onModifier: function (callback) { onModifier = callback; },
    addButton: addButton,
    addWidget: addWidget,
    isOnTop: isOnTop,
    setOnTop: function (isTop) { setOnTop(isTop, true); }
  };
})();
