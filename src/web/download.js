// Files tab of the menu, a file browser: walk the folders the server allows (DOWNLOAD_ROOTS), click a file to
// look at it (openfile.js), download it, or type a path. In folders the server allows (UPLOAD_ROOTS) it can also
// upload. The server checks every path again.
(function () {
  'use strict';

  var showNotice = window.claudeWeb.showNotice;
  var icon = window.claudeWeb.icon;
  var UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];
  var UNREACHABLE = 'Could not reach the server. Reload the page and try again.';
  var FILE_ICONS = /\.(png|jpe?g|gif|webp|avif|bmp)$/i;
  var list = null;
  var pathLine = null;
  var pathInput = null;
  var uploadHere = null;
  var uploadInput = null;
  var zipFolder = null;
  var tray = window.claudeWeb.uploads.makeTray();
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
    var files = listing.entries.filter(function (entry) { return entry.type !== 'dir'; })
      .map(function (entry) { return entry.path; });
    listing.entries.forEach(function (entry) {
      if (entry.type === 'dir') {
        list.appendChild(makeEntry('folder', entry.name, 'Folder', function () { open(entry.path); }));
      } else {
        var item = makeEntry(FILE_ICONS.test(entry.name) ? 'image' : 'file', entry.name, formatSize(entry.size), function () {
          window.claudeWeb.openFile(entry.path, files);
        });
        var get = document.createElement('button');
        get.type = 'button';
        get.className = 'cw-files-get';
        get.title = 'Download';
        get.setAttribute('aria-label', 'Download ' + entry.name);
        get.appendChild(icon('download'));
        get.addEventListener('click', function () { download(entry.path); });
        item.appendChild(get);
        list.appendChild(item);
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
    await Promise.all(files.map(async function (file) {
      var upload = window.claudeWeb.uploads.start(file, tray, { folder: folder });
      if (await upload.done) {
        upload.remove();
        showNotice('Uploaded ' + file.name + '.', false);
      }
    }));
    if (currentPath === folder) {
      open(folder);
    }
  }

  function buildPanel(panel) {
    var content = document.createElement('div');
    content.id = 'cw-files';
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
    form.appendChild(label);
    form.appendChild(get);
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

    content.appendChild(pathLine);
    content.appendChild(list);
    content.appendChild(tray);
    content.appendChild(uploadInput);
    zipFolder = document.createElement('button');
    zipFolder.type = 'button';
    zipFolder.className = 'cw-files-action';
    zipFolder.hidden = true;
    zipFolder.appendChild(icon('download'));
    zipFolder.appendChild(document.createTextNode(' Download folder as zip'));
    zipFolder.addEventListener('click', function () { download(currentPath, 'zip'); });

    content.appendChild(uploadHere);
    content.appendChild(zipFolder);
    content.appendChild(form);
    panel.appendChild(content);
  }

  var hasListing = false;
  buildPanel(window.claudeWeb.menu.addTab({
    id: 'files', label: 'Files', icon: 'folder', order: 2,
    // Start at the download directories the first time; afterwards stay where the user was.
    onShow: function () {
      open(hasListing ? currentPath : '');
      hasListing = true;
    }
  }));

  // Opens the Files tab at a folder; false when there is no such folder to show.
  async function showFolder(path) {
    var response = await fetch('/_paste/list.json?path=' + encodeURIComponent(path), { credentials: 'same-origin' });
    if (!response.ok) {
      return false;
    }
    currentPath = path;
    hasListing = true;
    window.claudeWeb.menu.open('files');
    return true;
  }

  // For openfile.js.
  window.claudeWeb.download = download;
  window.claudeWeb.showFolder = showFolder;
})();
