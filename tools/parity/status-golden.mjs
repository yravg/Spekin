// Golden cases for the Rust port of the engine's status body for a finished run read back from
// disk (hydrateDurableRun then statusBody, runtimes/runs.ts) in
// crates/spekin-server/src/runs/status.rs. Every run here is made up; the expected body is what
// the engine's compiled service answers for it, with the journal path replaced by a fixed one.
//
//   node tools/parity/status-golden.mjs
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const engine = resolve(root, 'vendor/open-design/apps/daemon/dist/runtimes/runs.js');
const target = resolve(root, 'crates/spekin-server/src/runs/golden/status.json');
const { createChatRunService } = await import(pathToFileURL(engine).href);

const cases = [];

/** A finished run: its state.json fields over a plain succeeded record, and its journal lines. */
function add(name, state = {}, events = [], { raw } = {}) {
  const id = 'run-' + String(cases.length + 1).padStart(3, '0');
  const full = { schemaVersion: 1, id, status: 'succeeded', createdAt: 1000, updatedAt: 11000, ...state };
  for (const key of Object.keys(full)) if (full[key] === undefined) delete full[key];
  const journal = raw ?? events
    .map((event, index) => JSON.stringify({ id: index + 1, timestamp: 2000 + index * 100, ...event }))
    .map((line) => line + '\n')
    .join('');
  cases.push({ name, id, state: full, events: journal });
}

const agent = (data, more = {}) => ({ event: 'agent', data, ...more });
const use = (id, name, more = {}, at) => agent({ type: 'tool_use', id, name, input: {}, ...more }, at === undefined ? {} : { timestamp: at });
const done = (toolUseId, more = {}, at) => agent({ type: 'tool_result', toolUseId, content: 'ok', ...more }, at === undefined ? {} : { timestamp: at });
const step = (phase, more = {}) => agent({ type: 'diagnostic', name: 'model_step_lifecycle', phase, ...more });
const message = (phase, more = {}) => agent({ type: 'diagnostic', name: 'assistant_message_lifecycle', phase, ...more });
const retry = (more = {}) => agent({ type: 'diagnostic', name: 'model_retry', ...more });
const usage = (fields, more = {}) => agent({ type: 'usage', usage: fields, ...more });
const telemetry = {
  startRequestedAt: 1100,
  startChatRunStartedAt: 1200,
  promptBuildStartAt: 1210,
  promptBuildEndAt: 1300,
  launchPreflightStartAt: 1300,
  launchPreflightEndAt: 1450,
  processSpawnStartedAt: 1450,
  processSpawnedAt: 1700,
  stdinWriteStartAt: 1710,
  stdinWriteEndAt: 1730,
  modelCallStartAt: 1735,
  firstModelEventAt: 2400,
  firstTokenAt: 3000,
  firstVisibleOutputAt: 3100,
};

// The body's own fields.
add('minimal succeeded run');
add('failed run', { status: 'failed', error: 'the agent stopped', errorCode: 'AGENT_EXIT', exitCode: 1, signal: null });
add('canceled run', { status: 'canceled', cancelOrigin: 'user', terminalTrigger: 'stop_button', terminalAt: 10990 });
add('every text field', {
  projectId: 'proj-alpha', conversationId: 'conv-1', assistantMessageId: 'msg-1', clientRequestId: 'req-1',
  requestFingerprint: 'fp-1', agentId: 'claude', designSystemId: 'ds-1', designSystemRequestedId: 'ds-0',
  designSystemSelectionSource: 'project', designSystemDigest: 'digest-1', appliedPluginSnapshotId: 'snap-1',
  pluginId: 'plugin-1', strategyRolloutDecision: { mode: 'legacy' }, startedAt: 1200, terminalAt: 10900,
  childExitObservedAt: 10950, exitCode: 0, signal: null, failureCategory: 'none', failureDetail: 'detail',
  failureAction: 'retry', retryable: true, resumable: true, endedWithUnfinishedWork: true,
  model: 'model-a', resolvedModelId: 'model-a-2026', reasoning: 'high', preflightAgentCliVersion: '9.9.9',
});
add('text fields of other types', {
  projectId: 7, conversationId: null, assistantMessageId: ['m'], clientRequestId: 3, requestFingerprint: {},
  agentId: 42, appliedPluginSnapshotId: '', designSystemId: null, pluginId: 0, retryable: false, resumable: null,
});
add('applied snapshot of another type', { appliedPluginSnapshotId: 12 });
add('started stamp is null', { startedAt: null });
add('started stamp is text', { startedAt: 'soon' });
add('no updated time', { updatedAt: undefined }, [use('a', 'Read'), done('a')]);
add('no created time', { createdAt: undefined, analyticsTelemetry: telemetry });
add('neither time', { createdAt: undefined, updatedAt: undefined });
add('exit code and signal absent', { status: 'failed' });
add('exit code null, signal text', { status: 'canceled', exitCode: null, signal: 'SIGTERM' });
add('fields the hydration overrides', {
  child: { pid: 99, exitCode: null, signalCode: null }, childPid: 77, processGroupId: 88, cancelRequested: true,
  eventsLogPath: '/elsewhere/events.jsonl', mediaExecution: { mode: 'disabled' }, toolBundle: { mcpServers: [{ id: 'x' }] },
  projectMetadata: { baseDir: '/fictional/base' }, events: [{ id: 1, event: 'start' }], cancelOrigin: null, terminalTrigger: null,
});
add('unfinished work truthy text', { endedWithUnfinishedWork: 'yes' });
add('unfinished work zero', { endedWithUnfinishedWork: 0 });
add('media failures listed', { status: 'failed', mediaTaskFailures: [{ taskId: 't1', status: 'failed' }] });
add('media failures empty', { mediaTaskFailures: [] });
add('media failures not a list', { mediaTaskFailures: { taskId: 't1' } });
add('artifact count and paths', { artifactCount: 3, artifactPaths: ['index.html', 'style.css'] });
add('artifact count of other types', { artifactCount: '3', artifactPaths: 'index.html' });
add('artifact count zero, paths empty', { artifactCount: 0, artifactPaths: [] });
add('optional objects present', {
  promptCache: { hit: true, hash: 'h1' }, nativeSessionRecovery: { attempted: true }, browserUse: { enabled: true },
  externalPluginAnalytics: { externalPluginId: 'plugin-x' }, deliverableSyntaxRepair: { repaired: 1 },
  deliverableSyntaxValidation: { ok: true }, strategyTask: { kind: 'build' }, terminalLifecycle: { phase: 'done' },
});
add('optional objects falsy', {
  promptCache: 0, nativeSessionRecovery: '', browserUse: false, externalPluginAnalytics: null,
  deliverableSyntaxRepair: 0, deliverableSyntaxValidation: null, strategyTask: '', terminalLifecycle: false,
});
add('typed optional fields present', {
  clientType: 'web', manualResumeAttemptCount: 2, rechargeWaitDurationMs: 1500.5, artifactOriginStatus: 'origin',
  artifactVersionId: 'v1', deliverableValid: false, deliverableValidation: 'passed', deliverableEntryFile: 'index.html',
  deliverableArtifactKind: 'html',
});
add('typed optional fields of other types', {
  clientType: 1, manualResumeAttemptCount: '2', rechargeWaitDurationMs: null, artifactOriginStatus: 3,
  artifactVersionId: false, deliverableValid: 'true', deliverableValidation: {}, deliverableEntryFile: [],
  deliverableArtifactKind: 0,
});
add('extra unknown fields stay out', { somethingElse: 'x', analyticsRecovery: { a: 1 } });

// Prompt cache diagnostics.
add('prompt cache missed with a reason', { promptCache: { hit: false, missReason: 'hash_changed' } });
add('prompt cache missed without a reason', { promptCache: { hit: false } });
add('prompt cache is text', { promptCache: 'on' });
add('prompt cache hit text', { promptCache: { hit: 'yes', missReason: '' } });

// Terminal error classes.
for (const [label, more] of [
  ['429 code', { errorCode: 'HTTP_429' }],
  ['rate limit words', { error: 'Rate Limit reached' }],
  ['too many requests', { error: 'Too Many Requests' }],
  ['timeout', { error: 'request timeout' }],
  ['timed out', { errorCode: 'X', error: 'the call Timed Out' }],
  ['deadline exceeded', { error: 'deadline exceeded' }],
  ['upstream', { errorCode: 'UPSTREAM_FAILED' }],
  ['service unavailable', { error: 'Service Unavailable' }],
  ['bad gateway', { error: 'bad gateway' }],
  ['gateway timeout is a timeout', { error: 'gateway timeout' }],
  ['unrelated error', { error: 'disk full' }],
  ['blank error', { error: '   ', errorCode: '' }],
  ['numeric code', { errorCode: 429 }],
  ['large numeric code', { errorCode: 4.29e20 }],
  ['list code', { errorCode: ['rate', 'limit'], error: null }],
  ['object error', { error: { message: 'timeout' } }],
  ['boolean error', { error: true }],
]) {
  add('error class: ' + label, { status: 'failed', ...more });
}
add('error class with retries counted', { status: 'failed', error: '429' }, [
  retry({ errorClass: 'rate_limited' }), retry({ errorClass: 'rate_limited' }), retry({ errorClass: 'timeout' }),
]);

// Event stream completeness.
add('journal starting after the first event', {}, [], {
  raw: JSON.stringify({ id: 5, event: 'agent', data: { type: 'tool_use', id: 'a', name: 'Read' }, timestamp: 2000 }) + '\n',
});
add('partial journal with usage and steps', { promptCache: { hit: true } }, [], {
  raw: [
    { id: 3, event: 'agent', data: { type: 'usage', usage: { input_tokens: 100, cache_read_input_tokens: 40 } }, timestamp: 2000 },
    { id: 4, event: 'agent', data: { type: 'diagnostic', name: 'model_step_lifecycle', phase: 'end', stepIndex: 0, durationMs: 10 } }, 
    { id: 5, event: 'agent', data: { type: 'diagnostic', name: 'assistant_message_lifecycle', phase: 'end', assistantMessageIndex: 0, durationMs: 9 } },
  ].map((line) => JSON.stringify(line) + '\n').join(''),
});
add('unreadable journal line empties the journal', {}, [], { raw: JSON.stringify({ id: 1, event: 'agent', data: { type: 'tool_use', id: 'a', name: 'Read' } }) + '\nnot json\n' });

// Tools.
add('tools paired, failed and open', {}, [
  use('a', 'Read', {}, 2000), done('a', {}, 2300), use('b', ' Write ', {}, 2400), done('b', { isError: true }, 2900),
  use('c', 'Bash', {}, 3000), done('zzz', {}, 3100),
]);
add('tool names blank or missing', {}, [use('a', '   '), use('b', undefined), use('c', 7), use('d', '﻿Read\u0085')]);
add('tool started at in data', {}, [use('a', 'Read', { startedAt: 1500 }, 2000), done('a', {}, 2100), use('b', 'Read', { startedAt: 'x' }, 2200), done('b', {}, 2250)]);
add('tool result before its start time', {}, [use('a', 'Read', { startedAt: 5000 }, 2000), done('a', {}, 2100)]);
add('tool result repeated', {}, [use('a', 'Read', {}, 2000), done('a', {}, 2500), done('a', { isError: true }, 2400), done('a', { isError: 'true' }, 2600)]);
add('tool use repeated', {}, [use('a', 'Read', {}, 2000), done('a', {}, 2500), use('a', 'Write', {}, 2600)]);
add('tool frames without timestamps', {}, [], {
  raw: [
    { id: 1, event: 'agent', data: { type: 'tool_use', id: 'a', name: 'Read' } },
    { id: 2, event: 'agent', data: { type: 'tool_result', toolUseId: 'a' }, timestamp: 3000 },
    { id: 3, event: 'agent', data: { type: 'tool_use', id: 'b', name: 'Read' }, timestamp: 'late' },
    { id: 4, event: 'agent', data: { type: 'tool_result', toolUseId: 'b' }, timestamp: 4000 },
  ].map((line) => JSON.stringify(line) + '\n').join(''),
});
add('tool frames with odd ids', {}, [use(7, 'Read'), done(7), agent({ type: 'tool_result', toolUseId: null }), { event: 'stdout', data: { type: 'tool_use', id: 'x', name: 'Read' } }]);
add('agent data of other shapes', {}, [agent(null), agent('tool_use'), agent(['tool_use']), agent(3), { event: 'agent' }]);
add('tool names that are object members', {}, [
  use('a', 'constructor'), use('b', 'constructor'), use('c', '__proto__'), use('d', 'toString'), use('e', 'hasOwnProperty'),
  use('f', 'valueOf'), use('g', '__defineGetter__'), use('h', 'isPrototypeOf'), use('i', 'propertyIsEnumerable'),
  use('j', 'toLocaleString'), use('k', '__lookupSetter__'), use('l', 'Read'),
]);
add('fractional tool durations', {}, [use('a', 'Read', {}, 2000.1), done('a', {}, 2000.3), use('b', 'Read', {}, 2000.7), done('b', {}, 2001.0)]);

// Model steps.
add('three model steps', {}, [
  step('start', { assistantMessageIndex: 0, stepIndex: 0, startedAtMs: 1000 }),
  step('end', { assistantMessageIndex: 0, stepIndex: 0, endedAtMs: 1500, status: 'completed', usage: { reasoningTokens: 10 } }),
  step('end', { assistantMessageIndex: 0, stepIndex: 1, durationMs: 700, status: 'failed', usage: { reasoningTokens: 5 } }),
  step('end', { assistantMessageIndex: 1, stepIndex: 0, startedAtMs: 100, endedAtMs: 61200, status: 'cancelled' }),
]);
add('model step without any end', {}, [step('start', { stepIndex: 0, startedAtMs: 10 })]);
add('model step with other phase', {}, [step('middle', { stepIndex: 0 }), step(undefined, { stepIndex: 1 })]);
add('model steps without step index', {}, [step('end', { durationMs: 5 }), step('end', { durationMs: 6 }), step('end', { stepIndex: 'x', durationMs: 7 })]);
add('model step first output fallback', {}, [
  step('end', { stepIndex: 0, durationMs: 50, timingEvidence: 'first_output_fallback', status: 'completed' }),
  step('end', { stepIndex: 1, startedAtMs: 1, endedAtMs: 9, timingEvidence: 'first_output_fallback' }),
]);
add('model step end before start', {}, [step('end', { stepIndex: 0, startedAtMs: 100, endedAtMs: 50, status: 'completed' })]);
add('model step negative duration', {}, [step('end', { stepIndex: 0, durationMs: -5, startedAtMs: 0, endedAtMs: 8 })]);
add('model step reasoning tokens odd', {}, [
  step('end', { stepIndex: 0, durationMs: 1, usage: { reasoningTokens: -1 } }),
  step('end', { stepIndex: 1, durationMs: 1, usage: { reasoningTokens: '5' } }),
  step('end', { stepIndex: 2, durationMs: 1, usage: [5] }),
  step('end', { stepIndex: 3, durationMs: 1, usage: { reasoningTokens: 4.5 } }),
]);
add('model step repeated end', {}, [
  step('end', { stepIndex: 0, durationMs: 10, status: 'failed' }), step('end', { stepIndex: 0, status: 'completed' }),
  step('start', { stepIndex: 0, startedAtMs: 3 }),
]);
add('model retries only', {}, [retry(), retry({ errorClass: 'timeout' })]);
add('ten model steps for p90', {}, Array.from({ length: 11 }, (_, n) =>
  step('end', { assistantMessageIndex: n % 3, stepIndex: n, durationMs: [5, 70000, 3, 9, 1, 12, 600, 61000, 2, 8, 4][n], status: 'completed' })));
add('reasoning from usage outranks steps', {}, [
  usage({ input_tokens: 10, output_tokens: 3, thought_tokens: 77 }),
  step('end', { stepIndex: 0, durationMs: 1, usage: { reasoningTokens: 5 } }),
]);
add('reasoning from steps, partly sampled', {}, [
  step('end', { stepIndex: 0, durationMs: 1, usage: { reasoningTokens: 5 } }),
  step('end', { stepIndex: 1, durationMs: 1 }),
]);

// Assistant messages.
add('assistant messages measured', {}, [
  message('start', { assistantMessageIndex: 0, startedAtMs: 100, provider: ' anthropic ', model: 'model-a' }),
  message('end', { assistantMessageIndex: 0, endedAtMs: 900, status: 'completed' }),
  message('end', { assistantMessageIndex: 1, durationMs: 400, status: 'failed', errorClass: 'rate_limited' }),
  message('end', { durationMs: 10, status: 'cancelled', errorClass: 'upstream_error' }),
  message('end', { status: 'odd', errorClass: 'timeout' }),
  message('start', { assistantMessageIndex: 4 }),
]);
add('assistant provider from usage', { resolvedModelId: '' }, [
  usage({ input_tokens: 5 }, { provider: 'openai', model: 'model-b' }), usage({ input_tokens: 5 }, { provider: ' ', model: 7 }),
  message('end', { assistantMessageIndex: 0, startedAtMs: 10, endedAtMs: 5 }),
]);
add('assistant provider from lifecycle outranks usage', {}, [
  usage({ input_tokens: 5 }, { provider: 'openai', model: 'model-b' }), message('start', { assistantMessageIndex: 0, provider: 'own', model: '  ' }),
]);
add('assistant start errorClass ignored', {}, [message('start', { assistantMessageIndex: 0, errorClass: 'timeout' })]);
add('assistant negative zero index', {}, [message('end', { assistantMessageIndex: 0, durationMs: 3 }), message('end', { assistantMessageIndex: -0, durationMs: 4 })]);

// Cache figures.
add('anthropic cache figures', { model: 'model-a' }, [
  usage({ input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 300, cache_creation_input_tokens: 50 }),
  usage({ input_tokens: 40, output_tokens: 5, cache_read_input_tokens: 360, cache_creation_input_tokens: 0 }),
]);
add('openai cache figures', {}, [usage({ prompt_tokens: 500, completion_tokens: 10, prompt_tokens_details: { cached_tokens: 200 } })]);
add('usage without cache figures', {}, [usage({ input_tokens: 100, output_tokens: 20 })]);

// Timing.
add('full telemetry', { analyticsTelemetry: telemetry }, [use('a', 'Write', {}, 2500), done('a', {}, 2900)]);
add('telemetry falsy', { analyticsTelemetry: 0 });
add('telemetry text', { analyticsTelemetry: 'marks' });
add('first model event after the update', { analyticsTelemetry: { firstModelEventAt: 20000 } });
add('first model event fraction', { analyticsTelemetry: { firstModelEventAt: 2400.5 }, updatedAt: 11000 });
add('first model event text', { analyticsTelemetry: { firstModelEventAt: '2400' } });

// Seeded random mixes.
let seed = 0x5eed;
const random = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (list) => list[Math.floor(random() * list.length)];
const maybe = (value) => (random() < 0.5 ? value : undefined);
const NAMES = ['Read', 'Write', 'Bash', 'Edit', ' Glob ', '', 'TodoWrite'];
for (let n = 0; n < 45; n += 1) {
  const events = [];
  const ids = [];
  const length = Math.floor(random() * 25);
  for (let at = 0; at < length; at += 1) {
    const kind = random();
    const time = 2000 + Math.floor(random() * 8000);
    if (kind < 0.2) {
      const id = 't' + Math.floor(random() * 6);
      ids.push(id);
      events.push(use(id, pick(NAMES), maybe({ startedAt: time - 50 }) ?? {}, time));
    } else if (kind < 0.35) {
      events.push(done(ids.length && random() < 0.8 ? pick(ids) : 'nope', { isError: pick([true, false, undefined]) }, time));
    } else if (kind < 0.5) {
      events.push(step(pick(['start', 'end', 'end']), {
        assistantMessageIndex: maybe(Math.floor(random() * 3)), stepIndex: maybe(Math.floor(random() * 4)),
        startedAtMs: maybe(time - Math.floor(random() * 3000)), endedAtMs: maybe(time),
        durationMs: maybe(Math.floor(random() * 90000) - 100), status: pick(['completed', 'failed', 'cancelled', 'running']),
        timingEvidence: maybe('first_output_fallback'), usage: maybe({ reasoningTokens: Math.floor(random() * 50) }),
      }));
    } else if (kind < 0.65) {
      events.push(message(pick(['start', 'end']), {
        assistantMessageIndex: maybe(Math.floor(random() * 3)), startedAtMs: maybe(time - 400), endedAtMs: maybe(time),
        durationMs: maybe(Math.floor(random() * 5000)), status: pick(['completed', 'failed', 'cancelled', undefined]),
        errorClass: maybe(pick(['rate_limited', 'timeout', 'upstream_error', 'other'])),
        provider: maybe(pick(['anthropic', 'openai', ' '])), model: maybe(pick(['model-a', 'model-b'])),
      }));
    } else if (kind < 0.72) {
      events.push(retry({ errorClass: maybe(pick(['rate_limited', 'timeout', 'upstream_error'])) }));
    } else if (kind < 0.82) {
      const input = Math.floor(random() * 1000);
      events.push(usage(random() < 0.5
        ? { input_tokens: input, output_tokens: 10, cache_read_input_tokens: maybe(Math.floor(input / 2)), thought_tokens: maybe(5) }
        : { prompt_tokens: input, completion_tokens: 5, prompt_tokens_details: maybe({ cached_tokens: Math.floor(input / 3) }) },
      { provider: maybe('anthropic'), model: maybe('model-c') }));
    } else if (kind < 0.9) {
      events.push(agent({ type: 'text_delta', delta: 'made up text ' + at }, { timestamp: time }));
    } else {
      events.push({ event: pick(['start', 'stdout', 'stderr']), data: { chunk: 'x' + at }, timestamp: time });
    }
  }
  const status = pick(['succeeded', 'failed', 'canceled']);
  add('random mix ' + (n + 1), {
    status,
    agentId: maybe(pick(['claude', 'codex'])),
    model: maybe('model-a'),
    resolvedModelId: maybe('model-a-1'),
    reasoning: maybe('medium'),
    error: status === 'failed' ? pick(['429 from provider', 'timed out', 'bad gateway', 'exit 1']) : undefined,
    promptCache: maybe(pick([{ hit: true }, { hit: false, missReason: 'first_run' }])),
    analyticsTelemetry: maybe(telemetry),
    startedAt: maybe(1200),
    terminalAt: maybe(10990),
  }, events);
}

// The engine reads each run back from its own folder.
const dir = mkdtempSync(join(tmpdir(), 'status-golden-'));
const runsLogDir = join(dir, 'runs');
for (const item of cases) {
  mkdirSync(join(runsLogDir, item.id), { recursive: true });
  writeFileSync(join(runsLogDir, item.id, 'state.json'), JSON.stringify(item.state));
  writeFileSync(join(runsLogDir, item.id, 'events.jsonl'), item.events);
}
const service = createChatRunService({ createSseResponse: () => {}, createSseErrorPayload: () => ({}), runsLogDir });
const out = [];
for (const item of cases) {
  const run = service.get(item.id);
  if (!run) throw new Error('not hydrated: ' + item.name);
  const body = JSON.parse(JSON.stringify(service.statusBody(run)));
  if (body.eventsLogPath !== join(runsLogDir, item.id, 'events.jsonl')) throw new Error('journal path: ' + item.name);
  body.eventsLogPath = '/meranti/runs/' + item.id + '/events.jsonl';
  out.push({ name: item.name, state: item.state, events: item.events, expected: body });
}
rmSync(dir, { recursive: true, force: true });

// Bodies are large and alike, so each case keeps only how its body differs from the first one:
// both flattened to JSON-pointer leaves (a non-empty object is walked into; anything else, an
// empty object included, is a leaf), `changed` holds the leaves that differ or are new, `removed`
// the base's leaves the case lacks. The Rust test flattens its own body the same way.
const flatten = (value, path = '', into = {}) => {
  if (value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length > 0) {
    for (const [key, inner] of Object.entries(value)) {
      flatten(inner, path + '/' + key.replaceAll('~', '~0').replaceAll('/', '~1'), into);
    }
  } else {
    into[path] = value;
  }
  return into;
};
const diff = (baseLeaves, leaves) => {
  const changed = {};
  for (const [path, value] of Object.entries(leaves)) {
    if (!(path in baseLeaves) || JSON.stringify(baseLeaves[path]) !== JSON.stringify(value)) changed[path] = value;
  }
  const removed = Object.keys(baseLeaves).filter((path) => !(path in leaves));
  return { changed, removed };
};
// Each case is told apart from the earlier case it is closest to (`from`, an index); the first
// one, from nothing.
const allLeaves = out.map(({ expected }) => flatten(expected));
const golden = {
  cases: out.map(({ name, state, events }, index) => {
    let best = { from: null, ...diff({}, allLeaves[index]) };
    for (let earlier = 0; earlier < index; earlier += 1) {
      const found = { from: earlier, ...diff(allLeaves[earlier], allLeaves[index]) };
      if (JSON.stringify(found).length < JSON.stringify(best).length) best = found;
    }
    return { name, state, events, ...best };
  }),
};
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, JSON.stringify(golden) + '\n');
console.log(out.length + ' cases written to ' + target);
