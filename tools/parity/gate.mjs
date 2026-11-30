#!/usr/bin/env node
// `npm run gate:od` (card OD-B0, ADR 0009): replays every recorded case against the Rust server and
// compares status and body by the rules in rules.json. Exit 1 when a group listed in ported.json is
// below 100%; other groups are report-only. Exit 2 when the gate cannot run.
// Start the server first (npm run server). SPK_API_PORT (8787) picks its port. A stateful group
// (rules.json, card OD-B2) needs an empty data folder; it is replayed in order, with the ids the
// server creates carried into later requests, on the group's mount path. SPEKIN_PARITY_TARGET=engine
// says the target is OpenDesign's daemon (the self-check): recorded paths, no mount.
// A group with a "computer" in rules.json is replayed only when SPEKIN_PARITY_COMPUTER names it,
// against a server started in that made-up computer (gate:od:fixture does; card OD-B6).
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { fileURLToPath } from 'node:url';
import { LOOPBACK, compareCase, createEventParser, createIdMap, gateExitCode, groupStatus, isEventStream, loadCases, localRedactor, onComputer, parseBody, pickHeaders, port, readPorted, reportMarkdown, rulesFor, valueAt } from './lib.mjs';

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
      // Only the headers the case holds are read.
      const heads = recorded.responseHeaders ? { responseHeaders: redactor.redact(pickHeaders(res.headers, Object.keys(recorded.responseHeaders))) } : {};
      const answer = (ended) => {
        const wanted = recorded.ended === false ? recorded.events.length : events.length;
        done({ status: res.statusCode, ...heads, kind: 'events', events: redactor.redact(events.slice(0, wanted)), ended });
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
        done({ status: res.statusCode, ...heads, kind: parsed.kind, response: parsed.kind === 'base64' ? parsed.value : redactor.redact(parsed.value) });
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

/**
 * A stateful group's cases only make sense on a server that holds none of their records. A server
 * that does not have the group at all (404) is left to the replay, which says "not ported".
 */
async function requireEmpty(group, { fresh }, mount, options) {
  if (!fresh) return;
  const answer = await replay({ method: 'GET', path: mount + fresh.path, query: '', headers: {}, body: null }, options);
  const held = valueAt(answer.response, fresh.empty);
  if (answer.status === 200 && Array.isArray(held) && held.length) {
    throw new Error('the "' + group + '" cases need an empty data folder, and the server on ' + LOOPBACK + ':' + options.port + ' already holds ' + held.length + ' record(s): start it with a new SPEKIN_DATA (npm run gate:od:fixture does)');
  }
}

/** The groups in name order, except that a group comes after those its rules name in `after`. */
function inOrder(cases, rules) {
  const done = new Map();
  const visit = (group) => {
    if (done.has(group) || !cases[group]) return;
    done.set(group, null);
    for (const first of rulesFor(rules, group).after ?? []) visit(first);
    done.delete(group);
    done.set(group, cases[group]);
  };
  for (const group of Object.keys(cases)) visit(group);
  return [...done];
}

/**
 * The requests a group's cases need to have happened first, such as making the project whose files
 * they read. They are not compared (the group that owns them does that), but each must succeed.
 */
async function setUp(group, { setup = [] }, mount, options) {
  for (const step of setup) {
    const body = step.body ?? null;
    const headers = body === null ? {} : { 'content-type': 'application/json' };
    const answer = await replay({ method: step.method, path: mount + step.path, query: '', headers, body }, options);
    if (answer.status < 200 || answer.status > 299) {
      throw new Error('the "' + group + '" setup request ' + step.method + ' ' + mount + step.path + ' answered ' + (answer.error ?? answer.status) + ': the group needs an empty data folder (npm run gate:od:fixture gives one)');
    }
  }
}

/** `engine`: the target is OpenDesign's daemon itself, which has the recorded paths (no mount). */
export async function runGate({ casesDir, port: target, rules, ported, redactor, timeoutMs = TIMEOUT_MS, engine = false, computer }) {
  const groups = {};
  const here = onComputer(loadCases(casesDir), rules, ported, computer);
  // One at a time, in recorded order: later cases may depend on what earlier ones changed.
  for (const [group, list] of inOrder(here.cases, rules)) {
    const groupRules = rulesFor(rules, group);
    // A hanging CLI makes its answer slow on purpose (rules.json timeoutMs, card OD-B6).
    const options = { port: target, redactor, timeoutMs: groupRules.timeoutMs ?? timeoutMs };
    const mount = engine ? '' : (groupRules.mount ?? '');
    if (groupRules.stateful) await requireEmpty(group, groupRules, mount, options);
    await setUp(group, groupRules, mount, options);
    const ids = createIdMap(groupRules.capture);
    const results = [];
    for (const recorded of list) {
      const { path, query, headers, body } = ids.swap({ path: recorded.path, query: recorded.query, headers: recorded.headers, body: recorded.bodyKind === 'base64' ? null : recorded.body });
      const sent = { ...recorded, path: mount + path, query, headers, body: recorded.bodyKind === 'base64' ? recorded.body : body };
      // Records the recording made one after another must not share a time here either (OD-B7).
      if (groupRules.pauseMs) await new Promise((resolve) => setTimeout(resolve, groupRules.pauseMs));
      const actual = await replay(sent, options);
      const field = recorded.kind === 'events' ? 'events' : 'response';
      ids.learn(recorded[field], actual[field]);
      const expected = recorded.kind === 'base64' ? recorded : { ...recorded, [field]: ids.swap(recorded[field]) };
      const diffs = compareCase(expected, actual, groupRules);
      results.push({ n: recorded.n, method: recorded.method, path: recorded.path, query: recorded.query, ok: diffs.length === 0, actualStatus: actual.status, diffs });
    }
    groups[group] = { ...groupStatus(results), results };
  }
  return { groups, exitCode: gateExitCode(groups, here.ported), report: reportMarkdown(groups, here.ported) };
}

async function main() {
  const here = (p) => fileURLToPath(new URL(p, import.meta.url));
  const root = here('../..');
  const target = port(process.env, 'SPK_API_PORT', 8787);
  const rules = JSON.parse(readFileSync(here('./rules.json'), 'utf8'));
  const computer = process.env.SPEKIN_PARITY_COMPUTER || undefined;
  const all = readPorted(here('./ported.json'));
  const ported = onComputer({}, rules, all, computer).ported;
  const engine = process.env.SPEKIN_PARITY_TARGET === 'engine';
  const { groups, exitCode, report } = await runGate({
    casesDir: here('./cases'),
    port: target,
    rules,
    ported: all,
    redactor: localRedactor(process.env, root),
    engine,
    computer,
  });
  const file = computer ? 'report-' + computer + '.md' : 'report.md';
  mkdirSync(here('./out'), { recursive: true });
  writeFileSync(here('./out/' + file), report);

  const names = [...new Set([...Object.keys(groups), ...ported])].sort();
  console.log('Parity against ' + (engine ? 'the engine' : 'the Rust server') + ' on ' + LOOPBACK + ':' + target);
  if (!names.length) console.log('  no cases are recorded');
  for (const name of names) console.log('  ' + name.padEnd(16) + (groups[name]?.label ?? 'no cases') + (ported.includes(name) ? '  (required)' : ''));
  console.log('Report: tools/parity/out/' + file);
  const elsewhere = all.length - ported.length;
  if (!computer && elsewhere) console.log('  ' + elsewhere + ' group(s) of other made-up computers are checked by npm run gate:od:fixture');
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
