#!/usr/bin/env node
// Copies the engine's agent table into the Rust server as data (card OD-B1). Read from the built
// OpenDesign daemon (npm run app builds it), so the table is the engine's own, not a hand copy.
// OpenDesign is Apache-2.0, copyright the OpenDesign authors (see NOTICE).
//
//   node tools/parity/agent-defs.mjs           write crates/spekin-server/src/agents/definitions.json
//   node tools/parity/agent-defs.mjs --check   fail when that file differs from the built engine
//
// Run it again after the submodule moves, then record the parity cases again.
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const ENGINE = ROOT + 'vendor/open-design';
const DIST = ENGINE + '/apps/daemon/dist';
const OUT = ROOT + 'crates/spekin-server/src/agents/definitions.json';

// What the engine keeps out of its /api/agents answer (stripFns, runtimes/detection.ts).
const NOT_PUBLIC = ['buildArgs', 'listModels', 'fetchModels', 'fallbackModels', 'helpArgs', 'capabilityFlags', 'fallbackBins', 'versionProbeTimeoutMs', 'versionPolicy', 'compatibilityProbe', 'maxPromptArgBytes', 'encodeStdinPrompt', 'env', 'inactivityTimeoutMs', 'firstOutputTimeoutMs', 'authProbe'];
// Model lists the engine reads from a file of the CLI's own, with nothing executed.
const MODEL_FILES = { claude: 'claude-routes', qwen: 'qwen-settings' };
// Model lists the engine fetches with code of its own (`fetchModels`), by how it talks to the CLI,
// and the time limit that code uses. The arguments are read from the engine by running it.
const ACP = { kind: 'acp', timeoutMs: 15_000 };
const FETCHED = {
  amr: { kind: 'amr', timeoutMs: 10_000 },
  devin: ACP,
  hermes: ACP,
  'trae-cli': ACP,
  kimi: ACP,
  kiro: ACP,
  kilo: ACP,
  vibe: ACP,
  reasonix: ACP,
  pi: { kind: 'pi', timeoutMs: 60_000 },
};
// Computed from the computer the engine runs on, so the server works it out itself.
const COMPUTED_ENV = { reasonix: ['REASONIX_HOME'] };

if (!existsSync(DIST + '/runtimes/registry.js')) {
  console.error('the engine is not built: run npm run app once');
  process.exit(2);
}
const load = (path) => import(pathToFileURL(DIST + '/' + path).href);
const [registry, metadata, executables, auth, models] = await Promise.all(['runtimes/registry.js', 'runtimes/metadata.js', 'runtimes/executables.js', 'runtimes/auth.js', 'runtimes/models.js'].map(load));

/** The Settings keys per agent (agentCliEnv allowlist, app-config.ts). Not exported, so read as text. */
function settingsEnvKeys() {
  const source = readFileSync(DIST + '/app-config.js', 'utf8');
  const block = /const AGENT_CLI_ENV_KEYS = new Map\(\[([\s\S]*?)\n\]\);/.exec(source)?.[1];
  if (!block) throw new Error('AGENT_CLI_ENV_KEYS was not found in the engine');
  return Object.fromEntries(
    [...block.matchAll(/\['([^']+)', new Set\(\[([\s\S]*?)\]\)\]/g)].map(([, id, keys]) => [id, [...keys.matchAll(/'([^']+)'/g)].map((m) => m[1])]),
  );
}

/** The arguments `fetchModels` runs its CLI with: it is given a script that writes them down and fails. */
async function fetchArgs(def) {
  const dir = mkdtempSync(join(tmpdir(), 'spk-defs-'));
  try {
    const bin = join(dir, 'cli');
    writeFileSync(bin, '#!/bin/sh\nfor a in "$@"; do printf \'%s\\n\' "$a"; done > "$0.args"\nexit 1\n');
    chmodSync(bin, 0o755);
    await def.fetchModels(bin, { PATH: '/usr/bin:/bin', HOME: dir }).catch(() => {});
    return readFileSync(bin + '.args', 'utf8').split('\n').slice(0, -1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The command that gives the agent's model list, or null when the engine runs none. */
async function modelProbe(def) {
  if (MODEL_FILES[def.id]) return null;
  // The engine prefers fetchModels over listModels (fetchModels, runtimes/detection.ts).
  if (def.fetchModels) {
    const known = FETCHED[def.id];
    if (!known) throw new Error(def.id + ' fetches its models in a way the Rust server does not have');
    return { kind: known.kind, args: await fetchArgs(def), timeoutMs: known.timeoutMs };
  }
  if (!def.listModels) return null;
  if (!['codex', 'opencode', 'cursor-agent', 'grok-build', 'codebuddy', 'deepseek-harness'].includes(def.id)) {
    throw new Error(def.id + ' has a model list the Rust server cannot read');
  }
  return { kind: 'list', args: def.listModels.args, timeoutMs: def.listModels.timeoutMs ?? 5000 };
}

/** The variables the definition adds to the CLI's environment, without the computed ones. */
function staticEnv(def) {
  if (def.env && !COMPUTED_ENV[def.id]) throw new Error(def.id + ' sets variables: check that none names this computer');
  return Object.fromEntries(Object.entries(def.env ?? {}).filter(([key]) => !COMPUTED_ENV[def.id].includes(key)));
}

const agents = await Promise.all(registry.SHIPPED_AGENT_DEFS.map(async (def) => {
  // A rule written as code has a Rust twin; a new one must be ported before this table can say so.
  if ((def.versionPolicy?.parse || def.compatibilityProbe) && def.id !== 'deepseek-harness') {
    throw new Error(def.id + ' has a version or compatibility rule the Rust server does not have');
  }
  const shown = Object.fromEntries(Object.entries(def).filter(([key, value]) => !NOT_PUBLIC.includes(key) && typeof value !== 'function'));
  const meta = metadata.installMetaForAgent(def.id, {});
  // AMR's install link follows the runtime profile, so the server works it out.
  if (def.id === 'amr') delete meta.installUrl;
  const policy = def.versionPolicy;
  return {
    id: def.id,
    bin: def.bin,
    fallbackBins: def.fallbackBins ?? [],
    binEnvKey: executables.agentBinEnvKey(def.id),
    versionArgs: def.versionArgs,
    versionTimeoutMs: def.versionProbeTimeoutMs ?? 3000,
    versionPolicy: policy ? { supportedVersions: policy.supportedVersions, supportedVersionPattern: policy.supportedVersionPattern?.source ?? null, requireVersion: Boolean(policy.requireVersion) } : null,
    authProbe: def.authProbe ? { args: def.authProbe.args, timeoutMs: def.authProbe.timeoutMs ?? 5000 } : null,
    compatibilityProbe: def.compatibilityProbe ? { args: def.compatibilityProbe.args, timeoutMs: def.compatibilityProbe.timeoutMs ?? 5000 } : null,
    modelFile: MODEL_FILES[def.id] ?? null,
    modelProbe: await modelProbe(def),
    env: staticEnv(def),
    fallbackModels: def.fallbackModels,
    public: { ...shown, ...meta },
  };
}));

const guidance = {
  claude: auth.claudeAuthGuidance(),
  'cursor-agent': auth.cursorAuthGuidance(),
  deepseek: auth.deepseekAuthGuidance(),
  'deepseek-harness': auth.deepseekHarnessAuthGuidance(),
  antigravity: auth.antigravityAuthGuidance(),
  reasonix: auth.reasonixAuthGuidance(),
};

const table = {
  licence: 'Copied from OpenDesign (Apache-2.0, https://github.com/nexu-io/open-design, copyright the OpenDesign authors) by tools/parity/agent-defs.mjs. Do not edit by hand. See NOTICE.',
  engineCommit: execFileSync('git', ['-C', ENGINE, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  engineVersion: JSON.parse(readFileSync(ENGINE + '/package.json', 'utf8')).version,
  defaultModel: models.DEFAULT_MODEL_OPTION,
  authGuidance: guidance,
  ownAgentCommandNames: [...auth.OWN_AGENT_COMMAND_NAMES],
  settingsEnvKeys: settingsEnvKeys(),
  agents,
};
const text = JSON.stringify(table, null, 2) + '\n';

if (process.argv.includes('--check')) {
  const same = existsSync(OUT) && readFileSync(OUT, 'utf8') === text;
  console.log(same ? 'OK  the agent table matches the built engine' : 'FAIL  the agent table differs from the built engine: run node tools/parity/agent-defs.mjs');
  process.exit(same ? 0 : 1);
}
writeFileSync(OUT, text);
console.log('wrote ' + agents.length + ' agents to ' + OUT.slice(ROOT.length));
