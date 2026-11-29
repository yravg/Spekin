#!/usr/bin/env node
// The request script of the `previews` group (card OD-B4): the engine's preview addresses and the
// bridge scripts it adds to a page, driven through the parity recorder in order. The pages are made
// up (fictional Meranti Yard). Record in the fixture, on a fresh data folder:
//   SPEKIN_OD_PORT=9186 SPEKIN_RECORD_PORT=9187 node tools/parity/scenarios/previews.mjs
import { readFileSync } from 'node:fs';
import { request } from 'node:http';
import { LOOPBACK, port } from '../lib.mjs';

const recorder = port(process.env, 'SPEKIN_RECORD_PORT', 8791);
const engine = port(process.env, 'SPEKIN_OD_PORT', 8790);
const rules = JSON.parse(readFileSync(new URL('../rules.json', import.meta.url), 'utf8'));

function send(target, method, path, { body = null, headers = {} } = {}) {
  const sent = body ? { 'content-length': body.length, ...headers } : headers;
  return new Promise((resolve, reject) => {
    const req = request({ host: LOOPBACK, port: target, method, path, headers: sent, agent: false }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString();
        let value = text;
        try {
          value = JSON.parse(text);
        } catch {
          // not JSON
        }
        resolve({ status: res.statusCode, body: value });
      });
    });
    req.on('error', reject);
    req.end(body ?? undefined);
  });
}

async function call(method, path, status = 200, options) {
  const answer = await send(recorder, method, path, options);
  console.log(answer.status + ' ' + method + ' ' + path);
  if (answer.status !== status) throw new Error(method + ' ' + path + ' answered ' + answer.status + ', the script expects ' + status + ': ' + JSON.stringify(answer.body).slice(0, 400));
  return answer.body;
}
const json = (value, headers = {}) => ({ body: Buffer.from(JSON.stringify(value)), headers: { 'content-type': 'application/json', ...headers } });

const P = '/api/projects/meranti-preview';
const B = '/api/projects/meranti-preview-berth';
const write = (name, content, base = P) => call('POST', base + '/files', 200, json({ name, content }));
const raw = (path, query = '', status = 200, options, method = 'GET') => call(method, P + '/raw/' + path + (query ? '?' + query : ''), status, options);

const doc = (title, body, head = '') => '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>' + title + '</title>' + head + '</head><body>' + body + '</body></html>';
const VIDEO = '<meta name="od-motion-output" content="video">';
const PAGES = {
  'index.html': doc('~$Gate: #1 / yard &amp; berth &eacute;', '<h1 data-od-id="head">Gate log</h1><script>var t = "</body></head>";</script><img src="yard.svg" alt="">', '<link rel="stylesheet" href="site.css">'),
  'screens/berth-board.html': '<!-- a fragment --><h1>Berth board</h1><p>Berth 2 is free.</p>',
  'screens/head-only.html': '<html><head></head><p>no body tag</p></html>',
  'broken.html': '<head><title>Broken</title></head><body><!-- never closed </body>',
  'moves.html': doc('Moves', '<script>if (!location.hash) location.replace("#berths");</script>'),
  'motion.html': doc('Motion', '<div data-composition-id="yard" data-width="640" data-height="360"></div>', VIDEO),
  'drawing.html': doc('Drawing', '<svg><foreignObject><div><base href="https://example.invalid/art/"></div></foreignObject></svg>'),
  'plan.html': doc('Plan', '<svg viewBox="0 0 4 4"><title>plan: a</title><base href="x"></base></svg>'),
  'based.html': doc('Based', '<p>own base</p>', '<base href="https://example.invalid/">'),
  'app/index.html': '<!doctype html><html><head></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>',
};

async function main() {
  for (const step of rules.groups.previews.setup) {
    const made = await send(engine, step.method, step.path, json(step.body));
    if (made.status !== 200) throw new Error('record on a new data folder: ' + step.path + ' answered ' + made.status + ': ' + JSON.stringify(made.body));
  }
  for (const [name, content] of Object.entries(PAGES)) await write(name, content);
  await write('site.css', 'h1 { font-weight: 600 }');
  await write('yard.svg', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>');
  await write('index.html', PAGES['index.html'], B);

  // Without a bridge a page is read as it is stored.
  await raw('index.html');
  await raw('index.html', 'v=3');
  await raw('site.css', 'odPreviewBridge=selection');

  // Each bridge by itself, then the sets Spekin and OpenDesign's screens ask for.
  const first = await raw('index.html', 'odPreviewBridge=selection');
  for (const bridge of ['scroll', 'snapshot', 'observability', 'buildfocus', 'sandbox', 'focus', 'redirect']) await raw('index.html', 'odPreviewBridge=' + bridge);
  await raw('index.html', 'odPreviewBridge=scroll&odPreviewBridge=selection&odPreviewBridge=snapshot&odPreviewBridge=observability');
  await raw('index.html', 'v=3&odPreviewBridge=sandbox&odPreviewBridge=focus&odPreviewBridge=redirect&odPreviewBridge=selection');
  await raw('index.html', 'odPreviewBridge=comment%2Cimage+errors');
  await raw('index.html', 'odPreviewBridge=nothing');
  await raw('index.html', 'odPreviewBridge=');
  await raw('index.html', 'odMotionPreview=1');
  await raw('index.html', 'odMotionPreview=0');
  await raw('index.html', 'odMotionPreview=1&odPreviewBridge=selection');
  await raw('index.html', 'odPreviewBridge=selection', 200, undefined, 'HEAD');

  // Pages that are not whole, and ones that bring a base.
  for (const name of ['screens/berth-board.html', 'screens/head-only.html', 'broken.html', 'drawing.html', 'plan.html', 'based.html']) await raw(name, 'odPreviewBridge=selection');
  await raw('screens/berth-board.html', 'odPreviewBridge=scroll&odPreviewBridge=sandbox');

  // A page that moves itself gets the stricter guard; a motion page its player.
  await raw('moves.html', 'odPreviewBridge=redirect');
  await raw('motion.html');
  await raw('motion.html', 'odMotionPreview=1');
  await raw('motion.html', 'odPreviewBridge=buildfocus');
  await raw('motion.html', 'odPreviewBridge=selection');

  // The bridged page's scope reads this project's files, and can be renewed.
  const scope = /\/preview\/([0-9a-f-]{36})\//.exec(first)[1];
  const under = (path, base = P) => base + '/preview/' + scope + '/' + path;
  await call('GET', under('site.css'));
  await call('GET', under('yard.svg'), 200, { headers: { origin: 'null' } });
  await call('GET', under('index.html'), 200, { headers: { origin: 'null' } });
  await call('GET', under('missing.css'), 404);
  await call('GET', under('index.html', B), 404);
  await call('POST', under('renew'), 200, { headers: { 'x-od-preview-scope-renewal': '1' } });
  await call('POST', under('renew'), 403);
  await raw('index.html', 'odPreviewBridge=selection');

  // Preview addresses, which get a scope of their own.
  const address = await call('GET', P + '/preview-url?file=screens%2Fberth-board.html');
  await call('GET', address.url);
  await call('GET', P + '/preview-url');
  await call('GET', P + '/preview-url?file=gone.html', 404);

  // A Vite entry page: as stored until it is built, then its built copy.
  await raw('app/index.html', 'odPreviewBridge=selection');
  await write('app/dist/index.html', '<!doctype html><html><head><script type="module" crossorigin src="/assets/main.js"></script><link rel="stylesheet" href="/assets/main.css"></head><body><div id="root"></div></body></html>');
  await raw('app/index.html');
  await raw('app/index.html', 'odPreviewBridge=selection');
  const app = await call('GET', P + '/preview-url?file=app%2Findex.html');
  await call('GET', app.url);

  // Refusals.
  await raw('missing.html', 'odPreviewBridge=selection', 404);
  await raw('..%2Foutside.html', 'odPreviewBridge=selection', 400);
  await raw('.file-versions%2Fx.html', 'odPreviewBridge=selection', 404);
  await call('GET', '/api/projects/meranti-preview-gone/raw/index.html?odPreviewBridge=selection', 404);
  await raw('index.html', 'odPreviewBridge=selection', 403, { headers: { origin: 'https://example.invalid' } });
  await call('GET', under('index.html'), 403, { headers: { origin: 'https://example.invalid' } });
}

main().catch((error) => {
  console.error('[previews] ' + error.message);
  process.exit(1);
});
