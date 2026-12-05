// OD-B18 "Run card 2: failures, retries, watchdogs, cancel timings, restart reconcile, the resume
// reseed": the live proof (docs/handoff/real-app.md, OD-B18). Starts `npm run app` itself on
// free-standing ports with a temporary data folder and the mock claude, in the mode SPEKIN_ENGINE_RUNS
// names, the engine's OD Next rollout off, the inactivity watchdog at 5 s (OD_CHAT_RUN_INACTIVITY_*).
// From Spekin's chat, each on its own plain project:
//   1. A run that fails ([mock:fail]: exit 1 with an upstream 500): retried once on the same run, then
//      failed with the daemon's failure naming (upstream_unavailable, retry, retryable).
//   2. A watchdog stop ([mock:silent]: no output): the inactivity watchdog stops it, it is retried once
//      and ends failed (timeout / inactivity_timeout, terminalTrigger inactivity_watchdog).
//   3. A refused resume reseeded: a first turn, then a follow-up whose --resume the CLI refuses
//      ([mock:noresume]): the refusal is suppressed, the turn runs again on a fresh session and
//      succeeds (agent_resume_auto_reseed, nativeSessionRecovery auto_reseeded).
//   4. A stop: a talking run ([mock:slow]) stopped with Spekin's Stop button: canceled, user_stop, SIGTERM.
//   5. A server restart during a run: a talking run, then the whole app stopped hard (SIGKILL to every
//      process; within `npm run app` a dead Rust server takes the app down) and started again: the run
//      is settled as the daemon settles its own (canceled, daemon_shutdown, DAEMON_RESTARTED,
//      daemon_restart) and its message too; in the rust mode no in-flight mark is left.
//   6. What both modes leave (statuses, failure fields, event sequences, replies, message states) is
//      written to tools/e2e/out/od-b18-<mode>.json (ids, times and the data folder normalised) and
//      compared with the other mode's when that file is there.
//   7. 0 page errors, no sideways scroll, and Ctrl+C leaves no process.
// Fictional content only. Ports OD_B18_{WEB,API,OD}_PORT (5501, 9501, 9502).
// Run: SPEKIN_ENGINE_RUNS=daemon node tools/e2e/live/od-b18.mjs, then SPEKIN_ENGINE_RUNS=rust (either order).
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

const answers = engineWatch('OD-B18');
const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const { chromium } = createRequire(join(ROOT, 'package.json'))('@playwright/test');
const OUT = join(ROOT, 'tools/e2e/out');
const MOCKS = join(ROOT, 'tools/e2e/live/mock');
const PORTS = { web: Number(process.env.OD_B18_WEB_PORT || 5501), api: Number(process.env.OD_B18_API_PORT || 9501), od: Number(process.env.OD_B18_OD_PORT || 9502) };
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
    console.error('FAIL  port ' + port + ' (' + name + ') is in use; stop what is on it or set OD_B18_' + name.toUpperCase() + '_PORT');
    process.exit(1);
  }
}

mkdirSync(OUT, { recursive: true });
const data = mkdtempSync(join(tmpdir(), 'spekin-od-b18-'));
const logFile = join(OUT, 'od-b18-app.log');
const log = createWriteStream(logFile);
const env = { ...process.env, PATH: MOCKS + delimiter + process.env.PATH, SPEKIN_DATA: data, SPK_WEB_PORT: String(PORTS.web), SPK_API_PORT: String(PORTS.api), SPEKIN_OD_PORT: String(PORTS.od), SPEKIN_CLOUD: 'off', SPEKIN_ENGINE_ROUTES: engineMode, SPEKIN_ENGINE_RUNS: runsMode, OD_NEXT_STRATEGY_ROLLOUT: 'off', OD_CHAT_RUN_INACTIVITY_TIMEOUT_MS: '5000', OD_CHAT_RUN_INACTIVITY_KILL_GRACE_MS: '300' };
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
const events = (id) => readFileSync(join(data, 'od', 'runs', id, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const replyRows = (id) => rows("SELECT id, run_id, run_status, content, events_json FROM messages WHERE conversation_id = ? AND role = 'assistant' ORDER BY position", id + '-chat');
/** OD-B18: the whole app stopped hard, as a crash or power loss would: SIGKILL to every process. */
async function crashApp() {
  const app = running;
  running = null;
  const tree = descendants(app.child.pid);
  for (const p of [{ pid: app.child.pid }, ...tree]) {
    try {
      process.kill(p.pid, 'SIGKILL');
    } catch {}
  }
  await Promise.race([app.exited, sleep(10_000)]);
  for (let i = 0; i < 80 && (await Promise.all(Object.values(PORTS).map(listening))).some(Boolean); i++) await sleep(250);
  const alive = new Set(processes().map((p) => p.pid));
  check(tree.every((p) => !alive.has(p.pid)), 'the hard stop left no process of the app');
}

const statusOf = async (runId) => (await ok(app('/od/api/runs/' + runId), 'read the run')).json;
/** What a run's record and journal say, for the comparison between modes. */
function runRecord(status, runId) {
  const keys = ['status', 'exitCode', 'signal', 'error', 'errorCode', 'failureCategory', 'failureDetail', 'failureAction', 'retryable', 'terminalTrigger', 'cancelOrigin', 'cancelRequested', 'resumable', 'retryAttemptCount', 'cumulativeRetryAttemptCount'];
  const state = JSON.parse(readFileSync(join(data, 'od', 'runs', runId, 'state.json'), 'utf8'));
  return {
    status: Object.fromEntries(keys.map((k) => [k, status[k] ?? null])),
    state: Object.fromEntries([...keys, 'terminalRecoveryReason'].map((k) => [k, state[k] ?? null])),
    events: events(runId).map((e) => e.event + (e.data?.type ? ':' + e.data.type : '') + (e.data?.name ? ':' + e.data.name : '')),
  };
}
const turnOf = (id) => replyRows(id).map((r) => ({ runStatus: r.run_status, content: r.content, statuses: JSON.parse(r.events_json ?? '[]').filter((e) => e.kind === 'status').map((e) => e.label + (e.failureCategory ? ' ' + e.failureCategory : '')) }));

try {
  await startApp();
  const ask = async (body) => (await ok(rust('/od/api/spekin/served-run-start', { method: 'POST', body }), 'served-run-start')).json;
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  answers.watch(context);
  let page = await context.newPage();
  const pageErrors = [];
  const failed = [];
  const watchPage = (p) => {
    p.on('pageerror', (e) => pageErrors.push(e.message.slice(0, 200)));
    p.on('response', (r) => {
      const { pathname } = new URL(r.url());
      const by = r.headers()['x-spekin-engine'] === 'rust' ? 'rust' : 'daemon';
      if (r.request().method() === 'POST' && pathname === '/od/api/runs') starts[by]++;
      if (pathname.startsWith('/od/api/runs') && r.status() >= 400) failed.push(r.status() + ' ' + by + ' ' + r.request().method() + ' ' + pathname);
    });
  };
  watchPage(page);
  const replies = () => page.locator('.sp-msgs .sp-ai[data-turn]');
  const send = async (text) => {
    await page.getByRole('textbox', { name: 'Message composer' }).fill(text);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
  };
  const ended = (id, state, ms = 60_000) => until(id + ': the turn ended ' + state + ' in Spekin\'s chat', async () => (await replies().last().getAttribute('data-turn')) === state, ms);
  const screens = async (what) => {
    check(failed.length === 0, what + ': no run call failed in the browser' + (failed.length ? ': ' + failed.join(' ; ') : ''));
    check(pageErrors.length === 0, what + ': Spekin\'s screens, 0 page errors' + (pageErrors.length ? ': ' + pageErrors.join(' | ') : ''));
    const [scroll, inner] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
    check(scroll <= inner + 2, what + ': no sideways scroll (' + scroll + ' <= ' + inner + ')');
  };
  const open = async (id, text) => {
    await plain(id);
    check((await ask(turn(id, text))).served === rustRuns, id + ': the turn is ' + (rustRuns ? 'taken by Rust' : 'left to the daemon'));
    await page.goto(WEB + '/p/' + id + '/design', { waitUntil: 'networkidle' });
    await send(text);
  };
  const records = {};

  // 1. A run that fails, retried once on the same run.
  const failId = 'b18-fail';
  await open(failId, 'Make a gate log page [mock:fail]');
  await ended(failId, 'failed');
  await until(failId + ': the chat says the run failed', async () => (await replies().last().innerText()).includes('This run failed.'));
  await sleep(1000);
  const [failReply] = replyRows(failId);
  const fail = await statusOf(failReply.run_id);
  const failEvents = events(failReply.run_id);
  check(failEvents.filter((e) => e.event === 'run_retry_attempted').length === 1 && failEvents.filter((e) => e.event === 'start').length === 2, failId + ': retried once on the same run (run_retry_attempted, a second start)');
  check(fail.status === 'failed' && fail.failureCategory === 'upstream_unavailable' && fail.failureAction === 'retry' && fail.retryable === true, failId + ': failed as ' + fail.failureCategory + ' / ' + fail.failureDetail + ', action ' + fail.failureAction + ', retryable ' + fail.retryable);
  check(failEvents.some((e) => e.event === 'error' && typeof e.data?.stderrTail === 'string' && e.data.stderrTail.includes('the upstream request failed')), failId + ': the error card carries the agent\'s stderr tail');
  check(failEvents.some((e) => e.event === 'run_retry_finished' && e.data?.retry_result === 'failed'), failId + ': run_retry_finished says failed');
  records.fail = { ...runRecord(fail, failReply.run_id), turn: turnOf(failId) };
  await page.screenshot({ path: join(OUT, 'od-b18-fail-' + runsMode + '.png') });
  await screens('failed run');

  // 2. The watchdog stops a silent agent; the retry is stopped too.
  const watchId = 'b18-watchdog';
  await open(watchId, 'Make a gate log page [mock:silent]');
  await ended(watchId, 'failed', 90_000);
  await sleep(1000);
  const [watchReply] = replyRows(watchId);
  const watch = await statusOf(watchReply.run_id);
  check(watch.terminalTrigger === 'inactivity_watchdog' && watch.failureCategory === 'timeout' && watch.failureDetail === 'inactivity_timeout', watchId + ': stopped by the inactivity watchdog (' + watch.terminalTrigger + ', ' + watch.failureCategory + ' / ' + watch.failureDetail + ')');
  check(/^Agent stalled without emitting any new output for 5s\./.test(watch.error ?? ''), watchId + ': the stall message names 5 s');
  check(events(watchReply.run_id).filter((e) => e.event === 'run_retry_attempted').length === 1, watchId + ': retried once before it failed');
  records.watchdog = { ...runRecord(watch, watchReply.run_id), turn: turnOf(watchId) };
  await screens('watchdog');

  // 3. A refused resume, reseeded.
  const resumeId = 'b18-resume';
  await open(resumeId, 'Make a gate log page');
  await ended(resumeId, 'succeeded');
  check((await ask(turn(resumeId, 'Change it [mock:noresume]'))).served === rustRuns, resumeId + ': the follow-up is ' + (rustRuns ? 'taken by Rust' : 'left to the daemon'));
  await send('Change it [mock:noresume]');
  await until(resumeId + ': the follow-up streamed into Spekin\'s chat', async () => (await replies().count()) >= 2 && (await replies().last().innerText()).includes('Changed the budget tracker'));
  await ended(resumeId, 'succeeded');
  await sleep(1000);
  const resumeRows = replyRows(resumeId);
  const reseeded = events(resumeRows[1].run_id);
  const seed = reseeded.find((e) => e.event === 'diagnostic' && e.data?.type === 'agent_resume_auto_reseed');
  check(seed?.data?.reason === 'resume_failed' && seed.data.stale_session_cleared === true, resumeId + ': the refused resume was reseeded (agent_resume_auto_reseed, resume_failed)');
  check(reseeded.some((e) => e.event === 'diagnostic' && e.data?.type === 'agent_resume_failed_suppressed'), resumeId + ': the refusal was kept out of the chat (agent_resume_failed_suppressed)');
  check(seed.data.nativeSessionRecovery?.state === 'auto_reseeded', resumeId + ': the session recovery says auto_reseeded');
  const resumeStatus = await statusOf(resumeRows[1].run_id);
  check(resumeStatus.status === 'succeeded', resumeId + ': the follow-up succeeded');
  records.resume = { ...runRecord(resumeStatus, resumeRows[1].run_id), turn: turnOf(resumeId) };
  await page.screenshot({ path: join(OUT, 'od-b18-resume-' + runsMode + '.png') });
  await screens('refused resume');

  // 4. Stop, with Spekin's Stop button.
  const stopId = 'b18-stop';
  await open(stopId, 'Make a gate log page [mock:slow]');
  await until(stopId + ': the agent talks', async () => (await replies().last().innerText()).includes('Still working on it.'));
  await page.getByRole('button', { name: 'Stop run' }).click();
  await ended(stopId, 'canceled', 20_000);
  await sleep(1000);
  const [stopReply] = replyRows(stopId);
  const stop = await statusOf(stopReply.run_id);
  check(stop.status === 'canceled' && stop.cancelOrigin === 'user_stop' && stop.signal === 'SIGTERM', stopId + ': canceled by the user (' + stop.cancelOrigin + ', ' + stop.signal + ')');
  check(processes().filter((p) => p.command.includes('mock/claude') && p.command.includes(stopId)).length === 0, stopId + ': no agent process is left after Stop');
  records.stop = { ...runRecord(stop, stopReply.run_id), turn: turnOf(stopId).map((t) => ({ ...t, content: '<talk>' })) };
  await screens('stop');

  // 5. A hard stop of the app during a run, then its next start.
  const restartId = 'b18-restart';
  await open(restartId, 'Make a gate log page [mock:slow]');
  await until(restartId + ': the agent talks', async () => (await replies().last().innerText()).includes('Still working on it.'));
  const [cut] = replyRows(restartId);
  const live = await statusOf(cut.run_id);
  check(['queued', 'running'].includes(live.status) && ['queued', 'running', null].includes(cut.run_status), restartId + ': the run is in flight (run ' + live.status + ', message ' + cut.run_status + ')');
  await page.close();
  await crashApp();
  await startApp();
  page = await context.newPage();
  watchPage(page);
  await page.goto(WEB + '/p/' + restartId + '/design', { waitUntil: 'networkidle' });
  await until(restartId + ': after the restart the turn shows stopped', async () => (await replies().last().getAttribute('data-turn')) === 'canceled', 30_000);
  const read = await ok(app('/od/api/runs/' + cut.run_id), 'read the run');
  const settled = read.json;
  note(restartId + ': the read after the restart was answered by ' + read.who + '; state.json keys: ' + Object.keys(JSON.parse(readFileSync(join(data, 'od', 'runs', cut.run_id, 'state.json'), 'utf8'))).slice(-6).join(' '));
  check(settled.status === 'canceled' && settled.cancelOrigin === 'daemon_shutdown' && settled.errorCode === 'DAEMON_RESTARTED' && settled.terminalTrigger === 'daemon_restart', restartId + ': settled as the daemon settles its own (' + [settled.status, settled.cancelOrigin, settled.errorCode, settled.terminalTrigger].join(', ') + ')');
  check(replyRows(restartId)[0].run_status === 'canceled', restartId + ': its message is settled canceled');
  if (rustRuns) {
    const marks = join(data, 'engine', 'runs-in-flight');
    check(!existsSync(marks) || readdirSync(marks).length === 0, restartId + ': no in-flight mark is left after the start');
    check(existsSync(join(data, 'engine', 'runs-owned', cut.run_id)), restartId + ': the run stays marked as this server\'s');
  }
  records.restart = { ...runRecord(settled, cut.run_id), events: '<cut by the restart>', turn: turnOf(restartId).map((t) => ({ ...t, content: '<talk>' })) };
  // The daemon rewrites the record of a run it loaded back (`durableRunState`, which keeps no
  // terminalRecoveryReason); a run the Rust server owns keeps the field (docs/handoff/real-app.md,
  // OD-B18, known differences). Shown, not compared.
  note(restartId + ': state.json terminalRecoveryReason is ' + JSON.stringify(records.restart.state.terminalRecoveryReason));
  records.restart.state.terminalRecoveryReason = '<shown above>';
  await page.screenshot({ path: join(OUT, 'od-b18-restart-' + runsMode + '.png') });
  await screens('restart');
  check(starts[who] === 6 && starts[rustRuns ? 'daemon' : 'rust'] === 0, 'all six chat runs were started by ' + (rustRuns ? 'Rust' : 'the daemon') + ' (rust ' + starts.rust + ', daemon ' + starts.daemon + ')');

  // 6. Compare with the other mode.
  const normal = (v) => JSON.parse(JSON.stringify(v).split(data).join('<data>').replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<id>').replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z/g, '<iso>').replace(/msg_[0-9a-f]{24}/g, '<msg>'));
  const record = normal(records);
  writeFileSync(join(OUT, 'od-b18-' + runsMode + '.json'), JSON.stringify(record, null, 1));
  const otherMode = rustRuns ? 'daemon' : 'rust';
  const otherFile = join(OUT, 'od-b18-' + otherMode + '.json');
  if (existsSync(otherFile)) {
    const theirs = JSON.parse(readFileSync(otherFile, 'utf8'));
    const flat = (r) => Object.entries(r).flatMap(([run, keys]) => Object.entries(keys).map(([k, v]) => [run + '.' + k, JSON.stringify(v)]));
    const mine = flat(record);
    const other = Object.fromEntries(flat(theirs));
    const differ = mine.filter(([k, v]) => other[k] !== v).map(([k]) => k);
    summary.compared = mine.length - differ.length + '/' + mine.length;
    check(differ.length === 0, 'what this mode left equals the ' + otherMode + ' mode\'s (' + mine.map(([k]) => k).join(', ') + ')' + (differ.length ? '; differs: ' + differ.join(', ') : ''));
  } else {
    note('no ' + otherMode + '-mode record in tools/e2e/out yet: run SPEKIN_ENGINE_RUNS=' + otherMode + ' node tools/e2e/live/od-b18.mjs to compare');
  }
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
console.log('[OD-B18] SPEKIN_ENGINE_RUNS=' + runsMode + ': rust ' + starts.rust + ', daemon ' + starts.daemon + ' chat start(s)' + (summary.compared ? '; equal to the other mode in ' + summary.compared + ' records' : ''));
console.log('OD-B18 live proof passed. Screenshots, records and the app log are in tools/e2e/out/.');
