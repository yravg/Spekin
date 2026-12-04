// OD-B8 "Runs and streaming in Rust", the read side: the live proof (docs/handoff/real-app.md). Starts
// `npm run app` itself on free ports with a temporary data folder and the mock claude, in the mode
// SPEKIN_ENGINE_ROUTES names.
//   1. While a run works, and just after it ends, every read of it through the app is the daemon's,
//      and the Rust server refuses it when asked directly.
//   2. After the app is started again, the daemon reads the ended runs from disk: each replay is the
//      same bytes from both servers, each status and one-run list the same data.
//   3. Through the app: which server answers each read, for the mode; a list of two runs, a start
//      and a stop stay with the daemon, as do a foreign origin and a workspace request.
//   4. OpenDesign's own project screen shows an ended run's reply, with 0 page errors.
// Fictional content only. Ports OD_B8_{WEB,API,OD}_PORT.
// Run: SPEKIN_ENGINE_ROUTES=rust node tools/e2e/live/od-b8.mjs
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createWriteStream, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { createRequire } from 'node:module';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import { engineMode, engineWatch } from './engine-watch.mjs';

const answers = engineWatch('OD-B8');
const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const { chromium } = createRequire(join(ROOT, 'package.json'))('@playwright/test');
const OUT = join(ROOT, 'tools/e2e/out');
const MOCKS = join(ROOT, 'tools/e2e/live/mock');
const PORTS = { web: Number(process.env.OD_B8_WEB_PORT || 5273), api: Number(process.env.OD_B8_API_PORT || 9273), od: Number(process.env.OD_B8_OD_PORT || 9274) };
const WEB = 'http://127.0.0.1:' + PORTS.web;
const API = 'http://127.0.0.1:' + PORTS.api;
const OD = 'http://127.0.0.1:' + PORTS.od;
const READY_MS = 20 * 60 * 1000;
const rustMode = engineMode === 'rust';
const reader = rustMode ? 'rust' : 'daemon';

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
    console.error('FAIL  port ' + port + ' (' + name + ') is in use; stop what is on it or set OD_B8_' + name.toUpperCase() + '_PORT');
    process.exit(1);
  }
}

mkdirSync(OUT, { recursive: true });
const data = mkdtempSync(join(tmpdir(), 'spekin-od-b8-'));
const logFile = join(OUT, 'od-b8-app.log');
const log = createWriteStream(logFile);
const env = { ...process.env, PATH: MOCKS + delimiter + process.env.PATH, SPEKIN_DATA: data, SPK_WEB_PORT: String(PORTS.web), SPK_API_PORT: String(PORTS.api), SPEKIN_OD_PORT: String(PORTS.od), SPEKIN_CLOUD: 'off', SPEKIN_ENGINE_ROUTES: engineMode };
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
  pass('npm run app is ready after ' + Math.round((Date.now() - started) / 1000) + ' s (SPEKIN_ENGINE_ROUTES=' + engineMode + ')');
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

const project = (id) => ok(daemon('/api/projects', { method: 'POST', body: { id, conversationId: id + '-chat', name: id, metadata: { kind: 'prototype' } } }), 'make ' + id);

/** A design run on the daemon, as the web app starts one. */
async function startRun(id, text, through = daemon) {
  const message = randomUUID();
  const path = through === daemon ? '/api/runs' : '/od/api/runs';
  const made = await ok(through(path, { method: 'POST', body: { agentId: 'claude', projectId: id, conversationId: id + '-chat', message: '## user\n' + text, currentPrompt: text, userMessageId: randomUUID(), assistantMessageId: message, clientRequestId: message, sessionMode: 'design' } }), 'start a run on ' + id);
  return { runId: made.json.runId, project: id, who: made.who };
}
async function ended(runId) {
  for (let i = 0; i < 600; i++) {
    const state = await ok(daemon('/api/runs/' + runId), 'read the run');
    if (['succeeded', 'failed', 'canceled'].includes(state.json.status)) return state.json.status;
    await sleep(100);
  }
  throw new Error('the run ' + runId + ' did not end');
}

/** An answer's data, without the two times that say when it was looked at. */
const seen = (r) => JSON.parse(r.bytes.toString('utf8'), (key, value) => (key === 'observedAt' || key === 'sampledAt' ? 0 : value));

function differs(path, a, b) {
  const file = join(OUT, 'od-b8-diff.json');
  writeFileSync(file, JSON.stringify({ path, daemon: [a.status, a.headers, a.bytes.toString()], rust: [b.status, b.headers, b.bytes.toString()] }, null, 1));
  throw new Error('DIFFERENT for ' + path + ' (tools/e2e/out/od-b8-diff.json)');
}
/** A read from both servers: the daemon first, then Rust, each marked as its own. */
async function both(path, options) {
  const a = await daemon(path, options);
  const b = await rust(path, options);
  if (a.who !== 'daemon' || b.who !== 'rust') throw new Error('the answers are not marked as expected for ' + path);
  return [a, b];
}
async function sameData(path) {
  const [a, b] = await both(path);
  if (a.status !== 200 || b.status !== 200 || a.headers['content-type'] !== b.headers['content-type'] || !isDeepStrictEqual(seen(a), seen(b))) differs(path, a, b);
  return b;
}
async function sameBytes(path, options) {
  const [a, b] = await both(path, options);
  const header = (r, name) => r.headers[name];
  const alike = a.status === 200 && b.status === 200 && a.bytes.equals(b.bytes) && ['content-type', 'cache-control', 'x-accel-buffering'].every((name) => header(a, name) === header(b, name));
  if (!alike) differs(path, a, b);
  return b;
}

const status = (run) => '/od/api/runs/' + run.runId;
const events = (run) => status(run) + '/events';
const listOf = (id) => '/od/api/runs?projectId=' + id;

let failure = null;
let browser;
try {
  await startApp();
  for (const id of ['b8-gate', 'b8-fail', 'b8-two', 'b8-slow']) await project(id);

  // 1. A run that works, and one that has just ended, are the daemon's.
  const gate = await startRun('b8-gate', 'Make a gate log page');
  check((await ended(gate.runId)) === 'succeeded', 'a mock run succeeds');
  const fail = await startRun('b8-fail', 'Break it [mock:fail]');
  check((await ended(fail.runId)) === 'failed', 'a mock run fails');
  const one = await startRun('b8-two', 'Make a berth board');
  await ended(one.runId);
  const two = await startRun('b8-two', 'Change it [mock:v2]');
  await ended(two.runId);
  const slow = await startRun('b8-slow', 'Talk slowly [mock:slow]');
  await sleep(2500);
  for (const [path, head] of [[events(slow), true], [status(slow), false], [listOf('b8-slow') + '&status=active', false], [events(gate), false], [status(gate), false], [listOf('b8-gate'), false]]) {
    const r = await app(path, { head });
    check(r.status === 200 && r.who === 'daemon', path.replace(/[0-9a-f-]{36}/, ':run') + (path.includes(slow.runId) || path.includes('b8-slow') ? ' (working)' : ' (just ended)') + ' through the app: the daemon\'s');
  }
  for (const path of [events(gate), status(gate), events(slow), listOf('b8-slow')]) {
    const r = await rust(path);
    check(r.status === 501, 'asked directly, Rust refuses ' + path.replace(/[0-9a-f-]{36}/, ':run') + ' while the engine may know more');
  }
  const stopped = await app(status(slow) + '/cancel', { method: 'POST', body: {} });
  check(stopped.status === 200 && stopped.who === 'daemon', 'Stop goes to the daemon');
  check((await ended(slow.runId)) === 'canceled', 'the slow run is cancelled');

  // 2. Started again, the daemon reads every ended run from disk, and so does Rust.
  await stopApp();
  await startApp();
  await sleep(2000);
  const done = [gate, fail, one, two, slow];
  for (const run of done) {
    const replayed = await sameBytes(events(run));
    const frames = replayed.bytes.toString().split('\n\n').filter(Boolean).length;
    const cursors = [[events(run) + '?after=3'], [events(run) + '?after=100000'], [events(run) + '?after=1', { headers: { 'last-event-id': '2' } }]];
    for (const [path, options] of cursors) await sameBytes(path, options);
    const state = await sameData(status(run));
    check(state.json.executionDiagnostics.eventStreamCompleteness === 'complete' && state.json.strategyTask, run.project + ': replay of ' + frames + ' events and three cursors byte for byte, status the same data (' + state.json.status + ')');
  }
  for (const id of ['b8-gate', 'b8-fail', 'b8-slow']) {
    await sameData(listOf(id));
    await sameData(listOf(id) + '&status=active');
  }
  await sameData(listOf('b8-two') + '&status=active');
  check((await rust(listOf('b8-two'))).status === 501, 'one-run and empty lists are the same; a list of two runs Rust leaves to the engine');
  const missing = await rust('/od/api/runs/' + randomUUID());
  check(missing.status === 404, 'an unknown run is 404 from Rust');

  // 3. Through the app: who answers.
  const through = async (path, want, options) => {
    const r = await app(path, options);
    check(r.status === 200 && r.who === want, (options?.method ?? 'GET') + ' ' + path.replace(/[0-9a-f-]{36}/, ':run') + ' through the app: ' + r.status + ', answered by ' + r.who);
    return r;
  };
  const viaApp = await through(events(gate), reader);
  check(viaApp.bytes.equals((await daemon(events(gate))).bytes), 'the replay through the app is the daemon\'s own bytes');
  await through(status(gate), reader);
  await through(listOf('b8-gate'), reader);
  await through(listOf('b8-two'), 'daemon');
  const every = await app('/od/api/runs');
  check(every.who === 'daemon', 'the list of every run is the daemon\'s (HTTP ' + every.status + ')');
  const foreign = await app(events(gate), { headers: { origin: 'https://example.invalid' } });
  check(foreign.status === 403 && foreign.who === 'daemon', 'a foreign origin is refused by the daemon\'s side: ' + foreign.status);
  const team = await app(status(gate), { headers: { 'x-od-workspace-id': 'w-meranti' } });
  check(team.who === 'daemon', 'a workspace request is the daemon\'s (HTTP ' + team.status + ')');
  const again = await startRun('b8-gate', 'Change it [mock:v2]', app);
  check(again.who === 'daemon', 'a new run is started by the daemon');
  await ended(again.runId);
  await through(events(again), 'daemon');
  await through(listOf('b8-gate'), 'daemon');

  // 4. OpenDesign's own project screen.
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await answers.watch(context);
  const page = await context.newPage();
  const pageErrors = [];
  const bad = [];
  const readBy = new Set();
  page.on('pageerror', (e) => pageErrors.push(e.message.slice(0, 200)));
  page.on('response', (r) => {
    const { pathname } = new URL(r.url());
    if (!pathname.startsWith('/od/api/runs')) return;
    const who = r.headers()['x-spekin-engine'] === 'rust' ? 'rust' : 'daemon';
    readBy.add(who + ' ' + r.request().method() + ' ' + pathname.replace(/\/[0-9a-f-]{36}/, '/:run'));
    if (r.status() >= 400) bad.push(r.status() + ' ' + who + ' ' + pathname);
  });
  const body = async () => (await page.innerText('body')).replace(/\s+/g, ' ');
  await page.goto(WEB + '/create', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(5000);
  // A fresh data folder opens on OpenDesign's welcome screen first: take the Local AI path, as od-c.mjs does.
  if ((await body()).includes('Local AI')) {
    await page.getByText('Local AI').first().click();
    await page.waitForTimeout(2000);
    await page.getByText('Claude Code').first().click();
    for (let i = 0; i < 60 && (await body()).includes('Testing connection'); i++) await page.waitForTimeout(2000);
    await page.getByRole('button', { name: /continue/i }).last().click();
    await page.waitForTimeout(3000);
  }
  await page.goto(WEB + '/projects/b8-fail/conversations/b8-fail-chat', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(6000);
  await page.screenshot({ path: join(OUT, 'od-b8-od-failed-' + engineMode + '.png') });
  await page.goto(WEB + '/projects/b8-slow/conversations/b8-slow-chat', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(6000);
  await page.screenshot({ path: join(OUT, 'od-b8-od-stopped-' + engineMode + '.png') });
  check((await body()).includes('Talk slowly'), 'OpenDesign\'s project screen shows the stopped run\'s conversation');
  note('run calls on those screens: ' + ([...readBy].sort().join(' ; ') || 'none'));
  note('failed run calls on those screens: ' + ([...new Set(bad)].join(' ; ') || 'none'));
  check(!bad.some((b) => b.includes(' rust ')), 'no call the Rust server answered on those screens failed');
  check(pageErrors.length === 0, 'OpenDesign\'s project screens: 0 page errors' + (pageErrors.length ? ': ' + pageErrors.join(' | ') : ''));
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
console.log('OD-B8 live proof passed. Screenshots and the app log are in tools/e2e/out/.');
