#!/usr/bin/env node
// The request script of the `conversations` group (card OD-B7): a project's conversations, their
// messages and message cards, and the preview comments kept under a conversation, driven through
// the parity recorder in order. Everything is made up (fictional Meranti Yard). The two projects are
// made on the engine itself (rules.json `setup` makes them for the replay). Record in the fixture,
// on a fresh data folder:
//   SPEKIN_OD_PORT=9186 SPEKIN_RECORD_PORT=9187 node tools/parity/scenarios/conversations.mjs
import { readFileSync } from 'node:fs';
import { request } from 'node:http';
import { LOOPBACK, port } from '../lib.mjs';

const recorder = port(process.env, 'SPEKIN_RECORD_PORT', 8791);
const engine = port(process.env, 'SPEKIN_OD_PORT', 8790);
const rules = JSON.parse(readFileSync(new URL('../rules.json', import.meta.url), 'utf8'));

function send(target, method, path, { body, headers = {} } = {}) {
  const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
  const sent = payload ? { 'content-type': 'application/json', 'content-length': payload.length, ...headers } : headers;
  return new Promise((resolve, reject) => {
    const req = request({ host: LOOPBACK, port: target, method, path, headers: sent, agent: false }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString();
        let value = text;
        try {
          value = JSON.parse(text);
        } catch {
          // not JSON
        }
        resolve({ status: res.statusCode, body: value });
      });
    });
    req.on('error', reject);
    req.end(payload ?? undefined);
  });
}

// The engine orders conversations by the time of the last change: keep two changes out of one millisecond.
const pause = () => new Promise((resolve) => setTimeout(resolve, 25));
async function call(method, path, status = 200, options) {
  await pause();
  const answer = await send(recorder, method, path, options);
  console.log(answer.status + ' ' + method + ' ' + path);
  if (answer.status !== status) throw new Error(method + ' ' + path + ' answered ' + answer.status + ', the script expects ' + status + ': ' + JSON.stringify(answer.body).slice(0, 400));
  return answer.body;
}
const json = (body, headers) => ({ body, headers });

const P = '/api/projects/meranti-talk';
const B = '/api/projects/meranti-talk-berth';
const ndjson = { accept: 'application/x-ndjson' };

const main = async () => {
  for (const step of rules.groups.conversations.setup) {
    const made = await send(engine, step.method, step.path, { body: step.body });
    if (made.status !== 200) throw new Error(step.path + ' answered ' + made.status + ': record on a fresh data folder');
  }
  const first = 'meranti-talk-first';
  const C = P + '/conversations';
  const at = (conversation) => C + '/' + conversation;
  const put = (conversation, id, body, status = 200) => call('PUT', at(conversation) + '/messages/' + id, status, json(body));
  const read = (conversation, status) => call('GET', at(conversation) + '/messages', status);
  const list = (base = C) => call('GET', base);

  // ---- Conversations ----
  await list();
  await list(B + '/conversations');
  await call('GET', '/api/projects/meranti-missing/conversations', 404);
  await call('POST', '/api/projects/meranti-missing/conversations', 404, json({ title: 'Nobody' }));
  const planning = (await call('POST', C, 200, json({ title: '  Berth planning  ', sessionMode: 'chat' }))).conversation.id;
  const bare = (await call('POST', C, 200, json({}))).conversation.id;
  await call('POST', C, 200, json({ title: 5, sessionMode: 'plan', id: 'meranti-ignored', projectId: 'meranti-talk-berth' }));
  await call('POST', C, 200, json({ title: '   ' }));
  await call('POST', C, 400, json({ sessionMode: 'sketch' }));
  await call('POST', C, 400, json({ sessionMode: null }));
  await list();
  await call('PATCH', at(bare), 200, json({ title: 'Gate log' }));
  await call('PATCH', at(bare), 200, json({ sessionMode: 'chat' }));
  await call('PATCH', at(bare), 200, json({ title: null, id: 'meranti-other', projectId: 'meranti-talk-berth' }));
  await call('PATCH', at(bare), 200, json({ title: 7 }));
  await call('PATCH', at(bare), 200, json({ title: 'Crane notes', updatedAt: 1700000000000 }));
  await call('PATCH', at(bare), 200, json({}));
  await call('PATCH', at(bare), 400, json({ sessionMode: 'sketch' }));
  await call('PATCH', at('meranti-no-chat'), 404, json({ title: 'x' }));
  await call('PATCH', B + '/conversations/' + bare, 404, json({ title: 'x' }));
  await call('PATCH', '/api/projects/meranti-missing/conversations/' + bare, 404, json({ title: 'x' }));
  await call('PATCH', at('comment-anchor-meranti'), 404, json({ title: 'x' }));
  await list();

  // ---- Messages: the web client's writes ----
  await read(first);
  await put(first, 'meranti-u1', { id: 'meranti-u1', role: 'user', content: 'Add a berth column to the gate log', createdAt: 1700000001000, sessionMode: 'design', attachments: [{ path: 'refs/gate.png', name: 'gate.png', kind: 'image' }], commentAttachments: [{ id: 'c1', comment: 'wider' }], preTurnFileNames: ['index.html'], runContext: { plugins: [] }, appliedPluginSnapshot: { pluginId: 'example-web-prototype' } });
  const running = {
    role: 'assistant', content: 'Adding', agentId: 'claude', agentName: 'Claude Code', runId: 'meranti-run-1', runStatus: 'running', lastRunEventId: 5, startedAt: 1700000002000,
    events: [
      { kind: 'status', label: 'thinking' },
      { kind: 'thinking', text: 'The gate log ' }, { kind: 'thinking', text: 'needs a column.' },
      { kind: 'done_key', key: 'meranti-key-1' },
      { kind: 'text', text: 'Add' }, { kind: 'text', text: 'ing' },
      { kind: 'tool_use', id: 't1', name: 'TodoWrite', input: { todos: [{ content: 'Add column', status: 'pending' }] } },
      { kind: 'tool_use', id: 't1', name: 'TodoWrite', input: { todos: [{ content: 'Add column', status: 'pending' }] } },
      { kind: 'tool_use', id: 't1', name: 'TodoWrite', input: { todos: [{ content: 'Add column', status: 'completed' }] } },
      { kind: 'tool_result', toolUseId: 't1', content: 'ok', isError: false },
      { kind: 'tool_result', toolUseId: 't1', content: 'ok', isError: false },
    ],
  };
  await put(first, 'meranti-a1', running);
  await read(first);
  await list();
  // A stale snapshot with fewer events, and one that names no run: neither takes anything back.
  await put(first, 'meranti-a1', { role: 'assistant', content: 'Ad', runId: 'meranti-run-1', runStatus: 'queued', lastRunEventId: '2', events: [{ kind: 'status', label: 'thinking' }] });
  await put(first, 'meranti-a1', { role: 'assistant', content: '', events: [] });
  // The same events, a longer text, a later cursor.
  await put(first, 'meranti-a1', { ...running, content: 'Adding the column now', lastRunEventId: '9', startedAt: 1700000009999 });
  // The end of the run, written by the client because the engine does not know the run.
  const ended = { ...running, content: 'Added the berth column.', runStatus: 'succeeded', lastRunEventId: '12', endedAt: 1700000042000, events: [...running.events, { kind: 'usage', inputTokens: 1200, outputTokens: 80, durationMs: 40000 }], producedFiles: [{ name: 'index.html', path: 'index.html', size: 512, kind: 'html' }], traceObjectFiles: [{ name: 'trace.json' }], feedback: { rating: 'positive' }, resultDeliveryState: 'delivered', taskAnalytics: { taskExecutionId: 'meranti-task' }, telemetryFinalized: true };
  await put(first, 'meranti-a1', ended);
  // After the end: a non-terminal copy, another terminal status, an older run, a newer end time.
  await put(first, 'meranti-a1', { ...running, content: 'Adding', events: [] });
  await put(first, 'meranti-a1', { ...ended, runStatus: 'failed', content: 'Failed', endedAt: 1600000000000 });
  await put(first, 'meranti-a1', { ...running, runId: 'meranti-run-0', content: 'Old attempt' });
  await put(first, 'meranti-a1', { ...ended, feedback: { rating: 'negative' }, endedAt: 1700000050000, taskAnalytics: undefined });
  await put(first, 'meranti-a1', { ...ended, content: 'A later edit', taskAnalytics: null });
  // A sibling row cannot take in the first run's stream.
  await put(first, 'meranti-a2', { role: 'assistant', content: '', runId: 'meranti-run-2', runStatus: 'running', events: [{ kind: 'done_key', key: 'meranti-key-2' }] });
  await put(first, 'meranti-a2', { role: 'assistant', content: 'Both answers', runId: 'meranti-run-2', runStatus: 'succeeded', endedAt: 1700000060000, events: [{ kind: 'done_key', key: 'meranti-key-2' }, { kind: 'done_key', key: 'meranti-key-1' }, { kind: 'text', text: 'Both answers' }], feedback: { rating: 'positive' } });
  await put(first, 'meranti-a2', { role: 'assistant', content: 'Second answer', runId: 'meranti-run-2', runStatus: 'canceled', cancelOrigin: 'user_stop', endedAt: 1700000061000, events: [{ kind: 'done_key', key: 'meranti-key-2' }, { kind: 'text', text: 'Second answer' }] });
  // Columns keep what was sent: a time as text, a fraction, unknown choices dropped.
  await put(first, 'meranti-odd', { role: 'assistant', content: 'Odd', runStatus: 'failed', startedAt: 1700000070000.5, endedAt: 'later', lastRunEventId: 2.5, sessionMode: 'sketch', resultDeliveryState: 'lost', cancelOrigin: 'nobody', forkedInto: { conversationId: 'x' }, attachments: [], producedFiles: 0, feedback: '', agentId: '', createdAt: 'yesterday', unknownField: true });
  await put(first, 'meranti-late', { role: 'assistant', content: 'No times', runStatus: 'succeeded', events: [{ kind: 'usage', durationMs: 1500 }] });
  await list();
  // A protocol tail the assistant's text must not show.
  const tail = '</｜｜DSML｜｜parameter>\n</｜｜DSML｜｜invoke>\n</｜｜DSML｜｜tool_calls>';
  await put(first, 'meranti-tail', { role: 'assistant', content: 'Berth board ready.' + tail, events: [{ kind: 'text', text: 'Berth board ready.' + tail.slice(0, 20) }, { kind: 'status', label: 'x' }, { kind: 'text', text: tail.slice(20) }] });
  await put(first, 'meranti-tail-user', { role: 'user', content: 'Keep ' + tail });
  // Events over the engine's size budget are shortened as it stores them.
  const long = 'Meranti yard gate log line. '.repeat(2350);
  await put(first, 'meranti-big', { role: 'assistant', content: 'Large', events: [
    { kind: 'tool_use', id: 'w1', name: 'Write', input: { file_path: 'gate.html', content: 'first line\n' + long } },
    { kind: 'tool_result', toolUseId: 'w1', content: long, isError: false },
    { kind: 'raw', line: long },
    { kind: 'note', detail: long },
    { kind: 'text', text: 'kept whole' },
  ] });
  // Claimed once.
  await put(first, 'meranti-once', { role: 'user', content: 'The gate opens at six', createOnly: true });
  await put(first, 'meranti-once', { role: 'user', content: 'The gate opens at seven', createOnly: true });
  await put(first, 'meranti-once', { role: 'user', content: 'The gate opens at eight' });
  // Cards: refs sent once are kept.
  const refs = [{ id: 'meranti-card', label: 'Gate log', kind: 'html', displayPolicy: 'immutable_snapshot', snapshotId: null }, { label: 'broken' }, { label: 'Poster', kind: 'sketchbook', displayPolicy: 'latest_with_static_preview' }];
  await put(first, 'meranti-cards', { role: 'assistant', content: 'Two cards', runStatus: 'succeeded', startedAt: 1700000080000, endedAt: 1700000081000, artifactRefs: refs });
  await put(first, 'meranti-cards', { role: 'assistant', content: 'Two cards', runStatus: 'succeeded', startedAt: 1700000080000, endedAt: 1700000081000, artifactRefs: [{ label: 'Other', kind: 'html', displayPolicy: 'immutable_snapshot' }] });
  await call('GET', at(first) + '/messages/meranti-cards/artifacts');
  await call('GET', at(first) + '/messages/meranti-u1/artifacts');
  await call('GET', at(first) + '/messages/meranti-gone/artifacts', 404);
  await call('GET', at(planning) + '/messages/meranti-cards/artifacts', 404);
  await call('GET', B + '/conversations/' + first + '/messages/meranti-cards/artifacts', 404);
  // Refused.
  await put(first, 'meranti-u1', { id: 'meranti-u2', role: 'user', content: 'x' }, 400);
  await put(planning, 'meranti-u1', { role: 'user', content: 'x' }, 404);
  await put('meranti-no-chat', 'meranti-u1', { role: 'user', content: 'x' }, 404);
  await call('PUT', B + '/conversations/' + first + '/messages/meranti-u1', 404, json({ role: 'user', content: 'x' }));
  await read('meranti-no-chat', 404);
  await call('GET', B + '/conversations/' + first + '/messages', 404);
  await call('GET', '/api/projects/meranti-missing/conversations/' + first + '/messages', 404);
  await read(first);
  await call('GET', at(first) + '/messages', 200, { headers: ndjson });
  await call('GET', at(first) + '/messages', 200, { headers: { accept: 'application/json, application/x-ndjson;q=0.5' } });
  await call('GET', at(planning) + '/messages', 200, { headers: ndjson });
  await list();

  // ---- A new conversation from a reply ----
  const fork = (await call('POST', C, 200, json({ seedFromConversationId: first, forkAfterMessageId: 'meranti-a1' }))).conversation.id;
  await read(fork);
  await call('PATCH', at(first), 200, json({ title: 'Gate log' }));
  const one = (await call('POST', C, 200, json({ seedFromConversationId: first, forkAfterMessageId: 'meranti-a1' }))).conversation.id;
  await read(one);
  await call('POST', C, 200, json({ seedFromConversationId: first, forkAfterMessageId: 'meranti-u1' }));
  await call('POST', C, 200, json({ seedFromConversationId: one }));
  await call('POST', C, 200, json({ seedFromConversationId: first, title: 'My own name', sessionMode: 'plan' }));
  await call('POST', C, 200, json({ seedFromConversationId: planning }));
  await call('POST', C, 200, json({ seedFromConversationId: 'meranti-no-chat' }));
  await call('POST', C, 404, json({ forkAfterMessageId: 'meranti-a1' }));
  await call('POST', C, 404, json({ seedFromConversationId: 'meranti-no-chat', forkAfterMessageId: 'meranti-a1' }));
  await call('POST', C, 404, json({ seedFromConversationId: first, forkAfterMessageId: 'meranti-gone' }));
  await call('POST', C, 400, json({ seedFromConversationId: first, forkAfterMessageId: 'meranti-gone', forkFallbackMessage: { id: 'meranti-gone', role: 'assistant', content: 'Unsaved' } }));
  await call('POST', C, 404, json({ seedFromConversationId: first, forkAfterMessageId: 'meranti-gone', forkFallbackMessage: { id: 'meranti-gone', role: 'assistant', content: 'Unsaved' }, forkFallbackPredecessorMessageId: 'meranti-nowhere' }));
  const fallback = (await call('POST', C, 200, json({ seedFromConversationId: first, forkAfterMessageId: 'meranti-gone', forkFallbackMessage: { id: 'meranti-gone', role: 'assistant', content: 'Unsaved reply', runId: 'meranti-run-9', runStatus: 'running' }, forkFallbackPredecessorMessageId: 'meranti-u1' }))).conversation.id;
  await read(fallback);
  await call('POST', C, 200, json({ seedFromConversationId: first, forkAfterMessageId: 'meranti-gone', forkFallbackMessage: { id: 'meranti-gone', role: 'user', content: 'Alone' }, forkFallbackPredecessorMessageId: null }));
  const seeded = (await call('POST', C, 200, json({ seedFromConversationId: first, forkAfterMessageId: 'c2', seedMessages: [{ id: 'c1', role: 'user', content: 'From the screen' }, { id: 'c2', role: 'assistant', content: 'Answer', runStatus: 'failed', runId: 'meranti-run-8', lastRunEventId: '3' }, { id: 'c3', role: 'user', content: 'Dropped' }, null, { content: 'no role' }] }))).conversation.id;
  await read(seeded);
  await list();

  // ---- Preview comments ----
  const notes = at(planning) + '/comments';
  const target = { filePath: 'index.html', elementId: 'hero', selector: '#hero', label: 'Hero', text: '  Berth   board \n today ', position: { x: 1.4, y: 2.6, width: 'wide', height: 10.5 }, htmlHint: '<h1 id="hero">' };
  await call('GET', notes);
  const note = (await call('POST', notes, 200, json({ target, note: '  Make the title blue ', authorMemberId: 'forged', sourceFileId: 'forged' }))).comment.id;
  await call('POST', notes, 200, json({ target: { ...target, filePath: 'berths.css', elementId: 'row', selectionKind: 'pod', memberCount: 4, slideIndex: 1.6, anchoredVersion: 3.2, podMembers: [{ elementId: ' a ', selector: '.a', label: 'A', text: ' one  two ', style: { color: ' red ', margin: '4px' } }], style: { fontSize: '14px', color: '' } }, attachments: [{ path: ' shots/gate.png ' }, { path: '' }, { path: 'shots/b.png', name: ' B ' }, 'x'] }));
  await call('POST', notes, 200, json({ target: { ...target, elementId: 'empty', selectionKind: 'pod', memberCount: 2.4, position: null }, note: 'Pod without members' }));
  await call('GET', notes);
  await call('POST', notes, 400, json({ target }));
  await call('POST', notes, 400, json({ note: 'x' }));
  await call('POST', notes, 400, json({ target: { ...target, elementId: ' ' }, note: 'x' }));
  await call('POST', notes, 400, json({ target: { ...target, selector: 4 }, note: 'x' }));
  await call('POST', notes, 400, json({ target: { ...target, label: undefined }, note: 'x' }));
  await call('POST', notes, 400, json({ target: { ...target, filePath: '../outside.html' }, note: 'x' }));
  await call('POST', notes, 400, json({ target: { ...target, selectionKind: 'pod', podMembers: [{ elementId: 'a' }] }, note: 'x' }));
  await call('POST', notes, 404, json({ id: 'cmt_meranti_missing', target, note: 'x' }));
  await call('POST', notes, 413, json({ target, note: 'Meranti '.repeat(9000) }));
  await call('PATCH', notes + '/' + note, 200, json({ status: 'resolved' }));
  await call('PATCH', notes + '/' + note, 400, json({ status: 'done' }));
  await call('PATCH', notes + '/cmt_meranti_missing', 404, json({ status: 'resolved' }));
  await call('PATCH', notes + '/' + note + '/anchor', 200, json({ anchorState: 'moved', lastGoodPosition: { x: 3.5 }, anchoredVersion: 2.5 }));
  await call('PATCH', notes + '/' + note + '/anchor', 200, json({ anchorState: 'lost' }));
  await call('PATCH', notes + '/' + note + '/anchor', 200, json({ anchorState: 'sideways' }));
  await call('PATCH', notes + '/cmt_meranti_missing/anchor', 404, json({ anchorState: 'lost' }));
  await call('PATCH', notes + '/' + note + '/reorder', 200, json({ sortKey: '2.5' }));
  await call('PATCH', notes + '/' + note + '/reorder', 400, json({}));
  await call('PATCH', notes + '/cmt_meranti_missing/reorder', 404, json({ sortKey: 1 }));
  await call('POST', notes, 200, json({ id: note, target: { ...target, label: 'Title', slideIndex: -3 }, note: 'Blue, not navy' }));
  await call('GET', notes);
  await call('GET', at(first) + '/comments');
  await call('PATCH', at(first) + '/comments/' + note, 404, json({ status: 'open' }));
  await call('POST', notes + '/pull', 503, json({}));
  await call('GET', at('meranti-no-chat') + '/comments', 404);
  await call('POST', at('meranti-no-chat') + '/comments', 404, json({ target, note: 'x' }));
  await call('POST', at('meranti-no-chat') + '/comments/pull', 404, json({}));
  await call('PATCH', at('meranti-no-chat') + '/comments/' + note, 404, json({ status: 'open' }));
  await call('PATCH', at('meranti-no-chat') + '/comments/' + note + '/anchor', 404, json({}));
  await call('PATCH', at('meranti-no-chat') + '/comments/' + note + '/reorder', 404, json({ sortKey: 1 }));
  await call('DELETE', at('meranti-no-chat') + '/comments/' + note, 404);
  await call('DELETE', notes + '/' + note);
  await call('DELETE', notes + '/' + note, 404);
  await call('GET', notes);

  // ---- Removing ----
  await call('DELETE', B + '/conversations/' + planning, 404);
  await call('DELETE', at('meranti-no-chat'), 404);
  await call('DELETE', '/api/projects/meranti-missing/conversations/' + planning, 404);
  await call('DELETE', at(planning));
  await call('DELETE', at(planning), 404);
  await read(planning, 404);
  await call('GET', notes, 404);
  await call('DELETE', at(first));
  await read(one);
  await list();
  await list(B + '/conversations');
};

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
