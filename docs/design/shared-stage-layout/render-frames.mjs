// Item 91: renders every board page in all states (After: demo, native, linked, files; Before) and checks geometry.
// node docs/design/shared-stage-layout/render-frames.mjs <pages-dir with before/> <png-out-dir> [only]
import { chromium } from 'playwright';
import { readdirSync } from 'node:fs';
const [dir, outDir, only] = process.argv.slice(2);
const b = await chromium.launch(); const p = await (await b.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type()==='error' && errs.push(m.text()));
const res = [];
for (const f of readdirSync(dir).filter(f => f.endsWith('.html') && (!only || f.includes(only)))) {
  await p.goto('file://' + dir + '/' + f); await p.waitForLoadState('load');
  const id = f.replace('.html','');
  const geo = async () => p.evaluate(() => {
    const sw = document.documentElement.scrollWidth, iw = innerWidth;
    const over = [...document.querySelectorAll('.win *')].filter(e => { const w = e.closest('.win').getBoundingClientRect(); const r = e.getBoundingClientRect(); return r.width && (r.right > w.right + 1); }).length;
    const clipped = [...document.querySelectorAll('.wa,.chat,.insp,.tabs')].filter(e => e.scrollHeight > e.clientHeight + 2 || e.scrollWidth > e.clientWidth + 2).map(e => e.className);
    const broken = [...document.images].filter(i => !i.naturalWidth).length;
    return { sw, iw, over, clipped, broken };
  });
  for (const s of ['demo','native','linked','files']) { await p.click(`.vs[data-s=${s}]`); await p.screenshot({ path: `${outDir}/${id}-after-${s}.png`, fullPage: true }); res.push([id,'after-'+s, JSON.stringify(await geo())]); }
  await p.click('.vs[data-s=demo]');
  await p.click('.vw[data-v=before]'); await p.waitForTimeout(150); await p.screenshot({ path: `${outDir}/${id}-before.png`, fullPage: true }); res.push([id,'before', JSON.stringify(await geo())]);
}
console.log(res.map(r=>r.join(' ')).join('\n')); console.log('errors', errs.length, errs.slice(0,5));
await b.close();
