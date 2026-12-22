#!/usr/bin/env node
// Generalized per-app autodeploy for any Spekin-linked app ($SPEKIN_DATA/links/<id>.json).
//
// Mirrors tools/app/deploy-live.sh + install-mac.sh --watch, generalized to any linked app:
//   - Pins source: origin/main (when an origin remote exists, refusing on tracked dirty changes),
//     else local HEAD (local-only git repo), else folder in place.
//   - Allocates and records a stable per-app port in $SPEKIN_DATA/links/<id>.json (under
//     `autodeploy.port`) and mirrors it in ~/.local/share/spekin/deploys/ports.json.
//     Refuses any port claimed by Spekin itself or by another linked app (no port hijacking).
//   - Detects (or honors configured) build and start commands for Node/Vite/Rust/static apps.
//   - Manages restart-safe macOS launchd agents (com.yravg.spekin.deployed.<id>) plus optional
//     5-minute watchers (--watch), logging to ~/.local/share/spekin/deploys/<id>.log.
//   - Health-checks loopback :<port><healthPath> before reporting success.
//
// Subcommands:
//   list                      list all linked apps, ports, launchd state and live health
//   status <id>               detailed status + recent deploy log lines for one app
//   plan <id> [--port N]      read-only dry-run showing pin, port, build, start and plist plan
//   deploy <id> [options]     pin, build, install/restart launchd service, health-check & log
//   stop <id>                 stop and remove launchd agent (and watcher) for one app
//   logs <id> [--lines N]     show recent lines from ~/.local/share/spekin/deploys/<id>.log
import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LOOPBACK } from './lib.mjs';

const THIS_FILE = fileURLToPath(import.meta.url);
export const RESERVED_PLATFORM_PORTS = new Set([5173, 8787, 5180, 8790, 8791]);
export const PORT_RANGE_START = 5300;
export const PORT_RANGE_END = 5999;
export const LABEL_PREFIX = 'com.yravg.spekin.deployed.';

const loopbackUrl = (port, path = '') => `http://${LOOPBACK}:${port}${path}`;

export const USAGE = [
  'Usage: deploy-app.mjs <command> [args]',
  '',
  'Subcommands:',
  '  list                      list all linked apps, ports, launchd state and health',
  '  status <id>               show source, port, launchd state and recent log lines',
  '  plan <id> [--port N]      read-only preview of pin, port, build/start and plist plan',
  '  deploy <id> [options]     pin source, build, serve via launchd, health-check and log',
  '    --port <N>              request a specific port (refused if owned by another app)',
  '    --if-new                skip rebuild/restart when commit is unchanged and healthy',
  '    --watch                 also install a 5-minute launchd watcher (--if-new)',
  '    --build <cmd>           override build shell command',
  '    --start <cmd>           override start shell command',
  '    --health <path>         health-check path (default /)',
  '    --allow-dirty           skip clean-working-tree refusal when pinning remote',
  '    --dry-run               same as plan (mutates nothing)',
  '  stop <id>                 stop and remove launchd service (and watcher) for <id>',
  '  logs <id> [--lines N]     tail ~/.local/share/spekin/deploys/<id>.log',
].join('\n');

function expandHome(p, home) {
  if (!p) return p;
  if (p === '~') return home;
  if (p.startsWith('~/')) return join(home, p.slice(2));
  return p;
}

export function sanitizeId(id) {
  const clean = String(id || '').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!clean) throw new Error(`invalid link id: ${JSON.stringify(id)}`);
  return clean;
}

export function deployPaths(env = process.env, home = homedir()) {
  const dataDir = env.SPEKIN_DATA ? resolve(expandHome(env.SPEKIN_DATA, home)) : join(home, '.spekin');
  const linksDir = join(dataDir, 'links');
  const stateDir = env.SPEKIN_STATE_DIR
    ? resolve(expandHome(env.SPEKIN_STATE_DIR, home))
    : join(home, '.local', 'share', 'spekin');
  const deploysDir = join(stateDir, 'deploys');
  const portsFile = join(deploysDir, 'ports.json');
  const launchAgentsDir = env.SPEKIN_LAUNCHAGENTS_DIR
    ? resolve(expandHome(env.SPEKIN_LAUNCHAGENTS_DIR, home))
    : join(home, 'Library', 'LaunchAgents');
  return { dataDir, linksDir, stateDir, deploysDir, portsFile, launchAgentsDir };
}

export function appLabel(id) {
  return `${LABEL_PREFIX}${sanitizeId(id)}`;
}

export function watchLabel(id) {
  return `${LABEL_PREFIX}${sanitizeId(id)}.watch`;
}

export function appLogPath(id, paths) {
  return join(paths.deploysDir, `${sanitizeId(id)}.log`);
}

function writeJsonAtomic(file, obj, mode = 0o644) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', { mode });
  chmodSync(tmp, mode);
  renameSync(tmp, file);
}

/** Read all link JSON files from $SPEKIN_DATA/links/*.json. */
export function loadAllLinks(linksDir) {
  if (!existsSync(linksDir)) return [];
  const entries = [];
  for (const name of readdirSync(linksDir).sort()) {
    if (!name.endsWith('.json')) continue;
    const file = join(linksDir, name);
    try {
      const data = JSON.parse(readFileSync(file, 'utf8'));
      const id = String(data.id || name.replace(/\.json$/, ''));
      entries.push({ id, file, data });
    } catch {
      // Skip malformed JSON files so one bad file does not block other apps.
    }
  }
  return entries;
}

export function loadLink(linksDir, id) {
  const clean = sanitizeId(id);
  const direct = join(linksDir, `${clean}.json`);
  if (existsSync(direct)) {
    const data = JSON.parse(readFileSync(direct, 'utf8'));
    return { id: String(data.id || clean), file: direct, data };
  }
  const all = loadAllLinks(linksDir);
  const found = all.find((e) => e.id.toLowerCase() === clean || String(e.data.name || '').toLowerCase() === clean);
  if (!found) throw new Error(`no linked app called "${id}" in ${linksDir}`);
  return found;
}

export function loadPortLedger(portsFile) {
  if (!existsSync(portsFile)) return {};
  try {
    const raw = JSON.parse(readFileSync(portsFile, 'utf8'));
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

/** Extract a loopback port from a URL string targeting 127.0.0.1, localhost, or [::1]. */
export function extractLoopbackPort(url) {
  if (typeof url !== 'string' || !url.trim()) return null;
  const m = /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):(\d{2,5})(?:\/|$)/i.exec(url.trim());
  if (!m) return null;
  const p = Number(m[1]);
  return Number.isInteger(p) && p >= 1 && p <= 65535 ? p : null;
}

/** Collect every port currently claimed across all link files and the port ledger: Map<port, ownerId>. */
export function collectClaimedPorts(allLinks, ledger = {}) {
  const claimed = new Map();
  for (const [ownerId, port] of Object.entries(ledger)) {
    if (Number.isInteger(port) && port >= 1 && port <= 65535) {
      claimed.set(port, ownerId);
    }
  }
  for (const entry of allLinks) {
    const autoPort = entry.data?.autodeploy?.port;
    if (Number.isInteger(autoPort) && autoPort >= 1 && autoPort <= 65535) {
      claimed.set(autoPort, entry.id);
    }
    const hostPort = extractLoopbackPort(entry.data?.hosting?.url);
    if (hostPort && !claimed.has(hostPort)) {
      claimed.set(hostPort, entry.id);
    }
  }
  return claimed;
}

/**
 * Allocate or validate a stable port for `appId`.
 * Pure: refuses reserved Spekin ports and any port owned by another app.
 */
export function allocatePort(appId, { requestedPort = null, allLinks = [], ledger = {} } = {}) {
  const claimed = collectClaimedPorts(allLinks, ledger);
  const currentLink = allLinks.find((e) => e.id === appId);
  const existingPort =
    (Number.isInteger(currentLink?.data?.autodeploy?.port) ? currentLink.data.autodeploy.port : null) ??
    (Number.isInteger(ledger[appId]) ? ledger[appId] : null) ??
    extractLoopbackPort(currentLink?.data?.hosting?.url);

  if (requestedPort !== null && requestedPort !== undefined) {
    const n = Number(requestedPort);
    if (!Number.isInteger(n) || n < 1024 || n > 65535) {
      throw new Error(`--port must be an integer between 1024 and 65535, got ${requestedPort}`);
    }
    if (RESERVED_PLATFORM_PORTS.has(n)) {
      throw new Error(`port ${n} is reserved by the Spekin platform and cannot be assigned to "${appId}"`);
    }
    const owner = claimed.get(n);
    if (owner && owner !== appId) {
      throw new Error(`port hijack refused: port ${n} is already assigned to "${owner}"`);
    }
    return { port: n, source: existingPort === n ? 'existing' : 'requested' };
  }

  if (existingPort && !RESERVED_PLATFORM_PORTS.has(existingPort)) {
    const owner = claimed.get(existingPort);
    if (!owner || owner === appId) {
      return { port: existingPort, source: 'existing' };
    }
  }

  // Reserve sequential free ports in deterministic creation/id order across unallocated sibling links
  // so read-only status/list views never assign the same preview port (e.g. 5300) to two unallocated apps.
  const hasAssignedPort = (entry) => {
    const ap = entry?.data?.autodeploy?.port;
    if (Number.isInteger(ap) && ap >= 1 && ap <= 65535 && !RESERVED_PLATFORM_PORTS.has(ap)) return true;
    const lp = ledger[entry.id];
    if (Number.isInteger(lp) && lp >= 1 && lp <= 65535 && !RESERVED_PLATFORM_PORTS.has(lp)) return true;
    const hp = extractLoopbackPort(entry?.data?.hosting?.url);
    if (hp && !RESERVED_PLATFORM_PORTS.has(hp)) return true;
    return false;
  };
  const unallocatedIds = allLinks
    .filter((e) => e && typeof e.id === 'string' && !hasAssignedPort(e))
    .slice()
    .sort((a, b) => {
      const ca = Number.isFinite(a.data?.created_at) ? a.data.created_at : Number.MAX_SAFE_INTEGER;
      const cb = Number.isFinite(b.data?.created_at) ? b.data.created_at : Number.MAX_SAFE_INTEGER;
      if (ca !== cb) return ca - cb;
      return a.id.localeCompare(b.id);
    })
    .map((e) => e.id);
  const siblingOffset = Math.max(0, unallocatedIds.indexOf(appId));

  let skippedFree = 0;
  for (let p = PORT_RANGE_START; p <= PORT_RANGE_END; p++) {
    if (RESERVED_PLATFORM_PORTS.has(p)) continue;
    if (claimed.has(p)) continue;
    if (skippedFree < siblingOffset) {
      skippedFree += 1;
      continue;
    }
    return { port: p, source: 'allocated' };
  }
  throw new Error(`no free ports left in range ${PORT_RANGE_START}..${PORT_RANGE_END}`);
}

/** Detect build and start commands for a linked app directory. Pure over filesystem reads. */
export function detectAppCommands(appDir, port, overrides = {}) {
  const pkgFile = join(appDir, 'package.json');
  const cargoFile = join(appDir, 'Cargo.toml');
  let kind = 'static';
  let buildCmd = null;
  let startCmd = null;
  const hasLockfile = existsSync(join(appDir, 'package-lock.json'));

  if (existsSync(pkgFile)) {
    kind = 'node';
    let pkg = {};
    try {
      pkg = JSON.parse(readFileSync(pkgFile, 'utf8'));
    } catch {
      pkg = {};
    }
    const scripts = pkg.scripts || {};
    if (scripts.build) buildCmd = 'npm run build';
    if (scripts.preview) {
      startCmd = `npm run preview -- --host ${LOOPBACK} --port ${port} --strictPort`;
    } else if (scripts.start) {
      startCmd = 'npm run start';
    } else if (scripts.dev && !scripts.build) {
      startCmd = `npm run dev -- --host ${LOOPBACK} --port ${port}`;
    } else {
      const distDir = existsSync(join(appDir, 'dist'))
        ? join(appDir, 'dist')
        : existsSync(join(appDir, 'build'))
          ? join(appDir, 'build')
          : appDir;
      startCmd = `${process.execPath} ${JSON.stringify(THIS_FILE)} _serve --dir ${JSON.stringify(distDir)} --port ${port}`;
    }
  } else if (existsSync(cargoFile)) {
    kind = 'rust';
    buildCmd = 'cargo build --release';
    startCmd = overrides.startCmd || null;
  } else {
    const staticDir = existsSync(join(appDir, 'dist', 'index.html'))
      ? join(appDir, 'dist')
      : existsSync(join(appDir, 'public', 'index.html'))
        ? join(appDir, 'public')
        : appDir;
    startCmd = `${process.execPath} ${JSON.stringify(THIS_FILE)} _serve --dir ${JSON.stringify(staticDir)} --port ${port}`;
  }

  return {
    kind,
    hasLockfile,
    buildCmd: overrides.buildCmd !== undefined ? overrides.buildCmd : buildCmd,
    startCmd: overrides.startCmd !== undefined ? overrides.startCmd : startCmd,
    healthPath: overrides.healthPath || '/',
  };
}

function xmlEscape(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Build a macOS launchd plist XML string for a deployed linked app. Pure. */
export function renderAppPlist({ id, appDir, port, startCmd, logPath, pathEnv }) {
  const label = appLabel(id);
  const envPath = pathEnv || '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin';
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<plist version="1.0"><dict>',
    `<key>Label</key><string>${xmlEscape(label)}</string>`,
    '<key>ProgramArguments</key><array>',
    '  <string>/bin/bash</string>',
    '  <string>-lc</string>',
    `  <string>${xmlEscape(startCmd)}</string>`,
    '</array>',
    `<key>WorkingDirectory</key><string>${xmlEscape(appDir)}</string>`,
    '<key>EnvironmentVariables</key><dict>',
    `  <key>PATH</key><string>${xmlEscape(envPath)}</string>`,
    `  <key>PORT</key><string>${xmlEscape(String(port))}</string>`,
    `  <key>HOST</key><string>${LOOPBACK}</string>`,
    `  <key>SPEKIN_APP_ID</key><string>${xmlEscape(id)}</string>`,
    '</dict>',
    '<key>RunAtLoad</key><true/>',
    '<key>KeepAlive</key><true/>',
    '<key>ThrottleInterval</key><integer>15</integer>',
    `<key>StandardOutPath</key><string>${xmlEscape(logPath)}</string>`,
    `<key>StandardErrorPath</key><string>${xmlEscape(logPath)}</string>`,
    '</dict></plist>',
    '',
  ].join('\n');
}

/** Build a 5-minute macOS launchd watcher plist that runs `deploy-app.mjs deploy <id> --if-new`. Pure. */
export function renderWatchPlist({ id, logPath, pathEnv, nodeBin = process.execPath, scriptPath = THIS_FILE, dataDir }) {
  const label = watchLabel(id);
  const envPath = pathEnv || '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin';
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<plist version="1.0"><dict>',
    `<key>Label</key><string>${xmlEscape(label)}</string>`,
    '<key>ProgramArguments</key><array>',
    `  <string>${xmlEscape(nodeBin)}</string>`,
    `  <string>${xmlEscape(scriptPath)}</string>`,
    '  <string>deploy</string>',
    `  <string>${xmlEscape(id)}</string>`,
    '  <string>--if-new</string>',
    '</array>',
    '<key>EnvironmentVariables</key><dict>',
    `  <key>PATH</key><string>${xmlEscape(envPath)}</string>`,
    `  <key>SPEKIN_DATA</key><string>${xmlEscape(dataDir)}</string>`,
    '</dict>',
    '<key>StartInterval</key><integer>300</integer>',
    '<key>RunAtLoad</key><false/>',
    `<key>StandardOutPath</key><string>${xmlEscape(logPath)}</string>`,
    `<key>StandardErrorPath</key><string>${xmlEscape(logPath)}</string>`,
    '</dict></plist>',
    '',
  ].join('\n');
}

function gitRun(cwd, args, execImpl = execFileSync) {
  try {
    const out = execImpl('git', ['-C', cwd, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      timeout: 60_000,
    });
    return { ok: true, out: String(out || '').trim() };
  } catch (err) {
    return { ok: false, out: String(err?.stdout || err?.stderr || err?.message || '').trim() };
  }
}

/** Inspect git state for a linked folder (read-only). */
export function inspectGitSource(appDir, execImpl = execFileSync) {
  const inRepo = gitRun(appDir, ['rev-parse', '--is-inside-work-tree'], execImpl);
  if (!inRepo.ok || inRepo.out !== 'true') {
    return { isRepo: false, hasOrigin: false, remoteBranch: null, head: null, dirty: false, pinMode: 'folder' };
  }
  const head = gitRun(appDir, ['rev-parse', '--short', 'HEAD'], execImpl).out || null;
  const fullHead = gitRun(appDir, ['rev-parse', 'HEAD'], execImpl).out || null;
  const originUrl = gitRun(appDir, ['remote', 'get-url', 'origin'], execImpl);
  const hasOrigin = originUrl.ok && Boolean(originUrl.out);
  const dirtyText = gitRun(appDir, ['status', '--porcelain', '--untracked-files=no'], execImpl).out;
  const dirty = Boolean(dirtyText);
  let remoteBranch = null;
  if (hasOrigin) {
    const sym = gitRun(appDir, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], execImpl);
    if (sym.ok && sym.out.startsWith('origin/')) {
      remoteBranch = sym.out.slice('origin/'.length);
    } else if (gitRun(appDir, ['rev-parse', '--verify', 'origin/main'], execImpl).ok) {
      remoteBranch = 'main';
    } else if (gitRun(appDir, ['rev-parse', '--verify', 'origin/master'], execImpl).ok) {
      remoteBranch = 'master';
    } else {
      remoteBranch = 'main';
    }
  }
  return {
    isRepo: true,
    hasOrigin,
    remoteBranch,
    head,
    fullHead,
    dirty,
    pinMode: hasOrigin ? `origin/${remoteBranch}` : 'local-HEAD',
  };
}

/** Pin source for deploy: origin/main when a remote exists, else local HEAD. */
export function pinSource(appDir, { allowDirty = false, execImpl = execFileSync } = {}) {
  const info = inspectGitSource(appDir, execImpl);
  if (!info.isRepo) {
    return { ...info, target: 'folder', changed: false };
  }
  if (!info.hasOrigin) {
    return { ...info, target: info.fullHead, shortTarget: info.head, changed: false };
  }
  if (info.dirty && !allowDirty) {
    throw new Error(
      `refused: ${appDir} has uncommitted tracked changes; commit/stash them or pass --allow-dirty`,
    );
  }
  const branch = info.remoteBranch || 'main';
  const fetched = gitRun(appDir, ['fetch', '--quiet', 'origin', branch], execImpl);
  if (!fetched.ok) {
    throw new Error(`git fetch origin ${branch} failed in ${appDir}: ${fetched.out}`);
  }
  const targetRes = gitRun(appDir, ['rev-parse', `origin/${branch}`], execImpl);
  if (!targetRes.ok || !targetRes.out) {
    throw new Error(`cannot resolve origin/${branch} in ${appDir}`);
  }
  const target = targetRes.out;
  const changed = target !== info.fullHead;
  if (changed) {
    const co = gitRun(appDir, ['-c', 'advice.detachedHead=false', 'checkout', '--quiet', '--detach', target], execImpl);
    if (!co.ok) {
      throw new Error(`git checkout --detach ${target} failed in ${appDir}: ${co.out}`);
    }
  }
  const shortTarget = gitRun(appDir, ['rev-parse', '--short', 'HEAD'], execImpl).out || target.slice(0, 7);
  return { ...info, target, shortTarget, changed };
}

export async function probeHttp(port, healthPath = '/', fetchImpl = globalThis.fetch) {
  const path = healthPath.startsWith('/') ? healthPath : `/${healthPath}`;
  const url = loopbackUrl(port, path);
  try {
    const res = await fetchImpl(url, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(4000) });
    return { up: res.status >= 200 && res.status < 400, status: res.status, url };
  } catch {
    return { up: false, status: 0, url };
  }
}

async function waitForHealth(port, healthPath, timeoutSec, fetchImpl) {
  const deadline = Date.now() + timeoutSec * 1000;
  let last = { up: false, status: 0, url: loopbackUrl(port, healthPath) };
  while (Date.now() < deadline) {
    last = await probeHttp(port, healthPath, fetchImpl);
    if (last.up) return last;
    await new Promise((r) => setTimeout(r, 1000));
  }
  return last;
}

function launchdStatus(label, execImpl = execFileSync) {
  if (process.platform !== 'darwin') return 'unsupported-os';
  const uid = process.getuid ? process.getuid() : '';
  try {
    execImpl('launchctl', ['print', `gui/${uid}/${label}`], { stdio: 'ignore', timeout: 5000 });
    return 'loaded';
  } catch {
    return 'stopped';
  }
}

function bootLaunchdPlist(label, plistPath, execImpl = execFileSync) {
  if (process.platform !== 'darwin') {
    throw new Error('launchd supervision requires macOS (darwin)');
  }
  const uid = process.getuid();
  try {
    execImpl('launchctl', ['bootout', `gui/${uid}/${label}`], { stdio: 'ignore', timeout: 10_000 });
  } catch {
    // Not loaded yet.
  }
  let booted = false;
  for (let i = 0; i < 10; i++) {
    try {
      execImpl('launchctl', ['bootstrap', `gui/${uid}`, plistPath], { stdio: 'pipe', timeout: 10_000 });
      booted = true;
      break;
    } catch {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
    }
  }
  if (!booted) {
    execImpl('launchctl', ['bootstrap', `gui/${uid}`, plistPath], { stdio: 'pipe', timeout: 10_000 });
  }
}

function parseFlags(args) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--if-new' || a === '--watch' || a === '--allow-dirty' || a === '--dry-run') {
      flags[a.slice(2)] = true;
    } else if (a === '--port' || a === '--build' || a === '--start' || a === '--health' || a === '--lines' || a === '--dir' || a === '--timeout') {
      flags[a.slice(2)] = args[++i];
    } else {
      positional.push(a);
    }
  }
  return { flags, positional };
}

/** Record autodeploy metadata into $SPEKIN_DATA/links/<id>.json and ports.json atomically. */
export function persistPortAllocation(linkEntry, port, meta, portsFile) {
  const nextLink = {
    ...linkEntry.data,
    autodeploy: {
      ...(linkEntry.data.autodeploy || {}),
      port,
      ...meta,
      updatedAt: new Date().toISOString(),
    },
  };
  writeJsonAtomic(linkEntry.file, nextLink, 0o644);
  const ledger = loadPortLedger(portsFile);
  ledger[linkEntry.id] = port;
  writeJsonAtomic(portsFile, ledger, 0o644);
  return nextLink;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

/** Built-in loopback-only static file server for built/static apps without a preview script. */
export function startStaticServer(rootDir, port) {
  const absRoot = resolve(rootDir);
  const server = createServer((req, res) => {
    const rawPath = decodeURIComponent((req.url || '/').split('?')[0]);
    const safeRel = rawPath.replace(/^\/+/, '');
    let target = resolve(absRoot, safeRel || 'index.html');
    if (!target.startsWith(absRoot)) {
      res.statusCode = 403;
      return res.end('Forbidden');
    }
    if (!existsSync(target) || statSync(target).isDirectory()) {
      const idx = join(target, 'index.html');
      target = existsSync(idx) ? idx : join(absRoot, 'index.html');
    }
    if (!existsSync(target)) {
      res.statusCode = 404;
      return res.end('Not found');
    }
    res.setHeader('Content-Type', MIME_TYPES[extname(target).toLowerCase()] || 'application/octet-stream');
    res.end(readFileSync(target));
  });
  server.listen(Number(port), LOOPBACK, () => {
    console.log(`[deploy-app:_serve] serving ${absRoot} on ${loopbackUrl(port, '/')}`);
  });
  return server;
}

export async function runDeployApp(argv, deps = {}) {
  const {
    env = process.env,
    home = homedir(),
    fetchImpl = globalThis.fetch,
    execImpl = execFileSync,
  } = deps;
  const paths = deployPaths(env, home);
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') {
    return { exitCode: cmd ? 0 : 2, stdout: USAGE, stderr: '' };
  }

  const { flags, positional } = parseFlags(rest);

  if (cmd === '_serve') {
    if (!flags.dir || !flags.port) {
      return { exitCode: 2, stdout: '', stderr: 'usage: deploy-app.mjs _serve --dir <path> --port <N>' };
    }
    startStaticServer(flags.dir, Number(flags.port));
    return { exitCode: 0, stdout: '', stderr: '', keepAlive: true };
  }

  try {
    if (cmd === 'list') {
      const links = loadAllLinks(paths.linksDir);
      const ledger = loadPortLedger(paths.portsFile);
      const rows = [];
      for (const entry of links) {
        const port = entry.data?.autodeploy?.port ?? ledger[entry.id] ?? extractLoopbackPort(entry.data?.hosting?.url) ?? null;
        const label = appLabel(entry.id);
        const service = launchdStatus(label, execImpl);
        const health = port ? await probeHttp(port, entry.data?.autodeploy?.healthPath || '/', fetchImpl) : { up: false, status: 0 };
        rows.push({
          id: entry.id,
          name: entry.data.name || entry.id,
          path: entry.data.path || '',
          present: Boolean(entry.data.path && existsSync(entry.data.path)),
          port,
          service,
          http: health.status,
          up: health.up,
        });
      }
      return { exitCode: 0, stdout: JSON.stringify(rows, null, 2), stderr: '' };
    }

    if (cmd === 'status' || cmd === 'plan') {
      const id = positional[0];
      if (!id) return { exitCode: 2, stdout: '', stderr: `usage: deploy-app.mjs ${cmd} <id>` };
      const allLinks = loadAllLinks(paths.linksDir);
      const ledger = loadPortLedger(paths.portsFile);
      const entry = loadLink(paths.linksDir, id);
      const appDir = entry.data.path;
      const present = Boolean(appDir && existsSync(appDir));
      const git = present ? inspectGitSource(appDir, execImpl) : null;
      const requestedPort = flags.port !== undefined ? Number(flags.port) : null;
      const portAlloc = allocatePort(entry.id, { requestedPort, allLinks, ledger });
      const detected = present
        ? detectAppCommands(appDir, portAlloc.port, {
            buildCmd: flags.build ?? entry.data?.autodeploy?.buildCmd,
            startCmd: flags.start ?? entry.data?.autodeploy?.startCmd,
            healthPath: flags.health ?? entry.data?.autodeploy?.healthPath ?? '/',
          })
        : null;
      const label = appLabel(entry.id);
      const logPath = appLogPath(entry.id, paths);
      const plistPath = join(paths.launchAgentsDir, `${label}.plist`);
      const health = await probeHttp(portAlloc.port, detected?.healthPath || '/', fetchImpl);
      const recentLogs = existsSync(logPath)
        ? readFileSync(logPath, 'utf8').trim().split('\n').slice(-5)
        : [];
      const report = {
        id: entry.id,
        name: entry.data.name || entry.id,
        linkFile: entry.file,
        path: appDir,
        present,
        git,
        port: portAlloc.port,
        portSource: portAlloc.source,
        url: loopbackUrl(portAlloc.port),
        label,
        plistPath,
        logPath,
        service: launchdStatus(label, execImpl),
        health,
        commands: detected,
        ...(cmd === 'status' ? { recentLogs } : {}),
      };
      return { exitCode: 0, stdout: JSON.stringify(report, null, 2), stderr: '' };
    }

    if (cmd === 'logs') {
      const id = positional[0];
      if (!id) return { exitCode: 2, stdout: '', stderr: 'usage: deploy-app.mjs logs <id> [--lines N]' };
      const logPath = appLogPath(id, paths);
      if (!existsSync(logPath)) {
        return { exitCode: 0, stdout: `(no deploy log yet at ${logPath})`, stderr: '' };
      }
      const n = Math.max(1, Number(flags.lines || 40));
      const lines = readFileSync(logPath, 'utf8').split('\n');
      return { exitCode: 0, stdout: lines.slice(-n).join('\n').trimEnd(), stderr: '' };
    }

    if (cmd === 'stop') {
      const id = positional[0];
      if (!id) return { exitCode: 2, stdout: '', stderr: 'usage: deploy-app.mjs stop <id>' };
      const clean = sanitizeId(id);
      const uid = process.getuid ? process.getuid() : '';
      for (const lbl of [appLabel(clean), watchLabel(clean)]) {
        if (process.platform === 'darwin') {
          try {
            execImpl('launchctl', ['bootout', `gui/${uid}/${lbl}`], { stdio: 'ignore', timeout: 10_000 });
          } catch {
            // Already stopped.
          }
        }
        const p = join(paths.launchAgentsDir, `${lbl}.plist`);
        if (existsSync(p)) unlinkSync(p);
      }
      return { exitCode: 0, stdout: `[deploy-app] stopped ${clean} (${appLabel(clean)})`, stderr: '' };
    }

    if (cmd === 'deploy') {
      const id = positional[0];
      if (!id) return { exitCode: 2, stdout: '', stderr: 'usage: deploy-app.mjs deploy <id> [options]' };
      if (flags['dry-run']) {
        return runDeployApp(['plan', id, ...rest.filter((x) => x !== '--dry-run')], deps);
      }
      const allLinks = loadAllLinks(paths.linksDir);
      const ledger = loadPortLedger(paths.portsFile);
      const entry = loadLink(paths.linksDir, id);
      const appDir = entry.data.path;
      if (!appDir || !existsSync(appDir)) {
        throw new Error(`linked folder does not exist on disk: ${appDir}`);
      }
      const requestedPort = flags.port !== undefined ? Number(flags.port) : null;
      const { port } = allocatePort(entry.id, { requestedPort, allLinks, ledger });
      const healthPath = flags.health ?? entry.data?.autodeploy?.healthPath ?? '/';

      // Pin source (origin/main when remote exists, else local HEAD).
      const pinned = pinSource(appDir, { allowDirty: Boolean(flags['allow-dirty']), execImpl });
      const prevCommit = entry.data?.autodeploy?.lastCommit || null;

      if (flags['if-new'] && !pinned.changed && prevCommit === pinned.target) {
        const probe = await probeHttp(port, healthPath, fetchImpl);
        if (probe.up) {
          return {
            exitCode: 0,
            stdout: `[deploy-app] ${entry.id} unchanged at ${pinned.shortTarget || pinned.target} and healthy on :${port}`,
            stderr: '',
          };
        }
      }

      const detected = detectAppCommands(appDir, port, {
        buildCmd: flags.build ?? entry.data?.autodeploy?.buildCmd,
        startCmd: flags.start ?? entry.data?.autodeploy?.startCmd,
        healthPath,
      });
      if (!detected.startCmd) {
        throw new Error(`cannot auto-detect start command for ${entry.id} (${detected.kind}); pass --start "<cmd>"`);
      }

      // Install deps when needed & run build.
      const runEnv = { ...env, PORT: String(port), HOST: LOOPBACK };
      if (detected.kind === 'node' && detected.hasLockfile && !existsSync(join(appDir, 'node_modules'))) {
        execImpl('npm', ['ci', '--no-audit', '--no-fund'], { cwd: appDir, env: runEnv, stdio: 'pipe', timeout: 300_000 });
      }
      if (detected.buildCmd) {
        execImpl('/bin/bash', ['-lc', detected.buildCmd], { cwd: appDir, env: runEnv, stdio: 'pipe', timeout: 300_000 });
      }

      // Persist port & deploy metadata into $SPEKIN_DATA/links/<id>.json + ports.json.
      persistPortAllocation(
        entry,
        port,
        {
          buildCmd: detected.buildCmd,
          startCmd: detected.startCmd,
          healthPath,
          lastCommit: pinned.target,
          pinMode: pinned.pinMode,
        },
        paths.portsFile,
      );

      // Write launchd plist(s) and restart service.
      mkdirSync(paths.deploysDir, { recursive: true });
      mkdirSync(paths.launchAgentsDir, { recursive: true });
      const logPath = appLogPath(entry.id, paths);
      const label = appLabel(entry.id);
      const plistPath = join(paths.launchAgentsDir, `${label}.plist`);
      const plistXml = renderAppPlist({
        id: entry.id,
        appDir,
        port,
        startCmd: detected.startCmd,
        logPath,
        pathEnv: env.PATH,
      });
      writeFileSync(plistPath, plistXml, { mode: 0o644 });
      bootLaunchdPlist(label, plistPath, execImpl);

      if (flags.watch) {
        const wLabel = watchLabel(entry.id);
        const wPlistPath = join(paths.launchAgentsDir, `${wLabel}.plist`);
        writeFileSync(
          wPlistPath,
          renderWatchPlist({ id: entry.id, logPath, pathEnv: env.PATH, dataDir: paths.dataDir }),
          { mode: 0o644 },
        );
        bootLaunchdPlist(wLabel, wPlistPath, execImpl);
      }

      const timeoutSec = Math.max(5, Number(flags.timeout || 60));
      const health = await waitForHealth(port, healthPath, timeoutSec, fetchImpl);
      const stamp = new Date().toISOString();
      const record = `${stamp} deploy id=${entry.id} ref=${pinned.shortTarget || pinned.target} port=${port} http=${health.status}\n`;
      appendFileSync(logPath, record);

      const summary = `[deploy-app] ${entry.id} at ${pinned.shortTarget || pinned.target} -> ${loopbackUrl(port, healthPath)} (HTTP ${health.status}, log: ${logPath})`;
      return { exitCode: health.up ? 0 : 1, stdout: summary, stderr: '' };
    }

    return { exitCode: 2, stdout: '', stderr: `deploy-app: unknown command ${JSON.stringify(cmd)}\n\n${USAGE}` };
  } catch (err) {
    return { exitCode: 1, stdout: '', stderr: `deploy-app: ${err.message}` };
  }
}

if (process.argv[1] && resolve(process.argv[1]) === THIS_FILE) {
  const res = await runDeployApp(process.argv.slice(2));
  if (res.stdout) console.log(res.stdout);
  if (res.stderr) console.error(res.stderr);
  if (!res.keepAlive) process.exit(res.exitCode);
}
