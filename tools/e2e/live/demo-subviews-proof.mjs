// Usage: node tools/e2e/live/demo-subviews-proof.mjs <base url>  (a running app: npm run dev, or npm run app -- --prod).
// As a samples person through the gate: PROOF_EMAIL=<email> PROOF_CODE_FILE=<file with the passcode> ... <tailnet url>.
// SHOTS=<folder> keeps one screenshot per sub-view and panel.
// Every demo x stage x sub-view (URLs) and Design panel (clicks) at 1440x900: own name, the right screen, no Meranti
// artifact in a demo, 0 page errors, 0 console errors, 0 horizontal overflow.
import { chromium } from 'playwright';
import { readFileSync, mkdirSync } from 'node:fs';
import { guardLocal } from '../local-only.mjs';
const BASE = process.argv[2] ?? 'http://127.0.0.1:5197';
const code = process.env.PROOF_CODE_FILE ? readFileSync(process.env.PROOF_CODE_FILE, 'utf8').trim() : null;
const SHOTS = process.env.SHOTS; if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const S = await import(new URL('../../../docs/design/spekin-canvas/sample/meranti-yard.mjs', import.meta.url).href);
const MER = /R-DASH|Variance|variance|VarianceAlert|Meranti|meranti|(?<![A-Z])P-0[1-4]|Jacket|Hook-up|cost line|EAC|build 0412|inc-2-alerts|Alert drawer/;
const STAGES = ['planning', 'spec', 'design', 'frontend', 'backend', 'integration', 'testing', 'deploy'].map((s) => [s, null]);
const SUBS = [
  ['planning?artifact=pitch', 'S06'], ['planning?artifact=tickets', 'S15'], ['planning?artifact=ticket-T-05', 'S16'], ['planning?artifact=ticket-T-08', 'S16'],
  ...['simple', 'detailed', 'expert', 'deeper', 'principles', 'impact'].map((d) => ['spec?depth=' + d, 'S07']),
  ...['glossary', 'adrs', 'propose', 'contradiction', 'stale'].map((t) => ['spec/records?type=' + t, 'S19']),
  ...['md', 'yb', 'zip'].map((f) => ['spec/export?format=' + f, 'S25']),
  ...['contracts', 'detail', 'matrix', 'gate', 'fail', 'evidence'].map((v) => ['backend?view=' + v, 'S37']),
  ['design?artifact=canvas-step', 'S21'],
  ...['kit', 'tokens', 'gap', 'register', 'reuse', 'policy'].map((t) => ['design/system?tab=' + t, 'S14']),
  ...['models', 'next', 'ledger', 'limits'].map((s) => ['usage?section=' + s, 'S36']),
  ...['report', 'none', 'split', 'risk', 'prop'].map((r) => ['testing/report?rev=' + r, 'S18']),
  ['design?inbox=1', 'S20'], ['backend?inbox=1&moment=cap', 'S20'],
];
// Design panels, opened by the same click a person makes on the Design board.
const PANELS = (d) => [
  ['canvas', 'S29', { tab: d.board }], ['enhance', 'S41', { tab: 'F-03 ' + d.f03 }], ['style', 'S30', { tab: 'DESIGN.md' }],
  ['intake', 'S28', { btn: 'Import reference' }], ['targeted', 'S32', { btn: 'Ask on select' }], ['review', 'S33', { btn: 'Open review' }],
  ['handoff', 'S34', { btn: 'Hand off' }], ['genui', 'S38', { btn: 'Details' }],
];
const ids = ['meranti-yard', ...Object.keys(S.DEMO_PROJECTS)];
const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
// Nothing leaves this computer (OD-A12); the tailnet name the app is opened at is the one other host (OD-A13).
const outside = await guardLocal(ctx, [], { also: [new URL(BASE).hostname] });
const p = await ctx.newPage();
if (code) {
  const r = await p.request.post(BASE + '/__spekin/sign-in', { data: { email: process.env.PROOF_EMAIL, code, stay: false, device: 'proof' }, headers: { origin: BASE, 'sec-fetch-site': 'same-origin' } });
  console.log('signin', r.status());
}
let errs = []; p.on('pageerror', (e) => errs.push('pageerror ' + e.message)); p.on('console', (m) => m.type() === 'error' && errs.push('console ' + m.text()));
let bad = 0, n = 0; const counts = { stages: 0, subviews: 0, panels: 0 };
async function check(id, name, label, wantScreen, kind) {
  await p.locator('[data-screen]').first().waitFor({ timeout: 20000 }).catch(() => {});
  await p.waitForTimeout(120);
  const f = await p.evaluate(() => ({ path: location.pathname + location.search, text: document.body.innerText, screen: document.querySelector('[data-screen]')?.getAttribute('data-screen'), sw: document.documentElement.scrollWidth, iw: innerWidth }));
  const mer = id === 'meranti-yard' ? null : (f.text.match(MER)?.[0] ?? null);
  const screenOk = wantScreen ? f.screen === wantScreen : f.screen && f.screen !== 'NOTFOUND';
  const ok = f.path.startsWith('/p/' + id + '/') && f.text.includes(name) && screenOk && !mer && errs.length === 0 && f.sw <= f.iw + 2 && f.text.length > 400;
  n++; counts[kind]++;
  if (!ok) { bad++; console.log('FAIL', id, label, f.path, 'screen=' + f.screen + '/' + wantScreen, 'meranti=' + mer, 'sw=' + f.sw, 'len=' + f.text.length, errs.slice(0, 2).join(' | ')); }
  if (SHOTS && (kind !== 'stages')) await p.screenshot({ path: SHOTS + '/' + id + '-' + label.replace(/[^a-z0-9]+/gi, '_') + '.png' });
}
for (const id of ids) {
  const demo = S.DEMO_PROJECTS[id];
  const name = demo ? demo.PROJECT.name : 'Meranti Yard';
  const d = demo ? { board: demo.design.board, f03: demo.design.frames.f03.name } : { board: 'Variance flows', f03: 'Variance table' };
  for (const [sub, scr] of [...STAGES, ...SUBS]) {
    errs = [];
    await p.goto(BASE + '/p/' + id + '/' + sub, { waitUntil: 'networkidle' });
    await check(id, name, sub, scr, scr ? 'subviews' : 'stages');
  }
  for (const [label, scr, how] of PANELS(d)) {
    errs = [];
    await p.goto(BASE + '/p/' + id + '/design', { waitUntil: 'networkidle' });
    await p.locator('[data-screen="S35"]').waitFor({ timeout: 20000 }).catch(() => {});
    try {
      if (how.tab) await p.locator('.sp-main').getByText(how.tab, { exact: true }).first().click({ timeout: 5000 });
      else await p.getByRole('button', { name: how.btn, exact: true }).first().click({ timeout: 5000 });
      await p.locator('[data-screen="' + scr + '"]').waitFor({ timeout: 8000 });
    } catch (e) { errs.push('click ' + label + ': ' + String(e.message).split('\n')[0]); }
    await check(id, name, 'design>' + label, scr, 'panels');
  }
}
await b.close();
if (outside.length) { bad++; console.log('FAIL requests left this computer:', outside.slice(0, 3).join(' ')); }
console.log(`${bad ? bad + '/' + n + ' FAIL' : 'ALL ' + n + ' PASS'} · ${ids.length} projects · stages ${counts.stages}, sub-views ${counts.subviews}, panels ${counts.panels} · 1440x900, 0 errors, 0 overflow`);
process.exit(bad ? 1 : 0);
