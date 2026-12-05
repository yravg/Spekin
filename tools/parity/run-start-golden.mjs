// OD-B9 parity scenario: the same mock run started on OpenDesign's daemon and on Spekin's Rust server
// (SPEKIN_ENGINE_RUNS=rust), each on a fresh made-up data folder, then everything the run leaves is
// compared: the 202 answer, the SSE event stream, the run folder (events.jsonl, state.json), the
// status answer and the database rows of the turn. Only ids and times are normalised, and each
// normalisation is listed in NORMALISED below; what Rust does not write at parity yet is listed in
// EXCLUDED with the card that brings it. Needs the built engine (npm run app builds it) and cargo.
//
//   node tools/parity/run-start-golden.mjs            compare, exit 0 when equal
//   node tools/parity/run-start-golden.mjs --dump DIR also write both sides to DIR
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { daemonEnv, serverEnv } from '../app/lib.mjs';
import { createAgentsFixture, fixtureEnv, linkNodeTools } from './fixture.mjs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const odDir = join(repo, 'vendor', 'open-design');
const mock = join(repo, 'tools', 'e2e', 'live', 'mock');
const { redactPromptText } = await import(pathToFileURL(join(odDir, 'apps', 'daemon', 'dist', 'prompt-telemetry.js')).href);
const dump = process.argv.includes('--dump') ? process.argv[process.argv.indexOf('--dump') + 1] : null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((res) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); }); });

/**
 * The turns compared: a plain answer, one where the agent writes a file, and (OD-B10) the inputs a
 * plain turn's prompt reads: the UI locale, a model, files already in the project, the user-level
 * custom instructions of the app's settings.
 */
const SCENARIOS = [
  { name: 'answer', message: 'Show the notes of the gate log [mock:md]' },
  { name: 'write', message: 'Make a gate log page' },
  { name: 'locale', message: 'Show the notes of the gate log [mock:md]', body: { locale: 'zh-CN' } },
  { name: 'model', message: 'Show the notes of the gate log [mock:md]', body: { model: 'claude-sonnet-4-5', locale: 'en' } },
  {
    name: 'files',
    message: 'Show what the gate log holds [mock:md]',
    files: { 'gate-log.html': '<!doctype html><title>Gate log</title>', 'notes/tuesday.md': '# Tuesday\nTwo trucks in.\n', 'notes/empty.txt': '' },
  },
  {
    name: 'instructions',
    message: 'Show the notes of the gate log [mock:md]',
    body: { locale: 'fr' },
    appConfig: { customInstructions: '  Write for the Meranti Yard gate crew.\nKeep it short.  ' },
  },
  // OD-B11: the engine's OD Next rollout on (its default). Rust must leave the start to the daemon (the
  // run itself is not ported) in both modes, and the bundle the agent gets must be the Rust composer's.
  { name: 'od-next', message: 'Show the notes of the gate log [mock:md]', rollout: 'active' },
  {
    name: 'od-next settings',
    message: 'Show the gate log ]]> for Tuesday [mock:md]',
    body: { locale: 'zh-CN', model: 'claude-sonnet-4-5' },
    appConfig: { customInstructions: '  Write for the Meranti Yard gate crew.\nKeep it short.  ' },
    rollout: 'active',
  },
];

/** What each side is allowed to differ in, and why. Ids and times only. */
const NORMALISED = [
  'run ids, session ids and any other UUID: numbered in order of first appearance on each side',
  'the run done key (16 hex): <key>',
  'sha256 handles of the session id: <sha256>',
  'the mock CLI message ids (msg_ + 24 hex): <msg>',
  'times in milliseconds since 1970 (numbers from 1e12): <time>',
  'ISO date-times inside text: <iso>',
  'durations measured on the clock (durationMs, elapsedMs, firstTokenMs, and the value of a status diagnostic named ...DurationMs): <ms>',
  'the made-up data folder path: <data>',
  'the agent process id (childPid, processGroupId in the status answer): <pid>',
  'OD Next task ids (odnext_ + 32 hex): <odnext>',
  'times in milliseconds inside JSON text, under a key ending in At (the applied snapshot a message keeps): <time>',
  'OD-B12, the OD Next create Rust writes on its own data folder: the run done key inside the bundle text (<od-production-ready key="...">): <key>; the strategy task rows\' revision and display timing, which the agent start sets and a create does not, are compared in the replay and left out here',
  'the status answer is compared as JSON values, its key order not (as the OD-B8 parity gate reads answers); the run folder, events and rows keep the order compared',
];

/** What Rust does not write at parity yet, with the card that brings it (docs/handoff/real-app.md, OD-B9). */
const EXCLUDED = {
  state: {
    requestFingerprint: 'run card 4 (request dedupe: the fingerprint of the body)',
    analyticsTelemetry: 'run card 6 (telemetry)',
    terminalLifecycle: 'run card 6 (telemetry)',
    deliverableValid: 'run card 4 (end-of-run files and artifacts)',
    deliverableValidation: 'run card 4',
    deliverableSyntaxValidation: 'run card 4',
    artifactCount: 'run card 4',
    artifactPaths: 'run card 4',
    producedFiles: 'run card 4',
    deliverableEntryFile: 'run card 4',
    deliverableArtifactKind: 'run card 4',
  },
  start: { toolTokenExpiresAt: 'run card 4 (the tool token Rust does not grant)' },
  end: {
    artifactCount: 'run card 4', artifactPaths: 'run card 4', deliverableSyntaxValidation: 'run card 4',
  },
  diagnostics: { deliverable_syntax_validation: 'run card 4' },
  status: {
    artifactCount: 'run card 4', artifactPaths: 'run card 4', deliverableValid: 'run card 4', deliverableValidation: 'run card 4',
    deliverableSyntaxValidation: 'run card 4', deliverableEntryFile: 'run card 4', deliverableArtifactKind: 'run card 4',
    requestFingerprint: 'run card 4', terminalLifecycle: 'run card 6', analyticsTelemetry: 'run card 6',
  },
  // Measured from analyticsTelemetry, which comes with its card.
  statusDiagnostics: { timing: 'run card 6 (telemetry)' },
  messages: { produced_files_json: 'run card 4' },
  tables: { agent_sessions: 'run card 4 (session resume)', message_artifacts: 'run card 4', workspace_artifacts: 'run card 4', chat_artifact_snapshots: 'run card 4' },
};

async function waitFor(url, child, ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (child.exitCode !== null) throw new Error(url + ': the server exited ' + child.exitCode);
    try { if ((await fetch(url)).ok) return; } catch {}
    await sleep(100);
  }
  throw new Error(url + ' did not answer');
}

function serverBin() {
  if (process.env.SPEKIN_SERVER_BIN) return process.env.SPEKIN_SERVER_BIN;
  const built = spawnSync('cargo', ['build', '-p', 'spekin-server'], { cwd: repo, stdio: 'inherit' });
  if (built.status !== 0) throw new Error('cargo build failed');
  const meta = spawnSync('cargo', ['metadata', '--format-version=1', '--no-deps'], { cwd: repo, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  return join(JSON.parse(meta.stdout).target_directory, 'debug', 'spekin-server');
}

/** Run one turn on a fresh data folder, started by the daemon or by Rust, and keep what it left. */
async function scenario(engine, sc, server, ports) {
  const message = sc.message;
  const root = createAgentsFixture(mkdtempSync(join(tmpdir(), 'spk-odb9-')));
  linkNodeTools(root);
  const data = join(root, 'data');
  const base = fixtureEnv(root);
  // OD-B11: an explicit rollout reaches both servers (tools/app/lib.mjs), as in the app.
  // OD-B12: an OD Next turn is held after the agent got its prompt, so the create can be read while the run works.
  const env = { ...base, PATH: mock + delimiter + base.PATH, ...(sc.rollout ? { OD_NEXT_STRATEGY_ROLLOUT: sc.rollout, SPEKIN_MOCK_HOLD_MS: '3000' } : {}) };
  const cfg = { root: repo, odDir, data, odDataDir: join(data, 'od'), cloudDataDir: join(data, 'cloud'), cloud: false, ...ports, engineRoutes: 'rust', engineRuns: 'rust' };
  // OD-B10: the app's settings the prompt reads (user-level custom instructions).
  if (sc.appConfig) {
    mkdirSync(join(data, 'od'), { recursive: true });
    writeFileSync(join(data, 'od', 'app-config.json'), JSON.stringify(sc.appConfig));
  }
  const OD = 'http://127.0.0.1:' + cfg.odPort;
  const API = 'http://127.0.0.1:' + cfg.apiPort;
  const children = [spawn(process.execPath, ['apps/daemon/dist/cli.js', '--no-open', '--port', String(cfg.odPort), '--host', '127.0.0.1'], { cwd: odDir, env: daemonEnv(env, cfg), stdio: ['ignore', 'ignore', 'inherit'] })];
  try {
    await waitFor(OD + '/api/health', children[0], 90_000);
    if (engine === 'rust') {
      children.push(spawn(server, [], { cwd: repo, env: serverEnv({ ...env, SPEKIN_RUNS_PROMPT_TOOL_TOKEN: 'claim' }, cfg, Date.now()), stdio: ['ignore', 'ignore', 'inherit'] }));
      await waitFor(API + '/api/health', children[1], 30_000);
    }
    const call = async (url, body) => {
      const r = await fetch(url, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      return { status: r.status, type: r.headers.get('content-type'), engine: r.headers.get('x-spekin-engine'), text: await r.text() };
    };
    const id = 'meranti-gate';
    const made = await call(OD + '/api/projects', { id, conversationId: id + '-chat', name: 'Meranti gate log' });
    if (made.status >= 300) throw new Error('project: ' + made.status + ' ' + made.text);
    for (const [path, text] of Object.entries(sc.files ?? {})) {
      const file = join(data, 'od', 'projects', id, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
    }
    const key = id + '-turn-1';
    const body = { agentId: 'claude', projectId: id, conversationId: id + '-chat', message, currentPrompt: message, userMessageId: key + '-ask', assistantMessageId: key + '-reply', clientRequestId: key, sessionMode: 'design', skillId: null, designSystemId: null, attachments: [], commentAttachments: [], model: null, ...sc.body };
    // OD-B11: with the rollout on Rust leaves the start to the daemon, and the web proxy then sends it there.
    const at = engine === 'rust' && !sc.rollout ? API + '/od/api' : OD + '/api';
    if (engine === 'rust') {
      const served = JSON.parse((await call(API + '/od/api/spekin/served-run-start', body)).text);
      if (sc.rollout) {
        if (served.served !== false || !/OD Next/.test(served.reason ?? '')) throw new Error('Rust took a turn the OD Next rollout takes: ' + JSON.stringify(served));
      } else if (served.served !== true) throw new Error('Rust did not take the turn: ' + served.reason);
    }
    const started = await call(at + '/runs', body);
    const runId = JSON.parse(started.text).runId;
    if (!runId) throw new Error(engine + ' start: ' + started.status + ' ' + started.text);
    let create = null;
    if (sc.rollout) {
      await sleep(1500);
      create = readCreate(data, id, JSON.parse(started.text), runId);
      create.body = body;
      create.env = env;
      create.replayed = replayCreate({ engine, data, create, runId }, server, ports);
    }
    const sse = await call(at + '/runs/' + runId + '/events');
    await sleep(1500);
    const status = await call(at + '/runs/' + runId);
    const db = new DatabaseSync(join(data, 'od', 'app.sqlite'));
    const rows = (sql) => db.prepare(sql).all().map((r) => ({ ...r }));
    const tables = Object.fromEntries(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((t) => [t.name, rows('SELECT COUNT(*) AS n FROM "' + t.name + '"')[0].n]));
    const out = {
      engine,
      started: { status: started.status, type: started.type, body: JSON.parse(started.text) },
      startedBy: started.engine ?? 'daemon',
      sse: { type: sse.type, frames: frames(sse.text) },
      status: JSON.parse(status.text),
      journal: readFileSync(join(data, 'od', 'runs', runId, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)),
      state: JSON.parse(readFileSync(join(data, 'od', 'runs', runId, 'state.json'), 'utf8')),
      runFiles: readdirSync(join(data, 'od', 'runs', runId)).sort(),
      // The prompt the mock claude received (tools/e2e/live/mock/claude.mjs writes it to .mock/ in the project folder).
      prompts: mockPrompts(join(data, 'od', 'projects', id)),
      messages: rows("SELECT * FROM messages ORDER BY position").map((m) => ({ ...m, events_json: JSON.parse(m.events_json ?? 'null') })),
      submissions: rows('SELECT * FROM project_user_submissions'),
      batches: rows('SELECT COUNT(*) AS n FROM message_event_batches')[0].n,
      conversation: rows("SELECT * FROM conversations WHERE id = 'meranti-gate-chat'"),
      project: rows("SELECT id, last_user_query_at, updated_at FROM projects WHERE id = 'meranti-gate'"),
      tables,
      data,
      odNext: sc.rollout ? rows('SELECT snapshot_id FROM strategy_task_executions') : null,
      create,
    };
    db.close();
    return out;
  } finally {
    for (const child of children.reverse()) child.kill('SIGKILL');
    await sleep(200);
    rmSync(root, { recursive: true, force: true });
  }
}

/**
 * OD-B12: what an OD Next create wrote, read while the run is held (the daemon's) or after Rust wrote
 * it (`answer` is the 202 answer, or the Rust create's): the applied snapshot, the strategy task,
 * its run, its frozen skills, the devloop rows, the user message's snapshot copy, the run state's OD
 * Next fields, the frozen task inputs and the staged device shells (text and modes), and the
 * pipeline frames of the run journal.
 */
function readCreate(data, id, answer, runId) {
  const od = join(data, 'od');
  const db = new DatabaseSync(join(od, 'app.sqlite'));
  const all = (t) => db.prepare('SELECT * FROM "' + t + '"').all().map((r) => ({ ...r }));
  const rows = Object.fromEntries(CREATE_TABLES.map((t) => [t, all(t)]));
  const message = db.prepare("SELECT applied_plugin_snapshot_json AS j FROM messages WHERE role = 'user'").get()?.j ?? null;
  db.close();
  const task = rows.strategy_task_executions[0];
  const mode = (p) => (statSync(p).mode & 0o777).toString(8);
  const files = {};
  const inputs = join(od, 'od-next-task-inputs', task.task_execution_id);
  files['od-next-task-inputs/' + task.task_execution_id + '/'] = mode(inputs);
  files['od-next-task-inputs/' + task.task_execution_id + '/attachments/'] = mode(join(inputs, 'attachments'));
  files['od-next-task-inputs/' + task.task_execution_id + '/manifest.json'] = readFileSync(join(inputs, 'manifest.json'), 'utf8');
  files['od-next-task-inputs/' + task.task_execution_id + '/manifest.json mode'] = mode(join(inputs, 'manifest.json'));
  const shells = join(od, 'projects', id, '.od-frames');
  for (const name of readdirSync(shells).sort()) files['projects/' + id + '/.od-frames/' + name] = readFileSync(join(shells, name), 'utf8');
  let state = null;
  let frames = [];
  if (runId) {
    const s = JSON.parse(readFileSync(join(od, 'runs', runId, 'state.json'), 'utf8'));
    state = { appliedPluginSnapshotId: s.appliedPluginSnapshotId, strategyRolloutDecision: s.strategyRolloutDecision, odNextTaskInputSnapshot: s.odNextTaskInputSnapshot };
    frames = readFileSync(join(od, 'runs', runId, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
      .filter((e) => e.event.startsWith('pipeline_stage_')).map(({ event, data: d, timestamp }) => ({ event, data: d, timestamp }));
  }
  const pick = (o) => o && { appliedPluginSnapshotId: o.appliedPluginSnapshotId, pluginId: o.pluginId, taskExecutionId: o.taskExecutionId, strategyTask: o.strategyTask };
  return { answer: pick(answer), state, message, rows, files, frames };
}

const CREATE_TABLES = ['applied_plugin_snapshots', 'strategy_task_executions', 'strategy_task_runs', 'strategy_task_frozen_skill_packages', 'run_devloop_iterations'];
/** What the agent start (not the create) sets on the create's rows: compared in the replay only. */
const AT_AGENT_START = { strategy_task_executions: ['revision'], strategy_task_runs: ['display_timing_json'] };

/** The Rust create (spekin-od-next-create) of a turn: given minted ids and times it replays, else it mints. */
function rustCreateBin(server, input, env) {
  const ran = spawnSync(join(dirname(server), 'spekin-od-next-create'), [], { input: JSON.stringify(input), encoding: 'utf8', env, maxBuffer: 64 * 1024 * 1024 });
  if (ran.status !== 0) throw new Error('spekin-od-next-create: ' + ran.stderr);
  const out = JSON.parse(ran.stdout);
  if (out.refused) throw new Error('the Rust OD Next create refused the turn: ' + out.refused);
  return out;
}

/**
 * OD-B12: the Rust create replayed with the ids and times of a create the daemon made (one side of
 * a scenario, read while its run is held): every row, file, frame and field it computes must equal
 * what the daemon wrote, byte for byte, but for what the agent start sets (AT_AGENT_START). Returns
 * the number of values compared.
 */
function replayCreate(side, server, ports) {
  const c = side.create;
  const task = c.rows.strategy_task_executions[0];
  const doneKey = /<od-production-ready key="([0-9a-f]{16})" \/>/.exec(task.prompt_bundle_text)?.[1];
  const stage = (r, kind) => c.frames.find((f) => f.event === kind && f.data.stageId === r.stage_id)?.data;
  const minted = {
    runId: side.runId, snapshotId: c.answer.appliedPluginSnapshotId, taskExecutionId: c.answer.taskExecutionId, doneKey,
    appliedAt: c.rows.applied_plugin_snapshots[0].applied_at, createdAt: task.created_at, observedAt: c.answer.strategyTask.display.observedAt,
    stages: c.rows.run_devloop_iterations.map((r) => ({ rowId: r.id, startedAt: stage(r, 'pipeline_stage_started').startedAt, endedAt: r.ended_at, completedAt: stage(r, 'pipeline_stage_completed').completedAt })),
  };
  const rust = rustCreateBin(server, { odRoot: odDir, odData: join(side.data, 'od'), daemonUrl: 'http://127.0.0.1:' + ports.odPort, body: c.body, minted }, c.env);
  const diffs = [];
  let compared = 0;
  const same = (path, a, b) => { compared++; if (JSON.stringify(a) !== JSON.stringify(b)) diffs.push(path + ': daemon ' + JSON.stringify(a)?.slice(0, 200) + ' | rust ' + JSON.stringify(b)?.slice(0, 200)); };
  for (const t of CREATE_TABLES) {
    same(t + ' rows', c.rows[t].length, rust.rows[t].length);
    c.rows[t].forEach((row, i) => {
      same(t + ' columns', Object.keys(row), Object.keys(rust.rows[t][i] ?? {}));
      for (const [k, v] of Object.entries(row)) if (!AT_AGENT_START[t]?.includes(k)) same(t + '.' + k, v, rust.rows[t][i]?.[k]);
    });
  }
  same('messages.applied_plugin_snapshot_json', c.message, rust.messageAppliedPluginSnapshotJson);
  same('202 answer', c.answer, rust.answer);
  same('state.json', c.state, rust.state);
  same('pipeline frames', c.frames, rust.frames);
  for (const [p, text] of Object.entries(c.files)) if (!p.endsWith('/') && !p.endsWith(' mode')) same(p, text, rust.files[p]);
  same('files', Object.keys(c.files).filter((p) => !p.endsWith('/') && !p.endsWith(' mode')).sort(), Object.keys(rust.files).sort());
  if (diffs.length) throw new Error(side.engine + ': the Rust OD Next create is not the daemon\'s:\n  ' + diffs.slice(0, 20).join('\n  '));
  delete c.body;
  delete c.env;
  return compared;
}

/**
 * OD-B12: Rust writes an OD Next create on its own fresh data folder (the project made by the daemon,
 * which is then stopped), and what it wrote is read back as the daemon's create is.
 */
async function rustWrittenCreate(sc, server, ports) {
  const root = createAgentsFixture(mkdtempSync(join(tmpdir(), 'spk-odb12-')));
  linkNodeTools(root);
  const data = join(root, 'data');
  const base = fixtureEnv(root);
  const env = { ...base, PATH: mock + delimiter + base.PATH, OD_NEXT_STRATEGY_ROLLOUT: sc.rollout };
  const cfg = { root: repo, odDir, data, odDataDir: join(data, 'od'), cloudDataDir: join(data, 'cloud'), cloud: false, ...ports, engineRoutes: 'rust', engineRuns: 'rust' };
  if (sc.appConfig) {
    mkdirSync(join(data, 'od'), { recursive: true });
    writeFileSync(join(data, 'od', 'app-config.json'), JSON.stringify(sc.appConfig));
  }
  const OD = 'http://127.0.0.1:' + cfg.odPort;
  const daemon = spawn(process.execPath, ['apps/daemon/dist/cli.js', '--no-open', '--port', String(cfg.odPort), '--host', '127.0.0.1'], { cwd: odDir, env: daemonEnv(env, cfg), stdio: ['ignore', 'ignore', 'inherit'] });
  try {
    await waitFor(OD + '/api/health', daemon, 90_000);
    const id = 'meranti-gate';
    const made = await fetch(OD + '/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, conversationId: id + '-chat', name: 'Meranti gate log' }) });
    if (made.status >= 300) throw new Error('project: ' + made.status);
  } finally {
    daemon.kill('SIGKILL');
    await sleep(300);
  }
  try {
    const key = 'meranti-gate-turn-1';
    const body = { agentId: 'claude', projectId: 'meranti-gate', conversationId: 'meranti-gate-chat', message: sc.message, currentPrompt: sc.message, userMessageId: key + '-ask', assistantMessageId: key + '-reply', clientRequestId: key, sessionMode: 'design', skillId: null, designSystemId: null, attachments: [], commentAttachments: [], model: null, ...sc.body };
    const rust = rustCreateBin(server, { odRoot: odDir, odData: join(data, 'od'), daemonUrl: OD, body, write: true }, env);
    const written = readCreate(data, 'meranti-gate', rust.answer, null);
    // No run exists on Rust's side (the start is not routed): the run's fields and frames are the create's answer.
    written.state = rust.state;
    written.message = rust.messageAppliedPluginSnapshotJson;
    written.frames = rust.frames;
    written.data = data;
    return written;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** The prompt files the mock claude wrote in the project folder, oldest first. */
function mockPrompts(dir) {
  let names = [];
  try { names = readdirSync(join(dir, '.mock')).filter((n) => n.startsWith('prompt-')).sort(); } catch {}
  return names.map((n) => readFileSync(join(dir, '.mock', n), 'utf8'));
}

/**
 * OD-B10: the prompt the agent received and the run's promptTelemetry and promptCache. The run's done
 * key (fresh every run) is in the prompt, so three fingerprints cover it; each is checked against this
 * side's own text with the daemon's own redaction (the compiled prompt-telemetry.js) and then marked,
 * and the key is written <key>. Every other fingerprint, the stable prompt hash and all sizes are
 * compared as they are. The records are taken out of state.json and the status answer with a marker
 * in their place, so the key order is still compared.
 */

/**
 * OD-B11: a turn the OD Next rollout takes (both sides: Rust leaves it to the daemon). The bundle the
 * agent received, the run's promptTelemetry and promptCache are each checked against the Rust OD Next
 * composer (the spekin-od-next-prompt binary) given this side's turn: the same body, settings, engine
 * address, applied snapshot and done key. They must be equal byte for byte; then the parts that cover
 * the key and the snapshot id (fingerprints, redacted sizes, the exact-send SHA-256) are marked and
 * the rest is compared between the sides as usual.
 */
function odNextRecords(side, sc, ports, server) {
  const t = side.state.promptTelemetry;
  if (!t?.odNextExactSend || !side.state.promptCache) throw new Error(side.engine + ': no OD Next promptTelemetry or promptCache');
  if (side.prompts.length !== 1) throw new Error(side.engine + ': the mock received ' + side.prompts.length + ' prompts');
  const sent = side.prompts[0].replace(/^user\nuser\ntext\n/, '');
  const key = /<od-production-ready key="([0-9a-f]{16})" \/>/.exec(sent)?.[1];
  const snapshotId = side.odNext?.[0]?.snapshot_id;
  if (!key || !snapshotId) throw new Error(side.engine + ': no done key or applied snapshot in the OD Next turn');
  const input = { odRoot: odDir, locale: sc.body?.locale ?? null, model: sc.body?.model ?? null, userInstructions: sc.appConfig?.customInstructions ?? '', daemonUrl: 'http://127.0.0.1:' + ports.odPort, snapshotId, doneKey: key, currentPrompt: sc.message, toolToken: true };
  const ran = spawnSync(join(dirname(server), 'spekin-od-next-prompt'), [], { input: JSON.stringify(input), encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (ran.status !== 0) throw new Error('spekin-od-next-prompt: ' + ran.stderr);
  const rust = JSON.parse(ran.stdout);
  if (rust.refused) throw new Error(side.engine + ': the Rust composer refused the turn: ' + rust.refused);
  if (rust.prompt !== sent) throw new Error(side.engine + ': the Rust OD Next bundle is not the one the agent received (' + Buffer.byteLength(rust.prompt) + ' vs ' + Buffer.byteLength(sent) + ' bytes)');
  if (JSON.stringify(rust.promptTelemetry) !== JSON.stringify(t)) throw new Error(side.engine + ': the Rust promptTelemetry is not the run\'s');
  if (JSON.stringify(rust.promptCache) !== JSON.stringify(side.state.promptCache)) throw new Error(side.engine + ': the Rust promptCache is not the run\'s');
  const checked = '<checked: equal to the Rust composer>';
  for (const field of ['promptFingerprint', 'stackFingerprint', 'redactedBytes']) t[field] = checked;
  for (const s of t.sections) { s.fingerprint = checked; s.redactedBytes = checked; }
  t.odNextExactSend.sha256 = checked;
  const swap = (s) => s.split(key).join('<key>').split(snapshotId).join('<snapshot>');
  const records = { prompt: swap(sent).split(side.data).join('<data>'), promptBytes: Buffer.byteLength(sent), rustComposer: 'equal', promptTelemetry: t, promptCache: side.state.promptCache, statusPromptCache: sortedKeys(side.status.promptCache) };
  side.state.promptTelemetry = '<promptTelemetry>';
  side.state.promptCache = '<promptCache>';
  side.status.promptCache = '<promptCache>';
  delete side.prompts;
  delete side.odNext;
  return records;
}

/** The status answer is compared without key order (NORMALISED). */
const sortedKeys = (v) => Object.fromEntries(Object.keys(v ?? {}).sort().map((k) => [k, v[k]]));

function promptRecords(side) {
  const key = side.sse.frames.find((f) => f.event === 'agent' && f.data?.type === 'done_key')?.data?.key;
  const t = side.state.promptTelemetry;
  if (!key || !t || !side.state.promptCache) throw new Error(side.engine + ': no done key, promptTelemetry or promptCache');
  if (side.prompts.length !== 1) throw new Error(side.engine + ': the mock received ' + side.prompts.length + ' prompts');
  const sent = side.prompts[0].replace(/^user\nuser\ntext\n/, '');
  const sha = (s) => 'sha256:' + createHash('sha256').update(s, 'utf8').digest('hex');
  const client = t.sections.find((s) => s.kind === 'clientSystemPrompt');
  if (t.promptFingerprint !== sha(redactPromptText(sent))) throw new Error(side.engine + ': promptFingerprint is not the redacted prompt the agent received');
  if (client.truncated || client.fingerprint !== sha(client.redactedContent)) throw new Error(side.engine + ': the client section fingerprint is not its content');
  if (t.stackFingerprint !== sha(JSON.stringify(t.sections.map(({ kind, ordinal, fingerprint }) => ({ kind, ordinal, fingerprint }))))) throw new Error(side.engine + ': stackFingerprint');
  // The redaction can match inside the key itself (digits read as a phone number), so the sizes of
  // the redacted text depend on the key too: each is checked against this side's prompt.
  const clientText = sent.slice(sent.indexOf('Turn completion marker:'), sent.indexOf('\n\n## Design Files workspace'));
  const bytes = (s) => Buffer.byteLength(s ?? '');
  if (client.redactedContent !== redactPromptText(clientText) || client.redactedBytes !== bytes(client.redactedContent)) throw new Error(side.engine + ': the client section is not the redacted client instructions of the prompt');
  if (t.redactedBytes !== bytes(redactPromptText(sent))) throw new Error(side.engine + ': redactedBytes');
  if (t.redactedContentBytes !== t.sections.reduce((n, s) => n + bytes(s.redactedContent), 0)) throw new Error(side.engine + ': redactedContentBytes');
  t.promptFingerprint = '<checked: the redacted prompt>';
  t.stackFingerprint = '<checked: the sections>';
  t.redactedBytes = '<checked: the redacted prompt>';
  t.redactedContentBytes = '<checked: the sections>';
  client.fingerprint = '<checked: its content>';
  client.redactedBytes = '<checked: its content>';
  client.redactedContent = '<checked: the redacted client instructions of the prompt>';
  const swap = (s) => s.split(key).join('<key>');
  const records = { prompt: swap(sent).split(side.data).join('<data>'), promptBytes: Buffer.byteLength(sent), promptTelemetry: t, promptCache: side.state.promptCache, statusPromptCache: sortedKeys(side.status.promptCache) };
  side.state.promptTelemetry = '<promptTelemetry>';
  side.state.promptCache = '<promptCache>';
  side.status.promptCache = '<promptCache>';
  delete side.prompts;
  return records;
}

function frames(text) {
  return text.split('\n\n').filter((f) => f.trim() && !f.startsWith(':')).map((f) => {
    const field = (name) => f.split('\n').filter((l) => l.startsWith(name + ': ')).map((l) => l.slice(name.length + 2)).join('\n');
    return { id: Number(field('id')), event: field('event'), data: JSON.parse(field('data')) };
  });
}

/** Drop what is excluded (EXCLUDED), so the rest must be equal. */
function exclude(side) {
  const drop = (o, keys) => { if (o && typeof o === 'object') for (const k of Object.keys(keys)) delete o[k]; return o; };
  const events = (list, pick) => list
    .filter((e) => !(pick(e).event === 'diagnostic' && EXCLUDED.diagnostics[pick(e).data?.type]))
    .map((e) => { const x = pick(e); if (x.event === 'start') drop(x.data, EXCLUDED.start); if (x.event === 'end') drop(x.data, EXCLUDED.end); return e; });
  side.sse.frames = events(side.sse.frames, (e) => e);
  side.journal = events(side.journal, (e) => e);
  drop(side.state, EXCLUDED.state);
  drop(side.status, EXCLUDED.status);
  for (const path of Object.keys(EXCLUDED.statusDiagnostics)) {
    const keys = path.split('.');
    const parent = keys.slice(0, -1).reduce((o, k) => o?.[k], side.status.executionDiagnostics);
    if (parent) delete parent[keys.at(-1)];
  }
  for (const m of side.messages) {
    drop(m, EXCLUDED.messages);
    if (Array.isArray(m.events_json)) m.events_json = m.events_json.filter((e) => !(e.kind === 'diagnostic' && EXCLUDED.diagnostics[e.type]));
  }
  side.tables = Object.fromEntries(Object.entries(side.tables).filter(([t]) => !EXCLUDED.tables[t]));
  // Ids are renumbered after the excluded events went, so both sides count the same frames.
  const renumber = (list) => list.forEach((e, i) => { e.id = i + 1; });
  renumber(side.sse.frames);
  renumber(side.journal);
  return side;
}

/** Ids and times as NORMALISED says, nothing else. */
function normalise(side) {
  const ids = new Map();
  const data = side.data;
  delete side.data;
  const walk = (v, key, parent) => {
    if (typeof v === 'number') {
      if (/^(durationMs|elapsedMs|firstTokenMs|duration_ms)$/.test(key ?? '')) return '<ms>';
      // A measured duration in the status diagnostics: { durationMs: { value, ... } }.
      if (key === 'value' && /DurationMs$|^durationMs$/.test(parent ?? '')) return '<ms>';
      if (/^(childPid|processGroupId)$/.test(key ?? '')) return '<pid>';
      return v >= 1e12 ? '<time>' : v;
    }
    if (typeof v === 'string') {
      let s = v.split(data).join('<data>');
      s = s.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (u) => { if (!ids.has(u)) ids.set(u, '<id' + (ids.size + 1) + '>'); return ids.get(u); });
      s = s.replace(/\bodnext_[0-9a-f]{32}\b/g, '<odnext>').replace(/("[A-Za-z]+At":)\d{12,}/g, '$1"<time>"');
      s = s.replace(/\bmsg_[0-9a-f]{24}\b/g, '<msg>').replace(/\b[0-9a-f]{64}\b/g, '<sha256>').replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z/g, '<iso>');
      if (/^[0-9a-f]{16}$/.test(s)) s = '<key>';
      return s;
    }
    if (Array.isArray(v)) return v.map((x) => walk(x));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k, key)]));
    return v;
  };
  return walk(side);
}

function differences(a, b, path = '') {
  if (JSON.stringify(a) === JSON.stringify(b)) return [];
  if (a && b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)) {
    const keys = Array.isArray(a) ? [...Array(Math.max(a.length, b.length)).keys()] : [...new Set([...Object.keys(a), ...Object.keys(b)])];
    const inner = keys.flatMap((k) => differences(a[k], b[k], path + (Array.isArray(a) ? '[' + k + ']' : '.' + k)));
    // Same keys, other order: the serialised order differs (state.json and events keep JS key order).
    if (!inner.length && !Array.isArray(a)) return [path + ': key order ' + JSON.stringify(Object.keys(a)) + ' vs ' + JSON.stringify(Object.keys(b))];
    return inner;
  }
  return [path + ': daemon ' + JSON.stringify(a)?.slice(0, 300) + ' | rust ' + JSON.stringify(b)?.slice(0, 300)];
}

const server = serverBin();
let failed = 0;
console.log('Normalised: ' + NORMALISED.length + ' kinds (ids and times only). Excluded until their card: ' + Object.values(EXCLUDED).reduce((n, o) => n + Object.keys(o).length, 0) + ' fields, events or tables.');
for (const sc of SCENARIOS) {
  const { name } = sc;
  // Both sides on the same ports: the engine's address is in the prompt.
  const ports = { odPort: await freePort(), apiPort: await freePort(), webPort: await freePort() };
  const daemon = await scenario('daemon', sc, server, ports);
  const rust = await scenario('rust', sc, server, ports);
  if (rust.startedBy !== (sc.rollout ? 'daemon' : 'rust')) throw new Error(sc.rollout ? 'Rust started a turn the OD Next rollout takes' : 'the Rust start did not come from Rust');
  delete daemon.startedBy;
  delete rust.startedBy;
  if (!sc.rollout) {
    delete daemon.create;
    delete rust.create;
  }
  if (dump) {
    mkdirSync(dump, { recursive: true });
    for (const side of [daemon, rust]) writeFileSync(join(dump, name + '.' + side.engine + '.raw.json'), JSON.stringify({ prompts: side.prompts, promptTelemetry: side.state.promptTelemetry, promptCache: side.state.promptCache, statusCache: side.status.executionDiagnostics?.cache, statusPromptCache: side.status.promptCache }, null, 1));
  }
  const [dp, rp] = sc.rollout ? [odNextRecords(daemon, sc, ports, server), odNextRecords(rust, sc, ports, server)] : [promptRecords(daemon), promptRecords(rust)];
  // OD-B12: the OD Next create, replayed by Rust on both sides (in scenario) and written by Rust on its own.
  let createNote = '';
  if (sc.rollout) {
    const written = await rustWrittenCreate(sc, server, ports);
    const onlyCreate = (side, create) => {
      const c = structuredClone(create);
      delete c.replayed;
      for (const [t, cols] of Object.entries(AT_AGENT_START)) for (const row of c.rows[t]) for (const col of cols) delete row[col];
      // File names carry the task id: <odnext>, as in the values.
      c.files = Object.fromEntries(Object.entries(c.files).map(([k, v]) => [k.replace(/odnext_[0-9a-f]{32}/, '<odnext>'), v]));
      const keyed = (s) => s.replace(/<od-production-ready key="[0-9a-f]{16}" \/>/g, '<od-production-ready key="<key>" />');
      for (const row of [...c.rows.strategy_task_executions, ...c.rows.strategy_task_runs]) {
        if (row.prompt_bundle_text) row.prompt_bundle_text = keyed(row.prompt_bundle_text);
        if (row.final_text) row.final_text = keyed(row.final_text);
      }
      return normalise({ data: side, create: c }).create;
    };
    const cd = onlyCreate(daemon.data, daemon.create);
    const cw = onlyCreate(written.data, { answer: written.answer, state: written.state, message: written.message, rows: written.rows, files: written.files, frames: written.frames });
    const createDiff = differences(cd, cw, 'create');
    if (createDiff.length) {
      failed++;
      console.log('FAIL ' + name + ' create written by Rust: ' + createDiff.length + ' difference(s)');
      for (const line of createDiff.slice(0, 40)) console.log('  ' + line);
    }
    createNote = '; OD Next create: Rust replay = daemon on both sides (' + daemon.create.replayed + ' / ' + rust.create.replayed + ' values), Rust-written create = daemon\'s (' + Object.keys(cw.rows).reduce((n, t) => n + cw.rows[t].length, 0) + ' rows, ' + Object.keys(cw.files).length + ' files and modes, ' + cw.frames.length + ' frames)' + (createDiff.length ? ' FAILED' : '');
    delete daemon.create;
    delete rust.create;
  }
  const [d, r] = [normalise(exclude(daemon)), normalise(exclude(rust))];
  d.promptRecords = dp;
  r.promptRecords = rp;
  delete d.engine;
  delete r.engine;
  if (dump) {
    mkdirSync(dump, { recursive: true });
    writeFileSync(join(dump, name + '.daemon.json'), JSON.stringify(d, null, 1));
    writeFileSync(join(dump, name + '.rust.json'), JSON.stringify(r, null, 1));
  }
  // The status answer: JSON values, key order aside (NORMALISED).
  const sorted = (v) => Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v;
  d.status = sorted(d.status);
  r.status = sorted(r.status);
  const diff = differences(d, r);
  const counts = 'SSE ' + d.sse.frames.length + '/' + r.sse.frames.length + ' frames, journal ' + d.journal.length + '/' + r.journal.length + ' lines, ' + d.messages.length + '/' + r.messages.length + ' messages, prompt ' + dp.promptBytes + '/' + rp.promptBytes + ' bytes';
  if (diff.length) {
    failed++;
    console.log('FAIL ' + name + ' (' + counts + '): ' + diff.length + ' difference(s)');
    for (const line of diff.slice(0, 40)) console.log('  ' + line);
  } else console.log('ok   ' + name + ' (' + counts + (sc.rollout ? ', the daemon started it in both modes; bundle, promptTelemetry and promptCache = the Rust composer\'s on both sides' + createNote + ')' : ', daemon = rust)'));
}
console.log(failed ? failed + ' of ' + SCENARIOS.length + ' scenario(s) differ' : 'run-start parity: ' + SCENARIOS.length + '/' + SCENARIOS.length + ' scenarios equal');
process.exit(failed ? 1 : 0);
