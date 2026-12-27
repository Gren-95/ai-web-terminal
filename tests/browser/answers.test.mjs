import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openBrowser, openPage, typeLine } from './helpers.mjs';

let browser;
before(async () => { browser = await openBrowser(); });
after(async () => { await browser.close(); });

// As Claude Code 2.1.358 draws them.
const RULE = '─'.repeat(79);
const DASHES = '╌'.repeat(79);
const permission = (command) => [RULE, ' Bash command', ' Remove the old build', DASHES, ' ' + command, DASHES, ' Do you want to proceed?',
  ' ❯ 1. Yes', '   2. Yes, and always allow access to', '      /srv/build from this project', '   3. No', '',
  ' tab to amend · ctrl+x r to report unwanted prompt · esc to cancel'];
const snacks = (ticks) => [RULE, '  Ask  Drink ✔   Snacks   Submit', '', '  Which snacks would you like?', '',
  `  ❯ 1. [${ticks[0]}] Nuts`, '           Savoury and filling.', `    2. [${ticks[1]}] Fruit`, '           Fresh and light.', '       Next', '',
  '  ↑/↓ to navigate · ←/→ to switch · space to toggle · esc to cancel'];

const draw = (page, lines) => page.evaluate((text) => new Promise((done) => {
  window.term.write('\x1b[2J\x1b[H' + text, () => setTimeout(done, 400));
}), lines.join('\r\n'));
async function open(options) {
  const opened = await openPage(browser, options);
  await opened.page.waitForFunction(() => /server:~#/.test(window.term.buffer.active.getLine(window.term.buffer.active.baseY + 1)?.translateToString() || ''));
  // Nothing of the shell's own on the screen: it would print its prompt again at each change of size.
  await typeLine(opened.page, 'stty -echo; exec sleep 300', { returns: false });
  await opened.page.waitForTimeout(400);
  await opened.page.evaluate(() => { window.sent = []; window.term.onData((data) => window.sent.push(data)); });
  return opened;
}
const sent = (page) => page.evaluate(() => window.sent.splice(0));
const labels = (page) => page.locator('#cw-answers button > span:first-child').allTextContents();
const GUARD_MS = 550;

test('should show a permission question as buttons and answer it with its number', async () => {
  const { page, context, errors } = await open({ phone: true });
  assert.equal(await page.locator('#cw-answers').isVisible(), false);
  await draw(page, permission('rm -r /srv/build'));
  await page.waitForSelector('#cw-answers:not([hidden])');
  assert.equal(await page.locator('#cw-answers-question').textContent(), 'Do you want to proceed?');
  assert.deepEqual(await labels(page), ['Yes', 'Yes, and always allow access to', 'No']);
  assert.equal(await page.locator('.cw-answer-about').textContent(), '/srv/build from this project');
  await page.waitForTimeout(GUARD_MS);
  await page.tap('#cw-answers button:has-text("No")');
  assert.deepEqual(await sent(page), ['3']);
  await draw(page, ['done', '❯ ']);
  await page.locator('#cw-answers').waitFor({ state: 'hidden' });
  assert.deepEqual(errors, []);
  await context.close();
});

test('should not answer a question that has changed under the finger, nor one that has just come up', async () => {
  const { page, context } = await open({ phone: true });
  await draw(page, permission('ls'));
  await page.waitForSelector('#cw-answers:not([hidden])');
  await page.waitForTimeout(GUARD_MS);
  // Another command, drawn in the moment before the press: the buttons are still the old ones.
  await page.evaluate((text) => new Promise((done) => {
    window.term.write('\x1b[2J\x1b[H' + text, () => { document.querySelector('#cw-answers button').click(); done(); });
  }), permission('rm -r /').join('\r\n'));
  assert.deepEqual(await sent(page), []);
  await draw(page, ['nothing']);
  // Pressed by the page itself, in the moment the buttons are there.
  await page.evaluate(() => {
    const panel = document.querySelector('#cw-answers');
    window.early = 0;
    new MutationObserver(() => {
      if (!panel.hidden && !window.early) {
        window.early = 1;
        panel.querySelector('button').click();
      }
    }).observe(panel, { attributes: true, childList: true });
  });
  await draw(page, permission('pwd'));
  await page.waitForFunction(() => window.early);
  assert.deepEqual(await sent(page), [], 'too soon');
  await context.close();
});

test('should tick answers and go on to the next question', async () => {
  const { page, context } = await open({ phone: true });
  await draw(page, snacks([' ', ' ']));
  await page.waitForSelector('#cw-answers:not([hidden])');
  assert.equal(await page.locator('#cw-answers-question').textContent(), 'Which snacks would you like?');
  await page.waitForTimeout(GUARD_MS);
  await page.tap('#cw-answers button:has-text("Fruit")');
  await draw(page, snacks([' ', '✔']));
  assert.deepEqual(await page.locator('#cw-answers [role=checkbox]').evaluateAll((all) => all.map((one) => one.getAttribute('aria-checked'))), ['false', 'true']);
  await page.tap('#cw-answers button:has-text("Next")');
  assert.deepEqual(await sent(page), ['2', '\t']);
  await context.close();
});

test('should press Enter on Submit only once the pointer is there', async () => {
  const { page, context } = await open({ phone: true });
  const single = snacks(['✔', ' ']).map((line) => line.replace('       Next', '       Submit'));
  await draw(page, single);
  await page.waitForSelector('#cw-answers:not([hidden])');
  await page.waitForTimeout(GUARD_MS);
  await page.tap('#cw-answers button:has-text("Submit")');
  await page.waitForTimeout(400);
  assert.deepEqual(await sent(page), ['\t']);
  await draw(page, single.map((line) => line.replace('❯', ' ').replace('       Submit', '  ❯    Submit')));
  assert.deepEqual(await sent(page), ['\r']);
  await context.close();
});

test('should keep the buttons while the question is drawn again, and give way when both do not fit', async () => {
  const { page, context } = await open({ phone: true });
  await draw(page, permission('ls'));
  await page.waitForSelector('#cw-answers:not([hidden])');
  await page.evaluate((text) => new Promise((done) => {
    window.term.write('\x1b[2J\x1b[H', () => setTimeout(() => window.term.write(text, done), 200));
  }), permission('ls').join('\r\n'));
  await page.waitForTimeout(700);
  assert.equal(await page.locator('#cw-answers').isVisible(), true);
  // Pushed off by its own buttons: they go, and do not come and go for ever.
  await draw(page, ['nothing']);
  await page.waitForTimeout(600);
  await draw(page, permission('make'));
  await page.waitForSelector('#cw-answers:not([hidden])');
  await draw(page, ['half of it']);
  await page.waitForTimeout(600);
  await draw(page, permission('make'));
  assert.equal(await page.locator('#cw-answers').isVisible(), false);
  await context.close();
});

test('should leave numbered lists alone, and computers', async () => {
  const { page, context } = await open({ phone: true });
  for (const lines of [['❯ 1. first do this', '  2. then that', '', '● Sure.'], ['  1. One', '  2. Two', '  esc to cancel'],
    ['❯ 1. Yes', '  2. No', 'esc to cancel', 'and more text'],
    // An answer of one's own, being typed into the message box or here.
    ['    1. Tea', '  ❯ 2. cold lemonade', '', '  ↑/↓ to navigate · enter to submit · ctrl+g to edit in Vim · esc to cancel']]) {
    await draw(page, ['text', ...lines]);
    assert.equal(await page.locator('#cw-answers').isVisible(), false, lines[0]);
  }
  await context.close();
  const desktop = await open({});
  await draw(desktop.page, permission('ls'));
  assert.equal(await desktop.page.locator('#cw-answers').isVisible(), false);
  await desktop.context.close();
});
