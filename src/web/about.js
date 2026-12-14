// About tab of the menu: what this page is, which version runs, who is signed in, and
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
  function addFact(list, name, value) {
    var term = document.createElement('dt');
    var detail = document.createElement('dd');
    term.textContent = name;
    detail.textContent = value;
    list.appendChild(term);
    list.appendChild(detail);
  }

  function buildContent(config) {
    var content = document.createElement('div');
    content.id = 'cw-about';

    var logo = document.createElement('img');
    logo.src = '/_paste/icon-192.png';
    logo.alt = '';
    logo.width = 48;
    logo.height = 48;
    var name = document.createElement('p');
    name.className = 'cw-about-name';
    name.textContent = 'claude-web-terminal';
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

    [logo, name, summary, facts, links].forEach(function (part) {
      content.appendChild(part);
    });
    return content;
  }

  window.claudeWeb.config.then(function (config) {
    window.claudeWeb.menu.addTab({ id: 'about', label: 'About', icon: 'info', order: 4 })
      .appendChild(buildContent(config));
  });
})();
