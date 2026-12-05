#!/usr/bin/env node
// Golden answers of the engine's Claude sub-agent evidence collector, for the Rust port (card OD-B17,
// run card 4e-2): createClaudeChildEvidenceCollector (dist/runtimes/claude-child-evidence.js) as the
// daemon wires it for a claude run with a strategy task (server.ts, observeClaudeNativeChildBehavior):
// inside createClaudeStreamHandler with suppressForwardedSubagentEvents, every fact sent as a
// claude_child_runtime_fact or claude_child_tool_runtime_fact diagnostic in the stream's order, and at
// the close finishOpenChildEvidence(reason) then childEvidenceCoverage().
//
//   node tools/parity/child-evidence-golden.mjs          check: exit 1 when the golden would change
//   node tools/parity/child-evidence-golden.mjs --write  write crates/spekin-server/src/runs/golden/child_evidence.json
//   cargo test -p spekin-server --release child_evidence
//
// Needs the engine built (vendor/open-design/apps/daemon/dist). Each case is made-up stream-json
// lines (Meranti Yard only), fed one line a chunk: line i at 1_700_000_000_000 + i, flush() and the
// close at 1_700_000_000_000 + (number of lines). The Rust test feeds the same lines at the same times.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const dist = resolve(root, 'vendor/open-design/apps/daemon/dist/runtimes');
const target = resolve(root, 'crates/spekin-server/src/runs/golden/child_evidence.json');
if (!existsSync(resolve(dist, 'claude-stream.js'))) {
  console.error('child-evidence-golden: build the engine first (vendor/open-design/apps/daemon/dist is missing)');
  process.exit(2);
}
const { createClaudeStreamHandler } = await import(pathToFileURL(resolve(dist, 'claude-stream.js')).href);

const BASE = 1_700_000_000_000;
const SESSION = 'sess-meranti-1';

function run(lines, reason) {
  const events = [];
  let clock = BASE;
  const handler = createClaudeStreamHandler((event) => events.push(JSON.stringify(event)), {
    suppressHtmlArtifactsAfterFileWrite: true,
    suppressForwardedSubagentEvents: true,
    onChildRuntimeFact: (fact) => events.push(JSON.stringify({ type: 'diagnostic', name: 'claude_child_runtime_fact', ...fact })),
    onChildToolRuntimeFact: (fact) => events.push(JSON.stringify({ type: 'diagnostic', name: 'claude_child_tool_runtime_fact', ...fact })),
    childEvidenceNow: () => clock,
    now: () => clock,
  });
  lines.forEach((line, i) => {
    clock = BASE + i;
    handler.feed(Buffer.from(line + '\n', 'utf8'));
  });
  clock = BASE + lines.length;
  handler.flush();
  handler.finishOpenChildEvidence(reason);
  const coverage = handler.childEvidenceCoverage();
  events.push(JSON.stringify({ type: 'diagnostic', name: 'child_evidence_coverage_v1', coverage }));
  return events;
}

const j = (v) => JSON.stringify(v);
const init = (session = SESSION, version = '2.1.233') => j({ type: 'system', subtype: 'init', session_id: session, claude_code_version: version, model: 'mock', cwd: '/p', tools: ['Task', 'Bash'] });
const assistant = (id, content, { parent = null, stop = null, error } = {}) => j({ type: 'assistant', message: { id, role: 'assistant', content, stop_reason: stop }, parent_tool_use_id: parent, session_id: SESSION, ...(error === undefined ? {} : { error }) });
const user = (content, { parent = null, result } = {}) => j({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: parent, session_id: SESSION, ...(result === undefined ? {} : { tool_use_result: result }) });
const task = (id, input, name = 'Task') => ({ type: 'tool_use', id, name, input });
const tool = (id, name, input = {}) => ({ type: 'tool_use', id, name, input });
const result = (id, content = 'ok', isError = false) => ({ type: 'tool_result', tool_use_id: id, content, is_error: isError });
const text = (t) => ({ type: 'text', text: t });
const done = (agentId = 'agent-1', extra = {}) => ({ status: 'completed', agentId, agentType: 'general-purpose', resolvedModel: 'claude-mock-1', totalDurationMs: 1200, totalTokens: 345, usage: { input_tokens: 200, output_tokens: 145, cache_read_input_tokens: 30, cache_creation_input_tokens: 4, output_tokens_details: { thinking_tokens: 12 } }, content: [text('Found the gate log.')], ...extra });
const PROMPT = 'List the Meranti Yard gate log columns.';
const subTurn = (parent, n = 1) => [
  assistant('msg_sub_' + parent + '_' + n, [tool('toolu_glob_' + parent + '_' + n, 'Glob', { pattern: '*.html' })], { parent, stop: 'tool_use' }),
  user([result('toolu_glob_' + parent + '_' + n, 'No files found')], { parent }),
  assistant('msg_sub_end_' + parent + '_' + n, [text('No page yet.')], { parent, stop: 'end_turn' }),
];
const streamFrame = (parent, event) => j({ type: 'stream_event', event, parent_tool_use_id: parent, session_id: SESSION });

const cases = [];
const add = (name, lines, reason = 'complete') => cases.push({ name, lines, reason });

add('no children', [init(), assistant('msg_1', [text('Drew the gate log.')], { stop: 'end_turn' })]);
add('no children, not finished cleanly', [init(), assistant('msg_1', [text('Drew')], { stop: 'end_turn' })], 'stream_incomplete');
add('no children, canceled', [init()], 'canceled');
add('no children, timeout', [init()], 'timeout');
add('one task, the whole life', [
  init(),
  assistant('msg_1', [task('toolu_t1', { description: 'Look around', prompt: PROMPT, subagent_type: 'general-purpose' })], { stop: 'tool_use' }),
  ...subTurn('toolu_t1'),
  user([result('toolu_t1', 'Found the gate log.')], { result: done() }),
  assistant('msg_2', [text('Drew the gate log.')], { stop: 'end_turn' }),
]);
add('one task, the stream events of the child are suppressed', [
  init(),
  assistant('msg_1', [task('toolu_t1', { prompt: PROMPT })], { stop: 'tool_use' }),
  streamFrame('toolu_t1', { type: 'message_start', message: { id: 'msg_sub', role: 'assistant', content: [] } }),
  streamFrame('toolu_t1', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
  streamFrame('toolu_t1', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'sub text' } }),
  streamFrame('toolu_t1', { type: 'message_delta', delta: { stop_reason: 'end_turn' } }),
  assistant('msg_sub', [text('sub text')], { parent: 'toolu_t1', stop: 'end_turn' }),
  user([result('toolu_t1', 'done')], { result: { status: 'completed' } }),
]);
add('Agent tool name', [
  init(),
  assistant('msg_1', [task('toolu_a1', { prompt: PROMPT, subagent_type: 'Explore' }, 'Agent')], { stop: 'tool_use' }),
  ...subTurn('toolu_a1'),
  user([result('toolu_a1', 'ok')], { result: done('agent-9', { agentType: 'Explore' }) }),
]);
add('task with no prompt and no type', [
  init(),
  assistant('msg_1', [task('toolu_t1', {})], { stop: 'tool_use' }),
  user([result('toolu_t1', 'ok')], { result: { status: 'completed' } }),
]);
add('task input not an object', [
  init(),
  assistant('msg_1', [task('toolu_t1', 'go')], { stop: 'tool_use' }),
]);
add('task id blank is not a task', [
  init(),
  assistant('msg_1', [task('   ', { prompt: PROMPT }), task(7, { prompt: PROMPT })], { stop: 'tool_use' }),
]);
add('task left open at a clean close', [
  init(),
  assistant('msg_1', [task('toolu_t1', { prompt: PROMPT })], { stop: 'tool_use' }),
  assistant('msg_sub', [tool('toolu_bash', 'Bash', { command: 'ls' })], { parent: 'toolu_t1', stop: 'tool_use' }),
]);
for (const reason of ['canceled', 'timeout', 'stream_incomplete']) {
  add('task left open, ' + reason, [
    init(),
    assistant('msg_1', [task('toolu_t1', { prompt: PROMPT })], { stop: 'tool_use' }),
    assistant('msg_sub', [tool('toolu_bash', 'Bash', { command: 'ls' })], { parent: 'toolu_t1', stop: 'tool_use' }),
  ], reason);
}
add('child tool fails', [
  init(),
  assistant('msg_1', [task('toolu_t1', { prompt: PROMPT })], { stop: 'tool_use' }),
  assistant('msg_sub', [tool('toolu_bash', 'Bash', { command: 'false' })], { parent: 'toolu_t1', stop: 'tool_use' }),
  user([result('toolu_bash', 'exit 1', true)], { parent: 'toolu_t1' }),
  assistant('msg_sub2', [text('It failed.')], { parent: 'toolu_t1', stop: 'end_turn' }),
  user([result('toolu_t1', 'failed', true)]),
]);
add('child assistant error', [
  init(),
  assistant('msg_1', [task('toolu_t1', { prompt: PROMPT })], { stop: 'tool_use' }),
  assistant('msg_sub', [text('')], { parent: 'toolu_t1', error: 'rate_limit' }),
  assistant('msg_sub2', [text('')], { parent: 'toolu_t1', error: '   ' }),
]);
add('task result statuses', [
  init(),
  assistant('msg_1', [task('toolu_c', { prompt: 'a' }), task('toolu_cc', { prompt: 'b' }), task('toolu_f', { prompt: 'c' }), task('toolu_e', { prompt: 'd' }), task('toolu_u', { prompt: 'e' }), task('toolu_n', { prompt: 'f' })], { stop: 'tool_use' }),
  user([result('toolu_c'), result('toolu_cc')], { result: { status: 'canceled' } }),
  user([result('toolu_cc')], { result: { status: 'cancelled' } }),
  user([result('toolu_f')], { result: { status: 'failed' } }),
  user([result('toolu_e')], { result: { status: 'error' } }),
  user([result('toolu_u')], { result: { status: 'running' } }),
  user([result('toolu_n')], { result: 'not an object' }),
], 'stream_incomplete');
add('unknown stop reason keeps the child open', [
  init(),
  assistant('msg_1', [task('toolu_t1', { prompt: PROMPT })], { stop: 'tool_use' }),
  assistant('msg_sub', [text('cut')], { parent: 'toolu_t1', stop: 'max_tokens' }),
]);
add('nested task', [
  init(),
  assistant('msg_1', [task('toolu_t1', { prompt: PROMPT })], { stop: 'tool_use' }),
  assistant('msg_sub', [task('toolu_t2', { prompt: 'Read the crane schedule.', subagent_type: 'Explore' })], { parent: 'toolu_t1', stop: 'tool_use' }),
  ...subTurn('toolu_t2'),
  user([result('toolu_t2', 'ok')], { parent: 'toolu_t1' }),
  assistant('msg_sub_x', [text('Both done.')], { parent: 'toolu_t1', stop: 'end_turn' }),
  user([result('toolu_t1', 'ok')], { result: done('agent-1') }),
]);
add('frames of an unknown parent are ignored', [
  init(),
  assistant('msg_sub', [task('toolu_x', { prompt: PROMPT }), tool('toolu_b', 'Bash')], { parent: 'toolu_nobody', stop: 'end_turn' }),
  user([result('toolu_b')], { parent: 'toolu_nobody' }),
]);
add('session changes after a task', [
  init(),
  assistant('msg_1', [task('toolu_t1', { prompt: PROMPT })], { stop: 'tool_use' }),
  init('sess-other'),
  assistant('msg_2', [task('toolu_t2', { prompt: PROMPT })], { stop: 'tool_use' }),
  ...subTurn('toolu_t1'),
  user([result('toolu_t1')], { result: done() }),
]);
add('init after a task', [
  assistant('msg_1', [task('toolu_t1', { prompt: PROMPT })], { stop: 'tool_use' }),
  init(),
  user([result('toolu_t1')], { result: done() }),
]);
add('no init at all', [
  assistant('msg_1', [task('toolu_t1', { prompt: PROMPT })], { stop: 'tool_use' }),
  ...subTurn('toolu_t1'),
  user([result('toolu_t1')], { result: done() }),
]);
add('same init twice', [init(), init(), assistant('msg_1', [task('toolu_t1', { prompt: PROMPT })], { stop: 'tool_use' }), user([result('toolu_t1')], { result: done() })]);
add('task parent rebound', [
  init(),
  assistant('msg_1', [task('toolu_t1', { prompt: PROMPT }), task('toolu_t2', { prompt: PROMPT })], { stop: 'tool_use' }),
  assistant('msg_sub', [task('toolu_t1', { prompt: PROMPT })], { parent: 'toolu_t2', stop: 'tool_use' }),
  user([result('toolu_t1')], { result: done() }),
]);
add('same task again, same parent', [
  init(),
  assistant('msg_1', [task('toolu_t1', { prompt: PROMPT })], { stop: 'tool_use' }),
  assistant('msg_1', [task('toolu_t1', { prompt: PROMPT })], { stop: 'tool_use' }),
  user([result('toolu_t1')], { result: done() }),
]);
add('native agent type rebound', [
  init(),
  assistant('msg_1', [task('toolu_t1', { prompt: PROMPT, subagent_type: 'general-purpose' })], { stop: 'tool_use' }),
  user([result('toolu_t1')], { result: done('agent-1', { agentType: 'Explore' }) }),
]);
add('native agent id reused', [
  init(),
  assistant('msg_1', [task('toolu_t1', { prompt: 'a' }), task('toolu_t2', { prompt: 'b' })], { stop: 'tool_use' }),
  user([result('toolu_t1')], { result: done('agent-same') }),
  user([result('toolu_t2')], { result: done('agent-same') }),
]);
add('terminal state conflict', [
  init(),
  assistant('msg_1', [task('toolu_t1', { prompt: PROMPT })], { stop: 'tool_use' }),
  user([result('toolu_t1')], { result: done() }),
  user([result('toolu_t1', 'x', true)]),
]);
add('the same terminal twice is no conflict', [
  init(),
  assistant('msg_1', [task('toolu_t1', { prompt: PROMPT })], { stop: 'tool_use' }),
  assistant('msg_sub', [text('ok')], { parent: 'toolu_t1', stop: 'end_turn' }),
  user([result('toolu_t1')], { result: done() }),
]);
add('child tool name rebound', [
  init(),
  assistant('msg_1', [task('toolu_t1', { prompt: PROMPT })], { stop: 'tool_use' }),
  assistant('msg_sub', [tool('toolu_b', 'Bash')], { parent: 'toolu_t1', stop: 'tool_use' }),
  assistant('msg_sub2', [tool('toolu_b', 'Read')], { parent: 'toolu_t1', stop: 'tool_use' }),
  user([result('toolu_b')], { parent: 'toolu_t1' }),
]);
add('child tool call reused by another child', [
  init(),
  assistant('msg_1', [task('toolu_t1', { prompt: 'a' }), task('toolu_t2', { prompt: 'b' })], { stop: 'tool_use' }),
  assistant('msg_sub', [tool('toolu_b', 'Bash')], { parent: 'toolu_t1', stop: 'tool_use' }),
  assistant('msg_sub2', [tool('toolu_b', 'Bash')], { parent: 'toolu_t2', stop: 'tool_use' }),
  user([result('toolu_b')], { parent: 'toolu_t1' }),
], 'canceled');
add('child tool terminal conflict', [
  init(),
  assistant('msg_1', [task('toolu_t1', { prompt: PROMPT })], { stop: 'tool_use' }),
  assistant('msg_sub', [tool('toolu_b', 'Bash')], { parent: 'toolu_t1', stop: 'tool_use' }),
  user([result('toolu_b')], { parent: 'toolu_t1' }),
  user([result('toolu_b', 'x', true)], { parent: 'toolu_t1' }),
  user([result('toolu_b')], { parent: 'toolu_t1' }),
]);
add('child tool names that are not safe', [
  init(),
  assistant('msg_1', [task('toolu_t1', { prompt: PROMPT })], { stop: 'tool_use' }),
  assistant('msg_sub', [tool('toolu_1', '1bad'), tool('toolu_2', 'mcp__yard__crane.list:v2'), tool('toolu_3', 'a'.repeat(129)), tool('', 'Bash'), tool('toolu_5', 'has space')], { parent: 'toolu_t1', stop: 'tool_use' }),
  user([result('toolu_2'), result('toolu_9'), { type: 'text', text: 'x' }, result('')], { parent: 'toolu_t1' }),
]);
add('prompt redacted', [
  init(),
  assistant('msg_1', [task('toolu_t1', { prompt: 'Read /Users/meranti/yard/gate.csv with key sk-ant-api03-' + 'A'.repeat(40) + ' and token ghp_' + 'b'.repeat(36) + ' then C:\\Yard\\gate.csv' })], { stop: 'tool_use' }),
  user([result('toolu_t1')], { result: done() }),
]);
add('prompt truncated', [
  init(),
  assistant('msg_1', [task('toolu_t1', { prompt: 'Meranti Yard gate log ü 🌍 '.repeat(800) })], { stop: 'tool_use' }),
  user([result('toolu_t1')], { result: done() }),
]);
add('prompt blank', [
  init(),
  assistant('msg_1', [task('toolu_t1', { prompt: '   ', subagent_type: '  ' })], { stop: 'tool_use' }),
  user([result('toolu_t1')], { result: done() }),
]);
add('usage edge values', [
  init(),
  assistant('msg_1', [task('toolu_a', { prompt: 'a' }), task('toolu_b', { prompt: 'b' }), task('toolu_c', { prompt: 'c' })], { stop: 'tool_use' }),
  user([result('toolu_a')], { result: { status: 'completed', usage: { input_tokens: -1, output_tokens: 'x', cache_read_input_tokens: 0 }, totalTokens: 0.5, totalDurationMs: -3 } }),
  user([result('toolu_b')], { result: { status: 'completed', usage: {}, agentId: '  ', resolvedModel: '' } }),
  user([result('toolu_c')], { result: { status: 'completed', usage: 'none', totalDurationMs: 0 } }),
]);
add('main text is kept, only child frames are dropped', [
  init(),
  assistant('msg_1', [text('Looking first.'), task('toolu_t1', { prompt: PROMPT })], { stop: 'tool_use' }),
  assistant('msg_sub', [text('sub says hi')], { parent: 'toolu_t1', stop: 'end_turn' }),
  j({ type: 'user', message: { role: 'user', content: [result('toolu_t1')] }, parent_tool_use_id: '   ', tool_use_result: done() }),
  assistant('msg_2', [text('Done.')], { stop: 'end_turn' }),
]);
add('frames that are not records', ['[1,2]', '"text"', 'null', 'not json', init()]);

// The live proofs' mock claude (tools/e2e/live/mock/claude.mjs), [mock:task] mode, as it prints it in a
// temporary folder: its random session and message ids numbered, the folder written as /tmp/meranti.
add('mock task', mockLines('Make a gate log page [mock:task]'));
add('mock task, canceled', mockLines('Make a gate log page [mock:task]').slice(0, 4), 'canceled');

function mockLines(prompt) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'spk-child-golden-')));
  try {
    mkdirSync(join(dir, '.mock'));
    const input = JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: prompt }] } }) + '\n';
    const out = spawnSync(process.execPath, [resolve(root, 'tools/e2e/live/mock/claude.mjs'), '-p'], { cwd: dir, input, encoding: 'utf8', timeout: 30_000 });
    if (out.status !== 0) throw new Error('mock claude: exit ' + out.status + ' ' + out.stderr);
    const ids = new Map();
    const number = (s, re, name) => s.replace(re, (m) => { if (!ids.has(m)) ids.set(m, name + ids.size); return ids.get(m); });
    return out.stdout.split('\n').filter((l) => l.trim()).map((line) => {
      let s = line.split(dir).join('/tmp/meranti');
      s = number(s, /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, 'mock-session-');
      return number(s, /msg_[0-9a-f]{24}/g, 'msg_mock_');
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const golden = JSON.stringify({ cases: cases.map((c) => ({ ...c, events: run(c.lines, c.reason) })) }, null, 1) + '\n';
const write = process.argv.includes('--write');
const before = existsSync(target) ? readFileSync(target, 'utf8') : '';
const factCount = (golden.match(/claude_child_(tool_)?runtime_fact/g) ?? []).length;
if (write) {
  writeFileSync(target, golden);
  console.log('child-evidence-golden: wrote ' + cases.length + ' cases (' + factCount + ' facts) to ' + target);
} else if (before === golden) {
  console.log('child-evidence-golden: ' + cases.length + ' cases (' + factCount + ' facts), golden current');
} else {
  console.error('child-evidence-golden: the golden would change; run with --write and replay the Rust test');
  process.exit(1);
}
