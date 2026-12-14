// Touch gestures on the terminal:
//   swipe up or down    scroll. Sent on as wheel events, so an application that tracks the
//                       mouse (tmux, less) scrolls itself, and otherwise the scrollback moves
//   swipe sideways      arrow keys, if turned on in the menu
//   long press          paste the clipboard
(function () {
  'use strict';

  var SIDEWAYS_SETTING = 'claude-web-swipe-arrows';
  var LONG_PRESS_MS = 600;
  var MOVE_TOLERANCE_PX = 10;
  var ARROW_STEP_PX = 24;
  var CONTEXT_MENU_GUARD_MS = 1000;
  var LEFT = '\x1b[D';
  var RIGHT = '\x1b[C';
  var container = document.getElementById('terminal-container');
  var touch = null;
  var lastTouchAt = 0;
  var isSidewaysOn = window.localStorage.getItem(SIDEWAYS_SETTING) === 'on';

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

  // xterm.js turns a wheel event into whatever the application asked for.
  function sendWheel(deltaY, x, y) {
    var screen = container.querySelector('.xterm-screen');
    if (screen) {
      screen.dispatchEvent(new WheelEvent('wheel', {
        deltaY: deltaY, deltaMode: WheelEvent.DOM_DELTA_PIXEL, clientX: x, clientY: y,
        bubbles: true, cancelable: true
      }));
    }
  }

  function onStart(event) {
    lastTouchAt = Date.now();
    if (event.touches.length !== 1 || !window.term) {
      touch = null;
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
      touch.direction = Math.abs(totalY) >= Math.abs(totalX) ? 'vertical' : 'sideways';
    }
    // The gesture is ours now: keep the page and xterm's own touch scrolling out of it.
    event.preventDefault();
    event.stopPropagation();
    if (touch.direction === 'vertical') {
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

  function onEnd() {
    if (touch) {
      clearTimeout(touch.timer);
      touch = null;
    }
  }

  container.addEventListener('touchstart', onStart, { capture: true, passive: true });
  container.addEventListener('touchmove', onMove, { capture: true, passive: false });
  container.addEventListener('touchend', onEnd, { capture: true, passive: true });
  container.addEventListener('touchcancel', onEnd, { capture: true, passive: true });
  // A long press would also open the browser's context menu on top of the paste.
  container.addEventListener('contextmenu', function (event) {
    if (Date.now() - lastTouchAt < CONTEXT_MENU_GUARD_MS) {
      event.preventDefault();
    }
  });
})();
