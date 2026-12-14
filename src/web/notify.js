// Tell the user when the terminal rings its bell while the tab is in the background:
// a mark in the tab title, and a browser notification if that is turned on in the menu.
// Claude Code rings the bell when it finishes or needs input, if set up to (see README).
(function () {
  'use strict';

  var SETTING = 'claude-web-notify';
  var TITLE_MARK = '\u25cf ';
  var hasNotifications = 'Notification' in window;
  var isWanted = hasNotifications && window.localStorage.getItem(SETTING) === 'on' &&
    Notification.permission === 'granted';

  function markTitle() {
    if (document.title.indexOf(TITLE_MARK) !== 0) {
      document.title = TITLE_MARK + document.title;
    }
  }

  function clearTitle() {
    if (document.title.indexOf(TITLE_MARK) === 0) {
      document.title = document.title.slice(TITLE_MARK.length);
    }
  }

  function onBell() {
    if (document.visibilityState === 'visible') {
      return;
    }
    markTitle();
    if (isWanted) {
      var note = new Notification('Claude needs you', {
        body: 'The terminal rang its bell.',
        tag: 'claude-web-bell',
        icon: '/_paste/icon-192.png'
      });
      note.onclick = function () {
        window.focus();
        note.close();
      };
    }
  }

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') {
      clearTitle();
    }
  });
  window.claudeWeb.whenTerminalReady(function (term) {
    term.onBell(onBell);
  });

  if (!hasNotifications) {
    return;
  }
  window.claudeWeb.menu.addToggle('Notify me on the terminal bell', 'bell', isWanted, async function (isOn) {
    isWanted = isOn && (await Notification.requestPermission()) === 'granted';
    if (isOn && !isWanted) {
      window.claudeWeb.showNotice('Notifications are blocked for this site in the browser settings.', true);
    }
    window.localStorage.setItem(SETTING, isWanted ? 'on' : 'off');
    return isWanted;
  });
})();
