// Copying from the terminal without the menu.
//
// tmux, with its mouse on, takes a drag or double-click itself and copies the text in copy mode,
// then hands it to the terminal as an OSC 52 sequence (set-clipboard). ttyd's page ignores that
// sequence, so nothing reached the clipboard; this puts it there. A selection made by the
// browser's own terminal, with Shift held while dragging, is copied when the button is let go.
(function () {
  'use strict';

  var showNotice = window.claudeWeb.showNotice;

  // OSC 52 carries base64 of UTF-8 text.
  function decode(base64) {
    var bytes = Uint8Array.from(window.atob(base64), function (c) { return c.charCodeAt(0); });
    return new TextDecoder().decode(bytes);
  }

  // Without the clipboard API (no permission, or a page that is not secure): the old way,
  // through a hidden text field, which works while the drag still counts as the user's doing.
  function copyByCommand(text) {
    var field = document.createElement('textarea');
    field.value = text;
    field.setAttribute('readonly', '');
    field.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none';
    document.body.appendChild(field);
    field.select();
    var isDone = false;
    try { isDone = document.execCommand('copy'); } catch (error) { isDone = false; }
    field.remove();
    return isDone;
  }

  async function copy(text) {
    if (!text) {
      return;
    }
    var lines = text.split('\n').length;
    var said = lines > 1 ? 'Copied ' + lines + ' lines.' : 'Copied.';
    try {
      await navigator.clipboard.writeText(text);
      showNotice(said, false);
    } catch (error) {
      if (copyByCommand(text)) {
        showNotice(said, false);
      } else {
        showNotice('The browser did not allow copying. Use Copy in the menu instead.', true);
      }
    }
  }

  window.claudeWeb.whenTerminalReady(function (term) {
    if (term.parser && term.parser.registerOscHandler) {
      term.parser.registerOscHandler(52, function (data) {
        // "c;<base64>": the clipboard, then the text. "?" asks for the clipboard: never answered.
        var payload = data.slice(data.indexOf(';') + 1);
        if (payload && payload !== '?') {
          try { copy(decode(payload)); } catch (error) { /* not base64: ignore */ }
        }
        return true;
      });
    }
    // A selection of the browser's own (Shift and drag, past tmux), copied on letting go.
    var element = term.element || document.getElementById('terminal-container');
    if (element) {
      element.addEventListener('mouseup', function () {
        setTimeout(function () {
          if (term.hasSelection()) {
            copy(term.getSelection());
          }
        }, 0);
      });
    }
  });

  window.claudeWeb.copyText = copy;
})();
