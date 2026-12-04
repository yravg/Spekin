// Golden cases for the Rust port of the engine's summarizeRunTimingAnalytics
// (crates/spekin-server/src/runs/timing.rs). Every input is made up here; the expected output is
// what the engine's compiled function returns for it, cut to the keys a run's status shows.
//
//   node tools/parity/timing-golden.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const engine = resolve(root, 'vendor/open-design/apps/daemon/dist/run-analytics-observability.js');
const target = resolve(root, 'crates/spekin-server/src/runs/golden/timing.json');
const { summarizeRunTimingAnalytics } = await import(pathToFileURL(engine).href);

const KEYS = [
  'queue_duration_ms',
  'prompt_build_duration_ms',
  'launch_preflight_duration_ms',
  'process_spawn_duration_ms',
  'stdin_write_duration_ms',
  'time_to_first_model_event_ms',
  'time_to_first_visible_output_ms',
  'tool_duration_ms',
  'artifact_write_duration_ms',
  'total_duration_ms',
  'phase_timing_status',
  'bottleneck_phase',
];

const cases = [];

/** Calls the engine the way buildExecutionDiagnostics (runtimes/runs.ts) does. */
function add(name, options = {}) {
  // An explicit `undefined` time stays absent.
  const { created, updated, telemetry, events } = { created: 1000, updated: 11000, events: [], ...options };
  const input = {};
  if (created !== undefined) input.runCreatedAt = created;
  if (updated !== undefined) input.runUpdatedAt = updated;
  if (telemetry !== undefined) input.telemetry = telemetry;
  input.events = events.map((event, index) => ({ id: index + 1, ...event }));
  // The engine sees exactly what the fixture holds.
  const seen = JSON.parse(JSON.stringify(input));
  const result = summarizeRunTimingAnalytics({
    runCreatedAt: seen.runCreatedAt,
    runUpdatedAt: seen.runUpdatedAt,
    analyticsCapturedAt: seen.runUpdatedAt,
    ...(seen.telemetry ? { telemetry: seen.telemetry } : {}),
    events: seen.events,
  });
  const expected = {};
  for (const key of KEYS) if (result[key] !== undefined) expected[key] = result[key];
  cases.push({ name, input: seen, expected });
}

const agent = (timestamp, data) => ({ event: 'agent', data, timestamp });
const use = (timestamp, id, name, extra = {}) =>
  agent(timestamp, { type: 'tool_use', id, name, input: {}, ...extra });
const done = (timestamp, toolUseId, extra = {}) =>
  agent(timestamp, { type: 'tool_result', toolUseId, content: 'ok', ...extra });

const full = {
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
  firstModelResponseAt: 2350,
  firstTokenAt: 3000,
  firstVisibleOutputAt: 3100,
};
const without = (...keys) => {
  const copy = { ...full };
  for (const key of keys) delete copy[key];
  return copy;
};

// Whole runs and the basic fields.
add('nothing at all');
add('no events, full telemetry', { telemetry: full });
add('empty telemetry object', { telemetry: {} });
for (const [label, value] of [['null', null], ['zero', 0], ['text', 'marks'], ['number', 7], ['list', [1, 2]], ['true', true]]) {
  add(`telemetry is ${label}`, { telemetry: value, events: [use(2000, 'a', 'Read'), done(2500, 'a')] });
}
add('no created time', { created: undefined, telemetry: full });
add('no updated time', { updated: undefined, telemetry: full, events: [use(2400, 'a', 'Write'), done(2600, 'a'), use(2700, 'b', 'Read')] });
add('neither time', { created: undefined, updated: undefined, telemetry: full });
add('no updated time, no marks', { updated: undefined });
add('updated before created', { created: 9000, updated: 1000, telemetry: full });
add('fractional run times', { created: 1000.25, updated: 11000.75, telemetry: full });
add('half rounds up', { created: 1000, updated: 1002.5, telemetry: { startRequestedAt: 1000.5 } });
add('just under half', { created: 0, updated: 0.49999999999999994, telemetry: { startRequestedAt: 0.49999999999999994 } });
add('negative marks are still measured', { created: -500, updated: 100, telemetry: { startRequestedAt: -200, promptBuildStartAt: -90.5, promptBuildEndAt: -80 } });
add('negative zero', { created: 0, updated: 0, telemetry: { startRequestedAt: 0, promptBuildStartAt: 0, promptBuildEndAt: -0 } });

// Each mark missing, null, text, or out of order.
for (const key of Object.keys(full)) {
  add(`without ${key}`, { telemetry: without(key) });
  add(`null ${key}`, { telemetry: { ...full, [key]: null } });
  add(`text ${key}`, { telemetry: { ...full, [key]: String(full[key]) } });
}
add('every pair reversed', {
  telemetry: { ...full, promptBuildEndAt: 1000, launchPreflightEndAt: 1000, processSpawnedAt: 1000, stdinWriteEndAt: 1000, startChatRunStartedAt: 900 },
});
add('equal marks give zero', {
  telemetry: { startRequestedAt: 1000, promptBuildStartAt: 2000, promptBuildEndAt: 2000, processSpawnStartedAt: 2000, processSpawnedAt: 2000 },
});
add('both starts null', { telemetry: { ...full, startChatRunStartedAt: null, startRequestedAt: null } });
add('start falls back to requested', { telemetry: without('startChatRunStartedAt') });
add('chat start null falls back', { telemetry: { ...full, startChatRunStartedAt: null } });
add('chat start text does not fall back', { telemetry: { ...full, startChatRunStartedAt: 'soon' } });
add('visible output falls back to first token', { telemetry: without('firstVisibleOutputAt') });
add('model event from first tool', {
  telemetry: without('firstModelEventAt'),
  events: [use(1900, 'a', 'Read', { startedAt: 1800 }), done(2100, 'a')],
});
add('model event from first token', { telemetry: without('firstModelEventAt') });
add('model event before start', { telemetry: { ...full, firstModelEventAt: 100 } });

// Phase anchor candidates.
for (const [label, marks] of [
  ['response only', { firstModelResponseAt: 5000 }],
  ['event only', { firstModelEventAt: 5000 }],
  ['token only', { firstTokenAt: 5000 }],
  ['earliest is token', { firstModelResponseAt: 6000, firstModelEventAt: 7000, firstTokenAt: 2000 }],
  ['negative ignored', { firstModelResponseAt: -1, firstModelEventAt: 4000 }],
  ['text ignored', { firstModelResponseAt: '10', firstModelEventAt: 4000 }],
  ['all unusable', { firstModelResponseAt: -1, firstModelEventAt: null, firstTokenAt: 'x' }],
  ['after the end', { firstTokenAt: 20000 }],
  ['at the end', { firstTokenAt: 11000 }],
  ['zero', { firstTokenAt: 0 }],
]) {
  add(`anchor ${label}`, { telemetry: { startRequestedAt: 1000, ...marks }, events: [use(6000, 'a', 'Read'), done(9000, 'a')] });
}

// Phase timing status.
const complete = {
  startRequestedAt: 1100, promptBuildStartAt: 1200, promptBuildEndAt: 1300,
  processSpawnStartedAt: 1400, processSpawnedAt: 1500, modelCallStartAt: 1600, firstTokenAt: 2000,
};
add('status complete', { telemetry: complete });
add('status complete with first event first', { telemetry: complete, events: [use(2100, 'a', 'Read')] });
add('status truncated downgrades complete', { telemetry: complete, events: [{ id: 5, ...use(2100, 'a', 'Read') }] });
add('status truncated stays partial', { telemetry: without('modelCallStartAt'), events: [{ id: 2, ...agent(2000, { type: 'text_delta' }) }] });
add('status truncated, nothing but the end', { events: [{ id: 0, event: 'start' }] });
add('status missing', { updated: undefined });
add('status counts null marks', {
  telemetry: { startRequestedAt: null, promptBuildStartAt: null, promptBuildEndAt: 'x', processSpawnStartedAt: false, processSpawnedAt: {}, modelCallStartAt: [], firstTokenAt: 4 },
});
add('only the first id counts', { telemetry: complete, events: [{ id: 1, event: 'start' }, { id: 9, event: 'end' }] });
add('fractional first id', { telemetry: complete, events: [{ id: 1.5, event: 'start' }] });

// Tools.
add('one tool', { events: [use(2000, 'a', 'Read'), done(4500, 'a')] });
add('tool without result', { telemetry: { firstTokenAt: 2000, startRequestedAt: 1000 }, events: [use(2500, 'a', 'Bash')] });
add('result without use', { events: [done(2500, 'a')] });
add('result before use time', { telemetry: { firstTokenAt: 1000 }, events: [use(5000, 'a', 'Read'), done(4000, 'a'), done(7000, 'a')] });
add('same id twice counts once', { events: [use(2000, 'a', 'Read'), use(2600, 'a', 'Read'), done(3000, 'a'), use(4000, 'a', 'Read'), done(4400, 'a')] });
add('earlier producer start wins', { events: [use(2000, 'a', 'Read'), use(2600, 'a', 'Read', { startedAt: 1500 }), done(3000, 'a')] });
add('later producer start loses', { events: [use(2000, 'a', 'Read'), use(2600, 'a', 'Read', { startedAt: 2500 }), done(3000, 'a')] });
add('producer start as text', { events: [use(2000, 'a', 'Read', { startedAt: '1500' }), done(3000, 'a')] });
add('producer start null', { events: [use(2000, 'a', 'Read', { startedAt: null }), done(3000, 'a')] });
add('producer start negative', { telemetry: { startRequestedAt: -900 }, events: [use(2000, 'a', 'Write', { startedAt: -100.5 }), done(3000, 'a')] });
add('producer start after result', { events: [use(2000, 'a', 'Write', { startedAt: 8000 }), done(3000, 'a')] });
add('id is a number', { events: [use(2000, 5, 'Read'), done(3000, 5)] });
add('id is missing', { events: [use(2000, undefined, 'Read'), done(3000, 'a')] });
add('result id is a number', { events: [use(2000, '5', 'Read'), done(3000, 5)] });
add('empty id', { events: [use(2000, '', 'Read'), done(3000, '')] });
add('tool without timestamp', { events: [use(undefined, 'a', 'Read'), done(3000, 'a')] });
add('tool with text timestamp', { events: [use('2000', 'a', 'Read'), done(3000, 'a')] });
add('tool with negative timestamp', { events: [use(-1, 'a', 'Read'), done(3000, 'a')] });
add('tool at time zero', { events: [use(0, 'a', 'Read'), done(3000, 'a')] });
add('result without timestamp', { telemetry: { firstTokenAt: 1000 }, events: [use(2000, 'a', 'Read'), done(null, 'a')] });
add('tool frames on another channel', { events: [{ event: 'stdout', data: { type: 'tool_use', id: 'a', name: 'Write' }, timestamp: 2000 }] });
for (const [label, data] of [['null', null], ['text', 'tool_use'], ['list', ['tool_use']], ['number', 3], ['absent', undefined]]) {
  add(`agent data ${label}`, { events: [agent(2000, data), { event: 'live_artifact', data, timestamp: 2500 }] });
}
add('overlapping tools', { telemetry: { firstTokenAt: 2000, startRequestedAt: 1900 }, events: [use(2000, 'a', 'Read'), use(2100, 'b', 'Read'), done(8000, 'a'), done(8100, 'b')] });
add('nested tools', { telemetry: { firstTokenAt: 1000 }, events: [use(2000, 'a', 'Read'), use(2100, 'b', 'Read'), done(2200, 'b'), done(9000, 'a')] });
add('fractional tool spans', { telemetry: { firstTokenAt: 1000.1 }, events: [use(2000.2, 'a', 'Read'), done(2000.7, 'a'), use(3000.1, 'b', 'Read'), done(3000.4, 'b')] });
add('tool before the anchor', { telemetry: { firstTokenAt: 9000 }, events: [use(2000, 'a', 'Read'), done(8000, 'a')] });
add('tool past the end', { telemetry: { firstTokenAt: 2000 }, events: [use(3000, 'a', 'Read'), done(99000, 'a')] });
add('stream wins when tools are short', { telemetry: { startRequestedAt: 1000, firstTokenAt: 1100 }, events: [use(1200, 'a', 'Read'), done(1300, 'a')] });
add('tool phase wins', { telemetry: { startRequestedAt: 1000, firstTokenAt: 1100 }, events: [use(1100, 'a', 'Read'), done(10900, 'a')] });
add('tool ties stream', { telemetry: { startRequestedAt: 1000, firstTokenAt: 1000 }, events: [use(1000, 'a', 'Read'), done(6000, 'a')] });
add('queue ties prompt', { updated: 11000, telemetry: { startRequestedAt: 6000, promptBuildStartAt: 1000, promptBuildEndAt: 6000 } });

// Every phase can be the bottleneck.
const phases = [
  ['queued', { startRequestedAt: 9000 }],
  ['prompt', { promptBuildStartAt: 1000, promptBuildEndAt: 9000 }],
  ['preflight', { launchPreflightStartAt: 1000, launchPreflightEndAt: 9000 }],
  ['spawn', { processSpawnStartedAt: 1000, processSpawnedAt: 9000 }],
  ['stdin', { stdinWriteStartAt: 1000, stdinWriteEndAt: 9000 }],
  ['init from stdin', { stdinWriteEndAt: 1000, firstModelResponseAt: 10000 }],
  ['init from model call', { modelCallStartAt: 1000, firstModelEventAt: 10000 }],
  ['init from spawn', { processSpawnedAt: 1000, firstTokenAt: 10000 }],
  ['init stdin null falls back', { stdinWriteEndAt: null, modelCallStartAt: 1000, firstTokenAt: 10000 }],
  ['stream', { firstTokenAt: 1500 }],
];
for (const [label, marks] of phases) add(`bottleneck ${label}`, { telemetry: marks });
add('bottleneck finalize only', {});

// Attempts and retries.
const retry = { startRequestedAt: 1000, attemptStartedAt: 5000, firstTokenAt: 5100 };
add('old attempt tool left open', { telemetry: retry, events: [use(2000, 'a', 'Read')] });
add('old attempt tool result late', { telemetry: retry, events: [use(2000, 'a', 'Read'), done(9000, 'a')] });
add('retry reuses id', { telemetry: retry, events: [use(2000, 'a', 'Read'), use(6000, 'a', 'Read'), done(6400, 'a')] });
add('retry reuses id, never closed', { telemetry: retry, events: [use(2000, 'a', 'Read'), use(6000, 'a', 'Read')] });
add('retry reuses id without a name', { telemetry: retry, events: [use(2000, 'a', 'Write'), use(6000, 'a', undefined), done(6400, 'a')] });
add('retry reuses id at the boundary', { telemetry: retry, events: [use(4999, 'a', 'Read'), use(5000, 'a', 'Read', { startedAt: 5200 }), done(9400, 'a')] });
add('same old attempt keeps first', { telemetry: retry, events: [use(2000, 'a', 'Read'), use(3000, 'a', 'Read'), done(9000, 'a')] });
add('attempt falls back to start', { telemetry: { startRequestedAt: 3000, firstTokenAt: 3000 }, events: [use(2000, 'a', 'Read'), done(9000, 'a'), use(2500, 'b', 'Read')] });
for (const [label, value] of [
  ['null', null], ['text number', '5000'], ['padded text', ' 5e3 '], ['hex text', '0x1388'], ['binary text', '0b1001110001000'], ['octal text', '0o11610'],
  ['word', 'later'], ['infinity word', 'inf'], ['Infinity', 'Infinity'], ['minus Infinity', '-Infinity'], ['empty text', ''], ['signed hex', '-0x10'], ['dot', '5000.'], ['underscore', '5_000'],
  ['false', false], ['true', true], ['object', {}], ['empty list', []], ['one item', [5000]], ['one text item', ['5000']], ['nested', [[5000]]], ['null item', [null]], ['true item', [true]], ['two items', [1, 2]], ['object item', [{}]],
]) {
  add(`attempt start ${label}`, { telemetry: { ...retry, attemptStartedAt: value }, events: [use(2000, 'a', 'Read'), use(6000, 'a', 'Read'), done(6400, 'a'), use(7000, 'b', 'Read')] });
  add(`chat start ${label} as attempt`, { telemetry: { startChatRunStartedAt: value, firstTokenAt: 1500 }, events: [use(2000, 'a', 'Read'), done(6400, 'a')] });
}
add('both attempt fallbacks null', { telemetry: { startRequestedAt: null, firstTokenAt: 1500 }, events: [use(2000, 'a', 'Read'), done(9400, 'a')] });

// Artifact writes.
for (const name of ['Write', 'Edit', 'MultiEdit', ' Write ', '\ufeffEdit\u00a0', '\u0085Write', 'write', 'NotebookEdit', '', '   ', 5, null]) {
  add(`artifact tool ${JSON.stringify(name)}`, { telemetry: complete, events: [use(3000, 'a', name), done(8000, 'a')] });
}
add('write never finishes', { telemetry: complete, events: [use(3000, 'a', 'Write')] });
add('write finished by a mark', { telemetry: { ...complete, firstArtifactWriteAt: 7000 }, events: [use(3000, 'a', 'Write')] });
add('write mark before start', { telemetry: { ...complete, firstArtifactWriteAt: 10 }, events: [use(3000, 'a', 'Write')] });
add('write mark text', { telemetry: { ...complete, firstArtifactWriteAt: '7000' }, events: [use(3000, 'a', 'Write')] });
add('write end beats mark', { telemetry: { ...complete, firstArtifactWriteAt: 7000 }, events: [use(3000, 'a', 'Write'), done(3500, 'a')] });
add('mark without a write tool', { telemetry: { ...complete, firstArtifactWriteAt: 7000 } });
for (const [label, live] of [
  ['channel', { event: 'live_artifact', data: {}, timestamp: 3500 }],
  ['agent type', agent(3500, { type: 'live_artifact' })],
  ['no timestamp', { event: 'live_artifact', data: {} }],
  ['artifact event', agent(3500, { type: 'artifact' })],
]) {
  add(`live artifact ${label}`, { telemetry: complete, events: [use(3000, 'a', 'Write'), live, use(6000, 'b', 'Read')] });
  add(`live artifact ${label}, null mark`, { telemetry: { ...complete, firstArtifactWriteAt: null }, events: [use(3000, 'a', 'Write'), live, done(6000, 'zz')] });
}
add('live artifact takes a later activity', { telemetry: complete, events: [use(3000, 'a', 'Write'), { event: 'live_artifact', timestamp: 3100 }, use(6000, 'b', 'Read'), done(7000, 'b')] });
add('live artifact, activity goes backwards', { telemetry: complete, events: [use(6000, 'a', 'Write'), use(3000, 'b', 'Read'), { event: 'live_artifact', timestamp: 3100 }] });
add('other write tool closes first', { telemetry: complete, events: [use(3000, 'a', 'Write'), use(3200, 'b', 'Edit'), done(4000, 'b'), done(8000, 'a')] });
add('first write closes before it began', { telemetry: complete, events: [use(3000, 'a', 'Write', { startedAt: 9000 }), use(3200, 'b', 'Edit'), done(4000, 'b')] });
add('name kept when re-sent without one', { telemetry: complete, events: [use(3000, 'a', 'Write'), use(3200, 'a', ''), done(4000, 'a')] });
add('renamed to a read', { telemetry: complete, events: [use(3000, 'a', 'Write'), use(3200, 'a', 'Read'), done(4000, 'a')] });

// Seeded combinations.
let seed = 0x5eed;
function random() {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = (list) => list[Math.floor(random() * list.length)];
const time = () => {
  const roll = random();
  if (roll < 0.03) return null;
  if (roll < 0.05) return String(Math.floor(random() * 12000));
  if (roll < 0.06) return -Math.floor(random() * 100);
  const value = Math.floor(random() * 12000);
  return random() < 0.2 ? value + pick([0.25, 0.5, 0.75]) : value;
};
const marks = [...Object.keys(full), 'attemptStartedAt', 'firstArtifactWriteAt', 'finalizeStartAt'];
// Usage reports in several providers' shapes: timing must ignore them all.
const usages = [
  { type: 'usage', usage: { input_tokens: 12, output_tokens: 4, cache_read_input_tokens: 3 } },
  { type: 'usage', usage: { prompt_tokens: 9, completion_tokens: '2', prompt_tokens_details: { cached_tokens: 1 } } },
  { type: 'request_usage', usage: { inputTokens: 5, outputTokens: 1 }, durationMs: 40 },
  { type: 'text_delta', delta: 'a made up line' },
  { type: 'thinking_delta', delta: 'thinking' },
];
function randomEvents() {
  const events = [];
  let clock = Math.floor(random() * 3000);
  const length = Math.floor(random() * 12);
  for (let i = 0; i < length; i += 1) {
    clock += Math.floor(random() * 1500) - (random() < 0.1 ? 1500 : 0);
    let timestamp = random() < 0.2 ? clock + 0.5 : clock;
    if (random() < 0.04) timestamp = pick([undefined, null, '4000', -5]);
    const roll = random();
    const id = pick(['t0', 't1', 't2', 't3']);
    if (roll < 0.4) {
      const extra = random() < 0.25 ? { startedAt: pick([clock - 700, clock + 700, clock - 0.5, 'x', null]) } : {};
      events.push(use(timestamp, id, pick(['Write', 'Edit', 'MultiEdit', 'Read', 'Bash', undefined]), extra));
    } else if (roll < 0.75) {
      events.push(done(timestamp, id, random() < 0.2 ? { isError: true } : {}));
    } else if (roll < 0.8) {
      events.push(pick([{ event: 'live_artifact', data: {}, timestamp }, agent(timestamp, { type: 'live_artifact' }), agent(timestamp, { type: 'artifact' })]));
    } else if (roll < 0.9) {
      events.push(agent(timestamp, pick(usages)));
    } else {
      events.push({ event: pick(['start', 'stdout', 'stderr', 'diagnostic', 'end']), data: { chunk: 'x' }, timestamp });
    }
  }
  if (events.length > 0 && random() < 0.12) events[0] = { ...events[0], id: 17 };
  return events;
}
for (let n = 0; n < 200; n += 1) {
  let telemetry;
  if (random() < 0.9) {
    telemetry = {};
    const density = pick([0.2, 0.5, 0.85, 1]);
    // Half of the cases keep the marks in order, as a real run does.
    const ordered = random() < 0.5;
    let at = 1000;
    for (const key of marks) {
      if (random() >= density) continue;
      at += Math.floor(random() * 700);
      telemetry[key] = ordered ? at : time();
    }
    if (random() < 0.3) telemetry.attemptStartedAt = Math.floor(random() * 6000);
  }
  add(`seeded ${n}`, {
    created: random() < 0.03 ? undefined : pick([0, 500, 1000]),
    updated: random() < 0.04 ? undefined : Math.floor(random() * 6000) + pick([4000, 9000, 14000]),
    telemetry,
    events: randomEvents(),
  });
}

mkdirSync(dirname(target), { recursive: true });
const body = cases.map((entry) => JSON.stringify(entry)).join(',\n');
writeFileSync(target, `{"cases":[\n${body}\n]}\n`);
console.log(`${cases.length} cases, ${Buffer.byteLength(body)} bytes`);
