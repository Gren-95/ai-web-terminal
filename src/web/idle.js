// Detach the terminal after a period without input (IDLE_MINUTES on the server, 0 = off).
// The tmux session keeps running; only this browser tab lets go of it.
(function () {
  'use strict';

  var CHECK_MS = 15000;
  var MS_PER_MINUTE = 60000;
  var lastInput = Date.now();

  function markInput() {
    lastInput = Date.now();
  }

  function detach(idleMinutes) {
    var back = encodeURIComponent(window.location.pathname + window.location.search);
    window.location.replace('/_paste/idle.html?minutes=' + idleMinutes + '&back=' + back);
  }

  window.claudeWeb.config.then(function (config) {
    if (!config.idleMinutes) {
      return;
    }
    ['keydown', 'pointerdown', 'paste', 'drop'].forEach(function (name) {
      document.addEventListener(name, markInput, true);
    });
    window.claudeWeb.whenTerminalReady(function (term) {
      term.onData(markInput);
    });
    setInterval(function () {
      var isIdle = Date.now() - lastInput > config.idleMinutes * MS_PER_MINUTE;
      if (isIdle) {
        detach(config.idleMinutes);
      }
    }, CHECK_MS);
  });
})();
