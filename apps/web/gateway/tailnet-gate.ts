// OD-A11 (owner decision D-TAIL-1): the live app answers another device only when it carries this
// install's secret. This computer needs none, and nothing about a local request changes.
// Threat model: docs/handoff/real-app.md, "OD-A11".
//
// The gate stands in front of the whole web server (every request and every socket upgrade, before
// vite and its proxy), so there is no route it can forget. For a request that is not from this
// computer, under a *.ts.net name:
// - the printed link (?spk=<token>) sets a 30 day cookie and redirects to the address without it;
// - with that cookie, a read or a change from the app's own page goes on, rewritten to look like a
//   local one, so the proxy, the Rust server and OpenDesign's daemon apply their own rules to it;
// - without it, 401. One exception: a sandboxed preview frame has no origin and a browser sends it
//   no SameSite=Strict cookie, so GET and HEAD may read under a preview scope (a random id, checked
//   again by the server that made it) that a signed-in request has been given in the last hour.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import type { Plugin } from 'vite';

export const TAILNET_COOKIE = 'spk_tail';
/** Per-person sign-in (Clausarium's method): e-mail and passcode, a cookie signed with that person's hash. */
export const PEOPLE_COOKIE = 'spk_user';
export const SIGN_IN = '/__spekin/sign-in';
export const SIGN_OUT = '/__spekin/sign-out';
const TRIES = 10;
const TRIES_MS = 15 * 60 * 1000;
const PARAM = 'spk';
const COOKIE_SECONDS = 30 * 24 * 3600;
/** How long a preview scope stays readable after the last signed-in use of it: the servers' own hour. */
const SCOPE_MS = 60 * 60 * 1000;
const SCOPES_KEPT = 2000;

type Headers = Record<string, unknown>;
const PASSED_ON = /^(forwarded$|x-forwarded-|tailscale-|x-real-ip$)/;
const LOCAL_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/;
const LOOPBACK_PEER = /^(::1|(::ffff:)?127\.\d+\.\d+\.\d+)$/;
const TAILNET_HOST = /^([a-z0-9-]+\.)+ts\.net(:\d{1,5})?$/i;

/** A loopback Host that no proxy passed on (tailscale serve keeps the tailnet name and adds X-Forwarded-*). */
export const fromThisComputer = (headers: Headers, peer?: string) =>
  LOCAL_HOST.test(String(headers.host ?? '')) && !Object.keys(headers).some((h) => PASSED_ON.test(h)) && (peer === undefined || LOOPBACK_PEER.test(peer));

/** The token of $SPEKIN_DATA/tailnet-token, read anew each time so a new one locks at once. */
export const tokenReader = (file: string | undefined) => (): string | null => {
  if (!file) return null;
  try {
    const text = readFileSync(file, 'utf8').trim();
    return /^[A-Za-z0-9_-]{43}$/.test(text) ? text : null;
  } catch {
    return null;
  }
};

const digest = (text: string) => createHash('sha256').update(text).digest();
const same = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

// The cookie is not the token: it is the time it was made, signed with the token.
const signature = (token: string, made: string) => createHmac('sha256', token).update('spk_tail.v1.' + made).digest('base64url');
const cookieValue = (token: string, nowMs: number) => {
  const made = String(Math.floor(nowMs / 1000));
  return made + '.' + signature(token, made);
};
const goodCookie = (value: string, token: string, nowMs: number) => {
  const parts = /^(\d{1,12})\.([A-Za-z0-9_-]{43})$/.exec(value);
  if (!parts) return false;
  const age = nowMs / 1000 - Number(parts[1]);
  return same(parts[2]!, signature(token, parts[1]!)) && age >= -60 && age <= COOKIE_SECONDS;
};

const cookiePairs = (headers: Headers) =>
  String(headers.cookie ?? '')
    .split(';')
    .map((p) => p.trim())
    .filter(Boolean);
const isOurs = (pair: string) => [TAILNET_COOKIE, PEOPLE_COOKIE].includes(pair.split('=')[0]!.trim());
const cookieOf = (headers: Headers, name: string) =>
  cookiePairs(headers)
    .filter((p) => p.split('=')[0]!.trim() === name)
    .map((p) => p.slice(p.indexOf('=') + 1));

/** $SPEKIN_DATA/people.json (mode 0600, never in git): who may sign in. Written by tools/app/people.mjs. */
export type Person = { id: string; email: string; hash: string; disabled?: boolean };
export type People = { secret: string; users: Person[] };
/** HMAC-SHA256(secret, passcode), hex: the passcode itself is never stored. tools/app/people.mjs makes the same. */
export const passcodeHash = (secret: string, passcode: string) => createHmac('sha256', secret).update(passcode).digest('hex');

/** The people file, read anew each time so a reset or a removal signs that person out at once. */
export const peopleReader = (file: string | undefined) => (): People | null => {
  if (!file) return null;
  try {
    const data = JSON.parse(readFileSync(file, 'utf8')) as Partial<People>;
    if (typeof data.secret !== 'string' || data.secret.length < 32 || !Array.isArray(data.users)) return null;
    const users = data.users.filter(
      (u): u is Person => !!u && typeof u.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(u.id) && typeof u.email === 'string' && typeof u.hash === 'string' && /^[0-9a-f]{64}$/.test(u.hash),
    );
    return users.length ? { secret: data.secret, users } : null;
  } catch {
    return null;
  }
};

const personMac = (p: Person, body: string) => createHmac('sha256', p.hash).update('spk_user.v1.' + body).digest('base64url');
const personCookie = (p: Person, nowMs: number) => {
  const body = 'u-' + p.id + '.' + String(Math.floor(nowMs / 1000) + COOKIE_SECONDS);
  return body + '.' + personMac(p, body);
};
/** Who a spk_user cookie names, if it is signed with that person's current hash and not expired. */
const personOf = (value: string, people: People | null, nowMs: number): Person | null => {
  const parts = /^(u-([A-Za-z0-9_-]{1,40})\.(\d{1,12}))\.([A-Za-z0-9_-]{43})$/.exec(value);
  if (!parts || !people) return null;
  const p = people.users.find((u) => u.id === parts[2] && !u.disabled);
  if (!p || Number(parts[3]) * 1000 <= nowMs) return null;
  return same(parts[4]!, personMac(p, parts[1]!)) ? p : null;
};
const clearCookie = (name: string) => name + '=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const decoded = (part: string) => {
  try {
    return decodeURIComponent(part);
  } catch {
    return null;
  }
};
/** A path part that every server behind the gate reads the same way. */
const plain = (part: string) => {
  const text = decoded(part);
  return text !== null && text !== '' && text !== '.' && text !== '..' && !/[\\/%\0]/.test(text);
};
const parts = (url: string) => {
  if (!url.startsWith('/') || url.includes('#')) return null;
  const path = url.split('?')[0]!;
  if (path.includes('\\')) return null;
  const all = path.slice(1).split('/');
  if (all[0] === 'od') all.shift();
  return all.every(plain) ? all : null;
};

type Scope = { project: string; scope: string };
/** A file under a project's preview scope: /api/projects/{id}/preview/{scope}/…, with or without /od. */
function previewFile(url: string): Scope | null {
  const [api, projects, id, preview, scope, ...file] = parts(url) ?? [];
  if (api !== 'api' || projects !== 'projects' || preview !== 'preview' || !file.length) return null;
  return new RegExp('^' + UUID + '$').test(scope!) ? { project: decoded(id!)!, scope: scope! } : null;
}
/** The project of a read whose answer names a preview scope: preview-url, or a page with the engine's bridges. */
function givesScope(url: string): string | null {
  const [api, projects, id, kind, ...rest] = parts(url) ?? [];
  if (api !== 'api' || projects !== 'projects') return null;
  const query = new URLSearchParams(url.split('?').slice(1).join('?'));
  const bridged = kind === 'raw' && [...query.keys()].some((k) => k.startsWith('odPreviewBridge'));
  return (kind === 'preview-url' && !rest.length) || bridged ? decoded(id!) : null;
}

/** The address without spk, always on this site. */
function withoutParam(url: string): string {
  const mark = url.indexOf('?');
  const path = (mark < 0 ? url : url.slice(0, mark)).replace(/[\0-\x20]/g, encodeURIComponent).replace(/^[/\\]*/, '/');
  const kept = url
    .slice(mark + 1)
    .split('&')
    .filter((pair) => pair && !new URLSearchParams(pair).has(PARAM));
  return kept.length ? path + '?' + kept.join('&') : path;
}

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,"><title>Spekin is locked on this device</title>
<style>:root{color-scheme:light dark}body{font-family:system-ui,sans-serif;max-width:34rem;margin:3rem auto;padding:0 1.25rem;line-height:1.5}</style></head>
<body><h1>Spekin is locked on this device.</h1><p>On the Mac that runs Spekin, copy the link that <code>npm run app</code> printed (it ends in <code>?spk=…</code>) and open it here, once. This device then stays unlocked for 30 days.</p>
<p>Opened the link from another web page and still see this? Reload once.</p></body></html>`;

const esc = (t: string) => t.replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
/** The sign-in page, when people may sign in: the same e-mail and passcode form as Clausarium's. */
const signInPage = (message?: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,"><title>Sign in to Spekin</title>
<style>:root{color-scheme:light dark}body{font-family:system-ui,sans-serif;max-width:22rem;margin:4rem auto;padding:0 1.25rem;line-height:1.5}label{display:block;margin:.75rem 0 .25rem;font-size:.9rem}input{box-sizing:border-box;width:100%;padding:.55rem .6rem;font:inherit;border:1px solid #8888;border-radius:6px}button{margin-top:1rem;width:100%;padding:.6rem;font:inherit;border:0;border-radius:6px;background:#1b1d1f;color:#fff;cursor:pointer}p.err{color:#b3261e}small{color:#888}</style></head>
<body><h1>Sign in to Spekin</h1>${message ? '<p class="err" role="alert">' + esc(message) + '</p>' : ''}
<form method="post" action="${SIGN_IN}"><label for="email">E-mail</label><input id="email" aria-label="E-mail" name="email" type="email" autocomplete="username" required autofocus>
<label for="passcode">Passcode</label><input id="passcode" aria-label="Passcode" name="passcode" type="password" autocomplete="current-password" required><button type="submit">Sign in</button></form>
<p><small>No passcode? Ask the owner of this Spekin.</small></p></body></html>`;

type Verdict = { go: true } | { go: false; status: 302 | 303 | 401 | 403 | 429; location?: string; cookie?: string | string[]; form?: boolean; message?: string };

/**
 * A sign-in proxy in front of this server (the VPS: Google sign-in by oauth2-proxy on this machine).
 * It names who signed in in X-Forwarded-Email; only a loopback peer may say so, under the one public
 * host name, and only for an address on the list. Client copies of the header never get this far:
 * the proxy replaces it, and nothing else reaches this loopback-only server from outside.
 */
export type FrontAuth = { host: string; emails: string[] };
export type TailnetOptions = { token: () => string | null; webPort: number; now?: () => number; front?: FrontAuth | null; people?: () => People | null };

/** The signed-in address the sign-in proxy sent on, when this request may be believed. */
export function frontUser(headers: Headers, peer: string | undefined, front: FrontAuth | null | undefined): string | null {
  if (!front || !front.host || !front.emails.length || peer === undefined || !LOOPBACK_PEER.test(peer)) return null;
  if (String(headers.host ?? '').toLowerCase() !== front.host.toLowerCase()) return null;
  const email = headers['x-forwarded-email'];
  if (typeof email !== 'string') return null;
  const who = email.trim().toLowerCase();
  return front.emails.some((e) => e.trim().toLowerCase() === who) ? who : null;
}

/** SPEKIN_FRONT_HOST and SPEKIN_FRONT_EMAILS (comma separated), both needed; otherwise off. */
export function frontFromEnv(env: Record<string, string | undefined>): FrontAuth | null {
  const host = (env.SPEKIN_FRONT_HOST ?? '').trim();
  const emails = (env.SPEKIN_FRONT_EMAILS ?? '').split(',').map((e) => e.trim()).filter((e) => /^[^@\s]+@[^@\s]+$/.test(e));
  return host && emails.length ? { host, emails } : null;
}

function gate(o: TailnetOptions) {
  const now = o.now ?? Date.now;
  // Preview scopes signed-in requests were given, each until a time; forgotten with the token.
  const scopes = new Map<string, number>();
  let scopesOf = '';
  const key = (s: Scope) => s.project + '\n' + s.scope;
  const give = (s: Scope) => {
    scopes.delete(key(s));
    scopes.set(key(s), now() + SCOPE_MS);
    if (scopes.size > SCOPES_KEPT) scopes.delete(scopes.keys().next().value!);
  };
  const given = (s: Scope) => (scopes.get(key(s)) ?? 0) > now();

  /** Make a signed-in device's request read as one from this computer. The secret stops here. */
  function asLocal(req: IncomingMessage, self: string) {
    if (req.url && new URLSearchParams(req.url.split('?').slice(1).join('?')).has(PARAM)) req.url = withoutParam(req.url);
    const h = req.headers;
    const local = '127.0.0.1:' + o.webPort;
    if (h.origin === self) h.origin = 'http://' + local;
    if (h.referer?.startsWith(self + '/')) h.referer = 'http://' + local + h.referer.slice(self.length);
    h.host = local;
    for (const name of Object.keys(h)) if (PASSED_ON.test(name)) delete h[name];
    const others = cookiePairs(h).filter((p) => !isOurs(p));
    if (others.length) h.cookie = others.join('; ');
    else delete h.cookie;
    req.rawHeaders = Object.entries(h).flatMap(([name, value]) => [value ?? []].flat().flatMap((v) => [name, v]));
  }

  /** Note the scopes of this project in an answer, as it is written. */
  function listen(res: ServerResponse, project: string) {
    let tail = '';
    const note = (chunk: unknown) => {
      if (res.statusCode >= 300 || !(typeof chunk === 'string' || chunk instanceof Uint8Array)) return;
      const text = tail + (typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('latin1'));
      for (const [, id, scope] of text.matchAll(new RegExp('/api/projects/([^/"\'?#\\s<>]+)/preview/(' + UUID + ')/', 'g'))) {
        if (decoded(id!) === project) give({ project, scope: scope! });
      }
      tail = text.slice(-400);
    };
    for (const method of ['write', 'end'] as const) {
      const send = res[method] as (...args: unknown[]) => never;
      (res as unknown as Record<string, unknown>)[method] = (...args: unknown[]) => {
        note(args[0]);
        return send.apply(res, args);
      };
    }
  }

  return function judge(req: IncomingMessage, res: ServerResponse | null): Verdict {
    if (fromThisComputer(req.headers, req.socket.remoteAddress)) return { go: true };
    const people = o.people?.() ?? null;
    const locked: Verdict = { go: false, status: 401, form: people !== null };
    const host = req.headers.host ?? '';
    const token = o.token();
    const byFront = frontUser(req.headers, req.socket.remoteAddress, o.front) !== null;
    if (!byFront && ((!token && !people) || !TAILNET_HOST.test(host))) return locked;
    if (res && (req.url ?? '/').split('?')[0] === SIGN_OUT) return { go: false, status: 302, location: '/', cookie: [clearCookie(PEOPLE_COOKIE), clearCookie(TAILNET_COOKIE)] };
    if (token && scopesOf !== token) {
      scopes.clear();
      scopesOf = token;
    }
    const url = req.url ?? '/';
    const self = 'https://' + host;
    const origin = req.headers.origin;
    const upgrade = res === null;
    const reads = !upgrade && (req.method === 'GET' || req.method === 'HEAD');
    const signedIn =
      byFront ||
      (token !== null && cookieOf(req.headers, TAILNET_COOKIE).some((v) => goodCookie(v, token, now()))) ||
      cookieOf(req.headers, PEOPLE_COOKIE).some((v) => personOf(v, people, now()) !== null);
    const asked = new URLSearchParams(url.split('?').slice(1).join('?')).getAll(PARAM);
    if (reads && asked.length && token && !byFront) {
      const right = asked.some((a) => same(a, token));
      if (!right && !signedIn) return locked;
      const cookie = right ? TAILNET_COOKIE + '=' + cookieValue(token, now()) + '; Path=/; Max-Age=' + COOKIE_SECONDS + '; HttpOnly; Secure; SameSite=Strict' : undefined;
      return { go: false, status: 302, location: withoutParam(url), cookie };
    }
    const preview = upgrade ? null : previewFile(url);
    // A sandboxed preview's requests come as "null"; both servers behind the gate read that on a preview.
    if (reads && preview && (origin === undefined || origin === 'null' || origin === self)) {
      if (signedIn) give(preview);
      else if (!given(preview)) return locked;
      asLocal(req, self);
      return { go: true };
    }
    if (!signedIn) return locked;
    // Other hosts of a tailnet are the "same site" to a browser, so SameSite alone does not keep them out.
    const site = req.headers['sec-fetch-site'];
    const foreign = origin === undefined ? !reads : origin !== self;
    if (foreign || (reads && (site === 'same-site' || site === 'cross-site') && req.headers['sec-fetch-mode'] !== 'navigate')) return { go: false, status: 403 };
    if (preview) give(preview);
    const project = req.method === 'GET' && res ? givesScope(url) : null;
    asLocal(req, self);
    if (project !== null) {
      // The whole answer, as text.
      for (const name of ['accept-encoding', 'if-none-match', 'if-modified-since']) delete req.headers[name];
      listen(res!, project);
    }
    return { go: true };
  };
}

function refuse(res: ServerResponse, v: Extract<Verdict, { go: false }>) {
  res.statusCode = v.status;
  res.setHeader('Cache-Control', 'no-store');
  // The sign-in form must send its own Origin on POST (no-referrer makes a browser send "null").
  res.setHeader('Referrer-Policy', v.form ? 'same-origin' : 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (v.cookie) res.setHeader('Set-Cookie', v.cookie);
  if (v.location) {
    res.setHeader('Location', v.location);
    return res.end();
  }
  if (v.status === 403) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.end(JSON.stringify({ error: 'Cross-origin requests are not allowed' }));
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'self'; frame-ancestors 'none'");
  return res.end(v.form ? signInPage(v.message) : PAGE);
}

/**
 * POST /__spekin/sign-in from another device: e-mail and passcode against the people file. Rate limited per
 * client and per e-mail (TRIES failures in TRIES_MS), the same answer for an unknown e-mail and a wrong passcode.
 * Returns true when it answered the request.
 */
function signInHandler(o: TailnetOptions) {
  const now = o.now ?? Date.now;
  const fails = new Map<string, number[]>();
  const recent = (k: string) => (fails.get(k) ?? []).filter((t) => t > now() - TRIES_MS);
  const fail = (k: string) => {
    fails.set(k, [...recent(k), now()]);
    if (fails.size > 5000) fails.delete(fails.keys().next().value!);
  };
  return (req: IncomingMessage, res: ServerResponse): boolean => {
    if (req.method !== 'POST' || (req.url ?? '').split('?')[0] !== SIGN_IN) return false;
    if (fromThisComputer(req.headers, req.socket.remoteAddress)) return false;
    const host = String(req.headers.host ?? '');
    const people = o.people?.() ?? null;
    if (!people || !TAILNET_HOST.test(host)) {
      refuse(res, { go: false, status: 401, form: people !== null });
      return true;
    }
    const origin = req.headers.origin;
    const sameOrigin = origin === 'https://' + host || (origin === 'null' && req.headers['sec-fetch-site'] === 'same-origin');
    if (origin !== undefined && !sameOrigin) {
      refuse(res, { go: false, status: 403 });
      return true;
    }
    const client = 'c:' + (String(req.headers['x-forwarded-for'] ?? '').split(',')[0]!.trim() || req.socket.remoteAddress || '?');
    let body = '';
    let tooBig = false;
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => {
      body += chunk;
      if (body.length > 4096) {
        tooBig = true;
        req.destroy();
      }
    });
    req.on('error', () => {});
    req.on('end', () => {
      if (tooBig) return;
      const form = new URLSearchParams(body);
      const email = (form.get('email') ?? '').trim().toLowerCase();
      const passcode = form.get('passcode') ?? '';
      const byEmail = 'e:' + email;
      if (recent(client).length >= TRIES || recent(byEmail).length >= TRIES) {
        refuse(res, { go: false, status: 429, form: true, message: 'Too many tries. Wait 15 minutes and try again.' });
        return;
      }
      const person = people.users.find((u) => u.email.trim().toLowerCase() === email && !u.disabled);
      const hash = passcodeHash(people.secret, passcode);
      const right = same(hash, person ? person.hash : passcodeHash(people.secret, '\0no one'));
      if (!person || !right || !passcode) {
        fail(client);
        fail(byEmail);
        refuse(res, { go: false, status: 401, form: true, message: 'Wrong e-mail or passcode.' });
        return;
      }
      fails.delete(byEmail);
      refuse(res, { go: false, status: 303, location: '/', cookie: PEOPLE_COOKIE + '=' + personCookie(person, now()) + '; Path=/; Max-Age=' + COOKIE_SECONDS + '; HttpOnly; Secure; SameSite=Strict' });
    });
    return true;
  };
}

/** Put the gate in front of every listener of a web server, whenever they were added. */
export function guardServer(server: Server, o: TailnetOptions) {
  const judge = gate(o);
  const signIn = signInHandler(o);
  const emit = server.emit.bind(server) as (event: string, ...args: unknown[]) => boolean;
  server.emit = ((event: string, ...args: unknown[]) => {
    if (event === 'request' || event === 'checkContinue' || event === 'checkExpectation') {
      const [req, res] = args as [IncomingMessage, ServerResponse];
      if (signIn(req, res)) return true;
      let verdict: Verdict;
      try {
        verdict = judge(req, res);
      } catch {
        verdict = { go: false, status: 401 };
      }
      if (!verdict.go) {
        refuse(res, verdict);
        return true;
      }
    } else if (event === 'upgrade' || event === 'connect') {
      const [req, socket] = args as [IncomingMessage, Duplex];
      let verdict: Verdict;
      try {
        verdict = judge(req, null);
      } catch {
        verdict = { go: false, status: 401 };
      }
      if (!verdict.go) {
        socket.on('error', () => {});
        socket.end('HTTP/1.1 ' + (verdict.status === 403 ? '403 Forbidden' : '401 Unauthorized') + '\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
        return true;
      }
    }
    return emit(event, ...args);
  }) as typeof server.emit;
}

/** The live app (and any server given a token file) is gated; `npm run dev` with sample data is as before. */
export function tailnetPlugin(o: { live: boolean; tokenFile: string | undefined; peopleFile?: string; webPort: number; front?: FrontAuth | null }): Plugin {
  const put = (server: { httpServer: unknown }) => {
    if ((o.live || o.tokenFile) && server.httpServer)
      guardServer(server.httpServer as Server, { token: tokenReader(o.tokenFile), people: peopleReader(o.peopleFile), webPort: o.webPort, front: o.front ?? null });
  };
  return { name: 'spekin-tailnet-gate', enforce: 'pre', configureServer: put, configurePreviewServer: put };
}
