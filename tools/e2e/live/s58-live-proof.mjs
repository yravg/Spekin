// Live app proof after S58 (run against the live checkout, `npm run app`, default http://127.0.0.1:5173):
// Projects home lists demo, own and linked projects; each kind opens; Cmd/Ctrl+K opens from each page and Enter on a
// screen number goes to that screen with r=<number>; the project bar shows the number-only chip. 0 page errors,
// 0 console errors, 0 px sideways overflow, at 1440x900 and 2040x936. The S58 window flow itself: tools/e2e/s58.mjs.
//   node tools/e2e/live/s58-live-proof.mjs [base url]
import { chromium } from 'playwright';

const BASE = (process.argv[2] || 'http://127.0.0.1:5173').replace(/\/$/, '');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };

const b = await chromium.launch();
for (const [w, h] of [[1440, 900], [2040, 936]]) {
  console.log(`-- ${w}x${h} ${BASE}`);
  const ctx = await b.newContext({ viewport: { width: w, height: h } });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  const overflow = async (where) => ok((await p.evaluate(() => document.documentElement.scrollWidth)) <= w + 2, 'no sideways overflow on ' + where);
  const palette = async (num, where) => {
    await p.keyboard.press('ControlOrMeta+k');
    const input = p.locator('[aria-label="Command palette"] input');
    const open = await input.waitFor({ timeout: 4000 }).then(() => true, () => false);
    ok(open, 'Cmd/Ctrl+K opens the palette on ' + where);
    if (!open) return;
    await input.fill(num);
    await input.press('Enter');
    await p.waitForTimeout(600);
    ok(new URL(p.url()).searchParams.get('r') === num, `Enter on ${num} opens it with r=${num} (${new URL(p.url()).pathname})`);
  };

  await p.goto(BASE + '/');
  await p.waitForSelector('[data-live-home="ready"]', { timeout: 20000 });
  const own = await p.locator('.int-card:not([data-demo])').count();
  const demo = await p.locator('[data-demos] .int-card[data-demo]').count();
  await p.click('button.int-nav:has-text("Projects")');
  await p.waitForSelector('[data-linked] [data-link]', { timeout: 10000 }).catch(() => {});
  const linked = await p.locator('[data-linked] [data-link]').count();
  ok(own > 0 && demo > 0 && linked > 0, `projects list own (${own}), demo (${demo}) and linked (${linked}) projects`);
  await p.goto(BASE + '/');
  await p.waitForSelector('[data-live-home="ready"]');
  await overflow('home');
  await palette('S27', 'Projects home');

  // demo project
  await p.goto(BASE + '/');
  await p.waitForSelector('[data-live-home="ready"]');
  await p.locator('[data-demos] .int-card[data-demo] .int-cn').first().click();
  await p.waitForURL(/\/p\/[^/]+\//, { timeout: 10000 });
  ok(/\/p\/meranti-yard\//.test(p.url()), 'demo card opens ' + new URL(p.url()).pathname);
  const demoChip = await p.locator('.sp-top [data-screen-chip]').first().innerText().catch(() => '');
  ok(/^[ST]\d\d$/.test(demoChip.trim()), 'demo project bar shows the chip ' + demoChip);
  await overflow('demo project');
  await palette('S05', 'the demo project');
  ok((await p.locator('.sp-top [data-screen-chip]').first().getAttribute('data-screen-chip')) === 'S05', 'S05 page shows chip S05');

  // own project
  await p.goto(BASE + '/');
  await p.waitForSelector('[data-live-home="ready"]');
  await p.locator('.int-card:not([data-demo]) .int-cn').first().click();
  await p.waitForURL(/\/p\/[^/]+/, { timeout: 10000 });
  ok(!/meranti-yard/.test(p.url()), 'own project card opens ' + new URL(p.url()).pathname);
  await p.locator('.sp-top [data-screen-chip]').first().waitFor({ timeout: 10000 }).catch(() => {});
  const ownChip = await p.locator('.sp-top [data-screen-chip]').first().innerText().catch(() => '');
  ok(/^S5\d$/.test(ownChip.trim()), 'own project bar shows its live screen number ' + ownChip);
  await overflow('own project');
  await palette('S36', 'an own project');

  // linked project (S59), when one is linked on this computer
  if (linked) {
    await p.goto(BASE + '/');
    await p.waitForSelector('[data-live-home="ready"]');
    await p.click('button.int-nav:has-text("Projects")');
    await p.locator('[data-linked] [data-link] .int-cn').first().click();
    const at = await p.waitForSelector('[data-screen="S59"][data-linked-project="ready"]', { timeout: 15000 }).then(() => true, () => false);
    ok(at, 'linked folder opens S59 at ' + new URL(p.url()).pathname);
    await overflow('linked project');
    await palette('S05', 'a linked project');
  }
  ok(errs.length === 0, `0 page and console errors (${errs.length}) ${errs.slice(0, 3).join(' | ')}`);
  await ctx.close();
}
await b.close();
console.log(fails ? fails + ' check(s) failed' : 'live proof passes');
process.exit(fails ? 1 : 0);
