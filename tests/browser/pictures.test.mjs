// Pictures in the terminal (src/web/pictures.js): sent with the kitty graphics protocol, drawn over
// the placeholder characters.
import assert from 'node:assert/strict';
import { rmSync, writeFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { FILES_DIR, openBrowser, openPage, typeLine, waitForScreen } from './helpers.mjs';

const PLACEHOLDER = '\u{10EEEE}';
const MARKS = ['\u0305', '\u030D', '\u030E', '\u0310'];
const RED = [255, 0, 0, 255];
const BLUE = [0, 0, 255, 255];

let browser;
before(async () => { browser = await openBrowser(); });
after(async () => { await browser.close(); });

// A picture of two halves, red on the left and blue on the right, as raw pixels.
function halves(width, height) {
  const pixels = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    Buffer.from(i % width < width / 2 ? RED : BLUE).copy(pixels, i * 4);
  }
  return pixels.toString('base64');
}

function send(id, { columns, rows, width, height }) {
  const data = halves(width, height);
  const middle = Math.floor(data.length / 8) * 4;
  return `\x1b_Ga=T,U=1,q=2,f=32,s=${width},v=${height},i=${id},c=${columns},r=${rows},m=1;${data.slice(0, middle)}\x1b\\` +
    `\x1b_Gm=0,q=2;${data.slice(middle)}\x1b\\`;
}

function placeholders(id, { columns, rows }) {
  let text = '';
  for (let row = 0; row < rows; row += 1) {
    text += `\x1b[38;5;${id}m`;
    for (let column = 0; column < columns; column += 1) {
      text += PLACEHOLDER + MARKS[row] + MARKS[column];
    }
    text += '\x1b[39m\n';
  }
  return text;
}

// Prints bytes in the terminal by way of a file, as a shell line cannot hold them.
async function print(page, name, text) {
  writeFileSync(`${FILES_DIR}/${name}`, text);
  await typeLine(page, `cat ${FILES_DIR}/${name}`);
}

// The colour in the middle of a cell of the first placeholder row on the screen (row 0), or null.
function colourAt(page, column, row = 0) {
  return page.evaluate(({ column, row, mark }) => {
    const canvas = document.getElementById('cw-pictures');
    const buffer = window.term.buffer.active;
    for (let y = 0; y < window.term.rows; y += 1) {
      if (buffer.getLine(buffer.viewportY + y).translateToString().includes(mark)) {
        const width = canvas.width / window.term.cols;
        const height = canvas.height / window.term.rows;
        return canvas.hidden ? null : [...canvas.getContext('2d')
          .getImageData((column + 0.5) * width, (y + row + 0.5) * height, 1, 1).data];
      }
    }
    return null;
  }, { column, row, mark: PLACEHOLDER });
}

async function waitForColour(page, colour, column, row) {
  const until = Date.now() + 5000;
  let seen;
  do {
    seen = await colourAt(page, column, row);
    if (JSON.stringify(seen) === JSON.stringify(colour)) {
      return;
    }
    await page.waitForTimeout(50);
  } while (Date.now() < until);
  assert.deepEqual(seen, colour);
}

const SIZE = { columns: 4, rows: 2, width: 80, height: 80 };

test('should draw a picture over its placeholders and move it with the text', async () => {
  const { page, context, errors } = await openPage(browser);
  await print(page, 'picture', send(50, SIZE) + placeholders(50, SIZE));
  await waitForColour(page, RED, 1);
  await waitForColour(page, BLUE, 2, 1);
  await typeLine(page, 'echo one; echo two');
  await waitForColour(page, RED, 1);
  await typeLine(page, 'clear', { returns: false });
  await page.waitForFunction(() => document.getElementById('cw-pictures').hidden);
  assert.deepEqual(errors, []);
  await context.close();
});

test('should keep a picture in place when the text size changes', async () => {
  const { page, context } = await openPage(browser);
  await print(page, 'picture', send(51, SIZE) + placeholders(51, SIZE));
  await waitForColour(page, RED, 1);
  await page.evaluate(() => { window.term.options.fontSize = 22; window.term.fit(); });
  await waitForColour(page, RED, 1, 1);
  await waitForColour(page, BLUE, 2, 1);
  await context.close();
});

test('should read a picture whose sequence is cut anywhere', async () => {
  const { page, context } = await openPage(browser);
  const text = send(52, { ...SIZE, width: 8, height: 8 });
  // The terminal's connection, played with one byte in each message.
  await page.evaluate((sequence) => {
    for (const letter of sequence) {
      window.claudeWebSocket.receive(new Uint8Array([48, letter.charCodeAt(0)]).buffer);
    }
  }, text);
  await print(page, 'pieces', placeholders(52, SIZE));
  await waitForColour(page, RED, 1);
  await waitForColour(page, BLUE, 2, 1);
  await context.close();
});

test('should not draw the placeholder characters as text', async () => {
  const { page, context } = await openPage(browser);
  await print(page, 'picture', placeholders(55, SIZE));
  const invisible = await page.evaluate((mark) => {
    const buffer = window.term.buffer.active;
    const cells = [];
    for (let y = 0; y < buffer.length; y += 1) {
      for (let x = 0; x < window.term.cols; x += 1) {
        const cell = buffer.getLine(y).getCell(x);
        if (cell.getChars().startsWith(mark)) {
          cells.push(Boolean(cell.isInvisible()));
        }
      }
    }
    return cells;
  }, PLACEHOLDER);
  assert.deepEqual(invisible, Array(SIZE.columns * SIZE.rows).fill(true));
  await context.close();
});

test('should tell its name when asked, so programs send pictures', async () => {
  const { page, context } = await openPage(browser);
  await typeLine(page, "printf '\\033[>q'; cat -v", { returns: false });
  await waitForScreen(page, /P>\|kitty\(/);
  await context.close();
});

test('should ask for a missing picture only when the program follows the focus', async () => {
  const { page, context } = await openPage(browser);
  await print(page, 'missing', placeholders(53, SIZE));
  await page.waitForTimeout(700);
  await typeLine(page, "printf '\\033[?1004h'; cat -v", { returns: false });
  await waitForScreen(page, /\^\[\[O\^\[\[I/);
  await context.close();
});

test('should leave placeholders out of the text to copy', async () => {
  const { page, context } = await openPage(browser);
  await print(page, 'picture', `before\n${placeholders(54, SIZE)}after\n`);
  await page.click('button[aria-label="Open the menu"]');
  await page.locator('#cw-menu[open] [role=tab]', { hasText: 'Files' }).click();
  await page.waitForFunction(() => /after/.test(document.querySelector('#cw-copy textarea').value));
  assert.doesNotMatch(await page.inputValue('#cw-copy textarea'), /[\u{10EEEE}\u0305]/u);
  await context.close();
});

// The middle of the first picture on the screen, for a finger.
function pictureSpot(page) {
  return page.evaluate((mark) => {
    const buffer = window.term.buffer.active;
    const box = document.querySelector('.xterm-screen').getBoundingClientRect();
    for (let y = 0; y < window.term.rows; y += 1) {
      const at = buffer.getLine(buffer.viewportY + y).translateToString().indexOf(mark);
      if (at !== -1) {
        return { x: box.left + 1.5 * box.width / window.term.cols, y: box.top + (y + 0.5) * box.height / window.term.rows };
      }
    }
    return null;
  }, PLACEHOLDER);
}

const receive = (page, text) => page.evaluate((sequence) => {
  window.claudeWebSocket.receive(new TextEncoder().encode('0' + sequence).buffer);
}, text);
const viewerSize = (page) => page.evaluate(() => {
  const box = document.querySelector('#cw-viewer canvas').getBoundingClientRect();
  return { width: box.width, left: box.left, pixels: document.querySelector('#cw-viewer canvas').width };
});

test('should open a tapped picture over the whole page on a phone, and zoom with two fingers', async () => {
  const { page, context, errors } = await openPage(browser, { phone: true });
  await print(page, 'picture', send(60, SIZE) + placeholders(60, SIZE));
  await waitForColour(page, RED, 1);
  await page.evaluate(() => document.activeElement.blur());
  const spot = await pictureSpot(page);
  await page.touchscreen.tap(spot.x, spot.y);
  await page.waitForSelector('#cw-viewer[open]');
  const width = page.viewportSize().width;
  const whole = await viewerSize(page);
  assert.ok(Math.abs(whole.width - width) < 1, 'as wide as the screen: ' + JSON.stringify(whole));
  assert.notEqual(await page.evaluate(() => document.activeElement.className), 'xterm-helper-textarea', 'no keyboard');

  const session = await context.newCDPSession(page);
  const touch = (type, points) => session.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  await touch('touchStart', [[180, 400], [230, 400]]);
  await touch('touchMove', [[155, 400], [255, 400]]);
  await touch('touchEnd', []);
  const zoomed = await viewerSize(page);
  assert.ok(Math.abs(zoomed.width / whole.width - 2) < 0.1, 'twice as large: ' + JSON.stringify(zoomed));
  await touch('touchStart', [[200, 400]]);
  await touch('touchMove', [[230, 400]]);
  await touch('touchMove', [[900, 400]]);
  await touch('touchEnd', []);
  assert.ok(Math.abs((await viewerSize(page)).left) < 1, 'moves no further than its edge');

  // Beside the picture, once it is whole again.
  await page.touchscreen.tap(200, 400);
  await page.touchscreen.tap(200, 400);
  assert.ok(Math.abs((await viewerSize(page)).width - width) < 1, 'a double tap goes back');
  await page.touchscreen.tap(200, 60);
  await page.waitForSelector('#cw-viewer', { state: 'hidden' });
  assert.deepEqual(errors, []);
  await context.close();
});

test('should turn the picture a quarter with the rotate button, and start upright the next time', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  const wide = { ...SIZE, width: 160, height: 80 };
  await print(page, 'picture', send(63, wide) + placeholders(63, wide));
  await waitForColour(page, RED, 1);
  const box = () => page.locator('#cw-viewer canvas').boundingBox();
  const view = page.viewportSize();
  const spot = await pictureSpot(page);
  await page.touchscreen.tap(spot.x, spot.y);
  await page.waitForSelector('#cw-viewer[open]');
  const upright = await box();
  assert.ok(Math.abs(upright.width - view.width) < 1 && Math.abs(upright.height - view.width / 2) < 1, JSON.stringify(upright));
  await page.tap('#cw-viewer button[aria-label="Rotate"]');
  const turned = await box();
  assert.ok(Math.abs(turned.height / turned.width - 2) < 0.02, JSON.stringify(turned));
  assert.ok(turned.height > view.height * 0.9 && turned.height <= view.height + 1 && turned.width <= view.width + 1, 'as large as fits: ' + JSON.stringify(turned));
  assert.ok(turned.x >= -1 && turned.y >= -1, JSON.stringify(turned));
  for (let i = 0; i < 3; i += 1) {
    await page.tap('#cw-viewer button[aria-label="Rotate"]');
  }
  assert.deepEqual(await box(), upright, 'four quarters are a whole turn');
  await page.tap('#cw-viewer button[aria-label="Rotate"]');
  await page.tap('#cw-viewer button[aria-label="Close"]');
  await page.waitForSelector('#cw-viewer', { state: 'hidden' });
  await page.touchscreen.tap(spot.x, spot.y);
  await page.waitForSelector('#cw-viewer[open]');
  assert.deepEqual(await box(), upright);
  await context.close();
});

test('should click the picture for its sharper copy, and once more on closing', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  await print(page, 'picture', send(61, SIZE) + placeholders(61, SIZE));
  await waitForColour(page, RED, 1);
  await typeLine(page, "printf '\\033[?1000h\\033[?1006h'; cat -v", { returns: false });
  await page.waitForFunction(() => window.term.modes.mouseTrackingMode !== 'none');
  const clicks = () => page.evaluate(() => {
    const buffer = window.term.buffer.active;
    let text = '';
    for (let y = 0; y < buffer.length; y += 1) { text += buffer.getLine(y).translateToString(true); }
    return (text.match(/\^\[\[<0;\d+;\d+M\^\[\[<0;\d+;\d+m/g) || []).length;
  });
  const spot = await pictureSpot(page);
  await page.touchscreen.tap(spot.x, spot.y);
  await page.waitForSelector('#cw-viewer[open]');
  await waitForScreen(page, /\^\[\[<0;1;\d+M\^\[\[<0;1;\d+m/);
  assert.equal((await viewerSize(page)).pixels, 80);
  // The program answers with the sharper copy, larger in the terminal.
  await receive(page, send(61, { columns: 8, rows: 4, width: 1200, height: 40 }));
  await page.waitForFunction(() => document.querySelector('#cw-viewer canvas').width === 1200);
  await page.click('#cw-viewer button[aria-label="Close"]');
  await page.waitForSelector('#cw-viewer', { state: 'hidden' });
  await page.waitForTimeout(900);
  assert.equal(await clicks(), 2);
  await context.close();
});

test('should leave a press on a picture to the program on a desktop', async () => {
  const { page, context } = await openPage(browser);
  await print(page, 'picture', send(62, SIZE) + placeholders(62, SIZE));
  await waitForColour(page, RED, 1);
  const spot = await pictureSpot(page);
  await page.mouse.click(spot.x, spot.y);
  assert.equal(await page.locator('#cw-viewer').isVisible(), false);
  await context.close();
});

test('should share the picture, or download it where nothing can be shared', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  await print(page, 'picture', send(64, SIZE) + placeholders(64, SIZE));
  await waitForColour(page, RED, 1);
  const spot = await pictureSpot(page);
  await page.touchscreen.tap(spot.x, spot.y);
  await page.waitForSelector('#cw-viewer[open]');
  const button = '#cw-viewer button[aria-label="Share or save"]';
  await page.evaluate(() => { navigator.canShare = () => false; });
  const [download] = await Promise.all([page.waitForEvent('download'), page.tap(button)]);
  assert.match(download.suggestedFilename(), /^picture-[\d-]+\.png$/);
  await page.evaluate(() => {
    navigator.canShare = () => true;
    navigator.share = async (what) => { window.shared = [what.files[0].type, (await createImageBitmap(what.files[0])).width]; };
  });
  await page.tap(button);
  await page.waitForFunction(() => window.shared);
  assert.deepEqual(await page.evaluate(() => window.shared), ['image/png', 80]);
  await context.close();
});

test('should swipe to the other pictures of the conversation, and click each one shown for its sharper copy', async () => {
  const { page, context, errors } = await openPage(browser, { phone: true });
  await print(page, 'pictures', send(65, SIZE) + placeholders(65, SIZE) + '\n\n' + send(66, { ...SIZE, width: 90 }) + placeholders(66, SIZE));
  await waitForColour(page, RED, 1);
  await page.waitForTimeout(500);
  await typeLine(page, "printf '\\033[?1000h\\033[?1006h'; cat -v", { returns: false });
  await page.waitForFunction(() => window.term.modes.mouseTrackingMode !== 'none');
  const spot = await pictureSpot(page);
  await page.touchscreen.tap(spot.x, spot.y);
  await page.waitForSelector('#cw-viewer[open]');
  assert.equal(await page.locator('.cw-viewer-position').textContent(), '1 / 2');
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => document.querySelector('#cw-viewer canvas').width === 90);
  assert.equal(await page.locator('.cw-viewer-position').textContent(), '2 / 2');
  await receive(page, send(66, { columns: 8, rows: 4, width: 1200, height: 40 }));
  await page.waitForFunction(() => document.querySelector('#cw-viewer canvas').width === 1200);
  await receive(page, send(65, { columns: 4, rows: 2, width: 1100, height: 40 }));
  await page.waitForTimeout(300);
  assert.equal((await viewerSize(page)).pixels, 1200, 'the other one does not take its place');
  assert.deepEqual(errors, []);
  await context.close();
});

test('should show the file a picture was made from, and not one that only has its shape', async () => {
  const { page, context, errors } = await openPage(browser, { phone: true });
  // The uploads: the picture in full, a mirrored one of the same size, and one of another shape.
  const files = { 'paste-full.png': [1600, false], 'paste-mirrored.png': [1700, true], 'paste-square.png': [800, false, 800] };
  for (const [name, [width, isMirrored, height = width / 2]] of Object.entries(files)) {
    const data = await page.evaluate(([w, h, mirrored]) => {
      const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
      const context2d = canvas.getContext('2d');
      context2d.fillStyle = mirrored ? '#00f' : '#f00';
      context2d.fillRect(0, 0, w, h);
      context2d.fillStyle = mirrored ? '#f00' : '#00f';
      context2d.fillRect(w / 2, 0, w / 2, h);
      return canvas.toDataURL('image/png').split(',')[1];
    }, [width, height, isMirrored]);
    writeFileSync(`${FILES_DIR}/${name}`, Buffer.from(data, 'base64'));
  }
  try {
    const asked = [];
    page.on('request', (request) => { if (request.url().includes('/view?')) { asked.push(request.url()); } });
    const shape = { ...SIZE, width: 80, height: 40 };
    await print(page, 'picture', send(67, shape) + placeholders(67, shape));
    await waitForColour(page, RED, 1);
    const spot = await pictureSpot(page);
    await page.touchscreen.tap(spot.x, spot.y);
    await page.waitForFunction(() => document.querySelector('#cw-viewer canvas').width === 1600);
    assert.equal(asked.some((url) => url.includes('square')), false, 'another shape is not loaded');
    await page.evaluate(() => {
      navigator.canShare = () => true;
      navigator.share = async (what) => { window.shared = what.files[0].name; };
    });
    await page.tap('#cw-viewer button[aria-label="Share or save"]');
    await page.waitForFunction(() => window.shared);
    assert.equal(await page.evaluate(() => window.shared), 'paste-full.png');
    assert.deepEqual(errors, []);
  } finally {
    Object.keys(files).forEach((name) => rmSync(`${FILES_DIR}/${name}`, { force: true }));
  }
  await context.close();
});
