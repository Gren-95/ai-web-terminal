// Dialogs over the page, for something looked at and closed again: the sessions, the details of
// the meters. The menu is a panel beside the terminal instead (menu.js).
(function () {
  'use strict';

  // Returns the dialog, with its title and close button in place. Open it with showModal().
  function make(id, titleText) {
    var dialog = document.createElement('dialog');
    dialog.id = id;
    dialog.className = 'cw-modal';
    // The dialog itself takes the focus, so no button starts with a focus ring.
    dialog.tabIndex = -1;
    dialog.autofocus = true;
    dialog.setAttribute('aria-labelledby', id + '-title');
    var head = document.createElement('div');
    head.className = 'cw-modal-head';
    var title = document.createElement('h2');
    title.id = id + '-title';
    title.textContent = titleText;
    var close = document.createElement('button');
    close.type = 'button';
    close.className = 'cw-modal-close';
    close.title = 'Close';
    close.setAttribute('aria-label', 'Close');
    close.appendChild(window.claudeWeb.icon('close'));
    close.addEventListener('click', function () { dialog.close(); });
    head.appendChild(title);
    head.appendChild(close);
    dialog.appendChild(head);
    // A press beside the dialog lands on the dialog element itself; its padding is on the parts.
    dialog.addEventListener('click', function (event) {
      if (event.target === dialog) {
        dialog.close();
      }
    });
    // The terminal gets the keys back, but on a phone that would open its keyboard.
    dialog.addEventListener('close', function () {
      if (window.term && window.matchMedia('(pointer: fine)').matches) {
        window.term.focus();
      }
    });
    document.body.appendChild(dialog);
    return dialog;
  }

  window.claudeWeb.makeModal = make;
})();
