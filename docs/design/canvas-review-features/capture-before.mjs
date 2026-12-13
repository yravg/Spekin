// Item 94: captures the Before screenshots of today's live Design board (project "Spekin"): Canvas, Preview with
// Edit element on, Compare, and the board at phone width. Output stays out of git; it is uploaded into the project.
// node docs/design/canvas-review-features/capture-before.mjs <out-dir>   (local Spekin at SPEKIN_URL, default http://127.0.0.1:5173)
import { chromium } from 'playwright';
const OUT = process.argv[2];
if (!OUT) throw new Error('usage: capture-before.mjs <out-dir>');
const B = process.env.SPEKIN_URL || 'http://127.0.0.1:5173';
const P = process.env.SPEKIN_PROJECT || '6bda5595-6564-41ce-b18c-f10be5d0b500';
const b = await chromium.launch();
const errs = [];
const page = async (w, h) => { const p = await (await b.newContext({ viewport: { width: w, height: h } })).newPage(); p.on('pageerror', (e) => errs.push(e.message)); await p.goto(`${B}/p/${P}/design`, { waitUntil: 'networkidle' }); await p.waitForTimeout(1200); return p; };
const p = await page(1440, 900);
await p.screenshot({ path: `${OUT}/board.png` });
await p.getByRole('button', { name: 'Select 03-design.html' }).click();
await p.getByRole('button', { name: 'Preview', exact: true }).click(); await p.waitForTimeout(900);
await p.getByRole('button', { name: 'Edit element' }).click(); await p.waitForTimeout(300);
await p.screenshot({ path: `${OUT}/preview.png` });
await p.getByRole('button', { name: 'Edit element' }).click();
await p.getByRole('button', { name: 'Compare', exact: true }).click(); await p.waitForTimeout(900);
await p.screenshot({ path: `${OUT}/compare.png` });
const ph = await page(390, 844);
await ph.screenshot({ path: `${OUT}/phone.png` });
console.log('captured board, preview, compare, phone; page errors', errs.length, errs.slice(0, 3));
await b.close();
