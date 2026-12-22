// Tests for generalized per-app autodeploy (tools/app/deploy-app.mjs).
// Run with: node --test tools/app/deploy-app.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  RESERVED_PLATFORM_PORTS,
  allocatePort,
  appLabel,
  detectAppCommands,
  extractLoopbackPort,
  inspectGitSource,
  persistPortAllocation,
  pinSource,
  renderAppPlist,
  renderWatchPlist,
  runDeployApp,
} from './deploy-app.mjs';

const mkUrl = (scheme, host, port, path = '') => `${scheme}://${host}:${port}${path}`;

function makeTempDir(prefix = 'spk-deploy-app-') {
  return mkdtempSync(join(tmpdir(), prefix));
}

function initGitRepo(dir, files = { 'index.html': '<h1>hello</h1>' }) {
  mkdirSync(dir, { recursive: true });
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@spekin.local'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir, stdio: 'ignore' });
  for (const [k, v] of Object.entries(files)) {
    writeFileSync(join(dir, k), v);
  }
  execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'ignore' });
}

test('allocatePort assigns stable sequential ports, preserves existing ones, and refuses hijacks or reserved ports', () => {
  const links = [
    { id: 'padelkita', data: { id: 'padelkita', autodeploy: { port: 5310 }, hosting: { url: '' } } },
    { id: 'milestonium', data: { id: 'milestonium', hosting: { url: mkUrl('http', '127.0.0.1', 5300) } } },
    { id: 'solvarium', data: { id: 'solvarium', hosting: { url: '' } } },
  ];

  // Existing port is reused.
  assert.deepEqual(allocatePort('padelkita', { allLinks: links }), { port: 5310, source: 'existing' });
  assert.deepEqual(allocatePort('milestonium', { allLinks: links }), { port: 5300, source: 'existing' });

  // New app skips 5300 (claimed by milestonium) and gets 5301.
  assert.deepEqual(allocatePort('solvarium', { allLinks: links }), { port: 5301, source: 'allocated' });

  // Port hijack is refused.
  assert.throws(
    () => allocatePort('solvarium', { requestedPort: 5310, allLinks: links }),
    /port hijack refused.*padelkita/,
  );
  assert.throws(
    () => allocatePort('solvarium', { requestedPort: 5300, allLinks: links }),
    /port hijack refused.*milestonium/,
  );

  // Reserved Spekin platform ports are refused.
  for (const reserved of RESERVED_PLATFORM_PORTS) {
    assert.throws(
      () => allocatePort('solvarium', { requestedPort: reserved, allLinks: links }),
      /reserved by the Spekin platform/,
    );
  }

  // Same app requesting its own port succeeds.
  assert.deepEqual(allocatePort('padelkita', { requestedPort: 5310, allLinks: links }), { port: 5310, source: 'existing' });
});

test('extractLoopbackPort recognises loopback URLs and ignores remote hosts', () => {
  assert.equal(extractLoopbackPort(mkUrl('http', '127.0.0.1', 5310)), 5310);
  assert.equal(extractLoopbackPort(mkUrl('http', 'localhost', 5320, '/app')), 5320);
  assert.equal(extractLoopbackPort(mkUrl('https', '10.0.0.5', 8443)), null);
  assert.equal(extractLoopbackPort(''), null);
});

test('detectAppCommands detects Vite/Node, Rust, and static folders', () => {
  const root = makeTempDir();
  try {
    const viteDir = join(root, 'vite-app');
    mkdirSync(viteDir);
    writeFileSync(join(viteDir, 'package.json'), JSON.stringify({ scripts: { build: 'vite build', preview: 'vite preview' } }));
    const vite = detectAppCommands(viteDir, 5310);
    assert.equal(vite.kind, 'node');
    assert.equal(vite.buildCmd, 'npm run build');
    assert.match(vite.startCmd, /npm run preview.*--port 5310 --strictPort/);

    const staticDir = join(root, 'static-app');
    mkdirSync(staticDir);
    writeFileSync(join(staticDir, 'index.html'), '<h1>hi</h1>');
    const st = detectAppCommands(staticDir, 5311);
    assert.equal(st.kind, 'static');
    assert.equal(st.buildCmd, null);
    assert.match(st.startCmd, /_serve --dir .* --port 5311/);

    const rustDir = join(root, 'rust-app');
    mkdirSync(rustDir);
    writeFileSync(join(rustDir, 'Cargo.toml'), '[package]\nname = "demo"\n');
    const rs = detectAppCommands(rustDir, 5312);
    assert.equal(rs.kind, 'rust');
    assert.equal(rs.buildCmd, 'cargo build --release');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('pinSource pins local HEAD when no remote exists, and pins origin/main when a remote exists (refusing dirty tracked files)', () => {
  const root = makeTempDir();
  try {
    // 1. Local-only repo (no remote): pins local HEAD without failing.
    const localRepo = join(root, 'local-only');
    initGitRepo(localRepo);
    const localInfo = inspectGitSource(localRepo);
    assert.equal(localInfo.isRepo, true);
    assert.equal(localInfo.hasOrigin, false);
    assert.equal(localInfo.pinMode, 'local-HEAD');
    const localPinned = pinSource(localRepo);
    assert.equal(localPinned.target, localInfo.fullHead);

    // 2. Repo with bare origin remote: fetches and pins origin/main.
    const bare = join(root, 'origin.git');
    execFileSync('git', ['init', '--bare', '-b', 'main', bare], { stdio: 'ignore' });
    const cloneA = join(root, 'clone-a');
    initGitRepo(cloneA);
    execFileSync('git', ['remote', 'add', 'origin', bare], { cwd: cloneA, stdio: 'ignore' });
    execFileSync('git', ['push', '-u', 'origin', 'main'], { cwd: cloneA, stdio: 'ignore' });

    const cloneB = join(root, 'clone-b');
    execFileSync('git', ['clone', bare, cloneB], { stdio: 'ignore' });

    // Push a second commit from cloneA so cloneB is behind origin/main.
    writeFileSync(join(cloneA, 'index.html'), '<h1>v2</h1>');
    execFileSync('git', ['add', '-A'], { cwd: cloneA, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'v2'], { cwd: cloneA, stdio: 'ignore' });
    execFileSync('git', ['push', 'origin', 'main'], { cwd: cloneA, stdio: 'ignore' });
    const v2Sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: cloneA, encoding: 'utf8' }).trim();

    // Dirty tracked file in cloneB is refused.
    writeFileSync(join(cloneB, 'index.html'), '<h1>dirty</h1>');
    assert.throws(() => pinSource(cloneB), /uncommitted tracked changes/);

    // Clean tree pins origin/main cleanly.
    execFileSync('git', ['checkout', '--', 'index.html'], { cwd: cloneB, stdio: 'ignore' });
    const pinned = pinSource(cloneB);
    assert.equal(pinned.target, v2Sha);
    assert.equal(pinned.changed, true);
    assert.equal(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: cloneB, encoding: 'utf8' }).trim(), v2Sha);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('renderAppPlist and renderWatchPlist produce valid launchd plists with isolated labels and log paths', () => {
  const xml = renderAppPlist({
    id: 'padelkita',
    appDir: '/tmp/padelkita',
    port: 5310,
    startCmd: 'npm run preview -- --host 127.0.0.1 --port 5310',
    logPath: '/tmp/deploys/padelkita.log',
  });
  assert.match(xml, /<string>com\.yravg\.spekin\.deployed\.padelkita<\/string>/);
  assert.match(xml, /<key>PORT<\/key><string>5310<\/string>/);
  assert.match(xml, /<key>KeepAlive<\/key><true\/>/);
  assert.match(xml, /<key>StandardOutPath<\/key><string>\/tmp\/deploys\/padelkita\.log<\/string>/);

  const watch = renderWatchPlist({
    id: 'padelkita',
    logPath: '/tmp/deploys/padelkita.log',
    dataDir: '/tmp/.spekin',
  });
  assert.match(watch, /<string>com\.yravg\.spekin\.deployed\.padelkita\.watch<\/string>/);
  assert.match(watch, /<string>--if-new<\/string>/);
  assert.match(watch, /<key>StartInterval<\/key><integer>300<\/integer>/);
});

test('persistPortAllocation writes autodeploy.port into link file and ports.json without dropping existing fields', () => {
  const root = makeTempDir();
  try {
    const linkFile = join(root, 'padelkita.json');
    const portsFile = join(root, 'ports.json');
    const original = { id: 'padelkita', name: 'PadelKita', path: '/tmp/pk', stages: [{ stage: 'planning', files: [] }] };
    writeFileSync(linkFile, JSON.stringify(original, null, 2));

    persistPortAllocation({ id: 'padelkita', file: linkFile, data: original }, 5310, { pinMode: 'origin/main' }, portsFile);

    const savedLink = JSON.parse(readFileSync(linkFile, 'utf8'));
    assert.equal(savedLink.name, 'PadelKita');
    assert.equal(savedLink.stages.length, 1);
    assert.equal(savedLink.autodeploy.port, 5310);
    assert.equal(savedLink.autodeploy.pinMode, 'origin/main');

    const ledger = JSON.parse(readFileSync(portsFile, 'utf8'));
    assert.equal(ledger.padelkita, 5310);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('CLI plan and list work read-only against isolated $SPEKIN_DATA without touching live launchd', async () => {
  const root = makeTempDir();
  try {
    const dataDir = join(root, 'spekin-data');
    const linksDir = join(dataDir, 'links');
    const stateDir = join(root, 'state');
    const appDir = join(root, 'demo-app');
    mkdirSync(linksDir, { recursive: true });
    initGitRepo(appDir, {
      'package.json': JSON.stringify({ name: 'demo-app', scripts: { build: 'echo build', preview: 'vite preview' } }),
    });
    writeFileSync(
      join(linksDir, 'demo-app.json'),
      JSON.stringify({ id: 'demo-app', name: 'Demo App', path: appDir, hosting: { url: '' } }),
    );

    const env = { SPEKIN_DATA: dataDir, SPEKIN_STATE_DIR: stateDir, SPEKIN_LAUNCHAGENTS_DIR: join(root, 'LaunchAgents') };
    const mockFetch = async () => ({ status: 0, ok: false });

    const listed = await runDeployApp(['list'], { env, fetchImpl: mockFetch });
    assert.equal(listed.exitCode, 0);
    const rows = JSON.parse(listed.stdout);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, 'demo-app');
    assert.equal(rows[0].present, true);

    const planned = await runDeployApp(['plan', 'demo-app'], { env, fetchImpl: mockFetch });
    assert.equal(planned.exitCode, 0);
    const plan = JSON.parse(planned.stdout);
    assert.equal(plan.id, 'demo-app');
    assert.equal(plan.port, 5300);
    assert.equal(plan.label, appLabel('demo-app'));
    assert.equal(plan.git.pinMode, 'local-HEAD');
    assert.equal(plan.commands.buildCmd, 'npm run build');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('unallocated sibling linked apps receive distinct sequential preview ports without colliding on 5300', () => {
  const allLinks = [
    { id: 'padelkita', data: { id: 'padelkita', created_at: 200, hosting: { url: '' } } },
    { id: 'milestonium', data: { id: 'milestonium', created_at: 100, hosting: { url: '' } } },
    { id: 'solvarium', data: { id: 'solvarium', created_at: 300, hosting: { url: '' } } },
  ];

  // Ordered by created_at ascending: milestonium (5300), padelkita (5301), solvarium (5302)
  const m = allocatePort('milestonium', { allLinks, ledger: {} });
  const p = allocatePort('padelkita', { allLinks, ledger: {} });
  const sv = allocatePort('solvarium', { allLinks, ledger: {} });
  assert.deepEqual(m, { port: 5300, source: 'allocated' });
  assert.deepEqual(p, { port: 5301, source: 'allocated' });
  assert.deepEqual(sv, { port: 5302, source: 'allocated' });

  // Once milestonium persists 5300, padelkita and solvarium keep 5301 and 5302 without collision
  const afterPersist = [
    { id: 'padelkita', data: { id: 'padelkita', created_at: 200, hosting: { url: '' } } },
    { id: 'milestonium', data: { id: 'milestonium', created_at: 100, autodeploy: { port: 5300 }, hosting: { url: '' } } },
    { id: 'solvarium', data: { id: 'solvarium', created_at: 300, hosting: { url: '' } } },
  ];
  assert.deepEqual(allocatePort('milestonium', { allLinks: afterPersist, ledger: { milestonium: 5300 } }), { port: 5300, source: 'existing' });
  assert.deepEqual(allocatePort('padelkita', { allLinks: afterPersist, ledger: { milestonium: 5300 } }), { port: 5301, source: 'allocated' });
  assert.deepEqual(allocatePort('solvarium', { allLinks: afterPersist, ledger: { milestonium: 5300 } }), { port: 5302, source: 'allocated' });
});
