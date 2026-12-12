// Live proof: Cmd/Ctrl+K > S36 from an own project and from a linked project opens the live usage page (S52) of
// your project; on the demo project it opens the demo usage page (S36). 0 page and console errors, 0 overflow.
//   node tools/e2e/live/s36-live-proof.mjs [base url] [own project id] [link id]
import { chromium } from 'playwright';
const BASE = (process.argv[2] || 'http://127.0.0.1:5173').replace(/\/$/, '');
const OWN = process.argv[3] || 'hatchpos';
const LINK = process.argv[4] || 'milestonium';
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
const p = await ctx.newPage();
const errs = [];
p.on('pageerror', (e) => errs.push(e.message));
p.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
const s36 = async (from, ready) => {
  await p.goto(BASE + from);
  await p.waitForSelector(ready, { timeout: 20000 });
  await p.keyboard.press('ControlOrMeta+k');
  const input = p.locator('[aria-label="Command palette"] input');
  await input.waitFor({ timeout: 5000 });
  await input.fill('S36');
  await p.waitForTimeout(300);
  await input.press('Enter');
  await p.waitForTimeout(1200);
  const u = new URL(p.url());
  return { path: u.pathname, r: u.searchParams.get('r'), screen: await p.locator('[data-screen]').first().getAttribute('data-screen').catch(() => null), overflow: await p.evaluate(() => document.documentElement.scrollWidth) };
};
let r = await s36('/p/' + OWN + '/planning', '[data-screen]');
ok(r.path === '/p/' + OWN + '/usage' && r.r === 'S52', `own project: S36 opens ${r.path}?r=${r.r} (screen ${r.screen})`);
ok(r.overflow <= 1442, 'own project usage: no overflow');
r = await s36('/l/' + LINK, '[data-screen="S59"][data-linked-project="ready"]');
ok(/^\/p\/[^/]+\/usage$/.test(r.path) && !r.path.includes('meranti-yard') && r.r === 'S52', `linked project: S36 opens ${r.path}?r=${r.r} (screen ${r.screen})`);
r = await s36('/p/meranti-yard/planning', '[data-screen]');
ok(r.path === '/p/meranti-yard/usage' && r.r === 'S36', `demo project: S36 stays the demo page ${r.path}?r=${r.r}`);
ok(errs.length === 0, `0 page and console errors (${errs.length}) ${errs.slice(0, 3).join(' | ')}`);
await b.close();
console.log(fails ? fails + ' check(s) failed' : 'S36 live proof passes');
process.exit(fails ? 1 : 0);
