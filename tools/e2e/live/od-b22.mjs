// OD-B22 "chat memory extraction in Rust" (`chatExtractionEnabled`): the live proof
// (docs/handoff/real-app.md, OD-B22). Starts `npm run app` itself on free-standing ports with a temporary
// data folder, the mock claude, in the mode SPEKIN_ENGINE_RUNS names, the engine's OD Next rollout as a
// normal user has it (on). From Spekin's own screens:
//   1. Turns on `chatExtractionEnabled` via PATCH /od/api/memory/config.
//   2. A New project and Turn 1 ("Remember: ... [mock:mem]") — pre-prompt heuristic + post-run LLM.
//   3. Turn 2: a discovery form-answer message — seeds `user_profile.md`.
//   4. Turn 3: Edit element on the preview ("Make the crane table wider") — post-run annotation distiller.
//   5. Turn 4: a follow-up in the same chat — confirms extracted memories are persisted and read by GET /od/api/memory.
//   6. Counts which server started each run (rust 4 with rust; daemon 4 with daemon) and compares what
//      the turns left, including every `<data>/od/memory/*.md` and `MEMORY.md` byte-for-byte.
//   7. 0 page errors, no sideways scroll, 0 requests to another computer, and Ctrl+C leaves no process.
// Fictional content only (Meranti Yard).
// Ports OD_B22_{WEB,API,OD}_PORT (5551, 9551, 9552).
// Run: SPEKIN_ENGINE_RUNS=daemon node tools/e2e/live/od-b22.mjs, then SPEKIN_ENGINE_RUNS=rust (either order).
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

const answers = engineWatch('OD-B22');
const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const { chromium } = createRequire(join(ROOT, 'package.json'))('@playwright/test');
const OUT = join(ROOT, 'tools/e2e/out');
const MOCKS = join(ROOT, 'tools/e2e/live/mock');
const PORTS = { web: Number(process.env.OD_B22_WEB_PORT || 5551), api: Number(process.env.OD_B22_API_PORT || 9551), od: Number(process.env.OD_B22_OD_PORT || 9552) };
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
    console.error('FAIL  port ' + port + ' (' + name + ') is in use; stop what is on it or set OD_B22_' + name.toUpperCase() + '_PORT');
    process.exit(1);
  }
}

mkdirSync(OUT, { recursive: true });
const data = mkdtempSync(join(tmpdir(), 'spekin-od-b22-'));
const logFile = join(OUT, 'od-b22-app.log');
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
  app.tree = descendants(child.pid);
  pass(`npm run app is ready after ${Math.round((Date.now() - started) / 1000)} s (SPEKIN_ENGINE_ROUTES=${engineMode}, SPEKIN_ENGINE_RUNS=${runsMode})`);
  return app;
}

async function stopApp(app) {
  if (!app || app.ended) return;
  const pids = new Set([app.child.pid, ...app.tree.map((p) => p.pid), ...descendants(app.child.pid).map((p) => p.pid)]);
  try {
    process.kill(-app.child.pid, 'SIGINT');
  } catch {
    app.child.kill('SIGINT');
  }
  await Promise.race([app.exited, sleep(15_000)]);
  const alive = () => processes().filter((p) => pids.has(p.pid));
  const left = alive();
  for (const p of left) {
    try {
      process.kill(p.pid, 'SIGKILL');
    } catch {}
  }
  if (!app.ended) await Promise.race([app.exited, sleep(2000)]);
  check(left.length === 0, 'Ctrl+C stops npm run app and leaves no process');
}

function httpJson(url, { method = 'GET', body } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : JSON.stringify(body);
    const req = httpRequest(url, { method, headers: payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {} }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (text += c));
      res.on('end', () => {
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {}
        resolve({ status: res.statusCode ?? 0, headers: res.headers, json, text });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

const app = (path, opts) => httpJson(WEB + path, opts);
const rust = (path, opts) => httpJson(API + path, opts);
const ok = async (promise, what) => {
  const r = await promise;
  if (r.status < 200 || r.status >= 300) throw new Error(`${what} -> HTTP ${r.status}: ${r.text.slice(0, 200)}`);
  return r;
};
async function until(what, test, ms = 30_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await test().catch(() => false)) return pass(what);
    await sleep(250);
  }
  throw new Error('timed out: ' + what);
}

const turn = (id, text) => {
  const message = randomUUID();
  const conversationId = conversationOf(id);
  return { agentId: 'claude', projectId: id, conversationId, message: '## user\n' + text, currentPrompt: text, userMessageId: randomUUID(), assistantMessageId: message, clientRequestId: message, sessionMode: 'design' };
};
let failure = null;
let browser = null;
const starts = { rust: 0, daemon: 0 };
const summary = {};
const { DatabaseSync } = await import('node:sqlite');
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
const statusOf = async (runId) => (await ok(app('/od/api/runs/' + runId), 'read the run')).json;
function runRecord(status, runId) {
  const keys = ['status', 'exitCode', 'signal', 'error', 'errorCode', 'failureCategory', 'failureDetail', 'failureAction', 'retryable', 'terminalTrigger', 'cancelOrigin', 'cancelRequested', 'resumable', 'retryAttemptCount', 'cumulativeRetryAttemptCount'];
  const state = JSON.parse(readFileSync(join(data, 'od', 'runs', runId, 'state.json'), 'utf8'));
  return {
    status: Object.fromEntries(keys.map((k) => [k, status[k] ?? null])),
    state: Object.fromEntries([...keys, 'terminalRecoveryReason'].map((k) => [k, state[k] ?? null])),
    events: events(runId).map((e) => e.event + (e.data?.type ? ':' + e.data.type : '') + (e.data?.name ? ':' + e.data.name : '')),
  };
}
function snapshotMemoryDir() {
  const dir = join(data, 'od', 'memory');
  if (!existsSync(dir)) return {};
  const names = readdirSync(dir).filter((n) => n.endsWith('.md')).sort();
  return Object.fromEntries(names.map((n) => [n, readFileSync(join(dir, n), 'utf8')]));
}

try {
  await startApp();
  // 1. Enable chat memory extraction through the app's proxy (as Settings does).
  const cfg = (await ok(app('/od/api/memory/config', { method: 'PATCH', body: { enabled: true, chatExtractionEnabled: true } }), 'enable chat memory extraction')).json;
  check(cfg.enabled === true && cfg.chatExtractionEnabled === true, 'chatExtractionEnabled is on');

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
  const work = page.locator('section.sp-main');
  const send = async (text) => {
    await page.getByRole('textbox', { name: 'Message composer' }).fill(text);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
  };
  const ended = (what, count, ms = 120_000) =>
    until(what + ': the turn ended succeeded in Spekin\'s chat', async () => (await replies().count()) === count && (await replies().last().getAttribute('data-turn')) === 'succeeded', ms);
  const startedBy = async (what, expected) => {
    await until(what + ': the start was answered', async () => by.length > 0);
    const server = by.splice(0).join(',');
    check(server === expected, what + ': started by ' + server + ' (expected ' + expected + ')');
  };
  const projectOf = () => page.url().split('/p/')[1].split('/')[0];
  const projectRecord = async (pid) => {
    const out = {};
    const turns = rows("SELECT m.content, m.run_id, m.run_status FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.project_id = ? AND m.role = 'assistant' ORDER BY m.created_at, m.position", pid);
    for (const [i, r] of turns.entries()) {
      out['turn' + (i + 1)] = { reply: r.content, runStatus: r.run_status, ...runRecord(await statusOf(r.run_id), r.run_id) };
    }
    const dir = join(data, 'od', 'projects', pid);
    const files = (rel = '') => readdirSync(join(dir, rel), { withFileTypes: true }).flatMap((e) => {
      const r = rel ? rel + '/' + e.name : e.name;
      if (r === '.mock' || r.startsWith('.od')) return [];
      return e.isDirectory() ? files(r) : [r + ' ' + readFileSync(join(dir, r)).length + ' B'];
    });
    out.files = files().sort();
    return out;
  };
  const asked = async (what, id, text, extra, expected) => {
    const answer = await ask({ ...turn(id, text), ...extra });
    check(answer.served === expected, what + ' is ' + (expected ? 'taken by Rust' : 'left to the daemon') + (answer.served === expected ? '' : ': ' + answer.reason));
  };

  // 2. New project + Turn 1: explicit "Remember:" + [mock:mem] (heuristic + LLM extraction).
  await page.goto(WEB + '/spekin', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'New project' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'New project' });
  await dialog.getByRole('radio').first().click();
  await dialog.locator('textarea').fill('Track berth crane totals for Meranti Yard.');
  await dialog.locator('button', { hasText: 'Create project' }).click();
  await page.waitForURL(/\/p\/[^/]+\/planning$/);
  const id = projectOf();
  await page.goto(WEB + '/p/' + id + '/design', { waitUntil: 'networkidle' });
  await asked('a turn with chatExtractionEnabled on', id, 'Remember: always show Berth 4 totals [mock:mem]', {}, rustRuns);
  await send('Remember: always show Berth 4 totals [mock:mem]');
  await ended('turn 1 (heuristic + LLM)', 1);
  await startedBy('turn 1 (heuristic + LLM)', who);
  await until('heuristic + LLM memories written after turn 1', async () => {
    const m = snapshotMemoryDir();
    return 'feedback_always_show_berth_4_totals_mock_mem.md' in m && 'project_meranti_berth_4_totals.md' in m && 'MEMORY.md' in m;
  }, 15_000);

  // 3. Turn 2: discovery form answers -> user_profile.md.
  await send('[form answers — discovery]\n- role: Senior yard planner [value: planner]\n- Primary audience: Harbour ops');
  await ended('turn 2 (form profile)', 2);
  await startedBy('turn 2 (form profile)', who);
  await until('user_profile.md written after turn 2', async () => 'user_profile.md' in snapshotMemoryDir(), 15_000);

  // 4. Turn 3: Edit element comment -> annotation distillation writes feedback_wide_crane_tables.md.
  const preview = page.frameLocator('.ap-live-preview iframe');
  await page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Preview' }).click();
  await work.getByRole('button', { name: 'Edit element', exact: true }).click();
  await until('the picking preview is ready', async () => (await page.locator('.ap-live-pickhint').innerText()) === 'Click a part of the page.');
  await until('a click on the heading selects it', async () => {
    await preview.locator('#title').click();
    return (await page.locator('.ap-live-ask p').innerText()).includes('h1');
  });
  await page.locator('.ap-live-ask').getByRole('textbox', { name: 'What should change about this element?' }).fill('Make the crane table wider');
  await page.keyboard.press('Enter');
  await ended('turn 3 (annotation distill)', 3);
  await startedBy('turn 3 (annotation distill)', who);
  await until('annotation memory written after turn 3', async () => 'feedback_wide_crane_tables.md' in snapshotMemoryDir(), 15_000);

  // 5. Turn 4: follow-up turn & verify GET /od/api/memory sees all 4 entries.
  await send('Show the berth summary [mock:v2]');
  await ended('turn 4 (follow-up)', 4);
  await startedBy('turn 4 (follow-up)', who);
  await sleep(400);

  const memApi = (await ok(app('/od/api/memory'), 'list memory entries')).json;
  const apiEntries = (memApi.entries ?? []).map((e) => ({ id: e.id, name: e.name, description: e.description, type: e.type, source: e.source })).sort((a, b) => a.id.localeCompare(b.id));
  check(apiEntries.length === 4, `GET /od/api/memory reports all 4 extracted entries (got ${apiEntries.length})`);
  check(apiEntries.some((e) => e.id === 'user_profile' && e.type === 'profile'), 'profile entry present in API');
  check(apiEntries.some((e) => e.id === 'feedback_wide_crane_tables' && e.source === 'annotation'), 'annotation entry present in API');

  const memoryFiles = snapshotMemoryDir();
  const records = {
    project: await projectRecord(id),
    memory: { files: memoryFiles, api: apiEntries },
  };
  await page.screenshot({ path: join(OUT, `od-b22-${runsMode}.png`) });

  note(`run starts: rust ${starts.rust}, daemon ${starts.daemon}`);
  check(rustRuns ? starts.rust === 4 && starts.daemon === 0 : starts.rust === 0 && starts.daemon === 4, `Rust started ${starts.rust} and the daemon ${starts.daemon} of the 4 runs, as SPEKIN_ENGINE_RUNS=${runsMode} says`);
  check(failed.length === 0, failed.length ? 'failed run calls: ' + failed.join('; ') : 'no run call failed in the browser');
  check(pageErrors.length === 0, pageErrors.length ? 'page errors: ' + pageErrors.join('; ') : 'Spekin\'s screens: 0 page errors');
  const fit = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: window.innerWidth }));
  check(fit.scroll <= fit.width, `no sideways scroll (${fit.scroll} <= ${fit.width})`);

  const recordFile = join(OUT, `od-b22-${runsMode}.json`);
  const other = rustRuns ? 'daemon' : 'rust';
  const otherFile = join(OUT, `od-b22-${other}.json`);
  const norm = (v) => JSON.parse(JSON.stringify(v).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<uuid>'));
  const clean = norm(records);
  writeFileSync(recordFile, JSON.stringify({ mode: runsMode, starts, records: clean }, null, 2));
  if (existsSync(otherFile)) {
    const theirs = JSON.parse(readFileSync(otherFile, 'utf8')).records;
    const diffs = [];
    const flat = (obj) => Object.entries(obj).flatMap(([k, v]) => Object.entries(v).map(([m, x]) => [k + '.' + m, x]));
    for (const [k, v] of flat(clean)) {
      const a = JSON.stringify(v);
      const b = JSON.stringify(theirs?.[k.split('.')[0]]?.[k.split('.')[1]]);
      if (a !== b) diffs.push(`${k}:\n  ${runsMode}: ${a.slice(0, 300)}\n  ${other}: ${String(b).slice(0, 300)}`);
    }
    check(diffs.length === 0, diffs.length ? `differs from ${other} mode:\n${diffs.join('\n')}` : `what this mode left equals the ${other} mode's (${flat(clean).map(([k]) => k).join(', ')})`);
    summary.compared = `${flat(clean).length - diffs.length}/${flat(clean).length} records`;
  } else {
    note(`no ${other}-mode record in tools/e2e/out yet: run SPEKIN_ENGINE_RUNS=${other} node tools/e2e/live/od-b22.mjs to compare`);
  }
} catch (error) {
  failure = error;
} finally {
  if (browser) await browser.close().catch(() => {});
  try {
    await stopApp(running);
  } catch (error) {
    failure ??= error;
  }
  log.end();
  rmSync(data, { recursive: true, force: true });
}
if (failure) {
  console.error('FAIL  ' + failure.message);
  console.error('App log:', logFile);
  process.exit(1);
}
answers.report();
console.log(`[OD-B22] SPEKIN_ENGINE_RUNS=${runsMode}: rust ${starts.rust}, daemon ${starts.daemon} run start(s)${summary.compared ? '; equal to the other mode in ' + summary.compared : ''}`);
console.log('OD-B22 live proof passed. Screenshots, records and the app log are in tools/e2e/out/.');
