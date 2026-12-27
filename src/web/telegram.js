// The switch in the menu for the server's Telegram messages (host/notify.py sends them).
(function () {
  'use strict';

  window.claudeWeb.config.then(function (config) {
    if (!config.hasTelegram) {
      return;
    }
    var isOn = config.isTelegramOn;
    window.claudeWeb.menu.addToggle('Telegram when Claude is done or needs you', 'send', isOn, async function (isWanted) {
      var message = 'Could not reach the server. Reload the page and try again.';
      try {
        var response = await fetch('/_paste/telegram', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ isOn: isWanted }),
          credentials: 'same-origin'
        });
        var result = await response.json();
        if (result.success) {
          isOn = isWanted;
          return isOn;
        }
        message = result.error.message;
      } catch (error) {
        // The message above says it.
      }
      window.claudeWeb.showNotice(message, true);
      return isOn;
    });
  });
})();
