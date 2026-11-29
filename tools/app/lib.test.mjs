// Tests for the live-mode launcher's pure parts (card OD-A1).
// Run with: node --test tools/app/lib.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { appConfig, daemonEnv, needsBuild, serverEnv, webEnv, withTelemetryOff } from './lib.mjs';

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
  const web = webEnv({ VITE_API_BASE: 'http://127.0.0.1:1' }, c);
  assert.equal(web.VITE_SPK_DATA, 'api');
  assert.equal(web.VITE_API_BASE, undefined);
  assert.deepEqual([web.SPK_WEB_PORT, web.SPK_API_PORT, web.SPEKIN_OD_PORT], ['5179', '9179', '9180']);
});

test('the daemon is rebuilt on first run, a new submodule commit, another Node ABI or a missing build', () => {
  const now = { commit: 'abc', abi: '147' };
  assert.equal(needsBuild(null, now, true), true);
  assert.equal(needsBuild({ commit: 'abc', abi: '147' }, now, true), false);
  assert.equal(needsBuild({ commit: 'old', abi: '147' }, now, true), true);
  assert.equal(needsBuild({ commit: 'abc', abi: '137' }, now, true), true);
  assert.equal(needsBuild({ commit: 'abc', abi: '147' }, now, false), true);
});
