// Item 91: captures the Before screenshots (1440x900) of every stage: linked /l/milestonium (overview + Files tab), demo /p/meranti-yard, native /p/meranti-live.
// node docs/design/shared-stage-layout/capture-before.mjs <out-dir>   (local Spekin at http://127.0.0.1:5173; localhost needs no sign-in). Output stays out of git.
import { chromium } from 'playwright';
const OUT = process.argv[2];
const B = 'http://127.0.0.1:5173';
const S = ['planning','spec','design','frontend','backend','integration','testing','deploy'];
const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
const p = await ctx.newPage(); const errs = [];
p.on('pageerror', e => errs.push(e.message));
const shots = [];
for (const s of S) {
  for (const [k, url] of [['linked', `/l/milestonium?stage=${s}`], ['linkedfiles', `/l/milestonium?stage=${s}&tab=files`], ['demo', `/p/meranti-yard/${s}`], ['native', `/p/meranti-live/${s}`]]) {
    await p.goto(B + url, { waitUntil: 'networkidle' }).catch(()=>{});
    await p.waitForTimeout(800);
    const f = `${OUT}/${s}-${k}.png`; await p.screenshot({ path: f });
    shots.push([s,k,p.url().replace(B,''), (await p.title())]);
  }
}
console.log(JSON.stringify(shots), 'errors', errs.length, errs.slice(0,3));
await b.close();
