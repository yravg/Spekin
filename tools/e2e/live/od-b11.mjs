// OD-B11 "The OD Next bundle in Rust": the live proof (docs/handoff/real-app.md, OD-B11). Starts
// `npm run app` itself on free-standing ports with a temporary data folder and the mock claude, in the
// mode SPEKIN_ENGINE_RUNS names, with the engine's OD Next rollout ON in both modes (its default; the
// shell's OD_NEXT_STRATEGY_ROLLOUT=active reaches both servers, tools/app/lib.mjs).
//   1. The Rust server leaves a plain project's first turn to the daemon in the daemon mode (Rust
//      starts nothing); in the rust mode it takes it (OD-B15, card 3g: the OD Next run is ported).
//   2. Spekin's chat on a plain project: the reply streams in, the run ends succeeded, started by the
//      daemon, on the OD Next path (a strategy task in the engine's database).
//   3. The prompt the mock claude received (its .mock/prompt-*.txt) is the OD Next request bundle,
//      and the Rust OD Next composer (the spekin-od-next-prompt binary) gives the same bytes for the
//      turn's body, engine address, applied snapshot and done key, and the same promptTelemetry and
//      promptCache the run's state.json holds. With the done key, the snapshot id and the data folder
//      written as <key>, <snapshot> and <data> it is kept as tools/e2e/out/od-b11-prompt-<mode>.txt
//      and compared with the other mode's when that file is there: equal, every line.
//   4. 0 page errors, no sideways scroll, and Ctrl+C leaves no process.
// Fictional content only. Ports OD_B11_{WEB,API,OD}_PORT (5431, 9431, 9432).
// Run: SPEKIN_ENGINE_RUNS=daemon node tools/e2e/live/od-b11.mjs, then SPEKIN_ENGINE_RUNS=rust (either order).
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { createRequire } from 'node:module';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { engineMode, engineWatch } from './engine-watch.mjs';

const answers = engineWatch('OD-B11');
const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const { chromium } = createRequire(join(ROOT, 'package.json'))('@playwright/test');
const OUT = join(ROOT, 'tools/e2e/out');
const MOCKS = join(ROOT, 'tools/e2e/live/mock');
const PORTS = { web: Number(process.env.OD_B11_WEB_PORT || 5431), api: Number(process.env.OD_B11_API_PORT || 9431), od: Number(process.env.OD_B11_OD_PORT || 9432) };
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
    console.error('FAIL  port ' + port + ' (' + name + ') is in use; stop what is on it or set OD_B11_' + name.toUpperCase() + '_PORT');
    process.exit(1);
  }
}

mkdirSync(OUT, { recursive: true });
const data = mkdtempSync(join(tmpdir(), 'spekin-od-b11-'));
const logFile = join(OUT, 'od-b11-app.log');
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
let sentBody = {};
const summary = {};
try {
  await startApp();

  // 1. Which server takes which start.
  await plain('b11-plain');
  const folder = join(data, 'od', 'projects', 'b11-plain');
  mkdirSync(join(folder, 'notes'), { recursive: true });
  const tuesday = '# Tuesday\nTwo trucks in at the Meranti Yard gate.\n';
  writeFileSync(join(folder, 'notes', 'tuesday.md'), tuesday);
  const ask = async (body) => (await ok(rust('/od/api/spekin/served-run-start', { method: 'POST', body }), 'served-run-start')).json;
  const first = await ask(turn('b11-plain', 'Make a gate log page'));
  // OD-B15 (card 3g): with rust the OD Next first turn is now Rust's (it was left to the daemon until OD-B14).
  check(rustRuns ? first.served === true : first.served === false, rustRuns ? 'an OD Next first turn is taken by Rust (' + (first.reason ?? 'served') + ')' : 'a plain first turn is left to the daemon (' + (first.reason ?? '') + ')');
  // OD-B20 (run card 3h): a turn that names a deck is Rust's with rust. OD-B21: a reference to a file
  // that is not in the project is still the daemon's (the freeze refuses it).
  const deck = await ask(turn('b11-plain', 'Make a pitch deck for the gate crew'));
  check(deck.served === rustRuns, 'a turn that names a deck is ' + (rustRuns ? 'taken by Rust' : 'left to the daemon') + ' (' + (deck.reason ?? 'served') + ')');
  const attached = await ask({ ...turn('b11-plain', 'Use this photo of the gate'), attachments: ['references/gate.png'] });
  check(attached.served === false, 'a reference to a missing file is left to the daemon (' + (attached.reason ?? '') + ')');

  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  answers.watch(context);
  const page = await context.newPage();
  const pageErrors = [];
  const failed = [];
  page.on('pageerror', (e) => pageErrors.push(e.message.slice(0, 200)));
  page.on('response', (r) => {
    const { pathname } = new URL(r.url());
    const who = r.headers()['x-spekin-engine'] === 'rust' ? 'rust' : 'daemon';
    if (r.request().method() === 'POST' && pathname === '/od/api/runs') {
      starts[who]++;
      sentBody = r.request().postDataJSON() ?? {};
    }
    if (pathname.startsWith('/od/api/runs') && r.status() >= 400) failed.push(r.status() + ' ' + who + ' ' + r.request().method() + ' ' + pathname);
  });
  const replies = page.locator('.sp-msgs .sp-ai[data-turn]');

  // 2. Spekin's chat on the plain project.
  await page.goto(WEB + '/p/b11-plain/design', { waitUntil: 'networkidle' });
  await page.getByRole('textbox', { name: 'Message composer' }).fill('Make a gate log page');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await until('the reply streamed into Spekin\'s chat', async () => (await replies.last().innerText()).includes('Drew the budget tracker as index.html'));
  await until('the run ended succeeded', async () => (await replies.last().getAttribute('data-turn')) === 'succeeded');
  check(rustRuns ? starts.rust === 1 && starts.daemon === 0 : starts.rust === 0 && starts.daemon === 1, 'the turn was started by ' + (rustRuns ? 'Rust' : 'the daemon') + ' (rust ' + starts.rust + ', daemon ' + starts.daemon + ')');
  await page.screenshot({ path: join(OUT, 'od-b11-plain-' + runsMode + '.png') });

  // 3. The prompt the mock received: the OD Next bundle, and the Rust composer's for the same turn.
  const mockDir = join(folder, '.mock');
  const files = readdirSync(mockDir).filter((n) => n.startsWith('prompt-'));
  check(files.length === 1, 'the mock claude received one prompt (' + files.length + ')');
  const sent = readFileSync(join(mockDir, files[0]), 'utf8').replace(/^user\nuser\ntext\n/, '');
  const key = /<od-production-ready key="([0-9a-f]{16})" \/>/.exec(sent)?.[1];
  check(Boolean(key), 'the prompt carries the run\'s done key');
  const db = new DatabaseSync(join(data, 'od', 'app.sqlite'), { readOnly: true });
  const task = db.prepare("SELECT snapshot_id FROM strategy_task_executions WHERE conversation_id = 'b11-plain-chat'").get();
  db.close();
  check(Boolean(task?.snapshot_id), 'the engine ran the turn on the OD Next path (a strategy task with an applied snapshot)');
  const normal = sent.split(key).join('<key>').split(task.snapshot_id).join('<snapshot>').split(data).join('<data>');
  check(normal.startsWith('<open_design_prompt_bundle schema="open-design.od-next-prompt-bundle/v2">') && normal.includes('<task_type_skill skill_name="discovery">') && normal.endsWith('<user_first_prompt>\n    <![CDATA[Make a gate log page]]>\n  </user_first_prompt>\n</open_design_prompt_bundle>'), 'the prompt is the OD Next request bundle (' + Buffer.byteLength(sent) + ' bytes): core system prompt, discovery skill, the request');
  const runsDir = join(data, 'od', 'runs');
  const runIds = readdirSync(runsDir);
  check(runIds.length === 1, 'one run folder');
  const state = JSON.parse(readFileSync(join(runsDir, runIds[0], 'state.json'), 'utf8'));
  const input = { odRoot: join(ROOT, 'vendor', 'open-design'), locale: sentBody.locale ?? null, model: sentBody.model ?? null, userInstructions: '', daemonUrl: OD, snapshotId: task.snapshot_id, doneKey: key, currentPrompt: sentBody.currentPrompt, toolToken: true };
  const composer = join(ROOT, 'target', 'debug', 'spekin-od-next-prompt');
  const composed = JSON.parse(execFileSync(composer, [], { input: JSON.stringify(input), encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }));
  check(!composed.refused && composed.prompt === sent, 'the Rust OD Next composer gives the agent\'s bundle byte for byte (' + Buffer.byteLength(composed.prompt ?? '') + ' bytes)' + (composed.refused ? ': refused, ' + composed.refused : ''));
  check(JSON.stringify(composed.promptTelemetry) === JSON.stringify(state.promptTelemetry), 'state.json promptTelemetry = the Rust composer\'s (rawBytes ' + state.promptTelemetry?.rawBytes + ', ' + state.promptTelemetry?.sectionCount + ' section ' + state.promptTelemetry?.sections?.[0]?.kind + ', exact-send ' + state.promptTelemetry?.odNextExactSend?.utf8Bytes + ' bytes)');
  // OD-B15 (card 3g): in the rust mode Rust ran the turn and grants no tool token (card 4b), so its stable
  // prompt hash is the composer's without one; the prompt itself is the same bytes (checked above).
  const cacheComposed = rustRuns ? JSON.parse(execFileSync(composer, [], { input: JSON.stringify({ ...input, toolToken: false }), encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })) : composed;
  check(JSON.stringify(cacheComposed.promptCache) === JSON.stringify(state.promptCache), 'state.json promptCache = the Rust composer\'s (' + state.promptCache?.missReason + ', stable hash ' + state.promptCache?.stablePromptHash?.slice(0, 12) + '…' + (rustRuns ? ', no tool token' : '') + ')');
  writeFileSync(join(OUT, 'od-b11-prompt-' + runsMode + '.txt'), normal);
  writeFileSync(join(OUT, 'od-b11-records-' + runsMode + '.json'), JSON.stringify({ promptBytes: Buffer.byteLength(sent), stablePromptHash: state.promptCache.stablePromptHash, rawBytes: state.promptTelemetry.rawBytes, redactedContent: state.promptTelemetry.sections[0].redactedContent }, null, 1));
  summary.bytes = Buffer.byteLength(sent);
  const other = runsMode === 'rust' ? 'daemon' : 'rust';
  const otherFile = join(OUT, 'od-b11-prompt-' + other + '.txt');
  if (existsSync(otherFile)) {
    const theirs = readFileSync(otherFile, 'utf8');
    const [a, b] = [normal.split('\n'), theirs.split('\n')];
    const differ = a.map((line, i) => [line, b[i]]).filter(([x, y]) => x !== y);
    summary.compared = { lines: a.length, differ: differ.length, bytes: Buffer.byteLength(normal) + '/' + Buffer.byteLength(theirs) };
    check(a.length === b.length && differ.length === 0, 'the prompt equals the ' + other + ' mode\'s, every one of ' + a.length + ' lines (' + differ.length + ' differ)');
    const records = JSON.parse(readFileSync(join(OUT, 'od-b11-records-' + other + '.json'), 'utf8'));
    // The stable hash differs across modes by the tool token alone (card 4b, noted, not compared).
    if (records.stablePromptHash !== state.promptCache.stablePromptHash) note('stable prompt hash differs from the ' + other + ' mode\'s (tool token, card 4b)');
    check(records.rawBytes === state.promptTelemetry.rawBytes && records.redactedContent === state.promptTelemetry.sections[0].redactedContent, 'promptTelemetry: the ' + other + ' mode\'s size and kept redacted text');
  } else {
    note('no ' + other + '-mode prompt in tools/e2e/out yet: run SPEKIN_ENGINE_RUNS=' + other + ' node tools/e2e/live/od-b11.mjs to compare');
  }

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
console.log('[OD-B11] SPEKIN_ENGINE_RUNS=' + runsMode + ': rust ' + starts.rust + ', daemon ' + starts.daemon + ' start(s); prompt ' + summary.bytes + ' bytes' + (summary.compared ? '; compared with the other mode: ' + JSON.stringify(summary.compared) : ''));
console.log('OD-B11 live proof passed. Screenshots, prompts and the app log are in tools/e2e/out/.');
