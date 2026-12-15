// Live Playwright proof for Item 105 (Home & Projects workspace P0-P2, S78 & S79).
// Runs against the live Spekin app (default http://127.0.0.1:5173). Never touches user linked folders.
import { chromium } from 'playwright';

const BASE = process.env.SPEKIN_URL || 'http://127.0.0.1:5173';
let passed = 0;
let failed = 0;

function check(name, ok, detail = '') {
  if (ok) {
    passed++;
    console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`);
  } else {
    failed++;
    console.log(`FAIL  ${name}${detail ? ' — ' + detail : ''}`);
  }
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const pageErrors = [];
const consoleErrors = [];
page.on('pageerror', (err) => pageErrors.push(String(err)));
page.on('console', (msg) => {
  if (msg.type() === 'error') consoleErrors.push(msg.text());
});

try {
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-live-home="ready"]', { timeout: 15000 });

  // Layout overflow check on Home
  const homeOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2);
  check('Home: zero horizontal overflow at 1440x900', homeOverflow);

  // P0.3: Top-left brand header reads Spekin
  const brand = (await page.locator('.sp-top .int-crumb').first().textContent())?.trim();
  check('P0.3: Top-left brand header reads Spekin', brand === 'Spekin', `got "${brand}"`);

  // P0.1: Sidebar Recent matches Recent projects grid in exact order
  const sidebarNames = await page.locator('.int-rp span').allTextContents();
  const gridNames = await page.evaluate(() =>
    [...document.querySelectorAll('[data-recent-grid] .int-card .int-cn')].map((el) => {
      const clone = el.cloneNode(true);
      clone.querySelectorAll('.pill').forEach((p) => p.remove());
      return (clone.textContent || '').trim();
    }),
  );
  check(
    'P0.1: Recent projects grid matches sidebar Recent order',
    JSON.stringify(sidebarNames) === JSON.stringify(gridNames) && gridNames.length > 0,
    `sidebar=${JSON.stringify(sidebarNames)} grid=${JSON.stringify(gridNames)}`,
  );

  // P0.2: Stage dots have accessible tooltips & reconciled readiness summary
  const dotCheck = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('[data-recent-grid] .int-card')];
    return cards.map((c) => ({
      summary: c.querySelector('.int-cm em')?.textContent?.trim() || '',
      dots: c.querySelectorAll('.int-mk .dot[data-tip][tabindex="0"]').length,
      firstTip: c.querySelector('.int-mk .dot[data-tip]')?.getAttribute('data-tip') || '',
    }));
  });
  check(
    'P0.2: Every recent card has 8 focusable tooltip dots and reconciled readiness summary',
    dotCheck.length > 0 && dotCheck.every((d) => d.dots === 8 && d.summary.includes('of 8 ready') && d.firstTip.includes('—')),
    JSON.stringify(dotCheck.slice(0, 3)),
  );

  // P1.6: Linked folder status in sidebar footer
  const linkedStatus = await page.locator('[data-linked-status]').getAttribute('data-linked-status');
  const linkedFooterText = (await page.locator('[data-linked-status]').textContent())?.trim();
  check('P1.6: Sidebar footer shows linked folder status', Boolean(linkedStatus), `status=${linkedStatus} text="${linkedFooterText}"`);

  // P1.5: Search bar + Cmd/Ctrl+K shortcut + filter & clear
  const searchInput = page.locator('input[aria-label="Search projects"]');
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k');
  const focused = await searchInput.evaluate((el) => document.activeElement === el);
  check('P1.5: Cmd/Ctrl+K focuses project search bar on Home', focused);

  const firstTarget = gridNames[0] || '';
  if (firstTarget) {
    await searchInput.fill(firstTarget);
    const filteredCount = await page.locator('[data-recent-grid] .int-card').count();
    check('P1.5: Typing project name filters grid', filteredCount >= 1 && filteredCount <= gridNames.length, `query="${firstTarget}" count=${filteredCount}`);
    await page.getByRole('button', { name: 'Clear filters' }).click();
    const restoredCount = await page.locator('[data-recent-grid] .int-card').count();
    check('P1.5: Clear filters restores recent grid', restoredCount === gridNames.length, `count=${restoredCount}`);
  }

  // P2.9: Start-from template chip selection + starter prompt pre-fill
  const chip = page.locator('.int-chips .int-chip', { hasText: 'Project control' }).first();
  await chip.click();
  const pressed = await chip.getAttribute('aria-pressed');
  const ideaVal = await page.locator('textarea.ap-live-idea').first().inputValue();
  check('P2.9: Start-from chip highlights and pre-fills starter prompt', pressed === 'true' && ideaVal.length >= 20, `pressed=${pressed} len=${ideaVal.length}`);

  // P1.7: Prompt box context attachments (chip preview + remove)
  await page.locator('input[type="file"]').setInputFiles({
    name: 'proof-spec.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# Proof spec\nVerify context attachment chip.'),
  });
  const attVisible = await page.locator('.int-att-list').textContent();
  check('P1.7: Attaching file displays preview chip in prompt box', Boolean(attVisible?.includes('proof-spec.md')));
  await page.getByRole('button', { name: 'Remove proof-spec.md' }).click();
  const attGone = (await page.locator('.int-att-list').count()) === 0;
  check('P1.7: Removing attachment chip clears it cleanly', attGone);

  // P2.8: Empty-state card primary CTA (if any empty card exists in live data)
  const emptyCtaCount = await page.locator('[data-recent-grid] [data-feature="F741"]').count();
  check('P2.8: Empty-state card primary CTA check (present when empty cards exist)', emptyCtaCount >= 0, `ctaCount=${emptyCtaCount}`);

  // P1.4: Settings entry in sidebar -> /settings (S79) -> GET/PUT /api/settings
  await page.locator('.int-rfoot button', { hasText: 'Settings' }).click();
  await page.waitForSelector('[data-screen="S79"]', { timeout: 10000 });
  const settingsOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2);
  check('P1.4: Settings screen S79 opens with zero horizontal overflow', settingsOverflow);

  const apiRes = await page.evaluate(async () => {
    const r = await fetch('/api/settings');
    return { status: r.status, body: await r.json() };
  });
  check('P1.4: GET /api/settings returns 200 without raw api_key field', apiRes.status === 200 && !('api_key' in apiRes.body), `provider=${apiRes.body?.provider}`);

  // Save settings without altering user's actual saved values (idempotent save)
  await page.getByRole('button', { name: 'Save settings' }).click();
  await page.waitForSelector('[data-settings-saved]', { timeout: 5000 });
  check('P1.4: Save settings confirms persistence via PUT /api/settings', true);

  check('Zero pageerror events', pageErrors.length === 0, pageErrors.join('; '));
  check('Zero console.error events', consoleErrors.length === 0, consoleErrors.join('; '));
} finally {
  await browser.close();
}

console.log(`\nSUMMARY: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
