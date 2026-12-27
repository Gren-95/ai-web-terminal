// A picture over the whole page, for phones, where the ones in the terminal are too small to see
// anything in (pictures.js opens it on a tap). Pinch or double-tap to zoom, drag to move, 
// buttons share or save it and turn it a quarter; the close button, a tap beside the picture, Esc or the phone's Back closes it.
(function () {
  'use strict';

  var MAX_ZOOM = 8;
  var DOUBLE_TAP_ZOOM = 3;
  var DOUBLE_TAP_MS = 300;
  var MOVE_TOLERANCE_PX = 10;

  var dialog = document.createElement('dialog');
  dialog.id = 'cw-viewer';
  dialog.setAttribute('aria-label', 'Picture');
  dialog.tabIndex = -1;
  dialog.autofocus = true;
  var canvas = document.createElement('canvas');
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'Picture from the terminal');
  var buttons = document.createElement('div');
  buttons.className = 'cw-viewer-buttons';

  function addButton(iconName, label, onClick) {
    var button = document.createElement('button');
    button.type = 'button';
    button.title = label;
    button.setAttribute('aria-label', label);
    button.appendChild(window.claudeWeb.icon(iconName));
    button.addEventListener('click', onClick);
    buttons.appendChild(button);
  }

  // To the phone's share sheet, which can also save it; a download where there is none.
  addButton('share', 'Share or save', function () {
    canvas.toBlob(async function (blob) {
      var stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
      var file = new File([blob], 'picture-' + stamp + '.png', { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({ files: [file] });
          return;
        } catch (error) {
          if (error.name === 'AbortError') {
            return; // closed without choosing
          }
        }
      }
      var link = document.createElement('a');
      link.href = URL.createObjectURL(file);
      link.download = file.name;
      link.click();
      setTimeout(function () { URL.revokeObjectURL(link.href); }, 60000);
    }, 'image/png');
  });
  // A quarter to the right, and the whole picture in view again: a wide one fills an upright phone.
  addButton('rotate', 'Rotate', function () {
    quarters = (quarters + 1) % 4;
    zoom = 1;
    place();
  });
  addButton('close', 'Close', function () { dialog.close(); });
  dialog.appendChild(canvas);
  dialog.appendChild(buttons);
  document.body.appendChild(dialog);

  var onClosed = null;
  var zoom = 1; // 1 is the whole picture in view
  var quarters = 0; // turned to the right
  var x = 0; // how far its middle is from the middle of the screen
  var y = 0;
  var fingers = new Map();
  var hasMoved = false;
  var lastTap = null;

  // Its size on the screen before zooming, turned as it is.
  function fitted() {
    var isOnSide = quarters % 2 === 1;
    var width = isOnSide ? canvas.height : canvas.width;
    var height = isOnSide ? canvas.width : canvas.height;
    var scale = Math.min(dialog.clientWidth / width, dialog.clientHeight / height);
    return { width: width * scale, height: height * scale, scale: scale };
  }

  function place() {
    var size = fitted();
    // No further than its edges, and in the middle where it is smaller than the screen.
    var roomX = Math.max(0, (size.width * zoom - dialog.clientWidth) / 2);
    var roomY = Math.max(0, (size.height * zoom - dialog.clientHeight) / 2);
    x = Math.max(-roomX, Math.min(roomX, x));
    y = Math.max(-roomY, Math.min(roomY, y));
    canvas.style.width = canvas.width * size.scale + 'px';
    canvas.style.height = canvas.height * size.scale + 'px';
    canvas.style.transform = 'translate(-50%, -50%) translate(' + x + 'px, ' + y + 'px) scale(' + zoom +
      ') rotate(' + quarters * 90 + 'deg)';
  }

  // Zooms so that the point of the picture under the fingers stays under them.
  function zoomAt(point, wanted) {
    var next = Math.max(1, Math.min(MAX_ZOOM, wanted));
    var fromX = point.x - dialog.clientWidth / 2;
    var fromY = point.y - dialog.clientHeight / 2;
    x = fromX - (fromX - x) * next / zoom;
    y = fromY - (fromY - y) * next / zoom;
    zoom = next;
  }

  // The middle of the fingers on the screen, and how far apart they are.
  function grip() {
    var all = Array.from(fingers.values());
    var last = all[all.length - 1];
    if (all.length < 2) {
      return { x: last.x, y: last.y, spread: 0 };
    }
    return { x: (all[0].x + all[1].x) / 2, y: (all[0].y + all[1].y) / 2,
      spread: Math.hypot(all[0].x - all[1].x, all[0].y - all[1].y) };
  }

  function positionOf(event) {
    var box = dialog.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  }

  dialog.addEventListener('pointerdown', function (event) {
    if (buttons.contains(event.target)) {
      return;
    }
    if (!fingers.size) {
      hasMoved = false;
    }
    var point = positionOf(event);
    fingers.set(event.pointerId, { x: point.x, y: point.y, startX: point.x, startY: point.y });
    hasMoved = hasMoved || fingers.size > 1;
    dialog.setPointerCapture(event.pointerId);
  });

  dialog.addEventListener('pointermove', function (event) {
    var finger = fingers.get(event.pointerId);
    if (!finger) {
      return;
    }
    var before = grip();
    var point = positionOf(event);
    finger.x = point.x;
    finger.y = point.y;
    hasMoved = hasMoved || Math.hypot(point.x - finger.startX, point.y - finger.startY) > MOVE_TOLERANCE_PX;
    if (!hasMoved) {
      return;
    }
    var now = grip();
    x += now.x - before.x;
    y += now.y - before.y;
    if (before.spread && now.spread) {
      zoomAt(now, zoom * now.spread / before.spread);
    }
    place();
  });

  function onTap(point, time) {
    if (lastTap && time - lastTap.time < DOUBLE_TAP_MS) {
      lastTap = null;
      zoomAt(point, zoom > 1 ? 1 : DOUBLE_TAP_ZOOM);
      place();
      return;
    }
    var box = canvas.getBoundingClientRect();
    var frame = dialog.getBoundingClientRect();
    var isOnPicture = point.x >= box.left - frame.left && point.x <= box.right - frame.left &&
      point.y >= box.top - frame.top && point.y <= box.bottom - frame.top;
    if (isOnPicture) {
      lastTap = { time: time };
    } else {
      dialog.close();
    }
  }

  function onLift(event) {
    if (!fingers.delete(event.pointerId) || fingers.size || hasMoved || event.type === 'pointercancel') {
      return;
    }
    onTap(positionOf(event), event.timeStamp);
  }
  dialog.addEventListener('pointerup', onLift);
  dialog.addEventListener('pointercancel', onLift);
  new ResizeObserver(function () {
    if (dialog.open) {
      place();
    }
  }).observe(dialog);

  dialog.addEventListener('close', function () {
    fingers.clear();
    canvas.width = canvas.height = 0;
    if (onClosed) {
      onClosed();
      onClosed = null;
    }
  });

  // Shows the picture; while one is open, a sharper copy takes its place, zoom and all.
  function show(bitmap) {
    if (bitmap.width <= canvas.width) {
      return;
    }
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext('2d').drawImage(bitmap, 0, 0);
    place();
  }

  function open(bitmap, whenClosed) {
    onClosed = whenClosed;
    zoom = 1;
    quarters = 0;
    x = y = 0;
    lastTap = null;
    canvas.width = canvas.height = 0;
    dialog.showModal();
    show(bitmap);
  }

  window.claudeWeb.viewer = { open: open, show: show };
})();
