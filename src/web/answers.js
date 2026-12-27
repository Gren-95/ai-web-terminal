// Claude Code's questions as buttons on phones, above the message box: may it run this command,
// which of these do you want, is this the plan. A card shows what it is about, a yes and a no side by
// side, and the longer answers on request. All of it is read from the screen, where Claude Code mostly
// numbers the answers and takes the number as a key press.
(function () {
  'use strict';

  var READ_DELAY_MS = 150;
  // A button that has just come up under a finger does nothing yet.
  var GUARD_MS = 500;
  // Missing for a moment is only being drawn again, as after a change of size.
  var REDRAW_MS = 400;
  var MAX_UNNUMBERED = 6;
  var OPTION = /^\s*(?:❯\s*)?(\d)\.\s+(?:\[(.)\]\s*)?(\S.*)$/;
  var POINTER = /^\s*❯/;
  var FOOTER = /\besc to cancel$/i;
  var CONFIRM = /\benter to (confirm|select)\b/i;
  // In the last answer one's own words can be typed: a number would become part of them.
  var TYPING = /\bto edit in\b/i;
  var TOP = /^[─▔]{10,}\s*$/;
  var RULE = /^\s*[─▔]{10,}\s*$/;
  var DASHES = /^\s*╌{10,}\s*$/;
  var NEXT = /^\s*(?:❯\s*)?(Next|Submit)\s*$/;
  var TAB = '\t';
  var ENTER = '\r';
  var UP = '\x1b[A';
  var DOWN = '\x1b[B';
  var box = document.getElementById('cw-compose');

  // Floats over the terminal, which keeps its size: Claude Code need not draw anything again.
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
  var timer = null;
  var isFolded = false;
  var isMoreShown = false;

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
    return line.replace('❯', ' ').search(/\S/);
  }

  function isBlank(line) {
    return !line.trim();
  }

  // A row goes on in the next one if the next word had no room in it; otherwise something new begins.
  function isWrapped(line, next, columns) {
    return line.length + 1 + next.trim().split(/\s/)[0].length > columns - 2;
  }

  // The answers from row first on: numbered ones, or for a question without numbers each row that
  // starts where the pointed one does.
  function readOptions(lines, first, footer, isNumbered, columns) {
    var found = { options: [], next: '', isOnNext: false, pointer: -1 };
    var column = isNumbered ? 0 : indentOf(lines[first]);
    var isAbout = false;
    for (var y = first; y < footer; y++) {
      var match = isNumbered ? OPTION.exec(lines[y]) : null;
      var isNew = isNumbered ? match && Number(match[1]) === found.options.length + 1 : indentOf(lines[y]) === column;
      if (isNew) {
        found.options.push({ number: match ? match[1] : '', tick: match && match[2] !== undefined ? match[2].trim() !== '' : null,
          label: match ? match[3].trim() : lines[y].replace('❯', ' ').trim(), about: '',
          indent: match ? lines[y].indexOf(match[1] + '.') : column });
        isAbout = false;
        if (POINTER.test(lines[y])) {
          found.pointer = found.options.length - 1;
        }
      } else if (NEXT.test(lines[y])) {
        found.next = NEXT.exec(lines[y])[1];
        found.isOnNext = POINTER.test(lines[y]);
      } else if (!isBlank(lines[y]) && found.options.length && indentOf(lines[y]) > found.options[found.options.length - 1].indent) {
        var option = found.options[found.options.length - 1];
        isAbout = isAbout || !isWrapped(lines[y - 1], lines[y], columns);
        var part = isAbout ? 'about' : 'label';
        option[part] += (option[part] ? ' ' : '') + lines[y].trim();
      }
    }
    found.options.forEach(function (option) {
      var parts = option.label.replace(/\s*\(shift\+tab\)$/, '').split(' · ');
      option.label = parts[0];
      option.about = parts.slice(1).concat(option.about || []).join(' · ');
    });
    return found;
  }

  // Rows of prose as one text; a path broken over rows, marked with a bar, without spaces.
  function proseOf(rows) {
    return rows.reduce(function (text, row) {
      var isPath = /^\s*│/.test(row);
      return text + (text && !isPath ? ' ' : '') + row.replace(/^\s*│\s?/, '').trim();
    }, '');
  }

  // Rows of code or a plan as they stand, without the margin they share.
  function codeOf(rows) {
    var margin = Math.min.apply(null, rows.filter(function (row) { return !isBlank(row); }).map(function (row) { return row.search(/\S/); }));
    return rows.map(function (row) { return row.slice(margin); }).join('\n').trim();
  }

  // What the question is about, between its top rule and the question: a title, and parts of prose
  // and of code (a command, a file), which stands between dashes.
  function readDetail(rows) {
    var title = '';
    var parts = [];
    var isCode = false;
    var open = [];
    function close() {
      if (open.length) {
        parts.push({ isCode: isCode, text: isCode ? codeOf(open) : proseOf(open) });
      }
      open = [];
    }
    rows.forEach(function (row) {
      if (DASHES.test(row)) {
        close();
        isCode = !isCode;
      } else if (RULE.test(row) || (isBlank(row) && !isCode)) {
        close();
      } else if (!title && !isCode) {
        title = row.trim().replace(/\s{2,}/g, ' · ');
      } else {
        open.push(row);
      }
    });
    close();
    return { title: title, parts: parts };
  }

  // The question at the bottom of the screen, or null. Its key is all of its text, with the command
  // it is about, so an answer never goes to another question.
  function readQuestion(lines, columns) {
    // The hints below the answers can take more rows on a narrow screen.
    var footer = lines.length;
    while (footer > 0 && !isBlank(lines[footer - 1]) && lines.length - footer < 3 && !OPTION.test(lines[footer - 1])) {
      footer--;
    }
    var hints = lines.slice(footer).map(function (line) { return line.trim(); }).join(' ');
    if (footer < 2 || !FOOTER.test(hints)) {
      return null;
    }
    var first = footer - 1;
    while (first >= 0 && !(OPTION.test(lines[first]) && OPTION.exec(lines[first])[1] === '1')) {
      first--;
    }
    var isNumbered = first >= 1;
    if (!isNumbered) {
      if (!CONFIRM.test(hints)) {
        return null;
      }
      var last = footer - 1;
      while (last > 0 && isBlank(lines[last])) {
        last--;
      }
      first = last;
      while (first > 0 && !isBlank(lines[first - 1]) && !RULE.test(lines[first - 1])) {
        first--;
      }
    }
    if (first < 1 || !lines.slice(first, footer).some(function (line) { return POINTER.test(line); })) {
      return null;
    }
    var found = readOptions(lines, first, footer, isNumbered, columns);
    var count = found.options.length;
    if (count < 2 || (!isNumbered && (count > MAX_UNNUMBERED || found.pointer === -1)) ||
        (TYPING.test(hints) && found.pointer === count - 1)) {
      return null;
    }
    var above = first;
    while (above > 0 && isBlank(lines[above - 1])) {
      above--;
    }
    var questionFrom = above;
    while (questionFrom > 0 && !isBlank(lines[questionFrom - 1]) && !RULE.test(lines[questionFrom - 1]) && !DASHES.test(lines[questionFrom - 1])) {
      questionFrom--;
    }
    var start = questionFrom;
    while (start > 0 && !TOP.test(lines[start - 1])) {
      start--;
    }
    var question = proseOf(lines.slice(questionFrom, above));
    // Its beginning has gone off the top of the screen.
    var isCut = start === 0;
    var detail = isCut ? { title: '', parts: [] } : readDetail(lines.slice(start, questionFrom));
    if (!isCut && question.indexOf('?') === -1 && /\?$/.test(detail.title)) {
      detail.parts.push({ isCode: false, text: question });
      question = detail.title;
      detail.title = '';
    }
    return { question: question, title: detail.title, parts: detail.parts, isCut: isCut, isNumbered: isNumbered,
      options: found.options, next: found.next, isOnNext: found.isOnNext, pointer: found.pointer,
      key: lines.slice(start, footer).join('').replace(/[\s❯]/g, '') };
  }

  function readNow() {
    return readQuestion(screenLines(window.term), window.term.cols);
  }

  function withoutTicks(key) {
    return key.replace(/\[.?\]|✔/g, '');
  }

  // With less room on the screen, as beside a phone's keyboard, only the end of it may show.
  function isSame(now, key) {
    return Boolean(now) && (now.key === key || (now.isCut && key.slice(-now.key.length) === now.key));
  }

  function hide() {
    panel.hidden = true;
    shown = null;
    isFolded = false;
    isMoreShown = false;
  }

  // Enter is only right on one spot: this moves the pointer there, looks, and then presses it.
  function enterOn(key, isThere, move) {
    var triesLeft = 20;
    function step() {
      var now = readNow();
      if (!isSame(now, key)) {
        return;
      }
      if (isThere(now)) {
        window.term.input(ENTER, true);
      } else if (triesLeft-- > 0) {
        setTimeout(step, 100);
      }
    }
    var keys = move(readNow());
    if (keys) {
      window.term.input(keys, true);
    }
    step();
  }

  // The question must still be the one the button was made for.
  function answer(key, act) {
    if (!isSame(readNow(), key)) {
      window.claudeWeb.showNotice('The question has changed. Look again.', true);
      read();
      return;
    }
    if (Date.now() - shownAt < GUARD_MS || !window.claudeWebSocket.isOpen()) {
      return;
    }
    act();
  }

  function choose(asked, index) {
    if (asked.isNumbered) {
      window.term.input(asked.options[index].number, true);
      return;
    }
    enterOn(asked.key, function (now) { return now.pointer === index; }, function (now) {
      var way = index - now.pointer;
      return (way > 0 ? DOWN : UP).repeat(Math.abs(way));
    });
  }

  // Tab goes to the next question, but with only one just to its Submit, which then takes Enter.
  function goOn(asked) {
    if (asked.next !== 'Submit') {
      window.term.input(TAB, true);
      return;
    }
    enterOn(asked.key, function (now) { return now.isOnNext; }, function (now) { return now.isOnNext ? '' : TAB; });
  }

  function addElement(parent, tag, className, text) {
    var element = document.createElement(tag);
    element.className = className;
    element.textContent = text;
    parent.appendChild(element);
    return element;
  }

  function addButton(parent, className, text, onClick) {
    var button = addElement(parent, 'button', className, '');
    button.type = 'button';
    addElement(button, 'span', '', text);
    button.addEventListener('pointerdown', function (event) { event.preventDefault(); });
    button.addEventListener('click', onClick);
    return button;
  }

  function addOption(parent, className, asked, index) {
    var option = asked.options[index];
    var button = addButton(parent, className, option.label, function () {
      answer(asked.key, function () { choose(asked, index); });
    });
    if (option.about) {
      addElement(button, 'span', 'cw-answer-about', option.about);
    }
    if (option.tick !== null) {
      button.setAttribute('role', 'checkbox');
      button.setAttribute('aria-checked', String(option.tick));
    }
  }

  function addDetail(parent, asked) {
    if (asked.isCut) {
      addElement(parent, 'p', 'cw-answers-note', 'It begins further up: scroll the terminal to read all of it.');
    }
    asked.parts.forEach(function (part) {
      var element = addElement(parent, part.isCode ? 'pre' : 'p', 'cw-answers-detail', part.text);
      if (part.isCode) {
        element.tabIndex = 0;
      }
    });
  }

  // A plain yes and a plain no, wherever they are among the answers.
  function findIndex(options, pattern) {
    return options.findIndex(function (option) { return option.tick === null && pattern.test(option.label); });
  }

  function fill(asked) {
    panel.textContent = '';
    panel.classList.toggle('is-folded', isFolded);
    var head = addElement(panel, 'div', 'cw-answers-head', '');
    addElement(head, 'span', 'cw-answers-title', isFolded ? asked.question : asked.title);
    var fold = addButton(head, 'cw-answers-fold', '', function () {
      isFolded = !isFolded;
      fill(asked);
    });
    fold.replaceChildren(window.claudeWeb.icon(isFolded ? 'up' : 'down'));
    fold.setAttribute('aria-label', isFolded ? 'Show the question' : 'Fold the question away');
    fold.setAttribute('aria-expanded', String(!isFolded));
    if (isFolded) {
      return;
    }
    addDetail(panel, asked);
    addElement(panel, 'p', 'cw-answers-question', asked.question).id = 'cw-answers-question';

    var yes = findIndex(asked.options, /^yes(, i trust this folder)?$/i);
    var no = findIndex(asked.options, /^no(, exit)?$/i);
    var rest = panel;
    if (yes !== -1 && no !== -1) {
      var row = addElement(panel, 'div', 'cw-answers-main', '');
      addOption(row, 'cw-answer', asked, no);
      addOption(row, 'cw-answer cw-answer-yes', asked, yes);
      if (asked.options.length > 2) {
        var more = addButton(panel, 'cw-answers-more', isMoreShown ? 'Fewer choices' : 'More choices', function () {
          isMoreShown = !isMoreShown;
          fill(asked);
          panel.scrollTop = isMoreShown ? panel.scrollHeight : 0;
        });
        more.setAttribute('aria-expanded', String(isMoreShown));
        rest = isMoreShown ? panel : null;
      }
    } else {
      yes = no = -1;
    }
    asked.options.forEach(function (option, index) {
      if (rest && index !== yes && index !== no) {
        addOption(rest, 'cw-answer', asked, index);
      }
    });
    if (asked.next) {
      addButton(panel, 'cw-answer cw-answer-yes', asked.next, function () {
        answer(asked.key, function () { goOn(asked); });
      });
    }
  }

  function show(asked) {
    // A tick that changes is no new question; another command under the same words is.
    var isNew = !shown || withoutTicks(shown.key) !== withoutTicks(asked.key);
    var scrolledTo = isNew ? 0 : panel.scrollTop;
    if (isNew) {
      shownAt = Date.now();
      isFolded = false;
      isMoreShown = false;
    }
    shown = asked;
    fill(asked);
    panel.hidden = false;
    panel.scrollTop = scrolledTo;
  }

  function read() {
    timer = null;
    var asked = isPhone && window.term ? readNow() : null;
    if (asked) {
      missingSince = 0;
      if (!shown || !isSame(asked, shown.key)) {
        show(asked);
      }
      return;
    }
    missingSince = missingSince || Date.now();
    if (shown && !shown.isAnswered && isPhone && Date.now() - missingSince < REDRAW_MS) {
      readSoon();
      return;
    }
    hide();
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
