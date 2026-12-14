// Tool bar under the terminal. Other scripts add buttons with claudeWeb.bar; most
// settings live in the menu instead (menu.js).
// Also holds the key buttons for phones, whose keyboards lack Esc, Tab, Ctrl and arrows.
(function () {
  'use strict';

  var KEYS_SETTING = 'claude-web-keys';
  var KEYS = [
    { label: 'Esc', name: 'Escape', sequence: '\x1b' },
    { label: 'Tab', name: 'Tab', sequence: '\t' },
    { label: '⇧Tab', name: 'Shift Tab', sequence: '\x1b[Z' },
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
  var spacer = document.createElement('span');
  spacer.className = 'cw-spacer';
  bar.appendChild(spacer);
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
      button.appendChild(window.claudeWeb.icon(iconName));
    }
    button.appendChild(document.createTextNode(label));
    button.title = name;
    button.setAttribute('aria-label', name);
    button.addEventListener('pointerdown', keepTerminalFocus);
    button.addEventListener('click', onClick);
    return button;
  }

  // Tool buttons go to the right of the spacer, key buttons to the left.
  function addButton(label, name, onClick, iconName) {
    var button = makeButton(label, name, onClick, iconName);
    bar.appendChild(button);
    refit();
    return button;
  }

  function addKey(key) {
    var button = makeButton(key.label, key.name, function () {
      if (window.term) {
        window.term.input(key.sequence, true);
      }
    });
    button.className = 'cw-key';
    bar.insertBefore(button, spacer);
  }

  function areKeysWanted() {
    var saved = window.localStorage.getItem(KEYS_SETTING);
    if (saved === 'on' || saved === 'off') {
      return saved === 'on';
    }
    return window.matchMedia('(pointer: coarse)').matches;
  }

  function areKeysShown() {
    return document.body.classList.contains('cw-keys');
  }

  function setKeysShown(isShown, shouldRemember) {
    document.body.classList.toggle('cw-keys', isShown);
    if (shouldRemember) {
      window.localStorage.setItem(KEYS_SETTING, isShown ? 'on' : 'off');
    }
    refit();
  }

  KEYS.forEach(addKey);
  setKeysShown(areKeysWanted(), false);

  // Pin the page to the visible area, so the terminal and the bar stay above a phone
  // keyboard. Android shrinks the page itself; iOS keeps the page and moves the visible
  // area inside it, so both its height and its position are followed.
  var isFollowQueued = false;

  function followVisibleArea() {
    var viewport = window.visualViewport;
    var root = document.documentElement;
    isFollowQueued = false;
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
    queueFollow();
  }
  window.claudeWeb.whenTerminalReady(refit);

  window.claudeWeb.bar = {
    addButton: addButton,
    areKeysShown: areKeysShown,
    setKeysShown: function (isShown) { setKeysShown(isShown, true); }
  };
})();
