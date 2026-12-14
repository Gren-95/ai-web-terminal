import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { FILES_DIR, notice, openBrowser, openPage, openTab } from './helpers.mjs';

let browser;
before(async () => { browser = await openBrowser(); });
after(async () => { await browser.close(); });

async function openFiles(page) {
  await openTab(page, 'Files');
  await page.waitForSelector('#cw-files li button');
}

const rows = (page) => page.evaluate(() => [...document.querySelectorAll('#cw-files li .cw-files-name')].map((e) => e.textContent));
const entry = (page, name) => page.locator('#cw-files li button', { hasText: name });

// Opens a folder (or goes up) and waits until the listing shows the new path.
async function enter(page, name) {
  const pathBefore = await page.locator('.cw-files-path').textContent();
  await entry(page, name).click();
  await page.waitForFunction((before) => document.querySelector('.cw-files-path').textContent !== before, pathBefore);
}

test('should walk folders, hide links that lead outside, and download a file', async () => {
  const { page, context } = await openPage(browser);
  await openFiles(page);
  assert.deepEqual(await rows(page), [FILES_DIR]);
  await enter(page, FILES_DIR);
  const top = await rows(page);
  assert.ok(top.includes('reports') && top.includes('notes.txt'));
  assert.ok(!top.includes('shadow-link'));
  await enter(page, 'reports');
  assert.deepEqual(await rows(page), ['Up one folder', '2026', 'summary.csv']);
  await enter(page, '2026');
  const [download] = await Promise.all([page.waitForEvent('download'), entry(page, 'backup.tar').click()]);
  assert.equal(download.suggestedFilename(), 'backup.tar');
  await enter(page, 'Up one folder');
  assert.match(await page.locator('.cw-files-path').textContent(), /reports$/);
  await context.close();
});

test('should refuse a typed path outside the download directories', async () => {
  const { page, context } = await openPage(browser);
  await openFiles(page);
  await page.fill('#cw-files input[name=path]', '/etc/passwd');
  await page.click('#cw-files button[type=submit]');
  await page.waitForFunction(() => document.querySelector('[role=status]'));
  assert.equal(await notice(page), 'No such file in a download directory.');
  await context.close();
});

test('should upload a picked file and type its path into the terminal', async () => {
  const { page, context } = await openPage(browser);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('#cw-bar button[aria-label^="Upload a file"]')]);
  await chooser.setFiles({ name: 'my notes (1).txt', mimeType: 'text/plain', buffer: Buffer.from('hello upload') });
  await page.waitForFunction(() => /File added/.test(document.querySelector('[role=status]')?.textContent || ''));
  const line = await page.evaluate(() => {
    const buffer = window.term.buffer.active;
    let text = '';
    for (let row = 0; row < buffer.length; row += 1) text += buffer.getLine(row).translateToString(true);
    return text;
  });
  assert.match(line, /paste-\d{8}-\d{6}-[0-9a-f]{8}-my_notes_1_\.txt/);
  await context.close();
});

test('should upload a pasted image', async () => {
  const { page, context } = await openPage(browser);
  await page.evaluate(() => {
    const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
    const data = new DataTransfer();
    data.items.add(new File([png], 'image.png', { type: 'image/png' }));
    document.querySelector('.xterm-helper-textarea').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await page.waitForFunction(() => /File added/.test(document.querySelector('[role=status]')?.textContent || ''));
  await context.close();
});

test('should offer Upload here only in upload folders and never replace a file', async () => {
  const { page, context } = await openPage(browser);
  await openFiles(page);
  await enter(page, FILES_DIR);
  assert.equal(await page.locator('#cw-files .cw-files-action', { hasText: 'Upload here' }).isVisible(), false);
  await enter(page, 'inbox');
  const uploadHere = page.locator('#cw-files .cw-files-action', { hasText: 'Upload here' });
  assert.equal(await uploadHere.isVisible(), true);
  const name = 'picked ' + Date.now() + '.txt';
  const cleaned = name.replace(' ', '_');
  for (const expected of [new RegExp('Uploaded'), /already there/]) {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), uploadHere.click()]);
    await chooser.setFiles({ name, mimeType: 'text/plain', buffer: Buffer.from('into folder') });
    await page.waitForFunction((source) => new RegExp(source).test(document.querySelector('[role=status]')?.textContent || ''), expected.source);
  }
  assert.ok((await rows(page)).includes(cleaned));
  await context.close();
});

test('should download the shown folder as a zip', async () => {
  const { page, context } = await openPage(browser);
  await openFiles(page);
  const zipButton = page.locator('#cw-files .cw-files-action', { hasText: 'Download folder as zip' });
  assert.equal(await zipButton.isVisible(), false);
  await enter(page, FILES_DIR);
  await enter(page, 'reports');
  const [download] = await Promise.all([page.waitForEvent('download'), zipButton.click()]);
  assert.equal(download.suggestedFilename(), 'reports.zip');
  await context.close();
});
