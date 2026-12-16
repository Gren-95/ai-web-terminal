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
export async function openPage(browser, { phone = false, path = '/' } = {}) {
  const context = await browser.newContext(phone ? PHONE : DESKTOP);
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
      text += buffer.getLine(row).translateToString(true) + '\n';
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

export async function openMenu(page) {
  await page.click('button[aria-label="Open the menu"]');
  await page.waitForSelector('#cw-menu[open]');
}

// Opens the menu on one of its tabs: Settings, Sessions, Files, Copy or About.
export async function openTab(page, name) {
  await openMenu(page);
  await page.locator('#cw-menu [role=tab]', { hasText: name }).click();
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
