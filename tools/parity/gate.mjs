#!/usr/bin/env node
// `npm run gate:od` (card OD-B0, ADR 0009): replays every recorded case against the Rust server and
// compares status and body by the rules in rules.json. Exit 1 when a group listed in ported.json is
// below 100%; other groups are report-only. Exit 2 when the gate cannot run.
// Start the server first (npm run server). SPK_API_PORT (8787) picks its port.
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { fileURLToPath } from 'node:url';
import { LOOPBACK, compareCase, createEventParser, gateExitCode, groupStatus, isEventStream, loadCases, localRedactor, parseBody, port, readPorted, reportMarkdown, rulesFor } from './lib.mjs';

const MAX_BYTES = 5 * 1024 * 1024;
const TIMEOUT_MS = 15_000;

/** Send one recorded request and read the answer in the case's own shape. */
function replay(recorded, { port: target, redactor, timeoutMs }) {
  const query = recorded.query ? '?' + redactor.expandQuery(recorded.query) : '';
  const headers = redactor.expand(recorded.headers ?? {});
  let body = null;
  if (recorded.body !== null && recorded.body !== undefined) {
    if (recorded.bodyKind === 'base64') body = Buffer.from(recorded.body, 'base64');
    else if (recorded.bodyKind === 'text') body = Buffer.from(redactor.expand(recorded.body));
    else body = Buffer.from(JSON.stringify(redactor.expand(recorded.body)));
    headers['content-length'] = body.length;
  }
  return new Promise((resolve, reject) => {
    let settle = (partial) => done({ status: 0, kind: 'empty', response: null, error: partial });
    let finished = false;
    const done = (result) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      req.destroy();
      resolve(result);
    };
    const timer = setTimeout(() => settle('no answer in ' + timeoutMs / 1000 + ' s'), timeoutMs);
    const req = request({ host: LOOPBACK, port: target, method: recorded.method, path: recorded.path + query, headers, agent: false }, (res) => {
      const type = res.headers['content-type'] ?? '';
      const stream = isEventStream(type) ? createEventParser(type) : null;
      const chunks = [];
      const events = [];
      let size = 0;
      const answer = (ended) => {
        const wanted = recorded.ended === false ? recorded.events.length : events.length;
        done({ status: res.statusCode, kind: 'events', events: redactor.redact(events.slice(0, wanted)), ended });
      };
      if (stream) settle = () => answer(false);
      res.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_BYTES) return settle('answer over ' + MAX_BYTES + ' bytes');
        if (!stream) return chunks.push(chunk);
        events.push(...stream.push(chunk));
        // The recording stopped here, so the comparison does too.
        if (recorded.ended === false && events.length >= recorded.events.length) answer(false);
      });
      res.on('end', () => {
        if (stream) {
          events.push(...stream.end());
          return answer(true);
        }
        const parsed = parseBody(Buffer.concat(chunks), type);
        done({ status: res.statusCode, kind: parsed.kind, response: parsed.kind === 'base64' ? parsed.value : redactor.redact(parsed.value) });
      });
      res.on('error', (error) => settle(error.message));
    });
    req.on('error', (error) => {
      if (finished) return;
      if (error.code === 'ECONNREFUSED') {
        finished = true;
        clearTimeout(timer);
        return reject(new Error('the Rust server is not answering on ' + LOOPBACK + ':' + target + ' (start it with npm run server, or set SPK_API_PORT)'));
      }
      settle(error.message);
    });
    req.end(body ?? undefined);
  });
}

export async function runGate({ casesDir, port: target, rules, ported, redactor, timeoutMs = TIMEOUT_MS }) {
  const groups = {};
  // One at a time, in recorded order: later cases may depend on what earlier ones changed.
  for (const [group, list] of Object.entries(loadCases(casesDir))) {
    const groupRules = rulesFor(rules, group);
    const results = [];
    for (const recorded of list) {
      const actual = await replay(recorded, { port: target, redactor, timeoutMs });
      const diffs = compareCase(recorded, actual, groupRules);
      results.push({ n: recorded.n, method: recorded.method, path: recorded.path, query: recorded.query, ok: diffs.length === 0, actualStatus: actual.status, diffs });
    }
    groups[group] = { ...groupStatus(results), results };
  }
  return { groups, exitCode: gateExitCode(groups, ported), report: reportMarkdown(groups, ported) };
}

async function main() {
  const here = (p) => fileURLToPath(new URL(p, import.meta.url));
  const root = here('../..');
  const target = port(process.env, 'SPK_API_PORT', 8787);
  const ported = readPorted(here('./ported.json'));
  const { groups, exitCode, report } = await runGate({
    casesDir: here('./cases'),
    port: target,
    rules: JSON.parse(readFileSync(here('./rules.json'), 'utf8')),
    ported,
    redactor: localRedactor(process.env, root),
  });
  mkdirSync(here('./out'), { recursive: true });
  writeFileSync(here('./out/report.md'), report);

  const names = [...new Set([...Object.keys(groups), ...ported])].sort();
  console.log('Parity against the Rust server on ' + LOOPBACK + ':' + target);
  if (!names.length) console.log('  no cases are recorded');
  for (const name of names) console.log('  ' + name.padEnd(16) + (groups[name]?.label ?? 'no cases') + (ported.includes(name) ? '  (required)' : ''));
  console.log('Report: tools/parity/out/report.md');
  const required = ported.length ? ported.length + ' group(s) required' : 'no group is required yet (ported.json is empty): report only';
  console.log((exitCode ? 'FAIL  a group listed in ported.json is below 100%' : 'OK  ' + required));
  process.exitCode = exitCode;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error('gate:od cannot run: ' + error.message);
    process.exit(2);
  });
}
