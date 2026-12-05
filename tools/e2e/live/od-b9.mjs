// OD-B9 "One writer for a run": the live proof (docs/handoff/real-app.md, OD-B9). Starts `npm run app`
// itself on free-standing ports with a temporary data folder and the mock claude, in the mode
// SPEKIN_ENGINE_RUNS names (daemon by default; rust needs SPEKIN_ENGINE_ROUTES=rust, the default).
//   1. The Rust server says whether it takes a start: with rust, a plain project's first turn and
//      (OD-B19) a Spekin project's (made with metadata, on the OD Next path), never a turn it does not
//      compose at 100% (a reference to a file that is not in the project: the freeze refuses it,
//      OD-B21; an OD Next deck turn until OD-B20), and
//      nothing at all with daemon.
//   2. Spekin's chat on a plain project: the reply streams in, the run ends succeeded, and the daemon
//      reads the turn back from the shared database and the run folder (one writer, both readers).
//   3. Spekin's Home idea (a project with metadata): OD-B19 moved it to Rust with rust; the daemon's
//      with daemon.
//   4. Stop: a slow run on a plain project is stopped through the app by the server that owns it.
//   5. Counts which server answered each run start, 0 page errors, and Ctrl+C leaves no process
//      (the agent the Rust server spawned included).
// Fictional content only. Ports OD_B9_{WEB,API,OD}_PORT (5411, 9411, 9412).
// Run: SPEKIN_ENGINE_RUNS=rust node tools/e2e/live/od-b9.mjs, then SPEKIN_ENGINE_RUNS=daemon.
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { createRequire } from 'node:module';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { engineMode, engineWatch } from './engine-watch.mjs';

const answers = engineWatch('OD-B9');
const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const { chromium } = createRequire(join(ROOT, 'package.json'))('@playwright/test');
const OUT = join(ROOT, 'tools/e2e/out');
const MOCKS = join(ROOT, 'tools/e2e/live/mock');
const PORTS = { web: Number(process.env.OD_B9_WEB_PORT || 5411), api: Number(process.env.OD_B9_API_PORT || 9411), od: Number(process.env.OD_B9_OD_PORT || 9412) };
const WEB = 'http://127.0.0.1:' + PORTS.web;
const API = 'http://127.0.0.1:' + PORTS.api;
const OD = 'http://127.0.0.1:' + PORTS.od;
const READY_MS = 20 * 60 * 1000;
const runsMode = process.env.SPEKIN_ENGINE_RUNS || 'daemon';
const rustRuns = runsMode === 'rust';
if (!['daemon', 'rust'].includes(runsMode)) throw new Error('SPEKIN_ENGINE_RUNS must be daemon or rust');

const pass = (s) => console.log('PASS  ' + s);
const note = (s) => console.log('NOTE  ' + s);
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
    console.error('FAIL  port ' + port + ' (' + name + ') is in use; stop what is on it or set OD_B9_' + name.toUpperCase() + '_PORT');
    process.exit(1);
  }
}

mkdirSync(OUT, { recursive: true });
const data = mkdtempSync(join(tmpdir(), 'spekin-od-b9-'));
const logFile = join(OUT, 'od-b9-app.log');
const log = createWriteStream(logFile);
const env = { ...process.env, PATH: MOCKS + delimiter + process.env.PATH, SPEKIN_DATA: data, SPK_WEB_PORT: String(PORTS.web), SPK_API_PORT: String(PORTS.api), SPEKIN_OD_PORT: String(PORTS.od), SPEKIN_CLOUD: 'off', SPEKIN_ENGINE_ROUTES: engineMode, SPEKIN_ENGINE_RUNS: runsMode };
delete env.DATABASE_URL;
delete env.CLAUDE_BIN;
let output = '';
let running = null;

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
  pass('npm run app is ready after ' + Math.round((Date.now() - started) / 1000) + ' s (SPEKIN_ENGINE_ROUTES=' + engineMode + ', SPEKIN_ENGINE_RUNS=' + runsMode + ')');
}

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
  check(app.ended !== null && left.length === 0, 'Ctrl+C stops npm run app and leaves no process' + (left.length ? ': ' + left.map((p) => p.command).join(' | ') : ''));
}

/** One request with node:http, so a Host or Origin of the proof's choosing is really sent. `head`
 * stops at the first bytes of a stream that does not end by itself. */
function call(base, path, { method = 'GET', headers = {}, body, head = false } = {}) {
  const url = new URL(base);
  const text = body === undefined ? null : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { host: url.hostname, port: url.port, path, method, headers: { ...(text === null ? {} : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) }), ...headers } },
      (res) => {
        const chunks = [];
        const done = () => {
          const bytes = Buffer.concat(chunks);
          let json = null;
          try {
            json = JSON.parse(bytes.toString('utf8'));
          } catch {}
          resolve({ status: res.statusCode, headers: res.headers, bytes, json, who: res.headers['x-spekin-engine'] === 'rust' ? 'rust' : 'daemon' });
        };
        res.on('data', (c) => {
          chunks.push(c);
          if (head) {
            done();
            req.destroy();
          }
        });
        res.on('end', done);
      },
    );
    req.on('error', reject);
    req.setTimeout(60_000, () => req.destroy(new Error('timeout ' + path)));
    if (text !== null) req.write(text);
    req.end();
  });
}
/** The daemon itself (its paths have no /od), the Rust server itself, and the app's proxy. */
const daemon = (path, options) => call(OD, path.replace(/^\/od/, ''), options);
const rust = (path, options) => call(API, path, options);
async function app(path, options = {}) {
  const r = await call(WEB, path, options);
  answers.fetched(options.method ?? 'GET', WEB + path, { headers: Object.entries(r.headers) });
  return r;
}
async function ok(answer, what) {
  const r = await answer;
  if (r.status >= 300) throw new Error(what + ': HTTP ' + r.status + ' ' + r.bytes.toString().slice(0, 300));
  return r;
}
async function until(what, test, ms = 60_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await test().catch(() => false)) return pass(what);
    await sleep(250);
  }
  throw new Error('timed out: ' + what);
}

/** A plain project: no metadata, skill, design system or pending prompt, as the engine's API makes it. */
const plain = (id) => ok(daemon('/api/projects', { method: 'POST', body: { id, conversationId: id + '-chat', name: id } }), 'make ' + id);
const turn = (id, text) => {
  const message = randomUUID();
  return { agentId: 'claude', projectId: id, conversationId: id + '-chat', message: '## user\n' + text, currentPrompt: text, userMessageId: randomUUID(), assistantMessageId: message, clientRequestId: message, sessionMode: 'design' };
};
const runStatus = async (runId) => (await ok(app('/od/api/runs/' + runId), 'read the run')).json.status;

let failure = null;
let browser = null;
const starts = { rust: 0, daemon: 0 };
try {
  await startApp();

  // 1. Who takes a start, asked of the Rust server directly.
  await plain('b9-plain');
  await plain('b9-stop');
  await ok(daemon('/api/projects', { method: 'POST', body: { id: 'b9-spekin', conversationId: 'b9-spekin-chat', name: 'b9-spekin', metadata: { kind: 'prototype' } } }), 'make b9-spekin');
  const ask = async (body) => (await ok(rust('/od/api/spekin/served-run-start', { method: 'POST', body }), 'served-run-start')).json;
  const plainAnswer = await ask(turn('b9-plain', 'Make a gate log page'));
  check(plainAnswer.served === rustRuns, 'a plain first turn is ' + (rustRuns ? 'taken by Rust' : 'left to the daemon: ' + plainAnswer.reason));
  const spekinAnswer = await ask(turn('b9-spekin', 'Make a gate log page'));
  // OD-B19: a Spekin project's turn is Rust's with rust (it was the daemon's until OD-B18).
  check(spekinAnswer.served === rustRuns, 'a Spekin project (with metadata) is ' + (rustRuns ? 'taken by Rust' : 'left to the daemon: ' + spekinAnswer.reason));
  // OD-B21: a reference to a file that is in the project is Rust's. This file is not, so the freeze
  // refuses it and the turn stays the daemon's (the same automatic fallback the daemon takes).
  const attachedAnswer = await ask({ ...turn('b9-spekin', 'Use this photo of the gate'), attachments: ['references/gate.png'] });
  check(attachedAnswer.served === false, 'a reference to a missing file is left to the daemon: ' + attachedAnswer.reason);
  const direct = await rust('/od/api/runs', { method: 'POST', body: { ...turn('b9-spekin', 'Use this photo of the gate'), attachments: ['references/gate.png'] } });
  check(direct.status === 501, 'and a start Rust does not take is refused when sent to it directly (501)');

  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  answers.watch(context);
  const page = await context.newPage();
  const pageErrors = [];
  const failed = [];
  page.on('pageerror', (e) => pageErrors.push(e.message.slice(0, 200)));
  page.on('response', (r) => {
    const { pathname } = new URL(r.url());
    const who = r.headers()['x-spekin-engine'] === 'rust' ? 'rust' : 'daemon';
    if (r.request().method() === 'POST' && pathname === '/od/api/runs') starts[who]++;
    if (pathname.startsWith('/od/api/runs') && r.status() >= 400) failed.push(r.status() + ' ' + who + ' ' + r.request().method() + ' ' + pathname);
  });
  const replies = page.locator('.sp-msgs .sp-ai[data-turn]');
  const send = async (text) => {
    await page.getByRole('textbox', { name: 'Message composer' }).fill(text);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
  };

  // 2. Spekin's chat on the plain project.
  await page.goto(WEB + '/p/b9-plain/design', { waitUntil: 'networkidle' });
  await send('Make a gate log page');
  await until('the reply streamed into Spekin\'s chat', async () => (await replies.last().innerText()).includes('Drew the budget tracker as index.html'));
  await until('the run ended succeeded', async () => (await replies.last().getAttribute('data-turn')) === 'succeeded');
  check(starts.rust === (rustRuns ? 1 : 0) && starts.daemon === (rustRuns ? 0 : 1), 'the plain turn was started by ' + (rustRuns ? 'Rust' : 'the daemon') + ' (rust ' + starts.rust + ', daemon ' + starts.daemon + ')');
  await page.screenshot({ path: join(OUT, 'od-b9-plain-' + runsMode + '.png') });
  const runs = (await ok(daemon('/api/runs?projectId=b9-plain'), 'the daemon lists the runs')).json.runs ?? [];
  const messages = (await ok(daemon('/api/projects/b9-plain/conversations/b9-plain-chat/messages'), 'the daemon reads the turn')).json.messages ?? [];
  const reply = messages.find((m) => m.role === 'assistant');
  check(reply && reply.content.includes('Drew the budget tracker as index.html') && reply.runStatus === 'succeeded', 'the daemon reads the reply back from the database: ' + JSON.stringify({ runStatus: reply?.runStatus, events: reply?.events?.length }));
  check(existsSync(join(data, 'od', 'projects', 'b9-plain', 'index.html')), 'the agent wrote index.html in the project folder');
  const runId = reply.runId;
  check(existsSync(join(data, 'od', 'runs', runId, 'events.jsonl')) && existsSync(join(data, 'od', 'runs', runId, 'state.json')), 'the run folder has events.jsonl and state.json');
  note('the daemon lists ' + runs.length + ' run(s) of b9-plain while it ' + (rustRuns ? 'did not start it' : 'started it'));
  const replay = await ok(app('/od/api/runs/' + runId + '/events', { head: false }), 'replay the run');
  check(replay.bytes.toString().includes('event: end'), 'the run replays to its end through the app (answered by ' + replay.who + ')');

  // 3. Spekin's Home idea: a project with metadata, Rust's with rust since OD-B19.
  const before = { ...starts };
  await page.goto(WEB + '/spekin', { waitUntil: 'networkidle' });
  await page.locator('.int-comp textarea').fill('A gate log for the Meranti yard');
  await page.getByRole('button', { name: 'Start' }).click();
  await page.waitForURL(/\/p\/[^/]+\/design$/);
  await until('the Home idea run ended succeeded', async () => (await replies.last().getAttribute('data-turn')) === 'succeeded', 120_000);
  const homeBy = rustRuns ? 'rust' : 'daemon';
  check(starts[homeBy] === before[homeBy] + 1 && starts.rust + starts.daemon === before.rust + before.daemon + 1, 'the Home idea run was started by ' + (rustRuns ? 'Rust' : 'the daemon'));

  // 4. Stop, through the app: the server that owns the run stops it.
  const slow = await ok(app('/od/api/runs', { method: 'POST', body: turn('b9-stop', 'Talk slowly [mock:slow]') }), 'start the slow run');
  starts[slow.who]++;
  check(slow.who === (rustRuns ? 'rust' : 'daemon'), 'the slow run was started by ' + slow.who);
  const slowId = slow.json.runId;
  await until('the slow run is running', async () => (await runStatus(slowId)) === 'running');
  const stop = await ok(app('/od/api/runs/' + slowId + '/cancel', { method: 'POST', body: {} }), 'stop the run');
  check(stop.who === (rustRuns ? 'rust' : 'daemon'), 'Stop was answered by ' + stop.who);
  await until('the slow run ended canceled', async () => (await runStatus(slowId)) === 'canceled', 15_000);
  const agentsLeft = processes().filter((p) => p.command.includes('mock/claude') && p.command.includes('b9-stop'));
  check(agentsLeft.length === 0, 'no agent process is left after Stop');

  note('run starts: rust ' + starts.rust + ', daemon ' + starts.daemon);
  check(starts.rust === (rustRuns ? 3 : 0), 'Rust started ' + starts.rust + ' run(s), as SPEKIN_ENGINE_RUNS=' + runsMode + ' says');
  check(failed.length === 0, 'no run call failed in the browser' + (failed.length ? ': ' + failed.join(' ; ') : ''));
  check(pageErrors.length === 0, 'Spekin\'s screens: 0 page errors' + (pageErrors.length ? ': ' + pageErrors.join(' | ') : ''));
  const [scroll, inner] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  check(scroll <= inner + 2, 'no sideways scroll (' + scroll + ' <= ' + inner + ')');
} catch (error) {
  failure = error;
} finally {
  await browser?.close();
  try {
    await stopApp();
  } catch (error) {
    failure ??= error;
  }
  log.end();
  rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

if (failure) {
  console.error('FAIL  ' + failure.message);
  console.error('app log: ' + logFile);
  console.error(output.split('\n').slice(-30).join('\n'));
  process.exit(1);
}
answers.report();
console.log('[OD-B9] run starts with SPEKIN_ENGINE_RUNS=' + runsMode + ': rust ' + starts.rust + ', daemon ' + starts.daemon);
console.log('OD-B9 live proof passed. Screenshots and the app log are in tools/e2e/out/.');
