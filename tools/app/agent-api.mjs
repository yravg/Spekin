#!/usr/bin/env node
// Non-interactive authenticated client for the local Spekin server API.
//
// Auth model: the install-level machine credential lives in $SPEKIN_DATA/tailnet-token
// (default ~/.spekin/tailnet-token, mode 0600, 43-char base64url). This wrapper reads
// the token itself and presents it as `Authorization: Bearer <token>` on /api/* routes,
// without ever printing, logging, or echoing the token value.
//
// Verified behavior:
//   - Anonymous callers on /api/* over the tailnet get HTTP 401 {"error":"signed_out"}.
//   - The install token gets HTTP 200 on authenticated data routes (/api/links, /api/projects).
//   - /api/people/session is the human e-mail + code flow and rejects the machine token,
//     so `token-check` probes GET /api/links rather than /api/people/session.
//
// Subcommands:
//   status                 server health + deployed checkout HEAD
//   projects               list project slots (id, name, product, stage)
//   stages <id|name>       stage detail for one project
//   links                  list linked app repos ($SPEKIN_DATA/links/*.json mirror)
//   token-check            verify the install token is accepted (prints YES/NO only)
//   call METHOD PATH [J]   generic authenticated request (J = JSON body string)
//   deploy-status          wraps tools/app/deploy-live.sh --status (read-only)
//
// Env overrides:
//   SPEKIN_TOKEN               raw bearer token (optional; overrides token file)
//   SPEKIN_TAILNET_TOKEN_FILE  explicit token file path (optional)
//   SPEKIN_API                 base URL (default http://127.0.0.1:${SPK_WEB_PORT || 5173})
//   SPEKIN_DATA                data directory (default ~/.spekin)
//   SPEKIN_REPO                checkout path used by status & deploy-status
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_PORTS, LOOPBACK } from './lib.mjs';
import { tailnetTokenFile } from './tailnet.mjs';

const MODULE_REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEFAULT_TIMEOUT_MS = 10_000;

export const USAGE = [
  'Usage: agent-api.mjs <command> [args]',
  '',
  'Subcommands:',
  '  status                 server health + deployed checkout HEAD',
  '  projects               list project slots (id, name, product, stage)',
  '  stages <id|name>       stage detail for one project',
  '  links                  list linked app repos',
  '  token-check            verify the token is accepted (prints YES/NO only, never the value)',
  '  call METHOD PATH [J]   generic authenticated request (J = JSON body string)',
  '  deploy-status          wraps tools/app/deploy-live.sh --status (read-only)',
  '',
  'Env overrides:',
  '  SPEKIN_TOKEN, SPEKIN_TAILNET_TOKEN_FILE, SPEKIN_API, SPEKIN_DATA, SPEKIN_REPO',
].join('\n');

function expandHome(p, home) {
  if (!p) return p;
  if (p === '~') return home;
  if (p.startsWith('~/')) return join(home, p.slice(2));
  return p;
}

/** Resolve API base URL, data dir, token path and repo checkout from env. Pure. */
export function resolveApiConfig(env = process.env, home = homedir(), defaultRepo = MODULE_REPO) {
  const dataDir = env.SPEKIN_DATA ? resolve(expandHome(env.SPEKIN_DATA, home)) : join(home, '.spekin');
  const tokenFile = env.SPEKIN_TAILNET_TOKEN_FILE
    ? resolve(expandHome(env.SPEKIN_TAILNET_TOKEN_FILE, home))
    : tailnetTokenFile(dataDir);
  const webPort = env.SPK_WEB_PORT || DEFAULT_PORTS.SPK_WEB_PORT;
  const apiBase = (env.SPEKIN_API || `http://${LOOPBACK}:${webPort}`).replace(/\/+$/, '');
  const repoDir = env.SPEKIN_REPO
    ? resolve(expandHome(env.SPEKIN_REPO, home))
    : env.SPEKIN_LIVE_CHECKOUT
      ? resolve(expandHome(env.SPEKIN_LIVE_CHECKOUT, home))
      : defaultRepo;
  return { apiBase, dataDir, tokenFile, repoDir };
}

/** Read the install token from env or $SPEKIN_DATA/tailnet-token. Never echoes the value. */
export function readInstallToken(env = process.env, home = homedir()) {
  if (env.SPEKIN_TOKEN && env.SPEKIN_TOKEN.trim()) {
    return { token: env.SPEKIN_TOKEN.trim(), source: 'env' };
  }
  const { tokenFile } = resolveApiConfig(env, home);
  let raw;
  try {
    raw = readFileSync(tokenFile, 'utf8').trim();
  } catch {
    throw new Error(`no token available (set SPEKIN_TOKEN or create ${tokenFile})`);
  }
  if (!raw) {
    throw new Error(`token file is empty (${tokenFile})`);
  }
  return { token: raw, source: 'file' };
}

/** Scrub any accidental occurrence of the secret token from a string before printing. */
export function redactToken(text, token) {
  if (!token || !text) return text;
  return String(text).split(token).join('[REDACTED]');
}

/** Send an authenticated HTTP request to the Spekin server API. */
export async function apiRequest(method, path, body, options = {}) {
  const {
    env = process.env,
    home = homedir(),
    fetchImpl = globalThis.fetch,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  } = options;
  const cfg = resolveApiConfig(env, home);
  const { token } = readInstallToken(env, home);
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const url = `${cfg.apiBase}${cleanPath}`;
  const headers = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
  let response;
  try {
    response = await fetchImpl(url, {
      method: method.toUpperCase(),
      headers,
      body: body !== undefined && body !== null ? String(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const reason = redactToken(err?.message || String(err), token);
    throw new Error(`cannot reach ${cfg.apiBase}: ${reason}`);
  }
  const raw = await response.text();
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    data = raw;
  }
  return { status: response.status, ok: response.ok, data, raw: redactToken(raw, token) };
}

function formatBlock(label, obj, token = '') {
  const body = typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2);
  return redactToken(`== ${label} ==\n${body.slice(0, 8000)}`, token);
}

function extractProjectList(data) {
  if (Array.isArray(data)) return data;
  if (data && typeof data === 'object' && Array.isArray(data.projects)) return data.projects;
  return [];
}

function gitHead(repoDir) {
  try {
    return execFileSync('git', ['-C', repoDir, 'log', '-1', '--format=%h %s'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 5000,
    }).trim() || 'unknown';
  } catch {
    return 'unknown';
  }
}

/** Execute one agent-api CLI subcommand. Returns { exitCode, stdout, stderr }. */
export async function runAgentApi(argv, deps = {}) {
  const {
    env = process.env,
    home = homedir(),
    defaultRepo = MODULE_REPO,
    fetchImpl = globalThis.fetch,
    execFileSyncImpl = execFileSync,
  } = deps;
  const cfg = resolveApiConfig(env, home, defaultRepo);
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') {
    return { exitCode: cmd ? 0 : 2, stdout: USAGE, stderr: '' };
  }

  const call = (method, path, body) => apiRequest(method, path, body, { env, home, fetchImpl });

  if (cmd === 'deploy-status') {
    const script = join(defaultRepo, 'tools', 'app', 'deploy-live.sh');
    try {
      const out = execFileSyncImpl('bash', [script, '--status'], {
        encoding: 'utf8',
        env: { ...env, SPEKIN_LIVE_CHECKOUT: env.SPEKIN_LIVE_CHECKOUT || env.SPEKIN_REPO || cfg.repoDir },
        timeout: 15_000,
      });
      return { exitCode: 0, stdout: out.trimEnd(), stderr: '' };
    } catch (err) {
      const out = String(err?.stdout || err?.stderr || err?.message || 'deploy-status failed').trimEnd();
      return { exitCode: typeof err?.status === 'number' ? err.status : 1, stdout: '', stderr: out };
    }
  }

  let token = '';
  try {
    token = readInstallToken(env, home).token;
  } catch (err) {
    return { exitCode: 1, stdout: '', stderr: `agent-api: ${err.message}` };
  }

  try {
    if (cmd === 'status') {
      const { data: health } = await call('GET', '/api/health');
      const head = gitHead(cfg.repoDir);
      return {
        exitCode: 0,
        stdout: `${formatBlock('health', health, token)}\nrepo HEAD: ${head}`,
        stderr: '',
      };
    }

    if (cmd === 'projects') {
      const { data } = await call('GET', '/api/projects');
      const rows = extractProjectList(data).map((p) => {
        const rec = p?.record ?? p ?? {};
        const proj = rec?.project ?? {};
        return {
          id: String(rec.id ?? '?').slice(0, 8),
          name: proj.name ?? rec.name ?? '?',
          product: proj.product ?? '',
          stage: rec.current_stage ?? '',
        };
      });
      return { exitCode: 0, stdout: redactToken(JSON.stringify(rows, null, 2), token), stderr: '' };
    }

    if (cmd === 'stages') {
      if (!rest.length) {
        return { exitCode: 2, stdout: '', stderr: 'usage: agent-api.mjs stages <id|name>' };
      }
      const { data } = await call('GET', '/api/projects');
      const sel = rest[0].toLowerCase();
      const hit = extractProjectList(data).find((p) => {
        const rec = p?.record ?? p ?? {};
        const proj = rec?.project ?? {};
        const id = String(rec.id ?? '').toLowerCase();
        const pname = String(proj.name ?? rec.name ?? '').toLowerCase();
        return id === sel || id.startsWith(sel) || pname === sel || pname.includes(sel);
      });
      return {
        exitCode: 0,
        stdout: formatBlock(`project ${sel}`, hit ?? 'not found', token),
        stderr: '',
      };
    }

    if (cmd === 'links') {
      const { data } = await call('GET', '/api/links');
      return { exitCode: 0, stdout: formatBlock('links', data, token), stderr: '' };
    }

    if (cmd === 'token-check') {
      // Probe an authenticated data route: anonymous callers get HTTP 401 {"error":"signed_out"};
      // the install token (Bearer) gets 200. /api/people/session is the human e-mail+code flow
      // and rejects the machine token, so it is NOT the acceptance probe.
      const { status, data } = await call('GET', '/api/links');
      const accepted = status === 200 && !(data && typeof data === 'object' && data.error === 'signed_out');
      return {
        exitCode: accepted ? 0 : 1,
        stdout: `token accepted: ${accepted ? 'YES' : `NO (HTTP ${status})`}`,
        stderr: '',
      };
    }

    if (cmd === 'call') {
      if (rest.length < 2) {
        return { exitCode: 2, stdout: '', stderr: 'usage: agent-api.mjs call METHOD PATH [JSON-BODY]' };
      }
      const [method, path, body] = rest;
      const { data } = await call(method.toUpperCase(), path, body);
      return {
        exitCode: 0,
        stdout: formatBlock(`${method.toUpperCase()} ${path}`, data, token),
        stderr: '',
      };
    }

    return { exitCode: 2, stdout: '', stderr: `agent-api: unknown command ${JSON.stringify(cmd)}\n\n${USAGE}` };
  } catch (err) {
    return { exitCode: 1, stdout: '', stderr: `agent-api: ${redactToken(err.message, token)}` };
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const res = await runAgentApi(process.argv.slice(2));
  if (res.stdout) console.log(res.stdout);
  if (res.stderr) console.error(res.stderr);
  process.exit(res.exitCode);
}
