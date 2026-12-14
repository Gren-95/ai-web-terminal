// Loaded in <head>, before ttyd creates its connection: lets other scripts learn when
// the terminal websocket opens and closes. ttyd itself does not expose that.
(function () {
  'use strict';

  var NativeWebSocket = window.WebSocket;
  var closeListeners = [];
  var openListeners = [];

  function notify(listeners, event) {
    listeners.forEach(function (listener) { listener(event); });
  }

  function TrackedWebSocket(url, protocols) {
    var socket = protocols === undefined ? new NativeWebSocket(url) : new NativeWebSocket(url, protocols);
    socket.addEventListener('open', function (event) { notify(openListeners, event); });
    socket.addEventListener('close', function (event) { notify(closeListeners, event); });
    return socket;
  }
  TrackedWebSocket.prototype = NativeWebSocket.prototype;
  ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'].forEach(function (state) {
    TrackedWebSocket[state] = NativeWebSocket[state];
  });
  window.WebSocket = TrackedWebSocket;

  window.claudeWebSocket = {
    onOpen: function (listener) { openListeners.push(listener); },
    onClose: function (listener) { closeListeners.push(listener); }
  };
})();
