// OD-A1 "Engine runs": the live proof (docs/handoff/real-app.md). Starts `npm run app` itself on free
// ports with a temporary data folder, clicks to S36 Local CLI in a real headless browser, checks that
// the engine really detects the claude CLI, then stops the app with Ctrl+C and looks for leftovers.
// Run with: node tools/e2e/live/od-a1.mjs   (needs: npx playwright install chromium, claude on PATH)
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { get as httpGet } from 'node:http';
import { createRequire } from 'node:module';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { engineWatch } from './engine-watch.mjs';

const answers = engineWatch('OD-A1');
const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const { chromium } = createRequire(join(ROOT, 'package.json'))('@playwright/test');
const OUT = join(ROOT, 'tools/e2e/out');
const PORTS = { web: Number(process.env.OD_A1_WEB_PORT || 5179), api: Number(process.env.OD_A1_API_PORT || 9179), od: Number(process.env.OD_A1_OD_PORT || 9180) };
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
    console.error('FAIL  port ' + port + ' (' + name + ') is in use; stop what is on it or set OD_A1_' + name.toUpperCase() + '_PORT');
    process.exit(1);
  }
}

mkdirSync(OUT, { recursive: true });
const data = mkdtempSync(join(tmpdir(), 'spekin-od-a1-'));
const logFile = join(OUT, 'od-a1-app.log');
const log = createWriteStream(logFile);
const env = { ...process.env, SPEKIN_DATA: data, SPK_WEB_PORT: String(PORTS.web), SPK_API_PORT: String(PORTS.api), SPEKIN_OD_PORT: String(PORTS.od), SPEKIN_CLOUD: 'off' };
// The cloud is not part of this proof; off, it cannot clash with the always-on app's 8791.
delete env.DATABASE_URL;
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

let browser;
let tree = [];
let failure = null;
try {
  console.log('npm run app  (web ' + PORTS.web + ', api ' + PORTS.api + ', engine ' + PORTS.od + ', data ' + data + ')');
  while (!output.includes('Spekin is running in live mode')) {
    if (ended) throw new Error('npm run app ended before it was ready');
    if (Date.now() - started > READY_MS) throw new Error('npm run app was not ready in time');
    await sleep(250);
  }
  pass('npm run app is ready after ' + Math.round((Date.now() - started) / 1000) + ' s');

  const health = await fetch(WEB + '/od/api/health');
  const healthBody = await health.json();
  check(health.status === 200 && healthBody.ok === true, 'GET /od/api/health -> 200, engine ' + healthBody.version);
  const foreign = await fetch(WEB + '/od/api/agents', { headers: { Origin: 'https://example.invalid' } });
  check(foreign.status === 403, 'another site is refused through the proxy (GET /od/api/agents with a foreign Origin -> 403)');
  // The engine runs programs on this computer, so it is served to this computer only: a request under a
  // tailnet name, or passed on by another proxy (tailscale serve adds X-Forwarded-*), needs this
  // install's token (OD-A11, od-a11.mjs) and gets 401 without it.
  const asked = (headers) =>
    new Promise((resolve, reject) => {
      httpGet({ host: '127.0.0.1', port: PORTS.web, path: '/od/api/agents', headers }, (res) => (res.resume(), resolve(res.statusCode))).on('error', reject);
    });
  const remote = await asked({ host: 'mac.example.ts.net' });
  const forwarded = await asked({ 'x-forwarded-for': '100.64.0.1' });
  check(remote === 401 && forwarded === 401, 'the engine is not served to a tailnet name (' + remote + ') or a forwarded request (' + forwarded + ') without the token');
  const agents = (await (await fetch(WEB + '/od/api/agents')).json()).agents;
  const claude = agents.find((a) => a.id === 'claude');
  check(claude?.available === true && /\d+\.\d+/.test(claude.version ?? ''), 'the engine detects claude ' + claude?.version + ' at ' + claude?.path);
  check(existsSync(join(data, 'od', 'app.sqlite')), 'the engine keeps its data under SPEKIN_DATA/od');
  const telemetry = JSON.parse(readFileSync(join(data, 'od', 'app-config.json'), 'utf8')).telemetry;
  check(telemetry?.metrics === false && telemetry?.content === false, 'engine telemetry is off in the saved config');
  check(/effective run sink \{ kind: 'none'/.test(output), 'the engine reports no telemetry sink');

  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await answers.watch(context);
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  const odResponses = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text() + ' @ ' + (m.location().url || '')));
  page.on('response', (r) => r.url().includes('/od/') && odResponses.push([new URL(r.url()).pathname, r.status()]));

  const agentsRead = () => page.locator('[data-live="ready"]').waitFor({ timeout: 60_000 });

  // A real project, made through the engine as Projects home makes one (OD-A2 proves that flow).
  const id = randomUUID();
  const made = await fetch(WEB + '/od/api/projects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, name: 'Steel tonnage', pendingPrompt: 'Track steel tonnage against budget weekly.', metadata: { kind: 'prototype' }, skipDiscoveryBrief: true }),
  });
  check(made.status === 200, 'a real project is made in the engine (' + made.status + ')');
  await page.goto(WEB + '/p/' + id + '/design', { waitUntil: 'networkidle' });
  // The usage meter in the top bar opens S36.
  await page.locator('.sp-meter').click();
  await agentsRead();
  check(new URL(page.url()).pathname === '/p/' + id + '/usage', 'clicked from the project to Models and usage');

  const row = page.locator('[data-agent="claude"]');
  const rowText = (await row.textContent()) ?? '';
  check((await row.getAttribute('data-found')) === 'yes' && rowText.includes(claude.version), 'S36 shows the claude row as detected: "' + rowText + '"');
  const local = agents.filter((a) => a.id !== 'amr' && a.id !== 'byok-opencode');
  const found = local.filter((a) => a.available).length;
  const head = (await page.locator('[data-live="ready"] .mod-h em').textContent()) ?? '';
  check(head.includes(found + ' of ' + local.length + ' found'), 'S36 counts what the engine detects: ' + found + ' of ' + local.length + ' found');
  const missing = page.locator('[data-agent][data-found="no"]');
  check(
    (await missing.count()) === local.length - found && (local.length === found || ((await missing.first().textContent()) ?? '').includes('Not found on this computer')),
    (local.length - found) + ' agents are shown as not found',
  );
  const screen = (await page.locator('[data-screen="S36"]').first().textContent()) ?? '';
  check(!/Spekin Connector|Run settings|separate work copy/.test(screen), 'no sample connector or run settings in the live Local CLI section');

  await page.locator('[data-live="ready"] button', { hasText: 'Scan again' }).click();
  await page.locator('[data-live="ready"]').waitFor({ timeout: 60_000 });
  check((await row.getAttribute('data-found')) === 'yes', 'Scan again reads the engine again and claude is still detected');

  const geometry = await page.evaluate(() => {
    const boxes = [...document.querySelectorAll('[data-agent]')].map((el) => el.getBoundingClientRect());
    let overlaps = 0;
    boxes.forEach((a, i) =>
      boxes.slice(i + 1).forEach((b) => {
        if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) overlaps++;
      }),
    );
    const card = document.querySelector('[data-live]').getBoundingClientRect();
    const outside = boxes.filter((b) => b.left < card.left - 1 || b.right > card.right + 1).length;
    return { scrollWidth: document.documentElement.scrollWidth, innerWidth, rows: boxes.length, overlaps, outside, card: [Math.round(card.left), Math.round(card.right)] };
  });
  check(
    geometry.overlaps === 0 && geometry.outside === 0 && geometry.scrollWidth <= geometry.innerWidth + 2,
    '1440x900 geometry: ' + JSON.stringify(geometry),
  );
  await page.screenshot({ path: join(OUT, 'od-a1-s36.png') });
  const foot = page.getByText('Detected by the Spekin engine ' + healthBody.version);
  await foot.scrollIntoViewIfNeeded();
  const box = await foot.boundingBox();
  check(box !== null && box.y >= 0 && box.y + box.height <= 900, 'the end of the list scrolls into view (engine line at y ' + Math.round(box?.y ?? -1) + ')');
  await page.screenshot({ path: join(OUT, 'od-a1-s36-end.png') });

  await page.reload({ waitUntil: 'networkidle' });
  await agentsRead();
  check((await row.getAttribute('data-found')) === 'yes', 'after a reload claude is still detected');
  check(odResponses.length > 0 && odResponses.every(([, status]) => status === 200), odResponses.length + ' browser calls to /od, all 200');
  check(pageErrors.length === 0, '0 page errors' + (pageErrors.length ? ': ' + pageErrors.join(' | ') : ''));
  check(consoleErrors.length === 0, '0 console errors' + (consoleErrors.length ? ': ' + consoleErrors.join(' | ') : ''));

  // The engine-down state, after the error counts: the proxy's own answer for an unreachable daemon.
  await page.route('**/od/**', (route) => route.fulfill({ status: 500, body: '' }));
  await page.locator('[data-live="ready"] button', { hasText: 'Scan again' }).click();
  const alert = page.locator('[data-live="failed"] [role="alert"]');
  await alert.waitFor();
  check(((await alert.textContent()) ?? '').includes('The engine is not answering') && (await page.locator('[data-agent]').count()) === 0, 'with no engine behind the proxy S36 says so and lists no agent');
  await page.screenshot({ path: join(OUT, 'od-a1-down.png') });

  tree = descendants(app.pid);
  check(tree.length >= 3, 'the app runs ' + tree.length + ' processes under npm');
} catch (error) {
  failure = error;
} finally {
  await browser?.close();
  if (!tree.length && !ended) tree = descendants(app.pid);
  // Ctrl+C: SIGINT to the terminal's process group, which holds npm and the launcher only.
  if (!ended) process.kill(-app.pid, 'SIGINT');
  await Promise.race([exited, sleep(30_000)]);
  await sleep(500);
  const alivePids = new Set(processes().map((p) => p.pid));
  const left = tree.filter((p) => alivePids.has(p.pid));
  const open = [];
  for (const port of Object.values(PORTS)) if (await listening(port)) open.push(port);
  try {
    check(ended !== null, 'Ctrl+C ends npm run app (' + JSON.stringify(ended) + ')');
    check(left.length === 0 && open.length === 0, 'no process of the ' + tree.length + ' is left and ports ' + Object.values(PORTS).join(', ') + ' are free');
  } catch (error) {
    failure ??= error;
    for (const p of left) {
      console.error('left over: ' + p.pid + ' ' + p.command);
      try {
        process.kill(p.pid, 'SIGKILL');
      } catch {
        // gone meanwhile
      }
    }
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
console.log('OD-A1 live proof passed. Screenshots and the app log are in tools/e2e/out/.');
