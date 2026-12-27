// Opens a file of the server in the page: a picture in the viewer, and video, sound and text in a
// dialog. A PDF opens in a tab of its own, as phones show none inside a page. What cannot be shown
// can be downloaded from the dialog. The server decides what a file is and which may be read.
(function () {
  'use strict';

  var UNREACHABLE = 'Could not reach the server. Reload the page and try again.';
  var MAX_TEXT_BYTES = 512 * 1024;
  // Phones refuse to draw much larger ones.
  var MAX_PIXELS = 16e6;
  var PICTURE = /\.(png|jpe?g|gif|webp|avif|bmp)$/i;

  function urlOf(path) {
    return '/_paste/view?path=' + encodeURIComponent(path);
  }

  function nameOf(path) {
    return path.split('/').pop();
  }

  var dialog = window.claudeWeb.makeModal('cw-file', 'File');
  var title = dialog.querySelector('h2');
  var body = document.createElement('div');
  body.className = 'cw-file-body';
  var actions = document.createElement('div');
  actions.className = 'cw-dialog-actions';
  var shownPath = '';
  dialog.appendChild(body);
  dialog.appendChild(actions);
  // Stops what is playing, and its download.
  dialog.addEventListener('close', function () {
    var media = body.querySelector('video, audio');
    if (media) {
      media.pause();
      media.removeAttribute('src');
      media.load();
    }
    body.textContent = '';
  });

  function addAction(element, iconName, label, onClick) {
    element.appendChild(window.claudeWeb.icon(iconName));
    element.appendChild(document.createTextNode(' ' + label));
    if (onClick) {
      element.type = 'button';
      element.addEventListener('click', onClick);
    }
    actions.appendChild(element);
    return element;
  }

  var tabLink = addAction(document.createElement('a'), 'external', 'Open');
  tabLink.className = 'cw-link-open';
  tabLink.target = '_blank';
  tabLink.rel = 'noopener noreferrer';
  addAction(document.createElement('button'), 'download', 'Download', function () { window.claudeWeb.download(shownPath); });
  addAction(document.createElement('button'), 'copy', 'Copy path', async function () {
    try {
      await navigator.clipboard.writeText(shownPath);
      window.claudeWeb.showNotice('Copied.', false);
    } catch (error) {
      window.claudeWeb.showNotice('The browser did not allow copying.', true);
    }
  });

  function note(text) {
    var line = document.createElement('p');
    line.textContent = text;
    return line;
  }

  function showDialog(path, content, isPdf) {
    shownPath = path;
    title.textContent = nameOf(path);
    body.textContent = '';
    body.appendChild(content);
    tabLink.hidden = !isPdf;
    if (isPdf) {
      tabLink.href = urlOf(path);
    } else {
      tabLink.removeAttribute('href');
    }
    if (!dialog.open) {
      dialog.showModal();
    }
  }

  function showMedia(path, kind) {
    var media = document.createElement(kind);
    media.controls = true;
    media.preload = 'metadata';
    media.setAttribute('playsinline', '');
    media.addEventListener('error', function () {
      if (media.getAttribute('src')) {
        media.replaceWith(note('This browser cannot play the file.'));
      }
    });
    media.src = urlOf(path);
    showDialog(path, media, false);
  }

  async function showText(path) {
    var response = await fetch(urlOf(path), {
      credentials: 'same-origin', headers: { Range: 'bytes=0-' + (MAX_TEXT_BYTES - 1) }
    });
    // An empty file has no first byte to ask for.
    var text = response.status === 416 ? '' : await response.text();
    var total = Number((response.headers.get('Content-Range') || '').split('/')[1]) || 0;
    var content = document.createElement('div');
    var pre = document.createElement('pre');
    pre.tabIndex = 0;
    pre.textContent = text || '(empty)';
    content.appendChild(pre);
    if (total > MAX_TEXT_BYTES) {
      content.appendChild(note('Only the beginning is shown. Download it for the rest.'));
    }
    showDialog(path, content, false);
    if (text) {
      window.claudeWeb.colourCode(pre, nameOf(path));
    }
  }

  async function loadPicture(path) {
    var response = await fetch(urlOf(path), { credentials: 'same-origin' });
    if (!response.ok) {
      throw new Error('not readable');
    }
    var blob = await response.blob();
    var bitmap = await createImageBitmap(blob);
    var pixels = bitmap.width * bitmap.height;
    if (pixels > MAX_PIXELS) {
      var width = Math.floor(bitmap.width * Math.sqrt(MAX_PIXELS / pixels));
      bitmap.close();
      bitmap = await createImageBitmap(blob, { resizeWidth: width, resizeQuality: 'high' });
    }
    return { bitmap: bitmap, file: new File([blob], nameOf(path), { type: blob.type }) };
  }

  async function showPicture(path, neighbours) {
    try {
      var paths = (neighbours || []).filter(function (one) { return PICTURE.test(one); });
      var index = paths.indexOf(path);
      var picture = await loadPicture(path);
      window.claudeWeb.viewer.open(picture.bitmap, {
        file: picture.file,
        gallery: index === -1 ? null : {
          index: index, count: paths.length, load: function (at) { return loadPicture(paths[at]); }
        }
      });
    } catch (error) {
      showDialog(path, note('This browser cannot show the picture.'), false);
    }
  }

  // neighbours: the paths of the files beside it, to swipe through the pictures among them.
  async function openFile(path, neighbours) {
    try {
      var head = await fetch(urlOf(path), { method: 'HEAD', credentials: 'same-origin' });
      if (head.status === 404) {
        if (!await window.claudeWeb.showFolder(path)) {
          window.claudeWeb.showNotice('Not there, or not in a folder shown here: ' + path, true);
        }
        return;
      }
      if (!head.ok) {
        window.claudeWeb.showNotice(UNREACHABLE, true);
        return;
      }
      var type = head.headers.get('Content-Type') || '';
      if (/^image\//.test(type)) {
        await showPicture(path, neighbours);
      } else if (/^(video|audio)\//.test(type)) {
        showMedia(path, type.split('/')[0]);
      } else if (/^text\//.test(type)) {
        await showText(path);
      } else {
        var isPdf = type === 'application/pdf';
        showDialog(path, note(isPdf ? 'A PDF opens in a tab of its own.' : 'This kind of file cannot be shown here.'), isPdf);
      }
    } catch (error) {
      window.claudeWeb.showNotice(UNREACHABLE, true);
    }
  }

  window.claudeWeb.openFile = openFile;
  window.claudeWeb.loadPicture = loadPicture;
})();
