// Small symbolic icons (single colour, drawn with the text colour). Use claudeWeb.icon(name)
// to get an SVG element; it is decorative, so the text next to it stays the label.
(function () {
  'use strict';

  var SVG = 'http://www.w3.org/2000/svg';
  var PATHS = {
    folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
    file: 'M6 3h8l4 4v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z M14 3v4h4',
    up: 'M12 19V5 M6 11l6-6 6 6',
    down: 'M12 5v14 M6 13l6 6 6-6',
    menu: 'M4 7h16 M4 12h16 M4 17h16',
    upload: 'M12 16V4 M7 9l5-5 5 5 M4 20h16',
    download: 'M12 4v12 M7 11l5 5 5-5 M4 20h16',
    sessions: 'M4 5h12v10H4z M8 15v4h12V9h-4',
    text: 'M4 19L9 6l5 13 M6 14h6 M18 9v6 M15 12h6',
    keyboard: 'M3 7h18v10H3z M7 11h.01 M11 11h.01 M15 11h.01 M8 14h8',
    bell: 'M6 16v-5a6 6 0 0 1 12 0v5l2 2H4z M10 20a2 2 0 0 0 4 0',
    screen: 'M12 8a4 4 0 1 0 0 8a4 4 0 0 0 0-8z M12 2v2 M12 20v2 M2 12h2 M20 12h2 ' +
      'M5 5l1.5 1.5 M17.5 17.5L19 19 M5 19l1.5-1.5 M17.5 6.5L19 5',
    copy: 'M9 9h10v10H9z M5 15V5h10',
    theme: 'M12 3a9 9 0 1 0 0 18z M12 3a9 9 0 0 1 0 18',
    font: 'M5 19L12 5l7 14 M8 14h8',
    info: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18z M12 11v6 M12 7.5v.5',
    gauge: 'M4 18a8 8 0 1 1 16 0 M12 18l4-6 M4 18h16',
    heart: 'M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.5A4 4 0 0 1 19 10c0 5.6-7 10-7 10z',
    close: 'M6 6l12 12 M18 6L6 18',
    rotate: 'M19 12a7 7 0 1 1-2.5-5.4 M17 2v5h-5',
    trash: 'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13 M10 11v5 M14 11v5',
    pencil: 'M4 20h4L19 9l-4-4L4 16z M14 6l4 4',
    replies: 'M4 5h16v11H10l-4 4v-4H4z M8 9h8 M8 12h5',
    image: 'M4 5h16v14H4z M4 16l5-5 4 4 3-3 4 4 M15 9h.01',
    previous: 'M15 5l-7 7 7 7',
    next: 'M9 5l7 7-7 7',
    external: 'M14 4h6v6 M20 4l-9 9 M18 14v6H4V6h6',
    share: 'M12 15V3 M8 7l4-4 4 4 M7 11H5v10h14V11h-2',
    send: 'M4 12l16-8-6 16-3-7z M11 13l9-9',
    agent: 'M4 5h16v14H4z M7 10l3 2-3 2 M12 15h5',
    clock: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18z M12 7v5l3 2',
    cursor: 'M12 4v16 M9 4h6 M9 20h6',
    shield: 'M12 3l7 3v6c0 4-3 7.5-7 9-4-1.5-7-5-7-9V6z M9 12l2 2 4-4'
  };

  function icon(name) {
    var svg = document.createElementNS(SVG, 'svg');
    var path = document.createElementNS(SVG, 'path');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('class', 'cw-icon');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    path.setAttribute('d', PATHS[name]);
    svg.appendChild(path);
    return svg;
  }

  window.claudeWeb.icon = icon;
})();
