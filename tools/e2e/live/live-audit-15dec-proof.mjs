// Live Playwright proof for the 15-Dec-2026 live-app audit (5 fixes) at 1440x900 and 390x844.
// Saves screenshots under /tmp/spekin-live-audit-15dec-proof/.
// Usage: SPEKIN_URL=http://127.0.0.1:5173 node tools/e2e/live/live-audit-15dec-proof.mjs
import fs from 'node:fs';
import { chromium } from 'playwright';

const BASE = (process.env.SPEKIN_URL || 'http://127.0.0.1:5173').replace(/\/$/, '');
const SHOT_DIR = '/tmp/spekin-live-audit-15dec-proof';
fs.mkdirSync(SHOT_DIR, { recursive: true });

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

async function noOverflow(page) {
  return page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2);
}

const browser = await chromium.launch({ headless: true });

try {
  // ── 1440x900 Desktop proof ──
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', (err) => pageErrors.push(String(err)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  // Fix 1: Search/filters include Demo projects
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-live-home="ready"]', { timeout: 15000 });
  check('1440 Home: zero horizontal overflow', await noOverflow(page));

  const searchInput = page.locator('input[aria-label="Search projects"]');
  await searchInput.fill('Meranti');
  const heading = (await page.locator('[data-feature="F735"] .int-sh b').first().textContent())?.trim() || '';
  const matchGridText = (await page.locator('[data-recent-grid]').textContent()) || '';
  const dupDemoStrip = await page.locator('[data-demos]').count();
  check(
    'Fix 1 (1440): Searching "Meranti" includes Demo project and hides unfiltered demo strip',
    heading.includes('Matching projects (') && !heading.includes('(0)') && matchGridText.includes('Meranti Yard') && dupDemoStrip === 0,
    `heading="${heading}" dupDemoStrip=${dupDemoStrip}`,
  );
  await page.screenshot({ path: `${SHOT_DIR}/01-search-meranti-1440.png` });

  await page.getByRole('button', { name: 'Clear filters' }).click();
  const statusSelect = page.locator('select[aria-label="Filter by status"]');
  await statusSelect.selectOption('ready');
  const readyHeading = (await page.locator('[data-feature="F735"] .int-sh b').first().textContent())?.trim() || '';
  const readyCards = await page.locator('[data-recent-grid] .int-card').count();
  check(
    'Fix 1 (1440): Filtering by "Ready" reconciles count with visible cards',
    readyHeading === `Matching projects (${readyCards})`,
    `heading="${readyHeading}" cards=${readyCards}`,
  );
  await page.getByRole('button', { name: 'Clear filters' }).click();

  // Fix 5: Duplicate/copy project action in native card menu
  const firstMenuBtn = page.locator('[data-recent-grid] .int-card button[aria-label^="Actions for "]').first();
  if ((await firstMenuBtn.count()) > 0) {
    await firstMenuBtn.click();
    const menuItems = await page.locator('[role="menu"] [role="menuitem"]').allTextContents();
    const hasDuplicate = menuItems.map((t) => t.trim()).includes('Duplicate');
    check('Fix 5 (1440): Native project card menu includes Duplicate', hasDuplicate, `items=${JSON.stringify(menuItems)}`);
    await page.screenshot({ path: `${SHOT_DIR}/05-card-menu-duplicate-1440.png` });
    // Close menu by clicking the same trigger
    await firstMenuBtn.click();
  } else {
    check('Fix 5 (1440): Native project card present to verify Duplicate menu', false, 'no native project card found');
  }

  // Fix 3 & Fix 2 (Settings): Current model lineup, live model fetch endpoint, save refreshes agent detection
  await page.goto(BASE + '/settings', { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-screen="S79"]', { timeout: 10000 });
  check('1440 Settings: zero horizontal overflow', await noOverflow(page));

  const modelInput = page.locator('input[aria-label="Model ID"]');
  const placeholder = (await modelInput.getAttribute('placeholder')) || '';
  const chipCount = await page.locator('[aria-label="Available models"] .int-chip').count();
  check(
    'Fix 3 (1440): Model ID placeholder updated off retired claude-sonnet-4-6 and offers model chips + Fetch models',
    placeholder !== 'claude-sonnet-4-6' && placeholder.length > 0 && chipCount >= 2,
    `placeholder="${placeholder}" chips=${chipCount}`,
  );

  const modelsApi = await page.evaluate(async () => {
    const r = await fetch('/api/settings/models?provider=anthropic');
    return { status: r.status, body: await r.json() };
  });
  check(
    'Fix 3 (1440): GET /api/settings/models returns current lineup without claude-sonnet-4-6',
    modelsApi.status === 200 &&
      Array.isArray(modelsApi.body.models) &&
      modelsApi.body.models.length > 0 &&
      !modelsApi.body.models.some((m) => m.id === 'claude-sonnet-4-6'),
    `source=${modelsApi.body.source} count=${modelsApi.body.models?.length}`,
  );

  await page.getByRole('button', { name: 'Save settings' }).click();
  await page.waitForSelector('[data-settings-saved]', { timeout: 15000 });
  const savedText = (await page.locator('[data-settings-saved]').textContent())?.trim() || '';
  check(
    'Fix 2 (1440): Saving settings re-runs agent detection and reports refresh',
    savedText.includes('Agent detection refreshed'),
    `savedText="${savedText}"`,
  );
  await page.screenshot({ path: `${SHOT_DIR}/02-03-settings-models-1440.png` });

  // Fix 2 (Composer in live project): agent detected, Send disabled reason shown, enables on typing
  const liveProjects = await page.evaluate(async () => {
    const r = await fetch('/od/api/projects');
    if (!r.ok) return [];
    const j = await r.json();
    return j.projects || [];
  });
  if (liveProjects.length > 0) {
    const pid = liveProjects[0].id;
    await page.goto(`${BASE}/p/${encodeURIComponent(pid)}/design`, { waitUntil: 'networkidle' });
    await page.waitForSelector('.sp-comp', { timeout: 15000 });
    await page.waitForFunction(
      () => {
        const txt = document.querySelector('.sp-model')?.textContent || '';
        return txt.length > 0 && !txt.includes('Looking for an agent');
      },
      { timeout: 15000 },
    );
    const modelLabel = (await page.locator('.sp-model').first().textContent())?.trim() || '';
    const sendBtn = page.locator('.sp-comp .sp-send').first();
    const disabledBefore = await sendBtn.isDisabled();
    const blockedReason = (await sendBtn.getAttribute('data-send-blocked')) || (await sendBtn.getAttribute('title')) || '';
    await page.locator('.sp-comp textarea').first().fill('Check composer readiness');
    const disabledAfter = await sendBtn.isDisabled();
    check(
      'Fix 2 (1440): Live project composer resolves agent, explains why Send is disabled, and enables on input',
      !modelLabel.includes('Looking for an agent') && disabledBefore && blockedReason.length > 0 && !disabledAfter,
      `model="${modelLabel}" reason="${blockedReason}" disabledAfter=${disabledAfter}`,
    );
    await page.screenshot({ path: `${SHOT_DIR}/02-composer-ready-1440.png` });
  } else {
    check('Fix 2 (1440): Live project exists to verify composer', false, 'no live projects found');
  }

  // Fix 4: People & access page — localhost (200) AND simulated remote (403 owner_only)
  await page.goto(BASE + '/settings/people', { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-screen="S62"]', { timeout: 10000 });
  const localAlerts = await page.locator('[role="alert"]').count();
  const localRows = await page.locator('.rea-ppl [role="row"]').count();
  check(
    'Fix 4 (1440): People & access on host loads cleanly with 0 red alerts',
    localAlerts === 0 && localRows >= 2,
    `alerts=${localAlerts} rows=${localRows}`,
  );
  await page.screenshot({ path: `${SHOT_DIR}/04-people-local-1440.png` });

  // Simulate Tailnet remote 403 owner_only response
  const remotePage = await ctx.newPage();
  remotePage.on('pageerror', (err) => pageErrors.push(String(err)));
  await remotePage.route('**/api/people', async (route) => {
    await route.fulfill({
      status: 403,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'owner_only', message: 'People and access can only be managed on the computer running Spekin.' }),
    });
  });
  await remotePage.goto(BASE + '/settings/people', { waitUntil: 'networkidle' });
  await remotePage.waitForSelector('[data-owner-only]', { timeout: 10000 });
  const remoteAlerts = await remotePage.locator('[role="alert"]').count();
  const remoteTables = await remotePage.locator('.rea-ppl').count();
  check(
    'Fix 4 (1440): People & access on remote device shows calm owner-only notice, 0 red alerts, no empty table',
    remoteAlerts === 0 && remoteTables === 0,
    `alerts=${remoteAlerts} tables=${remoteTables}`,
  );
  await remotePage.screenshot({ path: `${SHOT_DIR}/04-people-remote-1440.png` });
  await remotePage.close();

  check('1440 Desktop: 0 page errors', pageErrors.length === 0, pageErrors.join('; '));
  check('1440 Desktop: 0 console errors', consoleErrors.length === 0, consoleErrors.join('; '));
  await ctx.close();

  // ── 390x844 Mobile proof ──
  const mctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const mpage = await mctx.newPage();
  const mPageErrors = [];
  const mConsoleErrors = [];
  mpage.on('pageerror', (err) => mPageErrors.push(String(err)));
  mpage.on('console', (msg) => {
    if (msg.type() === 'error') mConsoleErrors.push(msg.text());
  });

  await mpage.goto(BASE + '/', { waitUntil: 'networkidle' });
  await mpage.waitForSelector('[data-live-home="ready"], .sp-m-home', { timeout: 15000 });
  check('390 Home: zero horizontal overflow', await noOverflow(mpage));
  await mpage.screenshot({ path: `${SHOT_DIR}/01-home-390.png` });

  await mpage.goto(BASE + '/settings', { waitUntil: 'networkidle' });
  await mpage.waitForSelector('[data-screen="S79"]', { timeout: 10000 });
  check('390 Settings: zero horizontal overflow', await noOverflow(mpage));
  await mpage.screenshot({ path: `${SHOT_DIR}/03-settings-390.png` });

  await mpage.goto(BASE + '/settings/people', { waitUntil: 'networkidle' });
  await mpage.waitForSelector('[data-screen="S62"]', { timeout: 10000 });
  const mAlerts = await mpage.locator('[role="alert"]').count();
  check('390 People & access: zero horizontal overflow and 0 red alerts', (await noOverflow(mpage)) && mAlerts === 0, `alerts=${mAlerts}`);
  await mpage.screenshot({ path: `${SHOT_DIR}/04-people-390.png` });

  check('390 Mobile: 0 page errors', mPageErrors.length === 0, mPageErrors.join('; '));
  check('390 Mobile: 0 console errors', mConsoleErrors.length === 0, mConsoleErrors.join('; '));
  await mctx.close();
} finally {
  await browser.close();
}

console.log(`\nSUMMARY: ${passed} passed, ${failed} failed (screenshots in ${SHOT_DIR})`);
process.exit(failed === 0 ? 0 : 1);
