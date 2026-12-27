// Loaded in <head>, before ttyd creates its connection: lets other scripts learn when
// the terminal websocket opens and closes, what it receives, and change what is sent through it. ttyd
// itself does not expose either.
(function () {
  'use strict';

  var NativeWebSocket = window.WebSocket;
  var closeListeners = [];
  var openListeners = [];
  var messageListeners = [];
  var outgoingFilter = null;
  var current = null;
  var nativeSend = function () {};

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
    // Added before ttyd sets its own handler, so these run before ttyd acts on the message.
    socket.addEventListener('message', function (event) { notify(messageListeners, event); });
    nativeSend = socket.send.bind(socket);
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
    onMessage: function (listener) { messageListeners.push(listener); },
    // As if data had arrived, for the listeners only (used by the tests).
    receive: function (data) { notify(messageListeners, { data: data }); },
    isOpen: function () { return current !== null && current.readyState === NativeWebSocket.OPEN; },
    // Input for the terminal program that no key made (an answer the terminal owes it), past the
    // outgoing filter. ttyd takes input as bytes after a '0'.
    sendInput: function (text) { nativeSend(new TextEncoder().encode('0' + text)); },
    // filter(message) gets every outgoing message and returns the one to send.
    setOutgoingFilter: function (filter) { outgoingFilter = filter; }
  };
})();
