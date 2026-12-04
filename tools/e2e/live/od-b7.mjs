// OD-B7 "Conversations in Rust": the live proof (docs/handoff/real-app.md). Starts `npm run app` itself
// on free ports with a temporary data folder and the mock claude, in the mode SPEKIN_ENGINE_ROUTES names.
//   1. After a real (mock-agent) run by the daemon, every conversation read answers the same from the
//      daemon and from Rust, errors and the message stream included.
//   2. While a run is writing, what the daemon has written is read back by Rust at once.
//   3. Through the app: which server answers each conversation read and write, for the mode.
//   4. What stays with the daemon even in rust mode: a foreign origin, a workspace request, and a
//      conversation only the engine answers whole.
//   5. OpenDesign's own project screen shows the conversation, with 0 page errors.
// Fictional content only. Ports OD_B7_{WEB,API,OD}_PORT.
// Run: SPEKIN_ENGINE_ROUTES=rust node tools/e2e/live/od-b7.mjs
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

const answers = engineWatch('OD-B7');
const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const { chromium } = createRequire(join(ROOT, 'package.json'))('@playwright/test');
const OUT = join(ROOT, 'tools/e2e/out');
const MOCKS = join(ROOT, 'tools/e2e/live/mock');
const PORTS = { web: Number(process.env.OD_B7_WEB_PORT || 5263), api: Number(process.env.OD_B7_API_PORT || 9263), od: Number(process.env.OD_B7_OD_PORT || 9264) };
const WEB = 'http://127.0.0.1:' + PORTS.web;
const API = 'http://127.0.0.1:' + PORTS.api;
const OD = 'http://127.0.0.1:' + PORTS.od;
const READY_MS = 20 * 60 * 1000;
const rustMode = engineMode === 'rust';
const NDJSON = { accept: 'application/x-ndjson' };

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
    console.error('FAIL  port ' + port + ' (' + name + ') is in use; stop what is on it or set OD_B7_' + name.toUpperCase() + '_PORT');
    process.exit(1);
  }
}

mkdirSync(OUT, { recursive: true });
const data = mkdtempSync(join(tmpdir(), 'spekin-od-b7-'));
const logFile = join(OUT, 'od-b7-app.log');
const log = createWriteStream(logFile);
const env = { ...process.env, PATH: MOCKS + delimiter + process.env.PATH, SPEKIN_DATA: data, SPK_WEB_PORT: String(PORTS.web), SPK_API_PORT: String(PORTS.api), SPEKIN_OD_PORT: String(PORTS.od), SPEKIN_CLOUD: 'off', SPEKIN_ENGINE_ROUTES: engineMode };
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

/** One request with node:http, so a Host or Origin of the proof's choosing is really sent. */
function call(base, path, { method = 'GET', headers = {}, body } = {}) {
  const url = new URL(base);
  const text = body === undefined ? null : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { host: url.hostname, port: url.port, path, method, headers: { ...(text === null ? {} : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) }), ...headers } },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const bytes = Buffer.concat(chunks);
          let json = null;
          try {
            json = JSON.parse(bytes.toString('utf8'));
          } catch {}
          resolve({ status: res.statusCode, headers: res.headers, bytes, json, who: res.headers['x-spekin-engine'] === 'rust' ? 'rust' : 'daemon' });
        });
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

/** A design run on the daemon, as the web app starts one. */
async function startRun(projectId, conversationId, text) {
  const message = randomUUID();
  const made = await ok(daemon('/api/runs', { method: 'POST', body: { agentId: 'claude', projectId, conversationId, message: '## user\n' + text, currentPrompt: text, userMessageId: randomUUID(), assistantMessageId: message, clientRequestId: message, sessionMode: 'design' } }), 'start a run on ' + projectId);
  return { runId: made.json.runId, message };
}
async function ended(runId) {
  for (let i = 0; i < 600; i++) {
    const state = await ok(daemon('/api/runs/' + runId), 'read the run');
    if (['succeeded', 'failed', 'canceled'].includes(state.json.status)) return state.json.status;
    await sleep(100);
  }
  throw new Error('the run ' + runId + ' did not end');
}

/** A reply as data: JSON, or one value a line for the message stream. */
const parsed = (r) => {
  // A staged task's state says when it was looked at: each answer's own clock.
  if (r.json !== null) return JSON.parse(JSON.stringify(r.json, (key, value) => (key === 'observedAt' ? 0 : value)));
  const text = r.bytes.toString('utf8');
  try {
    return text.split('\n').filter(Boolean).map((line) => JSON.parse(line, (key, value) => (key === 'observedAt' ? 0 : value)));
  } catch {
    return text;
  }
};
/** One read from both servers: the same status, content type and data, each marked as its own. */
async function same(path, options) {
  const [a, b] = await Promise.all([daemon(path, options), rust(path, options)]);
  const alike = a.status === b.status && a.headers['content-type'] === b.headers['content-type'] && isDeepStrictEqual(parsed(a), parsed(b));
  if (!alike) {
    const file = join(OUT, 'od-b7-diff.json');
    writeFileSync(file, JSON.stringify({ path, daemon: [a.status, a.headers['content-type'], parsed(a)], rust: [b.status, b.headers['content-type'], parsed(b)] }, null, 1));
    throw new Error('DIFFERENT for ' + path + ' (tools/e2e/out/od-b7-diff.json)');
  }
  if (a.who !== 'daemon' || b.who !== 'rust') throw new Error('the answers are not marked as expected for ' + path);
  return a;
}

const PROJECT = '/od/api/projects/b7-talk';
const CHAT = PROJECT + '/conversations';

let browser;
let failure;
try {
  await startApp();

  // 1. The daemon runs, both servers read.
  const made = await ok(daemon('/api/projects', { method: 'POST', body: { id: 'b7-talk', name: 'Meranti Yard gate log', pendingPrompt: 'A gate log page', metadata: { kind: 'prototype' }, skipDiscoveryBrief: true } }), 'daemon creates a project');
  const first = made.json.conversationId;
  const run = await startRun('b7-talk', first, 'A gate log page');
  check((await ended(run.runId)) === 'succeeded', 'a design run on the daemon succeeds');
  const turns = (await same(CHAT + '/' + first + '/messages')).json.messages;
  const reply = turns.find((m) => m.id === run.message);
  check(reply?.strategyTaskExecutionId && reply.taskDisplay?.state === 'completed', 'the reply carries its staged task\'s place and state (' + reply?.taskDisplay?.state + '), as the engine adds them');
  check(reply?.role === 'assistant' && reply.runStatus === 'succeeded' && reply.content.length > 0 && reply.events.length > 0, 'the run\'s turn is read the same from both: ' + turns.length + ' message(s), the reply with ' + reply?.events.length + ' event(s)');
  const listed = (await same(CHAT)).json.conversations;
  check(listed.some((c) => c.id === first && c.latestRun?.status === 'succeeded'), 'the conversation list is the same, with the run as its latest');
  const stream = await same(CHAT + '/' + first + '/messages', { headers: NDJSON });
  check(String(stream.headers['content-type']).includes('ndjson'), 'the message stream (' + stream.headers['content-type'] + ') is the same line for line');
  for (const m of turns) await same(CHAT + '/' + first + '/messages/' + m.id + '/artifacts');
  await same(CHAT + '/' + first + '/comments');
  for (const unknown of ['/nope/messages', '/nope/comments', '/' + first + '/messages/nope/artifacts']) check((await same(CHAT + unknown)).status === 404, 'both answer 404 the same for ' + unknown);
  check((await same('/od/api/projects/b7-missing/conversations')).status === 404, 'both answer 404 the same for a project neither has');

  // 2. Read while the daemon writes.
  const second = (await ok(daemon(CHAT, { method: 'POST', body: { title: 'Berth plan' } }), 'second conversation')).json.conversation.id;
  const slow = await startRun('b7-talk', second, 'Talk it through [mock:slow]');
  const written = (r) => {
    const m = r.json.messages.find((x) => x.id === slow.message);
    const text = (m?.events ?? []).reduce((n, e) => n + (e.kind === 'text' ? e.text.length : 0), 0);
    return m ? Math.max(m.content.length, text) : 0;
  };
  const lengths = new Set();
  let polls = 0;
  const deadline = Date.now() + 90_000;
  while (lengths.size < 4 && Date.now() < deadline) {
    // The daemon first, then Rust: Rust must hold at least what the daemon had just answered.
    const a = await ok(daemon(CHAT + '/' + second + '/messages'), 'daemon during the run');
    const b = await ok(rust(CHAT + '/' + second + '/messages'), 'Rust during the run');
    if (written(b) < written(a)) throw new Error('Rust is behind the daemon during the run: ' + written(b) + ' < ' + written(a));
    if (written(b) > 0) lengths.add(written(b));
    polls++;
    await sleep(300);
  }
  const state = (await ok(daemon('/api/runs/' + slow.runId), 'read the slow run')).json.status;
  check(lengths.size >= 4 && state === 'running', 'during a run Rust read the reply growing ' + [...lengths].join(' → ') + ' characters in ' + polls + ' poll(s), never behind the daemon (run still ' + state + ')');
  const latest = async (server) => (await ok(server(CHAT), 'list during the run')).json.conversations.find((c) => c.id === second).latestRun;
  const [theirs, ours] = [await latest(daemon), await latest(rust)];
  check(isDeepStrictEqual(ours, theirs), 'during the run both lists give the conversation\'s latest run the same: ' + JSON.stringify(ours));
  const ticking = (await ok(rust(CHAT + '/' + second + '/messages'), 'task state during the run')).json.messages.find((m) => m.id === slow.message).taskDisplay;
  check(ticking?.state === 'running' && ticking.ticking === true, 'and the turn\'s task is running and ticking');
  await ok(daemon('/api/runs/' + slow.runId + '/cancel', { method: 'POST', body: {} }), 'cancel the slow run');
  check((await ended(slow.runId)) === 'canceled', 'the slow run is cancelled');
  await sleep(1000);
  await same(CHAT + '/' + second + '/messages');
  await same(CHAT);
  pass('after the run both read the same');
  const turn = CHAT + '/' + second + '/messages/b7-note';
  await ok(daemon(turn, { method: 'PUT', body: { role: 'user', content: 'Gate 2 closes at six.', createdAt: Date.now() } }), 'the daemon writes a message');
  const at = (await ok(rust(CHAT + '/' + second + '/messages'), 'Rust, first read after the write')).json.messages.find((m) => m.id === 'b7-note');
  check(at?.content === 'Gate 2 closes at six.', 'a message the daemon writes is in Rust\'s very next read');

  // 3. Through the app: who answers each read and each write.
  const reader = engineMode;
  const through = async (method, path, want, body, headers) => {
    const r = await app(path, { method, body, headers });
    check(r.status === 200 && r.who === want, method + ' ' + path.replace(PROJECT, '…') + (headers ? ' (stream)' : '') + ' through the app: ' + r.status + ', answered by ' + r.who);
    return r;
  };
  await through('GET', CHAT, reader);
  await through('GET', CHAT + '/' + first + '/messages', reader);
  await through('GET', CHAT + '/' + first + '/messages', reader, undefined, NDJSON);
  await through('GET', CHAT + '/' + first + '/messages/' + run.message + '/artifacts', reader);
  await through('GET', CHAT + '/' + first + '/comments', reader);
  const third = (await through('POST', CHAT, 'daemon', { title: 'Crane booking' })).json.conversation.id;
  const mine = CHAT + '/' + third;
  await through('PATCH', mine, 'daemon', { title: 'Crane booking, week 2' });
  check((await through('GET', CHAT, reader)).json.conversations.some((c) => c.id === third && c.title === 'Crane booking, week 2'), 'the next list shows the new conversation under its new name');
  await through('PUT', mine + '/messages/b7-ask', 'daemon', { role: 'user', content: 'Book the crane.', createdAt: Date.now() });
  check((await through('GET', mine + '/messages', reader)).json.messages.some((m) => m.content === 'Book the crane.'), 'the next read shows the saved message');
  const target = { filePath: 'index.html', elementId: 'hero', selector: '#hero', label: 'Hero', text: 'Berth board', position: { x: 1, y: 2, width: 30, height: 10 }, htmlHint: '<h1 id="hero">' };
  const comment = (await through('POST', mine + '/comments', 'daemon', { target, note: 'Show the berth number.' })).json.comment.id;
  await through('PATCH', mine + '/comments/' + comment, 'daemon', { status: 'resolved' });
  await through('PATCH', mine + '/comments/' + comment + '/anchor', 'daemon', { anchorState: 'moved', lastGoodPosition: { x: 3 } });
  await through('PATCH', mine + '/comments/' + comment + '/reorder', 'daemon', { sortKey: 2.5 });
  const kept = (await through('GET', mine + '/comments', reader)).json.comments.find((c) => c.id === comment);
  check(kept?.status === 'resolved' && kept.note === 'Show the berth number.', 'the next read shows the comment and its new status');
  await same(mine + '/comments');
  const pull = await app(mine + '/comments/pull', { method: 'POST', body: {} });
  check(pull.who === 'daemon', 'POST …/comments/pull through the app is the daemon\'s (HTTP ' + pull.status + ')');
  await through('DELETE', mine + '/comments/' + comment, 'daemon');
  check((await through('GET', mine + '/comments', reader)).json.comments.length === 0, 'the next read no longer has the comment');
  await through('DELETE', mine, 'daemon');
  const gone = await app(mine + '/messages');
  check(gone.status === 404 && gone.who === reader, 'the deleted conversation is 404 at once, from ' + gone.who);

  // 4. What stays with the daemon in either mode.
  const foreign = await app(CHAT, { headers: { origin: 'https://example.invalid' } });
  check(foreign.status === 403 && foreign.who === 'daemon', 'a foreign origin is refused: ' + foreign.status + ', by the daemon\'s side');
  const team = await app(CHAT, { headers: { 'x-od-workspace-id': 'w-meranti' } });
  check(team.who === 'daemon', 'a workspace request is the daemon\'s (HTTP ' + team.status + ')');
  const brand = await ok(daemon('/api/projects', { method: 'POST', body: { id: 'b7-brand', name: 'Meranti Yard colours', metadata: { kind: 'brand', importedFrom: 'brand-extraction' } } }), 'a brand extraction project');
  const empty = '/od/api/projects/b7-brand/conversations/' + brand.json.conversationId + '/messages';
  const refused = await rust(empty);
  check(refused.status === 501, 'Rust itself refuses the empty brand extraction conversation: ' + refused.status);
  const left = await app(empty);
  check(left.status === 200 && left.who === 'daemon', 'through the app that read is the daemon\'s: ' + left.status + ', answered by ' + left.who);
  const beside = await app('/od/api/projects/b7-brand/conversations');
  check(beside.who === reader, 'while that project\'s conversation list is answered by ' + beside.who);

  // 5. OpenDesign's own project screen.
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
    if (!pathname.startsWith('/od/api/projects/b7-talk/conversations')) return;
    const who = r.headers()['x-spekin-engine'] === 'rust' ? 'rust' : 'daemon';
    if (r.request().method() === 'GET') readBy.add(who + ' ' + pathname.split('/b7-talk/')[1].replace(/\/[^/]{20,}/g, '/:id'));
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
  await page.goto(WEB + '/projects/b7-talk/conversations/' + first, { waitUntil: 'domcontentloaded' });
  const SAID = 'Drew the budget tracker as index.html';
  for (let i = 0; i < 60 && !(await body()).includes(SAID); i++) await page.waitForTimeout(500);
  await page.waitForTimeout(2000);
  await page.screenshot({ path: join(OUT, 'od-b7-od-chat-' + engineMode + '.png') });
  check((await body()).includes(SAID), 'OpenDesign\'s project screen shows the run\'s reply in its conversation');
  note('conversation reads on that screen: ' + [...readBy].sort().join(' ; '));
  note('failed conversation calls on that screen: ' + ([...new Set(bad)].join(' ; ') || 'none'));
  check([...readBy].some((x) => x.startsWith(reader + ' ') && x.endsWith('/messages')), 'its messages were read from ' + reader);
  check(!bad.some((b) => b.includes(' rust ')), 'no call the Rust server answered on that screen failed');
  check(pageErrors.length === 0, 'OpenDesign\'s project screen: 0 page errors' + (pageErrors.length ? ': ' + pageErrors.join(' | ') : ''));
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
  rmSync(data, { recursive: true, force: true });
}

if (failure) {
  console.error('FAIL  ' + failure.message);
  console.error('app log: ' + logFile);
  console.error(output.split('\n').slice(-30).join('\n'));
  process.exit(1);
}
answers.report();
console.log('OD-B7 live proof passed. Screenshots and the app log are in tools/e2e/out/.');
