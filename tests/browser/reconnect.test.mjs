import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { after, before, test } from 'node:test';
import { openBrowser, openPage, screenText, typeLine } from './helpers.mjs';

let browser;
before(async () => { browser = await openBrowser(); });
after(async () => { await browser.close(); });

test('should reload by itself once the container is back, but not after a normal exit', async () => {
  const { page, context } = await openPage(browser);
  let loads = 0;
  page.on('load', () => { loads += 1; });
  execSync('docker stop -t 2 cwt-app');
  await page.waitForTimeout(4000);
  assert.equal(loads, 0);
  assert.match(await page.evaluate(() => document.querySelector('[role=status]')?.textContent || ''), /Connection lost/);
  // The reload comes after the next probe, at most one backoff step (15 s) later.
  const reloaded = page.waitForEvent('load', { timeout: 45000 });
  execSync('docker start cwt-app');
  await reloaded;
  await page.waitForFunction(() => window.term && document.querySelector('button[aria-label="Open the menu"]'));
  await page.waitForTimeout(700);
  assert.equal(loads, 1);
  await page.locator('.xterm-helper-textarea').focus();
  await typeLine(page, 'echo back-$((40+2))');
  assert.match(await screenText(page), /back-42/);
  await typeLine(page, 'exit');
  await page.waitForTimeout(3000);
  assert.equal(loads, 1);
  await context.close();
});
