import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openBrowser, openPage, typeLine } from './helpers.mjs';

let browser;
before(async () => { browser = await openBrowser(); });
after(async () => { await browser.close(); });

// The rig's page is not a secure one, so the browser gives it no clipboard: a stand-in keeps
// what is written, as the real one would on the HTTPS page.
async function clipboardPage() {
  const opened = await openPage(browser);
  await opened.page.evaluate(() => {
    let kept = '';
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: (text) => { kept = text; return Promise.resolve(); },
      readText: () => Promise.resolve(kept),
    } });
  });
  return opened;
}

const clipboard = (page) => page.evaluate(() => navigator.clipboard.readText());

test('should copy what tmux copies (OSC 52) to the clipboard, without the menu', async () => {
  const { page, context } = await clipboardPage();
  await page.evaluate(() => navigator.clipboard.writeText('before'));
  // What tmux sends when a drag or double-click copies in its copy mode.
  await typeLine(page, "printf '\\033]52;c;%s\\007' $(printf 'copied from tmux' | base64)");
  await page.waitForFunction(() => navigator.clipboard.readText().then((t) => t === 'copied from tmux'));
  assert.equal(await clipboard(page), 'copied from tmux');
  assert.match(await page.locator('[role=status]').innerText(), /Copied/);
  await context.close();
});

test('should not answer a program that asks for the clipboard', async () => {
  const { page, context } = await clipboardPage();
  await page.evaluate(() => navigator.clipboard.writeText('secret'));
  await typeLine(page, "printf '\\033]52;c;?\\007'; echo asked");
  await page.waitForFunction(() => window.term.buffer.active.getLine(window.term.buffer.active.baseY + window.term.buffer.active.cursorY - 1).translateToString(true).includes('asked'));
  assert.equal(await clipboard(page), 'secret');
  await context.close();
});

test('should copy a selection of the terminal when the mouse button is let go', async () => {
  const { page, context } = await clipboardPage();
  await typeLine(page, 'echo select-me-please');
  await page.evaluate(() => {
    const buffer = window.term.buffer.active;
    for (let row = buffer.length - 1; row >= 0; row--) {
      const text = buffer.getLine(row).translateToString(true);
      if (text === 'select-me-please') {
        window.term.select(0, row, text.length);
        break;
      }
    }
    window.term.element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  });
  await page.waitForFunction(() => navigator.clipboard.readText().then((t) => t === 'select-me-please'));
  assert.equal(await clipboard(page), 'select-me-please');
  await context.close();
});
