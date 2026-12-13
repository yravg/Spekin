// Item 91 browser proof: every stage of a demo, a native live project and a linked folder opens in the same shared
// stage layout (S65-S72) with the promoted parts, at 1440x900 and 390x844, with scrollbars shown, 0 page or console
// errors and 0 horizontal overflow. Read-only: it never writes to the project or the linked folder (no Save, Refresh,
// Unlink, Organise or Push is clicked).
// Usage: node tools/e2e/live/item91-stage-layout-proof.mjs <base url> <native project id> <link id> [png dir]
//   e.g. node tools/e2e/live/item91-stage-layout-proof.mjs http://127.0.0.1:5491 a939643d-... milestonium /tmp/item91
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const { chromium } = createRequire(join(ROOT, 'package.json'))('@playwright/test');
const [base = 'http://127.0.0.1:5173', nativeId, linkId, out] = process.argv.slice(2);
if (!nativeId || !linkId) {
  console.log('usage: item91-stage-layout-proof.mjs <base url> <native project id> <link id> [png dir]');
  process.exit(2);
}
if (out) mkdirSync(out, { recursive: true });

const STAGES = ['planning', 'spec', 'design', 'frontend', 'backend', 'integration', 'testing', 'deploy'];
const SCREEN = Object.fromEntries(STAGES.map((s, i) => [s, 'S' + (65 + i)]));
const TYPES = [
  { kind: 'demo', url: (s) => `/p/meranti-yard/${s}?view=stage` },
  { kind: 'native', url: (s) => `/p/${nativeId}/${s}` },
  { kind: 'linked', url: (s) => `/l/${linkId}?stage=${s}` },
];
// F715 Files tab, F717 path/branch chips, F718 Readiness inspector, F719 Tasks card, F720 About this stage,
// F721 source badge; F722 Refresh / Unlink only when a folder is linked. F716 (viewer) is checked by opening a file.
const PARTS = ['F715', 'F717', 'F718', 'F719', 'F720', 'F721'];

// Headless Chromium hides scrollbars by default; the proof shows them so an overflow is visible.
const browser = await chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] });
let failed = 0;
let checked = 0;
const phoneScreens = [];
const fail = (what) => {
  failed++;
  console.log('FAIL', what);
};
for (const [w, h] of [[1440, 900], [390, 844]]) {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push('console: ' + m.text()));
  for (const t of TYPES) {
    for (const s of STAGES) {
      errors.length = 0;
      await page.goto(base + t.url(s), { waitUntil: 'networkidle' });
      await page.waitForSelector('[data-source] .sp-top', { timeout: 15000 }).catch(() => undefined);
      await page.waitForTimeout(400);
      const m = await page.evaluate((parts) => {
        const root = document.querySelector('[data-source]');
        return {
          screen: root?.getAttribute('data-screen') ?? null,
          source: root?.getAttribute('data-source') ?? null,
          missing: parts.filter((f) => !document.querySelector(`[data-feature="${f}"]`)),
          refresh: Boolean(document.querySelector('[data-feature="F722"]')),
          sw: document.documentElement.scrollWidth,
          iw: window.innerWidth,
        };
      }, PARTS);
      checked++;
      const tag = `${w}x${h} ${t.kind} ${s}`;
      // Below 1024 px a native project's Planning, Specification and Design keep their approved phone screens
      // (S61 phone tabs and the interview, T01 Design); only errors and overflow are checked there.
      const phoneOwn = w < 1024 && t.kind === 'native' && ['planning', 'spec', 'design'].includes(s);
      if (phoneOwn) phoneScreens.push(`${tag}: ${m.screen ?? 'phone screen'}`);
      const want = t.kind === 'native' && s === 'planning' ? [SCREEN[s], 'S63'] : [SCREEN[s]];
      if (!phoneOwn && !want.includes(m.screen)) fail(`${tag}: screen ${m.screen}, want ${want.join(' or ')}`);
      if (!phoneOwn && m.source !== t.kind) fail(`${tag}: source ${m.source}`);
      if (!phoneOwn && m.missing.length) fail(`${tag}: missing parts ${m.missing.join(', ')}`);
      if (!phoneOwn && t.kind === 'linked' && !m.refresh) fail(`${tag}: no Refresh / Unlink (F722)`);
      if (m.sw > m.iw + 2) fail(`${tag}: horizontal overflow ${m.sw} > ${m.iw}`);
      if (errors.length) fail(`${tag}: ${errors.length} errors: ${errors.slice(0, 2).join(' | ')}`);
      if (out) await page.screenshot({ path: join(out, `${w}-${t.kind}-${s}.png`) });
      if (!failed) process.stdout.write('.');
    }
    // F716: open the Files tab of 04 Frontend, then the first file, in the document viewer.
    await page.goto(base + t.url('frontend'), { waitUntil: 'networkidle' });
    await page.locator('.spk-files-tab').first().click();
    await page.locator('.lp-fz-vtab', { hasText: 'Find Files' }).first().click().catch(() => undefined);
    const file = page.locator('.lp-fz-list .lp-file').first();
    if (await file.count()) {
      await file.click();
      await page.waitForSelector('[data-feature="F716"]', { timeout: 10000 }).catch(() => fail(`${w} ${t.kind}: viewer F716 did not open`));
    } else if (t.kind !== 'native') fail(`${w} ${t.kind}: no file in the Files tab`);
    checked++;
  }
  await page.close();
}
await browser.close();
console.log(`\n${checked} checks, ${failed} failed`);
if (phoneScreens.length) console.log('approved phone screens kept (errors and overflow checked only): ' + phoneScreens.join('; '));
process.exit(failed ? 1 : 0);
