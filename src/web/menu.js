// Menu button and its panel. The panel has tabs: Settings holds the switches and
// choices other scripts register, and scripts with more to show (sessions, files, copy,
// about) add a tab of their own with claudeWeb.menu.addTab.
// The panel sits beside the terminal (below it on phones) instead of over it: the terminal
// makes room, so tmux and Claude Code get the new size and stay in view and usable.
(function () {
  'use strict';

  var icon = window.claudeWeb.icon;
  var tabs = [];
  var dialog = document.createElement('dialog');
  dialog.id = 'cw-menu';
  dialog.className = 'cw-dialog';
  dialog.tabIndex = -1;
  dialog.setAttribute('aria-labelledby', 'cw-menu-title');

  var head = document.createElement('div');
  head.className = 'cw-menu-head';
  var title = document.createElement('h2');
  title.id = 'cw-menu-title';
  title.textContent = 'Menu';
  var close = document.createElement('button');
  close.type = 'button';
  close.className = 'cw-menu-close';
  close.title = 'Close';
  close.setAttribute('aria-label', 'Close the menu');
  close.appendChild(icon('close'));
  close.addEventListener('click', function () { dialog.close(); });
  head.appendChild(title);
  head.appendChild(close);

  var tabList = document.createElement('div');
  tabList.className = 'cw-tabs';
  tabList.setAttribute('role', 'tablist');
  tabList.setAttribute('aria-label', 'Menu sections');
  var panels = document.createElement('div');
  panels.className = 'cw-tab-panels';

  dialog.appendChild(head);
  dialog.appendChild(tabList);
  dialog.appendChild(panels);
  // The terminal is measured again for its new room; ttyd tells tmux the new size.
  function refit() {
    window.requestAnimationFrame(function () {
      if (window.term && window.term.fit) {
        window.term.fit();
      }
    });
  }

  dialog.addEventListener('close', function () {
    document.body.classList.remove('cw-panel');
    refit();
    if (window.term) {
      window.term.focus();
    }
  });
  // Not a modal dialog any more, so Esc is handled here: while the panel has the focus. In the
  // terminal Esc still goes to the program.
  dialog.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      dialog.close();
    }
  });
  document.body.appendChild(dialog);

  function openPanel(tabId) {
    showTab(tabId || 'settings');
    document.body.classList.add('cw-panel');
    dialog.show();
    refit();
    // Focus the panel itself, so no entry starts with a focus ring.
    dialog.focus();
  }

  function showTab(id) {
    tabs.forEach(function (tab) {
      var isShown = tab.id === id;
      tab.button.setAttribute('aria-selected', String(isShown));
      tab.button.tabIndex = isShown ? 0 : -1;
      tab.panel.hidden = !isShown;
      if (isShown && tab.onShow) {
        tab.onShow();
      }
    });
  }

  // Left and right arrows move between tabs, as in any tab list.
  function onTabKey(event) {
    var step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!step) {
      return;
    }
    var current = tabs.findIndex(function (tab) { return tab.button === event.currentTarget; });
    var next = tabs[(current + step + tabs.length) % tabs.length];
    showTab(next.id);
    next.button.focus();
  }

  // options: id, label, icon, order (position among the tabs), onShow (called each time
  // the tab is shown). Returns the panel to fill.
  // With into: the id of another tab, it is a section at the end of that tab instead, under a
  // heading, shown and refreshed with it; a tab of its own if that tab is not there.
  function addTab(options) {
    var host = options.into && tabs.filter(function (tab) { return tab.id === options.into; })[0];
    if (host) {
      return addSection(host, options);
    }
    var button = document.createElement('button');
    var panel = document.createElement('div');
    button.type = 'button';
    button.id = 'cw-tab-' + options.id;
    button.className = 'cw-tab';
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-controls', 'cw-panel-' + options.id);
    button.setAttribute('aria-selected', 'false');
    button.tabIndex = -1;
    button.appendChild(icon(options.icon));
    button.appendChild(document.createTextNode(options.label));
    button.addEventListener('click', function () { showTab(options.id); });
    button.addEventListener('keydown', onTabKey);
    panel.id = 'cw-panel-' + options.id;
    panel.className = 'cw-tab-panel';
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', button.id);
    panel.hidden = true;

    var tab = { id: options.id, order: options.order, button: button, panel: panel, onShow: options.onShow };
    var before = tabs.findIndex(function (other) { return other.order > tab.order; });
    if (before === -1) {
      tabs.push(tab);
      tabList.appendChild(button);
    } else {
      tabList.insertBefore(button, tabs[before].button);
      tabs.splice(before, 0, tab);
    }
    panels.appendChild(panel);
    return panel;
  }

  function addSection(host, options) {
    var section = document.createElement('section');
    var heading = document.createElement('h3');
    var body = document.createElement('div');
    section.id = 'cw-panel-' + options.id;
    section.className = 'cw-tab-section';
    section.setAttribute('aria-labelledby', 'cw-section-' + options.id);
    heading.id = 'cw-section-' + options.id;
    heading.className = 'cw-section-head';
    heading.appendChild(icon(options.icon));
    heading.appendChild(document.createTextNode(options.label));
    section.appendChild(heading);
    section.appendChild(body);
    host.panel.appendChild(section);
    var hostShow = host.onShow;
    host.onShow = function () {
      if (hostShow) {
        hostShow();
      }
      if (options.onShow) {
        options.onShow();
      }
    };
    return body;
  }

  var list = addTab({ id: 'settings', label: 'Settings', icon: 'menu', order: 0 });
  list.classList.add('cw-menu-list');

  function fill(item, label, iconName) {
    var text = document.createElement('span');
    text.className = 'cw-menu-label';
    text.textContent = label;
    item.appendChild(icon(iconName));
    item.appendChild(text);
  }

  // An on/off entry. onChange gets the wanted state and may return (or resolve to) the
  // state that actually took effect, for example when the browser refuses a permission.
  function addToggle(label, iconName, isOn, onChange) {
    var button = document.createElement('button');
    var state = document.createElement('span');
    button.type = 'button';
    button.className = 'cw-menu-item';
    button.setAttribute('role', 'switch');
    state.className = 'cw-menu-state';
    fill(button, label, iconName);
    button.appendChild(state);

    function show(isNowOn) {
      button.setAttribute('aria-checked', String(isNowOn));
      state.textContent = isNowOn ? 'On' : 'Off';
    }
    button.addEventListener('click', async function () {
      var isWanted = button.getAttribute('aria-checked') !== 'true';
      var result = await onChange(isWanted);
      show(result === undefined ? isWanted : result);
    });
    show(isOn);
    list.appendChild(button);
  }

  // An entry with a drop-down list. options are { value, label } pairs.
  function addChoice(label, iconName, options, current, onChange) {
    var row = document.createElement('label');
    var select = document.createElement('select');
    row.className = 'cw-menu-item';
    fill(row, label, iconName);
    options.forEach(function (option) {
      var item = document.createElement('option');
      item.value = option.value;
      item.textContent = option.label;
      select.appendChild(item);
    });
    select.value = current;
    select.addEventListener('change', function () { onChange(select.value); });
    row.appendChild(select);
    list.appendChild(row);
  }

  // An entry with a few choices side by side, one of them on, such as the theme.
  // options: [{ value, label }].
  function addSegmented(label, iconName, options, current, onChange) {
    var row = document.createElement('div');
    var group = document.createElement('div');
    row.className = 'cw-menu-item cw-menu-segmented';
    fill(row, label, iconName);
    group.className = 'cw-segments';
    group.setAttribute('role', 'radiogroup');
    group.setAttribute('aria-label', label);
    var buttons = options.map(function (option) {
      var button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('role', 'radio');
      button.dataset.value = option.value;
      button.textContent = option.label;
      button.addEventListener('click', function () {
        choose(option.value);
        onChange(option.value);
      });
      group.appendChild(button);
      return button;
    });
    function choose(value) {
      buttons.forEach(function (button) {
        var isOn = button.dataset.value === value;
        button.setAttribute('aria-checked', String(isOn));
        button.tabIndex = isOn ? 0 : -1;
      });
    }
    // Arrow keys move the choice, as in any radio group.
    group.addEventListener('keydown', function (event) {
      var step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
      if (!step) {
        return;
      }
      event.preventDefault();
      var index = buttons.findIndex(function (button) { return button.getAttribute('aria-checked') === 'true'; });
      var next = buttons[(index + step + buttons.length) % buttons.length];
      next.click();
      next.focus();
    });
    choose(current);
    row.appendChild(group);
    list.appendChild(row);
  }

  // An entry that is a control of its own, such as a slider.
  function addControl(element) {
    list.appendChild(element);
  }

  var menuButton = window.claudeWeb.bar.addButton('Menu', 'Open the menu', function () {
    if (dialog.open) {
      dialog.close();
    } else {
      openPanel();
    }
  }, 'menu', 'start');
  menuButton.setAttribute('aria-controls', 'cw-menu');
  menuButton.setAttribute('aria-expanded', 'false');
  new MutationObserver(function () {
    menuButton.setAttribute('aria-expanded', String(dialog.open));
  }).observe(dialog, { attributes: true, attributeFilter: ['open'] });

  window.claudeWeb.menu = {
    addTab: addTab,
    addControl: addControl,
    addToggle: addToggle,
    addChoice: addChoice,
    addSegmented: addSegmented,
    close: function () { dialog.close(); },
    // Opens the panel on the tab with that id (Settings without one).
    open: function (tabId) { openPanel(tabId); }
  };
})();
