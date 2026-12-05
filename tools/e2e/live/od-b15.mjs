// OD-B15 "OD Next follow-up turns in Rust" (run cards 3f-1 to 3f-3, routed by card 3g): the live proof
// (docs/handoff/real-app.md, OD-B15). Starts `npm run app` itself on free-standing ports with a temporary
// data folder and the mock claude, in the mode SPEKIN_ENGINE_RUNS names, with the engine's OD Next
// rollout on in both modes (OD_NEXT_STRATEGY_ROLLOUT=active); in the rust mode Rust takes every turn with
// no opt-in.
//   1. A first turn from Spekin's chat whose mock reply is a plan with the production-ready marker: the
//      task settles plan_ready, the production run follows it on its own (the server starts it, not the
//      chat) and writes index.html; the first run settles "continued", the production run "ended".
//   2. A follow-up turn on that conversation: a new task continued from the first, its bundle carrying
//      the hand-off transcript; the agent gets the resumed delta and resumes the claude session.
//   3. What both modes leave is written to tools/e2e/out/od-b15-<mode>.json (ids, keys, times and the
//      data folder normalised) and compared with the other mode's when that file is there.
//   4. 0 page errors, no sideways scroll, and Ctrl+C leaves no process.
// Fictional content only. Ports OD_B15_{WEB,API,OD}_PORT (5471, 9471, 9472).
// Run: SPEKIN_ENGINE_RUNS=daemon node tools/e2e/live/od-b15.mjs, then SPEKIN_ENGINE_RUNS=rust (either order).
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

const answers = engineWatch('OD-B15');
const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const { chromium } = createRequire(join(ROOT, 'package.json'))('@playwright/test');
const OUT = join(ROOT, 'tools/e2e/out');
const MOCKS = join(ROOT, 'tools/e2e/live/mock');
const PORTS = { web: Number(process.env.OD_B15_WEB_PORT || 5471), api: Number(process.env.OD_B15_API_PORT || 9471), od: Number(process.env.OD_B15_OD_PORT || 9472) };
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
    console.error('FAIL  port ' + port + ' (' + name + ') is in use; stop what is on it or set OD_B15_' + name.toUpperCase() + '_PORT');
    process.exit(1);
  }
}

mkdirSync(OUT, { recursive: true });
const data = mkdtempSync(join(tmpdir(), 'spekin-od-b15-'));
const logFile = join(OUT, 'od-b15-app.log');
const log = createWriteStream(logFile);
const env = { ...process.env, PATH: MOCKS + delimiter + process.env.PATH, SPEKIN_DATA: data, SPK_WEB_PORT: String(PORTS.web), SPK_API_PORT: String(PORTS.api), SPEKIN_OD_PORT: String(PORTS.od), SPEKIN_CLOUD: 'off', SPEKIN_ENGINE_ROUTES: engineMode, SPEKIN_ENGINE_RUNS: runsMode, OD_NEXT_STRATEGY_ROLLOUT: 'active' };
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

  // 1. A first turn whose reply carries the production-ready marker, and the production run after it.
  await plain('b15-next');
  const folder = join(data, 'od', 'projects', 'b15-next');
  const conversation = 'b15-next-chat';
  const first = await ask(turn('b15-next', 'Make a gate log page [mock:ready]'));
  check(first.served === rustRuns, 'an OD Next first turn is ' + (rustRuns ? 'taken by Rust' : 'left to the daemon (' + (first.reason ?? '') + ')'));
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
  await page.goto(WEB + '/p/b15-next/design', { waitUntil: 'networkidle' });
  const send = async (text) => {
    await page.getByRole('textbox', { name: 'Message composer' }).fill(text);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
  };
  await send('Make a gate log page [mock:ready]');
  await until('turn 1: the plan reached Spekin\'s chat', async () => (await replies.last().innerText()).includes('Plan: one page for the Meranti Yard gate log'));
  await until('turn 1 ended succeeded', async () => (await replies.last().getAttribute('data-turn')) === 'succeeded');
  const assistantsNow = () => rows("SELECT id, run_id, run_status, content FROM messages WHERE conversation_id = ? AND role = 'assistant' ORDER BY position", conversation);
  await until('the production run followed the marker on its own and ended', async () => {
    const a = assistantsNow();
    return a.length === 2 && a[1].run_status === 'succeeded';
  }, 60_000);
  check(readFileSync(join(folder, 'index.html'), 'utf8').includes('Budget tracker v1'), 'the production run wrote index.html (version 1)');
  check(!assistantsNow()[0].content.includes('od-production-ready'), 'the marker is not in the plan reply the conversation keeps');
  const [plan, production] = assistantsNow();
  check(/^odnext_assistant_[0-9a-f]{32}$/.test(production.id), 'the production reply has the hand-off\'s own message id (' + production.id.slice(0, 26) + '...)');
  const statusPlan = (await ok(app('/od/api/runs/' + plan.run_id), 'read the plan run')).json;
  const statusProduction = (await ok(app('/od/api/runs/' + production.run_id), 'read the production run')).json;
  check(statusPlan.strategyTask?.taskExecutionId === statusProduction.strategyTask?.taskExecutionId && statusProduction.strategyTask?.outcome === 'completed' && statusProduction.strategyTask.settlementReason === 'ended' && statusProduction.strategyTask.terminal === true, 'one task for both runs: the production run completed it, settled "ended"');
  const lineage = rows('SELECT r.run_id, r.input_stage, r.task_run_index, r.source_run_id, r.settlement_reason, r.final_text_kind FROM strategy_task_runs r JOIN strategy_task_executions e ON e.task_execution_id = r.task_execution_id WHERE e.conversation_id = ? ORDER BY r.task_run_index', conversation);
  check(lineage.length === 2 && lineage[0].run_id === plan.run_id && lineage[0].settlement_reason === 'continued' && lineage[1].run_id === production.run_id && lineage[1].input_stage === 'production' && lineage[1].task_run_index === 1 && lineage[1].source_run_id === plan.run_id && lineage[1].final_text_kind === 'turn', 'lineage: the plan run settled "continued", the production run is run 1 of the task, from the plan run, a production turn');
  await page.reload({ waitUntil: 'networkidle' });
  await until('after a reload Spekin\'s chat shows the plan and the production reply', async () => (await replies.count()) >= 2 && (await replies.last().innerText()).includes('Drew the budget tracker as index.html'));
  await sleep(1500);

  // 2. A follow-up turn on the OD Next conversation.
  const second = await ask(turn('b15-next', 'Change it [mock:v2]'));
  check(second.served === rustRuns, 'the follow-up is ' + (rustRuns ? 'taken by Rust' : 'left to the daemon (' + (second.reason ?? '') + ')'));
  await send('Change it [mock:v2]');
  await until('turn 2: the reply reached Spekin\'s chat', async () => (await replies.last().innerText()).includes('Changed the budget tracker'));
  await until('turn 2 ended succeeded', async () => (await replies.last().getAttribute('data-turn')) === 'succeeded');
  check(readFileSync(join(folder, 'index.html'), 'utf8').includes('Budget tracker v2'), 'turn 2 rewrote index.html (version 2)');
  check(starts.rust === (rustRuns ? 2 : 0) && starts.daemon === (rustRuns ? 0 : 2), 'both chat turns by ' + (rustRuns ? 'Rust' : 'the daemon') + ' (rust ' + starts.rust + ', daemon ' + starts.daemon + '); the production run is the server\'s own');
  await page.screenshot({ path: join(OUT, 'od-b15-marker-follow-up-' + runsMode + '.png') });

  const prompts = readdirSync(join(folder, '.mock')).filter((n) => n.startsWith('prompt-')).sort().map((n) => readFileSync(join(folder, '.mock', n), 'utf8').replace(/^user\nuser\ntext\n/, ''));
  check(prompts.length === 3, 'the mock claude received three prompts (' + prompts.length + ')');
  check(prompts[0].startsWith('<open_design_prompt_bundle') && /<open_design_request_turn [^>]*stage="production"/.test(prompts[1]) && !prompts[2].includes('<open_design_prompt_bundle') && prompts[2].includes('Change it [mock:v2]'), 'the plan run sent the OD Next bundle (' + Buffer.byteLength(prompts[0]) + ' bytes), the production run the production turn (' + Buffer.byteLength(prompts[1]) + ' bytes), the follow-up the resumed delta (' + Buffer.byteLength(prompts[2]) + ' bytes)');
  const assistants = assistantsNow();
  check(assistants.length === 3 && assistants.every((m) => m.run_status === 'succeeded'), 'three replies, all succeeded');
  const sessions = rows('SELECT * FROM agent_sessions WHERE conversation_id = ?', conversation);
  check(sessions.length === 1 && sessions[0].last_message_id === assistants[2].id, 'agent_sessions: one claude session, continued by the follow-up');
  const events = (id) => readFileSync(join(data, 'od', 'runs', id, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const recovery = (id) => events(id).filter((e) => e.data?.type === 'native_session_recovery').map((e) => e.data.nativeSessionRecovery.state);
  check(recovery(assistants[2].run_id).join(',') === 'resume_attempted,resumed', 'the follow-up resumed the session (' + recovery(assistants[2].run_id).join(' then ') + ')');
  const tasks = rows('SELECT task_execution_id, revision, route, input_stage, outcome, execution_mode, execution_intent, deliverable_valid, initial_run_id, latest_run_id, continued_from_task_execution_id, prompt_bundle_utf8_bytes FROM strategy_task_executions WHERE conversation_id = ? ORDER BY created_at, rowid', conversation);
  check(tasks.length === 2 && tasks.every((t) => t.outcome === 'completed') && tasks[0].latest_run_id === production.run_id && tasks[1].continued_from_task_execution_id === tasks[0].task_execution_id, 'two OD Next tasks, both completed, the second continued from the first');
  const bundle2 = rows('SELECT prompt_bundle_text FROM strategy_task_executions WHERE task_execution_id = ?', tasks[1].task_execution_id)[0].prompt_bundle_text;
  check(bundle2.includes('<prior_transcript>') && bundle2.includes('Make a gate log page [mock:ready]'), 'the follow-up task\'s bundle carries the hand-off transcript');
  const runs = rows('SELECT r.run_id, r.input_stage, r.task_run_index, r.source_run_id, r.final_text_kind, r.final_text_utf8_bytes, r.display_timing_json, r.settlement_reason, r.settlement_facts_json, r.cold_start_final_text_json, r.resume_final_text_json FROM strategy_task_runs r JOIN strategy_task_executions e ON e.task_execution_id = r.task_execution_id WHERE e.conversation_id = ? ORDER BY e.created_at, r.task_run_index', conversation);
  const frames = assistants.map((m) => events(m.run_id).map((e) => e.event === 'agent' || e.event === 'diagnostic' ? e.event + ':' + (e.data.type === 'diagnostic' ? e.data.name : e.data.type) : e.event));
  check(frames[1].includes('diagnostic:strategy_production_transport') && frames[1].includes('diagnostic:skill_discovery_policy'), 'the production run\'s journal: the production transport, the discovery policy');

  // 3. Compare with the other mode.
  const times = (s) => s.replace(/("(?:start|end)":)\d{12,}/g, '$1"<time>"');
  const normal = (v) => JSON.parse(times(JSON.stringify(v)).split(data).join('<data>').replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<id>').replace(/odnext_(assistant_|run_)?[0-9a-f]{32,40}/g, '<odnext>').replace(/\b[0-9a-f]{16}\b/g, '<key>').replace(/\b[0-9a-f]{64}\b/g, '<sha256>').replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z/g, '<iso>').replace(/(\\":)\d{13}/g, '$1<time>').replace(/(?<!\\)(":)\d{13}(\.\d+)?/g, '$1"<time>"').replace(/msg_[0-9a-f]{24}/g, '<msg>'));
  const sorted = (v) => Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v;
  const shown = (task) => task && sorted({ ...task, display: { ...task.display, elapsedMs: '<ms>', observedAt: '<time>' } });
  // Known, not compared (as in OD-B14): the daemon's deliverable syntax check (card 4c) adds a
  // diagnostic Rust does not send; promptCache miss reasons (card 4b) are noted only.
  const known = (list) => list.filter((e) => e !== 'diagnostic:deliverable_syntax_validation');
  const cache = assistants.map((m) => JSON.parse(readFileSync(join(data, 'od', 'runs', m.run_id, 'state.json'), 'utf8')).promptCache?.missReason ?? null);
  note('promptCache miss reasons (not compared, card 4b): ' + cache.join(', '));
  const statuses = [];
  for (const m of assistants) statuses.push((await ok(app('/od/api/runs/' + m.run_id), 'read ' + m.run_id)).json);
  const record = normal({
    prompts,
    tasks,
    runs,
    replies: assistants.map((m) => ({ id: m.id, content: m.content })),
    evidence: rows('SELECT e.files_written, e.unknown, e.source_mask FROM strategy_task_run_write_evidence e JOIN strategy_task_runs r ON r.run_id = e.run_id ORDER BY r.created_at'),
    devloop: rows('SELECT stage_id, iteration, tokens_used FROM run_devloop_iterations ORDER BY rowid'),
    frames: frames.map(known),
    strategyTasks: statuses.map((s) => shown(s.strategyTask)),
    telemetry: statuses.map((s) => s.taskTelemetry && sorted({ ...s.taskTelemetry, sampledAt: '<time>' })),
    states: assistants.map((m) => {
      const s = JSON.parse(readFileSync(join(data, 'od', 'runs', m.run_id, 'state.json'), 'utf8'));
      return { strategyTask: s.strategyTask && { ...s.strategyTask, display: { ...s.strategyTask.display, elapsedMs: '<ms>', observedAt: '<time>' } }, deliverable: [s.deliverableValid, s.deliverableValidation, s.deliverableEntryFile, s.deliverableArtifactKind], artifacts: [s.artifactCount, s.artifactPaths] };
    }),
  });
  writeFileSync(join(OUT, 'od-b15-' + runsMode + '.json'), JSON.stringify(record, null, 1));
  const otherMode = rustRuns ? 'daemon' : 'rust';
  const otherFile = join(OUT, 'od-b15-' + otherMode + '.json');
  if (existsSync(otherFile)) {
    const theirs = JSON.parse(readFileSync(otherFile, 'utf8'));
    const keys = Object.keys(record).filter((k) => JSON.stringify(record[k]) !== JSON.stringify(theirs[k]));
    summary.compared = Object.keys(record).length - keys.length + '/' + Object.keys(record).length;
    check(keys.length === 0, 'what this mode left equals the ' + otherMode + ' mode\'s (' + Object.keys(record).join(', ') + ')' + (keys.length ? '; differs: ' + keys.join(', ') : ''));
  } else {
    note('no ' + otherMode + '-mode record in tools/e2e/out yet: run SPEKIN_ENGINE_RUNS=' + otherMode + ' node tools/e2e/live/od-b15.mjs to compare');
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
console.log('[OD-B15] SPEKIN_ENGINE_RUNS=' + runsMode + ': rust ' + starts.rust + ', daemon ' + starts.daemon + ' chat start(s); prompts ' + summary.prompts.join('/') + ' bytes' + (summary.compared ? '; equal to the other mode in ' + summary.compared + ' records' : ''));
console.log('OD-B15 live proof passed. Screenshots, records and the app log are in tools/e2e/out/.');
