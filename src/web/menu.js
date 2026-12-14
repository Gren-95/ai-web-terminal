// Menu button and its modal. Other scripts add their entries with claudeWeb.menu, so the
// tool bar itself stays short: key buttons, File and Menu.
(function () {
  'use strict';

  var dialog = document.createElement('dialog');
  dialog.id = 'cw-menu';
  dialog.className = 'cw-dialog';
  dialog.setAttribute('aria-labelledby', 'cw-menu-title');

  var title = document.createElement('h2');
  title.id = 'cw-menu-title';
  title.textContent = 'Menu';
  var list = document.createElement('div');
  list.className = 'cw-menu-list';
  var close = document.createElement('button');
  close.type = 'button';
  close.className = 'cw-menu-close';
  close.appendChild(window.claudeWeb.icon('close'));
  close.appendChild(document.createTextNode('Close'));
  close.addEventListener('click', function () { dialog.close(); });

  dialog.appendChild(title);
  dialog.appendChild(list);
  dialog.appendChild(close);
  dialog.addEventListener('close', function () {
    if (window.term) {
      window.term.focus();
    }
  });
  document.body.appendChild(dialog);

  function makeLabel(text) {
    var label = document.createElement('span');
    label.className = 'cw-menu-label';
    label.textContent = text;
    return label;
  }

  function fill(item, label, iconName) {
    item.appendChild(window.claudeWeb.icon(iconName));
    item.appendChild(makeLabel(label));
  }

  // An entry that closes the menu and then does something, such as opening a dialog.
  function addAction(label, iconName, onClick) {
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'cw-menu-item';
    fill(button, label, iconName);
    button.addEventListener('click', function () {
      dialog.close();
      onClick();
    });
    list.appendChild(button);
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

  // An entry with a minus and a plus button, such as the text size.
  function addStepper(label, iconName, lessName, moreName, onStep) {
    var row = document.createElement('div');
    row.className = 'cw-menu-item cw-menu-stepper';
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', label);
    fill(row, label, iconName);
    [[lessName, '−', -1], [moreName, '+', 1]].forEach(function (step) {
      var button = document.createElement('button');
      button.type = 'button';
      button.textContent = step[1];
      button.title = step[0];
      button.setAttribute('aria-label', step[0]);
      button.addEventListener('click', function () { onStep(step[2]); });
      row.appendChild(button);
    });
    list.appendChild(row);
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

  // A collapsed section: the label opens and closes the content below it.
  function addSection(label, iconName, content) {
    var section = document.createElement('details');
    var summary = document.createElement('summary');
    section.className = 'cw-menu-section';
    summary.className = 'cw-menu-item';
    fill(summary, label, iconName);
    content.classList.add('cw-menu-section-body');
    section.appendChild(summary);
    section.appendChild(content);
    list.appendChild(section);
  }

  window.claudeWeb.bar.addButton('Menu', 'Open the menu', function () {
    dialog.showModal();
  }, 'menu');

  window.claudeWeb.menu = {
    addAction: addAction,
    addToggle: addToggle,
    addStepper: addStepper,
    addChoice: addChoice,
    addSection: addSection
  };
})();
