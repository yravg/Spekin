// S58 click flow in a real browser: screen chip, favourite star, Cmd/Ctrl+K, Shift+Enter floating window, drag,
// resize, maximise, dock right, minimise to the dock, restore, close, and a reload that reopens the front window.
// Asserts 0 page errors and 0 horizontal overflow at each width.
//   node tools/e2e/s58.mjs [base url] [page path]      (defaults: http://127.0.0.1:5181, the demo S05 page)
//   WIDTHS=1440x900,2040x936 node tools/e2e/s58.mjs http://127.0.0.1:5173 /p/<project>/planning
import { chromium } from 'playwright';

const BASE = (process.argv[2] || 'http://127.0.0.1:5181').replace(/\/$/, '');
const PAGE = process.argv[3] || '/p/meranti-yard/planning?artifact=decisions';
const WIDTHS = (process.env.WIDTHS || '1440x900,2040x936').split(',').map((s) => s.split('x').map(Number));
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };

const b = await chromium.launch();
for (const [w, h] of WIDTHS) {
  console.log(`-- ${w}x${h} ${BASE}${PAGE}`);
  const ctx = await b.newContext({ viewport: { width: w, height: h } });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  await p.goto(BASE + PAGE);
  const chip = p.locator('.sp-top [data-screen-chip]').first();
  await chip.waitFor({ timeout: 15000 });
  const n = await chip.getAttribute('data-screen-chip');
  ok(/^[ST]\d\d$/.test(n || '') && (await chip.innerText()).trim() === n, `chip shows the number only (${n})`);
  ok((await p.title()).startsWith(n + ' '), `tab title starts with ${n}: "${await p.title()}"`);
  await chip.click();
  ok((await chip.getAttribute('aria-label'))?.includes('copied'), 'chip click copies the link');
  const star = p.locator('.sp-top .sp-star');
  const was = await star.getAttribute('aria-pressed');
  await star.click();
  ok((await star.getAttribute('aria-pressed')) !== was, 'star toggles aria-pressed');
  if (was === 'false') { // starred now: it shows under Favourites
    await p.keyboard.press('ControlOrMeta+k');
    ok((await p.locator('[aria-label="Command palette"] [role="group"][aria-label="Favourites"]').innerText()).includes(n), 'Cmd/Ctrl+K lists it under Favourites');
    await p.keyboard.press('Escape');
  }
  await star.click(); // back as it was
  // Cmd/Ctrl+K, type S36, Shift+Enter
  await p.keyboard.press('ControlOrMeta+k');
  const input = p.locator('[aria-label="Command palette"] input');
  await input.waitFor();
  await input.fill('S36');
  await input.press('Shift+Enter');
  const win = p.locator('section.spk-win[data-win="S36"]');
  await win.waitFor({ timeout: 5000 });
  await p.waitForTimeout(400); // the 180 ms open animation
  ok(new URL(p.url()).searchParams.get('r') === 'S36', 'link carries r=S36 for the front window');
  ok((await p.locator('.sp-top [data-screen-chip]').first().getAttribute('data-screen-chip')) === n, 'page under the window is unchanged');
  const r0 = await win.boundingBox();
  const hd = (await win.locator('.spk-win-h .sp-scr').boundingBox());
  await p.mouse.move(hd.x + 10, hd.y + 5); await p.mouse.down(); await p.mouse.move(hd.x - 90, hd.y + 55, { steps: 5 }); await p.mouse.up();
  const r1 = await win.boundingBox();
  ok(Math.round(r1.x - r0.x) === -100 && Math.round(r1.y - r0.y) === 50, `drag moves the window by -100,50 (${Math.round(r1.x - r0.x)},${Math.round(r1.y - r0.y)})`);
  const g = await win.locator('.spk-win-grip').boundingBox();
  await p.mouse.move(g.x + 5, g.y + 5); await p.mouse.down(); await p.mouse.move(g.x + 85, g.y + 65, { steps: 5 }); await p.mouse.up();
  const r2 = await win.boundingBox();
  ok(Math.round(r2.width - r1.width) === 80, `corner resizes the width by 80 (${Math.round(r2.width - r1.width)})`);
  await p.locator('[aria-label="Maximise S36 Models and usage"]').click();
  const r3 = await win.boundingBox();
  ok(Math.round(r3.width) === w && Math.round(r3.y) === 48, `maximise fills the work area (${Math.round(r3.width)}x${Math.round(r3.height)} at y ${Math.round(r3.y)})`);
  await p.locator('[aria-label="Restore S36 Models and usage"]').click();
  await p.locator('[aria-label="Dock S36 Models and usage on the right"]').click();
  const r4 = await win.boundingBox();
  ok(Math.round(r4.x + r4.width) === w && Math.round(r4.y) === 48, `dock puts it on the right (x ${Math.round(r4.x)}, w ${Math.round(r4.width)})`);
  await p.locator('[aria-label="Undock S36 Models and usage"]').click();
  await p.locator('[aria-label="Minimise S36 Models and usage"]').click();
  ok((await win.count()) === 0 && (await p.locator('.spk-dock').innerText()).includes('S36'), 'minimise sends it to the dock');
  await p.locator('.spk-dock-w').click();
  const r5 = await win.boundingBox();
  ok(Math.round(r5.x) === Math.round(r2.x) && Math.round(r5.width) === Math.round(r2.width), 'restore brings back the last size and place');
  ok((await p.evaluate(() => document.documentElement.scrollWidth)) <= w + 2, 'no horizontal overflow');
  // Reload with r=S36 reopens the front window
  await p.reload();
  await p.waitForTimeout(400);
  await p.locator('section.spk-win[data-win="S36"]').waitFor({ timeout: 10000 }).catch(() => {});
  ok((await p.locator('section.spk-win[data-win="S36"]').count()) === 1, 'reload reopens the front window from r=');
  await p.locator('[aria-label="Close S36 Models and usage"]').click();
  ok((await p.locator('section.spk-win').count()) === 0 && new URL(p.url()).searchParams.get('r') !== 'S36', 'close removes it and the link goes back');
  ok(errs.length === 0, `0 page errors (${errs.length}) ${errs.slice(0, 3).join(' | ')}`);
  await ctx.close();
}
await b.close();
console.log(fails ? fails + ' check(s) failed' : 'all S58 checks pass');
process.exit(fails ? 1 : 0);
