// The made-up computers the live model lists are recorded and replayed in (card OD-B6).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { COMPUTERS, PROBES } from './computers.mjs';
import { createAgentsFixture, fixtureEnv } from './fixture.mjs';
import { onComputer, rulesFor } from './lib.mjs';

const roots = Object.fromEntries(
  COMPUTERS.map((computer) => {
    const root = mkdtempSync(join(tmpdir(), 'spk-computer-' + computer + '-'));
    createAgentsFixture(root, computer);
    return [computer, root];
  }),
);
after(() => Object.values(roots).forEach((root) => rmSync(root, { recursive: true, force: true })));

// With the variables the engine gives Reasonix, which its fake asks for.
const run = (computer, bin, args, input) => {
  const env = fixtureEnv(roots[computer]);
  const reasonix = { REASONIX_ACP_SYSTEM_APPEND: 'a note', REASONIX_HOME: join(env.HOME, '.reasonix') };
  return spawnSync(join(roots[computer], 'home', 'bin', bin), args, { encoding: 'utf8', env: { ...env, ...reasonix }, input, timeout: 10_000 });
};
const table = JSON.parse(readFileSync(new URL('../../crates/spekin-server/src/agents/definitions.json', import.meta.url), 'utf8'));

test('there is a computer for a live list, a failing, a hanging and a missing CLI', () => {
  assert.deepEqual(COMPUTERS, ['live', 'failing', 'hanging', 'missing']);
});

test('every agent the engine asks for models has a fake CLI with the engine\'s own arguments', () => {
  const probed = table.agents.filter((a) => a.modelProbe);
  assert.deepEqual(PROBES.map((p) => p.id).sort(), probed.map((a) => a.id).sort());
  for (const agent of probed) {
    const fake = PROBES.find((p) => p.id === agent.id);
    assert.ok([agent.bin, ...agent.fallbackBins].includes(fake.bin), agent.id);
    assert.deepEqual(fake.args, agent.modelProbe.args, agent.id);
  }
});

test('each fake answers its version; the missing computer has none of them', () => {
  for (const { bin } of PROBES) {
    for (const computer of ['live', 'failing', 'hanging']) {
      accessSync(join(roots[computer], 'home', 'bin', bin), constants.X_OK);
      assert.equal(run(computer, bin, ['--version']).status, 0, computer + ' ' + bin);
    }
    assert.ok(!existsSync(join(roots.missing, 'home', 'bin', bin)), bin);
  }
});

test('a live fake answers its model probe, and an ACP one only a proper handshake', () => {
  const frames = '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}\n{"jsonrpc":"2.0","id":2,"method":"session/new","params":{}}\n';
  for (const { id, bin, args } of PROBES) {
    const acp = table.agents.find((a) => a.id === id).modelProbe.kind === 'acp';
    const answer = run('live', bin, args, acp ? frames : undefined);
    assert.equal(answer.status, 0, id + ': ' + answer.stderr);
    assert.match(answer.stdout, /meranti|teak/i, id);
    if (acp) assert.equal(run('live', bin, args, '{"method":"session/prompt"}\n').status, 64, id);
  }
});

test('a hanging fake replaces itself with the sleeper, so stopping it leaves nothing behind', () => {
  for (const { bin } of PROBES) {
    const script = readFileSync(join(roots.hanging, 'home', 'bin', bin), 'utf8');
    assert.match(script, /exec sleep \d+/, bin);
    assert.doesNotMatch(script, /(^|[;&] *)sleep \d+/m, bin);
  }
});

test('the fakes name only made-up models', () => {
  const real = /gpt-\d|claude-(opus|sonnet|haiku|\d)|gemini-\d|deepseek-v\d|grok-\d|kimi-k\d|qwen\d|llama/i;
  for (const computer of COMPUTERS) {
    const home = join(roots[computer], 'home');
    for (const file of readdirSync(home, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())) {
      assert.doesNotMatch(readFileSync(join(file.parentPath, file.name), 'utf8'), real, computer + ' ' + file.name);
    }
  }
});

const rules = { all: { ignore: ['$..createdAt'] }, groups: { agents: { unordered: ['$'], private: ['$.x'] }, 'agents-live': { like: 'agents', computer: 'live', timeoutMs: 90000 } } };

test('a group can be like another and name its computer and time limit', () => {
  const live = rulesFor(rules, 'agents-live');
  assert.deepEqual(live.unordered, ['$']);
  assert.deepEqual(live.private, ['$.x']);
  assert.deepEqual(live.ignore, ['$..createdAt']);
  assert.equal(live.computer, 'live');
  assert.equal(live.timeoutMs, 90000);
  assert.equal(rulesFor(rules, 'agents').computer, undefined);
});

test('a run replays only the groups of its computer', () => {
  const cases = { agents: [1], 'agents-live': [2], health: [3] };
  const ported = ['health', 'agents', 'agents-live'];
  assert.deepEqual(onComputer(cases, rules, ported, undefined), { cases: { agents: [1], health: [3] }, ported: ['health', 'agents'] });
  assert.deepEqual(onComputer(cases, rules, ported, 'live'), { cases: { 'agents-live': [2] }, ported: ['agents-live'] });
});
