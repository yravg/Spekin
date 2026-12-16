// End-to-end live browser proof for Spekin's yravgCapture engine integration:
// capture-from-screen, Annotate, Grab, Draw, and <web-capture> intake at 1440x900 and 390x844.
// Usage: node tools/e2e/live/yravg-capture-proof.mjs http://127.0.0.1:5197
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';

const BASE = (process.argv[2] || 'http://127.0.0.1:5197').replace(/\/$/, '');
const OUT_DIR = join(process.cwd(), 'tools', 'e2e', 'out');
mkdirSync(OUT_DIR, { recursive: true });

let pass = 0;
let fail = 0;
const ok = (c, m) => {
  console.log((c ? 'PASS ' : 'FAIL ') + m);
  if (c) pass++;
  else fail++;
};

const health = await fetch(BASE + '/api/health').catch(() => null);
ok(!!health?.ok, 'api answers');

const pageHtml = (title) => '<!doctype html><html><head><title>' + title + '</title></head><body><h1>' + title + '</h1></body></html>';
async function createProject() {
  const id = crypto.randomUUID();
  const engine = await fetch(BASE + '/od/api/projects', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id, name: 'Capture proof', pendingPrompt: '' }),
  });
  ok(engine.ok, 'engine project ' + engine.status);
  const made = await fetch(BASE + '/api/projects/' + id + '/init', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Capture proof', domain: 'control', idea: 'Verify yravgCapture engine modes.' }),
  });
  ok(made.ok, 'project created ' + made.status);
  for (const name of ['one.html', 'two.html']) {
    const w = await fetch(BASE + '/od/api/projects/' + id + '/files', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, content: pageHtml(name) }),
    });
    ok(w.ok, 'seeded ' + name + ' ' + w.status);
  }
  return id;
}

const browser = await chromium.launch();
const errs = [];

async function drive(width, height) {
  const id = await createProject();
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  page.on('pageerror', (e) => errs.push(width + ' pageerror ' + e.message));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    if (m.text().includes('403')) return;
    errs.push(width + ' console ' + m.text());
  });

  const path = width >= 1024 ? '/p/' + id + '/design?artifact=frames' : '/p/' + id + '/design';
  await page.goto(BASE + path, { waitUntil: 'domcontentloaded' });
  await page.locator('[data-capture-engine="yravgCapture"]').waitFor({ timeout: 15000 });
  ok(true, width + ' yravgCapture bar mounted');

  // 1. Capture from screen
  await page.getByRole('button', { name: 'Add frame from screen' }).click();
  await page.getByText(/is in the next run\./).first().waitFor({ timeout: 15000 });
  ok(true, width + ' capture-from-screen stored frame');

  // 2. Grab mode (generated orca-main.js overlay + formatGrabPayloadAsText)
  await page.getByRole('button', { name: 'Grab', exact: true }).click();
  await page.locator('#__orca-grab-host').waitFor({ state: 'attached', timeout: 10000 });
  ok(true, width + ' Grab armed upstream Orca overlay');
  const targetBox = await page.getByRole('button', { name: 'Group frames' }).boundingBox();
  ok(!!targetBox, width + ' located target element for Grab');
  if (targetBox) {
    await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2);
    await page.mouse.click(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2);
  }
  await page.getByText(/Grabbed #1/).first().waitFor({ timeout: 10000 });
  ok(true, width + ' Grab captured element via Orca engine');

  // 3. Annotate mode (generated orca-main.js overlay + composer + formatFeedback)
  await page.getByRole('button', { name: 'Annotate', exact: true }).click();
  await page.locator('#__orca-grab-host').waitFor({ state: 'attached', timeout: 10000 });
  ok(true, width + ' Annotate armed upstream Orca overlay');
  const targetBox2 = await page.getByRole('button', { name: 'Share project' }).boundingBox();
  if (targetBox2) {
    await page.mouse.move(targetBox2.x + targetBox2.width / 2, targetBox2.y + targetBox2.height / 2);
    await page.mouse.click(targetBox2.x + targetBox2.width / 2, targetBox2.y + targetBox2.height / 2);
  }
  await page.getByRole('dialog', { name: 'Annotate element' }).waitFor({ timeout: 10000 });
  await page.getByLabel('Design feedback comment').fill('Align spacing with #1');
  await page.getByRole('button', { name: 'Add feedback' }).click();
  await page.getByText(/Design feedback saved \(2 items\)/).first().waitFor({ timeout: 10000 });
  ok(true, width + ' Annotate saved feedback referencing #1');

  await page.getByRole('button', { name: 'Items (2)' }).click();
  await page.getByRole('list', { name: 'Captured feedback items' }).waitFor({ timeout: 10000 });
  ok(true, width + ' Items panel lists captured items');

  // 4. Draw mode
  await page.getByRole('button', { name: 'Draw', exact: true }).click();
  await page.getByRole('dialog', { name: 'Draw on screenshot' }).waitFor({ timeout: 10000 });
  const cvBox = await page.locator('.ap-cap-canvas').boundingBox();
  ok(!!cvBox && cvBox.width > 100, width + ' Draw canvas visible');
  if (cvBox) {
    await page.mouse.move(cvBox.x + 20, cvBox.y + 20);
    await page.mouse.down();
    await page.mouse.move(cvBox.x + 100, cvBox.y + 80);
    await page.mouse.up();
    await page.getByRole('button', { name: 'Box', exact: true }).click();
    await page.mouse.move(cvBox.x + 120, cvBox.y + 40);
    await page.mouse.down();
    await page.mouse.move(cvBox.x + 200, cvBox.y + 110);
    await page.mouse.up();
  }
  await page.getByRole('button', { name: 'Add as frame' }).click();
  await page.getByText(/\(drawn screenshot\) is in the next run\./).first().waitFor({ timeout: 15000 });
  ok(true, width + ' Draw saved markup frame');

  // 5. <web-capture> intake (Robo JSON + Design Feedback paste)
  await page.getByRole('button', { name: 'Web capture', exact: true }).click();
  await page.getByRole('dialog', { name: 'Web capture intake' }).waitFor({ timeout: 10000 });
  const roboPayload =
    '<web-capture>[{"id":"cap_e2e","selector":"header.hero","label":"Hero header","tag":"header","url":"https://example.com","title":"Imported Hero","outerHTML":"<header class=\\"hero\\"><h1>Imported</h1></header>","rect":{"x":0,"y":0,"width":1200,"height":240},"cssRules":[".hero { padding: 16px; }"]}]</web-capture>';
  await page.getByLabel('Paste web-capture JSON or yravgCapture Markdown').fill(roboPayload);
  await page.getByRole('button', { name: 'Import capture' }).click();
  await page.getByText(/Imported capture-.*into the next run\./).first().waitFor({ timeout: 15000 });
  ok(true, width + ' <web-capture> JSON imported as frame');

  await page.getByRole('button', { name: 'Web capture', exact: true }).click();
  await page.getByLabel('Paste web-capture JSON or yravgCapture Markdown').fill('## Design Feedback: /home\n\n### 1. Header\n**Intent:** fix\n**Feedback:** Tighten padding');
  await page.getByRole('button', { name: 'Import capture' }).click();
  await page.getByText(/Queued Design Feedback from yravgCapture/).first().waitFor({ timeout: 10000 });
  ok(true, width + ' Design Feedback paste queued');

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2);
  ok(overflow, width + ' no sideways scroll');

  const shotPath = join(OUT_DIR, `yravg-capture-${width}.png`);
  await page.screenshot({ path: shotPath, fullPage: false });
  ok(true, width + ' screenshot saved ' + shotPath);

  // Read-only share still refuses web-capture writes
  await page.getByRole('button', { name: 'Share project' }).click({ force: true });
  await page.getByText(/Read-only link copied/).first().waitFor({ state: 'attached', timeout: 10000 });
  const board = await (await fetch(BASE + '/api/projects/' + id + '/frames/board')).json();
  const token = board.shares.at(-1).token;
  await page.goto(BASE + '/share/' + token);
  await page.waitForURL(/share=/);
  await page.getByText('This link is read-only.').waitFor();
  ok((await page.locator('[data-capture-engine="yravgCapture"]').count()) === 0, width + ' share hides capture controls');
  const denied = await page.evaluate(
    async ({ projectId, raw }) => {
      const r = await fetch('/api/projects/' + projectId + '/frames/board/web-capture', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ raw }),
      });
      return r.status;
    },
    { projectId: id, raw: roboPayload },
  );
  ok(denied === 403, width + ' share web-capture POST is ' + denied);

  await context.close();
}

await drive(1440, 900);
await drive(390, 844);
ok(errs.length === 0, 'console ' + (errs[0] || 'clean'));
await browser.close();
console.log(pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
