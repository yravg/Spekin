// OD-C12 live proof: OpenDesign's mounted screens respect Spekin's soft delete (apps/web/od-app/projects-guard.ts).
// Run: npm run app (another terminal), then APP_URL=http://127.0.0.1:5173 node tools/e2e/live/od-c12.mjs
// Uses a fictional project; it is soft-deleted and restored, never destroyed. The engine copy is left in place.
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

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
  const text = await r.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: r.status, json };
};
const ids = (r) => (r.json?.projects ?? []).map((p) => p.id);
const id = 'od-c12-' + Date.now().toString(36);

try {
  const made = await call('POST', '/od/api/projects', { body: { id, name: 'Guard check (sample)' } });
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
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const tagged = [];
  page.on('request', (q) => {
    if (new URL(q.url()).pathname.startsWith('/od/api/projects')) tagged.push(q.headers()['x-spekin-surface'] === 'od');
  });
  await page.goto(APP + '/all-projects', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(6000);
  await browser.close();
  check(tagged.length > 0 && tagged.every(Boolean), "OpenDesign's screens tag their project calls (" + tagged.length + ' seen)');
} catch (e) {
  check(false, 'run: ' + String(e).split('\n')[0]);
}
console.log(failed ? failed + ' check(s) failed' : 'all checks passed');
process.exit(failed ? 1 : 0);
