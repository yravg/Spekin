// OD-A13 "Nothing leaves the Mac": the live proof (docs/handoff/real-app.md). Starts `npm run app` itself
// on free ports with a temporary data folder, cloud off and the mock claude CLI first on PATH, then drives
// OpenDesign's own screens in a headless browser that refuses every request to another computer
// (tools/e2e/local-only.mjs): Home and its templates, Community to the end with hovering, a plugin's live
// preview, Plugins, Design systems and the other workspace screens. The proof fails on one such request.
// The tailnet host is covered by od-a11.mjs. Run with: node tools/e2e/live/od-a13.mjs
import { execFileSync, spawn } from 'node:child_process';
import { createWriteStream, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { engineWatch } from './engine-watch.mjs';
import { isLocal } from '../local-only.mjs';

const answers = engineWatch('OD-A13');
const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const { chromium } = createRequire(join(ROOT, 'package.json'))('@playwright/test');
const OUT = join(ROOT, 'tools/e2e/out');
const MOCKS = join(ROOT, 'tools/e2e/live/mock');
const PORTS = { web: Number(process.env.OD_A13_WEB_PORT || 5281), api: Number(process.env.OD_A13_API_PORT || 9281), od: Number(process.env.OD_A13_OD_PORT || 9282) };
const WEB = 'http://127.0.0.1:' + PORTS.web;
const READY_MS = 20 * 60 * 1000; // the first run installs and builds the engine and the Rust server

const pass = (s) => console.log('PASS  ' + s);
function check(ok, what) {
  if (!ok) throw new Error(what);
  pass(what);
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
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
    .map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]) }));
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
    console.error('FAIL  port ' + port + ' (' + name + ') is in use; stop what is on it or set OD_A13_' + name.toUpperCase() + '_PORT');
    process.exit(1);
  }
}

mkdirSync(OUT, { recursive: true });
const data = mkdtempSync(join(tmpdir(), 'spekin-od-a13-'));
const logFile = join(OUT, 'od-a13-app.log');
const log = createWriteStream(logFile);
const env = { ...process.env, PATH: MOCKS + delimiter + process.env.PATH, SPEKIN_DATA: data, SPK_WEB_PORT: String(PORTS.web), SPK_API_PORT: String(PORTS.api), SPEKIN_OD_PORT: String(PORTS.od), SPEKIN_CLOUD: 'off' };
delete env.DATABASE_URL;
delete env.CLAUDE_BIN;
const started = Date.now();
const app = spawn('npm', ['run', 'app'], { cwd: ROOT, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
let output = '';
for (const stream of [app.stdout, app.stderr]) {
  stream.on('data', (chunk) => {
    output += chunk;
    log.write(chunk);
  });
}
let ended = null;
const exited = new Promise((resolve) => app.on('exit', (code, signal) => ((ended = { code, signal }), resolve())));

const local = async (path, init = {}) => {
  const res = await fetch(WEB + path, { ...init, headers: { accept: 'application/json', origin: WEB, ...(init.body ? { 'content-type': 'application/json' } : {}) } });
  answers.fetched(init.method ?? 'GET', WEB + path, res);
  if (!res.ok) throw new Error(path + ' answered ' + res.status);
  return res.json();
};
/** The hosts the engine's catalogue names for its preview pictures and clips. */
const elsewhere = (values) => new Set(values.filter((v) => typeof v === 'string' && /^https?:/.test(v) && !isLocal(v)).map((v) => new URL(v).host));

let browser;
let tree = [];
let failure = null;
let page;
try {
  console.log('npm run app  (web ' + PORTS.web + ', api ' + PORTS.api + ', engine ' + PORTS.od + ', cloud off, data ' + data + ', mock claude first on PATH)');
  while (!output.includes('Spekin is running in live mode')) {
    if (ended) throw new Error('npm run app ended before it was ready');
    if (Date.now() - started > READY_MS) throw new Error('npm run app was not ready in time');
    await sleep(250);
  }
  pass('npm run app is ready after ' + Math.round((Date.now() - started) / 1000) + ' s');

  await local('/od/api/app-config', { method: 'PUT', body: JSON.stringify({ onboardingCompleted: true, agentId: 'claude' }) });
  const id = 'a13-meranti';
  await local('/od/api/projects', { method: 'POST', body: JSON.stringify({ id, name: 'Meranti preview check (sample)', metadata: { kind: 'prototype' } }) });
  const { plugins } = await local('/od/api/plugins');
  const { promptTemplates } = await local('/od/api/prompt-templates');
  const named = elsewhere([
    ...plugins.flatMap((p) => [p.manifest?.od?.preview?.poster, p.manifest?.od?.preview?.video, p.manifest?.od?.bakedPreview?.poster, p.manifest?.od?.bakedPreview?.video]),
    ...promptTemplates.flatMap((t) => [t.previewImageUrl, t.previewVideoUrl]),
  ]);
  check(named.has('repo-assets.open-design.ai'), "the engine's catalogue still names previews on " + named.size + ' other computers (' + [...named].join(', ') + ')');

  browser = await chromium.launch({ headless: true, args: ['--disable-gpu'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await answers.watch(context);
  const media = new Map();
  context.on('response', (r) => r.url().startsWith(WEB + '/od-media/') && media.set(r.url(), { status: r.status(), type: r.headers()['content-type'] ?? '', dest: r.request().resourceType() }));
  page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message.slice(0, 200)));
  const text = async () => (await page.innerText('body')).replace(/\s+/g, ' ');
  const open = async (path, wait = 4000) => {
    await page.goto(WEB + path, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(wait);
  };
  const scroll = async (n) => {
    for (let i = 0; i < n; i++) {
      await page.mouse.move(720, 500);
      await page.mouse.wheel(0, 900);
      await page.waitForTimeout(350);
    }
  };
  const shot = (name) => page.screenshot({ path: join(OUT, 'od-a13-' + name + '.png') });
  const clean = (what) => answers.nothingLeft(what);
  /** Every preview picture on screen has drawn, and none is addressed elsewhere. */
  const pictures = () =>
    page.locator('img').evaluateAll((all) => {
      const mine = all.filter((i) => i.getAttribute('src')?.startsWith('/od-media/'));
      return { mine: mine.length, drawn: mine.filter((i) => i.complete && i.naturalWidth > 0).length, other: all.filter((i) => /^https?:/.test(i.getAttribute('src') ?? '') && new URL(i.src).origin !== location.origin).length };
    });

  // Home and the templates behind its Image and Video kinds.
  await open('/create');
  await scroll(6);
  check((await text()).includes('What would you like to create?'), "OpenDesign's Home draws");
  for (const kind of ['Image', 'Video']) {
    await page.evaluate(() => localStorage.removeItem('open-design:home-composer:chip'));
    await open('/create');
    await page.getByRole('button', { name: /^More/ }).first().click();
    await page.getByText(kind, { exact: true }).last().click();
    await page.waitForTimeout(3000);
    const seen = await pictures();
    await shot('home-' + kind.toLowerCase());
    check(seen.mine > 0 && seen.drawn === seen.mine && seen.other === 0, 'Home ' + kind + ' templates: ' + seen.drawn + ' of ' + seen.mine + ' preview pictures drawn from this computer, 0 from elsewhere');
  }
  await page.evaluate(() => localStorage.removeItem('open-design:home-composer:chip'));
  clean('Home');

  // Community: the gallery to its end, hovering tiles so their clips are asked for.
  await open('/community');
  for (let i = 0; i < 24; i++) {
    await scroll(1);
    const tiles = page.locator('.plugins-home__media');
    const n = await tiles.count();
    if (n) await tiles.nth(Math.floor(n / 2)).hover({ timeout: 1000 }).catch(() => {});
  }
  await page.waitForTimeout(2000);
  const gallery = await pictures();
  await shot('community');
  const drawn = [...media.values()];
  const placeholders = drawn.filter((m) => m.status === 200 && m.type === 'image/svg+xml').length;
  const clips = drawn.filter((m) => m.status === 204).length;
  check(gallery.other === 0 && gallery.drawn > 0, 'Community: ' + gallery.drawn + ' preview pictures drawn from this computer, 0 addressed elsewhere');
  check(placeholders > 20 && clips > 20 && drawn.every((m) => m.status === 200 || m.status === 204), '/od-media answered ' + drawn.length + ' previews: ' + placeholders + ' placeholder pictures, ' + clips + ' clips with no content, no error');
  clean('Community');

  // A plugin's live preview: the engine's own HTML, which names Google Fonts, in a frame.
  await open('/community');
  for (let i = 0; i < 30 && !(await page.getByText('Kami Landing', { exact: true }).count()); i++) await scroll(1);
  await page.getByText('Kami Landing', { exact: true }).first().click();
  await page.waitForTimeout(7000);
  const frame = page.frames().find((f) => f !== page.mainFrame());
  const inside = await frame?.evaluate(() => ({ rule: document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content') ?? '', asks: document.querySelectorAll('link[href^="https://fonts.googleapis.com"]').length, words: document.body.innerText.length }));
  await shot('plugin-preview');
  check(inside && inside.rule.startsWith("default-src 'self'") && inside.asks > 0 && inside.words > 200, 'a plugin preview draws (' + inside?.words + ' characters) with its Google Fonts link refused inside the frame');
  clean('the plugin preview');

  // The other workspace screens.
  // OD-C14: OpenDesign's Home owns "/" and Spekin's S27 is at "/spekin"; both load nothing from elsewhere either.
  for (const [path, word] of [['/', 'What would you like to create?'], ['/spekin', 'Spekin'], ['/plugins', 'Expert suites'], ['/design-systems', 'Official presets'], ['/all-projects', 'Meranti preview check'], ['/automations', 'Automations'], ['/integrations', 'Integrations'], ['/library', 'Spekin'], ['/brands', 'Design systems'], ['/settings', 'Local CLI'], ['/projects/' + id, 'Meranti preview check']]) {
    await open(path);
    await scroll(5);
    if (path === '/design-systems') {
      await page.mouse.wheel(0, -20000);
      await page.getByText('Official presets').first().click();
      await page.waitForTimeout(4000);
      await scroll(8);
    }
    await shot(path.split('/')[1] || 'home');
    const seen = await pictures();
    check((await text()).includes(word) && seen.other === 0, path + ' draws, no picture addressed elsewhere');
    clean(path);
  }
  check(pageErrors.length === 0, '0 page errors' + (pageErrors.length ? ': ' + pageErrors.slice(0, 3).join(' | ') : ''));
} catch (error) {
  failure = error;
  await page?.screenshot({ path: join(OUT, 'od-a13-fail.png') }).catch(() => {});
} finally {
  await browser?.close();
  if (!ended) {
    tree = descendants(app.pid);
    process.kill(-app.pid, 'SIGINT');
  }
  await Promise.race([exited, sleep(30_000)]);
  await sleep(500);
  const alive = new Set(processes().map((p) => p.pid));
  const left = tree.filter((p) => alive.has(p.pid));
  for (const p of left) {
    try {
      process.kill(p.pid, 'SIGKILL');
    } catch {
      // gone meanwhile
    }
  }
  const stillOpen = [];
  for (const port of Object.values(PORTS)) if (await listening(port)) stillOpen.push(port);
  if (left.length || stillOpen.length) failure ??= new Error('left over after Ctrl+C: ' + left.length + ' processes, ports ' + stillOpen.join(', '));
  log.end();
  rmSync(data, { recursive: true, force: true });
}

if (!failure) {
  try {
    answers.report();
  } catch (error) {
    failure = error;
  }
}
if (failure) {
  console.error('FAIL  ' + failure.message);
  console.error('app log: ' + logFile);
  process.exit(1);
}
console.log('OD-A13 live proof passed. Screenshots and the app log are in tools/e2e/out/.');
