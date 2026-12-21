// "Trust this device" in the menu: attaching from a trusted browser sends no attach message
// (ON_ATTACH). The browser gets a key in a cookie its scripts cannot read; the server keeps only
// its SHA-256 (TRUSTED_DEVICES). Any other browser, and the attach before trusting, still sends
// the message, so someone else cannot quietly trust their own.
(function () {
  'use strict';

  var showNotice = window.claudeWeb.showNotice;

  async function post(action) {
    var reply = await fetch('/_paste/device', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: action })
    });
    if (!reply.ok) {
      throw new Error('refused');
    }
    return reply.json();
  }

  window.claudeWeb.config.then(async function (config) {
    if (!config.canTrust) {
      return;
    }
    var state = { trusted: false };
    try {
      var reply = await fetch('/_paste/device.json');
      if (reply.ok) {
        state = await reply.json();
      }
    } catch (error) {
      return;
    }
    window.claudeWeb.menu.addToggle('Trust this device (no attach message)', 'shield', state.trusted, async function (isOn) {
      try {
        var result = await post(isOn ? 'trust' : 'forget');
        showNotice(result.trusted
          ? 'This device is trusted: attaching from it sends no message.'
          : 'This device is no longer trusted: attaching from it sends the message again.', false);
        return result.trusted;
      } catch (error) {
        showNotice('The device could not be changed. Try again.', true);
        return !isOn;
      }
    });
  });
})();
