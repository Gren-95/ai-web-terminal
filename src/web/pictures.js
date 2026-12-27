// Pictures in the terminal. Claude Code (and other programs) show pictures with the kitty graphics
// protocol: the picture is sent once in an escape sequence, and placeholder characters mark the cells
// it fills. tmux moves those characters like any text, so a picture scrolls with its message. The
// terminal in ttyd's page knows neither part, so this script reads the pictures from the connection
// and draws them over the placeholders.
// Protocol: https://sw.kovidgoyal.net/kitty/graphics-protocol/#unicode-placeholders
(function () {
  'use strict';

  // tmux asks the terminal for its name when it attaches, and programs in it draw pictures only for
  // a name they know. kitty is the one whose protocol is drawn here.
  var TERMINAL_NAME = '\x1bP>|kitty(0.40.0)\x1b\\';
  var OUTPUT = 48; // ttyd's message type '0'
  var ESC = 0x1b;
  var PLACEHOLDER = '\u{10EEEE}';
  // A picture larger than this is dropped, and the oldest go when all together pass the total.
  var MAX_PICTURE_CHARS = 30e6;
  var MAX_TOTAL_CHARS = 120e6;
  var MAX_PIXELS = 50e6;
  var ASK_DELAY_MS = 400;
  var ASK_AGAIN_MS = 5000;
  var MAX_ASKS = 3;
  var MAX_CANVAS_EDGE = 4096;
  // The combining characters that number rows and columns, in order: code points in base 36, with
  // the length of a run of neighbours after a +.
  var MARKS = (
    'lh lp+2 ls lu n1+3 na ne+3 nk+3 nr nv o3+d w3+5 13m+4 13r+3 13w+6 148+2 14b+2 14f 150 ' +
    '174+8 193+5 199+2 1cm+7 1cv+4 1d0 1d3+2 1d7+2 1f4 1f6+2 1f9+2 1fe 1fh 1fj+3 1fn 1fp 1fr ' +
    '1ft+2 1kb+7 1kj 1li+4 1ln+9 1lx+3 1m1+5 1u9 1ub+2 32a+2 32e+2 3tp+3 4pp 4ze 55j 585+8 ' +
    '5ez 5f1+7 5ow+3 5p6+2 5pc 5vk+2 5vn+7 5vv+2 5w1+m 5xa 6hc+2 6hg+4 6hn+2 6ht 6hz 6i1 6i8 ' +
    '8vj+3 928+w wvj wvw+2 wz4+2 xcw+i xps xpu+2 xpz+2 xq6+2 xq9 1e74+7 1gjz 1gl4 2jyd+5 ' +
    '2jze+4 2k3m+3'
  ).split(' ');
  var markNumbers = new Map();
  MARKS.forEach(function (run) {
    var parts = run.split('+');
    var first = parseInt(parts[0], 36);
    for (var i = 0; i < parseInt(parts[1] || '1', 36); i++) {
      markNumbers.set(String.fromCodePoint(first + i), markNumbers.size);
    }
  });

  var pictures = new Map(); // id -> { bitmap, columns, rows, chars }
  var pending = null; // the picture whose parts are still arriving
  var arrivals = 0;
  var redraw = function () {};
  var viewed = null; // the picture open in the viewer: { id, columns, clickedAt }

  // Reading the connection

  var GROUND = 0, AFTER_ESC = 1, CSI = 2, STRING = 3, STRING_ESC = 4;
  var state = GROUND;
  var sequence = [];
  var isGraphics = false;
  var length = 0;

  function resetReader() {
    state = GROUND;
    sequence = [];
    length = 0;
    pending = null;
  }

  function endOfString() {
    if (isGraphics && length <= MAX_PICTURE_CHARS) {
      onGraphics(sequence.join(''));
    }
    sequence = [];
    length = 0;
    state = GROUND;
  }

  var latin1 = new TextDecoder('latin1');

  // Sequences may be cut anywhere between two messages, so the state is kept.
  function read(bytes) {
    var at = 1;
    while (at < bytes.length) {
      if (state === GROUND) {
        at = bytes.indexOf(ESC, at);
        if (at === -1) {
          return;
        }
        state = AFTER_ESC;
        at++;
      } else if (state === AFTER_ESC) {
        var kind = bytes[at];
        // [ starts a control sequence; P, ], ^, _ and X start a string that ends with ESC \.
        state = kind === 0x5b ? CSI : [0x50, 0x5d, 0x5e, 0x5f, 0x58].indexOf(kind) !== -1 ? STRING :
          kind === ESC ? AFTER_ESC : GROUND;
        isGraphics = kind === 0x5f;
        at++;
      } else if (state === CSI) {
        var code = bytes[at];
        if (code === ESC) {
          sequence = [];
          state = AFTER_ESC;
        } else {
          sequence.push(String.fromCharCode(code));
          if (code >= 0x40 && code <= 0x7e) {
            if (/^>0?q$/.test(sequence.join(''))) {
              window.claudeWebSocket.sendInput(TERMINAL_NAME);
            }
            sequence = [];
            state = GROUND;
          }
        }
        at++;
      } else if (state === STRING) {
        var end = at;
        // An operating system command may also end with BEL; no string goes on past CAN or SUB.
        while (end < bytes.length && bytes[end] !== ESC && bytes[end] !== 7 && bytes[end] !== 0x18 && bytes[end] !== 0x1a) {
          end++;
        }
        length += end - at;
        if (isGraphics && length <= MAX_PICTURE_CHARS) {
          sequence.push(latin1.decode(bytes.subarray(at, end)));
        }
        if (end < bytes.length) {
          if (bytes[end] === ESC) {
            state = STRING_ESC;
          } else {
            isGraphics = false;
            endOfString();
          }
        }
        at = end + 1;
      } else if (bytes[at] === 0x5c) {
        endOfString();
        at++;
      } else {
        // An escape inside a string breaks it off and starts something new.
        isGraphics = false;
        endOfString();
        state = AFTER_ESC;
      }
    }
  }

  // Pictures

  function onGraphics(text) {
    if (text.charAt(0) !== 'G') {
      return;
    }
    var split = text.indexOf(';');
    var payload = split === -1 ? '' : text.slice(split + 1);
    var keys = {};
    text.slice(1, split === -1 ? undefined : split).split(',').forEach(function (pair) {
      keys[pair.charAt(0)] = pair.slice(2);
    });
    if (pending && keys.a === undefined && keys.i === undefined) {
      addPart(payload, keys.m);
      return;
    }
    pending = null;
    var action = keys.a || 't';
    if (action === 'd') {
      // Capital letters free the picture; small ones only take it off the screen, which the
      // program does by removing the placeholders.
      if (keys.d === 'A') {
        pictures.clear();
      } else if (keys.d === 'I') {
        pictures.delete(Number(keys.i));
      }
      redraw();
    } else if (action === 'p') {
      var known = pictures.get(Number(keys.i));
      if (known && Number(keys.c) && Number(keys.r)) {
        known.columns = Number(keys.c);
        known.rows = Number(keys.r);
        redraw();
      }
    } else if ((action === 'T' || action === 't') && Number(keys.i) && (!keys.t || keys.t === 'd')) {
      // Only pictures sent in the sequence itself: this page cannot read files on the server.
      pending = { keys: keys, parts: [], chars: 0 };
      addPart(payload, keys.m);
    }
  }

  function addPart(payload, more) {
    pending.parts.push(payload);
    pending.chars += payload.length;
    if (pending.chars > MAX_PICTURE_CHARS) {
      pending = null;
    } else if (more !== '1') {
      var complete = pending;
      pending = null;
      decode(complete);
    }
  }

  async function toBitmap(keys, bytes) {
    var data = bytes;
    if (keys.o === 'z') {
      var stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
      data = new Uint8Array(await new Response(stream).arrayBuffer());
    }
    if (keys.f === '100') {
      return createImageBitmap(new Blob([data], { type: 'image/png' }));
    }
    var width = Number(keys.s);
    var height = Number(keys.v);
    if (!(width * height > 0 && width * height <= MAX_PIXELS)) {
      throw new Error('picture without a usable size');
    }
    var pixels = new Uint8ClampedArray(width * height * 4);
    var depth = keys.f === '24' ? 3 : 4;
    for (var from = 0, to = 0; to < pixels.length; from += depth, to += 4) {
      pixels[to] = data[from];
      pixels[to + 1] = data[from + 1];
      pixels[to + 2] = data[from + 2];
      pixels[to + 3] = depth === 4 ? data[from + 3] : 255;
    }
    return createImageBitmap(new ImageData(pixels, width, height));
  }

  async function decode(sent) {
    var order = ++arrivals;
    var id = Number(sent.keys.i);
    try {
      var text = atob(sent.parts.join(''));
      var bytes = new Uint8Array(text.length);
      for (var i = 0; i < text.length; i++) {
        bytes[i] = text.charCodeAt(i);
      }
      var bitmap = await toBitmap(sent.keys, bytes);
      var known = pictures.get(id);
      if (known && known.order > order) {
        return;
      }
      pictures.delete(id);
      pictures.set(id, {
        bitmap: bitmap, order: order, first: known ? known.first : order, chars: sent.chars,
        columns: Number(sent.keys.c) || 0, rows: Number(sent.keys.r) || 0
      });
      dropOldest();
      redraw();
      if (viewed && viewed.id === id) {
        window.claudeWeb.viewer.show(bitmap);
      }
    } catch (error) {
      console.warn('A picture in the terminal could not be read:', error);
    }
  }

  function dropOldest() {
    var total = 0;
    pictures.forEach(function (picture) { total += picture.chars; });
    pictures.forEach(function (picture, id) {
      if (total > MAX_TOTAL_CHARS && pictures.size > 1) {
        total -= picture.chars;
        pictures.delete(id);
      }
    });
  }

  // Drawing

  // The colour of a placeholder is the picture's number; marks after it give its row and column in
  // the picture and the number's highest byte. What is left out follows from the cell before.
  function readCell(cell, before) {
    var marks = Array.from(cell.getChars()).slice(1).map(function (mark) { return markNumbers.get(mark); });
    var number = cell.isFgDefault() ? 0 : cell.getFgColor();
    var follows = before && before.number === number && (marks[0] === undefined || marks[0] === before.row);
    var row = marks[0] !== undefined ? marks[0] : follows ? before.row : 0;
    var column = marks[1] !== undefined ? marks[1] : follows ? before.column + 1 : 0;
    var high = marks[2] !== undefined ? marks[2] : follows && column === before.column + 1 ? before.high : 0;
    return { number: number, row: row, column: column, high: high, id: high * 0x1000000 + number };
  }

  // Runs of neighbouring cells that show neighbouring parts of one picture.
  function findRuns(term) {
    var buffer = term.buffer.active;
    var runs = [];
    for (var y = 0; y < term.rows; y++) {
      var line = buffer.getLine(buffer.viewportY + y);
      if (!line || line.translateToString(true).indexOf(PLACEHOLDER) === -1) {
        continue;
      }
      var before = null;
      var run = null;
      for (var x = 0; x < term.cols; x++) {
        var cell = line.getCell(x);
        if (!cell || cell.getChars().indexOf(PLACEHOLDER) !== 0) {
          before = run = null;
          continue;
        }
        var part = readCell(cell, before);
        if (run && run.id === part.id && run.row === part.row && part.column === before.column + 1) {
          run.length++;
        } else {
          run = { id: part.id, row: part.row, column: part.column, x: x, y: y, length: 1 };
          runs.push(run);
        }
        before = part;
      }
    }
    return runs;
  }

  // The placeholder characters are not drawn as text: the font has no shape for them, and the
  // boxes shown instead reach into the next cell. xterm.js offers no way to change a cell, so this
  // sets its "invisible" flag in the buffer, before the terminal draws. The ttyd version is pinned
  // (Dockerfile); if a new one differs here, only those boxes come back.
  var CELL_SIZE = 3;
  var FOREGROUND = 1;
  var INVISIBLE = 0x40000000;
  function hidePlaceholders(term) {
    var buffer = term.buffer.active;
    var inner = term._core && term._core.buffer && term._core.buffer.lines;
    for (var y = 0; inner && y < term.rows; y++) {
      var line = buffer.getLine(buffer.baseY + y);
      if (!line || line.translateToString(true).indexOf(PLACEHOLDER) === -1) {
        continue;
      }
      var stored = inner.get(buffer.baseY + y);
      if (!stored || !stored._data) {
        return;
      }
      for (var x = 0; x < term.cols; x++) {
        if (line.getCell(x).getChars().indexOf(PLACEHOLDER) === 0) {
          stored._data[x * CELL_SIZE + FOREGROUND] |= INVISIBLE;
        }
      }
    }
  }

  function start(term) {
    var screen = term.element.querySelector('.xterm-screen');
    var canvas = document.createElement('canvas');
    canvas.id = 'cw-pictures';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.hidden = true;
    screen.appendChild(canvas);
    var asks = new Map();
    var askTimer = null;

    function draw() {
      var runs = findRuns(term);
      canvas.hidden = runs.length === 0;
      if (!runs.length) {
        return;
      }
      var box = screen.getBoundingClientRect();
      // Zoomed in (touch.js) the box is larger, and the pictures sharper, up to what phones can draw.
      var ratio = Math.min(window.devicePixelRatio || 1, MAX_CANVAS_EDGE / Math.max(box.width, box.height));
      var width = Math.round(box.width * ratio);
      var height = Math.round(box.height * ratio);
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      var cellWidth = width / term.cols;
      var cellHeight = height / term.rows;
      var context = canvas.getContext('2d');
      context.clearRect(0, 0, width, height);
      context.imageSmoothingQuality = 'high';
      var background = (term.options.theme && term.options.theme.background) || '#000';
      var missing = [];
      runs.forEach(function (run) {
        // Whole pixels, so no line shows between two rows of a picture.
        var left = Math.round(run.x * cellWidth);
        var top = Math.round(run.y * cellHeight);
        var right = Math.round((run.x + run.length) * cellWidth);
        var bottom = Math.round((run.y + 1) * cellHeight);
        context.fillStyle = background;
        context.fillRect(left, top, right - left, bottom - top);
        var picture = pictures.get(run.id);
        if (!picture || !picture.columns || !picture.rows) {
          missing.push(run.id);
          return;
        }
        // The whole picture, as large as fits its cells and in the middle of them.
        var fullWidth = picture.columns * cellWidth;
        var fullHeight = picture.rows * cellHeight;
        var scale = Math.min(fullWidth / picture.bitmap.width, fullHeight / picture.bitmap.height);
        var drawnWidth = picture.bitmap.width * scale;
        var drawnHeight = picture.bitmap.height * scale;
        context.save();
        context.beginPath();
        context.rect(left, top, right - left, bottom - top);
        context.clip();
        context.drawImage(picture.bitmap,
          (run.x - run.column) * cellWidth + (fullWidth - drawnWidth) / 2,
          (run.y - run.row) * cellHeight + (fullHeight - drawnHeight) / 2, drawnWidth, drawnHeight);
        context.restore();
      });
      askFor(missing);
    }

    // After a reload, or on another device, the placeholders are on the screen but the pictures
    // went to the page before. Claude Code sends them again when the terminal gets the focus, so
    // the page says it lost the focus and has it again.
    function askFor(missing) {
      var isWorthAsking = missing.some(function (id) { return (asks.get(id) || 0) < MAX_ASKS; });
      if (!isWorthAsking || askTimer || !term.modes.sendFocusMode) {
        return;
      }
      askTimer = setTimeout(function () {
        var wanted = new Set(findRuns(term).map(function (run) { return run.id; })
          .filter(function (id) { return !pictures.has(id); }));
        if (wanted.size && window.claudeWebSocket.isOpen()) {
          wanted.forEach(function (id) { asks.set(id, (asks.get(id) || 0) + 1); });
          window.claudeWebSocket.sendInput('\x1b[O\x1b[I' + (document.hasFocus() ? '' : '\x1b[O'));
        }
        askTimer = setTimeout(function () {
          askTimer = null;
          redraw();
        }, ASK_AGAIN_MS);
      }, ASK_DELAY_MS);
    }

    // On a phone a tap on a picture opens it over the whole page (viewer.js). What the terminal
    // got is a thumbnail; Claude Code sends a sharper copy when the picture is clicked, which also
    // makes it larger in the terminal. So the page clicks it, and once more on closing.
    var TAP_MS = 500;
    var TAP_PX = 10;
    var SHARP_PIXELS = 1000;
    var PATIENCE_MS = 1500;
    var CLICKS_APART_MS = 700; // closer together they could be taken for a double click
    var container = document.getElementById('terminal-container');
    var touched = null;

    function runAt(clientX, clientY) {
      var box = screen.getBoundingClientRect();
      var column = Math.floor((clientX - box.left) / box.width * term.cols);
      var row = Math.floor((clientY - box.top) / box.height * term.rows);
      return findRuns(term).filter(function (run) {
        return run.y === row && column >= run.x && column < run.x + run.length;
      })[0];
    }

    function click(run) {
      var at = '\x1b[<0;' + (run.x + 1) + ';' + (run.y + 1);
      window.claudeWebSocket.sendInput(at + 'M' + at + 'm');
    }

    // The clicks go one after the other, as each one moves what is on the screen.
    var clicks = Promise.resolve();

    function wait(ms) {
      return new Promise(function (done) { setTimeout(done, ms); });
    }

    function runOf(id) {
      return findRuns(term).filter(function (run) { return run.id === id; })[0];
    }

    // The file a picture was made from: Claude Code never sends more than a copy of about 1000
    // pixels. Nothing in the terminal names it, so it is the one that looks the same among the files
    // the session has seen (pictures.json).
    var MAX_TRIED = 8;
    var MAX_TRIED_BYTES = 40e6;
    var COMPARED_PX = 128;
    var MAX_DIFFERENCE = 8; // of 255, on average
    var session = new URLSearchParams(window.location.search).get('arg') || '';

    function hasShapeOf(file, bitmap) {
      if (!file.width || !file.height) {
        return true; // not known
      }
      // A photo may be stored on its side.
      return [file.height / file.width, file.width / file.height].some(function (ratio) {
        return Math.abs(bitmap.width * ratio - bitmap.height) <= 2 || Math.abs(bitmap.height / ratio - bitmap.width) <= 2;
      });
    }

    async function pixelsOf(bitmap) {
      var small = await createImageBitmap(bitmap, { resizeWidth: COMPARED_PX, resizeHeight: COMPARED_PX, resizeQuality: 'high' });
      var canvas = document.createElement('canvas');
      canvas.width = canvas.height = COMPARED_PX;
      var context = canvas.getContext('2d');
      context.drawImage(small, 0, 0);
      small.close();
      return context.getImageData(0, 0, COMPARED_PX, COMPARED_PX).data;
    }

    function difference(one, other) {
      var sum = 0;
      for (var i = 0; i < one.length; i++) {
        sum += Math.abs(one[i] - other[i]);
      }
      return sum / one.length;
    }

    // Resolves to { bitmap, file }, or null. isWanted: whether it is still being looked at.
    async function findOriginal(picture, isWanted) {
      var response = await fetch('/_paste/pictures.json?session=' + encodeURIComponent(session),
        { credentials: 'same-origin', cache: 'no-store' });
      var bytes = 0;
      var files = (await response.json()).pictures.filter(function (file) {
        return hasShapeOf(file, picture.bitmap);
      }).slice(0, MAX_TRIED).filter(function (file) {
        bytes += file.size;
        return bytes <= MAX_TRIED_BYTES;
      });
      var wanted = files.length ? await pixelsOf(picture.bitmap) : null;
      var best = null;
      var least = MAX_DIFFERENCE;
      for (var i = 0; i < files.length && isWanted(); i++) {
        try {
          var found = await window.claudeWeb.loadPicture(files[i].path);
          var differs = difference(wanted, await pixelsOf(found.bitmap));
          if (differs < least) {
            least = differs;
            best = found;
          }
        } catch (error) {
          // Gone, or not one this browser can read: on to the next.
        }
      }
      return best;
    }

    // Now viewed: show the file itself. If it is not found, or takes long, ask for Claude's copy.
    function sharpen(id) {
      var picture = pictures.get(id);
      var mine = viewed = { id: id, columns: picture.columns, clickedAt: 0 };
      var isAsked = false;
      function askOnce() {
        if (!isAsked && viewed === mine) {
          isAsked = true;
          askForCopy(mine, picture);
        }
      }
      var timer = setTimeout(askOnce, PATIENCE_MS);
      findOriginal(picture, function () { return viewed === mine; }).catch(function () { return null; }).then(function (found) {
        clearTimeout(timer);
        if (!found) {
          askOnce();
        } else if (viewed === mine) {
          window.claudeWeb.viewer.show(found.bitmap, found.file);
        }
      });
    }

    function askForCopy(mine, picture) {
      if (Math.max(picture.bitmap.width, picture.bitmap.height) >= SHARP_PIXELS) {
        return;
      }
      clicks = clicks.then(function () {
        // One that has scrolled away stays as it is.
        var run = viewed === mine && runOf(mine.id);
        if (run && term.modes.mouseTrackingMode !== 'none' && window.claudeWebSocket.isOpen()) {
          mine.clickedAt = Date.now();
          click(run);
        }
      });
    }

    // No longer viewed: small again in the terminal.
    function restore(was) {
      clicks = clicks.then(async function () {
        if (!was.clickedAt) {
          return;
        }
        await wait(Math.max(0, was.clickedAt + CLICKS_APART_MS - Date.now()));
        var picture = pictures.get(was.id);
        var run = runOf(was.id);
        // Only if the click did make it larger, and it is still on the screen.
        if (!(viewed && viewed.id === was.id) && run && picture && picture.columns > was.columns && window.claudeWebSocket.isOpen()) {
          click(run);
          await wait(CLICKS_APART_MS);
        }
      });
    }

    function view(id) {
      // Every picture of the conversation the page got, in the order they came.
      var ids = Array.from(pictures.keys()).sort(function (a, b) { return pictures.get(a).first - pictures.get(b).first; });
      window.claudeWeb.viewer.open(pictures.get(id).bitmap, {
        onClose: function () {
          var was = viewed;
          viewed = null;
          restore(was);
        },
        gallery: {
          index: ids.indexOf(id), count: ids.length,
          load: async function (index) {
            var picture = pictures.get(ids[index]);
            if (!picture) {
              throw new Error('no longer kept');
            }
            restore(viewed);
            sharpen(ids[index]);
            return { bitmap: picture.bitmap };
          }
        }
      });
      sharpen(id);
    }

    container.addEventListener('touchstart', function (event) {
      var point = event.touches[0];
      touched = event.touches.length === 1 ? { x: point.clientX, y: point.clientY, time: Date.now() } : null;
    }, { capture: true, passive: true });
    container.addEventListener('touchend', function (event) {
      var point = event.changedTouches[0];
      var isTap = touched && Date.now() - touched.time < TAP_MS &&
        Math.hypot(point.clientX - touched.x, point.clientY - touched.y) < TAP_PX;
      touched = null;
      var run = isTap ? runAt(point.clientX, point.clientY) : null;
      if (run && pictures.has(run.id)) {
        // No mouse press for the terminal as well, which would open the phone's keyboard.
        event.preventDefault();
        view(run.id);
      }
    }, { capture: true, passive: false });

    redraw = draw;
    term.onWriteParsed(function () { hidePlaceholders(term); });
    term.onRender(draw);
    window.claudeWebSocket.onOpen(function () { asks.clear(); });
    draw();
  }

  window.claudeWebSocket.onOpen(resetReader);
  window.claudeWebSocket.onMessage(function (event) {
    if (event.data instanceof ArrayBuffer) {
      var bytes = new Uint8Array(event.data);
      if (bytes[0] === OUTPUT) {
        read(bytes);
      }
    }
  });
  window.claudeWeb.whenTerminalReady(start);
})();
