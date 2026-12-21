// Light theme and font choice, in the menu. Both are remembered per browser.
(function () {
  'use strict';

  var THEME_SETTING = 'claude-web-theme';
  var FONT_SETTING = 'claude-web-font';
  var LIGHT = {
    background: '#ffffff', foreground: '#1f2328', cursor: '#1f2328', cursorAccent: '#ffffff',
    selectionBackground: '#b6d7ff',
    black: '#1f2328', red: '#cf222e', green: '#116329', yellow: '#7d4e00',
    blue: '#0550ae', magenta: '#8250df', cyan: '#1b7c83', white: '#6e7781',
    brightBlack: '#57606a', brightRed: '#a40e26', brightGreen: '#1a7f37', brightYellow: '#633c01',
    brightBlue: '#0969da', brightMagenta: '#a475f9', brightCyan: '#3192aa', brightWhite: '#8c959f'
  };
  // Dark, in the colours of the page around it, so terminal, bar and menu look like one thing.
  var DARK = {
    background: '#15171c', foreground: '#e3e5ea', cursor: '#e3e5ea', cursorAccent: '#15171c',
    selectionBackground: '#3a4a66',
    black: '#2b2f38', red: '#f07178', green: '#a5d6a7', yellow: '#f5d58a',
    blue: '#82aaff', magenta: '#c792ea', cyan: '#89ddff', white: '#c8ccd4',
    brightBlack: '#6b7280', brightRed: '#ff8f95', brightGreen: '#c3e88d', brightYellow: '#ffe3a3',
    brightBlue: '#a3c2ff', brightMagenta: '#ddb3ff', brightCyan: '#b2ecff', brightWhite: '#ffffff'
  };
  // The first entry keeps whatever ttyd was started with.
  var FONTS = [
    { value: '', label: 'Default' },
    { value: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', label: 'System' },
    { value: '"DejaVu Sans Mono", "Liberation Mono", monospace', label: 'DejaVu' },
    { value: '"Courier New", Courier, monospace', label: 'Courier' }
  ];
  var menu = window.claudeWeb.menu;
  var darkTheme = null;
  var defaultFont = null;

  function applyTheme(isLight) {
    document.body.classList.toggle('cw-light', isLight);
    if (window.term && darkTheme !== null) {
      window.term.options.theme = isLight ? LIGHT : darkTheme;
    }
  }

  function applyFont(value) {
    if (window.term && defaultFont !== null) {
      window.term.options.fontFamily = value || defaultFont;
      window.term.fit();
    }
  }

  var isLight = window.localStorage.getItem(THEME_SETTING) === 'light';
  var font = window.localStorage.getItem(FONT_SETTING) || '';

  menu.addToggle('Light theme', 'theme', isLight, function (isOn) {
    window.localStorage.setItem(THEME_SETTING, isOn ? 'light' : 'dark');
    applyTheme(isOn);
  });
  menu.addChoice('Font', 'font', FONTS, font, function (value) {
    window.localStorage.setItem(FONT_SETTING, value);
    applyFont(value);
  });

  window.claudeWeb.whenTerminalReady(function (term) {
    darkTheme = DARK;
    defaultFont = term.options.fontFamily;
    applyTheme(isLight);
    if (font) {
      applyFont(font);
    }
  });
  // Colour the page at once, before the terminal exists, to avoid a dark flash.
  document.body.classList.toggle('cw-light', isLight);
})();
