// Two meters in the tool bar: how full the Claude Code context window is, and how much of
// the plan's usage limit is spent. The numbers come from host/statusline.py, which Claude
// Code runs after every reply; the page asks the server for them every few seconds. A press on
// them opens a dialog with the details.
(function () {
  'use strict';

  var SETTING = 'claude-web-meters';
  var POLL_MS = 10000;
  var STALE_SECONDS = 12 * 3600;
  var WARN_PERCENT = 70;
  var DANGER_PERCENT = 90;
  var session = new URLSearchParams(window.location.search).get('arg') || '';
  var isWanted = window.localStorage.getItem(SETTING) !== 'off';
  var hasData = false;

  // A button: a press opens the dialog with everything the two numbers leave out.
  var group = document.createElement('button');
  group.type = 'button';
  group.id = 'cw-meters';
  group.setAttribute('aria-haspopup', 'dialog');
  group.setAttribute('aria-describedby', 'cw-meters-hint');
  group.hidden = true;
  var hint = document.createElement('span');
  hint.id = 'cw-meters-hint';
  hint.hidden = true;
  hint.textContent = 'Shows the details';
  group.appendChild(hint);

  function makeMeter(name) {
    var meter = document.createElement('div');
    var label = document.createElement('span');
    var track = document.createElement('span');
    var fill = document.createElement('span');
    var value = document.createElement('span');
    meter.className = 'cw-meter';
    meter.setAttribute('role', 'meter');
    meter.setAttribute('aria-label', name);
    meter.setAttribute('aria-valuemin', '0');
    meter.setAttribute('aria-valuemax', '100');
    label.className = 'cw-meter-label';
    track.className = 'cw-meter-track';
    fill.className = 'cw-meter-fill';
    value.className = 'cw-meter-value';
    track.appendChild(fill);
    meter.appendChild(label);
    meter.appendChild(track);
    meter.appendChild(value);
    group.appendChild(meter);
    return { element: meter, label: label, fill: fill, value: value };
  }

  var contextMeter = makeMeter('Context window used');
  var usageMeter = makeMeter('Usage limit used');

  function levelOf(percent) {
    return percent >= DANGER_PERCENT ? 'danger' : percent >= WARN_PERCENT ? 'warn' : 'ok';
  }

  function showMeter(meter, label, percent, description) {
    meter.element.hidden = percent === null;
    if (percent === null) {
      return;
    }
    var rounded = Math.round(percent);
    meter.label.textContent = label;
    meter.fill.style.width = Math.min(100, percent) + '%';
    meter.value.textContent = rounded + '%';
    meter.element.dataset.level = levelOf(percent);
    meter.element.title = description;
    meter.element.setAttribute('aria-valuenow', String(rounded));
    meter.element.setAttribute('aria-valuetext', description);
  }

  function describeAge(seconds) {
    if (seconds < 90) {
      return 'just now';
    }
    if (seconds < 5400) {
      return Math.round(seconds / 60) + ' min ago';
    }
    return Math.round(seconds / 3600) + ' h ago';
  }

  // A window whose reset time has passed starts again from nothing, whatever was last seen.
  function current(window) {
    if (!window || !window.resetsAt || window.resetsAt > Date.now() / 1000) {
      return window;
    }
    return { percent: 0, resetsAt: null, wasReset: true };
  }

  function describeTime(seconds) {
    var when = new Date(seconds * 1000);
    var isToday = when.toDateString() === new Date().toDateString();
    var time = when.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return (isToday ? '' : when.toLocaleDateString([], { weekday: 'short' }) + ' ') + time;
  }

  function describeReset(window) {
    if (window.wasReset) {
      return ', reset since';
    }
    if (!window.resetsAt) {
      return '';
    }
    return ', resets ' + describeTime(window.resetsAt);
  }

  function describeUsage(usage) {
    var parts = [];
    if (usage.fiveHour) {
      parts.push('5-hour limit: ' + Math.round(usage.fiveHour.percent) + '% used' + describeReset(usage.fiveHour));
    }
    if (usage.sevenDay) {
      parts.push('7-day limit: ' + Math.round(usage.sevenDay.percent) + '% used' + describeReset(usage.sevenDay));
    }
    return parts.join('. ');
  }

  // The body class lets the stylesheet make room for the meters on narrow screens.
  function setShown(isShown) {
    group.hidden = !isShown;
    document.body.classList.toggle('cw-meters-shown', isShown);
  }

  function show(status) {
    hasData = Boolean(status);
    setShown(hasData && isWanted);
    if (!hasData) {
      return;
    }
    var ageSeconds = status.updated ? Date.now() / 1000 - status.updated : 0;
    var updated = status.updated ? ' Updated ' + describeAge(ageSeconds) + '.' : '';
    var usageAge = status.usageUpdated ? Date.now() / 1000 - status.usageUpdated : ageSeconds;
    var usageUpdated = status.usageUpdated ? ' Updated ' + describeAge(usageAge) + '.' : updated;
    status.usage = { fiveHour: current(status.usage.fiveHour), sevenDay: current(status.usage.sevenDay) };
    var model = status.model ? ' (' + status.model + ')' : '';
    group.classList.toggle('cw-meters-stale', Math.min(ageSeconds, usageAge) > STALE_SECONDS);
    showMeter(contextMeter, 'Ctx', status.context.percent,
      'Context window: ' + Math.round(status.context.percent || 0) + '% used' + model + '.' + updated);
    // One meter for the usage limits: whichever window is closer to full. The other one
    // is in the description.
    var fiveHour = status.usage.fiveHour;
    var sevenDay = status.usage.sevenDay;
    var isWeekCloser = sevenDay && (!fiveHour || sevenDay.percent > fiveHour.percent);
    var shown = isWeekCloser ? sevenDay : fiveHour;
    showMeter(usageMeter, isWeekCloser ? '7d' : '5h', shown ? shown.percent : null,
      describeUsage(status.usage) + '.' + usageUpdated);
    // A button takes its name from what it holds, and the meters inside would give only theirs.
    group.setAttribute('aria-label', [contextMeter, usageMeter]
      .filter(function (meter) { return !meter.element.hidden; })
      .map(function (meter) { return meter.element.getAttribute('aria-label') + ' ' + meter.value.textContent; })
      .join(', '));
    latest = { status: status, age: ageSeconds, usageAge: usageAge };
    if (details.open) {
      showDetails();
    }
  }

  // The dialog

  var latest = null;
  var details = window.claudeWeb.makeModal('cw-usage', 'Context and usage');

  function add(parent, tag, className, text) {
    var element = document.createElement(tag);
    if (className) {
      element.className = className;
    }
    if (text !== undefined) {
      element.textContent = text;
    }
    parent.appendChild(element);
    return element;
  }

  var limits = add(details, 'div', 'cw-usage-limits');
  var facts = add(details, 'dl', 'cw-usage-facts');
  var foot = add(details, 'div', 'cw-usage-foot');
  var updatedText = add(foot, 'span');
  var commandButton = add(foot, 'button', 'cw-usage-command');
  commandButton.type = 'button';

  function describeTokens(tokens) {
    if (tokens >= 999500) {
      return Number((tokens / 1e6).toFixed(2)) + 'M';
    }
    return tokens >= 1000 ? Math.round(tokens / 1000) + 'k' : String(tokens);
  }

  // Claude Code counts the percentage against the window it compacts at, which can be smaller
  // than the model's. Then "of 1M" next to it would contradict it.
  function describeContext(context) {
    if (!context.tokens || !context.size) {
      return '';
    }
    var tokens = describeTokens(context.tokens);
    var size = describeTokens(context.size);
    var isOfModel = Math.abs(context.tokens / context.size * 100 - context.percent) < 2;
    return isOfModel ? tokens + ' of ' + size + ' tokens' :
      tokens + ' tokens, measured against the auto-compact window (the model holds ' + size + ')';
  }

  function describeSpan(seconds) {
    var minutes = Math.max(1, Math.round(seconds / 60));
    var days = Math.floor(minutes / 1440);
    var hours = Math.floor(minutes % 1440 / 60);
    if (days) {
      return days + ' d' + (hours ? ' ' + hours + ' h' : '');
    }
    return (hours ? hours + ' h ' : '') + (minutes % 60 || !hours ? minutes % 60 + ' min' : '').trim();
  }

  function addLimit(name, percent, note) {
    var row = add(limits, 'div', 'cw-usage-limit');
    var rounded = Math.round(percent);
    row.dataset.level = levelOf(percent);
    add(row, 'span', 'cw-usage-name', name);
    add(row, 'span', 'cw-usage-percent', rounded + '%');
    var track = add(row, 'div', 'cw-usage-track');
    track.setAttribute('role', 'meter');
    track.setAttribute('aria-label', name);
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', '100');
    track.setAttribute('aria-valuenow', String(rounded));
    add(track, 'div', 'cw-usage-fill').style.width = Math.min(100, percent) + '%';
    if (note) {
      add(row, 'span', 'cw-usage-note', note);
    }
  }

  function addWindow(name, window) {
    if (window) {
      addLimit(name, window.percent, window.wasReset ? 'Has reset since the last reply' : window.resetsAt ?
        'Resets ' + describeTime(window.resetsAt) + ', in ' + describeSpan(window.resetsAt - Date.now() / 1000) : '');
    }
  }

  function addFact(name, value) {
    if (value) {
      add(facts, 'dt', '', name);
      add(facts, 'dd', '', value);
    }
  }

  function showDetails() {
    var status = latest.status;
    var context = status.context;
    var totals = status.session || {};
    limits.textContent = '';
    facts.textContent = '';
    if (context.percent !== null) {
      addLimit('Context window', context.percent, describeContext(context));
    }
    addWindow('5-hour limit', status.usage.fiveHour);
    addWindow('7-day limit', status.usage.sevenDay);
    addFact('Model', status.model);
    addFact('Effort', status.effort);
    addFact('Session time', totals.durationMs ? describeSpan(totals.durationMs / 1000) : '');
    addFact('Lines changed', totals.linesAdded || totals.linesRemoved ?
      '+' + (totals.linesAdded || 0) + ' \u2212' + (totals.linesRemoved || 0) : '');
    // Claude Code counts this for subscriptions too, where nobody is billed for it.
    addFact('Cost at API prices', totals.costUsd ? '$' + totals.costUsd.toFixed(2) : '');
    facts.hidden = !facts.childElementCount;
    // Context and limits can come from different sessions, so each has its own age.
    var isApart = status.updated && status.usageUpdated && Math.abs(latest.age - latest.usageAge) > 90;
    updatedText.textContent = isApart ?
      'Session updated ' + describeAge(latest.age) + ', limits ' + describeAge(latest.usageAge) :
      'Updated ' + describeAge(Math.min(latest.age, latest.usageAge));
  }

  async function openDetails() {
    if (!latest) {
      return;
    }
    showDetails();
    commandButton.hidden = true;
    details.showModal();
    var usage = await usageCommand();
    // Some agents have no such command.
    if (!usage.command) {
      return;
    }
    commandButton.hidden = false;
    commandButton.textContent = 'Open ' + usage.command;
    commandButton.title = 'Type ' + usage.command + ' into the terminal';
  }

  var ENTER_DELAY_MS = 50;
  var CLAUDE_USAGE = '/usage';

  // What to type: the usage command of the agent this session runs. Without agents to choose
  // from (an older server), the session runs Claude Code.
  async function usageCommand() {
    var agents = window.claudeWeb.agents;
    var agent = agents ? await agents.current() : null;
    if (!agent) {
      return { command: CLAUDE_USAGE };
    }
    return { command: agent.usage };
  }

  // As if typed: the command, then Enter a moment later so it is not taken as part of it.
  async function openUsage() {
    var term = window.term;
    if (!term || !window.claudeWebSocket.isOpen()) {
      window.claudeWeb.showNotice('Not connected.', true);
      return;
    }
    var usage = await usageCommand();
    details.close();
    term.input(usage.command, true);
    setTimeout(function () { term.input('\r', true); }, ENTER_DELAY_MS);
  }
  commandButton.addEventListener('click', openUsage);
  group.addEventListener('click', openDetails);

  async function refresh() {
    if (document.visibilityState !== 'visible') {
      return;
    }
    try {
      var response = await fetch('/_paste/status.json?session=' + encodeURIComponent(session),
        { credentials: 'same-origin', cache: 'no-store' });
      var result = await response.json();
      if (result.success) {
        show(result.status);
      }
    } catch (error) {
      // Offline or signed out: keep the last numbers; reconnect.js deals with the rest.
    }
  }

  window.claudeWeb.config.then(function (config) {
    if (!config.hasStatus) {
      return;
    }
    window.claudeWeb.bar.addWidget(group);
    window.claudeWeb.menu.addToggle('Context and usage in the tool bar', 'gauge', isWanted, function (isOn) {
      isWanted = isOn;
      window.localStorage.setItem(SETTING, isOn ? 'on' : 'off');
      setShown(hasData && isOn);
    });
    refresh();
    setInterval(refresh, POLL_MS);
    document.addEventListener('visibilitychange', refresh);
    window.claudeWebSocket.onOpen(refresh);
  });
})();
