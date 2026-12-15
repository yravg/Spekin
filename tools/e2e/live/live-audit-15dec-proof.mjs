// Live Playwright proof for the 15-Dec-2026 live-app audit (5 fixes), regenerated for the
// follow-up spec: both review gaps closed with honest captures.
//   Gap 1: the composer capture must show the ENABLED composer and the script must prove a
//          successful send (user turn recorded, run bar shows the agent working). Before the
//          send the script selects Claude Code on the usage screen — the only agentId the Rust
//          run-start port accepts — so the send is genuinely accepted, not refused with 501.
//   Gap 2: the card-menu capture must show the OPEN menu with the Duplicate item visible at
//          both 1440x900 and 390x844, then perform the duplicate, capture the resulting
//          card/row, and clean up.
// Saves screenshots under /tmp/spekin-live-audit-15dec-proof/ (NN-name-<viewport>.png).
// Usage: SPEKIN_URL=<origin of the running app> node tools/e2e/live/live-audit-15dec-proof.mjs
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

// Poll a page-side predicate until truthy or the timeout expires; returns the last boolean.
// An optional fifth argument is passed through to page.evaluate as the predicate's parameter.
async function waitFor(page, predicate, timeout = 20000, interval = 250, arg = undefined) {
  const t0 = Date.now();
  for (;;) {
    let hit = false;
    try {
      hit = Boolean(await page.evaluate(predicate, arg));
    } catch {
      hit = false;
    }
    if (hit) return true;
    if (Date.now() - t0 >= timeout) return false;
    await new Promise((r) => setTimeout(r, interval));
  }
}

const browser = await chromium.launch({ headless: true });

try {
  // ══ 1440x900 Desktop proof ══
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
  await page.locator('[data-feature="F738"] .int-chip', { hasText: 'Ready' }).first().click();
  const readyHeading = (await page.locator('[data-feature="F735"] .int-sh b').first().textContent())?.trim() || '';
  const readyCards = await page.locator('[data-recent-grid] .int-card').count();
  check(
    'Fix 1 (1440): Filtering by "Ready" reconciles count with visible cards',
    readyHeading === `Matching projects (${readyCards})`,
    `heading="${readyHeading}" cards=${readyCards}`,
  );
  await page.getByRole('button', { name: 'Clear filters' }).click();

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

  // ══ Gap 1: the composer capture must show the ENABLED composer, and the send must be proven ══
  // Pick the subject from the LIVE set only: /api/projects wraps every record with its deletion
  // state (the same flag the home grid uses to split the Projects / Recently deleted tabs), while
  // the engine listing /od/api/projects still includes recently deleted projects — navigating to
  // one of those renders the "is in Recently deleted" tombstone instead of the agent picker.
  const liveProjects = (await page.evaluate(async () => {
    const r = await fetch('/api/projects');
    if (!r.ok) return [];
    const j = await r.json();
    const rows = Array.isArray(j) ? j : Array.isArray(j.projects) ? j.projects : [];
    return rows.filter((x) => x && x.deleted === false && x.record && x.record.id).map((x) => x.record);
  }));
  if (liveProjects.length > 0) {
    const pid = liveProjects[0].id;

    // What enables Send on this machine: a detected local agent the run-start port accepts.
    // Select Claude Code explicitly — the only agentId POST /od/api/runs accepts — so the send
    // below is genuinely accepted instead of refused with 501 NOT_IMPLEMENTED.
    await page.goto(`${BASE}/p/${encodeURIComponent(pid)}/usage`, { waitUntil: 'networkidle' });
    const pickerReady = await waitFor(page, () => document.querySelectorAll('[data-feature="F296"]').length > 0, 10000);
    let agentPicked = false;
    if (pickerReady) {
      await page.locator('[data-feature="F296"] button[role="radio"]', { hasText: 'Claude Code' }).first().click();
      agentPicked = await waitFor(
        page,
        () => {
          const rows = [...document.querySelectorAll('[data-feature="F296"] button[role="radio"]')];
          const row = rows.find((b) => (b.textContent || '').includes('Claude Code'));
          return Boolean(row && row.getAttribute('aria-checked') === 'true');
        },
        10000,
      );
    }
    check(
      'Gap 1 (1440): selecting Claude Code persists the agent choice',
      agentPicked,
      pickerReady ? '' : 'the usage screen renders no agent picker (subject may be a recently deleted tombstone)',
    );

    await page.goto(`${BASE}/p/${encodeURIComponent(pid)}/design`, { waitUntil: 'networkidle' });
    await page.waitForSelector('.sp-comp', { timeout: 15000 });
    await page.waitForFunction(
      () => {
        const txt = document.querySelector('.sp-model')?.textContent || '';
        return txt.length > 0 && !txt.includes('Looking for an agent');
      },
      { timeout: 15000 },
    );
    const sendBtn = page.locator('.sp-comp button[aria-label="Send"]').first();
    const srcText = ((await page.locator('.sp-comp .sp-model .src').first().textContent()) || '').trim();
    const estText = ((await page.locator('.sp-comp .sp-est').first().textContent()) || '').trim();

    // Document the blocked state exactly as the code defines it: an empty draft disables Send
    // and carries the reason on the button itself (title / data-send-blocked).
    const disabledBefore = await sendBtn.isDisabled();
    const blockedAttr = (await sendBtn.getAttribute('data-send-blocked')) || (await sendBtn.getAttribute('title')) || '';
    check(
      'Gap 1 (1440): empty draft disables Send and the button carries the reason',
      disabledBefore && blockedAttr === 'Type a message to send.',
      `disabled=${disabledBefore} reason="${blockedAttr}"`,
    );

    // Type → Send enables; capture the enabled composer the filename promises.
    const PROOF_TEXT = 'Composer proof ' + Math.random().toString(36).slice(2, 8) + ' readiness check';
    await page.locator('.sp-comp textarea').first().fill(PROOF_TEXT);
    const disabledAfter = await sendBtn.isDisabled();
    const hintCount = await page.locator('.sp-send-hint').count();
    const modelText = ((await page.locator('.sp-comp .sp-model').first().textContent()) || '').trim();
    check(
      'Gap 1 (1440): typing enables Send and clears the blocked reason',
      !disabledAfter && hintCount === 0 && srcText === 'Local' && modelText.includes('Claude Code') && estText.includes('Spekin credits'),
      `disabled=${disabledAfter} hints=${hintCount} model="${modelText.slice(0, 60)}"`,
    );
    await page.screenshot({ path: `${SHOT_DIR}/02-composer-ready-1440.png` });

    // Click Send → the send must be accepted: the typed turn itself appears in the transcript,
    // and the run bar shows the agent working.
    await sendBtn.click();
    const turnSeen = await waitFor(
      page,
      (text) => [...document.querySelectorAll('.sp-msgs .sp-ub')].some((e) => e.textContent.includes(text)),
      20000,
      250,
      PROOF_TEXT,
    );
    const runSeen = await waitFor(page, () => Boolean(document.querySelector('.sp-run')), 20000);
    const runText = ((await page.locator('.sp-run').first().textContent().catch(() => '')) || '').trim();
    const runHint = ((await page.locator('.sp-send-hint').first().textContent().catch(() => '')) || '').trim();
    check(
      'Gap 1 (1440): Send was accepted — user turn recorded and the run bar names the working agent',
      turnSeen && runSeen && /Recording the run|Starting|is working|Stopping/.test(runText),
      `turns=${turnSeen} run="${runText.slice(0, 90)}" hint="${runHint.slice(0, 90)}"`,
    );
    await page.screenshot({ path: `${SHOT_DIR}/06-composer-sending-1440.png` });

    // Deterministic cleanup: stop the run so no agent turn lingers after the script exits.
    const stopBtn = page.locator('button[aria-label="Stop run"]');
    if ((await stopBtn.count()) > 0 && (await stopBtn.isEnabled().catch(() => false))) await stopBtn.click();
    const runCleared = await waitFor(page, () => !document.querySelector('.sp-run'), 15000);
    check('Gap 1 (1440): Stop run clears the run bar (no lingering run)', runCleared, '');
  } else {
    check('Gap 1 (1440): live project exists to verify composer', false, 'no live projects found');
  }

  // ══ Gap 2: the card-menu capture must show the OPEN menu with Duplicate, then perform the duplicate ══
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-live-home="ready"]', { timeout: 15000 });
  const firstMenuBtn = page.locator('[data-recent-grid] .int-card button[aria-label^="Actions for "]').first();
  if ((await firstMenuBtn.count()) > 0) {
    const cardsBefore = await page.locator('[data-recent-grid] .int-card').count();
    const firstName = (((await firstMenuBtn.getAttribute('aria-label')) || '').replace(/^Actions for /, '')).trim();
    await firstMenuBtn.click();
    const menuOpen = await waitFor(page, () => {
      const m = document.querySelector('[role="menu"]');
      if (!m) return false;
      const r = m.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    }, 5000);
    const menuItems = (await page.locator('[role="menu"] [role="menuitem"]').allTextContents()).map((t) => t.trim());
    check(
      'Gap 2 (1440): three-dot menu opens with Open / Rename / Duplicate / Delete visible',
      menuOpen &&
        menuItems.includes('Open') &&
        menuItems.includes('Rename') &&
        menuItems.includes('Duplicate') &&
        menuItems.includes('Delete'),
      `items=${JSON.stringify(menuItems)}`,
    );
    await page.screenshot({ path: `${SHOT_DIR}/05-card-menu-duplicate-1440.png` });

    // Perform the duplicate from the open menu, then prove the copy card landed in the grid.
    await page.locator('[role="menu"] [role="menuitem"]', { hasText: 'Duplicate' }).first().click();
    const copyLanded = await waitFor(
      page,
      () => [...document.querySelectorAll('[data-recent-grid] .int-card')].some((c) => (c.textContent || '').includes('(copy)')),
      20000,
    );
    const cardsAfter = await page.locator('[data-recent-grid] .int-card').count();
    check(
      'Gap 2 (1440): duplicate created the "(copy)" card in the grid',
      copyLanded && cardsAfter === cardsBefore + 1,
      `cards ${cardsBefore}→${cardsAfter} firstName="${firstName}"`,
    );
    await page.screenshot({ path: `${SHOT_DIR}/06-duplicate-result-1440.png` });

    // Clean up: delete the copy through its own menu so the workspace returns to baseline.
    await page
      .locator('[data-recent-grid] .int-card', { hasText: '(copy)' })
      .first()
      .locator('button[aria-label^="Actions for "]')
      .click();
    await page.waitForSelector('[role="menu"]', { state: 'visible', timeout: 5000 });
    await page.locator('[role="menu"] [role="menuitem"]', { hasText: 'Delete' }).first().click();
    const copyGone = await waitFor(
      page,
      () => ![...document.querySelectorAll('[data-recent-grid] .int-card')].some((c) => (c.textContent || '').includes('(copy)')),
      20000,
    );
    check('Gap 2 (1440): cleanup deleted the copy; grid back to baseline', copyGone, '');
  } else {
    check('Gap 2 (1440): native project card present to verify Duplicate menu', false, 'no native project card found');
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

  // ══ 390x844 Mobile proof ══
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

  // Gap 2 (mobile): the action sheet must expose the working Duplicate item (F135 parity with desktop).
  const mTrigger = mpage.locator('.mod-pl button[aria-label^="Actions for "]').first();
  if ((await mTrigger.count()) > 0) {
    const mRowsBefore = await mpage.locator('.mod-pl [data-project]').count();
    await mTrigger.click();
    // The sheet mounts instantly but slides up over 220ms (ap-t01-rise), so a DOM-only presence
    // check passes on the first frame while the panel is still below the fold and the capture would
    // show a plain list. Wait until the dialog and every row are genuinely on screen, then let the
    // entrance animations finish, so the assertion and the pixels describe the same settled state.
    const sheetSettled = await waitFor(
      mpage,
      () => {
        const sh = document.querySelector('.mod-sh[role="dialog"]');
        if (!sh) return false;
        const r = sh.getBoundingClientRect();
        if (!(r.height > 0 && r.top < window.innerHeight - 8 && r.bottom > 8)) return false;
        const rows = [...document.querySelectorAll('.mod-sa')];
        return (
          rows.length >= 3 &&
          rows.every((b) => {
            const br = b.getBoundingClientRect();
            return br.height > 0 && br.top < window.innerHeight - 4 && br.bottom > 4;
          })
        );
      },
      8000,
    );
    await mpage.waitForTimeout(350);
    const sheetButtons = (await mpage.locator('.mod-sa').allTextContents()).map((t) => t.trim());
    check(
      'Gap 2 (390): action sheet opens with Open / Duplicate / Delete visible',
      sheetSettled && JSON.stringify(sheetButtons) === JSON.stringify(['Open', 'Duplicate', 'Delete']),
      `buttons=${JSON.stringify(sheetButtons)}`,
    );
    await mpage.screenshot({ path: `${SHOT_DIR}/05-card-menu-duplicate-390.png` });

    // Perform the duplicate from the open sheet, then prove the copy row landed in the list.
    await mpage.locator('.mod-sa', { hasText: 'Duplicate' }).first().click();
    const mCopyLanded = await waitFor(
      mpage,
      () => [...document.querySelectorAll('.mod-pl [data-project]')].some((c) => (c.textContent || '').includes('(copy)')),
      20000,
    );
    await mpage.waitForTimeout(350);
    const mRowsAfter = await mpage.locator('.mod-pl [data-project]').count();
    check(
      'Gap 2 (390): duplicate created the "(copy)" row in the list',
      mCopyLanded && mRowsAfter === mRowsBefore + 1,
      `rows ${mRowsBefore}→${mRowsAfter}`,
    );
    await mpage.screenshot({ path: `${SHOT_DIR}/06-duplicate-result-390.png` });

    // Clean up: delete the copy through its own sheet so the workspace returns to baseline.
    await mpage
      .locator('.mod-pl [data-project]', { hasText: '(copy)' })
      .locator('button[aria-label^="Actions for "]')
      .click();
    await waitFor(mpage, () => [...document.querySelectorAll('.mod-sa')].some((b) => b.textContent.trim() === 'Delete'), 5000);
    await mpage.locator('.mod-sa', { hasText: 'Delete' }).first().click();
    const mCopyGone = await waitFor(
      mpage,
      () => ![...document.querySelectorAll('.mod-pl [data-project]')].some((c) => (c.textContent || '').includes('(copy)')),
      20000,
    );
    check('Gap 2 (390): cleanup deleted the copy; list back to baseline', mCopyGone, '');
  } else {
    check('Gap 2 (390): mobile project row exists to verify the action sheet', false, 'no mobile project rows found');
  }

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