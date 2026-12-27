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
const labels = (page) => page.locator('#cw-answers button:not(.cw-answers-fold) > span:first-child').allTextContents();
const GUARD_MS = 550;

test('should show a permission question as buttons and answer it with its number', async () => {
  const { page, context, errors } = await open({ phone: true });
  assert.equal(await page.locator('#cw-answers').isVisible(), false);
  await draw(page, permission('rm -r /srv/build'));
  await page.waitForSelector('#cw-answers:not([hidden])');
  assert.equal(await page.locator('#cw-answers-question').textContent(), 'Do you want to proceed?');
  assert.equal(await page.locator('.cw-answers-title').textContent(), 'Bash command');
  assert.equal(await page.locator('#cw-answers pre').textContent(), 'rm -r /srv/build');
  assert.deepEqual(await labels(page), ['No', 'Yes', 'More choices']);
  await page.waitForTimeout(GUARD_MS);
  await page.tap('#cw-answers .cw-answers-more');
  assert.equal((await labels(page)).length, 4);
  await page.tap('.cw-answers-main .cw-answer:not(.cw-answer-yes)');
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

test('should keep the buttons while the question is drawn again, or its beginning goes off the screen', async () => {
  const { page, context } = await open({ phone: true });
  const rows = await page.evaluate(() => window.term.rows);
  await draw(page, permission('ls'));
  await page.waitForSelector('#cw-answers:not([hidden])');
  assert.equal(await page.evaluate(() => window.term.rows), rows, 'the terminal keeps its size');
  await page.evaluate((text) => new Promise((done) => {
    window.term.write('\x1b[2J\x1b[H', () => setTimeout(() => window.term.write(text, done), 200));
  }), permission('ls').join('\r\n'));
  await page.waitForTimeout(700);
  assert.equal(await page.locator('#cw-answers').isVisible(), true);
  await draw(page, permission('ls').slice(6));
  await page.waitForTimeout(500);
  assert.equal(await page.locator('#cw-answers pre').textContent(), 'ls', 'still says what it is about');
  await page.tap('#cw-answers .cw-answer-yes');
  assert.deepEqual(await sent(page), ['1']);
  await context.close();
});

// Taken from a terminal 48 columns wide, where rows break.
const NARROW = 48;
const narrow = (page, lines) => page.evaluate((columns) => window.term.resize(columns, 60), NARROW).then(() => draw(page, lines));
const LINE = '─'.repeat(NARROW);
const trust = (pointer) => [LINE, ' Trust this folder?', '', ' │ /srv/projects/one/with/a/rather/long/name/fr', ' │ esh', '',
  ' Files here can run code without asking.', ' Learn more', '', `${pointer === 0 ? ' ❯' : '  '} No, exit`, `${pointer === 1 ? ' ❯' : '  '} Yes, I trust this folder`, '',
  ' enter to confirm · esc to cancel'];
const plan = (pointer) => ['▔'.repeat(NARROW), '   Ready to code?', '', "   Here is Claude's plan:", '  ' + '╌'.repeat(44),
  '   Context: add a comment to README.txt.', '', '   Plan: insert the line as line 1.', '  ' + '╌'.repeat(44), '  ' + '─'.repeat(44),
  '   Would you like to proceed?', '', `   ${pointer === 1 ? '❯' : ' '} 1. Yes, and use auto mode`, '     2. Yes, manually approve edits',
  `   ${pointer === 3 ? '❯' : ' '} 3. Tell Claude what to change`, '        shift+tab to approve with this', '        feedback', '',
  '   ctrl+g to edit in Vim · …40424cf4.md · esc', '   to cancel'];

test('should put answers broken over rows together again', async () => {
  const { page, context } = await open({ phone: true });
  await narrow(page, [LINE, ' Bash command', ' Remove the file if present and echo', ' confirmation', '╌'.repeat(NARROW), ' rm -f /srv/projects/x/nothing_here.txt && echo', ' removed',
    '╌'.repeat(NARROW), ' Do you want to proceed?', ' ❯ 1. Yes', '   2. Yes, and always allow access to', '      /srv/projects/one/with/a/rather/long/name', '      from this project',
    '   3. Yes, and switch to auto mode · auto mode', '      handles these prompts for you', '   4. No', '', ' tab to amend · esc to cancel']);
  await page.tap('#cw-answers .cw-answers-more');
  assert.deepEqual(await labels(page), ['No', 'Yes', 'Fewer choices', 'Yes, and always allow access to /srv/projects/one/with/a/rather/long/name from this project', 'Yes, and switch to auto mode']);
  assert.equal(await page.locator('.cw-answer-about').textContent(), 'auto mode handles these prompts for you');
  assert.equal(await page.locator('#cw-answers p.cw-answers-detail').textContent(), 'Remove the file if present and echo confirmation');
  await context.close();
});

test('should show a plan with its answers, but not while one is written', async () => {
  const { page, context } = await open({ phone: true });
  await narrow(page, plan(1));
  assert.deepEqual(await labels(page), ['Yes, and use auto mode', 'Yes, manually approve edits', 'Tell Claude what to change']);
  assert.match(await page.locator('#cw-answers pre').textContent(), /^Context: add a comment to README\.txt\.\n+Plan: insert the line as line 1\.$/);
  await page.waitForTimeout(GUARD_MS);
  await page.tap('#cw-answers button:has-text("manually")');
  assert.deepEqual(await sent(page), ['2']);
  await draw(page, plan(3));
  await page.locator('#cw-answers').waitFor({ state: 'hidden' });
  await context.close();
});

test('should answer a question without numbers by moving to the answer first', async () => {
  const { page, context } = await open({ phone: true });
  await narrow(page, trust(0));
  assert.equal(await page.locator('#cw-answers-question').textContent(), 'Trust this folder?');
  assert.match(await page.locator('#cw-answers').textContent(), /\/srv\/projects\/one\/with\/a\/rather\/long\/name\/fresh/);
  assert.deepEqual(await labels(page), ['No, exit', 'Yes, I trust this folder']);
  await page.waitForTimeout(GUARD_MS);
  await page.tap('#cw-answers .cw-answer-yes');
  await page.waitForTimeout(300);
  assert.deepEqual(await sent(page), ['\x1b[B'], 'no Enter while the pointer is on No');
  await draw(page, trust(1));
  assert.deepEqual(await sent(page), ['\r']);
  await context.close();
});

test('should fold the question away and back', async () => {
  const { page, context } = await open({ phone: true });
  await draw(page, permission('ls'));
  await page.tap('.cw-answers-fold');
  assert.equal(await page.locator('#cw-answers .cw-answer').count(), 0);
  assert.equal(await page.locator('.cw-answers-title').textContent(), 'Do you want to proceed?');
  await page.tap('.cw-answers-fold');
  assert.equal(await page.locator('#cw-answers .cw-answer').count(), 2);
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
