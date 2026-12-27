import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { BASE_URL, STATUS_DIR, notice, openBrowser, openSessions, openTab, pageReady, typeLine, waitForScreen } from './helpers.mjs';

let browser;
before(async () => { browser = await openBrowser(); });
after(async () => { await browser.close(); });

// What the upload server says about the agents; places: id -> place (1 is the default).
function agentsAnswer(places, installed = ['claude', 'codex']) {
  const known = [['claude', 'Claude Code', '/usage'], ['codex', 'Codex CLI', '/status'], ['gemini', 'Gemini CLI', '/stats'],
    ['amp', 'Amp', null]];
  const agents = known.map(([id, name, usage]) => ({ id, name, maker: 'Maker', usage, install: 'npm install -g ' + id,
    installed: installed.includes(id), place: places[id] || 0 }));
  return { success: true, agents, isSetUp: Object.keys(places).length > 0 };
}

const json = (body) => ({ contentType: 'application/json', body: JSON.stringify(body) });

// A desktop page whose agent list and session list are the given ones; returns what it posted.
async function openWith({ agents, sessions = [{ name: '', attached: 1, activity: 1700000000, path: '/srv' }], path = '/' }) {
  const context = await browser.newContext({ viewport: { width: 1100, height: 700 } });
  const posted = [];
  await context.addInitScript(() => window.localStorage.setItem('claude-web-device-session', ''));
  await context.route('**/_paste/agents.json', (route) => route.fulfill(json(agents)));
  await context.route('**/_paste/sessions.json', (route) => route.fulfill(json({ success: true, sessions })));
  await context.route(/\/_paste\/(agents|sessions\/new)$/, (route) => {
    const body = route.request().postDataJSON();
    posted.push({ path: new URL(route.request().url()).pathname, body });
    const answer = body.chosen ? agentsAnswer(Object.fromEntries(body.chosen.map((id, index) => [id, index + 1]))) : { success: true };
    return route.fulfill(json(answer));
  });
  const page = await context.newPage();
  await page.goto(BASE_URL + path);
  await pageReady(page);
  return { page, context, posted };
}

test('should open the Agents tab by itself the first time, and save the agents chosen there', async () => {
  const { page, context, posted } = await openWith({ agents: agentsAnswer({}) });
  await page.waitForSelector('#cw-menu[open] #cw-agents');
  assert.equal(await page.getAttribute('#cw-tab-agents', 'aria-selected'), 'true');
  const used = () => page.$$eval('#cw-agents input[name=use]', (boxes) => boxes.filter((box) => box.checked).map((box) => box.value));
  assert.deepEqual(await used(), ['claude', 'codex'], 'the installed ones are offered');
  assert.equal(await page.isChecked('#cw-agents input[name=default][value=claude]'), true);
  assert.match(await page.textContent('#cw-agents li:has(input[value=gemini]) code'), /npm install -g gemini/);
  assert.equal(await page.isDisabled('#cw-agents input[name=default][value=gemini]'), true);
  // Claude Code taken out: Codex becomes the default.
  await page.uncheck('#cw-agents input[name=use][value=claude]');
  assert.equal(await page.isChecked('#cw-agents input[name=default][value=codex]'), true);
  await page.check('#cw-agents input[name=use][value=gemini]');
  await page.check('#cw-agents input[name=default][value=gemini]');
  await page.click('#cw-agents button[type=submit]');
  await page.waitForSelector('#cw-menu', { state: 'hidden' });
  assert.deepEqual(posted, [{ path: '/_paste/agents', body: { chosen: ['gemini', 'codex'] } }]);
  assert.match(await notice(page), /New sessions start Gemini CLI/);
  await context.close();
});

test('should not open the menu by itself once agents are chosen, nor save none', async () => {
  const { page, context, posted } = await openWith({ agents: agentsAnswer({ claude: 1 }) });
  await page.waitForTimeout(500);
  assert.equal(await page.evaluate(() => document.getElementById('cw-menu').open), false);
  await openTab(page, 'Agents');
  await page.uncheck('#cw-agents input[name=use][value=claude]');
  await page.click('#cw-agents button[type=submit]');
  assert.match(await notice(page), /at least one/);
  assert.deepEqual(posted, []);
  await context.close();
});

test('should start a new session with the agent chosen in the Sessions dialog, and name each session\'s agent', async () => {
  const sessions = [{ name: '', attached: 1, activity: 1700000000, path: '/srv', agent: 'codex' },
    { name: 'blog', attached: 0, activity: 1700000000, path: '/srv/blog', agent: null }];
  const { page, context, posted } = await openWith({ agents: agentsAnswer({ claude: 1, codex: 2 }), sessions });
  await openSessions(page);
  const details = await page.$$eval('#cw-sessions .cw-session-detail', (items) => items.map((item) => item.textContent));
  assert.match(details[0], /^Codex CLI, 1 tab attached/);
  assert.match(details[1], /^Claude Code, 0 tabs attached/, 'a session from before agents runs Claude Code');
  const options = await page.$$eval('#cw-sessions select option', (items) => items.map((item) => item.textContent));
  assert.deepEqual(options, ['Claude Code (default)', 'Codex CLI']);
  await page.fill('#cw-sessions input[name=name]', 'work');
  await page.selectOption('#cw-sessions select', 'codex');
  await Promise.all([page.waitForURL(BASE_URL + '/?arg=work'), page.click('#cw-sessions button[type=submit]')]);
  assert.deepEqual(posted, [{ path: '/_paste/sessions/new', body: { name: 'work', agent: 'codex' } }]);
  await context.close();
});

test('should leave the agent choice out with one agent, and start the default by opening', async () => {
  const { page, context, posted } = await openWith({ agents: agentsAnswer({ claude: 1 }) });
  await openSessions(page);
  assert.equal(await page.isVisible('#cw-sessions select'), false);
  await page.fill('#cw-sessions input[name=name]', 'notes');
  await Promise.all([page.waitForURL(BASE_URL + '/?arg=notes'), page.click('#cw-sessions button[type=submit]')]);
  assert.deepEqual(posted, []);
  await context.close();
});

test('should type the usage command of the session\'s agent from the meters\' dialog', async () => {
  writeFileSync(`${STATUS_DIR}/agents_m.json`, JSON.stringify({ updated: Math.floor(Date.now() / 1000), model: 'x',
    context: { percent: 20, size: 1 }, usage: { fiveHour: null, sevenDay: null } }));
  for (const [agent, typed] of [['codex', '/status'], ['amp', null]]) {
    const sessions = [{ name: 'agents_m', attached: 1, activity: 1700000000, path: '/srv', agent }];
    const { page, context } = await openWith({ agents: agentsAnswer({ claude: 1, codex: 2, amp: 3 }), sessions,
      path: '/?arg=agents_m' });
    await page.waitForSelector('#cw-meters:not([hidden])');
    await typeLine(page, 'cat', { returns: false });
    await page.waitForTimeout(300);
    await page.click('#cw-meters');
    await page.waitForSelector('#cw-usage[open]');
    const button = page.locator('#cw-usage .cw-usage-command');
    if (typed) {
      await button.click();
      await waitForScreen(page, new RegExp('^' + typed + '\\n' + typed + '$', 'm'));
    } else {
      await page.waitForTimeout(500);
      assert.equal(await button.isVisible(), false, 'Amp has no such command');
      await page.keyboard.press('Escape');
    }
    await page.keyboard.press('Control+C');
    await context.close();
  }
});
