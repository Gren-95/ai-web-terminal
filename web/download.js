// Get button: download a file from the server by its path. The server only serves
// files inside its DOWNLOAD_ROOTS directories.
(function () {
  'use strict';

  var showNotice = window.claudeWeb.showNotice;

  async function download(path) {
    var url = '/_paste/get?path=' + encodeURIComponent(path);
    var message = 'Could not reach the server. Reload the page and try again.';
    try {
      // Ask first, so a refusal shows as a notice instead of a broken download.
      var check = await fetch(url, { method: 'HEAD', credentials: 'same-origin' });
      if (check.status === 404) {
        showNotice('No such file in a download directory.', true);
        return;
      }
      if (!check.ok) {
        showNotice(message, true);
        return;
      }
      var link = document.createElement('a');
      link.href = url;
      link.download = '';
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (error) {
      showNotice(message, true);
    }
  }

  window.claudeWeb.bar.addButton('Get', 'Download a file from the server', function () {
    var path = window.prompt('Path of the file on the server:');
    if (path) {
      download(path.trim());
    }
  });
})();
