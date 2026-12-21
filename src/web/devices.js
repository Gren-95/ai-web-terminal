// The Devices tab of the menu: devices that attach without the attach message (ALLOWED_DEVICES),
// and the devices seen lately (SEEN_DEVICES, noted by the ON_ATTACH command) with Allow next to
// each. An entry is what the message names: a Tailscale name, a MAC address or an address.
(function () {
  'use strict';

  var showNotice = window.claudeWeb.showNotice;
  var icon = window.claudeWeb.icon;
  var seenList = null;
  var allowedList = null;

  function button(iconName, label, name, onClick) {
    var element = document.createElement('button');
    element.type = 'button';
    element.appendChild(icon(iconName));
    element.appendChild(document.createTextNode(' ' + label));
    element.title = name;
    element.setAttribute('aria-label', name);
    element.addEventListener('click', onClick);
    return element;
  }

  function line(entry, detail, action) {
    var item = document.createElement('li');
    var text = document.createElement('span');
    text.className = 'cw-device-text';
    var name = document.createElement('code');
    name.className = 'cw-device-entry';
    name.textContent = entry;
    text.appendChild(name);
    if (detail) {
      var more = document.createElement('span');
      more.className = 'cw-device-detail';
      more.textContent = detail;
      text.appendChild(more);
    }
    item.appendChild(text);
    if (action) {
      item.appendChild(action);
    }
    return item;
  }

  function when(time) {
    var at = Date.parse(time);
    if (!at) {
      return '';
    }
    var minutes = Math.round((Date.now() - at) / 60000);
    if (minutes < 1) return 'just now';
    if (minutes < 60) return minutes + ' min ago';
    if (minutes < 1440) return Math.round(minutes / 60) + ' h ago';
    return Math.round(minutes / 1440) + ' days ago';
  }

  async function change(body) {
    var reply = await fetch('/_paste/devices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    var result = await reply.json().catch(function () { return {}; });
    if (!reply.ok) {
      throw new Error((result.error && result.error.message) || 'The list could not be changed.');
    }
    return result;
  }

  function show(state) {
    seenList.textContent = '';
    (state.seen || []).forEach(function (seen) {
      var detail = [seen.where, when(seen.time)].filter(Boolean).join(', ');
      var action = seen.allowed ? null : button('shield', 'Allow', 'Allow ' + seen.entry, function () {
        save({ action: 'add', entry: seen.entry, note: seen.where }, 'Allowed ' + seen.entry + '.');
      });
      var item = line(seen.entry, detail + (seen.allowed ? ' (allowed)' : ''), action);
      seenList.appendChild(item);
    });
    seenList.previousElementSibling.hidden = !(state.seen || []).length;
    seenList.hidden = !(state.seen || []).length;

    allowedList.textContent = '';
    (state.allowed || []).forEach(function (allowed) {
      allowedList.appendChild(line(allowed.entry, allowed.note, button('close', 'Remove', 'Remove ' + allowed.entry, function () {
        save({ action: 'remove', entry: allowed.entry }, 'Removed ' + allowed.entry + '.');
      })));
    });
    if (!(state.allowed || []).length) {
      var empty = document.createElement('li');
      empty.className = 'cw-device-empty';
      empty.textContent = 'None yet: every attach sends the message.';
      allowedList.appendChild(empty);
    }
  }

  async function save(body, done) {
    try {
      show(await change(body));
      showNotice(done, false);
    } catch (error) {
      showNotice(error.message, true);
    }
  }

  async function refresh() {
    try {
      var reply = await fetch('/_paste/devices.json');
      if (reply.ok) {
        show(await reply.json());
      }
    } catch (error) {
      showNotice('The list of devices could not be read.', true);
    }
  }

  function heading(text) {
    var element = document.createElement('h3');
    element.className = 'cw-device-heading';
    element.textContent = text;
    return element;
  }

  function buildPanel(panel) {
    var content = document.createElement('div');
    content.id = 'cw-devices';
    var intro = document.createElement('p');
    intro.className = 'cw-device-intro';
    intro.textContent = 'Attaching from an allowed device sends no attach message. Every other device still does, ' +
      'and the message names it: allow it here.';
    seenList = document.createElement('ul');
    seenList.className = 'cw-device-list';
    allowedList = document.createElement('ul');
    allowedList.className = 'cw-device-list';

    var form = document.createElement('form');
    form.className = 'cw-device-form';
    var entry = document.createElement('input');
    entry.name = 'entry';
    entry.required = true;
    entry.autocomplete = 'off';
    entry.spellcheck = false;
    entry.setAttribute('autocapitalize', 'off');
    entry.placeholder = 'MAC, address or Tailscale name';
    entry.setAttribute('aria-label', 'Device to allow');
    var note = document.createElement('input');
    note.name = 'note';
    note.maxLength = 80;
    note.placeholder = 'Note (optional)';
    note.setAttribute('aria-label', 'Note');
    var add = document.createElement('button');
    add.type = 'submit';
    add.appendChild(icon('shield'));
    add.appendChild(document.createTextNode(' Allow'));
    form.appendChild(entry);
    form.appendChild(note);
    form.appendChild(add);
    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      await save({ action: 'add', entry: entry.value.trim(), note: note.value }, 'Allowed ' + entry.value.trim() + '.');
      entry.value = '';
      note.value = '';
    });

    content.appendChild(intro);
    content.appendChild(heading('Seen lately'));
    content.appendChild(seenList);
    content.appendChild(heading('Allowed'));
    content.appendChild(allowedList);
    content.appendChild(form);
    panel.appendChild(content);
  }

  window.claudeWeb.config.then(function (config) {
    if (!config.hasDevices) {
      return;
    }
    buildPanel(window.claudeWeb.menu.addTab({ id: 'devices', label: 'Devices', icon: 'shield', order: 3.5, onShow: refresh, into: 'sessions' }));
  });
})();
