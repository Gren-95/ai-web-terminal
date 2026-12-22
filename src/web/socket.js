// Loaded in <head>, before ttyd creates its connection: lets other scripts learn when
// the terminal websocket opens and closes, and change what is sent through it. ttyd
// itself does not expose either.
(function () {
  'use strict';

  var NativeWebSocket = window.WebSocket;
  var closeListeners = [];
  var openListeners = [];
  var outgoingFilter = null;
  var current = null;

  function notify(listeners, event) {
    listeners.forEach(function (listener) { listener(event); });
  }

  // A page that is already going to another session (device-session.js) connects nowhere.
  var DEAD = { readyState: 3, send: function () {}, close: function () {}, addEventListener: function () {} };

  function TrackedWebSocket(url, protocols) {
    if (window.claudeWebLeaving) {
      return DEAD;
    }
    var socket = protocols === undefined ? new NativeWebSocket(url) : new NativeWebSocket(url, protocols);
    current = socket;
    socket.addEventListener('open', function (event) { notify(openListeners, event); });
    socket.addEventListener('close', function (event) { notify(closeListeners, event); });
    var nativeSend = socket.send.bind(socket);
    socket.send = function (message) {
      nativeSend(outgoingFilter ? outgoingFilter(message) : message);
    };
    return socket;
  }
  TrackedWebSocket.prototype = NativeWebSocket.prototype;
  ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'].forEach(function (state) {
    TrackedWebSocket[state] = NativeWebSocket[state];
  });
  window.WebSocket = TrackedWebSocket;

  window.claudeWebSocket = {
    onOpen: function (listener) { openListeners.push(listener); },
    onClose: function (listener) { closeListeners.push(listener); },
    isOpen: function () { return current !== null && current.readyState === NativeWebSocket.OPEN; },
    // filter(message) gets every outgoing message and returns the one to send.
    setOutgoingFilter: function (filter) { outgoingFilter = filter; }
  };
})();
