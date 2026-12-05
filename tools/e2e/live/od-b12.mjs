// OD-B12 "The OD Next create path in Rust": the live proof (docs/handoff/real-app.md, OD-B12). Starts
// `npm run app` itself on free-standing ports with a temporary data folder and the mock claude, in the
// mode SPEKIN_ENGINE_RUNS names, with the engine's OD Next rollout ON in both modes (the shell's
// OD_NEXT_STRATEGY_ROLLOUT=active reaches both servers, tools/app/lib.mjs). The mock is held 3 s after it
// gets its prompt (SPEKIN_MOCK_HOLD_MS), so the create can be read while the run works.
//   1. The Rust server leaves a plain project's first turn to the daemon in both modes: with rust
//      because the rollout takes it (Rust has the create, not the run, so it does not start it), with
//      daemon because Rust starts nothing.
//   2. Spekin's chat on a plain project: while the run works, what the daemon's create wrote is read
//      (the applied strategy snapshot, the strategy task, its run and frozen skills, the devloop rows,
//      the user message's snapshot copy, the run state's OD Next fields, the frozen task inputs, the
//      staged device shells, the pipeline frames), and the Rust create (the spekin-od-next-create
//      binary), given the daemon's ids and times, computes the same, byte for byte, but for what the
//      agent start sets (the task's revision and display timing). With ids, times and the data folder
//      normalised it is kept as tools/e2e/out/od-b12-create-<mode>.json and compared with the other
//      mode's when that file is there.
//   3. The reply streams in, the run ends succeeded, started by the daemon (by Rust in the rust mode
//      since OD-B15, card 3g).
//   4. 0 page errors, no sideways scroll, and Ctrl+C leaves no process.
// Fictional content only. Ports OD_B12_{WEB,API,OD}_PORT (5441, 9441, 9442).
// Run: SPEKIN_ENGINE_RUNS=daemon node tools/e2e/live/od-b12.mjs, then SPEKIN_ENGINE_RUNS=rust (either order).
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { createRequire } from 'node:module';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { engineMode, engineWatch } from './engine-watch.mjs';

const answers = engineWatch('OD-B12');
const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const { chromium } = createRequire(join(ROOT, 'package.json'))('@playwright/test');
const OUT = join(ROOT, 'tools/e2e/out');
const MOCKS = join(ROOT, 'tools/e2e/live/mock');
const PORTS = { web: Number(process.env.OD_B12_WEB_PORT || 5441), api: Number(process.env.OD_B12_API_PORT || 9441), od: Number(process.env.OD_B12_OD_PORT || 9442) };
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
    console.error('FAIL  port ' + port + ' (' + name + ') is in use; stop what is on it or set OD_B12_' + name.toUpperCase() + '_PORT');
    process.exit(1);
  }
}

mkdirSync(OUT, { recursive: true });
const data = mkdtempSync(join(tmpdir(), 'spekin-od-b12-'));
const logFile = join(OUT, 'od-b12-app.log');
const log = createWriteStream(logFile);
const env = { ...process.env, PATH: MOCKS + delimiter + process.env.PATH, SPEKIN_DATA: data, SPK_WEB_PORT: String(PORTS.web), SPK_API_PORT: String(PORTS.api), SPEKIN_OD_PORT: String(PORTS.od), SPEKIN_CLOUD: 'off', SPEKIN_ENGINE_ROUTES: engineMode, SPEKIN_ENGINE_RUNS: runsMode, OD_NEXT_STRATEGY_ROLLOUT: 'active', SPEKIN_MOCK_HOLD_MS: '3000' };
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
let sentBody = {};
const summary = {};

const CREATE_TABLES = ['applied_plugin_snapshots', 'strategy_task_executions', 'strategy_task_runs', 'strategy_task_frozen_skill_packages', 'run_devloop_iterations'];
/** What the agent start (not the create) sets on the create's rows. */
const AT_AGENT_START = { strategy_task_executions: ['revision'], strategy_task_runs: ['display_timing_json'] };

/** What the daemon's create wrote for the project's only run, read from the data folder. */
function readCreate(id, runId) {
  const od = join(data, 'od');
  const db = new DatabaseSync(join(od, 'app.sqlite'), { readOnly: true });
  const all = (t) => db.prepare('SELECT * FROM "' + t + '"').all().map((r) => ({ ...r }));
  const rows = Object.fromEntries(CREATE_TABLES.map((t) => [t, all(t)]));
  const message = db.prepare("SELECT applied_plugin_snapshot_json AS j FROM messages WHERE role = 'user' AND conversation_id = ?").get(id + '-chat')?.j ?? null;
  db.close();
  const task = rows.strategy_task_executions[0];
  const files = {};
  const inputs = join(od, 'od-next-task-inputs', task.task_execution_id);
  const mode = (p) => (statSync(p).mode & 0o777).toString(8);
  files.modes = [mode(inputs), mode(join(inputs, 'attachments')), mode(join(inputs, 'manifest.json'))].join(' ');
  files['od-next-task-inputs/' + task.task_execution_id + '/manifest.json'] = readFileSync(join(inputs, 'manifest.json'), 'utf8');
  const shells = join(od, 'projects', id, '.od-frames');
  for (const name of readdirSync(shells).sort()) files['projects/' + id + '/.od-frames/' + name] = readFileSync(join(shells, name), 'utf8');
  const s = JSON.parse(readFileSync(join(od, 'runs', runId, 'state.json'), 'utf8'));
  const state = { appliedPluginSnapshotId: s.appliedPluginSnapshotId, strategyRolloutDecision: s.strategyRolloutDecision, odNextTaskInputSnapshot: s.odNextTaskInputSnapshot };
  const frames = readFileSync(join(od, 'runs', runId, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    .filter((e) => e.event.startsWith('pipeline_stage_')).map(({ event, data: d, timestamp }) => ({ event, data: d, timestamp }));
  return { state, message, rows, files, frames };
}

try {
  await startApp();

  // 1. Which server takes which start.
  await plain('b12-plain');
  const ask = async (body) => (await ok(rust('/od/api/spekin/served-run-start', { method: 'POST', body }), 'served-run-start')).json;
  const first = await ask(turn('b12-plain', 'Make a gate log page'));
  // OD-B15 (card 3g): with rust the OD Next first turn is now Rust's (it was left to the daemon until OD-B14);
  // the create below is then Rust's own, still compared with the Rust create binary's for the same ids.
  check(rustRuns ? first.served === true : first.served === false, rustRuns ? 'an OD Next first turn is taken by Rust (' + (first.reason ?? 'served') + ')' : 'a plain first turn is left to the daemon (' + (first.reason ?? '') + ')');

  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  answers.watch(context);
  const page = await context.newPage();
  const pageErrors = [];
  const failed = [];
  let startAnswer = null;
  page.on('pageerror', (e) => pageErrors.push(e.message.slice(0, 200)));
  page.on('response', async (r) => {
    const { pathname } = new URL(r.url());
    const who = r.headers()['x-spekin-engine'] === 'rust' ? 'rust' : 'daemon';
    if (r.request().method() === 'POST' && pathname === '/od/api/runs') {
      starts[who]++;
      sentBody = r.request().postDataJSON() ?? {};
      startAnswer = await r.json().catch(() => null);
    }
    if (pathname.startsWith('/od/api/runs') && r.status() >= 400) failed.push(r.status() + ' ' + who + ' ' + r.request().method() + ' ' + pathname);
  });
  const replies = page.locator('.sp-msgs .sp-ai[data-turn]');

  // 2. Spekin's chat on the plain project; the create read while the mock holds the run.
  await page.goto(WEB + '/p/b12-plain/design', { waitUntil: 'networkidle' });
  await page.getByRole('textbox', { name: 'Message composer' }).fill('Make a gate log page');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const folder = join(data, 'od', 'projects', 'b12-plain');
  await until('the agent got its prompt and the run is held', async () => Boolean(startAnswer?.runId) && readdirSync(join(folder, '.mock')).some((n) => n.startsWith('prompt-')), 30_000);
  const runId = startAnswer.runId;
  check(startAnswer.pluginId === 'od-next-strategy' && /^odnext_[0-9a-f]{32}$/.test(startAnswer.taskExecutionId ?? '') && startAnswer.strategyTask?.display?.state === 'preparing', 'the 202 answer names the OD Next strategy task (' + startAnswer.taskExecutionId + ', preparing)');
  const created = readCreate('b12-plain', runId);
  const task = created.rows.strategy_task_executions[0];
  check(created.rows.strategy_task_executions.length === 1 && created.rows.run_devloop_iterations.length === 3 && created.frames.length === 6, 'the daemon\'s create: 1 strategy task, 3 devloop rows, 6 pipeline frames before the agent');
  const doneKey = /<od-production-ready key="([0-9a-f]{16})" \/>/.exec(task.prompt_bundle_text)?.[1];
  const stage = (r, kind) => created.frames.find((f) => f.event === kind && f.data.stageId === r.stage_id)?.data;
  const minted = {
    runId, snapshotId: startAnswer.appliedPluginSnapshotId, taskExecutionId: startAnswer.taskExecutionId, doneKey,
    appliedAt: created.rows.applied_plugin_snapshots[0].applied_at, createdAt: task.created_at, observedAt: startAnswer.strategyTask.display.observedAt,
    stages: created.rows.run_devloop_iterations.map((r) => ({ rowId: r.id, startedAt: stage(r, 'pipeline_stage_started').startedAt, endedAt: r.ended_at, completedAt: stage(r, 'pipeline_stage_completed').completedAt })),
  };
  const bin = join(ROOT, 'target', 'debug', 'spekin-od-next-create');
  const rustCreate = JSON.parse(execFileSync(bin, [], { input: JSON.stringify({ odRoot: join(ROOT, 'vendor', 'open-design'), odData: join(data, 'od'), daemonUrl: OD, body: sentBody, minted }), encoding: 'utf8', env, maxBuffer: 64 * 1024 * 1024 }));
  check(!rustCreate.refused, 'the Rust create takes the turn' + (rustCreate.refused ? ': refused, ' + rustCreate.refused : ''));
  const diffs = [];
  let compared = 0;
  const same = (path, a, b) => { compared++; if (JSON.stringify(a) !== JSON.stringify(b)) diffs.push(path); };
  for (const t of CREATE_TABLES) {
    same(t + ' rows', created.rows[t].length, rustCreate.rows[t].length);
    created.rows[t].forEach((row, i) => {
      same(t + ' columns', Object.keys(row), Object.keys(rustCreate.rows[t][i] ?? {}));
      for (const [k, v] of Object.entries(row)) if (!AT_AGENT_START[t]?.includes(k)) same(t + '.' + k, v, rustCreate.rows[t][i]?.[k]);
    });
  }
  same('message', created.message, rustCreate.messageAppliedPluginSnapshotJson);
  same('202 answer', { appliedPluginSnapshotId: startAnswer.appliedPluginSnapshotId, pluginId: startAnswer.pluginId, taskExecutionId: startAnswer.taskExecutionId, strategyTask: startAnswer.strategyTask }, rustCreate.answer);
  same('state.json', created.state, rustCreate.state);
  same('frames', created.frames, rustCreate.frames);
  const fileNames = Object.keys(created.files).filter((p) => p !== 'modes');
  for (const p of fileNames) same(p, created.files[p], rustCreate.files[p]);
  same('file names', fileNames.sort(), Object.keys(rustCreate.files).sort());
  check(diffs.length === 0, 'the Rust create = the daemon\'s, ' + compared + ' values byte for byte (rows, user message, 202 answer, state.json, ' + fileNames.length + ' files, ' + created.frames.length + ' frames)' + (diffs.length ? '; differ: ' + diffs.join(', ') : ''));
  check(created.files.modes === '700 700 400', 'the frozen task inputs: folders 700, manifest 400 (' + created.files.modes + ')');
  const atStart = created.rows.strategy_task_executions[0].revision === 1 && /"status":"running"/.test(created.rows.strategy_task_runs[0].display_timing_json ?? '');
  check(atStart, 'the agent start set what the create leaves to it (task revision 1, display timing running)');
  // Normalised for the other mode: ids, times, the done key and the data folder.
  const ids = new Map();
  const normal = JSON.stringify(created, (k, v) => {
    if (typeof v === 'number' && v >= 1e12) return '<time>';
    if (typeof v !== 'string') return v;
    let s = v.split(data).join('<data>').split(doneKey).join('<key>');
    s = s.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (u) => { if (!ids.has(u)) ids.set(u, '<id' + (ids.size + 1) + '>'); return ids.get(u); });
    return s.replace(/odnext_[0-9a-f]{32}/g, '<odnext>').replace(/\b[0-9a-f]{64}\b/g, '<sha256>').replace(/("[A-Za-z]+At":)\d{12,}/g, '$1"<time>"').replace(/"start":\d{12,}/g, '"start":"<time>"');
  }, 1).replace(/odnext_[0-9a-f]{32}/g, '<odnext>');
  writeFileSync(join(OUT, 'od-b12-create-' + runsMode + '.json'), normal);
  summary.compared = compared;
  const other = runsMode === 'rust' ? 'daemon' : 'rust';
  const otherFile = join(OUT, 'od-b12-create-' + other + '.json');
  if (existsSync(otherFile)) {
    const theirs = readFileSync(otherFile, 'utf8');
    check(theirs === normal, 'the create equals the ' + other + ' mode\'s (' + Buffer.byteLength(normal) + ' bytes normalised)');
    summary.modes = 'equal';
  } else {
    note('no ' + other + '-mode create in tools/e2e/out yet: run SPEKIN_ENGINE_RUNS=' + other + ' node tools/e2e/live/od-b12.mjs to compare');
  }

  // 3. The run itself is the daemon's.
  await until('the reply streamed into Spekin\'s chat', async () => (await replies.last().innerText()).includes('Drew the budget tracker as index.html'));
  await until('the run ended succeeded', async () => (await replies.last().getAttribute('data-turn')) === 'succeeded');
  check(rustRuns ? starts.rust === 1 && starts.daemon === 0 : starts.rust === 0 && starts.daemon === 1, 'the turn was started by ' + (rustRuns ? 'Rust' : 'the daemon') + ' (rust ' + starts.rust + ', daemon ' + starts.daemon + ')');
  check(await runStatus(runId) === 'succeeded', 'the run\'s status answer: succeeded');
  await page.screenshot({ path: join(OUT, 'od-b12-plain-' + runsMode + '.png') });

  // 4. The screens.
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
console.log('[OD-B12] SPEKIN_ENGINE_RUNS=' + runsMode + ': rust ' + starts.rust + ', daemon ' + starts.daemon + ' start(s); create compared in ' + summary.compared + ' values' + (summary.modes ? '; the other mode\'s create: ' + summary.modes : ''));
console.log('OD-B12 live proof passed. Screenshots, the normalised create and the app log are in tools/e2e/out/.');
