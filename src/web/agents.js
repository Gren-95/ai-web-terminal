// Agents tab of the menu: the terminal AI agents this server runs (Claude Code, Codex CLI,
// Gemini CLI...). New sessions start the default one; the Sessions dialog can start the others.
// The first time, before any is chosen, the menu opens on this tab by itself.
// Other scripts use claudeWeb.agents: the list (whenLoaded) and the agent of this tab's
// session (current), whose usage command the meters type.
(function () {
  'use strict';

  var session = new URLSearchParams(window.location.search).get('arg') || '';
  var icon = window.claudeWeb.icon;
  var showNotice = window.claudeWeb.showNotice;
  var state = null;
  var form = null;
  var list = null;

  async function fetchAgents() {
    var response = await fetch('/_paste/agents.json', { credentials: 'same-origin', cache: 'no-store' });
    var result = await response.json();
    if (!result.success) {
      throw new Error(result.error.message);
    }
    return result;
  }

  // Resolves to the agents (null where the server has none to offer, or could not say).
  var loaded = window.claudeWeb.config.then(function (config) {
    return config.hasAgents ? fetchAgents() : null;
  }).catch(function () { return null; });

  // The chosen agents, the default first.
  function chosenOf(result) {
    return result.agents.filter(function (agent) { return agent.place > 0; })
      .sort(function (one, other) { return one.place - other.place; });
  }

  function byId(result, id) {
    return result.agents.filter(function (agent) { return agent.id === id; })[0] || null;
  }

  // The agent this tab's session runs. A session started before agents could be chosen runs
  // Claude Code; one that is not running yet will start the default.
  async function current() {
    var result = await loaded;
    if (!result) {
      return null;
    }
    try {
      var response = await fetch('/_paste/sessions.json', { credentials: 'same-origin', cache: 'no-store' });
      var sessions = (await response.json()).sessions || [];
      var mine = sessions.filter(function (one) { return one.name === session; })[0];
      if (mine) {
        return byId(result, mine.agent || 'claude');
      }
    } catch (error) {
      // No session list: fall back to the default below.
    }
    return chosenOf(result)[0] || byId(result, 'claude');
  }

  async function copyCommand(command) {
    try {
      await navigator.clipboard.writeText(command);
      showNotice('Copied. Paste it into a session to install.', false);
    } catch (error) {
      showNotice('Could not copy. Select the command and copy it by hand.', true);
    }
  }

  function describe(agent) {
    return agent.maker + ', ' + (agent.installed ? 'installed' : 'not installed');
  }

  function makeRow(agent, isUsed, isDefault) {
    var item = document.createElement('li');
    item.className = 'cw-agent';

    var use = document.createElement('label');
    use.className = 'cw-agent-use';
    var box = document.createElement('input');
    box.type = 'checkbox';
    box.name = 'use';
    box.value = agent.id;
    box.checked = isUsed;
    var text = document.createElement('span');
    var name = document.createElement('span');
    var detail = document.createElement('span');
    name.className = 'cw-agent-name';
    name.textContent = agent.name;
    detail.className = 'cw-agent-detail';
    detail.textContent = describe(agent);
    text.appendChild(name);
    text.appendChild(detail);
    use.appendChild(box);
    use.appendChild(text);

    var main = document.createElement('label');
    main.className = 'cw-agent-default';
    var radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'default';
    radio.value = agent.id;
    radio.checked = isDefault;
    radio.disabled = !isUsed;
    radio.setAttribute('aria-label', 'Default: ' + agent.name);
    main.appendChild(radio);
    main.appendChild(document.createTextNode(' Default'));

    item.appendChild(use);
    item.appendChild(main);
    if (!agent.installed) {
      var install = document.createElement('div');
      install.className = 'cw-agent-install';
      var command = document.createElement('code');
      command.textContent = agent.install;
      var copy = document.createElement('button');
      copy.type = 'button';
      copy.title = 'Copy the install command';
      copy.setAttribute('aria-label', 'Copy the install command for ' + agent.name);
      copy.appendChild(icon('copy'));
      copy.addEventListener('click', function () { copyCommand(agent.install); });
      install.appendChild(command);
      install.appendChild(copy);
      item.appendChild(install);
    }
    return item;
  }

  function radios() {
    return Array.prototype.slice.call(form.querySelectorAll('input[name=default]'));
  }

  function boxes() {
    return Array.prototype.slice.call(form.querySelectorAll('input[name=use]'));
  }

  // The default is always one of the chosen agents: when it is taken out, the first one left
  // takes its place.
  function keepDefaultChosen() {
    var used = boxes().filter(function (box) { return box.checked; }).map(function (box) { return box.value; });
    radios().forEach(function (radio) {
      radio.disabled = used.indexOf(radio.value) === -1;
      if (radio.disabled) {
        radio.checked = false;
      }
    });
    var hasDefault = radios().some(function (radio) { return radio.checked; });
    if (!hasDefault && used.length) {
      radios().filter(function (radio) { return radio.value === used[0]; })[0].checked = true;
    }
  }

  // Until a choice is saved, the installed agents are offered, Claude Code first.
  function render(result) {
    state = result;
    list.textContent = '';
    var chosen = chosenOf(result).map(function (agent) { return agent.id; });
    if (!result.isSetUp) {
      chosen = result.agents.filter(function (agent) { return agent.installed; }).map(function (agent) { return agent.id; });
    }
    result.agents.forEach(function (agent) {
      list.appendChild(makeRow(agent, chosen.indexOf(agent.id) !== -1, chosen[0] === agent.id));
    });
    keepDefaultChosen();
  }

  async function save(event) {
    event.preventDefault();
    var main = radios().filter(function (radio) { return radio.checked; })[0];
    var used = boxes().filter(function (box) { return box.checked; }).map(function (box) { return box.value; });
    if (!main || !used.length) {
      showNotice('Choose at least one agent.', true);
      return;
    }
    var ordered = [main.value].concat(used.filter(function (id) { return id !== main.value; }));
    var wasSetUp = state && state.isSetUp;
    try {
      var response = await fetch('/_paste/agents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chosen: ordered }),
        credentials: 'same-origin'
      });
      var result = await response.json();
      if (!result.success) {
        showNotice(result.error.message, true);
        return;
      }
      render(result);
      loaded = Promise.resolve(result);
      showNotice('Saved. New sessions start ' + byId(result, ordered[0]).name + '.', false);
      if (!wasSetUp) {
        window.claudeWeb.menu.close();
      }
    } catch (error) {
      showNotice('Could not reach the server. Reload the page and try again.', true);
    }
  }

  function buildPanel(panel) {
    var content = document.createElement('div');
    content.id = 'cw-agents';
    var intro = document.createElement('p');
    intro.className = 'cw-agents-intro';
    intro.textContent = 'The AI agents this server runs. New sessions start the default one; ' +
      'the Sessions dialog can start the others. A session keeps its agent.';
    form = document.createElement('form');
    list = document.createElement('ul');
    form.appendChild(list);
    var actions = document.createElement('div');
    actions.className = 'cw-dialog-actions';
    var submit = document.createElement('button');
    submit.type = 'submit';
    submit.textContent = 'Save';
    actions.appendChild(submit);
    form.appendChild(actions);
    form.addEventListener('change', function (event) {
      if (event.target.name === 'use') {
        keepDefaultChosen();
      }
    });
    form.addEventListener('submit', save);
    content.appendChild(intro);
    content.appendChild(form);
    panel.appendChild(content);
  }

  window.claudeWeb.agents = {
    // callback(result): the agents and isSetUp, once they are known; not called without them.
    whenLoaded: function (callback) {
      loaded.then(function (result) {
        if (result) {
          callback(result);
        }
      });
    },
    chosen: chosenOf,
    current: current
  };

  loaded.then(function (result) {
    if (!result) {
      return;
    }
    buildPanel(window.claudeWeb.menu.addTab({
      id: 'agents', label: 'Agents', icon: 'agent', order: 1.5,
      onShow: function () { fetchAgents().then(render).catch(function () {}); }
    }));
    render(result);
    if (!result.isSetUp) {
      window.claudeWeb.whenTerminalReady(function () { window.claudeWeb.menu.open('agents'); });
    }
  });
})();
