// OD-A6 "Hand off and export": the live proof (docs/handoff/real-app.md). Starts `npm run app` itself
// on free ports with a temporary data folder and the mock claude CLI first on PATH, then drives the
// real flow in a headless browser: a run draws a frame, a person accepts it, another run makes a
// newer draft; the hand-off lists it as left out with the reason, downloads the same zip twice (its
// files match the manifest's sha256), copies the agent prompt, and after the draft is accepted
// re-finalizes into a new manifest; the export (S25) does the same for the accepted planning files.
// Run with: node tools/e2e/live/od-a6.mjs   (needs: npx playwright install chromium and unzip; no real agent)
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { engineWatch } from './engine-watch.mjs';

const answers = engineWatch('OD-A6');
const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const { chromium } = createRequire(join(ROOT, 'package.json'))('@playwright/test');
const OUT = join(ROOT, 'tools/e2e/out');
const MOCKS = join(ROOT, 'tools/e2e/live/mock');
const PORTS = { web: Number(process.env.OD_A6_WEB_PORT || 5261), api: Number(process.env.OD_A6_API_PORT || 9261), od: Number(process.env.OD_A6_OD_PORT || 9262) };
const WEB = 'http://127.0.0.1:' + PORTS.web;
const READY_MS = 20 * 60 * 1000; // the first run installs and builds the engine and the Rust server
const IDEA = 'A one-screen budget tracker for the weekly cost review.';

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
    } catch (error) {      last = error.message;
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

for (const [name, port] of Object.entries(PORTS)) {
  if (await listening(port)) {
    console.error('FAIL  port ' + port + ' (' + name + ') is in use; stop what is on it or set OD_A6_' + name.toUpperCase() + '_PORT');
    process.exit(1);
  }
}

mkdirSync(OUT, { recursive: true });
const data = mkdtempSync(join(tmpdir(), 'spekin-od-a6-'));const logFile = join(OUT, 'od-a6-app.log');
const log = createWriteStream(logFile);
const env = {
  ...process.env,
  PATH: MOCKS + delimiter + process.env.PATH,
  SPEKIN_DATA: data,
  SPK_WEB_PORT: String(PORTS.web),
  SPK_API_PORT: String(PORTS.api),
  SPEKIN_OD_PORT: String(PORTS.od),
  SPEKIN_CLOUD: 'off',
};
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
  pass('npm run app is ready after ' + Math.round((Date.now() - started) / 1000) + ' s');
}

/** Ctrl+C, then no process of its tree and no listener may be left. */
async function stopApp() {
  const app = running;
  if (!app) return;  running = null;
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

const api = async (path) => {
  const res = await fetch(WEB + path, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(path + ' answered ' + res.status);
  return res.json();
};
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
/** The names and the bytes of a zip, read by the system's unzip. */
function unzip(path) {
  execFileSync('unzip', ['-tqq', path]);
  const names = execFileSync('unzip', ['-Z1', path], { encoding: 'utf8' }).split('\n').filter(Boolean);
  const read = (name) => execFileSync('unzip', ['-p', path, name.replace(/[[\]*?]/g, '\\$&')], { maxBuffer: 1 << 24 });
  return { names, read, text: (name) => read(name).toString('utf8'), manifest: () => JSON.parse(read('MANIFEST.json').toString('utf8')) };
}
/** Every artifact the manifest lists is in the zip with exactly that text. */
function matches(zip) {
  const manifest = zip.manifest();
  check(manifest.artifacts.length > 0 && manifest.artifacts.every((a) => zip.names.includes(a.name) && sha256(zip.read(a.name)) === a.sha256), 'every file of manifest ' + manifest.manifest_id + ' has its sha256: ' + manifest.artifacts.map((a) => a.name + ' ' + a.revision_label).join(', '));
  return manifest;
}

let browser;
let failure = null;
let diagnose = async () => {};
try {
  console.log('npm run app  (web ' + PORTS.web + ', api ' + PORTS.api + ', engine ' + PORTS.od + ', data ' + data + ', mock claude first on PATH)');
  await startApp();
  const claude = (await api('/od/api/agents')).agents.find((a) => a.id === 'claude');
  // Never let a proof spend a real agent's tokens.
  check(claude?.available === true && claude.path === join(MOCKS, 'claude'), 'the engine runs the mock claude: ' + claude?.path);

  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  await answers.watch(context);
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: WEB });
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  const calls = [];
  const failed = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text() + ' ' + (m.location().url ?? '')));
  page.on('response', (r) => {
    const path = new URL(r.url()).pathname;
    if (path.startsWith('/od/') || path.startsWith('/api/')) calls.push([r.request().method(), path, r.status()]);
  });
  // A reload, or a frame replaced while it loads, drops requests; the browser reports that as aborted.
  page.on('requestfailed', (r) => r.failure()?.errorText !== 'net::ERR_ABORTED' && failed.push(r.url() + ' ' + r.failure()?.errorText));
  diagnose = async () => {
    await page.screenshot({ path: join(OUT, 'od-a6-fail.png') });
    console.error('page: ' + page.url());
    console.error('main: ' + (await page.locator('.sp-main').innerText().catch(() => '')).slice(0, 2000));
    console.error('last calls: ' + JSON.stringify(calls.slice(-14)));
    console.error('page errors: ' + JSON.stringify(pageErrors) + ' console: ' + JSON.stringify(consoleErrors));
  };

  const main = page.locator('.sp-main');
  const press = (name) => main.getByRole('button', { name, exact: true }).click();
  const view = (name) => page.getByRole('group', { name: 'View' }).getByRole('button', { name }).click();
  const send = async (text) => {
    await page.getByRole('textbox', { name: 'Message composer' }).fill(text);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
  };
  const noSideways = async (where) => {
    const [scroll, inner] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
    check(scroll <= inner + 2, where + ': no sideways scroll (' + scroll + ' <= ' + inner + ')');
  };
  /** Nothing of the bundle screen sticks out of the work area, and the two columns do not overlap. */
  const fits = async (where, columns) => {
    await noSideways(where);
    const boxes = await main.evaluate((m, selectors) => [m, ...selectors.map((s) => m.querySelector(s))].map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.right, r.bottom]; }), columns);
    const [area, left, right] = boxes;
    check(left[0] >= area[0] - 1 && left[1] <= right[0] + 1 && right[1] <= area[1] + 1 && Math.max(left[2], right[2]) <= area[2] + 1, where + ': two columns inside the work area, without overlap (' + boxes.map((b) => b.map(Math.round).join('/')).join(' ') + ')');
  };
  let downloads = 0;
  const download = async (button) => {
    const [file] = await Promise.all([page.waitForEvent('download'), press(button)]);
    const to = join(data, 'download-' + ++downloads + '.zip');
    await file.saveAs(to);
    return { name: file.suggestedFilename(), bytes: readFileSync(to), zip: unzip(to) };
  };

  // 1. A project and its first frame, accepted.
  await page.goto(WEB + '/spekin', { waitUntil: 'networkidle' });
  await page.locator('.int-sc.lead').click();
  const dialog = page.getByRole('dialog', { name: 'New project' });
  await dialog.locator('textarea').fill(IDEA);
  await dialog.locator('button', { hasText: 'Create project' }).click();
  await page.waitForURL(/\/p\/[^/]+\/planning$/);
  const id = page.url().split('/p/')[1].split('/')[0];
  const base = WEB + '/p/' + id + '/';
  const file = async (name) => (await fetch(WEB + '/od/api/projects/' + id + '/raw/' + name, { cache: 'no-store' })).text();
  const accepted = async () => (await api('/api/projects/' + id + '/frames')).frames.find((f) => f.path === 'index.html')?.revisions ?? [];
  const exported = async () => (await api('/api/projects/' + id + '/audit')).entries.filter((e) => e.action === 'export');
  const idle = () => until('the run has ended and settled', async () => (await page.locator('.sp-run').count()) === 0 && (await api('/api/projects/' + id + '/runs/active')).length === 0);

  await page.goto(base + 'design', { waitUntil: 'networkidle' });
  await send('Draw the tracker.');
  await until('the run draws one draft frame', async () => (await page.frameLocator('.can-fr[data-frame="index.html"] iframe').locator('#title').innerText()) === 'Budget tracker v1', 90_000);
  await idle();

  // 1b. With nothing accepted there is nothing to hand off.
  await press('Hand off');
  const manifestChip = main.locator('[data-manifest]');
  const row = (item) => main.locator('[data-item="' + item + '"]');
  const downloadButton = main.getByRole('button', { name: 'Download zip' });
  const copyButton = main.getByRole('button', { name: /^(Copy for a coding agent|Copied)$/ });
  await until('with only a draft, S34 lists it as not ready and makes no manifest', async () => (await row('index.html').getAttribute('aria-disabled')) === 'true' && (await row('index.html').innerText()).includes('Draft, never accepted. Accept it in review first.') && (await manifestChip.count()) === 0 && (await downloadButton.isDisabled()) && (await copyButton.isDisabled()));
  check(page.url() === base + 'design?artifact=handoff' && (await main.getAttribute('data-screen')) === 'S34', 'the hand-off has its own address');

  await press('Back to frames');
  await view('Compare');
  await press('Accept draft r1 as r1');
  await until('Accept makes revision r1', async () => (await accepted()).length === 1);

  // 2. A newer draft, and a page that was never accepted.
  await send('Try the second version. [mock:v2]');
  await idle();
  await until('the newer draft is on disk', async () => (await file('index.html')).includes('Budget tracker v2'));
  const put = await fetch(WEB + '/od/api/projects/' + id + '/files', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'extra.html', content: '<!doctype html><h1>Never accepted</h1>' }) });
  check(put.ok, 'a second page exists that nobody accepted');

  // 3. S34: the accepted revision is ticked; the drafts are left out with their reason.
  await press('Hand off');
  await until('the accepted frame is ticked, its newer draft named', async () => (await row('index.html').getAttribute('aria-checked')) === 'true' && (await row('index.html').innerText()).includes('Draft newer than the accepted r1, not accepted. Accept it in review first.') && (await row('index.html').innerText()).includes('Accepted r1'));
  check((await row('extra.html').getAttribute('aria-disabled')) === 'true' && (await row('extra.html').innerText()).includes('Draft, never accepted.'), 'the never accepted page cannot be ticked');
  await row('extra.html').click({ force: true });
  const leftOut = main.locator('[data-left-out]');
  check((await leftOut.innerText()).includes('index.html · draft') && (await leftOut.innerText()).includes('extra.html · draft'), 'the manifest preview lists both drafts as left out');
  const inputs = (await main.locator('[data-inputs] .del-chip').allInnerTexts()).join(' | ');
  check(inputs.includes('PRD: missing') && inputs.includes('DESIGN.md: missing') && inputs.includes('Specification: missing'), 'missing inputs are named: ' + inputs);
  const first = await manifestChip.getAttribute('data-manifest');
  check(/^m-[0-9a-f]{12}$/.test(first), 'manifest ' + first);
  await fits('S34 at 1440', ['.del-left', '.del-right']);
  await page.screenshot({ path: join(OUT, 'od-a6-handoff.png') });
  await main.getByRole('button', { name: 'Vue.js' }).click();
  await until('another framework is another manifest', async () => (await manifestChip.getAttribute('data-manifest')) !== first);
  await main.getByRole('button', { name: 'React', exact: true }).click();
  await until('and back to React is the first manifest again', async () => (await manifestChip.getAttribute('data-manifest')) === first);
  await press('Clear');
  await until('nothing ticked, nothing to download', async () => (await manifestChip.count()) === 0 && (await downloadButton.isDisabled()));
  await press('Select all accepted');
  await until('ticked again', async () => (await manifestChip.getAttribute('data-manifest')) === first);
  check((await exported()).length === 0, 'looking records nothing');

  // 4. Download twice: the same bytes, and the files match the manifest.
  const one = await download('Download zip');
  const two = await download('Download zip');
  check(one.name === 'spekin-handoff-' + first + '.zip', 'the zip is named after its manifest: ' + one.name);
  check(one.bytes.equals(two.bytes), 'two downloads of the same selection are byte-identical (' + one.bytes.length + ' bytes)');
  check(one.zip.names.join() === 'GUIDE.md,MANIFEST.json,frames/index-r1.html', 'it holds ' + one.zip.names.join(', '));
  const manifest = matches(one.zip);
  check(manifest.manifest_id === first && manifest.framework === 'react', 'MANIFEST.json is the previewed manifest');
  check(one.zip.text('frames/index-r1.html') === (await accepted())[0].content && one.zip.text('frames/index-r1.html').includes('Budget tracker v1'), 'the page in the zip is the accepted r1, not the newer draft');
  check(!one.zip.names.some((n) => n.includes('extra')) && one.zip.text('GUIDE.md').includes(first) && one.zip.text('GUIDE.md').includes('React') && one.zip.text('GUIDE.md').includes('PRD: missing'), 'the guide names the manifest, the framework and what is missing');
  check(!/https?:\/\//.test(one.zip.text('MANIFEST.json')), 'no link in the manifest');
  await main.getByRole('tab', { name: 'Files' }).click();
  check((await main.locator('.del-tree > div').count()) === 3, 'the Files view lists the three files');
  await main.getByRole('tab', { name: 'Manifest' }).click();

  // 5. Copy for a coding agent.
  await copyButton.click();
  await until('the toast says what was copied', async () => (await main.locator('.del-toast').innerText()).includes(first));
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  check(clip.includes('Spekin hand-off ' + first) && clip.includes('===== file: frames/index-r1.html (sha256 ' + manifest.artifacts[0].sha256 + ')') && clip.includes('Budget tracker v1') && !clip.includes('Budget tracker v2') && !clip.includes('Never accepted'), 'the clipboard holds the real prompt of ' + first + ' with the accepted page only (' + clip.length + ' characters)');
  check((await main.getByRole('tabpanel').count()) === 0 && (await main.locator('pre[aria-label="Agent prompt"]').innerText()).trim() === clip.trim(), 'and the screen shows that text');
  await until('the server recorded two downloads and one copy', async () => {
    const all = await exported();
    return all.length === 3 && all.every((e) => e.target_id === 'handoff:' + first) && all[2].reason.startsWith('copied the agent prompt');
  });
  await page.screenshot({ path: join(OUT, 'od-a6-copied.png') });
  await main.locator('.del-toast').getByRole('button', { name: 'Dismiss' }).click();

  // 6. Accept the newer draft: the old manifest is stale; re-finalize makes a new one.
  await press('Back to frames');
  await view('Compare');
  await main.getByRole('button', { name: /^Accept draft r\d+ as r2$/ }).click();
  await until('the newer draft is accepted as r2', async () => (await accepted()).length === 2);
  await press('Hand off');
  const stale = main.locator('[data-stale]');
  await until('the hand-off says what changed since the export', async () => (await stale.innerText()).includes('index.html changed after manifest ' + first + ' was exported.'));
  await page.screenshot({ path: join(OUT, 'od-a6-stale.png') });
  await press('Re-finalize');
  await until('re-finalize makes a new manifest of accepted revisions', async () => (await stale.count()) === 0 && (await manifestChip.getAttribute('data-manifest')) !== first && (await row('index.html').innerText()).includes('Accepted r2'));
  const next = await manifestChip.getAttribute('data-manifest');
  check((await main.innerText()).includes('New manifest ' + next + ' from accepted revisions only. ' + first + ' stays as it was exported.'), 'and says ' + first + ' stays: new ' + next);
  check((await accepted()).length === 2, 're-finalize changed no revision');
  const three = await download('Download zip');
  check(!three.bytes.equals(one.bytes) && three.zip.names.includes('frames/index-r2.html') && matches(three.zip).manifest_id === next && three.zip.text('frames/index-r2.html').includes('Budget tracker v2'), 'the new zip holds r2');
  await page.reload({ waitUntil: 'networkidle' });
  await until('a reload keeps the hand-off and the last export', async () => (await manifestChip.getAttribute('data-manifest')) === next && (await main.locator('.del-act .sum').innerText()).includes('last exported ' + next) && (await stale.count()) === 0);
  await page.setViewportSize({ width: 1024, height: 768 });
  await fits('S34 at 1024', ['.del-left', '.del-right']);
  const rows = await main.locator('.del-it').evaluateAll((els) => els.map((e) => {
    const name = e.querySelector('.t b');
    const words = [name, ...name.children].map((n) => n.getBoundingClientRect().right);
    return [Math.max(...words, name.getBoundingClientRect().left + name.scrollWidth), e.querySelector('.s').getBoundingClientRect().left].map(Math.round);
  }));
  check(rows.every(([name, status]) => name <= status), 'S34 at 1024: no status covers a name or revision (' + rows.join(' ') + ')');
  const heads = await main.locator('.del-h h3, .del-h .sp-seg button, .del-lf span:not(.sp-fill)').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)));
  check(heads.every((h) => h <= 32), 'S34 at 1024: the list head, filter and foot stay on one line each (heights ' + heads.join(' ') + ')');
  await page.screenshot({ path: join(OUT, 'od-a6-handoff-1024.png') });
  await page.setViewportSize({ width: 1440, height: 900 });

  // 6c. OD-A8: a page that links to files of the project. They are bundled with their own sha256,
  // remote addresses are listed and never fetched.
  const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWMJbwAAAABJRU5ErkJggg==', 'base64');
  const LINKED_FILES = [
    ['css/site.css', Buffer.from('@import "more.css";\nbody { background: url(../img/back.png) }\n')],
    ['css/more.css', Buffer.from('p { color: green }\n')],
    ['img/logo.png', PIXEL],
    ['img/back.png', Buffer.concat([PIXEL, Buffer.from([0, 255])])],
    ['js/app.js', Buffer.from("console.log('tonnage')\n")],
  ];
  const keep = (name, bytes) => fetch(WEB + '/od/api/projects/' + id + '/files', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, content: bytes.toString('base64'), encoding: 'base64' }) });
  for (const [name, bytes] of LINKED_FILES) check((await keep(name, bytes)).ok, 'the project folder has ' + name);
  const REMOTE = 'https://assets.example.invalid/remote.png';
  const linkedPage = '<!doctype html><title>Linked</title><link rel="stylesheet" href="css/site.css"><img src="img/logo.png" alt=""><img src="' + REMOTE + '" alt=""><img src="img/gone.png" alt=""><script src="js/app.js"></script>\n';
  check((await keep('linked.html', Buffer.from(linkedPage))).ok, 'and a page that links to them');
  const acceptedLinked = await fetch(WEB + '/api/projects/' + id + '/frames/accept', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: 'linked.html', base: 0, content: linkedPage }) });
  check(acceptedLinked.ok, 'the page is accepted (' + acceptedLinked.status + ')');
  await page.goto(base + 'design?artifact=handoff', { waitUntil: 'networkidle' });
  const linkedList = main.locator('[data-linked]');
  await until('S34 lists the linked files', async () => (await linkedList.count()) === 1 && (await linkedList.innerText()).includes('frames/img/back.png'));
  const unbundled = await main.locator('[data-unbundled]').innerText();
  check(unbundled.includes(REMOTE + ' (remote address: listed, not fetched)') && unbundled.includes('img/gone.png (not in the project folder)'), 'and what is not in the zip, with the reason');
  const four = await download('Download zip');
  const five = await download('Download zip');
  check(four.bytes.equals(five.bytes), 'with linked files two downloads are still byte-identical (' + four.bytes.length + ' bytes)');
  const held = matches(four.zip);
  const wantedNames = LINKED_FILES.map(([name]) => 'frames/' + name).sort();
  check(held.assets.map((a) => a.name).join() === wantedNames.join() && wantedNames.every((n) => four.zip.names.includes(n)), 'it holds ' + held.assets.map((a) => a.name).join(', '));
  check(
    LINKED_FILES.every(([name, bytes]) => {
      const entry = held.assets.find((a) => a.source === name);
      const inZip = four.zip.read('frames/' + name);
      return entry && inZip.equals(bytes) && entry.sha256 === sha256(bytes) && entry.bytes === bytes.length && entry.used_by.join() === 'linked.html';
    }),
    'each linked file is the exact bytes, with its own sha256 in MANIFEST.json',
  );
  check(held.unbundled.map((l) => l.reason).sort().join() === 'missing,remote' && !four.zip.names.some((n) => n.includes('remote') || n.includes('gone')), 'the remote and the missing one are listed, not bundled');
  check(four.zip.text('GUIDE.md').includes('## Linked files') && four.zip.text('GUIDE.md').includes(REMOTE), 'the guide names them');
  // A linked file that changes makes another manifest: the one on screen is refused.
  check((await keep('img/back.png', PIXEL)).ok, 'a linked file changes');
  const sealed = await fetch(WEB + '/api/projects/' + id + '/handoff/zip', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ request: { framework: 'react', selected: null, drafts: [] }, manifest_id: held.manifest_id }) });
  check(sealed.status === 409, 'the old manifest is refused (409 ' + (await sealed.json()).code + ')');
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto(base + 'design?artifact=handoff', { waitUntil: 'networkidle' });
  await until('S34 at 1024 shows the linked files', async () => (await linkedList.count()) === 1);
  await noSideways('S34 with linked files at 1024');
  await linkedList.scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(OUT, 'od-a6-linked-1024.png') });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({ path: join(OUT, 'od-a6-linked.png') });

  // 7. S25: planning drafts, two accepted, then the export.
  await page.goto(base + 'planning', { waitUntil: 'networkidle' });
  await main.getByRole('button', { name: 'Start planning' }).click();
  await until('planning writes the four drafts', async () => (await api('/od/api/projects/' + id + '/files')).files.filter((f) => ['interview.md', 'decisions.md', 'pitch.md', 'spec.md'].includes(f.name)).length === 4, 90_000);
  await idle();
  const acceptDraft = async (path, artifact) => {
    await page.goto(base + path, { waitUntil: 'networkidle' });
    await main.getByRole('button', { name: 'Accept draft' }).click();
    await until(artifact + ' is accepted', async () => (await api('/api/projects/' + id + '/planning')).accepted.some((a) => a.artifact === artifact));
  };
  await acceptDraft('planning', 'interview');
  await acceptDraft('spec', 'spec');
  await press('Export');
  await until('S25 opens with its own manifest', async () => page.url() === base + 'spec/export' && (await main.getAttribute('data-screen')) === 'S25' && /^x-[0-9a-f]{12}$/.test(await manifestChip.getAttribute('data-manifest')));
  const x = await manifestChip.getAttribute('data-manifest');
  await until('the drafts nobody accepted are left out with the reason', async () => {
    const text = await main.locator('[data-left-out]').innerText();
    return text.includes('decisions.md Draft, never accepted. Accept it first.') && text.includes('pitch.md Draft, never accepted. Accept it first.') && text.includes('DESIGN.md Not written yet.');
  });
  await fits('S25 at 1440', ['.gpd-form', '.gpd-pv']);
  await page.screenshot({ path: join(OUT, 'od-a6-export.png') });
  const e1 = await download('Export Markdown (zip)');
  const e2 = await download('Export Markdown (zip)');
  check(e1.name === 'spekin-export-' + x + '.zip' && e1.bytes.equals(e2.bytes), 'two exports are byte-identical: ' + e1.name);
  check(e1.zip.names.join() === 'MANIFEST.json,interview.md,spec.md', 'the export holds ' + e1.zip.names.join(', '));
  check(matches(e1.zip).manifest_id === x && e1.zip.text('spec.md') === (await file('spec.md')) && e1.zip.manifest().framework === 'markdown', 'the accepted Markdown, with the manifest shown');
  await acceptDraft('planning?artifact=pitch', 'pitch');
  await press('Export');
  await until('after another accept the export says so and has a new manifest', async () => (await main.locator('[data-stale]').innerText()).includes('pitch.md changed after manifest ' + x) && (await manifestChip.getAttribute('data-manifest')) !== x);
  const e3 = await download('Export Markdown (zip)');
  check(e3.zip.names.join() === 'MANIFEST.json,interview.md,pitch.md,spec.md' && matches(e3.zip).manifest_id !== x, 'the new export holds the pitch too');
  await until('and the warning goes', async () => (await main.locator('[data-stale]').count()) === 0);
  await page.setViewportSize({ width: 1024, height: 768 });
  await fits('S25 at 1024', ['.gpd-form', '.gpd-pv']);
  await page.screenshot({ path: join(OUT, 'od-a6-export-1024.png') });
  await press('Hand off');
  await until('S25 links to the hand-off, which now names the accepted specification', async () => (await main.locator('[data-inputs]').innerText()).includes('Specification: r1'));

  // 8. Money and errors.
  const usage = await api('/api/projects/' + id + '/usage');
  check(usage.used === 0 && usage.reserved === 0, 'no Spekin credits used or held');
  const bad = calls.filter(([, , status]) => status !== 200 && status !== 202 && status !== 304);
  check(calls.length > 0 && bad.length === 0, calls.length + ' browser calls to /od and /api, all 200, 202 or 304' + (bad.length ? ': ' + JSON.stringify(bad) : ''));
  check(failed.length === 0, '0 failed requests' + (failed.length ? ': ' + failed.join(' | ') : ''));
  check(pageErrors.length === 0, '0 page errors' + (pageErrors.length ? ': ' + pageErrors.join(' | ') : ''));
  check(consoleErrors.length === 0, '0 console errors' + (consoleErrors.length ? ': ' + consoleErrors.join(' | ') : ''));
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
console.log('OD-A6 live proof passed. Screenshots and the app log are in tools/e2e/out/.');