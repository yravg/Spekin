// The clean environment agent detection is recorded and replayed in (card OD-B1).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { accessSync, constants, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createAgentsFixture, fixtureEnv } from './fixture.mjs';

const root = mkdtempSync(join(tmpdir(), 'spk-fixture-test-'));
after(() => rmSync(root, { recursive: true, force: true }));
createAgentsFixture(root);
const home = join(root, 'home');
const env = fixtureEnv(root, { HOME: '/home/someone', PATH: '/home/someone/bin', ANTHROPIC_API_KEY: 'nope', SPK_API_PORT: '9185', SPEKIN_DATA: '/home/someone/.spekin' });
const run = (file, ...args) => spawnSync(join(home, file), args, { encoding: 'utf8', env });

test('the environment inherits nothing from the computer but ports and the Rust toolchain', () => {
  assert.equal(env.HOME, home);
  assert.equal(env.OD_AGENT_HOME, home);
  assert.equal(env.SPEKIN_DATA, join(root, 'data'));
  assert.equal(env.SPK_API_PORT, '9185');
  assert.equal(env.ANTHROPIC_API_KEY, undefined);
  const path = env.PATH.split(':');
  assert.deepEqual(path.slice(0, 2), [join(home, 'bin'), join(home, 'bin2')]);
  for (const dir of path) assert.ok(!dir.startsWith('/home/someone/bin') && dir !== '/usr/local/bin' && dir !== '/opt/homebrew/bin', dir);
  assert.equal(env.QODER_BIN, join(home, 'override', 'qoder-from-env'));
});

test('fake CLIs answer the version and sign-in probes and nothing else', () => {
  assert.equal(run('bin/openclaude', '--version').stdout, '2.1.0 (Claude Code)\n');
  assert.equal(JSON.parse(run('bin/openclaude', 'auth', 'status').stdout).loggedIn, true);
  const codex = run('bin/codex', 'login', 'status');
  assert.deepEqual([codex.status, codex.stderr], [1, 'Not logged in\n']);
  assert.equal(run('bin/cursor-agent', 'status').status, 2);
  assert.equal(run('bin/openclaude', 'models').status, 64);
  assert.equal(run('bin/kimi', '--version').status, 127);
  assert.equal(run('bin2/kimi', '--version').stdout, 'kimi 1.0.0\n');
});

test('it covers a file that cannot run, a broken shim, env overrides and Settings overrides', () => {
  assert.throws(() => accessSync(join(home, 'bin/deepseek'), constants.X_OK));
  assert.ok(statSync(join(home, 'bin/deepseek')).isFile());
  assert.equal(run('bin/vibe-acp', '--version').error?.code, 'ENOENT');
  const config = JSON.parse(readFileSync(join(root, 'data', 'od', 'app-config.json'), 'utf8'));
  assert.equal(config.agentCliEnv.copilot.COPILOT_BIN, '~/override/copilot-from-settings');
  assert.equal(config.agentCliEnv.kiro.KIRO_BIN, '~/override/missing-kiro');
});

test('making the fixture twice gives the same files', () => {
  createAgentsFixture(root);
  assert.equal(run('bin/openclaude', '--version').stdout, '2.1.0 (Claude Code)\n');
});
