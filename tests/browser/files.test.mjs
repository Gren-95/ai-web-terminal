import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { FILES_DIR, notice, openBrowser, openPage, openTab, waitForScreen } from './helpers.mjs';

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
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#cw-files button[aria-label="Download backup.tar"]')]);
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
  // The path is typed after the notice; wait until all of it is on the screen, not only its start.
  await waitForScreen(page, /paste-\d{8}-\d{6}-[0-9a-f]{8}-my_notes_1_\.txt/);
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

// A picture of one colour as a file, made by the browser.
const pictureBytes = (page, width, height, colour, type) => page.evaluate(async (want) => {
  const canvas = document.createElement('canvas');
  canvas.width = want.width;
  canvas.height = want.height;
  const context = canvas.getContext('2d');
  context.fillStyle = want.colour;
  context.fillRect(0, 0, want.width, want.height);
  return canvas.toDataURL(want.type).split(',')[1];
}, { width, height, colour, type }).then((text) => Buffer.from(text, 'base64'));

const shownPicture = (page) => page.evaluate(() => {
  const canvas = document.querySelector('#cw-viewer canvas');
  return { size: canvas.width + 'x' + canvas.height, position: document.querySelector('.cw-viewer-position').textContent,
    colour: canvas.width ? Array.from(canvas.getContext('2d').getImageData(1, 1, 1, 1).data).slice(0, 3).join() : '' };
});

test('should show pictures at full size and swipe through those of the folder', async () => {
  const { page, context, errors } = await openPage(browser, { phone: true });
  const folder = `${FILES_DIR}/album`;
  mkdirSync(folder, { recursive: true });
  writeFileSync(folder + '/1.png', await pictureBytes(page, 3000, 200, '#ff0000', 'image/png'));
  writeFileSync(folder + '/2.txt', 'between');
  writeFileSync(folder + '/3.png', await pictureBytes(page, 300, 200, '#0000ff', 'image/png'));
  await openFiles(page);
  await enter(page, FILES_DIR);
  await enter(page, 'album');
  await entry(page, '1.png').click();
  await page.waitForSelector('#cw-viewer[open]');
  assert.deepEqual(await shownPicture(page), { size: '3000x200', position: '1 / 2', colour: '255,0,0' });
  const session = await context.newCDPSession(page);
  const swipe = async (from, to) => {
    const touch = (type, x) => session.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y: 420 }] });
    await touch('touchStart', from);
    await touch('touchMove', (from + to) / 2);
    await touch('touchMove', to);
    await touch('touchEnd');
  };
  await swipe(300, 270);
  assert.equal((await shownPicture(page)).position, '1 / 2', 'too short');
  await swipe(300, 100);
  await page.waitForFunction(() => document.querySelector('#cw-viewer canvas').width === 300);
  assert.deepEqual(await shownPicture(page), { size: '300x200', position: '2 / 2', colour: '0,0,255' });
  await swipe(300, 100);
  assert.equal((await shownPicture(page)).position, '2 / 2', 'the last one');
  await swipe(100, 300);
  await page.waitForFunction(() => document.querySelector('#cw-viewer canvas').width === 3000);
  await page.evaluate(() => { navigator.canShare = () => true; navigator.share = async (what) => { window.shared = what.files[0].name; }; });
  // A swipe the browser takes for a scroll swallows about every second tap that follows.
  assert.equal(await page.evaluate(() => document.querySelector('#cw-viewer canvas')
    .dispatchEvent(new Event('touchmove', { bubbles: true, cancelable: true }))), false, 'swipes are the viewer\'s own');
  await page.tap('#cw-viewer button[aria-label="Share or save"]');
  await page.waitForFunction(() => window.shared);
  assert.equal(await page.evaluate(() => window.shared), '1.png', 'the file itself');
  assert.deepEqual(errors, []);
  await context.close();
});

test('should play sound, show text, and offer a download for the rest', async () => {
  const { page, context, errors } = await openPage(browser);
  const folder = `${FILES_DIR}/mixed`;
  mkdirSync(folder, { recursive: true });
  const samples = 8000;
  const wav = Buffer.alloc(44 + samples);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + samples, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(8000, 28);
  wav.writeUInt16LE(1, 32); wav.writeUInt16LE(8, 34); wav.write('data', 36); wav.writeUInt32LE(samples, 40);
  writeFileSync(folder + '/tone.wav', wav);
  writeFileSync(folder + '/page.html', '<script>window.bad = 1</script>');
  writeFileSync(folder + '/blob.bin', Buffer.from([0, 1, 2]));
  writeFileSync(folder + '/broken.png', 'not a picture');
  writeFileSync(folder + '/paper.pdf', '%PDF-1.4');
  await openFiles(page);
  await enter(page, FILES_DIR);
  await enter(page, 'mixed');
  const look = async (name) => {
    await entry(page, name).click();
    await page.waitForFunction((title) => document.querySelector('#cw-file[open] h2')?.textContent === title, name);
  };
  const shut = () => page.click('#cw-file .cw-modal-close');
  await look('tone.wav');
  await page.waitForFunction(() => document.querySelector('#cw-file audio').duration === 1);
  await shut();
  // The browser tells the page a moment after the dialog has gone.
  await page.locator('#cw-file audio').waitFor({ state: 'detached' });
  await look('page.html');
  assert.equal(await page.locator('#cw-file pre').textContent(), '<script>window.bad = 1</script>');
  assert.equal(await page.evaluate(() => window.bad), undefined);
  await shut();
  await look('paper.pdf');
  assert.match(await page.locator('#cw-file .cw-link-open').getAttribute('href'), /_paste\/view\?path=.*paper\.pdf$/);
  await shut();
  await look('broken.png');
  await shut();
  await look('blob.bin');
  assert.equal(await page.locator('#cw-file .cw-link-open').isVisible(), false);
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#cw-file button:has-text("Download")')]);
  assert.equal(download.suggestedFilename(), 'blob.bin');
  assert.deepEqual(errors, []);
  await context.close();
});

const attach = async (page, files, selector = 'button.cw-attach') => {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click(selector)]);
  await chooser.setFiles(files);
};
const textFile = (name) => ({ name, mimeType: 'text/plain', buffer: Buffer.from('x') });

test('should colour code by the name of the file, and let nothing but colours in', async () => {
  const { page, context, errors } = await openPage(browser, { phone: true });
  const fetched = [];
  page.on('request', (request) => { if (/highlight\.js/.test(request.url())) { fetched.push(request.url()); } });
  assert.equal(await page.evaluate(() => typeof window.hljs), 'undefined', 'not before it is needed');
  const folder = `${FILES_DIR}/code`;
  mkdirSync(folder, { recursive: true });
  const show = async (name, text) => {
    writeFileSync(`${folder}/${name}`, text);
    await page.evaluate((path) => window.claudeWeb.openFile(path), `${folder}/${name}`);
    await page.waitForFunction((title) => document.querySelector('#cw-file[open] h2')?.textContent === title, name);
    await page.waitForTimeout(300);
    const pre = page.locator('#cw-file pre');
    assert.equal(await pre.textContent(), text, name);
    return pre.evaluate((element) => ({ language: element.dataset.language, spans: element.querySelectorAll('span').length }));
  };
  for (const [name, text, language] of [
    ['a.py', 'def f(x):\n    return "é" + str(1)  # note\n', 'py'],
    ['b.yaml', 'key: value\nlist:\n  - 1\n', 'yaml'],
    ['Dockerfile', 'FROM alpine\nRUN true\n', 'dockerfile'],
    ['app.service', '[Unit]\nAfter=network.target\n', 'ini'],
    ['run', '#!/bin/sh\nif true; then echo "hi"; fi\n', 'bash'],
  ]) {
    const shown = await show(name, text);
    assert.equal(shown.language, language, name);
    assert.ok(shown.spans > 0, name);
  }
  await show('evil.html', '<img src=x onerror="window.bad = 1"><script>window.bad = 1</script>');
  assert.equal(await page.locator('#cw-file pre :not(span)').count(), 0);
  assert.equal(await page.evaluate(() => window.bad), undefined);
  assert.equal((await show('notes.txt', 'if this then that')).spans, 0);
  assert.equal((await show('big.js', 'var a = 1;\n'.repeat(20000))).spans, 0, 'too long');
  // Were highlight.js ever to let markup through, the text stays plain.
  await page.evaluate(() => { window.hljs.highlight = () => ({ value: '<img src=x>var a' }); });
  assert.equal((await show('c.js', 'var a')).spans, 0);
  assert.equal(await page.locator('#cw-file pre img').count(), 0);
  assert.equal(fetched.length, 1);
  assert.match(fetched[0], /\?v=/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('should keep attached files at the message box on a phone and send them with the message', async () => {
  const { page, context, errors } = await openPage(browser, { phone: true });
  await page.evaluate(() => {
    window.sent = [];
    window.term.onData((data) => { if (!/^\x1b\[\d+;\d+R$/.test(data)) { window.sent.push(data); } });
    document.activeElement.blur();
  });
  await attach(page, [textFile('one.txt'), textFile('two.txt'), textFile('three.txt')]);
  await page.waitForFunction(() => document.querySelectorAll('#cw-attachments .is-done').length === 3);
  assert.deepEqual(await page.evaluate(() => window.sent), [], 'nothing typed yet');
  assert.notEqual(await page.evaluate(() => document.activeElement.className), 'xterm-helper-textarea', 'no keyboard');
  await page.tap('#cw-attachments button[aria-label="Remove two.txt"]');
  await page.fill('#cw-compose-text', 'look');
  await page.tap('#cw-compose button[aria-label="Send"]');
  await page.waitForFunction(() => window.sent.includes('\r'));
  const sent = await page.evaluate(() => window.sent);
  assert.match(sent[0], /-one\.txt/);
  assert.match(sent[1], /-three\.txt/);
  assert.deepEqual(sent.slice(2), ['look', '\r']);
  assert.equal(await page.locator('#cw-attachments .cw-upload').count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('should show the progress of an upload, hold back the message, and cancel it', async () => {
  const { page, context } = await openPage(browser, { phone: true });
  await page.route('**/_paste/upload', () => {}); // never answers
  await attach(page, [textFile('slow.txt')]);
  const chip = page.locator('#cw-attachments .cw-upload');
  assert.match(await chip.locator('[role=progressbar]').textContent(), /^\d+%$/);
  await page.fill('#cw-compose-text', 'wait');
  await page.tap('#cw-compose button[aria-label="Send"]');
  await page.waitForFunction(() => /Still uploading/.test(document.querySelector('[role=status]')?.textContent || ''));
  assert.equal(await page.inputValue('#cw-compose-text'), 'wait');
  const [failed] = await Promise.all([page.waitForEvent('requestfailed'), page.tap('#cw-attachments button[aria-label="Remove slow.txt"]')]);
  assert.match(failed.url(), /upload$/);
  assert.equal(await chip.count(), 0);
  await context.close();
});

test('should type the paths of several files in order on a computer', async () => {
  const { page, context } = await openPage(browser);
  await page.evaluate(() => { window.sent = ''; window.term.onData((data) => { window.sent += data; }); });
  await attach(page, ['a', 'b', 'c', 'd', 'e'].map((name) => textFile(name + '.txt')), '#cw-bar button[aria-label^="Upload a file"]');
  await page.waitForFunction(() => /-e\.txt/.test(window.sent));
  assert.deepEqual((await page.evaluate(() => window.sent)).match(/-[a-e]\.txt/g), ['-a.txt', '-b.txt', '-c.txt', '-d.txt', '-e.txt']);
  await page.waitForFunction(() => !document.querySelector('.cw-upload'));
  await context.close();
});

test('should shrink a big photo on a phone, and leave small ones and a computer\'s alone', async () => {
  for (const [phone, width, expected] of [[true, 4000, 2576], [true, 800, 800], [false, 4000, 4000]]) {
    const { page, context } = await openPage(browser, { phone });
    const buffer = await pictureBytes(page, width, width / 2, '#00aa00', 'image/jpeg');
    const [response] = await Promise.all([page.waitForResponse('**/_paste/upload'),
      attach(page, [{ name: 'photo.jpg', mimeType: 'image/jpeg', buffer }])]);
    const { path } = await response.json();
    assert.match(path, /photo\.jpg$/);
    const got = await page.evaluate(async (of) => {
      const bitmap = await createImageBitmap(await (await fetch('/_paste/view?path=' + encodeURIComponent(of))).blob());
      return [bitmap.width, bitmap.height];
    }, path);
    assert.deepEqual(got, [expected, expected / 2], JSON.stringify({ phone, width }));
    await context.close();
  }
});
