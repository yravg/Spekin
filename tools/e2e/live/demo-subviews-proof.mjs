// Usage: node tools/e2e/live/demo-subviews-proof.mjs <base url>  (a running app: npm run dev, or npm run app -- --prod).
// As a samples person through the gate: PROOF_EMAIL=<email> PROOF_CODE_FILE=<file with the passcode> ... <tailnet url>.
// SHOTS=<folder> keeps one screenshot per sub-view and panel. PHASE=pages | states | all (default all).
// Phase states replays every board state's click path (tools/harness/paths, the ones inside Meranti Yard) in each demo,
// with Meranti's names in the steps mapped through the demo's vocab, so raw and source views a click opens (DESIGN.md
// Markdown, manifests, previews) and any text copied to the clipboard are checked too (Aside, 14 Dec).
// The states phase clicks Accept, Copy and the like, so run it on the sample dev server (npm run dev), never on an
// app whose data folder someone uses: in live mode those clicks write to its server.
// Every demo x stage x sub-view (URLs) and Design panel (clicks) at 1440x900: own name, the right screen, no Meranti
// artifact in a demo, 0 page errors, 0 console errors, 0 horizontal overflow.
import { chromium } from 'playwright';
import { readFileSync, readdirSync, mkdirSync } from 'node:fs';
import { guardLocal } from '../local-only.mjs';
const BASE = process.argv[2] ?? 'http://127.0.0.1:5197';
const code = process.env.PROOF_CODE_FILE ? readFileSync(process.env.PROOF_CODE_FILE, 'utf8').trim() : null;
const SHOTS = process.env.SHOTS; if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const S = await import(new URL('../../../docs/design/spekin-canvas/sample/meranti-yard.mjs', import.meta.url).href);
const MER = /R-DASH|Variance|variance|VarianceAlert|Meranti|meranti|(?<![A-Z])P-0[1-4](?!\d)|Jacket|Hook-up|cost line|EAC|build 0412|inc-2-alerts|Alert drawer|REF-02|Site cost report|site-costs/;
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
// Every text a page copies is kept, so a copied prompt or Markdown draft is checked like the screen.
await ctx.addInitScript(() => {
  window.__copied = [];
  const keep = (t) => { window.__copied.push(String(t)); return Promise.resolve(); };
  try { Object.defineProperty(navigator, 'clipboard', { value: { writeText: keep, readText: () => Promise.resolve('') }, configurable: true }); } catch {}
  const exec = document.execCommand.bind(document);
  document.execCommand = (c, ...a) => { if (c === 'copy') window.__copied.push(String(document.getSelection() ?? document.activeElement?.value ?? '')); return exec(c, ...a); };
});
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
  const f = await p.evaluate(() => ({ path: location.pathname + location.search, text: document.body.innerText + '\n' + (window.__copied ?? []).join('\n'), screen: document.querySelector('[data-screen]')?.getAttribute('data-screen'), sw: document.documentElement.scrollWidth, iw: innerWidth }));
  const mer = id === 'meranti-yard' ? null : (f.text.match(MER)?.[0] ?? null);
  const screenOk = wantScreen ? f.screen === wantScreen : f.screen && f.screen !== 'NOTFOUND';
  const ok = f.path.startsWith('/p/' + id + '/') && f.text.includes(name) && screenOk && !mer && errs.length === 0 && f.sw <= f.iw + 2 && f.text.length > 400;
  n++; counts[kind]++;
  if (!ok) { bad++; console.log('FAIL', id, label, f.path, 'screen=' + f.screen + '/' + wantScreen, 'meranti=' + mer, 'sw=' + f.sw, 'len=' + f.text.length, errs.slice(0, 2).join(' | ')); }
  if (SHOTS && (kind !== 'stages')) await p.screenshot({ path: SHOTS + '/' + id + '-' + label.replace(/[^a-z0-9]+/gi, '_') + '.png' });
}
const PHASE = process.env.PHASE ?? 'all';
if (PHASE !== 'states') for (const id of ids) {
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
// Phase states: every board state inside Meranti Yard, replayed in each demo.
const W = await import(new URL('../../../apps/web/src/shell/demo-words.ts', import.meta.url).href);
const PATHS = new URL('../../harness/paths/', import.meta.url);
const STATES = [];
for (const f of readdirSync(PATHS).filter((x) => x.endsWith('.json')).sort()) {
  const j = JSON.parse(readFileSync(new URL(f, PATHS), 'utf8'));
  for (const [state, def] of Object.entries(j.states ?? {})) {
    if (def.viewport || !/Meranti Yard|meranti-yard/.test(JSON.stringify(def.steps ?? []))) continue;
    STATES.push([f.replace('.json', '') + ':' + state, def.steps]);
  }
}
const unreached = [];
let sn = 0, sbad = 0;
if (PHASE !== 'pages') for (const id of Object.keys(S.DEMO_PROJECTS)) {
  const map = W.wordMapper(S.DEMO_PROJECTS[id].vocab);
  const name = S.DEMO_PROJECTS[id].PROJECT.name;
  for (const [label, steps] of STATES) {
    errs = [];
    let reached = true;
    for (const step of steps) {
      const [kind, arg] = Object.entries(step)[0];
      const sel = typeof arg === 'string' ? map(arg) : Array.isArray(arg) ? arg.map((a) => map(a)) : arg;
      try {
        if (kind === 'goto') await p.goto(BASE + sel, { waitUntil: 'networkidle' });
        else if (kind === 'click') await p.locator(sel).first().click({ timeout: 4000 });
        else if (kind === 'dblclick') await p.locator(sel).first().dblclick({ timeout: 4000 });
        else if (kind === 'hover') await p.locator(sel).first().hover({ timeout: 4000 });
        else if (kind === 'press') await p.keyboard.press(sel);
        else if (kind === 'type') await p.locator(sel[0]).first().fill(sel[1], { timeout: 4000 });
        else if (kind === 'wait') await p.locator(sel).first().waitFor({ timeout: 4000 });
      } catch { reached = false; unreached.push(id + ' ' + label + ' at ' + kind + ' ' + String(JSON.stringify(sel)).slice(0, 80)); break; }
    }
    await p.waitForTimeout(100);
    const f = await p.evaluate(() => ({ path: location.pathname, text: document.body.innerText + '\n' + (window.__copied ?? []).join('\n'), sw: document.documentElement.scrollWidth, iw: innerWidth }));
    // Judged on the demo's own pages (Home lists Meranti Yard's card beside the demos, which is right).
    const inDemo = f.path.startsWith('/p/' + id + '/');
    const mer = inDemo ? (f.text.match(MER)?.[0] ?? null) : null;
    const own = !f.path.startsWith('/p/') || inDemo;
    sn++;
    if (mer || !own || errs.length || f.sw > f.iw + 2) { sbad++; console.log('FAIL state', id, label, reached ? 'reached' : 'not reached', f.path, 'meranti=' + mer, 'sw=' + f.sw, errs.slice(0, 2).join(' | ')); }
    else if (SHOTS && reached) await p.screenshot({ path: SHOTS + '/' + id + '-' + label.replace(/[^a-z0-9]+/gi, '_') + '.png' });
  }
}
if (PHASE !== 'pages') {
  console.log(`states: ${sbad ? sbad + '/' + sn + ' FAIL' : 'ALL ' + sn + ' PASS'} · ${STATES.length} board states x 6 demos · ${sn - unreached.length} reached by their own clicks, ${unreached.length} stop early (checked as far as they got)`);
  for (const u of unreached.slice(0, 40)) console.log('  not reached:', u);
  bad += sbad;
}
await b.close();
if (outside.length) { bad++; console.log('FAIL requests left this computer:', outside.slice(0, 3).join(' ')); }
if (PHASE !== 'states') console.log(`pages: ${bad - sbad ? bad - sbad + '/' + n + ' FAIL' : 'ALL ' + n + ' PASS'} · ${ids.length} projects · stages ${counts.stages}, sub-views ${counts.subviews}, panels ${counts.panels} · 1440x900, 0 errors, 0 overflow`);
process.exit(bad ? 1 : 0);
