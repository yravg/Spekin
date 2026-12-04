// OD-C15 "a way back to Spekin from OpenDesign's Home": live proof (docs/handoff/opendesign-parity.md).
// With OpenDesign's Home on "/" (OD-C14), its rail has a "Spekin projects" button (a build-time rewrite in
// apps/web/od-app/rules.ts) that opens Spekin's S27 at "/spekin". Spekin's mark there goes back to "/".
// OD-C16: at 1024 px the rail docks beside the main panel as at 1440 (apps/web/od-app/rail-1024.css), so the
// button is clicked at both widths, and the rail must not overlap any control of the main panel.
// Run: npm run app   (in another terminal), then APP_URL=http://127.0.0.1:5173 node tools/e2e/live/od-c15.mjs
// Screenshots: tools/e2e/out/od-c15-*.png
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { guardLocal } from '../local-only.mjs';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const { chromium } = createRequire(join(ROOT, 'package.json'))('@playwright/test');
const OUT = join(ROOT, 'tools/e2e/out');
mkdirSync(OUT, { recursive: true });
const APP = (process.env.APP_URL || 'http://127.0.0.1:5173').replace(/\/$/, '');

let failed = 0;
const check = (ok, what) => {
  console.log((ok ? 'PASS  ' : 'FAIL  ') + what);
  if (!ok) failed++;
};
const browser = await chromium.launch({ args: ['--disable-gpu'] });
const pageErrors = [];
// OD-A13: nothing leaves this computer. APP_URL may be the app's tailnet name, which is let through.
const outside = [];
const text = async (page) => (await page.innerText('body')).replace(/\s+/g, ' ');

try {
  for (const width of [1440, 1024]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    await guardLocal(context, outside, { also: [new URL(APP).hostname] });
    const page = await context.newPage();
    page.on('pageerror', (e) => pageErrors.push(width + ': ' + e.message.slice(0, 200)));
    await page.goto(APP + '/', { waitUntil: 'domcontentloaded' });
    // A fresh data folder starts on OpenDesign's onboarding; pick the local CLI as od-c.mjs does.
    await page.waitForTimeout(4000);
    if ((await text(page)).includes('Local AI')) {
      await page.getByText('Local AI').first().click();
      await page.waitForTimeout(2000);
      await page.getByText('Claude Code').first().click();
      for (let i = 0; i < 60 && (await text(page)).includes('Testing connection'); i++) await page.waitForTimeout(2000);
      await page.getByRole('button', { name: /continue/i }).last().click();
      await page.waitForTimeout(4000);
    }
    const btn = page.getByTestId('entry-nav-spekin');
    await btn.waitFor({ state: 'attached', timeout: 20000 });
    // A fresh install starts with the rail folded (OpenDesign's default); open it with OpenDesign's own toggle.
    // Folded, the rail buttons have opacity 0 under the main panel, which Playwright's isVisible() ignores.
    const onTop = (id) =>
      page.getByTestId(id).evaluate((e) => {
        const b = e.getBoundingClientRect();
        return getComputedStyle(e).opacity !== '0' && e.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
      });
    if (!(await onTop('entry-nav-home'))) {
      await page.locator('[aria-label="Expand sidebar"]:visible').first().click();
      for (let i = 0; i < 10 && !(await onTop('entry-nav-home')); i++) await page.waitForTimeout(300);
    }
    const homeUsable = await onTop('entry-nav-home');
    check(homeUsable, `${width}: the expanded rail's Home button can be clicked (OD-C16 at 1024)`);
    for (const id of ['entry-nav-spekin', 'entry-nav-community']) check(await onTop(id), `${width}: ${id} can be clicked`);
    // OD-C16: the open rail sits beside the main panel; no control of the main panel is under it or off screen.
    // OpenDesign animates the rail's grid track open (200 ms); measure once its width has stopped changing.
    const railRight = () => page.getByTestId('entry-nav-home').evaluate((b) => Math.round(b.closest('.entry-nav-rail').getBoundingClientRect().right));
    for (let i = 0, last = -1; i < 20; i++) {
      const now = await railRight();
      if (now > 0 && now === last) break;
      last = now;
      await page.waitForTimeout(150);
    }
    // The page keeps more than one .entry shell mounted; measure the one that holds the visible Home button.
    const geo = await page.getByTestId('entry-nav-home').evaluate((homeBtn) => {
      const r = (e) => e && e.getBoundingClientRect();
      const entry = homeBtn.closest('.entry');
      const railEl = homeBtn.closest('.entry-nav-rail');
      const mainEl = entry && entry.querySelector('.entry-main--scroll');
      const rail = r(railEl);
      const main = r(mainEl);
      const ctrls = mainEl ? [...mainEl.querySelectorAll('button, a, input, textarea, [role=button]')].map(r).filter((b) => b.width && b.height && b.bottom > 0 && b.top < innerHeight) : [];
      const hit = (b) => rail && b.left < rail.right && b.right > rail.left && b.top < rail.bottom && b.bottom > rail.top;
      return { rail: rail && [Math.round(rail.left), Math.round(rail.right)], main: main && [Math.round(main.left), Math.round(main.right)], cols: entry && getComputedStyle(entry).gridTemplateColumns, ctrls: ctrls.length, under: ctrls.filter(hit).length, off: ctrls.filter((b) => b.right > innerWidth + 1 || b.left < 0).length };
    });
    check(!!geo.rail && !!geo.main && geo.rail[1] > geo.rail[0] && geo.rail[1] <= geo.main[0], `${width}: the rail (x ${geo.rail}) ends before the main panel (x ${geo.main}), grid ${geo.cols}`);
    check(geo.ctrls > 0 && geo.under === 0 && geo.off === 0, `${width}: ${geo.ctrls} main panel controls, ${geo.under} under the rail, ${geo.off} off screen`);
    const home = await page.getByTestId('entry-nav-home').boundingBox();
    const box = await btn.boundingBox();
    const community = await page.getByTestId('entry-nav-community').boundingBox();
    check(!!home && !!box && !!community && home.y + home.height <= box.y + 1 && box.y + box.height <= community.y + 1, `${width}: it sits between Home and Community with no overlap (${home && Math.round(home.y)} < ${box && Math.round(box.y)} < ${community && Math.round(community.y)})`);
    check((await btn.getAttribute('aria-label')) === 'Spekin projects', `${width}: its name is "Spekin projects"`);
    const sw = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    check(sw <= 2, `${width}: no sideways scroll on "/" (${sw})`);
    await page.screenshot({ path: join(OUT, `od-c15-${width}-1-od-home.png`) });

    {
      await btn.click();
      await page.waitForURL(/\/spekin$/, { timeout: 15000 });
      await page.waitForSelector('header.sp-top', { timeout: 15000 });
      check(new URL(page.url()).pathname === '/spekin', `${width}: the button opens Spekin's S27 at /spekin`);
      await page.screenshot({ path: join(OUT, `od-c15-${width}-2-spekin.png`) });
      await page.goto(APP + '/', { waitUntil: 'domcontentloaded' });
      await btn.waitFor({ state: 'attached', timeout: 20000 });
      check(true, `${width}: "/" opens OpenDesign's Home again`);
    }
    await page.context().close();
  }
  check(outside.length === 0, 'OD-A13 0 requests to another computer' + (outside.length ? ': ' + [...new Set(outside)].slice(0, 4).join(', ') : ''));
  check(pageErrors.length === 0, `0 page errors (${pageErrors.length}${pageErrors.length ? ': ' + pageErrors.join(' | ') : ''})`);
} catch (e) {
  check(false, 'run: ' + String(e).slice(0, 300));
} finally {
  await browser.close();
}
console.log(failed ? `${failed} FAILED` : 'ALL PASS');
process.exit(failed ? 1 : 0);
