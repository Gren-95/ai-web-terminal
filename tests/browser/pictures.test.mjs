// Pictures in the terminal (src/web/pictures.js): sent with the kitty graphics protocol, drawn over
// the placeholder characters.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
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
