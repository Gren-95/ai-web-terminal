// Colours code in the file preview (openfile.js) with highlight.js, which is fetched from this
// server the first time a file needs it. highlight.js here is, unchanged and one after the other,
// highlight.min.js and languages/{dockerfile,nginx,powershell}.min.js of @highlightjs/cdn-assets.
(function () {
  'use strict';

  // Longer ones would hold up the page.
  var MAX_LENGTH = 200000;
  // Names highlight.js does not know itself; the language goes by the name, never by a guess.
  var ENDINGS = {
    conf: 'ini', cfg: 'ini', env: 'ini', service: 'ini', timer: 'ini', properties: 'ini', editorconfig: 'ini',
    bashrc: 'bash', zshrc: 'bash', profile: 'bash', jsonl: 'json', webmanifest: 'json', ino: 'cpp', gradle: 'kotlin'
  };
  var NAMES = [
    [/^(docker|container)file(\..+)?$/i, 'dockerfile'], [/^(gnu)?makefile$/i, 'makefile'],
    [/nginx.*\.conf$/i, 'nginx'], [/^\.env\..+$/i, 'ini']
  ];
  var INTERPRETERS = [
    [/^#!.*\b(ba|z|da|k)?sh\b/, 'bash'], [/^#!.*\bpython/, 'python'], [/^#!.*\bnode\b/, 'javascript'],
    [/^#!.*\bperl\b/, 'perl'], [/^#!.*\bruby\b/, 'ruby'], [/^#!.*\bphp\b/, 'php']
  ];
  // With this script's own version in the address, so the browser keeps it.
  var LIBRARY = document.currentScript.src.replace('/code.js', '/highlight.js');
  var library = null;

  function load() {
    library = library || new Promise(function (resolve, reject) {
      var script = document.createElement('script');
      script.src = LIBRARY;
      script.onload = function () { resolve(window.hljs); };
      script.onerror = function () {
        library = null;
        script.remove();
        reject(new Error('not loaded'));
      };
      document.head.appendChild(script);
    });
    return library;
  }

  function firstMatch(pairs, text) {
    var found = pairs.find(function (pair) { return pair[0].test(text); });
    return found && found[1];
  }

  function languageOf(name, text) {
    var ending = name.indexOf('.') === -1 ? '' : name.split('.').pop().toLowerCase();
    return firstMatch(NAMES, name) || ENDINGS[ending] || ending || firstMatch(INTERPRETERS, text.slice(0, 200));
  }

  // What highlight.js makes is HTML. Only coloured pieces of the very same text are let in.
  function piecesOf(html, text) {
    var template = document.createElement('template');
    template.innerHTML = html;
    var isPlain = template.content.textContent === text &&
      Array.from(template.content.querySelectorAll('*')).every(function (element) {
        return element.localName === 'span' && Array.from(element.attributes).every(function (one) { return one.name === 'class'; });
      });
    return isPlain ? template.content : null;
  }

  // Colours the text already shown in an element; it stays as it is where that cannot be done.
  async function colourCode(element, name) {
    var text = element.textContent;
    var language = languageOf(name, text);
    if (!language || !text || text.length > MAX_LENGTH) {
      return;
    }
    try {
      var hljs = await load();
      if (!hljs.getLanguage(language)) {
        return;
      }
      var pieces = piecesOf(hljs.highlight(text, { language: language, ignoreIllegals: true }).value, text);
      if (pieces) {
        element.replaceChildren(pieces);
        element.dataset.language = language;
      }
    } catch (error) {
      // Plain text is fine too.
    }
  }

  window.claudeWeb.colourCode = colourCode;
})();
