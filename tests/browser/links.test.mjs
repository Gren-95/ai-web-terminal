import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { FILES_DIR, openBrowser, openPage } from './helpers.mjs';

let browser;
before(async () => { browser = await openBrowser(); });
after(async () => { await browser.close(); });

const write = (page, text) => page.evaluate((what) => new Promise((done) => {
  window.term.write('\x1b[2J\x1b[H' + what, () => setTimeout(done, 100));
}), text);
const marked = (uri, text) => `\x1b]8;;${uri}\x1b\\${text}\x1b]8;;\x1b\\`;
// The middle of a cell, counted from 0 on the screen.
const spot = (page, column, row) => page.evaluate(([x, y]) => {
  const box = document.querySelector('.xterm-screen').getBoundingClientRect();
  return { x: box.left + (x + 0.5) * box.width / window.term.cols, y: box.top + (y + 0.5) * box.height / window.term.rows };
}, [column, row]);
const catchOpened = (page) => page.evaluate(() => { window.opened = []; window.open = (...what) => { window.opened.push(what); return null; }; });
async function tap(page, column, row) {
  const at = await spot(page, column, row);
  await page.touchscreen.tap(at.x, at.y);
}
const shown = (page) => page.locator('.cw-link-address').textContent();
const actions = (page) => page.locator('#cw-link .cw-dialog-actions > :not([hidden])').allTextContents().then((all) => all.map((one) => one.trim()));

test('should show the address of a tapped link on a phone, with what to do with it', async () => {
  const { page, context, errors } = await openPage(browser, { phone: true });
  await page.evaluate(() => {
    document.activeElement.blur();
    navigator.share = async (what) => { window.shared = what; };
    window.sent = [];
    window.term.onData((data) => window.sent.push(data));
  });
  await write(page, 'see ' + marked('https://example.org/docs?a=1', 'the docs') + ' now\x1b[?1000h\x1b[?1006h');
  await tap(page, 6, 0);
  await page.waitForSelector('#cw-link[open]');
  assert.equal(await shown(page), 'https://example.org/docs?a=1');
  assert.deepEqual(await actions(page), ['Open', 'Copy', 'Share']);
  const open = page.locator('.cw-link-open');
  assert.equal(await open.getAttribute('href'), 'https://example.org/docs?a=1');
  assert.equal(await open.getAttribute('rel'), 'noopener noreferrer');
  assert.notEqual(await page.evaluate(() => document.activeElement.className), 'xterm-helper-textarea', 'no keyboard');
  assert.deepEqual(await page.evaluate(() => window.sent), [], 'no mouse press for the program');
  await page.tap('#cw-link button:has-text("Share")');
  assert.deepEqual(await page.evaluate(() => window.shared), { url: 'https://example.org/docs?a=1' });
  await page.locator('#cw-link').waitFor({ state: 'hidden' });
  await tap(page, 40, 6);
  assert.equal(await page.locator('#cw-link').isVisible(), false, 'nothing there');
  assert.deepEqual(errors, []);
  await context.close();
});

test('should put an address together that goes on in the next rows', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  const cols = await page.evaluate(() => window.term.cols);
  const uri = 'https://example.com/' + 'a'.repeat(cols * 2) + '/end?x=1';
  // As tmux does it: each row placed by itself, so the terminal does not know they belong together.
  const rows = ('go: ' + uri + '.').match(new RegExp(`.{1,${cols}}`, 'g'));
  await write(page, rows.map((text, y) => `\x1b[${y + 1};1H${text}`).join(''));
  for (const y of [0, 1, 2]) {
    await tap(page, 6, y);
    await page.waitForSelector('#cw-link[open]');
    assert.equal(await shown(page), uri, 'row ' + y);
    await page.click('#cw-link .cw-modal-close');
  }
  await context.close();
});

test('should leave out marks around an address', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  const cases = [['(https://a.example/x).', 'https://a.example/x'], ['https://a.example/w_(b), and', 'https://a.example/w_(b)'],
    ['│ https://a.example/y │', 'https://a.example/y'], ['"https://a.example/z"', 'https://a.example/z']];
  await write(page, cases.map(([text], i) => `\x1b[${i * 3 + 1};1H${text}`).join(''));
  for (const [i, [, uri]] of cases.entries()) {
    await tap(page, 10, i * 3);
    await page.waitForSelector('#cw-link[open]');
    assert.equal(await shown(page), uri);
    await page.click('#cw-link .cw-modal-close');
  }
  await context.close();
});

test('should offer a download for a file, and never open an address of another kind', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  await write(page, marked(`file://server${FILES_DIR}/notes.txt`, 'notes') + '\r\n\r\n\r\n' + marked('javascript:alert(1)', 'sly') +
    '\r\n\r\n\r\n' + marked('file:///etc/passwd', 'secret'));
  await tap(page, 2, 0);
  await page.waitForSelector('#cw-link[open]');
  assert.equal(await shown(page), FILES_DIR + '/notes.txt');
  assert.deepEqual(await actions(page), ['Download', 'Copy']);
  const [download] = await Promise.all([page.waitForEvent('download'), page.tap('#cw-link button:has-text("Download")')]);
  assert.equal(download.suggestedFilename(), 'notes.txt');
  await tap(page, 1, 3);
  await page.waitForSelector('#cw-link[open]');
  assert.deepEqual(await actions(page), ['Copy']);
  assert.equal(await page.locator('.cw-link-open').getAttribute('href'), null);
  await page.click('#cw-link .cw-modal-close');
  await tap(page, 2, 6);
  await page.tap('#cw-link button:has-text("Download")');
  await page.waitForFunction(() => /No such file/.test(document.body.textContent));
  await context.close();
});

test('should open a link with a click on a computer, and show where it leads before', async () => {
  const { page, context, errors } = await openPage(browser);
  await catchOpened(page);
  const cols = await page.evaluate(() => window.term.cols);
  const long = 'https://example.com/' + 'b'.repeat(cols);
  await write(page, marked('https://example.org/docs', 'the docs') + `\x1b[3;1H${long.slice(0, cols)}\x1b[4;1H${long.slice(cols)}\x1b[6;1H` + marked('javascript:alert(1)', 'sly') +
    '\x1b[?1000h\x1b[?1002h\x1b[?1006h'); // tmux has the mouse
  const click = async (column, row) => {
    const at = await spot(page, column, row);
    await page.mouse.move(at.x, at.y);
    await page.waitForSelector('#cw-link-tip:not([hidden])');
    const tip = await page.locator('#cw-link-tip').textContent();
    await page.mouse.click(at.x, at.y);
    return tip;
  };
  assert.equal(await click(3, 0), 'https://example.org/docs');
  assert.equal(await click(5, 3), long, 'from its second row');
  assert.deepEqual(await page.evaluate(() => window.opened.map((one) => [one[0], one[2]])),
    [['https://example.org/docs', 'noopener,noreferrer'], [long, 'noopener,noreferrer']], 'once each');
  await click(1, 5);
  await page.waitForSelector('#cw-link[open]');
  assert.equal(await page.evaluate(() => window.opened.length), 2, 'not opened');
  assert.deepEqual(errors, []);
  await context.close();
});
