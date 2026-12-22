import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { STATUS_DIR, closeMenu, menuEntry, openBrowser, openMenu, openPage, pageReady, showKeys, typeLine, waitForScreen } from './helpers.mjs';

let browser;
before(async () => { browser = await openBrowser(); });
after(async () => { await browser.close(); });

const now = () => Math.floor(Date.now() / 1000);

// Saves what host/statusline.py would save for a session of the rig.
function saveStatus(session, { context, fiveHour, sevenDay, updated = now() }) {
  const window = (percent) => (percent === undefined ? null : { percent, resetsAt: now() + 3600 });
  writeFileSync(`${STATUS_DIR}/${session}.json`, JSON.stringify({
    updated, model: 'Opus', context: { percent: context ?? null, size: 200000 },
    usage: { fiveHour: window(fiveHour), sevenDay: window(sevenDay) }
  }));
}

const meters = (page) => page.evaluate(() => [...document.querySelectorAll('#cw-meters .cw-meter')]
  .filter((meter) => meter.checkVisibility())
  .map((meter) => ({
    label: meter.querySelector('.cw-meter-label').textContent,
    value: meter.querySelector('.cw-meter-value').textContent,
    now: meter.getAttribute('aria-valuenow'),
    level: meter.dataset.level,
    width: meter.querySelector('.cw-meter-fill').style.width,
    title: meter.title
  })));

// The page asks again when the tab becomes visible; that is quicker than waiting for the timer.
const askAgain = (page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

test('should show context and usage meters and follow new numbers', async () => {
  saveStatus('meters_a', { context: 41.6, fiveHour: 17.2, sevenDay: 5 });
  const { page, context } = await openPage(browser, { path: '/?arg=meters_a' });
  await page.waitForFunction(() => document.querySelector('#cw-meters .cw-meter-value')?.textContent === '42%');
  const first = await meters(page);
  assert.deepEqual(first.map((meter) => [meter.label, meter.value, meter.now, meter.level, meter.width]),
    [['Ctx', '42%', '42', 'ok', '41.6%'], ['5h', '17%', '17', 'ok', '17.2%']]);
  assert.match(first[0].title, /^Context window: 42% used \(Opus\)\. Updated just now\.$/);
  assert.match(first[1].title, /^5-hour limit: 17% used, resets .+\. 7-day limit: 5% used, resets .+\. Updated just now\.$/);

  saveStatus('meters_a', { context: 93, fiveHour: 75 });
  await askAgain(page);
  await page.waitForFunction(() => document.querySelector('#cw-meters .cw-meter-value')?.textContent === '93%');
  assert.deepEqual((await meters(page)).map((meter) => [meter.value, meter.level]), [['93%', 'danger'], ['75%', 'warn']]);
  await context.close();
});

test('should sit before the File button and stay inside the bar on a phone', async () => {
  saveStatus('meters_b', { context: 50, fiveHour: 20 });
  const { page, context } = await openPage(browser, { phone: true, path: '/?arg=meters_b' });
  await page.waitForFunction(() => document.querySelector('#cw-meters .cw-meter-value')?.textContent === '50%');
  const layout = await page.evaluate(() => {
    const box = (selector) => document.querySelector(selector).getBoundingClientRect();
    return { metersRight: box('#cw-meters').right, metersLeft: box('#cw-meters').left,
      fileLeft: box('#cw-bar button[aria-label^="Upload a file"]').left,
      fileRight: box('#cw-bar button[aria-label^="Upload a file"]').right,
      keysRight: box('#cw-bar button[aria-controls="cw-keys"]').right, width: window.innerWidth,
      rows: [...document.querySelectorAll('#cw-meters .cw-meter')].filter((m) => m.checkVisibility()).map((m) => Math.round(m.getBoundingClientRect().top)) };
  });
  // The keys have their own row on a phone, so the meters stay, between Keys and File.
  assert.ok(layout.metersLeft >= layout.keysRight && layout.metersRight <= layout.fileLeft, JSON.stringify(layout));
  assert.ok(layout.rows.length === 2 && layout.rows[1] > layout.rows[0], 'context and usage one above the other: ' + JSON.stringify(layout));
  assert.ok(layout.fileRight <= layout.width, JSON.stringify(layout));
  await showKeys(page);
  assert.equal(await page.locator('#cw-meters').isVisible(), true);
  await context.close();
});

test('should show the usage limit that is closer to full, and hide what has no number', async () => {
  saveStatus('meters_c', { sevenDay: 64 });
  const { page, context } = await openPage(browser, { path: '/?arg=meters_c' });
  await page.waitForFunction(() => document.querySelector('#cw-meters:not([hidden])'));
  assert.deepEqual((await meters(page)).map((meter) => [meter.label, meter.value]), [['7d', '64%']]);

  saveStatus('meters_c', { context: 20, fiveHour: 9, sevenDay: 87 });
  await askAgain(page);
  await page.waitForFunction(() => document.querySelectorAll('#cw-meters .cw-meter:not([hidden])').length === 2);
  const both = await meters(page);
  assert.deepEqual(both.map((meter) => [meter.label, meter.value, meter.level]), [['Ctx', '20%', 'ok'], ['7d', '87%', 'warn']]);
  assert.match(both[1].title, /^5-hour limit: 9% used.*7-day limit: 87% used/);

  saveStatus('meters_c', { context: 20, fiveHour: 50, sevenDay: 50 });
  await askAgain(page);
  await page.waitForFunction(() => document.querySelector('#cw-meters .cw-meter:last-child .cw-meter-label').textContent === '5h');
  await context.close();
});

test('should stay hidden without saved numbers, and dim old ones', async () => {
  const fresh = await openPage(browser, { path: '/?arg=meters_none' });
  await fresh.page.waitForResponse((response) => response.url().includes('/_paste/status.json')).catch(() => {});
  await askAgain(fresh.page);
  await fresh.page.waitForResponse((response) => response.url().includes('/_paste/status.json'));
  assert.equal(await fresh.page.locator('#cw-meters').isVisible(), false);
  await fresh.context.close();

  saveStatus('meters_old', { context: 30, updated: now() - 2 * 24 * 3600 });
  const old = await openPage(browser, { path: '/?arg=meters_old' });
  await old.page.waitForFunction(() => document.querySelector('#cw-meters.cw-meters-stale'));
  assert.match((await meters(old.page))[0].title, /Updated 48 h ago\.$/);
  await old.context.close();
});

test('should hide the meters with the menu switch and remember that', async () => {
  saveStatus('meters_d', { context: 10, fiveHour: 10 });
  const { page, context } = await openPage(browser, { path: '/?arg=meters_d' });
  await page.waitForFunction(() => document.querySelector('#cw-meters:not([hidden])'));
  await openMenu(page);
  assert.equal(await menuEntry(page, 'Context and usage').getAttribute('aria-checked'), 'true');
  await menuEntry(page, 'Context and usage').click();
  await closeMenu(page);
  assert.equal(await page.locator('#cw-meters').isVisible(), false);
  await page.reload();
  await pageReady(page);
  await askAgain(page);
  await page.waitForResponse((response) => response.url().includes('/_paste/status.json'));
  assert.equal(await page.locator('#cw-meters').isVisible(), false);
  await context.close();
});

test('should show a usage window whose reset time has passed as started again', async () => {
  writeFileSync(`${STATUS_DIR}/meters_reset.json`, JSON.stringify({
    updated: now() - 600, model: 'Opus', context: { percent: 20, size: 200000 },
    usage: { fiveHour: { percent: 88, resetsAt: now() - 60 }, sevenDay: { percent: 4, resetsAt: now() + 86400 } }
  }));
  const { page, context } = await openPage(browser, { path: '/?arg=meters_reset' });
  await page.waitForFunction(() => document.querySelectorAll('#cw-meters .cw-meter-value').length === 2
    && document.querySelector('#cw-meters .cw-meter:last-child .cw-meter-value')?.textContent !== '');
  const shown = await meters(page);
  const usage = shown.find((meter) => meter.label === '7d' || meter.label === '5h');
  assert.equal(usage.label, '7d', 'the reset 5-hour window is at 0%, so the 7-day one is closer to full');
  assert.equal(usage.value, '4%');
  assert.match(usage.title, /5-hour limit: 0% used, reset since/);
  await context.close();
});

test('should type /usage into the terminal when the meters are pressed', async () => {
  saveStatus('meters_g', { context: 30, fiveHour: 10 });
  for (const phone of [false, true]) {
    const { page, context } = await openPage(browser, { phone, path: '/?arg=meters_g' });
    await page.waitForFunction(() => document.querySelector('#cw-meters .cw-meter-value')?.textContent === '30%');
    const button = page.getByRole('button', { name: 'Context window used 30%, Usage limit used 10%' });
    assert.equal(await button.getAttribute('aria-describedby'), 'cw-meters-hint');
    // cat repeats each line it gets, so the line shows twice once the Enter has gone too.
    await typeLine(page, 'cat', { returns: false });
    await page.waitForTimeout(300);
    await button.click();
    await waitForScreen(page, /^\/usage\n\/usage$/m);
    await page.keyboard.press('Control+C');
    await context.close();
  }
});
