#!/usr/bin/env node
// The parity recorder (card OD-B0): a loopback HTTP proxy in front of OpenDesign's daemon. Every
// request and answer under /api/* is saved, redacted, as tools/parity/cases/<group>/<n>.json.
// Ports: SPEKIN_OD_PORT (the daemon, 8790), SPEKIN_RECORD_PORT (this proxy, 8791).
// Run beside `npm run app`: node tools/parity/record.mjs, then send requests to the proxy's port.
import { readFileSync, realpathSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { LOOPBACK, createEventParser, dataRoot, groupOf, isEventStream, localRedactor, parseBody, pickHeaders, port, rulesFor, saveCase } from './lib.mjs';

const MAX_BYTES = 1024 * 1024; // cases stay small: a larger body passes through and is not saved
const LOCAL_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/;
const LOCAL_ORIGIN = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/;

export function recorderConfig(env, home, root = process.cwd()) {
  const upstreamPort = port(env, 'SPEKIN_OD_PORT', 8790);
  const own = port(env, 'SPEKIN_RECORD_PORT', 8791);
  if (upstreamPort === own) throw new Error('SPEKIN_OD_PORT and SPEKIN_RECORD_PORT must differ; both are ' + own);
  return { upstreamPort, port: own, data: dataRoot(env, home, root) };
}

/** The daemon runs programs on this computer: the proxy must not serve it any wider (as vite's /od). */
const fromThisComputer = (headers) =>
  LOCAL_HOST.test(headers.host ?? '') && !Object.keys(headers).some((h) => h === 'forwarded' || h.startsWith('x-forwarded-'));

/** The request headers that can change the answer. A loopback Origin differs per run and is left out. */
function keptHeaders(headers) {
  const kept = {};
  // `x-od-preview-scope-renewal` lets a preview address be renewed (OD-B3); `range` asks for a part.
  // An `accept` that asks for a stream changes the message list's shape (OD-B7); others are left out.
  for (const name of ['accept', 'content-type', 'last-event-id', 'origin', 'range', 'x-od-preview-scope-renewal']) {
    const value = headers[name];
    if (value === undefined || (name === 'origin' && LOCAL_ORIGIN.test(value)) || (name === 'accept' && !value.includes('ndjson'))) continue;
    kept[name] = value;
  }
  return kept;
}

/** A collector that gives up, and frees what it holds, past the size limit. */
function collector(max) {
  let chunks = [];
  let size = 0;
  return {
    add(chunk) {
      size += chunk.length;
      if (size <= max) chunks.push(chunk);
      else chunks = [];
    },
    get tooLarge() {
      return size > max;
    },
    buffer: () => Buffer.concat(chunks),
  };
}

export function createRecorder({ upstreamPort, casesDir, redactor, rules = {}, log = () => {}, maxBytes = MAX_BYTES }) {
  const open = new Set(); // streams not yet saved

  const server = createServer((req, res) => {
    if (!fromThisComputer(req.headers)) {
      res.writeHead(404).end();
      return;
    }
    const mark = req.url.indexOf('?');
    const path = mark < 0 ? req.url : req.url.slice(0, mark);
    const query = mark < 0 ? '' : req.url.slice(mark + 1);
    const record = path.startsWith('/api/');
    const sent = collector(maxBytes);

    function save(status, answer, tooLarge, answered) {
      if (!record) return;
      const what = req.method + ' ' + path;
      if (tooLarge || sent.tooLarge) return log('not saved, body too large: ' + redactor.redact(what));
      const body = parseBody(sent.buffer(), req.headers['content-type']);
      const named = rulesFor(rules, groupOf(path, rules) ?? '').headers;
      const pair = redactor.redact({
        method: req.method,
        path,
        query,
        headers: keptHeaders(req.headers),
        body: body.kind === 'base64' ? null : body.value,
        ...(body.kind === 'text' ? { bodyKind: 'text' } : {}),
        status,
        ...answer,
        ...(named ? { responseHeaders: pickHeaders(answered, named) } : {}),
      });
      // Binary bytes are kept as they are: redaction cannot read them (review such cases by hand).
      if (body.kind === 'base64') Object.assign(pair, { body: body.value, bodyKind: 'base64' });
      if (answer.kind === 'base64') pair.response = answer.response;
      try {
        const file = saveCase(casesDir, pair, rules);
        log((file ? 'saved ' + redactor.redact(file) : 'already recorded') + ': ' + req.method + ' ' + pair.path + ' ' + status);
      } catch (error) {
        log('not saved, ' + redactor.redact(error.message) + ': ' + redactor.redact(what));
      }
    }

    const upstream = request(
      { host: LOOPBACK, port: upstreamPort, method: req.method, path: req.url, headers: { ...req.headers, host: LOOPBACK + ':' + upstreamPort, 'accept-encoding': 'identity' }, agent: false },
      (answer) => {
        const type = answer.headers['content-type'] ?? '';
        res.writeHead(answer.statusCode, answer.headers);
        const got = collector(maxBytes);
        const stream = isEventStream(type) ? createEventParser(type) : null;
        const events = [];
        let done = false;
        const finish = (ended) => {
          if (done) return;
          done = true;
          open.delete(finish);
          if (stream) {
            if (ended) events.push(...stream.end());
            save(answer.statusCode, { kind: 'events', events, ended }, got.tooLarge, answer.headers);
          } else if (ended) {
            const parsed = parseBody(got.buffer(), type);
            save(answer.statusCode, { kind: parsed.kind, response: parsed.value }, got.tooLarge, answer.headers);
          }
        };
        if (stream) {
          open.add(finish);
          res.flushHeaders();
        }
        answer.on('data', (chunk) => {
          got.add(chunk);
          if (stream && !got.tooLarge) events.push(...stream.push(chunk));
          if (!res.write(chunk)) {
            answer.pause();
            res.once('drain', () => answer.resume());
          }
        });
        // Saved before the client sees the end, so the case is there when the client is done.
        answer.on('end', () => {
          finish(true);
          res.end();
        });
        answer.on('error', () => {
          finish(false);
          res.destroy();
        });
        res.on('close', () => {
          finish(false);
          upstream.destroy();
        });
      },
    );
    upstream.on('error', (error) => {
      if (res.headersSent) return res.destroy();
      log('the engine did not answer on port ' + upstreamPort + ': ' + error.code);
      res.writeHead(502, { 'content-type': 'text/plain' }).end('the engine did not answer');
    });
    res.on('close', () => {
      if (!res.writableFinished) upstream.destroy();
    });
    req.on('data', (chunk) => sent.add(chunk));
    req.pipe(upstream);
  });

  let closing = null;
  return {
    server,
    listen: (own) =>
      new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(own, LOOPBACK, () => resolve(server.address().port));
      }),
    close() {
      closing ??= new Promise((resolve) => {
        for (const finish of [...open]) finish(false);
        server.close(() => resolve());
        server.closeAllConnections();
      });
      return closing;
    },
  };
}

async function main() {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const cfg = recorderConfig(process.env, homedir(), root);
  const recorder = createRecorder({
    upstreamPort: cfg.upstreamPort,
    // SPEKIN_RECORD_CASES: another folder for the cases (fixture.mjs record, card OD-B6).
    casesDir: process.env.SPEKIN_RECORD_CASES || fileURLToPath(new URL('./cases', import.meta.url)),
    redactor: localRedactor(process.env, root),
    rules: JSON.parse(readFileSync(new URL('./rules.json', import.meta.url), 'utf8')),
    log: (s) => console.log('[record] ' + s),
  });
  await recorder.listen(cfg.port);
  console.log('[record] listening on http://' + LOOPBACK + ':' + cfg.port + ', forwarding to the engine on ' + cfg.upstreamPort + '. Ctrl+C stops it.');
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => void recorder.close().then(() => process.exit(0)));
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error('[record] ' + error.message);
    process.exit(1);
  });
}
