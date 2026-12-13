// Item 94: renders every board page in every state (After: each state; Before) and checks it:
// 0 elements past the window or phone edge, 0 clipped panes, 0 page-wide sideways scroll, 0 broken images, 0 errors.
// node docs/design/canvas-review-features/render-frames.mjs <pages-dir with before/> <png-out-dir> [only]
// Exits 1 when any check fails.
import { chromium } from 'playwright';
import { readdirSync, mkdirSync } from 'node:fs';
const [dir, outDir, only] = process.argv.slice(2);
if (!dir || !outDir) throw new Error('usage: render-frames.mjs <pages-dir> <png-out-dir> [only]');
mkdirSync(outDir, { recursive: true });
const b = await chromium.launch();
const p = await (await b.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
const errs = [];
p.on('pageerror', (e) => errs.push(e.message));
p.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
let bad = 0;
const res = [];
const geo = () => p.evaluate(() => {
  const vis = (e) => e.getClientRects().length > 0;
  const boxes = [...document.querySelectorAll('.win, .ph')].filter(vis);
  const over = boxes.flatMap((w) => { const r0 = w.getBoundingClientRect(); return [...w.querySelectorAll('*')].filter((e) => { if (!vis(e)) return false; const r = e.getBoundingClientRect(); return r.width && (r.right > r0.right + 1 || r.left < r0.left - 1); }).map((e) => e.className); });
  const clipped = [...document.querySelectorAll('.tool,.tabs,.pane,.chat,.dlg,.ac')].filter(vis).filter((e) => e.scrollWidth > e.clientWidth + 2).map((e) => e.className);
  const broken = [...document.images].filter((i) => vis(i) && !i.naturalWidth).length;
  return { sw: document.documentElement.scrollWidth, iw: innerWidth, frames: boxes.length, over: over.slice(0, 4), overN: over.length, clipped, broken };
});
for (const f of readdirSync(dir).filter((f) => f.endsWith('.html') && (!only || f.includes(only)))) {
  await p.goto('file://' + dir + '/' + f);
  await p.waitForLoadState('load');
  const id = f.replace('.html', '');
  const states = await p.$$eval('.vs', (bs) => bs.map((x) => x.dataset.s));
  const check = async (tag) => {
    const g = await geo();
    const ok = g.frames >= 1 && g.overN === 0 && g.clipped.length === 0 && g.broken === 0 && g.sw <= g.iw + 2;
    if (!ok) bad++;
    res.push(`${ok ? 'ok  ' : 'FAIL'} ${id} ${tag} ${JSON.stringify(g)}`);
  };
  for (const s of states) {
    await p.click(`.vs[data-s=${s}]`);
    await p.screenshot({ path: `${outDir}/${id}-after-${s}.png`, fullPage: true });
    await check('after-' + s);
  }
  await p.click('.vw[data-v=before]');
  await p.waitForTimeout(150);
  await p.screenshot({ path: `${outDir}/${id}-before.png`, fullPage: true });
  const g = await p.evaluate(() => ({ broken: [...document.images].filter((i) => !i.naturalWidth).length, imgs: document.images.length, sw: document.documentElement.scrollWidth }));
  if (g.broken || g.sw > 1282) bad++;
  res.push(`${g.broken || g.sw > 1282 ? 'FAIL' : 'ok  '} ${id} before ${JSON.stringify(g)}`);
}
console.log(res.join('\n'));
console.log('renders', res.length, 'failed', bad, 'errors', errs.length, errs.slice(0, 5));
if (bad || errs.length) process.exitCode = 1;
await b.close();
