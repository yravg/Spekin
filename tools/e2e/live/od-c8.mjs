// OD-C8 phase 1 "Spekin cloud": live proof (docs/handoff/opendesign-parity.md, card OD-C8).
// OpenDesign's unmodified Settings screen signs in against Spekin cloud instead of open-design.ai:
// "Sign up / Sign in" makes the daemon run `<VELA_BIN> login`, which is Spekin's shim
// (crates/spekin-vela); the person confirms the code on Spekin's activation page
// (crates/spekin-cloud) with a fictional account; OpenDesign's UI then shows the signed-in account
// and its balance, and signs out again.
// Run: npm run app   (in another terminal, with SPEKIN_VELA_OPEN_BROWSER=0 so the shim does not open
//      your own browser; needs claude on PATH for OpenDesign's first-run CLI test), then
//      APP_URL=http://127.0.0.1:5173 node tools/e2e/live/od-c8.mjs
// Screenshots: tools/e2e/out/od-c8-*.png
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const { chromium } = createRequire(join(ROOT, 'package.json'))('@playwright/test');
const OUT = join(ROOT, 'tools/e2e/out');
mkdirSync(OUT, { recursive: true });
const APP = (process.env.APP_URL || 'http://127.0.0.1:5173').replace(/\/$/, '');
// Fictional account (Meranti Yard sample); a new address each run so a kept data folder still works.
const EMAIL = 'ana.' + Date.now().toString(36) + '@meranti-yard.example';
const PASSWORD = 'meranti-yard-sample';
// Phase 1 runs no models through Spekin cloud: the AMR catalog is empty (OpenDesign reports that as an
// error) and the per-run funding preflight answers 503 billing_preflight_unavailable. OD-C10 owns
// /api/github/spekin.
const ALLOWED_HTTP = [/\/od\/api\/amr\/models$/, /\/od\/api\/workspace\/billing\/preflight$/, /\/api\/github\/spekin$/];

let failed = 0;
const check = (ok, what) => {
  console.log((ok ? 'PASS  ' : 'FAIL  ') + what);
  if (!ok) failed++;
};
const status = async () => {
  const res = await fetch(APP + '/od/api/integrations/vela/status');
  return { code: res.status, body: await res.json().catch(() => null) };
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({ args: ['--disable-gpu'] });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
const pageErrors = [];
const lastStatus = new Map();
const watch = (p) => {
  p.on('pageerror', (e) => pageErrors.push(e.message.slice(0, 200)));
  p.on('response', (r) => {
    const path = r.url().replace(APP, '').split('?')[0];
    if (r.url().startsWith(APP) && !path.startsWith('/@') && !ALLOWED_HTTP.some((re) => re.test(path))) lastStatus.set(path, r.status());
  });
};
watch(page);
const text = async (p = page) => (await p.innerText('body')).replace(/\s+/g, ' ');
const shot = (name, p = page) => p.screenshot({ path: join(OUT, 'od-c8-' + name + '.png') });
const until = async (what, fn, seconds = 30) => {
  for (let i = 0; i < seconds * 2; i++) {
    if (await fn()) return true;
    await sleep(500);
  }
  console.log('      (waited ' + seconds + ' s for ' + what + ')');
  return false;
};

try {
  // The cloud is wired: the daemon finds Spekin's shim, so vela/status answers 200, not 503.
  let s = await status();
  check(s.code === 200, 'vela/status answers 200 (was 503 amr-runtime-unavailable before OD-C8), got ' + s.code);
  check(/^http:\/\/127\.0\.0\.1:\d+$/.test(s.body?.consoleOrigin ?? ''), 'console origin is Spekin cloud on loopback, not open-design.ai: ' + s.body?.consoleOrigin);
  if (s.body?.loggedIn) {
    // A kept data folder may still hold the last run's sign-in: sign out first, as the UI does.
    await fetch(APP + '/od/api/integrations/vela/logout', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ expectedAppUserId: s.body.user?.id ?? '', expectedCredentialRevision: s.body.credentialRevision }),
    });
    s = await status();
  }
  check(s.body?.loggedIn === false, 'starts signed out');

  // OpenDesign's first run: choose the local CLI (as od-c.mjs does), then open Settings.
  await page.goto(APP + '/create', { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  if ((await text()).includes('Local AI')) {
    await page.getByText('Local AI').first().click();
    await sleep(2000);
    await page.getByText('Claude Code').first().click();
    for (let i = 0; i < 60 && (await text()).includes('Testing connection'); i++) await sleep(2000);
    await page.getByRole('button', { name: /continue/i }).last().click();
    await sleep(4000);
  }
  await page.goto(APP + '/settings', { waitUntil: 'domcontentloaded' });
  await until('Sign up / Sign in', async () => (await text()).includes('Sign up / Sign in'));
  await shot('1-settings-signed-out');
  check((await text()).includes('Sign up / Sign in'), 'Settings shows OpenDesign\'s "Sign up / Sign in" callout');

  // Sign up / Sign in: the daemon spawns `<VELA_BIN> login` (spekin-vela) and reads its URL and code.
  await page.getByText('Sign up / Sign in').first().click();
  let activation = null;
  await until('the activation URL', async () => {
    const st = (await status()).body;
    if (st?.loginInFlight && st.activationUrl) activation = st;
    return Boolean(activation);
  });
  check(Boolean(activation), 'login in flight with an activation URL and a code from spekin-vela');
  check((await text()).includes('Signing in'), 'OpenDesign shows "Signing in…"');
  await shot('2-signing-in');
  const cloudOrigin = activation ? new URL(activation.activationUrl).origin : '';
  check(cloudOrigin === s.body?.consoleOrigin, 'the activation page is on Spekin cloud: ' + activation?.activationUrl);
  check(/^[B-DF-HJ-NP-TV-XZ]{4}-[B-DF-HJ-NP-TV-XZ]{4}$/.test(activation?.userCode ?? ''), 'the code reads like WDJB-MJHT: ' + activation?.userCode);

  // The activation page, in the tab the CLI would have opened (SPEKIN_VELA_OPEN_BROWSER=0 here).
  const tab = await context.newPage();
  watch(tab);
  await tab.goto(activation.activationUrl, { waitUntil: 'domcontentloaded' });
  check((await text(tab)).includes('Connect the app'), 'activation page: "Connect the app"');
  check((await tab.inputValue('#code')) === activation.userCode, 'activation page: the code is filled in and matches the app');
  await tab.fill('#email', EMAIL);
  await tab.fill('#password', PASSWORD);
  await tab.fill('#name', 'Ana Fictional');
  await shot('3-activation', tab);
  await tab.click('#signup');
  await tab.waitForSelector('#activate-done');
  check((await text(tab)).includes('You are signed in') && (await text(tab)).includes(EMAIL), 'activation page: account created and the app approved (' + EMAIL + ')');
  await shot('4-activation-done', tab);

  // Back in OpenDesign: the shim writes the credentials, the daemon accepts them, the callout goes.
  await until('signed in', async () => (await status()).body?.sessionState === 'authenticated');
  s = await status();
  check(s.body?.loggedIn === true && s.body?.sessionState === 'authenticated', 'vela/status: signed in, session authenticated');
  check(s.body?.user?.email === EMAIL, 'vela/status: the user is the new account');
  for (let i = 0; i < 10 && !s.body?.account?.balanceUsd; i++) {
    await sleep(1000);
    s = await status();
  }
  check(s.body?.account?.balanceUsd === '10.00', 'vela/status: balance from Spekin\'s ledger, $10.00 (phase 1 starting balance): ' + s.body?.account?.balanceUsd);
  await page.bringToFront();
  await until('the callout to go', async () => !(await text()).includes('Sign up / Sign in'));
  check(!(await text()).includes('Sign up / Sign in'), 'Settings: the sign-in callout is gone');

  // OpenDesign's own account card (rebranded "Spekin Official"): email, plan and balance.
  const card = page.locator('.agent-card', { hasText: 'Official' }).first();
  await card.click();
  await until('the balance', async () => (await text()).includes('$10.00'));
  const t = await text();
  check(t.includes(EMAIL), 'Settings account card: shows ' + EMAIL);
  check(t.includes('$10.00'), 'Settings account card: shows the balance $10.00');
  check(t.includes('Free'), 'Settings account card: plan Free');
  await shot('5-signed-in-balance');
  const wallet = await (await fetch(APP + '/od/api/integrations/vela/wallet?refresh=1')).json();
  check(wallet.status === 'available' && wallet.balanceUsd === '10.00', 'vela/wallet (daemon -> GET /api/v1/wallet/balance on Spekin cloud): ' + JSON.stringify({ status: wallet.status, balanceUsd: wallet.balanceUsd }));

  // The home rail reads the workspace directory; with Spekin cloud it is one personal workspace.
  await page.goto(APP + '/create', { waitUntil: 'domcontentloaded' });
  await sleep(5000);
  check(!(await text()).includes('Account connection interrupted'), '/create: no "Account connection interrupted" (workspace directory answered)');
  await shot('6-create-signed-in');

  const httpErrors = (what) => {
    const bad = [...lastStatus].filter(([, st]) => st >= 400).map(([p, st]) => st + ' ' + p);
    check(bad.length === 0, 'no unexpected HTTP errors ' + what + (bad.length ? ': ' + bad.slice(0, 6).join(', ') : ''));
  };
  httpErrors('while signing in and signed in');
  lastStatus.clear();

  // Sign out with OpenDesign's own button: the daemon runs `<VELA_BIN> logout`, which revokes the key.
  await page.goto(APP + '/settings', { waitUntil: 'domcontentloaded' });
  await until('the account card', async () => (await text()).includes('Official'));
  await page.locator('.agent-card', { hasText: 'Official' }).first().click();
  await sleep(1000);
  const signOut = page.getByRole('button', { name: /sign out|log out/i }).first();
  if (await signOut.count()) {
    await signOut.click();
    // OpenDesign asks to confirm ("Sign out of the following account?"); its button is the last "Sign out".
    await until('the confirmation', async () => (await text()).includes('Sign out of the following account'), 5);
    check((await text()).includes(EMAIL), 'sign out: the confirmation names the account');
    await shot('7-sign-out-confirm');
    await page.getByRole('button', { name: /^sign out$/i }).last().click();
    await until('signed out', async () => (await status()).body?.loggedIn === false);
    check((await status()).body?.loggedIn === false, 'sign out: vela/status says signed out again');
    await shot('8-signed-out');
  } else {
    check(false, 'sign out: OpenDesign\'s sign-out button was not found');
  }

  check(pageErrors.length === 0, '0 page errors' + (pageErrors.length ? ': ' + pageErrors.slice(0, 3).join(' | ') : ''));
  // Signed out, OpenDesign's workspace reads are refused (401/403): that is the expected answer.
  for (const [p, st] of [...lastStatus]) if ((st === 401 || st === 403) && p.startsWith('/od/api/workspace/')) lastStatus.delete(p);
  httpErrors('after signing out');
} catch (e) {
  check(false, 'run: ' + e.message.split('\n')[0]);
} finally {
  await browser.close();
}
console.log(failed ? failed + ' check(s) failed' : 'all checks passed');
process.exit(failed ? 1 : 0);
