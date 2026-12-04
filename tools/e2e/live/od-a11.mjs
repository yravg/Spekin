// OD-A11 "Live app over the tailnet, behind a token" (D-TAIL-1): the live proof
// (docs/handoff/real-app.md). Starts `npm run app` itself on free ports with a temporary data folder,
// the mock claude CLI first on PATH, a stand-in `tailscale` (status only) and a local HTTPS proxy
// that does what `tailscale serve` does: keeps the Host *.ts.net name, adds X-Forwarded-For 100.x,
// streams and passes websockets. Through it: no token 401, the printed link signs in, and a 390x844
// browser creates a project, watches a design run stream, opens the frame, accepts it and hands off.
// Then: cross-site changes 403, a new token locks the old cookie out, and this computer needs no token.
// The token is never printed: the app's output is redacted before it is shown or saved.
// Run with: node tools/e2e/live/od-a11.mjs   (needs: chromium, openssl; no real agent, no tailscale)
import { execFileSync, spawn } from 'node:child_process';
import { createWriteStream, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer as createHttps, request as httpsRequest } from 'node:https';
import { request as httpRequest } from 'node:http';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { engineWatch, engineMode } from './engine-watch.mjs';

const answers = engineWatch('OD-A11');
const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const { chromium } = createRequire(join(ROOT, 'package.json'))('@playwright/test');
const OUT = join(ROOT, 'tools/e2e/out');
const MOCKS = join(ROOT, 'tools/e2e/live/mock');
const PORTS = {
  web: Number(process.env.OD_A11_WEB_PORT || 5271),
  api: Number(process.env.OD_A11_API_PORT || 9271),
  od: Number(process.env.OD_A11_OD_PORT || 9272),
  cloud: Number(process.env.OD_A11_CLOUD_PORT || process.env.SPEKIN_CLOUD_PORT || 9273),
};
const WEB = 'http://127.0.0.1:' + PORTS.web;
const NAME = 'spekin-proof.tail0000.ts.net';
const OTHER = 'other-box.tail0000.ts.net';
const READY_MS = 20 * 60 * 1000; // the first run installs and builds the engine and the Rust server

const pass = (s) => console.log('PASS  ' + s);
function check(ok, what) {
  if (!ok) throw new Error(what);
  pass(what);
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(what, ok, ms = 60_000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      last = await ok();
      if (last) return pass(what);
    } catch (error) {
      last = error.message;
    }
    await sleep(200);
  }
  throw new Error('timed out: ' + what + ' (last: ' + JSON.stringify(last) + ')');
}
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
/** Tokens and cookies never leave this process in text. */
const redact = (text) => String(text).replace(/(spk=|spk_tail=)[A-Za-z0-9_.-]+/g, '$1<redacted>');

for (const [name, port] of Object.entries(PORTS)) {
  if (await listening(port)) {
    console.error('FAIL  port ' + port + ' (' + name + ') is in use; stop what is on it or set OD_A11_' + name.toUpperCase() + '_PORT');
    process.exit(1);
  }
}

mkdirSync(OUT, { recursive: true });
for (const f of readdirSync(OUT)) if (/^od-a11-.*\.png$/.test(f)) rmSync(join(OUT, f));
const data = mkdtempSync(join(tmpdir(), 'spekin-od-a11-'));
const tools = mkdtempSync(join(tmpdir(), 'spekin-od-a11-tail-'));

// --- the stand-in for tailscale serve ---------------------------------------------------------
// A certificate made for this run only (Chromium is told to accept it).
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=' + NAME, '-keyout', join(tools, 'key.pem'), '-out', join(tools, 'cert.pem')], { stdio: 'ignore' });
const seen = []; // what went through the proxy: no queries, so no token
const passOn = (req) => {
  const host = req.headers.host;
  return { ...req.headers, 'x-forwarded-for': '100.101.102.103', 'x-forwarded-proto': 'https', 'x-forwarded-host': host, 'tailscale-user-login': 'owner@example.invalid' };
};
const proxy = createHttps({ key: readFileSync(join(tools, 'key.pem')), cert: readFileSync(join(tools, 'cert.pem')) }, (req, res) => {
  const path = req.url.split('?')[0];
  // A page on another machine of the same tailnet, for the cross-site check.
  if (req.headers.host.startsWith(OTHER)) {
    res.setHeader('Content-Type', 'text/html');
    return res.end('<!doctype html><link rel="icon" href="data:,"><title>another machine</title>');
  }
  const entry = { method: req.method, path, origin: req.headers.origin, site: req.headers['sec-fetch-site'], cookie: /spk_tail=/.test(req.headers.cookie ?? ''), status: 0, type: '', chunks: 0, open: true };
  seen.push(entry);
  const up = httpRequest({ host: '127.0.0.1', port: PORTS.web, method: req.method, path: req.url, headers: passOn(req) }, (answer) => {
    entry.status = answer.statusCode;
    entry.type = String(answer.headers['content-type'] ?? '');
    res.writeHead(answer.statusCode, answer.headers);
    res.flushHeaders();
    answer.on('data', () => (entry.chunks += 1));
    answer.on('end', () => (entry.open = false));
    answer.pipe(res);
  });
  up.on('error', () => (res.headersSent ? res.destroy() : res.writeHead(502).end()));
  res.on('close', () => up.destroy());
  req.pipe(up);
});
const upgrades = [];
const sockets = new Set();
proxy.on('upgrade', (req, socket, head) => {
  const entry = { path: req.url.split('?')[0], status: '' };
  upgrades.push(entry);
  const up = connect({ port: PORTS.web, host: '127.0.0.1' }, () => {
    up.write(req.method + ' ' + req.url + ' HTTP/1.1\r\n' + Object.entries(passOn(req)).map(([k, v]) => k + ': ' + v).join('\r\n') + '\r\n\r\n');
    up.write(head);
    up.once('data', (c) => (entry.status = String(c).split('\r\n')[0]));
    up.pipe(socket);
    socket.pipe(up);
  });
  for (const s of [up, socket]) {
    sockets.add(s);
    s.on('error', () => {});
    s.on('close', () => (sockets.delete(s), up.destroy(), socket.destroy()));
  }
});
await new Promise((resolve) => proxy.listen(0, '127.0.0.1', resolve));
const TP = proxy.address().port;
const TAIL = 'https://' + NAME + ':' + TP;
// `tailscale serve status --json` for that proxy; any other command fails.
const status = { TCP: { [TP]: { HTTPS: true } }, Web: { [NAME + ':' + TP]: { Handlers: { '/': { Proxy: WEB } } } } };
writeFileSync(join(tools, 'tailscale'), '#!/bin/sh\n[ "$*" = "serve status --json" ] || exit 9\ncat <<\'JSON\'\n' + JSON.stringify(status) + '\nJSON\n', { mode: 0o755 });

/** A request as another device makes it: through the proxy, under the tailnet name. */
const away = (path, { method = 'GET', headers = {}, body, host = NAME + ':' + TP } = {}) =>
  new Promise((resolve, reject) => {
    const req = httpsRequest({ host: '127.0.0.1', port: TP, servername: NAME, rejectUnauthorized: false, method, path, headers: { host, ...headers } }, (res) => {
      let text = '';
      res.on('data', (c) => (text += c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on('error', reject);
    req.end(body);
  });
const upgradeStatus = (headers) =>
  new Promise((resolve, reject) => {
    const req = httpsRequest({ host: '127.0.0.1', port: TP, servername: NAME, rejectUnauthorized: false, path: '/', headers: { host: NAME + ':' + TP, connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==', 'sec-websocket-protocol': 'vite-hmr', ...headers } });
    req.on('upgrade', (res, socket) => (socket.destroy(), resolve(res.statusCode)));
    req.on('response', (res) => (res.resume(), resolve(res.statusCode)));
    req.on('error', reject);
    req.end();
  });

// --- the app ------------------------------------------------------------------------------------
const logFile = join(OUT, 'od-a11-app.log');
const log = createWriteStream(logFile);
const env = {
  ...process.env,
  PATH: MOCKS + delimiter + process.env.PATH,
  SPEKIN_DATA: data,
  SPK_WEB_PORT: String(PORTS.web),
  SPK_API_PORT: String(PORTS.api),
  SPEKIN_OD_PORT: String(PORTS.od),
  SPEKIN_CLOUD_PORT: String(PORTS.cloud),
  SPEKIN_VELA_OPEN_BROWSER: '0',
  SPEKIN_TAILSCALE: join(tools, 'tailscale'),
};
delete env.DATABASE_URL;
delete env.CLAUDE_BIN;
delete env.SPEKIN_CLOUD;
let output = '';
let running = null;

function launch(args) {
  const child = spawn('npm', ['run', 'app', ...args], { cwd: ROOT, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const run = { child, ended: null, tree: [], output: '' };
  for (const stream of [child.stdout, child.stderr]) {
    createInterface({ input: stream }).on('line', (line) => {
      run.output += line + '\n';
      output += line + '\n';
      log.write(redact(line) + '\n');
    });
  }
  run.exited = new Promise((resolve) => child.on('close', (code, signal) => ((run.ended = { code, signal }), resolve())));
  return run;
}
async function startApp(args = []) {
  const started = Date.now();
  const app = (running = launch(args));
  // The tailnet lines are the last of the banner.
  while (!/Spekin is running in live mode[\s\S]*Tailnet[\s\S]*Open it once/.test(app.output)) {
    if (app.ended) throw new Error('npm run app ended before it was ready');
    if (Date.now() - started > READY_MS) throw new Error('npm run app was not ready in time');
    await sleep(250);
  }
  pass('npm run app ' + args.join(' ') + ' is ready after ' + Math.round((Date.now() - started) / 1000) + ' s');
  return app;
}
/** Ctrl+C, then no process of its tree and no listener may be left. */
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
  const open = [];
  for (const port of Object.values(PORTS)) if (await listening(port)) open.push(port);
  for (const p of left) {
    console.error('left over: ' + p.pid + ' ' + p.command);
    try {
      process.kill(p.pid, 'SIGKILL');
    } catch {
      // gone meanwhile
    }
  }
  check(left.length === 0 && open.length === 0, 'Ctrl+C leaves no process of the ' + app.tree.length + ' and ports ' + Object.values(PORTS).join(', ') + ' are free');
}

const local = async (path, init) => {
  const res = await fetch(WEB + path, { headers: { Accept: 'application/json' }, ...init });
  if (!res.ok) throw new Error(path + ' answered ' + res.status);
  answers.fetched(init?.method ?? 'GET', WEB + path, res);
  return res.json();
};
const tokenFile = join(data, 'tailnet-token');
const printed = (text) => new RegExp('Tailnet ' + TAIL.replace(/[.]/g, '\\.') + '/\\?spk=([A-Za-z0-9_-]{43})').exec(text)?.[1];

let browser;
let failure = null;
let diagnose = async () => {};
try {
  console.log('npm run app  (web ' + PORTS.web + ', api ' + PORTS.api + ', engine ' + PORTS.od + ', cloud ' + PORTS.cloud + ', tailnet stand-in ' + TAIL + ', data ' + data + ')');
  const first = await startApp();
  const claude = (await local('/od/api/agents')).agents.find((a) => a.id === 'claude');
  // Never let a proof spend a real agent's tokens.
  check(claude?.available === true && claude.path === join(MOCKS, 'claude'), 'the engine runs the mock claude: ' + claude?.path);

  // 1. The secret and the link.
  const token = readFileSync(tokenFile, 'utf8').trim();
  check(/^[A-Za-z0-9_-]{43}$/.test(token) && (statSync(tokenFile).mode & 0o777) === 0o600, 'the first start made a 32 byte token in $SPEKIN_DATA/tailnet-token, mode 0600');
  check(printed(first.output) === token, 'npm run app printed the tailnet link with that token');

  // 2. Without the token: nothing.
  await local('/od/api/projects', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'a11-local', name: 'Made on this computer', metadata: { kind: 'prototype' } }) });
  const rustPath = '/od/api/projects/a11-local';
  const seenBy = await fetch(WEB + rustPath);
  check(seenBy.status === 200 && (engineMode === 'daemon' || seenBy.headers.get('x-spekin-engine') === 'rust'), 'on this computer ' + rustPath + ' answers 200 from ' + (seenBy.headers.get('x-spekin-engine') ?? 'the daemon'));
  const closed = ['/', '/settings', '/api/projects', '/od/api/health', rustPath, '/od/api/runs', '/@vite/client', '/src/main.tsx', '/od-web/od.html', '/@fs' + data + '/tailnet-token'];
  for (const path of closed) {
    const r = await away(path, { headers: { accept: 'text/html' } });
    if (r.status !== 401 || !r.text.includes('Spekin is locked on this device.') || !r.text.includes('On the Mac that runs Spekin, copy the link that <code>npm run app</code> printed') || r.text.includes('<script') || r.text.includes('id="root"') || r.text.includes(token)) throw new Error(path + ' without a token: ' + r.status);
    const post = await away(path, { method: 'POST', headers: { origin: TAIL, 'content-type': 'application/json' }, body: '{}' });
    if (post.status !== 401) throw new Error('POST ' + path + ' without a token: ' + post.status);
  }
  pass('without the token: 401 and only the locked page, for GET and POST on ' + closed.join(', '));
  const posing = await new Promise((resolve, reject) => httpRequest({ host: '127.0.0.1', port: PORTS.web, path: '/api/projects', headers: { host: '127.0.0.1:' + PORTS.web, 'x-forwarded-for': '100.64.0.9' } }, (res) => (res.resume(), resolve(res.statusCode))).on('error', reject).end());
  check(posing === 401, 'a request another proxy passed on, under a loopback Host: 401');
  check((await upgradeStatus({ origin: TAIL })) === 401, 'a websocket without the cookie: 401');
  const wrong = token.slice(0, -2) + (token.endsWith('aa') ? 'bb' : 'aa');
  const bad = await away('/?spk=' + wrong);
  check(bad.status === 401 && !bad.headers['set-cookie'], 'a wrong token: 401 and no cookie');

  // 3. The link.
  const good = await away('/?spk=' + token);
  const set = good.headers['set-cookie']?.[0] ?? '';
  check(good.status === 302 && good.headers.location === '/', 'the link redirects to the same address without spk');
  check(/^spk_tail=\S+; Path=\/; Max-Age=2592000; HttpOnly; Secure; SameSite=Strict$/.test(set) && !set.includes(token), 'and sets spk_tail: HttpOnly, Secure, SameSite=Strict, Path=/, 30 days, not the token itself');
  const cookie = set.split(';')[0];
  check((await away('/od/api/health', { headers: { cookie } })).status === 200 && (await away('/api/projects', { headers: { cookie } })).status === 200, 'with the cookie /od/api/health and /api/projects answer 200');

  // 4. Cross-site changes.
  const project = JSON.stringify({ id: 'a11-foreign', name: 'Foreign', metadata: { kind: 'prototype' } });
  for (const origin of [undefined, 'null', 'https://evil.example', 'https://' + OTHER + ':' + TP, 'https://' + NAME, WEB]) {
    for (const path of ['/od/api/projects', '/api/projects/check']) {
      const r = await away(path, { method: 'POST', headers: { cookie, 'content-type': 'application/json', ...(origin ? { origin } : {}) }, body: project });
      if (r.status !== 403) throw new Error('POST ' + path + ' with Origin ' + origin + ': ' + r.status + ', want 403');
    }
  }
  pass('a change with a missing or foreign Origin (also another tailnet machine, another port, loopback) is 403');
  check((await away('/od/api/projects/a11-foreign', { headers: { cookie } })).status === 404, 'and it changed nothing');
  check((await upgradeStatus({ cookie, origin: 'https://evil.example' })) === 403, 'a websocket from a foreign Origin: 403');

  // 5. The phone, through the proxy.
  browser = await chromium.launch({ headless: true, args: ['--host-resolver-rules=MAP *.tail0000.ts.net 127.0.0.1', '--no-proxy-server'] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, acceptDownloads: true, reducedMotion: 'reduce', ignoreHTTPSErrors: true });
  await answers.watch(context, { also: [NAME, OTHER] });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: TAIL });
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  const failed = [];
  const refused = [];
  const loopback = [];
  const watch = (p) => {
    p.on('pageerror', (e) => pageErrors.push(e.message));
    p.on('console', (m) => m.type() === 'error' && consoleErrors.push(redact(m.text() + ' ' + (m.location().url ?? ''))));
  };
  watch(page);
  context.on('response', (r) => r.status() >= 400 && refused.push(redact(r.status() + ' ' + r.url())));
  context.on('request', (r) => /^(https?|wss?):\/\/(127\.|localhost|\[::1\]|[^/]*\.localhost)/.test(r.url()) && loopback.push(redact(r.url())));
  context.on('requestfailed', (r) => r.failure()?.errorText !== 'net::ERR_ABORTED' && failed.push(redact(r.url() + ' ' + r.failure()?.errorText)));
  const shots = { n: 0 };
  const shot = async (what, p = page) => p.screenshot({ path: join(OUT, 'od-a11-' + String(++shots.n).padStart(2, '0') + '-' + what + '.png') });
  diagnose = async () => {
    await shot('fail');
    console.error('page: ' + redact(page.url()));
    console.error('screen: ' + (await page.locator('body').innerText().catch(() => '')).slice(0, 1500));
    console.error('page errors: ' + JSON.stringify(pageErrors) + ' console: ' + JSON.stringify(consoleErrors) + ' refused: ' + JSON.stringify(refused) + ' failed: ' + JSON.stringify(failed));
  };
  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true });
  const tab = (name) => page.getByRole('tablist', { name: 'Frame workspace' }).getByRole('tab', { name: new RegExp('^' + name) });
  const sheet = (name) => page.getByRole('dialog', { name });
  const viewer = page.frameLocator('.mod-pvw iframe');

  await page.goto(TAIL + '/spekin?spk=' + token, { waitUntil: 'networkidle' });
  check(page.url() === TAIL + '/spekin', 'the phone opens the link and lands on the address without spk');
  const kept = (await context.cookies()).find((c) => c.name === 'spk_tail');
  check(kept?.httpOnly && kept.secure && kept.sameSite === 'Strict' && kept.domain === NAME, 'the browser keeps the cookie for that name only');
  await until('Projects home is the phone layout', async () => (await page.locator('[data-screen="S27"][data-tier="phone"][data-live-home="ready"]').count()) === 1);
  await shot('home');
  await page.getByRole('textbox', { name: 'What do you want to build?' }).fill('A one-screen budget tracker for the phone cost review.');
  await button('Start').click();
  await page.waitForURL(/\/p\/[^/]+\/design$/);
  const id = page.url().split('/p/')[1].split('/')[0];
  const frames = () => local('/api/projects/' + id + '/frames');
  const accepted = async () => (await frames()).frames.find((f) => f.path === 'index.html')?.revisions ?? [];
  const runs = () => local('/api/projects/' + id + '/runs/active');
  const idle = () => until('the run has ended and settled', async () => (await page.locator('[data-run], .sp-run').count()) === 0 && (await runs()).length === 0);
  const row = page.locator('[data-frame="index.html"]');
  await until('a project made on the phone: the design run draws a draft frame', async () => (await row.count()) === 1 && (await row.innerText()).includes('Draft'));
  await idle();
  await shot('frames');

  // Open the frame.
  await row.locator('button.go').click();
  await until('the sandboxed viewer shows the page', async () => (await viewer.locator('#title').innerText()) === 'Budget tracker v1');
  check((await page.locator('.mod-pvw iframe').getAttribute('sandbox')) === 'allow-scripts', 'the viewer stays sandboxed: scripts only, no origin');
  await shot('viewer');

  // Watch a run stream: text shows while the run is still going.
  await button('Send a change').click();
  const chat = sheet('Design chat');
  await chat.locator('.sp-chat').waitFor();
  await page.getByRole('textbox', { name: 'Message composer' }).fill('Rework the whole page slowly. [mock:slow]');
  await button('Send', chat).click();
  await until('the reply streams in while the run is still going', async () => (await chat.innerText()).includes('Still working') && (await runs()).length === 1, 30_000);
  await shot('streaming');
  const stream = seen.filter((e) => /\/od\/api\/runs\/[^/]+\/events$/.test(e.path)).at(-1);
  check(stream?.status === 200 && stream.type.startsWith('text/event-stream') && stream.chunks >= 1 && stream.open, 'through the proxy it is an open event stream (' + stream?.chunks + ' chunk(s) so far)');
  await page.getByRole('button', { name: 'Stop run' }).click();
  await idle();

  // A second change, as a draft.
  await page.getByRole('textbox', { name: 'Message composer' }).fill('[mock:v2] Raise the spent figure.');
  await button('Send', chat).click();
  await until('a change from the phone reaches the page', async () => (await viewer.locator('#spent').innerText()).includes('1,450'), 90_000);
  await idle();
  await button('Close chat', chat).click();

  // A page with its own linked files: the sandboxed frame sends no cookie, and still loads them.
  const wrote = await page.evaluate(async (project) => {
    const files = [
      ['look.css', '#mark { color: rgb(1, 128, 64); }'],
      ['mark.js', "document.getElementById('mark').dataset.script = 'ran';"],
      ['dot.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"><circle cx="6" cy="6" r="6"/></svg>'],
      ['linked.html', '<!doctype html><title>Linked</title><link rel="stylesheet" href="look.css"><p id="mark">linked files</p><img id="dot" src="dot.svg" alt=""><script type="module" src="mark.js"></script>'],
    ];
    const answers = [];
    for (const [name, content] of files) answers.push((await fetch('/od/api/projects/' + project + '/files', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, content }) })).status);
    return answers;
  }, id);
  check(wrote.every((s) => s === 200), 'the signed-in page writes files into the project (' + wrote.join(', ') + ')');
  await page.goto(TAIL + '/p/' + id + '/design', { waitUntil: 'networkidle' });
  await page.locator('[data-frame="linked.html"] button.go').click();
  await until('its stylesheet, picture and module script load in the sandboxed frame', async () =>
    (await viewer.locator('#mark').evaluate((el) => getComputedStyle(el).color)) === 'rgb(1, 128, 64)' &&
    (await viewer.locator('#mark').getAttribute('data-script')) === 'ran' &&
    (await viewer.locator('#dot').evaluate((el) => el.complete && el.naturalWidth === 12)));
  await shot('linked');
  const bare = seen.filter((e) => /\/preview\/[0-9a-f-]{36}\/(look\.css|mark\.js|dot\.svg)$/.test(e.path));
  check(bare.length >= 3 && bare.every((e) => !e.cookie && e.status === 200), 'those ' + bare.length + ' requests came without a cookie, under a preview scope, and were answered');
  const scopedPath = bare[0].path;
  check((await away(scopedPath.replace(/[0-9a-f-]{36}/, '00000000-0000-4000-8000-000000000000'))).status === 401, 'a scope no signed-in device was given: 401');
  check((await away(scopedPath.replace(/[^/]+$/, '..%2f..%2f..%2fhealth'))).status === 401, 'stepping out of a scope: 401');
  check((await away(scopedPath, { method: 'POST', headers: { origin: 'null' } })).status === 401, 'a preview scope without a cookie never writes: 401');
  await button('Back to frames').click();

  // Accept it in review.
  await row.locator('button.go').click();
  await button('Review').click();
  await page.waitForURL(/artifact=review$/);
  await until('Review shows the draft', async () => (await viewer.locator('#spent').innerText()).includes('1,450') && (await button('Apply change').isEnabled()));
  check((await accepted()).length === 0, 'nothing is accepted yet');
  await shot('review');
  await button('Apply change').click();
  await button('Apply r1', sheet('Confirm apply change')).click();
  await until('accepted on the phone: the server holds r1', async () => (await accepted()).length === 1 && (await accepted())[0].content.includes('1,450'));
  await shot('accepted');

  // Hand off.
  await button('Back to frames').click();
  await tab('Hand off').click();
  await page.waitForURL(/artifact=handoff$/);
  const item = page.getByRole('checkbox', { name: /index\.html/ });
  await until('the accepted frame is ticked', async () => (await item.getAttribute('aria-checked')) === 'true');
  await page.getByRole('button', { name: /^Prepare download/ }).click();
  const ready = sheet('Bundle ready');
  await ready.waitFor();
  await shot('handoff');
  const [download] = await Promise.all([page.waitForEvent('download'), button('Download zip', ready).click()]);
  const zip = join(data, 'phone.zip');
  await download.saveAs(zip);
  check(statSync(zip).size > 500 && readFileSync(zip).subarray(0, 2).toString() === 'PK', 'the hand-off zip downloads over the tailnet (' + statSync(zip).size + ' bytes)');
  await button('Close', ready).click();
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(wide <= 2, 'no sideways scroll at 390x844');
  check(upgrades.some((u) => u.status.includes(' 101 ')), 'the live-reload websocket passed the gate (101)');
  check(loopback.length === 0, 'the phone asked for no loopback address' + (loopback.length ? ': ' + loopback.join(' | ') : ''));
  check(refused.length === 0, 'no request answered 400 or more' + (refused.length ? ': ' + refused.join(' | ') : ''));
  check(failed.length === 0, '0 failed requests' + (failed.length ? ': ' + failed.join(' | ') : ''));
  check(pageErrors.length === 0, '0 page errors' + (pageErrors.length ? ': ' + pageErrors.join(' | ') : ''));
  check(consoleErrors.length === 0, '0 console errors' + (consoleErrors.length ? ': ' + consoleErrors.join(' | ') : ''));

  // 6. A page on another machine of the tailnet is the "same site" to a browser, and is still refused.
  const other = await context.newPage();
  await other.goto('https://' + OTHER + ':' + TP + '/');
  const before = seen.length;
  await other.evaluate((url) => fetch(url, { method: 'POST', mode: 'no-cors', credentials: 'include', body: '{}' }), TAIL + '/od/api/projects');
  await until('its POST arrives', async () => seen.slice(before).some((e) => e.method === 'POST'), 10_000);
  const forged = seen.slice(before).find((e) => e.method === 'POST');
  await until('and is answered', async () => forged.status > 0, 10_000);
  check(forged.status === 403, 'a browser POST from ' + OTHER + ' (cookie ' + (forged.cookie ? 'sent' : 'not sent') + ', Sec-Fetch-Site ' + forged.site + ') is refused: ' + forged.status);
  await other.close();

  // 7. OpenDesign's own screens, and the one thing that stays on the Mac: signing in to Spekin cloud.
  await local('/od/api/app-config', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ onboardingCompleted: true, agentId: 'claude' }) });
  const desk = await browser.newContext({ viewport: { width: 1280, height: 800 }, ignoreHTTPSErrors: true });
  await answers.watch(desk, { also: [NAME] });
  await desk.addCookies([{ name: 'spk_tail', value: cookie.slice('spk_tail='.length), domain: NAME, path: '/', httpOnly: true, secure: true, sameSite: 'Strict' }]);
  const od = await desk.newPage();
  const odErrors = [];
  const odRefused = [];
  od.on('pageerror', (e) => odErrors.push(e.message));
  od.on('response', (r) => r.status() >= 400 && odRefused.push({ status: r.status(), path: new URL(r.url()).pathname }));
  diagnose = async () => {
    await shot('fail', od);
    console.error('page: ' + od.url() + '\n' + (await od.locator('body').innerText().catch(() => '')).slice(0, 1500));
    console.error('refused: ' + JSON.stringify(odRefused) + ' errors: ' + JSON.stringify(odErrors));
  };
  // OpenDesign keeps event streams open, so its screens are never "network idle".
  await od.goto(TAIL + '/projects/' + id + '/files/linked.html', { waitUntil: 'domcontentloaded' });
  // With SPEKIN_ENGINE_ROUTES=daemon this screen's linked files answer 404 on this computer too (OD-B5).
  const styled = engineMode === 'rust';
  await until('OpenDesign\'s project screen shows the linked page' + (styled ? ' with its stylesheet' : '') + ', over the tailnet', async () => {
    for (const frame of od.frames()) {
      if (frame === od.mainFrame()) continue;
      const color = await frame.locator('#mark').evaluate((el) => getComputedStyle(el).color, null, { timeout: 500 }).catch(() => '');
      if (color && (!styled || color === 'rgb(1, 128, 64)')) return true;
    }
    return false;
  });
  await sleep(2000);
  await shot('od-project', od);
  check((await od.locator('[data-spk-mac-only]').count()) === 0, 'an ordinary project screen shows no "Mac only" notice');
  // OD-A13: over the tailnet too, preview pictures come from the computer that runs Spekin, through its name.
  await od.goto(TAIL + '/community', { waitUntil: 'domcontentloaded' });
  await until('Community over the tailnet draws its preview pictures from /od-media of the tailnet address', () =>
    od.locator('img[src^="/od-media/"]').evaluateAll((all) => all.some((i) => i.complete && i.naturalWidth > 0 && i.currentSrc.startsWith(location.origin + '/od-media/'))), 60_000);
  await sleep(2000);
  await shot('od-community', od);
  answers.nothingLeft('Community over the tailnet');
  await od.goto(TAIL + '/settings', { waitUntil: 'domcontentloaded' });
  const signIn = od.getByText('Sign up / Sign in').first();
  await signIn.waitFor({ timeout: 60_000 });
  await signIn.click();
  const notice = od.locator('[data-spk-mac-only]');
  await notice.waitFor({ timeout: 10_000 });
  await shot('mac-only', od);
  check((await notice.innerText()).includes('works on the Mac only'), 'Spekin cloud sign-in over the tailnet says it works on the Mac only');
  // A window for the sign-in page (which only exists on the Mac) is not opened here either.
  const dead = await od.evaluate((port) => window.open('http://127.0.0.1:' + port + '/device', '_blank'), PORTS.cloud);
  check(dead === null && desk.pages().length === 1 && (await notice.innerText()).includes('127.0.0.1:' + PORTS.cloud), 'and a window for its page says so instead of opening a dead one');
  await notice.getByRole('button', { name: 'Close' }).click();
  await od.getByRole('button', { name: 'Cancel', exact: true }).click().catch(() => {});
  await od.getByText('Spekin MCP', { exact: true }).first().click();
  await until('the MCP setup page says its commands are for the Mac', async () => (await notice.innerText()).includes('MCP') && (await notice.innerText()).includes('works on the Mac only'), 20_000);
  await shot('mac-only-mcp', od);
  const denied = odRefused.filter((r) => r.status === 401 || r.status === 403);
  console.log('      OpenDesign screens over the tailnet: answers of 400 or more: ' + JSON.stringify([...new Set(odRefused.map((r) => r.status + ' ' + r.path))]));
  check(denied.length === 0, 'the gate refused nothing OpenDesign\'s project and Settings screens asked for');
  check(odErrors.length === 0, '0 page errors on OpenDesign\'s screens' + (odErrors.length ? ': ' + odErrors.join(' | ') : ''));
  await desk.close();

  // 8. This computer: no token, as before.
  for (const path of ['/', '/api/projects', '/od/api/health', rustPath, '/@vite/client']) {
    const r = await fetch(WEB + path);
    if (r.status !== 200 || r.headers.get('set-cookie')) throw new Error('local ' + path + ': ' + r.status);
  }
  pass('this computer needs no token: /, /api/projects, /od/api/health, ' + rustPath + ' answer 200');
  check((await fetch(WEB + '/od/api/agents', { headers: { origin: 'https://example.invalid' } })).status === 403, 'this computer: another site is still refused by the engine (403)');
  check((await fetch(WEB + '/?spk=x', { redirect: 'manual' })).status === 200, 'this computer: spk means nothing (no redirect)');
  const here = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await answers.watch(here);
  const mac = await here.newPage();
  const macErrors = [];
  mac.on('pageerror', (e) => macErrors.push(e.message));
  mac.on('console', (m) => m.type() === 'error' && macErrors.push(m.text() + ' ' + (m.location().url ?? '')));
  await mac.goto(WEB + '/p/' + id + '/design', { waitUntil: 'networkidle' });
  await mac.locator('[data-frame="index.html"], .ap-live-page').first().waitFor({ timeout: 30_000 });
  await sleep(1000);
  await shot('this-computer', mac);
  check(macErrors.length === 0 && (await here.cookies()).length === 0, 'this computer: the project opens with no cookie, 0 page or console errors' + (macErrors.length ? ': ' + macErrors.join(' | ') : ''));
  await here.close();

  // 9. A new token, while the app runs: the old cookie and link are out at once.
  const lock = launch(['--', '--new-tailnet-token']);
  await Promise.race([lock.exited, sleep(60_000)]);
  const next = readFileSync(tokenFile, 'utf8').trim();
  check(lock.ended?.code === 1 && next !== token && printed(lock.output) === next, 'npm run app -- --new-tailnet-token made a new token and printed its link (then stopped: the app already runs)');
  check((await away('/od/api/health', { headers: { cookie } })).status === 401 && (await away('/?spk=' + token)).status === 401, 'the old cookie and the old link: 401');
  check((await away(scopedPath)).status === 401, 'the old preview scope: 401');
  await page.bringToFront();
  const locked = await page.goto(TAIL + '/p/' + id + '/design');
  const said = (await page.locator('body').innerText()).replace(/\s+/g, ' ');
  check(locked.status() === 401 && said.includes('Spekin is locked on this device. On the Mac that runs Spekin, copy the link that npm run app printed (it ends in ?spk=…) and open it here, once. This device then stays unlocked for 30 days.') && said.includes('Reload once.'), 'the phone now sees the locked page, which says what to do on the Mac');
  await shot('locked');
  await page.goto(TAIL + '/p/' + id + '/design?spk=' + next, { waitUntil: 'networkidle' });
  await until('the new link signs the phone in again, where it was', async () => page.url() === TAIL + '/p/' + id + '/design' && (await page.locator('[data-frame="index.html"]').count()) === 1);

  // 10. The new token is the one a restart keeps.
  await stopApp();
  const again = await startApp();
  check(printed(again.output) === next && readFileSync(tokenFile, 'utf8').trim() === next, 'a restart keeps the token and prints the same link');
  check(!readFileSync(logFile, 'utf8').includes(next) && !readFileSync(logFile, 'utf8').includes(token), 'the saved app log holds no token');
} catch (error) {
  failure = error;
  await diagnose().catch(() => {});
} finally {
  await browser?.close();
  try {
    await stopApp();
  } catch (error) {
    failure ??= error;
  }
  for (const s of sockets) s.destroy();
  proxy.closeAllConnections();
  proxy.close();
  log.end();
  rmSync(data, { recursive: true, force: true });
  rmSync(tools, { recursive: true, force: true });
}

if (failure) {
  console.error('FAIL  ' + redact(failure.message));
  console.error('app log: ' + logFile);
  console.error(redact(output.split('\n').slice(-30).join('\n')));
  process.exit(1);
}
answers.report();
console.log('OD-A11 live proof passed. Screenshots and the app log are in tools/e2e/out/.');
