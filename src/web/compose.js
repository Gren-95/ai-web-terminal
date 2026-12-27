// A text box for phones, always at the bottom of the screen. A phone keyboard works badly in
// the terminal itself: no autocorrect, dictation or swipe typing, and every Enter is sent at
// once. Here Enter makes a new line, and Send types the message and presses Enter. An unsent
// message is kept when the page is loaded again. Wider screens do not show it (see the
// stylesheet).
(function () {
  'use strict';

  var DRAFT_SETTING = 'claude-web-draft';
  // Time for the text to arrive first, so the Enter ends the message instead of joining it.
  var ENTER_DELAY_MS = 50;
  // Claude Code turns the path of a pasted image into an attachment, one paste at a time, and needs
  // a moment for each: with less, it was seen to answer about the first picture only.
  var PASTE_GAP_MS = 150;
  var ATTACHED_DELAY_MS = 400;

  var row = document.createElement('div');
  row.id = 'cw-compose';
  row.setAttribute('role', 'group');
  row.setAttribute('aria-label', 'Write a message');

  var text = document.createElement('textarea');
  text.id = 'cw-compose-text';
  text.rows = 1;
  text.setAttribute('aria-label', 'Message');
  text.setAttribute('placeholder', 'Write a message…');
  text.setAttribute('autocapitalize', 'sentences');
  text.setAttribute('enterkeyhint', 'enter');
  text.spellcheck = true;

  var send = document.createElement('button');
  send.type = 'button';
  send.title = 'Send the message and press Enter (Ctrl+Enter)';
  send.setAttribute('aria-label', 'Send');
  send.appendChild(window.claudeWeb.icon('send'));

  var uploads = window.claudeWeb.uploads;
  row.appendChild(text);
  row.appendChild(send);
  document.body.appendChild(row);

  // On phones the File button is here, where a message is written, and not in the full bar.
  var file = window.claudeWeb.fileButton;
  var fileHome = file.parentNode;
  window.claudeWeb.bar.onLayout(function (isPhone) {
    if (isPhone) {
      row.insertBefore(uploads.tray, row.firstChild);
      row.insertBefore(file, text);
    } else {
      document.body.appendChild(uploads.tray);
      fileHome.appendChild(file);
    }
  });

  // As high as the message, up to the limit in the stylesheet, where it starts to scroll.
  function fitHeight() {
    text.style.height = 'auto';
    // scrollHeight leaves out the border.
    text.style.height = text.scrollHeight + text.offsetHeight - text.clientHeight + 'px';
  }

  function changed() {
    if (text.value) {
      window.localStorage.setItem(DRAFT_SETTING, text.value);
    } else {
      window.localStorage.removeItem(DRAFT_SETTING);
    }
    fitHeight();
  }

  // One line is typed as if on a keyboard. Several lines go as a paste, which a program that
  // asks for it (Claude Code does) takes as one message instead of sending each line. With
  // nothing written, Send is the Enter key.
  function sendMessage(message, paths) {
    var term = window.term;
    if (!term || !window.claudeWebSocket.isOpen()) {
      window.claudeWeb.showNotice('Not connected. The message is kept.', true);
      return false;
    }
    var files = paths || [];
    files.forEach(function (path, index) {
      setTimeout(function () { term.paste(path + ' '); }, index * PASTE_GAP_MS);
    });
    setTimeout(function () {
      if (message.indexOf('\n') !== -1) {
        term.paste(message);
      } else if (message) {
        term.input(message, true);
      }
      setTimeout(function () { term.input('\r', true); },
        files.length ? ATTACHED_DELAY_MS : message ? ENTER_DELAY_MS : 0);
    }, files.length * PASTE_GAP_MS);
    return true;
  }

  function deliver() {
    if (uploads.isBusy()) {
      window.claudeWeb.showNotice('Still uploading. Send again in a moment.', true);
      return;
    }
    if (sendMessage(text.value.replace(/\r\n?/g, '\n'), uploads.paths())) {
      uploads.clear();
      text.value = '';
      changed();
    }
  }

  text.addEventListener('input', changed);
  text.addEventListener('keydown', function (event) {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      deliver();
    }
  });
  // The button must not take the focus from the box, or the phone closes its keyboard.
  send.addEventListener('pointerdown', function (event) { event.preventDefault(); });
  send.addEventListener('click', deliver);

  // The terminal gets the room that is left, whenever the box grows, shrinks, comes or goes.
  var height = 0;
  new ResizeObserver(function () {
    if (row.offsetHeight === height) {
      return;
    }
    if (height === 0) {
      // Shown again (menu closed, phone turned): it could not be measured while hidden.
      fitHeight();
    }
    height = row.offsetHeight;
    if (window.term && window.term.fit) {
      window.term.fit();
      window.term.scrollToBottom();
    }
  }).observe(row);

  window.claudeWeb.sendMessage = sendMessage; // for the quick replies (replies.js)
  text.value = window.localStorage.getItem(DRAFT_SETTING) || '';
  fitHeight();
})();
