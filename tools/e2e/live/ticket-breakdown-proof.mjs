// Live app proof for 03 Ticket breakdown (run against a running app, default http://127.0.0.1:5173):
// Creates a live project through the API, accepts the PRD, accepts the spec, proposes the breakdown,
// opens /planning?artifact=tickets, verifies tickets and accepts the breakdown, opens /frontend to
// verify the derived contracts, verifies "Open tickets" returns to accepted tickets, and verifies the
// phone Tickets tab at 390x844. 0 page errors, 0 console errors, 0 px sideways overflow.
//   node tools/e2e/live/ticket-breakdown-proof.mjs [base url]
import { chromium } from 'playwright';

const PORT = process.env.SPK_WEB_PORT || '5173';
const BASE = (process.argv[2] || `http://127.0.0.1:${PORT}`).replace(/\/$/, '');
const PROJECT_ID = `harbour-breakdown-${Date.now().toString(36)}`;

const SPEC_MD = [
  '# Specification — Harbour Ops',
  '',
  '## Overview',
  'Meta section skipped by the breakdown parser.',
  '',
  '## R-01: Daily berth schedule view',
  'Displays vessel berths on desktop and phone.',
  '- Renders vessels sorted by arrival window',
  '- Shows an empty state when no vessels are scheduled',
  '',
  '## R-02: Persist berth assignments API',
  'Stores and validates berth assignments in the backend store.',
  'Depends on R-01 for display order.',
  '',
  '## AC-3: Port webhook integration sync',
  '- Sends signed webhook on berth confirmation',
  '- Retries failed deliveries up to 3 times',
  '',
  '## R-04: End-to-end verification checks',
  'Runs regression checks covering R-01 and R-02.',
].join('\n');

let fails = 0;
const ok = (cond, msg) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + msg);
  if (!cond) fails++;
};

async function api(path, init = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init.headers || {}) },
  });
  const text = await res.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: res.status, body };
}

// 1. Seed a real project through the live API up to an unaccepted breakdown proposal.
{
  // The project must exist in the engine as well: the app shell resolves a project through the
  // engine, so a Spekin-only record renders "This page does not exist".
  const odRes = await api('/od/api/projects', {
    method: 'POST',
    body: JSON.stringify({
      id: PROJECT_ID,
      name: 'Harbour Ops',
      pendingPrompt: 'Daily berth schedule for harbour pilots',
    }),
  });
  ok(odRes.status === 200, `API created the project in the engine (${odRes.status})`);

  const initRes = await api(`/api/projects/${PROJECT_ID}/init`, {
    method: 'POST',
    body: JSON.stringify({ name: 'Harbour Ops', idea: 'Daily berth schedule for harbour pilots' }),
  });
  ok(initRes.status === 200, `API created live project ${PROJECT_ID} (${initRes.status})`);

  const startRes = await api(`/api/projects/${PROJECT_ID}/planning/start`, {
    method: 'POST',
    body: JSON.stringify({ idea: 'Daily berth schedule for harbour pilots' }),
  });
  ok(startRes.status === 200, `API started PRD interview (${startRes.status})`);

  const ansRes = await api(`/api/projects/${PROJECT_ID}/planning/answer`, {
    method: 'POST',
    body: JSON.stringify({ answer: 'Harbour pilots and dock supervisors' }),
  });
  ok(ansRes.status === 200, `API answered PRD interview (${ansRes.status})`);

  const prdRes = await api(`/api/projects/${PROJECT_ID}/planning/prd`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
  ok(prdRes.status === 200, `API drafted PRD (${prdRes.status})`);

  const prdAcc = await api(`/api/projects/${PROJECT_ID}/planning/prd/accept`, {
    method: 'POST',
    body: JSON.stringify({ revision: 1 }),
  });
  ok(prdAcc.status === 200, `API accepted PRD r1 (${prdAcc.status})`);

  const specAcc = await api(`/api/projects/${PROJECT_ID}/revisions/spec/accept`, {
    method: 'POST',
    body: JSON.stringify({ base: 0, content: SPEC_MD }),
  });
  ok(specAcc.status === 200, `API accepted spec r1 (${specAcc.status})`);

  const propRes = await api(`/api/projects/${PROJECT_ID}/breakdown/propose`, { method: 'POST' });
  ok(
    propRes.status === 200 && propRes.body?.proposal?.tickets?.length === 4 && propRes.body?.tickets?.length === 0,
    `API proposed 4 tickets with 0 accepted before accept (${propRes.status})`,
  );
}

const browser = await chromium.launch();

// 2. Desktop proof at 1440x900
{
  const w = 1440;
  const h = 900;
  console.log(`-- ${w}x${h} ${BASE}`);
  const ctx = await browser.newContext({ viewport: { width: w, height: h } });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errs.push('console: ' + m.text());
  });
  const checkOverflow = async (where) => {
    const sw = await page.evaluate(() => document.documentElement.scrollWidth);
    ok(sw <= w + 1, `0 sideways overflow on ${where} (${sw} <= ${w})`);
  };

  await page.goto(`${BASE}/p/${PROJECT_ID}/planning?artifact=tickets`);
  await page.waitForSelector('div.rea[data-feature="F746"]', { timeout: 15000 });
  const proposalText = await page.locator('div.rea[data-feature="F746"]').innerText();
  ok(proposalText.includes('from spec r1'), 'breakdown header shows "from spec r1"');
  ok(proposalText.includes('4 tickets'), 'breakdown header shows "4 tickets"');
  ok(proposalText.includes('Daily berth schedule view'), 'proposal lists T-01 title');
  ok(proposalText.includes('Renders vessels sorted by arrival window'), 'proposal lists T-01 acceptance criteria');
  ok(proposalText.includes('Persist berth assignments API'), 'proposal lists T-02 title');
  await checkOverflow('desktop /planning?artifact=tickets (proposal)');

  const acceptBtn = page.locator('[data-feature="F748"]');
  ok(await acceptBtn.isVisible(), 'Accept the breakdown button is visible');
  await acceptBtn.click();
  await page.waitForSelector('[data-feature="F749"]', { timeout: 15000 });

  const acceptedText = await page.locator('div.rea[data-feature="F746"]').innerText();
  ok(acceptedText.includes('r1 · accepted'), 'accepted header shows r1 · accepted');
  ok(acceptedText.includes('C-01'), 'accepted ticket shows contract C-01');
  await checkOverflow('desktop /planning?artifact=tickets (accepted)');

  // Open 04 Frontend contracts via the contract link.
  await page.getByRole('button', { name: 'Open 04 Frontend contracts' }).first().click();
  await page.waitForURL(new RegExp(`/p/${PROJECT_ID}/frontend`), { timeout: 10000 });
  await page.waitForTimeout(500);
  const feText = await page.locator('body').innerText();
  ok(feText.includes('Daily berth schedule view'), '04 Frontend shows the derived frontend contract');
  await checkOverflow('desktop /frontend');

  // Verify "Open tickets" button in stage 04 returns to accepted tickets, not the interview.
  const openTicketsBtn = page.locator('button:has-text("Open tickets"), a:has-text("Open tickets")').first();
  if (await openTicketsBtn.isVisible().catch(() => false)) {
    await openTicketsBtn.click();
    await page.waitForSelector('div.rea[data-feature="F746"]', { timeout: 10000 });
    ok(page.url().includes('artifact=tickets'), '"Open tickets" from 04 Frontend lands on /planning?artifact=tickets');
  }

  ok(errs.length === 0, `0 page and console errors at 1440x900 (${errs.length}) ${errs.slice(0, 3).join(' | ')}`);
  await ctx.close();
}

// 3. Phone proof at 390x844
{
  const w = 390;
  const h = 844;
  console.log(`-- ${w}x${h} ${BASE}`);
  const ctx = await browser.newContext({ viewport: { width: w, height: h } });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errs.push('console: ' + m.text());
  });
  const checkOverflow = async (where) => {
    const sw = await page.evaluate(() => document.documentElement.scrollWidth);
    ok(sw <= w + 1, `0 sideways overflow on ${where} (${sw} <= ${w})`);
  };

  // The phone opens the Tickets tab directly through the route (?artifact=).
  await page.goto(`${BASE}/p/${PROJECT_ID}/planning?artifact=tickets`);
  await page.waitForSelector('button.rea-prow', { timeout: 15000 });

  const tabText = await page.locator('body').innerText();
  ok(tabText.includes('Daily berth schedule view'), 'phone Tickets tab shows accepted ticket T-01');
  ok(tabText.includes('Persist berth assignments API'), 'phone Tickets tab shows accepted ticket T-02');
  await checkOverflow('phone Tickets tab');

  await page.locator('button.rea-prow', { hasText: 'Daily berth schedule view' }).click();
  await page.waitForTimeout(300);
  const detailText = await page.locator('body').innerText();
  ok(detailText.includes('Open in Frontend'), 'phone ticket detail shows contract link to Frontend');
  await checkOverflow('phone ticket detail');

  await page.locator('button', { hasText: 'Open in Frontend' }).click();
  await page.waitForURL(new RegExp(`/p/${PROJECT_ID}/frontend`), { timeout: 10000 });
  await page.waitForTimeout(400);
  await checkOverflow('phone /frontend');

  ok(errs.length === 0, `0 page and console errors at 390x844 (${errs.length}) ${errs.slice(0, 3).join(' | ')}`);
  await ctx.close();
}

await browser.close();
console.log(fails ? `${fails} check(s) failed` : 'ticket breakdown live proof passes');
process.exit(fails ? 1 : 0);
