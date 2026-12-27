// Links in the terminal. On a computer a click opens one in a new tab and pointing at it shows
// its address; on a phone a tap opens a dialog with the address and what to do with it.
// Programs can mark any text as a link (OSC 8), as Claude Code does, and tmux passes that on
// (host/start.sh). An address that is only text is found here, also when it goes on in the next
// row, which tmux does not tell the terminal.
(function () {
  'use strict';

  var ADDRESS = /\b(?:https?:\/\/|mailto:)[^\s"'<>`{}|\\^\u2500-\u259f]+/g;
  var OPENABLE = /^(?:https?:\/\/|mailto:)/i;
  var MAX_JOINED_ROWS = 20;
  var TAP_MS = 500;
  var TAP_PX = 10;
  // Letters are smaller than a fingertip: how many columns and rows beside a link still count.
  var NEAR = [[0, 0], [-1, 0], [1, 0], [-2, 0], [2, 0], [0, -1], [0, 1]];
  var container = document.getElementById('terminal-container');

  // The characters of a row with the column of each. Rows are counted from the top of the buffer.
  function cellsOf(term, row) {
    var line = term.buffer.active.getLine(row);
    var cells = [];
    for (var x = 0; line && x < term.cols; x++) {
      var cell = line.getCell(x);
      if (cell && cell.getWidth()) {
        cells.push({ row: row, column: x, text: cell.getChars() || ' ', id: cell.extended ? cell.extended.urlId : 0 });
      }
    }
    return cells;
  }

  function isFull(term, row) {
    var line = term.buffer.active.getLine(row);
    var last = line && line.getCell(term.cols - 1);
    return Boolean(last && last.getChars().trim());
  }

  // Marks like the full stop after an address are not part of it, nor is a bracket around it.
  function trimmed(address) {
    var before;
    do {
      before = address;
      address = address.replace(/[.,;:!?*]+$/, '');
      if (/\)$/.test(address) && address.split(')').length > address.split('(').length ||
          /\]$/.test(address) && address.split(']').length > address.split('[').length) {
        address = address.slice(0, -1);
      }
    } while (address !== before);
    return address;
  }

  // The addresses written as plain text in a row, with the rows they come from or go on in.
  function writtenLinks(term, row) {
    var first = row;
    var last = row;
    while (first > 0 && row - first < MAX_JOINED_ROWS && isFull(term, first - 1)) {
      first--;
    }
    while (last - row < MAX_JOINED_ROWS && isFull(term, last) && term.buffer.active.getLine(last + 1)) {
      last++;
    }
    var cells = [];
    for (var y = first; y <= last; y++) {
      cells = cells.concat(cellsOf(term, y));
    }
    var starts = [];
    var text = '';
    cells.forEach(function (cell) {
      starts.push(text.length);
      // Text marked as a link has its own address, whatever it says.
      text += cell.id ? ' '.repeat(cell.text.length) : cell.text;
    });
    return Array.from(text.matchAll(ADDRESS)).map(function (match) {
      var uri = trimmed(match[0]);
      var end = match.index + uri.length;
      return { uri: uri, cells: cells.filter(function (cell, index) {
        return starts[index] >= match.index && starts[index] < end;
      }) };
    }).filter(function (link) {
      return link.uri.replace(/^\w+:\/*/, '') && link.cells.some(function (cell) { return cell.row === row; });
    });
  }

  function markedUri(term, column, row) {
    var line = term.buffer.active.getLine(row);
    var cell = line && line.getCell(column);
    var id = cell && cell.extended && cell.extended.urlId;
    var service = term._core && term._core._oscLinkService;
    var data = id && service && service.getLinkData(id);
    return data ? data.uri : '';
  }

  function uriAt(term, column, row) {
    var marked = markedUri(term, column, row);
    if (marked) {
      return marked;
    }
    var found = writtenLinks(term, row).filter(function (link) {
      return link.cells.some(function (cell) { return cell.row === row && cell.column === column; });
    })[0];
    return found ? found.uri : '';
  }

  // The path of a link to a file on the server; empty for any other link.
  function pathOf(uri) {
    try {
      return /^file:/i.test(uri) ? decodeURIComponent(new URL(uri).pathname) : '';
    } catch (error) {
      return '';
    }
  }

  // ---- The dialog -------------------------------------------------------------------

  var dialog = window.claudeWeb.makeModal('cw-link', 'Link');
  var address = document.createElement('p');
  address.className = 'cw-link-address';
  var actions = document.createElement('div');
  actions.className = 'cw-dialog-actions';
  var shown = '';

  function addAction(element, iconName, label, onClick) {
    element.appendChild(window.claudeWeb.icon(iconName));
    element.appendChild(document.createTextNode(' ' + label));
    element.addEventListener('click', function () {
      onClick();
      dialog.close();
    });
    actions.appendChild(element);
    return element;
  }

  function addButton(iconName, label, onClick) {
    var button = document.createElement('button');
    button.type = 'button';
    return addAction(button, iconName, label, onClick);
  }

  // A real link, so the phone can hand it to the app that belongs to it.
  var open = addAction(document.createElement('a'), 'external', 'Open', function () {});
  open.className = 'cw-link-open';
  open.target = '_blank';
  open.rel = 'noopener noreferrer';
  var download = addButton('download', 'Download', function () { window.claudeWeb.download(shown); });
  addButton('copy', 'Copy', async function () {
    try {
      await navigator.clipboard.writeText(shown);
      window.claudeWeb.showNotice('Copied.', false);
    } catch (error) {
      window.claudeWeb.showNotice('The browser did not allow copying.', true);
    }
  });
  var share = addButton('share', 'Share', function () {
    navigator.share({ url: shown }).catch(function () {}); // closed without choosing
  });
  dialog.appendChild(address);
  dialog.appendChild(actions);

  function showDialog(uri) {
    var path = pathOf(uri);
    var canOpen = OPENABLE.test(uri);
    shown = path || uri;
    address.textContent = shown;
    open.hidden = !canOpen;
    if (canOpen) {
      open.href = uri;
    } else {
      open.removeAttribute('href');
    }
    download.hidden = !path;
    share.hidden = !canOpen || !navigator.share;
    dialog.showModal();
  }

  // ---- A computer: click and hover --------------------------------------------------

  var tip = document.createElement('div');
  tip.id = 'cw-link-tip';
  tip.hidden = true;
  document.body.appendChild(tip);

  function onClick(event, uri) {
    hideTip();
    if (OPENABLE.test(uri)) {
      window.open(uri, '_blank', 'noopener,noreferrer');
    } else {
      showDialog(uri);
    }
  }

  // Text can call itself anything, so where it leads shows before the click.
  function showTip(event, uri) {
    tip.textContent = pathOf(uri) || uri;
    tip.hidden = false;
    var below = event.clientY + 18;
    tip.style.left = Math.max(4, Math.min(event.clientX, window.innerWidth - tip.offsetWidth - 4)) + 'px';
    tip.style.top = (below + tip.offsetHeight > window.innerHeight ? event.clientY - tip.offsetHeight - 10 : below) + 'px';
  }

  function hideTip() {
    tip.hidden = true;
  }

  function provideLinks(term) {
    return {
      provideLinks: function (y, callback) {
        callback(writtenLinks(term, y - 1).map(function (link) {
          var first = link.cells[0];
          var last = link.cells[link.cells.length - 1];
          return {
            text: link.uri,
            range: { start: { x: first.column + 1, y: first.row + 1 }, end: { x: last.column + 1, y: last.row + 1 } },
            activate: onClick, hover: showTip, leave: hideTip
          };
        }));
      }
    };
  }

  // ---- A phone: tap ------------------------------------------------------------------

  function uriNear(term, point) {
    var box = container.querySelector('.xterm-screen').getBoundingClientRect();
    var column = Math.floor((point.clientX - box.left) / box.width * term.cols);
    var row = Math.floor((point.clientY - box.top) / box.height * term.rows);
    for (var i = 0; i < NEAR.length; i++) {
      var x = column + NEAR[i][0];
      var y = row + NEAR[i][1];
      var uri = x >= 0 && x < term.cols && y >= 0 && y < term.rows ?
        uriAt(term, x, term.buffer.active.viewportY + y) : '';
      if (uri) {
        return uri;
      }
    }
    return '';
  }

  window.claudeWeb.whenTerminalReady(function (term) {
    var touched = null;
    term.options.linkHandler = { activate: onClick, hover: showTip, leave: hideTip, allowNonHttpProtocols: true };
    term.registerLinkProvider(provideLinks(term));
    // ttyd's own one stops at the end of a row. The first provider wins, so ours goes in front.
    var service = term._core && term._core._linkProviderService;
    if (service && Array.isArray(service.linkProviders)) {
      service.linkProviders.unshift(service.linkProviders.pop());
    }

    container.addEventListener('touchstart', function (event) {
      var point = event.touches[0];
      touched = event.touches.length === 1 ? { x: point.clientX, y: point.clientY, time: Date.now() } : null;
    }, { capture: true, passive: true });
    container.addEventListener('touchend', function (event) {
      var point = event.changedTouches[0];
      var isTap = touched && !event.defaultPrevented && Date.now() - touched.time < TAP_MS &&
        Math.hypot(point.clientX - touched.x, point.clientY - touched.y) < TAP_PX;
      touched = null;
      var uri = isTap ? uriNear(term, point) : '';
      if (uri) {
        // No mouse press for the terminal as well, which would open the phone's keyboard.
        event.preventDefault();
        showDialog(uri);
      }
    }, { capture: true, passive: false });
  });
})();
