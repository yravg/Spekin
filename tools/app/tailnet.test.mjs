// OD-A11: the tailnet token of an install, and the link `npm run app` prints. Tokens are made here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tailnetToken, readServe, tailnetLines, tailscaleStatus } from './tailnet.mjs';

const dir = () => mkdtempSync(join(tmpdir(), 'spk-tailnet-'));
const mode = (file) => statSync(file).mode & 0o777;

test('the token is 32 random bytes, kept in a file only its owner reads', () => {
  const data = join(dir(), 'not-yet');
  const first = tailnetToken(data);
  assert.equal(first.file, join(data, 'tailnet-token'));
  assert.equal(first.made, true);
  assert.match(first.token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(Buffer.from(first.token, 'base64url').length, 32);
  assert.equal(readFileSync(first.file, 'utf8'), first.token + '\n');
  assert.equal(mode(first.file), 0o600);
  assert.notEqual(tailnetToken(dir()).token, first.token);
  rmSync(data, { recursive: true });
});

test('it stays until a new one is asked for', () => {
  const data = dir();
  const first = tailnetToken(data);
  assert.deepEqual(tailnetToken(data), { ...first, made: false });
  chmodSync(first.file, 0o644);
  tailnetToken(data);
  assert.equal(mode(first.file), 0o600, 'a file others could read is closed again');
  const next = tailnetToken(data, { renew: true });
  assert.equal(next.made, true);
  assert.notEqual(next.token, first.token);
  assert.equal(readFileSync(next.file, 'utf8'), next.token + '\n');
  assert.equal(mode(next.file), 0o600);
  assert.deepEqual(readdirSync(data), ['tailnet-token'], 'no temporary file is left');
});

test('a file that holds no token is replaced', () => {
  const data = dir();
  writeFileSync(join(data, 'tailnet-token'), 'password\n', { mode: 0o644 });
  const got = tailnetToken(data);
  assert.equal(got.made, true);
  assert.match(got.token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(mode(got.file), 0o600);
});

// The shape of `tailscale serve status --json`.
const serve = (hostPort, proxy, more = {}) => ({ TCP: { [hostPort.split(':')[1]]: { HTTPS: true } }, Web: { [hostPort]: { Handlers: { '/': { Proxy: proxy } } } }, ...more });

test('finds the names that serve the web port at their root', () => {
  assert.deepEqual(readServe(serve('yard.tail1.ts.net:8447', 'http://127.0.0.1:5173'), 5173), { served: [{ url: 'https://yard.tail1.ts.net:8447', funnel: false }], raw: [] });
  assert.deepEqual(readServe(serve('yard.tail1.ts.net:443', 'http://localhost:5173/'), 5173).served, [{ url: 'https://yard.tail1.ts.net', funnel: false }]);
  const foreground = { Foreground: { abc: serve('yard.tail1.ts.net:443', 'http://127.0.0.1:5173') } };
  assert.equal(readServe(foreground, 5173).served[0].url, 'https://yard.tail1.ts.net');
});

test('another port, another folder or another machine is not this app', () => {
  for (const status of [null, {}, 'x', serve('yard.tail1.ts.net:443', 'http://127.0.0.1:5174'), serve('yard.tail1.ts.net:443', 'http://127.0.0.1:51730'), serve('yard.tail1.ts.net:443', 'http://10.0.0.2:5173'), serve('yard.tail1.ts.net:443', 'http://127.0.0.1:5173/od'), { TCP: { 80: { HTTP: true } }, Web: { 'yard.tail1.ts.net:80': { Handlers: { '/': { Proxy: 'http://127.0.0.1:5173' } } } } }, { Web: { 'yard.tail1.ts.net:443': { Handlers: { '/spekin': { Proxy: 'http://127.0.0.1:5173' } } } } }]) {
    assert.deepEqual(readServe(status, 5173).served, [], JSON.stringify(status));
  }
});

test('sees a funnel and a raw TCP forward', () => {
  const open = serve('yard.tail1.ts.net:443', 'http://127.0.0.1:5173', { AllowFunnel: { 'yard.tail1.ts.net:443': true } });
  assert.equal(readServe(open, 5173).served[0].funnel, true);
  assert.deepEqual(readServe({ TCP: { 7000: { TCPForward: '127.0.0.1:5173' } } }, 5173).raw, ['7000']);
  assert.deepEqual(readServe({ TCP: { 7000: { TCPForward: '127.0.0.1:22' } } }, 5173).raw, []);
});

test('prints the link with the token, or how to serve the app, without the token', () => {
  const token = randomBytes(32).toString('base64url');
  const lines = tailnetLines(serve('yard.tail1.ts.net:8447', 'http://127.0.0.1:5173'), 5173, token);
  assert.ok(lines.some((l) => l.includes('https://yard.tail1.ts.net:8447/?spk=' + token)));
  assert.ok(!lines.join('\n').includes('WARNING'));
  for (const status of [null, {}, serve('yard.tail1.ts.net:443', 'http://127.0.0.1:1')]) {
    const hint = tailnetLines(status, 5173, token);
    assert.equal(hint.length, 1);
    assert.match(hint[0], /tailscale serve --bg --https=8447 http:\/\/127\.0\.0\.1:5173/);
    assert.ok(!hint[0].includes(token));
  }
  const open = tailnetLines(serve('yard.tail1.ts.net:443', 'http://127.0.0.1:5173', { AllowFunnel: { 'yard.tail1.ts.net:443': true } }), 5173, token);
  assert.match(open.join('\n'), /WARNING.*Funnel/);
  const raw = tailnetLines({ TCP: { 7000: { TCPForward: '127.0.0.1:5173' } } }, 5173, token);
  assert.match(raw.join('\n'), /WARNING.*TCP.*7000/);
});

test('asks tailscale only for its status, and takes no answer for none', () => {
  const folder = dir();
  const bin = join(folder, 'tailscale');
  writeFileSync(bin, '#!/bin/sh\n[ "$*" = "serve status --json" ] || exit 9\necho \'{"Web":{}}\'\n', { mode: 0o755 });
  assert.deepEqual(tailscaleStatus({ SPEKIN_TAILSCALE: bin }), { Web: {} });
  writeFileSync(bin, '#!/bin/sh\necho not json\n', { mode: 0o755 });
  assert.equal(tailscaleStatus({ SPEKIN_TAILSCALE: bin }), null);
  assert.equal(tailscaleStatus({ SPEKIN_TAILSCALE: join(folder, 'missing') }), null);
});
