#!/usr/bin/env node
// The clean environment agent detection is recorded and replayed in (card OD-B1): an empty home, a
// minimal PATH, fake agent CLIs that only answer the version and sign-in probes, and one override each
// from the environment (*_BIN) and from Settings (app-config.json). The daemon is recorded in it and
// the Rust server is checked in it, so both see the same computer.
//
//   node tools/parity/fixture.mjs run -- <command...>   run a command in it (record: npm run app, record.mjs)
//   node tools/parity/fixture.mjs gate                  build and start the Rust server in it, run gate:od, stop
//
// SPK_PARITY_ROOT (default <tmp>/spk-parity) is where `run` keeps it. POSIX only (the fakes are sh scripts).
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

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

/** Writes the fixture under `root`. Running it again gives the same files. */
export function createAgentsFixture(root) {
  for (const [path, [content, mode]] of Object.entries(FILES)) put(join(root, 'home', path), content, mode);
  put(join(root, 'data', 'od', 'app-config.json'), JSON.stringify(APP_CONFIG, null, 2) + '\n', 0o644);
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

function linkNodeTools(root) {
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

async function gate(repo) {
  const built = spawnSync('cargo', ['build', '-p', 'spekin-server'], { cwd: repo, stdio: 'inherit' });
  if (built.status !== 0) return built.status ?? 2;
  const meta = spawnSync('cargo', ['metadata', '--format-version=1', '--no-deps'], { cwd: repo, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  const target = JSON.parse(meta.stdout).target_directory;
  const root = createAgentsFixture(mkdtempSync(join(tmpdir(), 'spk-parity-gate-')));
  const port = await freePort();
  const env = { ...fixtureEnv(root), SPK_API_PORT: String(port) };
  const server = spawn(join(target, 'debug', 'spekin-server'), [], { cwd: repo, env: { ...env, SPEKIN_BIND: '127.0.0.1:' + port }, stdio: ['ignore', 'ignore', 'inherit'] });
  try {
    await waitFor('http://127.0.0.1:' + port + '/api/health', server, 30_000);
    return spawnSync(process.execPath, [join(repo, 'tools', 'parity', 'gate.mjs')], { cwd: repo, env, stdio: 'inherit' }).status ?? 2;
  } finally {
    server.kill('SIGKILL');
    rmSync(root, { recursive: true, force: true });
  }
}

async function main([command, ...rest]) {
  const repo = fileURLToPath(new URL('../..', import.meta.url));
  if (command === 'gate') return gate(repo);
  const args = rest[0] === '--' ? rest.slice(1) : rest;
  if (command !== 'run' || !args.length) {
    console.error('usage: node tools/parity/fixture.mjs gate | run -- <command...>');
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
