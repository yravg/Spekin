// OD-A11 and S62 (owner approved 13 Dec 2026): the live app answers another device only for a person
// signed in with their e-mail and code (Clausarium's people and access). This computer needs none, and
// nothing about a local request changes. Threat model: docs/handoff/real-app.md, "OD-A11", and
// docs/handoff/supplement-2026-12-13-real-boards-built.md.
//
// The gate stands in front of the whole web server (every request and every socket upgrade, before
// vite and its proxy), so there is no route it can forget. Who may sign in, the codes, the five-try
// lock and the sessions are the Rust server's (crates/spekin-core/src/people.rs, /api/people/*); the
// gate only carries a sign-in to it and asks it about a session cookie. For a request that is not
// from this computer, under a *.ts.net name:
// - without a session, the app's own page and its code load (the repository is public), so it can
//   draw the S62 sign-in screen; every read of data, every change and every socket gets 401;
// - with a session, a read or a change from the app's own page goes on, rewritten to look like a
//   local one, so the proxy and the Rust server apply their own rules; People and access
//   (/api/people) stays this computer's only (403);
// - a sandboxed preview frame has no origin and a browser sends it no SameSite=Strict cookie, so GET
//   and HEAD may read under a preview scope (a random id, checked again by the server that made it)
//   that a signed-in request has been given in the last hour.
// There are no unlock links (?spk=) any more: the owner adds people in the app.
// Item 92 (owner 13 Dec 2026): a person the owner added as "Samples only" reads the two sample
// projects and the app's code that draws them, and nothing else: every change, every other page
// (/l/*, /spekin, /settings, a real /p/*), every list, /api/people and every socket get 403, and /
// opens the first sample's Planning.
import { SAMPLE_PROJECT_IDS } from '@spekin/sample';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import type { Plugin } from 'vite';

/** The session cookie: a random token the Rust server issued; only its hash is kept there. */
export const PEOPLE_COOKIE = 'spk_user';
/** Cookies of earlier versions; never accepted, always cleared on sign-out. */
const OLD_COOKIES = ['spk_tail'];
export const SIGN_IN = '/__spekin/sign-in';
export const SIGN_OUT = '/__spekin/sign-out';
/** Redeems a one-time set-password link (item 92 follow-up): { token, password } -> the Rust server. */
export const SET_PASSWORD = '/__spekin/set-password';
/** Who is asking: { local, signedIn, email, reason }; the app reads it to draw S62 or itself. */
export const ME = '/__spekin/me';
/** Sign-in tries per client in TRIES_MS, beside the Rust server's five per e-mail. */
const TRIES = 10;
const TRIES_MS = 15 * 60 * 1000;
/** How long the answer about one session is reused. A sign-out or a new code shows within it. */
const SESSION_MS = 2000;
/** How long a preview scope stays readable after the last signed-in use of it: the servers' own hour. */
const SCOPE_MS = 60 * 60 * 1000;
const SCOPES_KEPT = 2000;

type Headers = Record<string, unknown>;
/** The signed-in person's e-mail, set by the gate on what it passes on (Item 94); the Rust server reads it. */
export const PERSON_HEADER = 'x-spekin-person';
const PASSED_ON = /^(forwarded$|x-forwarded-|tailscale-|x-real-ip$)/;
const LOCAL_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/;
const LOOPBACK_PEER = /^(::1|(::ffff:)?127\.\d+\.\d+\.\d+)$/;
const TAILNET_HOST = /^([a-z0-9-]+\.)+ts\.net(:\d{1,5})?$/i;

/** A loopback Host that no proxy passed on (tailscale serve keeps the tailnet name and adds X-Forwarded-*). */
export const fromThisComputer = (headers: Headers, peer?: string) =>
  LOCAL_HOST.test(String(headers.host ?? '')) && !Object.keys(headers).some((h) => PASSED_ON.test(h)) && (peer === undefined || LOOPBACK_PEER.test(peer));

const digest = (text: string) => createHash('sha256').update(text).digest();
const same = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

const cookiePairs = (headers: Headers) =>
  String(headers.cookie ?? '')
    .split(';')
    .map((p) => p.trim())
    .filter(Boolean);
const isOurs = (pair: string) => [PEOPLE_COOKIE, ...OLD_COOKIES].includes(pair.split('=')[0]!.trim());
const cookieOf = (headers: Headers, name: string) =>
  cookiePairs(headers)
    .filter((p) => p.split('=')[0]!.trim() === name)
    .map((p) => p.slice(p.indexOf('=') + 1));
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
/** The session token a request carries, if it looks like one. */
const tokenOf = (headers: Headers) => cookieOf(headers, PEOPLE_COOKIE).find((v) => TOKEN.test(v)) ?? null;
const clearCookie = (name: string) => name + '=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict';

/** What a signed-in person may see: everything but People and access, or the sample projects only. */
export type PersonScope = 'full' | 'samples';
/** The sample projects a "samples" person may read: Meranti Yard, Meranti Live and every demo card (13 Dec 2026).
 *  One list, SAMPLE_PROJECT_IDS in @spekin/sample; SAMPLE_PROJECTS in crates/spekin-core/src/people.rs is tested against it. */
export const SAMPLE_PROJECTS: readonly string[] = SAMPLE_PROJECT_IDS;
/** A "samples" person's Home (S77, 13 Dec 2026): / draws the demo projects only and reads nothing from the server. */
export const SAMPLES_HOME = '/';
const isSample = (id: string | null | undefined) => (SAMPLE_PROJECTS as readonly string[]).includes(id ?? '');

/** The Rust server's people routes, as the gate uses them. Injected in tests. */
export type Accounts = {
  session(token: string): Promise<{ email: string; scope: PersonScope } | { reason: string }>;
  signIn(body: { email: string; code: string; stay: boolean; device: string }): Promise<{ status: number; body: Record<string, unknown> }>;
  signOut(token: string): Promise<void>;
  /** Spend a set-password link: 200 { email }, 404 link_unknown, 410 link_gone, 422 weak_password. */
  setPassword?(body: { token: string; password: string }): Promise<{ status: number; body: Record<string, unknown> }>;
};

/** The people routes of the Rust server on this computer (SPK_API_PORT). */
export function rustAccounts(apiPort: number): Accounts {
  const base = 'http://127.0.0.1:' + apiPort + '/api/people/';
  const send = async (path: string, body: unknown) => {
    const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) });
    return { status: r.status, body: (await r.json().catch(() => ({}))) as Record<string, unknown> };
  };
  return {
    async session(token) {
      const { status, body } = await send('session', { token });
      // Only "full" is full: a missing or unknown scope reads as the narrowest one.
      return status === 200 && typeof body.email === 'string'
        ? { email: body.email, scope: body.scope === 'full' ? 'full' : 'samples' }
        : { reason: typeof body.reason === 'string' ? body.reason : 'unknown' };
    },
    signIn: (body) => send('sign-in', body),
    setPassword: (body) => send('setup/redeem', body),
    async signOut(token) {
      await send('sign-out', { token });
    },
  };
}

/** A short name of the device for People and access ("iPhone", "Mac · Safari"). */
export function deviceOf(agent: string): string {
  const os = /iPhone/.test(agent) ? 'iPhone' : /iPad/.test(agent) ? 'iPad' : /Android/.test(agent) ? 'Android' : /Mac OS X/.test(agent) ? 'Mac' : /Windows/.test(agent) ? 'Windows' : /Linux/.test(agent) ? 'Linux' : 'Browser';
  const app = /Edg\//.test(agent) ? 'Edge' : /Firefox\//.test(agent) ? 'Firefox' : /Chrome\//.test(agent) ? 'Chrome' : /Safari\//.test(agent) ? 'Safari' : '';
  return app && os !== 'iPhone' && os !== 'iPad' ? os + ' · ' + app : os;
}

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

/** This checkout, as Vite's dev server names its files under /@fs (apps/web/gateway -> the repo). */
const REPO_FS = '/@fs' + new URL('../../../', import.meta.url).pathname.toLowerCase();
/** Shared code the dev page loads from outside apps/web: the workspace packages, their sample data, and npm's. */
const OPEN_FS = ['packages/', 'node_modules/', 'docs/design/spekin-canvas/sample/'];

/**
 * What a device that is not signed in may read: the app's page and its code, so it can draw S62. Never
 * data (/api, the engine under /od), never a file outside the app's code (/@fs, except the shared code
 * the dev page loads), a dot-file, the editor hook, or one of the gate's own routes other than sign-in and "me".
 */
export function openToAll(url: string, repoFs = REPO_FS): boolean {
  const rawPath = url.split('?')[0] ?? '/';
  if (/^\/api\/share\/[A-Za-z0-9_-]{43}$/.test(rawPath)) return true;
  let path = rawPath.toLowerCase();
  if (!path.startsWith('/') || path.includes('\\') || path.includes('%') || path.split('/').includes('..')) return false;
  if (path.startsWith('/@fs/')) {
    const rest = path.startsWith(repoFs) ? path.slice(repoFs.length) : null;
    if (rest === null || !OPEN_FS.some((d) => rest.startsWith(d))) return false;
    path = '/' + rest;
  }
  if (/^\/(api|od|od-web|@fs|__open-in-editor|__spekin)(\/|$)/.test(path)) return false;
  if (/^\/od[-/]/.test(path)) return false;
  // Vite's prebundled dependencies live in node_modules/.vite; every other dot-file stays closed.
  const deps = path.startsWith('/node_modules/.vite/deps/');
  return !path.split('/').some((p, i) => (p.startsWith('.') && !(deps && i === 2 && p === '.vite')) || /tailnet-token|people\.json/.test(p));
}

/**
 * A sign-in proxy in front of this server (the VPS: Google sign-in by oauth2-proxy on this machine).
 * It names who signed in in X-Forwarded-Email; only a loopback peer may say so, under the one public
 * host name, and only for an address on the list. Client copies of the header never get this far:
 * the proxy replaces it, and nothing else reaches this loopback-only server from outside.
 */
export type FrontAuth = { host: string; emails: string[] };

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

type Verdict = { go: true } | { go: false; status: 302 | 303 | 401 | 403 | 429; location?: string; cookie?: string | string[]; reason?: string };
/** Who a request is: signed in (by session or the sign-in proxy), or why not, and what they may see. */
type Who = { signedIn: boolean; email: string | null; reason: string | null; scope: PersonScope };
const NOBODY: Who = { signedIn: false, email: null, reason: null, scope: 'full' };

/** Code the app's page loads (a file name, Vite's own paths, or the shared code under /@fs), not a page of the app. */
const isCode = (path: string) => /^\/(assets|@vite|@id|@fs|@react-refresh|node_modules|src)(\/|$)/.test(path) || /\.[a-z0-9]+$/i.test(path.split('/').pop() ?? '');

/** A "samples" person's read, once the origin checks have passed: a sample project's data or page, or the app's code. */
function samplesOnly(url: string, reads: boolean): Verdict {
  const no: Verdict = { go: false, status: 403, reason: 'samples_only' };
  if (!reads) return no;
  const path = (url.split('?')[0] ?? '/').toLowerCase();
  const all = parts(url);
  if (all && (all[0] === 'api' || path.startsWith('/od/') || path.startsWith('/od-web'))) {
    // /api/projects/{sample} and anything under it (with or without /od); never a list or another project.
    return all[0] === 'api' && all[1] === 'projects' && all.length >= 3 && isSample(decoded(all[2]!)) ? { go: true } : no;
  }
  if (!openToAll(url)) return no;
  if (isCode(path)) return { go: true };
  // S77: Home is the demo projects strip (the page and app code only; its real-project reads stay 403).
  if (path === SAMPLES_HOME || path === '/spekin') return { go: true };
  const [p, id] = path.slice(1).split('/');
  return (p === 'p' && isSample(id)) || (p === 'set-password' && id === undefined) ? { go: true } : no;
}

export type TailnetOptions = { webPort: number; now?: () => number; front?: FrontAuth | null; accounts?: Accounts | null };

function gate(o: TailnetOptions) {
  const now = o.now ?? Date.now;
  // Preview scopes signed-in requests were given, each until a time.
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
  function asLocal(req: IncomingMessage, self: string, person: string | null = null) {
    const h = req.headers;
    // Who wrote a comment, mark or pair (Item 94): only the gate names the person; a client's own copy never passes.
    delete h[PERSON_HEADER];
    if (person) h[PERSON_HEADER] = person;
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

  return function judge(req: IncomingMessage, res: ServerResponse | null, who: Who): Verdict {
    if (fromThisComputer(req.headers, req.socket.remoteAddress)) return { go: true };
    const host = req.headers.host ?? '';
    const byFront = frontUser(req.headers, req.socket.remoteAddress, o.front) !== null;
    const locked: Verdict = { go: false, status: 401, reason: who.reason ?? 'signed_out' };
    if (!byFront && (!o.accounts || !TAILNET_HOST.test(host))) return locked;
    const url = req.url ?? '/';
    const self = 'https://' + host;
    const origin = req.headers.origin;
    const upgrade = res === null;
    const reads = !upgrade && (req.method === 'GET' || req.method === 'HEAD');
    const signedIn = byFront || who.signedIn;
    const preview = upgrade ? null : previewFile(url);
    // A sandboxed preview's requests come as "null"; both servers behind the gate read that on a preview.
    // A "samples" person (never one let in by the sign-in proxy) may see only the sample projects.
    const samples = !byFront && who.signedIn && who.scope !== 'full';
    if (reads && preview && (origin === undefined || origin === 'null' || origin === self)) {
      if (samples && !isSample(preview.project)) return { go: false, status: 403, reason: 'samples_only' };
      if (signedIn) give(preview);
      else if (!given(preview)) return locked;
      asLocal(req, self);
      return { go: true };
    }
    if (!signedIn) {
      // The app's own page and code, so it can draw the sign-in screen (S62). Nothing else.
      if (reads && openToAll(url) && (origin === undefined || origin === self)) {
        asLocal(req, self);
        return { go: true };
      }
      return locked;
    }
    // People and access is the owner's, on this computer only.
    if (/^\/api\/people(\/|$|\?)/i.test(url)) return { go: false, status: 403, reason: 'owner_only' };
    // Other hosts of a tailnet are the "same site" to a browser, so SameSite alone does not keep them out.
    const site = req.headers['sec-fetch-site'];
    const foreign = origin === undefined ? !reads : origin !== self;
    if (foreign || (reads && (site === 'same-site' || site === 'cross-site') && req.headers['sec-fetch-mode'] !== 'navigate')) return { go: false, status: 403 };
    if (samples) {
      const verdict = samplesOnly(url, reads);
      if (!verdict.go) return verdict;
    }
    if (preview) give(preview);
    const project = req.method === 'GET' && res ? givesScope(url) : null;
    asLocal(req, self, byFront ? frontUser(req.headers, req.socket.remoteAddress, o.front) : who.email);
    if (project !== null) {
      // The whole answer, as text.
      for (const name of ['accept-encoding', 'if-none-match', 'if-modified-since']) delete req.headers[name];
      listen(res!, project);
    }
    return { go: true };
  };
}

function json(res: ServerResponse, status: number, body: unknown, cookie?: string | string[]) {
  res.statusCode = status;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (cookie) res.setHeader('Set-Cookie', cookie);
  res.end(JSON.stringify(body));
}

/** A page load (not a fetch from the app): the browser asked for a document to show. */
function isNavigation(req?: IncomingMessage): boolean {
  if (!req || (req.method ?? 'GET') !== 'GET') return false;
  const mode = req.headers['sec-fetch-mode'];
  if (mode) return mode === 'navigate';
  return String(req.headers.accept ?? '').includes('text/html');
}

/**
 * A samples person who opens another project's link sees a Spekin page, not raw JSON (Aside re-test,
 * 14 Dec 2026): it says the project is not open to their access and leads back to their Home.
 */
export const SAMPLES_REFUSED_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Not available · Spekin</title><style>:root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:Canvas;color:CanvasText}main{max-width:28rem;padding:2rem;line-height:1.5}b{display:block;font-size:.8rem;letter-spacing:.08em;text-transform:uppercase;opacity:.7}h1{font-size:1.4rem;margin:.4rem 0 .6rem}a{display:inline-block;margin-top:1rem;padding:.55rem 1rem;border-radius:.5rem;border:1px solid currentColor;color:LinkText;text-decoration:none;font-weight:600}</style></head><body><main data-refused="samples_only"><b>Spekin</b><h1>This project is not available for your access</h1><p>Your sign-in opens the sample projects only, read-only. Ask the owner of this Spekin for full access to open other projects.</p><a href="/">Back to Home</a></main></body></html>`;

function refuse(res: ServerResponse, v: Extract<Verdict, { go: false }>, req?: IncomingMessage) {
  if (v.location) {
    res.statusCode = v.status;
    res.setHeader('Cache-Control', 'no-store');
    if (v.cookie) res.setHeader('Set-Cookie', v.cookie);
    res.setHeader('Location', v.location);
    return res.end();
  }
  if (v.status === 403 && v.reason === 'samples_only' && isNavigation(req)) {
    res.statusCode = 403;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.end(SAMPLES_REFUSED_HTML);
  }
  if (v.status === 403 && v.reason === 'owner_only') {
    return json(res, 403, { error: 'owner_only', message: 'People and access can only be managed on the computer running Spekin.' });
  }
  if (v.status === 403 && v.reason === 'samples_only') return json(res, 403, { error: 'samples_only', message: 'This sign-in opens the sample projects only, read-only.' });
  if (v.status === 403) return json(res, 403, { error: 'Cross-origin requests are not allowed' });
  return json(res, v.status, { error: 'signed_out', reason: v.reason ?? 'signed_out', message: 'Sign in to this Spekin first.' }, v.cookie);
}

const readBody = (req: IncomingMessage) =>
  new Promise<string | null>((resolve) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => {
      body += chunk;
      if (body.length > 4096) {
        resolve(null);
        req.destroy();
      }
    });
    req.on('error', () => resolve(null));
    req.on('end', () => resolve(body));
  });

/**
 * The gate's own routes: who am I (GET /__spekin/me), sign in and sign out (POST). A sign-in goes to the
 * Rust server, which checks the code and locks an e-mail after five wrong tries; the gate also limits each
 * client to TRIES in TRIES_MS. Returns true when it answered the request.
 */
function ownRoutes(o: TailnetOptions, sessions: Map<string, { who: Who; until: number }>) {
  const now = o.now ?? Date.now;
  const fails = new Map<string, number[]>();
  const recent = (k: string) => (fails.get(k) ?? []).filter((t) => t > now() - TRIES_MS);
  const fail = (k: string) => {
    fails.set(k, [...recent(k), now()]);
    if (fails.size > 5000) fails.delete(fails.keys().next().value!);
  };
  return async (req: IncomingMessage, res: ServerResponse, who: Who, local: boolean): Promise<boolean> => {
    const path = (req.url ?? '').split('?')[0];
    if (path === ME && (req.method === 'GET' || req.method === 'HEAD')) {
      json(res, 200, local ? { local: true, signedIn: true, owner: true, email: null, reason: null, scope: 'full' } : { local: false, owner: false, ...who, scope: who.signedIn ? who.scope : undefined });
      return true;
    }
    if (path !== SIGN_IN && path !== SIGN_OUT && path !== SET_PASSWORD) return false;
    if (req.method !== 'POST') {
      json(res, 405, { error: 'POST only' });
      return true;
    }
    const host = String(req.headers.host ?? '');
    const origin = req.headers.origin;
    const sameOrigin = local || origin === 'https://' + host || (origin === 'null' && req.headers['sec-fetch-site'] === 'same-origin');
    if (origin !== undefined && !sameOrigin) {
      json(res, 403, { error: 'Cross-origin requests are not allowed' });
      return true;
    }
    if (path === SIGN_OUT) {
      const token = tokenOf(req.headers);
      if (token && o.accounts) {
        sessions.delete(token);
        await o.accounts.signOut(token).catch(() => undefined);
      }
      json(res, 200, { ok: true }, [clearCookie(PEOPLE_COOKIE), ...OLD_COOKIES.map(clearCookie)]);
      return true;
    }
    if (path === SET_PASSWORD) {
      if (!o.accounts?.setPassword || (!local && !TAILNET_HOST.test(host))) {
        json(res, 401, { error: 'signed_out', message: 'Setting a password is off here.' });
        return true;
      }
      const client = 'p:' + (String(req.headers['x-forwarded-for'] ?? '').split(',')[0]!.trim() || req.socket.remoteAddress || '?');
      if (recent(client).length >= TRIES) {
        json(res, 429, { error: 'locked', message: 'Too many tries from this device. Wait 15 minutes and try again.' });
        return true;
      }
      const raw = await readBody(req);
      if (raw === null) return true;
      let given: { token?: unknown; password?: unknown } = {};
      try {
        given = JSON.parse(raw);
      } catch {
        given = {};
      }
      const token = typeof given.token === 'string' ? given.token : '';
      const password = typeof given.password === 'string' ? given.password : '';
      if (!TOKEN.test(token)) {
        fail(client);
        json(res, 404, { error: 'link_unknown', message: 'This link is not valid. Ask the owner for a new one.' });
        return true;
      }
      let answer: { status: number; body: Record<string, unknown> };
      try {
        answer = await o.accounts.setPassword({ token, password });
      } catch {
        json(res, 503, { error: 'server', message: 'Spekin’s server is not answering. Try again in a moment.' });
        return true;
      }
      if (answer.status === 404 || answer.status === 410) fail(client);
      const { error, message, email } = answer.body;
      json(res, answer.status, answer.status === 200 ? { ok: true, email } : { error, message });
      return true;
    }
    if (local || !o.accounts || !TAILNET_HOST.test(host)) {
      json(res, local ? 409 : 401, { error: local ? 'local' : 'signed_out', message: local ? 'This computer needs no sign-in.' : 'Sign-in is off here.' });
      return true;
    }
    const client = 'c:' + (String(req.headers['x-forwarded-for'] ?? '').split(',')[0]!.trim() || req.socket.remoteAddress || '?');
    const body = await readBody(req);
    if (body === null) return true;
    let given: { email?: unknown; code?: unknown; stay?: unknown } = {};
    try {
      given = String(req.headers['content-type'] ?? '').includes('json') ? JSON.parse(body) : Object.fromEntries(new URLSearchParams(body));
    } catch {
      given = {};
    }
    if (recent(client).length >= TRIES) {
      json(res, 429, { error: 'locked', message: 'Too many tries from this device. Wait 15 minutes and try again.' });
      return true;
    }
    const email = typeof given.email === 'string' ? given.email : '';
    const code = typeof given.code === 'string' ? given.code : '';
    const stay = given.stay === true || given.stay === 'on' || given.stay === 'true';
    let answer: { status: number; body: Record<string, unknown> };
    try {
      answer = await o.accounts.signIn({ email, code, stay, device: deviceOf(String(req.headers['user-agent'] ?? '')) });
    } catch {
      json(res, 503, { error: 'server', message: 'Spekin’s server is not answering. Try again in a moment.' });
      return true;
    }
    const token = answer.body.token;
    if (answer.status !== 200 || typeof token !== 'string' || !TOKEN.test(token)) {
      fail(client);
      json(res, answer.status === 200 ? 502 : answer.status, { error: answer.body.error ?? 'mismatch', message: answer.body.message, tries_left: answer.body.tries_left, until: answer.body.until });
      return true;
    }
    const expires = Number(answer.body.expires);
    const age = stay && Number.isFinite(expires) ? '; Max-Age=' + Math.max(0, Math.floor(expires - now() / 1000)) : '';
    json(res, 200, { ok: true }, PEOPLE_COOKIE + '=' + token + '; Path=/' + age + '; HttpOnly; Secure; SameSite=Strict');
    return true;
  };
}

/** Put the gate in front of every listener of a web server, whenever they were added. */
export function guardServer(server: Server, o: TailnetOptions) {
  const now = o.now ?? Date.now;
  const judge = gate(o);
  const sessions = new Map<string, { who: Who; until: number }>();
  const own = ownRoutes(o, sessions);
  /** Who a request is, asking the Rust server about its session cookie (reused for SESSION_MS). */
  const whoIs = async (req: IncomingMessage): Promise<Who> => {
    const token = tokenOf(req.headers);
    if (!token || !o.accounts) return NOBODY;
    const kept = sessions.get(token);
    if (kept && kept.until > now()) return kept.who;
    let who: Who;
    try {
      const r = await o.accounts.session(token);
      who = 'email' in r ? { signedIn: true, email: r.email, reason: null, scope: r.scope === 'full' ? 'full' : 'samples' } : { ...NOBODY, reason: r.reason };
    } catch {
      return { ...NOBODY, reason: 'server' };
    }
    sessions.set(token, { who, until: now() + SESSION_MS });
    if (sessions.size > 5000) sessions.delete(sessions.keys().next().value!);
    return who;
  };
  const emit = server.emit.bind(server) as (event: string, ...args: unknown[]) => boolean;
  server.emit = ((event: string, ...args: unknown[]) => {
    if (event === 'request' || event === 'checkContinue' || event === 'checkExpectation') {
      const [req, res] = args as [IncomingMessage, ServerResponse];
      const local = fromThisComputer(req.headers, req.socket.remoteAddress);
      const path = (req.url ?? '').split('?')[0];
      if (local && path !== ME && path !== SIGN_IN && path !== SIGN_OUT && path !== SET_PASSWORD) return emit(event, ...args);
      void (async () => {
        try {
          const who: Who = local ? { signedIn: true, email: null, reason: null, scope: 'full' } : await whoIs(req);
          if (await own(req, res, who, local)) return;
          const verdict = judge(req, res, who);
          if (!verdict.go) return refuse(res, verdict, req);
          emit(event, ...args);
        } catch {
          if (!res.headersSent) refuse(res, { go: false, status: 401 });
        }
      })();
      return true;
    }
    if (event === 'upgrade' || event === 'connect') {
      const [req, socket] = args as [IncomingMessage, Duplex];
      if (fromThisComputer(req.headers, req.socket.remoteAddress)) return emit(event, ...args);
      void (async () => {
        let verdict: Verdict;
        try {
          verdict = judge(req, null, await whoIs(req));
        } catch {
          verdict = { go: false, status: 401 };
        }
        if (!verdict.go) {
          socket.on('error', () => {});
          socket.end('HTTP/1.1 ' + (verdict.status === 403 ? '403 Forbidden' : '401 Unauthorized') + '\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
          return;
        }
        emit(event, ...args);
      })();
      return true;
    }
    return emit(event, ...args);
  }) as typeof server.emit;
}

/** The live app is gated; `npm run dev` with sample data is as before. */
export function tailnetPlugin(o: { live: boolean; apiPort: number; webPort: number; front?: FrontAuth | null }): Plugin {
  const put = (server: { httpServer: unknown }) => {
    if (o.live && server.httpServer) guardServer(server.httpServer as Server, { accounts: rustAccounts(o.apiPort), webPort: o.webPort, front: o.front ?? null });
  };
  return { name: 'spekin-tailnet-gate', enforce: 'pre', configureServer: put, configurePreviewServer: put };
}
