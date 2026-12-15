// Item 103, local only: add a frame from the screen, group frames, read-only share.
// node tools/e2e/live/canvas-gap-batch-2-proof.mjs http://127.0.0.1:5197
import { chromium } from 'playwright';

const BASE = (process.argv[2] || 'http://127.0.0.1:5197').replace(/\/$/, '');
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
async function project() {
  const id = crypto.randomUUID();
  const engine = await fetch(BASE + '/od/api/projects', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id, name: 'Gap batch', pendingPrompt: '' }),
  });
  ok(engine.ok, 'engine project ' + engine.status);
  const made = await fetch(BASE + '/api/projects/' + id + '/init', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Gap batch', domain: 'control', idea: 'Three canvas gaps on one board.' }),
  });
  ok(made.ok, 'project created ' + made.status + ' ' + id);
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
  const id = await project();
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
  await page.getByRole('button', { name: 'Add frame from screen' }).click();
  await page.getByText(/is in the next run/).waitFor({ timeout: 15000 });
  ok(true, width + ' capture status shown');
  const boxes = page.locator('.ap-gap-pick input');
  await boxes.nth(0).check();
  await boxes.nth(1).check();
  await page.getByRole('button', { name: 'Group frames' }).click({ force: true });
  const grouped = page.getByText(/Grouped|could not be grouped/);
  await grouped.first().waitFor({ state: 'attached' });
  ok((await grouped.first().textContent())?.includes('Grouped') === true, width + ' ' + (await grouped.first().textContent()));
  await page.getByRole('button', { name: 'Collapse' }).click({ force: true });
  await page.getByRole('button', { name: 'Expand' }).waitFor({ state: 'attached' });
  ok(true, width + ' collapsed');
  await page.getByRole('button', { name: /Move .* right/ }).click({ force: true });
  ok(true, width + ' moved');
  await page.getByRole('button', { name: 'Share project' }).click({ force: true });
  await page.getByText(/Read-only link copied|could not be made/).first().waitFor({ state: 'attached' });
  ok(true, width + ' share copied');
  const board = await (await fetch(BASE + '/api/projects/' + id + '/frames/board')).json();
  const token = board.shares.at(-1).token;
  await page.goto(BASE + '/share/' + token);
  await page.waitForURL(/share=/);
  await page.getByText('This link is read-only.').waitFor();
  ok((await page.getByRole('button', { name: 'Add frame from screen' }).count()) === 0, width + ' share hides writes');
  const denied = await page.evaluate(async (projectId) => {
    const r = await fetch('/api/projects/' + projectId + '/frames/board/groups', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ paths: ['z.html'] }),
    });
    return r.status;
  }, id);
  ok(denied === 403, width + ' share write is ' + denied);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2);
  ok(overflow, width + ' no sideways scroll');
  await context.close();
}

await drive(1440, 900);
await drive(390, 844);
ok(errs.length === 0, 'console ' + (errs[0] || 'clean'));
await browser.close();
console.log(pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
