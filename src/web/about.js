// About entry in the menu: what this page is, which version runs, who is signed in, and
// where to find the source, the documentation and the issue tracker.
(function () {
  'use strict';

  var PROJECT_URL = 'https://github.com/Gren-95/claude-web-terminal';
  var LINKS = [
    { label: 'Source code', path: '' },
    { label: 'Documentation', path: '/tree/main/docs' },
    { label: 'Report a problem', path: '/issues' },
    { label: 'Licence: GPL-3.0', path: '/blob/main/LICENSE' }
  ];
  var icon = window.claudeWeb.icon;
  var dialog = null;

  function addFact(list, name, value) {
    var term = document.createElement('dt');
    var detail = document.createElement('dd');
    term.textContent = name;
    detail.textContent = value;
    list.appendChild(term);
    list.appendChild(detail);
  }

  function buildDialog(config) {
    dialog = document.createElement('dialog');
    dialog.id = 'cw-about';
    dialog.className = 'cw-dialog';
    dialog.setAttribute('aria-labelledby', 'cw-about-title');

    var logo = document.createElement('img');
    logo.src = '/_paste/icon-192.png';
    logo.alt = '';
    logo.width = 64;
    logo.height = 64;
    var title = document.createElement('h2');
    title.id = 'cw-about-title';
    title.textContent = 'claude-web-terminal';
    var summary = document.createElement('p');
    summary.textContent = 'Claude Code on your server, in a browser terminal.';

    var facts = document.createElement('dl');
    addFact(facts, 'Version', config.version);
    if (config.ttydVersion) {
      addFact(facts, 'ttyd', config.ttydVersion);
    }
    if (config.user) {
      addFact(facts, 'Signed in as', config.user);
    }

    var links = document.createElement('ul');
    LINKS.forEach(function (link) {
      var item = document.createElement('li');
      var anchor = document.createElement('a');
      anchor.href = PROJECT_URL + link.path;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      anchor.textContent = link.label;
      item.appendChild(anchor);
      links.appendChild(item);
    });

    var actions = document.createElement('div');
    actions.className = 'cw-dialog-actions';
    var close = document.createElement('button');
    close.type = 'button';
    close.appendChild(icon('close'));
    close.appendChild(document.createTextNode(' Close'));
    close.addEventListener('click', function () { dialog.close(); });
    actions.appendChild(close);

    [logo, title, summary, facts, links, actions].forEach(function (part) {
      dialog.appendChild(part);
    });
    dialog.addEventListener('close', function () {
      if (window.term) {
        window.term.focus();
      }
    });
    document.body.appendChild(dialog);
  }

  window.claudeWeb.config.then(function (config) {
    window.claudeWeb.menu.addAction('About', 'info', function () {
      if (!dialog) {
        buildDialog(config);
      }
      dialog.showModal();
    });
  });
})();
