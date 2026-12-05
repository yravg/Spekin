// OD-B13 "Run card 4: the end of a run, sessions and resume, dedupe, steering": the live proof
// (docs/handoff/real-app.md, OD-B13). Starts `npm run app` itself on free-standing ports with a
// temporary data folder and the mock claude, in the mode SPEKIN_ENGINE_RUNS names, with the engine's
// OD Next rollout off in both modes (as OD-B10).
//   1. Two turns in one conversation from Spekin's chat on a plain project: the first writes
//      index.html, the second rewrites it. Both are started by the server the mode names; the
//      second continues the first one's claude session (agent_sessions, a resumed prompt without
//      the stable instructions, promptCache hit), and the project keeps two AI versions of the page
//      (.file-versions) and the turn's produced files.
//   2. Request dedupe through the app's proxy: the same body again is the same run (reused), a
//      different body with the same clientRequestId is a 409 IDEMPOTENCY_CONFLICT.
//   3. Steering through the app's proxy: a run the mock holds open takes one more message, the
//      agent answers with it, and the words are kept as a user message.
//   4. What both modes leave is written to tools/e2e/out/od-b13-<mode>.json (ids, times and the data
//      folder normalised) and compared with the other mode's when that file is there.
//   5. 0 page errors, no sideways scroll, and Ctrl+C leaves no process.
// Fictional content only. Ports OD_B13_{WEB,API,OD}_PORT (5451, 9451, 9452).
// Run: SPEKIN_ENGINE_RUNS=daemon node tools/e2e/live/od-b13.mjs, then SPEKIN_ENGINE_RUNS=rust (either order).
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { createRequire } from 'node:module';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { engineMode, engineWatch } from './engine-watch.mjs';

const answers = engineWatch('OD-B13');
const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const { chromium } = createRequire(join(ROOT, 'package.json'))('@playwright/test');
const OUT = join(ROOT, 'tools/e2e/out');
const MOCKS = join(ROOT, 'tools/e2e/live/mock');
const PORTS = { web: Number(process.env.OD_B13_WEB_PORT || 5451), api: Number(process.env.OD_B13_API_PORT || 9451), od: Number(process.env.OD_B13_OD_PORT || 9452) };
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
    console.error('FAIL  port ' + port + ' (' + name + ') is in use; stop what is on it or set OD_B13_' + name.toUpperCase() + '_PORT');
    process.exit(1);
  }
}

mkdirSync(OUT, { recursive: true });
const data = mkdtempSync(join(tmpdir(), 'spekin-od-b13-'));
const logFile = join(OUT, 'od-b13-app.log');
const log = createWriteStream(logFile);
const env = { ...process.env, PATH: MOCKS + delimiter + process.env.PATH, SPEKIN_DATA: data, SPK_WEB_PORT: String(PORTS.web), SPK_API_PORT: String(PORTS.api), SPEKIN_OD_PORT: String(PORTS.od), SPEKIN_CLOUD: 'off', SPEKIN_ENGINE_ROUTES: engineMode, SPEKIN_ENGINE_RUNS: runsMode, OD_NEXT_STRATEGY_ROLLOUT: 'off' };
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
const summary = {};
const { DatabaseSync } = await import('node:sqlite');
/** What the engine's database holds, read with a short-lived connection. */
function rows(sql, ...args) {
  const db = new DatabaseSync(join(data, 'od', 'app.sqlite'), { readOnly: true });
  try {
    return db.prepare(sql).all(...args).map((r) => ({ ...r }));
  } finally {
    db.close();
  }
}
const who = rustRuns ? 'rust' : 'daemon';
try {
  await startApp();
  const ask = async (body) => (await ok(rust('/od/api/spekin/served-run-start', { method: 'POST', body }), 'served-run-start')).json;

  // 1. Two turns from Spekin's chat on a plain project.
  await plain('b13-plain');
  const folder = join(data, 'od', 'projects', 'b13-plain');
  check((await ask(turn('b13-plain', 'Make a gate log page'))).served === rustRuns, 'a plain first turn is ' + (rustRuns ? 'taken by Rust' : 'left to the daemon'));
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  answers.watch(context);
  const page = await context.newPage();
  const pageErrors = [];
  const failed = [];
  page.on('pageerror', (e) => pageErrors.push(e.message.slice(0, 200)));
  page.on('response', (r) => {
    const { pathname } = new URL(r.url());
    const by = r.headers()['x-spekin-engine'] === 'rust' ? 'rust' : 'daemon';
    if (r.request().method() === 'POST' && pathname === '/od/api/runs') starts[by]++;
    if (pathname.startsWith('/od/api/runs') && r.status() >= 400) failed.push(r.status() + ' ' + by + ' ' + r.request().method() + ' ' + pathname);
  });
  const replies = page.locator('.sp-msgs .sp-ai[data-turn]');
  await page.goto(WEB + '/p/b13-plain/design', { waitUntil: 'networkidle' });
  const send = async (text) => {
    await page.getByRole('textbox', { name: 'Message composer' }).fill(text);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
  };
  await send('Make a gate log page');
  await until('turn 1: the reply streamed into Spekin\'s chat', async () => (await replies.last().innerText()).includes('Drew the budget tracker as index.html'));
  await until('turn 1 ended succeeded', async () => (await replies.last().getAttribute('data-turn')) === 'succeeded');
  check(readFileSync(join(folder, 'index.html'), 'utf8').includes('Budget tracker v1'), 'turn 1 wrote index.html (version 1)');
  await sleep(1500);
  await send('Change it [mock:v2]');
  await until('turn 2: the reply streamed into Spekin\'s chat', async () => (await replies.count()) >= 2 && (await replies.last().innerText()).includes('Changed the budget tracker'));
  await until('turn 2 ended succeeded', async () => (await replies.last().getAttribute('data-turn')) === 'succeeded');
  check(readFileSync(join(folder, 'index.html'), 'utf8').includes('Budget tracker v2'), 'turn 2 rewrote index.html (version 2)');
  check(starts[who] === 2 && starts[rustRuns ? 'daemon' : 'rust'] === 0, 'both turns were started by ' + (rustRuns ? 'Rust' : 'the daemon') + ' (rust ' + starts.rust + ', daemon ' + starts.daemon + ')');
  await page.screenshot({ path: join(OUT, 'od-b13-two-turns-' + runsMode + '.png') });

  const prompts = readdirSync(join(folder, '.mock')).filter((n) => n.startsWith('prompt-')).sort().map((n) => readFileSync(join(folder, '.mock', n), 'utf8').replace(/^user\nuser\ntext\n/, ''));
  check(prompts.length === 2, 'the mock claude received two prompts (' + prompts.length + ')');
  check(prompts[0].includes('# OpenDesign Charter') && !prompts[1].includes('# OpenDesign Charter') && prompts[1].endsWith('Change it [mock:v2]'), 'the second prompt is the resumed one: ' + Buffer.byteLength(prompts[1]) + ' bytes, without the stable instructions (' + Buffer.byteLength(prompts[0]) + ' bytes in the first)');
  const conversation = 'b13-plain-chat';
  const sessions = rows('SELECT * FROM agent_sessions WHERE conversation_id = ?', conversation);
  const assistants = rows("SELECT id, run_id, run_status, produced_files_json FROM messages WHERE conversation_id = ? AND role = 'assistant' ORDER BY position", conversation);
  check(sessions.length === 1 && sessions[0].agent_id === 'claude' && sessions[0].last_message_id === assistants[1]?.id && /^[0-9a-f]{64}$/.test(sessions[0].stable_prompt_hash ?? '') && JSON.parse(sessions[0].stable_prompt_sections ?? '{}').runtime, 'agent_sessions: one claude session, last message = turn 2, stable hash and sections');
  const states = assistants.map((m) => JSON.parse(readFileSync(join(data, 'od', 'runs', m.run_id, 'state.json'), 'utf8')));
  check(states[0].promptCache?.missReason === 'new-session' && states[1].promptCache?.hit === true, 'promptCache: turn 1 a new session, turn 2 a hit (the stable hash the session holds)');
  const events = (id) => readFileSync(join(data, 'od', 'runs', id, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const recovery = (id) => events(id).filter((e) => e.data?.type === 'native_session_recovery').map((e) => e.data.nativeSessionRecovery.state);
  check(recovery(assistants[1].run_id).join(',') === 'resume_attempted,resumed', 'turn 2 resumed the session (' + recovery(assistants[1].run_id).join(' then ') + ')');
  const versions = readdirSync(join(folder, '.file-versions')).map((d) => JSON.parse(readFileSync(join(folder, '.file-versions', d, 'manifest.json'), 'utf8')));
  check(versions.length === 1 && versions[0].entries.length === 2 && versions[0].entries.map((e) => e.prompt).join(' | ') === 'Make a gate log page | Change it [mock:v2]', '.file-versions: two AI versions of index.html with their prompts');
  check(assistants.every((m) => JSON.parse(m.produced_files_json ?? '[]')[0]?.name === 'index.html'), 'produced_files_json: each turn names index.html');
  check(existsSync(join(folder, 'index.html.artifact.json')), 'index.html has its inferred manifest sidecar');
  const artifacts = rows('SELECT message_id, kind, label_at_capture, html_version_id FROM message_artifacts ORDER BY created_at');
  check(artifacts.length === 2 && artifacts.every((a) => a.kind === 'html' && a.html_version_id), 'message_artifacts: one html row per turn, each with its version');
  check(states.every((s) => s.artifactCount === 1 && s.artifactPaths?.join() === 'index.html'), 'state.json: artifactCount 1 and artifactPaths [index.html] for each turn');

  // 2. Request dedupe through the app's proxy.
  await plain('b13-again');
  const body = turn('b13-again', 'Show the notes of the gate log [mock:md]');
  const first = await ok(app('/od/api/runs', { method: 'POST', body }), 'start b13-again');
  check(first.who === who && first.json.reused === false, 'a start through the proxy is taken by ' + who);
  await until('the b13-again run ended', async () => (await runStatus(first.json.runId)) === 'succeeded');
  const again = await app('/od/api/runs', { method: 'POST', body });
  check(again.status === 202 && again.who === who && again.json.runId === first.json.runId && again.json.reused === true, 'the same body again is the same run (reused, answered by ' + again.who + ')');
  const other = await app('/od/api/runs', { method: 'POST', body: { ...body, message: body.message + ' again', currentPrompt: body.currentPrompt + ' again' } });
  check(other.status === 409 && other.json?.error?.code === 'IDEMPOTENCY_CONFLICT' && other.who === who, 'a different body with the same clientRequestId is a 409 IDEMPOTENCY_CONFLICT (' + other.who + ')');

  // 3. Steering through the app's proxy.
  await plain('b13-steer');
  const held = await ok(app('/od/api/runs', { method: 'POST', body: turn('b13-steer', 'Wait for the steer [mock:steer]') }), 'start b13-steer');
  check(held.who === who, 'the held run was started by ' + held.who);
  await sleep(2500);
  const steer = await app('/od/api/runs/' + held.json.runId + '/steer', { method: 'POST', body: { text: 'Also add a footer with the yard name' } });
  check(steer.status === 200 && steer.json?.delivered === true && steer.who === who && typeof steer.json.messageId === 'string', 'the steer was delivered by ' + steer.who);
  await until('the steered run ended succeeded', async () => (await runStatus(held.json.runId)) === 'succeeded');
  const steered = rows("SELECT content FROM messages WHERE conversation_id = 'b13-steer-chat' AND role = 'assistant'")[0]?.content ?? '';
  check(steered.includes('Steered: Also add a footer with the yard name'), 'the agent answered with the steered words');
  check(rows('SELECT role, content FROM messages WHERE id = ?', steer.json.messageId)[0]?.content === 'Also add a footer with the yard name', 'the steer is kept as a user message');
  const late = await app('/od/api/runs/' + held.json.runId + '/steer', { method: 'POST', body: { text: 'too late' } });
  check(late.status === 409 && late.json?.error?.code === 'RUN_STEERING_CLOSED', 'a steer after the end is a 409 RUN_STEERING_CLOSED');

  // 4. Compare with the other mode.
  const normal = (v) => JSON.parse(JSON.stringify(v).split(data).join('<data>').replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<id>').replace(/\b[0-9a-f]{16}\b/g, '<key>').replace(/\b[0-9a-f]{64}\b/g, '<sha256>').replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z/g, '<iso>').replace(/(":)\d{13}(\.\d+)?/g, '$1"<time>"').replace(/msg_[0-9a-f]{24}/g, '<msg>'));
  // The tool-token line differs by design: the daemon grants its agent a token, Rust does not yet
  // (docs/handoff/real-app.md, OD-B13 item 4, blocked), as OD-B10's live proof allows.
  const record = normal({
    prompts: prompts.map((p) => p.replace(/^- `OD_TOOL_TOKEN` .*$/m, '- <the OD_TOOL_TOKEN line>')),
    promptCache: states.map((s) => s.promptCache),
    sessions: sessions.map(({ updated_at: _u, ...s }) => s),
    produced: assistants.map((m) => JSON.parse(m.produced_files_json ?? 'null')),
    versions,
    sidecar: readFileSync(join(folder, 'index.html.artifact.json'), 'utf8'),
    artifacts,
    artifactPaths: states.map((s) => [s.artifactCount, s.artifactPaths]),
    steered,
  });
  writeFileSync(join(OUT, 'od-b13-' + runsMode + '.json'), JSON.stringify(record, null, 1));
  const otherMode = rustRuns ? 'daemon' : 'rust';
  const otherFile = join(OUT, 'od-b13-' + otherMode + '.json');
  if (existsSync(otherFile)) {
    const theirs = JSON.parse(readFileSync(otherFile, 'utf8'));
    const keys = Object.keys(record).filter((k) => JSON.stringify(record[k]) !== JSON.stringify(theirs[k]));
    summary.compared = Object.keys(record).length - keys.length + '/' + Object.keys(record).length;
    check(keys.length === 0, 'what this mode left equals the ' + otherMode + ' mode\'s (' + Object.keys(record).join(', ') + ')' + (keys.length ? '; differs: ' + keys.join(', ') : ''));
  } else {
    note('no ' + otherMode + '-mode record in tools/e2e/out yet: run SPEKIN_ENGINE_RUNS=' + otherMode + ' node tools/e2e/live/od-b13.mjs to compare');
  }

  // 5. The screens.
  check(failed.length === 0, 'no run call failed in the browser' + (failed.length ? ': ' + failed.join(' ; ') : ''));
  check(pageErrors.length === 0, 'Spekin\'s screens: 0 page errors' + (pageErrors.length ? ': ' + pageErrors.join(' | ') : ''));
  const [scroll, inner] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  check(scroll <= inner + 2, 'no sideways scroll (' + scroll + ' <= ' + inner + ')');
  summary.prompts = prompts.map((p) => Buffer.byteLength(p));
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
console.log('[OD-B13] SPEKIN_ENGINE_RUNS=' + runsMode + ': rust ' + starts.rust + ', daemon ' + starts.daemon + ' chat start(s); prompts ' + summary.prompts.join('/') + ' bytes' + (summary.compared ? '; equal to the other mode in ' + summary.compared + ' records' : ''));
console.log('OD-B13 live proof passed. Screenshots, records and the app log are in tools/e2e/out/.');
