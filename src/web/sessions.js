// Session picker: lists the running tmux sessions and opens or creates one.
// A session is chosen by the page URL: /?arg=name (no arg = the default session).
(function () {
  'use strict';

  var NAME_PATTERN = '[A-Za-z0-9_]{1,32}';
  var DEFAULT_LABEL = 'default';
  var currentName = new URLSearchParams(window.location.search).get('arg') || '';
  var dialog = null;
  var list = null;

  function sessionUrl(name) {
    return name ? '/?arg=' + encodeURIComponent(name) : '/';
  }

  function describe(session) {
    var label = session.name || DEFAULT_LABEL;
    var tabs = session.attached === 1 ? '1 tab' : session.attached + ' tabs';
    return label + ' (' + tabs + ' attached)';
  }

  function showSessions(sessions) {
    list.textContent = '';
    sessions.forEach(function (session) {
      var item = document.createElement('li');
      var link = document.createElement('a');
      link.href = sessionUrl(session.name);
      link.textContent = describe(session);
      if (session.name === currentName) {
        link.setAttribute('aria-current', 'page');
        link.textContent += ', this tab';
      }
      item.appendChild(link);
      list.appendChild(item);
    });
  }

  async function refresh() {
    var message = 'Could not list the sessions. Please try again.';
    try {
      var response = await fetch('/_paste/sessions.json', { credentials: 'same-origin' });
      var result = await response.json();
      if (!result.success) {
        window.claudeWeb.showNotice(result.error.message, true);
        return;
      }
      showSessions(result.sessions);
    } catch (error) {
      window.claudeWeb.showNotice(message, true);
    }
  }

  function buildDialog() {
    dialog = document.createElement('dialog');
    dialog.id = 'cw-sessions';
    dialog.className = 'cw-dialog';
    dialog.setAttribute('aria-labelledby', 'cw-sessions-title');

    var title = document.createElement('h2');
    title.id = 'cw-sessions-title';
    title.textContent = 'Sessions';
    list = document.createElement('ul');

    var form = document.createElement('form');
    var label = document.createElement('label');
    label.textContent = 'New session name';
    var input = document.createElement('input');
    input.name = 'name';
    input.required = true;
    input.pattern = NAME_PATTERN;
    input.title = 'Letters, digits and underscores, at most 32';
    input.autocomplete = 'off';
    input.autocapitalize = 'none';
    label.appendChild(input);
    var open = document.createElement('button');
    open.type = 'submit';
    open.appendChild(window.claudeWeb.icon('sessions'));
    open.appendChild(document.createTextNode(' Open'));
    var close = document.createElement('button');
    close.type = 'button';
    close.appendChild(window.claudeWeb.icon('close'));
    close.appendChild(document.createTextNode(' Close'));
    close.addEventListener('click', function () { dialog.close(); });
    form.appendChild(label);
    form.appendChild(open);
    form.appendChild(close);
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      window.location.assign(sessionUrl(input.value));
    });

    dialog.appendChild(title);
    dialog.appendChild(list);
    dialog.appendChild(form);
    dialog.addEventListener('close', function () {
      if (window.term) {
        window.term.focus();
      }
    });
    document.body.appendChild(dialog);
  }

  window.claudeWeb.config.then(function (config) {
    if (!config.hasSessions) {
      return;
    }
    window.claudeWeb.menu.addAction('Sessions', 'sessions', function () {
      if (!dialog) {
        buildDialog();
      }
      refresh();
      dialog.showModal();
    });
  });
})();
