// Tests for the parity gate's pure parts (card OD-B0): redaction, bodies, the normaliser and the diff.
// Run with: node --test tools/parity/lib.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  compareCase, createEventParser, createIdMap, createRedactor, diff, groupOf, groupStatus, gateExitCode, loadCases, normalise, parseBody, parsePath, readPorted, reportMarkdown, rulesFor, saveCase,
} from './lib.mjs';

const dir = (t) => {
  const d = mkdtempSync(join(tmpdir(), 'spekin-parity-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  return d;
};
// Built by concatenation so the repo's secret scan (rules.mjs R7) does not see a key in this file.
const FAKE_KEY = 'sk-' + 'ant-' + 'abcdefghijklmnopqrstuvwx';
const FAKE_GH = 'gh' + 'p_' + 'abcdefghijklmnopqrstuvwxyz0123456789';

test('a case group is the first path segment after /api', () => {
  assert.equal(groupOf('/api/health'), 'health');
  assert.equal(groupOf('/api/projects/p1/files'), 'projects');
  assert.equal(groupOf('/api/agents?fresh=1'), 'agents');
});

test('a path outside /api, an empty group or a folder escape has no group', () => {
  for (const p of ['/', '/api', '/api/', '/apix/health', '/artifacts/a.html', '/api/../etc', '/api/..%2Fx', '/api/.hidden']) assert.equal(groupOf(p), null, p);
});

test('a group may claim paths by pattern, so the file routes under a project are their own group (OD-B3)', () => {
  const rules = { groups: { files: { routes: '^/api/projects/[^/]+/(files|raw|upload)(/|$)' }, projects: {} } };
  assert.equal(groupOf('/api/projects/p1/files?since=1', rules), 'files');
  assert.equal(groupOf('/api/projects/p1/raw/a/b.png', rules), 'files');
  assert.equal(groupOf('/api/projects/p1/upload', rules), 'files');
  assert.equal(groupOf('/api/projects/p1', rules), 'projects');
  assert.equal(groupOf('/api/projects/p1/filesystem', rules), 'projects');
  assert.equal(groupOf('/api/projects/p1/files/../../x', rules), null, 'a folder escape still has no group');
});

test('saveCase writes a claimed path into its own group', (t) => {
  const cases = dir(t);
  const rules = { groups: { files: { stateful: true, routes: '^/api/projects/[^/]+/files$' } } };
  saveCase(cases, { method: 'GET', path: '/api/projects/p1/files', query: '', headers: {}, body: null, status: 200, kind: 'json', response: { files: [] } }, rules);
  assert.deepEqual(readdirSync(cases), ['files']);
});

test('a group says which groups replay before it and what it sets up first', () => {
  const setup = [{ method: 'POST', path: '/api/projects', body: { id: 'a' } }];
  const r = rulesFor({ groups: { files: { stateful: true, after: ['projects'], setup, routes: '^x' } } }, 'files');
  assert.deepEqual([r.after, r.setup], [['projects'], setup]);
});

test('a capture may take part of a value, so a preview scope is learnt from its URL', () => {
  const ids = createIdMap([{ path: '$.url', match: '/preview/([^/]+)/' }]);
  const was = '2f0a2b9e-1111-4222-8333-444455556666';
  const now = '9c1d7e10-aaaa-4bbb-8ccc-ddddeeeeffff';
  ids.learn({ url: '/api/projects/p/preview/' + was + '/a.html' }, { url: '/api/projects/p/preview/' + now + '/a.html' });
  assert.equal(ids.swap('/api/projects/p/preview/' + was + '/renew'), '/api/projects/p/preview/' + now + '/renew');
  const none = createIdMap([{ path: '$.url', match: '/preview/([^/]+)/' }]);
  none.learn({ url: '/nothing' }, { url: '/api/projects/p/preview/' + now + '/a.html' });
  assert.equal(none.swap(was), was);
});

const redactor = () => createRedactor({ home: '/Users/sam', repo: '/Users/sam/code/spekin', data: '/var/folders/ab/T/spk-1', user: 'samantha', host: 'sams-mac.local' });

test('the home folder, the repo and the data folder are redacted, also in URL-encoded form', () => {
  const r = redactor();
  assert.deepEqual(
    r.redact({
      a: '/Users/sam/.claude/bin/claude',
      b: '/Users/sam/code/spekin/vendor/open-design',
      c: '/private/var/folders/ab/T/spk-1/od/app.sqlite',
      d: 'path=%2FUsers%2Fsam%2Fnotes',
      e: 'cwd is "/Users/sam"',
      '/Users/sam/key': 1,
    }),
    { a: '~/.claude/bin/claude', b: '<repo>/vendor/open-design', c: '<data>/od/app.sqlite', d: 'path=~%2Fnotes', e: 'cwd is "~"', '~/key': 1 },
  );
});

test("another account's home folder is redacted too, and a longer name is not cut", () => {
  const r = redactor();
  assert.equal(r.redact('/Users/alex/x and /home/bo/y and C:\\Users\\Kim\\z'), '~/x and ~/y and ~\\z');
  assert.equal(r.redact('/Users/samuel/x'), '~/x');
  assert.equal(r.redact('/opt/homebrew/bin/node'), '/opt/homebrew/bin/node');
});

test('secrets are redacted by key name and by shape; counts and flags are kept', () => {
  const r = redactor();
  assert.deepEqual(
    r.redact({
      apiKey: 'abc', api_key: 'abc', ANTHROPIC_API_KEY: 'abc', accessToken: 'abc', token: 'abc', password: 'abc', clientSecret: 'abc',
      credentials: { user: 'x', nested: ['y'] }, hasApiKey: true, maxTokens: 4000, inputTokens: '12', tokenizer: 'cl100k', authStatus: 'ok', empty: { apiKey: '' },
      note: 'use ' + FAKE_KEY + ' now', header: 'Bearer abcdefgh12345678.ijkl', gh: FAKE_GH, mail: 'sam.p@example.com', url: 'https://bob:hunter2@host/x', q: 'a=1&api_key=zzz&b=2',
    }),
    {
      apiKey: '[redacted]', api_key: '[redacted]', ANTHROPIC_API_KEY: '[redacted]', accessToken: '[redacted]', token: '[redacted]', password: '[redacted]', clientSecret: '[redacted]',
      credentials: { user: '[redacted]', nested: ['[redacted]'] }, hasApiKey: true, maxTokens: 4000, inputTokens: '12', tokenizer: 'cl100k', authStatus: 'ok', empty: { apiKey: '' },
      note: 'use [redacted] now', header: 'Bearer [redacted]', gh: '[redacted]', mail: '[redacted-email]', url: 'https://[redacted]@host/x', q: 'a=1&api_key=[redacted]&b=2',
    },
  );
});

test('the account name and the computer name are redacted; package names with @ are not emails', () => {
  const r = redactor();
  assert.equal(r.redact('owner samantha on sams-mac.local runs pnpm@10.33.2 and @open-design/daemon'), 'owner <user> on <host> runs pnpm@10.33.2 and @open-design/daemon');
});

test('ordinary account and computer names are left alone, so a CI machine redacts nothing odd', () => {
  const r = createRedactor({ home: '/home/runner', repo: '/home/runner/work/spekin', data: '/tmp/d', user: 'runner', host: 'localhost' });
  assert.equal(r.redact('a runner on localhost in /home/runner/x'), 'a runner on localhost in ~/x');
});

test('redaction runs twice without changing the result', () => {
  const r = redactor();
  const once = r.redact({ p: '/Users/sam/x', token: 'a', q: 'token=abc', h: 'Bearer abcdefgh12345678' });
  assert.deepEqual(r.redact(once), once);
});

test('expand puts the local folders back into a request before it is replayed', () => {
  const r = redactor();
  assert.deepEqual(r.expand({ a: '~/x', b: '<repo>/y', c: ['<data>', '~'], d: 'about ~5 items', e: 3 }), { a: '/Users/sam/x', b: '/Users/sam/code/spekin/y', c: ['/var/folders/ab/T/spk-1', '/Users/sam'], d: 'about ~5 items', e: 3 });
  assert.equal(r.expandQuery('path=~%2Fa&r=<repo>'), 'path=%2FUsers%2Fsam%2Fa&r=%2FUsers%2Fsam%2Fcode%2Fspekin');
});

test('a body is JSON, text, base64 or empty', () => {
  assert.deepEqual(parseBody(Buffer.from('{"a":1}'), 'application/json; charset=utf-8'), { kind: 'json', value: { a: 1 } });
  assert.deepEqual(parseBody(Buffer.from('ok'), 'text/plain'), { kind: 'text', value: 'ok' });
  assert.deepEqual(parseBody(Buffer.from('{broken'), 'application/json'), { kind: 'text', value: '{broken' });
  assert.deepEqual(parseBody(Buffer.from([0xff, 0x00, 0xfe]), 'image/png'), { kind: 'base64', value: '/wD+' });
  assert.deepEqual(parseBody(Buffer.alloc(0), 'application/json'), { kind: 'empty', value: null });
});

test('server-sent events are parsed across chunk borders; comments are dropped', () => {
  const p = createEventParser('text/event-stream');
  const got = [
    ...p.push(': ping\n\nevent: delta\ndata: {"t":"He'),
    ...p.push('llo"}\n\nid: 7\r\ndata: line one\r\ndata: line two\r\n\r\nevent: end\ndata: done'),
    ...p.end(),
  ];
  assert.deepEqual(got, [{ event: 'delta', data: { t: 'Hello' } }, { id: '7', data: 'line one\nline two' }, { event: 'end', data: 'done' }]);
});

test('a UTF-8 character split between two chunks stays whole', () => {
  const p = createEventParser('application/x-ndjson');
  const bytes = Buffer.from('{"t":"é"}\n{"t":2}');
  assert.deepEqual([...p.push(bytes.subarray(0, 7)), ...p.push(bytes.subarray(7)), ...p.end()], [{ t: 'é' }, { t: 2 }]);
});

test('rule paths: keys, quoted keys, indexes, wildcards and recursive descent; a typo is refused', () => {
  assert.deepEqual(parsePath("$.a['b.c'][0][*].*..id"), [{ key: 'a' }, { key: 'b.c' }, { index: 0 }, { wild: true }, { wild: true }, { deep: 'id' }]);
  assert.deepEqual(parsePath('$'), []);
  for (const bad of ['a.b', '$.', '$[', '$..', '$.a b', '$[x]']) assert.throws(() => parsePath(bad), /rule path/, bad);
});

test('ignore replaces a value with its type, so a missing key or a changed type still shows', () => {
  const rules = { ignore: ['$.agents[*].version', '$..createdAt', '$.at'] };
  assert.deepEqual(normalise({ agents: [{ version: '1.2', createdAt: 5 }, { version: null }, {}], at: [1], deep: { x: [{ createdAt: 'now' }] } }, rules), {
    agents: [{ version: '<ignored:string>', createdAt: '<ignored:number>' }, { version: '<ignored:null>' }, {}],
    at: '<ignored:array>',
    deep: { x: [{ createdAt: '<ignored:string>' }] },
  });
});

test('normalise does not change its input and an absent path is not an error', () => {
  const input = { a: [2, 1], id: 'x' };
  normalise(input, { ignore: ['$.id', '$.nope.x', '$.a[9]'], unordered: ['$.a'] });
  assert.deepEqual(input, { a: [2, 1], id: 'x' });
});

test('arrays marked unordered compare in any order, nested ones first; unmarked arrays keep their order', () => {
  const rules = { unordered: ['$.agents', '$.agents[*].models'] };
  const a = normalise({ agents: [{ models: ['b', 'a'] }, { models: ['c'] }], order: [2, 1] }, rules);
  const b = normalise({ agents: [{ models: ['c'] }, { models: ['a', 'b'] }], order: [2, 1] }, rules);
  assert.deepEqual(diff(a, b), []);
  assert.equal(diff(normalise({ order: [2, 1] }, rules), normalise({ order: [1, 2] }, rules)).length, 2);
});

test('an unordered array can be matched by a key, so one changed field is one difference', () => {
  const rules = { unordered: [{ path: '$.agents', by: 'id' }] };
  const a = normalise({ agents: [{ id: 'claude', name: 'Claude' }, { id: 'codex', name: 'Codex' }] }, rules);
  const b = normalise({ agents: [{ id: 'codex', name: 'Codex' }, { id: 'claude', name: 'Aaa' }] }, rules);
  assert.deepEqual(diff(a, b), [{ path: '$.agents[0].name', expected: '"Claude"', actual: '"Aaa"' }]);
});

test('diff names every difference by path: value, type, missing, extra and length', () => {
  assert.deepEqual(diff({ a: 1, b: 'x', c: true, list: [1, 2], 'x.y': 0 }, { a: 2, b: 3, d: null, list: [1], 'x.y': 1 }), [
    { path: '$.a', expected: '1', actual: '2' },
    { path: '$.b', expected: '"x"', actual: '3' },
    { path: '$.c', expected: 'true', actual: '(missing)' },
    { path: '$.list.length', expected: '2', actual: '1' },
    { path: '$.list[1]', expected: '2', actual: '(missing)' },
    { path: "$['x.y']", expected: '0', actual: '1' },
    { path: '$.d', expected: '(missing)', actual: 'null' },
  ]);
});

test('diff ignores object key order and tells null, empty object and empty array apart', () => {
  assert.deepEqual(diff({ a: 1, b: [{ c: 1, d: 2 }] }, { b: [{ d: 2, c: 1 }], a: 1 }), []);
  for (const [x, y] of [[null, {}], [{}, []], [[], null], [0, '0']]) assert.equal(diff({ v: x }, { v: y }).length, 1);
});

test('a long value is cut in a difference', () => {
  const [d] = diff({ a: 'x'.repeat(500) }, { a: 1 });
  assert.ok(d.expected.length <= 121);
});

test('rules for a group add to the rules for all groups', () => {
  const file = { all: { ignore: ['$..createdAt'] }, groups: { agents: { ignore: ['$.v'], unordered: ['$.agents'] } } };
  assert.deepEqual(rulesFor(file, 'agents'), { ignore: ['$..createdAt', '$.v'], unordered: ['$.agents'], private: [] });
  assert.deepEqual(rulesFor(file, 'health'), { ignore: ['$..createdAt'], unordered: [], private: [] });
  assert.deepEqual(rulesFor({}, 'health'), { ignore: [], unordered: [], private: [] });
});

test('the committed rules file parses and every path in it is valid', () => {
  const file = JSON.parse(readFileSync(new URL('./rules.json', import.meta.url), 'utf8'));
  for (const r of [file.all, ...Object.values(file.groups ?? {})]) {
    for (const p of [...(r?.ignore ?? []), ...(r?.private ?? [])]) parsePath(p);
    for (const u of r?.unordered ?? []) parsePath(typeof u === 'string' ? u : u.path);
  }
});

test('the committed agents rules check which binary was picked, and take the stream in any order', () => {
  const rules = rulesFor(JSON.parse(readFileSync(new URL('./rules.json', import.meta.url), 'utf8')), 'agents');
  const answer = (path, version) => ({ status: 200, kind: 'json', response: { agents: [{ id: 'qoder', path, version }] } });
  const c = { ...answer('~/override/qoder', '2.0.0'), method: 'GET', path: '/api/agents', query: '' };
  assert.deepEqual(compareCase(c, answer('~/bin/qodercli', '1.0.0'), rules).map((d) => d.path), ['$.agents[0].path', '$.agents[0].version']);
  const event = (id, dirs) => ({ event: 'agent', data: { id, diagnostics: [{ searchedDirs: dirs }] } });
  const stream = (events) => ({ status: 200, kind: 'events', events, ended: true });
  assert.deepEqual(compareCase(stream([event('claude', []), event('codex', [])]), stream([event('codex', ['/usr/bin']), event('claude', [])]), rules), []);
});

const recorded = (extra = {}) => ({ method: 'GET', path: '/api/health', query: '', headers: {}, body: null, status: 200, kind: 'json', response: { ok: true, version: '1' }, ...extra });

test('a case passes when status and normalised body are the same', () => {
  const rules = { ignore: ['$.version'], unordered: [] };
  assert.deepEqual(compareCase(recorded(), { status: 200, kind: 'json', response: { version: '9', ok: true } }, rules), []);
});

test('a case fails on status, on body kind and on the body', () => {
  const rules = { ignore: [], unordered: [] };
  assert.deepEqual(compareCase(recorded(), { status: 404, kind: 'empty', response: null }, rules).map((d) => d.path), ['status', 'body kind']);
  assert.deepEqual(compareCase(recorded({ kind: 'text', response: 'ok' }), { status: 200, kind: 'json', response: 'ok' }, rules).map((d) => d.path), ['body kind']);
  assert.deepEqual(compareCase(recorded(), { status: 200, kind: 'json', response: { ok: false, version: '1' } }, rules).map((d) => d.path), ['$.ok']);
});

test('a streamed case compares the events and whether the stream ended', () => {
  const rules = { ignore: ['$[*].data.runId'], unordered: [] };
  const c = recorded({ kind: 'events', response: undefined, events: [{ event: 'start', data: { runId: 'a' } }], ended: true });
  assert.deepEqual(compareCase(c, { status: 200, kind: 'events', events: [{ event: 'start', data: { runId: 'b' } }], ended: true }, rules), []);
  assert.deepEqual(compareCase(c, { status: 200, kind: 'events', events: [{ event: 'start', data: { runId: 'b' } }], ended: false }, rules).map((d) => d.path), ['stream ended']);
});

test('group status: ported, partly ported, not ported (404 for all) and no cases', () => {
  const pass = { ok: true, actualStatus: 200 };
  const miss = { ok: false, actualStatus: 404 };
  const wrong = { ok: false, actualStatus: 200 };
  assert.deepEqual(groupStatus([pass, pass]), { state: 'ported', passed: 2, total: 2, label: 'ported 100%' });
  assert.deepEqual(groupStatus([pass, wrong]), { state: 'partial', passed: 1, total: 2, label: 'ported 1/2 (diffs listed)' });
  assert.deepEqual(groupStatus([miss, miss]), { state: 'not ported', passed: 0, total: 2, label: 'not ported' });
  assert.equal(groupStatus([pass, miss]).state, 'partial');
  assert.equal(groupStatus([wrong]).label, 'ported 0/1 (diffs listed)');
  // A recorded 404 that the Rust server answers the same way is a pass, not "not ported".
  assert.equal(groupStatus([{ ok: true, actualStatus: 404 }]).state, 'ported');
  assert.equal(groupStatus([]).state, 'no cases');
});

test('the gate fails only for a group listed as ported that is below 100%, or that has no cases', () => {
  const groups = { health: { state: 'ported' }, agents: { state: 'not ported' }, projects: { state: 'partial' } };
  assert.equal(gateExitCode(groups, []), 0);
  assert.equal(gateExitCode(groups, ['health']), 0);
  assert.equal(gateExitCode(groups, ['health', 'agents']), 1);
  assert.equal(gateExitCode(groups, ['projects']), 1);
  assert.equal(gateExitCode(groups, ['runs']), 1);
});

test('ported.json must be a list of group names', (t) => {
  const d = dir(t);
  const f = join(d, 'ported.json');
  writeFileSync(f, '["health"]');
  assert.deepEqual(readPorted(f), ['health']);
  for (const bad of ['{}', '"health"', '[1]', 'nope']) {
    writeFileSync(f, bad);
    assert.throws(() => readPorted(f), /ported\.json/, bad);
  }
  assert.throws(() => readPorted(join(d, 'missing.json')), /ported\.json/);
});

test('cases are numbered per group; the same request with the same answer is kept once', (t) => {
  const d = dir(t);
  const rules = { groups: { health: { ignore: ['$.version'] } } };
  assert.equal(saveCase(d, recorded(), rules), join(d, 'health', '1.json'));
  assert.equal(saveCase(d, recorded(), rules), null);
  assert.equal(saveCase(d, recorded({ response: { ok: true, version: '2' } }), rules), null, 'only an ignored value changed');
  assert.equal(saveCase(d, recorded({ response: { ok: false, version: '1' } }), rules), join(d, 'health', '2.json'));
  assert.equal(saveCase(d, recorded({ query: 'x=1' }), rules), join(d, 'health', '3.json'));
  assert.equal(saveCase(d, recorded({ path: '/api/agents', response: {} }), rules), join(d, 'agents', '1.json'));
  assert.deepEqual(readdirSync(join(d, 'health')).sort(), ['1.json', '2.json', '3.json']);
  assert.ok(readFileSync(join(d, 'health', '1.json'), 'utf8').endsWith('}\n'));
});

test('values a group marks private are emptied before a case is saved, keeping their type', (t) => {
  const d = dir(t);
  const rules = { groups: { agents: { private: ['$.agents[*].searchedDirs', '$..account', '$.n'] } } };
  const file = saveCase(d, recorded({ path: '/api/agents', response: { agents: [{ id: 'a', searchedDirs: ['/opt/mine/bin'], account: { id: 'x' } }, { id: 'b' }], n: 7 } }), rules);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).response, { agents: [{ id: 'a', searchedDirs: [], account: {} }, { id: 'b' }], n: 0 });
  const events = saveCase(d, recorded({ path: '/api/runs', kind: 'events', response: undefined, events: [{ data: { cwd: 'mine' } }], ended: true }), { all: { private: ['$..cwd'] } });
  assert.deepEqual(JSON.parse(readFileSync(events, 'utf8')).events, [{ data: { cwd: '[redacted]' } }]);
});

test('a private value is compared by type only, on both sides', () => {
  const rules = rulesFor({ all: { private: ['$.dirs'] } }, 'health');
  const same = { status: 200, kind: 'json', response: { dirs: ['/somewhere/else'] } };
  assert.deepEqual(compareCase(recorded({ response: { dirs: [] } }), same, rules), []);
  assert.equal(compareCase(recorded({ response: { dirs: [] } }), { ...same, response: {} }, rules).length, 1);
});

test('cases load by group and in number order; a broken file is named', (t) => {
  const d = dir(t);
  for (let i = 0; i < 11; i++) saveCase(d, recorded({ query: 'i=' + i }), {});
  const loaded = loadCases(d);
  assert.deepEqual(Object.keys(loaded), ['health']);
  assert.deepEqual(loaded.health.map((c) => c.n), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  writeFileSync(join(d, 'health', '12.json'), '{');
  assert.throws(() => loadCases(d), /12\.json/);
  assert.deepEqual(loadCases(join(d, 'nothing-here')), {});
});

test('the report names each group, whether it is required, and the differences of failed cases', () => {
  const md = reportMarkdown(
    {
      agents: { state: 'partial', passed: 1, total: 2, label: 'ported 1/2 (diffs listed)', results: [
        { n: 1, method: 'GET', path: '/api/agents', query: '', ok: true, diffs: [] },
        { n: 2, method: 'GET', path: '/api/agents', query: 'a=1', ok: false, diffs: [{ path: '$.x|y', expected: '1', actual: '2' }] },
      ] },
      health: { state: 'ported', passed: 1, total: 1, label: 'ported 100%', results: [{ n: 1, method: 'GET', path: '/api/health', query: '', ok: true, diffs: [] }] },
    },
    ['health', 'runs'],
  );
  assert.match(md, /\| agents \| report only \| ported 1\/2 \(diffs listed\) \|/);
  assert.match(md, /\| health \| required \| ported 100% \|/);
  assert.match(md, /\| runs \| required \| no cases \|/);
  assert.match(md, /agents\/2\.json\`? .*GET \/api\/agents\?a=1/);
  assert.match(md, /\$\.x\|y.*expected.*1.*got.*2/);
  assert.doesNotMatch(md, /agents\/1\.json/);
});

// ---- Stateful groups (card OD-B2): ids the server creates ----

const UUID_A = '11111111-1111-4111-8111-111111111111';
const UUID_B = '22222222-2222-4222-8222-222222222222';
const UUID_C = '33333333-3333-4333-8333-333333333333';

test('a stateful group keeps its rules: mount, capture paths and the empty-data check', () => {
  const stateful = { stateful: true, mount: '/od', capture: ['$.conversationId'], fresh: { path: '/api/projects', empty: '$.projects' } };
  const file = { groups: { projects: stateful } };
  const r = rulesFor(file, 'projects');
  for (const [key, value] of Object.entries(stateful)) assert.deepEqual(r[key], value, key);
  assert.equal(rulesFor(file, 'health').stateful, undefined);
});

test('an id the server created replaces the recorded one everywhere after it', () => {
  const ids = createIdMap(['$.conversationId', '$.project.appliedPluginSnapshotId']);
  ids.learn({ conversationId: UUID_A, project: { appliedPluginSnapshotId: UUID_B } }, { conversationId: UUID_C, project: { appliedPluginSnapshotId: UUID_A } });
  assert.deepEqual(
    ids.swap({ path: '/api/x/' + UUID_A, query: 'c=' + UUID_A + '&s=' + UUID_B, body: { list: [UUID_A, 'keep', 7, null], [UUID_B]: 'key' } }),
    { path: '/api/x/' + UUID_C, query: 'c=' + UUID_C + '&s=' + UUID_A, body: { list: [UUID_C, 'keep', 7, null], [UUID_A]: 'key' } },
    'both maps apply at once, so a swapped pair does not chain',
  );
});

test('an id is learnt once, and only when the server gave an id of the same shape', () => {
  const ids = createIdMap(['$.id']);
  ids.learn({ id: UUID_A }, { id: 'not-a-uuid' });
  ids.learn({ id: UUID_B }, { id: '' });
  ids.learn({ id: UUID_C }, {});
  assert.equal(ids.swap(UUID_A + UUID_B + UUID_C), UUID_A + UUID_B + UUID_C);
  ids.learn({ id: UUID_A }, { id: UUID_C });
  ids.learn({ id: UUID_A }, { id: UUID_B });
  assert.equal(ids.swap(UUID_A), UUID_C, 'the first answer stays');
});

test('a server that reuses one id for two records is not covered up', () => {
  const ids = createIdMap(['$.id']);
  ids.learn({ id: UUID_A }, { id: UUID_C });
  ids.learn({ id: UUID_B }, { id: UUID_C });
  assert.equal(ids.swap(UUID_B), UUID_B);
  // A client-chosen id comes back as it was sent; the server may not mint it again.
  ids.learn({ id: 'client-id' }, { id: 'client-id' });
  ids.learn({ id: UUID_B }, { id: 'client-id' });
  assert.equal(ids.swap(UUID_B), UUID_B);
});

test('a stateful group keeps a repeated pair, so a replay sees every step', (t) => {
  const d = dir(t);
  const rules = { groups: { projects: { stateful: true } } };
  const list = recorded({ path: '/api/projects', response: { projects: [] } });
  assert.equal(saveCase(d, list, rules), join(d, 'projects', '1.json'));
  assert.equal(saveCase(d, list, rules), join(d, 'projects', '2.json'));
});

test('a time the server stamped is carried too, because a later request echoes it', () => {
  const ids = createIdMap(['$.boundAt', '$.n']);
  ids.learn({ boundAt: 1795970547644, n: 3 }, { boundAt: 1795970999999, n: 4 });
  assert.deepEqual(ids.swap({ boundAt: 1795970547644, other: 3, list: [1795970547644] }), { boundAt: 1795970999999, other: 3, list: [1795970999999] }, 'small numbers are never swapped');
  // Two records may be stamped in the same millisecond.
  const two = createIdMap(['$.a', '$.b']);
  two.learn({ a: 1795970000001, b: 1795970000002 }, { a: 1795970000009, b: 1795970000009 });
  assert.deepEqual(two.swap([1795970000001, 1795970000002]), [1795970000009, 1795970000009]);
});
