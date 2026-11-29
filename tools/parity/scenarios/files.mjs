#!/usr/bin/env node
// The request script of the `files` group (card OD-B3). It drives the engine through the parity
// recorder, in order, so the cases are a replayable story on the two projects of rules.json
// ("setup", made here straight on the engine, and by the gate before it replays). The bodies are the
// ones Spekin's client sends (apps/web/src/data/od-run.ts and the reference upload of
// crates/spekin-server), with fictional Meranti Yard data. Record in the fixture, on a fresh folder
// (docs/handoff/real-app.md, "How the parity gate works"):
//   SPEKIN_OD_PORT=9186 SPEKIN_RECORD_PORT=9187 node tools/parity/scenarios/files.mjs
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

// The engine orders its list by the time of the last change: keep two changes out of one millisecond.
const pause = () => new Promise((resolve) => setTimeout(resolve, 25));
async function call(method, path, status = 200, options) {
  await pause();
  const answer = await send(recorder, method, path, options);
  console.log(answer.status + ' ' + method + ' ' + path);
  if (answer.status !== status) throw new Error(method + ' ' + path + ' answered ' + answer.status + ', the script expects ' + status + ': ' + JSON.stringify(answer.body));
  return answer.body;
}

const json = (value, headers = {}) => ({ body: Buffer.from(JSON.stringify(value)), headers: { 'content-type': 'application/json', ...headers } });

/** A multipart form: [name, value] for a field, [name, bytes, filename] for a file. */
function form(parts) {
  const boundary = 'spekin-parity-form';
  const chunks = [];
  for (const [name, value, filename] of parts) {
    const file = filename === undefined ? '' : '; filename="' + filename + '"\r\nContent-Type: application/octet-stream';
    chunks.push(Buffer.from('--' + boundary + '\r\nContent-Disposition: form-data; name="' + name + '"' + file + '\r\n\r\n'), Buffer.from(value), Buffer.from('\r\n'));
  }
  chunks.push(Buffer.from('--' + boundary + '--\r\n'));
  return { body: Buffer.concat(chunks), headers: { 'content-type': 'multipart/form-data; boundary=' + boundary } };
}

const P = '/api/projects/meranti-files';
const N = '/api/projects/meranti-notes';
const write = (body, status, base = P) => call('POST', base + '/files', status, json(body));
const versions = (name, query = '?bootstrap=0', status) => call('GET', P + '/files/' + name + '/versions' + query, status);

const page = (heading) => '<!doctype html><html><head><title>Gate log</title></head><body><h1>' + heading + '</h1></body></html>';
// A 1x1 PNG, made up: 68 bytes.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

async function main() {
  for (const step of rules.groups.files.setup) {
    const made = await send(engine, step.method, step.path, json(step.body));
    if (made.status !== 200) throw new Error('record on a new data folder: ' + step.path + ' answered ' + made.status + ': ' + JSON.stringify(made.body));
  }

  // An empty project, and projects that are not there.
  await call('GET', P + '/files');
  await call('GET', P + '/folders');
  await call('GET', '/api/projects/meranti-gone/files', 404);
  await call('GET', '/api/projects/meranti-gone/raw/index.html', 404);
  await call('GET', '/api/projects/meranti-gone/folders', 404);
  await call('GET', '/api/projects/meranti-gone/preview-url?file=index.html', 404);
  await call('GET', '/api/projects/meranti-gone/files/index.html/versions', 404);

  // The writes of Spekin's client: {name, content}; planning files, DESIGN.md, frames.
  await write({ name: 'planning/idea.md', content: '# Idea\n' });
  // No page yet. (Only once the folder is there: before that, the answer depends on whether the
  // data folder is reached through a link, as /tmp is on macOS.)
  await call('GET', P + '/preview-url', 404);
  await call('GET', P + '/raw/index.html', 404);
  await call('GET', P + '/files/index.html', 404);
  await call('GET', P + '/files/index.html/versions', 404);
  await write({ name: 'index.html', content: page('Gate log') });
  await write({ name: 'index.html', content: page('Gate log') });
  await write({ name: 'index.html', content: page('Gate log, night shift') });
  await write({ name: 'planning/spec.md', content: '# Spec\n\nThe yard logs every truck at the gate.\n' });
  await write({ name: 'DESIGN.md', content: '# Design\n\nTeal on paper.\n' });
  await write({ name: 'styles/site.css', content: 'h1 { color: teal; }\n' });
  await write({ name: 'data/trucks.json', content: '{"trucks": 3}\n' });
  await write({ name: 'references/Gate photo (1).png', content: PNG, encoding: 'base64' });
  await write({ name: 'pitch-deck.html', content: page('Pitch') });
  await write({ name: 'icons\\gate.svg', content: '<svg xmlns="http://www.w3.org/2000/svg"/>' });
  // Versions asked for with a write.
  await write({ name: 'screens/berth.html', content: page('Berth'), source: 'ai' });
  await write({ name: 'screens/berth.html', content: page('Berth board'), versionSource: 'ai', versionPrompt: 'Add the board', versionLabel: 'With the board' });
  await write({ name: 'screens/berth.html', content: page('Berth board 2'), source: 'restore' });
  await write({ name: 'index.html', content: page('Notes'), source: 'ai' }, 200, N);
  await write({ name: 'index.html', content: page('Notes') }, 200, N);
  // Refused writes.
  await write({ name: 'index.html', content: 'x', source: 'robot' }, 400);
  await write({ name: 'index.html', content: 'x', versionSource: 7 }, 400);
  await write({ content: 'x' }, 400);
  await write({ name: 'a.txt' }, 400);
  await write({ name: 'index.html', content: 'x', overwrite: false }, 409);
  await write({ name: '../outside.txt', content: 'x' }, 500);
  await write({ name: '/etc/outside.txt', content: 'x' }, 500);
  await write({ name: '.file-versions/x.html', content: 'x' }, 404);
  await write({ name: '.live-artifacts/x', content: 'x' }, 500);
  await call('POST', P + '/files', 400, { body: Buffer.from('name=a'), headers: { 'content-type': 'text/plain' } });
  // A form with one file, as OpenDesign's screens send it.
  await call('POST', P + '/files', 200, form([['name', 'notes/from-form.md'], ['file', '# Form\n', 'ignored.md']]));
  await call('POST', P + '/files', 200, form([['file', '<p>form page</p>', 'Form page.html'], ['versionPrompt', 'From the form']]));
  await call('POST', P + '/files', 400, form([['upload', 'x', 'a.txt']]));

  // The list, and what changed after a time.
  await call('GET', P + '/files');
  await call('GET', P + '/files?since=99999999999999');
  await call('GET', P + '/files?since=nothing');
  await call('GET', P + '/folders');

  // Reads.
  await call('GET', P + '/raw/index.html');
  await call('GET', P + '/raw/planning/spec.md');
  await call('GET', P + '/raw/styles/site.css');
  await call('GET', P + '/raw/data/trucks.json');
  await call('GET', P + '/raw/references/Gate-photo-_1_.png');
  await call('GET', P + '/raw/references%2FGate-photo-_1_.png');
  await call('GET', P + '/files/DESIGN.md');
  await call('GET', P + '/files/screens/berth.html');
  await call('GET', P + '/files/references/Gate-photo-_1_.png');
  await call('GET', P + '/raw/missing.html', 404);
  await call('GET', P + '/raw/screens', 400);
  await call('GET', P + '/files/screens', 400);
  await call('GET', P + '/raw/..%2Foutside.txt', 400);
  await call('GET', P + '/raw/%2Fetc%2Fhosts', 400);
  await call('GET', P + '/files/..%2Foutside.txt', 400);
  await call('GET', P + '/raw/.file-versions/x', 404);
  await call('GET', P + '/files/.file-versions/x', 404);
  await call('GET', P + '/raw/index.html', 403, { headers: { origin: 'https://example.invalid' } });
  await call('GET', P + '/files', 403, { headers: { origin: 'https://example.invalid' } });

  // Search.
  await call('GET', P + '/search?q=gate');
  await call('GET', P + '/search?q=gate&pattern=*.md&max=1');
  await call('GET', P + '/search?q=nothing-here');
  await call('GET', P + '/search', 400);

  // Versions.
  const kept = await versions('index.html');
  await versions('screens/berth.html', '');
  await versions('styles/site.css', '', 400);
  await versions('missing.html', '', 404);
  const first = kept.versions[0].id;
  await call('GET', P + '/files/index.html/versions/' + first);
  await call('GET', P + '/files/index.html/versions/not-a-version', 404);
  await call('GET', P + '/files/index.html/versions/bad.id', 400);
  await call('POST', P + '/files/index.html/versions', 200, json({ source: 'ai' }));
  await call('POST', P + '/files/index.html/versions', 200, json({ source: 'ai', prompt: 'Night shift', label: 'Night' }));
  await call('POST', P + '/files/index.html/versions', 200, json({}));
  await call('POST', N + '/files/index.html/versions', 200, json({ source: 'ai' }));
  await call('POST', P + '/files/index.html/versions', 400, json({ source: 'robot' }));
  await call('POST', P + '/files/styles/site.css/versions', 400, json({}));
  await call('POST', P + '/files/missing.html/versions', 404, json({}));
  await call('POST', P + '/files/index.html/versions/' + first + '/restore', 200, json({}));
  await call('GET', P + '/raw/index.html');
  await call('POST', P + '/files/index.html/versions/' + first + '/restore', 200, json({ prompt: 'Back to day' }));
  await call('POST', P + '/files/index.html/versions/not-a-version/restore', 404, json({}));
  await versions('index.html');
  // A hand edit that names the version it started from.
  const now = await versions('screens/berth.html');
  await write({ name: 'screens/berth.html', content: page('Berth, by hand'), parentVersionId: now.versions.at(-1).id });
  await write({ name: 'screens/berth.html', content: page('Berth, again'), parentVersionId: now.versions[0].id });

  // Rename.
  await call('POST', P + '/files/rename', 200, json({ from: 'screens/berth.html', to: 'screens/Berth board.html' }));
  await versions('screens/Berth-board.html');
  await versions('screens/berth.html', '?bootstrap=0', 404);
  await call('POST', P + '/files/rename', 200, json({ from: 'data/trucks.json', to: 'data/trucks.json' }));
  await call('POST', P + '/files/rename', 409, json({ from: 'DESIGN.md', to: 'index.html' }));
  await call('POST', P + '/files/rename', 404, json({ from: 'missing.md', to: 'x.md' }));
  await call('POST', '/api/projects/meranti-gone/files/rename', 404, json({ from: 'a.md', to: 'b.md' }));
  await call('POST', P + '/files/rename', 400, json({ from: 'a.md' }));
  await call('POST', P + '/files/rename', 400, json({ from: '../a.md', to: 'b.md' }));
  await call('POST', P + '/files/rename', 400, json({ from: 'DESIGN.md', to: '../b.md' }));
  await call('POST', P + '/files/rename', 400, json({ from: 'screens', to: 'pages' }));
  // A page with no history gets its first version when asked.
  await write({ name: 'plain.txt', content: '<p>plain</p>' });
  await call('POST', P + '/files/rename', 200, json({ from: 'plain.txt', to: 'plain.html' }));
  await versions('plain.html');
  await versions('plain.html', '');

  // Folders.
  await call('POST', P + '/folders', 200, json({ name: 'exports/October pack' }));
  await call('GET', P + '/folders');
  await call('POST', P + '/folders', 400, json({}));
  await call('POST', P + '/folders', 400, json({ name: '../out' }));
  await call('POST', '/api/projects/meranti-gone/folders', 404, json({ name: 'a' }));
  await call('DELETE', P + '/folders', 200, json({ path: 'exports/October-pack' }));
  await call('DELETE', P + '/folders', 400, json({ path: 'exports/October-pack' }));
  await call('DELETE', P + '/folders', 400, json({ path: 'DESIGN.md' }));
  await call('DELETE', P + '/folders', 400, json({}));
  await call('DELETE', P + '/folders', 400, json({ path: '..' }));
  await call('GET', P + '/folders');

  // Uploads: the reference upload of Spekin's server (dir before the file), and OpenDesign's.
  await call('POST', P + '/upload', 200, form([['dir', 'references'], ['files', Buffer.from(PNG, 'base64'), 'yard.png']]));
  await call('POST', P + '/upload', 200, form([['dir', 'references'], ['files', 'one', 'yard.png'], ['files', 'two', 'yard.png'], ['files', page('Sent'), 'sent page.html']]));
  await call('POST', P + '/upload', 200, form([['files', 'top', 'top level.txt']]));
  await call('POST', P + '/upload', 200, form([['note', 'no files']]));
  await call('POST', P + '/upload', 400, form([['file', 'x', 'a.txt']]));
  await call('POST', P + '/upload', 500, form([['dir', '..'], ['files', 'x', 'a.txt']]));
  await call('GET', P + '/raw/references/yard-1.png');
  await versions('references/sent-page.html');
  // The engine saves the files of one upload side by side, so which of them changed last varies:
  // they go before the list is read again.
  for (const name of ['yard-1.png', 'yard-2.png', 'sent-page.html']) await call('DELETE', P + '/raw/references/' + name);

  // Delete: a page keeps its history until the name is used again.
  await call('DELETE', P + '/raw/index.html');
  await versions('index.html', '');
  await call('DELETE', P + '/raw/index.html', 404);
  await write({ name: 'index.html', content: page('A new start') });
  await versions('index.html');
  await call('DELETE', P + '/files/DESIGN.md');
  await call('DELETE', P + '/files/DESIGN.md', 404);
  await call('DELETE', P + '/raw/planning/spec.md');
  await call('DELETE', P + '/raw/planning', 400);
  await call('DELETE', P + '/raw/..%2Foutside.txt', 400);
  await call('DELETE', P + '/raw/.file-versions/x', 404);
  await call('DELETE', '/api/projects/meranti-gone/raw/a.txt', 404);

  // Preview addresses, which Spekin puts in sandboxed frames.
  const address = await call('GET', P + '/preview-url?file=index.html');
  await call('GET', P + '/preview-url');
  await call('GET', P + '/preview-url?file=screens%2FBerth-board.html');
  await call('GET', P + '/preview-url?file=missing.html', 404);
  await call('GET', P + '/preview-url?file=..%2Foutside.txt', 400);
  const scope = address.url.split('/')[5];
  await call('GET', address.url);
  await call('GET', P + '/preview/' + scope + '/styles/site.css');
  await call('GET', P + '/preview/' + scope + '/references/yard.png', 200, { headers: { origin: 'null' } });
  await call('GET', P + '/preview/' + scope + '/missing.css', 404);
  await call('GET', P + '/preview/' + scope + '/..%2Foutside.txt', 400);
  await call('GET', N + '/preview/' + scope + '/index.html', 404);
  await call('GET', P + '/preview/short/index.html', 400);
  await call('GET', P + '/preview/00000000-0000-4000-8000-000000000000/index.html', 404);
  await call('POST', P + '/preview/' + scope + '/renew', 200, { headers: { 'x-od-preview-scope-renewal': '1' } });
  await call('POST', P + '/preview/' + scope + '/renew', 403);
  await call('POST', P + '/preview/short/renew', 400, { headers: { 'x-od-preview-scope-renewal': '1' } });
  await call('POST', P + '/preview/00000000-0000-4000-8000-000000000000/renew', 404, { headers: { 'x-od-preview-scope-renewal': '1' } });

  // Last, the list after all of it.
  await call('GET', P + '/files');
}

main().catch((error) => {
  console.error('[files] ' + error.message);
  process.exit(1);
});
