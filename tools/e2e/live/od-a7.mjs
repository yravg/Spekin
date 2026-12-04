// OD-A7 "Planning stages": the live proof (docs/handoff/real-app.md). Starts `npm run app` itself on
// free ports with a temporary data folder and the mock claude CLI first on PATH, then drives the real
// flow in a headless browser: create a project, Start planning, wait for the four artifacts, read them
// on S04 to S07, change an interview answer and re-run, accept the pitch, reload.
// Run with: node tools/e2e/live/od-a7.mjs   (needs: npx playwright install chromium; no real agent)
import { execFileSync, spawn } from 'node:child_process';
import { createWriteStream, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { engineWatch } from './engine-watch.mjs';

const answers = engineWatch('OD-A7');
const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const { chromium } = createRequire(join(ROOT, 'package.json'))('@playwright/test');
const OUT = join(ROOT, 'tools/e2e/out');
const MOCKS = join(ROOT, 'tools/e2e/live/mock');
const PORTS = { web: Number(process.env.OD_A7_WEB_PORT || 5217), api: Number(process.env.OD_A7_API_PORT || 9217), od: Number(process.env.OD_A7_OD_PORT || 9218) };
const WEB = 'http://127.0.0.1:' + PORTS.web;
const READY_MS = 20 * 60 * 1000; // the first run installs and builds the engine and the Rust server
const IDEA = 'Track steel tonnage against budget for every package, weekly.';
const ANSWER = 'Every Monday morning, before the site meeting.';
const SAMPLE = /Meranti|Kenari|Bakau|Variance|\bRina\b|Inc\. 2|r14\b|Saved 12:|1 designing/;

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
    console.error('FAIL  port ' + port + ' (' + name + ') is in use; stop what is on it or set OD_A7_' + name.toUpperCase() + '_PORT');
    process.exit(1);
  }
}

mkdirSync(OUT, { recursive: true });
const data = mkdtempSync(join(tmpdir(), 'spekin-od-a7-'));
const logFile = join(OUT, 'od-a7-app.log');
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
  page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));
  page.on('response', (r) => {
    const path = new URL(r.url()).pathname;
    if (path.startsWith('/od/') || path.startsWith('/api/')) calls.push([r.request().method(), path, r.status()]);
  });
  // A reload drops the open event stream; the browser reports that as aborted.
  page.on('requestfailed', (r) => r.failure()?.errorText !== 'net::ERR_ABORTED' && failed.push(r.url() + ' ' + r.failure()?.errorText));
  diagnose = async () => {
    await page.screenshot({ path: join(OUT, 'od-a7-fail.png') });
    console.error('page: ' + page.url());
    console.error('chat: ' + (await page.locator('.sp-chat').innerText().catch(() => '')).slice(-1200));
    console.error('work: ' + (await page.locator('section.sp-main').innerText().catch(() => '')).slice(0, 1200));
    console.error('last calls: ' + JSON.stringify(calls.slice(-12)));
    console.error('page errors: ' + JSON.stringify(pageErrors) + ' console: ' + JSON.stringify(consoleErrors));
  };

  const work = page.locator('section.sp-main');
  const screen = (id) => page.locator('section.sp-main[data-screen="' + id + '"]');
  const tab = (name) => work.getByRole('tab', { name, exact: true });
  const state = () => work.locator('[data-draft-state]').getAttribute('data-draft-state');
  const stageWords = async (stage) => (await page.locator('button.sp-stage[data-stage="' + stage + '"] .ss').innerText()).trim();
  const replies = page.locator('.sp-msgs .sp-ai[data-turn]');
  const ended = async () => (await replies.last().getAttribute('data-turn')) === 'succeeded' && (await page.locator('.sp-run').count()) === 0;
  const meter = async () => (await page.locator('.sp-meter').innerText()).replace(/\s+/g, ' ');
  const noSample = async (where) => {
    const found = SAMPLE.exec(await page.locator('body').innerText());
    check(!found, where + ' shows no sample data' + (found ? ' (found "' + found[0] + '")' : ''));
  };
  const noSideways = async (where) => {
    const [scroll, inner] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
    check(scroll <= inner + 2, where + ': no sideways scroll (' + scroll + ' <= ' + inner + ')');
  };
  const shot = (name) => page.screenshot({ path: join(OUT, 'od-a7-' + name + '.png') });

  // 1. A project through the dialog: it only creates, and Planning offers Start planning.
  await page.goto(WEB + '/spekin', { waitUntil: 'networkidle' });
  await page.locator('.int-sc', { hasText: 'Project control' }).click();
  const dialog = page.getByRole('dialog', { name: 'New project' });
  await dialog.locator('textarea').fill(IDEA);
  await dialog.locator('button', { hasText: 'Create project' }).click();
  await page.waitForURL(/\/p\/[^/]+\/planning$/);
  const id = page.url().split('/p/')[1].split('/')[0];
  const base = WEB + '/p/' + id + '/';
  await screen('S04').getByRole('button', { name: 'Start planning' }).waitFor();
  check((await work.locator('.ap-live-quote').innerText()) === IDEA, 'the empty Planning stage shows the idea and Start planning');
  check((await stageWords('planning')) === 'Not started', 'the stage bar says Planning is not started');
  check((await api('/od/api/runs?projectId=' + id)).runs.length === 0, 'nothing ran yet');
  await shot('empty');

  // 2. Start planning: the run streams in the planning chat and writes four drafts.
  await screen('S04').getByRole('button', { name: 'Start planning' }).click();
  await until('the chat shows what was asked', async () => (await page.locator('.sp-ub').first().innerText()) === 'Start planning');
  await until('the stage bar says Planning is in progress', async () => (await stageWords('planning')) === 'In progress');
  await shot('running');
  await until('the reply streamed into the chat', async () => (await replies.last().innerText()).includes('Wrote the interview, the decision log, the pitch and the specification as drafts'));
  await until('the run ended', ended);
  check((await replies.last().innerText()).includes('Write spec.md'), 'the chat names the step: Write spec.md');
  const files = (await api('/od/api/projects/' + id + '/files')).files.map((f) => f.name);
  check(['interview.md', 'decisions.md', 'pitch.md', 'spec.md'].every((f) => files.includes(f)), 'the engine holds the four files: ' + files.join(', '));
  await until('the stage bar says Planning is ready for review', async () => (await stageWords('planning')) === 'Ready for review');
  check((await stageWords('spec')) === 'Draft to review', 'and Specification has a draft to review');
  const stored = await api('/api/projects/' + id + '/stages');
  check(stored[0].text === 'Ready for review' && stored[1].text === 'Draft to review', 'the stages are the Rust server\'s');
  check((await api('/api/projects/' + id + '/planning')).accepted.length === 0, 'the model accepted nothing');
  // OD-A3b (ADR 0005): a local agent run records its tokens and charges no Spekin credits.
  await until('the top-bar meter shows 0 credits and the planning run\'s tokens', async () => { const m = await meter(); return m.includes('0 of 5,000') && /[1-9][\d,]* tokens/.test(m); });
  const tokensOf = (m) => Number((m.match(/([\d,]+) tokens/) || [, '0'])[1].replace(/,/g, ''));
  const firstTokens = tokensOf(await meter());

  // 3. S04, S05, S06 and S07 show the real files.
  await until('S04 shows the interview questions with the proposed answers', async () =>
    (await screen('S04').locator('[data-question]').count()) === 3 && (await work.getByRole('textbox', { name: 'Answer to Q1' }).inputValue()).startsWith('The project control lead'),
  );
  check((await screen('S04').innerText()).includes('Proposed answers for: ' + IDEA) && (await state()) === 'draft', 'S04 is a draft built from this idea');
  await noSample('S04');
  await noSideways('S04');
  await shot('s04');
  await tab('Decision log').click();
  await until('S05 shows the decision log', async () => (await screen('S05').innerText()).includes('D-001: The first user'));
  check(page.url() === base + 'planning?artifact=decisions' && (await state()) === 'draft', 'S05 has its own link and is a draft');
  await noSample('S05');
  await shot('s05');
  await tab('Pitch').click();
  await until('S06 shows the pitch', async () => (await screen('S06').locator('strong', { hasText: 'which package is over' }).count()) === 1);
  check((await screen('S06').innerText()).includes("<script>document.title = 'planted'</script>"), "the model's HTML is shown as text");
  check((await work.locator('script').count()) === 0 && (await page.title()) !== 'planted', 'and never runs');
  await noSample('S06');
  await shot('s06');
  await tab('Spec').click();
  await until('S07 shows the specification with its requirements', async () => (await screen('S07').locator('[data-req="R-002"]').count()) === 1);
  check(page.url() === base + 'spec' && (await screen('S07').innerText()).includes('2 requirements') && (await screen('S07').locator('table td').count()) === 4, 'S07 counts the requirements and draws the table');
  await noSample('S07');
  await noSideways('S07');
  await shot('s07');

  // 4. A changed answer re-runs and updates the others.
  await tab('Interview').click();
  await work.getByRole('textbox', { name: 'Answer to Q2' }).fill(ANSWER);
  check(await work.getByRole('button', { name: 'Accept draft' }).isDisabled(), 'a draft with an unsent change cannot be accepted');
  await work.getByRole('button', { name: 'Update planning (1 changed answer)' }).click();
  await until('the chat shows what was asked', async () => (await page.locator('.sp-ub').last().innerText()) === 'Update planning with 1 changed answer');
  await until('the update run ended', async () => (await replies.last().innerText()).includes('Updated the four planning drafts') && (await ended()));
  await until('the interview holds the new answer', async () => (await work.getByRole('textbox', { name: 'Answer to Q2' }).inputValue()) === ANSWER && (await work.getByRole('button', { name: 'Update planning', exact: true }).isDisabled()));
  await tab('Decision log').click();
  await until('the decision log follows it', async () => (await screen('S05').innerText()).includes(ANSWER));
  await tab('Spec').click();
  await until('the specification follows it', async () => (await screen('S07').innerText()).includes(ANSWER));
  await until('the second run is settled too: more tokens, still 0 credits', async () => { const m = await meter(); return m.includes('0 of 5,000') && tokensOf(m) > firstTokens; });

  // 5. Accept is the person's action and makes a Rust revision.
  await tab('Pitch').click();
  await work.getByRole('button', { name: 'Accept draft' }).click();
  await until('the pitch is accepted as r1', async () => (await state()) === 'accepted' && (await work.locator('[data-draft-state] .pill').innerText()) === 'Accepted r1');
  const accepted = (await api('/api/projects/' + id + '/planning')).accepted;
  check(accepted.length === 1 && accepted[0].artifact === 'pitch' && accepted[0].n === 1 && accepted[0].content.startsWith('# Pitch'), 'the server keeps pitch r1 and nothing else');
  check(JSON.stringify(await api('/api/projects/' + id + '/audit')).includes('accepted pitch.md as r1'), 'the audit trail names the accept');
  check((await work.getByRole('button', { name: /^Accept/ }).count()) === 0, 'there is nothing left to accept on it');
  await shot('accepted');

  // 6. A reload keeps everything.
  await page.reload({ waitUntil: 'networkidle' });
  await until('after a reload the pitch is still accepted as r1', async () => (await screen('S06').locator('[data-draft-state]').getAttribute('data-draft-state')) === 'accepted');
  check((await screen('S06').innerText()).includes('which package is over') && (await page.locator('.sp-ub').count()) === 2 && (await stageWords('planning')) === 'Ready for review', 'with its text, the chat and the stage bar');
  await tab('Interview').click();
  await until('and the updated interview', async () => (await work.getByRole('textbox', { name: 'Answer to Q2' }).inputValue()) === ANSWER);
  check((await api('/od/api/runs?projectId=' + id)).runs.length === 2, 'the reload started no run');

  // 7. A change typed in the planning chat leaves the accepted revision and shows the draft moved on.
  await page.getByRole('textbox', { name: 'Message composer' }).fill('Add the exchange rate to the pitch.');
  await page.getByRole('button', { name: 'Send' }).click();
  await until('the chat shows the typed words', async () => (await page.locator('.sp-ub').last().innerText()) === 'Add the exchange rate to the pitch.');
  await until('that run ended', async () => (await page.locator('.sp-ub').count()) === 3 && (await ended()));
  await tab('Pitch').click();
  await until('the pitch draft changed since r1', async () => (await state()) === 'changed' && (await screen('S06').innerText()).includes('Asked: Add the exchange rate'));
  check((await api('/api/projects/' + id + '/planning')).accepted[0].n === 1, 'the accepted pitch is still r1');
  await work.getByRole('button', { name: 'Accept as r2' }).click();
  await until('accepting again makes r2', async () => (await work.locator('[data-draft-state] .pill').innerText()) === 'Accepted r2');
  for (const name of ['Interview', 'Decision log', 'Spec']) {
    await tab(name).click();
    await work.getByRole('button', { name: 'Accept draft' }).click();
    await until(name + ' is accepted', async () => (await state()) === 'accepted');
  }
  await until('with all four accepted the stage bar says Planning is ready', async () => (await stageWords('planning')) === 'Ready' && (await stageWords('spec')) === 'Accepted r1');
  await page.setViewportSize({ width: 1024, height: 768 });
  await noSideways('S07 at 1024');
  await shot('s07-1024');
  await page.setViewportSize({ width: 1440, height: 900 });
  check((await api('/api/projects/' + id + '/runs/active')).length === 0, 'the ledger holds nothing open');

  // 8. Nothing went wrong underneath.
  const bad = calls.filter(([, , status]) => status !== 200 && status !== 202);
  check(calls.length > 0 && bad.length === 0, calls.length + ' browser calls to /od and /api, all 200 or 202' + (bad.length ? ': ' + JSON.stringify(bad) : ''));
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
console.log('OD-A7 live proof passed. Screenshots and the app log are in tools/e2e/out/.');
