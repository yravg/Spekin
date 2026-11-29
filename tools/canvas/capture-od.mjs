// OD-C9: capture OpenDesign's mounted screens (live mode) as 1440x900 PNGs for the Spekin design canvas.
// No hand drawing: every PNG is a screenshot of the running app. Output: docs/design/spekin-canvas/project/od/<screen>-<state>.png
// plus od-capture.json (screen, state, label, file) that boards-od.mjs reads.
//
// Run the app on an ISOLATED home so the daemon cannot read the owner's cloud session (~/.amr/config.json), whose
// workspace is named after the OS user. Then the workspace list is empty and no real name can appear:
//   N=$(dirname $(npx -y -p node@24 which node)); mkdir -p /tmp/odc/home
//   HOME=/tmp/odc/home RUSTUP_HOME=$HOME_REAL/.rustup CARGO_HOME=$HOME_REAL/.cargo PATH=$N:$HOME_REAL/.cargo/bin:$PATH \
//     SPEKIN_OD_PORT=9281 SPK_API_PORT=9282 SPK_WEB_PORT=9283 SPEKIN_DATA=/tmp/odc/data npm run app
//   APP_URL=http://127.0.0.1:9283 node tools/canvas/capture-od.mjs
// PRIVACY: before every PNG the visible text, input values and page title are scanned for the OS user name, the
// home path, /Users/ or /home/, e-mail addresses and tokens; the capture fails (exit 1, PNG deleted) on any hit. The
// workspace directory must be empty or carry a "(sample)" name. Needs chromium (npx playwright install chromium).
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, userInfo } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const { chromium } = createRequire(join(ROOT, 'package.json'))('@playwright/test');
const OUT = join(ROOT, 'docs/design/spekin-canvas/project/od');
const APP = (process.env.APP_URL || 'http://127.0.0.1:5173').replace(/\/$/, '');
mkdirSync(OUT, { recursive: true });
for (const f of readdirSync(OUT)) if (f.endsWith('.png') || f === 'od-capture.json') rmSync(join(OUT, f));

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
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message.slice(0, 160)));

const vis = (sel, text) => page.locator(sel + ':visible', text ? { hasText: text } : {}).first();
const click = (text, sel = 'button, [role=tab], [role=menuitem], a') => vis(sel, text).click({ timeout: 8000 });
const settle = (ms = 1200) => page.waitForTimeout(ms);
const go = async (path) => { await page.goto(APP + path, { waitUntil: 'domcontentloaded' }); await settle(4500); };
const must = async (text) => { await page.getByText(text, { exact: false }).locator('visible=true').first().waitFor({ timeout: 10000 }); };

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

// The only edit made to a screen: this machine's home folder inside a displayed path (the Spekin MCP install command
// shows where the daemon runs) becomes ~. Counted and reported; nothing else on the page is touched.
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

// One state = one PNG. `expect` is text only that state shows (so a capture never races the render).
async function snap(screen, state, label, expect) {
  try {
    if (expect) await must(expect);
    await page.mouse.move(720, 890);
    await settle(900);
    await maskPaths();
    const bad = await privacy();
    const file = `${screen}-${state}.png`;
    await page.screenshot({ path: join(OUT, file) });
    if (bad.length) { rmSync(join(OUT, file)); return fail(`${screen}:${state} privacy: ${[...new Set(bad)].join(', ')} found in the page, PNG deleted`); }
    shots.push({ screen, state, label, file });
    console.log(`PASS  ${file}  (${Math.round(statSync(join(OUT, file)).size / 1024)} KB)`);
  } catch (e) { fail(`${screen}:${state} not captured: ${e.message.split('\n')[0]}`); }
}
const step = async (f) => { try { await f(); } catch (e) { fail('step: ' + e.message.split('\n')[0]); } };

try {
  // The workspace must be empty (no cloud session) or fictional.
  const dir = await (await fetch(APP + '/od/api/workspace/directory')).json().catch(() => ({ items: [] }));
  const names = (dir.items || []).map((i) => i.workspaceName);
  if (names.some((n) => !/\(sample\)/.test(n))) {
    console.log('FAIL  the daemon reports a real workspace (' + names.length + '): run the app on an isolated HOME, see the header');
    process.exit(1);
  }
  // Skip OpenDesign's first-run page (it needs a signed-in local CLI); the owner already chose "Local AI" there.
  await fetch(APP + '/od/api/app-config', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ onboardingCompleted: true, agentId: 'claude' }) });

  // ---- S42 Create (Home composer)
  await go('/create');
  await step(() => page.mouse.click(42, 22)); // OpenDesign's own "Expand sidebar" toggle
  await settle(800);
  await snap('S42', 'home', 'Home', 'What would you like to create?');
  await step(() => click('Working directory'));
  await snap('S42', 'working-directory', 'Working directory menu', 'Choose folder');
  await page.keyboard.press('Escape');
  await step(() => click('More'));
  await snap('S42', 'more-kinds', 'More kinds', 'Website clone');
  await page.keyboard.press('Escape');
  await step(() => click('Prototype'));
  await snap('S42', 'prototype', 'Prototype chosen', 'Let’s create Prototype');
  await step(() => vis('[class*=example], [class*=Example]').click({ timeout: 1000 }).catch(() => {}));

  // ---- S43 Design systems
  await go('/design-systems');
  await snap('S43', 'empty', 'Your systems, empty', 'No design systems yet');
  await step(() => click('Official presets'));
  await snap('S43', 'presets', 'Official presets', 'Design System Inspired by');
  await step(() => click('Airbnb'));
  await snap('S43', 'detail', 'Preset detail', 'Design System Inspired by Airbnb');
  await step(() => vis('button[aria-haspopup]').click({ timeout: 8000 }));
  await snap('S43', 'menu', 'The ... menu', 'Default for new chats');

  // ---- S44 Plugins
  await go('/plugins');
  await snap('S44', 'expert-suites', 'Expert suites', 'Expert suites');
  await step(() => click('Slides', 'button'));
  await snap('S44', 'kind-filter', 'Kind chip: Slides');
  await go('/plugins');
  await step(() => vis('button', /^Skills/).click({ timeout: 8000 }));
  await snap('S44', 'skills', 'Skills tab', 'motion-design');
  await step(() => click('Add', 'button'));
  await snap('S44', 'add', 'Add dialog');

  // ---- S45 and S46 Settings
  await go('/settings');
  await snap('S45', 'models-cli', 'Models & providers, Local CLI', 'Installed CLIs');
  await step(async () => { const d = vis('summary', 'Available CLIs'); await d.scrollIntoViewIfNeeded(); await d.click({ timeout: 8000 }); });
  await snap('S45', 'available-clis', 'Available CLIs expanded');
  await step(async () => { await page.evaluate(() => window.scrollTo(0, 0)); await click('API providers'); });
  await snap('S45', 'api-providers', 'API providers');
  for (const [screen, state, label, nav, expect] of [
    ['S45', 'general', 'General', 'General'],
    ['S45', 'instructions', 'Instructions & rules', 'Instructions & rules'],
    ['S46', 'memory', 'Memory', 'Memory'],
    ['S46', 'media', 'Media providers', 'Media providers'],
    ['S46', 'mcp', 'Spekin MCP', 'Spekin MCP'],
    ['S46', 'privacy', 'Privacy', 'Privacy'],
    ['S46', 'about', 'About', 'About'],
  ]) {
    await step(() => click(nav, 'button, a, [role=tab]'));
    await snap(screen, state, label, expect);
  }

  // ---- S47 Community, search
  await go('/community');
  await snap('S47', 'gallery', 'Community gallery', 'Try it now');
  await step(() => vis('[class*=card] , article', /Remix/).click({ timeout: 8000 }));
  await snap('S47', 'item', 'A community item');
  await go('/create');
  await step(async () => { await page.keyboard.press('Meta+k'); await settle(600); await page.keyboard.type('design', { delay: 40 }); });
  await snap('S47', 'search', 'Search and quick switcher');
  await page.keyboard.press('Escape');
  await page.evaluate(() => localStorage.clear());
  await go('/create');
  await snap('S47', 'rail-folded', 'Rail folded (first-run default)', 'What would you like to create?');
} catch (e) {
  fail('run: ' + e.message.split('\n')[0]);
} finally {
  await browser.close();
}
if (errors.length) fail('page errors: ' + errors.slice(0, 3).join(' | '));
writeFileSync(join(OUT, 'od-capture.json'), JSON.stringify(shots, null, 2) + '\n');
console.log(`${shots.length} PNG saved, home-path masks ${masked}, privacy check ${failed ? 'FAILED or incomplete (' + failed + ')' : 'passed on every PNG'}`);
process.exit(failed ? 1 : 0);
