// OD-A2 "Projects are real": the live proof (docs/handoff/real-app.md). Starts `npm run app` itself on
// free ports with a temporary data folder and drives the real flow in a headless browser: create a
// project on Projects home, see its name and stages, delete it, restore it, reload, and restart the
// app on the same data. Run with: node tools/e2e/live/od-a2.mjs   (needs: npx playwright install chromium)
import { execFileSync, spawn } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { engineWatch } from './engine-watch.mjs';

const answers = engineWatch('OD-A2');
const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const { chromium } = createRequire(join(ROOT, 'package.json'))('@playwright/test');
const OUT = join(ROOT, 'tools/e2e/out');
// The Home composer starts a design run (card OD-A3), so the mock claude is first on PATH.
const MOCKS = join(ROOT, 'tools/e2e/live/mock');
const PORTS = { web: Number(process.env.OD_A2_WEB_PORT || 5189), api: Number(process.env.OD_A2_API_PORT || 9189), od: Number(process.env.OD_A2_OD_PORT || 9190), cloud: Number(process.env.OD_A2_CLOUD_PORT || 9191) };
const WEB = 'http://127.0.0.1:' + PORTS.web;
const READY_MS = 20 * 60 * 1000; // the first run installs and builds the engine and the Rust server
const IDEA_ONE = 'Track steel tonnage against budget for every package, weekly.';
const IDEA_TWO = 'Warn the controls lead when a purchase order slips past its date.';
const NAMES = ['Planning', 'Specification', 'Design', 'Frontend', 'Backend', 'Integration', 'Testing', 'Deployment'];
const SAMPLE = /Meranti|Kenari|Bakau|Variance|\bRina\b|Inc\. 2|r14\b|Saved 12:|1 designing/;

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
    console.error('FAIL  port ' + port + ' (' + name + ') is in use; stop what is on it or set OD_A2_' + name.toUpperCase() + '_PORT');
    process.exit(1);
  }
}

mkdirSync(OUT, { recursive: true });
const data = mkdtempSync(join(tmpdir(), 'spekin-od-a2-'));
const logFile = join(OUT, 'od-a2-app.log');
const log = createWriteStream(logFile);
const env = { ...process.env, PATH: MOCKS + delimiter + process.env.PATH, SPEKIN_DATA: data, SPK_WEB_PORT: String(PORTS.web), SPK_API_PORT: String(PORTS.api), SPEKIN_OD_PORT: String(PORTS.od), SPEKIN_CLOUD_PORT: String(PORTS.cloud) };
delete env.DATABASE_URL;
delete env.CLAUDE_BIN;
let output = '';
let running = null;

/** One `npm run app`, resolved when it says it is ready. */
async function startApp() {
  const started = Date.now();
  const from = output.length;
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
  while (!output.slice(from).includes('Spekin is running in live mode')) {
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
  if (!app.ended) app.tree = descendants(app.child.pid);
  // SIGINT to the terminal's process group, which holds npm and the launcher only.
  if (!app.ended) process.kill(-app.child.pid, 'SIGINT');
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
  check(app.ended !== null, 'Ctrl+C ends npm run app (' + JSON.stringify(app.ended) + ')');
  check(left.length === 0 && open.length === 0, 'no process of the ' + app.tree.length + ' is left and ports ' + Object.values(PORTS).join(', ') + ' are free');
}

let browser;
let failure = null;
/** What the page showed when a step failed. */
let diagnose = async () => {};
try {
  console.log('npm run app  (web ' + PORTS.web + ', api ' + PORTS.api + ', engine ' + PORTS.od + ', data ' + data + ')');
  await startApp();

  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await answers.watch(context);
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  const calls = []; // [method, path, status] of every browser call to /od and /api
  const failed = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text() + ' @ ' + (m.location().url || '')));
  const isBackend = (url) => /^\/(od|api)\//.test(new URL(url).pathname);
  page.on('response', (r) => isBackend(r.url()) && calls.push([r.request().method(), new URL(r.url()).pathname, r.status()]));
  // A read the page itself drops (navigating away) is not a failed call.
  page.on('requestfailed', (r) => isBackend(r.url()) && r.failure()?.errorText !== 'net::ERR_ABORTED' && failed.push(r.url() + ' ' + r.failure()?.errorText));

  diagnose = async () => {
    await page.screenshot({ path: join(OUT, 'od-a2-fail.png') });
    console.error('page: ' + page.url());
    console.error('alerts: ' + JSON.stringify(await page.locator('[role="alert"]').allTextContents()));
    console.error('last calls: ' + JSON.stringify(calls.slice(-12)));
    console.error('errors: ' + JSON.stringify([...pageErrors, ...consoleErrors]));
  };
  const home = page.locator('[data-screen="S27"][data-live-home="ready"]');
  /** Let the enter animations end, so a screenshot shows the finished screen. */
  const settle = () => page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))));
  const titles = () => page.locator('.int-grid .int-card .int-cn').allTextContents();
  const goHome = async () => {
    await page.goto(WEB + '/spekin', { waitUntil: 'networkidle' });
    await home.waitFor();
  };
  const noSample = async (where) => {
    // The Demo projects strip is the owner's rule (12 Dec 2026): demos stay beside your own. Everything else on the
    // page must still be free of sample data.
    const text = (await page.evaluate(() => {
      const body = document.body.cloneNode(true);
      body.querySelectorAll('[data-demos]').forEach((n) => n.remove());
      return body.innerText ?? body.textContent ?? '';
    })) ?? '';
    const found = SAMPLE.exec(text);
    check(!found, where + ' shows no sample data' + (found ? ' (found "' + found[0] + '")' : ''));
  };
  const noSideways = async (where) => {
    const g = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth }));
    check(g.scrollWidth <= g.innerWidth + 2, where + ' has no sideways scroll at 1440x900 ' + JSON.stringify(g));
  };

  // 1. An empty data folder: S27 offers the domain choices (including Consumer booking).
  await goHome();
  check((await page.locator('.int-first h1').textContent()) === 'Start your first project', 'an empty install shows the first-project start');
  check((await page.locator('.int-sc b').allTextContents()).join('|') === 'Dashboard|Engineering|Project control|Finance and stock|Consumer booking', 'with the five domain choices');
  await noSample('the empty home');
  await noSideways('the empty home');
  await page.screenshot({ path: join(OUT, 'od-a2-first.png') });

  // 2. Create through the dialog.
  await page.locator('.int-sc', { hasText: 'Engineering' }).click();
  const dialog = page.getByRole('dialog', { name: 'New project' });
  check((await dialog.locator('[role="radio"][aria-checked="true"] b').textContent()) === 'Engineering', 'the domain card opens Create with Engineering chosen');
  const create = dialog.locator('button', { hasText: 'Create project' });
  await dialog.locator('textarea').fill('too short');
  check(await create.isDisabled(), 'Create is disabled under 20 characters');
  await dialog.locator('textarea').fill(IDEA_ONE);
  await settle();
  await page.screenshot({ path: join(OUT, 'od-a2-create.png') });
  await create.click();
  await page.waitForURL(/\/p\/[^/]+\/planning$/);
  const idOne = new URL(page.url()).pathname.split('/')[2];
  const shell = page.locator('[data-screen="S35"] .sp-stagebar');
  await shell.waitFor();
  const nameOne = (await page.locator('.sp-proj b').textContent()) ?? '';
  check(nameOne === 'Track steel tonnage against budget for', 'S35 shows the name taken from the idea: "' + nameOne + '"');

  const checkStages = async (when) => {
    const stages = await page.locator('button.sp-stage').evaluateAll((all) =>
      all.map((b) => ({ name: b.querySelector('.nm').lastChild.textContent, status: b.querySelector('.ss').textContent, current: b.getAttribute('aria-current') === 'page', dot: b.querySelector('.dot').className })),
    );
    check(
      stages.length === 8 && stages.every((s, i) => s.name === NAMES[i] && s.status === 'Not started' && s.dot === 'dot ring') && stages.filter((s) => s.current).length === 1 && stages[0].current,
      when + ': eight stages, all Not started, Planning current',
    );
  };
  await checkStages('after create');
  check(((await page.locator('.ap-live-quote').textContent()) ?? '') === IDEA_ONE, 'the empty Planning stage shows the idea');
  check(((await page.locator('.sp-proj').textContent()) ?? '').includes('Engineering'), 'the top bar shows the chosen domain');
  await noSample('the new project');
  await noSideways('S35');
  const overlap = await page.locator('button.sp-stage').evaluateAll((all) => {
    const r = all.map((b) => b.getBoundingClientRect());
    return r.filter((a, i) => i && a.left < r[i - 1].right - 1).length;
  });
  check(overlap === 0, 'the eight stage buttons do not overlap');
  await page.screenshot({ path: join(OUT, 'od-a2-s35.png') });

  // The engine and the server both keep it, under the same id.
  const engineOne = await (await fetch(WEB + '/od/api/projects/' + idOne)).json();
  check(engineOne.project?.name === nameOne, 'the engine has project ' + idOne);
  const record = JSON.parse(readFileSync(join(data, 'projects', idOne, 'project.json'), 'utf8'));
  check(record.id === idOne && record.domain === 'engineering' && record.stages.length === 8 && existsSync(join(data, 'projects', idOne, 'state.json')), 'the server keeps its stages and state under SPEKIN_DATA/projects/' + idOne);

  // 3. Another stage: an honest empty state, then the real agents and ledger.
  await page.locator('[data-stage="design"]').click();
  await page.waitForURL(/\/design$/);
  // The URL changes before the screen does: wait for the Design board itself.
  await page.locator('.ap-live-none', { hasText: 'No frames yet.' }).waitFor({ timeout: 60_000 });
  check((await page.locator('aside.sp-chat .sp-ub').count()) === 0, 'Design shows an empty chat and an empty board: nothing ran yet');
  check((await page.locator('button.sp-stage[aria-current="page"]').getAttribute('data-stage')) === 'design', 'the stage bar marks Design');
  check(await page.getByRole('textbox', { name: 'Message composer' }).isVisible(), 'and offers the next action: the composer');
  await noSample('the Design stage');
  await noSideways('the Design stage');
  await page.screenshot({ path: join(OUT, 'od-a2-design.png') });
  await page.locator('.sp-meter').click();
  await page.locator('[data-screen="S36"] [data-live="ready"]').waitFor({ timeout: 60_000 });
  check(((await page.locator('.ap-live-usage').textContent()) ?? '').includes('used 0 of 5,000 credits'), 'Models and usage shows the new ledger');
  await noSample('Models and usage');
  await noSideways('Models and usage');
  await page.screenshot({ path: join(OUT, 'od-a2-usage.png') });

  // 4. Back home with the Spekin mark: listed; a second one from the composer goes first.
  await page.locator('a.sp-mark').click();
  await home.waitFor();
  await page.locator('.int-grid .int-card').first().waitFor();
  check((await titles()).join('|') === nameOne, 'Projects home lists the project');
  await page.locator('.int-chip', { hasText: 'Finance and stock' }).click();
  await page.locator('.int-comp textarea').fill(IDEA_TWO);
  const engine = await (await fetch(WEB + '/od/api/agents')).json();
  const claude = engine.agents.find((a) => a.id === 'claude');
  // Never let a proof spend a real agent's tokens.
  check(claude?.available === true && claude.path === join(MOCKS, 'claude'), 'the engine runs the mock claude: ' + claude?.path);
  await page.getByRole('button', { name: 'Start' }).click();
  await page.waitForURL(/\/p\/[^/]+\/design$/);
  // Its design run ends and is settled before the flow goes on (od-a3 proves the run itself).
  await page.locator('.sp-ai[data-turn="succeeded"]').waitFor({ timeout: 90_000 });
  await page.locator('.can-fr[data-frame="index.html"]').waitFor({ timeout: 60_000 });
  await page.locator('.sp-meter', { hasText: /0\s*of 5,000 cr.*2,424\s*tokens/s }).waitFor({ timeout: 60_000 });
  pass("the composer started a design run: its reply, its frame, 2,424 tokens billed by the agent's plan and no credits");
  const idTwo = new URL(page.url()).pathname.split('/')[2];
  await shell.waitFor();
  const nameTwo = (await page.locator('.sp-proj b').textContent()) ?? '';
  check(idTwo !== idOne && nameTwo.startsWith('Warn the controls lead'), 'the Home composer creates a second project: "' + nameTwo + '"');
  await goHome();
  check((await titles()).join('|') === nameTwo + '|' + nameOne, 'both are listed, newest first');
  const card = page.locator('[data-project="' + idOne + '"]');
  check((await card.locator('.int-mk .dot.ring').count()) === 8 && (await card.locator('.int-cm em').textContent()) === '0 of 8 ready', 'a card shows eight stage dots, 0 of 8 ready');
  await noSample('Projects home');
  await noSideways('Projects home');
  await page.screenshot({ path: join(OUT, 'od-a2-home.png') });

  // 5. Reload keeps them.
  await page.reload({ waitUntil: 'networkidle' });
  await home.waitFor();
  check((await titles()).join('|') === nameTwo + '|' + nameOne, 'after a reload both are still listed');
  await page.locator('[data-project="' + idOne + '"] .int-cn').click();
  await shell.waitFor();
  await page.reload({ waitUntil: 'networkidle' });
  await shell.waitFor();
  check((await page.locator('.sp-proj b').textContent()) === nameOne, 'after a reload the project still opens with its name');
  await checkStages('after a reload');

  // 6. Delete from the card menu.
  await goHome();
  await page.locator('[data-feature="F121"].int-nav', { hasText: 'Projects' }).click();
  await page.getByRole('button', { name: 'Actions for ' + nameOne }).click();
  await settle();
  const menu = await page.getByRole('menu', { name: 'Actions for ' + nameOne }).evaluate((el) => {
    const r = el.getBoundingClientRect();
    const shown = [...el.querySelectorAll('[role="menuitem"]')].every((item) => {
      const b = item.getBoundingClientRect();
      return el.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2));
    });
    return { shown, inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] };
  });
  check(menu.shown && menu.inside, 'the card menu is on screen with nothing over it ' + JSON.stringify(menu));
  await page.screenshot({ path: join(OUT, 'od-a2-menu.png') });
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.locator('[data-project="' + idOne + '"]').waitFor({ state: 'detached' });
  check((await titles()).join('|') === nameTwo, 'Delete takes it off the list');
  await page.reload({ waitUntil: 'networkidle' });
  await home.waitFor();
  check(!(await titles()).includes(nameOne), 'after a reload it is still deleted');
  await page.goto(WEB + '/p/' + idOne + '/planning', { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: nameOne + ' is in Recently deleted' }).waitFor();
  pass('its link says it is in Recently deleted');
  check((await page.locator('button.sp-stage').count()) === 0, 'and shows no stages');

  // 7. Restart the app on the same data: still there, still deleted.
  await page.goto('about:blank');
  await stopApp();
  await startApp();
  await goHome();
  check((await titles()).join('|') === nameTwo, 'after a restart the list is the same');
  await page.locator('.int-rfoot button', { hasText: 'Recently deleted' }).click();
  await page.locator('[data-project="' + idOne + '"]').waitFor();
  check(((await page.locator('[data-project="' + idOne + '"] .int-gone').textContent()) ?? '').includes('30 days left'), 'Recently deleted keeps it with 30 days left');
  await page.screenshot({ path: join(OUT, 'od-a2-deleted.png') });

  // 8. Restore.
  await page.locator('[data-project="' + idOne + '"] button', { hasText: 'Restore' }).click();
  await page.locator('[data-project="' + idOne + '"]').waitFor({ state: 'detached' });
  pass('Restore takes it out of Recently deleted');
  await page.reload({ waitUntil: 'networkidle' });
  await home.waitFor();
  check((await titles()).join('|') === nameTwo + '|' + nameOne, 'after a reload the restored project is listed again, in its place');
  await page.locator('[data-project="' + idOne + '"] .int-cn').click();
  await shell.waitFor();
  await checkStages('after restore');

  // 9. Every call answered 200 (202 when the engine accepts a run), and the browser logged nothing.
  const bad = calls.filter(([, , status]) => status !== 200 && status !== 202);
  check(calls.length > 0 && bad.length === 0, calls.length + ' browser calls to /od and /api, all 200 or 202' + (bad.length ? ': ' + JSON.stringify(bad) : ''));
  check(calls.some(([m, p]) => m === 'POST' && p === '/od/api/projects') && calls.some(([m, p]) => m === 'POST' && p.endsWith('/init')), 'projects were created in the engine, then initialised on the server');
  check(!calls.some(([m]) => m === 'DELETE'), 'the engine was never asked to delete (its delete is permanent)');
  check(failed.length === 0, '0 failed requests' + (failed.length ? ': ' + failed.join(' | ') : ''));
  check(pageErrors.length === 0, '0 page errors' + (pageErrors.length ? ': ' + pageErrors.join(' | ') : ''));
  check(consoleErrors.length === 0, '0 console errors' + (consoleErrors.length ? ': ' + consoleErrors.join(' | ') : ''));

  // 10. Refusals, after the error counts (a browser logs a 404 as a console error).
  const post = (path, body) => fetch(WEB + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const short = await post('/api/projects/check', { domain: 'control', idea: 'too short' });
  check(short.status === 422 && (await short.json()).code === 'idea_too_short', 'the server refuses a short idea (422 idea_too_short)');
  const sample = await post('/api/projects/meranti-yard/init', { name: 'Mine' });
  check(sample.status === 409, 'the sample id cannot be taken (409)');
  const again = await post('/api/projects/' + idOne + '/init', { name: 'Another name' });
  check(again.status === 200 && (await again.json()).record.project.name === nameOne, 'init again changes nothing (200, same record)');
  await page.goto(WEB + '/p/no-such-project/planning', { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'This page does not exist' }).waitFor();
  check(calls.at(-1)[1] === '/od/api/projects/no-such-project' && calls.at(-1)[2] === 404, 'an unknown project link fails safely (engine 404)');
  check(!existsSync(join(data, 'projects', 'no-such-project')), 'and writes nothing');
  // Owner rule 12 Dec 2026 (replaces OD-A8): a demo link opens the sample; since 13 Dec every demo id opens its own project.
  for (const [path, lands] of [['/p/meranti-yard/design', '/p/meranti-yard/design'], ['/p/kenari-fleet/design', '/p/kenari-fleet/design']]) {
    await page.goto(WEB + path, { waitUntil: 'networkidle' });
    await page.waitForURL(WEB + lands);
    check((await page.locator('[data-screen="NOTHERE"], [data-screen="NOTFOUND"]').count()) === 0, path + ': opens the demo at ' + lands);
  }
  check(pageErrors.length === 0, 'still 0 page errors');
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
console.log('OD-A2 live proof passed. Screenshots and the app log are in tools/e2e/out/.');
