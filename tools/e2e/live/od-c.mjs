// OD-C1 to OD-C7 "OpenDesign's screens in Spekin": live proof (docs/handoff/opendesign-parity.md).
// Drives the real OpenDesign workspace screens, mounted unchanged by apps/web/vite-od.ts, in a headless
// browser against a running live app, and checks what the owner's screenshots show.
// Run: npm run app   (in another terminal; needs claude on PATH for the onboarding CLI test), then
//      APP_URL=http://127.0.0.1:5173 node tools/e2e/live/od-c.mjs
// Screenshots: tools/e2e/out/od-c-*.png
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { guardLocal } from '../local-only.mjs';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const { chromium } = createRequire(join(ROOT, 'package.json'))('@playwright/test');
const OUT = join(ROOT, 'tools/e2e/out');
mkdirSync(OUT, { recursive: true });
const APP = (process.env.APP_URL || 'http://127.0.0.1:5173').replace(/\/$/, '');
// These may answer with an error by design: vela/status (503) and the cloud message center (502) with SPEKIN_CLOUD=off, the AMR model
// catalog is empty in OD-C8 phase 1, and /api/github/spekin is OD-C10. OD-C8 has its own proof: od-c8.mjs.
const ALLOWED_HTTP = [/\/od\/api\/integrations\/vela\/status$/, /\/od\/api\/integrations\/vela\/message-center-public\/messages$/, /\/od\/api\/amr\/models$/, /\/api\/github\/spekin$/];

let failed = 0;
const check = (ok, what) => {
  console.log((ok ? 'PASS  ' : 'FAIL  ') + what);
  if (!ok) failed++;
};
const browser = await chromium.launch({ args: ['--disable-gpu'] });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
// OD-A13: nothing leaves this computer. APP_URL may be the app's tailnet name, which is let through.
const outside = await guardLocal(context, [], { also: [new URL(APP).hostname] });
const page = await context.newPage();
const pageErrors = [];
// Last status per path: a call that failed while the engine was starting and then succeeded is not a failure.
const lastStatus = new Map();
page.on('pageerror', (e) => pageErrors.push(e.message.slice(0, 200)));
page.on('response', (r) => {
  const path = r.url().replace(APP, '').split('?')[0];
  if (!path.startsWith('/@') && !ALLOWED_HTTP.some((re) => re.test(path))) lastStatus.set(path, r.status());
});
const text = async () => (await page.innerText('body')).replace(/\s+/g, ' ');
const has = async (...words) => {
  const t = await text();
  return words.filter((w) => !t.includes(w));
};
const open = async (path) => {
  await page.goto(APP + path, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(4000);
};
const shot = (name) => page.screenshot({ path: join(OUT, 'od-c-' + name + '.png') });
const noBrand = async (where) => check(!/Open ?Design/.test(await text()), where + ': no "OpenDesign" in visible text (audit C1)');

try {
  // First run: OpenDesign's onboarding, choosing a local CLI (the owner's "Local AI" path).
  await open('/create');
  if ((await text()).includes('Local AI')) {
    await page.getByText('Local AI').first().click();
    await page.waitForTimeout(2000);
    await page.getByText('Claude Code').first().click();
    for (let i = 0; i < 60 && (await text()).includes('Testing connection'); i++) await page.waitForTimeout(2000);
    await shot('0-onboarding-cli');
    await page.getByRole('button', { name: /continue/i }).last().click();
    await page.waitForTimeout(4000);
  }

  // OD-C1 rail and top bar, OD-C2 home composer. A fresh install starts with the rail folded (OpenDesign's
  // default); the owner's screenshots show it open, so open it with OpenDesign's own toggle.
  if ((await has('Design systems')).length) {
    await page.locator('button').first().click();
    await page.waitForTimeout(800);
  }
  for (let i = 0; i < 10 && (await has('Invite')).length; i++) await page.waitForTimeout(1000);
  await shot('1-create');
  check((await has('What would you like to create?', 'Good work starts here', 'Working directory', 'Prototype', 'Motion design', 'Slide deck', 'More')).length === 0, 'OD-C2 /create: heading, composer, working directory and kind chips');
  check((await has('Home', 'Community', 'All projects', 'Design systems', 'Plugins', 'Settings', 'Invite')).length === 0, 'OD-C1 rail and top bar: Home, Community, All projects, Design systems, Plugins, Settings, Invite');
  await noBrand('/create');
  await page.getByText('Working directory').first().click();
  await page.waitForTimeout(800);
  // Recent folders appears once a folder has been used; a fresh data folder has none.
  check((await has('Choose folder')).length === 0, 'OD-C2 Working directory menu: Choose folder (Recent folders once one was used)');
  await shot('2-working-directory');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^More/ }).first().click();
  await page.waitForTimeout(800);
  const kinds = await has('Document', 'Image', 'Website clone', 'HyperFrames', 'WebGL', 'Live artifact', 'Video', 'Audio');
  check(kinds.length === 0, 'OD-C2 More menu: Document, Image, Website clone, HyperFrames, WebGL, Live artifact, Video, Audio' + (kinds.length ? ' (missing ' + kinds.join(', ') + ')' : ''));
  await shot('3-more-kinds');
  await page.keyboard.press('Escape');

  await open('/design-systems');
  await shot('4-design-systems');
  check((await has('Design systems', 'Your systems', 'Official presets', 'Create')).length === 0, 'OD-C3 /design-systems: Your systems, Official presets, Create');
  await noBrand('/design-systems');

  await open('/plugins');
  await shot('5-plugins');
  check((await has('Plugins', 'Expert suites', 'Skills', 'Add')).length === 0, 'OD-C4 /plugins: Expert suites, Skills, Add');
  // Plugin cards are content from the daemon's registry; OpenDesign's own plugins describe themselves by name.

  await open('/settings');
  await shot('6-settings');
  const sections = await has('Back to home', 'Models & providers', 'General', 'Instructions & rules', 'Memory', 'Media providers', 'Spekin MCP', 'Privacy', 'About', 'Local CLI', 'API providers', 'Rescan', 'Available CLIs');
  check(sections.length === 0, 'OD-C5 /settings: 8 sections, Local CLI and API providers, Rescan, Available CLIs' + (sections.length ? ' (missing ' + sections.join(', ') + ')' : ''));
  await noBrand('/settings');

  await open('/community');
  await shot('7-community');
  check((await has('Community', 'Prototype', 'Slides')).length === 0, 'OD-C6 /community: gallery with kind filters');
  // Community cards name their real author; OpenDesign's own templates keep that credit, so no brand check here.

  await open('/');
  check((await page.locator('.int-app').count()) === 1, 'Spekin keeps / (S27 Projects home) while D-OD-2 is open');

  check(outside.length === 0, 'OD-A13 0 requests to another computer' + (outside.length ? ': ' + [...new Set(outside)].slice(0, 4).join(', ') : ''));
  check(pageErrors.length === 0, '0 page errors' + (pageErrors.length ? ': ' + pageErrors.slice(0, 3).join(' | ') : ''));
  const bad = [...lastStatus].filter(([, st]) => st >= 400).map(([p, st]) => st + ' ' + p);
  check(bad.length === 0, 'no unexpected HTTP errors' + (bad.length ? ': ' + bad.slice(0, 6).join(', ') : ''));
} catch (e) {
  check(false, 'run: ' + e.message.split('\n')[0]);
} finally {
  await browser.close();
}
console.log(failed ? failed + ' check(s) failed' : 'all checks passed');
process.exit(failed ? 1 : 0);
