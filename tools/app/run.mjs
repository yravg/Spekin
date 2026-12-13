#!/usr/bin/env node
// `npm run app`: Spekin in live mode on its own engine. Starts two services on loopback and stops
// both on Ctrl+C, SIGTERM or when one of them dies:
//   1. the Rust server (cargo run -p spekin-server), which serves /api over its stores;
//   2. the web app in api mode, which reaches the server through the vite proxy (/api).
// There is no external daemon and no cloud shim: everything below is Spekin's own code.
// Ports: SPK_API_PORT 8787, SPK_WEB_PORT 5173. Data: SPEKIN_DATA (~/.spekin).
// Other devices: the app answers a tailnet request only with the token of this install
// ($SPEKIN_DATA/tailnet-token); `npm run app -- --new-tailnet-token` replaces it.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { connect } from 'node:net';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { LOOPBACK, appConfig, serverEnv, webEnv } from './lib.mjs';
import { tailnetLines, tailnetToken, tailscaleStatus } from './tailnet.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');
const say = (s) => console.log('[app] ' + s);

// Every child leads its own process group, so one signal reaches its whole tree (npm, vite, cargo)
// and nothing is left behind.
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
    // Last started, first stopped: the web app, then the server.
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

async function main() {
  const cfg = appConfig(process.env, homedir(), root);
  // Before the port check, so the lock also works on an app that is already running.
  const renew = process.argv.includes('--new-tailnet-token');
  const tailnet = tailnetToken(cfg.dataRoot, { renew });
  if (renew) say('new tailnet token made: earlier tailnet links and cookies no longer work');
  const tailnetSays = () => tailnetLines(tailscaleStatus(process.env), cfg.webPort, tailnet.token);
  // A service already on a port would answer the health check in place of ours.
  const ports = [['SPK_API_PORT', cfg.apiPort], ['SPK_WEB_PORT', cfg.webPort]];
  for (const [variable, port] of ports) {
    if (await inUse(port)) {
      // The app may be the one already running; it reads the token file, so this link is its link now.
      if (renew) console.log(tailnetSays().join('\n'));
      throw new Error('port ' + port + ' is already in use; stop what is on it or set ' + variable);
    }
  }
  // --prod (the live address, audit F-05): a release server and a built web bundle served by vite preview, so the
  // page is exactly the checked-out commit and nothing changes until the next deploy (tools/app/deploy-live.sh).
  const prod = process.argv.includes('--prod');
  const release = prod ? ['--release'] : [];
  say('building the Rust server' + (prod ? ' (release)' : ''));
  await step('server build', 'cargo', ['build', ...release, '-p', 'spekin-server']);
  // vite itself, not `npm run dev`: npm reports a stop on purpose as a failed script.
  const vite = join(dirname(createRequire(join(root, 'apps/web/package.json')).resolve('vite/package.json')), 'bin', 'vite.js');
  const web = { cwd: join(root, 'apps/web'), env: webEnv(process.env, cfg) };
  if (prod) {
    say('building the web app');
    await step('web build', process.execPath, [vite, 'build'], web);
  }

  const url = (port) => 'http://' + LOOPBACK + ':' + port;
  await service('api', 'cargo', ['run', ...release, '-p', 'spekin-server'], url(cfg.apiPort) + '/api/health', { env: serverEnv(process.env, cfg) });
  // Ready means the app answers and its proxy reaches the server.
  await service('web', process.execPath, prod ? [vite, 'preview'] : [vite], url(cfg.webPort) + '/', web);

  console.log(
    [
      '',
      'Spekin is running in live mode' + (prod ? ' (built, pinned to this checkout)' : '') + '. Ctrl+C stops it.',
      '  App     ' + url(cfg.webPort),
      '  API     ' + url(cfg.apiPort) + '   (Rust server, projects in ' + join(cfg.dataRoot, 'projects') + ')',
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
