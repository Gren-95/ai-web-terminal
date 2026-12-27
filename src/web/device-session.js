// Loaded in <head>, before ttyd connects: which session this device opens. A device keeps to
// its own session. The first time, it takes the default one, unless another device is using
// it now: then it starts a session of its own ("phone", "desktop"...), so two devices do not
// share one screen by surprise. Opening a session by its address (?arg=name, the Sessions dialog)
// makes that one this device's.
(function () {
  'use strict';

  var SETTING = 'claude-web-device-session';
  var NAME = /^[A-Za-z0-9_]{0,32}$/;
  var params = new URLSearchParams(window.location.search);
  var store = window.localStorage;

  function go(name) {
    // Before ttyd's connection starts: socket.js makes it a dead one while the page leaves,
    // so the session left behind never sees this tab.
    window.claudeWebLeaving = true;
    params.set('arg', name);
    window.location.replace(window.location.pathname + '?' + params.toString());
  }

  function kind() {
    var isTouch = window.matchMedia('(pointer: coarse)').matches;
    if (isTouch && window.matchMedia('(max-width: 600px)').matches) {
      return 'phone';
    }
    return isTouch ? 'tablet' : 'desktop';
  }

  // The sessions now, asked once, while the page waits: it decides where to connect.
  function sessions() {
    try {
      var request = new XMLHttpRequest();
      request.open('GET', '/_paste/sessions.json', false);
      request.send();
      var result = request.status === 200 ? JSON.parse(request.responseText) : null;
      return result && result.success ? result.sessions : null;
    } catch (error) {
      return null;
    }
  }

  function freeName(taken) {
    var base = kind();
    for (var number = 1; number < 100; number++) {
      var name = number === 1 ? base : base + number;
      if (taken.indexOf(name) === -1) {
        return name;
      }
    }
    return base + Date.now() % 10000;
  }

  if (params.has('arg')) {
    var asked = params.get('arg') || '';
    if (NAME.test(asked)) {
      store.setItem(SETTING, asked);
    }
    return;
  }
  var kept = store.getItem(SETTING);
  if (kept !== null && NAME.test(kept)) {
    if (kept) {
      go(kept);
    }
    return;
  }
  var all = sessions();
  if (!all) {
    return; // No session list (not set up, or signed out): the default one, as before.
  }
  var shared = all.filter(function (session) { return session.name === ''; })[0];
  if (shared && shared.attached > 0) {
    var name = freeName(all.map(function (session) { return session.name; }));
    store.setItem(SETTING, name);
    go(name);
  } else {
    store.setItem(SETTING, '');
  }
})();
