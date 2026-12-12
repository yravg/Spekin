#!/usr/bin/env node
// The clean environment agent detection is recorded and replayed in (card OD-B1): an empty home, a
// minimal PATH, fake agent CLIs that only answer the version and sign-in probes, and one override each
// from the environment (*_BIN) and from Settings (app-config.json). The daemon is recorded in it and
// the Rust server is checked in it, so both see the same computer.
//
//   node tools/parity/fixture.mjs run -- <command...>   run a command in it (record: npm run app, record.mjs)
//   node tools/parity/fixture.mjs gate                  build and start the Rust server in it, run gate:od, stop
//   node tools/parity/fixture.mjs record <computer>     record the daemon's agents answers on one of
//                                                       the model-list computers (computers.mjs, OD-B6)
//
// SPK_PARITY_ROOT (default <tmp>/spk-parity) is where `run` keeps it. POSIX only (the fakes are sh scripts).
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COMPUTERS, COMPUTER_CONFIG, computerFiles } from './computers.mjs';

/** OD-B8: the group replayed on its own data folder (runs-data.mjs), not on a made-up computer. */
const RUNS = 'runs';

const echo = (line) => "echo '" + line + "'; exit 0";
/** A fake CLI: each key is the exact argument list it answers. Anything else exits 64, so a probe that
 * goes further than recorded fails here as it would for an unknown command. */
const cli = (answers) =>
  '#!/bin/sh\n# Fake agent CLI for the parity gate (tools/parity/fixture.mjs).\ncase "$*" in\n' +
  Object.entries(answers).map(([args, body]) => "  '" + args + "') " + body + ' ;;\n').join('') +
  '  *) exit 64 ;;\nesac\n';
const version = (line) => cli({ '--version': echo(line) });

const DSH_PROBE = JSON.stringify({ v: 1, type: 'probe', runtime: 'open-design', protocol_version: 1, plugin_version: '0.4.0', capabilities: { session_resume: true, session_cancel: true, structured_events: true } });

// path under the fixture home -> [content, mode]
const FILES = {
  // found through the fallback name; signed in; its model list comes from a routes file
  'bin/openclaude': [cli({ '--version': echo('2.1.0 (Claude Code)'), 'auth status': echo('{"loggedIn": true}') })],
  '.config/mms/model-routes.json': [JSON.stringify({ routes: { 'fixture-route-model': {} } }), 0o644],
  // signed out
  'bin/codex': [cli({ '--version': echo('codex-cli 0.99.0'), 'login status': "echo 'Not logged in' >&2; exit 1" })],
  // sign-in state cannot be read
  'bin/cursor-agent': [cli({ '--version': echo('2026.11.01-fixture'), status: "echo 'status service did not answer' >&2; exit 2" })],
  // model list from its own settings file
  'bin/qwen': [version('0.1.2')],
  '.qwen/settings.json': [JSON.stringify({ modelProviders: { openai: [{ id: 'fixture-qwen-model' }] }, model: 'fixture-selected' }), 0o644],
  // compatible profile, untested version
  'bin/dsh': [cli({ '--version': echo('9.9.9'), '--profile open-design --probe': echo(DSH_PROBE) })],
  '.dsh/profiles/open-design/package.json': ['{}', 0o644],
  // not executable
  'bin/deepseek': [version('never runs'), 0o644],
  // shim whose interpreter is gone
  'bin/vibe-acp': ['#!/spk-no-such-interpreter\n'],
  // broken wrapper early on PATH, working CLI later
  'bin/kimi': ['#!/bin/sh\nexit 127\n'],
  'bin2/kimi': [version('kimi 1.0.0')],
  // runs, but gives no version
  'bin/hermes': ['#!/bin/sh\nexit 1\n'],
  'bin/pi': [cli({ '--version': "echo '0.50.0' >&2; exit 0" })],
  // also serves byok-opencode
  'bin/opencode': [version('1.4.0')],
  // only the first line is the version
  'bin/aider': [cli({ '--version': "printf 'aider 0.80.0\\nsecond line\\n'; exit 0" })],
  // CODEBUDDY_BIN-less second name
  'bin/cbc': [version('cbc 2.0.0')],
  // environment override wins over PATH
  'bin/qodercli': [version('qoder-from-path 1.0.0')],
  'override/qoder-from-env': [version('qoder-from-env 2.0.0')],
  // Settings override wins over PATH
  'bin/copilot': [version('copilot-from-path 1.0.0')],
  'override/copilot-from-settings': [version('copilot-from-settings 2.0.0')],
};

const APP_CONFIG = {
  telemetry: { metrics: false, content: false, artifactManifest: false },
  agentCliEnv: {
    copilot: { COPILOT_BIN: '~/override/copilot-from-settings' },
    kiro: { KIRO_BIN: '~/override/missing-kiro' },
  },
};

function put(file, content, mode = 0o755) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
  chmodSync(file, mode);
}

/**
 * Writes the fixture under `root`: the detection computer, or with `computer` one of the model-list
 * computers (computers.mjs, card OD-B6). Running it again gives the same files.
 */
export function createAgentsFixture(root, computer) {
  const files = computer ? computerFiles(computer) : FILES;
  for (const [path, [content, mode]] of Object.entries(files)) put(join(root, 'home', path), content, mode);
  mkdirSync(join(root, 'home'), { recursive: true });
  put(join(root, 'data', 'od', 'app-config.json'), JSON.stringify(computer ? COMPUTER_CONFIG : APP_CONFIG, null, 2) + '\n', 0o644);
  mkdirSync(join(root, 'tools'), { recursive: true });
  return root;
}

const PASSED = /^(SPK_API_PORT|SPK_WEB_PORT|SPEKIN_OD_PORT|SPEKIN_RECORD_PORT|SPEKIN_CLOUD|SPEKIN_CLOUD_PORT|SPEKIN_PARITY_TARGET|CARGO_TARGET_DIR|CI|TERM|LANG)$/;

/** The whole environment of a process in the fixture: nothing else is inherited from `base`. */
export function fixtureEnv(root, base = process.env) {
  const home = join(root, 'home');
  const realHome = base.HOME ?? homedir();
  const cargoHome = base.CARGO_HOME ?? join(realHome, '.cargo');
  return {
    ...Object.fromEntries(Object.entries(base).filter(([key]) => PASSED.test(key))),
    HOME: home,
    // tools: node, npm and npx links, for recording with `npm run app`.
    PATH: [join(home, 'bin'), join(home, 'bin2'), join(root, 'tools'), join(cargoHome, 'bin'), '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':'),
    CARGO_HOME: cargoHome,
    RUSTUP_HOME: base.RUSTUP_HOME ?? join(realHome, '.rustup'),
    SPEKIN_DATA: join(root, 'data'),
    // The engine's own switch: search this home only, no Homebrew or /usr/local.
    OD_AGENT_HOME: home,
    QODER_BIN: join(home, 'override', 'qoder-from-env'),
    // An override that points nowhere is ignored.
    TRAE_CLI_BIN: join(home, 'override', 'missing-trae'),
  };
}

export function linkNodeTools(root) {
  for (const tool of ['node', 'npm', 'npx']) {
    const found = spawnSync('/bin/sh', ['-c', 'command -v ' + tool], { encoding: 'utf8' }).stdout.trim();
    if (!found) continue;
    const link = join(root, 'tools', tool);
    rmSync(link, { force: true });
    symlinkSync(found, link);
  }
}

const freePort = () =>
  new Promise((resolve, reject) => {
    const server = createServer().once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

async function waitFor(url, child, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (child.exitCode !== null) throw new Error('the Rust server stopped with exit code ' + child.exitCode);
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('no answer from ' + url + ' in ' + ms / 1000 + ' s');
}

/** Start the Rust server in one made-up computer, replay that computer's cases, stop it. */
async function gateOn(repo, server, computer) {
  const runs = computer === RUNS;
  const root = createAgentsFixture(mkdtempSync(join(tmpdir(), 'spk-parity-gate-')), runs ? undefined : computer);
  // OD-B8: the made-up run folders and their database, on a server told the engine started long after.
  if (runs) (await import('./runs-data.mjs')).writeRunsData(join(root, 'data'), repo.replace(/\/$/, ''));
  const port = await freePort();
  const env = { ...fixtureEnv(root), SPK_API_PORT: String(port), ...(computer ? { SPEKIN_PARITY_COMPUTER: computer } : {}), ...(runs ? { SPEKIN_OD_STARTED_AT: String(Number.MAX_SAFE_INTEGER) } : {}) };
  const child = spawn(server, [], { cwd: repo, env: { ...env, SPEKIN_BIND: '127.0.0.1:' + port }, stdio: ['ignore', 'ignore', 'inherit'] });
  try {
    await waitFor('http://127.0.0.1:' + port + '/api/health', child, 30_000);
    if (computer) console.log('Made-up computer: ' + computer);
    return spawnSync(process.execPath, [join(repo, 'tools', 'parity', 'gate.mjs')], { cwd: repo, env, stdio: 'inherit' }).status ?? 2;
  } finally {
    child.kill('SIGKILL');
    rmSync(root, { recursive: true, force: true });
  }
}

async function gate(repo) {
  const built = spawnSync('cargo', ['build', '-p', 'spekin-server'], { cwd: repo, stdio: 'inherit' });
  if (built.status !== 0) return built.status ?? 2;
  const meta = spawnSync('cargo', ['metadata', '--format-version=1', '--no-deps'], { cwd: repo, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  const server = join(JSON.parse(meta.stdout).target_directory, 'debug', 'spekin-server');
  // The detection computer first, then the model-list ones; every one runs, the worst result wins.
  let worst = 0;
  for (const computer of [undefined, ...COMPUTERS, RUNS]) worst = Math.max(worst, await gateOn(repo, server, computer));
  return worst;
}

/** One request through the recorder, read to its end. */
async function send(url) {
  const answer = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  await answer.arrayBuffer();
  if (!answer.ok) throw new Error(url + ' answered ' + answer.status);
}


// Only `record` uses this: it re-records answers from an OpenDesign daemon checked out by hand at
// vendor/open-design (ADR 0010 removed it from npm run app). `gate` replays the recorded answers.
function daemonEnv(base, cfg) {
  const env = Object.fromEntries(Object.entries(base).filter(([k]) => !/TELEMETRY/i.test(k)));
  return {
    ...env,
    OD_DATA_DIR: cfg.odDataDir,
    OD_PORT: String(cfg.odPort),
    OD_BIND_HOST: '127.0.0.1',
    OD_WEB_PORT: String(cfg.webPort),
    OPEN_DESIGN_VELA_TELEMETRY: '0',
    OD_NEXT_TASK_OBSERVABILITY_MODE: 'off',
  };
}

/**
 * Record the daemon's answers on one made-up computer into cases/agents-<computer>/: a fresh daemon
 * (so it remembers nothing) behind the parity recorder. Needs the built engine (npm run app).
 */
async function record(repo, computer) {
  if (!COMPUTERS.includes(computer)) throw new Error('record which computer: ' + COMPUTERS.join(', '));
  const root = createAgentsFixture(mkdtempSync(join(tmpdir(), 'spk-parity-record-')), computer);
  const [odPort, proxyPort] = [await freePort(), await freePort()];
  const odDir = join(repo, 'vendor', 'open-design');
  const cfg = { odDataDir: join(root, 'data', 'od'), cloudDataDir: join(root, 'data', 'cloud'), odPort, webPort: await freePort(), cloud: false };
  const out = join(root, 'cases');
  const env = fixtureEnv(root);
  const children = [
    spawn(process.execPath, ['apps/daemon/dist/cli.js', '--no-open', '--port', String(odPort), '--host', '127.0.0.1'], { cwd: odDir, env: daemonEnv(env, cfg), stdio: ['ignore', 'ignore', 'inherit'] }),
  ];
  try {
    await waitFor('http://127.0.0.1:' + odPort + '/api/health', children[0], 60_000);
    children.push(spawn(process.execPath, [join(repo, 'tools', 'parity', 'record.mjs')], { cwd: repo, env: { ...env, SPEKIN_OD_PORT: String(odPort), SPEKIN_RECORD_PORT: String(proxyPort), SPEKIN_RECORD_CASES: out }, stdio: 'inherit' }));
    const proxy = 'http://127.0.0.1:' + proxyPort + '/api/agents';
    // The proxy's health case lands beside the agents ones and is not kept.
    await waitFor('http://127.0.0.1:' + proxyPort + '/api/health', children[1], 30_000);
    await send(proxy);
    // The streamed form is recorded once: it is the same answer, one event per agent.
    if (computer === 'live') await send(proxy + '?stream=1');
    await new Promise((resolve) => setTimeout(resolve, 500));
    const saved = join(repo, 'tools', 'parity', 'cases', 'agents-' + computer);
    rmSync(saved, { recursive: true, force: true });
    cpSync(join(out, 'agents'), saved, { recursive: true });
    console.log('recorded ' + readdirSync(saved).length + ' case(s) into tools/parity/cases/agents-' + computer);
    return 0;
  } finally {
    for (const child of children.reverse()) child.kill('SIGKILL');
    rmSync(root, { recursive: true, force: true });
  }
}

async function main([command, ...rest]) {
  const repo = fileURLToPath(new URL('../..', import.meta.url));
  if (command === 'gate') return gate(repo);
  if (command === 'record') return record(repo, rest[0]);
  const args = rest[0] === '--' ? rest.slice(1) : rest;
  if (command !== 'run' || !args.length) {
    console.error('usage: node tools/parity/fixture.mjs gate | record <computer> | run -- <command...>');
    return 2;
  }
  const root = createAgentsFixture(process.env.SPK_PARITY_ROOT || join(tmpdir(), 'spk-parity'));
  linkNodeTools(root);
  console.error('parity fixture: ' + root);
  const child = spawn(args[0], args.slice(1), { cwd: repo, env: fixtureEnv(root), stdio: 'inherit' });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
  return new Promise((resolve) => child.on('exit', (code) => resolve(code ?? 1)));
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => (process.exitCode = code),
    (error) => {
      console.error('parity fixture cannot run: ' + error.message);
      process.exit(2);
    },
  );
}
