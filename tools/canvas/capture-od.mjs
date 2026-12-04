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
// S48 (5 Dec 2026, after OD-C16): `--1024` captures only board S48 at 1024x768 (rail open) and one state at 1023x768
// (rail folded), and MEASURES each one: rail width, main panel left >= rail right (0 overlap), no sideways scroll,
// 0 page errors. It replaces S48-*.png and the S48 rows of od-capture.json only; the 1440 captures stay as they are.
// The numbers go to project/od/S48-measure.json and the console.
//   APP_URL=http://127.0.0.1:9283 node tools/canvas/capture-od.mjs --1024
// PRIVACY: before every PNG the visible text, input values and page title are scanned for the OS user name, the
// home path, /Users/ or /home/, e-mail addresses and tokens; the capture fails (exit 1, PNG deleted) on any hit. The
// workspace directory must be empty or carry a "(sample)" name. Needs chromium (npx playwright install chromium).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, userInfo } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const { chromium } = createRequire(join(ROOT, 'package.json'))('@playwright/test');
const OUT = join(ROOT, 'docs/design/spekin-canvas/project/od');
const APP = (process.env.APP_URL || 'http://127.0.0.1:5173').replace(/\/$/, '');
const W1024 = process.argv.includes('--1024');
mkdirSync(OUT, { recursive: true });
const KEEP = W1024 && existsSync(join(OUT, 'od-capture.json')) ? JSON.parse(readFileSync(join(OUT, 'od-capture.json'), 'utf8')).filter((s) => s.screen !== 'S48') : [];
for (const f of readdirSync(OUT)) if (W1024 ? /^S48-/.test(f) : f.endsWith('.png') || f === 'od-capture.json') rmSync(join(OUT, f));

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
const page = await (await browser.newContext({ viewport: W1024 ? { width: 1024, height: 768 } : { width: 1440, height: 900 }, reducedMotion: 'reduce' })).newPage();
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
    await page.mouse.move(Math.round(page.viewportSize().width / 2), page.viewportSize().height - 10);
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

// ---- S48 (OD-C16): OpenDesign at 1024 with the rail open, and folded at 1023.
const measures = [];
async function railOpen() {
  // OD-C15's test: a rail button counts as open when it is opaque and on top where it is drawn.
  return page.evaluate(() => {
    const e = [...document.querySelectorAll('[data-testid="entry-nav-home"]')].find((x) => x.getBoundingClientRect().width);
    if (!e) return false;
    const b = e.getBoundingClientRect();
    return getComputedStyle(e).opacity !== '0' && e.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
  });
}
async function openRail() {
  if (!(await railOpen())) {
    await page.locator('[aria-label="Expand sidebar"]:visible').first().click({ timeout: 8000 });
    for (let i = 0; i < 10 && !(await railOpen()); i++) await settle(300);
  }
  // OpenDesign animates the rail's grid track open (200 ms); wait until its width stops changing.
  for (let i = 0, last = -1; i < 20; i++) {
    const now = await page.evaluate(() => Math.round([...document.querySelectorAll('.entry-nav-rail')].map((r) => r.getBoundingClientRect().right).sort((a, b) => b - a)[0] || 0));
    if (now > 0 && now === last) break;
    last = now;
    await settle(150);
  }
}
async function measure(state) {
  const m = await page.evaluate(() => {
    const r = (e) => e && e.getBoundingClientRect();
    // The page can keep more than one .entry shell mounted: measure the one that is drawn.
    const entry = [...document.querySelectorAll('.entry')].find((e) => r(e).width > 0 && r(e).height > 0) || null;
    // Settings is OpenDesign's full page with its own left navigation (Back to home and the sections) in place of
    // the workspace rail: measure that navigation as the rail there.
    const settings = !entry && document.querySelector('.settings-page-shell .settings-sidebar');
    const railEl = settings || (entry && entry.querySelector('.entry-nav-rail'));
    const mainEl = settings ? document.querySelector('.settings-page-shell .settings-content') : entry && (entry.querySelector('.entry-main--scroll') || entry.querySelector('.entry-main'));
    const rail = r(railEl);
    const main = r(mainEl);
    const home = railEl && railEl.querySelector(settings ? '.settings-nav-item' : '[data-testid="entry-nav-home"]');
    const hb = r(home);
    const railVisible = !!(home && hb.width && getComputedStyle(home).opacity !== '0' && home.contains(document.elementFromPoint(hb.x + hb.width / 2, hb.y + hb.height / 2)));
    const ctrls = mainEl ? [...mainEl.querySelectorAll('button, a, input, textarea, [role=button]')].map(r).filter((b) => b.width && b.height && b.bottom > 0 && b.top < innerHeight) : [];
    const under = railVisible ? ctrls.filter((b) => b.left < rail.right && b.right > rail.left && b.top < rail.bottom && b.bottom > rail.top).length : 0;
    const se = document.scrollingElement;
    return {
      viewport: innerWidth + 'x' + innerHeight,
      rail: settings ? 'settings navigation' : 'workspace rail',
      railVisible,
      railWidth: railVisible ? Math.round(rail.width) : 0,
      railRight: railVisible ? Math.round(rail.right) : 0,
      mainLeft: main ? Math.round(main.left) : null,
      overlapPx: railVisible && main ? Math.max(0, Math.round(rail.right - main.left)) : 0,
      mainControls: ctrls.length,
      controlsUnderRail: under,
      scrollWidth: se.scrollWidth,
      innerWidth,
      sideways: se.scrollWidth > innerWidth + 2,
    };
  });
  m.pageErrors = errors.length;
  m.state = state;
  measures.push(m);
  const ok = m.mainLeft !== null && m.overlapPx === 0 && m.controlsUnderRail === 0 && !m.sideways && m.pageErrors === 0;
  console.log((ok ? 'MEAS  ' : 'FAIL  ') + `S48:${state} ${m.viewport} ${m.rail} ${m.railVisible ? 'open ' + m.railWidth + ' px (right ' + m.railRight + ')' : 'folded'}, main left ${m.mainLeft}, overlap ${m.overlapPx} px, ${m.controlsUnderRail} of ${m.mainControls} controls under the rail, scrollWidth ${m.scrollWidth} <= ${m.innerWidth}+2: ${!m.sideways}, page errors ${m.pageErrors}`);
  if (!ok) failed++;
}
async function capture1024() {
  const one = async (path, state, label, expect, rail = true) => {
    await go(path);
    if (rail) await step(openRail);
    await snap('S48', state, label, expect);
    await measure(state);
  };
  await one('/', 'home', 'Home, rail open', 'What would you like to create?');
  await one('/design-systems', 'design-systems', 'Design systems, rail open', 'No design systems yet');
  await one('/plugins', 'plugins', 'Plugins, rail open', 'Expert suites');
  // Settings has no workspace rail: its own navigation sits in the same place (measured as the rail).
  await one('/settings', 'settings', 'Settings, its navigation', 'Installed CLIs', false);
  await one('/community', 'community', 'Community, rail open', 'Try it now');
  // One pixel under the band: OpenDesign's own collapse takes over (RAIL_COLLAPSE_MAX = 1023), the rail folds
  // although it was left open.
  await page.setViewportSize({ width: 1023, height: 768 });
  await go('/');
  await snap('S48', 'folded-1023', 'Rail folded at 1023 px', 'What would you like to create?');
  await measure('folded-1023');
}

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

  if (W1024) await capture1024();
  else {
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
  }
} catch (e) {
  fail('run: ' + e.message.split('\n')[0]);
} finally {
  await browser.close();
}
if (errors.length) fail('page errors: ' + errors.slice(0, 3).join(' | '));
writeFileSync(join(OUT, 'od-capture.json'), JSON.stringify([...KEEP, ...shots], null, 2) + '\n');
if (W1024) writeFileSync(join(OUT, 'S48-measure.json'), JSON.stringify(measures, null, 2) + '\n');
console.log(`${shots.length} PNG saved, home-path masks ${masked}, privacy check ${failed ? 'FAILED or incomplete (' + failed + ')' : 'passed on every PNG'}`);
process.exit(failed ? 1 : 0);
