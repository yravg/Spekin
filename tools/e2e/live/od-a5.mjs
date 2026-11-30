// OD-A5 "References, style, design system": the live proof (docs/handoff/real-app.md). Starts
// `npm run app` itself on free ports with a temporary data folder and the mock claude CLI first on
// PATH, then drives the real flow in a headless browser: create a project, add two images and one
// that is too big, learn the style, accept, dismiss and edit single tokens (no revision), accept
// the whole draft (one revision), see it on the design system screen, run designs with it, reload. The images are small fictional ones made here.
// Run with: node tools/e2e/live/od-a5.mjs   (needs: npx playwright install chromium; no real agent)
import { execFileSync, spawn } from 'node:child_process';
import { createWriteStream, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { engineWatch } from './engine-watch.mjs';

const answers = engineWatch('OD-A5');
const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const { chromium } = createRequire(join(ROOT, 'package.json'))('@playwright/test');
const { PNG } = createRequire(join(ROOT, 'package.json'))('pngjs');
const OUT = join(ROOT, 'tools/e2e/out');
const MOCKS = join(ROOT, 'tools/e2e/live/mock');
const PORTS = { web: Number(process.env.OD_A5_WEB_PORT || 5215), api: Number(process.env.OD_A5_API_PORT || 9215), od: Number(process.env.OD_A5_OD_PORT || 9216) };
const WEB = 'http://127.0.0.1:' + PORTS.web;
const READY_MS = 20 * 60 * 1000; // the first run installs and builds the engine and the Rust server
const IDEA = 'Track steel tonnage against budget for every package at Meranti Yard.';
const MB = 1024 * 1024;

/** A small fictional screenshot: a bar of one colour over a page of another. */
function screenshot(bar, page) {
  const png = new PNG({ width: 160, height: 100 });
  for (let y = 0; y < png.height; y += 1) {
    for (let x = 0; x < png.width; x += 1) {
      const [r, g, b] = y < 22 ? bar : page;
      png.data.set([r, g, b, 255], (png.width * y + x) * 4);
    }
  }
  return PNG.sync.write(png);
}
const DASHBOARD = screenshot([31, 95, 191], [246, 243, 234]);
const TRACKER = screenshot([10, 125, 85], [232, 241, 251]);
const IMAGE = (name, buffer) => ({ name, mimeType: 'image/png', buffer });
// One byte over the limit, with a PNG's first bytes: only its size is wrong.
const TOO_BIG = Buffer.concat([DASHBOARD, Buffer.alloc(10 * MB + 1 - DASHBOARD.length)]);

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


for (const [name, port] of Object.entries(PORTS)) {
  if (await listening(port)) {
    console.error('FAIL  port ' + port + ' (' + name + ') is in use; stop what is on it or set OD_A5_' + name.toUpperCase() + '_PORT');
    process.exit(1);
  }
}

mkdirSync(OUT, { recursive: true });
const data = mkdtempSync(join(tmpdir(), 'spekin-od-a5-'));
const logFile = join(OUT, 'od-a5-app.log');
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
  pass('npm run app is ready after ' + Math.round((Date.now() - started) / 1000) + ' s');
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

const api = async (path) => {
  const res = await fetch(WEB + path, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(path + ' answered ' + res.status);
  return res.json();
};
/** A direct upload, past the browser's own check: what the server answers. */
const upload = async (id, name, bytes, extra = {}, base = WEB) => {
  const res = await fetch(base + '/api/projects/' + id + '/references', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, batch: 'direct', consent: true, content: bytes.toString('base64'), ...extra }),
  });
  return [res.status, (await res.json()).code];
};
/** Every prompt the mock claude received, oldest first. */
function prompts(folder) {
  const found = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (dir.endsWith('.mock') && entry.name.startsWith('prompt-')) found.push(path);
    }
  };
  walk(folder);
  return found.sort((a, b) => statSync(a).mtimeMs - statSync(b).mtimeMs).map((p) => readFileSync(p, 'utf8'));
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
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  answers.watch(context);
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  const calls = [];
  const failed = [];
  const outside = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));
  page.on('request', (r) => {
    const host = new URL(r.url()).hostname;
    // The app's own web fonts are the one thing it asks the network for.
    if (r.url().startsWith('http') && !['127.0.0.1', 'fonts.googleapis.com', 'fonts.gstatic.com'].includes(host)) outside.push(r.url());
  });
  page.on('response', (r) => {
    const path = new URL(r.url()).pathname;
    if (path.startsWith('/od/') || path.startsWith('/api/')) calls.push([r.request().method(), path, r.status()]);
  });
  // A reload drops the open event stream; the browser reports that as aborted.
  page.on('requestfailed', (r) => r.failure()?.errorText !== 'net::ERR_ABORTED' && failed.push(r.url() + ' ' + r.failure()?.errorText));
  diagnose = async () => {
    await page.screenshot({ path: join(OUT, 'od-a5-fail.png') });
    console.error('page: ' + page.url());
    console.error('chat: ' + (await page.locator('.sp-chat').innerText().catch(() => '')).slice(-1200));
    console.error('work: ' + (await page.locator('section.sp-main').innerText().catch(() => '')).slice(0, 1500));
    console.error('last calls: ' + JSON.stringify(calls.slice(-12)));
    console.error('page errors: ' + JSON.stringify(pageErrors) + ' console: ' + JSON.stringify(consoleErrors));
  };

  const work = page.locator('section.sp-main');
  const screen = (id) => page.locator('section.sp-main[data-screen="' + id + '"]');
  const tab = (name) => work.getByRole('tab', { name, exact: true });
  const token = (name) => work.locator('[data-token="' + name + '"]');
  const tokenState = (name) => token(name).getAttribute('data-state');
  const states = async () => Object.fromEntries(await work.locator('[data-token]').evaluateAll((rows) => rows.map((r) => [r.dataset.token, r.dataset.state])));
  const replies = page.locator('.sp-msgs .sp-ai[data-turn]');
  const ended = async () => (await replies.last().getAttribute('data-turn')) === 'succeeded' && (await page.locator('.sp-run').count()) === 0;
  const drawnImages = () => work.locator('.ap-live-ref img').evaluateAll((imgs) => imgs.map((i) => (i.complete ? i.naturalWidth : 0)));
  const noSideways = async (where) => {
    const [scroll, inner] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
    check(scroll <= inner + 2, where + ': no sideways scroll (' + scroll + ' <= ' + inner + ')');
  };
  const shot = (name) => page.screenshot({ path: join(OUT, 'od-a5-' + name + '.png') });

  // 1. A new project, then References on its Design stage.
  await page.goto(WEB + '/', { waitUntil: 'networkidle' });
  await page.locator('.int-sc', { hasText: 'Project control' }).click();
  const dialog = page.getByRole('dialog', { name: 'New project' });
  await dialog.locator('textarea').fill(IDEA);
  await dialog.locator('button', { hasText: 'Create project' }).click();
  await page.waitForURL(/\/p\/[^/]+\/planning$/);
  const id = page.url().split('/p/')[1].split('/')[0];
  const base = WEB + '/p/' + id + '/';
  await page.goto(base + 'design', { waitUntil: 'networkidle' });
  await tab('References').click();
  await until('S28 starts with no references', async () => (await screen('S28').innerText()).includes('No references yet.'));
  check(page.url() === base + 'design?artifact=references', 'References has its own link');
  check((await screen('S28').innerText()).includes('10 MB each · 30 per batch'), 'it says the limits');
  await shot('s28-empty');

  // 2. Two images and one that is too big, through the file picker.
  const chooser = page.waitForEvent('filechooser');
  await work.getByRole('button', { name: 'Choose files' }).click();
  await (await chooser).setFiles([IMAGE('meranti-dashboard.png', DASHBOARD), IMAGE('meranti-tracker.png', TRACKER), IMAGE('meranti-scan.png', TOO_BIG)]);
  await until('two images are added', async () => (await work.locator('[data-upload="added"]').count()) === 2);
  check((await work.locator('[data-upload="refused"]').innerText()).includes('meranti-scan.png is 10.1 MB; the limit is 10 MB per image.'), 'the too-big file is refused with the reason');
  check((await work.getByRole('alert').innerText()).includes('meranti-scan.png'), 'and named in the refusal band');
  await until('both references are drawn from the real files', async () => JSON.stringify(await drawnImages()) === '[160,160]');
  const listed = await api('/api/projects/' + id + '/references');
  check(listed.references.map((r) => r.path).join() === 'references/meranti-dashboard.png,references/meranti-tracker.png', 'the server lists the two: ' + listed.references.map((r) => r.path).join(', '));
  check(listed.max_bytes === 10 * MB && listed.max_per_batch === 30, 'with the limits of docs/DECISIONS.md');
  const stored = Buffer.from(await (await fetch(WEB + '/od/api/projects/' + id + '/raw/references/meranti-dashboard.png')).arrayBuffer());
  check(stored.equals(DASHBOARD), 'the engine holds the exact bytes (' + stored.length + ')');
  const engineFiles = async () => (await api('/od/api/projects/' + id + '/files')).files.map((f) => f.name).filter((n) => n.startsWith('references/')).sort();
  check((await engineFiles()).length === 2, 'and nothing else under references/');
  await shot('s28-added');

  // 3. The server checks on its own: size, type by the bytes, consent.
  check(String(await upload(id, 'scan.png', TOO_BIG)) === '413,file_too_large', 'server: over 10 MB is 413 file_too_large');
  // A body past the server's byte cap, to the server and through the app's proxy (OD-A8: the proxy
  // answered 500 while the server refused before the body had arrived).
  const huge = await upload(id, 'huge.png', Buffer.alloc(12 * MB), {}, 'http://127.0.0.1:' + PORTS.api);
  check(String(huge) === '413,payload_too_large', 'server: a body past the cap is 413 payload_too_large');
  for (const size of [12, 30]) {
    const proxied = await upload(id, 'huge.png', Buffer.alloc(size * MB));
    check(String(proxied) === '413,payload_too_large', 'through the proxy: a ' + size + ' MB image is 413 payload_too_large (' + proxied + ')');
  }
  check(String(await upload(id, 'page.png', Buffer.from('<html><script>1</script></html>'))) === '422,not_an_image', 'server: text named .png is 422 not_an_image');
  check(String(await upload(id, 'a.png', TRACKER, { consent: false })) === '400,consent_required', 'server: without consent 400');
  check(String(await upload('no-such-project', 'a.png', TRACKER)) === '404,project_not_found', 'server: unknown project 404');
  check((await upload(id, 'again.png', TRACKER))[0] === 200 && (await engineFiles()).length === 2, 'server: the same bytes again add nothing');

  // 4. Learn style: a run writes DESIGN.md; every token is Inferred; nothing is accepted.
  await work.getByRole('button', { name: 'Learn style from 2 references' }).click();
  await until('S30 opens and the chat shows what was asked', async () => (await screen('S30').count()) === 1 && (await page.locator('.sp-ub').first().innerText()) === 'Learn style from 2 references');
  await until('the run ended', async () => (await replies.last().innerText()).includes('Wrote DESIGN.md as a draft from 2 references') && (await ended()));
  check((await replies.last().innerText()).includes('Read meranti-tracker.png'), 'the agent read the references');
  await until('S30 shows the five tokens as Inferred', async () => JSON.stringify(await states()) === JSON.stringify({ 'color.primary': 'inferred', 'color.surface': 'inferred', 'font.body': 'inferred', 'radius.md': 'inferred', 'space.md': 'inferred' }) || JSON.stringify(await states()));
  check((await token('color.primary').innerText()).includes('#1f5fbf') && (await token('color.trap').count()) === 0, 'with their real values; a url() value is no token');
  const learned = prompts(data).at(-1);
  check(learned.includes('[spekin:style:learn]') && learned.includes('references/meranti-dashboard.png') && !learned.includes('Active design system'), 'the style run was told the references');
  const before = await api('/api/projects/' + id + '/design-system');
  check(before.accepted === null, 'the model accepted nothing');
  await shot('s30-inferred');
  await work.getByRole('button', { name: 'DESIGN.md', exact: true }).click();
  await until('the DESIGN.md text shows its markup as words', async () => (await work.innerText()).includes('<img src="x" onerror='));
  check((await work.locator('.ap-live-doc img').count()) === 0 && (await page.evaluate(() => window.__spekinPwned)) === undefined, 'and runs nothing');
  await shot('s30-markdown');
  await work.getByRole('button', { name: 'Tokens', exact: true }).click();

  // 5. One token at a time stays in the draft (D-S30-1): accept, dismiss and edit make no revision.
  const design = () => api('/api/projects/' + id + '/design-system');
  const revisions = async () => (await design()).accepted?.n ?? 0;
  const decided = async () => (await api('/api/projects/' + id + '/audit')).entries.filter((e) => e.target_id === 'design').map((e) => e.action + ': ' + e.reason);
  const choose = (label) => work.getByRole('button', { name: label, exact: true }).click();
  const value = (name) => token(name).locator('code').innerText();
  const send = async (words) => {
    const turns = await replies.count();
    await page.getByRole('textbox', { name: 'Message composer' }).fill(words);
    await page.getByRole('button', { name: 'Send' }).click();
    await until('the run ended: ' + words, async () => (await replies.count()) === turns + 1 && (await ended()));
  };
  const whole = () => work.getByRole('button', { name: 'Accept whole draft' });
  check((await screen('S30').innerText()).includes('Accepting adds a token to the draft only: no revision, and nothing is in the spec until you accept the whole draft.'), 'S30 states the board rule');
  await choose('Accept color.primary to draft');
  await until('color.primary is accepted in the draft, the rest stay Inferred', async () => (await tokenState('color.primary')) === 'accepted' && (await tokenState('font.body')) === 'inferred' && (await token('color.primary').innerText()).includes('in the draft'));
  check((await revisions()) === 0 && (await design()).accepted === null && (await decided()).length === 0, 'accepting one token made no revision');
  await choose('Dismiss radius.md');
  await until('radius.md leaves the draft', async () => (await token('radius.md').count()) === 0);
  check((await revisions()) === 0 && (await decided()).join() === 'reject: dismissed token radius.md in the style draft', 'rejecting it made no revision and one audit entry');
  await send('Set space.md to 16px');
  await until('the edit is in the draft; the choices before it hold', async () => (await value('space.md')) === '16px' && (await tokenState('space.md')) === 'inferred' && (await tokenState('color.primary')) === 'accepted' && (await token('radius.md').count()) === 0);
  check((await revisions()) === 0, 'editing one token made no revision');
  await work.getByRole('button', { name: 'DESIGN.md', exact: true }).click();
  const rowOf = (name) => work.locator('.ap-live-doc tr', { hasText: name });
  await until('the DESIGN.md tab marks the same choices in its token table', async () => (await rowOf('color.primary').innerText()).includes('Accepted') && (await rowOf('space.md').innerText()).includes('Inferred') && (await rowOf('radius.md').count()) === 0);
  await shot('s30-draft-choices-markdown');
  await work.getByRole('button', { name: 'Tokens', exact: true }).click();
  await shot('s30-draft-choices');
  await tab('Design system').click();
  await until('S14 shows a draft, not accepted', async () => (await screen('S14').locator('[data-design="draft"]').innerText()).includes('Draft — not accepted'));
  await page.goto(base + 'design?artifact=style', { waitUntil: 'networkidle' });
  await until('a reload keeps the choices', async () => (await tokenState('color.primary')) === 'accepted' && (await token('radius.md').count()) === 0);
  const old = await fetch(WEB + '/api/projects/' + id + '/design-system/accept', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ base: 0, draft: 'x', token: 'font.body' }) });
  check(old.status === 422 && (await revisions()) === 0, 'server: an accept naming one token is refused (' + old.status + ')');

  // 6. Accept whole draft makes exactly one revision, with the draft as it is then.
  await whole().click();
  await until('the whole draft is accepted as r1', async () => Object.values(await states()).every((s) => s === 'accepted') && (await screen('S30').innerText()).includes('Accepted r1'));
  const draftNow = async () => (await fetch(WEB + '/od/api/projects/' + id + '/raw/DESIGN.md')).text();
  const r1 = (await design()).accepted;
  check(r1.n === 1 && r1.content === (await draftNow()).replace(/\| radius\.md \|.*\n/, ''), 'r1 is the draft as it was then, without the dismissed token');
  check(r1.tokens.map((t) => t.name + '=' + t.value).join() === 'color.primary=#1f5fbf,color.surface=#f6f3ea,font.body=Inter, sans-serif,space.md=16px', 'with the Inferred tokens and the edit');
  check((await decided()).join('|') === 'reject: dismissed token radius.md in the style draft|accept: accepted DESIGN.md as r1' && (await whole().count()) === 0, 'exactly one revision and one audit entry for it');
  await shot('s30-accepted');

  // 7. A later draft changes nothing that is read until the whole draft is accepted again.
  await send('Set color.primary to #0a7d55');
  await until('two tokens now conflict with r1', async () => (await tokenState('color.primary')) === 'conflict' && (await tokenState('space.md')) === 'conflict' && (await token('radius.md').count()) === 0);
  check((await screen('S30').innerText()).includes('Draft changed since r1') && (await whole().count()) === 0, 'open conflicts show as a change, with nothing to accept yet');
  await until('both choices of a conflict can be pressed', async () => (await work.getByRole('button', { name: 'Keep confirmed color.primary' }).isEnabled()) && (await work.getByRole('button', { name: 'Propose the inferred one for color.primary' }).isEnabled()));
  await sleep(400); // the buttons fade in from disabled
  await shot('s30-conflict');
  await choose('Propose the inferred one for color.primary');
  await until('the inferred colour is proposed in the draft', async () => (await token('color.primary').innerText()).includes('in the draft · replaces #1f5fbf'));
  await choose('Keep confirmed space.md');
  await until('the confirmed gap is kept', async () => (await value('space.md')) === '16px' && (await token('space.md').innerText()).includes('confirmed r1 kept'));
  check((await revisions()) === 1 && (await decided()).filter((d) => d.startsWith('accept')).length === 1 && (await decided()).filter((d) => d.startsWith('reject')).length === 2, 'both choices made no revision');
  await tab('Design system').click();
  await until('S14 still shows r1 and says the draft differs', async () => (await screen('S14').innerText()).includes('The draft differs from r1.'));
  check((await screen('S14').locator('[data-token="color.primary"] code').innerText()) === '#1f5fbf' && (await screen('S14').locator('[data-token]').count()) === 4, 'S14 reads the revision, not the draft');
  const exported = async (path, body) => {
    const res = await fetch(WEB + '/api/projects/' + id + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return (await res.json()).manifest.artifacts.find((a) => a.artifact_id === 'design')?.revision_n;
  };
  check((await exported('/export', { drafts: ['DESIGN.md'] })) === 1 && (await exported('/handoff', { framework: 'react', selected: null, drafts: ['DESIGN.md'] })) === 1, 'the export and the hand-off take r1');
  await tab('Design frames').click();
  await until('the frames tab is open', async () => (await work.innerText()).includes('No frames yet.') && page.url() === base + 'design');
  await send('Draw the package overview [mock:v2]');
  await until('the design run draws a frame', async () => (await page.locator('[data-frame="index.html"]').count()) === 1);
  const old1 = prompts(data).at(-1);
  check(old1.includes('## Active design system — accepted DESIGN.md r1') && old1.includes('| color.primary | #1f5fbf |') && old1.includes('| space.md | 16px |') && !old1.includes('| color.primary | #0a7d55 |') && !old1.includes('| radius.md | 8px |'), 'the design run was told r1, not the draft');

  // 8. The next whole accept is the next revision, and the next design run reads it.
  await page.goto(base + 'design?artifact=style', { waitUntil: 'networkidle' });
  await whole().click();
  await until('the whole draft is accepted as r2', async () => (await screen('S30').innerText()).includes('Accepted r2'));
  const r2 = (await design()).accepted;
  check(r2.n === 2 && r2.content.includes('| color.primary | #0a7d55 |') && r2.content.includes('| space.md | 16px |') && !r2.content.includes('radius.md'), 'r2 takes the proposed colour and keeps the confirmed gap');
  check((await decided()).filter((d) => d.startsWith('accept')).join('|') === 'accept: accepted DESIGN.md as r1|accept: accepted DESIGN.md as r2', 'two revisions, two audit entries');
  await tab('Design system').click();
  await until('S14 shows DESIGN.md r2', async () => (await screen('S14').locator('[data-design="accepted"]').innerText()).includes('Accepted r2'));
  check(page.url() === base + 'design/system' && (await screen('S14').innerText()).includes('Design runs follow r2.'), 'it says design runs follow it');
  check((await screen('S14').locator('[data-token]').count()) === 4 && (await screen('S14').locator('table td', { hasText: 'Inter, sans-serif' }).count()) === 1, 'with its tokens and text');
  await shot('s14');
  await tab('Design frames').click();
  await until('the frames tab is open again', async () => page.url() === base + 'design' && (await page.locator('[data-frame="index.html"]').count()) === 1);
  const asked = 'Draw it again [mock:v2]';
  await send(asked);
  const told = prompts(data).at(-1);
  check(told.includes(asked) && told.includes('## Active design system — accepted DESIGN.md r2') && told.includes('| color.primary | #0a7d55 |') && told.includes('| space.md | 16px |'), 'the run prompt holds the accepted DESIGN.md r2');
  check((await page.locator('.sp-ub').last().innerText()) === asked, 'the chat shows the typed words only');
  check((await page.locator('.sp-ub').first().innerText()) === 'Learn style from 2 references', 'and the style run by what was asked, not its prompt');
  await shot('frames');

  // A reload keeps everything.
  await page.reload({ waitUntil: 'networkidle' });
  await until('after a reload the frame is there and the message is as typed', async () => (await page.locator('[data-frame="index.html"]').count()) === 1 && (await page.locator('.sp-ub').last().innerText()) === asked);
  await tab('References').click();
  await until('the two references are still listed and drawn', async () => JSON.stringify(await drawnImages()) === '[160,160]');
  await page.goto(base + 'design?artifact=style', { waitUntil: 'networkidle' });
  await until('the style is still accepted r2', async () => (await screen('S30').innerText()).includes('Accepted r2') && Object.values(await states()).length === 4);
  await page.goto(base + 'design/system', { waitUntil: 'networkidle' });
  await until('S14 still shows r2', async () => (await screen('S14').locator('[data-design="accepted"]').innerText()).includes('Accepted r2'));
  check((await api('/od/api/runs?projectId=' + id)).runs.length >= 5 && (await page.locator('.sp-ub').count()) === 5, 'the reloads sent nothing again');

  // 9. At 1024 nothing runs past the edge.
  await page.setViewportSize({ width: 1024, height: 768 });
  await noSideways('S14 at 1024');
  await shot('s14-1024');
  for (const [screenId, path] of [['S28', 'design?artifact=references'], ['S30', 'design?artifact=style']]) {
    await page.goto(base + path, { waitUntil: 'networkidle' });
    await screen(screenId).waitFor();
    await sleep(500);
    await noSideways(screenId + ' at 1024');
    await shot(screenId.toLowerCase() + '-1024');
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  // OD-A8: how long each is kept, and a person's removal. Cancel is the default.
  await page.goto(base + 'design?artifact=references', { waitUntil: 'networkidle' });
  const card = (name) => screen('S28').locator('[data-ref="references/' + name + '"]');
  const question = page.getByRole('alertdialog');
  await until('each reference says how many days it is kept', async () => (await card('meranti-tracker.png').innerText()).includes('30 days left') && (await card('meranti-dashboard.png').innerText()).includes('30 days left'));
  check((await screen('S28').innerText()).includes('kept 30 days'), 'and the rule says 30 days');
  await shot('s28-days');
  const askToRemove = () => card('meranti-tracker.png').getByRole('button', { name: 'Remove meranti-tracker.png' }).click();
  await askToRemove();
  await question.waitFor();
  check((await page.evaluate(() => document.activeElement?.textContent)) === 'Cancel', 'Remove asks first, with Cancel focused');
  const asking = await question.boundingBox();
  check(asking.x >= 0 && asking.y >= 0 && asking.x + asking.width <= 1440 && asking.y + asking.height <= 900, 'the question is inside the window: ' + JSON.stringify(asking));
  await shot('s28-remove');
  await page.keyboard.press('Enter');
  await until('Enter takes the default: the question closes', async () => (await question.count()) === 0);
  await askToRemove();
  await page.keyboard.press('Escape');
  await until('Escape closes it too', async () => (await question.count()) === 0);
  check((await engineFiles()).length === 2 && (await api('/api/projects/' + id + '/references')).references.length === 2, 'and nothing was removed');
  await page.setViewportSize({ width: 1024, height: 768 });
  await askToRemove();
  await noSideways('the question at 1024');
  await shot('s28-remove-1024');
  await question.getByRole('button', { name: 'Remove reference' }).click();
  await until('the confirmed removal takes the card away', async () => (await card('meranti-tracker.png').count()) === 0 && (await card('meranti-dashboard.png').count()) === 1);
  check((await engineFiles()).join() === 'references/meranti-dashboard.png', 'the engine deleted the file');
  check((await api('/api/projects/' + id + '/references')).references.map((r) => r.path).join() === 'references/meranti-dashboard.png', 'and the server lists the other one only');
  await page.reload({ waitUntil: 'networkidle' });
  await until('after a reload it stays removed', async () => (await card('meranti-dashboard.png').count()) === 1 && (await screen('S28').locator('[data-ref]').count()) === 1);
  await page.setViewportSize({ width: 1440, height: 900 });

  // Expiry on a list: the record is aged on disk, as 31 days would.
  const record = join(data, 'projects', id, 'references.json');
  const age = (days) => {
    const kept = JSON.parse(readFileSync(record, 'utf8'));
    writeFileSync(record, JSON.stringify(kept.map((r) => ({ ...r, added_at: r.added_at - days * 86400 }))));
  };
  age(29);
  await page.reload({ waitUntil: 'networkidle' });
  await until('29 days later it has 1 day left', async () => (await card('meranti-dashboard.png').innerText()).includes('1 day left'));
  age(2);
  await page.reload({ waitUntil: 'networkidle' });
  await until('after 30 days the list removes it', async () => (await screen('S28').innerText()).includes('No references yet.'));
  check((await engineFiles()).length === 0 && JSON.parse(readFileSync(record, 'utf8')).length === 0, 'its file and its record are gone');

  check((await api('/api/projects/' + id + '/runs/active')).length === 0, 'the ledger holds nothing open');
  check((await api('/api/projects/' + id + '/usage')).used === 0, 'local runs cost no Spekin credits');

  // 10. Nothing went wrong underneath.
  // 304: the browser asked again for an image it already had.
  const bad = calls.filter(([, path, status]) => status !== 200 && status !== 202 && !(status === 304 && path.includes('/raw/references/')));
  check(calls.length > 0 && bad.length === 0, calls.length + ' browser calls to /od and /api, all answered 200 or 202 (a cached image 304)' + (bad.length ? ': ' + JSON.stringify(bad) : ''));
  check(outside.length === 0, 'the text of DESIGN.md made no request outside this computer' + (outside.length ? ': ' + outside.join(' ') : ''));
  check(failed.length === 0, '0 failed requests' + (failed.length ? ': ' + failed.join(' | ') : ''));
  check(pageErrors.length === 0, '0 page errors' + (pageErrors.length ? ': ' + pageErrors.join(' | ') : ''));
  check(consoleErrors.length === 0, '0 console errors' + (consoleErrors.length ? ': ' + consoleErrors.join(' | ') : ''));

  // 11. A refusal for size reaches the screen with the server's words. The browser refuses such a
  // file itself, so its limit is raised here; a browser logs the 413 as a console error.
  await page.route('**/api/projects/' + id + '/references', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const answer = await route.fetch();
    await route.fulfill({ response: answer, json: { ...(await answer.json()), max_bytes: 40 * MB } });
  });
  await page.goto(base + 'design?artifact=references', { waitUntil: 'networkidle' });
  await until('the raised limit is read', async () => (await screen('S28').innerText()).includes('40 MB each'));
  const big = page.waitForEvent('filechooser');
  await screen('S28').getByRole('button', { name: 'Choose files' }).click();
  await (await big).setFiles([IMAGE('meranti-huge.png', Buffer.concat([DASHBOARD, Buffer.alloc(14 * MB)]))]);
  const refusedRow = screen('S28').locator('[data-upload="refused"]');
  await until('the screen shows why the server refused it', async () => (await refusedRow.count()) === 1 && (await refusedRow.innerText()).includes('an image can be at most 10 MB'));
  check(calls.at(-1)[0] === 'POST' && calls.at(-1)[2] === 413, 'the proxy passed the 413 on: ' + calls.at(-1).join(' '));
  await shot('s28-too-big');
  await page.unroute('**/api/projects/' + id + '/references');

  // 12. Expired references go when the app starts, before anyone lists them.
  check((await upload(id, 'late.png', TRACKER))[0] === 200 && (await engineFiles()).length === 1, 'one more reference is added');
  await stopApp();
  age(31);
  await startApp();
  await until('the start removes it from the record', async () => JSON.parse(readFileSync(record, 'utf8')).length === 0);
  check((await engineFiles()).length === 0 && output.includes('removed 1 expired reference images'), 'and from the project folder');
  check(pageErrors.length === 0, 'still 0 page errors');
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
console.log('OD-A5 live proof passed. Screenshots and the app log are in tools/e2e/out/.');