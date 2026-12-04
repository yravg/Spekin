// OD-A4 "Edit, alternatives, review": the live proof (docs/handoff/real-app.md). Starts `npm run app`
// itself on free ports with a temporary data folder and the mock claude CLI first on PATH, then drives
// the real flow in a headless browser: a run draws a frame; an element is picked in the sandboxed
// preview and changed, dismissed, changed again and applied; three takes are written beside the page
// and one is picked; Compare accepts, rejects and reverts through the Rust server; a reload keeps all
// of it. Nothing is accepted by a run, local runs cost no Spekin credits, and take files are never frames.
// Run with: node tools/e2e/live/od-a4.mjs   (needs: npx playwright install chromium; no real agent)
import { execFileSync, spawn } from 'node:child_process';
import { createWriteStream, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { engineWatch } from './engine-watch.mjs';

const answers = engineWatch('OD-A4');
const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const { chromium } = createRequire(join(ROOT, 'package.json'))('@playwright/test');
const OUT = join(ROOT, 'tools/e2e/out');
const MOCKS = join(ROOT, 'tools/e2e/live/mock');
const PORTS = { web: Number(process.env.OD_A4_WEB_PORT || 5241), api: Number(process.env.OD_A4_API_PORT || 9241), od: Number(process.env.OD_A4_OD_PORT || 9242) };
const WEB = 'http://127.0.0.1:' + PORTS.web;
const READY_MS = 20 * 60 * 1000; // the first run installs and builds the engine and the Rust server
const IDEA = 'A one-screen budget tracker for the weekly cost review.';
const CHANGE = 'Spend by package';
const AGAIN = 'Package spend this week';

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
    console.error('FAIL  port ' + port + ' (' + name + ') is in use; stop what is on it or set OD_A4_' + name.toUpperCase() + '_PORT');
    process.exit(1);
  }
}

mkdirSync(OUT, { recursive: true });
const data = mkdtempSync(join(tmpdir(), 'spekin-od-a4-'));
const logFile = join(OUT, 'od-a4-app.log');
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

let browser;
let failure = null;
let diagnose = async () => {};
try {
  console.log('npm run app  (web ' + PORTS.web + ', api ' + PORTS.api + ', engine ' + PORTS.od + ', data ' + data + ', mock claude first on PATH)');
  await startApp();
  const claude = (await api('/od/api/agents')).agents.find((a) => a.id === 'claude');
  // Never let a proof spend a real agent's tokens.
  check(claude?.available === true && claude.path === join(MOCKS, 'claude'), 'the engine runs the mock claude: ' + claude?.path);

  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await answers.watch(context);
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  const calls = [];
  const failed = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text() + ' ' + (m.location().url ?? '')));
  const runRequests = [];
  page.on('request', (r) => r.method() === 'POST' && new URL(r.url()).pathname === '/od/api/runs' && runRequests.push(r.postDataJSON()));
  page.on('response', (r) => {
    const path = new URL(r.url()).pathname;
    if (path.startsWith('/od/') || path.startsWith('/api/')) calls.push([r.request().method(), path, r.status()]);
  });
  // A reload, or a frame replaced while it loads, drops requests; the browser reports that as aborted.
  page.on('requestfailed', (r) => r.failure()?.errorText !== 'net::ERR_ABORTED' && failed.push(r.url() + ' ' + r.failure()?.errorText));
  diagnose = async () => {
    await page.screenshot({ path: join(OUT, 'od-a4-fail.png') });
    console.error('page: ' + page.url());
    console.error('main: ' + (await page.locator('.sp-main').innerText().catch(() => '')).slice(0, 1500));
    console.error('chat: ' + (await page.locator('.sp-chat').innerText().catch(() => '')).slice(-800));
    console.error('last calls: ' + JSON.stringify(calls.slice(-14)));
    console.error('page errors: ' + JSON.stringify(pageErrors) + ' console: ' + JSON.stringify(consoleErrors));
  };

  const replies = page.locator('.sp-msgs .sp-ai[data-turn]');
  const frame = page.locator('.can-fr[data-frame="index.html"]');
  const inFrame = page.frameLocator('.can-fr[data-frame="index.html"] iframe');
  const preview = page.frameLocator('.ap-live-preview iframe');
  const main = page.locator('.sp-main');
  const pending = page.locator('[data-pending="index.html"]');
  const press = (name) => main.getByRole('button', { name, exact: true }).click();
  const view = (name) => page.getByRole('group', { name: 'View' }).getByRole('button', { name }).click();
  const send = async (text) => {
    await page.getByRole('textbox', { name: 'Message composer' }).fill(text);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
  };
  const noSideways = async (where) => {
    const [scroll, inner] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
    check(scroll <= inner + 2, where + ': no sideways scroll (' + scroll + ' <= ' + inner + ')');
  };

  // 1. A project and its first frame.
  await page.goto(WEB + '/spekin', { waitUntil: 'networkidle' });
  await page.locator('.int-sc.lead').click();
  const dialog = page.getByRole('dialog', { name: 'New project' });
  await dialog.locator('textarea').fill(IDEA);
  await dialog.locator('button', { hasText: 'Create project' }).click();
  await page.waitForURL(/\/p\/[^/]+\/planning$/);
  const id = page.url().split('/p/')[1].split('/')[0];
  const file = async (name = 'index.html') => (await fetch(WEB + '/od/api/projects/' + id + '/raw/' + name, { cache: 'no-store' })).text();
  const versions = async () => (await api('/od/api/projects/' + id + '/files/index.html/versions?bootstrap=0')).versions;
  const frames = () => api('/api/projects/' + id + '/frames');
  const accepted = async () => (await frames()).frames.find((f) => f.path === 'index.html')?.revisions ?? [];
  const idle = () => until('the run has ended and settled', async () => (await page.locator('.sp-run').count()) === 0 && (await api('/api/projects/' + id + '/runs/active')).length === 0);

  await page.goto(WEB + '/p/' + id + '/design', { waitUntil: 'networkidle' });
  await send('Draw the tracker.');
  await until('the run draws one draft frame', async () => (await inFrame.locator('#title').innerText()) === 'Budget tracker v1' && (await frame.locator('.can-fh .r').innerText()) === 'r1');
  await idle();
  check((await accepted()).length === 0, 'the run accepted nothing');

  // 2. S32: pick the heading in the sandboxed preview and change it.
  await view('Preview');
  await press('Edit element');
  await until('the picking preview is ready', async () => (await page.locator('.ap-live-pickhint').innerText()) === 'Click a part of the page.');
  check((await page.locator('.ap-live-preview iframe').getAttribute('sandbox')) === 'allow-scripts', 'the preview that can be picked from is sandboxed: scripts only, no origin');
  // The bridge turns picking on when it hears the app; a click before that reaches the page only.
  await until('a click on the heading selects it', async () => {
    await preview.locator('#title').click();
    return (await page.locator('.ap-live-ask p').innerText()).includes('h1');
  });
  const outline = await page.locator('.ap-live-outline').boundingBox();
  const heading = await preview.locator('#title').boundingBox();
  check(Math.abs(outline.x - heading.x) <= 3 && Math.abs(outline.y - heading.y) <= 3 && Math.abs(outline.width - heading.width) <= 3, 'the outline sits on the element (' + Math.round(outline.x) + ',' + Math.round(outline.y) + ' ' + Math.round(outline.width) + 'px wide)');
  const ask = page.locator('.ap-live-ask');
  const askBox = await ask.boundingBox();
  check(askBox.y >= heading.y + heading.height || askBox.y + askBox.height <= heading.y, 'the question does not cover the element');
  check(await ask.getByRole('button', { name: 'Send change' }).isDisabled(), 'Send change is off while the field is empty');
  await page.keyboard.press('Escape');
  await until('Escape closes the question', async () => (await ask.count()) === 0);
  await preview.locator('#title').click();
  await ask.getByRole('textbox', { name: 'What should change about this element?' }).fill(CHANGE);
  // The question rises in like the app's other dialogs: the picture waits for it.
  await ask.evaluate((e) => Promise.all(e.getAnimations().map((a) => a.finished)));
  const shown = await ask.boundingBox();
  const area = await page.locator('.ap-live-preview').boundingBox();
  check(shown.x >= area.x && shown.y >= area.y && shown.x + shown.width <= area.x + area.width && shown.y + shown.height <= area.y + area.height, 'the question is inside the preview');
  await page.screenshot({ path: join(OUT, 'od-a4-ask.png') });
  await page.keyboard.press('Enter');
  await until('the edit run changes only that element and offers Apply or Dismiss', async () => (await pending.innerText()).includes('draft r2 from your edit') && (await preview.locator('#title').innerText()) === CHANGE, 90_000);
  await idle();
  check((await preview.locator('#spent').innerText()).includes('1,200'), 'the rest of the page is as it was');
  check((await replies.last().innerText()).includes('Changed only body > h1:nth-of-type(1).'), 'the agent got the CSS path and the outer HTML of the element');
  const sent = runRequests.at(-1);
  check(sent.commentAttachments?.length === 1 && sent.commentAttachments[0].selector === 'body > h1:nth-of-type(1)' && sent.currentPrompt.includes('<h1 id="title">Budget tracker v1</h1>'), 'the run carries the marked element as OpenDesign sends it (commentAttachments)');
  check((await page.locator('.sp-ub').last().innerText()) === 'Change the h1 “Budget tracker v1” in index.html: ' + CHANGE, 'the chat keeps the words of the person, not the context');
  await page.screenshot({ path: join(OUT, 'od-a4-pending.png') });

  // 3. Dismiss puts the previous draft back.
  await pending.getByRole('button', { name: 'Dismiss' }).click();
  await until('Dismiss restores the draft from before the edit', async () => (await pending.count()) === 0 && (await file()).includes('Budget tracker v1') && !(await file()).includes(CHANGE) && (await preview.locator('#title').innerText()) === 'Budget tracker v1');
  check((await versions()).length === 3 && (await versions()).find((v) => v.current).source === 'restore', 'as draft r3, written by the engine as a restore');

  // 4. Edit again; the bar survives a reload; Apply keeps the draft.
  await press('Edit element');
  await until('the second pick opens the question', async () => {
    await preview.locator('#title').click();
    return (await ask.count()) === 1;
  });
  await ask.getByRole('textbox', { name: 'What should change about this element?' }).fill(AGAIN);
  await ask.getByRole('button', { name: 'Send change' }).click();
  await until('the second edit is offered', async () => (await pending.innerText()).includes('draft r4 from your edit'), 90_000);
  await idle();
  await page.reload({ waitUntil: 'networkidle' });
  await until('after a reload the edit still waits for Apply or Dismiss', async () => (await pending.innerText()).includes('draft r4 from your edit'));
  await pending.getByRole('button', { name: 'Apply' }).click();
  await until('Apply keeps the draft', async () => (await pending.count()) === 0 && (await file()).includes(AGAIN) && (await inFrame.locator('#title').innerText()) === AGAIN);
  check((await accepted()).length === 0, 'Apply and Dismiss accept nothing');

  // 5. S31: three takes, side by side; the page stays; pick one.
  await page.locator('.sp-tool').getByRole('button', { name: 'Takes', exact: true }).click();
  const takeCards = page.locator('.ap-live-take');
  await until('the takes view shows the current draft alone', async () => (await takeCards.count()) === 1);
  check((await page.locator('.ap-live-asktakes b').innerText()) === '3', '3 takes are asked for by default');
  await page.getByRole('textbox', { name: 'What should the takes try?' }).fill('bolder headings');
  await press('Make takes');
  await until('three takes appear beside the current draft', async () => (await takeCards.count()) === 4 && (await page.locator('.sp-run').count()) === 0, 90_000);
  const takeTitles = [];
  for (let i = 0; i < 4; i++) takeTitles.push(await page.frameLocator('.ap-live-take:nth-child(' + (i + 1) + ') iframe').locator('#title').innerText());
  check(JSON.stringify(takeTitles) === JSON.stringify([AGAIN, 'Take 1', 'Take 2', 'Take 3']), 'current draft and takes: ' + takeTitles.join(' | '));
  check((await file()).includes(AGAIN), 'the page itself is unchanged by the takes run');
  const names = (await api('/od/api/projects/' + id + '/files')).files.map((f) => f.name).filter((n) => n.endsWith('.html')).sort();
  check(names.filter((n) => /^index\.take-[a-z0-9]+-[123]\.html$/.test(n)).length === 3, 'each take is its own file: ' + names.join(', '));
  const boxes = await takeCards.evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; }));
  const overlap = boxes.some((a, i) => boxes.some((b, j) => i < j && a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]));
  check(!overlap, 'the takes do not overlap');
  await noSideways('takes');
  await page.screenshot({ path: join(OUT, 'od-a4-takes.png') });
  await press('Keep take 2');
  await until('take 2 becomes the next draft of the page', async () => (await file()).includes('Take 2') && (await main.innerText()).includes('Take 2 is now draft r5 of index.html'));
  check((await api('/od/api/projects/' + id + '/files')).files.filter((f) => /\.take-/.test(f.name)).length === 3, 'all three takes are kept');
  await view('Canvas');
  await until('the board has one frame: takes are never frames', async () => (await page.locator('.can-fr').count()) === 1 && (await frame.locator('button[aria-label="Open takes of index.html"]').innerText()) === '3 takes' && (await inFrame.locator('#title').innerText()) === 'Take 2');

  // 6. S33: compare and decide.
  await view('Compare');
  const left = page.getByRole('combobox', { name: 'Left side' });
  const right = page.getByRole('combobox', { name: 'Right side' });
  await until('Compare shows the draft before and the latest draft, with the changed lines', async () => {
    const added = await page.locator('.ap-live-diff li[data-kind="add"]').allInnerTexts();
    return (await right.locator('option:checked').innerText()) === 'Draft r5' && (await left.locator('option:checked').innerText()) === 'Draft r4' && added.join('\n').includes('Take 2');
  });
  await until('both sides draw their page', async () => (await page.frameLocator('.ap-live-side[data-side="left"] iframe').locator('#title').innerText()) === AGAIN && (await page.frameLocator('.ap-live-side[data-side="right"] iframe').locator('#title').innerText()) === 'Take 2');
  check((await page.locator('.ap-live-side iframe').evaluateAll((els) => els.every((e) => e.getAttribute('sandbox') === 'allow-scripts'))), 'both sides are sandboxed');
  await noSideways('compare');
  const sides = await page.locator('.ap-live-side').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top }; }));
  check(sides[0].right <= sides[1].left && Math.abs(sides[0].top - sides[1].top) < 2, 'side by side, without overlap');
  await press('Accept draft r5 as r1');
  await until('Accept makes revision r1 in the Rust server', async () => (await accepted()).length === 1 && (await main.innerText()).includes('index.html is accepted as r1.'));
  check((await accepted())[0].content === (await file()), 'r1 is the page as shown');
  await page.screenshot({ path: join(OUT, 'od-a4-accepted.png') });

  // 6b. Another draft, rejected.
  await send('Try the second version. [mock:v2]');
  await idle();
  await until('the new draft is on the right, the accepted page on the left', async () => (await right.locator('option:checked').innerText()) === 'Draft r6' && (await left.locator('option:checked').innerText()) === 'Accepted r1 (current)');
  await press('Reject draft r6');
  await until('Reject records the decision and makes no revision', async () => (await accepted()).length === 1 && (await page.locator('.ap-live-log').innerText()).includes('rejected draft r6 of index.html; no revision made'));
  check((await file()).includes('Budget tracker v2'), 'and the draft stays on disk');

  // 6c. A second accepted revision (take 3, kept as the next draft), then Revert to the first.
  await page.locator('.sp-tool').getByRole('button', { name: 'Takes (3)' }).click();
  await press('Keep take 3');
  await until('take 3 becomes draft r7', async () => (await main.innerText()).includes('Take 3 is now draft r7 of index.html'));
  await view('Compare');
  await until('Compare offers r7 against the accepted page', async () => (await right.locator('option:checked').innerText()) === 'Draft r7' && (await page.frameLocator('.ap-live-side[data-side="right"] iframe').locator('#title').innerText()) === 'Take 3');
  await press('Accept draft r7 as r2');
  await until('a second accept makes r2', async () => (await accepted()).length === 2);
  await press('Revert to r1');
  await until('Revert makes r3 holding r1 and puts that page back', async () => {
    const all = await accepted();
    return all.length === 3 && all[2].content === all[0].content && (await file()) === all[0].content && (await main.innerText()).includes('accepted as r3');
  });
  await view('Canvas');
  await until('the board shows the page as accepted r3', async () => (await frame.locator('.can-fh .dt').innerText()) === 'Accepted r3' && (await inFrame.locator('#title').innerText()) === 'Take 2');

  // 7. A reload keeps everything.
  await page.reload({ waitUntil: 'networkidle' });
  await until('after a reload the frame is accepted r3 with its takes', async () => (await frame.locator('.can-fh .dt').innerText()) === 'Accepted r3' && (await frame.locator('button[aria-label="Open takes of index.html"]').innerText()) === '3 takes' && (await page.locator('.sp-cvt').innerText()).includes('1 frame · 1 accepted'));
  check((await page.locator('.sp-ub').allInnerTexts()).includes('Make 3 takes of index.html: bolder headings'), 'and the conversation');
  check((await pending.count()) === 0, 'and no edit waits for an answer');
  await view('Compare');
  await until('after a reload Compare lists the three revisions and the decisions', async () => {
    const history = await page.locator('.ap-live-history li b').allInnerTexts();
    const actions = await page.locator('.ap-live-log li').evaluateAll((els) => els.map((e) => e.getAttribute('data-action')));
    return history.join() === 'r3,r2,r1' && actions.join() === 'revert,accept,reject,accept';
  });
  await page.screenshot({ path: join(OUT, 'od-a4-review.png'), fullPage: true });
  await page.locator('.ap-live-history').scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(OUT, 'od-a4-history.png') });
  await page.locator('.sp-tool').getByRole('button', { name: 'Takes (3)' }).click();
  await until('and the takes are still side by side', async () => (await takeCards.count()) === 4);

  // 8. Money, audit and errors.
  const usage = await api('/api/projects/' + id + '/usage');
  check(usage.used === 0 && usage.reserved === 0 && usage.outside.runs === 5, 'five local runs, 0 Spekin credits used or held');
  const audit = (await api('/api/projects/' + id + '/audit')).entries.filter((e) => e.target_id === 'frame:index.html');
  check(audit.map((e) => e.action).join() === 'accept,reject,accept,revert', 'exactly one audit entry for each decision');
  const bad = calls.filter(([, , status]) => status !== 200 && status !== 202 && status !== 304);
  check(calls.length > 0 && bad.length === 0, calls.length + ' browser calls to /od and /api, all 200, 202 or 304' + (bad.length ? ': ' + JSON.stringify(bad) : ''));
  check(failed.length === 0, '0 failed requests' + (failed.length ? ': ' + failed.join(' | ') : ''));
  check(pageErrors.length === 0, '0 page errors' + (pageErrors.length ? ': ' + pageErrors.join(' | ') : ''));
  check(consoleErrors.length === 0, '0 console errors' + (consoleErrors.length ? ': ' + consoleErrors.join(' | ') : ''));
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
console.log('OD-A4 live proof passed. Screenshots and the app log are in tools/e2e/out/.');
