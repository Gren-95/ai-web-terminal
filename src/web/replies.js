// Quick replies for phones: a button beside the message box shows a row of answers that are sent
// with one press. Which ones is up to the user, kept in this browser.
(function () {
  'use strict';

  var SETTING = 'claude-web-replies';
  var DEFAULTS = ['yes', 'continue', 'anything else', '/compact'];
  var MAX_REPLIES = 20;
  var box = document.getElementById('cw-compose');
  var text = document.getElementById('cw-compose-text');

  function replies() {
    try {
      var kept = JSON.parse(window.localStorage.getItem(SETTING));
      return Array.isArray(kept) ? kept.map(String) : DEFAULTS;
    } catch (error) {
      return DEFAULTS;
    }
  }

  // No press may take the focus from the message box, or the phone closes its keyboard.
  function keepFocus(event) {
    event.preventDefault();
  }

  function makeButton(label, onClick) {
    var button = document.createElement('button');
    button.type = 'button';
    button.addEventListener('pointerdown', keepFocus);
    button.addEventListener('click', onClick);
    if (label) {
      button.textContent = label;
    }
    return button;
  }

  var row = document.createElement('div');
  row.id = 'cw-replies';
  row.hidden = true;
  row.setAttribute('role', 'group');
  row.setAttribute('aria-label', 'Quick replies');

  var toggle = makeButton('', function () { show(row.hidden); });
  toggle.className = 'cw-replies-toggle';
  toggle.title = 'Quick replies';
  toggle.setAttribute('aria-label', 'Quick replies');
  toggle.setAttribute('aria-controls', 'cw-replies');
  toggle.appendChild(window.claudeWeb.icon('replies'));
  box.insertBefore(toggle, text);
  box.insertBefore(row, box.firstChild);

  function show(isShown) {
    row.hidden = !isShown;
    toggle.setAttribute('aria-expanded', String(isShown));
    if (isShown) {
      fill();
    }
  }

  function fill() {
    row.textContent = '';
    replies().forEach(function (reply) {
      row.appendChild(makeButton(reply, function () {
        if (window.claudeWeb.sendMessage(reply)) {
          show(false);
        }
      }));
    });
    var edit = makeButton('', openEditor);
    edit.title = 'Change the quick replies';
    edit.setAttribute('aria-label', 'Change the quick replies');
    edit.appendChild(window.claudeWeb.icon('pencil'));
    row.appendChild(edit);
  }

  var dialog = window.claudeWeb.makeModal('cw-replies-dialog', 'Quick replies');
  var form = document.createElement('form');
  var label = document.createElement('label');
  label.textContent = 'One on each line. None at all brings back the first ones.';
  var lines = document.createElement('textarea');
  lines.rows = 6;
  lines.setAttribute('autocapitalize', 'none');
  label.appendChild(lines);
  var save = document.createElement('button');
  save.type = 'submit';
  save.textContent = 'Save';
  form.appendChild(label);
  form.appendChild(save);
  dialog.appendChild(form);

  function openEditor() {
    lines.value = replies().join('\n');
    dialog.showModal();
  }

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    var wanted = lines.value.split('\n').map(function (line) { return line.trim(); })
      .filter(Boolean).slice(0, MAX_REPLIES);
    if (wanted.length) {
      window.localStorage.setItem(SETTING, JSON.stringify(wanted));
    } else {
      window.localStorage.removeItem(SETTING);
    }
    fill();
    dialog.close();
  });

  show(false);
})();
