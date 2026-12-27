// Copy text from the terminal. Dragging copies by itself (clipboard.js), but that is awkward on a
// phone, so the Copy tab of the menu shows the screen as plain, selectable text with a Copy all
// button.
(function () {
  'use strict';

  var showNotice = window.claudeWeb.showNotice;
  var icon = window.claudeWeb.icon;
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
    // Without the characters that hold the place of a picture (pictures.js).
    return lines.join('\n').replace(/\u{10EEEE}\p{M}*/gu, '');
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

  function buildPanel(panel) {
    var content = document.createElement('div');
    content.id = 'cw-copy';
    text = document.createElement('textarea');
    text.readOnly = true;
    text.wrap = 'off';
    text.spellcheck = false;
    text.setAttribute('aria-label', 'Text on the terminal screen');
    var actions = document.createElement('div');
    actions.className = 'cw-dialog-actions';
    actions.appendChild(makeButton('copy', 'Copy all', copyAll));
    content.appendChild(text);
    content.appendChild(actions);
    panel.appendChild(content);
  }

  buildPanel(window.claudeWeb.menu.addTab({
    id: 'copy', label: 'Copy text', icon: 'copy', order: 3, into: 'files',
    onShow: function () {
      if (window.term) {
        text.value = screenText(window.term);
      }
    }
  }));
})();
