import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openBrowser, openPage, screenText, waitForScreen } from './helpers.mjs';

let browser;
before(async () => { browser = await openBrowser(); });
after(async () => { await browser.close(); });

async function write(page, text) {
  await page.click('button.cw-write');
  await page.waitForSelector('#cw-compose[open]');
  await page.fill('#cw-compose-text', text);
}

test('should show "Write a message" and the key buttons on a phone, not on a desktop', async () => {
  const phone = await openPage(browser, { phone: true });
  assert.ok(await phone.page.locator('button.cw-write').isVisible());
  assert.ok(await phone.page.locator('#cw-keys .cw-key[data-key="Escape"]').isVisible(), 'keys shown at first on a phone');
  const order = await phone.page.evaluate(() => [...document.querySelectorAll('#cw-keys .cw-key')]
    .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left).slice(0, 5).map((b) => b.dataset.key));
  assert.deepEqual(order, ['Escape', 'Shift Tab', 'Up', 'Down', 'Enter']);
  await phone.context.close();
  const desk = await openPage(browser);
  assert.equal(await desk.page.locator('button.cw-write').isVisible(), false);
  await desk.context.close();
});

test('should send a written message and press Enter, then offer it again under Recent', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  await write(page, 'echo written-$((6*7))');
  assert.match(await page.locator('.cw-compose-context').innerText(), /server:~#/, 'the screen is shown above the box');
  await page.click('#cw-compose .cw-primary');
  await waitForScreen(page, /written-42/);
  assert.equal(await page.locator('#cw-compose[open]').count(), 0);
  await page.click('button.cw-write');
  await page.click('#cw-compose button[aria-expanded]');
  await page.locator('.cw-compose-chip', { hasText: 'echo written' }).click();
  assert.equal(await page.inputValue('#cw-compose-text'), 'echo written-$((6*7))');
  await context.close();
});

test('should insert without Enter, and keep an unsent message when closed', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  await write(page, 'echo half-typed');
  await page.click('.cw-compose-close');
  await page.click('button.cw-write');
  assert.equal(await page.inputValue('#cw-compose-text'), 'echo half-typed', 'the draft is kept');
  await page.locator('#cw-compose button', { hasText: 'Insert' }).click();
  await page.waitForFunction(() => {
    const buffer = window.term.buffer.active;
    return buffer.getLine(buffer.baseY + buffer.cursorY).translateToString(true).includes('echo half-typed');
  });
  assert.doesNotMatch(await screenText(page), /^half-typed$/m, 'not run');
  await context.close();
});

test('should send with Ctrl+Enter from the box', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  await write(page, 'echo by-shortcut');
  await page.press('#cw-compose-text', 'Control+Enter');
  await waitForScreen(page, /^by-shortcut$/m);
  await context.close();
});
