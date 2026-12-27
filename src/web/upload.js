// File upload for the claude-web terminal. A pasted, dropped or picked file is uploaded
// to the server and its saved path is typed into the terminal. Claude Code attaches an
// image path as an image and can read any other file from its path.
// Loaded by the patched ttyd page (see inject_script.py), after common.js and bar.js.
(function () {
  'use strict';

  var showNotice = window.claudeWeb.showNotice;
  var UPLOAD_URL = '/_paste/upload';

  async function uploadFile(blob) {
    showNotice('Uploading ' + (blob.name || 'image') + '...', false);
    var message = 'Could not upload the file. Reload the page and try again.';
    try {
      var response = await fetch(UPLOAD_URL, {
        method: 'POST',
        headers: {
          'Content-Type': blob.type || 'application/octet-stream',
          'X-File-Name': encodeURIComponent(blob.name || '')
        },
        body: blob,
        credentials: 'same-origin'
      });
      var result = await response.json();
      if (!result.success) {
        showNotice(result.error.message, true);
        return;
      }
      window.term.paste(result.path + ' ');
      window.term.focus();
      showNotice('File added.', false);
    } catch (error) {
      showNotice(message, true);
    }
  }

  function filesFrom(dataTransfer) {
    var files = [];
    var items = (dataTransfer && dataTransfer.items) || [];
    for (var i = 0; i < items.length; i++) {
      var file = items[i].kind === 'file' ? items[i].getAsFile() : null;
      if (file) {
        files.push(file);
      }
    }
    return files;
  }

  async function uploadAll(files) {
    for (var i = 0; i < files.length; i++) {
      await uploadFile(files[i]);
    }
  }

  function interceptFiles(event, dataTransfer) {
    var files = filesFrom(dataTransfer);
    if (files.length === 0) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    uploadAll(files);
  }

  document.addEventListener('paste', function (event) {
    interceptFiles(event, event.clipboardData);
  }, true);
  document.addEventListener('dragover', function (event) { event.preventDefault(); }, true);
  document.addEventListener('drop', function (event) {
    event.preventDefault();
    interceptFiles(event, event.dataTransfer);
  }, true);

  // xterm.js turns Ctrl+V into a control character and cancels the browser paste.
  // Let the browser handle it, so files (and text) in the clipboard arrive as a paste.
  function isPlainCtrlV(event) {
    return event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey &&
      event.key.toLowerCase() === 'v';
  }
  window.claudeWeb.whenTerminalReady(function (term) {
    term.attachCustomKeyEventHandler(function (event) {
      return !isPlainCtrlV(event);
    });
  });

  // Picker button, for phones and for files that are not in the clipboard.
  var input = document.createElement('input');
  input.type = 'file';
  input.multiple = true;
  input.style.display = 'none';
  input.addEventListener('change', function () {
    uploadAll(Array.prototype.slice.call(input.files));
    input.value = '';
  });
  document.body.appendChild(input);
  // In the bar; on phones beside the message box (compose.js).
  window.claudeWeb.fileButton = window.claudeWeb.bar.addButton('File', 'Upload a file or image (or paste one with Ctrl+V)', function () {
    input.click();
  }, 'upload');
  window.claudeWeb.fileButton.classList.add('cw-attach');
})();
