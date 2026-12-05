// OD-B16 "The end-of-run checks in Rust": the live proof (docs/handoff/real-app.md, OD-B16). Starts
// `npm run app` itself on free-standing ports with a temporary data folder and the mock claude, in the
// mode SPEKIN_ENGINE_RUNS names, with the engine's OD Next rollout off in both modes.
//   1. From Spekin's chat on a plain project, a run whose mock reply writes index.html with a script
//      missing a closing paren ([mock:syntaxfix]): the deliverable syntax check (web-syntax@1) finds
//      it, the safe fixer (host-safe-fixer@2) inserts the paren on disk, and state.json, the status
//      answer, the end event and the deliverable_syntax_validation diagnostic say so; the page's AI
//      version is the repaired one (card 4c).
//   2. A legacy run that writes index.html and shows no text ([mock:quiet]): the
//      filesystem_empty_answer_autofilled diagnostic and the reply "Wrote index.html." (card 4e).
//   3. What both modes leave (the files after repair, the validation, the diagnostics, the status,
//      the replies) is written to tools/e2e/out/od-b16-<mode>.json (ids, times, durations and the
//      data folder normalised) and compared with the other mode's when that file is there.
//   4. 0 page errors, no sideways scroll, and Ctrl+C leaves no process.
// Fictional content only. Ports OD_B16_{WEB,API,OD}_PORT (5481, 9481, 9482).
// Run: SPEKIN_ENGINE_RUNS=daemon node tools/e2e/live/od-b16.mjs, then SPEKIN_ENGINE_RUNS=rust (either order).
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

const answers = engineWatch('OD-B16');
const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const { chromium } = createRequire(join(ROOT, 'package.json'))('@playwright/test');
const OUT = join(ROOT, 'tools/e2e/out');
const MOCKS = join(ROOT, 'tools/e2e/live/mock');
const PORTS = { web: Number(process.env.OD_B16_WEB_PORT || 5481), api: Number(process.env.OD_B16_API_PORT || 9481), od: Number(process.env.OD_B16_OD_PORT || 9482) };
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
    console.error('FAIL  port ' + port + ' (' + name + ') is in use; stop what is on it or set OD_B16_' + name.toUpperCase() + '_PORT');
    process.exit(1);
  }
}

mkdirSync(OUT, { recursive: true });
const data = mkdtempSync(join(tmpdir(), 'spekin-od-b16-'));
const logFile = join(OUT, 'od-b16-app.log');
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
  const events = (id) => readFileSync(join(data, 'od', 'runs', id, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const sorted = (v) => Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v;
  /** One run from Spekin's chat on a fresh plain project; what it left. */
  const chatRun = async (id, text, replyText) => {
    await plain(id);
    check((await ask(turn(id, text))).served === rustRuns, id + ': a plain first turn is ' + (rustRuns ? 'taken by Rust' : 'left to the daemon'));
    await page.goto(WEB + '/p/' + id + '/design', { waitUntil: 'networkidle' });
    await send(text);
    await until(id + ': the reply streamed into Spekin\'s chat', async () => (await replies.last().innerText()).includes(replyText));
    await until(id + ': the run ended succeeded', async () => (await replies.last().getAttribute('data-turn')) === 'succeeded');
    await sleep(1000);
    const message = rows("SELECT id, run_id, run_status, content FROM messages WHERE conversation_id = ? AND role = 'assistant'", id + '-chat')[0];
    const state = JSON.parse(readFileSync(join(data, 'od', 'runs', message.run_id, 'state.json'), 'utf8'));
    const status = (await ok(app('/od/api/runs/' + message.run_id), 'read the run')).json;
    const all = events(message.run_id);
    const folder = join(data, 'od', 'projects', id);
    const versionsDir = join(folder, '.file-versions');
    const versions = existsSync(versionsDir) ? readdirSync(versionsDir).sort().flatMap((d) => readdirSync(join(versionsDir, d)).sort().map((f) => [d + '/' + f, readFileSync(join(versionsDir, d, f), 'utf8')])) : [];
    await page.screenshot({ path: join(OUT, 'od-b16-' + id + '-' + runsMode + '.png') });
    return {
      message, state, status, folder, versions,
      page: readFileSync(join(folder, 'index.html'), 'utf8'),
      syntaxDiagnostics: all.filter((e) => e.event === 'diagnostic' && e.data?.type === 'deliverable_syntax_validation').map((e) => e.data),
      autofill: all.filter((e) => e.data?.name === 'filesystem_empty_answer_autofilled').map((e) => e.data),
      end: all.find((e) => e.event === 'end')?.data,
    };
  };

  // 1. A page with a syntax error the daemon's safe fixer repairs.
  const fixed = await chatRun('b16-fix', 'Make a gate log page [mock:syntaxfix]', 'Drew the gate log as index.html.');
  const fv = fixed.state.deliverableSyntaxValidation;
  check(fixed.page.includes("console.log('Meranti Yard gate log');"), 'b16-fix: the missing paren was inserted in index.html on disk');
  check(fv?.status === 'pass' && fv.finalization?.initialStatus === 'repairable' && fv.finalization.action === 'allow' && fv.finalization.committedRepairRules.join() === 'insert_missing_closing_delimiter', 'b16-fix: state.json deliverableSyntaxValidation: repairable, then pass after insert_missing_closing_delimiter (committed ' + fv?.finalization?.committedPatchCount + ')');
  check(fixed.state.deliverableSyntaxRepair?.mode === 'host_safe_fixer' && fixed.state.deliverableSyntaxRepair.attempt === 1, 'b16-fix: deliverableSyntaxRepair attempt 1 by host_safe_fixer');
  check(fixed.syntaxDiagnostics.length === 1 && fixed.syntaxDiagnostics[0].status === 'pass' && fixed.syntaxDiagnostics[0].appliedRepairRules.join() === 'insert_missing_closing_delimiter' && fixed.syntaxDiagnostics[0].checkCount === 2, 'b16-fix: one deliverable_syntax_validation diagnostic (pass, 2 checks, the rule applied)');
  // The status answer is read as JSON values, its key order not (as the parity gate reads answers).
  check(JSON.stringify(sorted(fixed.status.deliverableSyntaxValidation)) === JSON.stringify(sorted(fv)) && fixed.end?.deliverableSyntaxValidation?.status === 'pass', 'b16-fix: the status answer and the end event carry the same validation');
  check(fixed.versions.some(([, text]) => text.includes("console.log('Meranti Yard gate log');")), 'b16-fix: the AI version of index.html in .file-versions is the repaired page');

  // The broken page's own script fails in the preview while the run still holds the unrepaired file:
  // that one error is the page's, not Spekin's. A fresh load must show no error at all, with the
  // repaired script run inside the preview.
  const broken = pageErrors.splice(0).filter((m) => m !== 'missing ) after argument list');
  check(broken.length === 0, 'b16-fix: no page error but the broken page\'s own script error' + (broken.length ? ': ' + broken.join(' | ') : ''));
  await page.goto(WEB + '/p/b16-fix/design', { waitUntil: 'networkidle' });
  await until('b16-fix: after a reload the preview runs the repaired script (body data-script="ran")', async () => {
    for (const frame of page.frames()) {
      if (frame === page.mainFrame()) continue;
      if (await frame.evaluate(() => document.body?.dataset?.script === 'ran' && document.title.startsWith('Budget tracker')).catch(() => false)) return true;
    }
    return false;
  }, 30_000);
  check(pageErrors.length === 0, 'b16-fix: 0 page errors on a fresh load of the repaired page' + (pageErrors.length ? ': ' + pageErrors.join(' | ') : ''));

  // 2. A legacy run that writes files and shows no text.
  const quiet = await chatRun('b16-quiet', 'Make a gate log page [mock:quiet]', 'Wrote index.html.');
  check(quiet.autofill.length === 1 && quiet.autofill[0].fileCount === 1 && quiet.autofill[0].files.join() === 'index.html', 'b16-quiet: filesystem_empty_answer_autofilled (1 file, index.html)');
  check(quiet.message.content === 'Wrote index.html.', 'b16-quiet: the reply kept is the fallback text "Wrote index.html."');
  check(quiet.state.deliverableSyntaxValidation?.status === 'pass', 'b16-quiet: its valid page passed the syntax check');
  check(starts[who] === 2 && starts[rustRuns ? 'daemon' : 'rust'] === 0, 'both chat runs were started by ' + (rustRuns ? 'Rust' : 'the daemon') + ' (rust ' + starts.rust + ', daemon ' + starts.daemon + ')');

  // 3. Compare with the other mode.
  const normal = (v) => JSON.parse(JSON.stringify(v).split(data).join('<data>').replace(/("[A-Za-z]*DurationMs":)\d+(\.\d+)?/g, '$1"<ms>"').replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<id>').replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z/g, '<iso>').replace(/(\\":\s*)\d{13}(\.\d+)?/g, '$1<time>').replace(/(":)\d{13}(\.\d+)?/g, '$1"<time>"').replace(/msg_[0-9a-f]{24}/g, '<msg>'));
  const recordOf = (r) => ({
    page: r.page,
    versions: r.versions.map(([name, text]) => [name.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<id>').replace(/[0-9a-f]{12,}/g, '<v>'), text]),
    validation: r.state.deliverableSyntaxValidation ?? null,
    repair: r.state.deliverableSyntaxRepair ?? null,
    statusValidation: sorted(r.status.deliverableSyntaxValidation ?? null),
    syntaxDiagnostics: r.syntaxDiagnostics,
    autofill: r.autofill,
    reply: r.message.content,
    runStatus: r.message.run_status,
  });
  const record = normal({ fix: recordOf(fixed), quiet: recordOf(quiet) });
  writeFileSync(join(OUT, 'od-b16-' + runsMode + '.json'), JSON.stringify(record, null, 1));
  const otherMode = rustRuns ? 'daemon' : 'rust';
  const otherFile = join(OUT, 'od-b16-' + otherMode + '.json');
  if (existsSync(otherFile)) {
    const theirs = JSON.parse(readFileSync(otherFile, 'utf8'));
    const flat = (r) => Object.entries(r).flatMap(([run, keys]) => Object.entries(keys).map(([k, v]) => [run + '.' + k, JSON.stringify(v)]));
    const mine = flat(record);
    const other = Object.fromEntries(flat(theirs));
    const differ = mine.filter(([k, v]) => other[k] !== v).map(([k]) => k);
    summary.compared = mine.length - differ.length + '/' + mine.length;
    check(differ.length === 0, 'what this mode left equals the ' + otherMode + ' mode\'s (' + mine.map(([k]) => k).join(', ') + ')' + (differ.length ? '; differs: ' + differ.join(', ') : ''));
  } else {
    note('no ' + otherMode + '-mode record in tools/e2e/out yet: run SPEKIN_ENGINE_RUNS=' + otherMode + ' node tools/e2e/live/od-b16.mjs to compare');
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
console.log('[OD-B16] SPEKIN_ENGINE_RUNS=' + runsMode + ': rust ' + starts.rust + ', daemon ' + starts.daemon + ' chat start(s)' + (summary.compared ? '; equal to the other mode in ' + summary.compared + ' records' : ''));
console.log('OD-B16 live proof passed. Screenshots, records and the app log are in tools/e2e/out/.');
