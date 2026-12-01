#!/usr/bin/env node
// Golden answers of the engine's usage scan on made-up run events, for the Rust port (card OD-B8):
//   node tools/parity/usage-golden.mjs     writes crates/spekin-server/src/runs/golden/usage.json
//   cargo test -p spekin-server --lib runs::usage
// Needs the engine built (vendor/open-design/apps/daemon/dist). Only the keys a run's status shows
// are kept; a key the engine leaves undefined is absent.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const engine = resolve(root, 'vendor/open-design/apps/daemon/dist/run-analytics-observability.js');
const goldenFile = resolve(root, 'crates/spekin-server/src/runs/golden/usage.json');
const { scanRunEventsForUsageAnalytics } = await import(pathToFileURL(engine).href);

const KEYS = [
  'input_tokens_effective',
  'cache_read_input_tokens',
  'cache_creation_input_tokens',
  'uncached_input_tokens',
  'cache_hit_ratio',
  'first_call_input_tokens',
  'first_call_cache_read_input_tokens',
  'first_call_cache_hit_ratio',
  'thought_tokens',
  'cache_token_source',
];

const cases = [];

/** One case. An event given without an id or a timestamp gets one from its place in the list. */
function add(name, events) {
  if (cases.some((one) => one.name === name)) throw new Error('two cases named ' + name);
  const input = JSON.parse(
    JSON.stringify(events.map((event, at) => ({ id: at + 1, timestamp: 1000 + at * 10, ...event }))),
  );
  // The requested model only changes how far the engine reads for the model's name.
  const answers = [undefined, 'default', 'model-a'].map((model) => {
    const found = scanRunEventsForUsageAnalytics(input, model, 0);
    const kept = {};
    for (const key of KEYS) if (found[key] !== undefined) kept[key] = found[key];
    return JSON.stringify(kept);
  });
  if (new Set(answers).size !== 1) throw new Error('the requested model changes the answer: ' + name);
  cases.push({ name, input, expected: JSON.parse(answers[0]) });
}

const agent = (data) => ({ event: 'agent', data });
const usage = (fields, more = {}) => agent({ type: 'usage', usage: fields, ...more });
const status = (more) => agent({ type: 'status', label: 'initializing', ...more });
const total = (totalTokens, fields = {}) =>
  usage({ total_tokens: totalTokens, ...fields }, { usageScope: 'sessionCumulative' });
/** A whole frame whose figures all follow from one number, so a case shows which frame won. */
const full = (n) => ({
  input_tokens: n,
  output_tokens: n + 1,
  cache_read_input_tokens: n / 2,
  cache_creation_input_tokens: n / 4,
  thought_tokens: n + 2,
});

// Which events count at all.
add('no events', []);
add('no usage events', [{ event: 'start', data: {} }, agent({ type: 'text_delta', delta: 'hi' })]);
add('usage on another event name', [{ event: 'stdout', data: { type: 'usage', usage: full(100) } }]);
add('event name is case sensitive', [{ event: 'Agent', data: { type: 'usage', usage: full(100) } }]);
add('data missing or not an object', [
  { event: 'agent' },
  agent(null),
  agent('usage'),
  agent(7),
  agent(true),
  agent([{ type: 'usage', usage: full(10) }]),
]);
add('type is not the text usage', [
  agent({ type: 'Usage', usage: full(10) }),
  agent({ type: ['usage'], usage: full(20) }),
  agent({ usage: full(30) }),
  agent({ type: 'request_usage', requestId: 'r1', usage: full(40) }),
]);

// The two accounting conventions.
add('anthropic whole frame', [usage(full(1000))]);
add('anthropic read only', [usage({ input_tokens: 10, output_tokens: 2, cache_read_input_tokens: 90 })]);
add('anthropic creation only', [usage({ input_tokens: 10, cache_creation_input_tokens: 30 })]);
add('anthropic zero cache', [
  usage({ input_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }),
]);
add('openai inclusive', [
  usage({ prompt_tokens: 1000, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 300 } }),
]);
add('openai read equals input', [usage({ input_tokens: 300, cached_input_tokens: 300 })]);
add('openai read above input is additive', [usage({ input_tokens: 3, cached_input_tokens: 300 })]);
add('openai additive with creation', [
  usage({ input_tokens: 3, cached_read_tokens: 300, cached_write_tokens: 7 }),
]);
add('openai inclusive with creation', [
  usage({ input_tokens: 500, cachedReadTokens: 100, cachedWriteTokens: 50 }),
]);
add('openai creation only', [usage({ input_tokens: 5, cache_creation_tokens: 50 })]);
add('openai zero input zero read', [usage({ input_tokens: 0, cache_read_tokens: 0 })]);
add('openai zero input some read', [usage({ input_tokens: 0, cache_read_tokens: 12 })]);
add('anthropic zero input zero read', [usage({ input_tokens: 0, cache_read_input_tokens: 0 })]);
add('input without cache', [usage({ input_tokens: 42, output_tokens: 1 })]);
add('zero input without cache', [usage({ input_tokens: 0 })]);
add('anthropic cache without input', [
  usage({ cache_read_input_tokens: 9, cache_creation_input_tokens: 8 }),
]);
add('openai cache without input', [usage({ cached_input_tokens: 9 })]);
add('output only', [usage({ output_tokens: 9 })]);
add('thought only', [usage({ reasoning_tokens: 9 })]);
add('total only', [usage({ total_tokens: 9 })]);
add('repeating ratios', [usage({ input_tokens: 3, cached_input_tokens: 1 })]);
add('tiny ratio', [usage({ input_tokens: 3000000, cached_input_tokens: 7 })]);
add('fractional figures', [
  usage({ input_tokens: 10.5, cache_read_input_tokens: 0.25, cache_creation_input_tokens: 0.1 }),
]);
add('fractions that do not add exactly', [
  usage({ input_tokens: 0.1, cache_read_input_tokens: 0.2, cache_creation_input_tokens: 0.3 }),
]);
add('sum overflows to infinity', [
  usage({ input_tokens: 1e308, cache_read_input_tokens: 1e308, thought_tokens: 1e308 }),
]);
add('largest safe integers', [
  usage({ input_tokens: 9007199254740991, cached_input_tokens: 4503599627370496 }),
]);

// Every alias, alone and beside an input figure.
const ALIASES = {
  input: ['input_tokens', 'prompt_tokens', 'inputTokens'],
  output: ['output_tokens', 'completion_tokens', 'outputTokens'],
  total: ['total_tokens', 'totalTokens'],
  thought: ['thought_tokens', 'thoughtTokens', 'reasoning_tokens', 'reasoning_output_tokens'],
  anthropicRead: ['cache_read_input_tokens', 'cacheReadInputTokens'],
  otherRead: ['cached_input_tokens', 'cache_read_tokens', 'cached_read_tokens', 'cachedReadTokens'],
  anthropicWrite: ['cache_creation_input_tokens', 'cache_write_input_tokens', 'cacheCreationInputTokens'],
  otherWrite: ['cached_write_tokens', 'cachedWriteTokens', 'cache_creation_tokens', 'cacheCreationTokens'],
};
for (const [family, keys] of Object.entries(ALIASES)) {
  for (const key of keys) {
    const base = family === 'input' ? { cache_read_tokens: 20 } : { input_tokens: 80 };
    add('alias ' + key, [usage({ ...base, [key]: 200 })]);
  }
  if (keys.length > 1) {
    // The first listed alias wins; a bad value falls through to the next.
    const inOrder = Object.fromEntries(keys.map((key, at) => [key, 100 + at]).reverse());
    add('alias order ' + family, [usage({ input_tokens: 80, ...inOrder })]);
    add('alias fall through ' + family, [usage({ input_tokens: 80, ...inOrder, [keys[0]]: '100' })]);
  }
}

// The two nested aliases and where they rank.
add('nested creation', [usage({ input_tokens: 5, cache_creation: { input_tokens: 11 } })]);
add('flat creation beats nested', [
  usage({ input_tokens: 5, cacheCreationInputTokens: 3, cache_creation: { input_tokens: 11 } }),
]);
add('nested creation beats other write', [
  usage({ input_tokens: 5, cached_write_tokens: 3, cache_creation: { input_tokens: 11 } }),
]);
add('other read beats nested openai', [
  usage({ input_tokens: 50, cached_input_tokens: 4, prompt_tokens_details: { cached_tokens: 9 } }),
]);
add('anthropic read beats the others', [
  usage({
    input_tokens: 50,
    cache_read_input_tokens: 1,
    cached_input_tokens: 4,
    prompt_tokens_details: { cached_tokens: 9 },
  }),
]);
add('anthropic write with openai read', [
  usage({ input_tokens: 50, cached_input_tokens: 4, cache_write_input_tokens: 2 }),
]);
const SHAPES = [null, false, 0, 'text', '', [], [{ cached_tokens: 3, input_tokens: 3 }], {}, 8];
SHAPES.forEach((shape, at) => {
  add('nested containers of shape ' + at, [
    usage({ input_tokens: 5, prompt_tokens_details: shape, cache_creation: shape }),
  ]);
});
add('nested figures of the wrong type', [
  usage({ input_tokens: 5, prompt_tokens_details: { cached_tokens: '3' }, cache_creation: { input_tokens: -1 } }),
]);
add('nested one level too deep', [
  usage({ input_tokens: 5, prompt_tokens_details: { cached_tokens: { value: 3 } } }),
]);

// Values that are not a figure.
const BAD = ['10', '', null, true, false, -1, -0.5, {}, [], [4], { value: 4 }];
BAD.forEach((bad, at) => {
  add('bad value ' + at + ' everywhere', [
    usage({
      input_tokens: bad,
      output_tokens: bad,
      total_tokens: bad,
      thought_tokens: bad,
      cache_read_input_tokens: bad,
      cached_input_tokens: bad,
      cache_creation_input_tokens: bad,
      cached_write_tokens: bad,
    }),
  ]);
  add('bad value ' + at + ' filled by an earlier frame', [
    usage(full(64)),
    usage({ input_tokens: bad, cache_read_input_tokens: bad, thought_tokens: bad }),
  ]);
});

// Where the figures are: usage, else modelUsage.
const HOLDERS = [undefined, null, false, 0, '', 'text', 5, true, [], [full(8)], {}];
HOLDERS.forEach((holder, at) => {
  add('usage of shape ' + at + ' with modelUsage', [
    agent({ type: 'usage', usage: holder, modelUsage: full(400) }),
  ]);
  add('modelUsage of shape ' + at, [agent({ type: 'usage', modelUsage: holder }), usage(full(40))]);
  add('first usage of shape ' + at, [usage(holder), usage(full(40))]);
  add('last usage of shape ' + at, [usage(full(40)), usage(holder)]);
});

// First call against the merged last figures.
add('two calls', [usage(full(100)), usage(full(1000))]);
add('three calls', [usage(full(100)), usage(full(200)), usage(full(300))]);
add('first call has no input', [usage({ cache_read_input_tokens: 4 }), usage(full(100))]);
add('first call has input and no cache', [usage({ input_tokens: 9 }), usage(full(100))]);
add('first call read without creation', [usage({ input_tokens: 9, cached_input_tokens: 90 }), usage(full(8))]);
add('first call creation without read', [usage({ input_tokens: 9, cache_creation_input_tokens: 90 })]);
add('first call is not usage', [status({}), { event: 'stdout', data: { type: 'usage', usage: full(1) } }, usage(full(50))]);

// The reverse merge.
add('later frame wins', [usage(full(100)), usage(full(900))]);
add('gaps filled from older frames', [
  usage(full(100)),
  usage({ output_tokens: 7 }),
  usage({ input_tokens: 600 }),
]);
add('cache from an older frame', [
  usage({ cache_read_input_tokens: 70, cache_creation_input_tokens: 30 }),
  usage({ input_tokens: 5, output_tokens: 6 }),
]);
add('trailing cache only frame', [
  usage({ input_tokens: 5, output_tokens: 6 }),
  usage({ cache_read_input_tokens: 70 }),
]);
add('stops once complete', [
  usage({ thought_tokens: 11 }),
  usage({ input_tokens: 5, output_tokens: 6, cache_read_input_tokens: 1, cache_creation_input_tokens: 2 }),
]);
add('stays open without output', [
  usage({ thought_tokens: 11 }),
  usage({ input_tokens: 5, cache_read_input_tokens: 1, cache_creation_input_tokens: 2 }),
]);
add('stays open without creation', [
  usage({ thought_tokens: 11, cache_creation_input_tokens: 4 }),
  usage({ input_tokens: 5, output_tokens: 6, cache_read_input_tokens: 1 }),
]);
add('complete over several frames then stops', [
  usage({ thought_tokens: 11 }),
  usage({ input_tokens: 5 }),
  usage({ output_tokens: 6 }),
  usage({ cache_read_input_tokens: 1 }),
  usage({ cache_creation_input_tokens: 2 }),
]);
add('source comes from the newest frame with one: openai', [
  usage({ input_tokens: 100, cache_read_input_tokens: 10 }),
  usage({ cached_write_tokens: 5 }),
]);
add('source comes from the newest frame with one: anthropic', [
  usage({ input_tokens: 100, cached_input_tokens: 10 }),
  usage({ cache_creation_input_tokens: 5 }),
]);
add('source from an older frame', [
  usage({ cached_input_tokens: 10 }),
  usage({ input_tokens: 100, output_tokens: 1 }),
]);
add('events out of time order', [
  { ...usage(full(100)), id: 9, timestamp: 9000 },
  { ...usage({ input_tokens: 7 }), id: 2, timestamp: 100 },
  { ...usage({ thought_tokens: 3 }), id: 1, timestamp: null },
]);
add('no timestamps', [{ ...usage(full(100)), timestamp: undefined }]);
add('model named between frames', [
  usage({ cache_creation_input_tokens: 3 }),
  status({ model: 'model-b' }),
  usage(full(10), { model: 'model-c', provider: 'maker' }),
  status({ detail: 'model-d' }),
]);

// Session-cumulative totals: a lower snapshot after a higher one is left out.
add('cumulative lower total is stale', [total(100, full(10)), total(50, full(1000))]);
add('cumulative equal total counts', [total(100, full(10)), total(100, full(1000))]);
add('cumulative higher total counts', [total(100, full(10)), total(101, full(1000))]);
add('cumulative zero total counts', [total(0, full(10))]);
add('cumulative stale in the middle', [
  total(100, { input_tokens: 10 }),
  total(40, full(1000)),
  total(120, { output_tokens: 2 }),
]);
add('cumulative stale keeps the greatest', [total(100, full(10)), total(40, full(20)), total(60, full(30))]);
add('stale frame still opens the turn', [
  total(100, { thought_tokens: 1 }),
  total(5, full(1000)),
]);
add('stale first call', [total(100), total(5, full(1000)), total(101, { output_tokens: 3 })]);
add('cumulative without total counts', [
  total(100, full(10)),
  usage({ input_tokens: 77 }, { usageScope: 'sessionCumulative' }),
]);
add('cumulative with a bad total counts', [total(100, full(10)), total('5', full(1000))]);
add('cumulative with a negative total counts', [total(100, full(10)), total(-5, full(1000))]);
add('cumulative by the other total alias', [
  total(100, full(10)),
  usage({ ...full(1000), totalTokens: 3 }, { usageScope: 'sessionCumulative' }),
]);
add('unmarked lower total counts', [total(100, full(10)), usage({ total_tokens: 1, ...full(1000) })]);
add('unmarked total does not raise the mark', [usage({ total_tokens: 500 }), total(100, full(10))]);
add('other scope counts', [
  total(100, full(10)),
  usage({ total_tokens: 1, ...full(1000) }, { usageScope: 'turn' }),
]);
add('cumulative modelUsage is never stale', [
  total(100, full(10)),
  agent({ type: 'usage', usageScope: 'sessionCumulative', modelUsage: { total_tokens: 1, ...full(1000) } }),
]);
for (const [at, holder] of ['text', 3, true, [], {}].entries()) {
  add('cumulative usage of shape ' + at, [
    total(100, full(10)),
    agent({
      type: 'usage',
      usageScope: 'sessionCumulative',
      usage: holder,
      modelUsage: { total_tokens: 1, ...full(1000) },
    }),
  ]);
}
const between = (name, ...middle) => add(name, [total(100, full(10)), ...middle, total(50, full(1000))]);
between('a new session resets the mark', status({ sessionId: 's2' }));
add('the same session keeps the mark', [
  status({ sessionId: 's1' }),
  total(100, full(10)),
  status({ sessionId: 's1' }),
  total(50, full(1000)),
]);
add('back to an earlier session resets', [
  status({ sessionId: 's1' }),
  status({ sessionId: 's2' }),
  total(100, full(10)),
  status({ sessionId: 's1' }),
  total(50, full(1000)),
]);
[null, false, 0, ''].forEach((id, at) => {
  between('a falsy session id ' + at + ' keeps the mark', status({ sessionId: id }));
  add('a falsy session id ' + at + ' does not replace the session', [
    status({ sessionId: 's1' }),
    total(100, full(10)),
    status({ sessionId: id }),
    status({ sessionId: 's1' }),
    total(50, full(1000)),
  ]);
});
const IDS = [
  [1, 1],
  [1, '1'],
  [2, 3],
  [true, true],
  [true, 1],
  ['a', 'A'],
  [{}, {}],
  [[], []],
  [{ a: 1 }, { a: 1 }],
  [1.5, 1.5],
];
IDS.forEach(([one, two], at) => {
  add('session ids pair ' + at, [
    status({ sessionId: one }),
    total(100, full(10)),
    status({ sessionId: two }),
    total(50, full(1000)),
  ]);
});
between('session id on another status label', agent({ type: 'status', label: 'other', sessionId: 's2' }));
between('session id on a non status event', agent({ type: 'text_delta', sessionId: 's2' }));
between('session id on a non agent event', { event: 'status', data: { type: 'status', sessionId: 's2' } });
add('session id on the usage frame itself', [
  total(100, full(10)),
  agent({ type: 'usage', usageScope: 'sessionCumulative', sessionId: 's2', usage: { total_tokens: 50, ...full(1000) } }),
]);

// Seeded combinations of all of the above.
let seed = 0x0dbb8;
function random() {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = (list) => list[Math.floor(random() * list.length)];
const FIGURES = [0, 1, 2, 3, 7, 10, 64, 99, 100, 101, 1000, 4096, 123457, 0.5, 2.75];
const figure = () => (random() < 0.82 ? pick(FIGURES) : pick(BAD));
const KEY_POOL = Object.values(ALIASES).flat();
function randomFields() {
  const fields = {};
  // Lean to the common names, so frames often complete one another.
  const count = Math.floor(random() * 6);
  for (let i = 0; i < count; i += 1) {
    const family = pick(Object.values(ALIASES));
    fields[random() < 0.5 ? family[0] : pick(KEY_POOL)] = figure();
  }
  if (random() < 0.12) fields.prompt_tokens_details = random() < 0.8 ? { cached_tokens: figure() } : pick(SHAPES);
  if (random() < 0.12) fields.cache_creation = random() < 0.8 ? { input_tokens: figure() } : pick(SHAPES);
  return fields;
}
function randomEvent() {
  const roll = random();
  if (roll < 0.1) return status({ sessionId: pick(['s1', 's2', 's1', '', 0, 4, null]) });
  if (roll < 0.14) return pick([agent(null), agent({ type: 'text_delta' }), { event: 'stderr', data: { type: 'usage', usage: full(5) } }]);
  const data = { type: 'usage' };
  const where = random();
  if (where < 0.82) data.usage = randomFields();
  else if (where < 0.9) data.modelUsage = randomFields();
  else {
    data.usage = pick(HOLDERS);
    data.modelUsage = randomFields();
  }
  if (random() < 0.4) {
    data.usageScope = 'sessionCumulative';
    if (data.usage && typeof data.usage === 'object' && !Array.isArray(data.usage) && random() < 0.8) {
      data.usage.total_tokens = pick(FIGURES);
    }
  }
  if (random() < 0.1) data.model = 'model-e';
  return { event: 'agent', data, timestamp: pick([0, 5, 500, 50000, null]) };
}
for (let i = 0; i < 280; i += 1) {
  const length = 1 + Math.floor(random() * 7);
  add('seeded ' + i, Array.from({ length }, randomEvent));
}

mkdirSync(dirname(goldenFile), { recursive: true });
// One case a line: the Rust test reads each event's text as a journal line.
const text = '{"cases":[\n' + cases.map((one) => JSON.stringify(one)).join(',\n') + '\n]}\n';
writeFileSync(goldenFile, text);
console.log(cases.length + ' cases, ' + Buffer.byteLength(text) + ' bytes');
