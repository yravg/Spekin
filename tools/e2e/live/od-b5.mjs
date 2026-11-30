// OD-B5 "First switch to Rust": the live proof (docs/handoff/real-app.md). Starts `npm run app` itself
// on free ports with a temporary data folder and the mock claude, in the mode SPEKIN_ENGINE_ROUTES names.
//   1. A project the daemon made, with a real (mock-agent) run, is read by the Rust server: every ported
//      read is compared with the daemon's answer. No copy or import.
//   2. The other way: a project the Rust server made is the daemon's too, takes a run, and changes made
//      on either side are seen by the other.
//   3. Through the app: who answers each kind of call, for the mode; the refusals (another host,
//      forwarded, foreign origin); preview scopes of both servers.
//   4. Reads while the daemon writes the same file (counted, both servers).
//   5. OpenDesign's own project screen with a page that loads a font and a module script.
// Nothing is deleted: Spekin's delete is soft only (od-c12.mjs). Ports OD_B5_{WEB,API,OD}_PORT.
// Run: SPEKIN_ENGINE_ROUTES=rust node tools/e2e/live/od-b5.mjs
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createWriteStream, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { createRequire } from 'node:module';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import { engineMode, engineWatch } from './engine-watch.mjs';

const answers = engineWatch('OD-B5');
const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const { chromium } = createRequire(join(ROOT, 'package.json'))('@playwright/test');
const OUT = join(ROOT, 'tools/e2e/out');
const MOCKS = join(ROOT, 'tools/e2e/live/mock');
const PORTS = { web: Number(process.env.OD_B5_WEB_PORT || 5259), api: Number(process.env.OD_B5_API_PORT || 9259), od: Number(process.env.OD_B5_OD_PORT || 9260) };
const WEB = 'http://127.0.0.1:' + PORTS.web;
const API = 'http://127.0.0.1:' + PORTS.api;
const OD = 'http://127.0.0.1:' + PORTS.od;
const READY_MS = 20 * 60 * 1000;
const rustMode = engineMode === 'rust';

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
    console.error('FAIL  port ' + port + ' (' + name + ') is in use; stop what is on it or set OD_B5_' + name.toUpperCase() + '_PORT');
    process.exit(1);
  }
}

mkdirSync(OUT, { recursive: true });
const data = mkdtempSync(join(tmpdir(), 'spekin-od-b5-'));
const logFile = join(OUT, 'od-b5-app.log');
const log = createWriteStream(logFile);
const env = { ...process.env, PATH: MOCKS + delimiter + process.env.PATH, SPEKIN_DATA: data, SPK_WEB_PORT: String(PORTS.web), SPK_API_PORT: String(PORTS.api), SPEKIN_OD_PORT: String(PORTS.od), SPEKIN_CLOUD: 'off', SPEKIN_ENGINE_ROUTES: engineMode };
delete env.DATABASE_URL;
delete env.CLAUDE_BIN;
let output = '';
let running = null;

async function startApp() {
  const started = Date.now();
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
  while (!output.includes('Spekin is running in live mode')) {
    if (app.ended) throw new Error('npm run app ended before it was ready');
    if (Date.now() - started > READY_MS) throw new Error('npm run app was not ready in time');
    await sleep(250);
  }
  pass('npm run app is ready after ' + Math.round((Date.now() - started) / 1000) + ' s (SPEKIN_ENGINE_ROUTES=' + engineMode + ')');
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

/** One request with node:http, so a Host or Origin of the proof's choosing is really sent. */
function call(base, path, { method = 'GET', headers = {}, body } = {}) {
  const url = new URL(base);
  const text = body === undefined ? null : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { host: url.hostname, port: url.port, path, method, headers: { ...(text === null ? {} : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) }), ...headers } },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const bytes = Buffer.concat(chunks);
          let json = null;
          try {
            json = JSON.parse(bytes.toString('utf8'));
          } catch {}
          resolve({ status: res.statusCode, headers: res.headers, bytes, json, who: res.headers['x-spekin-engine'] === 'rust' ? 'rust' : 'daemon' });
        });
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
const app = (path, options) => call(WEB, path, options);
async function ok(answer, what) {
  const r = await answer;
  if (r.status >= 300) throw new Error(what + ': HTTP ' + r.status + ' ' + r.bytes.toString().slice(0, 300));
  return r;
}

/** A design run on the daemon, as the web app starts one; returns once it has succeeded. */
async function run(projectId, conversationId, text, during = async () => {}) {
  const message = randomUUID();
  const made = await ok(daemon('/api/runs', { method: 'POST', body: { agentId: 'claude', projectId, conversationId, message: '## user\n' + text, currentPrompt: text, userMessageId: randomUUID(), assistantMessageId: message, clientRequestId: message, sessionMode: 'design' } }), 'start a run on ' + projectId);
  for (let i = 0; i < 600; i++) {
    await during();
    const state = await ok(daemon('/api/runs/' + made.json.runId), 'read the run');
    if (['succeeded', 'failed', 'canceled'].includes(state.json.status)) return state.json.status;
    await sleep(100);
  }
  throw new Error('the run on ' + projectId + ' did not end');
}

/** What the two servers' answers are compared without: a preview scope is the answering server's own. */
const sameScope = (text) => text.replace(/\/preview\/[^/"']+\//g, '/preview/SCOPE/').replace(/"expiresAt":\d+/g, '"expiresAt":0').replace(/"expiresAt":"[^"]*"/g, '"expiresAt":""');

/** Every ported read of one project, from both servers. */
async function compare(id) {
  const base = '/od/api/projects/' + id;
  const versions = (await ok(daemon(base + '/files/index.html/versions?bootstrap=0'), 'versions')).json.versions;
  const reads = ['', '?ensureDir=1', '/workspace-scope', '/tabs', '/files', '/files/index.html', '/folders', '/search?q=h1', '/files/index.html/versions?bootstrap=0', ...(versions[0] ? ['/files/index.html/versions/' + versions[0].id] : []), '/raw/index.html', '/raw/index.html?odPreviewBridge=selection', '/preview-url?file=index.html'];
  const different = [];
  for (const read of reads) {
    const [a, b] = await Promise.all([daemon(base + read), rust(base + read)]);
    const parsed = (r) => (r.json === null ? sameScope(r.bytes.toString('utf8')) : JSON.parse(sameScope(JSON.stringify(r.json))));
    if (a.status !== b.status || !isDeepStrictEqual(parsed(a), parsed(b))) {
      different.push(read || '(project)');
      writeFileSync(join(OUT, 'od-b5-diff-' + id + '-' + different.length + '.json'), JSON.stringify({ read, daemon: [a.status, parsed(a)], rust: [b.status, parsed(b)] }, null, 1));
    }
    if (b.who !== 'rust' || a.who !== 'daemon') throw new Error('the answers are not marked as expected for ' + read);
  }
  // Each server's own preview address serves the same bytes with the same sandbox.
  const own = async (server, prefix) => {
    const { url } = (await ok(server(base + '/preview-url?file=index.html'), 'preview-url')).json;
    return ok(server(prefix + url), 'preview file');
  };
  const [a, b] = [await own(daemon, ''), await own(rust, '/od')];
  check(a.bytes.equals(b.bytes) && a.headers['content-security-policy'] === b.headers['content-security-policy'], id + ': each server\'s preview address serves the same bytes with the same Content-Security-Policy (' + b.bytes.length + ' bytes)');
  check(different.length === 0, id + ': ' + reads.length + ' ported reads answer the same from the daemon and from Rust' + (different.length ? '; DIFFERENT: ' + different.join(', ') + ' (tools/e2e/out/od-b5-diff-*.json)' : ''));
}

let browser;
let failure;
try {
  await startApp();
  const health = await ok(app('/od/api/health'), 'health through the app');
  check(health.who === engineMode, 'GET /od/api/health through the app is answered by ' + health.who);

  // 1. The daemon makes, Rust reads.
  const made = await ok(daemon('/api/projects', { method: 'POST', body: { id: 'b5-engine', name: 'Gate log (made by the daemon)', pendingPrompt: 'A gate log page', metadata: { kind: 'prototype' }, skipDiscoveryBrief: true } }), 'daemon creates a project');
  let during = 0;
  const status = await run('b5-engine', made.json.conversationId, 'A gate log page', async () => {
    const list = await rust('/od/api/projects/b5-engine/files');
    if (list.status !== 200) throw new Error('Rust listing during the run: HTTP ' + list.status + ' ' + list.bytes);
    during++;
  });
  check(status === 'succeeded', 'a design run on the daemon-made project succeeds (Rust listed its files ' + during + ' time(s) meanwhile)');
  await ok(daemon('/api/projects/b5-engine/folders', { method: 'POST', body: { name: 'screens' } }), 'folder');
  await ok(daemon('/api/projects/b5-engine/tabs', { method: 'PUT', body: { tabs: ['index.html'], active: 'index.html' } }), 'tabs');
  const seen = await ok(rust('/od/api/projects/b5-engine'), 'Rust reads the daemon\'s project');
  check(seen.json.project.name === 'Gate log (made by the daemon)', 'the Rust server reads the project the daemon made (HTTP ' + seen.status + ', no copy or import)');
  await compare('b5-engine');
  {
    const [a, b] = await Promise.all([daemon('/api/agents'), rust('/od/api/agents')]);
    const brief = (r) => Object.fromEntries(r.json.agents.map((x) => [x.id, [x.available, x.authStatus ?? null, (x.models ?? []).length]]));
    const [da, ra] = [brief(a), brief(b)];
    const detected = Object.keys(da).filter((k) => da[k][0]);
    check(isDeepStrictEqual(Object.keys(da).sort(), Object.keys(ra).sort()) && detected.every((k) => ra[k]?.[0] === true && ra[k][1] === da[k][1]), 'agents: the same ' + Object.keys(ra).length + ' ids; every agent the daemon detects (' + detected.join(', ') + ') is detected by Rust with the same sign-in state');
    const models = Object.keys(da).filter((k) => da[k][0] && da[k][2] !== ra[k]?.[2]);
    note('agents: model lists of detected agents that differ in length (daemon/Rust): ' + (models.length ? models.map((k) => k + ' ' + da[k][2] + '/' + ra[k][2]).join(', ') : 'none') + '; availability differs for: ' + (Object.keys(da).filter((k) => da[k][0] !== ra[k]?.[0]).join(', ') || 'none'));
  }

  // The reads that rewrite or split a page: over 2 MB (and a byte range of it), the motion player, and a
  // Vite project whose built page is served in place of its entry.
  const write = (id, name, content) => ok(daemon('/api/projects/' + id + '/files', { method: 'POST', body: { name, content } }), name);
  await write('b5-engine', 'huge.html', '<!doctype html><title>Huge</title><body>' + '<p>berth</p>'.repeat(220_000));
  await ok(daemon('/api/projects', { method: 'POST', body: { id: 'b5-vite', name: 'Vite build', metadata: { kind: 'prototype' } } }), 'a Vite project');
  await write('b5-vite', 'index.html', '<!doctype html><html><body><div id="root"></div><script type="module" src="/src/main.jsx"></script></body></html>');
  await write('b5-vite', 'src/main.jsx', 'console.log("source")');
  await write('b5-vite', 'dist/assets/app.js', 'console.log("built")');
  await write('b5-vite', 'dist/index.html', '<!doctype html><html><head><script type="module" src="/assets/app.js"></script></head><body><div id="root"></div></body></html>');
  const HEADERS = ['content-type', 'content-length', 'content-range', 'content-security-policy', 'access-control-allow-origin', 'x-od-motion-output'];
  const hard = [
    ['b5-engine', '/raw/huge.html'],
    ['b5-engine', '/raw/huge.html?odPreviewBridge=selection'],
    ['b5-engine', '/raw/huge.html', { range: 'bytes=100-299' }],
    ['b5-engine', '/raw/index.html?odMotionPreview=1'],
    ['b5-engine', '/raw/index.html?odPreviewBridge=selection&odPreviewBridge=snapshot&odPreviewBridge=scroll'],
    ['b5-vite', '/raw/index.html'],
    ['b5-vite', '/raw/index.html?odPreviewBridge=selection'],
    ['b5-vite', '/files/index.html'],
    ['b5-vite', '/files'],
  ];
  const unequal = [];
  for (const [id, read, headers] of hard) {
    const path = '/od/api/projects/' + id + read;
    const [a, b] = await Promise.all([daemon(path, { headers }), rust(path, { headers })]);
    const seen = (r) => [r.status, HEADERS.map((h) => r.headers[h] ?? null), r.json === null ? sameScope(r.bytes.toString('utf8')) : JSON.parse(sameScope(JSON.stringify(r.json)))];
    if (!isDeepStrictEqual(seen(a), seen(b))) unequal.push(id + read + ' (' + a.status + '/' + b.status + ' ' + HEADERS.filter((h) => a.headers[h] !== b.headers[h]).join(',') + (a.bytes.equals(b.bytes) ? '' : ' body ' + a.bytes.length + '/' + b.bytes.length) + ')');
  }
  check(unequal.length === 0, hard.length + ' harder reads (over 2 MB, a byte range, motion preview, several bridges, a Vite build) answer the same from both' + (unequal.length ? '; DIFFERENT: ' + unequal.join(' ; ') : ''));

  // 2. Rust makes, the daemon uses.
  const here = await ok(rust('/od/api/projects', { method: 'POST', body: { id: 'b5-rust', name: 'Berth board (made by Rust)', metadata: { kind: 'prototype' }, skipDiscoveryBrief: true } }), 'Rust creates a project');
  const read = await ok(daemon('/api/projects/b5-rust'), 'the daemon reads it');
  check(read.json.project.name === 'Berth board (made by Rust)', 'the daemon reads the project the Rust server made');
  check((await ok(daemon('/api/projects'), 'daemon list')).json.projects.some((p) => p.id === 'b5-rust'), 'and lists it');
  const conversations = (await ok(daemon('/api/projects/b5-rust/conversations'), 'conversations')).json.conversations;
  check(conversations.some((c) => c.id === here.json.conversationId), 'with the first conversation Rust made');
  check((await run('b5-rust', here.json.conversationId, 'A berth board page')) === 'succeeded', 'a design run on the Rust-made project succeeds');
  await compare('b5-rust');
  await ok(rust('/od/api/projects/b5-rust', { method: 'PATCH', body: { name: 'Berth board (renamed in Rust)' } }), 'Rust renames');
  check((await ok(daemon('/api/projects/b5-rust'), 'read')).json.project.name === 'Berth board (renamed in Rust)', 'a change Rust makes is the daemon\'s too');
  await ok(daemon('/api/projects/b5-rust', { method: 'PATCH', body: { name: 'Berth board (renamed in the daemon)' } }), 'daemon renames');
  check((await ok(rust('/od/api/projects/b5-rust'), 'read')).json.project.name === 'Berth board (renamed in the daemon)', 'and a change the daemon makes is Rust\'s');
  await ok(rust('/od/api/projects/b5-rust/tabs', { method: 'PUT', body: { tabs: ['index.html', 'note.md'], active: 'note.md' } }), 'Rust saves tabs');
  check((await ok(daemon('/api/projects/b5-rust/tabs'), 'tabs')).json.active === 'note.md', 'tabs Rust saves are read by the daemon');
  await ok(rust('/od/api/projects/b5-rust/files', { method: 'POST', body: { name: 'note.md', content: '# Written by Rust\n' } }), 'Rust writes');
  check((await ok(daemon('/api/projects/b5-rust/raw/note.md'), 'read')).bytes.toString() === '# Written by Rust\n', 'a file Rust writes is read by the daemon');

  // 3. Who answers through the app.
  const P = '/od/api/projects/b5-engine';
  const ownPreview = (await ok(app(P + '/preview-url?file=index.html'), 'preview-url through the app')).json.url;
  const daemonPreview = (await ok(daemon(P + '/preview-url?file=index.html'), 'a preview address of the daemon\'s own')).json.url;
  const ported = [P, P + '/workspace-scope', P + '/tabs', P + '/files', P + '/files/index.html', P + '/folders', P + '/search?q=h1', P + '/files/index.html/versions?bootstrap=0', P + '/raw/index.html', P + '/raw/index.html?odPreviewBridge=selection', P + '/preview-url?file=index.html', '/od' + ownPreview];
  for (const path of ported) {
    const r = await app(path);
    if (r.status !== 200 || r.who !== engineMode) throw new Error('GET ' + path + ' through the app: HTTP ' + r.status + ' from ' + r.who + ', expected 200 from ' + engineMode);
  }
  pass(ported.length + ' ported reads through the app: 200, all answered by ' + engineMode);
  const agents = await app('/od/api/agents');
  check(agents.status === 200 && agents.who === 'daemon', 'agent model lists through the app come from the daemon in either mode (it asks each CLI; Rust has fallback lists)');
  const renewed = await app('/od' + ownPreview.replace(/\/preview\/([^/]+)\/.*$/, '/preview/$1/renew'), { method: 'POST', headers: { 'x-od-preview-scope-renewal': '1' }, body: {} });
  check(renewed.status === 200 && renewed.who === engineMode, 'preview renew through the app: HTTP ' + renewed.status + ' from ' + renewed.who + (renewed.status === 200 ? '' : ' ' + renewed.bytes.toString().slice(0, 200)));
  const bare = await app(ownPreview);
  if (rustMode) check(bare.status === 200 && bare.who === 'rust', 'a bridged page\'s own /api/projects/…/preview address (no /od) is served by Rust');
  else note('daemon mode: /api/projects/…/preview (no /od) answers ' + bare.status + ' from Spekin\'s own API, as before OD-B5');
  const kept = [['GET', '/od/api/projects'], ['GET', P + '/conversations'], ['GET', P + '/files/index.html/versions'], ['GET', '/od/api/design-systems'], ['GET', '/od/api/app-config'], ['GET', '/od/api/version']];
  for (const [method, path] of kept) {
    const r = await app(path, { method });
    if (r.status !== 200 || r.who !== 'daemon') throw new Error(method + ' ' + path + ': HTTP ' + r.status + ' from ' + r.who + ', expected 200 from daemon');
  }
  const written = await app(P + '/files', { method: 'POST', body: { name: 'by-app.md', content: 'through the app\n' } });
  const changed = await app(P, { method: 'PATCH', body: { name: 'Gate log (made by the daemon)' } });
  const created = await app('/od/api/projects', { method: 'POST', body: { id: 'b5-app', name: 'Made through the app', metadata: { kind: 'prototype' } } });
  check([written, changed, created].every((r) => r.status === 200 && r.who === 'daemon'), 'runs-side routes and every change (write, rename, create) through the app are answered by the daemon');
  const theirs = await app('/od' + daemonPreview);
  check(theirs.status === 200 && theirs.who === 'daemon', 'a preview address the daemon gave out is served by the daemon, in either mode');
  const gone = await app(P + '/preview/00000000-0000-4000-8000-000000000000/index.html');
  check(gone.status === 404 && gone.who === 'daemon', 'a preview scope neither server knows: 404 (the screen asks for a new address)');

  const patterns = [P + '/raw/index.html', P + '/preview-url?file=index.html', '/od' + ownPreview, P + '/files', P, '/od/api/health', '/od/api/agents'];
  for (const path of patterns) {
    const tailnet = await app(path, { headers: { host: 'yard.example.ts.net' } });
    const forwarded = await app(path, { headers: { 'x-forwarded-for': '203.0.113.9' } });
    // OD-A11: without this install's token (od-a11.mjs proves the way in).
    if (tailnet.status !== 401 || forwarded.status !== 401) throw new Error(path + ': another host answered ' + tailnet.status + ', forwarded ' + forwarded.status + ' (want 401, 401)');
  }
  pass(patterns.length + ' engine paths under a tailnet Host, and with X-Forwarded-For: 401 without the token');
  const bareAway = await app(ownPreview, { headers: { host: 'yard.example.ts.net' } });
  check(bareAway.who !== 'rust' && bareAway.status >= 400, 'the /api/…/preview form under a tailnet Host does not reach the engine routes (' + bareAway.status + ')');
  for (const origin of ['https://example.invalid', 'http://localhost:3000']) {
    const r = await app(P + '/raw/index.html', { headers: { origin } });
    if (r.status !== 403) throw new Error('origin ' + origin + ': HTTP ' + r.status + ', want 403');
  }
  pass('a foreign Origin, and another local port, get 403 through the app');
  for (const path of ['/od/api/health', '/od/api/projects/b5-engine/files']) {
    const [away, other] = [await rust(path, { headers: { host: 'attacker.example' } }), await rust(path, { headers: { origin: 'http://localhost:3000' } })];
    if (away.status !== 403 || other.status !== 403) throw new Error('the Rust server itself, ' + path + ': foreign Host ' + away.status + ', foreign Origin ' + other.status);
  }
  pass('the Rust server itself refuses a foreign Host and another local port (403)');
  const sandboxed = await app(P + '/raw/index.html', { headers: { origin: 'null' } });
  note('raw with Origin: null through the app: HTTP ' + sandboxed.status + ' from ' + sandboxed.who + ' (the daemon\'s rule, unchanged; Rust itself answers ' + (await rust(P + '/raw/index.html', { headers: { origin: 'null' } })).status + ')');
  check(sandboxed.who === 'daemon', 'a sandboxed raw read is left to the daemon');
  const frameRead = await app('/od' + ownPreview, { headers: { origin: 'null' } });
  check(frameRead.status === 200 && frameRead.who === engineMode && ['*', 'null'].includes(frameRead.headers['access-control-allow-origin']), 'a sandboxed frame reads its preview scope (Access-Control-Allow-Origin ' + frameRead.headers['access-control-allow-origin'] + ', from ' + frameRead.who + ')');

  // 4. Reads while the daemon writes. The daemon writes in place (not by rename), so a read can meet a
  // file half written; count it for both servers.
  const block = (letter) => '<!doctype html><title>' + letter + '</title><p>' + letter.repeat(900_000);
  const [A, B] = [block('a'), block('b')];
  await ok(daemon(P + '/files', { method: 'POST', body: { name: 'big.html', content: A } }), 'a big page');
  const median = async (server, path) => {
    const times = [];
    for (let i = 0; i < 9; i++) {
      const from = performance.now();
      await ok(server(P + path), path);
      times.push(performance.now() - from);
    }
    return times.sort((a, b) => a - b)[4].toFixed(0);
  };
  const speed = [];
  for (const path of ['', '/files', '/files/index.html/versions?bootstrap=0', '/raw/index.html', '/raw/big.html', '/preview-url?file=index.html']) speed.push((path || '(project)') + ' ' + (await median(daemon, path)) + '/' + (await median(rust, path)));
  note('median ms of 9, daemon/Rust (the server as npm run app builds it): ' + speed.join(', '));
  const tally = { rust: { reads: 0, torn: 0 }, daemon: { reads: 0, torn: 0 } };
  let writing = true;
  let writes = 0;
  const writer = (async () => {
    while (writes < 60) {
      await ok(daemon(P + '/files', { method: 'POST', body: { name: 'big.html', content: ++writes % 2 ? B : A } }), 'daemon write');
    }
    writing = false;
  })();
  const reader = async (who, server) => {
    while (writing) {
      const r = await server(P + '/raw/big.html');
      if (r.status !== 200) throw new Error(who + ' read during writes: HTTP ' + r.status);
      const text = r.bytes.toString();
      tally[who].reads++;
      if (text !== A && text !== B) tally[who].torn++;
      const list = await server(P + '/files');
      const versions = await server(P + '/files/index.html/versions?bootstrap=0');
      if (list.status !== 200 || versions.status !== 200) throw new Error(who + ' list during writes: ' + list.status + ' / ' + versions.status);
    }
  };
  await Promise.all([writer, reader('rust', rust), reader('daemon', daemon)]);
  note('reads of a 900 kB page during ' + writes + ' daemon writes: Rust ' + tally.rust.torn + ' torn of ' + tally.rust.reads + ', daemon ' + tally.daemon.torn + ' torn of ' + tally.daemon.reads + '; no error from either');
  check(tally.rust.reads > 0 && (await ok(rust(P + '/raw/big.html'), 'after')).bytes.toString() === A, 'after the writes Rust reads the last bytes written, whole');

  // 5. OpenDesign's own project screen, with a page that loads a stylesheet, a picture and a module script.
  const q = '/api/projects/b5-engine';
  const put = (name, content) => ok(daemon(q + '/files', { method: 'POST', body: { name, content } }), name);
  await put('screen.css', 'body{margin:0;font-family:sans-serif}h1{color:rgb(10, 80, 120)}');
  await put('screen.mjs', 'document.body.dataset.module = "ran";');
  await put('screen.html', '<!doctype html><html><head><title>Screen</title><link rel="stylesheet" href="screen.css"></head><body><h1>Gate screen</h1><script type="module" src="screen.mjs"></script></body></html>');
  await ok(daemon(q + '/tabs', { method: 'PUT', body: { tabs: ['screen.html'], active: 'screen.html' } }), 'tabs');
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  answers.watch(context);
  const page = await context.newPage();
  const pageErrors = [];
  const bad = [];
  page.on('pageerror', (e) => pageErrors.push(e.message.slice(0, 200)));
  page.on('response', (r) => new URL(r.url()).pathname.includes('/projects/b5-engine') && r.status() >= 400 && bad.push(r.status() + ' ' + r.headers()['x-spekin-engine'] + ' ' + new URL(r.url()).pathname));
  const body = async () => (await page.innerText('body')).replace(/\s+/g, ' ');
  await page.goto(WEB + '/create', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(5000);
  // A fresh data folder opens on OpenDesign's welcome screen first: take the Local AI path, as od-c.mjs does.
  if ((await body()).includes('Local AI')) {
    await page.getByText('Local AI').first().click();
    await page.waitForTimeout(2000);
    await page.getByText('Claude Code').first().click();
    for (let i = 0; i < 60 && (await body()).includes('Testing connection'); i++) await page.waitForTimeout(2000);
    await page.getByRole('button', { name: /continue/i }).last().click();
    await page.waitForTimeout(3000);
  }
  await page.goto(WEB + '/projects/b5-engine', { waitUntil: 'domcontentloaded' });
  let shown = null;
  for (let i = 0; i < (rustMode ? 60 : 24) && !shown; i++) {
    await page.waitForTimeout(500);
    for (const frame of page.frames()) {
      const state = await frame.evaluate(() => (document.title === 'Screen' ? { module: document.body.dataset.module ?? null, color: getComputedStyle(document.querySelector('h1')).color } : null)).catch(() => null);
      if (state?.module) shown = state;
    }
  }
  await page.waitForTimeout(2000);
  await page.screenshot({ path: join(OUT, 'od-b5-od-project-' + engineMode + '.png') });
  const failedCalls = [...new Set(bad)].join(' ; ') || 'none';
  note('OpenDesign\'s project screen: failed project calls: ' + failedCalls);
  if (rustMode) check(shown?.module === 'ran' && shown.color === 'rgb(10, 80, 120)', 'OpenDesign\'s project screen shows the page: its stylesheet applies and its module script runs');
  // Known since before OD-B5: the screen asks a preview's own files at /api/…/preview, without /od, and
  // in daemon mode that reaches Spekin's API. Rust mode serves those addresses.
  else note('daemon mode: the page\'s module script ' + (shown ? 'ran' : 'did NOT run') + ' on OpenDesign\'s project screen (' + (bad.some((b) => b.includes('/api/projects/b5-engine/preview/')) ? 'its files at /api/…/preview, no /od, answer 404' : 'no failed preview call') + ')');
  check(!bad.some((b) => b.includes(' rust ')), 'no call the Rust server answered on that screen failed');
  check(pageErrors.length === 0, 'OpenDesign\'s project screen: 0 page errors' + (pageErrors.length ? ': ' + pageErrors.join(' | ') : ''));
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
  rmSync(data, { recursive: true, force: true });
}

if (failure) {
  console.error('FAIL  ' + failure.message);
  console.error('app log: ' + logFile);
  console.error(output.split('\n').slice(-30).join('\n'));
  process.exit(1);
}
answers.report();
console.log('OD-B5 live proof passed. Screenshots and the app log are in tools/e2e/out/.');
