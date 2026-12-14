import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { after, before, test } from 'node:test';
import { openBrowser, openPage, pageReady, screenText, typeLine } from './helpers.mjs';

let browser;
before(async () => { browser = await openBrowser(); });
after(async () => { await browser.close(); });

test('should reload by itself once the container is back, but not after a normal exit', async () => {
  const { page, context } = await openPage(browser);
  let loads = 0;
  page.on('load', () => { loads += 1; });
  execSync('docker stop -t 1 cwt-app');
  await page.waitForFunction(() => /Connection lost/.test(document.querySelector('[role=status]')?.textContent || ''));
  assert.equal(loads, 0);
  // The reload comes after the next probe, at most one backoff step (15 s) later.
  const reloaded = page.waitForEvent('load', { timeout: 45000 });
  execSync('docker start cwt-app');
  await reloaded;
  await pageReady(page);
  assert.equal(loads, 1);
  await page.locator('.xterm-helper-textarea').focus();
  await typeLine(page, 'echo back-$((40+2))');
  assert.match(await screenText(page), /back-42/);
  // A normal end of the command: ttyd offers to reconnect, and the page stays as it is.
  await typeLine(page, 'exit', { returns: false });
  await page.waitForFunction(() => [...document.querySelectorAll('.xterm div')].some((element) => /Reconnect/.test(element.textContent)));
  assert.equal(loads, 1);
  await context.close();
});
