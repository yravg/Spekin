// OD-A3 "Chat and generation": the live proof (docs/handoff/real-app.md). Starts `npm run app` itself
// on free ports with a temporary data folder and the mock claude CLI first on PATH, then drives the
// real flow in a headless browser: an idea typed on Home starts a design run, the reply streams, the
// page it writes shows as a sandboxed frame, a reload keeps both, a second message changes the frame,
// Stop cancels a third run, and the Rust ledger records every run's tokens at no Spekin credits
// (OD-A3b). A Markdown reply is drawn and its HTML never runs; a run stopped or failed after it
// wrote the page leaves the frame at the new revision.
// Run with: node tools/e2e/live/od-a3.mjs   (needs: npx playwright install chromium; no real agent)
import { execFileSync, spawn } from 'node:child_process';
import { createWriteStream, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { engineWatch } from './engine-watch.mjs';

const answers = engineWatch('OD-A3');
const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const { chromium } = createRequire(join(ROOT, 'package.json'))('@playwright/test');
const OUT = join(ROOT, 'tools/e2e/out');
const MOCKS = join(ROOT, 'tools/e2e/live/mock');
const PORTS = { web: Number(process.env.OD_A3_WEB_PORT || 5199), api: Number(process.env.OD_A3_API_PORT || 9199), od: Number(process.env.OD_A3_OD_PORT || 9200) };
const WEB = 'http://127.0.0.1:' + PORTS.web;
const READY_MS = 20 * 60 * 1000; // the first run installs and builds the engine and the Rust server
const FIRST = 'Track steel tonnage against budget for every package, weekly.';
const IDEA = 'A one-screen budget tracker for the weekly cost review.';
const SECOND = 'Make the background blue and update the spent figure. [mock:v2]';
const SLOW = 'Rework the whole page slowly. [mock:slow]';
const BROKEN = 'Add a chart. [mock:fail]';
const NOTES = 'Say what changed. [mock:md]';
const STOP_WRITE = 'Rework the page, I may stop you. [mock:stopwrite]';
const FAIL_WRITE = 'Rework it once more. [mock:failwrite]';
const AGENT_PLAN = "local CLI, billed by your agent's plan";
const SAMPLE = /Meranti|Kenari|Bakau|Variance|\bRina\b|Inc\. 2|r14\b|Saved 12:|1 designing/;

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
    console.error('FAIL  port ' + port + ' (' + name + ') is in use; stop what is on it or set OD_A3_' + name.toUpperCase() + '_PORT');
    process.exit(1);
  }
}

mkdirSync(OUT, { recursive: true });
const data = mkdtempSync(join(tmpdir(), 'spekin-od-a3-'));
const logFile = join(OUT, 'od-a3-app.log');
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
  await answers.watch(context);
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  const calls = [];
  const failed = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));
  page.on('response', (r) => {
    const path = new URL(r.url()).pathname;
    if (path.startsWith('/od/') || path.startsWith('/api/')) calls.push([r.request().method(), path, r.status()]);
  });
  // A reload drops the open event stream; the browser reports that as aborted.
  page.on('requestfailed', (r) => r.failure()?.errorText !== 'net::ERR_ABORTED' && failed.push(r.url() + ' ' + r.failure()?.errorText));
  diagnose = async () => {
    await page.screenshot({ path: join(OUT, 'od-a3-fail.png') });
    console.error('page: ' + page.url());
    console.error('chat: ' + (await page.locator('.sp-chat').innerText().catch(() => '')).slice(-1200));
    console.error('last calls: ' + JSON.stringify(calls.slice(-12)));
    console.error('page errors: ' + JSON.stringify(pageErrors) + ' console: ' + JSON.stringify(consoleErrors));
  };

  const replies = page.locator('.sp-msgs .sp-ai[data-turn]');
  const frame = page.locator('.can-fr[data-frame="index.html"]');
  const inFrame = page.frameLocator('.can-fr[data-frame="index.html"] iframe');
  // The meter is a flex row, so its parts come back on separate lines.
  const meter = async () => (await page.locator('.sp-meter').innerText()).replace(/\s+/g, ' ');
  const send = async (text) => {
    await page.getByRole('textbox', { name: 'Message composer' }).fill(text);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
  };
  const usageOf = (id) => api('/api/projects/' + id + '/usage');
  const versions = async (id) => (await api('/od/api/projects/' + id + '/files/index.html/versions?bootstrap=0')).versions;
  const tokensShown = async (tokens) => {
    const said = await meter();
    return said.includes('0 of 5,000 cr') && said.includes(tokens + " tokens, billed by your agent's plan");
  };
  const noSideways = async (where) => {
    const [scroll, inner] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
    check(scroll <= inner + 2, where + ': no sideways scroll (' + scroll + ' <= ' + inner + ')');
  };

  // 1. A first project through the dialog: it only creates, no run.
  await page.goto(WEB + '/spekin', { waitUntil: 'networkidle' });
  await page.locator('.int-sc.lead').click();
  const dialog = page.getByRole('dialog', { name: 'New project' });
  await dialog.locator('textarea').fill(FIRST);
  await dialog.locator('button', { hasText: 'Create project' }).click();
  await page.waitForURL(/\/p\/[^/]+\/planning$/);
  const first = page.url().split('/p/')[1].split('/')[0];
  check((await api('/od/api/runs?projectId=' + first)).runs.length === 0, 'the New project dialog creates without starting a run');

  // 2. An idea typed on Home creates the project and streams a design run.
  await page.goto(WEB + '/spekin', { waitUntil: 'networkidle' });
  await page.locator('.int-comp textarea').fill(IDEA);
  await page.getByRole('button', { name: 'Start' }).click();
  await page.waitForURL(/\/p\/[^/]+\/design$/);
  const id = page.url().split('/p/')[1].split('/')[0];
  await until('the idea is the first message', async () => (await page.locator('.sp-ub').first().innerText()) === IDEA);
  await until('the reply streamed into the chat', async () => (await replies.last().innerText()).includes('Drew the budget tracker as index.html'));
  await until('the run ended', async () => (await replies.last().getAttribute('data-turn')) === 'succeeded' && (await page.locator('.sp-run').count()) === 0);
  await until('one frame preview is on the canvas, showing version 1', async () => (await frame.count()) === 1 && (await inFrame.locator('#title').innerText()) === 'Budget tracker v1');
  const iframe = frame.locator('iframe');
  check((await iframe.getAttribute('sandbox')) === 'allow-scripts', 'the frame is sandboxed with allow-scripts only');
  check((await inFrame.locator('body').getAttribute('data-script')) === 'ran', "the page's own script ran inside the frame");
  const inside = await inFrame.locator('body').evaluate(() => ({ origin: window.origin, reach: (() => { try { return Boolean(window.parent.document); } catch { return false; } })() }));
  check(inside.origin === 'null' && inside.reach === false, 'the frame has no origin and cannot read the app: ' + JSON.stringify(inside));
  check((await frame.locator('.can-fh .dt').innerText()) === 'Draft' && (await frame.locator('.can-fh .r').innerText()) === 'r1', 'the frame is a draft at r1');
  check((await replies.last().innerText()).includes('Write index.html'), 'the chat names the step: Write index.html');
  // The mock reports 24 input and 2,400 output tokens. The agent's plan bills them: 0 credits.
  await until('the top-bar meter shows 0 credits and the tokens, billed by the agent', () => tokensShown('2,424'));
  check((await api('/api/projects/' + id + '/runs/active')).length === 0, 'the ledger holds nothing open');
  const ledger = await usageOf(id);
  check(ledger.used === 0 && ledger.reserved === 0 && ledger.committed === 0, 'the settled run cost 0 credits: used ' + ledger.used + ', committed ' + ledger.committed);
  check(ledger.outside?.runs === 1 && ledger.outside.input_tokens === 24 && ledger.outside.output_tokens === 2400, 'and recorded its tokens: ' + JSON.stringify(ledger.outside));
  const audit = JSON.stringify(await api('/api/projects/' + id + '/audit'));
  check(audit.includes('no Spekin credits are held') && !audit.includes('reserved ') && audit.includes('at 0 cr (' + AGENT_PLAN + '; 24 input + 2400 output tokens)'), 'the audit shows no hold, then the run settled at 0 cr with its tokens and source');
  check((await page.locator('.sp-est').innerText()) === 'no Spekin credits', 'the composer says no Spekin credits');
  await noSideways('meter');
  const box = await frame.boundingBox();
  const chat = await page.locator('aside.sp-chat').boundingBox();
  check(box.x >= chat.x + chat.width && box.x + box.width <= 1440 && box.width >= 300, 'the frame sits right of the chat: x ' + Math.round(box.x) + ', width ' + Math.round(box.width));
  await noSideways('canvas');
  check(!SAMPLE.test(await page.locator('body').innerText()), 'no sample data on the screen');
  await page.screenshot({ path: join(OUT, 'od-a3-canvas.png') });

  // 3. Preview and Document views.
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  const preview = page.locator('.ap-live-preview iframe');
  check((await preview.getAttribute('sandbox')) === 'allow-scripts', 'the Preview frame is sandboxed');
  await until('Preview shows the page', async () => (await page.frameLocator('.ap-live-preview iframe').locator('#title').innerText()) === 'Budget tracker v1');
  const big = await preview.boundingBox();
  check(big.width > 900 && big.height > 600, 'Preview fills the work area: ' + Math.round(big.width) + ' x ' + Math.round(big.height));
  await page.screenshot({ path: join(OUT, 'od-a3-preview.png') });
  await page.getByRole('button', { name: 'Document', exact: true }).click();
  await until('Document shows the source', async () => (await page.locator('.ap-live-source').innerText()).includes('<h1 id="title">Budget tracker v1</h1>'));
  await noSideways('document');
  await page.screenshot({ path: join(OUT, 'od-a3-document.png') });
  await page.getByRole('button', { name: 'Canvas', exact: true }).click();

  // 4. Reload keeps the conversation and the frame, and does not send again.
  await page.reload({ waitUntil: 'networkidle' });
  await until('after a reload the conversation is there', async () => (await page.locator('.sp-ub').allInnerTexts()).join('|') === IDEA && (await replies.last().innerText()).includes('Drew the budget tracker'));
  await until('after a reload the frame is there', async () => (await inFrame.locator('#title').innerText()) === 'Budget tracker v1');
  check((await api('/od/api/runs?projectId=' + id)).runs.length === 1, 'the reload did not send the idea again');

  // 5. A second message changes the frame.
  await send(SECOND);
  await until('the second reply streamed', async () => (await replies.last().innerText()).includes('Changed the budget tracker'));
  await until('the frame shows the new version', async () => (await inFrame.locator('#title').innerText()) === 'Budget tracker v2');
  await until('the frame is at r2, still a draft', async () => (await frame.locator('.can-fh .r').innerText()) === 'r2' && (await frame.locator('.can-fh .dt').innerText()) === 'Draft');
  await until('the meter adds the tokens of the second run, still at 0 credits', () => tokensShown('4,848'));
  await page.screenshot({ path: join(OUT, 'od-a3-second.png') });

  // 5b. A Markdown reply is drawn; its HTML stays words and nothing in it runs.
  await send(NOTES);
  const last = replies.last();
  await until('the Markdown reply arrived', async () => (await last.getAttribute('data-turn')) === 'succeeded' && (await last.innerText()).includes('a trap'));
  check((await last.locator('h4').innerText()) === 'What changed', 'its heading is a heading');
  check((await last.locator('p strong').innerText()) === 'spent figure' && (await last.locator('em').filter({ hasText: 'only' }).count()) === 1, '**bold** is <strong>, *italic* is <em>');
  check((await last.locator('ul > li').count()) === 2 && (await last.locator('ul > li code').innerText()) === 'code', 'the list is two <li>, with inline code');
  // OD-A8: a GitHub table is a table; its cells are words like the rest.
  const cells = await last.locator('table tr').evaluateAll((rows) => rows.map((row) => [...row.children].map((cell) => cell.textContent)));
  check(JSON.stringify(cells.slice(0, 2)) === JSON.stringify([['Package', 'Over by', 'Note'], ['Piping', '4.2 %', 'spent | budget']]) && cells.length === 3 && cells[2][2].startsWith('<img src="x"'), 'the table is a table: ' + JSON.stringify(cells));
  check((await last.locator('td strong').innerText()) === 'Piping' && (await last.locator('td').nth(1).evaluate((td) => getComputedStyle(td).textAlign)) === 'right', 'with its marks and alignment');
  // A table wider than the chat scrolls in its own box, which stays inside the reply.
  const table = await last.locator('table').evaluate((t) => ({ box: Math.round(t.parentElement.getBoundingClientRect().right), reply: Math.round(t.closest('.ap-md').getBoundingClientRect().right), scrolls: getComputedStyle(t.parentElement).overflowX }));
  check(table.scrolls === 'auto' && table.box <= table.reply + 1, 'and its box stays inside the reply: ' + JSON.stringify(table));
  const links = last.locator('a');
  check((await links.count()) === 1 && (await links.getAttribute('href')) === 'https://example.com/notes' && (await links.getAttribute('target')) === '_blank' && /\bnoopener\b/.test(await links.getAttribute('rel')), 'the one link opens in a new tab with rel=noopener; the javascript: one is words');
  check((await last.innerText()).includes("<script>window.__spekinPwned = 'script'</script>"), 'the <script> is shown as words');
  check((await page.locator('.sp-chat script, .sp-chat img, .sp-chat iframe').count()) === 0, 'no script, image or frame was made in the chat');
  check((await page.evaluate(() => window.__spekinPwned)) === undefined, 'the script in the reply did not run');
  await noSideways('markdown');
  await page.screenshot({ path: join(OUT, 'od-a3-markdown.png') });
  // One model turn and no tool call: 12 input tokens.
  await until('the meter adds its tokens', () => tokensShown('7,260'));

  // 6. Stop cancels a third run.
  await send(SLOW);
  await until('the run state shows with Stop', async () => (await page.locator('.sp-run').innerText()).includes('is working') && (await replies.last().innerText()).includes('Still working'));
  await page.screenshot({ path: join(OUT, 'od-a3-running.png') });
  await page.getByRole('button', { name: 'Stop run' }).click();
  await until('Stop ends the run', async () => (await page.locator('.sp-run').count()) === 0 && (await replies.last().getAttribute('data-turn')) === 'canceled', 30_000);
  check((await replies.last().innerText()).includes('Stopped'), 'the chat says it stopped');
  await until('the engine records the run as canceled', async () => (await api('/od/api/runs?projectId=' + id)).runs.some((r) => r.status === 'canceled'));
  await until('the stopped run settled', async () => (await api('/api/projects/' + id + '/runs/active')).length === 0);
  await until('with no credits and no new tokens', () => tokensShown('7,260'));
  check(JSON.stringify(await api('/api/projects/' + id + '/audit')).includes('at 0 cr (' + AGENT_PLAN + '; the agent reported no token usage)'), 'the ledger notes that no usage was reported');
  check((await versions(id)).length === 2 && (await frame.locator('.can-fh .r').innerText()) === 'r2', 'a stopped run that wrote nothing adds no revision');

  // 6b. Stop after the page was written: the frame gets the revision of what is on disk.
  await send(STOP_WRITE);
  await until('the page is rewritten while the run goes on', async () => (await page.locator('.sp-run').innerText()).includes('is working') && (await inFrame.locator('#title').innerText()) === 'Budget tracker v3');
  await page.getByRole('button', { name: 'Stop run' }).click();
  await until('Stop ends that run', async () => (await page.locator('.sp-run').count()) === 0 && (await replies.last().getAttribute('data-turn')) === 'canceled', 30_000);
  await until('the stopped run leaves the frame at r3, showing v3', async () => (await frame.locator('.can-fh .r').innerText()) === 'r3' && (await inFrame.locator('#title').innerText()) === 'Budget tracker v3');
  const kept = await versions(id);
  const current = kept.find((v) => v.current);
  const body = await api('/od/api/projects/' + id + '/files/index.html/versions/' + current.id);
  check(kept.length === 3 && current.version === 3 && body.content.includes('Budget tracker v3'), 'the engine keeps r3 as current, with the text on disk');
  await page.screenshot({ path: join(OUT, 'od-a3-stopped-write.png') });
  await page.reload({ waitUntil: 'networkidle' });
  await until('after a reload the frame is still at r3', async () => (await frame.locator('.can-fh .r').innerText()) === 'r3');
  await sleep(1500);
  check((await versions(id)).length === 3, 'the reload recorded no further version');

  // 6c. The same for a run that fails after it wrote the page.
  await send(FAIL_WRITE);
  await until('the failed run leaves the frame at r4, showing v4', async () => (await replies.last().getAttribute('data-turn')) === 'failed' && (await frame.locator('.can-fh .r').innerText()) === 'r4' && (await inFrame.locator('#title').innerText()) === 'Budget tracker v4');
  check((await versions(id)).length === 4, 'one version for that run');

  // 7. A reload during a run joins it again; Stop still works.
  await send('Once more, slowly. [mock:slow]');
  await until('a second slow run is going', async () => (await page.locator('.sp-run').innerText()).includes('is working'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await until('after a reload the chat joins the run', async () => (await page.locator('.sp-run').innerText()).includes('is working') && (await replies.last().innerText()).includes('Still working'));
  check((await api('/api/projects/' + id + '/runs/active')).length === 1, 'the run stays open in the ledger while it goes');
  await page.getByRole('button', { name: 'Stop run' }).click();
  await until('and Stop settles it', async () => (await page.locator('.sp-run').count()) === 0 && (await api('/api/projects/' + id + '/runs/active')).length === 0, 30_000);

  // 8. A failed run says so, with the next action.
  await send(BROKEN);
  const alert = page.locator('.ap-live-problem[role="alert"]');
  await until('a failed run is said in words', async () => {
    const said = await alert.innerText();
    return said.includes('The run failed') && said.includes('the upstream request failed') && said.includes('Send the message again');
  });
  // The banner shows before the run is cleared; Send again appears only after that, so wait for it.
  await until('with Send again and Models and usage', async () => (await alert.getByRole('button', { name: 'Send again' }).count()) === 1 && (await alert.getByRole('button', { name: 'Models and usage' }).count()) === 1);
  await until('the failed run is settled', async () => (await api('/api/projects/' + id + '/runs/active')).length === 0);
  check((await usageOf(id)).used === 0, 'after every run the project has used 0 credits');
  await page.screenshot({ path: join(OUT, 'od-a3-failed.png') });

  // 9. The agent the next run uses.
  await alert.getByRole('button', { name: 'Models and usage' }).click();
  await until('Models and usage marks claude as the agent in use', async () => (await page.locator('[data-agent="claude"] [role="radio"]').getAttribute('aria-checked')) === 'true');
  const card = page.locator('[data-feature="F299"]');
  await until('Models and usage shows the tokens, billed by the agent', async () => {
    const said = (await card.innerText()).replace(/\s+/g, ' ');
    return /Runs 8\b/.test(said) && said.includes('Tokens in / out 60 / 7,200') && said.includes('Spekin credits used none') && said.includes("Billed by your agent's plan");
  });
  check(((await page.locator('.ap-live-usage').innerText()).includes('used 0 of 5,000 credits')), 'and 0 credits used');
  await card.screenshot({ path: join(OUT, 'od-a3-usage-card.png') });
  await noSideways('usage');
  await page.screenshot({ path: join(OUT, 'od-a3-usage.png') });
  // The meter at the narrow desktop width keeps the number and drops the phrase.
  await page.setViewportSize({ width: 1024, height: 800 });
  check((await meter()).includes('7,260 tokens') && !(await meter()).includes('billed by'), 'at 1024 px the meter shows the tokens alone');
  await noSideways('1024 usage');
  await page.screenshot({ path: join(OUT, 'od-a3-usage-1024.png') });
  await page.setViewportSize({ width: 1440, height: 900 });

  // 10. Nothing went wrong underneath.
  const bad = calls.filter(([, , status]) => status !== 200 && status !== 202);
  check(calls.length > 0 && bad.length === 0, calls.length + ' browser calls to /od and /api, all 200 or 202' + (bad.length ? ': ' + JSON.stringify(bad) : ''));
  check(calls.some(([m, p, s]) => m === 'POST' && p === '/od/api/runs' && s === 202) && calls.some(([, p]) => p.endsWith('/events')) && calls.some(([m, p]) => m === 'POST' && p.endsWith('/cancel')), 'runs were started, streamed and cancelled in the engine');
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
console.log('OD-A3 live proof passed. Screenshots and the app log are in tools/e2e/out/.');
