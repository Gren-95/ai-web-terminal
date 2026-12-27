// Touch gestures on the terminal:
//   pinch               zoom the terminal's view, as one does a photo. The text size, and with it
//                       how much fits on a line, only changes with the slider (display.js)
//   swipe up or down    scroll. Sent on as wheel events, so an application that tracks the
//                       mouse (tmux, less) scrolls itself, and otherwise the scrollback moves
//   swipe when zoomed   move the view; at its top or bottom edge the rest of the way scrolls
//   swipe sideways      arrow keys, if turned on in the menu
//   long press          paste the clipboard
// A tap goes to the program as a mouse press, without opening the phone's keyboard: that belongs
// to the message box (compose.js).
(function () {
  'use strict';

  var SIDEWAYS_SETTING = 'claude-web-swipe-arrows';
  var LONG_PRESS_MS = 600;
  var MOVE_TOLERANCE_PX = 10;
  var ARROW_STEP_PX = 24;
  var CONTEXT_MENU_GUARD_MS = 1000;
  var MAX_ZOOM = 6;
  var SNAP_ZOOM = 1.1; // nearly out again is out
  var LEFT = '\x1b[D';
  var RIGHT = '\x1b[C';
  var container = document.getElementById('terminal-container');
  var touch = null;
  var pinch = null;
  var lastTouchAt = 0;
  var isSidewaysOn = window.localStorage.getItem(SIDEWAYS_SETTING) === 'on';
  var zoom = 1;
  var panX = 0; // where the zoomed view starts, never above 0
  var panY = 0;

  window.claudeWeb.menu.addToggle('Swipe sideways for arrow keys', 'keyboard', isSidewaysOn, function (isOn) {
    isSidewaysOn = isOn;
    window.localStorage.setItem(SIDEWAYS_SETTING, isOn ? 'on' : 'off');
  });

  async function pasteClipboard() {
    try {
      var text = await navigator.clipboard.readText();
      if (text) {
        window.term.paste(text);
      }
    } catch (error) {
      window.claudeWeb.showNotice('The browser did not allow reading the clipboard. Paste from the keyboard instead.', true);
    }
  }

  // ---- The zoomed view ----------------------------------------------------------------

  // Only a transform: the terminal keeps its size, so nothing is laid out again.
  function placeView() {
    var view = window.term.element;
    panX = Math.min(0, Math.max(view.offsetWidth * (1 - zoom), panX));
    panY = Math.min(0, Math.max(view.offsetHeight * (1 - zoom), panY));
    view.style.transformOrigin = '0 0';
    view.style.transform = zoom === 1 ? '' : 'translate(' + panX + 'px, ' + panY + 'px) scale(' + zoom + ')';
  }

  // The middle of two fingers, from the corner the view grows from, and how far apart they are.
  function gripOf(touches) {
    var box = window.term.element.getBoundingClientRect();
    var a = touches[0];
    var b = touches[1];
    return { x: (a.clientX + b.clientX) / 2 - (box.left - panX), y: (a.clientY + b.clientY) / 2 - (box.top - panY),
      spread: Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)) };
  }

  function startPinch(touches) {
    var grip = gripOf(touches);
    // The spot of the terminal between the fingers stays between them.
    pinch = { spread: grip.spread, zoom: zoom, x: (grip.x - panX) / zoom, y: (grip.y - panY) / zoom };
  }

  function movePinch(touches) {
    var grip = gripOf(touches);
    zoom = Math.max(1, Math.min(MAX_ZOOM, pinch.zoom * grip.spread / pinch.spread));
    panX = grip.x - pinch.x * zoom;
    panY = grip.y - pinch.y * zoom;
    placeView();
  }

  function endPinch() {
    pinch = null;
    if (zoom < SNAP_ZOOM) {
      zoom = 1;
    }
    placeView();
    // Pictures are drawn again for the new size (pictures.js).
    window.term.refresh(0, window.term.rows - 1);
  }

  // xterm.js reckons without the zoom: the place on an unzoomed terminal for one on the screen.
  function unzoomed(x, y) {
    var box = container.querySelector('.xterm-screen').getBoundingClientRect();
    return { clientX: box.left + (x - box.left) / zoom, clientY: box.top + (y - box.top) / zoom };
  }

  // xterm.js turns a wheel event into whatever the application asked for.
  function sendWheel(deltaY, x, y) {
    var screen = container.querySelector('.xterm-screen');
    if (screen) {
      screen.dispatchEvent(new WheelEvent('wheel', Object.assign({
        deltaY: deltaY, deltaMode: WheelEvent.DOM_DELTA_PIXEL, bubbles: true, cancelable: true
      }, unzoomed(x, y))));
    }
  }

  function sendPress(x, y) {
    var screen = container.querySelector('.xterm-screen');
    ['mousedown', 'mouseup'].forEach(function (type) {
      screen.dispatchEvent(new MouseEvent(type, Object.assign({
        button: 0, buttons: type === 'mousedown' ? 1 : 0, detail: 1, bubbles: true, cancelable: true
      }, unzoomed(x, y))));
    });
  }

  // ---- Fingers --------------------------------------------------------------------------

  function forget() {
    if (touch) {
      clearTimeout(touch.timer);
      touch = null;
    }
  }

  function onStart(event) {
    lastTouchAt = Date.now();
    forget();
    if (!window.term) {
      return;
    }
    if (event.touches.length === 2) {
      startPinch(event.touches);
      return;
    }
    if (event.touches.length !== 1 || pinch) {
      return;
    }
    var point = event.touches[0];
    touch = {
      startX: point.clientX, startY: point.clientY, lastX: point.clientX, lastY: point.clientY,
      direction: null, arrowRest: 0,
      timer: setTimeout(function () {
        touch.direction = 'pressed';
        pasteClipboard();
      }, LONG_PRESS_MS)
    };
  }

  function onMove(event) {
    if (pinch) {
      event.preventDefault();
      event.stopPropagation();
      if (event.touches.length === 2) {
        movePinch(event.touches);
      }
      return;
    }
    if (!touch || touch.direction === 'pressed') {
      return;
    }
    var point = event.touches[0];
    var totalX = point.clientX - touch.startX;
    var totalY = point.clientY - touch.startY;
    if (!touch.direction) {
      if (Math.abs(totalX) < MOVE_TOLERANCE_PX && Math.abs(totalY) < MOVE_TOLERANCE_PX) {
        return;
      }
      clearTimeout(touch.timer);
      touch.direction = zoom > 1 ? 'view' : Math.abs(totalY) >= Math.abs(totalX) ? 'vertical' : 'sideways';
    }
    // The gesture is ours now: keep the page and xterm's own touch scrolling out of it.
    event.preventDefault();
    event.stopPropagation();
    if (touch.direction === 'view') {
      var wantedY = panY + point.clientY - touch.lastY;
      panX += point.clientX - touch.lastX;
      panY = wantedY;
      placeView();
      if (wantedY !== panY) {
        sendWheel(panY - wantedY, point.clientX, point.clientY);
      }
    } else if (touch.direction === 'vertical') {
      sendWheel(touch.lastY - point.clientY, point.clientX, point.clientY);
    } else if (isSidewaysOn) {
      touch.arrowRest += point.clientX - touch.lastX;
      while (Math.abs(touch.arrowRest) >= ARROW_STEP_PX) {
        window.term.input(touch.arrowRest > 0 ? RIGHT : LEFT, true);
        touch.arrowRest -= Math.sign(touch.arrowRest) * ARROW_STEP_PX;
      }
    }
    touch.lastX = point.clientX;
    touch.lastY = point.clientY;
  }

  function onEnd(event) {
    if (pinch) {
      // The finger that is left does nothing until it is lifted too.
      event.preventDefault();
      if (!event.touches.length) {
        endPinch();
      }
      return;
    }
    // Links and pictures answer to a tap first (links.js, pictures.js). Without zoom the browser's
    // own mouse press is right.
    if (touch && !touch.direction && zoom > 1 && event.type === 'touchend' && !event.defaultPrevented) {
      event.preventDefault();
      sendPress(touch.lastX, touch.lastY);
    }
    forget();
  }

  container.addEventListener('touchstart', onStart, { capture: true, passive: true });
  container.addEventListener('touchmove', onMove, { capture: true, passive: false });
  container.addEventListener('touchend', onEnd, { capture: true, passive: false });
  container.addEventListener('touchcancel', onEnd, { capture: true, passive: false });
  // A long press would also open the browser's context menu on top of the paste.
  container.addEventListener('contextmenu', function (event) {
    if (Date.now() - lastTouchAt < CONTEXT_MENU_GUARD_MS) {
      event.preventDefault();
    }
  });

  window.claudeWeb.whenTerminalReady(function (term) {
    new ResizeObserver(placeView).observe(term.element);

    // The terminal takes the focus from a tap, but asks for no keyboard on the screen. Only the
    // Ctrl and Alt keys of the tool bar do, for the letter that goes with them (bar.js).
    if (window.matchMedia('(pointer: coarse)').matches) {
      term.textarea.inputMode = 'none';
      window.claudeWeb.bar.onModifier(function (isArmed) {
        // Phones look at the input mode when the focus arrives, so it goes and comes back: at once
        // for a press of the key, and after the letter has been dealt with to put the keyboard away.
        // The focus stays with the terminal either way, for a tablet with keys of its own.
        function change() {
          var hadFocus = document.activeElement === term.textarea;
          term.textarea.inputMode = isArmed ? 'text' : 'none';
          if (isArmed || hadFocus) {
            term.textarea.blur();
            term.focus();
          }
        }
        if (isArmed) {
          change();
        } else {
          setTimeout(change, 0);
        }
      });
    }
  });
})();
