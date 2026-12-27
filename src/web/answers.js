// Claude Code's questions as buttons on phones, above the message box: may it run this command,
// which of these do you want. They are read from the screen, where Claude Code numbers the answers
// and takes the number as a key press. Everything else on the screen stays the terminal's.
(function () {
  'use strict';

  var READ_DELAY_MS = 150;
  // A button that has just come up under a finger does nothing yet.
  var GUARD_MS = 500;
  var GAVE_WAY_MS = 1500;
  // Missing for a moment is only being drawn again, as after a change of size.
  var REDRAW_MS = 400;
  var OPTION = /^\s*(?:❯\s*)?(\d)\.\s+(?:\[(.)\]\s*)?(\S.*)$/;
  var FOOTER = /\besc to cancel\b/i;
  // An answer of one's own is being typed: a number would become part of it.
  var TYPING = /\bto edit in\b/i;
  var RULE = /^\s*[─╌━]{10,}\s*$/;
  var NEXT = /^\s*(?:❯\s*)?(Next|Submit)\s*$/;
  var TAB = '\t';
  var ENTER = '\r';
  var SUBMIT = 'submit'; // more than one key, see submit()
  var box = document.getElementById('cw-compose');

  var panel = document.createElement('div');
  panel.id = 'cw-answers';
  panel.hidden = true;
  panel.setAttribute('role', 'group');
  panel.setAttribute('aria-labelledby', 'cw-answers-question');
  box.insertBefore(panel, box.firstChild);

  var isPhone = false;
  var shown = null;
  var shownAt = 0;
  var missingSince = 0;
  var gaveWayAt = 0;
  var gaveWay = ''; // a question that does not fit on the screen beside its own buttons
  var timer = null;

  function screenLines(term) {
    var buffer = term.buffer.active;
    var lines = [];
    for (var y = 0; y < term.rows; y++) {
      var line = buffer.getLine(buffer.baseY + y);
      lines.push(line ? line.translateToString(true) : '');
    }
    while (lines.length && !lines[lines.length - 1].trim()) {
      lines.pop();
    }
    return lines;
  }

  function indentOf(line) {
    return line.search(/\S/);
  }

  // The question at the bottom of the screen, or null: { question, options, next, key }. The key
  // is all of its text, with the command it is about, so an answer never goes to another question.
  function readQuestion(lines) {
    var footer = lines.length - 1;
    if (footer < 2 || !FOOTER.test(lines[footer]) || TYPING.test(lines[footer])) {
      return null;
    }
    var first = footer;
    while (first >= 0 && !(OPTION.test(lines[first]) && OPTION.exec(lines[first])[1] === '1')) {
      first--;
    }
    if (first < 1 || !lines.slice(first, footer).some(function (line) { return /^\s*❯/.test(line); })) {
      return null;
    }
    var options = [];
    var next = '';
    var isOnNext = false;
    for (var y = first; y < footer; y++) {
      var match = OPTION.exec(lines[y]);
      if (match && Number(match[1]) === options.length + 1) {
        options.push({ number: match[1], tick: match[2] === undefined ? null : match[2].trim() !== '',
          label: match[3].trim(), about: '', indent: lines[y].indexOf(match[1] + '.') });
      } else if (NEXT.test(lines[y])) {
        next = NEXT.exec(lines[y])[1];
        isOnNext = lines[y].indexOf('❯') !== -1;
      } else if (lines[y].trim() && options.length) {
        // What goes on in the next row belongs to the answer; its explanation starts there too, and
        // only the label's length tells them apart, so both are shown as they come.
        var option = options[options.length - 1];
        if (indentOf(lines[y]) > option.indent) {
          option.about += (option.about ? ' ' : '') + lines[y].trim();
        }
      }
    }
    if (options.length < 2) {
      return null;
    }
    var question = [];
    var above = first - 1;
    while (above >= 0 && !lines[above].trim()) {
      above--;
    }
    while (above >= 0 && lines[above].trim() && !RULE.test(lines[above])) {
      question.unshift(lines[above].trim());
      above--;
    }
    var start = first;
    while (start > 0 && !/^\s*─{10,}\s*$/.test(lines[start - 1])) {
      start--;
    }
    return { question: question.join(' '), options: options, next: next, isOnNext: isOnNext,
      key: lines.slice(start, footer).join('').replace(/[\s❯]/g, '') };
  }

  function withoutTicks(key) {
    return key.replace(/\[.?\]|✔/g, '');
  }

  function hide() {
    panel.hidden = true;
    shown = null;
  }

  // The question must still be the one the button was made for.
  function answer(key, input) {
    var now = readQuestion(screenLines(window.term));
    if (!now || now.key !== key) {
      window.claudeWeb.showNotice('The question has changed. Look again.', true);
      read();
      return;
    }
    if (Date.now() - shownAt < GUARD_MS || !window.claudeWebSocket.isOpen()) {
      return;
    }
    if (input === SUBMIT) {
      submit(key);
    } else {
      window.term.input(input, true);
    }
  }

  // Tab goes to the next question, but with only one just to its Submit, which then takes Enter.
  // Enter anywhere else would change an answer, so it waits until the pointer is there.
  function submit(key) {
    var triesLeft = 20;
    function step() {
      var now = readQuestion(screenLines(window.term));
      if (!now || now.key !== key) {
        return;
      }
      if (now.isOnNext) {
        window.term.input(ENTER, true);
      } else if (triesLeft-- > 0) {
        setTimeout(step, 100);
      }
    }
    if (!readQuestion(screenLines(window.term)).isOnNext) {
      window.term.input(TAB, true);
    }
    step();
  }

  function addButton(className, input, key) {
    var button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.addEventListener('pointerdown', function (event) { event.preventDefault(); });
    button.addEventListener('click', function () { answer(key, input); });
    panel.appendChild(button);
    return button;
  }

  function show(asked) {
    var scrolledTo = shown && shown.question === asked.question ? panel.scrollTop : 0;
    // A tick that changes is no new question; another command under the same words is.
    if (!shown || withoutTicks(shown.key) !== withoutTicks(asked.key)) {
      shownAt = Date.now();
    }
    shown = asked;
    panel.textContent = '';
    var question = document.createElement('p');
    question.id = 'cw-answers-question';
    question.textContent = asked.question;
    panel.appendChild(question);
    asked.options.forEach(function (option) {
      var button = addButton('cw-answer', option.number, asked.key);
      var label = document.createElement('span');
      label.textContent = option.label;
      button.appendChild(label);
      if (option.about) {
        var about = document.createElement('span');
        about.className = 'cw-answer-about';
        about.textContent = option.about;
        button.appendChild(about);
      }
      if (option.tick !== null) {
        button.setAttribute('role', 'checkbox');
        button.setAttribute('aria-checked', String(option.tick));
      }
    });
    if (asked.next) {
      addButton('cw-answer cw-answer-next', asked.next === 'Submit' ? SUBMIT : TAB, asked.key).textContent = asked.next;
    }
    panel.hidden = false;
    panel.scrollTop = scrolledTo;
  }

  function read() {
    timer = null;
    var asked = isPhone && window.term ? readQuestion(screenLines(window.term)) : null;
    var now = Date.now();
    if (asked) {
      missingSince = 0;
    }
    if (!asked) {
      missingSince = missingSince || now;
      if (shown && !shown.isAnswered && isPhone && now - missingSince < REDRAW_MS) {
        readSoon();
        return;
      }
      // Gone as soon as the buttons took their room: they pushed it off the screen.
      if (shown && !shown.isAnswered && missingSince - shownAt < GAVE_WAY_MS) {
        gaveWay = shown.key;
        gaveWayAt = now;
      } else if (now - gaveWayAt > 2 * GAVE_WAY_MS) {
        gaveWay = '';
      }
      hide();
    } else if (asked.key === gaveWay) {
      hide();
    } else if (!shown || shown.key !== asked.key) {
      gaveWay = '';
      show(asked);
    }
  }

  function readSoon() {
    if (!timer) {
      timer = setTimeout(read, READ_DELAY_MS);
    }
  }

  window.claudeWeb.bar.onLayout(function (isNowPhone) {
    isPhone = isNowPhone;
    readSoon();
  });
  window.claudeWeb.whenTerminalReady(function (term) {
    term.onWriteParsed(readSoon);
    term.onResize(readSoon);
    // Whatever was typed may have answered it, which is no reason to keep its buttons away.
    term.onData(function () {
      if (shown) {
        shown.isAnswered = true;
      }
    });
    readSoon();
  });
})();
