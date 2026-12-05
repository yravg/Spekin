// OD-B19 "Spekin's own projects, the post-tool continue, run card 3c": the live proof
// (docs/handoff/real-app.md, OD-B19). Starts `npm run app` itself on free-standing ports with a temporary
// data folder and the mock claude, in the mode SPEKIN_ENGINE_RUNS names, the engine's OD Next rollout as
// a normal user has it (on). From Spekin's own screens:
//   1. An idea on Home: the project is made with metadata and its first turn runs on the OD Next path.
//   2. A chat follow-up in that project.
//   3. A deck turn in it: Rust's with rust since OD-B20 (run card 3h; a Spekin project's kind asks for no craft).
//   4. A New project (the dialog from Home), then its first turn in Spekin's chat.
//   5. A media turn on a plain project: with the rollout on it is on the OD Next path too (Rust's since OD-B20).
//   6. The app started again with the OD Next rollout off: a media turn, then a deck turn (the craft
//      references) on that plain project, through the legacy composer of card 3c.
//   7. Counts which server started each run (rust 6 with rust since OD-B20; daemon 6 with daemon), writes
//      what each project's turns left (replies, run records, journals, files, the project's binding) to
//      tools/e2e/out/od-b19-<mode>.json and compares it with the other mode's when that file is there.
//   8. 0 page errors, no sideways scroll, and Ctrl+C leaves no process.
// Fictional content only. Ports OD_B19_{WEB,API,OD}_PORT (5511, 9511, 9512).
// Run: SPEKIN_ENGINE_RUNS=daemon node tools/e2e/live/od-b19.mjs, then SPEKIN_ENGINE_RUNS=rust (either order).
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

const answers = engineWatch('OD-B19');
const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const { chromium } = createRequire(join(ROOT, 'package.json'))('@playwright/test');
const OUT = join(ROOT, 'tools/e2e/out');
const MOCKS = join(ROOT, 'tools/e2e/live/mock');
const PORTS = { web: Number(process.env.OD_B19_WEB_PORT || 5511), api: Number(process.env.OD_B19_API_PORT || 9511), od: Number(process.env.OD_B19_OD_PORT || 9512) };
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
    console.error('FAIL  port ' + port + ' (' + name + ') is in use; stop what is on it or set OD_B19_' + name.toUpperCase() + '_PORT');
    process.exit(1);
  }
}

mkdirSync(OUT, { recursive: true });
const data = mkdtempSync(join(tmpdir(), 'spekin-od-b19-'));
const logFile = join(OUT, 'od-b19-app.log');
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
  // The project's conversation as the engine holds it (a Spekin project's is not `<id>-chat`).
  const conversationId = conversationOf(id);
  return { agentId: 'claude', projectId: id, conversationId, message: '## user\n' + text, currentPrompt: text, userMessageId: randomUUID(), assistantMessageId: message, clientRequestId: message, sessionMode: 'design' };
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
function conversationOf(id) {
  try {
    return rows('SELECT id FROM conversations WHERE project_id = ? ORDER BY created_at LIMIT 1', id)[0]?.id ?? id + '-chat';
  } catch {
    return id + '-chat';
  }
}
const who = rustRuns ? 'rust' : 'daemon';
const events = (id) => readFileSync(join(data, 'od', 'runs', id, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const replyRows = (id) => rows("SELECT id, run_id, run_status, content, events_json FROM messages WHERE conversation_id = ? AND role = 'assistant' ORDER BY position", id + '-chat');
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
  const page = await context.newPage();
  const pageErrors = [];
  const failed = [];
  const by = [];
  page.on('pageerror', (e) => pageErrors.push(e.message.slice(0, 200)));
  page.on('response', (r) => {
    const { pathname } = new URL(r.url());
    const server = r.headers()['x-spekin-engine'] === 'rust' ? 'rust' : 'daemon';
    if (r.request().method() === 'POST' && pathname === '/od/api/runs') {
      starts[server]++;
      by.push(server);
    }
    if (pathname.startsWith('/od/api/runs') && r.status() >= 400) failed.push(r.status() + ' ' + server + ' ' + r.request().method() + ' ' + pathname);
  });
  const replies = () => page.locator('.sp-msgs .sp-ai[data-turn]');
  const send = async (text) => {
    await page.getByRole('textbox', { name: 'Message composer' }).fill(text);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
  };
  const ended = (what, count, ms = 120_000) =>
    until(what + ': the turn ended succeeded in Spekin\'s chat', async () => (await replies().count()) === count && (await replies().last().getAttribute('data-turn')) === 'succeeded', ms);
  /** Which server started the run the last click made. */
  const startedBy = async (what, expected) => {
    await until(what + ': the start was answered', async () => by.length > 0);
    const server = by.splice(0).join(',');
    check(server === expected, what + ': started by ' + server + ' (expected ' + expected + ')');
  };
  const projectOf = () => page.url().split('/p/')[1].split('/')[0];
  /** What a project's turns left: replies, run records and journals, and the project's files. */
  const projectRecord = async (id) => {
    const out = {};
    const turns = rows("SELECT m.content, m.run_id, m.run_status FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.project_id = ? AND m.role = 'assistant' ORDER BY m.created_at, m.position", id);
    for (const [i, r] of turns.entries()) {
      out['turn' + (i + 1)] = { reply: r.content, runStatus: r.run_status, ...runRecord(await statusOf(r.run_id), r.run_id) };
    }
    const dir = join(data, 'od', 'projects', id);
    const files = (rel = '') => readdirSync(join(dir, rel), { withFileTypes: true }).flatMap((e) => {
      const r = rel ? rel + '/' + e.name : e.name;
      if (r === '.mock' || r.startsWith('.od')) return [];
      return e.isDirectory() ? files(r) : [r + ' ' + readFileSync(join(dir, r)).length + ' B'];
    });
    out.files = files().sort();
    const project = rows('SELECT metadata_json, pending_prompt, applied_plugin_snapshot_id IS NOT NULL AS pinned FROM projects WHERE id = ?', id)[0] ?? {};
    const meta = JSON.parse(project.metadata_json ?? '{}');
    out.project = { kind: meta.kind ?? null, plugin: meta.scenarioBinding?.pluginId ?? null, pinned: project.pinned ?? null };
    return out;
  };
  const records = {};
  // The plain project of step 5 first: Spekin's Home shows its first-run screen while there is none.
  await plain('b19-media');

  // 1. An idea on Spekin's Home: the project is made with metadata (example-web-prototype) and its
  //    first turn runs on the OD Next path.
  await page.goto(WEB + '/spekin', { waitUntil: 'networkidle' });
  await page.locator('.int-comp textarea').fill('A gate log for the Meranti yard');
  await page.getByRole('button', { name: 'Start' }).click();
  await page.waitForURL(/\/p\/[^/]+\/design$/);
  const home = projectOf();
  await ended('home idea', 1);
  await startedBy('home idea', who);
  await page.screenshot({ path: join(OUT, 'od-b19-home-' + runsMode + '.png') });

  // 2. A chat follow-up in that project.
  await send('Change it [mock:v2]');
  await ended('home follow-up', 2);
  await startedBy('home follow-up', who);

  // 3. A turn with a deck signal in the same project: OD-B20 (run card 3h) composes the OD Next
  //    signals, so Rust starts it with rust.
  const deckAnswer = await ask(turn(home, 'Make a three-slide deck of the gate log'));
  check(deckAnswer.served === rustRuns, 'an OD Next deck turn is ' + (rustRuns ? 'taken by Rust' : 'left to the daemon') + (deckAnswer.served === rustRuns ? '' : ': ' + deckAnswer.reason));
  await send('Make a three-slide deck of the gate log [mock:md]');
  await ended('deck turn', 3);
  await startedBy('deck turn', who);
  records.home = await projectRecord(home);

  // 4. A New project (the dialog from Home), then its first turn in Spekin's chat.
  await page.goto(WEB + '/spekin', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'New project' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'New project' });
  await dialog.getByRole('radio').first().click();
  await dialog.locator('textarea').fill('A crane booking board for the Meranti yard');
  await dialog.locator('button', { hasText: 'Create project' }).click();
  await page.waitForURL(/\/p\/[^/]+\/planning$/);
  const fresh = projectOf();
  check(by.length === 0, 'the New project dialog creates without starting a run');
  await page.goto(WEB + '/p/' + fresh + '/design', { waitUntil: 'networkidle' });
  await send('Make the crane booking board');
  await ended('new project', 1);
  await startedBy('new project', who);
  records.created = await projectRecord(fresh);
  await page.screenshot({ path: join(OUT, 'od-b19-new-project-' + runsMode + '.png') });

  // 5. With the OD Next rollout on (a normal user's default), a media turn is on the OD Next path
  //    too: Rust's with rust since OD-B20.
  const odMedia = await ask(turn('b19-media', 'Make a poster for the Meranti yard gate [mock:md]'));
  check(odMedia.served === rustRuns, 'an OD Next media turn is ' + (rustRuns ? 'taken by Rust' : 'left to the daemon') + (odMedia.served === rustRuns ? '' : ': ' + odMedia.reason));

  // 6. The legacy composer (card 3c): the app started again with the OD Next rollout off
  //    (OD_NEXT_STRATEGY_ROLLOUT=off, as Settings → Labs → Design Harness can set it), then a media
  //    turn and a deck turn (the craft references) on the plain project.
  await stopApp();
  env.OD_NEXT_STRATEGY_ROLLOUT = 'off';
  await startApp();
  const mediaAnswer = await ask(turn('b19-media', 'Make a poster for the Meranti yard gate [mock:md]'));
  check(mediaAnswer.served === rustRuns, 'a legacy media turn is ' + (rustRuns ? 'taken by Rust' : 'left to the daemon') + (mediaAnswer.served === rustRuns ? '' : ': ' + mediaAnswer.reason));
  await page.goto(WEB + '/p/b19-media/design', { waitUntil: 'networkidle' });
  await send('Make a poster for the Meranti yard gate [mock:md]');
  await ended('legacy media turn', 1);
  await startedBy('legacy media turn', who);
  await send('Now make a three-slide deck of it [mock:md]');
  await ended('legacy deck turn', 2);
  await startedBy('legacy deck turn', who);
  records.legacy = await projectRecord('b19-media');
  await page.screenshot({ path: join(OUT, 'od-b19-legacy-' + runsMode + '.png') });

  note('run starts: rust ' + starts.rust + ', daemon ' + starts.daemon);
  check(starts.rust === (rustRuns ? 6 : 0) && starts.daemon === (rustRuns ? 0 : 6), 'Rust started ' + starts.rust + ' and the daemon ' + starts.daemon + ' of the 6 runs, as SPEKIN_ENGINE_RUNS=' + runsMode + ' says');
  check(failed.length === 0, 'no run call failed in the browser' + (failed.length ? ': ' + failed.join(' ; ') : ''));
  check(pageErrors.length === 0, 'Spekin\'s screens: 0 page errors' + (pageErrors.length ? ': ' + pageErrors.join(' | ') : ''));
  const [scroll, inner] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  check(scroll <= inner + 2, 'no sideways scroll (' + scroll + ' <= ' + inner + ')');

  // 7. Compare with the other mode.
  const normal = (v) => JSON.parse(JSON.stringify(v).split(data).join('<data>').replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<id>').replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z/g, '<iso>').replace(/msg_[0-9a-f]{24}/g, '<msg>'));
  const record = normal(records);
  writeFileSync(join(OUT, 'od-b19-' + runsMode + '.json'), JSON.stringify(record, null, 1));
  const otherMode = rustRuns ? 'daemon' : 'rust';
  const otherFile = join(OUT, 'od-b19-' + otherMode + '.json');
  if (existsSync(otherFile)) {
    const theirs = JSON.parse(readFileSync(otherFile, 'utf8'));
    const flat = (r) => Object.entries(r).flatMap(([run, keys]) => Object.entries(keys).map(([k, v]) => [run + '.' + k, JSON.stringify(v)]));
    const mine = flat(record);
    const other = Object.fromEntries(flat(theirs));
    const differ = mine.filter(([k, v]) => other[k] !== v).map(([k]) => k);
    summary.compared = mine.length - differ.length + '/' + mine.length;
    check(differ.length === 0, 'what this mode left equals the ' + otherMode + ' mode\'s (' + mine.map(([k]) => k).join(', ') + ')' + (differ.length ? '; differs: ' + differ.join(', ') : ''));
  } else {
    note('no ' + otherMode + '-mode record in tools/e2e/out yet: run SPEKIN_ENGINE_RUNS=' + otherMode + ' node tools/e2e/live/od-b19.mjs to compare');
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
console.log('[OD-B19] SPEKIN_ENGINE_RUNS=' + runsMode + ': rust ' + starts.rust + ', daemon ' + starts.daemon + ' run start(s)' + (summary.compared ? '; equal to the other mode in ' + summary.compared + ' records' : ''));
console.log('OD-B19 live proof passed. Screenshots, records and the app log are in tools/e2e/out/.');
