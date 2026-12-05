// OD-B14 "OD Next runs in Rust" (run card 3e): the live proof (docs/handoff/real-app.md, OD-B14).
// Starts `npm run app` itself on free-standing ports with a temporary data folder and the mock
// claude, in the mode SPEKIN_ENGINE_RUNS names, with the engine's OD Next rollout on in both modes
// (OD_NEXT_STRATEGY_ROLLOUT=active) and, in the rust mode, SPEKIN_RUNS_OD_NEXT=take.
//   1. An OD Next first turn from Spekin's chat on a plain project writes index.html. In the rust mode
//      Rust starts and ends it: the create, the pipeline frames, the bundle, the reply filter, the
//      settlement of the task, the write evidence, strategyTask and taskTelemetry in the status.
//   2. A follow-up turn on that conversation is the daemon's in both modes (run card 3f is not
//      ported): it continues the task chain and resumes the claude session turn 1 left.
//   3. What both modes leave is written to tools/e2e/out/od-b14-<mode>.json (ids, keys, times and
//      the data folder normalised) and compared with the other mode's when that file is there.
//   4. 0 page errors, no sideways scroll, and Ctrl+C leaves no process.
// Fictional content only. Ports OD_B14_{WEB,API,OD}_PORT (5461, 9461, 9462).
// Run: SPEKIN_ENGINE_RUNS=daemon node tools/e2e/live/od-b14.mjs, then SPEKIN_ENGINE_RUNS=rust (either order).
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

const answers = engineWatch('OD-B14');
const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const { chromium } = createRequire(join(ROOT, 'package.json'))('@playwright/test');
const OUT = join(ROOT, 'tools/e2e/out');
const MOCKS = join(ROOT, 'tools/e2e/live/mock');
const PORTS = { web: Number(process.env.OD_B14_WEB_PORT || 5461), api: Number(process.env.OD_B14_API_PORT || 9461), od: Number(process.env.OD_B14_OD_PORT || 9462) };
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
    console.error('FAIL  port ' + port + ' (' + name + ') is in use; stop what is on it or set OD_B14_' + name.toUpperCase() + '_PORT');
    process.exit(1);
  }
}

mkdirSync(OUT, { recursive: true });
const data = mkdtempSync(join(tmpdir(), 'spekin-od-b14-'));
const logFile = join(OUT, 'od-b14-app.log');
const log = createWriteStream(logFile);
const env = { ...process.env, PATH: MOCKS + delimiter + process.env.PATH, SPEKIN_DATA: data, SPK_WEB_PORT: String(PORTS.web), SPK_API_PORT: String(PORTS.api), SPEKIN_OD_PORT: String(PORTS.od), SPEKIN_CLOUD: 'off', SPEKIN_ENGINE_ROUTES: engineMode, SPEKIN_ENGINE_RUNS: runsMode, OD_NEXT_STRATEGY_ROLLOUT: 'active', ...(rustRuns ? { SPEKIN_RUNS_OD_NEXT: 'take' } : {}) };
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
try {
  await startApp();
  const ask = async (body) => (await ok(rust('/od/api/spekin/served-run-start', { method: 'POST', body }), 'served-run-start')).json;

  // 1. An OD Next first turn from Spekin's chat that writes a file.
  await plain('b14-next');
  const folder = join(data, 'od', 'projects', 'b14-next');
  const conversation = 'b14-next-chat';
  const first = await ask(turn('b14-next', 'Make a gate log page'));
  check(first.served === rustRuns, 'an OD Next first turn is ' + (rustRuns ? 'taken by Rust (SPEKIN_RUNS_OD_NEXT=take)' : 'left to the daemon (' + (first.reason ?? '') + ')'));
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
  await page.goto(WEB + '/p/b14-next/design', { waitUntil: 'networkidle' });
  const send = async (text) => {
    await page.getByRole('textbox', { name: 'Message composer' }).fill(text);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
  };
  await send('Make a gate log page');
  await until('turn 1: the reply (held by the OD Next reply filter to the end) reached Spekin\'s chat', async () => (await replies.last().innerText()).includes('Drew the budget tracker as index.html'));
  await until('turn 1 ended succeeded', async () => (await replies.last().getAttribute('data-turn')) === 'succeeded');
  check(readFileSync(join(folder, 'index.html'), 'utf8').includes('Budget tracker v1'), 'turn 1 wrote index.html (version 1)');
  const assistant1 = rows("SELECT run_id FROM messages WHERE conversation_id = ? AND role = 'assistant' ORDER BY position", conversation)[0];
  const status1 = (await ok(app('/od/api/runs/' + assistant1.run_id), 'read turn 1')).json;
  const task1 = status1.strategyTask;
  check(task1?.outcome === 'completed' && task1.terminal === true && task1.settlementReason === 'ended' && task1.settlementFacts?.physicalStatus === 'succeeded' && task1.settlementFacts.deliverableValid === true && task1.display?.state === 'completed' && task1.display.revision === 4, 'turn 1\'s status answer: the OD Next task completed, settled "ended", deliverable valid, display revision 4');
  check(status1.taskTelemetry?.taskExecutionId === task1.taskExecutionId && status1.pluginId === 'od-next-strategy', 'turn 1\'s status answer: taskTelemetry of the task, pluginId od-next-strategy');
  const evidence1 = rows('SELECT files_written, unknown, source_mask FROM strategy_task_run_write_evidence WHERE run_id = ?', assistant1.run_id);
  check(evidence1.length === 1 && evidence1[0].files_written === 1 && evidence1[0].unknown === 0 && evidence1[0].source_mask === 3, 'write evidence: 1 file, known, from the tool stream and the filesystem');
  await sleep(1500);

  // 2. A follow-up turn on the OD Next conversation: the daemon's in both modes (run card 3f).
  const second = await ask(turn('b14-next', 'Change it [mock:v2]'));
  check(second.served === false && (!rustRuns || /3f/.test(second.reason ?? '')), 'the follow-up is left to the daemon' + (rustRuns ? ' (' + (second.reason ?? '') + ')' : ''));
  await send('Change it [mock:v2]');
  await until('turn 2: the reply reached Spekin\'s chat', async () => (await replies.count()) >= 2 && (await replies.last().innerText()).includes('Changed the budget tracker'));
  await until('turn 2 ended succeeded', async () => (await replies.last().getAttribute('data-turn')) === 'succeeded');
  check(readFileSync(join(folder, 'index.html'), 'utf8').includes('Budget tracker v2'), 'turn 2 rewrote index.html (version 2)');
  check(starts.rust === (rustRuns ? 1 : 0) && starts.daemon === (rustRuns ? 1 : 2), 'turn 1 by ' + (rustRuns ? 'Rust' : 'the daemon') + ', turn 2 by the daemon (rust ' + starts.rust + ', daemon ' + starts.daemon + ')');
  await page.screenshot({ path: join(OUT, 'od-b14-two-turns-' + runsMode + '.png') });

  const prompts = readdirSync(join(folder, '.mock')).filter((n) => n.startsWith('prompt-')).sort().map((n) => readFileSync(join(folder, '.mock', n), 'utf8').replace(/^user\nuser\ntext\n/, ''));
  check(prompts.length === 2, 'the mock claude received two prompts (' + prompts.length + ')');
  check(prompts[0].startsWith('<open_design_prompt_bundle') && !prompts[1].includes('<open_design_prompt_bundle') && prompts[1].endsWith('Current user request:\nChange it [mock:v2]'), 'turn 1 sent the OD Next bundle (' + Buffer.byteLength(prompts[0]) + ' bytes), turn 2 the resumed delta (' + Buffer.byteLength(prompts[1]) + ' bytes)');
  const assistants = rows("SELECT id, run_id, run_status FROM messages WHERE conversation_id = ? AND role = 'assistant' ORDER BY position", conversation);
  const sessions = rows('SELECT * FROM agent_sessions WHERE conversation_id = ?', conversation);
  check(sessions.length === 1 && sessions[0].last_message_id === assistants[1]?.id, 'agent_sessions: one claude session, continued by turn 2');
  const events = (id) => readFileSync(join(data, 'od', 'runs', id, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const recovery = (id) => events(id).filter((e) => e.data?.type === 'native_session_recovery').map((e) => e.data.nativeSessionRecovery.state);
  check(recovery(assistants[1].run_id).join(',') === 'resume_attempted,resumed', 'turn 2 resumed the session turn 1 left (' + recovery(assistants[1].run_id).join(' then ') + ')');
  const tasks = rows('SELECT task_execution_id, revision, route, input_stage, outcome, execution_mode, execution_intent, deliverable_valid, initial_run_id, latest_run_id, continued_from_task_execution_id, prompt_bundle_utf8_bytes FROM strategy_task_executions WHERE conversation_id = ? ORDER BY created_at, rowid', conversation);
  check(tasks.length === 2 && tasks.every((t) => t.outcome === 'completed') && tasks[1].continued_from_task_execution_id === tasks[0].task_execution_id, 'two OD Next tasks, both completed, the second continued from the first');
  const runs = rows('SELECT r.run_id, r.input_stage, r.task_run_index, r.display_timing_json, r.settlement_reason, r.settlement_facts_json, r.resume_final_text_json IS NOT NULL AS resumed FROM strategy_task_runs r JOIN strategy_task_executions e ON e.task_execution_id = r.task_execution_id WHERE e.conversation_id = ? ORDER BY e.created_at, r.task_run_index', conversation);
  const frames = assistants.map((m) => events(m.run_id).map((e) => e.event === 'agent' || e.event === 'diagnostic' ? e.event + ':' + (e.data.type === 'diagnostic' ? e.data.name : e.data.type) : e.event));
  check(frames[0].slice(0, 6).every((e) => e.startsWith('pipeline_stage_')) && frames[0].includes('diagnostic:skill_discovery_policy') && frames[0].includes('agent:child_evidence_coverage_v1'), 'turn 1\'s journal: the pipeline frames, the discovery policy, the child evidence coverage');

  // 3. Compare with the other mode.
  const times = (s) => s.replace(/("(?:start|end)":)\d{12,}/g, '$1"<time>"');
  const normal = (v) => JSON.parse(times(JSON.stringify(v)).split(data).join('<data>').replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<id>').replace(/odnext_[0-9a-f]{32}/g, '<odnext>').replace(/\b[0-9a-f]{16}\b/g, '<key>').replace(/\b[0-9a-f]{64}\b/g, '<sha256>').replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z/g, '<iso>').replace(/(\\":)\d{13}/g, '$1<time>').replace(/(?<!\\)(":)\d{13}(\.\d+)?/g, '$1"<time>"').replace(/msg_[0-9a-f]{24}/g, '<msg>'));
  // Status answers are compared as JSON values, key order aside (as the run-start golden reads them).
  const sorted = (v) => Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v;
  const shown = (task) => task && sorted({ ...task, display: { ...task.display, elapsedMs: '<ms>', observedAt: '<time>' } });
  // Known, not compared: the daemon's deliverable syntax check (card 4c) adds a diagnostic Rust does
  // not send; Rust grants no tool token (card 4b), so the stable prompt hash the session keeps differs
  // and the daemon's next turn reports its cache as changed (the prompt it sends is the same).
  const known = (list) => list.filter((e) => e !== 'diagnostic:deliverable_syntax_validation');
  const cache = assistants.map((m) => JSON.parse(readFileSync(join(data, 'od', 'runs', m.run_id, 'state.json'), 'utf8')).promptCache?.missReason ?? null);
  note('promptCache miss reasons (not compared, card 4b): ' + cache.join(', '));
  const status2 = (await ok(app('/od/api/runs/' + assistants[1].run_id), 'read turn 2')).json;
  const record = normal({
    prompts,
    tasks,
    runs,
    evidence: rows('SELECT e.files_written, e.unknown, e.source_mask FROM strategy_task_run_write_evidence e JOIN strategy_task_runs r ON r.run_id = e.run_id ORDER BY r.created_at', ),
    devloop: rows('SELECT stage_id, iteration, tokens_used FROM run_devloop_iterations ORDER BY rowid'),
    frames: frames.map(known),
    strategyTasks: [shown(task1), shown(status2.strategyTask)],
    telemetry: [status1.taskTelemetry, status2.taskTelemetry].map((t) => t && sorted({ ...t, sampledAt: '<time>' })),
    states: assistants.map((m) => {
      const s = JSON.parse(readFileSync(join(data, 'od', 'runs', m.run_id, 'state.json'), 'utf8'));
      return { strategyTask: s.strategyTask && { ...s.strategyTask, display: { ...s.strategyTask.display, elapsedMs: '<ms>', observedAt: '<time>' } }, deliverable: [s.deliverableValid, s.deliverableValidation, s.deliverableEntryFile, s.deliverableArtifactKind], artifacts: [s.artifactCount, s.artifactPaths] };
    }),
  });
  writeFileSync(join(OUT, 'od-b14-' + runsMode + '.json'), JSON.stringify(record, null, 1));
  const otherMode = rustRuns ? 'daemon' : 'rust';
  const otherFile = join(OUT, 'od-b14-' + otherMode + '.json');
  if (existsSync(otherFile)) {
    const theirs = JSON.parse(readFileSync(otherFile, 'utf8'));
    const keys = Object.keys(record).filter((k) => JSON.stringify(record[k]) !== JSON.stringify(theirs[k]));
    summary.compared = Object.keys(record).length - keys.length + '/' + Object.keys(record).length;
    check(keys.length === 0, 'what this mode left equals the ' + otherMode + ' mode\'s (' + Object.keys(record).join(', ') + ')' + (keys.length ? '; differs: ' + keys.join(', ') : ''));
  } else {
    note('no ' + otherMode + '-mode record in tools/e2e/out yet: run SPEKIN_ENGINE_RUNS=' + otherMode + ' node tools/e2e/live/od-b14.mjs to compare');
  }

  // 4. The screens.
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
console.log('[OD-B14] SPEKIN_ENGINE_RUNS=' + runsMode + ': rust ' + starts.rust + ', daemon ' + starts.daemon + ' chat start(s); prompts ' + summary.prompts.join('/') + ' bytes' + (summary.compared ? '; equal to the other mode in ' + summary.compared + ' records' : ''));
console.log('OD-B14 live proof passed. Screenshots, records and the app log are in tools/e2e/out/.');
