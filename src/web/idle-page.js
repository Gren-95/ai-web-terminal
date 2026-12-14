// Fills in the idle page: how long the tab was idle, and where Reconnect leads.
(function () {
  'use strict';

  var params = new URLSearchParams(window.location.search);
  var minutes = parseInt(params.get('minutes'), 10);
  if (minutes > 0) {
    document.getElementById('reason').textContent =
      'This tab let go of the terminal after ' + minutes + ' minutes without input.';
  }
  // Only follow a path on this site, never another origin.
  var back = params.get('back') || '/';
  var isLocalPath = back.charAt(0) === '/' && back.charAt(1) !== '/' && back.indexOf('\\') === -1;
  document.getElementById('back').setAttribute('href', isLocalPath ? back : '/');
})();
