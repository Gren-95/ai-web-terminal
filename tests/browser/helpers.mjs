// Shared setup for the browser tests. BASE_URL is the page under test; with CDP_URL the
// tests drive an already running browser instead of starting one.
import { readFileSync } from 'node:fs';
import { chromium, devices } from 'playwright-core';

export const BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:18080';
export const FILES_DIR = readFileSync(new URL('./.state-dir', import.meta.url), 'utf8').trim() + '/files';

const DESKTOP = { viewport: { width: 1100, height: 600 } };
const PHONE = { ...devices['Pixel 7'] };

export async function openBrowser() {
  if (process.env.CDP_URL) {
    return chromium.connectOverCDP(process.env.CDP_URL);
  }
  return chromium.launch();
}

// Opens the terminal page and waits until ttyd and the page scripts are ready.
export async function openPage(browser, { phone = false, path = '/' } = {}) {
  const context = await browser.newContext(phone ? PHONE : DESKTOP);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(BASE_URL + path);
  await page.waitForFunction(() => window.term && document.querySelector('button[aria-label="Open the menu"]'));
  await page.waitForTimeout(700);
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

export async function typeLine(page, text) {
  await page.keyboard.type(text + '\n');
  await page.waitForTimeout(500);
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
    await page.waitForTimeout(400);
  }
}

export function menuEntry(page, text) {
  return page.locator('#cw-menu .cw-menu-item', { hasText: text });
}

export async function notice(page) {
  return page.evaluate(() => document.querySelector('[role=status]')?.textContent || '');
}
