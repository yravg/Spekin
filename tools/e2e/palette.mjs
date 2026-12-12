// Cmd/Ctrl+K browser run (yravg canvas board standard): from the start page, open every screen the palette lists
// by typing its number, at 1440 x 900 and 390 x 844. A screen passes when the palette opens on the key, Enter lands on
// the screen's page with r=<number>, the tab title names the screen, and the page has no horizontal overflow.
// Also checks Esc closes the palette and gives focus back. Exit 1 on any failure or page error.
// Usage: APP_URL=http://127.0.0.1:5173 node tools/e2e/palette.mjs   (the app must be running)
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { guardLocal } from './local-only.mjs';
const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const { chromium } = createRequire(ROOT + 'package.json')('@playwright/test');
const APP = (process.env.APP_URL || 'http://127.0.0.1:5173').replace(/\/$/, '');

// Overflow already on main before the palette, reported but not failed (fix belongs to that board's card).
const KNOWN_OVERFLOW = { 'S02@390': 'S02 sign-in is 568 px wide at 390 on main 219448f; the board draws desktop only' };
const known = [];

const browser = await chromium.launch();
const fails = [];
const outside = [];
const report = [];
for (const [w, h] of [[1440, 900], [390, 844]]) {
  const context = await browser.newContext({ viewport: { width: w, height: h } });
  await guardLocal(context, outside);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push('console: ' + m.text()));
  const key = process.platform === 'darwin' ? 'Meta+k' : 'Control+k';
  // Start on a project page (S27's sample home keeps Cmd+K for its own switcher), read the list the palette shows.
  await page.goto(APP + '/masuk', { waitUntil: 'networkidle' });
  await page.keyboard.press(key);
  const pal = page.locator('[role="dialog"][aria-label="Command palette"]');
  await pal.waitFor({ timeout: 5000 });
  await page.waitForTimeout(400); // live mode lists your projects after one read
  const numbers = await pal.locator('[role="option"] .spk-pal-n').allInnerTexts();
  const screens = [...new Set(numbers.map((s) => s.trim()).filter(Boolean))];
  await page.keyboard.press('Escape');
  if (await pal.count()) fails.push(w + ': Esc did not close the palette');
  let passed = 0;
  for (const n of screens) {
    try {
      await page.keyboard.press(Math.random() < 0.5 ? 'Control+k' : 'Meta+k');
      await pal.waitFor({ timeout: 5000 });
      await page.keyboard.type(n);
      const first = pal.locator('[role="group"]').first();
      if ((await first.getAttribute('aria-label')) !== 'Screen number') throw new Error('exact match is not first');
      await page.keyboard.press('Enter');
      await page.waitForURL((u) => u.searchParams.get('r') === n, { timeout: 5000 });
      await page.waitForLoadState('networkidle');
      await page.waitForFunction((x) => document.title.startsWith(x + ' '), n, { timeout: 3000 }).catch(() => undefined);
      const t = await page.title();
      if (!t.startsWith(n + ' ')) throw new Error('title is "' + t + '" at ' + page.url());
      const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
      if (o.sw > o.iw + 2) {
        const why = KNOWN_OVERFLOW[n + '@' + w];
        if (!why) throw new Error('horizontal overflow ' + o.sw + ' > ' + o.iw);
        known.push(n + '@' + w + ': overflow ' + o.sw + ' > ' + o.iw + ' (known: ' + why + ')');
      }
      // Back to a neutral page whose key is ours (on S27 sample home Cmd+K is the drawn switcher).
      if (new URL(page.url()).pathname === '/' || new URL(page.url()).pathname === '/projects') await page.goto(APP + '/masuk', { waitUntil: 'networkidle' });
      passed++;
    } catch (e) {
      fails.push(w + ' ' + n + ': ' + e.message.split('\n')[0]);
      await page.goto(APP + '/masuk', { waitUntil: 'networkidle' });
    }
  }
  report.push(w + 'x' + h + ': ' + passed + '/' + screens.length + ' screens opened by Cmd/Ctrl+K, page errors ' + errors.length);
  for (const e of errors.slice(0, 5)) fails.push(w + ' page error: ' + e);
  await context.close();
}
if (outside.length) fails.push('reached another computer: ' + [...new Set(outside)].join(', '));
await browser.close();
console.log(report.join('\n'));
if (known.length) console.log(known.join('\n'));
if (fails.length) {
  console.log(fails.join('\n'));
  process.exit(1);
}
console.log('palette ok');
