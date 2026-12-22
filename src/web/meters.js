// Two meters in the tool bar: how full the Claude Code context window is, and how much of
// the plan's usage limit is spent. The numbers come from host/statusline.py, which Claude
// Code runs after every reply; the page asks the server for them every few seconds. A press on
// them shows the usage in the session's agent (/usage in Claude Code).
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

  // A button: a press types the usage command of the session's agent (/usage in Claude Code),
  // which tells more than the two numbers.
  var group = document.createElement('button');
  group.type = 'button';
  group.id = 'cw-meters';
  group.setAttribute('aria-describedby', 'cw-meters-hint');
  group.hidden = true;
  var hint = document.createElement('span');
  hint.id = 'cw-meters-hint';
  hint.hidden = true;
  hint.textContent = 'Shows the usage in the agent';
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

  function showMeter(meter, label, percent, description) {
    meter.element.hidden = percent === null;
    if (percent === null) {
      return;
    }
    var rounded = Math.round(percent);
    var level = percent >= DANGER_PERCENT ? 'danger' : percent >= WARN_PERCENT ? 'warn' : 'ok';
    meter.label.textContent = label;
    meter.fill.style.width = Math.min(100, percent) + '%';
    meter.value.textContent = rounded + '%';
    meter.element.dataset.level = level;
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

  function describeReset(window) {
    if (window.wasReset) {
      return ', reset since';
    }
    if (!window.resetsAt) {
      return '';
    }
    var when = new Date(window.resetsAt * 1000);
    var isToday = when.toDateString() === new Date().toDateString();
    var time = when.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    var day = isToday ? '' : when.toLocaleDateString([], { weekday: 'short' }) + ' ';
    return ', resets ' + day + time;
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
    return { command: agent.usage, name: agent.name };
  }

  // As if typed: the command, then Enter a moment later so it is not taken as part of it.
  async function openUsage() {
    var term = window.term;
    if (!term || !window.claudeWebSocket.isOpen()) {
      window.claudeWeb.showNotice('Not connected.', true);
      return;
    }
    var usage = await usageCommand();
    if (!usage.command) {
      window.claudeWeb.showNotice(usage.name + ' has no command that shows its usage.', true);
      return;
    }
    term.input(usage.command, true);
    setTimeout(function () { term.input('\r', true); }, ENTER_DELAY_MS);
    if (window.matchMedia('(pointer: fine)').matches) {
      term.focus();
    }
  }
  group.addEventListener('click', openUsage);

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
