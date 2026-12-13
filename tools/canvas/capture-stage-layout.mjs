// Item 91 (boards S65-S72, and S64 redrawn inside the shared layout): capture the shared stage layout of the
// running SAMPLE app as board markup. No hand drawing: each state is the app's own `.sp-app` markup for a
// fictional sample project (demo Meranti Yard, native Meranti Live, linked Meranti site), written to
// docs/design/spekin-canvas/stage-layout/captures.json, which boards-stage-layout.mjs and boards-organiser.mjs
// read. The approved design is the 8 frames of the Spekin project "Spekin" (docs/design/shared-stage-layout/);
// these boards record what was built from them, so the state gate holds every later change to them.
//
// Usage (sample mode only; never a live data folder):
//   npm run dev -w @spekin/web -- --port 5191 --strictPort
//   APP_URL=http://127.0.0.1:5191 node tools/canvas/capture-stage-layout.mjs
//   npm run canvas:build && npm run sync:design
// PRIVACY: every capture is scanned for the OS user name, the home path and e-mail addresses; any hit fails.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, userInfo } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { STAGE_LAYOUT_STATES } from './stage-layout-states.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const { chromium } = createRequire(join(ROOT, 'package.json'))('@playwright/test');
const APP = (process.env.APP_URL || 'http://127.0.0.1:5191').replace(/\/$/, '');
const OUT = join(ROOT, 'docs/design/spekin-canvas/stage-layout');

const user = userInfo().username;
const bad = [new RegExp('\\b' + user + '\\b', 'i'), new RegExp(homedir().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), /[\w.+-]+@[\w-]+\.[\w.]+/];

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const out = {};
let failed = 0;
// S64 (Organise tab) is redrawn inside the shared layout from its own gate click paths.
const s64 = JSON.parse(readFileSync(join(ROOT, 'tools/harness/paths/S64.json'), 'utf8'));
const ALL = [...STAGE_LAYOUT_STATES, ...Object.entries(s64.states).map(([state, v]) => ({ board: 'S64', state, steps: v.steps }))];
for (const s of ALL) {
  for (const step of s.steps) {
    if (step.goto) await page.goto(APP + step.goto, { waitUntil: 'networkidle' });
    else if (step.click) await page.locator(step.click).first().click();
    else if (step.wait) await page.waitForSelector(step.wait, { timeout: 15000 });
    else if (step.press) await page.keyboard.press(step.press);
    else if (step.type) await page.locator(step.type[0]).first().fill(step.type[1]);
  }
  await page.waitForTimeout(300);
  const html = await page.evaluate(() => {
    const app = document.querySelector('.sp-app');
    // Focus rings and hover are not part of a board.
    document.activeElement instanceof HTMLElement && document.activeElement.blur();
    return app ? app.outerHTML : '';
  });
  const hit = bad.find((r) => r.test(html.replace(/\/Users\/you\//g, '')));
  if (!html || hit) {
    console.log('FAIL', s.board, s.state, hit ? 'privacy: ' + hit : 'no .sp-app');
    failed++;
    continue;
  }
  (out[s.board] ??= {})[s.state] = html;
  console.log('ok', s.board, s.state, html.length + ' chars');
}
await browser.close();
if (errors.length) {
  console.log('page errors:', errors.slice(0, 5));
  failed++;
}
// The app's own sheet (apps/web/src/app.css) styles parts of this markup; the boards inline it, without the
// rules for html, body and #root (the board page has its own).
out.css = readFileSync(join(ROOT, 'apps/web/src/app.css'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|\n)\s*(html, body, #root|body|#root)\s*\{[^}]*\}/g, '$1');
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'captures.json'), JSON.stringify(out, null, 1) + '\n');
console.log(failed ? failed + ' failed' : 'captured ' + ALL.length + ' states');
process.exit(failed ? 1 : 0);
