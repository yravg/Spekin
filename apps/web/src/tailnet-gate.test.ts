// @ts-nocheck - a node test of a node file: this web tsconfig has no node types (see od-mount.test.ts)
import { createServer, request } from 'node:http';
import { connect } from 'node:net';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes, randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// Imported by a name TypeScript does not follow, so the gate's node imports stay out of the web check
// (as vite-od.ts). `npm run gate` runs this file.
const GATE = '../gateway/tailnet-gate';
const { fromThisComputer, guardServer, tokenReader, frontUser, frontFromEnv, peopleReader, passcodeHash, SIGN_IN, SIGN_OUT } = await import(/* @vite-ignore */ GATE);

// OD-A11 (D-TAIL-1): a request from another device reaches the live app only with the install's
// secret. A real HTTP server stands in for vite; its handler is whatever lies behind the gate.
// Every token here is made by the test.

const HOST = 'yard.tail1234.ts.net:8447';
const SELF = 'https://' + HOST;
const LOOP = 'http://127.0.0.1:5173';
const newToken = () => randomBytes(32).toString('base64url');
/** What tailscale serve sends on: the tailnet name as Host, and who asked. */
const away = (more: Record<string, string> = {}) => ({ host: HOST, 'x-forwarded-for': '100.64.0.7', 'x-forwarded-proto': 'https', 'x-forwarded-host': HOST, 'tailscale-user-login': 'someone', ...more });

let server: Server;
let port = 0;
let token: string | null = null;
let now = 0;
let seen: { method: string; url: string; headers: IncomingHttpHeaders }[] = [];
let upgraded: IncomingHttpHeaders[] = [];
let bodies: Record<string, string> = {};

beforeEach(async () => {
  token = newToken();
  now = Date.UTC(2026, 10, 30);
  seen = [];
  upgraded = [];
  bodies = {};
  server = createServer((req, res) => {
    seen.push({ method: req.method!, url: req.url!, headers: { ...req.headers } });
    const body = bodies[req.url!] ?? 'APP';
    // Written in two parts, as a proxy pipes an answer on.
    res.write(body.slice(0, body.length >> 1));
    res.end(body.slice(body.length >> 1));
  });
  server.on('upgrade', (req, socket) => {
    upgraded.push({ ...req.headers });
    socket.end('HTTP/1.1 101 Switching Protocols\r\n\r\n');
  });
  guardServer(server, { token: () => token, webPort: 5173, now: () => now });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  port = (server.address() as AddressInfo).port;
});
afterEach(() => new Promise<void>((done) => void server.close(() => done())));

type Answer = { status: number; headers: IncomingHttpHeaders; body: string };
const ask = (path: string, headers: Record<string, string> = away(), method = 'GET') =>
  new Promise<Answer>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
/** Open the printed link and keep the cookie it sets. */
async function signIn(t = token!): Promise<string> {
  const answer = await ask('/?spk=' + t);
  const set = answer.headers['set-cookie']?.[0] ?? '';
  return set.split(';')[0]!;
}
const upgrade = (headers: Record<string, string>) =>
  new Promise<string>((resolve, reject) => {
    const socket = connect({ port, host: '127.0.0.1' });
    let text = '';
    socket.on('data', (c) => (text += c));
    socket.on('end', () => resolve(text.split('\r\n')[0]!));
    socket.on('error', reject);
    const all = { ...headers, connection: 'Upgrade', upgrade: 'websocket' };
    socket.write('GET /?token=x HTTP/1.1\r\n' + Object.entries(all).map(([k, v]) => k + ': ' + v).join('\r\n') + '\r\n\r\n');
  });

const CLOSED = ['/', '/index.html', '/@vite/client', '/src/main.tsx', '/api/projects', '/od/api/health', '/od/api/projects/p1', '/od/api/runs/r1/events', '/od-web/index.js', '/__open-in-editor?file=x', '/@fs/etc/hosts'];

describe('this computer', () => {
  it('is a loopback Host that no proxy passed on, from a loopback peer', () => {
    for (const host of ['127.0.0.1:5173', 'localhost:5173', '[::1]:5173', '127.0.0.1']) expect(fromThisComputer({ host }, '127.0.0.1')).toBe(true);
    expect(fromThisComputer({ host: 'localhost' })).toBe(true);
    expect(fromThisComputer({ host: HOST })).toBe(false);
    expect(fromThisComputer({ host: '127.0.0.1.evil.test' })).toBe(false);
    expect(fromThisComputer({})).toBe(false);
    for (const h of ['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'tailscale-user-login']) expect(fromThisComputer({ host: '127.0.0.1', [h]: 'x' })).toBe(false);
    expect(fromThisComputer({ host: 'localhost' }, '192.168.1.9')).toBe(false);
    expect(fromThisComputer({ host: 'localhost' }, '::ffff:127.0.0.1')).toBe(true);
    expect(fromThisComputer({ host: 'localhost' }, '::1')).toBe(true);
  });

  it('needs no token and passes through untouched', async () => {
    const headers = { host: '127.0.0.1:' + port, origin: 'https://example.invalid', cookie: 'a=1; spk_tail=zz' };
    const answer = await ask('/od/api/x?spk=anything', headers, 'POST');
    expect(answer.status).toBe(200);
    expect(answer.headers['set-cookie']).toBeUndefined();
    expect(seen).toHaveLength(1);
    expect(seen[0]!.url).toBe('/od/api/x?spk=anything');
    expect(seen[0]!.headers).toMatchObject(headers);
  });

  it('is not changed by a missing token', async () => {
    token = null;
    expect((await ask('/api/projects', { host: 'localhost:5173' })).status).toBe(200);
  });
});

describe('another device without the cookie', () => {
  it('sees a locked page that says what to do on the Mac (OD-A13)', async () => {
    const answer = await ask('/');
    const seenText = answer.body.replace(/<style>[\s\S]*?<\/style>|<title>[\s\S]*?<\/title>/g, '').replace(/<\/(h1|p)>/g, ' ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    expect(seenText).toBe('Spekin is locked on this device. On the Mac that runs Spekin, copy the link that npm run app printed (it ends in ?spk=…) and open it here, once. This device then stays unlocked for 30 days. Opened the link from another web page and still see this? Reload once.');
  });

  it('gets 401 and a page that says to open the printed link, and nothing behind the gate runs', async () => {
    for (const path of CLOSED) {
      for (const method of ['GET', 'HEAD', 'POST', 'OPTIONS', 'DELETE']) {
        const answer = await ask(path, away({ origin: SELF }), method);
        expect([path, method, answer.status]).toEqual([path, method, 401]);
        if (method === 'GET') {
          expect(answer.body).toContain('npm run app');
          expect(answer.body).not.toContain('<script');
          expect(answer.body).not.toContain(token);
          expect(answer.headers['cache-control']).toBe('no-store');
          expect(answer.headers['referrer-policy']).toBe('no-referrer');
        }
      }
    }
    expect(seen).toEqual([]);
  });

  it('gets 401 for a wrong token, and no cookie', async () => {
    for (const wrong of [newToken(), '', token!.slice(0, -1), token! + 'a']) {
      const answer = await ask('/?spk=' + wrong);
      expect(answer.status).toBe(401);
      expect(answer.headers['set-cookie']).toBeUndefined();
    }
    expect(seen).toEqual([]);
  });

  it('gets 401 with the right token under a name that is not a tailnet name, or through another proxy', async () => {
    for (const headers of [away({ host: 'evil.example' }), away({ host: 'ts.net.evil.example' }), away({ host: '127.0.0.1:5173' })]) {
      const answer = await ask('/?spk=' + token, headers);
      expect(answer.status).toBe(401);
      expect(answer.headers['set-cookie']).toBeUndefined();
    }
  });

  it('gets 401 for everything when there is no token', async () => {
    const cookie = await signIn();
    token = null;
    expect((await ask('/', away({ cookie }))).status).toBe(401);
    expect((await ask('/?spk=')).status).toBe(401);
  });

  it('cannot use a made-up, a changed or the raw-token cookie', async () => {
    const cookie = await signIn();
    for (const bad of ['spk_tail=' + token, 'spk_tail=', cookie.slice(0, -2) + 'xx', cookie.replace(/=(\d+)\./, (_m, at) => '=' + (Number(at) + 1) + '.'), 'other=' + cookie.split('=')[1]]) {
      expect([bad, (await ask('/', away({ cookie: bad }))).status]).toEqual([bad, 401]);
    }
  });
});

describe('the link', () => {
  it('sets the cookie and redirects to the same address without spk', async () => {
    const answer = await ask('/p/abc/design?artifact=review&spk=' + token + '&r=2%203');
    expect(answer.status).toBe(302);
    expect(answer.headers.location).toBe('/p/abc/design?artifact=review&r=2%203');
    const set = answer.headers['set-cookie']![0]!;
    expect(set).toMatch(/^spk_tail=[A-Za-z0-9_.-]+; Path=\/; Max-Age=2592000; HttpOnly; Secure; SameSite=Strict$/);
    expect(set).not.toContain(token);
    expect(answer.headers['cache-control']).toBe('no-store');
    expect(answer.headers['referrer-policy']).toBe('no-referrer');
    expect((await ask('/?spk=' + token)).headers.location).toBe('/');
    expect(seen).toEqual([]);
  });

  it('never redirects to another site', async () => {
    for (const path of ['//evil.example/?spk=', '/\\evil.example/?spk=', '///evil.example?spk=']) {
      const location = (await ask(path + token)).headers.location!;
      expect(location).toMatch(/^\/(?![/\\])/);
    }
  });

  it('lasts 30 days, and a new token ends it at once', async () => {
    const cookie = await signIn();
    now += 30 * 24 * 3600 * 1000 - 1000;
    expect((await ask('/', away({ cookie }))).status).toBe(200);
    now += 2000;
    expect((await ask('/', away({ cookie }))).status).toBe(401);
    const old = token!;
    const fresh = await signIn();
    token = newToken();
    expect((await ask('/', away({ cookie: fresh }))).status).toBe(401);
    expect((await ask('/?spk=' + old)).status).toBe(401);
    expect((await ask('/', away({ cookie: await signIn() }))).status).toBe(200);
  });

  it('opened again with a cookie only drops spk', async () => {
    const cookie = await signIn();
    const answer = await ask('/p/a?spk=old', away({ cookie }));
    expect([answer.status, answer.headers.location, answer.headers['set-cookie']]).toEqual([302, '/p/a', undefined]);
  });
});

describe('with the cookie', () => {
  it('reaches the app as a request from this computer, without the cookie or the proxy headers', async () => {
    const cookie = await signIn();
    const answer = await ask('/od/api/runs', away({ cookie: 'a=1; ' + cookie + '; b=2', origin: SELF, referer: SELF + '/p/x', 'sec-fetch-site': 'same-origin' }), 'POST');
    expect(answer.status).toBe(200);
    const got = seen[0]!.headers;
    expect(got.host).toBe('127.0.0.1:5173');
    expect(got.origin).toBe(LOOP);
    expect(got.referer).toBe(LOOP + '/p/x');
    expect(got.cookie).toBe('a=1; b=2');
    expect(Object.keys(got).filter((h) => /^(x-forwarded-|forwarded|tailscale-|x-real-ip)/.test(h))).toEqual([]);
    expect(fromThisComputer(got, '127.0.0.1')).toBe(true);
    await ask('/', away({ cookie }));
    expect(seen[1]!.headers.cookie).toBeUndefined();
    expect(seen[1]!.headers.origin).toBeUndefined();
  });

  it('never passes the token on in an address', async () => {
    const cookie = await signIn();
    await ask('/od/api/runs?a=1&spk=' + token, away({ cookie, origin: SELF }), 'POST');
    await ask('/api/projects?spk=' + token + '&v=2', away({ cookie, origin: SELF }), 'DELETE');
    expect(seen.map((r) => r.url)).toEqual(['/od/api/runs?a=1', expect.not.stringContaining('spk=')]);
  });

  it('refuses a change that does not come from this app at this name (403)', async () => {
    const cookie = await signIn();
    const others = [undefined, 'null', 'https://evil.example', 'https://yard.tail1234.ts.net', 'https://yard.tail1234.ts.net:443', 'http://' + HOST, LOOP, 'https://other.tail1234.ts.net:8447', SELF + '.evil.example'];
    for (const origin of others) {
      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
        const answer = await ask('/od/api/projects', away(origin === undefined ? { cookie } : { cookie, origin }), method);
        expect([origin, method, answer.status]).toEqual([origin, method, 403]);
      }
    }
    expect(seen).toEqual([]);
  });

  it('refuses a read for another site (403)', async () => {
    const cookie = await signIn();
    expect((await ask('/api/projects', away({ cookie, origin: 'https://evil.example' }))).status).toBe(403);
    expect((await ask('/api/projects', away({ cookie, origin: 'null' }))).status).toBe(403);
    expect((await ask('/od/api/x', away({ cookie, 'sec-fetch-site': 'same-site', 'sec-fetch-mode': 'no-cors' }))).status).toBe(403);
    expect((await ask('/od/api/x', away({ cookie, 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'cors' }))).status).toBe(403);
    expect(seen).toEqual([]);
    expect((await ask('/', away({ cookie, 'sec-fetch-site': 'same-site', 'sec-fetch-mode': 'navigate' }))).status).toBe(200);
    expect((await ask('/api/projects', away({ cookie, origin: SELF }))).status).toBe(200);
  });

  it('lets the live-reload socket through, and no other', async () => {
    const cookie = await signIn();
    expect(await upgrade(away({ origin: SELF }))).toContain('401');
    expect(await upgrade(away({ cookie, origin: 'https://evil.example' }))).toContain('403');
    expect(await upgrade(away({ cookie }))).toContain('403');
    expect(upgraded).toEqual([]);
    expect(await upgrade(away({ cookie, origin: SELF }))).toContain('101');
    expect(upgraded[0]).toMatchObject({ host: '127.0.0.1:5173', origin: LOOP });
    expect(upgraded[0]!.cookie).toBeUndefined();
    expect(await upgrade({ host: '127.0.0.1:5173' })).toContain('101');
  });
});

describe('a sandboxed preview, which sends no cookie', () => {
  const scope = randomUUID();
  const file = (s = scope, project = 'p1') => '/od/api/projects/' + project + '/preview/' + s + '/css/look.css';
  const sandboxed = (more: Record<string, string> = {}) => away({ 'sec-fetch-site': 'cross-site', ...more });

  it('reads nothing under a scope no signed-in device has been given', async () => {
    await signIn();
    expect((await ask(file(), sandboxed())).status).toBe(401);
    expect(seen).toEqual([]);
  });

  it('reads the files of a scope the signed-in page loaded, and only reads', async () => {
    const cookie = await signIn();
    await ask('/od/api/projects/p1/preview/' + scope + '/index.html', away({ cookie }));
    expect((await ask(file(), sandboxed())).status).toBe(200);
    expect((await ask(file(), sandboxed({ origin: 'null' }), 'HEAD')).status).toBe(200);
    expect((await ask('/api/projects/p1/preview/' + scope + '/a.js?v=1', sandboxed({ origin: 'null' }))).status).toBe(200);
    // The sandboxed frame's own origin goes on as it is: both servers know "null" on a preview.
    expect(seen.at(-1)!.headers.origin).toBe('null');
    expect(seen.at(-1)!.headers.host).toBe('127.0.0.1:5173');
    const before = seen.length;
    for (const method of ['POST', 'DELETE', 'PUT']) expect((await ask(file(), sandboxed({ origin: 'null' }), method)).status).toBe(401);
    expect((await ask(file(), sandboxed({ origin: 'https://evil.example' }))).status).toBe(401);
    expect((await ask(file(scope, 'p2'), sandboxed())).status).toBe(401);
    expect((await ask(file(randomUUID()), sandboxed())).status).toBe(401);
    expect(seen).toHaveLength(before);
  });

  it('cannot step out of the preview', async () => {
    const cookie = await signIn();
    await ask(file(), away({ cookie }));
    const base = '/od/api/projects/p1/preview/' + scope + '/';
    const before = seen.length;
    for (const path of [base, base + '../../../health', base + '%2e%2e/x', base + 'a/%2E%2E/%2e%2e/x', base + '..%2fx', base + 'a%5c..%5cx', base + 'a\\..\\x', base + 'a//b', base + '%252e%252e/x', base + './x', base + '%zz', base + 'x#y', '/od/api/projects/p1/preview/' + scope, '/od/api/projects/p1/preview/..%2f' + scope + '/x', '/od/api/projects/p1/raw/' + scope + '/x']) {
      expect([path, (await ask(path, sandboxed())).status]).toEqual([path, 401]);
    }
    expect(seen).toHaveLength(before);
  });

  it('may read the scope in an address or a bridged page the signed-in app asked for', async () => {
    const cookie = await signIn();
    const [fromUrl, fromPage, other] = [randomUUID(), randomUUID(), randomUUID()];
    bodies['/od/api/projects/p1/preview-url?file=index.html'] = JSON.stringify({ url: '/api/projects/p1/preview/' + fromUrl + '/index.html' });
    bodies['/od/api/projects/p1/raw/index.html?odPreviewBridge=selection'] =
      'x'.repeat(5000) + '<base href="/api/projects/p1/preview/' + fromPage + '/"><a href="/api/projects/p2/preview/' + other + '/x">';
    // A plain file the app reads gives nothing away.
    const plain = randomUUID();
    bodies['/od/api/projects/p1/raw/index.html'] = '/api/projects/p1/preview/' + plain + '/';
    for (const path of Object.keys(bodies)) await ask(path, away({ cookie, 'accept-encoding': 'gzip', 'if-none-match': '"a"' }));
    expect(seen[0]!.headers['accept-encoding']).toBeUndefined();
    expect(seen[0]!.headers['if-none-match']).toBeUndefined();
    expect(seen[2]!.headers['if-none-match']).toBe('"a"');
    expect((await ask(file(fromUrl), sandboxed())).status).toBe(200);
    expect((await ask(file(fromPage), sandboxed())).status).toBe(200);
    expect((await ask(file(other, 'p2'), sandboxed())).status).toBe(401);
    expect((await ask(file(plain), sandboxed())).status).toBe(401);
  });

  it('keeps a scope for an hour from the last signed-in use, and loses it with the token', async () => {
    let cookie = await signIn();
    await ask(file(), away({ cookie }));
    now += 59 * 60 * 1000;
    expect((await ask(file(), sandboxed())).status).toBe(200);
    await ask('/od/api/projects/p1/preview/' + scope + '/index.html/renew', away({ cookie, origin: SELF }), 'POST');
    now += 59 * 60 * 1000;
    expect((await ask(file(), sandboxed())).status).toBe(200);
    now += 2 * 60 * 1000;
    expect((await ask(file(), sandboxed())).status).toBe(401);
    await ask(file(), away({ cookie }));
    token = newToken();
    expect((await ask(file(), sandboxed())).status).toBe(401);
    cookie = await signIn();
    expect((await ask(file(), sandboxed())).status).toBe(401);
  });
});

describe('the token file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'spk-gate-test-'));
  afterEach(() => rmSync(join(dir, 'tailnet-token'), { force: true }));

  it('is read each time, and anything else than a 32 byte token is no token', () => {
    const at = join(dir, 'tailnet-token');
    const read = tokenReader(at);
    expect(read()).toBeNull();
    for (const bad of ['', 'short', 'a'.repeat(42), 'a'.repeat(42) + '!']) {
      writeFileSync(at, bad);
      expect(read()).toBeNull();
    }
    const one = newToken();
    writeFileSync(at, one + '\n');
    chmodSync(at, 0o600);
    expect(read()).toBe(one);
    const two = newToken();
    writeFileSync(at, two);
    expect(read()).toBe(two);
    expect(tokenReader(undefined)()).toBeNull();
  });
});

// The VPS: Google sign-in (oauth2-proxy on the same machine) names who signed in.
describe('behind a sign-in proxy (SPEKIN_FRONT_*)', () => {
  const PUB = 'spekin.example.io';
  const front = { host: PUB, emails: ['Owner@Example.com'] };
  const viaProxy = (more: Record<string, string> = {}) => ({ host: PUB, 'x-forwarded-for': '203.0.113.9', 'x-forwarded-proto': 'https', 'x-forwarded-email': 'owner@example.com', ...more });
  let fs: Server;
  let fport = 0;
  let fseen: { url: string; headers: IncomingHttpHeaders }[] = [];
  const fask = (path: string, headers: Record<string, string>, method = 'GET') =>
    new Promise<Answer>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: fport, path, method, headers }, (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body }));
      });
      req.on('error', reject);
      req.end();
    });
  beforeEach(async () => {
    fseen = [];
    fs = createServer((req, res) => {
      fseen.push({ url: req.url!, headers: { ...req.headers } });
      res.end('APP');
    });
    guardServer(fs, { token: () => null, webPort: 5173, front });
    await new Promise<void>((done) => fs.listen(0, '127.0.0.1', done));
    fport = (fs.address() as AddressInfo).port;
  });
  afterEach(() => new Promise<void>((done) => void fs.close(() => done())));

  it('lets the listed address in, made local, with no token on this machine', async () => {
    const a = await fask('/', viaProxy());
    expect(a.status).toBe(200);
    expect(a.body).toBe('APP');
    expect(fseen[0]!.headers.host).toBe('127.0.0.1:5173');
    expect(fseen[0]!.headers['x-forwarded-email']).toBeUndefined();
    expect(fromThisComputer(fseen[0]!.headers)).toBe(true);
  });
  it('refuses another address, no address, and the wrong host', async () => {
    expect((await fask('/', viaProxy({ 'x-forwarded-email': 'someone@example.com' }))).status).toBe(401);
    const none = viaProxy();
    delete none['x-forwarded-email'];
    expect((await fask('/', none)).status).toBe(401);
    expect((await fask('/', viaProxy({ host: 'evil.example.io' }))).status).toBe(401);
    expect((await fask('/', viaProxy({ host: 'yard.tail1234.ts.net' }))).status).toBe(401);
    expect(fseen).toHaveLength(0);
  });
  it('keeps the cross-site rules: a change from another origin is 403, from its own page goes on', async () => {
    expect((await fask('/api/projects', viaProxy({ origin: 'https://evil.example.io' }), 'POST')).status).toBe(403);
    expect((await fask('/api/projects', viaProxy(), 'POST')).status).toBe(403);
    const own = await fask('/api/projects', viaProxy({ origin: 'https://' + PUB }), 'POST');
    expect(own.status).toBe(200);
    expect(fseen.at(-1)!.headers.origin).toBe('http://127.0.0.1:5173');
  });
  it('believes the header only from a loopback peer, and reads the env', () => {
    const h = { host: PUB, 'x-forwarded-email': 'OWNER@example.com ' };
    expect(frontUser(h, '127.0.0.1', front)).toBe('owner@example.com');
    expect(frontUser(h, '10.0.1.5', front)).toBeNull();
    expect(frontUser(h, '127.0.0.1', null)).toBeNull();
    expect(frontUser({ ...h, 'x-forwarded-email': ['owner@example.com', 'x'] }, '127.0.0.1', front)).toBeNull();
    expect(frontFromEnv({ SPEKIN_FRONT_HOST: PUB, SPEKIN_FRONT_EMAILS: 'a@b.io, bad, c@d.io' })).toEqual({ host: PUB, emails: ['a@b.io', 'c@d.io'] });
    expect(frontFromEnv({ SPEKIN_FRONT_HOST: PUB })).toBeNull();
    expect(frontFromEnv({})).toBeNull();
  });
});

// Per-person sign-in (Clausarium's method, 9 Dec 2026): e-mail and passcode against $SPEKIN_DATA/people.json.
describe('people sign in with e-mail and passcode', () => {
  const SECRET = randomBytes(32).toString('base64url');
  const PASS = 'abcde-fghjk-mnpqr-stuvw';
  let dir = '';
  let file = '';
  let pServer: Server;
  let pPort = 0;
  const write = (users: unknown[]) => {
    writeFileSync(file, JSON.stringify({ secret: SECRET, users }));
    chmodSync(file, 0o600);
  };
  const ANA = () => ({ id: 'ana1', email: 'ana@example.test', hash: passcodeHash(SECRET, PASS) });
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'spk-people-'));
    file = join(dir, 'people.json');
    write([ANA()]);
    pServer = createServer((_req, res) => res.end('APP'));
    guardServer(pServer, { token: () => token, people: peopleReader(file), webPort: 5173, now: () => now });
    await new Promise<void>((done) => pServer.listen(0, '127.0.0.1', done));
    pPort = (pServer.address() as AddressInfo).port;
  });
  afterEach(async () => {
    await new Promise<void>((done) => void pServer.close(() => done()));
    rmSync(dir, { recursive: true, force: true });
  });
  const go = (path: string, headers: Record<string, string> = away(), method = 'GET', body?: string) =>
    new Promise<Answer>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: pPort, path, method, headers: body === undefined ? headers : { ...headers, 'content-type': 'application/x-www-form-urlencoded', 'content-length': String(Buffer.byteLength(body)) } }, (res) => {
        let text = '';
        res.on('data', (c) => (text += c));
        res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body: text }));
      });
      req.on('error', reject);
      req.end(body);
    });
  const form = (email: string, passcode: string) => new URLSearchParams({ email, passcode }).toString();
  const post = (email: string, passcode: string, headers = away({ origin: SELF })) => go(SIGN_IN, headers, 'POST', form(email, passcode));

  it('shows the sign-in form instead of the app, on every path', async () => {
    for (const path of CLOSED) {
      const a = await go(path);
      expect(a.status, path).toBe(401);
      expect(a.body).toContain('Sign in to Spekin');
      expect(a.body).not.toContain('APP');
    }
  });

  it('refuses a wrong passcode and an unknown e-mail the same way', async () => {
    for (const [e, p] of [['ana@example.test', 'wrong-passcode-1'], ['nobody@example.test', PASS], ['ana@example.test', '']]) {
      const a = await post(e, p);
      expect(a.status).toBe(401);
      expect(a.body).toContain('Wrong e-mail or passcode.');
      expect(a.headers['set-cookie']).toBeUndefined();
    }
  });

  it('lets the right person in with a cookie that is not the passcode, and signs out', async () => {
    const a = await post('ANA@example.test ', PASS);
    expect(a.status).toBe(303);
    expect(a.headers.location).toBe('/');
    const set = a.headers['set-cookie']![0]!;
    expect(set).toMatch(/^spk_user=u-ana1\.\d+\.[A-Za-z0-9_-]{43}; Path=\/; Max-Age=2592000; HttpOnly; Secure; SameSite=Strict$/);
    expect(set).not.toContain(PASS);
    const cookie = set.split(';')[0]!;
    const inside = await go('/api/projects', away({ cookie }));
    expect(inside.status).toBe(200);
    expect(inside.body).toBe('APP');
    const out = await go(SIGN_OUT, away({ cookie }));
    expect(out.status).toBe(302);
    expect(String(out.headers['set-cookie'])).toContain('spk_user=; Path=/; Max-Age=0');
  });

  it('signs a person out at once on reset, disable or removal, and refuses a forged or expired cookie', async () => {
    const cookie = (await post('ana@example.test', PASS)).headers['set-cookie']![0]!.split(';')[0]!;
    write([{ ...ANA(), hash: passcodeHash(SECRET, 'another-passcode') }]);
    expect((await go('/', away({ cookie }))).status).toBe(401);
    write([{ ...ANA(), disabled: true }]);
    expect((await go('/', away({ cookie }))).status).toBe(401);
    expect((await post('ana@example.test', PASS)).status).toBe(401);
    write([ANA()]);
    expect((await go('/', away({ cookie }))).status).toBe(200);
    expect((await go('/', away({ cookie: cookie.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')) }))).status).toBe(401);
    expect((await go('/', away({ cookie: cookie.replace('ana1', 'bob1') }))).status).toBe(401);
    now += 31 * 24 * 3600 * 1000;
    expect((await go('/', away({ cookie }))).status).toBe(401);
  });

  it('stops guessing after 10 failures per e-mail or client, and refuses a sign-in from another site', async () => {
    for (let i = 0; i < 10; i++) expect((await post('ana@example.test', 'guess-' + i)).status).toBe(401);
    const blocked = await post('ana@example.test', PASS);
    expect(blocked.status).toBe(429);
    expect(blocked.headers['set-cookie']).toBeUndefined();
    now += 16 * 60 * 1000;
    expect((await post('ana@example.test', PASS)).status).toBe(303);
    expect((await post('ana@example.test', PASS, away({ origin: 'https://evil.example' }))).status).toBe(403);
    expect((await post('ana@example.test', PASS, away({ origin: 'null', 'sec-fetch-site': 'cross-site' }))).status).toBe(403);
    expect((await post('ana@example.test', PASS, away({ origin: 'null', 'sec-fetch-site': 'same-origin' }))).status).toBe(303);
    const page = await go('/');
    expect(page.headers['referrer-policy']).toBe('same-origin');
  });

  it('keeps the printed token link working beside it, and answers this computer as before', async () => {
    const a = await go('/?spk=' + token);
    expect(a.status).toBe(302);
    expect((await go('/', { host: '127.0.0.1:5173' })).status).toBe(200);
  });

  it('never signs in from a non-tailnet host or without a people file', async () => {
    expect((await post('ana@example.test', PASS, { host: 'evil.example', 'x-forwarded-for': '1.2.3.4', origin: 'https://evil.example' })).status).toBe(401);
    rmSync(file);
    const a = await post('ana@example.test', PASS);
    expect(a.status).toBe(401);
    expect(a.headers['set-cookie']).toBeUndefined();
  });
});
