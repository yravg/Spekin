// Live states on the canvas (5 Dec 2026): capture Spekin's OWN live-mode screens (Phase A, cards OD-A1 to OD-A12)
// as PNGs for the boards S49 to S57 (docs/design/spekin-canvas/boards-live.mjs). No hand drawing: every PNG is a
// screenshot of the running app. Output: docs/design/spekin-canvas/project/live/<board>-<state>.png plus
// live-capture.json (board, state, label, file, how) that the boards read.
//
// Same isolation and privacy scan as tools/canvas/capture-od.mjs (copied, not changed). Run the app on an ISOLATED
// home and data folder, with a clean PATH whose only agent CLI is the repo's mock claude (tools/e2e/live/mock; never a
// real paid run), from a folder outside the home so the agent path shows no user name:
//   T=$(mktemp -d); mkdir -p $T/home $T/data $T/bin $T/agents
//   cp "$(command -v node)" $T/bin/node; ln -s "$(command -v npm)" $T/bin/npm; ln -s "$(command -v npx)" $T/bin/npx
//   printf '#!/bin/sh\nexec node %s/tools/e2e/live/mock/claude.mjs "$@"\n' "$PWD" > $T/agents/claude; chmod +x $T/agents/claude
//   env -u NVM_DIR -u NVM_BIN -u NVM_INC HOME=$T/home SPEKIN_DATA=$T/data \
//     PATH=$T/agents:$T/bin:$HOME/.cargo/bin:/usr/bin:/bin:/usr/sbin:/sbin RUSTUP_HOME=$HOME/.rustup CARGO_HOME=$HOME/.cargo \
//     SPEKIN_OD_PORT=9481 SPK_API_PORT=9482 SPK_WEB_PORT=9483 SPEKIN_CLOUD=off npm run app
// (node is copied, not linked, so the engine does not look for agents beside the real node install.)
// Three phases, each on the same data folder; a phase replaces only its own PNGs:
//   APP_URL=http://127.0.0.1:9483 node tools/canvas/capture-live.mjs main      # the app as above, empty data folder
//   APP_URL=http://127.0.0.1:9483 node tools/canvas/capture-live.mjs noagent   # the app again with $T/agents left off PATH
//   APP_URL=http://127.0.0.1:9483 node tools/canvas/capture-live.mjs down      # npm run app stopped; only the web app runs
//     (cd apps/web && VITE_SPK_DATA=api SPK_WEB_PORT=9483 SPK_API_PORT=9482 SPEKIN_OD_PORT=9481 node ../../node_modules/vite/bin/vite.js)
//     so the engine and the server ports have nothing listening: the real "not answering" screens.
//   APP_URL=http://127.0.0.1:9483 node tools/canvas/capture-live.mjs engine    # the web app as above, the Spekin server
//     alone (SPEKIN_BIND=127.0.0.1:9482 SPEKIN_DATA=$T/data SPEKIN_OD_URL=http://127.0.0.1:9481 target/debug/spekin-server):
//     plus the engine alone (daemonEnv from tools/app/lib.mjs); once the script prints READY, stop the engine process:
//     Scan again then meets the closed port, so S36 says the engine is not answering.
// A loading state is the app's own screen while one request is held back in the browser (Playwright route, then
// released); each state's `how` says so. PRIVACY: before every PNG the visible text, input values and page title are
// scanned for the OS user name, the home path, /Users/ or /home/, e-mail addresses and tokens; the capture fails
// (exit 1, PNG deleted) on any hit. Needs chromium (npx playwright install chromium).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, userInfo } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const { chromium } = createRequire(join(ROOT, 'package.json'))('@playwright/test');
const OUT = join(ROOT, 'docs/design/spekin-canvas/project/live');
const APP = (process.env.APP_URL || 'http://127.0.0.1:9483').replace(/\/$/, '');
const PHASE = process.argv[2] || 'main';
if (!['main', 'noagent', 'down', 'engine'].includes(PHASE)) {
  console.log('usage: node tools/canvas/capture-live.mjs main|noagent|down|engine');
  process.exit(2);
}
mkdirSync(OUT, { recursive: true });
const MANIFEST = join(OUT, 'live-capture.json');
// The ids of the projects the main phase made (read by the later phases); kept out of git with the other e2e output.
const IDS = join(ROOT, 'tools/e2e/out/live-capture/live-ids.json');
mkdirSync(join(ROOT, 'tools/e2e/out/live-capture'), { recursive: true });
const KEEP = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, 'utf8')).filter((s) => s.phase !== PHASE) : [];
for (const s of existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, 'utf8')) : []) if (s.phase === PHASE && existsSync(join(OUT, s.file))) rmSync(join(OUT, s.file));

// Words that must never be visible. Real identity seeds come from this machine at run time, never from the source.
const seeds = new Set([userInfo().username, process.env.USER, process.env.LOGNAME, homedir()].filter(Boolean));
try { for (const w of execFileSync('id', ['-F'], { encoding: 'utf8' }).split(/\s+/)) if (w.length > 2) seeds.add(w); } catch { /* optional */ }
const BAD = [
  ...[...seeds].map((s) => ({ what: 'machine identity', re: new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') })),
  { what: 'home path', re: /\/Users\/|\/home\/[a-z]/i },
  { what: 'e-mail', re: /[\w.+-]+@[\w-]+\.[\w.-]+/ },
  { what: 'token', re: /\b(sk-[A-Za-z0-9_-]{12,}|vela_ctrl_\w+|ghp_\w{10,}|xox[bp]-[\w-]+|Bearer\s+[\w.-]{12,})/ },
];

const shots = [];
let failed = 0;
const fail = (m) => { failed++; console.log('FAIL  ' + m); };

const browser = await chromium.launch({ args: ['--disable-gpu'] });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: APP });
let page = await context.newPage();
const errors = [];
const watch = (p) => p.on('pageerror', (e) => errors.push(e.message.slice(0, 160)));
watch(page);

const settle = (ms = 1200) => page.waitForTimeout(ms);
/** Let the enter animations end, so a screenshot shows the finished screen (as the live proofs do). */
const still = () => page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))));
const go = async (path, wait = 'networkidle') => { await page.goto(APP + path, { waitUntil: wait }).catch(() => {}); await settle(800); };
const must = async (text, timeout = 15000) => { await page.getByText(text, { exact: false }).locator('visible=true').first().waitFor({ timeout }); };

async function privacy() {
  const seen = await page.evaluate(() => [
    document.title,
    document.body.innerText,
    ...[...document.querySelectorAll('input,textarea')].map((e) => e.value || ''),
    // title attributes are tooltips, never in the PNG (the mouse is parked away); aria-label and alt are scanned.
    ...[...document.querySelectorAll('[aria-label],[alt]')].map((e) => [e.getAttribute('aria-label'), e.getAttribute('alt')].join(' ')),
  ].join('\n'));
  return BAD.filter((b) => b.re.test(seen)).map((b) => b.what);
}

// The only edit made to a screen: this machine's home folder inside a displayed path becomes ~. Counted and
// reported; nothing else on the page is touched.
let masked = 0;
async function maskPaths() {
  const home = homedir();
  masked += await page.evaluate((h) => {
    let n = 0;
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let t = w.nextNode(); t; t = w.nextNode()) {
      if (t.nodeValue.includes(h)) { n += t.nodeValue.split(h).length - 1; t.nodeValue = t.nodeValue.split(h).join('~'); }
    }
    return n;
  }, home);
}

/** The geometry every live state must keep: no sideways scroll. */
const sideways = () => page.evaluate(() => { const se = document.scrollingElement; return se.scrollWidth > innerWidth + 2 ? se.scrollWidth + ' > ' + innerWidth : ''; });

// One state = one PNG. `expect` is text (or a locator) only that state shows, so a capture never races the render.
// `how` says how the state was produced (it goes on the board's Data line).
async function snap(board, state, label, expect, how, opts = {}) {
  try {
    if (typeof expect === 'string') await must(expect, opts.timeout);
    else if (expect) await expect.first().waitFor({ timeout: opts.timeout ?? 15000 });
    const vp = page.viewportSize();
    if (!opts.keepMouse) await page.mouse.move(Math.round(vp.width / 2), vp.height - 4);
    await still();
    await settle(opts.wait ?? 600);
    await maskPaths();
    const bad = await privacy();
    const file = `${board}-${state.replace(/_/g, '-')}.png`;
    await page.screenshot({ path: join(OUT, file) });
    if (bad.length) { rmSync(join(OUT, file)); return fail(`${board}:${state} privacy: ${[...new Set(bad)].join(', ')} found in the page, PNG deleted`); }
    const wide = await sideways();
    if (wide) fail(`${board}:${state} sideways scroll ${wide}`);
    shots.push({ phase: PHASE, board, state, label, file, viewport: vp.width + 'x' + vp.height, how });
    console.log(`PASS  ${file}  ${vp.width}x${vp.height}  (${Math.round(statSync(join(OUT, file)).size / 1024)} KB)`);
  } catch (e) { fail(`${board}:${state} not captured: ${e.message.split('\n')[0]}`); }
}
const step = async (what, f) => { try { await f(); } catch (e) { fail(what + ': ' + e.message.split('\n')[0]); } };

/** Holds every request matching `glob` until release() is called: the screen shows its own waiting state. */
async function hold(glob) {
  const waiting = [];
  let open = false;
  const handler = (route) => (open ? route.continue() : waiting.push(route));
  await page.route(glob, handler);
  return async () => { open = true; await page.unroute(glob, handler); for (const r of waiting) await r.continue().catch(() => {}); };
}

const api = async (path, init) => {
  const res = await fetch(APP + path, init);
  const text = await res.text();
  try { return { status: res.status, body: JSON.parse(text) }; } catch { return { status: res.status, body: text }; }
};

// Fictional sample only (Meranti Yard, BOARD-BRIEF rule 6).
const IDEA_PLAN = 'Meranti Yard cost variance dashboard: track steel tonnage against budget for every package, weekly.';
const IDEA_DESIGN = 'Meranti Yard weekly cost review: one screen with budget, spent and variance per package.';
const IDEA_OLD = 'Meranti Yard old draft: a first try at the package cost list, kept for reference.';

const phases = {};
// ---- phase bodies are added below (main, noagent, down)
const ids = {};
const saveIds = () => writeFileSync(IDS, JSON.stringify(ids, null, 2) + '\n');
const projectId = () => decodeURIComponent(new URL(page.url()).pathname.split('/')[2] || '');

/** S49 (S27 live) first part and S50 (S35 live): an empty data folder, the first project, its empty stages. */
async function homeAndShell() {
  // S49 loading: the list request is held back, so Home shows its own waiting line.
  const release = await hold('**/api/projects');
  await go('/spekin', 'domcontentloaded');
  await snap('S49', 'loading', 'Reading your projects', 'Reading your projects', 'GET /api/projects held back in the browser (Playwright route) until the PNG was taken, then released.');
  await release();
  await go('/spekin');
  await snap('S49', 'first', 'First project', page.locator('.int-first h1'), 'Empty data folder (no project yet): S27 offers the four domain choices.');
  await step('open Create', async () => {
    await page.locator('.int-sc', { hasText: 'Project control' }).click();
    await page.getByRole('dialog', { name: 'New project' }).locator('textarea').fill(IDEA_PLAN);
  });
  await snap('S49', 'create', 'Create project dialog', page.getByRole('dialog', { name: 'New project' }), 'First project › Project control › the idea typed (fictional Meranti Yard).');
  await step('Create project', async () => {
    await page.getByRole('dialog', { name: 'New project' }).locator('button', { hasText: 'Create project' }).click();
    await page.waitForURL(/\/p\/[^/]+\/planning$/, { timeout: 30000 });
  });
  ids.plan = projectId();
  saveIds();
  await snap('S50', 'empty_planning', 'New project, Planning empty', page.locator('.ap-live-quote'), 'Create project from the dialog: eight stages Not started, Planning current, the idea quoted.');
  await step('Design stage', async () => {
    await page.locator('[data-stage="design"]').click();
    await page.waitForURL(/\/design$/);
  });
  await snap('S50', 'design_empty', 'Design, no frames yet', page.locator('.ap-live-none', { hasText: 'No frames yet.' }), 'The new project › Design stage before any run.', { timeout: 60000 });
  await go('/p/meranti-yard/planning');
  await snap('S50', 'sample_id', 'A sample id in live mode', page.locator('[data-screen]').first(), 'The sample project id typed in the address bar in live mode (OD-A8): the project is not on this computer; no sample data shows.');
  await go('/p/no-such-project/planning');
  await snap('S50', 'not_found', 'Unknown project', page.locator('body'), 'An unknown project id typed in the address bar.');
}

/** S49 second part: three projects listed, one deleted (30 days to restore); S50 deleted page. */
async function homeListAndDeleted() {
  // A third project, made to be deleted (the others stay).
  await go('/spekin');
  await step('third project', async () => {
    await page.locator('[data-feature="F130"]', { hasText: 'New project' }).first().click();
    const d = page.getByRole('dialog', { name: 'New project' });
    await d.locator('textarea').fill(IDEA_OLD);
    await d.locator('button', { hasText: 'Create project' }).click();
    await page.waitForURL(/\/p\/[^/]+\/planning$/, { timeout: 30000 });
  });
  ids.old = projectId();
  saveIds();
  await go('/spekin');
  await snap('S49', 'home', 'Projects listed', page.locator('.int-grid .int-card'), 'Six projects made in this run (five through the dialog, one from the Home composer), newest first.');
  await step('delete the old draft', async () => {
    await page.locator('[data-feature="F121"].int-nav', { hasText: 'Projects' }).click();
    const name = (await page.locator('[data-project="' + ids.old + '"] .int-cn').textContent()) ?? '';
    await page.getByRole('button', { name: 'Actions for ' + name }).click();
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    await page.locator('[data-project="' + ids.old + '"]').waitFor({ state: 'detached' });
  });
  await step('Recently deleted', () => page.locator('.int-rfoot button', { hasText: 'Recently deleted' }).click());
  await snap('S49', 'deleted', 'Recently deleted', page.locator('[data-project="' + ids.old + '"]'), 'Card menu › Delete on the third project, then Recently deleted: restorable for 30 days.');
  await go('/p/' + encodeURIComponent(ids.old) + '/planning');
  await snap('S50', 'deleted', 'Project in Recently deleted', page.getByRole('heading', { name: /is in Recently deleted/ }), "The deleted project's link opened: it says so and offers Restore.");
}

/** S52 (S36 live): the agents the engine detects, the wait for them, the tokens after runs. */
async function models() {
  const id = ids.design || ids.plan;
  const release = await hold('**/od/api/agents**');
  await go('/p/' + encodeURIComponent(id) + '/usage', 'domcontentloaded');
  await snap('S52', 'loading', 'Looking for agents', page.locator('[data-live="loading"]'), 'GET /od/api/agents held back in the browser (Playwright route) until the PNG was taken, then released.');
  await release();
  await go('/p/' + encodeURIComponent(id) + '/usage');
  await snap('S52', 'agents', 'Agents on this computer', page.locator('[data-live="ready"] [data-agent="claude"]'), "The engine's detection with only the mock claude CLI on PATH (no real agent).");
  await step('usage card', () => page.locator('[data-feature="F299"]').first().scrollIntoViewIfNeeded());
  await snap('S52', 'usage', 'Runs and tokens', page.locator('.ap-live-usage, [data-feature="F299"]'), 'After the mock design runs of S51: the ledger shows runs and tokens at no Spekin credits.');
  await page.setViewportSize({ width: 1024, height: 768 });
  await go('/p/' + encodeURIComponent(id) + '/design');
  await snap('S52', 'meter_1024', 'Meter at 1024', page.locator('.sp-meter'), 'The S51 project at 1024x768: the top-bar meter shows credits and the agent tokens in its short form.');
}

// ---- helpers for the project screens (the same locators the live proofs use)
const { PNG } = createRequire(join(ROOT, 'package.json'))('pngjs');
const main = () => page.locator('.sp-main');
const press = (name) => main().getByRole('button', { name, exact: typeof name === 'string' }).first().click({ timeout: 15000 });
const view = (name) => page.getByRole('group', { name: 'View' }).getByRole('button', { name }).click({ timeout: 15000 });
async function send(text) {
  await page.getByRole('textbox', { name: 'Message composer' }).fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}
/** Waits until the newest reply has ended (succeeded, failed or canceled) and no run line shows. */
async function runDone(timeout = 120000) {
  await page.waitForTimeout(800);
  await page.waitForFunction(() => {
    const ai = [...document.querySelectorAll('.sp-msgs .sp-ai[data-turn]')].pop();
    return ai && ai.getAttribute('data-turn') !== 'running' && !document.querySelector('.sp-run');
  }, null, { timeout });
}
async function dialogProject(idea, domain = 'Project control') {
  await go('/spekin');
  if (await page.locator('.int-first').count()) await page.locator('.int-sc', { hasText: domain }).click();
  else await page.locator('[data-feature="F130"]', { hasText: 'New project' }).first().click();
  const d = page.getByRole('dialog', { name: 'New project' });
  await d.locator('textarea').fill(idea);
  await d.locator('button', { hasText: 'Create project' }).click();
  await page.waitForURL(/\/p\/[^/]+\/planning$/, { timeout: 30000 });
  return projectId();
}
const png = (bar, ground) => {
  const p = new PNG({ width: 160, height: 100 });
  for (let y = 0; y < p.height; y += 1) for (let x = 0; x < p.width; x += 1) p.data.set([...(y < 22 ? bar : ground), 255], (p.width * y + x) * 4);
  return PNG.sync.write(p);
};

/** S51 (OD-A3): a design run from the Home composer, its frame, a Markdown reply, a run, a stop, a failure. */
async function designChat() {
  await go('/spekin');
  await page.locator('.int-comp textarea').fill(IDEA_DESIGN);
  await page.getByRole('button', { name: 'Start' }).click();
  await page.waitForURL(/\/p\/[^/]+\/design$/, { timeout: 30000 });
  ids.design = projectId();
  saveIds();
  await step('first run', () => runDone());
  await snap('S51', 'frame', 'First frame', page.locator('.can-fh .r', { hasText: 'r1' }), 'Home composer › Start: the mock claude CLI wrote index.html (draft r1); the meter counts its tokens at 0 credits.', { timeout: 60000 });
  await step('Preview', () => view('Preview'));
  await snap('S51', 'preview', 'Preview', page.locator('.ap-live-preview iframe'), 'First frame › View: Preview (the page the run wrote, sandboxed).');
  await step('Canvas', () => view('Canvas'));
  await step('markdown run', async () => { await send('Say what changed. [mock:md]'); await runDone(); });
  await snap('S51', 'markdown', 'Markdown reply', page.locator('.sp-ai[data-turn="succeeded"]').last(), 'Sent "Say what changed. [mock:md]": the mock answers in Markdown with raw HTML in it, drawn as text, never run.');
  await step('slow run', async () => { await send('Rework the whole page slowly. [mock:slow]'); });
  await snap('S51', 'running', 'Run in progress', page.locator('.sp-run', { hasText: 'is working' }), 'Sent "Rework the whole page slowly. [mock:slow]": the mock keeps talking for a minute; the run line has Stop run.', { timeout: 30000 });
  await step('Stop run', async () => { await page.getByRole('button', { name: 'Stop run' }).first().click(); await runDone(); });
  await snap('S51', 'stopped', 'Run stopped', page.locator('.sp-ai[data-turn="canceled"]').last(), 'Running › Stop run: the run is canceled, the frame keeps its revision.');
  await step('failed run', async () => { await send('Add a chart. [mock:fail]'); });
  await snap('S51', 'failed', 'Run failed', page.locator('.ap-live-problem[role="alert"]'), 'Sent "Add a chart. [mock:fail]": the mock CLI exits 1 with an error (its failure mode); Send again and Models and usage are offered.', { timeout: 60000 });
}

/** S53 (OD-A7): planning on the first project. */
async function planningScreens() {
  await go('/p/' + encodeURIComponent(ids.plan) + '/planning');
  await step('Start planning', () => main().getByRole('button', { name: 'Start planning' }).click({ timeout: 15000 }));
  await snap('S53', 'running', 'Planning run', page.locator('.sp-run'), 'Planning › Start planning: the mock claude CLI writes the four planning files; the stage shows In progress.', { timeout: 30000, wait: 100 });
  await step('planning done', () => must('Wrote the interview', 120000));
  await step('planning settled', () => runDone());
  await snap('S53', 'interview', 'Interview drafted', page.locator('[data-question]'), 'Planning run ended: the interview (S04) with three questions and the drafted answers.');
  await step('Decision log', () => main().getByRole('tab', { name: 'Decision log', exact: true }).click());
  await snap('S53', 'decisions', 'Decision log', 'D-001', 'Interview › tab Decision log (S05), written by the planning run.');
  await step('Pitch', () => main().getByRole('tab', { name: 'Pitch', exact: true }).click());
  await step('Accept pitch', () => press('Accept draft'));
  await snap('S53', 'accepted', 'Pitch accepted', 'Accepted r1', 'Tab Pitch (S06) › Accept draft: the pitch becomes accepted r1.');
  await step('Spec', () => main().getByRole('tab', { name: 'Spec', exact: true }).click());
  await snap('S53', 'spec', 'Specification draft', page.locator('[data-req="R-002"]'), 'Tab Spec (S07): the specification draft with its requirements.');
  await step('1024', () => page.setViewportSize({ width: 1024, height: 768 }));
  await snap('S53', 'spec_1024', 'Specification at 1024', page.locator('[data-req="R-002"]'), 'The same specification at 1024x768 (the stage bar with all eight stages).');
  await page.setViewportSize({ width: 1440, height: 900 });
}

/** S54 (OD-A4): element edit, pending draft, takes, accept, history. */
async function elementEdit() {
  ids.edit = await dialogProject('Meranti Yard package tracker: spend against budget per package, one screen.');
  saveIds();
  await go('/p/' + encodeURIComponent(ids.edit) + '/design');
  await step('draw', async () => { await send('Draw the tracker.'); await runDone(); });
  await step('pick', async () => {
    await view('Preview');
    await press('Edit element');
    await page.locator('.ap-live-pickhint').waitFor({ timeout: 15000 });
    const title = page.frameLocator('.ap-live-preview iframe').locator('#title');
    for (let i = 0; i < 10; i++) {
      await title.click({ timeout: 5000 }).catch(() => {});
      if (((await page.locator('.ap-live-ask p').textContent().catch(() => '')) || '').includes('h1')) break;
      await page.waitForTimeout(500);
    }
    await page.getByRole('textbox', { name: 'What should change about this element?' }).fill('Spend by package');
  });
  await snap('S54', 'ask', 'Edit one element', page.locator('.ap-live-ask'), 'Preview › Edit element › click the page title: the ask box names the h1; the change is typed.');
  await step('send edit', () => page.getByRole('textbox', { name: 'What should change about this element?' }).press('Enter'));
  await snap('S54', 'pending', 'Edit drafted', page.locator('[data-pending]', { hasText: 'from your edit' }), 'Ask › Enter: the mock CLI changed that element only ([spekin:edit]); the new draft waits with Apply and Dismiss.', { timeout: 90000 });
  await step('apply', () => page.locator('[data-pending]').getByRole('button', { name: 'Apply' }).click());
  await step('takes', async () => {
    await page.locator('.sp-tool').getByRole('button', { name: 'Takes', exact: true }).click();
    await page.getByRole('textbox', { name: 'What should the takes try?' }).fill('bolder headings');
    await press('Make takes');
  });
  await snap('S54', 'takes', 'Three takes', page.locator('.ap-live-take').nth(3), 'Takes › "bolder headings" › Make takes: the mock CLI wrote three take files ([spekin:takes]) beside the current draft.', { timeout: 120000 });
  await step('keep take 2', () => press('Keep take 2'));
  await step('compare', async () => { await page.waitForTimeout(1500); await view('Compare'); await press(/^Accept draft r\d+ as r1$/); });
  await snap('S54', 'accepted', 'Accepted r1', page.locator('.ap-live-history li'), 'Keep take 2 › View: Compare › Accept draft as r1: the first accepted revision.');
  await step('second draft', async () => { await view('Canvas').catch(() => {}); await send('Try the second version. [mock:v2]'); await runDone(); await view('Compare'); await press(/^Reject draft r\d+$/); });
  await snap('S54', 'history', 'History and log', page.locator('li[data-action="reject"]'), 'Sent "[mock:v2]" › Compare › Reject draft: the history keeps r1 and the log lists accept and reject.');
}

/** S55 (OD-A5, OD-A8, OD-A10): references, style learned from them, one token at a time, a conflict, 30 days, remove. */
async function styleAndReferences() {
  ids.style = await dialogProject('Meranti Yard cost dashboard in the style of our two site screens.');
  saveIds();
  await go('/p/' + encodeURIComponent(ids.style) + '/design');
  const dir = join(ROOT, 'tools/e2e/out/live-capture');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'meranti-dashboard.png'), png([31, 95, 191], [246, 243, 234]));
  writeFileSync(join(dir, 'meranti-tracker.png'), png([10, 125, 85], [232, 241, 251]));
  await step('References', async () => { await page.getByRole('tab', { name: 'References' }).first().click(); await must('No references yet.'); });
  await step('upload', async () => {
    const chooser = page.waitForEvent('filechooser');
    await main().getByRole('button', { name: 'Choose files' }).first().click();
    await (await chooser).setFiles([join(dir, 'meranti-dashboard.png'), join(dir, 'meranti-tracker.png')]);
  });
  await snap('S55', 'added', 'Two references added', page.locator('[data-upload="added"]').nth(1), 'Design › References › Choose files: two small fictional site screens (generated PNGs, 160x100).', { timeout: 30000 });
  await step('learn', async () => { await press('Learn style from 2 references'); await page.locator('[data-screen="S30"]').waitFor({ timeout: 30000 }); await runDone(); });
  await snap('S55', 'inferred', 'Style learned', page.locator('[data-token]'), 'References › Learn style from 2 references: the mock CLI read both images and wrote DESIGN.md; every token is inferred.');
  await step('choices', async () => {
    await press('Accept color.primary to draft');
    await press('Dismiss radius.md');
    await send('Set space.md to 16px');
    await runDone();
  });
  await snap('S55', 'choices', 'One token at a time', page.locator('[data-token]'), 'Accept color.primary to draft, Dismiss radius.md, then "Set space.md to 16px" in chat: the draft changes, no revision yet (D-S30-1, OD-A10).');
  await step('accept and conflict', async () => {
    await press('Accept whole draft');
    await must('Accepted r1');
    await send('Set color.primary to #0a7d55');
    await runDone();
  });
  await snap('S55', 'conflict', 'Conflict with accepted', page.getByRole('button', { name: /Keep confirmed/ }), 'Accept whole draft (r1), then "Set color.primary to #0a7d55": the new draft conflicts with the accepted value.', { wait: 800 });
  await go('/p/' + encodeURIComponent(ids.style) + '/design?artifact=references');
  await snap('S55', 'days', 'Kept 30 days', '30 days left', 'References after the upload: each card counts the days it is kept (OD-A8).');
  await step('remove', () => page.getByRole('button', { name: 'Remove meranti-tracker.png' }).first().click());
  await snap('S55', 'remove', 'Remove, confirm', page.getByRole('alertdialog'), 'Remove on one reference card: the confirm dialog opens with Cancel focused (OD-A8).');
  await page.keyboard.press('Escape');
}

/** S56 (OD-A6, OD-A8): hand-off (S34), copied, stale, linked files; the specification export (S25). */
async function handoffAndExport() {
  ids.handoff = await dialogProject('Meranti Yard package report: weekly spend, ready for a coding agent.');
  saveIds();
  const pid = encodeURIComponent(ids.handoff);
  await go('/p/' + pid + '/design');
  await step('draw and accept', async () => {
    await send('Draw the tracker.');
    await runDone();
    await view('Compare');
    await press('Accept draft r1 as r1');
    await view('Canvas').catch(() => {});
    await send('Try the second version. [mock:v2]');
    await runDone();
    await api('/od/api/projects/' + pid + '/files', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'extra.html', content: '<!doctype html><h1>Never accepted</h1>' }) });
    await go('/p/' + pid + '/design');
    await press('Hand off');
  });
  await snap('S56', 'handoff', 'Hand off', page.locator('[data-manifest]'), 'Draw, Accept r1, a second draft ([mock:v2]) and extra.html written to the project: Hand off lists what goes and what is left out.');
  await step('copy', () => press(/^Copy for a coding agent$/));
  await snap('S56', 'copied', 'Copied for an agent', page.locator('.del-toast'), 'Hand off › Copy for a coding agent: the prompt with the manifest id is on the clipboard.', { wait: 200 });
  await step('linked', async () => {
    const put = (name, content, encoding) => api('/od/api/projects/' + pid + '/files', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(encoding ? { name, content, encoding } : { name, content }) });
    const dot = png([180, 83, 42], [255, 255, 255]).toString('base64');
    await put('css/site.css', Buffer.from('body{background:url(../img/back.png)}').toString('base64'), 'base64');
    await put('img/logo.png', dot, 'base64');
    await put('img/back.png', dot, 'base64');
    await put('js/app.js', Buffer.from('console.log(1)').toString('base64'), 'base64');
    const html = '<!doctype html><link rel="stylesheet" href="css/site.css"><h1 id="title">Linked page</h1><img src="img/logo.png"><img src="https://assets.example.invalid/remote.png"><img src="img/gone.png"><script src="js/app.js"></script>';
    await put('linked.html', html);
    await api('/api/projects/' + pid + '/frames/accept', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: 'linked.html', base: 0, content: html }) });
  });
  await go('/p/' + pid + '/design?artifact=handoff');
  await snap('S56', 'linked', 'Linked files', page.locator('[data-linked]'), 'A page linking a stylesheet, images and a script, plus a remote and a missing file, written and accepted after the copy: the hand-off bundles the linked files, lists the rest (OD-A8) and says the copied manifest is out of date.');
  await step('export prep', async () => {
    await go('/p/' + encodeURIComponent(ids.plan) + '/planning?artifact=interview');
    await press('Accept draft');
    await go('/p/' + encodeURIComponent(ids.plan) + '/spec');
    await press('Accept draft');
    await press('Export');
  });
  await snap('S56', 'export', 'Export the specification', page.locator('[data-screen="S25"]'), 'The planning project: interview and spec accepted (pitch already r1), then Export (S25): what goes in the zip, what is left out.');
}

/** S57 (OD-A9): the tablet and phone layouts (T01), each in its own touch context. */
async function devices() {
  for (const [tier, width, height] of [['tablet', 820, 1180], ['phone', 390, 844]]) {
    const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: true, reducedMotion: 'reduce' });
    page = await ctx.newPage();
    watch(page);
    await go('/spekin');
    await step(tier + ' composer', () => page.getByRole('textbox', { name: 'What do you want to build?' }).fill('Meranti Yard site cost check on the ' + tier + ': budget against spent per package.'));
    if (tier === 'phone') await snap('S57', 'phone_home', 'Phone: Home composer', page.getByRole('textbox', { name: 'What do you want to build?' }), 'Phone 390x844 (touch): Home with the idea typed.');
    await step(tier + ' start', async () => { await page.getByRole('button', { name: 'Start' }).click(); await page.waitForURL(/\/design$/, { timeout: 30000 }); });
    await snap('S57', tier + '_frames', (tier === 'tablet' ? 'Tablet' : 'Phone') + ': frames list', page.locator('[data-frame="index.html"]', { hasText: 'Draft' }), (tier === 'tablet' ? 'Tablet 820x1180' : 'Phone 390x844') + ' (touch): Start ran the mock CLI; the frame list shows its draft.', { timeout: 120000 });
    // On the tablet the frame list and the viewer share one screen, so only the phone opens the viewer.
    if (tier === 'phone') await step(tier + ' open', () => page.locator('[data-frame="index.html"] button.go').first().click());
    if (tier === 'phone') await snap('S57', tier + '_viewer', (tier === 'tablet' ? 'Tablet' : 'Phone') + ': frame viewer', page.locator('.mod-pvw iframe'), 'Frames list › open index.html: the frame viewer.');
    if (tier === 'tablet') {
      await step('tablet hand off', () => page.getByRole('tab', { name: 'Hand off' }).first().click());
      await snap('S57', 'tablet_handoff', 'Tablet: hand off', 'Hand off', 'Tablet › tab Hand off: nothing accepted yet, so the hand-off says what is missing.');
    }
    if (tier === 'phone') {
      await step('phone actions', () => page.getByRole('button', { name: 'Actions for index.html' }).first().click());
      await snap('S57', 'phone_sheet', 'Phone: frame actions sheet', page.getByRole('button', { name: 'Cancel' }), 'Phone › frame viewer › Actions for index.html: the bottom sheet.');
    }
    await ctx.close();
  }
}

phases.main = async () => {
  const before = (await api('/api/projects')).body;
  if (Array.isArray(before) && before.length) return fail('main: the data folder already has ' + before.length + ' project(s); start from an empty one');
  for (const [name, f] of [['home and shell', homeAndShell], ['planning', planningScreens], ['design chat', designChat], ['element edit', elementEdit], ['style', styleAndReferences], ['hand off', handoffAndExport], ['models', models], ['home list', homeListAndDeleted]]) {
    console.log('----  ' + name);
    await step(name, f);
    await page.setViewportSize({ width: 1440, height: 900 });
  }
  console.log('----  tablet and phone');
  await step('devices', devices);
};


phases.noagent = async () => {
  // S52 (S36 live): the app runs with no agent CLI on PATH, so the engine detects none.
  const id = existsSync(IDS) ? JSON.parse(readFileSync(IDS, 'utf8')) : {};
  if (!id.design) return fail('noagent: live-ids.json has no project id (run the main phase first)');
  await go('/p/' + encodeURIComponent(id.design) + '/usage');
  await snap('S52', 'no_agent', 'No agent found', page.locator('[data-live="ready"]').filter({ hasText: 'No agent found' }),
    'npm run app restarted on the same data with no agent CLI on PATH (the mock claude folder left off): the engine detects none.');
};

phases.down = async () => {
  // npm run app is stopped; only the web app (vite) runs, so /api and /od have nothing behind them.
  const id = existsSync(IDS) ? JSON.parse(readFileSync(IDS, 'utf8')) : {};
  await go('/spekin');
  await snap('S49', 'failed', 'Projects could not be read', 'Your projects could not be read',
    'npm run app stopped; only the web app runs, so the server port 9482 has nothing listening (real failure, nothing simulated).');
  if (id.plan) {
    await go('/p/' + encodeURIComponent(id.plan) + '/planning');
    await snap('S50', 'failed', 'Project could not be read', 'This project could not be read',
      'npm run app stopped; only the web app runs, so the project read fails (real failure).');
  } else fail('down: live-ids.json has no project id (run the main phase first)');
};

phases.engine = async () => {
  // The three services run one by one (engine, Spekin server, web app; engine reads left with the daemon). S36 opens
  // with the engine up; then the engine process is stopped by hand, and Scan again meets the real closed port.
  const id = existsSync(IDS) ? JSON.parse(readFileSync(IDS, 'utf8')) : {};
  if (!id.design) return fail('engine: live-ids.json has no project id (run the main phase first)');
  await go('/p/' + encodeURIComponent(id.design) + '/usage');
  await page.locator('[data-live="ready"]').waitFor({ timeout: 30000 });
  console.log('READY S36 is open with the engine up: stop the engine process (port 9481) now');
  for (let i = 0; i < 300; i++) {
    const up = await fetch('http://127.0.0.1:' + (process.env.SPEKIN_OD_PORT || 9481) + '/api/health').then(() => true, () => false);
    if (!up) break;
    await page.waitForTimeout(1000);
  }
  await step('Scan again', () => page.locator('[data-live="ready"] button', { hasText: 'Scan again' }).click());
  await snap('S52', 'engine_down', 'Engine not answering', page.locator('[data-live="failed"] [role="alert"]'),
    'S36 opened with the engine running, then the engine process was stopped (port 9481 closed) and Scan again pressed: the real "not answering" answer through the proxy.');
};

try {
  if (PHASE !== 'down' && PHASE !== 'engine') {
    const dir = await api('/od/api/workspace/directory');
    const names = ((dir.body && dir.body.items) || []).map((i) => i.workspaceName);
    if (names.some((n) => !/\(sample\)/.test(n))) {
      console.log('FAIL  the engine reports a real workspace (' + names.length + '): run the app on an isolated HOME, see the header');
      process.exit(1);
    }
  }
  await phases[PHASE]();
} catch (e) {
  fail('run: ' + e.message.split('\n')[0]);
} finally {
  await browser.close();
}
if (errors.length) fail('page errors: ' + errors.slice(0, 3).join(' | '));
const all = [...KEEP, ...shots].sort((a, b) => (a.board + a.state).localeCompare(b.board + b.state));
writeFileSync(MANIFEST, JSON.stringify(all, null, 2) + '\n');
console.log(`${shots.length} PNG saved (${PHASE}), ${all.length} in all, home-path masks ${masked}, page errors ${errors.length}, privacy check ${failed ? 'FAILED or incomplete (' + failed + ')' : 'passed on every PNG'}`);
process.exit(failed ? 1 : 0);
