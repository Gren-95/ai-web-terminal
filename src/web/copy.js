// Copy text from the terminal. Selecting in the terminal itself is awkward on a phone,
// and tmux mouse mode takes the selection away, so the menu shows the screen as plain,
// selectable text with a Copy all button.
(function () {
  'use strict';

  var showNotice = window.claudeWeb.showNotice;
  var icon = window.claudeWeb.icon;
  var dialog = null;
  var text = null;

  // The selection if there is one, otherwise the rows now on screen.
  function screenText(term) {
    if (term.hasSelection()) {
      return term.getSelection();
    }
    var buffer = term.buffer.active;
    var lines = [];
    for (var row = 0; row < term.rows; row++) {
      var line = buffer.getLine(buffer.viewportY + row);
      lines.push(line ? line.translateToString(true) : '');
    }
    while (lines.length && lines[lines.length - 1] === '') {
      lines.pop();
    }
    return lines.join('\n');
  }

  async function copyAll() {
    try {
      await navigator.clipboard.writeText(text.value);
      showNotice('Copied.', false);
    } catch (error) {
      // No clipboard permission (or not a secure page): leave the text selected instead.
      text.focus();
      text.select();
      showNotice('Text selected. Copy it with the browser menu or Ctrl+C.', false);
    }
  }

  function makeButton(iconName, label, onClick) {
    var button = document.createElement('button');
    button.type = 'button';
    button.appendChild(icon(iconName));
    button.appendChild(document.createTextNode(' ' + label));
    button.addEventListener('click', onClick);
    return button;
  }

  function buildDialog() {
    dialog = document.createElement('dialog');
    dialog.id = 'cw-copy';
    dialog.className = 'cw-dialog';
    dialog.setAttribute('aria-labelledby', 'cw-copy-title');
    var title = document.createElement('h2');
    title.id = 'cw-copy-title';
    title.textContent = 'Copy text';
    text = document.createElement('textarea');
    text.readOnly = true;
    text.wrap = 'off';
    text.spellcheck = false;
    text.setAttribute('aria-label', 'Text on the terminal screen');
    var actions = document.createElement('div');
    actions.className = 'cw-dialog-actions';
    actions.appendChild(makeButton('copy', 'Copy all', copyAll));
    actions.appendChild(makeButton('close', 'Close', function () { dialog.close(); }));
    dialog.appendChild(title);
    dialog.appendChild(text);
    dialog.appendChild(actions);
    dialog.addEventListener('close', function () {
      if (window.term) {
        window.term.focus();
      }
    });
    document.body.appendChild(dialog);
  }

  window.claudeWeb.menu.addAction('Copy text from the screen', 'copy', function () {
    if (!window.term) {
      return;
    }
    if (!dialog) {
      buildDialog();
    }
    text.value = screenText(window.term);
    dialog.showModal();
  });
})();
