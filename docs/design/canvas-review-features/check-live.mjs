// Item 94: checks the three frames on the live Design board of the Spekin project: they are listed, Preview runs
// each page, every state button works inside the frame and the Before screenshots load. 0 page errors expected.
// node docs/design/canvas-review-features/check-live.mjs <png-out-dir>   (SPEKIN_URL, default http://127.0.0.1:5173)
import { chromium } from 'playwright';
const OUT = process.argv[2];
const B = process.env.SPEKIN_URL || 'http://127.0.0.1:5173';
const P = process.env.SPEKIN_PROJECT || '6bda5595-6564-41ce-b18c-f10be5d0b500';
const NAMES = ['s73-frame-pair.html', 's74-marks-layer.html', 's75-comment-threads.html'];
const b = await chromium.launch();
const p = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
const errs = [];
p.on('pageerror', (e) => errs.push(e.message));
await p.goto(`${B}/p/${P}/design`, { waitUntil: 'networkidle' });
await p.waitForTimeout(1200);
const listed = await p.$$eval('[data-frame]', (fs) => fs.map((f) => f.dataset.frame));
console.log('frames on board', listed.length, NAMES.map((n) => n + ':' + listed.includes(n)).join(' '));
await p.locator('[data-frame="s73-frame-pair.html"]').scrollIntoViewIfNeeded();
if (OUT) await p.screenshot({ path: `${OUT}/live-board.png` });
let bad = 0;
for (const n of NAMES) {
  await p.getByRole('button', { name: 'Select ' + n }).click();
  await p.getByRole('button', { name: 'Preview', exact: true }).click();
  await p.waitForTimeout(1200);
  const fr = p.frames().find((f) => f.url().includes(n));
  if (!fr) { console.log('no preview frame for', n); bad++; continue; }
  const states = await fr.$$eval('.vs', (bs) => bs.map((x) => x.dataset.s));
  for (const s of states) await fr.click(`.vs[data-s=${s}]`);
  await fr.click('.vs[data-s=' + states[1] + ']');
  if (OUT) await p.screenshot({ path: `${OUT}/live-preview-${n.replace('.html', '')}.png` });
  await fr.click('.vw[data-v=before]');
  await p.waitForTimeout(800);
  const img = await fr.$$eval('img', (is) => ({ n: is.length, broken: is.filter((i) => !i.complete || !i.naturalWidth).map((i) => i.getAttribute('src')) }));
  if (img.broken.length) bad++;
  console.log(n, 'states', states.length, 'before images', img.n, 'broken', img.broken.length);
  await p.getByRole('button', { name: 'Canvas', exact: true }).click();
  await p.waitForTimeout(400);
}
console.log('page errors', errs.length, errs.slice(0, 3), 'failed', bad);
if (bad || errs.length || !NAMES.every((n) => listed.includes(n))) process.exitCode = 1;
await b.close();
