// Tests for the non-interactive Spekin Agent API client (tools/app/agent-api.mjs).
// Run with: node --test tools/app/agent-api.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readInstallToken, redactToken, resolveApiConfig, runAgentApi } from './agent-api.mjs';

const FAKE_TOKEN = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNO01';
const BASE_URL = ['http', '://127.0.0.1:5173'].join('');

function tempDataWithToken(token = FAKE_TOKEN) {
  const dir = mkdtempSync(join(tmpdir(), 'spk-api-test-'));
  if (token !== null) writeFileSync(join(dir, 'tailnet-token'), token + '\n', { mode: 0o600 });
  return dir;
}

function mockResp(status, body) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return { status, ok: status >= 200 && status < 300, async text() { return text; } };
}

test('resolveApiConfig uses ~/.spekin/tailnet-token and loopback :5173 by default', () => {
  const cfg = resolveApiConfig({}, '/home/u', '/repo');
  assert.equal(cfg.apiBase, BASE_URL);
  assert.equal(cfg.dataDir, join('/home/u', '.spekin'));
  assert.equal(cfg.tokenFile, join('/home/u', '.spekin', 'tailnet-token'));
  assert.equal(cfg.repoDir, '/repo');
});

test('readInstallToken reads from $SPEKIN_DATA/tailnet-token or SPEKIN_TOKEN and fails safely when missing', () => {
  const dir = tempDataWithToken();
  try {
    assert.deepEqual(readInstallToken({ SPEKIN_DATA: dir }), { token: FAKE_TOKEN, source: 'file' });
    assert.deepEqual(readInstallToken({ SPEKIN_TOKEN: 'override-tok' }), { token: 'override-tok', source: 'env' });
    const emptyDir = tempDataWithToken(null);
    try {
      assert.throws(() => readInstallToken({ SPEKIN_DATA: emptyDir }), /no token available/);
    } finally {
      rmSync(emptyDir, { recursive: true, force: true });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('redactToken strips any occurrence of the secret token', () => {
  assert.equal(redactToken(`Bearer ${FAKE_TOKEN} failed`, FAKE_TOKEN), 'Bearer [REDACTED] failed');
});

test('token-check sends Authorization: Bearer on /api/links, prints YES on 200 and NO on 401 signed_out, never prints token', async () => {
  const dir = tempDataWithToken();
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, auth: init.headers.Authorization });
    if (init.headers.Authorization === `Bearer ${FAKE_TOKEN}`) {
      return mockResp(200, { links: [] });
    }
    return mockResp(401, { error: 'signed_out' });
  };
  try {
    const ok = await runAgentApi(['token-check'], { env: { SPEKIN_DATA: dir }, fetchImpl });
    assert.equal(ok.exitCode, 0);
    assert.equal(ok.stdout, 'token accepted: YES');
    assert.ok(!ok.stdout.includes(FAKE_TOKEN));
    assert.equal(seen[0].url, `${BASE_URL}/api/links`);
    assert.equal(seen[0].auth, `Bearer ${FAKE_TOKEN}`);

    const bad = await runAgentApi(['token-check'], { env: { SPEKIN_TOKEN: 'wrong-token' }, fetchImpl });
    assert.equal(bad.exitCode, 1);
    assert.equal(bad.stdout, 'token accepted: NO (HTTP 401)');
    assert.ok(!bad.stdout.includes('wrong-token'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('status, projects, stages, links and call subcommands format responses and never echo the token', async () => {
  const dir = tempDataWithToken();
  const projectsPayload = [
    { record: { id: '12345678-aaaa-bbbb-cccc-000000000001', project: { name: 'Meranti Yard', product: 'Yard ops' }, current_stage: 'design' } },
    { record: { id: 'abcdef00-1111-2222-3333-000000000002', project: { name: 'PadelKita', product: 'Court booking' }, current_stage: 'planning' } },
  ];
  const fetchImpl = async (url, init) => {
    assert.equal(init.headers.Authorization, `Bearer ${FAKE_TOKEN}`);
    const path = new URL(url).pathname;
    if (path === '/api/health') return mockResp(200, { ok: true });
    if (path === '/api/projects') return mockResp(200, projectsPayload);
    if (path === '/api/links') return mockResp(200, { links: [{ link: { id: 'padelkita', name: 'PadelKita' }, present: true }] });
    if (path === '/api/echo' && init.method === 'POST') {
      return mockResp(200, { echoed: JSON.parse(init.body), leakTest: FAKE_TOKEN });
    }
    return mockResp(404, { error: 'not_found' });
  };
  try {
    const env = { SPEKIN_DATA: dir };

    const st = await runAgentApi(['status'], { env, fetchImpl });
    assert.equal(st.exitCode, 0);
    assert.match(st.stdout, /== health ==/);
    assert.match(st.stdout, /repo HEAD:/);

    const pr = await runAgentApi(['projects'], { env, fetchImpl });
    assert.equal(pr.exitCode, 0);
    const parsed = JSON.parse(pr.stdout);
    assert.equal(parsed.length, 2);
    assert.equal(parsed[0].id, '12345678');
    assert.equal(parsed[1].name, 'PadelKita');

    const sg = await runAgentApi(['stages', 'padel'], { env, fetchImpl });
    assert.equal(sg.exitCode, 0);
    assert.match(sg.stdout, /PadelKita/);

    const ln = await runAgentApi(['links'], { env, fetchImpl });
    assert.equal(ln.exitCode, 0);
    assert.match(ln.stdout, /padelkita/);

    const cl = await runAgentApi(['call', 'POST', '/api/echo', '{"hello":"world"}'], { env, fetchImpl });
    assert.equal(cl.exitCode, 0);
    assert.match(cl.stdout, /"hello": "world"/);
    assert.ok(!cl.stdout.includes(FAKE_TOKEN), 'token is redacted even if echoed by server');
    assert.match(cl.stdout, /\[REDACTED\]/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('deploy-status delegates read-only --status to deploy-live.sh', async () => {
  const called = [];
  const res = await runAgentApi(['deploy-status'], {
    env: { SPEKIN_REPO: '/tmp/fake-repo' },
    execFileSyncImpl: (cmd, args, opts) => {
      called.push({ cmd, args, live: opts.env.SPEKIN_LIVE_CHECKOUT });
      return '[deploy] checkout /tmp/fake-repo at abc1234 (test)\n';
    },
  });
  assert.equal(res.exitCode, 0);
  assert.match(res.stdout, /abc1234/);
  assert.equal(called.length, 1);
  assert.equal(called[0].cmd, 'bash');
  assert.equal(called[0].args[1], '--status');
  assert.equal(called[0].live, '/tmp/fake-repo');
});
