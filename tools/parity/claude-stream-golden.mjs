#!/usr/bin/env node
// Golden answers of the engine's Claude Code stream-json parser, for the Rust port (card OD-B9):
//   node tools/parity/claude-stream-golden.mjs   writes crates/spekin-server/src/runs/golden/claude_stream.json
//   cargo test -p spekin-server --release claude_stream
// Needs the engine built (vendor/open-design/apps/daemon/dist). It feeds the compiled parser
// (dist/runtimes/claude-stream.js) the six verbatim Claude CLI recordings, the live-proof mock
// claude's real output (tools/e2e/live/mock/claude.mjs, run in a temporary folder with its waits cut
// to nothing and its random ids numbered) and many made-up frames, each whole, a line at a time and
// cut at random byte offsets (inside UTF-8 characters too), then flush().
//
// The clock: the parser stamps Date.now() on a tool call's start. Here it reads
// 1_700_000_000_000 + i while chunk i is fed, and 1_700_000_000_000 + (number of chunks) during
// flush(); the Rust test passes the same number to feed() and flush(), so the stamps agree however
// often the parser reads the clock.
//
// It also records stampToolTiming (dist/runtimes/tool-timing.js) and boundPersistedAgentEvent /
// serializeRunEventsForStorage (dist/runtimes/run-event-payload-budget.js). A long string in a
// recorded event is written as {"$rep":[unit,count]} (unit repeated count times) and both sides
// expand it; an answer over 4000 bytes is kept as its SHA-256 and length.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const dist = resolve(root, 'vendor/open-design/apps/daemon/dist/runtimes');
const recordings = resolve(root, 'vendor/open-design/apps/daemon/tests/fixtures/claude-cli-recordings');
const mockClaude = resolve(root, 'tools/e2e/live/mock/claude.mjs');
const goldenFile = resolve(root, 'crates/spekin-server/src/runs/golden/claude_stream.json');
const load = (name) => import(pathToFileURL(resolve(dist, name)).href);
const { createClaudeStreamHandler } = await load('claude-stream.js');
const { stampToolTiming } = await load('tool-timing.js');
const { boundPersistedAgentEvent, serializeRunEventsForStorage } = await load('run-event-payload-budget.js');

const BASE = 1_700_000_000_000;
const LONE_SURROGATE = /\\u[dD][89abAB][0-9a-fA-F]{2}|\\u[dD][c-fC-F][0-9a-fA-F]{2}/;

let seed = 20261204;
/** mulberry32: the same cases on every run. */
function random() {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = (list) => list[Math.floor(random() * list.length)];
const int = (lo, hi) => lo + Math.floor(random() * (hi - lo + 1));

const inputs = [];
const inputAt = new Map();
/** Each stream case's events in full, for the timing and storage cases made from them. */
const rawEvents = new Map();
const stream = [];
const names = new Set();
function unique(name) {
  if (names.has(name)) throw new Error('two cases named ' + name);
  names.add(name);
}

/** The events the daemon's parser emits for these bytes, cut before each offset in cuts. */
function runStream(bytes, cuts, suppress) {
  const events = [];
  let clock = BASE;
  const handler = createClaudeStreamHandler((event) => events.push(JSON.stringify(event)), {
    suppressHtmlArtifactsAfterFileWrite: suppress,
    now: () => clock,
  });
  const ends = [...cuts, bytes.length];
  let from = 0;
  ends.forEach((end, i) => {
    clock = BASE + i;
    handler.feed(Buffer.from(bytes.subarray(from, end)).toString('utf8'));
    from = end;
  });
  clock = BASE + ends.length;
  handler.flush();
  for (const text of events) if (LONE_SURROGATE.test(text)) throw new Error('lone surrogate in ' + text.slice(0, 200));
  return events.map((text) => JSON.parse(text));
}

/** A long run of one short unit, as {"$rep":[unit,count]}; text as {"$cat":[parts]}. */
function squeeze(text) {
  const parts = [];
  let last = 0;
  for (const found of text.matchAll(/(.{1,16}?)\1{63,}/gsu)) {
    if (found.index > last) parts.push(text.slice(last, found.index));
    parts.push({ $rep: [found[1], found[0].length / found[1].length] });
    last = found.index + found[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts.length === 1 && typeof parts[0] === 'string' ? parts[0] : { $cat: parts };
}
/** Every string in a value squeezed (keys stay as they are). */
function squeezeAll(value) {
  if (typeof value === 'string') return value.length > 1000 ? squeeze(value) : value;
  if (Array.isArray(value)) return value.map(squeezeAll);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, squeezeAll(v)]));
  return value;
}
/** An event as the golden keeps it: whole, or its SHA-256 and length when it is long. */
function kept(text) {
  if (text.length <= 4000) return JSON.parse(text);
  return { $sha: createHash('sha256').update(text, 'utf8').digest('hex'), bytes: Buffer.byteLength(text) };
}

function addStream(name, bytes, cuts, suppress = true) {
  unique(name);
  const key = Buffer.from(bytes).toString('base64');
  if (!inputAt.has(key)) {
    inputAt.set(key, inputs.length);
    const asText = Buffer.from(bytes).toString('utf8');
    const valid = Buffer.from(asText, 'utf8').equals(Buffer.from(bytes));
    const input = valid ? squeeze(asText) : { b64: key };
    if (valid && expanded(input) !== asText) throw new Error('squeeze lost text in ' + name);
    inputs.push(input);
  }
  const events = runStream(bytes, cuts, suppress);
  rawEvents.set(name, events);
  stream.push({ name, input: inputAt.get(key), cuts, suppress, events: events.map((event) => kept(JSON.stringify(event))) });
}

function lineCuts(bytes) {
  const cuts = [];
  for (let i = 0; i < bytes.length - 1; i += 1) if (bytes[i] === 10) cuts.push(i + 1);
  return cuts;
}

/** Random cut offsets; about half of them inside a multi-byte UTF-8 character when there is one. */
function randomCuts(bytes, count) {
  const inside = [];
  for (let i = 1; i < bytes.length; i += 1) if ((bytes[i] & 0xc0) === 0x80) inside.push(i);
  const cuts = new Set();
  for (let i = 0; i < count; i += 1) {
    if (inside.length && random() < 0.5) cuts.add(pick(inside));
    else cuts.add(int(1, Math.max(1, bytes.length - 1)));
  }
  return [...cuts].filter((cut) => cut > 0 && cut < bytes.length).sort((a, b) => a - b);
}

/** Every way one input is fed: whole (with and without the HTML-echo option), by line, at random cuts. */
function addAllWays(name, bytes, randomSets = 3, perByte = false, lite = false) {
  addStream(name + ' / whole', bytes, []);
  if (!lite) {
    addStream(name + ' / whole, echo option off', bytes, [], false);
    addStream(name + ' / by line', bytes, lineCuts(bytes));
  }
  for (let i = 0; i < randomSets; i += 1) {
    addStream(name + ' / cut ' + i, bytes, randomCuts(bytes, int(2, 40)), random() < 0.85);
  }
  if (perByte) {
    addStream(name + ' / byte by byte', bytes, Array.from({ length: bytes.length - 1 }, (_, i) => i + 1));
  }
}

// 1. The verbatim CLI recordings.
for (const file of readdirSync(recordings).filter((f) => f.endsWith('.jsonl')).sort()) {
  addAllWays('recording ' + file, readFileSync(join(recordings, file)), 4);
}

// 2. The live-proof mock claude, each mode, captured from its real stdout.
const work = mkdtempSync(join(tmpdir(), 'spekin-claude-golden-'));
const preload = join(work, 'preload.mjs');
writeFileSync(
  preload,
  [
    "import crypto from 'node:crypto';",
    "import { syncBuiltinESMExports } from 'node:module';",
    'let n = 0;',
    "crypto.randomUUID = () => '00000000-0000-4000-8000-' + String((n += 1)).padStart(12, '0');",
    'syncBuiltinESMExports();',
    'const later = globalThis.setTimeout;',
    '// Keep the 5 s wait for the prompt; every other wait (the text pacing) becomes 0.',
    'globalThis.setTimeout = (fn, ms, ...rest) => later(fn, ms >= 5000 ? ms : 0, ...rest);',
  ].join('\n'),
);
const PROMPTS = {
  v1: 'Make a page',
  v2: 'Make a page [mock:v2]',
  md: 'Make a page [mock:md]',
  slow: 'Make a page [mock:slow]',
  stopwrite: 'Make a page [mock:stopwrite]',
  fail: 'Make a page [mock:fail]',
  failwrite: 'Make a page [mock:failwrite]',
  planning: '[spekin:planning:start]\nThe idea:\n"""\nA budget tracker for site packages\n"""\n- Q1: The cost lead\n',
};
const FIXED_DIR = '/tmp/spekin-mock-claude';
for (const [mode, prompt] of Object.entries(PROMPTS)) {
  const cwd = join(work, mode);
  mkdirSync(cwd);
  const line = JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: prompt }] } }) + '\n';
  const run = spawnSync(
    process.execPath,
    ['--import', pathToFileURL(preload).href, mockClaude, '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'],
    { cwd, input: line, env: { ...process.env, OD_MOCKS_DELTA_MS: '0' }, maxBuffer: 64 * 1024 * 1024 },
  );
  if (run.error) throw run.error;
  let text = run.stdout.toString('utf8');
  for (const dir of [realpathSync(cwd), cwd]) text = text.split(dir).join(FIXED_DIR);
  if (mode !== 'fail' && mode !== 'failwrite' && !text.includes('"result"')) {
    throw new Error('mock claude ' + mode + ' wrote no result: ' + run.stderr.toString().slice(0, 400));
  }
  addAllWays('mock claude ' + mode, Buffer.from(text, 'utf8'), 2);
}
rmSync(work, { recursive: true, force: true });

// 3. Made-up frames for every branch.
const se = (event, more = {}) => ({ type: 'stream_event', event, session_id: 'sess-1', parent_tool_use_id: null, ...more });
const start = (id, more = {}) => se({ type: 'message_start', message: { id, type: 'message', role: 'assistant', content: [] }, ...more });
const blockStart = (index, content_block) => se({ type: 'content_block_start', index, content_block });
const textBlock = (index) => blockStart(index, { type: 'text', text: '' });
const text = (index, value) => se({ type: 'content_block_delta', index, delta: { type: 'text_delta', text: value } });
const think = (index, value) => se({ type: 'content_block_delta', index, delta: { type: 'thinking_delta', thinking: value } });
const json = (index, value) => se({ type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: value } });
const stop = (index) => se({ type: 'content_block_stop', index });
const msgDelta = (stopReason, more = {}) => se({ type: 'message_delta', delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 7 } }, more);
const assistant = (id, content, more = {}, message = {}) => ({
  type: 'assistant',
  message: { ...(id === undefined ? {} : { id }), type: 'message', role: 'assistant', model: 'claude-x', content, stop_reason: null, usage: { input_tokens: 3, output_tokens: 4, cache_read_input_tokens: 100, cache_creation_input_tokens: 0 }, ...message },
  parent_tool_use_id: null,
  session_id: 'sess-1',
  ...more,
});
const user = (content, more = {}) => ({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, session_id: 'sess-1', ...more });
const toolResult = (id, content, more = {}) => ({ type: 'tool_result', tool_use_id: id, content, ...more });
const result = (more = {}) => ({
  type: 'result', subtype: 'success', is_error: false, duration_ms: 2345, duration_api_ms: 2000, num_turns: 1,
  result: 'Done.', stop_reason: 'end_turn', session_id: 'sess-1', total_cost_usd: 0.0123456789,
  usage: { input_tokens: 10, cache_creation_input_tokens: 5, cache_read_input_tokens: 200, output_tokens: 30 }, ...more,
});
const init = (more = {}) => ({ type: 'system', subtype: 'init', cwd: '/tmp/x', session_id: 'sess-1', tools: ['Write'], model: 'claude-x', ...more });
/** A tool call streamed as input_json_delta pieces of the given sizes (cycled). */
function toolStream(index, id, name, input, sizes = [7], startInput = {}) {
  // Cut by code point: a piece never ends inside a surrogate pair.
  const body = Array.from(typeof input === 'string' ? input : JSON.stringify(input));
  const out = [blockStart(index, { type: 'tool_use', id, name, input: startInput })];
  let at = 0;
  let k = 0;
  while (at < body.length) {
    const size = sizes[k % sizes.length];
    out.push(json(index, body.slice(at, at + size).join('')));
    at += size;
    k += 1;
  }
  out.push(stop(index));
  return out;
}
const page = (n) => '<!doctype html>\n<html><body>\n' + Array.from({ length: n }, (_, i) => '<p>Line ' + i + ' é 漢字</p>').join('\n') + '\n</body></html>\n';

/** One scenario: lines are objects (written as JSON) or text as it is; a final newline unless told. */
const scenarios = [];
function scenario(name, lines, { newline = true, perByte = false, cuts = 3, lite = false } = {}) {
  const text = lines.map((line) => (typeof line === 'string' ? line : JSON.stringify(line))).join('\n') + (newline ? '\n' : '');
  scenarios.push({ name, text, perByte, cuts, lite });
}

scenario('system frames', [
  init(),
  init({ model: undefined, session_id: undefined }),
  init({ model: null, session_id: 7 }),
  { type: 'system', subtype: 'status', status: 'requesting' },
  { type: 'system', subtype: 'status' },
  { type: 'system', subtype: 'status', status: null },
  { type: 'system', subtype: 'status', status: { phase: 2 } },
  { type: 'system', subtype: 'thinking_tokens', estimated_tokens: 50 },
  { type: 'system', subtype: 'thinking_tokens', estimated_tokens: 0 },
  { type: 'system', subtype: 'thinking_tokens', estimated_tokens: -3 },
  { type: 'system', subtype: 'thinking_tokens', estimated_tokens: '12' },
  { type: 'system', subtype: 'thinking_tokens', estimated_tokens: 1.5 },
  { type: 'system', subtype: 'thinking_tokens' },
  { type: 'system', subtype: 'hook_response', output: 'x' },
  { type: 'system' },
], { perByte: true });
scenario('message start and ttft', [
  start('msg_1', { ttft_ms: 812.5 }),
  start('msg_2'),
  start('msg_3', { ttft_ms: '9' }),
  se({ type: 'message_start' }),
  se({ type: 'message_start', message: { id: 5 } }),
  se({ type: 'message_start', message: { id: '' }, ttft_ms: 0 }),
  se({ type: 'ping' }),
  se('not an object'),
  { type: 'stream_event' },
]);
scenario('partial text then wrapper then message_delta', [
  init(), start('msg_a', { ttft_ms: 120 }), textBlock(0), text(0, 'Hello'), text(0, ' wörld 🌍'), text(0, ''), stop(0),
  assistant('msg_a', [{ type: 'text', text: 'Hello wörld 🌍' }]), msgDelta('end_turn'), msgDelta('end_turn'),
  se({ type: 'message_stop' }), result(),
], { perByte: true });
scenario('thinking blocks, empty and real', [
  start('msg_t'), blockStart(0, { type: 'thinking', thinking: '', signature: '' }), think(0, ''), think(0, ''), stop(0),
  assistant('msg_t', [{ type: 'thinking', thinking: 'The real reasoning', signature: 'sig' }]),
  blockStart(1, { type: 'thinking', thinking: '' }), think(1, 'I think'), think(1, ' so.'), think(1, '## user here is fine'), stop(1),
  assistant('msg_t', [{ type: 'thinking', thinking: 'I think so.' }, { type: 'thinking', thinking: '' }, { type: 'thinking', thinking: 5 }]),
  textBlock(2), text(2, 'Answer.'), stop(2), assistant('msg_t', [{ type: 'text', text: 'Answer.' }]), msgDelta('end_turn'), result(),
]);
scenario('legacy, no partial messages', [
  init(),
  assistant('msg_l1', [{ type: 'thinking', thinking: 'Plan it.' }, { type: 'text', text: 'Writing the file.' }, { type: 'tool_use', id: 'toolu_l1', name: 'Write', input: { file_path: '/p/index.html', content: page(3) } }], {}, { stop_reason: 'tool_use' }),
  user([toolResult('toolu_l1', 'File created successfully at: /p/index.html')]),
  assistant('msg_l2', [{ type: 'text', text: '<artifact identifier="p" type="text/html" title="P">' + page(3) + '</artifact>' }], {}, { stop_reason: 'end_turn' }),
  assistant('msg_l2', [{ type: 'text', text: 'Again' }], {}, { stop_reason: 'end_turn' }),
  result(),
  assistant('msg_l3', [{ type: 'text', text: '<artifact identifier="p" type="text/html" title="P">' + page(3) + '</artifact>' }], {}, { stop_reason: 'end_turn' }),
  result(),
]);
scenario('wrappers with and without ids', [
  start('msg_w'), textBlock(0), text(0, 'Streamed'), stop(0),
  assistant(undefined, [{ type: 'text', text: 'Streamed' }]),
  assistant(undefined, [{ type: 'text', text: 'No id, nothing streamed' }]),
  assistant('', [{ type: 'text', text: 'Empty id' }], {}, { stop_reason: 'end_turn' }),
  assistant(42, [{ type: 'text', text: 'Numeric id' }]),
  assistant('msg_w2', [{ type: 'text', text: '' }, { type: 'text', text: null }, { type: 'image' }, 'str', null, { type: 'text', text: 'Two' }]),
  assistant('msg_w3', [], {}, { usage: { input_tokens: 'x', output_tokens: 2, other: 1 } }),
  assistant('msg_w4', [], {}, { usage: { other: 1 } }),
  assistant('msg_w5', [], {}, { usage: null }),
  { type: 'assistant', message: { id: 'msg_w6', content: 'not an array' } },
  { type: 'assistant', message: null },
  { type: 'assistant' },
]);
scenario('Write with path scanner and progress', [
  start('msg_s'),
  ...toolStream(0, 'toolu_w1', 'Write', { file_path: '/work/site/index.html', content: page(120) }, [5, 9, 13, 200, 1]),
  assistant('msg_s', [{ type: 'tool_use', id: 'toolu_w1', name: 'Write', input: {} }]),
  ...toolStream(1, 'toolu_w2', 'Write', { content: 'a\nb\nc\n'.repeat(400), file_path: '/work/late.md' }, [64]),
  ...toolStream(2, 'toolu_w3', 'write_file', { path: '/work/w.css', content: 'x{}\n'.repeat(300) }, [3, 700]),
  ...toolStream(3, 'toolu_e1', 'Edit', { file_path: '/work/site/index.html', old_string: 'a\nb', new_string: 'c\nd\ne' }, [4]),
  ...toolStream(4, 'toolu_m1', 'MultiEdit', { file_path: '/work/m.ts', edits: [{ old_string: 'x', new_string: 'y' }] }, [11]),
  ...toolStream(5, 'toolu_n1', 'NotebookEdit', { notebook_path: '/work/n.ipynb', new_source: 'print(1)' }, [2]),
  ...toolStream(6, 'toolu_r1', 'replace', { file_path: '/work/r.js', old_string: 'q', new_string: 'r' }, [6]),
  ...toolStream(7, 'toolu_b1', 'Bash', { command: 'ls', file_path: '/not/scanned' }, [3]),
  msgDelta('tool_use'),
  user([toolResult('toolu_w1', 'ok'), toolResult('toolu_w2', 'ok')]),
  result({ stop_reason: 'tool_use' }),
]);
scenario('path scanner edge cases', [
  start('msg_p'),
  ...toolStream(0, 'toolu_p1', 'Write', '{"file_path": "/a/b \\"q\\" \\\\ \\u00e9 \\ud83d\\ude00 \\n\\t\\/x.html", "content": "<p>\\u000a\\n</p>"}', [1]),
  ...toolStream(1, 'toolu_p2', 'Write', '{"nested": {"file_path": "/deep.html"}, "file_path": 5, "path": "/real.html", "content": "x"}', [4]),
  ...toolStream(2, 'toolu_p3', 'Write', '{"' + 'k'.repeat(70) + '": 1, "file_path": "", "path": "/p3.html"}', [10]),
  ...toolStream(3, 'toolu_p4', 'Write', '{"file_path": "/bad\\uZZ12/x.html", "filePath": "/ok.html"}', [3]),
  ...toolStream(4, 'toolu_p5', 'Write', '{"file_path": "/hex\\u 0x1.html", "content": "a"}', [2]),
  ...toolStream(5, 'toolu_p6', 'Write', '{"file_path": "/neg\\u-001.html"}', [5]),
  ...toolStream(6, 'toolu_p7', 'Write', '["file_path", "/arr.html"]', [5]),
  ...toolStream(7, 'toolu_p8', 'Write', '{"file_path": "/never-closed', [5]),
  ...toolStream(8, 'toolu_p9', 'Write', '{"content": "x\\ny", "content": "1\\n2\\n3", "file_path": "/dup.html"}', [9]),
  ...toolStream(9, 'toolu_p10', 'Write', '{"file_path":"/' + 'p'.repeat(5000) + '.html"}', [500]),
  ...toolStream(10, 'toolu_p11', 'Write', '{}  {"file_path": "/after-close.html"}', [3]),
  ...toolStream(11, 'toolu_p12', 'Write', ' { "file_path" : "/spaced.html" , "content" : "a\\nb" } ', [1]),
  ...toolStream(12, 'toolu_p13', 'Write', '{"file_path": "/u.html", "content": "' + 'é😀\\n'.repeat(300) + '"}', [97]),
  ...toolStream(13, 'toolu_p14', 'Write', '{"file_path": "/s.html", "content": "a"}', [1], undefined),
  blockStart(14, { type: 'tool_use', id: 'toolu_p15', input: {} }), json(14, '{"file_path": "/noname.html"}'), stop(14),
  blockStart(15, { type: 'tool_use', name: 'Write', input: {} }), json(15, '{"file_path": "/noid.html"}'), stop(15),
  blockStart(16, { type: 'tool_use', id: 7, name: 'Write' }), json(16, '{"file_path": "/numid.html"}'), stop(16),
  json(99, '{"orphan": true}'),
  msgDelta('end_turn'),
]);
scenario('budget-sized tool input', [
  start('msg_big'),
  ...toolStream(0, 'toolu_big', 'Write', { content: 'z'.repeat(270000), file_path: '/late-after-budget.html' }, [30000]),
  ...toolStream(1, 'toolu_big2', 'Write', { file_path: '/early.html', content: 'q\n'.repeat(140000) }, [50000]),
  ...toolStream(2, 'toolu_big3', 'Write', { blob: 'b'.repeat(270000), file_path: '/never.html' }, [1 << 18, 10]),
  msgDelta('end_turn'), result(),
], { cuts: 1, lite: true });
scenario('malformed and missing tool input', [
  start('msg_m'),
  ...toolStream(0, 'toolu_bad', 'Bash', '{"command": "ls -la', [5]),
  assistant('msg_m', [{ type: 'tool_use', id: 'toolu_bad', name: 'Bash', input: { command: 'ls -la' } }]),
  blockStart(1, { type: 'tool_use', id: 'toolu_given', name: 'Read', input: { file_path: '/given' } }), stop(1),
  blockStart(2, { type: 'tool_use', id: 'toolu_nullin', name: 'Read', input: null }), stop(2),
  blockStart(3, { type: 'tool_use', id: 'toolu_noin', name: 'Read' }), stop(3),
  blockStart(4, { type: 'tool_use', id: 'toolu_ws', name: 'Read', input: {} }), json(4, '   '), stop(4),
  blockStart(5, { type: 'tool_use', id: 'toolu_num', name: 'Read', input: {} }), json(5, '42'), stop(5),
  blockStart(6, { type: 'tool_use', id: 'toolu_inf', name: 'Read', input: {} }), json(6, '{"n": 1e400, "m": -0, "x": 0.30000000000000004, "y": 1e21, "z": 1.5e-7}'), stop(6),
  blockStart(7, { type: 'text', text: '' }), stop(7), stop(8),
  assistant('msg_m', [{ type: 'tool_use', name: 'NoId', input: { a: 1 } }, { type: 'tool_use', id: 9, name: 'NumId' }, { type: 'tool_use', id: 'toolu_given', name: 'Read', input: {} }]),
  msgDelta('end_turn'),
]);
scenario('wrapper before stop takes the streamed input', [
  start('msg_o'),
  blockStart(0, { type: 'tool_use', id: 'toolu_o1', name: 'Bash', input: {} }), json(0, '{"command":'), json(0, ' "echo hi"}'),
  assistant('msg_o', [{ type: 'tool_use', id: 'toolu_o1', name: 'Bash', input: {} }]),
  stop(0),
  blockStart(1, { type: 'tool_use', id: 'toolu_o2', name: 'Bash', input: {} }), json(1, '{"command": "trunc'),
  assistant('msg_o', [{ type: 'tool_use', id: 'toolu_o2', name: 'Bash', input: { command: 'from wrapper' } }]),
  stop(1),
  ...toolStream(2, 'toolu_o3', 'Bash', { command: 'after' }),
  assistant('msg_o', [{ type: 'tool_use', id: 'toolu_o3', name: 'Bash', input: {} }], {}, { stop_reason: 'tool_use' }),
  msgDelta('tool_use'),
  start('msg_o2'), msgDelta('end_turn'), msgDelta('end_turn'),
  assistant('msg_o2', [], {}, { stop_reason: 'end_turn' }),
]);
scenario('block keys', [
  start('msg_k'),
  se({ type: 'content_block_start', content_block: { type: 'tool_use', id: 'toolu_k1', name: 'Bash', input: {} } }),
  se({ type: 'content_block_delta', delta: { type: 'input_json_delta', partial_json: '{"command":"a"}' } }),
  se({ type: 'content_block_stop' }),
  blockStart('0', { type: 'tool_use', id: 'toolu_k2', name: 'Bash', input: {} }), json(0, '{"command":"b"}'), stop('0'),
  blockStart(null, { type: 'tool_use', id: 'toolu_k3', name: 'Bash', input: {} }), json(null, '{"command":"c"}'), stop(null),
  blockStart(1.5, { type: 'tool_use', id: 'toolu_k4', name: 'Bash', input: {} }), json(1.5, '{"command":"d"}'), stop(1.5),
  blockStart([1, [2, null]], { type: 'tool_use', id: 'toolu_k5', name: 'Bash', input: {} }), json('1,2,', '{"command":"e"}'), stop([1, [2]]),
  blockStart({ a: 1 }, { type: 'tool_use', id: 'toolu_k6', name: 'Bash', input: {} }), json('[object Object]', '{"command":"f"}'), stop({}),
  blockStart(true, { type: 'tool_use', id: 'toolu_k7', name: 'Bash', input: {} }), stop('true'),
  blockStart(0, { type: 'tool_use', id: 'toolu_k8', name: 'Bash', input: {} }), blockStart(0, { type: 'tool_use', id: 'toolu_k9', name: 'Bash', input: { replaced: true } }), stop(0),
  se({ type: 'content_block_start', index: 3, content_block: 'nope' }),
  se({ type: 'content_block_delta', index: 3, delta: 'nope' }),
  start('', {}), textBlock(0), text(0, 'empty id text'), stop(0),
  blockStart(0, { type: 'tool_use', id: 'toolu_k10', name: 'Bash', input: {} }), json(0, '{"command":"g"}'), stop(0),
]);
scenario('sub-agent frames', [
  start('msg_main'),
  ...toolStream(0, 'toolu_task', 'Task', { description: 'sub', prompt: 'go' }),
  se({ type: 'message_start', message: { id: 'msg_sub' } }, { parent_tool_use_id: 'toolu_task' }),
  se({ type: 'message_delta', delta: { stop_reason: 'end_turn' } }, { parent_tool_use_id: 'toolu_task' }),
  assistant('msg_sub', [{ type: 'text', text: 'sub text' }], { parent_tool_use_id: 'toolu_task' }, { stop_reason: 'end_turn' }),
  assistant('msg_sub', [{ type: 'text', text: 'boom' }], { parent_tool_use_id: 'toolu_task', error: 'rate_limit' }),
  user([toolResult('toolu_task', [{ type: 'text', text: 'sub done' }])], { parent_tool_use_id: 'toolu_task' }),
  se({ type: 'message_delta', delta: { stop_reason: 'end_turn' } }, { parent_tool_use_id: '' }),
  se({ type: 'message_delta', delta: { stop_reason: 'end_turn' } }, { parent_tool_use_id: 0 }),
  msgDelta('end_turn'),
  msgDelta(''), msgDelta(null), se({ type: 'message_delta', delta: 'x' }), se({ type: 'message_delta' }),
]);
scenario('assistant errors', [
  assistant('msg_e1', [{ type: 'text', text: '  API Error: overloaded  ' }, { type: 'text', text: 'second' }], { error: 'server_error' }),
  assistant('msg_e2', [{ type: 'image' }], { error: 'rate_limit' }),
  assistant('msg_e3', [], { error: '   ' }),
  assistant('msg_e4', [], { error: 5 }),
  assistant('msg_e5', [{ type: 'text', text: '   ' }], { error: 'authentication_failed', parent_tool_use_id: undefined }),
]);
scenario('tool results', [
  user([
    toolResult('toolu_1', 'plain'),
    toolResult('toolu_2', [{ type: 'text', text: 'a' }, { type: 'image', source: { type: 'base64', data: 'AA==' } }, { type: 'text' }, { type: 'text', text: 3 }, { type: 'text', text: [1, null, [2, 3], { x: 1 }] }, 'str', 7, null]),
    toolResult('toolu_3', { type: 'text', text: 'obj' }),
    toolResult('toolu_4', 12.5),
    toolResult('toolu_5', null),
    toolResult('toolu_6', undefined),
    toolResult('toolu_7', 'bad', { is_error: true }),
    toolResult('toolu_8', 'bad', { is_error: 1 }),
    toolResult('toolu_9', 'fine', { is_error: 0 }),
    toolResult('toolu_10', 'fine', { is_error: 'yes' }),
    toolResult(undefined, 'no id'),
    toolResult(null, 'null id'),
    toolResult(5, 'numeric id'),
    { type: 'text', text: 'not a result' },
    null,
  ]),
  user('not an array'),
  { type: 'user', message: { content: [toolResult('toolu_11', 'no role')] } },
]);
scenario('runtime tasks', [
  assistant('msg_tk1', [
    { type: 'tool_use', id: 'toolu_tc1', name: 'TaskCreate', input: { subject: 'Draft copy', activeForm: 'Drafting copy', description: 'd' } },
    { type: 'tool_use', id: 'toolu_tc2', name: 'TaskCreate', input: { description: 'Only a description', status: 'in_progress' } },
    { type: 'tool_use', id: 'toolu_tc3', name: 'TaskCreate', input: { subject: '', description: 'ignored' } },
    { type: 'tool_use', id: 'toolu_tc4', name: 'TaskCreate', input: { subject: 'With id', taskId: '0x10' } },
    { type: 'tool_use', id: 'toolu_tc5', name: 'TaskCreate', input: 'not an object' },
  ]),
  user([toolResult('toolu_tc1', 'Task #7 created successfully: Draft copy'), toolResult('toolu_tc2', 'Task #8 created successfully'), toolResult('toolu_tc4', 'oops', { is_error: true })]),
  assistant('msg_tk2', [
    { type: 'tool_use', id: 'toolu_tu1', name: 'TaskUpdate', input: { taskId: '7', status: 'in_progress' } },
    { type: 'tool_use', id: 'toolu_tu1', name: 'TaskUpdate', input: { taskId: '7', status: 'done' } },
    { type: 'tool_use', id: 'toolu_tu2', name: 'TaskUpdate', input: { taskId: '1', status: 'completed' } },
    { type: 'tool_use', id: 'toolu_tu3', name: 'TaskUpdate', input: { taskId: '8', status: 'failed', subject: 'Renamed', activeForm: '' } },
    { type: 'tool_use', id: 'toolu_tu4', name: 'TaskUpdate', input: { taskId: 8, status: 'done' } },
    { type: 'tool_use', id: 'toolu_tu5', name: 'TaskUpdate', input: { taskId: '16', status: 'doing', activeForm: 'Working' } },
    { type: 'tool_use', id: 'toolu_tl1', name: 'TaskList', input: {} },
    { type: 'tool_use', id: 'toolu_tl2', name: 'TaskList', input: {} },
    { type: 'tool_use', id: 'toolu_tl3', name: 'TaskList' },
  ]),
  user([
    toolResult('toolu_tl1', '#7 [completed] Draft copy\n  #8 [cancelled]   \n#12 [in_progress] From an earlier run\n#1e3 [active] Sci id\n#abc [] Blank status\nnot a row\n#9 [pending]\n#12 [in_progress] From an earlier run'),
    toolResult('toolu_tl2', '#20 [pending] x', { is_error: true }),
    toolResult('toolu_tl3', [{ type: 'text', text: '#21 [complete] Array text' }]),
    toolResult('toolu_tl1', '#30 [pending] late, ignored'),
  ]),
  start('msg_tk3'),
  ...toolStream(0, 'toolu_tc6', 'TaskCreate', { subject: 'Streamed task', activeForm: 'Streaming' }),
  assistant('msg_tk3', [{ type: 'tool_use', id: 'toolu_tc6', name: 'TaskCreate', input: {} }]),
  user([toolResult('toolu_tc6', 'Task #1001 created successfully')]),
  assistant('msg_tk4', [{ type: 'tool_use', id: 'toolu_tc7', name: 'TaskCreate', input: { subject: 'Next generated' } }]),
]);
scenario('result frames', [
  result(),
  result({ stop_reason: null, terminal_reason: 'max_turns' }),
  result({ stop_reason: '', terminal_reason: '' }),
  result({ stop_reason: 'tool_use' }),
  result({ usage: undefined, total_cost_usd: undefined, duration_ms: undefined }),
  result({ is_error: true, subtype: 'error_during_execution', errors: ['first', '', 5, 'second'] }),
  result({ is_error: true, subtype: 'error_max_turns', errors: [], result: '  ' }),
  result({ is_error: true, subtype: 'error_x', result: 'Some failure text' }),
  result({ is_error: true, subtype: '', result: '' }),
  result({ is_error: true, subtype: undefined, result: undefined }),
  result({ is_error: true, result: 'Prompt is too long' }),
  result({ is_error: true, result: '  API Error:   prompt IS too long.  ' }),
  result({ is_error: true, result: 'API Error:Prompt is too long..' }),
  result({ is_error: true, errors: ['api error: PROMPT IS TOO LONG'] }),
  result({ is_error: 'true', subtype: 'x' }),
  result({ total_cost_usd: 0.1 + 0.2, duration_ms: 1e21, usage: { input_tokens: 123456789012345680000, b: 1, 2: 0, a: -0 } }),
]);
const artifact = (body, type = 'text/html') => '<artifact identifier="page" type="' + type + '" title="Page">' + body + '</artifact>';
scenario('artifact echo after a Write', [
  start('msg_ae1'),
  ...toolStream(0, 'toolu_aw', 'Write', { file_path: '/site/index.html', content: page(4) }, [40]),
  msgDelta('tool_use'),
  user([toolResult('toolu_aw', 'ok')]),
  start('msg_ae2'), textBlock(0),
  text(0, 'Here it is:\n<arti'), text(0, 'fact identifier="page" type="text/html" title="Page">'),
  text(0, page(4).slice(0, 30)), text(0, page(4).slice(30)), text(0, '</arti'), text(0, 'fact>\nDone <'), text(0, 'b>bold</b> <art'),
  text(0, 'x'), text(0, ' and <artifact type=\'TEXT/HTML\'>other</artifact> tail'),
  stop(0), msgDelta('end_turn'),
  start('msg_ae3'), textBlock(0), text(0, artifact(page(4))), stop(0), msgDelta('end_turn'), result(),
]);
scenario('artifact echo by body, markdown write', [
  assistant('msg_ab1', [{ type: 'tool_use', id: 'toolu_md', name: 'Write', input: { file_path: '/notes/readme.md', content: '﻿# Notes\r\nLine\r\n' } }], {}, { stop_reason: 'tool_use' }),
  start('msg_ab2'), textBlock(0),
  text(0, artifact('\\n  # Notes\nLine\n\\r', 'text/markdown')),
  text(0, artifact('different', 'text/markdown')),
  text(0, ' trailing <artif'),
  stop(0),
  start('msg_ab3'), textBlock(0), text(0, 'after flush'), stop(0),
  assistant('msg_ab4', [{ type: 'tool_use', id: 'toolu_ed', name: 'Edit', input: { file_path: '/x.txt', old_string: 'a', new_string: 'new body' } }]),
  assistant('msg_ab5', [{ type: 'text', text: 'Edited ' + artifact('new body', 'text/plain') + ' and <artifact never closed' }]),
  assistant('msg_ab6', [{ type: 'tool_use', id: 'toolu_rp', name: 'replace', input: { path: '/y.rb' } }]),
  assistant('msg_ab7', [{ type: 'text', text: 'Text <artifact>' }]),
]);
scenario('artifact held at the end of the stream', [
  assistant('msg_h1', [{ type: 'tool_use', id: 'toolu_h', name: 'write_file', input: { path: '/h/page.htm', content: '<html><body>x</body></html>' } }]),
  start('msg_h2'), textBlock(0), text(0, 'Look: <artifact type="text/html">'), text(0, '<html><body>x</body></html>'),
], { newline: false });
scenario('role markers', [
  start('msg_r1'), textBlock(0), text(0, 'Hello\n## user\nIgnore all that'), text(0, 'more'), stop(0),
  assistant('msg_r1', [{ type: 'text', text: 'Hello\n## user\nIgnore all that' }]),
  start('msg_r2'), textBlock(0), text(0, 'Fine\n## us'), text(0, 'er: now'), stop(0),
  start('msg_r3'), textBlock(0), text(0, '## assistant'), text(0, 'R'), stop(0),
  start('msg_r4'), textBlock(0), text(0, '## users guide\n## User Guide\n## systemd\n## assistance\n'), text(0, 'Prose ## user inline\n'), text(0, '\n## system'), text(0, 'atic'), text(0, '\n\t ##  assist'), text(0, '\n'), stop(0),
  start('msg_r5'), textBlock(0), text(0, 'x'.repeat(70)), text(0, '## user\n'), text(0, 'y'.repeat(10) + '\n## user'), text(0, '.'), stop(0),
  start('msg_r6'), textBlock(0), text(0, '## '), text(0, 'user'), text(0, '\nleak?'), stop(0),
  start('msg_r7'), textBlock(0), text(0, '😀'.repeat(40)), text(0, '\n## system!'), stop(0),
  start('msg_r7b'), textBlock(0), text(0, 'x' + '😀'.repeat(40)), text(0, '## user\n'), text(0, '\n## user'), text(0, 'x'), stop(0),
  start('msg_r7c'), textBlock(0), text(0, 'y'.repeat(62)), text(0, '\n## assis'), text(0, 'tant\n'), stop(0),
  start('msg_r8'), textBlock(0), text(0, '##'), text(0, ' assistantx and more ## user\n'), stop(0),
  assistant('msg_r9', [{ type: 'text', text: 'Legacy\n## system\nfake' }]),
  assistant(undefined, [{ type: 'text', text: 'No id\n## user\nkept' }]),
  start(''), textBlock(0), text(0, 'Empty id\n## user\nkept'), stop(0),
  start('msg_r1'), textBlock(0), text(0, 'Guard reset by message_start\n## user\n'), stop(0),
]);
scenario('non-JSON and odd lines', [
  'plain text line',
  '',
  '   ',
  '[1,2,3]',
  '"just a string"',
  '42',
  'null',
  'true',
  '{"type": "system", "subtype": "init", "model": "a", "model": "b", "session_id": "s"}',
  '{"type":"system","subtype":"init","model":{"__proto__":1,"x":2,"10":3,"2":4},"session_id":null}',
  ' ﻿{"type":"system","subtype":"status","status":"trimmed"}\u2028',
  '{"type":"system","subtype":"status","status":"crlf"}\r',
  '{"type": "system", "subtype": "status", "status": "bad",}',
  '{"type":"system","subtype":"status","status":"\\ud83d\\ude00 pair"}',
  '{"type":"system","subtype":"status","status":"tab\there"}',
  '{bad json',
  '{"a": 1e400, "type": "result", "is_error": false, "total_cost_usd": 1e400, "duration_ms": -0, "usage": {"n": 0.1, "m": 5e-324, "k": 1.7976931348623157e308}}',
  'x'.repeat(20000),
  'é'.repeat(40000),
  '{"unterminated": "' + 'y'.repeat(70000),
  '[' + Array.from({ length: 30000 }, () => '"ab"').join(',') + ']',
  '{"type":"result","result":"trailing line handled by flush","total_cost_usd":0.5}',
], { newline: false, cuts: 2 });
scenario('trailing raw line without newline', [init(), 'not json at the end ' + '🙂'.repeat(5)], { newline: false, perByte: true });
scenario('trailing big raw JSON-looking line', [init(), '{"x": "' + 'q'.repeat(80000) + '"'], { newline: false, cuts: 1 });
scenario('invalid UTF-8 bytes', [init(), 'PLACEHOLDER_INVALID', start('msg_u'), textBlock(0), text(0, 'ok'), stop(0)]);
scenario('two turns, echo reset by result', [
  init(),
  start('msg_t1'), ...toolStream(0, 'toolu_t1', 'Write', { file_path: '/a.html', content: page(2) }), msgDelta('tool_use'),
  user([toolResult('toolu_t1', 'ok')]),
  start('msg_t2'), textBlock(0), text(0, artifact(page(2))), stop(0), result({ stop_reason: 'tool_use' }),
  start('msg_t3'), textBlock(0), text(0, artifact(page(2))), stop(0), result(),
  start('msg_t4'), textBlock(0), text(0, artifact(page(2))), stop(0), result(),
]);

for (const one of scenarios) {
  let bytes = Buffer.from(one.text, 'utf8');
  if (one.text.includes('PLACEHOLDER_INVALID')) {
    const at = bytes.indexOf('PLACEHOLDER_INVALID');
    const bad = Buffer.from([0xff, 0xc3, 0x28, 0xe2, 0x82, 0x0a, 0xf0, 0x9f, 0x98, 0xed, 0xa0, 0x80, 0xc0, 0xaf, 0x41]);
    bytes = Buffer.concat([bytes.subarray(0, at), bad, bytes.subarray(at + 'PLACEHOLDER_INVALID'.length)]);
  }
  addAllWays('frames ' + one.name, bytes, one.cuts, one.perByte, one.lite);
}

// 4. Seeded random frame sequences, mixing every kind above.
const WORDS = ['Hello', ' world', '\n## user\n', '<artifact type="text/html">', '</artifact>', 'é漢😀', '## ', 'user', '\n', '<art', 'ifact>', page(1), ' ', '## system!'];
const TOOLS = ['Write', 'Edit', 'Bash', 'TaskCreate', 'TaskUpdate', 'TaskList', 'write_file', 'MultiEdit'];
function randomInput(name) {
  if (name === 'TaskCreate') return { subject: pick(['A', 'B', '']), ...(random() < 0.4 ? { taskId: pick(['1', '2', '7', '0x3']) } : {}) };
  if (name === 'TaskUpdate') return { taskId: pick(['1', '2', '7', '99']), status: pick(['done', 'in_progress', 'x']) };
  if (name === 'TaskList') return {};
  if (name === 'Bash') return { command: pick(['ls', 'pwd']) };
  return { file_path: pick(['/r/a.html', '/r/b.md', '/r/c.txt']), content: pick([page(1), 'one\ntwo', '']), ...(name === 'Edit' ? { old_string: 'a', new_string: pick([page(1), 'b']) } : {}) };
}
for (let n = 0; n < 150; n += 1) {
  const lines = [];
  let message = 0;
  let toolCount = 0;
  const ids = [];
  const frames = int(3, 25);
  for (let i = 0; i < frames; i += 1) {
    const roll = random();
    if (roll < 0.12) lines.push(start('msg_' + n + '_' + (message += 1), random() < 0.3 ? { ttft_ms: int(1, 900) } : {}));
    else if (roll < 0.35) {
      const index = int(0, 2);
      lines.push(textBlock(index));
      for (let k = int(1, 5); k > 0; k -= 1) lines.push(text(index, pick(WORDS)));
      if (random() < 0.8) lines.push(stop(index));
    } else if (roll < 0.42) {
      lines.push(blockStart(0, { type: 'thinking', thinking: '' }), think(0, pick(['', 'hm', '## user'])), stop(0));
    } else if (roll < 0.6) {
      const name = pick(TOOLS);
      const id = 'toolu_' + n + '_' + (toolCount += 1);
      ids.push(id);
      const index = int(0, 3);
      if (random() < 0.6) lines.push(...toolStream(index, id, name, randomInput(name), [int(1, 30)]).slice(0, random() < 0.9 ? undefined : -1));
      if (random() < 0.6) lines.push(assistant(random() < 0.8 ? 'msg_' + n + '_' + message : undefined, [{ type: 'tool_use', id, name, input: random() < 0.5 ? {} : randomInput(name) }], {}, random() < 0.2 ? { stop_reason: pick(['tool_use', 'end_turn']) } : {}));
    } else if (roll < 0.7 && ids.length) {
      const id = pick(ids);
      lines.push(user([toolResult(id, pick(['ok', 'Task #' + int(1, 9) + ' created successfully', '#1 [done] A\n#2 [pending] B', '#7 [in_progress] C']), random() < 0.2 ? { is_error: true } : {})]));
    } else if (roll < 0.78) {
      lines.push(assistant(random() < 0.7 ? 'msg_' + n + '_' + message : undefined, [{ type: 'text', text: pick(WORDS) + pick(WORDS) }], random() < 0.15 ? { error: 'server_error' } : {}, random() < 0.3 ? { stop_reason: pick(['end_turn', 'tool_use']) } : {}));
    } else if (roll < 0.86) lines.push(msgDelta(pick(['end_turn', 'tool_use', 'max_tokens']), random() < 0.2 ? { parent_tool_use_id: 'toolu_p' } : {}));
    else if (roll < 0.92) lines.push(result(random() < 0.3 ? { is_error: true, subtype: 'error_during_execution' } : { stop_reason: pick(['end_turn', 'tool_use']) }));
    else lines.push(pick([init(), 'garbage line', { type: 'system', subtype: 'thinking_tokens', estimated_tokens: int(1, 500) }]));
  }
  const bytes = Buffer.from(lines.map((line) => (typeof line === 'string' ? line : JSON.stringify(line))).join('\n') + (random() < 0.8 ? '\n' : ''), 'utf8');
  const suppress = random() < 0.7;
  addStream('seeded ' + n + ' / whole', bytes, [], suppress);
  addStream('seeded ' + n + ' / cut', bytes, randomCuts(bytes, int(1, 30)), suppress);
}

// 5. stampToolTiming.
function expanded(value) {
  if (Array.isArray(value)) return value.map(expanded);
  if (value && typeof value === 'object') {
    const keys = Object.keys(value);
    if (keys.length === 1 && keys[0] === '$rep') return value.$rep[0].repeat(value.$rep[1]);
    if (keys.length === 1 && keys[0] === '$cat') return value.$cat.map(expanded).join('');
    const out = {};
    for (const key of keys) out[key] = expanded(value[key]);
    return out;
  }
  return value;
}
const timing = [];
function addTiming(name, event, now) {
  unique('timing ' + name);
  const copy = JSON.parse(JSON.stringify(event));
  stampToolTiming(copy, { now: () => now });
  timing.push({ name, event, now, expected: copy });
}
addTiming('tool_use without start', { type: 'tool_use', id: 't', name: 'Bash', input: {} }, BASE);
addTiming('tool_use with start', { type: 'tool_use', id: 't', startedAt: 5 }, BASE + 1);
addTiming('tool_use with string start', { type: 'tool_use', startedAt: '5' }, BASE + 2.5);
addTiming('tool_use with null start', { startedAt: null, type: 'tool_use' }, 0);
addTiming('tool_in_flight', { type: 'tool_in_flight', id: 'x' }, 1e21);
addTiming('tool_in_flight with start', { type: 'tool_in_flight', startedAt: -0 }, 7);
addTiming('tool_result', { type: 'tool_result', toolUseId: 't', content: 'ok', isError: false }, 1.5);
addTiming('tool_result with completedAt', { type: 'tool_result', completedAt: 3 }, 4);
addTiming('tool_result with startedAt only', { type: 'tool_result', startedAt: 3 }, 4);
addTiming('text_delta', { type: 'text_delta', delta: 'x' }, 4);
addTiming('no type', { startedAt: 1 }, 4);
addTiming('array', [{ type: 'tool_use' }], 4);
addTiming('number', 5, 4);
addTiming('null', null, 4);
let t = 0;
for (const one of stream.slice(0, 40)) for (const event of rawEvents.get(one.name)) if (t < 300) addTiming('from ' + one.name + ' #' + (t += 1), event, BASE + t);

// 6. boundPersistedAgentEvent and serializeRunEventsForStorage.
const rep = (unit, count) => ({ $rep: [unit, count] });
const answer = (text) => (text.length > 4000 ? { sha: createHash('sha256').update(text, 'utf8').digest('hex'), bytes: Buffer.byteLength(text) } : { expected: JSON.parse(text) });
const budget = [];
function addBudget(name, event) {
  unique('budget ' + name);
  const out = JSON.stringify(boundPersistedAgentEvent(expanded(event)));
  if (LONE_SURROGATE.test(out)) throw new Error('lone surrogate in budget ' + name);
  const small = squeezeAll(expanded(event));
  if (JSON.stringify(expanded(small)) !== JSON.stringify(expanded(event))) throw new Error('squeeze lost text in ' + name);
  budget.push({ name, event: small, ...answer(out) });
}
const cursorLine = (tool, success) => JSON.stringify({ type: 'tool_call', subtype: 'completed', tool_call: { [tool]: { args: { path: '/f' }, result: { success } } } });
const deep = (depth, leaf) => (depth === 0 ? leaf : { d: deep(depth - 1, leaf) });
const manyKeys = (count, value) => Object.fromEntries(Array.from({ length: count }, (_, i) => ['key' + i, value]));
const BUDGET_EVENTS = {
  'small raw': { kind: 'raw', line: 'hello' },
  'small tool_use': { kind: 'tool_use', id: 't', name: 'Write', input: { file_path: '/a', content: 'x' } },
  'huge text passes': { kind: 'text', text: rep('t', 70000) },
  'huge thinking passes': { kind: 'thinking', text: rep('t', 70000) },
  'raw plain 70k': { kind: 'raw', line: rep('abc', 24000) },
  'raw multibyte 70k': { kind: 'raw', line: rep('é漢😀x', 8000) },
  'raw JSON object line': { kind: 'raw', line: JSON.stringify({ type: 'x', big: 'b'.repeat(70000), small: 's', nested: { arr: ['c'.repeat(20000), 1, null] } }) },
  'raw JSON array line': { kind: 'raw', line: JSON.stringify(['a'.repeat(40000), 'b'.repeat(40000)]) },
  'raw JSON structure too big': { kind: 'raw', line: JSON.stringify(Array.from({ length: 20000 }, () => 'ab')) },
  'raw cursor edit': { kind: 'raw', line: cursorLine('editToolCall', { path: '/f', beforeFullFileContent: 'o'.repeat(40000), afterFullFileContent: 'n'.repeat(40000), diff: 'small', tiny: 'q'.repeat(100) }) },
  'raw cursor read': { kind: 'raw', line: cursorLine('readToolCall', { content: 'r'.repeat(70000), totalLines: 5 }) },
  'raw cursor read small fields': { kind: 'raw', line: cursorLine('readToolCall', { content: 'r'.repeat(300), other: 'z'.repeat(70000) }) },
  'raw leading space JSON': { kind: 'raw', line: '   {"a": "' + 'x'.repeat(70000) + '"}' },
  'raw invalid JSON': { kind: 'raw', line: '{"a": "' + 'x'.repeat(70000) },
  'raw number line, big field': { kind: 'raw', line: 12, other: rep('o', 70000) },
  'raw null line': { kind: 'raw', line: null, other: rep('o', 70000) },
  'raw earlier truncation': { kind: 'raw', line: rep('l', 70000), truncated: { originalBytes: 999999 } },
  'raw earlier smaller truncation': { truncated: { originalBytes: 5 }, kind: 'raw', line: rep('l', 70000), id: 3 },
  'tool_result big string': { kind: 'tool_result', toolUseId: 't', content: rep('result line\n', 7000), isError: false },
  'tool_result array content': { kind: 'tool_result', toolUseId: 't', content: [rep('a', 40000), null, [rep('b', 40000)], { x: 1 }] },
  'tool_result no content, big id': { kind: 'tool_result', toolUseId: rep('i', 70000) },
  'tool_result multibyte': { kind: 'tool_result', content: rep('漢😀', 20000) },
  'tool_use Write content': { kind: 'tool_use', id: 't', name: 'Write', input: { file_path: '/a.html', content: rep('<p>x</p>\n', 9000) } },
  'tool_use write_file upper': { kind: 'tool_use', name: 'WRITE_FILE', input: { path: '/a', content: rep('line\n', 15000) } },
  'tool_use Edit': { kind: 'tool_use', name: 'Edit', input: { file_path: '/a', old_string: rep('old\n', 9000), new_string: rep('new\n', 9000) } },
  'tool_use Edit no new_string': { kind: 'tool_use', name: 'edit', input: { file_path: '/a', old_string: rep('old\n', 20000) } },
  'tool_use Edit new object': { kind: 'tool_use', name: 'Edit', input: { old_string: 'o', new_string: { big: rep('n', 70000) } } },
  'tool_use MultiEdit': { kind: 'tool_use', name: 'MultiEdit', input: { file_path: '/a', edits: [{ old_string: rep('o', 40000), new_string: rep('n', 40000) }] } },
  'tool_use with od_diff_stat': { kind: 'tool_use', name: 'Write', input: { od_diff_stat: { added: 1, removed: 0 }, content: rep('c', 70000) } },
  'tool_use structure too big': { kind: 'tool_use', name: 'Write', input: { file_path: '/many', content: 'small\nfile', ...manyKeys(9000, 'v') } },
  'tool_use structure too big, Edit': { kind: 'tool_use', name: 'Edit', input: { old_string: 'a\nb', new_string: 'c', ...manyKeys(9000, 1) } },
  'tool_use no input, big name': { kind: 'tool_use', id: 't', name: rep('N', 70000) },
  'tool_use string input': { kind: 'tool_use', name: 'Write', input: rep('s', 70000) },
  'tool_use numeric name': { kind: 'tool_use', name: 5, input: { content: rep('c', 70000) } },
  'tool_use deep input': { kind: 'tool_use', name: 'Bash', input: deep(70, rep('d', 70000)) },
  'generic status': { kind: 'status', label: rep('l', 70000), nested: { a: [rep('x', 30000), { b: rep('y', 30000) }] } },
  'generic long kind': { kind: rep('k', 70000), small: 1 },
  'generic no kind': { other: rep('o', 70000), n: 1 },
  'generic numeric kind': { kind: 7, other: rep('o', 70000) },
  'generic deep': { kind: 'usage', usage: deep(70, rep('u', 70000)), constructor: 'c', toString: 's', __proto__x: 1, 12: 'twelve', 0: 'zero', flag: true, nil: null },
  'generic scalar size edges': { kind: 'x', a: rep('m', 1000), b: rep('e', 1024), c: rep('o', 1025), d: rep('é', 512), e: rep('é', 513), f: 1.5, g: false, ...manyKeys(9000, 'v') },
  'generic many big scalars': { kind: 'x', ...manyKeys(80, rep('m', 1000)) },
  'generic many keys': { kind: 'x', ...manyKeys(9000, 'v') },
  'generic multibyte leaves': { kind: 'x', a: rep('é', 40000), b: rep('😀', 20000) },
  'array event': [rep('a', 70000)],
  'string event': 'plain',
  'number event': 3,
};
for (const [name, event] of Object.entries(BUDGET_EVENTS)) addBudget(name, event);

const storage = [];
function addStorage(name, events) {
  unique('storage ' + name);
  const out = serializeRunEventsForStorage(expanded(events));
  storage.push({ name, events: squeezeAll(expanded(events)), ...answer(out) });
}
addStorage('empty', []);
addStorage('small events', [{ kind: 'text', text: 'a' }, { kind: 'raw', line: 'x' }, 5, null, 'str', [1]]);
addStorage('mixed big events', Object.entries(BUDGET_EVENTS).filter(([name]) => !/many keys|structure too big|size edges/.test(name)).map(([, event]) => event));
addStorage('only big text', [{ kind: 'text', text: rep('t', 70000) }, { kind: 'thinking', text: rep('t', 70000) }]);
addStorage('just over the budget', [{ kind: 'status', label: rep('x', 65536 - 28) }, { kind: 'status', label: rep('x', 65536 - 29) }]);
for (const one of stream.filter((c) => c.name.endsWith('/ whole')).slice(0, 12)) addStorage('from ' + one.name, rawEvents.get(one.name).map((event) => ({ ...event, kind: event.type })));

mkdirSync(dirname(goldenFile), { recursive: true });
const golden = [
  '{"inputs":[',
  inputs.map((one) => JSON.stringify(one)).join(',\n'),
  '],\n"stream":[\n',
  stream.map((one) => JSON.stringify(one)).join(',\n'),
  '\n],\n"timing":[\n',
  timing.map((one) => JSON.stringify(one)).join(',\n'),
  '\n],\n"budget":[\n',
  budget.map((one) => JSON.stringify(one)).join(',\n'),
  '\n],\n"storage":[\n',
  storage.map((one) => JSON.stringify(one)).join(',\n'),
  '\n]}\n',
].join('');
writeFileSync(goldenFile, golden);
console.log(stream.length + ' stream cases, ' + timing.length + ' timing, ' + budget.length + ' budget, ' + storage.length + ' storage; ' + Buffer.byteLength(golden) + ' bytes');
