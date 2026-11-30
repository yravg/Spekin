// The parity gate's pure parts and its case files (card OD-B0, ADR 0009): redaction, bodies, event
// streams, the rules in rules.json, the diff and the report. record.mjs and gate.mjs use them.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir, hostname, userInfo } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { StringDecoder } from 'node:string_decoder';

export const LOOPBACK = '127.0.0.1';

export function port(env, name, fallback) {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new Error(name + ' must be a port number (1 to 65535), not "' + raw + '"');
  return n;
}

/** Spekin's data root, as tools/app resolves it: SPEKIN_DATA (relative to the repo) or ~/.spekin. */
export function dataRoot(env, home, root) {
  if (!env.SPEKIN_DATA) return join(home, '.spekin');
  return isAbsolute(env.SPEKIN_DATA) ? env.SPEKIN_DATA : resolve(root, env.SPEKIN_DATA);
}

/**
 * The case group: the first group in rules.json whose `routes` pattern matches the path (OD-B3:
 * the file routes under a project are their own group), else the first path segment after /api.
 * It names a folder, so odd segments have none.
 */
export function groupOf(path, rulesFile) {
  const clean = path.split('?')[0];
  if (!clean.startsWith('/api/') || clean.split('/').includes('..')) return null;
  for (const [group, rules] of Object.entries(rulesFile?.groups ?? {})) {
    if (rules.routes && new RegExp(rules.routes).test(clean)) return group;
  }
  const first = clean.split('/')[2];
  return /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(first) ? first : null;
}

// ---- Redaction. Cases are committed to a public repo. ----

const REDACTED = '[redacted]';
const SECRET_KEY = /secret|passw(or)?d|authorization|cookie|credential|api[_-]?key|private[_-]?key|(access|refresh|auth|session|bearer)[_-]?token|[_-]token$|^token$/i;
const SECRET_SHAPES = [
  /sk-[A-Za-z0-9_-]{16,}/g,
  /AKIA[0-9A-Z]{16}/g,
  /gh[opsur]_[A-Za-z0-9]{30,}/g,
  /github_pat_[A-Za-z0-9_]{22,}/g,
  /xox[abpr]-[A-Za-z0-9-]{20,}/g,
  /AIza[0-9A-Za-z_-]{30,}/g,
  /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g,
];
// Account and computer names too ordinary to replace wherever they appear (CI uses several of them).
const COMMON_NAMES = new Set(['root', 'user', 'admin', 'node', 'runner', 'ubuntu', 'docker', 'vscode', 'localhost']);

const literal = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const mapJson = (value, onString, key = null) => {
  if (typeof value === 'string') return onString(value, key);
  if (Array.isArray(value)) return value.map((v) => mapJson(v, onString, key));
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [onString(k, null), mapJson(v, onString, key !== null && SECRET_KEY.test(key) ? key : k)]));
};

/**
 * `redact` makes a recorded value safe to commit: local folders become <data>, <repo> and ~, secrets,
 * email addresses, the account and computer name are replaced. `expand` and `expandQuery` put the
 * local folders back into a request before the gate sends it.
 */
export function createRedactor({ home, repo, data, user, host }) {
  const folders = [[data, '<data>'], [repo, '<repo>'], [home, '~']].filter(([p]) => p);
  const rules = [];
  for (const [folder, token] of folders) {
    // macOS names the same temporary folder with and without /private.
    const bare = folder.replace(/^\/private(?=\/)/, '');
    for (const form of ['/private' + bare, bare]) {
      rules.push([new RegExp(literal(form) + '(?![A-Za-z0-9._-])', 'g'), token]);
      rules.push([new RegExp(literal(encodeURIComponent(form)) + '(?![A-Za-z0-9._-])', 'gi'), token]);
    }
  }
  // Anyone else's home folder.
  rules.push([/(?<![A-Za-z0-9])\/(?:Users|home)\/[^/\\\s"'`:;,&?#<>()]+/g, '~']);
  rules.push([/%2F(?:Users|home)%2F[^%&\s"']+/gi, '~']);
  rules.push([/\b[A-Za-z]:\\Users\\[^\\/\s"']+/g, '~']);
  for (const shape of SECRET_SHAPES) rules.push([shape, REDACTED]);
  rules.push([/\b(Bearer|Basic) [A-Za-z0-9._~+/=-]{8,}/g, '$1 ' + REDACTED]);
  rules.push([/(\/\/)[^/\s:@"']+:[^/\s@"']+@/g, '$1' + REDACTED + '@']);
  rules.push([/((?:^|[?&])(?:token|key|api_?key|secret|password|access_token|auth)=)[^&\s"']+/gi, '$1' + REDACTED]);
  rules.push([/[A-Za-z0-9._%+-]+@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}/g, '[redacted-email]']);
  for (const [name, token] of [[host, '<host>'], [user, '<user>']]) {
    if (name && name.length >= 4 && !COMMON_NAMES.has(name.toLowerCase())) rules.push([new RegExp('(?<![A-Za-z0-9])' + literal(name) + '(?![A-Za-z0-9])', 'g'), token]);
  }
  const text = (s) => rules.reduce((out, [pattern, to]) => out.replace(pattern, to), s);
  const redact = (value) => mapJson(value, (s, key) => (key !== null && SECRET_KEY.test(key) && s !== '' ? REDACTED : text(s)));

  const places = { '~': home, '<repo>': repo, '<data>': data };
  const expandText = (s) => s.replace(/^~(?=$|[/\\])/, () => home).replace(/<repo>|<data>/g, (t) => places[t]);
  const expand = (value) => mapJson(value, (s) => expandText(s));
  const expandQuery = (q) => q.replace(/(^|=)~(?=$|&|%2F|\/)/gi, (_, before) => before + encodeURIComponent(home)).replace(/<repo>|<data>/g, (t) => encodeURIComponent(places[t]));
  return { redact, expand, expandQuery };
}

/** The redactor for this computer. Recorder and gate must see the same folders. */
export function localRedactor(env, root) {
  const home = homedir();
  let user;
  try {
    user = userInfo().username;
  } catch {
    // no account entry (some containers)
  }
  return createRedactor({ home, repo: root.replace(/\/$/, ''), data: dataRoot(env, home, root).replace(/\/$/, ''), user, host: hostname() });
}

// ---- Bodies and event streams ----

export function parseBody(buffer, contentType = '') {
  if (!buffer.length) return { kind: 'empty', value: null };
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    text = null;
  }
  if (text === null || text.includes('\0')) return { kind: 'base64', value: buffer.toString('base64') };
  if (/[/+]json\b/i.test(contentType)) {
    try {
      return { kind: 'json', value: JSON.parse(text) };
    } catch {
      // says JSON, is not: keep the text
    }
  }
  return { kind: 'text', value: text };
}

export const isEventStream = (contentType = '') => /^\s*(text\/event-stream|application\/(x-ndjson|ndjson|jsonl))\b/i.test(contentType);
const maybeJson = (s) => {
  try {
    return JSON.parse(s);
  } catch {
    return s;
  }
};

/** Turns the bytes of a stream into events: server-sent events, or one value per line (NDJSON). */
export function createEventParser(contentType) {
  const sse = /event-stream/i.test(contentType);
  const decoder = new StringDecoder('utf8');
  let rest = '';
  let event = {};
  let lines = [];
  const take = (all, out) => {
    for (const line of all) {
      if (!sse) {
        if (line.trim()) out.push(maybeJson(line));
        continue;
      }
      if (line === '') {
        if (lines.length) event.data = maybeJson(lines.join('\n'));
        if (Object.keys(event).length) out.push(event);
        event = {};
        lines = [];
        continue;
      }
      const [, field, value = ''] = /^([^:]*)(?:: ?(.*))?$/.exec(line);
      if (field === 'data') lines.push(value);
      else if (field === 'event' || field === 'id') event[field] = value;
      // comments (": ping") and retry: carry nothing to compare
    }
    return out;
  };
  return {
    push(chunk) {
      rest += typeof chunk === 'string' ? chunk : decoder.write(chunk);
      // A "\r" at the end may be half of "\r\n": wait for the next chunk.
      const held = rest.endsWith('\r') ? '\r' : '';
      const parts = rest.slice(0, rest.length - held.length).split(/\r\n|\n|\r/);
      rest = parts.pop() + held;
      return take(parts, []);
    },
    end() {
      const last = (rest + decoder.end()).replace(/\r$/, '');
      rest = '';
      return take(last ? [last, ''] : [''], []);
    },
  };
}

// ---- Rules: a small JSON path, ignore and unordered ----

/** `$`, `.key`, `['a.b']`, `[0]`, `[*]`, `.*` and `..key` (any depth). */
export function parsePath(path) {
  const bad = () => new Error('bad rule path: ' + JSON.stringify(path));
  if (typeof path !== 'string' || path[0] !== '$') throw bad();
  const step = /\.\.([A-Za-z0-9_$-]+)|\.(\*)|\.([A-Za-z0-9_$-]+)|\['([^']*)'\]|\[(\d+)\]|\[(\*)\]/y;
  const segments = [];
  step.lastIndex = 1;
  while (step.lastIndex < path.length) {
    const m = step.exec(path);
    if (!m) throw bad();
    const [, deep, dotWild, key, quoted, index, wild] = m;
    if (deep !== undefined) segments.push({ deep });
    else if (dotWild || wild) segments.push({ wild: true });
    else if (index !== undefined) segments.push({ index: Number(index) });
    else segments.push({ key: key ?? quoted });
  }
  return segments;
}

const isObject = (v) => v !== null && typeof v === 'object';
const has = (v, k) => Object.prototype.hasOwnProperty.call(v, k);

/** Every place in `holder.root` the path names, as { parent, key, depth }. */
function matches(holder, segments) {
  let found = [{ parent: holder, key: 'root', depth: 0 }];
  for (const s of segments) {
    const next = [];
    for (const { parent, key, depth } of found) {
      const v = parent[key];
      if (!isObject(v)) continue;
      const add = (p, k, d) => next.push({ parent: p, key: k, depth: d });
      if (s.deep !== undefined) {
        const walk = (node, d) => {
          if (!Array.isArray(node) && has(node, s.deep)) add(node, s.deep, d + 1);
          for (const k of Object.keys(node)) if (isObject(node[k])) walk(node[k], d + 1);
        };
        walk(v, depth);
      } else if (s.wild) for (const k of Object.keys(v)) add(v, k, depth + 1);
      else if (s.index !== undefined) {
        if (Array.isArray(v) && s.index < v.length) add(v, s.index, depth + 1);
      } else if (!Array.isArray(v) && has(v, s.key)) add(v, s.key, depth + 1);
    }
    found = next;
  }
  return found;
}

const typeName = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);
export const stableStringify = (v) =>
  Array.isArray(v)
    ? '[' + v.map(stableStringify).join(',') + ']'
    : isObject(v)
      ? '{' + Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + stableStringify(v[k])).join(',') + '}'
      : JSON.stringify(v ?? null);
const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * A copy of `value` ready to compare. An ignored value becomes its type, so a missing key or a changed
 * type still shows. An array marked unordered is sorted, by one key first when the rule names one.
 */
export function normalise(value, rules = {}) {
  if (value === undefined) return value;
  const holder = { root: structuredClone(value) };
  // A private value was never recorded, so only its type can be compared.
  for (const path of [...(rules.ignore ?? []), ...(rules.private ?? [])]) {
    for (const { parent, key } of matches(holder, parsePath(path))) {
      if (!String(parent[key]).startsWith('<ignored:')) parent[key] = '<ignored:' + typeName(parent[key]) + '>';
    }
  }
  const arrays = (rules.unordered ?? []).flatMap((rule) => {
    const { path, by } = typeof rule === 'string' ? { path: rule } : rule;
    return matches(holder, parsePath(path)).map((m) => ({ ...m, by }));
  });
  // Inner arrays first, so an outer array sorts on settled contents.
  for (const { parent, key, by } of arrays.sort((a, b) => b.depth - a.depth)) {
    if (!Array.isArray(parent[key])) continue;
    parent[key] = parent[key]
      .map((item) => ({ item, first: by === undefined ? '' : stableStringify(item?.[by]), whole: stableStringify(item) }))
      .sort((a, b) => order(a.first, b.first) || order(a.whole, b.whole))
      .map((x) => x.item);
  }
  return holder.root;
}

/**
 * The rules for one group: those for all groups plus the group's own. A stateful group also says
 * where this server mounts it (`mount`), which values the server creates (`capture`) and how to see
 * that its data folder is empty (`fresh`).
 */
export function rulesFor(file, group) {
  // `like` borrows another group's rules (the model-list computers share the agents rules, OD-B6).
  const named = file?.groups?.[group] ?? {};
  const own = named.like ? { ...file.groups[named.like], ...named } : named;
  const list = (kind) => [...(file?.all?.[kind] ?? []), ...(own[kind] ?? [])];
  const rules = { ignore: list('ignore'), unordered: list('unordered'), private: list('private') };
  for (const key of ['stateful', 'mount', 'capture', 'fresh', 'after', 'setup', 'headers', 'stricter', 'computer', 'timeoutMs', 'pauseMs']) if (own[key] !== undefined) rules[key] = own[key];
  return rules;
}

/** The cases and required groups of one made-up computer (`undefined`: the detection computer). */
export function onComputer(cases, rules, ported, computer) {
  const here = (group) => rulesFor(rules, group).computer === computer;
  return { cases: Object.fromEntries(Object.entries(cases).filter(([group]) => here(group))), ported: ported.filter(here) };
}

// ---- Stateful groups: ids the server creates (card OD-B2) ----

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The value at a rule path, or undefined. A path with wildcards gives its first match. */
export function valueAt(value, path) {
  const [found] = matches({ root: value }, parsePath(path));
  return found?.parent[found.key];
}

/** A millisecond timestamp (after 2001): large enough that no count or size is mistaken for one. */
const isMillis = (v) => Number.isSafeInteger(v) && v >= 1e12;

/**
 * The ids a replay has learnt: recorded id -> the id this server created. `learn` reads one answer at
 * the capture paths (a path, or `{ path, match }` to take a pattern's first group from the value); `swap` puts the new ids into anything recorded (later requests and expected
 * answers). An id is learnt once, only from an id of the same shape, and no new id stands for two
 * recorded ones, so a server that mixes records up still shows as a difference. A captured time
 * stamp (milliseconds) is carried the same way, as an exact number.
 */
export function createIdMap(paths = []) {
  const ids = new Map();
  const taken = new Set();
  const times = new Map();
  const learn = (recorded, actual) => {
    for (const rule of paths) {
      const { path, match } = typeof rule === 'string' ? { path: rule } : rule;
      const part = (v) => (match === undefined ? v : typeof v === 'string' ? new RegExp(match).exec(v)?.[1] : undefined);
      const was = part(valueAt(recorded, path));
      const now = part(valueAt(actual, path));
      if (isMillis(was) && isMillis(now) && !times.has(was)) times.set(was, now);
      if (typeof was !== 'string' || typeof now !== 'string' || !was || !now) continue;
      if (ids.has(was) || taken.has(now) || UUID.test(was) !== UUID.test(now)) continue;
      ids.set(was, now);
      taken.add(now);
    }
  };
  const swapText = (text) => {
    if (!ids.size) return text;
    // One pass over the text, so swapped pairs do not chain.
    const pattern = new RegExp([...ids.keys()].sort((a, b) => b.length - a.length).map(literal).join('|'), 'g');
    return text.replace(pattern, (id) => ids.get(id));
  };
  const swap = (value) => {
    if (typeof value === 'string') return swapText(value);
    if (typeof value === 'number') return times.get(value) ?? value;
    if (Array.isArray(value)) return value.map(swap);
    if (value === null || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [swapText(k), swap(v)]));
  };
  return { learn, swap };
}

const emptied = (v) => (Array.isArray(v) ? [] : isObject(v) ? {} : typeof v === 'string' ? '[redacted]' : typeof v === 'number' ? 0 : typeof v === 'boolean' ? false : null);

/** Empties the values at the private paths: nothing of them is committed, their type stays. */
function withoutPrivate(value, paths = []) {
  const holder = { root: structuredClone(value) };
  for (const path of paths) for (const { parent, key } of matches(holder, parsePath(path))) parent[key] = emptied(parent[key]);
  return holder.root;
}

// ---- Diff, group status, report ----

const show = (v) => {
  if (v === undefined) return '(missing)';
  const s = JSON.stringify(v);
  return s.length > 120 ? s.slice(0, 120) + '…' : s;
};
const child = (path, key) => path + (/^[A-Za-z_$][A-Za-z0-9_$-]*$/.test(key) ? '.' + key : "['" + key + "']");

/** Every difference between two JSON values, by path. Object key order does not count. */
export function diff(expected, actual, path = '$', out = []) {
  const add = (p, e, a) => out.push({ path: p, expected: show(e), actual: show(a) });
  if (isObject(expected) && isObject(actual) && Array.isArray(expected) === Array.isArray(actual)) {
    if (Array.isArray(expected)) {
      if (expected.length !== actual.length) add(path + '.length', expected.length, actual.length);
      for (let i = 0; i < Math.max(expected.length, actual.length); i++) diff(expected[i], actual[i], path + '[' + i + ']', out);
    } else {
      const keys = [...Object.keys(expected), ...Object.keys(actual).filter((k) => !has(expected, k))];
      for (const k of keys) diff(has(expected, k) ? expected[k] : undefined, has(actual, k) ? actual[k] : undefined, child(path, k), out);
    }
  } else if (expected !== actual) add(path, expected, actual);
  return out;
}

/** The named headers of an answer, null for one it does not carry. */
export const pickHeaders = (headers, names) => Object.fromEntries(names.map((name) => [name, headers[name] === undefined ? null : String(headers[name])]));

/** The differences between a recorded case and the Rust server's answer; none means it passes. */
export function compareCase(recorded, actual, rules) {
  if (actual.error) return [{ path: 'status', expected: String(recorded.status), actual: actual.error }];
  const out = [];
  if (recorded.status !== actual.status) out.push({ path: 'status', expected: String(recorded.status), actual: String(actual.status) });
  // The headers a group names (OD-B4): null in a case means the engine sent none.
  for (const [name, value] of Object.entries(recorded.responseHeaders ?? {})) {
    const now = actual.responseHeaders?.[name] ?? null;
    // `stricter`: what this server may add where the engine sends nothing.
    const added = value === null && rules.stricter?.[name] === now;
    if (value !== now && !added) out.push({ path: 'header.' + name, expected: show(value), actual: show(now) });
  }
  if (recorded.kind !== actual.kind) return [...out, { path: 'body kind', expected: recorded.kind, actual: actual.kind }];
  const field = recorded.kind === 'events' ? 'events' : 'response';
  diff(normalise(recorded[field], rules), normalise(actual[field], rules), '$', out);
  // A recording the client cut short says nothing about how the stream ends.
  if (recorded.kind === 'events' && recorded.ended && !actual.ended) out.push({ path: 'stream ended', expected: 'true', actual: 'false' });
  return out;
}

export function groupStatus(results) {
  const total = results.length;
  const passed = results.filter((r) => r.ok).length;
  let state = 'partial';
  if (!total) state = 'no cases';
  else if (passed === total) state = 'ported';
  else if (results.every((r) => r.actualStatus === 404)) state = 'not ported';
  const label = state === 'ported' ? 'ported 100%' : state === 'partial' ? 'ported ' + passed + '/' + total + ' (diffs listed)' : state;
  return { state, passed, total, label };
}

/** 1 when a group listed as ported is not at 100% (or has no cases left); the others are report-only. */
export const gateExitCode = (groups, ported) => (ported.every((g) => groups[g]?.state === 'ported') ? 0 : 1);

export function readPorted(file) {
  let list;
  try {
    list = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error('cannot read ported.json (' + file + '): ' + error.message);
  }
  if (!Array.isArray(list) || !list.every((g) => typeof g === 'string')) throw new Error('ported.json must be a list of group names, such as ["health"]');
  return list;
}

const DIFFS_SHOWN = 20;
export function reportMarkdown(groups, ported) {
  const names = [...new Set([...Object.keys(groups), ...ported])].sort();
  const lines = ['# Parity report', '', '| Group | Rule | Status |', '|---|---|---|'];
  for (const g of names) lines.push('| ' + g + ' | ' + (ported.includes(g) ? 'required' : 'report only') + ' | ' + (groups[g]?.label ?? 'no cases') + ' |');
  if (!names.length) lines.push('', 'No cases are recorded.');
  for (const g of names) {
    for (const r of (groups[g]?.results ?? []).filter((x) => !x.ok)) {
      lines.push('', '## `' + g + '/' + r.n + '.json` ' + r.method + ' ' + r.path + (r.query ? '?' + r.query : ''), '');
      for (const d of r.diffs.slice(0, DIFFS_SHOWN)) lines.push('- `' + d.path + '`: expected `' + d.expected + '`, got `' + d.actual + '`');
      if (r.diffs.length > DIFFS_SHOWN) lines.push('- … ' + (r.diffs.length - DIFFS_SHOWN) + ' more');
    }
  }
  return lines.join('\n') + '\n';
}

// ---- Case files: cases/<group>/<n>.json ----

/** All cases by group, in number order. */
export function loadCases(casesDir) {
  const groups = {};
  if (!existsSync(casesDir)) return groups;
  for (const entry of readdirSync(casesDir, { withFileTypes: true }).sort((a, b) => order(a.name, b.name))) {
    if (!entry.isDirectory()) continue;
    const dir = join(casesDir, entry.name);
    const list = readdirSync(dir)
      .filter((f) => /^\d+\.json$/.test(f))
      .map((f) => {
        const file = join(dir, f);
        try {
          return { ...JSON.parse(readFileSync(file, 'utf8')), n: Number(f.slice(0, -5)), file };
        } catch (error) {
          throw new Error('broken case file ' + file + ': ' + error.message);
        }
      })
      .sort((a, b) => a.n - b.n);
    if (list.length) groups[entry.name] = list;
  }
  return groups;
}

/**
 * Write one recorded pair as the group's next case. Returns the file, or null when the group already
 * holds the same request with the same answer (ignored values aside), so recording again adds nothing.
 * A stateful group keeps every pair: its cases are a script, replayed in order.
 */
export function saveCase(casesDir, record, rulesFile) {
  const group = groupOf(record.path, rulesFile);
  if (!group) return null;
  const rules = rulesFor(rulesFile, group);
  // Answers only: a request body is replayed as it was.
  for (const field of ['response', 'events']) {
    if (record[field] !== undefined) record = { ...record, [field]: withoutPrivate(record[field], rules.private) };
  }
  const same = ({ n, file, response, events, ...request }) => stableStringify({ ...request, response: normalise(response, rules), events: normalise(events, rules) });
  const existing = loadCases(casesDir)[group] ?? [];
  const wanted = same(record);
  if (!rules.stateful && existing.some((c) => same(c) === wanted)) return null;
  const file = join(casesDir, group, (existing.at(-1)?.n ?? 0) + 1 + '.json');
  mkdirSync(join(casesDir, group), { recursive: true });
  writeFileSync(file, JSON.stringify(record, null, 2) + '\n', { flag: 'wx' });
  return file;
}
