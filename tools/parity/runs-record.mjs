#!/usr/bin/env node
// OD-B8: records the "runs" parity cases from the real daemon. In a clean home with the mock claude it
// makes made-up projects and runs them (done, failed, stopped), adds a few
// run folders no run would leave behind, restarts the daemon so it reads every run back from disk, and
// records its answers through the parity recorder. Then it keeps the data folder the answers came from
// (runs-data.json). Needs the built engine (npm run app once).
//
//   node tools/parity/runs-record.mjs
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir, hostname, tmpdir, userInfo } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { daemonEnv } from './daemon-env.mjs';
import { createAgentsFixture, fixtureEnv, linkNodeTools } from './fixture.mjs';
import { createRedactor } from './lib.mjs';
import { RUNS_DATA, snapshot } from './runs-data.mjs';

const repo = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');
const odDir = join(repo, 'vendor', 'open-design');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const freePort = () =>
  new Promise((resolve, reject) => {
    const server = createServer().once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

const root = createAgentsFixture(mkdtempSync(join(tmpdir(), 'spk-parity-runs-')));
linkNodeTools(root);
const data = join(root, 'data');
const base = fixtureEnv(root);
const env = { ...base, PATH: join(repo, 'tools', 'e2e', 'live', 'mock') + delimiter + base.PATH };
const [odPort, proxyPort, webPort] = [await freePort(), await freePort(), await freePort()];
const cfg = { odDataDir: join(data, 'od'), cloudDataDir: join(data, 'cloud'), odPort, webPort, cloud: false };
const OD = 'http://127.0.0.1:' + odPort;
const PROXY = 'http://127.0.0.1:' + proxyPort;
const children = new Set();

function start(args, options) {
  const child = spawn(process.execPath, args, { stdio: ['ignore', 'ignore', 'inherit'], ...options });
  children.add(child);
  child.ended = new Promise((resolve) => child.once('exit', () => (children.delete(child), resolve())));
  return child;
}

async function waitFor(url, child) {
  for (const end = Date.now() + 90_000; Date.now() < end; await sleep(100)) {
    if (child.exitCode !== null) throw new Error('a server stopped with exit code ' + child.exitCode);
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // not listening yet
    }
  }
  throw new Error('no answer from ' + url);
}

async function startDaemon() {
  const daemon = start(['apps/daemon/dist/cli.js', '--no-open', '--port', String(odPort), '--host', '127.0.0.1'], { cwd: odDir, env: daemonEnv(env, cfg) });
  await waitFor(OD + '/api/health', daemon);
  return daemon;
}

async function send(base, path, { method = 'GET', body, headers = {}, expect = 200 } = {}) {
  const answer = await fetch(base + path, {
    method,
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  const text = await answer.text();
  if (answer.status !== expect) throw new Error(method + ' ' + path + ' answered ' + answer.status + ', not ' + expect + ': ' + text.slice(0, 300));
  return text;
}
const json = async (...args) => JSON.parse(await send(...args));

const project = (id) => json(OD, '/api/projects', { method: 'POST', body: { id, conversationId: id + '-chat', name: id.replaceAll('-', ' '), metadata: { kind: 'prototype' } } });

/** A design run as the web app starts one. */
async function run(id, text, turn = 1) {
  const key = id + '-turn-' + turn;
  const body = { agentId: 'claude', projectId: id, conversationId: id + '-chat', message: '## user\n' + text, currentPrompt: text, userMessageId: key + '-ask', assistantMessageId: key + '-reply', clientRequestId: key, sessionMode: 'design' };
  return (await json(OD, '/api/runs', { method: 'POST', body, expect: 202 })).runId;
}

async function ended(id) {
  for (let i = 0; i < 600; i++, await sleep(100)) {
    const { status } = await json(OD, '/api/runs/' + id);
    if (['succeeded', 'failed', 'canceled'].includes(status)) return;
  }
  throw new Error('the run ' + id + ' did not end');
}

/** A run folder no run would leave: made-up records the engine reads back all the same. */
function craft(id, project, extra, lines) {
  const at = 1_700_000_000_000;
  const state = { schemaVersion: 1, id, projectId: project, conversationId: project + '-chat', assistantMessageId: id + '-reply', clientRequestId: null, requestFingerprint: null, agentId: 'claude', status: 'succeeded', createdAt: at, updatedAt: at + 900, startedAt: at + 100, terminalAt: at + 900, exitCode: 0, signal: null, error: null, errorCode: null, artifactCount: 0, deliverableValid: false, deliverableValidation: 'missing', ...extra };
  const folder = join(data, 'od', 'runs', id);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'state.json'), JSON.stringify(state) + '\n');
  if (lines) writeFileSync(join(folder, 'events.jsonl'), lines.map(([n, event, data], i) => JSON.stringify({ id: n, event, data, timestamp: at + i * 10 })).join('\n') + '\n');
}

try {
  let daemon = await startDaemon();
  const singles = { 'meranti-fail': 'Break it [mock:fail]', 'meranti-failwrite': 'Break after writing [mock:failwrite]', 'meranti-md': 'Answer in markdown [mock:md]', 'meranti-gate': 'Make a gate log page' };
  const runs = {};
  for (const [id, text] of Object.entries(singles)) {
    await project(id);
    runs[id] = [await run(id, text)];
    await ended(runs[id][0]);
  }
  // Two runs in one conversation.
  runs['meranti-gate'].push(await run('meranti-gate', 'Change it [mock:v2]', 2));
  await ended(runs['meranti-gate'][1]);
  await project('meranti-stop');
  runs['meranti-stop'] = [await run('meranti-stop', 'Talk slowly [mock:slow]')];
  await sleep(3000);
  await send(OD, '/api/runs/' + runs['meranti-stop'][0] + '/cancel', { method: 'POST', body: {} });
  await ended(runs['meranti-stop'][0]);
  // A question form the user has not answered.
  await json(OD, '/api/projects/meranti-md/conversations/meranti-md-chat/messages/meranti-md-form', {
    method: 'PUT',
    body: { id: 'meranti-md-form', role: 'assistant', content: 'One question first.\n<question-form id="berth" title="Berth">{"questions":[{"id":"which","label":"Which berth?","type":"text"}]}</question-form>', createdAt: Date.now() },
  });
  for (const id of ['meranti-old', 'meranti-gap', 'meranti-bare', 'meranti-empty']) await project(id);
  daemon.kill('SIGKILL');
  await daemon.ended;

  craft('meranti-run-restart-failed', 'meranti-old', { status: 'failed', exitCode: 1, errorCode: 'DAEMON_RESTARTED', error: 'Run interrupted because the daemon restarted.', terminalRecoveryReason: 'daemon_restart', endedWithUnfinishedWork: true }, [[1, 'start', { runId: 'meranti-run-restart-failed' }]]);
  craft('meranti-run-gap', 'meranti-gap', {}, [[5, 'agent', { type: 'text_delta', delta: 'Late' }], [6, 'end', { code: 0, status: 'succeeded' }]]);
  craft('meranti-run-bare', 'meranti-bare', { startedAt: undefined, terminalAt: undefined }, null);
  runs['meranti-old'] = ['meranti-run-restart-failed'];
  runs['meranti-gap'] = ['meranti-run-gap'];
  runs['meranti-bare'] = ['meranti-run-bare'];

  daemon = await startDaemon();
  const cases = join(root, 'cases');
  const recorder = start([join(repo, 'tools', 'parity', 'record.mjs')], { cwd: repo, env: { ...env, SPEKIN_OD_PORT: String(odPort), SPEKIN_RECORD_PORT: String(proxyPort), SPEKIN_RECORD_CASES: cases } });
  await waitFor(PROXY + '/api/health', recorder);
  const read = (path, options) => send(PROXY, path, options);

  const ids = Object.values(runs).flat();
  for (const id of ids) {
    await read('/api/runs/' + id);
    await read('/api/runs/' + id + '/events');
  }
  const first = runs['meranti-gate'][0];
  for (const query of ['after=0', 'after=3', 'after=999', 'after=1.5', 'after=later', 'after=-2', 'after=1&after=2']) await read('/api/runs/' + first + '/events?' + query);
  for (const last of ['2', '999', 'two']) await read('/api/runs/' + first + '/events?after=1', { headers: { 'last-event-id': last } });
  for (const query of ['after=0', 'after=4', 'after=5', 'after=6']) await read('/api/runs/meranti-run-gap/events?' + query);
  await read('/api/runs/meranti-run-restart-failed/events?after=1');
  await read('/api/runs/meranti-missing', { expect: 404 });
  await read('/api/runs/meranti-missing/events', { expect: 404 });
  // The lists this server answers: at most one run, in a project the engine knows.
  for (const [id, [only, more]] of Object.entries(runs)) {
    if (more) continue;
    await read('/api/runs?projectId=' + id);
    await read('/api/runs?projectId=' + id + '&status=active');
    await read('/api/runs?projectId=' + id + '&conversationId=' + id + '-chat&status=succeeded');
  }
  await read('/api/runs?projectId=meranti-gate&status=active');
  await read('/api/runs?projectId=meranti-gate&conversationId=meranti-none');
  await read('/api/runs?projectId=meranti-gate&status=failed');
  await read('/api/runs?projectId=meranti-fail&status=failed&conversationId=');
  await read('/api/runs?projectId=meranti-empty');
  await sleep(500);

  recorder.kill('SIGKILL');
  daemon.kill('SIGKILL');
  await Promise.all([recorder.ended, daemon.ended]);

  // The recorder's redactor and the data's are the same, so their <data> marks agree.
  const redactor = createRedactor({ home: base.HOME, repo, data, user: userInfo().username, host: hostname() });
  const real = createRedactor({ home: homedir(), repo, data, user: userInfo().username, host: hostname() });
  const clean = (value) => real.redact(redactor.redact(value));
  writeFileSync(RUNS_DATA, JSON.stringify(snapshot(join(data, 'od'), clean), null, 1) + '\n');
  const saved = join(repo, 'tools', 'parity', 'cases', 'runs');
  rmSync(saved, { recursive: true, force: true });
  cpSync(join(cases, 'runs'), saved, { recursive: true });
  const states = ids.map((id) => id + ' ' + JSON.parse(readFileSync(join(data, 'od', 'runs', id, 'state.json'), 'utf8')).status);
  console.log(states.join('\n'));
  console.log('recorded ' + readdirSync(saved).length + ' case(s) into tools/parity/cases/runs and the data into tools/parity/runs-data.json');
} finally {
  for (const child of children) child.kill('SIGKILL');
  // A killed daemon's agent may still be writing, and the engine keeps some folders read-only.
  spawnSync('chmod', ['-R', 'u+w', root]);
  rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
}
