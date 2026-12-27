// Shared setup for the browser tests. BASE_URL is the page under test; with CDP_URL the
// tests drive an already running browser instead of starting one.
import { readFileSync } from 'node:fs';
import { chromium, devices } from 'playwright-core';

export const BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:18080';
const STATE_DIR = readFileSync(new URL('./.state-dir', import.meta.url), 'utf8').trim();
export const FILES_DIR = STATE_DIR + '/files';
export const STATUS_DIR = STATE_DIR + '/status';

const DESKTOP = { viewport: { width: 1100, height: 600 } };
const PHONE = { ...devices['Pixel 7'] };

export async function openBrowser() {
  if (process.env.CDP_URL) {
    return chromium.connectOverCDP(process.env.CDP_URL);
  }
  // BROWSER_CHANNEL=chrome uses an installed Google Chrome instead of a downloaded build.
  return chromium.launch(process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {});
}

const PROMPT = 'server:~#';

// Resolves once the page is usable: every page script has run and set itself up on the
// terminal, the settings are fetched, and the shell has printed its prompt. Use after
// every load or reload.
export async function pageReady(page) {
  await page.waitForFunction((prompt) => {
    if (document.readyState !== 'complete' || !window.claudeWeb || !window.claudeWeb.isTerminalReady) {
      return false;
    }
    const buffer = window.term.buffer.active;
    return buffer.getLine(buffer.baseY + buffer.cursorY).translateToString(true).trimEnd() === prompt;
  }, PROMPT);
  await page.evaluate(() => window.claudeWeb.config);
}

// Opens the terminal page and waits until ttyd and the page scripts are ready.
// A page of a device that already keeps to the default session (device-session.js), unless
// fresh: the rig's session list says another device uses the default one, which would send a
// new device to a session of its own.
export async function openPage(browser, { phone = false, path = '/', fresh = false } = {}) {
  const context = await browser.newContext(phone ? PHONE : DESKTOP);
  if (!fresh) {
    await context.addInitScript(() => {
      if (window.localStorage.getItem('claude-web-device-session') === null) {
        window.localStorage.setItem('claude-web-device-session', '');
      }
    });
  }
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(BASE_URL + path);
  await pageReady(page);
  await page.locator('.xterm-helper-textarea').focus();
  return { page, context, errors };
}

export async function screenText(page) {
  return page.evaluate(() => {
    const buffer = window.term.buffer.active;
    const lines = [];
    for (let row = 0; row < buffer.length; row += 1) {
      lines.push(buffer.getLine(row).translateToString(true));
    }
    return lines.join('\n');
  });
}

// Waits until the terminal shows text matching the pattern.
export async function waitForScreen(page, pattern) {
  await page.waitForFunction(({ source, flags }) => {
    const buffer = window.term.buffer.active;
    let text = '';
    for (let row = 0; row < buffer.length; row += 1) {
      // A row the terminal wrapped continues the one before, so a long line is matched whole.
      const line = buffer.getLine(row);
      text += (row > 0 && !line.isWrapped ? '\n' : '') + line.translateToString(true);
    }
    return new RegExp(source, flags).test(text);
  }, { source: pattern.source, flags: pattern.flags });
}

// Types a command and waits until the shell prompt is back. For a command that keeps
// running (cat -v, exit) pass returns: false; follow it with waitForScreen.
export async function typeLine(page, text, { returns = true } = {}) {
  const linesBefore = await page.evaluate(() => {
    const buffer = window.term.buffer.active;
    return buffer.baseY + buffer.cursorY;
  });
  await page.keyboard.type(text + '\n');
  if (!returns) {
    return;
  }
  await page.waitForFunction(({ prompt, before }) => {
    const buffer = window.term.buffer.active;
    const line = buffer.baseY + buffer.cursorY;
    return line > before && buffer.getLine(line).translateToString(true).trimEnd() === prompt;
  }, { prompt: PROMPT, before: linesBefore });
}

// The Menu button opens and closes the panel: pressed only when it is closed.
export async function openMenu(page) {
  if (!(await page.evaluate(() => document.getElementById('cw-menu')?.open))) {
    await page.click('button[aria-label="Open the menu"]');
  }
  await page.waitForSelector('#cw-menu[open]');
  // Once it has slid into place.
  await page.waitForFunction(() => document.getElementById('cw-menu').getAnimations().length === 0);
}

// Opens the menu on one of its tabs: Settings, Devices, Files (with Copy text) or About.
// In CI, with every file's browser starting at once right after the rig, the menu has been seen
// to open and then be gone before the tab could be pressed (the page reloading itself while the
// upload endpoint was still starting is the likeliest cause, not confirmed). So it is opened
// again, up to three times, before the test fails.
export async function openTab(page, name) {
  const tab = page.locator('#cw-menu[open] [role=tab]', { hasText: name });
  for (let attempt = 1; ; attempt++) {
    await openMenu(page);
    try {
      await tab.click({ timeout: 5000 });
      return;
    } catch (error) {
      if (attempt === 3) {
        throw error;
      }
      await pageReady(page);
    }
  }
}

// Opens the dialog of the Sessions button and waits for its list.
export async function openSessions(page) {
  await page.click('#cw-bar button[aria-label="Switch to another session"]');
  await page.waitForSelector('#cw-sessions-dialog[open] #cw-sessions li a');
}

export async function closeMenu(page) {
  await page.click('.cw-menu-close');
}

// Expands the key buttons with the Keys button, unless they are already shown.
export async function showKeys(page) {
  const toggle = page.locator('#cw-bar button[aria-controls="cw-keys"]');
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') {
    await toggle.click();
    await page.locator('#cw-bar button[aria-label="Escape"]').waitFor({ state: 'visible' });
    // The opening movement takes 250 ms; positions are stable after it.
    await page.waitForFunction(() => getComputedStyle(document.getElementById('cw-keys')).opacity === '1');
  }
}

export function menuEntry(page, text) {
  return page.locator('#cw-menu .cw-menu-item', { hasText: text });
}

export async function notice(page) {
  return page.evaluate(() => document.querySelector('[role=status]')?.textContent || '');
}
