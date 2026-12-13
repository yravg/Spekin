// @ts-nocheck - a node test of a node file: this web tsconfig has no node types (see od-mount.test.ts)
import { createServer, request } from 'node:http';
import { connect } from 'node:net';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// Imported by a name TypeScript does not follow, so the gate's node imports stay out of the web check
// (as vite-od.ts). `npm run gate` runs this file.
const GATE = '../gateway/tailnet-gate';
const { fromThisComputer, guardServer, frontUser, frontFromEnv, openToAll, deviceOf, SIGN_IN, SIGN_OUT, ME, SET_PASSWORD } = await import(/* @vite-ignore */ GATE);

// OD-A11 and S62 (owner approved 13 Dec 2026): a request from another device reaches the live app's data
// only for a person signed in with e-mail and code. A real HTTP server stands in for vite; its handler is
// whatever lies behind the gate. The Rust server's people routes are a fake here (Accounts); the rules
// themselves are tested in crates/spekin-core/src/people.rs and crates/spekin-server/tests/people_access.rs.

const HOST = 'yard.tail1234.ts.net:8447';
const SELF = 'https://' + HOST;
const LOOP = 'http://127.0.0.1:5173';
/** What tailscale serve sends on: the tailnet name as Host, and who asked. */
const away = (more: Record<string, string> = {}) => ({ host: HOST, 'x-forwarded-for': '100.64.0.7', 'x-forwarded-proto': 'https', 'x-forwarded-host': HOST, 'tailscale-user-login': 'someone', ...more });

/** The Rust server's people routes, in memory: one person, five tries, sessions that end with a reason. */
function fakeAccounts() {
  const a = {
    code: 'abcde-fghjk-mnpqr-stuvw',
    /** Item 92: a second person, added as "Samples only". */
    botCode: 'zzzzz-yyyyy-xxxxx-wwwww',
    /** Item 92 follow-up: the password the bot sets through a one-time link (null until then). */
    botPassword: null as string | null,
    links: new Map<string, 'open' | 'used'>(),
    tries: 0,
    sessions: new Map<string, { email: string; scope: string }>(),
    ended: new Map<string, string>(),
    asked: 0,
    async session(token: string) {
      a.asked++;
      const who = a.sessions.get(token);
      return who ? { ...who } : { reason: a.ended.get(token) ?? 'unknown' };
    },
    async signIn(b: { email: string; code: string; stay: boolean; device: string }) {
      if (a.tries >= 5) return { status: 429, body: { error: 'locked', until: 1 } };
      const bot = b.email.trim().toLowerCase() === 'bot@meranti.example' && (b.code === a.botCode || (a.botPassword !== null && b.code === a.botPassword));
      if (!bot && (b.email.trim().toLowerCase() !== 'rina@meranti.example' || b.code !== a.code)) {
        a.tries++;
        return a.tries >= 5 ? { status: 429, body: { error: 'locked', until: 1 } } : { status: 401, body: { error: 'mismatch', tries_left: 5 - a.tries, message: 'That e-mail and code do not match.' } };
      }
      const token = randomBytes(32).toString('base64url');
      a.sessions.set(token, bot ? { email: 'bot@meranti.example', scope: 'samples' } : { email: 'rina@meranti.example', scope: 'full' });
      a.device = b.device;
      return { status: 200, body: { token, expires: Math.floor(now / 1000) + 3600 } };
    },
    async setPassword(b: { token: string; password: string }) {
      const link = a.links.get(b.token);
      if (!link) return { status: 404, body: { error: 'link_unknown', message: 'This link is not valid.' } };
      if (link === 'used') return { status: 410, body: { error: 'link_gone', message: 'This link was used already.' } };
      if (b.password.length < 16) return { status: 422, body: { error: 'weak_password', message: 'Too short.' } };
      a.links.set(b.token, 'used');
      a.botPassword = b.password;
      return { status: 200, body: { email: 'bot@meranti.example' } };
    },
    async signOut(token: string) {
      a.sessions.delete(token);
      a.ended.set(token, 'expired');
    },
    end(reason: string) {
      for (const t of a.sessions.keys()) a.ended.set(t, reason);
      a.sessions.clear();
    },
  };
  return a;
}

let server: Server;
let port = 0;
let accounts: ReturnType<typeof fakeAccounts>;
let now = 0;
let seen: { method: string; url: string; headers: IncomingHttpHeaders }[] = [];
let upgraded: IncomingHttpHeaders[] = [];
let bodies: Record<string, string> = {};

beforeEach(async () => {
  accounts = fakeAccounts();
  now = Date.UTC(2026, 11, 13);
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
  guardServer(server, { accounts, webPort: 5173, now: () => now });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  port = (server.address() as AddressInfo).port;
});
afterEach(() => new Promise<void>((done) => void server.close(() => done())));

type Answer = { status: number; headers: IncomingHttpHeaders; body: string };
const ask = (path: string, headers: Record<string, string> = away(), method = 'GET', body?: string) =>
  new Promise<Answer>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
      let text = '';
      res.on('data', (c) => (text += c));
      res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body: text }));
    });
    req.on('error', reject);
    req.end(body);
  });
const send = (body: unknown, more: Record<string, string> = {}) => ask(SIGN_IN, away({ origin: SELF, 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1', ...more }), 'POST', JSON.stringify(body));
/** Sign in with the right code and keep the cookie it sets. */
async function signIn(stay = true): Promise<string> {
  const answer = await send({ email: 'rina@meranti.example', code: accounts.code, stay });
  expect(answer.status).toBe(200);
  return (answer.headers['set-cookie']?.[0] ?? '').split(';')[0]!;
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

/** Data, the engine, files outside the app and the editor hook: never for a device that is not signed in. */
const CLOSED = ['/api/projects', '/api/people', '/od/api/health', '/od/api/projects/p1', '/od/api/runs/r1/events', '/od-web/index.js', '/__open-in-editor?file=x', '/@fs/etc/hosts', '/.env', '/src/../.git/config'];
/** The app's page and code, so it can draw the sign-in screen (S62). */
const OPEN = ['/', '/index.html', '/p/hatchpos/planning', '/@vite/client', '/src/main.tsx', '/assets/index-abc.js', '/node_modules/.vite/deps/react.js?v=1'];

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

  it('needs no sign-in and passes through untouched', async () => {
    const headers = { host: '127.0.0.1:' + port, origin: 'https://example.invalid', cookie: 'a=1; spk_tail=zz' };
    const answer = await ask('/od/api/x?spk=anything', headers, 'POST');
    expect(answer.status).toBe(200);
    expect(answer.headers['set-cookie']).toBeUndefined();
    expect(seen).toHaveLength(1);
    expect(seen[0]!.url).toBe('/od/api/x?spk=anything');
    expect(seen[0]!.headers).toMatchObject(headers);
  });

});


describe('another device that is not signed in', () => {
  it('loads the app page and its code, so it can draw the sign-in screen', async () => {
    for (const path of OPEN) expect([path, (await ask(path)).status]).toEqual([path, 200]);
    expect(seen.map((r) => r.url)).toEqual(OPEN);
    // Made local, without the proxy headers.
    expect(seen[0]!.headers.host).toBe('127.0.0.1:5173');
    for (const path of OPEN) expect(openToAll(path)).toBe(true);
  });

  it('in dev, loads only the shared code under /@fs: packages, npm and the sample data of this checkout', () => {
    const repo = '/@fs/users/me/spekin/';
    for (const path of ['packages/design/spekin.css', 'node_modules/vite/dist/client/env.mjs', 'docs/design/spekin-canvas/sample/meranti-yard.mjs'])
      expect([path, openToAll(repo + path, repo)]).toEqual([path, true]);
    for (const path of [
      repo + 'crates/spekin-server/src/lib.rs',
      repo + 'packages/../crates/x.rs',
      repo + 'packages/x/.env',
      repo + 'docs/handoff/x.md',
      repo + 'packages/people.json',
      '/@fs/users/me/other/packages/a.js',
      '/@fs/etc/passwd',
    ])
      expect([path, openToAll(path, repo)]).toEqual([path, false]);
  });

  it('gets 401 for data, changes and sockets, and nothing behind the gate runs', async () => {
    for (const path of CLOSED) expect([path, (await ask(path)).status]).toEqual([path, 401]);
    for (const path of CLOSED) expect(openToAll(path)).toBe(false);
    for (const method of ['POST', 'PUT', 'DELETE']) expect((await ask('/', away({ origin: SELF }), method)).status).toBe(401);
    expect((await ask('/', away({ origin: 'https://evil.example' }))).status).toBe(401);
    expect(await upgrade(away({ origin: SELF }))).toContain('401');
    expect(seen).toEqual([]);
    expect(upgraded).toEqual([]);
    const a = await ask('/api/projects');
    expect(JSON.parse(a.body)).toMatchObject({ error: 'signed_out' });
  });

  it('has no unlock link any more, and an old token cookie is nobody', async () => {
    const a = await ask('/?spk=' + randomBytes(32).toString('base64url'));
    expect(a.headers['set-cookie']).toBeUndefined();
    expect((await ask('/api/projects', away({ cookie: 'spk_tail=1765584000.' + 'x'.repeat(43) }))).status).toBe(401);
  });

  it('is told who it is: not signed in, and why when the owner ended its session', async () => {
    expect(JSON.parse((await ask(ME)).body)).toEqual({ local: false, owner: false, signedIn: false, email: null, reason: null });
    const cookie = await signIn();
    expect(JSON.parse((await ask(ME, away({ cookie }))).body)).toMatchObject({ signedIn: true, email: 'rina@meranti.example' });
    accounts.end('paused');
    now += 3000;
    expect(JSON.parse((await ask(ME, away({ cookie }))).body)).toMatchObject({ signedIn: false, reason: 'paused' });
    expect((await ask('/api/projects', away({ cookie, origin: SELF }))).status).toBe(401);
    // This computer is the owner.
    expect(JSON.parse((await ask(ME, { host: '127.0.0.1:5173' })).body)).toMatchObject({ local: true, owner: true, signedIn: true });
  });

  it('never signs in from a host that is not a tailnet name, or without the people routes', async () => {
    expect((await send({ email: 'rina@meranti.example', code: accounts.code }, { host: 'evil.example.io', origin: 'https://evil.example.io' })).status).toBe(401);
    expect((await ask('/', away({ host: 'evil.example.io' }))).status).toBe(401);
  });
});

describe('signing in with e-mail and code', () => {
  it('refuses a wrong code and an unknown e-mail the same way, with the tries left', async () => {
    const wrong = await send({ email: 'rina@meranti.example', code: 'nope' });
    expect(wrong.status).toBe(401);
    expect(JSON.parse(wrong.body)).toMatchObject({ error: 'mismatch', tries_left: 4 });
    expect(wrong.headers['set-cookie']).toBeUndefined();
    const unknown = await send({ email: 'who@else.example', code: 'nope' });
    expect([unknown.status, JSON.parse(unknown.body).error]).toEqual([401, 'mismatch']);
  });

  it('lets the right person in with a cookie that is not the code, then reads data as this computer', async () => {
    const cookie = await signIn();
    expect(cookie).toMatch(/^spk_user=[A-Za-z0-9_-]{43}$/);
    expect(cookie).not.toContain(accounts.code);
    expect(accounts.device).toBe('iPhone');
    const a = await ask('/api/projects', away({ cookie, origin: SELF }));
    expect(a.status).toBe(200);
    expect(seen[0]!.headers.cookie).toBeUndefined();
    expect(seen[0]!.headers.host).toBe('127.0.0.1:5173');
  });

  it('keeps the cookie 30 days only when asked to stay signed in', async () => {
    const stay = await send({ email: 'rina@meranti.example', code: accounts.code, stay: true });
    expect(stay.headers['set-cookie']![0]).toMatch(/Max-Age=3600; HttpOnly; Secure; SameSite=Strict/);
    const once = await send({ email: 'rina@meranti.example', code: accounts.code, stay: false });
    expect(once.headers['set-cookie']![0]).not.toContain('Max-Age');
  });

  it('locks after five wrong tries for that e-mail, even for the right code', async () => {
    for (let i = 0; i < 4; i++) expect((await send({ email: 'rina@meranti.example', code: 'x' })).status).toBe(401);
    expect((await send({ email: 'rina@meranti.example', code: 'x' })).status).toBe(429);
    expect((await send({ email: 'rina@meranti.example', code: accounts.code })).status).toBe(429);
  });

  it('stops a client after ten failures, and refuses a sign-in from another site', async () => {
    accounts.signIn = async () => ({ status: 401, body: { error: 'mismatch', tries_left: 4 } });
    for (let i = 0; i < 10; i++) await send({ email: 'x' + i + '@x.example', code: 'x' });
    expect((await send({ email: 'y@x.example', code: 'x' })).status).toBe(429);
    expect((await send({ email: 'rina@meranti.example', code: 'x' }, { origin: 'https://evil.example' })).status).toBe(403);
  });

  it('signs out, and the session is gone at once', async () => {
    const cookie = await signIn();
    const out = await ask(SIGN_OUT, away({ cookie, origin: SELF }), 'POST');
    expect(out.status).toBe(200);
    expect(out.headers['set-cookie']![0]).toContain('spk_user=; Path=/; Max-Age=0');
    expect((await ask('/api/projects', away({ cookie, origin: SELF }))).status).toBe(401);
  });

  it('keeps People and access to this computer, even for a signed-in device', async () => {
    const cookie = await signIn();
    for (const method of ['GET', 'POST']) expect((await ask('/api/people', away({ cookie, origin: SELF }), method)).status).toBe(403);
    expect((await ask('/api/people/code', away({ cookie, origin: SELF }), 'POST')).status).toBe(403);
    expect(seen).toEqual([]);
    expect((await ask('/api/people', { host: '127.0.0.1:5173' })).status).toBe(200);
  });

  it('reuses the answer about a session for two seconds only', async () => {
    const cookie = await signIn();
    await ask('/api/projects', away({ cookie, origin: SELF }));
    await ask('/api/projects', away({ cookie, origin: SELF }));
    expect(accounts.asked).toBe(1);
    now += 2500;
    await ask('/api/projects', away({ cookie, origin: SELF }));
    expect(accounts.asked).toBe(2);
  });

  it('names the device for People and access', () => {
    expect(deviceOf('Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0) AppleWebKit/605 Version/18 Safari/605.1')).toBe('Mac · Safari');
    expect(deviceOf('Mozilla/5.0 (Linux; Android 15) Chrome/130 Mobile Safari/537')).toBe('Android · Chrome');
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

  it('names the signed-in person to the server for a comment or mark, and never passes on a client copy (Item 94)', async () => {
    const cookie = await signIn();
    const comment = { cookie, origin: SELF, 'sec-fetch-site': 'same-origin', 'x-spekin-person': 'boss@elsewhere.example' };
    const answer = await ask('/api/projects/p1/frames/threads', away(comment), 'POST');
    expect(answer.status).toBe(200);
    expect(seen[0]!.headers['x-spekin-person']).toBe('rina@meranti.example');
    // Signed out, the app page still loads, but it names nobody.
    await ask('/', away({ 'x-spekin-person': 'boss@elsewhere.example' }));
    expect(seen[1]!.headers['x-spekin-person']).toBeUndefined();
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

  it('keeps a scope for an hour from the last signed-in use', async () => {
    const cookie = await signIn();
    await ask(file(), away({ cookie }));
    now += 59 * 60 * 1000;
    expect((await ask(file(), sandboxed())).status).toBe(200);
    await ask('/od/api/projects/p1/preview/' + scope + '/index.html/renew', away({ cookie, origin: SELF }), 'POST');
    now += 59 * 60 * 1000;
    expect((await ask(file(), sandboxed())).status).toBe(200);
    now += 2 * 60 * 1000;
    expect((await ask(file(), sandboxed())).status).toBe(401);
  });
});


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
    guardServer(fs, { webPort: 5173, front });
    await new Promise<void>((done) => fs.listen(0, '127.0.0.1', done));
    fport = (fs.address() as AddressInfo).port;
  });
  afterEach(() => new Promise<void>((done) => void fs.close(() => done())));

  it('lets the listed address in, made local, with no people routes on this machine', async () => {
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

describe('a person added as "Samples only" (item 92)', () => {
  async function signInBot(): Promise<string> {
    const answer = await send({ email: 'bot@meranti.example', code: accounts.botCode, stay: true });
    expect(answer.status).toBe(200);
    return (answer.headers['set-cookie']?.[0] ?? '').split(';')[0]!;
  }
  const page = (cookie: string, more: Record<string, string> = {}) => away({ cookie, 'sec-fetch-site': 'same-origin', ...more });
  const read = (cookie: string) => page(cookie, { origin: SELF });

  it('reads the sample projects, their pages and the app code (200)', async () => {
    const cookie = await signInBot();
    for (const path of ['/api/projects/meranti-yard', '/api/projects/meranti-yard/stages', '/od/api/projects/meranti-live/files', '/api/projects/meranti-live/preview-url']) {
      expect([path, (await ask(path, read(cookie))).status]).toEqual([path, 200]);
    }
    for (const path of ['/p/meranti-yard', '/p/meranti-live/planning', '/assets/index-abc.js', '/src/main.tsx', '/@vite/client', '/favicon.svg']) {
      expect([path, (await ask(path, page(cookie))).status]).toEqual([path, 200]);
    }
    const me = JSON.parse((await ask(ME, page(cookie))).body);
    expect(me).toMatchObject({ signedIn: true, email: 'bot@meranti.example', scope: 'samples' });
  });

  // Every demo card opens its own project since 13 Dec 2026: a samples person reads each of the 7 demos.
  it.each(['meranti-yard', 'kenari-fleet', 'bakau-permits', 'pelita-clinic', 'rawa-warehouse', 'tembaga-quote', 'sagu-field'])(
    'reads demo %s, its pages and its API (200), and still not a write (403)',
    async (id) => {
      const cookie = await signInBot();
      for (const path of ['/p/' + id, '/p/' + id + '/design', '/api/projects/' + id, '/api/projects/' + id + '/stages']) {
        const r = await ask(path, path.startsWith('/api') ? read(cookie) : page(cookie));
        expect([path, r.status]).toEqual([path, 200]);
      }
      const write = await ask('/api/projects/' + id + '/stages', read(cookie), 'POST', '{}');
      expect(write.status).toBe(403);
    },
  );

  it('a refused project link opened in the browser shows a Spekin page with a way Home, not JSON', async () => {
    const cookie = await signInBot();
    const uuid = '0f8b2c1e-9a4d-4e7f-8b3a-2d6c5e1f0a9b';
    const nav = await ask('/p/' + uuid + '/design', page(cookie, { 'sec-fetch-mode': 'navigate', accept: 'text/html' }));
    expect(nav.status).toBe(403);
    expect(nav.headers['content-type']).toContain('text/html');
    expect(nav.body).toContain('This project is not available for your access');
    expect(nav.body).toContain('<a href="/">Back to Home</a>');
    expect(nav.body).not.toContain('{"error"');
    const api = await ask('/api/projects/' + uuid, read(cookie));
    expect(JSON.parse(api.body).error).toBe('samples_only');
  });

  // S77 (13 Dec 2026): a samples person's Home is the demo projects strip, so the click path Enrico hit can be tested.
  it('opens the samples Home at / and /spekin (200), while its real-project reads stay 403', async () => {
    const cookie = await signInBot();
    for (const path of ['/', '/spekin']) expect([path, (await ask(path, page(cookie))).status]).toEqual([path, 200]);
    for (const path of ['/api/projects', '/api/links', '/od/api/projects', '/api/projects/0f8b2c1e-9a4d-4e7f-8b3a-2d6c5e1f0a9b', '/api/usage', '/api/skills']) {
      expect([path, (await ask(path, read(cookie))).status]).toEqual([path, 403]);
    }
  });

  it('gets 403 on a write, /l/milestonium, a real project, every list and /api/people, and nothing reaches the app', async () => {
    const cookie = await signInBot();
    const uuid = '0f8b2c1e-9a4d-4e7f-8b3a-2d6c5e1f0a9b';
    const write = await ask('/api/projects/meranti-yard/stages', read(cookie), 'POST', '{}');
    expect(write.status).toBe(403);
    expect(JSON.parse(write.body).error).toBe('samples_only');
    for (const [path, method] of [
      ['/api/projects/meranti-live/interview', 'POST'],
      ['/od/api/runs', 'POST'],
      ['/l/milestonium', 'GET'],
      ['/l/milestonium/deploy', 'GET'],
      ['/api/links/milestonium/summary', 'GET'],
      ['/api/links', 'GET'],
      ['/p/' + uuid, 'GET'],
      ['/api/projects/' + uuid, 'GET'],
      ['/od/api/projects/' + uuid + '/files', 'GET'],
      ['/api/projects', 'GET'],
      ['/od/api/projects', 'GET'],
      ['/api/projects/meranti-yard-x', 'GET'],
      ['/api/skills', 'GET'],
      ['/settings/people', 'GET'],
      ['/api/people', 'GET'],
      ['/api/people', 'POST'],
      ['/api/people/code', 'POST'],
    ]) {
      const headers = method === 'GET' && !path.includes('api') ? page(cookie) : read(cookie);
      expect([method, path, (await ask(path, headers, method, method === 'POST' ? '{}' : undefined)).status]).toEqual([method, path, 403]);
    }
    expect(seen).toEqual([]);
  });

  it('gets no socket and no preview of a real project', async () => {
    const cookie = await signInBot();
    expect(await upgrade(away({ cookie, origin: SELF }))).toContain('403');
    expect(upgraded).toEqual([]);
    const scope = '11111111-2222-4333-8444-555555555555';
    expect((await ask('/od/api/projects/p1/preview/' + scope + '/index.html', page(cookie))).status).toBe(403);
    expect((await ask('/od/api/projects/meranti-live/preview/' + scope + '/index.html', page(cookie))).status).toBe(200);
  });

  it('leaves a full person exactly as before', async () => {
    const cookie = await signIn();
    for (const path of ['/l/milestonium', '/spekin', '/p/0f8b2c1e-9a4d-4e7f-8b3a-2d6c5e1f0a9b']) expect((await ask(path, page(cookie))).status).toBe(200);
    expect((await ask('/', page(cookie))).status).toBe(200);
    expect((await ask('/api/projects', read(cookie))).status).toBe(200);
    expect((await ask('/od/api/runs', read(cookie), 'POST', '{}')).status).toBe(200);
    expect((await ask('/api/people', read(cookie))).status).toBe(403);
    expect(JSON.parse((await ask(ME, page(cookie))).body).scope).toBe('full');
  });
});

describe('a set-password link and the password it sets (item 92 follow-up)', () => {
  const LINK = 'L'.repeat(43);
  const setPw = (body: unknown, more: Record<string, string> = {}) =>
    ask(SET_PASSWORD, away({ origin: SELF, 'content-type': 'application/json', ...more }), 'POST', JSON.stringify(body));
  const page = (cookie: string) => away({ cookie, 'sec-fetch-site': 'same-origin' });

  it('works once, then 410; an unknown link is 404; a weak password is 422 and keeps the link', async () => {
    accounts.links.set(LINK, 'open');
    expect((await setPw({ token: 'M'.repeat(43), password: 'a-long-test-passphrase-42' })).status).toBe(404);
    expect((await setPw({ token: 'not a token', password: 'a-long-test-passphrase-42' })).status).toBe(404);
    expect((await setPw({ token: LINK, password: 'short' })).status).toBe(422);
    const ok = await setPw({ token: LINK, password: 'a-long-test-passphrase-42' });
    expect(ok.status).toBe(200);
    expect(JSON.parse(ok.body)).toEqual({ ok: true, email: 'bot@meranti.example' });
    expect(ok.headers['set-cookie']).toBeUndefined();
    const again = await setPw({ token: LINK, password: 'another-long-passphrase-7' });
    expect(again.status).toBe(410);
    expect(JSON.parse(again.body).error).toBe('link_gone');
    expect(seen).toEqual([]);
  });

  it('is refused from another site and from a host that is not the tailnet', async () => {
    accounts.links.set(LINK, 'open');
    expect((await setPw({ token: LINK, password: 'a-long-test-passphrase-42' }, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await setPw({ token: LINK, password: 'a-long-test-passphrase-42' }, { host: 'evil.example.io', origin: 'https://evil.example.io' })).status).toBe(401);
    expect(accounts.links.get(LINK)).toBe('open');
  });

  it('stops a device after ten bad links (429)', async () => {
    for (let i = 0; i < 10; i++) expect((await setPw({ token: 'N'.repeat(43), password: 'x' })).status).toBe(404);
    accounts.links.set(LINK, 'open');
    expect((await setPw({ token: LINK, password: 'a-long-test-passphrase-42' })).status).toBe(429);
  });

  it('the password signs in from a fresh browser each time, as samples only; revoking signs it out', async () => {
    accounts.links.set(LINK, 'open');
    await setPw({ token: LINK, password: 'a-long-test-passphrase-42' });
    const cookies: string[] = [];
    for (let i = 0; i < 2; i++) {
      // A fresh browser: no cookie of its own until it signs in.
      const answer = await send({ email: 'bot@meranti.example', code: 'a-long-test-passphrase-42', stay: false });
      expect(answer.status).toBe(200);
      cookies.push((answer.headers['set-cookie']?.[0] ?? '').split(';')[0]!);
    }
    expect(cookies[0]).not.toBe(cookies[1]);
    for (const cookie of cookies) {
      expect((await ask('/p/meranti-yard/planning', page(cookie))).status).toBe(200);
      expect((await ask('/api/projects/meranti-yard', away({ cookie, origin: SELF }))).status).toBe(200);
      expect((await ask('/p/0f8b2c1e-9a4d-4e7f-8b3a-2d6c5e1f0a9b', page(cookie))).status).toBe(403);
      expect((await ask('/l/milestonium', page(cookie))).status).toBe(403);
      expect((await ask('/api/projects', away({ cookie, origin: SELF }))).status).toBe(403);
    }
    // The owner removes the password: the Rust server ends those sessions; the gate follows within its 2 s cache.
    accounts.end('code');
    now += 2500;
    const out = await ask('/api/projects/meranti-yard', away({ cookie: cookies[0]!, origin: SELF }));
    expect(out.status).toBe(401);
    expect(JSON.parse(out.body).reason).toBe('code');
    // A locked e-mail (five wrong passwords, counted by the Rust server) stays locked at the gate too.
    accounts.tries = 5;
    expect((await send({ email: 'bot@meranti.example', code: 'a-long-test-passphrase-42' })).status).toBe(429);
  });

  it('a samples person may open the set-password page, and nothing new else', async () => {
    const answer = await send({ email: 'bot@meranti.example', code: accounts.botCode, stay: true });
    const cookie = (answer.headers['set-cookie']?.[0] ?? '').split(';')[0]!;
    expect((await ask('/set-password', page(cookie))).status).toBe(200);
    expect((await ask('/set-password/x', page(cookie))).status).toBe(403);
    expect((await ask('/set-password', away())).status).toBe(200);
  });
});

