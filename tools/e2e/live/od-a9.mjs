// OD-A9 "Live mode on tablet and phone": the live proof (docs/handoff/real-app.md). Starts
// `npm run app` itself on free ports with a temporary data folder and the mock claude CLI first on
// PATH, then drives the real flow at 820x1180 and 390x844 in a headless browser: create a project
// from Projects home, the run draws a frame, open it, send a change from the chat, accept it in
// Review, hand off and download. On every screen: no sideways scroll, every visible control at least
// 44 x 44, text fields at 16 px, no two controls over each other. 0 page errors, 0 console errors.
// Run with: node tools/e2e/live/od-a9.mjs   (needs: npx playwright install chromium; no real agent)
import { execFileSync, spawn } from 'node:child_process';
import { createWriteStream, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { engineWatch } from './engine-watch.mjs';

const answers = engineWatch('OD-A9');
const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const { chromium } = createRequire(join(ROOT, 'package.json'))('@playwright/test');
const OUT = join(ROOT, 'tools/e2e/out');
const MOCKS = join(ROOT, 'tools/e2e/live/mock');
const PORTS = { web: Number(process.env.OD_A9_WEB_PORT || 5251), api: Number(process.env.OD_A9_API_PORT || 9251), od: Number(process.env.OD_A9_OD_PORT || 9252) };
const WEB = 'http://127.0.0.1:' + PORTS.web;
const READY_MS = 20 * 60 * 1000; // the first run installs and builds the engine and the Rust server
const VIEWPORTS = [
  { tier: 'tablet', width: 820, height: 1180 },
  { tier: 'phone', width: 390, height: 844 },
];

const pass = (s) => console.log('PASS  ' + s);
function check(ok, what) {
  if (!ok) throw new Error(what);
  pass(what);
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(what, ok, ms = 60_000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      last = await ok();
      if (last) return pass(what);
    } catch (error) {
      last = error.message;
    }
    await sleep(200);
  }
  throw new Error('timed out: ' + what + ' (last: ' + JSON.stringify(last) + ')');
}
const listening = (port) =>
  new Promise((resolve) => {
    const s = connect({ port, host: '127.0.0.1' });
    s.once('connect', () => (s.destroy(), resolve(true)));
    s.once('error', () => resolve(false));
  });
const processes = () =>
  execFileSync('ps', ['-A', '-o', 'pid=,ppid=,command='], { encoding: 'utf8', maxBuffer: 1 << 24 })
    .split('\n')
    .map((l) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l))
    .filter(Boolean)
    .map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), command: m[3] }));
function descendants(root) {
  const all = processes();
  const found = [];
  const add = (pid) => {
    for (const p of all.filter((x) => x.ppid === pid)) {
      found.push(p);
      add(p.pid);
    }
  };
  add(root);
  return found;
}

for (const [name, port] of Object.entries(PORTS)) {
  if (await listening(port)) {
    console.error('FAIL  port ' + port + ' (' + name + ') is in use; stop what is on it or set OD_A9_' + name.toUpperCase() + '_PORT');
    process.exit(1);
  }
}

mkdirSync(OUT, { recursive: true });
// Only this run's pictures.
for (const f of readdirSync(OUT)) if (/^od-a9-.*\.png$/.test(f)) rmSync(join(OUT, f));
const data = mkdtempSync(join(tmpdir(), 'spekin-od-a9-'));
const logFile = join(OUT, 'od-a9-app.log');
const log = createWriteStream(logFile);
const env = {
  ...process.env,
  PATH: MOCKS + delimiter + process.env.PATH,
  SPEKIN_DATA: data,
  SPK_WEB_PORT: String(PORTS.web),
  SPK_API_PORT: String(PORTS.api),
  SPEKIN_OD_PORT: String(PORTS.od),
  SPEKIN_CLOUD: 'off',
};
delete env.DATABASE_URL;
delete env.CLAUDE_BIN;
let output = '';
let running = null;

async function startApp() {
  const started = Date.now();
  const child = spawn('npm', ['run', 'app'], { cwd: ROOT, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (chunk) => {
      output += chunk;
      log.write(chunk);
    });
  }
  const app = { child, ended: null, tree: [] };
  app.exited = new Promise((resolve) => child.on('exit', (code, signal) => ((app.ended = { code, signal }), resolve())));
  running = app;
  while (!output.includes('Spekin is running in live mode')) {
    if (app.ended) throw new Error('npm run app ended before it was ready');
    if (Date.now() - started > READY_MS) throw new Error('npm run app was not ready in time');
    await sleep(250);
  }
  pass('npm run app is ready after ' + Math.round((Date.now() - started) / 1000) + ' s');
}

/** Ctrl+C, then no process of its tree and no listener may be left. */
async function stopApp() {
  const app = running;
  if (!app) return;
  running = null;
  if (!app.ended) {
    app.tree = descendants(app.child.pid);
    process.kill(-app.child.pid, 'SIGINT');
  }
  await Promise.race([app.exited, sleep(30_000)]);
  await sleep(500);
  const alive = new Set(processes().map((p) => p.pid));
  const left = app.tree.filter((p) => alive.has(p.pid));
  const open = [];
  for (const port of Object.values(PORTS)) if (await listening(port)) open.push(port);
  for (const p of left) {
    console.error('left over: ' + p.pid + ' ' + p.command);
    try {
      process.kill(p.pid, 'SIGKILL');
    } catch {
      // gone meanwhile
    }
  }
  check(left.length === 0 && open.length === 0, 'Ctrl+C leaves no process of the ' + app.tree.length + ' and ports ' + Object.values(PORTS).join(', ') + ' are free');
}

const api = async (path) => {
  const res = await fetch(WEB + path, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(path + ' answered ' + res.status);
  return res.json();
};

/** What is wrong with the layout that shows: sideways scroll, small or overlapping controls, small text fields. */
const layoutProblems = () => {
  const inner = window.innerWidth;
  // A modal sheet is on top: only its controls can be reached.
  const root = document.querySelector('[aria-modal="true"]') ?? document;
  const controls = [...root.querySelectorAll('button, a[href], select, input:not([type="hidden"]):not([type="file"]), textarea, [role="tab"], [role="button"], summary')];
  const name = (el) => el.tagName.toLowerCase() + ' "' + (el.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') || el.className).trim().slice(0, 40) + '"';
  /** The part of an element that is on the screen, after every box that clips it. */
  const seen = (el) => {
    if (!el.checkVisibility({ checkVisibilityCSS: true })) return null;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    let box = { l: Math.max(r.left, 0), t: Math.max(r.top, 0), r: Math.min(r.right, inner), b: Math.min(r.bottom, window.innerHeight) };
    for (let p = el.parentElement; p; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
      const q = p.getBoundingClientRect();
      box = { l: Math.max(box.l, q.left), t: Math.max(box.t, q.top), r: Math.min(box.r, q.right), b: Math.min(box.b, q.bottom) };
    }
    return { el, r, box, shown: box.r - box.l > 0.5 && box.b - box.t > 0.5 };
  };
  const all = controls.map(seen).filter(Boolean);
  const found = [];
  const scroll = document.documentElement.scrollWidth;
  if (scroll > inner + 2) found.push('the page scrolls sideways: ' + scroll + ' > ' + inner);
  // The shell clips overflow, so look for anything wider than the screen or any box that scrolls sideways.
  // A page's thumbnail and preview are scaled pictures; source text and the diff may scroll in themselves.
  for (const el of document.querySelectorAll('#root *')) {
    if (el.closest('.mod-th, .mod-pvw, pre') || !el.checkVisibility({ checkVisibilityCSS: true })) continue;
    const r = el.getBoundingClientRect();
    if (r.width && (r.right > inner + 2 || r.left < -2)) found.push('off the side: ' + name(el) + ' ' + Math.round(r.left) + '..' + Math.round(r.right));
    const s = getComputedStyle(el);
    if (el.scrollWidth > el.clientWidth + 2 && (s.overflowX === 'auto' || s.overflowX === 'scroll') && !el.matches('input, textarea')) found.push('scrolls sideways: ' + name(el) + ' ' + el.scrollWidth + ' > ' + el.clientWidth);
  }
  for (const c of all) {
    if (c.el.tagName === 'BUTTON' || c.el.matches('a[href], select, input, textarea, [role="tab"], [role="button"], summary')) {
      if (c.r.width < 43.5 || c.r.height < 43.5) found.push('smaller than 44 x 44: ' + name(c.el) + ' ' + Math.round(c.r.width) + ' x ' + Math.round(c.r.height));
    }
    if (c.el.matches('input:not([type="checkbox"]):not([type="radio"]), textarea, select') && parseFloat(getComputedStyle(c.el).fontSize) < 16) found.push('text under 16 px: ' + name(c.el));
  }
  const shown = all.filter((c) => c.shown);
  for (let i = 0; i < shown.length; i++) {
    for (let j = i + 1; j < shown.length; j++) {
      const a = shown[i];
      const b = shown[j];
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const w = Math.min(a.box.r, b.box.r) - Math.max(a.box.l, b.box.l);
      const h = Math.min(a.box.b, b.box.b) - Math.max(a.box.t, b.box.t);
      if (w > 1 && h > 1) found.push('overlap: ' + name(a.el) + ' and ' + name(b.el) + ' by ' + Math.round(w) + ' x ' + Math.round(h));
    }
  }
  return { found: [...new Set(found)], controls: shown.length };
};

let browser;
let failure = null;
let diagnose = async () => {};
const problems = [];
try {
  console.log('npm run app  (web ' + PORTS.web + ', api ' + PORTS.api + ', engine ' + PORTS.od + ', data ' + data + ', mock claude first on PATH)');
  await startApp();
  const claude = (await api('/od/api/agents')).agents.find((a) => a.id === 'claude');
  // Never let a proof spend a real agent's tokens.
  check(claude?.available === true && claude.path === join(MOCKS, 'claude'), 'the engine runs the mock claude: ' + claude?.path);

  browser = await chromium.launch({ headless: true });
  for (const { tier, width, height } of VIEWPORTS) {
    const at = tier + ' ' + width + 'x' + height;
    console.log('--- ' + at);
    const phone = tier === 'phone';
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, acceptDownloads: true, reducedMotion: 'reduce' });
    await answers.watch(context);
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: WEB });
    const page = await context.newPage();
    const pageErrors = [];
    const consoleErrors = [];
    const calls = [];
    const failed = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text() + ' ' + (m.location().url ?? '')));
    page.on('response', (r) => {
      const path = new URL(r.url()).pathname;
      if (path.startsWith('/od/') || path.startsWith('/api/')) calls.push([r.request().method(), path, r.status()]);
    });
    // A reload, or a frame replaced while it loads, drops requests; the browser reports that as aborted.
    page.on('requestfailed', (r) => r.failure()?.errorText !== 'net::ERR_ABORTED' && failed.push(r.url() + ' ' + r.failure()?.errorText));
    diagnose = async () => {
      await page.screenshot({ path: join(OUT, 'od-a9-' + tier + '-fail.png') });
      console.error('page: ' + page.url());
      console.error('screen: ' + (await page.locator('.sp-app').innerText().catch(() => '')).slice(0, 1500));
      console.error('last calls: ' + JSON.stringify(calls.slice(-14)));
      console.error('page errors: ' + JSON.stringify(pageErrors) + ' console: ' + JSON.stringify(consoleErrors));
    };

    let shots = 0;
    /** One screen as it shows: its picture, and every layout rule on it. */
    const screen = async (what) => {
      await sleep(250);
      await page.screenshot({ path: join(OUT, 'od-a9-' + tier + '-' + String(++shots).padStart(2, '0') + '-' + what.replace(/[^a-z0-9]+/gi, '-').toLowerCase() + '.png') });
      const { found, controls } = await page.evaluate(layoutProblems);
      if (found.length) {
        for (const f of found) problems.push(at + ', ' + what + ': ' + f);
        console.log('FAIL  ' + at + ', ' + what + ':\n      ' + found.join('\n      '));
      } else pass(at + ', ' + what + ': ' + controls + ' controls, all 44 px or more, none over another, no sideways scroll');
    };
    const button = (name, scope = page) => scope.getByRole('button', { name, exact: true });
    const tab = (name) => page.getByRole('tablist', { name: 'Frame workspace' }).getByRole('tab', { name: new RegExp('^' + name) });
    const sheet = (name) => page.getByRole('dialog', { name });
    const viewer = page.frameLocator('.mod-pvw iframe');
    const pill = page.locator('.mod-vh .pill');

    // 1. Projects home: create a project from an idea; the run draws a frame.
    await page.goto(WEB + '/spekin', { waitUntil: 'networkidle' });
    await until(at + ': Projects home is the ' + tier + ' layout', async () => (await page.locator('[data-screen="S27"][data-tier="' + tier + '"][data-live-home="ready"]').count()) === 1);
    const idea = 'A one-screen budget tracker for the ' + tier + ' cost review.';
    await page.getByRole('textbox', { name: 'What do you want to build?' }).fill(idea);
    await screen('home composer');
    await button('Start').click();
    await page.waitForURL(/\/p\/[^/]+\/design$/);
    const id = page.url().split('/p/')[1].split('/')[0];
    const frames = () => api('/api/projects/' + id + '/frames');
    const accepted = async () => (await frames()).frames.find((f) => f.path === 'index.html')?.revisions ?? [];
    const idle = () => until(at + ': the run has ended and settled', async () => (await page.locator('[data-run], .sp-run').count()) === 0 && (await api('/api/projects/' + id + '/runs/active')).length === 0);
    const row = page.locator('[data-frame="index.html"]');
    await until(at + ': the run draws one draft frame in the list', async () => (await row.count()) === 1 && (await row.innerText()).includes('Draft'));
    await idle();
    check((await accepted()).length === 0, at + ': the run accepted nothing');
    check((await page.locator('.sp-stage, .can-fr, .sp-cv').count()) === 0, at + ': no desktop stage bar or canvas');
    await screen('frames list');

    // 2. Open the frame in the single-frame viewer.
    if (phone) {
      await row.locator('button.go').click();
    } else {
      await row.locator('button.go').click();
      const list = await page.locator('.mod-rail').boundingBox();
      const one = await page.locator('.mod-vw').boundingBox();
      check(list.x + list.width <= one.x + 1, at + ': the list sits beside the viewer (' + Math.round(list.x + list.width) + ' <= ' + Math.round(one.x) + ')');
    }
    await until(at + ': the viewer shows the page', async () => (await viewer.locator('#title').innerText()) === 'Budget tracker v1');
    check((await page.locator('.mod-pvw iframe').getAttribute('sandbox')) === 'allow-scripts', at + ': the viewer is sandboxed: scripts only, no origin');
    const pvw = await page.locator('.mod-pvw').boundingBox();
    check(pvw.x >= 0 && pvw.x + pvw.width <= width + 1, at + ': the viewer is inside the screen (' + Math.round(pvw.x) + '..' + Math.round(pvw.x + pvw.width) + ')');
    await screen('frame viewer');
    if (phone) {
      await button('Actions for index.html').or(page.getByRole('button', { name: /^Actions for / })).first().click();
      await screen('frame actions sheet');
      await button('Cancel', sheet('Frame actions')).click();
    }

    // 3. Send a change from the chat: a bottom sheet on a phone, in place of the list on a tablet.
    await button(phone ? 'Send a change' : 'Propose change').click();
    const chat = phone ? sheet('Design chat') : page.locator('.ap-t01-chat');
    await chat.locator('.sp-chat').waitFor();
    if (phone) {
      const box = await chat.boundingBox();
      check(Math.abs(box.y + box.height - height) <= 1 && box.x === 0 && box.width === width, at + ': the chat is a sheet from the bottom edge');
    } else {
      check((await page.locator('.mod-rail').count()) === 0, at + ': the chat opens in place of the frame list');
    }
    await page.getByRole('textbox', { name: 'Message composer' }).fill('[mock:v2] Raise the spent figure.');
    await screen('chat');
    await button('Send', chat).click();
    await until(at + ': the change reaches the page', async () => (await viewer.locator('#spent').innerText()).includes('1,450'), 90_000);
    await idle();
    check((await accepted()).length === 0, at + ': the change is a draft');
    await screen('chat after the change');
    await button(phone ? 'Close chat' : 'Frames', phone ? chat : page.locator('.ap-t01-chat')).click();

    // 4. Accept it in Review, after the confirm sheet.
    if (phone) await button('Review').click();
    else await tab('Review').click();
    await page.waitForURL(/artifact=review$/);
    await until(at + ': Review shows the draft', async () => (await viewer.locator('#spent').innerText()).includes('1,450') && (await button('Apply change').isEnabled()));
    await screen('review');
    await button('Apply change').click();
    const confirm = sheet('Confirm apply change');
    check((await page.evaluate(() => document.activeElement?.textContent)) === 'Cancel', at + ': Cancel is the default of the confirm sheet');
    check((await accepted()).length === 0, at + ': nothing is accepted before the confirmation');
    await screen('confirm sheet');
    await button('Apply r1', confirm).click();
    await until(at + ': the server holds r1 of the changed page', async () => {
      const all = await accepted();
      return all.length === 1 && all[0].content.includes('1,450') && (await pill.first().innerText()) === 'Accepted r1';
    });

    // 5. A second change: Original and Changed, then Dismiss.
    if (phone) await button('Back to frames').click();
    else await button('Frames', page.locator('.mod-pn')).click();
    await button(phone ? 'Send a change' : 'Open chat').click();
    await page.getByRole('textbox', { name: 'Message composer' }).fill('[mock:v1] Put the old figure back.');
    await button('Send', chat).click();
    await until(at + ': a second draft', async () => (await page.locator('[data-run]').count()) === 0 && (await api('/api/projects/' + id + '/runs/active')).length === 0 && (await api('/od/api/projects/' + id + '/files/index.html/versions?bootstrap=0')).versions.length >= 3, 90_000);
    await button(phone ? 'Close chat' : 'Frames', phone ? chat : page.locator('.ap-t01-chat')).click();
    await tab('Review').click().catch(async () => button('Review').click());
    const versions = page.getByRole('group', { name: 'Version' });
    await until(at + ': Review offers Original r1 and the changed draft', async () => (await versions.innerText()).includes('Original r1') && (await viewer.locator('#spent').innerText()).includes('1,200'));
    await versions.getByRole('button', { name: 'Original r1' }).click();
    await until(at + ': Original shows the accepted page', async () => (await viewer.locator('#spent').innerText()).includes('1,450'));
    await versions.getByRole('button', { name: /^Changed/ }).click();
    await until(at + ': Changed shows the draft', async () => (await viewer.locator('#spent').innerText()).includes('1,200'));
    await screen('review with an accepted revision');
    await button('Dismiss').click();
    await until(at + ': Dismiss records a rejection and no revision', async () => (await pill.first().innerText()).startsWith('Dismissed') && (await accepted()).length === 1);
    await screen('review dismissed');

    // 6. Hand off: the accepted revision, a ready sheet, the zip and the agent text.
    if (phone) await button('Back to frames').click();
    await tab('Hand off').click();
    await page.waitForURL(/artifact=handoff$/);
    const item = page.getByRole('checkbox', { name: /index\.html/ });
    await until(at + ': the accepted frame is ticked', async () => (await item.getAttribute('aria-checked')) === 'true');
    await screen('hand off');
    await button('Manifest').click();
    await screen('hand off manifest');
    await page.getByRole('button', { name: /^Prepare download/ }).click();
    const ready = sheet('Bundle ready');
    await ready.waitFor();
    await screen('bundle ready sheet');
    const [download] = await Promise.all([page.waitForEvent('download'), button('Download zip', ready).click()]);
    const zip = join(data, tier + '.zip');
    await download.saveAs(zip);
    check(statSync(zip).size > 500 && readFileSync(zip).subarray(0, 2).toString() === 'PK', at + ': the zip downloads (' + statSync(zip).size + ' bytes)');
    await button('Copy for a coding agent', ready).click();
    await until(at + ': the agent text is copied', async () => (await page.evaluate(() => navigator.clipboard.readText())).includes('index.html'));
    await button('Close', ready).click();
    await page.reload({ waitUntil: 'networkidle' });
    await until(at + ': a reload keeps the Hand off tab', async () => (await item.getAttribute('aria-checked')) === 'true' && (await tab('Hand off').getAttribute('aria-current')) === 'page');

    // 7. The other screens: style, the stage sheet, planning, export, usage, home.
    await tab('Style').click();
    await until(at + ': the style screen', async () => (await page.locator('[data-screen="S30"]').count()) === 1);
    await screen('style');
    await page.getByRole('tab', { name: 'References' }).click();
    await until(at + ': the references screen', async () => (await page.locator('[data-screen="S28"]').count()) === 1);
    await screen('references');
    await page.getByRole('tab', { name: 'Design system' }).click();
    await until(at + ': the design system screen', async () => (await page.locator('[data-screen="S14"]').count()) === 1);
    await screen('design system');
    await page.locator('button[data-feature="F356"]').click();
    check((await sheet('Stages').locator('.mod-sa[data-feature="F356"]').count()) === 8, at + ': the stage sheet lists the eight stages');
    await screen('stage sheet');
    await sheet('Stages').getByRole('button', { name: /Planning/ }).click();
    await until(at + ': the planning screen', async () => (await page.locator('[data-screen="S04"]').count()) === 1);
    await screen('planning');
    await button('Open chat').click();
    await until(at + ': the planning chat is a sheet', async () => (await sheet('Chat').locator('.sp-chat').isVisible()) && !(await page.locator('.ap-t01-desk .sp-main').isVisible()));
    await screen('planning chat sheet');
    await button('Close chat', sheet('Chat')).click();
    await until(at + ': closing it shows the planning again', async () => (await page.locator('[data-screen="S04"]').isVisible()) && !(await page.locator('.sp-chat').isVisible()));
    await page.goto(WEB + '/p/' + id + '/spec/export', { waitUntil: 'networkidle' });
    await until(at + ': the export screen', async () => (await page.locator('[data-screen="S25"]').count()) === 1);
    await screen('export');
    await page.goto(WEB + '/p/' + id + '/frontend', { waitUntil: 'networkidle' });
    await screen('empty stage');
    await page.locator('button[data-feature="F355"]').click();
    await until(at + ': Models and usage', async () => (await page.locator('.ap-live-usage').innerText()).includes('Claude Code'));
    await screen('usage');
    await button('Back').click();
    await page.getByRole('link', { name: 'Spekin home: all projects' }).click();
    await until(at + ': Projects home lists the project', async () => (await page.locator('[data-project="' + id + '"]').count()) === 1);
    await screen('home list');
    await page.locator('[data-project="' + id + '"] button.mo').click();
    await screen('project actions sheet');
    await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
    await until(at + ': the project is deleted', async () => (await page.locator('[data-project="' + id + '"]').count()) === 0);
    await page.getByRole('button', { name: /^Recently deleted/ }).click();
    await screen('recently deleted');
    await button('Restore', page.locator('[data-project="' + id + '"]')).click();
    await page.getByRole('button', { name: /^Projects \d/ }).click();
    await until(at + ': Restore brings it back', async () => (await page.locator('[data-project="' + id + '"]').count()) === 1);
    await button('New project').click();
    await screen('new project sheet');
    await button('Cancel', sheet('New project')).click();
    await page.locator('[data-project="' + id + '"] button.go').click();
    await page.waitForURL(/\/planning$/);
    await page.goto(WEB + '/p/' + id + '/design', { waitUntil: 'networkidle' });
    await screen('frames after a reload');

    const usage = await api('/api/projects/' + id + '/usage');
    check(usage.used === 0 && usage.reserved === 0 && usage.outside.runs === 3, at + ': three local runs, 0 Spekin credits used or held');
    const audit = (await api('/api/projects/' + id + '/audit')).entries.filter((e) => e.target_id === 'frame:index.html');
    check(audit.map((e) => e.action).join() === 'accept,reject', at + ': one audit entry for each decision');
    const bad = calls.filter(([, , status]) => status !== 200 && status !== 202 && status !== 304);
    check(calls.length > 0 && bad.length === 0, at + ': ' + calls.length + ' browser calls to /od and /api, all 200, 202 or 304' + (bad.length ? ': ' + JSON.stringify(bad) : ''));
    check(failed.length === 0, at + ': 0 failed requests' + (failed.length ? ': ' + failed.join(' | ') : ''));
    check(pageErrors.length === 0, at + ': 0 page errors' + (pageErrors.length ? ': ' + pageErrors.join(' | ') : ''));
    check(consoleErrors.length === 0, at + ': 0 console errors' + (consoleErrors.length ? ': ' + consoleErrors.join(' | ') : ''));
    await context.close();
  }
  check(problems.length === 0, 'every screen keeps the layout rules' + (problems.length ? ': ' + problems.length + ' problems (listed above)' : ''));
} catch (error) {
  failure = error;
  await diagnose().catch(() => {});
} finally {
  await browser?.close();
  try {
    await stopApp();
  } catch (error) {
    failure ??= error;
  }
  log.end();
  rmSync(data, { recursive: true, force: true });
}

if (failure) {
  console.error('FAIL  ' + failure.message);
  console.error('app log: ' + logFile);
  console.error(output.split('\n').slice(-30).join('\n'));
  process.exit(1);
}
answers.report();
console.log('OD-A9 live proof passed. Screenshots and the app log are in tools/e2e/out/.');
