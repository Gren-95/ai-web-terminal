// Sessions button in the tool bar and its dialog: lists the running tmux sessions, switches to
// one with a press or creates one, and can rename or end them.
// A session is chosen by the page URL: /?arg=name (no arg = the default session).
(function () {
  'use strict';

  var NAME_PATTERN = '[A-Za-z0-9_]{1,32}';
  var DEFAULT_LABEL = 'default';
  var currentName = new URLSearchParams(window.location.search).get('arg') || '';
  var list = null;
  var listed = [];
  var agents = null;
  var agentChoice = null;
  var badge = document.createElement('span');
  // What this browser has seen of each session: the time of the last answer shown here.
  var SEEN_SETTING = 'claude-web-seen-answers';
  var WATCH_MS = 15000;

  function sessionUrl(name) {
    return name ? '/?arg=' + encodeURIComponent(name) : '/';
  }

  function describeAge(seconds) {
    if (seconds < 90) {
      return 'active just now';
    }
    if (seconds < 5400) {
      return 'active ' + Math.round(seconds / 60) + ' min ago';
    }
    if (seconds < 129600) {
      return 'active ' + Math.round(seconds / 3600) + ' h ago';
    }
    return 'active ' + Math.round(seconds / 86400) + ' days ago';
  }

  function agentName(id) {
    var agent = agents && agents.agents.filter(function (one) { return one.id === id; })[0];
    return agent ? agent.name : '';
  }

  var STATES = { working: 'Working', waiting: 'Needs you', idle: 'Idle' };

  function seenAnswers() {
    try {
      return JSON.parse(window.localStorage.getItem(SEEN_SETTING)) || {};
    } catch (error) {
      return {};
    }
  }

  // Claude has a question there, or is done and nobody has looked since: not in this browser, and
  // nobody typed there from another one.
  function needsLook(session) {
    if (session.name === currentName) {
      return false;
    }
    return session.state === 'waiting' ||
      Boolean(session.doneSince) && session.doneSince > Math.max(session.activity, seenAnswers()[session.name] || 0);
  }

  function showBadge(sessions) {
    var seen = seenAnswers();
    sessions.forEach(function (session) {
      if (session.name === currentName && session.doneSince && document.visibilityState === 'visible') {
        seen[currentName] = session.doneSince;
        window.localStorage.setItem(SEEN_SETTING, JSON.stringify(seen));
      }
    });
    var count = sessions.filter(needsLook).length;
    badge.hidden = count === 0;
    badge.textContent = count ? String(count) : '';
    badge.parentNode.setAttribute('aria-description', count === 1 ? '1 session needs a look' :
      count ? count + ' sessions need a look' : '');
  }

  // Quietly: the next look comes soon, and the dialog tells when something is wrong.
  async function watch() {
    if (document.visibilityState !== 'visible') {
      return;
    }
    try {
      var response = await fetch('/_paste/sessions.json', { credentials: 'same-origin' });
      var result = await response.json();
      if (result.success) {
        showBadge(result.sessions);
        var own = result.sessions.filter(function (session) { return session.name === currentName; })[0];
        window.claudeWeb.setEvenScroll(Boolean(own && own.scrollsEvenly));
      }
    } catch (error) {
      // Offline, or signed out: the badge stays as it was.
    }
  }

  // What Claude Code is doing there, and how full its context window is; empty when not known.
  function describeState(session) {
    var isNews = needsLook(session) && session.state === 'idle';
    var parts = STATES[session.state] ? [isNews ? 'Done' : STATES[session.state]] : [];
    if (typeof session.contextPercent === 'number') {
      parts.push('context ' + Math.round(session.contextPercent) + '%');
    }
    return parts.join(' · ');
  }

  function describe(session) {
    var tabs = session.attached === 1 ? '1 tab' : session.attached + ' tabs';
    var age = describeAge(Date.now() / 1000 - session.activity);
    var agent = agents ? agentName(session.agent || 'claude') + ', ' : '';
    return agent + tabs + ' attached, ' + age + ', in ' + session.path;
  }

  async function change(action, body, doneText) {
    var message = 'Could not reach the server. Reload the page and try again.';
    try {
      var response = await fetch('/_paste/sessions/' + action, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        credentials: 'same-origin'
      });
      var result = await response.json();
      window.claudeWeb.showNotice(result.success ? doneText : result.error.message, !result.success);
    } catch (error) {
      window.claudeWeb.showNotice(message, true);
    }
    refresh();
  }

  function makeAction(iconName, label, onClick) {
    var button = document.createElement('button');
    button.type = 'button';
    button.title = label;
    button.setAttribute('aria-label', label);
    button.appendChild(window.claudeWeb.icon(iconName));
    button.addEventListener('click', onClick);
    return button;
  }

  function showSessions(sessions) {
    listed = sessions;
    list.textContent = '';
    sessions.forEach(function (session) {
      var label = session.name || DEFAULT_LABEL;
      var item = document.createElement('li');
      var link = document.createElement('a');
      var name = document.createElement('span');
      var detail = document.createElement('span');
      link.href = sessionUrl(session.name);
      // The device keeps to the session chosen here (device-session.js); the default one has
      // no name in its address, so it is noted before leaving.
      link.addEventListener('click', function () {
        window.localStorage.setItem('claude-web-device-session', session.name);
      });
      name.className = 'cw-session-name';
      name.textContent = label;
      detail.className = 'cw-session-detail';
      detail.textContent = describe(session);
      if (session.name === currentName) {
        link.setAttribute('aria-current', 'page');
        // Already here: nothing to load again.
        link.addEventListener('click', function (event) {
          event.preventDefault();
          link.closest('dialog').close();
        });
        name.textContent += ' (this tab)';
      }
      link.appendChild(name);
      var stateText = describeState(session);
      if (stateText) {
        var state = document.createElement('span');
        state.className = 'cw-session-state';
        state.dataset.state = needsLook(session) && session.state === 'idle' ? 'done' : session.state || '';
        state.textContent = stateText;
        link.appendChild(state);
      }
      link.appendChild(detail);
      item.appendChild(link);
      if (session.name) {
        item.appendChild(makeAction('pencil', 'Rename session ' + label, function () {
          var newName = window.prompt('New name for session ' + label + ' (letters, digits, underscores):');
          if (newName) {
            change('rename', { name: session.name, newName: newName.trim() }, 'Session renamed.');
          }
        }));
      }
      item.appendChild(makeAction('trash', 'End session ' + label, function () {
        if (window.confirm('End session ' + label + '? Everything running in it stops.')) {
          change('end', { name: session.name }, 'Session ended.');
        }
      }));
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
      showBadge(result.sessions);
    } catch (error) {
      window.claudeWeb.showNotice(message, true);
    }
  }

  async function startWith(name, agent) {
    try {
      var response = await fetch('/_paste/sessions/new', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name, agent: agent }),
        credentials: 'same-origin'
      });
      var result = await response.json();
      if (!result.success) {
        window.claudeWeb.showNotice(result.error.message, true);
      }
      return result.success;
    } catch (error) {
      window.claudeWeb.showNotice('Could not reach the server. Reload the page and try again.', true);
      return false;
    }
  }

  // The agents chosen for this server, the default first; the choice shows with two or more.
  function offerAgents(result) {
    agents = result;
    var chosen = window.claudeWeb.agents.chosen(result);
    var select = agentChoice.querySelector('select');
    select.textContent = '';
    chosen.forEach(function (agent, index) {
      var option = document.createElement('option');
      option.value = agent.id;
      option.textContent = agent.name + (index === 0 ? ' (default)' : '');
      select.appendChild(option);
    });
    agentChoice.hidden = chosen.length < 2;
  }

  function buildPanel(panel) {
    var content = document.createElement('div');
    content.id = 'cw-sessions';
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
    agentChoice = document.createElement('label');
    agentChoice.hidden = true;
    agentChoice.textContent = 'Agent';
    var select = document.createElement('select');
    select.name = 'agent';
    agentChoice.appendChild(select);
    form.appendChild(label);
    form.appendChild(agentChoice);
    form.appendChild(open);
    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      var name = input.value;
      var isRunning = listed.some(function (session) { return session.name === name; });
      // A new session with another agent than the default is started first; any other one
      // starts when it is opened.
      if (!agentChoice.hidden && !isRunning && select.selectedIndex > 0) {
        if (!await startWith(name, select.value)) {
          return;
        }
      }
      window.localStorage.setItem('claude-web-device-session', name);
      window.location.assign(sessionUrl(name));
    });

    content.appendChild(list);
    content.appendChild(form);
    panel.appendChild(content);
  }

  window.claudeWeb.config.then(function (config) {
    if (!config.hasSessions) {
      return;
    }
    var dialog = window.claudeWeb.makeModal('cw-sessions-dialog', 'Sessions');
    buildPanel(dialog);
    var button = window.claudeWeb.bar.addButton('Sessions', 'Switch to another session', function () {
      // Agents chosen since are offered too.
      window.claudeWeb.agents.whenLoaded(offerAgents);
      refresh();
      dialog.showModal();
    }, 'sessions', 'start');
    button.setAttribute('aria-haspopup', 'dialog');
    badge.className = 'cw-badge';
    badge.hidden = true;
    button.appendChild(badge);
    watch();
    setInterval(watch, WATCH_MS);
    document.addEventListener('visibilitychange', watch);
    window.claudeWeb.agents.whenLoaded(offerAgents);
  });
})();
