// OD-B17 "What the claude stream tells: task lists on follow-ups, sub-agent coverage": the live proof
// (docs/handoff/real-app.md, OD-B17). Starts `npm run app` itself on free-standing ports with a temporary
// data folder and the mock claude, in the mode SPEKIN_ENGINE_RUNS names.
//   1. The engine's OD Next rollout off. From Spekin's chat on a plain project, a turn that declares a
//      task list ([mock:todo]: TodoWrite, one step done, two open), then a follow-up turn in the same
//      chat: its request opens with the daemon's recall of that list ("## Where an earlier turn's task
//      list stood", the whole plan with each step's status), and in the rust mode Rust takes it (card 4d).
//   2. The app restarted with the rollout active. From Spekin's chat on another plain project, an OD
//      Next run whose agent starts a Task sub-agent ([mock:task]): the claude_child_runtime_fact and
//      claude_child_tool_runtime_fact diagnostics, child_evidence_coverage_v1 with knownChildCount 1, and
//      the sub-agent's own frames kept out of the reply (card 4e-2).
//   3. What both modes leave (the recall block, the request, the task list declared, the facts, the
//      coverage, the replies, the run states, the page) is written to tools/e2e/out/od-b17-<mode>.json
//      (ids, times and the data folder normalised) and compared with the other mode's when that file is there.
//   4. 0 page errors, no sideways scroll, and Ctrl+C leaves no process (both app runs).
// Fictional content only. Ports OD_B17_{WEB,API,OD}_PORT (5491, 9491, 9492).
// Run: SPEKIN_ENGINE_RUNS=daemon node tools/e2e/live/od-b17.mjs, then SPEKIN_ENGINE_RUNS=rust (either order).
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

const answers = engineWatch('OD-B17');
const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const { chromium } = createRequire(join(ROOT, 'package.json'))('@playwright/test');
const OUT = join(ROOT, 'tools/e2e/out');
const MOCKS = join(ROOT, 'tools/e2e/live/mock');
const PORTS = { web: Number(process.env.OD_B17_WEB_PORT || 5491), api: Number(process.env.OD_B17_API_PORT || 9491), od: Number(process.env.OD_B17_OD_PORT || 9492) };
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
    console.error('FAIL  port ' + port + ' (' + name + ') is in use; stop what is on it or set OD_B17_' + name.toUpperCase() + '_PORT');
    process.exit(1);
  }
}

mkdirSync(OUT, { recursive: true });
const data = mkdtempSync(join(tmpdir(), 'spekin-od-b17-'));
const logFile = join(OUT, 'od-b17-app.log');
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
const HEADING = "## Where an earlier turn's task list stood";
const RELIST_END = 'Do not mention this note itself to the user.';
const events = (id) => readFileSync(join(data, 'od', 'runs', id, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const prompts = (folder) => readdirSync(join(folder, '.mock')).filter((n) => n.startsWith('prompt-')).sort().map((n) => readFileSync(join(folder, '.mock', n), 'utf8'));
const replyRows = (id) => rows("SELECT id, run_id, run_status, content, events_json FROM messages WHERE conversation_id = ? AND role = 'assistant' ORDER BY position", id + '-chat');
try {
  await startApp();
  const ask = async (body) => (await ok(rust('/od/api/spekin/served-run-start', { method: 'POST', body }), 'served-run-start')).json;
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
  const send = async (text) => {
    await page.getByRole('textbox', { name: 'Message composer' }).fill(text);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
  };
  const screens = async (what) => {
    check(failed.length === 0, what + ': no run call failed in the browser' + (failed.length ? ': ' + failed.join(' ; ') : ''));
    check(pageErrors.length === 0, what + ': Spekin\'s screens, 0 page errors' + (pageErrors.length ? ': ' + pageErrors.join(' | ') : ''));
    const [scroll, inner] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
    check(scroll <= inner + 2, what + ': no sideways scroll (' + scroll + ' <= ' + inner + ')');
  };

  // 1. A task list, then a follow-up that recalls it (the rollout off: legacy turns).
  const listId = 'b17-list';
  await plain(listId);
  check((await ask(turn(listId, 'Make a gate log page [mock:todo]'))).served === rustRuns, listId + ': the first turn is ' + (rustRuns ? 'taken by Rust' : 'left to the daemon'));
  await page.goto(WEB + '/p/' + listId + '/design', { waitUntil: 'networkidle' });
  await send('Make a gate log page [mock:todo]');
  await until(listId + ': turn 1 streamed into Spekin\'s chat', async () => (await replies.last().innerText()).includes('the crane filter and the phone check are still open'));
  await until(listId + ': turn 1 ended succeeded', async () => (await replies.last().getAttribute('data-turn')) === 'succeeded');
  await sleep(1000);
  const declared = JSON.parse(replyRows(listId)[0].events_json ?? '[]').filter((e) => e.kind === 'tool_use' && e.name === 'TodoWrite');
  check(declared.length === 1 && declared[0].input?.todos?.length === 3, listId + ': turn 1 declared a task list of 3 steps (TodoWrite in the reply\'s events)');
  // OD-B13 refused this before OD-B17: a conversation whose earlier turn declared a task list.
  const followAsk = await ask(turn(listId, 'Change it [mock:v2]'));
  check(followAsk.served === rustRuns, listId + ': the follow-up after a task list is ' + (rustRuns ? 'taken by Rust' : 'left to the daemon') + (followAsk.reason ? ' (' + followAsk.reason + ')' : ''));
  await send('Change it [mock:v2]');
  await until(listId + ': turn 2 streamed into Spekin\'s chat', async () => (await replies.count()) >= 2 && (await replies.last().innerText()).includes('Changed the budget tracker'));
  await until(listId + ': turn 2 ended succeeded', async () => (await replies.last().getAttribute('data-turn')) === 'succeeded');
  await sleep(1000);
  const listFolder = join(data, 'od', 'projects', listId);
  const sent = prompts(listFolder);
  check(sent.length === 2, listId + ': the mock claude received 2 prompts');
  check(!sent[0].includes(HEADING), listId + ': turn 1\'s request has no recall');
  const at = sent[1].indexOf(HEADING);
  const end = sent[1].indexOf(RELIST_END, at);
  check(at >= 0 && end > at, listId + ': turn 2\'s request opens with the recall of the task list');
  const recall = sent[1].slice(at, end + RELIST_END.length);
  const request = sent[1].slice(end + RELIST_END.length);
  for (const line of ['1. [completed] Draw the gate log table', '2. [in_progress] Add the crane filter', '3. [pending] Check the page on a phone']) check(recall.includes(line), listId + ': the recall lists "' + line + '"');
  check(request.trim() === 'Change it [mock:v2]', listId + ': the user\'s words follow the recall (' + JSON.stringify(request.trim()) + ')');
  const listRows = replyRows(listId);
  await page.screenshot({ path: join(OUT, 'od-b17-list-' + runsMode + '.png') });
  await screens('task list');
  check(starts[who] === 2 && starts[rustRuns ? 'daemon' : 'rust'] === 0, 'both chat turns were started by ' + (rustRuns ? 'Rust' : 'the daemon') + ' (rust ' + starts.rust + ', daemon ' + starts.daemon + ')');
  const listRecord = {
    declared: declared[0].input.todos,
    recall,
    request: request.trim(),
    recallBytes: Buffer.byteLength(recall),
    replies: listRows.map((r) => r.content),
    runStatus: listRows.map((r) => r.run_status),
    page: readFileSync(join(listFolder, 'index.html'), 'utf8'),
  };

  // 2. The app again, the rollout active: an OD Next run with a Task sub-agent.
  await stopApp();
  env.OD_NEXT_STRATEGY_ROLLOUT = 'active';
  await startApp();
  const taskId = 'b17-task';
  await plain(taskId);
  check((await ask(turn(taskId, 'Make a gate log page [mock:task]'))).served === rustRuns, taskId + ': the OD Next turn is ' + (rustRuns ? 'taken by Rust' : 'left to the daemon'));
  await page.goto(WEB + '/p/' + taskId + '/design', { waitUntil: 'networkidle' });
  await send('Make a gate log page [mock:task]');
  await until(taskId + ': the run ended succeeded in Spekin\'s chat', async () => (await replies.count()) >= 1 && (await replies.last().getAttribute('data-turn')) === 'succeeded', 120_000);
  await sleep(1500);
  const [reply] = replyRows(taskId);
  const all = events(reply.run_id);
  const agent = all.filter((e) => e.event === 'agent').map((e) => e.data);
  const childFacts = agent.filter((d) => d.type === 'diagnostic' && d.name === 'claude_child_runtime_fact');
  const toolFacts = agent.filter((d) => d.type === 'diagnostic' && d.name === 'claude_child_tool_runtime_fact');
  const coverage = agent.find((d) => d.type === 'diagnostic' && d.name === 'child_evidence_coverage_v1')?.coverage;
  check(all.some((e) => e.event === 'start' && e.data?.strategyTask), taskId + ': the run carries a strategy task (OD Next)');
  check(childFacts.map((f) => f.state).join(',') === 'started,completed' && childFacts.every((f) => f.childId === 'toolu_mock_task'), taskId + ': the sub-agent started and completed (claude_child_runtime_fact: ' + childFacts.map((f) => f.state).join(', ') + ')');
  const done = childFacts.find((f) => f.state === 'completed');
  check(done?.nativeAgentType === 'general-purpose' && typeof done?.promptHash === 'string' && done.promptSafePayload?.messageCount === 1, taskId + ': the completed fact carries the agent type and the redacted prompt (' + done?.promptBytes + ' bytes)');
  check(toolFacts.map((f) => f.toolName + ' ' + f.state).join(',') === 'Glob started,Glob completed', taskId + ': the sub-agent\'s Glob call started and completed (claude_child_tool_runtime_fact)');
  check(coverage?.availability === 'complete' && coverage.knownChildCount === 1 && coverage.explicitZero === false, taskId + ': child_evidence_coverage_v1 is complete with 1 known sub-agent');
  check(!agent.some((d) => d.type === 'text_delta' && /no index\.html yet/.test(d.delta ?? '')) && !agent.some((d) => d.type === 'tool_use' && d.id === 'toolu_mock_sub_glob'), taskId + ': the sub-agent\'s own frames are not shown as the agent\'s');
  check(agent.some((d) => d.type === 'tool_use' && d.name === 'Task'), taskId + ': the Task call itself is shown');
  await page.screenshot({ path: join(OUT, 'od-b17-task-' + runsMode + '.png') });
  await screens('sub-agent');
  check(starts[who] === 3 && starts[rustRuns ? 'daemon' : 'rust'] === 0, 'all three chat runs were started by ' + (rustRuns ? 'Rust' : 'the daemon') + ' (rust ' + starts.rust + ', daemon ' + starts.daemon + ')');
  const taskRecord = {
    childFacts,
    toolFacts,
    coverage,
    shown: agent.filter((d) => ['tool_use', 'tool_result'].includes(d.type)).map((d) => ({ type: d.type, name: d.name ?? null, id: d.id ?? d.toolUseId ?? null })),
    reply: reply.content,
    runStatus: reply.run_status,
    page: readFileSync(join(data, 'od', 'projects', taskId, 'index.html'), 'utf8'),
  };

  // 3. Compare with the other mode.
  const normal = (v) => JSON.parse(JSON.stringify(v).split(data).join('<data>').replace(/("[A-Za-z]*DurationMs":)\d+(\.\d+)?/g, '$1"<ms>"').replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<id>').replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z/g, '<iso>').replace(/(\\":\s*)\d{13}(\.\d+)?/g, '$1<time>').replace(/(":)\d{13}(\.\d+)?/g, '$1"<time>"').replace(/msg_[0-9a-f]{24}/g, '<msg>'));
  const record = normal({ list: listRecord, task: taskRecord });
  writeFileSync(join(OUT, 'od-b17-' + runsMode + '.json'), JSON.stringify(record, null, 1));
  const otherMode = rustRuns ? 'daemon' : 'rust';
  const otherFile = join(OUT, 'od-b17-' + otherMode + '.json');
  if (existsSync(otherFile)) {
    const theirs = JSON.parse(readFileSync(otherFile, 'utf8'));
    const flat = (r) => Object.entries(r).flatMap(([run, keys]) => Object.entries(keys).map(([k, v]) => [run + '.' + k, JSON.stringify(v)]));
    const mine = flat(record);
    const other = Object.fromEntries(flat(theirs));
    const differ = mine.filter(([k, v]) => other[k] !== v).map(([k]) => k);
    summary.compared = mine.length - differ.length + '/' + mine.length;
    check(differ.length === 0, 'what this mode left equals the ' + otherMode + ' mode\'s (' + mine.map(([k]) => k).join(', ') + ')' + (differ.length ? '; differs: ' + differ.join(', ') : ''));
  } else {
    note('no ' + otherMode + '-mode record in tools/e2e/out yet: run SPEKIN_ENGINE_RUNS=' + otherMode + ' node tools/e2e/live/od-b17.mjs to compare');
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
console.log('[OD-B17] SPEKIN_ENGINE_RUNS=' + runsMode + ': rust ' + starts.rust + ', daemon ' + starts.daemon + ' chat start(s)' + (summary.compared ? '; equal to the other mode in ' + summary.compared + ' records' : ''));
console.log('OD-B17 live proof passed. Screenshots, records and the app log are in tools/e2e/out/.');
