// Live proof after a deploy (item 92 / PR #187): the 7 demo cards on Home each open their own /p/<id>/design with
// their own data, and every demo's 8 stages draw at 1440x900 and 390x844 with 0 errors and 0 overflow.
//   node tools/e2e/live/ship-demos-proof.mjs <url>                       as this computer (full)
//   PROOF_EMAIL=<email> PROOF_CODE_FILE=<file> node ... <tailnet url>   as a samples person: also checks the read-only Home
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { guardLocal } from '../local-only.mjs';

const BASE = (process.argv[2] ?? 'http://127.0.0.1:5173').replace(/\/$/, '');
const code = process.env.PROOF_CODE_FILE ? readFileSync(process.env.PROOF_CODE_FILE, 'utf8').trim() : null;
const S = await import(new URL('../../../docs/design/spekin-canvas/sample/meranti-yard.mjs', import.meta.url).href);
const MER = /R-DASH|Variance|variance|VarianceAlert|Meranti|meranti|(?<![A-Z])P-0[1-4](?!\d)|Jacket|Hook-up|cost line|EAC|build 0412|inc-2-alerts|Alert drawer|REF-02|Site cost report|site-costs/;
const STAGES = ['planning', 'spec', 'design', 'frontend', 'backend', 'integration', 'testing', 'deploy'];
const DEMOS = ['meranti-yard', ...Object.keys(S.DEMO_PROJECTS)];
const VIEWS = [[1440, 900], [390, 844]];

const b = await chromium.launch();
let bad = 0, n = 0;
const fail = (...a) => { bad++; console.log('FAIL', ...a); };
for (const [w, h] of VIEWS) {
  const ctx = await b.newContext({ viewport: { width: w, height: h } });
  const outside = await guardLocal(ctx, [], { also: [new URL(BASE).hostname] });
  const p = await ctx.newPage();
  if (code) {
    const r = await p.request.post(BASE + '/__spekin/sign-in', { data: { email: process.env.PROOF_EMAIL, code, stay: false, device: 'proof' }, headers: { origin: BASE, 'sec-fetch-site': 'same-origin' } });
    if (r.status() !== 200) fail('signin', r.status());
  }
  let errs = [];
  p.on('pageerror', (e) => errs.push('pageerror ' + e.message));
  p.on('console', (m) => m.type() === 'error' && errs.push('console ' + m.text()));
  const facts = () => p.evaluate(() => ({ path: location.pathname, text: document.body.innerText, screen: document.querySelector('[data-screen]')?.getAttribute('data-screen'), sw: document.documentElement.scrollWidth, iw: innerWidth }));
  const settle = async () => { await p.locator('[data-screen]').first().waitFor({ timeout: 20000 }).catch(() => {}); await p.waitForTimeout(150); };
  const v = w + 'x' + h;

  // Home: the demo strip, and for a samples person the read-only Home (S77) with nothing of real work.
  await p.goto(BASE + '/'); await settle();
  const home = await facts();
  const cards = await p.locator('[data-demos] .int-card').count();
  // A full person's phone Home (LiveMobileHome) has no demo strip in its design; the cards are checked where Home draws them.
  const phoneFull = !code && w < 768 && cards === 0;
  if (phoneFull) console.log('NOTE', v, 'full Home on a phone has no demo strip (LiveMobileHome design); cards checked at desktop');
  else { n++; if (cards !== 7) fail(v, 'home cards', cards); }
  if (code) {
    n++;
    const s77 = home.screen === 'S77';
    const noWrite = (await p.getByRole('button', { name: /New project|Link a folder/ }).count()) === 0 && (await p.locator('textarea').count()) === 0;
    // S77's read-only note: "Samples only. You can open the demo projects; nothing you do is saved."
    const note = (await p.locator('.int-rempty').textContent().catch(() => '')) ?? '';
    const noteOk = note.includes('Samples only') && note.includes('nothing you do is saved');
    if (!s77 || !noWrite || !noteOk) fail(v, 'samples Home', 'screen=' + home.screen, 'noWrite=' + noWrite, 'note=' + note);
    else console.log(v, 'samples Home S77: "' + note + '", 7 cards, no composer, New project or Link a folder');
  }
  if (errs.length) fail(v, 'home errors', errs.slice(0, 2).join(' | '));

  // Each card, clicked from Home, opens its own /p/<id>/design with its own name and no Meranti artifact.
  for (let i = 0; i < cards; i++) {
    errs = [];
    await p.goto(BASE + '/'); await settle();
    await p.locator('[data-demos] .int-card').nth(i).click();
    await p.waitForURL(/\/p\/[^/]+\/design/, { timeout: 20000 }).catch(() => {});
    await settle();
    const f = await facts();
    const id = f.path.split('/')[2];
    const name = id === 'meranti-yard' ? S.PROJECT.name : S.DEMO_PROJECTS[id]?.PROJECT.name;
    const mer = id === 'meranti-yard' ? null : (f.text.match(MER)?.[0] ?? null);
    n++;
    if (!name || f.path !== '/p/' + id + '/design' || !f.text.includes(name) || mer || errs.length || f.sw > f.iw + 2) fail(v, 'card', i + 1, f.path, 'name=' + name, 'meranti=' + mer, 'sw=' + f.sw, errs.slice(0, 2).join(' | '));
    else console.log(v, 'card', i + 1, '->', f.path, name);
  }

  // Every demo, every stage.
  for (const id of DEMOS) {
    const name = id === 'meranti-yard' ? S.PROJECT.name : S.DEMO_PROJECTS[id].PROJECT.name;
    for (const st of STAGES) {
      errs = [];
      await p.goto(BASE + '/p/' + id + '/' + st); await settle();
      const f = await facts();
      const mer = id === 'meranti-yard' ? null : (f.text.match(MER)?.[0] ?? null);
      n++;
      if (!f.path.startsWith('/p/' + id + '/') || !f.screen || f.screen === 'NOTFOUND' || !f.text.includes(name) || mer || errs.length || f.sw > f.iw + 2 || f.text.length < 200)
        fail(v, id, st, f.path, 'screen=' + f.screen, 'meranti=' + mer, 'sw=' + f.sw + '/' + f.iw, 'len=' + f.text.length, errs.slice(0, 2).join(' | '));
    }
  }
  if (outside.length) fail(v, 'outside requests', outside.slice(0, 3).join(' '));
  await ctx.close();
}
await b.close();
console.log(bad ? `ship: ${bad} FAIL of ${n}` : `ship: ALL ${n} PASS · ${VIEWS.map((x) => x.join('x')).join(' and ')} · 7 cards + ${DEMOS.length} demos x ${STAGES.length} stages per view`);
process.exit(bad ? 1 : 0);
