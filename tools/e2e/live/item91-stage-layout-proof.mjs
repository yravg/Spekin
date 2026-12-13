// Item 91 browser proof: every stage of a demo, a native live project and a linked folder opens in the same shared
// stage layout (S65-S72) with the promoted parts, at 1440x900 and 390x844, with scrollbars shown, 0 page or console
// errors and 0 horizontal overflow. Read-only: it never writes to the project or the linked folder (no Save, Refresh,
// Unlink, Organise or Push is clicked).
// Aside review (14 Dec): it also proves Unlink (with its confirm, Keep pressed, never Unlink) on a native project with a
// folder, that a stage-bar click lands on the shared stage view for every type and stage, native Specification in the
// shared layout at 390, and, given an unlinked native project, that its "No folder linked" chip opens the S60 dialog.
// Live (tailnet) runs sign in first: PROOF_EMAIL and PROOF_CODE_FILE (a temporary person's sign-in code, 0600).
// PROOF_READONLY_LINK=1 opens the linked folder read-only: no Unlink is pressed, not even to see its confirm
// (use it for a real linked folder such as milestonium). Nothing in the proof writes to a project or a folder.
// Usage: node tools/e2e/live/item91-stage-layout-proof.mjs <base url> <native project id> <link id> [png dir] [unlinked native id]
//   e.g. node tools/e2e/live/item91-stage-layout-proof.mjs http://127.0.0.1:5491 a939643d-... milestonium /tmp/item91
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const { chromium } = createRequire(join(ROOT, 'package.json'))('@playwright/test');
const [base = 'http://127.0.0.1:5173', nativeId, linkId, out, bareNativeId] = process.argv.slice(2);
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
  if (process.env.PROOF_EMAIL && process.env.PROOF_CODE_FILE) {
    const code = readFileSync(process.env.PROOF_CODE_FILE, 'utf8').trim();
    const r = await page.request.post(base + '/__spekin/sign-in', {
      data: { email: process.env.PROOF_EMAIL, code, stay: false, device: 'item91 proof' },
      headers: { origin: base, 'sec-fetch-site': 'same-origin' },
    });
    if (!r.ok()) {
      console.log('sign-in refused: HTTP ' + r.status());
      process.exit(2);
    }
  }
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
          unlink: [...document.querySelectorAll('[data-feature="F722"] button')].some((b) => b.textContent.trim() === 'Unlink'),
          linked: Boolean(document.querySelector('.spk-path code')),
          shared: Boolean(document.querySelector('[data-source] .spk-stage-main')),
          // Each view tab has its own name (no "Deployment | Deployment").
          tabNames: [...document.querySelectorAll('[data-source] .spk-stage-main .sp-tabs [role="tab"]')].map((t) => t.textContent.replace(/\d+$/, '').trim()),
          // One left column on every type: the stage chat holding About this stage (F720), above the work at 390.
          column: Boolean(document.querySelector('[data-source] .sp-chat [data-feature="F720"]')),
          columnFirst: (() => {
            const a = document.querySelector('[data-source] .sp-chat')?.getBoundingClientRect();
            const b = document.querySelector('[data-source] .spk-stage-main')?.getBoundingClientRect();
            return Boolean(a && b && (window.innerWidth >= 1024 ? a.left < b.left : a.top < b.top));
          })(),
          sw: document.documentElement.scrollWidth,
          iw: window.innerWidth,
        };
      }, PARTS);
      checked++;
      const tag = `${w}x${h} ${t.kind} ${s}`;
      // Below 1024 px a native project's Planning, Specification and Design keep their approved phone screens
      // (S61 phone tabs and the interview, T01 Design); only errors and overflow are checked there.
      // Specification uses the shared layout at 390 too (Aside review, 14 Dec); Planning and Design keep theirs.
      const phoneOwn = w < 1024 && t.kind === 'native' && ['planning', 'design'].includes(s);
      if (phoneOwn) phoneScreens.push(`${tag}: ${m.screen ?? 'phone screen'}`);
      const want = t.kind === 'native' && s === 'planning' ? [SCREEN[s], 'S63'] : [SCREEN[s]];
      if (!phoneOwn && !want.includes(m.screen)) fail(`${tag}: screen ${m.screen}, want ${want.join(' or ')}`);
      if (!phoneOwn && m.source !== t.kind) fail(`${tag}: source ${m.source}`);
      if (!phoneOwn && m.missing.length) fail(`${tag}: missing parts ${m.missing.join(', ')}`);
      if (!phoneOwn && t.kind === 'linked' && !m.refresh) fail(`${tag}: no Refresh / Unlink (F722)`);
      if (!phoneOwn && !m.shared) fail(`${tag}: not the shared stage view (no .spk-stage-main)`);
      if (new Set(m.tabNames).size !== m.tabNames.length) fail(`${tag}: two view tabs share a name: ${m.tabNames.join(' | ')}`);
      if (!phoneOwn && !m.column) fail(`${tag}: the left column is not the stage chat with About (F720)`);
      if (!phoneOwn && !m.columnFirst) fail(`${tag}: the left column is not before the work`);
      if (!phoneOwn && t.kind !== 'demo' && m.linked && !m.unlink) fail(`${tag}: a folder is linked but there is no Unlink (F722)`);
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
    // 08 Deployment's status card: the folder path on one line with an ellipsis, the whole path as its tooltip, the branch under it.
    if (t.kind !== 'demo') {
      await page.goto(base + t.url('deploy') + (t.url('deploy').includes('?') ? '&' : '?') + 'tab=part', { waitUntil: 'networkidle' });
      await page.waitForTimeout(300);
      const card = await page.evaluate(() => {
        const c = document.querySelector('.rea-kv code.rea-path');
        if (!c) return null;
        const r = c.getBoundingClientRect();
        return { title: c.getAttribute('title'), text: c.textContent, height: r.height, line: parseFloat(getComputedStyle(c).lineHeight) || 16, sub: c.closest('.rea-kv')?.querySelector('em')?.textContent ?? '' };
      });
      // Linked's own status card names the branch only (the path is in the top bar); native shows the folder cell.
      if (!card) {
        if (t.kind === 'native') fail(`${w} ${t.kind}: 08 Deployment status card has no folder path cell`);
      } else {
        if (card.title !== card.text) fail(`${w} ${t.kind}: the folder path has no full-path tooltip`);
        if (card.height > card.line * 1.5) fail(`${w} ${t.kind}: the folder path wraps (${card.height}px)`);
        if (!card.sub.trim() || card.sub.trim() === 'No git') fail(`${w} ${t.kind}: no branch under the folder path (${card.sub})`);
      }
      checked++;
    }
    // Unlink asks first, the same on native and linked: open the confirm, press Keep, nothing changes.
    if (t.kind === 'native' || (t.kind === 'linked' && !process.env.PROOF_READONLY_LINK)) {
      await page.goto(base + t.url('frontend'), { waitUntil: 'networkidle' });
      const unlink = page.locator('[data-feature="F722"] button', { hasText: /^Unlink$/ }).first();
      if (await unlink.count()) {
        await unlink.click();
        const ask = page.locator('[role="alertdialog"][aria-label="Unlink this folder?"]');
        if (!(await ask.count())) fail(`${w} ${t.kind}: Unlink did not ask first`);
        else {
          await ask.getByRole('button', { name: 'Keep' }).click();
          if (await ask.count()) fail(`${w} ${t.kind}: Keep did not close the Unlink confirm`);
          if (!(await page.locator('.spk-path code').count())) fail(`${w} ${t.kind}: the folder was unlinked by Keep`);
        }
      } else fail(`${w} ${t.kind}: no Unlink on 04 Frontend`);
      checked++;
    }
    // The stage bar lands on the shared stage view for every stage (phone screens of native 01 and 03 excepted).
    await page.goto(base + t.url('frontend'), { waitUntil: 'networkidle' });
    for (const s of STAGES) {
      const phoneOwn = w < 1024 && t.kind === 'native' && ['planning', 'design'].includes(s);
      if (!(await page.locator('.sp-stagebar .sp-stage').count())) await page.goto(base + t.url('frontend'), { waitUntil: 'networkidle' });
      await page.locator(`.sp-stagebar .sp-stage[data-stage="${s}"]`).first().click();
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(300);
      const at = await page.evaluate(() => ({
        shared: Boolean(document.querySelector('[data-source] .spk-stage-main')),
        screen: document.querySelector('[data-source]')?.getAttribute('data-screen') ?? null,
        path: location.pathname + location.search,
      }));
      checked++;
      if (phoneOwn) continue;
      const want = t.kind === 'native' && s === 'planning' ? [SCREEN[s], 'S63'] : [SCREEN[s]];
      if (!at.shared || !want.includes(at.screen)) fail(`${w} ${t.kind} stage bar -> ${s}: ${at.path} is ${at.screen}, shared ${at.shared}`);
    }
  }
  // An unlinked native project: the "No folder linked" chip opens the S60 attach dialog on 08 Deployment.
  if (bareNativeId) {
    await page.goto(base + `/p/${bareNativeId}/frontend`, { waitUntil: 'networkidle' });
    await page.locator('.spk-path', { hasText: 'No folder linked' }).first().click();
    await page.waitForLoadState('networkidle');
    const dialog = page.getByRole('dialog', { name: 'Link its folder' });
    await dialog.waitFor({ timeout: 10000 }).catch(() => undefined);
    const at = await page.evaluate(() => location.pathname);
    if (!at.endsWith('/deploy') || !(await dialog.count())) fail(`${w} native: No folder linked opened ${at}, not the S60 dialog`);
    else await dialog.getByRole('button', { name: 'Cancel' }).click();
    checked++;
  }
  await page.close();
}
await browser.close();
console.log(`\n${checked} checks, ${failed} failed`);
if (phoneScreens.length) console.log('approved phone screens kept (errors and overflow checked only): ' + phoneScreens.join('; '));
process.exit(failed ? 1 : 0);
