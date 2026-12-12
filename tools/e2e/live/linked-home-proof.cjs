// Browser proof for the linked folders on the live home page (12 Dec 2026): Recent, the linked card's stage
// dots, Choose in Finder (the OS dialog is answered here, so nothing opens on screen), the suggested name and the
// fallback when the dialog is off; 0 page errors and 0 px overflow, at 1440x900 and 2040x936.
// Usage: node tools/e2e/live/linked-home-proof.cjs <linked folder path> <out dir> [link id]
// Needs the live app on 127.0.0.1:5173 (npm run app) with that folder already linked.
const { chromium } = require('playwright');
const MILE = process.argv[2];
const out = process.argv[3];
const ID = process.argv[4] || 'milestonium';
if (!MILE || !out) { console.log('usage: node tools/e2e/live/linked-home-proof.cjs <linked folder path> <out dir> [link id]'); process.exit(2); }
(async () => {
  const browser = await chromium.launch();
  const results = [];
  for (const [w, h] of [[1440, 900], [2040, 936]]) {
    const r = { viewport: w + 'x' + h, errors: [] };
    const ctx = await browser.newContext({ viewport: { width: w, height: h } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => r.errors.push('pageerror: ' + e.message));
    page.on('console', (m) => m.type() === 'error' && r.errors.push('console: ' + m.text()));
    // Never open the real Finder dialog on the owner's screen: the POST is answered as the OS dialog would.
    await page.route('**/api/folders/pick', (route) =>
      route.request().method() === 'POST' ? route.fulfill({ json: { path: MILE, cancelled: false } }) : route.continue());
    await page.goto('http://127.0.0.1:5173/');
    await page.waitForSelector('[data-live-home="ready"]');
    await page.waitForSelector('[data-link-recent="' + ID + '"]', { timeout: 15000 });
    r.recent = await page.$$eval('.int-rail .int-rp', (b) => b.map((x) => x.textContent));
    r.overflowHome = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    await page.screenshot({ path: `${out}/home-${w}.png` });
    await page.click('[data-link-recent="' + ID + '"]');
    const card = page.locator('[data-linked] [data-link="' + ID + '"]');
    await card.waitFor();
    await page.waitForTimeout(300);
    r.cardFocused = await card.evaluate((el) => document.activeElement === el);
    r.dots = await card.locator('.int-mk .dot').evaluateAll((d) => d.map((x) => x.className.replace('dot ', '')));
    r.ready = await card.locator('.int-cm em').textContent();
    r.footer = await card.locator('.int-cf').innerText();
    r.stage = await card.getAttribute('data-stage');
    r.openLater = await card.locator('.int-th').getAttribute('data-later');
    r.cardRect = await card.evaluate((el) => { const b = el.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.right), Math.round(b.width)]; });
    r.overflowAll = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    await card.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${out}/linked-card-${w}.png` });
    // Link a folder: Choose in Finder, then the suggested name.
    await page.locator('.int-ph button', { hasText: 'Link a folder' }).click();
    await page.waitForSelector('[role="dialog"][aria-label="Link a folder"]');
    const choose = page.getByRole('button', { name: 'Choose in Finder…' });
    await choose.waitFor();
    r.pickerEnabled = await choose.isEnabled();
    r.pickerNote = await page.locator('[data-picker-note]').textContent();
    await choose.click();
    await page.waitForFunction((p) => document.querySelector('[role="dialog"] input[aria-label="Folder on this computer"]').value === p, MILE);
    await page.waitForSelector('[data-name-suggestions] .int-chip');
    r.name = await page.inputValue('[role="dialog"] input[aria-label="Name"]');
    r.chips = await page.$$eval('[data-name-suggestions] .int-chip', (c) => c.map((x) => x.textContent));
    await page.locator('[data-name-suggestions] .int-chip').nth(1).click();
    r.nameAfterChip = await page.inputValue('[role="dialog"] input[aria-label="Name"]');
    r.dialogRect = await page.locator('[role="dialog"]').evaluate((el) => { const b = el.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.right)]; });
    r.overflowDialog = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    await page.screenshot({ path: `${out}/dialog-${w}.png` });
    // Fallback: a server whose folder dialog is off.
    await page.unroute('**/api/folders/pick');
    await page.route('**/api/folders/pick', (route) => route.fulfill({ json: { available: false, reason: 'the folder dialog needs Spekin to run on a Mac' } }));
    await page.keyboard.press('Escape');
    await page.locator('.int-ph button', { hasText: 'Link a folder' }).click();
    await page.waitForFunction(() => (document.querySelector('[data-picker-note]')?.textContent ?? '').includes('not available'));
    r.fallbackDisabled = await page.locator('[data-picker="off"]').isDisabled();
    r.fallbackNote = await page.locator('[data-picker-note]').textContent();
    await page.screenshot({ path: `${out}/dialog-fallback-${w}.png` });
    results.push(r);
    await ctx.close();
  }
  await browser.close();
  console.log(JSON.stringify(results, null, 1));
})().catch((e) => { console.error(e); process.exit(1); });
