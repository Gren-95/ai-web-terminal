// File browser: walk the folders the server allows (DOWNLOAD_ROOTS), click a file to
// download it, or type a path. In folders the server allows (UPLOAD_ROOTS) it can also
// upload. The server checks every path again.
(function () {
  'use strict';

  var showNotice = window.claudeWeb.showNotice;
  var icon = window.claudeWeb.icon;
  var UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];
  var UNREACHABLE = 'Could not reach the server. Reload the page and try again.';
  var dialog = null;
  var list = null;
  var pathLine = null;
  var pathInput = null;
  var uploadHere = null;
  var uploadInput = null;
  var zipFolder = null;
  var currentPath = '';

  function formatSize(bytes) {
    var value = bytes;
    var unit = 0;
    while (value >= 1024 && unit < UNITS.length - 1) {
      value /= 1024;
      unit += 1;
    }
    return (unit === 0 ? value : value.toFixed(1)) + ' ' + UNITS[unit];
  }

  // kind is 'get' for one file or 'zip' for a whole folder.
  async function download(path, kind) {
    var url = '/_paste/' + (kind || 'get') + '?path=' + encodeURIComponent(path);
    try {
      // Ask first, so a refusal shows as a notice instead of a broken download.
      var check = await fetch(url, { method: 'HEAD', credentials: 'same-origin' });
      if (check.status === 404) {
        showNotice('No such file in a download directory.', true);
        return;
      }
      if (check.status === 413) {
        showNotice('This folder is too large to download as a zip.', true);
        return;
      }
      if (!check.ok) {
        showNotice(UNREACHABLE, true);
        return;
      }
      var link = document.createElement('a');
      link.href = url;
      link.download = '';
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (error) {
      showNotice(UNREACHABLE, true);
    }
  }

  function makeEntry(iconName, name, detail, onClick) {
    var item = document.createElement('li');
    var button = document.createElement('button');
    var nameText = document.createElement('span');
    button.type = 'button';
    nameText.className = 'cw-files-name';
    nameText.textContent = name;
    button.appendChild(icon(iconName));
    button.appendChild(nameText);
    if (detail) {
      var detailText = document.createElement('span');
      detailText.className = 'cw-files-size';
      detailText.textContent = detail;
      button.appendChild(detailText);
    }
    button.addEventListener('click', onClick);
    item.appendChild(button);
    return item;
  }

  function showListing(listing) {
    list.textContent = '';
    pathLine.textContent = listing.path || 'Download directories';
    currentPath = listing.path;
    uploadHere.hidden = !listing.canUpload;
    zipFolder.hidden = listing.path === '';
    if (listing.parent !== null) {
      list.appendChild(makeEntry('up', 'Up one folder', '', function () { open(listing.parent); }));
    }
    listing.entries.forEach(function (entry) {
      if (entry.type === 'dir') {
        list.appendChild(makeEntry('folder', entry.name, 'Folder', function () { open(entry.path); }));
      } else {
        list.appendChild(makeEntry('file', entry.name, formatSize(entry.size), function () { download(entry.path); }));
      }
    });
    if (listing.entries.length === 0) {
      var empty = document.createElement('li');
      empty.className = 'cw-files-empty';
      empty.textContent = 'This folder is empty.';
      list.appendChild(empty);
    }
    if (listing.isTruncated) {
      showNotice('This folder has more entries than are shown. Type the path instead.', true);
    }
  }

  async function open(path) {
    try {
      var response = await fetch('/_paste/list.json?path=' + encodeURIComponent(path), { credentials: 'same-origin' });
      var result = await response.json();
      if (!result.success) {
        showNotice(result.error.message, true);
        return;
      }
      showListing(result);
    } catch (error) {
      showNotice(UNREACHABLE, true);
    }
  }

  // Upload into the folder shown, keeping the file names. Never replaces a file.
  async function uploadInto(folder, files) {
    for (var i = 0; i < files.length; i++) {
      showNotice('Uploading ' + files[i].name + '...', false);
      try {
        var response = await fetch('/_paste/upload', {
          method: 'POST',
          headers: {
            'Content-Type': files[i].type || 'application/octet-stream',
            'X-File-Name': encodeURIComponent(files[i].name),
            'X-Target-Dir': encodeURIComponent(folder)
          },
          body: files[i],
          credentials: 'same-origin'
        });
        var result = await response.json();
        showNotice(result.success ? 'Uploaded ' + files[i].name + '.' : result.error.message, !result.success);
      } catch (error) {
        showNotice(UNREACHABLE, true);
      }
    }
    open(folder);
  }

  function buildDialog() {
    dialog = document.createElement('dialog');
    dialog.id = 'cw-files';
    dialog.className = 'cw-dialog';
    dialog.setAttribute('aria-labelledby', 'cw-files-title');

    var title = document.createElement('h2');
    title.id = 'cw-files-title';
    title.textContent = 'Get a file';
    pathLine = document.createElement('p');
    pathLine.className = 'cw-files-path';
    pathLine.setAttribute('aria-live', 'polite');
    list = document.createElement('ul');

    var form = document.createElement('form');
    var label = document.createElement('label');
    label.textContent = 'Or type a path';
    pathInput = document.createElement('input');
    pathInput.name = 'path';
    pathInput.required = true;
    pathInput.autocomplete = 'off';
    pathInput.autocapitalize = 'none';
    pathInput.spellcheck = false;
    label.appendChild(pathInput);
    var get = document.createElement('button');
    get.type = 'submit';
    get.appendChild(icon('download'));
    get.appendChild(document.createTextNode(' Get'));
    var close = document.createElement('button');
    close.type = 'button';
    close.appendChild(icon('close'));
    close.appendChild(document.createTextNode(' Close'));
    close.addEventListener('click', function () { dialog.close(); });
    form.appendChild(label);
    form.appendChild(get);
    form.appendChild(close);
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      download(pathInput.value.trim());
    });

    uploadInput = document.createElement('input');
    uploadInput.type = 'file';
    uploadInput.multiple = true;
    uploadInput.hidden = true;
    uploadInput.addEventListener('change', function () {
      uploadInto(currentPath, Array.prototype.slice.call(uploadInput.files));
      uploadInput.value = '';
    });
    uploadHere = document.createElement('button');
    uploadHere.type = 'button';
    uploadHere.className = 'cw-files-action';
    uploadHere.hidden = true;
    uploadHere.appendChild(icon('upload'));
    uploadHere.appendChild(document.createTextNode(' Upload here'));
    uploadHere.addEventListener('click', function () { uploadInput.click(); });

    dialog.appendChild(title);
    dialog.appendChild(pathLine);
    dialog.appendChild(list);
    dialog.appendChild(uploadInput);
    zipFolder = document.createElement('button');
    zipFolder.type = 'button';
    zipFolder.className = 'cw-files-action';
    zipFolder.hidden = true;
    zipFolder.appendChild(icon('download'));
    zipFolder.appendChild(document.createTextNode(' Download folder as zip'));
    zipFolder.addEventListener('click', function () { download(currentPath, 'zip'); });

    dialog.appendChild(uploadHere);
    dialog.appendChild(zipFolder);
    dialog.appendChild(form);
    dialog.addEventListener('close', function () {
      if (window.term) {
        window.term.focus();
      }
    });
    document.body.appendChild(dialog);
  }

  window.claudeWeb.menu.addAction('Get a file from the server', 'download', function () {
    if (!dialog) {
      buildDialog();
    }
    open('');
    dialog.showModal();
  });
})();
