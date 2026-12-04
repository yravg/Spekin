#!/usr/bin/env node
// `npm run app`: Spekin in live mode (card OD-A1, ADR 0009). Starts three services on loopback and
// stops all of them on Ctrl+C, SIGTERM or when one of them dies:
//   1. OpenDesign's daemon (vendor/open-design), installed and built on the first run and again when
//      the submodule commit or the Node ABI changes;
//   2. the Rust server (cargo run -p spekin-server);
//   3. the web app in api mode, which reaches both through the vite proxy (/od and /api);
//   and, unless SPEKIN_CLOUD=off, Spekin cloud (cargo run -p spekin-cloud, card OD-C8), which the
//   daemon reaches through the spekin-vela shim set as VELA_BIN. SPEKIN_CLOUD_PORT 8791.
// Ports: SPEKIN_OD_PORT 8790, SPK_API_PORT 8787, SPK_WEB_PORT 5173. Data: SPEKIN_DATA (~/.spekin).
// SPEKIN_ENGINE_ROUTES=daemon|rust (card OD-B5): who answers the engine reads ported to Rust.
// SPEKIN_ENGINE_RUNS=daemon|rust (card OD-B9): who starts a run; rust takes a plain project's first turn.
// Other devices (card OD-A11): the app answers a tailnet request only with the token of this install
// ($SPEKIN_DATA/tailnet-token); `npm run app -- --new-tailnet-token` replaces it.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { LOOPBACK, appConfig, cloudEnv, daemonEnv, needsBuild, serverEnv, webEnv, withTelemetryOff } from './lib.mjs';
import { tailnetLines, tailnetToken, tailscaleStatus } from './tailnet.mjs';

const PNPM = 'pnpm@10.33.2'; // OpenDesign's pinned package manager; Spekin itself stays on npm.
const root = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');
const say = (s) => console.log('[app] ' + s);

// Every child leads its own process group, so one signal reaches its whole tree (npm, vite, cargo,
// the daemon's agent processes) and nothing is left behind.
const groups = new Map(); // pid -> name
let stopping = null;

function start(name, cmd, args, { cwd = root, env = process.env, prefix = false } = {}) {
  const child = spawn(cmd, args, { cwd, env, detached: true, stdio: ['ignore', prefix ? 'pipe' : 'inherit', prefix ? 'pipe' : 'inherit'] });
  if (child.pid) groups.set(child.pid, name);
  if (prefix) {
    for (const stream of [child.stdout, child.stderr]) createInterface({ input: stream }).on('line', (line) => console.log('[' + name + '] ' + line));
  }
  child.done = new Promise((resolve) => {
    child.on('error', (error) => resolve({ error }));
    child.on('exit', (code, signal) => resolve({ code, signal }));
  });
  return child;
}

const how = (r) => (r.error ? r.error.message : r.signal ? 'signal ' + r.signal : 'exit ' + r.code);

/** A step that must finish: build or install. */
async function step(name, cmd, args, opts) {
  const result = await start(name, cmd, args, opts).done;
  if (stopping) await stopping;
  if (result.code !== 0) throw new Error(name + ' failed (' + how(result) + '): ' + cmd + ' ' + args.join(' '));
}

const alive = (pid) => {
  try {
    process.kill(-pid, 0);
    return true;
  } catch (error) {
    return error.code !== 'ESRCH';
  }
};
const signalGroup = (pid, signal) => {
  try {
    process.kill(-pid, signal);
  } catch {
    // the group has already gone
  }
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function stopGroup(pid, name) {
  signalGroup(pid, 'SIGTERM');
  for (let i = 0; i < 80 && alive(pid); i++) await sleep(100);
  if (alive(pid)) {
    say(name + ' did not stop in 8 s; killing it');
    signalGroup(pid, 'SIGKILL');
    for (let i = 0; i < 20 && alive(pid); i++) await sleep(100);
  }
}

function stop(code) {
  stopping ??= (async () => {
    say('stopping');
    // Last started, first stopped: the web app, then the server, then the engine.
    for (const [pid, name] of [...groups].reverse()) await stopGroup(pid, name);
    say('stopped');
    process.exit(code);
  })();
  return stopping;
}

let firstSignal = 0;
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    // npm forwards the terminal's Ctrl+C too, so one key press can arrive twice; only a later
    // second signal means "now".
    if (firstSignal && Date.now() - firstSignal > 1000) {
      for (const pid of groups.keys()) signalGroup(pid, 'SIGKILL');
      process.exit(130);
    }
    firstSignal ||= Date.now();
    void stop(0);
  });
}
// A crash in this script must not leave services running.
process.on('exit', () => {
  for (const pid of groups.keys()) if (alive(pid)) signalGroup(pid, 'SIGKILL');
});

const inUse = (port) =>
  new Promise((resolve) => {
    const socket = connect({ port, host: LOOPBACK });
    socket.once('connect', () => (socket.destroy(), resolve(true)));
    socket.once('error', () => resolve(false));
  });

/** A service that stays up: start it, wait until `url` answers 200, then stop everything if it dies. */
async function service(name, cmd, args, url, opts, seconds = 120) {
  const child = start(name, cmd, args, { ...opts, prefix: true });
  let ended = null;
  void child.done.then((r) => (ended = r));
  const until = Date.now() + seconds * 1000;
  for (;;) {
    if (stopping) await stopping;
    if (ended) throw new Error(name + ' stopped before it was ready (' + how(ended) + ')');
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (res.ok) break;
    } catch {
      // not listening yet
    }
    if (Date.now() > until) throw new Error(name + ' did not answer 200 on ' + url + ' in ' + seconds + ' s');
    await sleep(250);
  }
  void child.done.then((r) => {
    if (stopping) return;
    say(name + ' stopped (' + how(r) + ')');
    void stop(1);
  });
  say(name + ' is ready');
}

async function engine(cfg) {
  if (!existsSync(join(cfg.odDir, 'package.json'))) {
    say('fetching the vendor/open-design submodule');
    await step('submodule', 'git', ['submodule', 'update', '--init', '--depth', '1', 'vendor/open-design']);
  }
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const pinned = git('rev-parse', ':vendor/open-design');
  const checkedOut = git('-C', cfg.odDir, 'rev-parse', 'HEAD');
  if (checkedOut !== pinned) {
    say('warning: vendor/open-design is at ' + checkedOut.slice(0, 12) + ', this branch pins ' + pinned.slice(0, 12) + '; to match: git submodule update --depth 1 vendor/open-design');
  }
  const daemon = join(cfg.odDir, 'apps', 'daemon');
  const stampFile = join(daemon, 'dist', 'spekin-build.json');
  const now = { commit: checkedOut, abi: process.versions.modules };
  let stamp = null;
  try {
    stamp = JSON.parse(readFileSync(stampFile, 'utf8'));
  } catch {
    // never built
  }
  // OD-C1..C7: OpenDesign's web screens (apps/web/vite-od.ts) need the web app's dependencies too.
  const web = join(cfg.odDir, 'apps', 'web');
  const built = existsSync(join(daemon, 'dist', 'cli.js')) && existsSync(join(daemon, 'node_modules')) && existsSync(join(web, 'node_modules', 'react'));
  if (needsBuild(stamp, now, built)) {
    say('installing and building the OpenDesign daemon at ' + now.commit.slice(0, 12) + ' (first run, or the engine changed)');
    // npm's own npm_* variables would steer pnpm to npm; the target list limits OpenDesign's
    // postinstall build to the daemon and the workspace packages it needs.
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('npm_')));
    await step('engine build', 'npx', ['-y', PNPM, 'install', '--frozen-lockfile', '--filter', '@open-design/daemon...', '--filter', '@open-design/web...'], {
      cwd: cfg.odDir,
      env: { ...env, OPEN_DESIGN_POSTINSTALL_TARGETS: '["apps/daemon"]' },
    });
    if (!existsSync(join(daemon, 'dist', 'cli.js'))) throw new Error('the daemon build produced no apps/daemon/dist/cli.js');
    // The workspace packages OpenDesign's web screens import (contracts, host, components, ...) export from dist/.
    await step('screens build', 'npx', ['-y', PNPM, '--filter', '@open-design/web^...', '--if-present', 'run', 'build'], { cwd: cfg.odDir, env });
    writeFileSync(stampFile, JSON.stringify(now) + '\n');
  }

  mkdirSync(cfg.odDataDir, { recursive: true });
  const configFile = join(cfg.odDataDir, 'app-config.json');
  let saved = null;
  let readable = true;
  if (existsSync(configFile)) {
    try {
      saved = JSON.parse(readFileSync(configFile, 'utf8'));
    } catch {
      readable = false;
      say('warning: ' + configFile + ' is not valid JSON; left as it is');
    }
  }
  const next = readable ? withTelemetryOff(saved) : null;
  if (next) writeFileSync(configFile, JSON.stringify(next, null, 2) + '\n');
}

async function main() {
  const cfg = appConfig(process.env, homedir(), root);
  // Before the port check, so the lock also works on an app that is already running.
  const renew = process.argv.includes('--new-tailnet-token');
  const tailnet = tailnetToken(cfg.data, { renew });
  if (renew) say('new tailnet token made: earlier tailnet links and cookies no longer work');
  const tailnetSays = () => tailnetLines(tailscaleStatus(process.env), cfg.webPort, tailnet.token);
  // A service already on a port would answer the health check in place of ours.
  const ports = [['SPEKIN_OD_PORT', cfg.odPort], ['SPK_API_PORT', cfg.apiPort], ['SPK_WEB_PORT', cfg.webPort]];
  if (cfg.cloud) ports.push(['SPEKIN_CLOUD_PORT', cfg.cloudPort]);
  for (const [variable, port] of ports) {
    if (await inUse(port)) {
      // The app may be the one already running; it reads the token file, so this link is its link now.
      if (renew) console.log(tailnetSays().join('\n'));
      throw new Error('port ' + port + ' is already in use; stop what is on it or set ' + variable);
    }
  }
  await engine(cfg);
  say(cfg.cloud ? 'building the Rust server, Spekin cloud and the spekin-vela shim' : 'building the Rust server (Spekin cloud is off)');
  await step('server build', 'cargo', ['build', '-p', 'spekin-server', ...(cfg.cloud ? ['-p', 'spekin-cloud', '-p', 'spekin-vela'] : [])]);

  const url = (port) => 'http://' + LOOPBACK + ':' + port;
  if (cfg.cloud) await service('cloud', 'cargo', ['run', '-p', 'spekin-cloud'], url(cfg.cloudPort) + '/api/health', { env: cloudEnv(process.env, cfg) });
  // OD-B8: taken before the engine starts, so a run that ended earlier is one it reads from disk.
  const odStartedAt = Date.now();
  await service('od', process.execPath, ['apps/daemon/dist/cli.js', '--no-open', '--port', String(cfg.odPort), '--host', LOOPBACK], url(cfg.odPort) + '/api/health', {
    cwd: cfg.odDir,
    env: daemonEnv(process.env, cfg),
  });
  await service('api', 'cargo', ['run', '-p', 'spekin-server'], url(cfg.apiPort) + '/api/health', { env: serverEnv(process.env, cfg, odStartedAt) });
  // Ready means the app answers and its proxy reaches the engine.
  // vite itself, not `npm run dev`: npm reports a stop on purpose as a failed script.
  const vite = join(dirname(createRequire(join(root, 'apps/web/package.json')).resolve('vite/package.json')), 'bin', 'vite.js');
  await service('web', process.execPath, [vite], url(cfg.webPort) + '/od/api/health', { cwd: join(root, 'apps/web'), env: webEnv(process.env, cfg) });

  console.log(
    [
      '',
      'Spekin is running in live mode. Ctrl+C stops it.',
      '  App     ' + url(cfg.webPort),
      '  API     ' + url(cfg.apiPort) + '   (Rust server, projects in ' + join(cfg.data, 'projects') + ')',
      '  Engine  ' + url(cfg.odPort) + '   (OpenDesign daemon, data in ' + cfg.odDataDir + ')',
      '  Routes  ' + (cfg.engineRoutes === 'rust' ? 'rust: the Rust server answers the ported engine reads (SPEKIN_ENGINE_ROUTES=daemon to go back)' : 'daemon: OpenDesign answers every engine call (SPEKIN_ENGINE_ROUTES=rust to try Rust)'),
      '  Runs    ' + (cfg.engineRuns === 'rust' ? 'rust: the Rust server starts a plain project\'s first turn, the daemon the rest (SPEKIN_ENGINE_RUNS=daemon to go back)' : 'daemon: OpenDesign starts every run'),
      cfg.cloud ? '  Cloud   ' + url(cfg.cloudPort) + '   (Spekin cloud, data in ' + cfg.cloudDataDir + ')' : '  Cloud   off (SPEKIN_CLOUD=off)',
      ...tailnetSays(),
      '',
    ].join('\n'),
  );
}

main().catch((error) => {
  if (stopping) return;
  console.error('[app] ' + error.message);
  void stop(1);
});
