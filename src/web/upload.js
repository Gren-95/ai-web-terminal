// Files for the agent. A pasted, dropped or picked file is uploaded to the server. On a computer
// its saved path is then typed into the terminal; on a phone it waits above the message box and
// goes along with the message (compose.js). Claude Code attaches an image path as an image and can
// read any other file from its path. Every upload shows how far it is, and can be cancelled.
// Loaded by the patched ttyd page (see inject_script.py), after common.js and bar.js.
(function () {
  'use strict';

  var showNotice = window.claudeWeb.showNotice;
  var icon = window.claudeWeb.icon;
  var UPLOAD_URL = '/_paste/upload';
  var UNREACHABLE = 'Could not upload the file. Reload the page and try again.';
  var MAX_AT_ONCE = 3;
  var SHRINK_SETTING = 'claude-web-shrink';
  // Sharp enough to read the small print in a photo, and a fraction of the megabytes.
  var MAX_EDGE = 2576;
  var MAX_PHOTO_BYTES = 4 * 1024 * 1024;
  var JPEG_QUALITY = 0.9;
  var SHRINKABLE = /^image\/(jpeg|png|avif|heic|heif)$/;
  var isPhone = false;
  var running = 0;
  var queue = [];

  // ---- Photos -----------------------------------------------------------------------

  var shrinkSetting = window.localStorage.getItem(SHRINK_SETTING);
  var isShrinkOn = shrinkSetting ? shrinkSetting === 'on' : window.matchMedia('(pointer: coarse)').matches;
  window.claudeWeb.menu.addToggle('Shrink big photos before upload', 'image', isShrinkOn, function (isOn) {
    isShrinkOn = isOn;
    window.localStorage.setItem(SHRINK_SETTING, isOn ? 'on' : 'off');
  });

  // A smaller copy of a big photo, as JPEG also for an iPhone's HEIC where the browser can read
  // it. Anything else, and what does not get smaller, stays as it is.
  async function shrunk(file) {
    if (!isShrinkOn || !SHRINKABLE.test(file.type)) {
      return file;
    }
    try {
      var bitmap = await createImageBitmap(file);
      var scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
      var isReadable = /jpeg|png/.test(file.type);
      if (isReadable && scale === 1 && file.size <= MAX_PHOTO_BYTES) {
        return file;
      }
      var canvas = document.createElement('canvas');
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      // A PNG may be see-through, which JPEG cannot be.
      var type = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
      var blob = await new Promise(function (done) { canvas.toBlob(done, type, JPEG_QUALITY); });
      if (!blob || isReadable && blob.size >= file.size) {
        return file;
      }
      var name = (file.name || 'photo').replace(/\.\w+$/, '') + (type === 'image/png' ? '.png' : '.jpg');
      return new File([blob], name, { type: type });
    } catch (error) {
      return file;
    }
  }

  // ---- Sending ----------------------------------------------------------------------

  function next() {
    while (running < MAX_AT_ONCE && queue.length) {
      running += 1;
      queue.shift()();
    }
  }

  // Resolves to the server's answer; an XMLHttpRequest, as fetch does not tell the progress.
  function post(file, folder, onProgress, onRequest) {
    return new Promise(function (resolve) {
      var request = new XMLHttpRequest();
      request.open('POST', UPLOAD_URL);
      request.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
      request.setRequestHeader('X-File-Name', encodeURIComponent(file.name || ''));
      if (folder) {
        request.setRequestHeader('X-Target-Dir', encodeURIComponent(folder));
      }
      request.upload.onprogress = function (event) {
        if (event.lengthComputable) {
          onProgress(event.loaded / event.total);
        }
      };
      request.onload = function () {
        try {
          resolve(JSON.parse(request.responseText));
        } catch (error) {
          resolve({ success: false, error: { message: UNREACHABLE } });
        }
      };
      request.onerror = function () { resolve({ success: false, error: { message: UNREACHABLE } }); };
      request.onabort = function () { resolve(null); };
      onRequest(request);
      request.send(file);
    });
  }

  // Starts an upload and shows it in the tray. "done" resolves to the path on the server, or null
  // when it failed (a notice says why) or was cancelled.
  function start(file, tray, options) {
    var upload = { path: null, isDone: false, isRemoved: false };
    var request = null;
    var chip = document.createElement('div');
    chip.className = 'cw-upload';
    var mark = icon('file');
    var thumbUrl = '';
    if (/^image\//.test(file.type)) {
      var picture = document.createElement('img');
      thumbUrl = URL.createObjectURL(file);
      picture.alt = '';
      picture.addEventListener('error', function () { picture.replaceWith(icon('file')); });
      picture.src = thumbUrl;
      mark = picture;
    }
    var name = document.createElement('span');
    name.className = 'cw-upload-name';
    name.textContent = file.name || 'image';
    var state = document.createElement('span');
    state.className = 'cw-upload-state';
    state.setAttribute('role', 'progressbar');
    state.setAttribute('aria-label', 'Uploading ' + name.textContent);
    state.textContent = '0%';
    var remove = document.createElement('button');
    remove.type = 'button';
    remove.setAttribute('aria-label', 'Remove ' + name.textContent);
    remove.title = 'Remove';
    remove.appendChild(icon('close'));
    remove.addEventListener('pointerdown', function (event) { event.preventDefault(); });
    remove.addEventListener('click', function () {
      upload.remove();
      if (request) {
        request.abort();
      }
    });
    [mark, name, state, remove].forEach(function (part) { chip.appendChild(part); });
    tray.appendChild(chip);

    upload.remove = function () {
      upload.isRemoved = true;
      chip.remove();
      if (thumbUrl) {
        URL.revokeObjectURL(thumbUrl);
      }
    };

    function showProgress(part) {
      var percent = Math.floor(part * 100);
      state.textContent = percent + '%';
      state.setAttribute('aria-valuenow', String(percent));
      chip.style.setProperty('--cw-progress', percent + '%');
    }

    upload.done = new Promise(function (resolve) {
      queue.push(async function () {
        var result = null;
        var isFinal = Boolean(options && options.folder);
        var sent = upload.isRemoved || isFinal ? file : await shrunk(file);
        if (!upload.isRemoved) {
          result = await post(sent, isFinal ? options.folder : '', showProgress, function (made) { request = made; });
        }
        request = null;
        running -= 1;
        next();
        if (upload.isRemoved || !result) {
          resolve(null);
          return;
        }
        if (!result.success) {
          upload.remove();
          showNotice(result.error.message, true);
          resolve(null);
          return;
        }
        upload.path = result.path;
        upload.isDone = true;
        chip.classList.add('is-done');
        state.remove();
        resolve(result.path);
      });
      next();
    });
    return upload;
  }

  function makeTray() {
    var tray = document.createElement('div');
    tray.className = 'cw-uploads';
    return tray;
  }

  // ---- For the agent ----------------------------------------------------------------

  var tray = makeTray();
  tray.id = 'cw-attachments';
  tray.setAttribute('role', 'group');
  tray.setAttribute('aria-label', 'Attached files');
  document.body.appendChild(tray);
  var attached = [];

  async function typeWhenDone(upload) {
    var path = await upload.done;
    upload.remove();
    if (path) {
      window.term.paste(path + ' ');
      window.term.focus();
      showNotice('File added.', false);
    }
  }

  async function addAll(files) {
    var uploads = files.map(function (file) { return start(file, tray); });
    if (isPhone) {
      attached = attached.concat(uploads);
      return;
    }
    // They go up side by side, but are typed in the order they were given.
    for (var i = 0; i < uploads.length; i++) {
      await typeWhenDone(uploads[i]);
    }
  }

  function kept() {
    attached = attached.filter(function (upload) { return !upload.isRemoved; });
    return attached;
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

  function interceptFiles(event, dataTransfer) {
    var files = filesFrom(dataTransfer);
    if (files.length === 0) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    addAll(files);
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
    addAll(Array.prototype.slice.call(input.files));
    input.value = '';
  });
  document.body.appendChild(input);
  // In the bar; on phones beside the message box (compose.js).
  window.claudeWeb.fileButton = window.claudeWeb.bar.addButton('File', 'Upload a file or image (or paste one with Ctrl+V)', function () {
    input.click();
  }, 'upload');
  window.claudeWeb.fileButton.classList.add('cw-attach');
  window.claudeWeb.bar.onLayout(function (isNowPhone) { isPhone = isNowPhone; });

  window.claudeWeb.uploads = {
    start: start,
    makeTray: makeTray,
    // What waits to go along with the next message.
    tray: tray,
    isBusy: function () { return kept().some(function (upload) { return !upload.isDone; }); },
    paths: function () { return kept().map(function (upload) { return upload.path; }); },
    clear: function () {
      kept().forEach(function (upload) { upload.remove(); });
      attached = [];
    }
  };
})();
