// Browser proof for Enrico's 14-Dec design feedback (A: Design chat, infinite canvas, artifact tabs;
// B: Linked-project canvas board viewer). Read-only against any linked folder (never writes/commits/pushes).
// Usage: node tools/e2e/live/design-feedback-2026-12-14-proof.mjs <base url> <link id> [png dir]
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const { chromium } = createRequire(join(ROOT, 'package.json'))('@playwright/test');
const [base = 'http://127.0.0.1:8517', linkId = 'milestonium', out = '/tmp/spekin-design-feedback-proof'] = process.argv.slice(2);
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] });
let passed = 0;
let failed = 0;
const ok = (msg) => {
  passed++;
  console.log('PASS', msg);
};
const fail = (msg) => {
  failed++;
  console.log('FAIL', msg);
};
const assert = (cond, msg) => (cond ? ok(msg) : fail(msg));

for (const [w, h] of [
  [1440, 900],
  [390, 844],
]) {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push('console: ' + m.text()));

  // ---- A. Demo Design screen: /p/bakau-permits/design ----
  await page.goto(base + '/p/bakau-permits/design', { waitUntil: 'networkidle' });
  await page.waitForTimeout(500);

  const overflowA = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
  assert(overflowA.sw <= overflowA.iw + 2, `${w}x${h} bakau-permits: 0 horizontal overflow (${overflowA.sw} <= ${overflowA.iw})`);

  if (w >= 1024) {
    // A.1 Context chips & dynamic token estimate
    const footBefore = await page.locator('.sp-ctx .f').textContent();
    assert(Boolean(footBefore?.includes('9.8k')), `${w}x${h} chat: initial token estimate shown (${footBefore?.trim()})`);
    await page.locator('.sp-cchip button[aria-label^="Remove "]').first().click();
    const footAfterRemove = await page.locator('.sp-ctx .f').textContent();
    assert(footAfterRemove !== footBefore, `${w}x${h} chat: removing chip updates token estimate (${footAfterRemove?.trim()})`);
    await page.locator('.sp-cchip.add').click();
    await page.locator('.ap-chat-pop [role="menuitem"]').first().click();
    const footAfterAdd = await page.locator('.sp-ctx .f').textContent();
    assert(footAfterAdd === footBefore, `${w}x${h} chat: adding chip restores token estimate (${footAfterAdd?.trim()})`);

    // A.1 Real chat send -> real backend answer
    const textarea = page.locator('aside[aria-label="Conversation"] textarea.ap-ta-input');
    await textarea.fill('Reply with exactly two words: Canvas ready.');
    await page.locator('aside[aria-label="Conversation"] button.sp-send').click();
    await page.waitForFunction(
      () => document.querySelectorAll('aside[aria-label="Conversation"] .sp-ai').length >= 2,
      { timeout: 60000 },
    );
    const replyText = await page.locator('aside[aria-label="Conversation"] .sp-ai').last().textContent();
    assert(Boolean(replyText && replyText.trim().length > 5), `${w}x${h} chat: real backend reply received (${replyText?.trim().slice(0, 60)})`);
    await page.screenshot({ path: join(out, `${w}-A-chat-reply.png`) });

    // A.1 New chat + History + Collapse/Expand
    await page.locator('button[aria-label="New chat"]').click();
    const afterNewCount = await page.locator('aside[aria-label="Conversation"] .sp-ub').count();
    assert(afterNewCount === 0, `${w}x${h} chat: New chat starts a fresh thread`);
    await page.locator('button[aria-label="Chat history"]').click();
    const histItems = await page.locator('.ap-chat-list .ap-chat-item').count();
    assert(histItems >= 1, `${w}x${h} chat: History lists archived thread (${histItems})`);
    await page.locator('.ap-chat-list .ap-chat-item').first().click();
    const restoredCount = await page.locator('aside[aria-label="Conversation"] .sp-ub').count();
    assert(restoredCount >= 1, `${w}x${h} chat: clicking history item restores thread`);

    await page.locator('button[aria-label="Collapse chat"]').click();
    assert((await page.locator('aside[aria-label="Conversation"]').count()) === 0, `${w}x${h} chat: Collapse hides panel`);
    await page.locator('button[aria-label="Expand chat"]').click();
    assert((await page.locator('aside[aria-label="Conversation"]').count()) === 1, `${w}x${h} chat: Expand restores panel`);

    // A.2 Infinite canvas: select, drag, resize, arrows follow, inspector reflects, zoom
    await page.locator('[data-canvas-frame="F-01"]').click();
    const inspF01 = await page.locator('aside[aria-label="Inspector"] .sp-ih b').textContent();
    assert(Boolean(inspF01?.includes('F-01')), `${w}x${h} canvas: selecting F-01 updates inspector (${inspF01})`);

    const f03 = page.locator('[data-canvas-frame="F-03"]');
    await f03.click();
    const arrowBefore = await page.locator('.sp-arrows > path').first().getAttribute('d');
    const boxBefore = await f03.boundingBox();
    assert(Boolean(boxBefore), `${w}x${h} canvas: F-03 has bounding box`);
    if (boxBefore) {
      await page.mouse.move(boxBefore.x + boxBefore.width / 2, boxBefore.y + 10);
      await page.mouse.down();
      await page.mouse.move(boxBefore.x + boxBefore.width / 2 + 60, boxBefore.y + 50, { steps: 6 });
      await page.mouse.up();
      const boxAfterDrag = await f03.boundingBox();
      const arrowAfter = await page.locator('.sp-arrows > path').first().getAttribute('d');
      assert(Boolean(boxAfterDrag && boxAfterDrag.x > boxBefore.x + 30), `${w}x${h} canvas: dragging F-03 moves frame`);
      assert(arrowAfter !== arrowBefore, `${w}x${h} canvas: arrow connector follows moved frame`);

      // Resize via SE handle
      const hdl = f03.locator('[data-handle="se"]');
      const hBox = await hdl.boundingBox();
      if (hBox && boxAfterDrag) {
        await page.mouse.move(hBox.x + hBox.width / 2, hBox.y + hBox.height / 2);
        await page.mouse.down();
        await page.mouse.move(hBox.x + 48, hBox.y + 36, { steps: 6 });
        await page.mouse.up();
        const boxAfterResize = await f03.boundingBox();
        assert(Boolean(boxAfterResize && boxAfterResize.width > boxAfterDrag.width + 20), `${w}x${h} canvas: resizing F-03 via SE handle changes width`);
      }
    }
    await page.locator('button[aria-label="Zoom in"]').click();
    const zoomTxt = await page.locator('.sp-zoom span').textContent();
    assert(zoomTxt === '74%', `${w}x${h} canvas: Zoom in updates zoom (${zoomTxt})`);
    await page.locator('button[aria-label="Fit selection"]').click();
    await page.screenshot({ path: join(out, `${w}-A-canvas-drag-resize.png`) });

    // A.3 Top artifact tabs: switch, close, reopen
    const tabCountStart = await page.locator('.sp-tabs [role="tab"]').count();
    await page.locator('.sp-tabs [role="tab"]', { hasText: 'DESIGN.md' }).click();
    assert((await page.locator('[aria-label="DESIGN.md"]').count()) === 1, `${w}x${h} tabs: clicking DESIGN.md switches work area`);
    await page.locator('.sp-tabs [role="tab"]', { hasText: 'Spec §3' }).click();
    assert((await page.locator('[aria-label="Spec §3"]').count()) === 1, `${w}x${h} tabs: clicking Spec §3 switches work area`);
    await page.locator('.sp-tabs [role="tab"]', { hasText: 'Spec §3' }).locator('.x').click();
    const tabCountAfterClose = await page.locator('.sp-tabs [role="tab"]').count();
    assert(tabCountAfterClose === tabCountStart - 1, `${w}x${h} tabs: clicking x closes tab (${tabCountAfterClose} === ${tabCountStart - 1})`);
    await page.locator('button[aria-label="Open an artifact"]').click();
    await page.locator('.ap-menu [role="menuitem"]', { hasText: 'Spec §3' }).click();
    const tabCountAfterReopen = await page.locator('.sp-tabs [role="tab"]').count();
    assert(tabCountAfterReopen === tabCountStart, `${w}x${h} tabs: opening artifact recreates its tab`);
    await page.screenshot({ path: join(out, `${w}-A-tabs.png`) });
  } else {
    await page.screenshot({ path: join(out, `${w}-A-bakau-phone.png`) });
  }

  // ---- B. Linked project canvas board: /l/<linkId>?stage=design (read-only) ----
  await page.goto(base + `/l/${encodeURIComponent(linkId)}?stage=design`, { waitUntil: 'networkidle' });
  await page.waitForSelector('.lp-dcard', { timeout: 15000 }).catch(() => undefined);
  const dcardCount = await page.locator('.lp-dcard').count();
  assert(dcardCount > 0, `${w}x${h} linked ${linkId}: Design stage lists canvas board cards (${dcardCount})`);

  if (dcardCount > 0) {
    // Click the first canvas board card to open it in the infinite-canvas board experience
    await page.locator('.lp-dcard .lp-dthumb-btn').first().click();
    await page.waitForSelector('.sp-cv [data-canvas-frame]', { timeout: 15000 });
    await page.waitForTimeout(1200);
    const frameCount = await page.locator('.sp-cv [data-canvas-frame]').count();
    const hasIframe = (await page.locator('.ap-cvb-iframe').count()) > 0;
    const iframeBodyLen = await page.evaluate(() => {
      const f = document.querySelector('.ap-cvb-iframe');
      try {
        return (f?.contentDocument?.body?.innerText ?? '').trim().length;
      } catch {
        return -1;
      }
    });
    const hasTabs = (await page.locator('.sp-tabs[aria-label="Open artifacts"]').count()) > 0;
    const hasChat = (await page.locator('aside[aria-label="Conversation"]').count()) > 0;
    const hasInsp = (await page.locator('aside[aria-label="Inspector"]').count()) > 0;
    assert(frameCount >= 1 && hasIframe, `${w}x${h} linked board: renders ${frameCount} canvas frame(s) with iframe (body text ${iframeBodyLen} chars)`);
    assert(hasTabs && hasChat && hasInsp, `${w}x${h} linked board: has artifact tabs, Design chat, and Inspector`);

    const overflowB = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
    assert(overflowB.sw <= overflowB.iw + 2, `${w}x${h} linked board: 0 horizontal overflow (${overflowB.sw} <= ${overflowB.iw})`);
    await page.screenshot({ path: join(out, `${w}-B-linked-canvas.png`) });

    // Verify raw source view is still accessible
    await page.locator('.sp-seg button', { hasText: 'Document' }).click();
    await page.waitForSelector('[data-feature="F716"]', { timeout: 10000 });
    ok(`${w}x${h} linked board: Document/Source view opens raw source (F716)`);
  }

  assert(errors.length === 0, `${w}x${h}: 0 page/console errors (${errors.slice(0, 3).join(' | ')})`);
  await page.close();
}

await browser.close();
console.log(`\nSummary: ${passed} passed, ${failed} failed. Screenshots in ${out}`);
process.exit(failed ? 1 : 0);
