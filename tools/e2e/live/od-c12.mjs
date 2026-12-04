// OD-C12 and OD-C13 live proof: OpenDesign's mounted screens respect Spekin's soft delete, including through
// OpenDesign's own Delete dialog with cloud off (apps/web/od-app/projects-guard.ts).
// Run: npm run app (another terminal), then APP_URL=http://127.0.0.1:5173 node tools/e2e/live/od-c12.mjs
// Uses a fictional project; it is soft-deleted and restored, never destroyed. The engine copy is left in place.
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { engineWatch } from './engine-watch.mjs';

const answers = engineWatch('OD-C12');

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const { chromium } = createRequire(join(ROOT, 'package.json'))('@playwright/test');
const APP = (process.env.APP_URL || 'http://127.0.0.1:5173').replace(/\/$/, '');
const OD = { 'x-spekin-surface': 'od' }; // what od-app/main.tsx adds to OpenDesign's own calls
let failed = 0;
const check = (ok, what) => {
  console.log((ok ? 'PASS  ' : 'FAIL  ') + what);
  if (!ok) failed++;
};
const call = async (method, path, { headers = {}, body } = {}) => {
  const r = await fetch(APP + path, { method, headers: { origin: APP, ...(body || method === 'POST' ? { 'content-type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  answers.fetched(method, APP + path, r);
  const text = await r.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: r.status, json };
};
const ids = (r) => (r.json?.projects ?? []).map((p) => p.id);
const id = 'od-c12-' + Date.now().toString(36);
const NAME = 'Guard check ' + id + ' (sample)';

try {
  const made = await call('POST', '/od/api/projects', { body: { id, name: NAME } });
  check(made.status < 300, 'engine creates a fictional project ' + id + ' (HTTP ' + made.status + ')');
  check(ids(await call('GET', '/od/api/projects', { headers: OD })).includes(id), "OpenDesign's All projects lists it");

  const del = await call('DELETE', '/od/api/projects/' + id, { headers: OD });
  check(del.status === 200, "OpenDesign's Delete answers 200 (routed to Spekin's soft delete)");
  const rust = await call('GET', '/api/projects');
  check((rust.json ?? []).some((v) => v.record?.id === id && v.deleted === true), 'Spekin marks it deleted (Recently deleted, 30-day restore)');
  check(!ids(await call('GET', '/od/api/projects', { headers: OD })).includes(id), "OpenDesign's All projects no longer lists it");
  check((await call('GET', '/od/api/projects/' + id, { headers: OD })).status === 404, 'OpenDesign opening it gets 404');
  check(ids(await call('GET', '/od/api/projects')).includes(id), "Spekin's own S27 client still sees it in the engine (for Recently deleted)");
  check((await call('GET', '/od/api/projects/' + id)).status === 200, 'the engine copy was not destroyed');

  check((await call('POST', '/api/projects/' + id + '/restore')).status === 200, "Spekin's Restore works");
  check(ids(await call('GET', '/od/api/projects', { headers: OD })).includes(id), "after Restore OpenDesign's All projects lists it again");

  // The tag really comes from OpenDesign's screens in a browser.
  const browser = await chromium.launch({ args: ['--disable-gpu'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await answers.watch(context); // also refuses requests to other computers (OD-A13)
  const page = await context.newPage();
  const tagged = [];
  page.on('request', (q) => {
    if (new URL(q.url()).pathname.startsWith('/od/api/projects')) tagged.push(q.headers()['x-spekin-surface'] === 'od');
  });
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message.slice(0, 160)));
  await page.goto(APP + '/all-projects', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(6000);
  // A fresh data folder opens on OpenDesign's welcome screen first: take the Local AI path, as od-c.mjs does.
  const body = async () => (await page.innerText('body')).replace(/\s+/g, ' ');
  if ((await body()).includes('Local AI')) {
    await page.getByText('Local AI').first().click();
    await page.waitForTimeout(2000);
    await page.getByText('Claude Code').first().click();
    for (let i = 0; i < 60 && (await body()).includes('Testing connection'); i++) await page.waitForTimeout(2000);
    await page.getByRole('button', { name: /continue/i }).last().click();
    await page.waitForTimeout(3000);
    await page.goto(APP + '/all-projects', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(5000);
  }
  check(tagged.length > 0 && tagged.every(Boolean), "OpenDesign's screens tag their project calls (" + tagged.length + ' seen)');

  // OD-C13: the real Delete dialog, cloud off and nobody signed in (found by the OD-B2 worker).
  // /all-projects opens Home with the rail folded; reach All projects the way a user does.
  if (await page.getByTestId('entry-rail-collapse').isVisible()) await page.getByTestId('entry-rail-collapse').click();
  await page.waitForTimeout(800);
  await page.locator('.entry-nav-rail__btn', { hasText: 'All projects' }).first().click();
  await page.waitForTimeout(3500);
  const card = page.locator('.recent-projects__card', { hasText: NAME }).first();
  await card.hover();
  await card.getByRole('button', { name: 'More actions' }).click();
  await page.waitForTimeout(500);
  await page.locator('[role=menu] :is(button,[role=menuitem]):visible', { hasText: /^\s*Delete\s*$/ }).first().click();
  const dialog = page.getByRole('alertdialog');
  await dialog.waitFor({ timeout: 8000 });
  const confirm = dialog.getByRole('button', { name: 'Delete', exact: true });
  for (let i = 0; i < 20 && (await confirm.isDisabled()); i++) await page.waitForTimeout(500);
  const said = (await dialog.innerText()).replace(/\s+/g, ' ');
  check(!(await confirm.isDisabled()) && said.includes('Delete "' + NAME + '"?'), 'OD-C13 Delete dialog can be confirmed (says: ' + said.slice(0, 80) + ')');
  await confirm.click();
  await page.waitForTimeout(2500);
  const after = await call('GET', '/api/projects');
  check((after.json ?? []).some((v) => v.record?.id === id && v.deleted === true), "OD-C13 confirming the dialog moves it to Spekin's Recently deleted");
  check((await call('GET', '/od/api/projects/' + id)).status === 200, 'OD-C13 the engine copy was not destroyed');
  check((await page.locator('.recent-projects__card', { hasText: NAME }).count()) === 0, 'OD-C13 the card leaves All projects');
  check(pageErrors.length === 0, '0 page errors' + (pageErrors.length ? ': ' + pageErrors.join(' | ') : ''));
  await browser.close();
  // Leave nothing behind in Recently deleted's way: restore, as a user would.
  check((await call('POST', '/api/projects/' + id + '/restore')).status === 200, 'restore after the dialog check');
} catch (e) {
  check(false, 'run: ' + String(e).split('\n')[0]);
}
try {
  answers.report();
} catch (e) {
  check(false, e.message);
}
console.log(failed ? failed + ' check(s) failed' : 'all checks passed');
process.exit(failed ? 1 : 0);
