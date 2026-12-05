// Tests for the live-mode launcher's pure parts (card OD-A1).
// Run with: node --test tools/app/lib.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { appConfig, cloudEnv, daemonEnv, needsBuild, serverEnv, webEnv, withTelemetryOff } from './lib.mjs';

const cfg = () => appConfig({}, '/home/u', '/repo');

test('defaults: loopback ports 8790, 8787, 5173 and data under ~/.spekin/od', () => {
  const c = cfg();
  assert.deepEqual([c.odPort, c.apiPort, c.webPort], [8790, 8787, 5173]);
  assert.equal(c.odDataDir, join('/home/u', '.spekin', 'od'));
  assert.equal(c.odDir, join('/repo', 'vendor', 'open-design'));
});

test('SPEKIN_OD_PORT, SPK_API_PORT, SPK_WEB_PORT and SPEKIN_DATA change them; a relative data dir is from the repo', () => {
  const c = appConfig({ SPEKIN_OD_PORT: '9180', SPK_API_PORT: '9179', SPK_WEB_PORT: '5179', SPEKIN_DATA: '/tmp/spk' }, '/home/u', '/repo');
  assert.deepEqual([c.odPort, c.apiPort, c.webPort], [9180, 9179, 5179]);
  assert.equal(c.odDataDir, join('/tmp/spk', 'od'));
  assert.equal(appConfig({ SPEKIN_DATA: 'data' }, '/home/u', '/repo').odDataDir, join('/repo', 'data', 'od'));
});

test('a port that is not a port, or one port used twice, is refused', () => {
  assert.throws(() => appConfig({ SPEKIN_OD_PORT: 'abc' }, '/h', '/r'), /SPEKIN_OD_PORT/);
  assert.throws(() => appConfig({ SPK_WEB_PORT: '70000' }, '/h', '/r'), /SPK_WEB_PORT/);
  assert.throws(() => appConfig({ SPEKIN_OD_PORT: '8787' }, '/h', '/r'), /8787/);
});

test('the daemon binds to loopback, keeps its data in the data dir and trusts the web port', () => {
  const env = daemonEnv({ PATH: '/bin', OD_BIND_HOST: '0.0.0.0', OD_DATA_DIR: '/elsewhere' }, cfg());
  assert.equal(env.OD_BIND_HOST, '127.0.0.1');
  assert.equal(env.OD_PORT, '8790');
  assert.equal(env.OD_WEB_PORT, '5173');
  assert.equal(env.OD_DATA_DIR, join('/home/u', '.spekin', 'od'));
  assert.equal(env.PATH, '/bin');
});

test('telemetry is off: no sink, relay or analytics key reaches the daemon', () => {
  const env = daemonEnv(
    { OPEN_DESIGN_TELEMETRY_RELAY_URL: 'x', OPEN_DESIGN_OBJECT_RELAY_URL: 'x', LANGFUSE_PUBLIC_KEY: 'x', LANGFUSE_SECRET_KEY: 'x', LANGFUSE_BASE_URL: 'x', POSTHOG_KEY: 'x' },
    cfg(),
  );
  assert.equal(env.OPEN_DESIGN_VELA_TELEMETRY, '0');
  assert.equal(env.OD_NEXT_TASK_OBSERVABILITY_MODE, 'off');
  assert.deepEqual(Object.keys(env).filter((k) => /RELAY_URL|^LANGFUSE_|^POSTHOG_/.test(k)), []);
});

test('a new or silent app config gets telemetry off; an explicit choice is kept', () => {
  const off = { metrics: false, content: false, artifactManifest: false };
  assert.deepEqual(withTelemetryOff(null), { telemetry: off });
  assert.deepEqual(withTelemetryOff({ agentId: 'claude' }), { agentId: 'claude', telemetry: off });
  assert.equal(withTelemetryOff({ telemetry: { metrics: true } }), null);
});

test('the server and the web app get the same ports, and the web app runs in api mode through the proxy', () => {
  const c = appConfig({ SPEKIN_OD_PORT: '9180', SPK_API_PORT: '9179', SPK_WEB_PORT: '5179' }, '/h', '/r');
  const server = serverEnv({}, c);
  assert.equal(server.SPEKIN_BIND, '127.0.0.1:9179');
  // OD-A2: the server keeps real projects under the same data root as the daemon.
  assert.equal(server.SPEKIN_DATA, join('/h', '.spekin'));
  assert.equal(serverEnv({ SPEKIN_DATA: 'data' }, appConfig({ SPEKIN_DATA: 'data' }, '/h', '/r')).SPEKIN_DATA, join('/r', 'data'));
  assert.equal(server.SPEKIN_WEB_ORIGIN, 'http://127.0.0.1:5179');
  // OD-A5: the server hands reference images to the daemon on this computer.
  assert.equal(server.SPEKIN_OD_URL, 'http://127.0.0.1:9180');
  const web = webEnv({ VITE_API_BASE: 'http://127.0.0.1:1' }, c);
  assert.equal(web.VITE_SPK_DATA, 'api');
  assert.equal(web.VITE_API_BASE, undefined);
  assert.deepEqual([web.SPK_WEB_PORT, web.SPK_API_PORT, web.SPEKIN_OD_PORT], ['5179', '9179', '9180']);
  // OD-A11: the web server is told where this install's tailnet token is, and only where.
  assert.equal(web.SPEKIN_TAILNET_TOKEN_FILE, join('/h', '.spekin', 'tailnet-token'));
  assert.equal(webEnv({ SPEKIN_TAILNET_TOKEN_FILE: '/elsewhere' }, c).SPEKIN_TAILNET_TOKEN_FILE, join('/h', '.spekin', 'tailnet-token'));
});

test('OD-B8: the server is told when this engine started, and takes no such time from the shell', () => {
  const c = cfg();
  assert.equal(serverEnv({}, c, 1_800_000_000_000).SPEKIN_OD_STARTED_AT, '1800000000000');
  for (const server of [serverEnv({ SPEKIN_OD_STARTED_AT: '5' }, c), serverEnv({}, c)]) {
    assert.equal(server.SPEKIN_OD_STARTED_AT, undefined);
  }
});

test('OD-B5: SPEKIN_ENGINE_ROUTES picks who answers the ported engine routes, and reaches the web app', () => {
  // Rust by default since every live proof passed in both modes; "daemon" is the fallback.
  assert.equal(cfg().engineRoutes, 'rust');
  for (const mode of ['daemon', 'rust']) {
    const c = appConfig({ SPEKIN_ENGINE_ROUTES: mode }, '/h', '/r');
    assert.equal(c.engineRoutes, mode);
    assert.equal(webEnv({}, c).SPEKIN_ENGINE_ROUTES, mode);
  }
  assert.equal(webEnv({ SPEKIN_ENGINE_ROUTES: '' }, cfg()).SPEKIN_ENGINE_ROUTES, 'rust');
  assert.throws(() => appConfig({ SPEKIN_ENGINE_ROUTES: 'both' }, '/h', '/r'), /SPEKIN_ENGINE_ROUTES/);
});

test('OD-B9: SPEKIN_ENGINE_RUNS picks who starts a run, daemon by default, and reaches every service', () => {
  assert.equal(cfg().engineRuns, 'daemon');
  assert.equal(daemonEnv({}, cfg()).OD_NEXT_STRATEGY_ROLLOUT, undefined);
  assert.equal(serverEnv({ SPEKIN_ENGINE_RUNS: 'rust' }, cfg()).SPEKIN_ENGINE_RUNS, 'daemon');
  const c = appConfig({ SPEKIN_ENGINE_RUNS: 'rust' }, '/h', '/r');
  assert.equal(c.engineRuns, 'rust');
  assert.equal(webEnv({}, c).SPEKIN_ENGINE_RUNS, 'rust');
  assert.equal(serverEnv({}, c).SPEKIN_ENGINE_RUNS, 'rust');
  assert.equal(serverEnv({}, c).SPEKIN_OD_ROOT, c.odDir);
  // OD-B15 (card 3g): the rollout is no longer turned off for rust; both servers keep the engine's default.
  assert.equal(daemonEnv({}, c).OD_NEXT_STRATEGY_ROLLOUT, undefined);
  assert.equal(serverEnv({}, c).OD_NEXT_STRATEGY_ROLLOUT, undefined);
  assert.equal(daemonEnv({ OD_NEXT_STRATEGY_ROLLOUT: 'off' }, c).OD_NEXT_STRATEGY_ROLLOUT, 'off');
  assert.equal(serverEnv({ OD_NEXT_STRATEGY_ROLLOUT: 'off' }, c).OD_NEXT_STRATEGY_ROLLOUT, 'off');
  assert.equal(serverEnv({ OD_NEXT_STRATEGY_ROLLOUT: 'active' }, cfg()).OD_NEXT_STRATEGY_ROLLOUT, 'active');
  // OD-B11: a rollout the shell sets is kept with rust and reaches both servers (OD-B15: Rust then takes those starts).
  assert.equal(daemonEnv({ OD_NEXT_STRATEGY_ROLLOUT: 'active' }, c).OD_NEXT_STRATEGY_ROLLOUT, 'active');
  assert.equal(serverEnv({ OD_NEXT_STRATEGY_ROLLOUT: 'active' }, c).OD_NEXT_STRATEGY_ROLLOUT, 'active');
  assert.equal(daemonEnv({ OD_NEXT_STRATEGY_ROLLOUT: '' }, c).OD_NEXT_STRATEGY_ROLLOUT, '');
  assert.equal(serverEnv({ OD_NEXT_STRATEGY_ROLLOUT: '' }, c).OD_NEXT_STRATEGY_ROLLOUT, '');
  assert.throws(() => appConfig({ SPEKIN_ENGINE_RUNS: 'both' }, '/h', '/r'), /SPEKIN_ENGINE_RUNS/);
  assert.throws(() => appConfig({ SPEKIN_ENGINE_RUNS: 'rust', SPEKIN_ENGINE_ROUTES: 'daemon' }, '/h', '/r'), /SPEKIN_ENGINE_ROUTES=rust/);
});

test('OD-B5: the server finds the cloud agent as the engine does, and never from the shell', () => {
  const shell = { VELA_BIN: '/elsewhere/vela', VELA_API_URL: 'https://example.invalid', AMR_HOME: '/h/.amr', PATH: '/bin' };
  const c = cfg();
  const server = serverEnv(shell, c);
  const daemon = daemonEnv(shell, c);
  for (const key of ['VELA_BIN', 'VELA_API_URL', 'OD_VELA_WEB_URL', 'AMR_HOME']) assert.equal(server[key], daemon[key], key);
  assert.equal(server.PATH, '/bin');
  const off = serverEnv(shell, appConfig({ SPEKIN_CLOUD: 'off' }, '/h', '/r'));
  assert.equal(off.VELA_BIN, undefined);
  assert.equal(off.VELA_API_URL, 'http://127.0.0.1:9');
});

test('the daemon is rebuilt on first run, a new submodule commit, another Node ABI or a missing build', () => {
  const now = { commit: 'abc', abi: '147' };
  assert.equal(needsBuild(null, now, true), true);
  assert.equal(needsBuild({ commit: 'abc', abi: '147' }, now, true), false);
  assert.equal(needsBuild({ commit: 'old', abi: '147' }, now, true), true);
  assert.equal(needsBuild({ commit: 'abc', abi: '137' }, now, true), true);
  assert.equal(needsBuild({ commit: 'abc', abi: '147' }, now, false), true);
});

// Card OD-C8: Spekin cloud. OpenDesign's daemon finds its cloud through VELA_BIN and VELA_API_URL;
// live mode points both at Spekin's own shim and service, never at open-design.ai.
test('the cloud is on by default: the daemon runs spekin-vela against spekin-cloud on loopback', () => {
  const c = cfg();
  assert.equal(c.cloud, true);
  assert.equal(c.cloudPort, 8791);
  assert.equal(c.cloudDataDir, join('/home/u', '.spekin', 'cloud'));
  const env = daemonEnv({ PATH: '/bin' }, c);
  assert.equal(env.VELA_BIN, join('/repo', 'target', 'debug', 'spekin-vela'));
  assert.equal(env.VELA_API_URL, 'http://127.0.0.1:8791');
  assert.equal(env.OD_VELA_WEB_URL, 'http://127.0.0.1:8791');
  // The CLI's credentials live in Spekin's data folder, never in ~/.amr.
  assert.equal(env.AMR_HOME, join('/home/u', '.spekin', 'cloud', 'amr'));
  const cloud = cloudEnv({ PATH: '/bin' }, c);
  assert.equal(cloud.SPEKIN_CLOUD_BIND, '127.0.0.1:8791');
  assert.equal(cloud.SPEKIN_CLOUD_PUBLIC_URL, 'http://127.0.0.1:8791');
  assert.equal(cloud.SPEKIN_CLOUD_DATA, join('/home/u', '.spekin', 'cloud'));
  assert.equal(cloudEnv({}, appConfig({ SPEKIN_CLOUD: 'off' }, '/h', '/r')), null);
});

test('SPEKIN_CLOUD_PORT and CARGO_TARGET_DIR move the service and the shim; the port must be free of the others', () => {
  const c = appConfig({ SPEKIN_CLOUD_PORT: '9181', CARGO_TARGET_DIR: '/tmp/tgt' }, '/h', '/r');
  assert.equal(c.cloudPort, 9181);
  assert.equal(daemonEnv({}, c).VELA_BIN, join('/tmp/tgt', 'debug', 'spekin-vela'));
  assert.equal(daemonEnv({}, c).VELA_API_URL, 'http://127.0.0.1:9181');
  assert.throws(() => appConfig({ SPEKIN_CLOUD_PORT: '8790' }, '/h', '/r'), /8790/);
  assert.throws(() => appConfig({ SPEKIN_CLOUD_PORT: 'x' }, '/h', '/r'), /SPEKIN_CLOUD_PORT/);
  // Off, the cloud port is not claimed.
  assert.doesNotThrow(() => appConfig({ SPEKIN_CLOUD: 'off', SPEKIN_CLOUD_PORT: '8790' }, '/h', '/r'));
});

test('no inherited vela or AMR setting reaches the daemon, on or off', () => {
  const inherited = {
    VELA_BIN: '/usr/local/bin/vela', VELA_API_URL: 'https://amr-api.open-design.ai', VELA_LINK_URL: 'https://amr-link.open-design.ai',
    VELA_CONTROL_KEY: 'x', VELA_RUNTIME_KEY: 'x', VELA_PROFILE: 'test', AMR_HOME: '/home/u/.amr', OD_VELA_WEB_URL: 'https://open-design.ai/cloud',
    OD_VELA_WEB_URLS: '{}', OPEN_DESIGN_AMR_PROFILE: 'test', OPEN_DESIGN_AMR_ENDPOINT_BINDING: '{}', OD_COLLAB_CLOUD_URL: 'https://x', OD_WORKSPACE_CONTEXT_SOURCE: 'cloud',
  };
  for (const c of [cfg(), appConfig({ SPEKIN_CLOUD: 'off' }, '/home/u', '/repo')]) {
    const env = daemonEnv(inherited, c);
    assert.ok(!Object.values(env).some((v) => /open-design\.ai/.test(String(v))), 'nothing points at open-design.ai');
    for (const k of ['VELA_LINK_URL', 'VELA_CONTROL_KEY', 'VELA_RUNTIME_KEY', 'VELA_PROFILE', 'OD_VELA_WEB_URLS', 'OPEN_DESIGN_AMR_PROFILE', 'OPEN_DESIGN_AMR_ENDPOINT_BINDING', 'OD_COLLAB_CLOUD_URL', 'OD_WORKSPACE_CONTEXT_SOURCE']) {
      assert.equal(env[k], undefined, k);
    }
    assert.equal(env.AMR_HOME, join('/home/u', '.spekin', 'cloud', 'amr'));
  }
});

test('SPEKIN_CLOUD=off: no VELA_BIN, so the daemon reports the cloud unavailable; a vela on PATH still cannot reach a cloud', () => {
  const env = daemonEnv({ PATH: '/bin' }, appConfig({ SPEKIN_CLOUD: 'off' }, '/home/u', '/repo'));
  assert.equal(env.VELA_BIN, undefined);
  assert.equal(env.OD_VELA_WEB_URL, undefined);
  // Port 9 (discard) on loopback: a real vela found on PATH would get nowhere instead of open-design.ai.
  assert.equal(env.VELA_API_URL, 'http://127.0.0.1:9');
});
