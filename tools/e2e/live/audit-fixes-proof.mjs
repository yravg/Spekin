// Live proof of the 13 Dec 2026 audit fixes (docs/handoff/supplement-2026-12-13-audit-fixes.md), read-only: it opens
// dialogs and switches views but never creates, renames, links or deletes anything.
//   node tools/e2e/live/audit-fixes-proof.mjs [base url] [own project id]
// At 1440x900 and 390x844: 0 page errors, 0 console errors, no sideways scroll on every page it visits.
// On a *.ts.net address it unlocks with the tailnet token from $SPEKIN_DATA/tailnet-token (never printed).
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';

const BASE = (process.argv[2] || 'http://127.0.0.1:5173').replace(/\/$/, '');
const OWN = process.argv[3] || 'hatchpos';
let fails = 0;
const ok = (c, m) => {
  console.log((c ? 'PASS ' : 'FAIL ') + m);
  if (!c) fails++;
};

const browser = await chromium.launch();
for (const [w, h] of [
  [1440, 900],
  [390, 844],
]) {
  const phone = w < 1024;
  const tag = '@' + w;
  const ctx = await browser.newContext({ viewport: { width: w, height: h } });
  const p = await ctx.newPage();
  const errs = [];
  const asked = [];
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  p.on('console', (m) => m.type() === 'error' && errs.push('console: ' + m.text()));
  p.on('request', (r) => asked.push(r.url()));
  if (/\.ts\.net$/.test(new URL(BASE).hostname)) {
    const token = readFileSync(join(process.env.SPEKIN_DATA || join(homedir(), '.spekin'), 'tailnet-token'), 'utf8').trim();
    const r = await p.goto(BASE + '/?spk=' + encodeURIComponent(token));
    ok(r?.status() === 200, tag + ' signed in on ' + new URL(BASE).host + ': HTTP ' + r?.status());
  }
  const overflow = async (where) => {
    const o = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
    ok(o.sw <= o.iw + 2, `${tag} ${where}: no sideways scroll (${o.sw} <= ${o.iw})`);
  };
  const go = async (path, ready) => {
    const r = await p.goto(BASE + path);
    ok(r?.status() === 200, `${tag} GET ${path} HTTP ${r?.status()}`);
    await p.waitForSelector(ready, { timeout: 25000 });
    await p.waitForTimeout(400);
  };

  // Line 3: one door, no silent domain.
  await go('/', '[data-screen="S27"]');
  await overflow('home');
  const idea = 'A permit renewal tracker for a small yard team, with reminders.';
  await p.locator('textarea[aria-label="What do you want to build?"]').first().fill(idea);
  await p.locator(phone ? 'button:has-text("Start")' : 'button.sp-send[aria-label="Start"]').first().click();
  const dlg = p.locator('[role="dialog"]').filter({ hasText: 'New project' }).first();
  await dlg.waitFor({ timeout: 5000 });
  ok((await dlg.locator('textarea').inputValue()) === idea, `${tag} line 3: Start opens New project with the idea filled in`);
  const create = dlg.locator('button', { hasText: 'Create project' });
  ok(await create.isDisabled(), `${tag} line 3: no domain chosen, Create waits`);
  await dlg.locator(phone ? '.mod-chb' : '.int-rc').filter({ hasText: 'Project control' }).first().click();
  ok(!(await create.isDisabled()), `${tag} line 3: Create enabled once a domain is chosen (not pressed: read-only proof)`);
  await overflow('New project dialog');
  await p.keyboard.press('Escape');

  if (!phone) {
    // Line 15: the count includes linked folders; the card menu has Rename (opened, then cancelled).
    const n = await p.locator('.int-rail .n').first().textContent().catch(() => null);
    const links = await p.evaluate(async () => (await (await fetch('/api/links')).json()).links?.length ?? 0);
    const own = await p.evaluate(async () => (await (await fetch('/od/api/projects')).json()).projects?.length ?? 0);
    ok(n !== null && Number(n) >= links, `${tag} line 15: Projects count ${n} includes ${links} linked folder(s) (engine projects ${own})`);
    ok((await p.locator('.int-th:not([aria-label])').count()) === 0, `${tag} line 15: every card thumbnail has a name`);
    await go('/projects', '[data-screen="S27"]');
    const menu = p.locator('[aria-label^="Actions for"]').first();
    if (await menu.count()) {
      await menu.click();
      await p.locator('[role="menuitem"]', { hasText: 'Rename' }).first().click();
      ok(await p.locator('[role="dialog"][aria-label="Rename project"] input').isVisible(), `${tag} line 13: Rename opens from the card menu`);
      await p.locator('[role="dialog"][aria-label="Rename project"] button', { hasText: 'Cancel' }).click();
    }
  }

  // Line 2, 10, 14: your own project's later stage.
  await go('/p/' + OWN + '/frontend', '[data-gap], [data-screen]');
  const gap = await p.locator('[data-gap]').first().getAttribute('data-gap').catch(() => null);
  const body = await p.locator('body').innerText();
  ok(gap !== null && !body.includes('Planning comes first'), `${tag} line 2: Frontend names what is missing (gap ${gap}), never "Planning comes first"`);
  const missing = await p.locator('.sp-doc h3 + p').first().textContent().catch(() => '');
  console.log(`      wording: "${missing}"`);
  await overflow('own project Frontend');
  if (!phone) {
    const top = p.locator('.sp-top');
    ok((await top.locator('.sp-proj kbd').textContent()) === '⌘K', `${tag} line 10: header has the Cmd+K hint`);
    ok((await top.locator('.sp-chip').count()) === 2, `${tag} line 10: Increment and Spec chips`);
    ok((await p.locator('.sp-insp .sp-row').count()) === 3, `${tag} line 10: the inspector lists the 3 earlier stages`);
    await top.locator('.sp-lang button', { hasText: 'ID' }).click();
    ok((await p.locator('.sp-doc h3').first().textContent()) === 'Yang belum ada', `${tag} line 10: ID switches the shell's words`);
    await top.locator('.sp-lang button', { hasText: 'EN' }).click();
    await top.locator('.sp-proj').click();
    ok(await p.locator('[aria-label="Command palette"] input').isVisible(), `${tag} line 10: the project button opens the palette`);
    await p.keyboard.press('Escape');
    const meter = (await top.locator('.sp-meter').textContent().catch(() => '')) ?? '';
    const usage = await p.evaluate(async (id) => (await fetch('/api/projects/' + id + '/usage')).json(), OWN).catch(() => null);
    const hosted = Boolean(usage && (usage.used || usage.reserved || usage.pending));
    ok(hosted === meter.includes('Credits'), `${tag} line 14: credit bar only with hosted credits (hosted ${hosted}, meter "${meter.trim()}")`);
  }

  // Line 7, 15: Models and usage reuses the agent list; Scan again probes fresh; no install paths.
  await go('/p/' + OWN + '/usage', '.mod-card[data-feature="F296"]');
  await p.waitForSelector('[data-feature="F296"][data-live="ready"], [data-feature="F296"][data-live="failed"]', { timeout: 30000 });
  const t0 = Date.now();
  await p.reload();
  await p.waitForSelector('[data-feature="F296"][data-live="ready"]', { timeout: 30000 });
  const second = Date.now() - t0;
  ok(second < 3000, `${tag} line 7: the agent list comes back in ${second} ms on a second visit (cache)`);
  const agentsText = await p.locator('.mod-card[data-feature="F296"]').innerText();
  ok(!/\/(Users|opt|usr|home)\//.test(agentsText), `${tag} line 15: no install path on Models and usage`);
  await p.locator('.mod-card[data-feature="F296"] .mod-h button', { hasText: 'Scan again' }).click();
  await p.waitForTimeout(500);
  ok(asked.some((u) => u.includes('/api/agents?fresh=1')), `${tag} line 7: Scan again asks /api/agents?fresh=1`);
  await overflow('Models and usage');

  // Line 8, 5: Meranti's Planning is the project shell; S04 only from Add feature, with the English label; Demo badge.
  await go('/p/meranti-yard/planning', '[data-screen]');
  ok((await p.locator('[data-screen="S04"]').count()) === 0, `${tag} line 8: Meranti Planning is not the S04 interview`);
  if (!phone) ok((await p.locator('button.sp-stage').count()) === 8, `${tag} line 8: the stage bar is there`);
  ok(await p.locator('[data-demo-badge]').isVisible(), `${tag} line 5: the demo screen carries the Demo badge`);
  await overflow('Meranti Planning');
  if (!phone) {
    await go('/p/meranti-yard/spec?depth=impact', '[data-screen]');
    await p.locator('button[data-feature="F447"]', { hasText: 'Add feature' }).click();
    await p.waitForSelector('[data-screen="S04"]', { timeout: 10000 });
    ok((await p.locator('header.gpa-ih').innerText()).includes('Enough, write the pitch (Cukup, buat pitch)'), `${tag} line 8: Add feature opens S04; English label, Indonesian in brackets`);
    await overflow('S04 from Add feature');
  }
  await go('/p/' + OWN + '/planning', '[data-screen]');
  ok((await p.locator('[data-demo-badge]').count()) === 0, `${tag} line 5: your own project has no Demo badge`);

  // Line 15: /masuk fits a phone.
  await go('/masuk', '[data-screen]');
  await overflow('/masuk');

  ok(errs.length === 0, `${tag} 0 page and console errors (${errs.length}) ${errs.slice(0, 4).join(' | ')}`);
  await ctx.close();
}
await browser.close();
console.log(fails ? fails + ' check(s) failed' : 'audit fixes live proof passes');
process.exit(fails ? 1 : 0);
