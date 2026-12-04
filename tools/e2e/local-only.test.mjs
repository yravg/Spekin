// OD-A12: the browser checks refuse every request that would leave this computer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { guardLocal, isLocal } from './local-only.mjs';

test('only this computer counts as local', () => {
  for (const url of ['http://127.0.0.1:5291/', 'http://localhost:8790/od/x', 'http://[::1]:5173/', 'ws://127.0.0.1:5291/', 'data:font/woff2;base64,AA', 'blob:http://127.0.0.1/1', 'about:blank']) assert.equal(isLocal(url), true, url);
  for (const url of ['https://fonts.googleapis.com/css2', 'https://fonts.gstatic.com/s/a.woff2', 'http://127.0.0.1.example.com/', 'http://127.0.0.1@example.com/', 'http://192.168.1.5/', 'wss://example.com/socket']) assert.equal(isLocal(url), false, url);
});

// A browser context stand-in: just the two calls the guard makes.
const fakeContext = () => {
  const on = {};
  return { routes: [], on: (name, fn) => { on[name] = fn; }, emit: (name, value) => on[name]?.(value), async route(match, handle) { this.routes.push({ match, handle }); } };
};

test('a request leaving this computer is stopped and listed', async () => {
  const context = fakeContext();
  const outside = await guardLocal(context);
  const [{ match, handle }] = context.routes;
  assert.equal(match(new URL('http://127.0.0.1:5291/src/main.tsx')), false);
  assert.equal(match(new URL('https://fonts.googleapis.com/css2')), true);
  let aborted = false;
  await handle({ request: () => ({ url: () => 'https://fonts.googleapis.com/css2' }), abort: async () => { aborted = true; } });
  assert.equal(aborted, true);
  assert.deepEqual(outside, ['https://fonts.googleapis.com/css2']);
});

test("a check run over the tailnet names the app's own host, and only that one is let through (OD-A13)", async () => {
  const also = ['yard.tail1234.ts.net'];
  assert.equal(isLocal('https://yard.tail1234.ts.net:8447/p/x', also), true);
  assert.equal(isLocal('wss://yard.tail1234.ts.net:8447/', also), true);
  assert.equal(isLocal('https://other.tail1234.ts.net:8447/', also), false);
  assert.equal(isLocal('https://yard.tail1234.ts.net.example.com/', also), false);
  assert.equal(isLocal('https://yard.tail1234.ts.net:8447/'), false);
  const context = fakeContext();
  const outside = await guardLocal(context, [], { also });
  const [{ match }] = context.routes;
  assert.equal(match(new URL('https://yard.tail1234.ts.net:8447/')), false);
  assert.equal(match(new URL('https://repo-assets.open-design.ai/a.jpg')), true);
  const handlers = {};
  context.emit('page', { on: (name, fn) => { handlers[name] = fn; } });
  handlers.websocket({ url: () => 'wss://yard.tail1234.ts.net:8447/' });
  assert.deepEqual(outside, []);
});

test('a socket to another computer is listed; the dev server socket is not', async () => {
  const context = fakeContext();
  const outside = await guardLocal(context);
  const handlers = {};
  context.emit('page', { on: (name, fn) => { handlers[name] = fn; } });
  handlers.websocket({ url: () => 'ws://127.0.0.1:5291/' });
  handlers.websocket({ url: () => 'wss://example.com/s' });
  assert.deepEqual(outside, ['wss://example.com/s']);
});
