// Replays one board state's click path from tools/harness/paths/<ID>.json for the shared yravg canvas check
// (yravg-extensions js/canvas/check.mjs, scene contract: default export (page, h)). The paths are the same ones
// Spekin's own state gate (tools/harness/state-gate.mjs) drives, so both checks reach a state the same way.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
const PATHS = fileURLToPath(new URL('../harness/paths/', import.meta.url));
const STEP_MS = 15000;

export async function replay(page, h, id) {
  const j = JSON.parse(fs.readFileSync(PATHS + id + '.json', 'utf8'));
  const name = h.state || Object.keys(j.states)[0];
  const p = j.states[name];
  if (!p) throw new Error(id + ' has no click path for state ' + name);
  const base = h.base.replace(/\/$/, '');
  for (const [i, s] of p.steps.entries()) {
    if (s.goto !== undefined) {
      if (i > 0) throw new Error('goto after the first step is a URL shortcut');
      await page.goto(base + s.goto);
    } else if (s.wait) await page.waitForSelector(s.wait, { timeout: STEP_MS });
    else if (s.click) await page.locator(s.click).first().click({ timeout: STEP_MS });
    // clickIf: a click that only happens when the control is there (a star kept on from an earlier state of the same board)
        else if (s.clickIf) { if (await page.locator(s.clickIf).count()) await page.locator(s.clickIf).first().click({ timeout: STEP_MS }); }
        else if (s.dblclick) await page.locator(s.dblclick).first().dblclick({ timeout: STEP_MS });
    else if (s.hover) await page.locator(s.hover).first().hover({ timeout: STEP_MS });
    else if (s.press) await page.keyboard.press(s.press);
    else if (s.type) await page.locator(s.type[0]).first().fill(s.type[1], { timeout: STEP_MS });
    else throw new Error('unknown step ' + JSON.stringify(s));
  }
  await page.waitForSelector('[data-screen="' + (p.screen || id) + '"]', { timeout: STEP_MS });
}
