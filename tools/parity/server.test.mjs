// Tests for the recorder proxy and the gate's replay (card OD-B0), against small fake servers on
// free loopback ports. Run with: node --test tools/parity/server.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRedactor, saveCase } from './lib.mjs';
import { createRecorder, recorderConfig } from './record.mjs';
import { runGate } from './gate.mjs';

const redactor = createRedactor({ home: '/Users/sam', repo: '/Users/sam/spekin', data: '/tmp/spk-data' });
const tmp = (t) => {
  const d = mkdtempSync(join(tmpdir(), 'spekin-parity-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  return d;
};

async function fake(t, handler) {
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => handler(req, res, Buffer.concat(chunks).toString()));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => (server.closeAllConnections(), server.close()));
  return server.address().port;
}
const json = (res, status, value) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(value));
};

/** A raw request, so the test controls Host and Origin. */
const send = (port, path, { method = 'GET', headers = {}, body } = {}) =>
  new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString() }));
    });
    req.on('error', reject);
    req.end(body);
  });

async function recorder(t, upstreamPort, rules = {}) {
  const casesDir = tmp(t);
  const logs = [];
  const rec = createRecorder({ upstreamPort, casesDir, redactor, rules, log: (s) => logs.push(s) });
  const port = await rec.listen(0);
  t.after(() => rec.close());
  const read = (name) => JSON.parse(readFileSync(join(casesDir, name), 'utf8'));
  return { rec, port, casesDir, read, logs };
}
const until = async (f) => {
  for (let i = 0; i < 200; i++) {
    if (f()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('timed out');
};

test('the recorder passes a request through and saves the pair, redacted', async (t) => {
  const seen = [];
  const up = await fake(t, (req, res, body) => {
    seen.push({ method: req.method, url: req.url, host: req.headers.host, origin: req.headers.origin, enc: req.headers['accept-encoding'], body });
    json(res, 201, { path: '/Users/sam/x', apiKey: 'abc' });
  });
  const { port, read } = await recorder(t, up);
  const res = await send(port, '/api/projects?dir=%2FUsers%2Fsam%2Fp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:5185', authorization: 'Bearer nope12345678', 'accept-encoding': 'gzip' },
    body: JSON.stringify({ baseDir: '/Users/sam/p', token: 't' }),
  });
  assert.equal(res.status, 201);
  assert.deepEqual(JSON.parse(res.text), { path: '/Users/sam/x', apiKey: 'abc' }, 'the client gets the real answer');
  assert.deepEqual(seen, [{ method: 'POST', url: '/api/projects?dir=%2FUsers%2Fsam%2Fp', host: '127.0.0.1:' + up, origin: 'http://127.0.0.1:5185', enc: 'identity', body: '{"baseDir":"/Users/sam/p","token":"t"}' }]);
    assert.deepEqual(read('projects/1.json'), {
    method: 'POST', path: '/api/projects', query: 'dir=~%2Fp', headers: { 'content-type': 'application/json' }, body: { baseDir: '~/p', token: '[redacted]' },
    status: 201, kind: 'json', response: { path: '~/x', apiKey: '[redacted]' },
  });
});

test('a foreign Origin is kept in the case, because the Rust server must refuse it too', async (t) => {
  const up = await fake(t, (req, res) => json(res, 403, { error: 'origin' }));
  const { port, read } = await recorder(t, up);
  await send(port, '/api/agents', { headers: { origin: 'https://example.invalid' } });
  assert.deepEqual(read('agents/1.json').headers, { origin: 'https://example.invalid' });
});

test('an Accept header that asks for a stream is kept, because the engine answers it differently (OD-B7)', async (t) => {
  const up = await fake(t, (req, res) => json(res, 200, { messages: [] }));
  const { port, read } = await recorder(t, up);
  await send(port, '/api/projects/meranti/conversations/c/messages', { headers: { accept: 'application/json, application/x-ndjson;q=0.5' } });
  await send(port, '/api/agents', { headers: { accept: '*/*' } });
  assert.deepEqual(read('projects/1.json').headers, { accept: 'application/json, application/x-ndjson;q=0.5' });
  assert.deepEqual(read('agents/1.json').headers, {}, 'any other Accept changes nothing and is left out');
});

test('the recorder serves this computer only and records /api only', async (t) => {
  let hits = 0;
  const up = await fake(t, (req, res) => (hits++, json(res, 200, {})));
  const { port, casesDir } = await recorder(t, up);
  assert.equal((await send(port, '/api/agents', { headers: { host: 'evil.example:' + port } })).status, 404);
  assert.equal((await send(port, '/api/agents', { headers: { 'x-forwarded-for': '100.64.0.1' } })).status, 404);
  assert.equal(hits, 0);
  assert.equal((await send(port, '/artifacts/a.html', { headers: { host: 'localhost:' + port } })).status, 200);
  assert.equal(hits, 1);
  assert.deepEqual(readdirSync(casesDir), []);
});

test('the recorder listens on loopback only and answers 502 when the engine is down', async (t) => {
  const gone = createServer();
  await new Promise((r) => gone.listen(0, '127.0.0.1', r));
  const dead = gone.address().port;
  await new Promise((r) => gone.close(r));
  const { rec, port, casesDir } = await recorder(t, dead);
  assert.equal(rec.server.address().address, '127.0.0.1');
  assert.equal((await send(port, '/api/health')).status, 502);
  assert.deepEqual(readdirSync(casesDir), []);
});

test('a body over the size limit passes through and is not saved', async (t) => {
  const up = await fake(t, (req, res) => json(res, 200, { big: 'x'.repeat(1_100_000) }));
  const { port, casesDir, logs } = await recorder(t, up);
  const res = await send(port, '/api/artifacts');
  assert.equal(res.text.length > 1_100_000, true);
  assert.deepEqual(readdirSync(casesDir), []);
  assert.match(logs.join('\n'), /not saved.*too large/);
});

test('a stream reaches the client as it comes and is saved as an event list', async (t) => {
  let finish;
  const up = await fake(t, (req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write('event: start\ndata: {"cwd":"/Users/sam/p"}\n\n');
    finish = () => res.end('event: end\ndata: {}\n\n');
  });
  const { port, read, casesDir } = await recorder(t, up);
  const text = await new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port, path: '/api/runs/r1/events' }, (res) => {
      let got = '';
      res.on('data', (c) => {
        if (!got) finish(); // the first event arrived before the stream ended
        got += c;
      });
      res.on('end', () => resolve(got));
    }).on('error', reject).end();
  });
  assert.match(text, /event: start[\s\S]*event: end/);
  await until(() => existsSync(join(casesDir, 'runs/1.json')));
  const c = read('runs/1.json');
  assert.deepEqual([c.kind, c.ended, c.events], ['events', true, [{ event: 'start', data: { cwd: '~/p' } }, { event: 'end', data: {} }]]);
});

test('a stream the client leaves is saved as not ended, and the engine is let go', async (t) => {
  let closed = false;
  const up = await fake(t, (req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write('data: 1\n\n');
    res.on('close', () => (closed = true));
  });
  const { port, read, casesDir } = await recorder(t, up);
  const req = request({ host: '127.0.0.1', port, path: '/api/events' }, (res) => res.once('data', () => req.destroy()));
  req.on('error', () => {});
  req.end();
  await until(() => closed && existsSync(join(casesDir, 'events/1.json')));
  assert.deepEqual([read('events/1.json').ended, read('events/1.json').events], [false, [{ data: 1 }]]);
});

test('closing the recorder saves a stream that is still open', async (t) => {
  const up = await fake(t, (req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write('data: 1\n\n');
  });
  const { rec, port, casesDir } = await recorder(t, up);
  let got = false;
  const req = request({ host: '127.0.0.1', port, path: '/api/events' }, (res) => res.on('data', () => (got = true)));
  req.on('error', () => {});
  req.end();
  await until(() => got);
  await rec.close();
  assert.equal(existsSync(join(casesDir, 'events/1.json')), true);
});

test('recorder ports: engine from SPEKIN_OD_PORT (8790), recorder from SPEKIN_RECORD_PORT (8791)', () => {
  const a = recorderConfig({}, '/Users/sam');
  assert.deepEqual([a.upstreamPort, a.port, a.data], [8790, 8791, join('/Users/sam', '.spekin')]);
  const b = recorderConfig({ SPEKIN_OD_PORT: '9186', SPEKIN_RECORD_PORT: '9187', SPEKIN_DATA: '/tmp/d' }, '/Users/sam');
  assert.deepEqual([b.upstreamPort, b.port, b.data], [9186, 9187, '/tmp/d']);
  assert.throws(() => recorderConfig({ SPEKIN_OD_PORT: 'x' }, '/h'), /SPEKIN_OD_PORT/);
  assert.throws(() => recorderConfig({ SPEKIN_OD_PORT: '8791' }, '/h'), /must differ/);
});

const c = (path, extra = {}) => ({ method: 'GET', path, query: '', headers: {}, body: null, status: 200, kind: 'json', response: { ok: true }, ...extra });
function cases(t, list) {
  const d = tmp(t);
  for (const x of list) saveCase(d, x, {});
  return d;
}

test('the gate replays each case and reports every group', async (t) => {
  const seen = [];
  const rust = await fake(t, (req, res, body) => {
    seen.push([req.method, req.url, body, req.headers.origin ?? null]);
    if (req.url.startsWith('/api/health')) return json(res, 200, { ok: true, version: 'rust' });
    if (req.url.startsWith('/api/projects')) return json(res, 200, { dir: '/Users/sam/p', ok: req.method === 'POST' });
    res.writeHead(404).end();
  });
  const casesDir = cases(t, [
    c('/api/health', { response: { ok: true, version: 'node' } }),
    c('/api/projects', { method: 'POST', query: 'd=~%2Fq', headers: { 'content-type': 'application/json', origin: 'https://example.invalid' }, body: { baseDir: '~/p' }, response: { dir: '~/p', ok: true } }),
    c('/api/projects', { response: { dir: '~/p', ok: true } }),
    c('/api/agents'),
  ]);
  const out = await runGate({ casesDir, port: rust, rules: { groups: { health: { ignore: ['$.version'] } } }, ported: [], redactor });
  assert.deepEqual(Object.fromEntries(Object.entries(out.groups).map(([k, v]) => [k, v.label])), { agents: 'not ported', health: 'ported 100%', projects: 'ported 1/2 (diffs listed)' });
  assert.equal(out.exitCode, 0);
  assert.deepEqual(seen.find((s) => s[0] === 'POST'), ['POST', '/api/projects?d=%2FUsers%2Fsam%2Fq', '{"baseDir":"/Users/sam/p"}', 'https://example.invalid']);
  assert.equal((await runGate({ casesDir, port: rust, rules: {}, ported: ['agents'], redactor })).exitCode, 1);
});

test('the gate replays a stream: it stops after the recorded events when the recording was cut', async (t) => {
  const rust = await fake(t, (req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write('data: 1\n\n');
    if (req.url.startsWith('/api/runs')) res.end('data: 2\n\n');
  });
  const casesDir = cases(t, [
    c('/api/events', { kind: 'events', response: undefined, events: [{ data: 1 }], ended: false }),
    c('/api/runs', { kind: 'events', response: undefined, events: [{ data: 1 }, { data: 2 }], ended: true }),
    c('/api/hang', { kind: 'events', response: undefined, events: [{ data: 1 }], ended: true }),
  ]);
  const out = await runGate({ casesDir, port: rust, rules: {}, ported: [], redactor, timeoutMs: 300 });
  assert.deepEqual([out.groups.events.state, out.groups.runs.state, out.groups.hang.state], ['ported', 'ported', 'partial']);
  assert.deepEqual(out.groups.hang.results[0].diffs.map((d) => d.path), ['stream ended']);
});

test('a request that gets no answer in time is a difference, not a hang', async (t) => {
  const rust = await fake(t, () => {});
  const out = await runGate({ casesDir: cases(t, [c('/api/health')]), port: rust, rules: {}, ported: [], redactor, timeoutMs: 200 });
  assert.equal(out.groups.health.results[0].diffs[0].path, 'status');
  assert.match(out.groups.health.results[0].diffs[0].actual, /no answer/);
});

test('a Rust server that is not running is an error, not a report of "not ported"', async (t) => {
  const gone = createServer();
  await new Promise((r) => gone.listen(0, '127.0.0.1', r));
  const dead = gone.address().port;
  await new Promise((r) => gone.close(r));
  await assert.rejects(runGate({ casesDir: cases(t, [c('/api/health')]), port: dead, rules: {}, ported: [], redactor }), /not answering.*SPK_API_PORT/);
});

// ---- Stateful groups (card OD-B2) ----

const uuid = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const STATEFUL = { groups: { things: { stateful: true, mount: '/od', capture: ['$.thing.id'], fresh: { path: '/api/things', empty: '$.things' } } } };

/** A tiny store that mints its own ids, as the engine does. */
async function things(t, { first = 100, prefix = '/od' } = {}) {
  const stored = new Map();
  const seen = [];
  let next = first;
  const port = await fake(t, (req, res, body) => {
    seen.push(req.method + ' ' + req.url);
    if (!req.url.startsWith(prefix + '/api/things')) return json(res, 404, {});
    const id = req.url.slice((prefix + '/api/things').length + 1).split('?')[0];
    if (req.method === 'POST') {
      const thing = { id: uuid(next++), name: JSON.parse(body).name, createdAt: Date.now() };
      stored.set(thing.id, thing);
      return json(res, 200, { thing });
    }
    if (!id) return json(res, 200, { things: [...stored.values()] });
    const thing = stored.get(id);
    if (!thing) return json(res, 404, { error: 'not found' });
    if (req.method === 'DELETE') return json(res, 200, { ok: stored.delete(id) });
    return json(res, 200, { thing });
  });
  return { port, seen, stored };
}

const flow = (t) => {
  const d = tmp(t);
  const at = { createdAt: 1 };
  const one = { id: uuid(1), name: 'a', ...at };
  const two = { id: uuid(2), name: 'b', ...at };
  const step = (method, path, response, extra = {}) => ({ method, path, query: '', headers: {}, body: null, status: 200, kind: 'json', response, ...extra });
  const post = (thing) => step('POST', '/api/things', { thing }, { headers: { 'content-type': 'application/json' }, body: { name: thing.name } });
  for (const c of [
    step('GET', '/api/things', { things: [] }),
    post(one),
    post(two),
    step('GET', '/api/things/' + two.id, { thing: two }),
    step('DELETE', '/api/things/' + one.id, { ok: true }),
    step('GET', '/api/things', { things: [two] }),
    step('DELETE', '/api/things/' + one.id, { error: 'not found' }, { status: 404 }),
  ]) saveCase(d, c, { groups: { things: { stateful: true, ignore: ['$..createdAt'] } } });
  return d;
};
const gateRules = { all: { ignore: ['$..createdAt'] }, ...STATEFUL };

test('a stateful group replays in order on the mount path with the new ids in later requests and answers', async (t) => {
  const server = await things(t);
  const result = await runGate({ casesDir: flow(t), port: server.port, rules: gateRules, ported: ['things'], redactor });
  assert.equal(result.groups.things.label, 'ported 100%', result.report);
  assert.equal(result.exitCode, 0);
  assert.deepEqual(server.seen, [
    'GET /od/api/things', // the empty-data check
    'GET /od/api/things', 'POST /od/api/things', 'POST /od/api/things',
    'GET /od/api/things/' + uuid(101), 'DELETE /od/api/things/' + uuid(100), 'GET /od/api/things', 'DELETE /od/api/things/' + uuid(100),
  ]);
});

test('a group may ask for a pause between its requests, so records made one after another never share a time (OD-B7)', async (t) => {
  const arrived = [];
  const port = await fake(t, (req, res) => {
    arrived.push(Date.now());
    return json(res, 200, { ok: true });
  });
  const casesDir = tmp(t);
  const rules = { groups: { paced: { pauseMs: 60 } } };
  for (const path of ['/api/paced/1', '/api/paced/2', '/api/paced/3']) saveCase(casesDir, { method: 'GET', path, query: '', headers: {}, body: null, status: 200, kind: 'json', response: { ok: true } }, { groups: { paced: { routes: '^/api/paced/' } } });
  const result = await runGate({ casesDir, port, rules, ported: [], redactor });
  assert.equal(arrived.length, 3, result.report);
  assert.ok(arrived.slice(1).every((at, i) => at - arrived[i] >= 55), 'gaps: ' + arrived.slice(1).map((at, i) => at - arrived[i]).join(', '));
});

test('replaying against the engine itself uses the recorded paths', async (t) => {
  const server = await things(t, { prefix: '' });
  const result = await runGate({ casesDir: flow(t), port: server.port, rules: gateRules, ported: ['things'], redactor, engine: true });
  assert.equal(result.groups.things.label, 'ported 100%', result.report);
});

test('a stateful group refuses a server that already holds data', async (t) => {
  const server = await things(t);
  server.stored.set('old', { id: 'old' });
  await assert.rejects(runGate({ casesDir: flow(t), port: server.port, rules: gateRules, ported: ['things'], redactor }), /things.*empty data folder/);
  assert.deepEqual(server.seen, ['GET /od/api/things'], 'nothing was replayed over it');
});

test('a stateful group the server does not have is "not ported", not an error', async (t) => {
  const port = await fake(t, (req, res) => json(res, 404, {}));
  const result = await runGate({ casesDir: flow(t), port, rules: gateRules, ported: [], redactor });
  assert.equal(result.groups.things.label, 'not ported');
  assert.equal(result.exitCode, 0);
});

test('a group runs after the groups it names, and its setup goes first, on the mount path (OD-B3)', async (t) => {
  const server = await things(t);
  const step = (method, path, response, extra = {}) => ({ method, path, query: '', headers: {}, body: null, status: 200, kind: 'json', response, ...extra });
  const dirs = tmp(t);
  const write = (group, n, record) => {
    mkdirSync(join(dirs, group), { recursive: true });
    writeFileSync(join(dirs, group, n + '.json'), JSON.stringify(record));
  };
  write('apples', 1, step('GET', '/api/things', { things: [{ id: uuid(100), name: 'seed', createdAt: 1 }] }));
  write('zebras', 1, step('GET', '/api/things', { things: [] }));
  const rules = {
    all: { ignore: ['$..createdAt'] },
    groups: {
      apples: { mount: '/od', capture: ['$.things[0].id'], after: ['zebras'], setup: [{ method: 'POST', path: '/api/things', body: { name: 'seed' } }] },
      zebras: { mount: '/od' },
    },
  };
  const result = await runGate({ casesDir: dirs, port: server.port, rules, ported: ['apples', 'zebras'], redactor });
  assert.deepEqual(server.seen, ['GET /od/api/things', 'POST /od/api/things', 'GET /od/api/things']);
  assert.equal(result.exitCode, 0, result.report);
});

test('a setup request that fails stops the gate', async (t) => {
  const server = await things(t);
  const dirs = tmp(t);
  mkdirSync(join(dirs, 'apples'), { recursive: true });
  writeFileSync(join(dirs, 'apples', '1.json'), JSON.stringify({ method: 'GET', path: '/api/things', query: '', headers: {}, body: null, status: 200, kind: 'json', response: {} }));
  const rules = { groups: { apples: { setup: [{ method: 'GET', path: '/api/none' }] } } };
  await assert.rejects(runGate({ casesDir: dirs, port: server.port, rules, ported: [], redactor }), /apples.*setup.*404/);
});

test('a group may name response headers: the recorder saves them, absent ones too, and the gate compares them (OD-B4)', async (t) => {
  const rules = { groups: { pages: { headers: ['content-security-policy', 'x-frame'] } } };
  const up = await fake(t, (req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain', 'content-security-policy': 'sandbox allow-scripts', 'x-other': 'not kept', range: 'x' });
    res.end('page');
  });
  const { port, read, casesDir } = await recorder(t, up, rules);
  await send(port, '/api/pages/a', { headers: { range: 'bytes=0-1' } });
  assert.deepEqual(read('pages/1.json').responseHeaders, { 'content-security-policy': 'sandbox allow-scripts', 'x-frame': null });
  assert.deepEqual(read('pages/1.json').headers, { range: 'bytes=0-1' }, 'a part asked for changes the answer, so it is replayed');

  const same = await runGate({ casesDir, port: up, rules, ported: ['pages'], redactor });
  assert.equal(same.exitCode, 0, same.report);
  const loose = await fake(t, (req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain', 'content-security-policy': 'sandbox allow-same-origin', 'x-frame': 'new' });
    res.end('page');
  });
  const out = await runGate({ casesDir, port: loose, rules, ported: ['pages'], redactor });
  assert.equal(out.exitCode, 1);
  assert.deepEqual(out.groups.pages.results[0].diffs.map((d) => d.path), ['header.content-security-policy', 'header.x-frame']);
});

test('a rule may let this server add a stricter header where the engine sends none, and nothing else (OD-B4)', async (t) => {
  const rules = { groups: { pages: { headers: ['cache-control'], stricter: { 'cache-control': 'no-store' } } } };
  const page = (headers) => fake(t, (req, res) => (res.writeHead(200, { 'content-type': 'text/plain', ...headers }), res.end('page')));
  const bare = await page({});
  const { port, casesDir } = await recorder(t, bare, rules);
  await send(port, '/api/pages/a');
  const run = (server, using = rules) => runGate({ casesDir, port: server, rules: using, ported: ['pages'], redactor });
  assert.equal((await run(await page({ 'cache-control': 'no-store' }))).exitCode, 0);
  assert.equal((await run(await page({ 'cache-control': 'max-age=60' }))).exitCode, 1);
  assert.equal((await run(await page({ 'cache-control': 'no-store' }), { groups: { pages: {} } })).exitCode, 1, 'only where the rule says so');
});
