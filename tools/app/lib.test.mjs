// Tests for the live-mode launcher's pure parts.
// Run with: node --test tools/app/lib.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { appConfig, serverEnv, webEnv } from './lib.mjs';

const cfg = () => appConfig({}, '/home/u', '/repo');

test('defaults: loopback ports 8787 and 5173 and data under ~/.spekin', () => {
  const c = cfg();
  assert.deepEqual([c.apiPort, c.webPort], [8787, 5173]);
  assert.equal(c.dataRoot, join('/home/u', '.spekin'));
});

test('SPK_API_PORT, SPK_WEB_PORT and SPEKIN_DATA change them; a relative data dir is from the repo', () => {
  const c = appConfig({ SPK_API_PORT: '9179', SPK_WEB_PORT: '5179', SPEKIN_DATA: '/tmp/spk' }, '/home/u', '/repo');
  assert.deepEqual([c.apiPort, c.webPort], [9179, 5179]);
  assert.equal(c.dataRoot, join('/tmp/spk'));
  assert.equal(appConfig({ SPEKIN_DATA: 'data' }, '/home/u', '/repo').dataRoot, join('/repo', 'data'));
});

test('a port that is not a port, or one port used twice, is refused', () => {
  assert.throws(() => appConfig({ SPK_API_PORT: 'abc' }, '/h', '/r'), /SPK_API_PORT/);
  assert.throws(() => appConfig({ SPK_WEB_PORT: '70000' }, '/h', '/r'), /SPK_WEB_PORT/);
  assert.throws(() => appConfig({ SPK_WEB_PORT: '8787' }, '/h', '/r'), /8787/);
});

test('the server and the web app get the same ports, and the web app runs in api mode through the proxy', () => {
  const c = appConfig({ SPK_API_PORT: '9179', SPK_WEB_PORT: '5179' }, '/h', '/r');
  const server = serverEnv({}, c);
  assert.equal(server.SPEKIN_BIND, '127.0.0.1:9179');
  assert.equal(server.SPEKIN_DATA, join('/h', '.spekin'));
  assert.equal(server.SPEKIN_WEB_ORIGIN, 'http://127.0.0.1:5179');
  const web = webEnv({}, c);
  assert.equal(web.VITE_SPK_DATA, 'api');
  assert.deepEqual([web.SPK_WEB_PORT, web.SPK_API_PORT], ['5179', '9179']);
  assert.equal(web.SPEKIN_TAILNET_TOKEN_FILE, join('/h', '.spekin', 'tailnet-token'));
  assert.equal(web.SPEKIN_PEOPLE_FILE, join('/h', '.spekin', 'people.json'));
});

test('the Rust server starts runs itself: there is no other engine (ADR 0010)', () => {
  const c = appConfig({}, '/h', '/r');
  assert.equal(serverEnv({}, c).SPEKIN_ENGINE_RUNS, 'rust');
  assert.equal(serverEnv({ SPEKIN_ENGINE_RUNS: 'daemon' }, c).SPEKIN_ENGINE_RUNS, 'rust');
  // The engine's paths are this server's own /od/api/* (reference uploads, the run prompt).
  assert.equal(serverEnv({}, c).SPEKIN_OD_URL, 'http://127.0.0.1:' + c.apiPort + '/od');
  // The prompt assets are the repo's own copy, unless the caller names another folder.
  assert.equal(serverEnv({}, c).SPEKIN_OD_ROOT, join(c.repoRoot, 'engine-assets', 'opendesign'));
  assert.equal(serverEnv({ SPEKIN_OD_ROOT: '/x' }, c).SPEKIN_OD_ROOT, '/x');
});

test('the helpers keep everything they were handed, including PATH, so the children find their tools', () => {
  const c = appConfig({}, '/h', '/r');
  const shell = { PATH: '/bin', HOME: '/home/u' };
  const server = serverEnv(shell, c);
  assert.equal(server.PATH, '/bin');
  assert.equal(server.HOME, '/home/u');
  const web = webEnv(shell, c);
  assert.equal(web.PATH, '/bin');
  assert.equal(web.HOME, '/home/u');
});
