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
  // Only an address on this site: parsed as the browser would read it, since it drops tabs and
  // line breaks and reads a backslash as a slash ("/\t/evil.example" is another site).
  var target = '/';
  try {
    var url = new URL(back, window.location.origin);
    if (url.origin === window.location.origin) {
      target = url.pathname + url.search + url.hash;
    }
  } catch (error) {
    target = '/';
  }
  document.getElementById('back').setAttribute('href', target);
})();
