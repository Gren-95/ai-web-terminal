// Writing a message on a phone. A phone keyboard works badly in the terminal itself: no
// autocorrect, dictation or swipe typing, and every Enter is sent at once. "Write a message"
// in the tool bar opens a sheet with a plain text box instead, the last lines of the screen
// above it, and Send (types it and presses Enter) or Insert (types it only). Recent messages
// can be used again, and an unsent message is kept when the sheet is closed.
(function () {
  'use strict';

  var DRAFT_SETTING = 'claude-web-draft';
  var RECENT_SETTING = 'claude-web-recent';
  var MOST_RECENT = 20;
  var CONTEXT_ROWS = 8;
  var icon = window.claudeWeb.icon;

  function recent() {
    try {
      var list = JSON.parse(window.localStorage.getItem(RECENT_SETTING) || '[]');
      return Array.isArray(list) ? list.filter(function (item) { return typeof item === 'string'; }) : [];
    } catch (error) {
      return [];
    }
  }

  function remember(text) {
    var list = recent().filter(function (item) { return item !== text; });
    list.unshift(text);
    window.localStorage.setItem(RECENT_SETTING, JSON.stringify(list.slice(0, MOST_RECENT)));
  }

  var dialog = document.createElement('dialog');
  dialog.id = 'cw-compose';
  dialog.className = 'cw-dialog';
  dialog.setAttribute('aria-labelledby', 'cw-compose-title');

  var head = document.createElement('div');
  head.className = 'cw-compose-head';
  var title = document.createElement('h2');
  title.id = 'cw-compose-title';
  title.textContent = 'Write a message';
  var close = document.createElement('button');
  close.type = 'button';
  close.className = 'cw-compose-close';
  close.setAttribute('aria-label', 'Close, keeping the message');
  close.appendChild(icon('close'));
  head.appendChild(title);
  head.appendChild(close);

  // What the terminal shows now, so a question can be answered without closing the sheet.
  var context = document.createElement('pre');
  context.className = 'cw-compose-context';
  context.setAttribute('aria-label', 'The last lines on the terminal screen');

  var text = document.createElement('textarea');
  text.id = 'cw-compose-text';
  text.rows = 4;
  text.setAttribute('aria-label', 'Message');
  text.setAttribute('placeholder', 'Message to the terminal');
  text.setAttribute('autocapitalize', 'sentences');
  text.setAttribute('enterkeyhint', 'enter');
  text.spellcheck = true;

  var recentBox = document.createElement('div');
  recentBox.className = 'cw-compose-recent';
  recentBox.setAttribute('role', 'group');
  recentBox.setAttribute('aria-label', 'Recent messages');

  var actions = document.createElement('div');
  actions.className = 'cw-compose-actions';

  function makeButton(iconName, label, name, onClick, className) {
    var button = document.createElement('button');
    button.type = 'button';
    if (className) {
      button.className = className;
    }
    button.appendChild(icon(iconName));
    button.appendChild(document.createTextNode(' ' + label));
    button.title = name;
    button.addEventListener('click', onClick);
    return button;
  }

  var recentToggle = makeButton('clock', 'Recent', 'Show recent messages', function () {
    var isOpen = recentToggle.getAttribute('aria-expanded') !== 'true';
    recentToggle.setAttribute('aria-expanded', String(isOpen));
    recentBox.hidden = !isOpen;
  });
  recentToggle.setAttribute('aria-expanded', 'false');
  var insert = makeButton('cursor', 'Insert', 'Type the message without pressing Enter', function () { deliver(false); });
  var send = makeButton('send', 'Send', 'Type the message and press Enter (Ctrl+Enter)', function () { deliver(true); }, 'cw-primary');
  actions.appendChild(recentToggle);
  actions.appendChild(insert);
  actions.appendChild(send);

  dialog.appendChild(head);
  dialog.appendChild(context);
  dialog.appendChild(text);
  dialog.appendChild(recentBox);
  dialog.appendChild(actions);
  document.body.appendChild(dialog);

  function showContext() {
    var term = window.term;
    if (!term) {
      context.hidden = true;
      return;
    }
    var buffer = term.buffer.active;
    var lines = [];
    var last = buffer.baseY + buffer.cursorY;
    for (var row = Math.max(0, last - CONTEXT_ROWS + 1); row <= last; row++) {
      var line = buffer.getLine(row);
      lines.push(line ? line.translateToString(true) : '');
    }
    while (lines.length && lines[0].trim() === '') {
      lines.shift();
    }
    context.textContent = lines.join('\n');
    context.hidden = lines.length === 0;
    context.scrollTop = context.scrollHeight;
  }

  function showRecent() {
    recentBox.textContent = '';
    var list = recent();
    recentToggle.hidden = list.length === 0;
    list.forEach(function (item) {
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'cw-compose-chip';
      button.textContent = item.length > 80 ? item.slice(0, 79) + '…' : item;
      button.title = item;
      button.addEventListener('click', function () {
        text.value = item;
        saveDraft();
        text.focus();
      });
      recentBox.appendChild(button);
    });
  }

  function saveDraft() {
    if (text.value) {
      window.localStorage.setItem(DRAFT_SETTING, text.value);
    } else {
      window.localStorage.removeItem(DRAFT_SETTING);
    }
  }

  // One line is typed as if on a keyboard. Several lines go as a paste, which a program that
  // asks for it (Claude Code does) takes as one message instead of sending each line.
  function deliver(withEnter) {
    var term = window.term;
    var message = text.value.replace(/\r\n?/g, '\n');
    if (!term) {
      return;
    }
    if (message) {
      if (message.indexOf('\n') === -1) {
        term.input(message, true);
      } else {
        term.paste(message);
      }
      remember(message);
    }
    if (withEnter) {
      // After the paste has gone, so the Enter ends the message instead of joining it.
      setTimeout(function () { term.input('\r', true); }, message.indexOf('\n') === -1 ? 0 : 50);
    }
    text.value = '';
    saveDraft();
    dialog.close();
  }

  function open() {
    text.value = window.localStorage.getItem(DRAFT_SETTING) || '';
    showContext();
    showRecent();
    recentBox.hidden = true;
    recentToggle.setAttribute('aria-expanded', 'false');
    dialog.showModal();
    text.focus();
  }

  text.addEventListener('input', saveDraft);
  text.addEventListener('keydown', function (event) {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      deliver(true);
    }
  });
  close.addEventListener('click', function () { dialog.close(); });

  var button = window.claudeWeb.bar.addButton('Write a message…', 'Write a message in a text box, with the phone keyboard\'s spelling and dictation', open, 'pencil', 'middle');
  button.classList.add('cw-write');

  window.claudeWeb.compose = { open: open };
})();
