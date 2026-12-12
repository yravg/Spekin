// Live proof for S59 Linked project (13 Dec 2026), against the running app (npm run app on 127.0.0.1:5173).
// From the start page: Projects › the linked card › S59, then every S59 state, at 1440x900 and 2040x936, with page
// errors and sideways overflow measured per state.
// - Push confirm: the folder's own branch may have nothing to push, so this proof answers the two reads that
//   fill the dialog (link detail with ahead=2, outgoing) in the browser only. It never presses the confirm.
// - Folder not found: a throwaway folder is linked, removed, shown, then unlinked through the screen.
// Usage: node tools/e2e/live/linked-project-proof.cjs <link id> <out dir>
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');
const APP = process.env.APP_URL || 'http://127.0.0.1:5173';
const API = process.env.API_URL || 'http://127.0.0.1:8787';
const [ID, OUT] = process.argv.slice(2);
if (!ID || !OUT) { console.log('usage: node tools/e2e/live/linked-project-proof.cjs <link id> <out dir>'); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });

(async () => {
  const browser = await chromium.launch();
  const results = [];
  for (const [w, h] of [[1440, 900], [2040, 936]]) {
    const r = { viewport: w + 'x' + h, errors: [], states: {} };
    const ctx = await browser.newContext({ viewport: { width: w, height: h } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => r.errors.push('pageerror: ' + e.message));
    page.on('console', (m) => m.type() === 'error' && r.errors.push('console: ' + m.text() + ' ' + (m.location().url || '')));
    page.on('response', (res) => res.status() >= 400 && r.errors.push('http ' + res.status() + ' ' + res.url()));
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    const shot = (name) => page.screenshot({ path: path.join(OUT, `${name}-${w}.png`) });
    const ready = () => page.waitForSelector('[data-screen="S59"][data-linked-project="ready"]', { timeout: 20000 });

    // Start page › Projects › the linked card's name.
    await page.goto(APP + '/');
    await page.waitForSelector('[data-live-home="ready"]');
    await page.click('button.int-nav:has-text("Projects")');
    await page.click(`[data-linked] [data-link="${ID}"] .int-cn`);
    await ready();
    r.openedAt = new URL(page.url()).pathname;
    r.recentCurrent = await page.locator(`.int-rail [data-link-recent="${ID}"]`).getAttribute('aria-current');

    // Stages: the stage with the most files.
    const tabs = await page.$$eval('.lp-st', (b) => b.map((x) => [x.dataset.stage, Number(x.querySelector('em').textContent)]));
    const [busiest] = tabs.filter(([s]) => s !== 'deploy').sort((a, b) => b[1] - a[1])[0];
    await page.click(`.lp-st[data-stage="${busiest}"]`);
    await page.waitForFunction((s) => document.querySelector('.lp-st[aria-selected="true"]')?.dataset.stage === s, busiest);
    r.states.stages = { stage: busiest, files: await page.locator('.lp-files .lp-sh span').textContent(), ready: await page.locator('.lp-ready').innerText(), dots: await page.locator('.lp-st .dot').count(), overflow: await overflow() };
    await shot('s59-stages');

    // A file, read-only.
    await page.locator('.lp-file').first().click();
    await page.waitForSelector('.lp-view .lp-sh');
    await page.waitForFunction(() => !document.querySelector('.lp-view .lp-sh')?.textContent?.includes('reading'));
    r.states.file = { head: await page.locator('.lp-view .lp-sh').innerText(), overflow: await overflow() };
    await shot('s59-file');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.lp-view', { state: 'detached' });

    // Deployment: summary, releases; the site is checked on open.
    await page.click('.lp-st[data-stage="deploy"]');
    await page.waitForSelector('.lp-sum');
    await page.waitForTimeout(1500);
    r.states.deploy = { kv: await page.$$eval('.lp-kv', (k) => k.map((x) => x.innerText.replace(/\n/g, ' | '))), releases: await page.locator('[data-feature="F633"]').innerText().then((t) => t.split('\n').slice(0, 3).join(' | ')), overflow: await overflow() };
    await shot('s59-deploy');

    // Push confirm (dialog filled by two answered reads; the confirm is never pressed).
    let pushes = 0;
    await page.route('**/api/links/' + ID + '/git/push', (route) => { pushes++; route.abort(); });
    await page.route(new RegExp('/api/links/' + ID + '$'), async (route) => {
      const res = await route.fetch();
      const body = await res.json();
      if (body.git) { body.git.ahead = 2; body.git.upstream = body.git.upstream || 'origin/main'; }
      route.fulfill({ response: res, json: body });
    });
    await page.route('**/api/links/' + ID + '/git/outgoing', (route) => route.fulfill({ json: { commits: [{ hash: 'aaaaaaa', subject: 'proof commit one' }, { hash: 'bbbbbbb', subject: 'proof commit two' }] } }));
    await page.click('.lp-acts button:has-text("Refresh")');
    await page.waitForSelector('.lp-sumacts button:has-text("Push"):not([disabled])', { timeout: 30000 });
    await page.click('.lp-sumacts button:has-text("Push")');
    await page.waitForSelector('[role="dialog"][aria-label="Push to origin"] .lp-commits li');
    const dlg = page.locator('[role="dialog"][aria-label="Push to origin"]');
    const box = await dlg.boundingBox();
    r.states.push = { text: (await dlg.innerText()).split('\n').slice(0, 3).join(' | '), inside: box.x >= 0 && box.x + box.width <= w && box.y >= 0 && box.y + box.height <= h, overflow: await overflow() };
    await shot('s59-push');
    await page.keyboard.press('Escape');
    await page.waitForSelector('[role="dialog"][aria-label="Push to origin"]', { state: 'detached' });
    r.states.push.pushRequests = pushes;
    await page.unroute('**/api/links/' + ID + '/git/push');
    await page.unroute(new RegExp('/api/links/' + ID + '$'));
    await page.unroute('**/api/links/' + ID + '/git/outgoing');

    // Folder not found: link a throwaway folder, remove it, open it from the start page, then Unlink.
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'spk-gone-'));
    const made = await (await fetch(API + '/api/links', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: tmp, name: 'Proof gone ' + w }) })).json();
    const goneId = made.entry.link.id;
    fs.rmSync(tmp, { recursive: true, force: true });
    await page.goto(APP + '/');
    await page.waitForSelector('[data-live-home="ready"]');
    await page.click('button.int-nav:has-text("Projects")');
    await page.click(`[data-linked] [data-link="${goneId}"] .int-cn`);
    await ready();
    await page.waitForSelector('.lp-gone');
    r.states.gone = { banner: (await page.locator('.lp-gone p').innerText()).slice(0, 40), stagesOff: await page.$$eval('.lp-st', (b) => b.every((x) => x.disabled)), overflow: await overflow() };
    await shot('s59-gone');
    await page.click('.lp-gone button:has-text("Unlink")');
    await page.waitForSelector('[data-live-home="ready"]');
    const left = await (await fetch(API + '/api/links')).json();
    r.states.gone.unlinked = !left.links.some((l) => l.link.id === goneId);
    results.push(r);
    await ctx.close();
  }
  await browser.close();
  console.log(JSON.stringify(results, null, 1));
})().catch((e) => { console.error(e); process.exit(1); });
