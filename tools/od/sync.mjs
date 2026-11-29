#!/usr/bin/env node
// OpenDesign sync: keep Spekin's vendored OpenDesign (vendor/open-design, Apache-2.0) and the
// skills it carries up to date with upstream (owner, 29 Nov 2026: "make it able to sync and
// update based on latest one").
//
// Usage:
//   node tools/od/sync.mjs status  [--od <path>] [--offline]
//   node tools/od/sync.mjs update  [--od <path>] [--to <sha>] [--offline]
//   node tools/od/sync.mjs skills  [--od <path>] [--json] [--offline] [--check-updates]
//   node --test tools/od/sync.test.mjs
//
// --od        the OpenDesign checkout (default: env SPK_OD_PATH, else vendor/open-design).
// --root      where docs/research lives (default: this repo). Tests point it at a temp dir.
// --offline   no network: status/update use what is already fetched; skills reuse the
//             upstreamLatest values from the last register.
// --to        update to this commit instead of the latest upstream main.
// --json      skills: print the register to stdout as well as writing it.
// --check-updates  skills: list skills whose upstream head moved since the last register.
//             It does not rewrite the register, so the list stays until you run `skills`.
//
// What is reused from OpenDesign (nexu-io/open-design, read 29 Nov 2026 at 556ccc5):
//   - The upstream field itself: OpenDesign's scripts/seed-curated-design-skills.ts writes
//     `od.upstream: "<url>"` into each curated skills/<id>/SKILL.md frontmatter. We read that
//     exact field first, and fall back to a top-level `upstream:` and then to GitHub links in
//     the body ("Curated from ...", "## Source").
//   - Field names from apps/daemon/src/plugins/marketplaces.ts (ResolvedPluginEntry and the
//     plugin_marketplaces row): `source` (where the thing comes from), `ref` (branch or tag in
//     that source) and `refreshedAt` (when we last asked upstream). The register uses the same
//     names next to the four fields the owner asked for (licenceFile, upstream, upstreamLatest,
//     ourCopyFrom).
//   - The marketplace refresh idea (refreshMarketplace): ask the source for its current head,
//     store it with refreshedAt, compare on the next refresh. We do it with `git ls-remote`
//     instead of fetching a manifest, because skills upstreams are plain git repos.
//
// Every git call goes through git(); network calls (ls-remote, fetch) are skipped with
// --offline. Env SPK_OD_LSREMOTE_FIXTURE (a JSON file {url: sha}) replaces ls-remote for
// upstream skill repos, so the test suite runs with no network. Node built-ins only, no Python.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const DEFAULT_OD = 'vendor/open-design';
const DEFAULT_UPSTREAM = 'https://github.com/nexu-io/open-design.git';
export const SYNC_LOG = 'docs/research/opendesign-sync-log.md';
export const REGISTER = 'docs/research/opendesign-skills-register.json';
const LICENCE_RE = /(^|\/)(licen[cs]e|copying|notice)(\.[a-z]+)?$/i;

// ---------- small helpers ----------
export function git(cwd, args, { allowFail = false } = {}) {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024 }).trim();
  } catch (e) {
    if (allowFail) return null;
    throw new Error('git ' + args.join(' ') + ' failed in ' + cwd + ': ' + (e.stderr || e.message).toString().trim());
  }
}

export function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { out._.push(a); continue; }
    const key = a.slice(2);
    if (['od', 'to', 'root'].includes(key)) out[key] = argv[++i];
    else out[key.replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = true;
  }
  return out;
}

function resolveOd(opts) {
  const p = opts.od || process.env.SPK_OD_PATH || DEFAULT_OD;
  const abs = isAbsolute(p) ? p : resolve(process.cwd(), p);
  if (!existsSync(abs)) throw new Error('OpenDesign checkout not found at ' + abs + ' (pass --od <path> or set SPK_OD_PATH)');
  return abs;
}
const rootOf = (opts) => resolve(opts.root || REPO_ROOT);

function originUrl(od) {
  return git(od, ['remote', 'get-url', 'origin'], { allowFail: true }) || DEFAULT_UPSTREAM;
}

const hasCommit = (od, sha) => git(od, ['cat-file', '-e', sha + '^{commit}'], { allowFail: true }) !== null;

// Latest upstream main: ls-remote when online, else the fetched origin/main.
export function latestUpstream(od, { offline = false } = {}) {
  if (!offline) {
    const line = git(od, ['ls-remote', 'origin', 'refs/heads/main'], { allowFail: true });
    if (line) return { sha: line.split(/\s+/)[0], via: 'ls-remote' };
  }
  const local = git(od, ['rev-parse', '--verify', '--quiet', 'refs/remotes/origin/main'], { allowFail: true });
  return local ? { sha: local, via: 'origin/main (fetched copy)' } : { sha: null, via: 'unknown' };
}

// ---------- status ----------
export function status(opts = {}) {
  const od = resolveOd(opts);
  const pinned = git(od, ['rev-parse', 'HEAD']);
  const latest = latestUpstream(od, opts);
  let behind = null;
  if (latest.sha) {
    if (!hasCommit(od, latest.sha) && !opts.offline) git(od, ['fetch', '--quiet', 'origin', 'main'], { allowFail: true });
    if (hasCommit(od, latest.sha)) behind = Number(git(od, ['rev-list', '--count', pinned + '..' + latest.sha]));
  }
  return { od, upstream: originUrl(od), pinned, latest: latest.sha, latestVia: latest.via, behind };
}

// ---------- tree snapshot and diff (used by update) ----------
// One `git ls-tree -r` per commit: path -> blob id. No checkout needed, so we can diff any two commits.
export function treeAt(od, sha) {
  const map = new Map();
  const out = git(od, ['ls-tree', '-r', '--full-tree', sha]);
  for (const line of out ? out.split('\n') : []) {
    const tab = line.indexOf('\t');
    const [, type, blob] = line.slice(0, tab).split(' ');
    if (type === 'blob') map.set(line.slice(tab + 1), blob);
  }
  return map;
}

// Group files into items. Skills: skills/<id>. Design systems: design-systems/<id> (folders,
// not _schema). Plugins: plugins/_official/<kind>/<id> and plugins/community/<id>.
export function itemKey(path) {
  const p = path.split('/');
  if (p[0] === 'skills' && p.length > 2) return ['skills', p[1]];
  if (p[0] === 'design-systems' && p.length > 2 && !p[1].startsWith('_')) return ['designSystems', p[1]];
  if (p[0] === 'plugins' && p[1] === '_official' && p.length > 4) return ['plugins', '_official/' + p[2] + '/' + p[3]];
  if (p[0] === 'plugins' && p[1] === 'community' && p.length > 3) return ['plugins', 'community/' + p[2]];
  return null;
}

function itemsOf(tree) {
  const items = { skills: new Map(), designSystems: new Map(), plugins: new Map() };
  for (const [path, blob] of tree) {
    const k = itemKey(path);
    if (!k) continue;
    const m = items[k[0]];
    if (!m.has(k[1])) m.set(k[1], []);
    m.get(k[1]).push(path + '@' + blob);
  }
  for (const m of Object.values(items)) for (const [id, list] of m) m.set(id, list.sort().join('\n'));
  return items;
}

export function diffTrees(fromTree, toTree) {
  const a = itemsOf(fromTree), b = itemsOf(toTree);
  const result = {};
  for (const kind of Object.keys(a)) {
    const added = [...b[kind].keys()].filter((id) => !a[kind].has(id)).sort();
    const removed = [...a[kind].keys()].filter((id) => !b[kind].has(id)).sort();
    const changed = [...b[kind].keys()].filter((id) => a[kind].has(id) && a[kind].get(id) !== b[kind].get(id)).sort();
    result[kind] = { added, removed, changed, total: b[kind].size };
  }
  const lic = { added: [], removed: [], changed: [] };
  for (const [p, blob] of toTree) if (LICENCE_RE.test(p)) { if (!fromTree.has(p)) lic.added.push(p); else if (fromTree.get(p) !== blob) lic.changed.push(p); }
  for (const p of fromTree.keys()) if (LICENCE_RE.test(p) && !toTree.has(p)) lic.removed.push(p);
  for (const k of Object.keys(lic)) lic[k].sort();
  result.licences = lic;
  return result;
}

// ---------- update ----------
export function update(opts = {}) {
  const od = resolveOd(opts);
  const from = git(od, ['rev-parse', 'HEAD']);
  if (!opts.offline) git(od, ['fetch', '--quiet', 'origin', 'main']);
  let to = opts.to;
  if (to) {
    if (!hasCommit(od, to) && !opts.offline) git(od, ['fetch', '--quiet', 'origin', to], { allowFail: true });
    if (!hasCommit(od, to)) throw new Error('commit ' + to + ' not found in ' + od);
    to = git(od, ['rev-parse', to + '^{commit}']);
  } else {
    to = latestUpstream(od, { offline: true }).sha;
    if (!to) throw new Error('no origin/main in ' + od + '; fetch it first or pass --to');
  }
  const diff = diffTrees(treeAt(od, from), treeAt(od, to));
  if (from !== to) git(od, ['checkout', '--quiet', '--detach', to]);
  const entry = logEntry({ date: opts.date || new Date().toISOString().slice(0, 10), from, to, diff });
  const logPath = join(rootOf(opts), SYNC_LOG);
  mkdirSync(dirname(logPath), { recursive: true });
  const head = '# OpenDesign sync log\n\nWritten by `node tools/od/sync.mjs update`. Newest entry first. The submodule move is not committed by the tool: review this entry, then commit `vendor/open-design` and this file together.\n';
  const old = existsSync(logPath) ? readFileSync(logPath, 'utf8') : head;
  const at = old.indexOf('\n## ');
  writeFileSync(logPath, at < 0 ? old.trimEnd() + '\n\n' + entry : old.slice(0, at + 1) + entry + '\n' + old.slice(at + 1));
  return { od, from, to, diff, logPath, entry };
}

const list = (ids, max = 20) => (ids.length ? ids.slice(0, max).map((x) => '`' + x + '`').join(', ') + (ids.length > max ? ' and ' + (ids.length - max) + ' more' : '') : 'none');

export function logEntry({ date, from, to, diff }) {
  const rows = [['Skills', diff.skills], ['Design systems', diff.designSystems], ['Plugins', diff.plugins]];
  let s = '## ' + date + ' ' + from.slice(0, 7) + ' to ' + to.slice(0, 7) + '\n\n';
  s += '- From: `' + from + '`\n- To: `' + to + '`\n\n';
  s += '| Kind | Added | Removed | Changed | Total after |\n|---|---|---|---|---|\n';
  for (const [name, d] of rows) s += '| ' + name + ' | ' + d.added.length + ' | ' + d.removed.length + ' | ' + d.changed.length + ' | ' + d.total + ' |\n';
  s += '\n';
  for (const [name, d] of rows) {
    if (!d.added.length && !d.removed.length && !d.changed.length) continue;
    s += '**' + name + '.** Added: ' + list(d.added) + '. Removed: ' + list(d.removed) + '. Changed: ' + list(d.changed) + '.\n\n';
  }
  const l = diff.licences;
  s += '**Licence files.** ' + (l.added.length + l.removed.length + l.changed.length === 0
    ? 'No licence file added, removed or changed.'
    : 'Added: ' + list(l.added, 50) + '. Removed: ' + list(l.removed, 50) + '. Changed: ' + list(l.changed, 50) + '. Re-check NOTICE and docs/research/opendesign-copy-audit.md.') + '\n';
  return s;
}

// ---------- skills register ----------
// Frontmatter: only the bits we need (top-level keys and one nested level), no YAML dependency.
export function frontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  const out = {};
  if (!m) return out;
  let parent = null;
  for (const line of m[1].split(/\r?\n/)) {
    const top = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    const sub = /^\s{2}([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    const clean = (v) => v.trim().replace(/^["']|["']$/g, '');
    if (top) { parent = top[1]; out[parent] = top[2].trim() && !/^[|>]/.test(top[2].trim()) ? clean(top[2]) : {}; }
    else if (sub && parent && typeof out[parent] === 'object') out[parent][sub[1]] = clean(sub[2]);
  }
  return out;
}

// Parse a GitHub URL into the repo to ls-remote, plus ref (branch) and path when it is a tree link.
export function parseUpstream(url) {
  if (!url) return null;
  const m = /^https?:\/\/github\.com\/([^/\s]+)\/([^/\s#?]+?)(?:\.git)?(?:\/(?:tree|blob)\/([^/\s]+)(?:\/([^\s#?]*))?)?\/?(?:[#?].*)?$/.exec(url.trim());
  if (!m) return { url, repo: null, ref: null, path: null };
  return { url, repo: 'https://github.com/' + m[1] + '/' + m[2], ref: m[3] || null, path: m[4] || null };
}

export function upstreamOf(skillMd) {
  const fm = frontmatter(skillMd);
  const od = typeof fm.od === 'object' ? fm.od : {};
  const direct = od.upstream || (typeof fm.upstream === 'string' && fm.upstream) || (typeof fm.source === 'string' && /^https?:/.test(fm.source) && fm.source) || null;
  if (direct) return { url: direct, from: 'frontmatter' };
  const body = skillMd.replace(/^---[\s\S]*?\n---/, '');
  // Body: prefer a link in a "Source"/"Upstream" section or a "Curated from" line, else none.
  const sect = /(^|\n)#+\s*(source|upstream|credits?|attribution)[^\n]*\n([\s\S]*?)(\n#+\s|$)/i.exec(body);
  const pick = (t) => (t ? /https:\/\/github\.com\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+(?:\/(?:tree|blob)\/[^\s)"'>\]]+)?/.exec(t) : null);
  const hit = pick(sect && sect[3]) || pick((/curated from[^\n]*/i.exec(body) || [])[0]);
  return hit ? { url: hit[0].replace(/[.,]$/, ''), from: 'body' } : { url: null, from: null };
}

function lsRemoteHead(repo, cache, opts) {
  if (cache.has(repo)) return cache.get(repo);
  let sha = null;
  const fixture = process.env.SPK_OD_LSREMOTE_FIXTURE;
  if (fixture) sha = JSON.parse(readFileSync(fixture, 'utf8'))[repo] || null;
  else if (!opts.offline) {
    const out = git(REPO_ROOT, ['ls-remote', repo, 'HEAD'], { allowFail: true });
    sha = out ? out.split(/\s+/)[0] || null : null;
  }
  cache.set(repo, sha);
  return sha;
}

export function buildRegister(opts = {}) {
  const od = resolveOd(opts);
  const sha = git(od, ['rev-parse', 'HEAD']);
  const tree = treeAt(od, sha);
  const regPath = join(rootOf(opts), REGISTER);
  const previous = existsSync(regPath) ? JSON.parse(readFileSync(regPath, 'utf8')) : null;
  const now = opts.now || new Date().toISOString();
  const ids = new Set();
  for (const p of tree.keys()) { const k = itemKey(p); if (k && k[0] === 'skills') ids.add(k[1]); }
  const cache = new Map();
  const skills = {};
  for (const id of [...ids].sort()) {
    const files = [...tree.keys()].filter((p) => p.startsWith('skills/' + id + '/'));
    const lic = files.filter((p) => LICENCE_RE.test(p)).sort((x, y) => x.split('/').length - y.split('/').length || x.localeCompare(y));
    const mdPath = 'skills/' + id + '/SKILL.md';
    const md = tree.has(mdPath) ? git(od, ['cat-file', 'blob', tree.get(mdPath)]) : '';
    const up = upstreamOf(md);
    const parsed = parseUpstream(up.url);
    const prev = previous?.skills?.[id];
    const online = !opts.offline || process.env.SPK_OD_LSREMOTE_FIXTURE;
    let latest = null, refreshedAt = null;
    if (parsed?.repo && online) { latest = lsRemoteHead(parsed.repo, cache, opts); refreshedAt = latest ? now : prev?.refreshedAt || null; }
    if (parsed?.repo && (!online || !latest) && prev?.upstream === up.url) { latest = latest || prev.upstreamLatest || null; refreshedAt = refreshedAt || prev.refreshedAt || null; }
    const upstreamCheck = !up.url ? null : !parsed?.repo ? 'not a GitHub repo link' : !online ? (latest ? 'offline, last known head' : 'offline, never checked') : cache.get(parsed.repo) ? 'ok' : 'unreachable (repository not found or private)';
    skills[id] = {
      licenceFile: lic[0] || null,
      upstream: up.url,
      upstreamFrom: up.from,
      source: parsed?.repo || null,
      ref: parsed?.ref || null,
      path: parsed?.path || null,
      upstreamLatest: latest,
      upstreamCheck,
      refreshedAt,
      ourCopyFrom: sha,
    };
  }
  const vals = Object.values(skills);
  return {
    generatedBy: 'node tools/od/sync.mjs skills',
    openDesign: { source: originUrl(od), ref: sha },
    generatedAt: now,
    counts: {
      skills: vals.length,
      withLicenceFile: vals.filter((s) => s.licenceFile).length,
      withoutLicenceFile: vals.filter((s) => !s.licenceFile).length,
      withUpstream: vals.filter((s) => s.upstream).length,
      upstreamRepos: new Set(vals.map((s) => s.source).filter(Boolean)).size,
      upstreamLatestKnown: vals.filter((s) => s.upstreamLatest).length,
      upstreamUnreachable: vals.filter((s) => s.upstreamCheck?.startsWith('unreachable')).length,
    },
    skills,
    previous,
    regPath,
  };
}

export function checkUpdates(reg) {
  const prev = reg.previous?.skills || {};
  const out = [];
  for (const [id, s] of Object.entries(reg.skills)) {
    const p = prev[id];
    if (!s.source) continue;
    if (!p) { out.push({ id, reason: 'new in register', from: null, to: s.upstreamLatest }); continue; }
    if (p.source !== s.source) out.push({ id, reason: 'upstream repo changed', from: p.source, to: s.source });
    else if (s.upstreamLatest && p.upstreamLatest && p.upstreamLatest !== s.upstreamLatest) out.push({ id, reason: 'upstream moved', from: p.upstreamLatest, to: s.upstreamLatest });
  }
  return out;
}

export function writeRegister(reg) {
  const { previous, regPath, ...body } = reg;
  mkdirSync(dirname(regPath), { recursive: true });
  writeFileSync(regPath, JSON.stringify(body, null, 2) + '\n');
  return regPath;
}

// ---------- CLI ----------
export function main(argv) {
  const opts = parseArgs(argv);
  const cmd = opts._[0];
  if (cmd === 'status') {
    const s = status(opts);
    console.log('OpenDesign checkout  ' + s.od);
    console.log('upstream             ' + s.upstream);
    console.log('pinned               ' + s.pinned);
    console.log('latest upstream main ' + (s.latest || 'unknown') + '  (' + s.latestVia + ')');
    console.log('behind               ' + (s.behind === null ? 'unknown (latest commit not fetched)' : s.behind + ' commit(s)'));
    return 0;
  }
  if (cmd === 'update') {
    const r = update(opts);
    console.log('updated ' + r.from.slice(0, 7) + ' -> ' + r.to.slice(0, 7) + ' in ' + r.od);
    console.log('log entry written to ' + r.logPath + ' (nothing committed)');
    for (const k of ['skills', 'designSystems', 'plugins']) console.log('  ' + k + ': +' + r.diff[k].added.length + ' -' + r.diff[k].removed.length + ' ~' + r.diff[k].changed.length);
    console.log('  licence files: +' + r.diff.licences.added.length + ' -' + r.diff.licences.removed.length + ' ~' + r.diff.licences.changed.length);
    return 0;
  }
  if (cmd === 'skills') {
    const reg = buildRegister(opts);
    if (opts.checkUpdates) {
      if (!reg.previous) { console.log('no earlier register at ' + reg.regPath + '; run `skills` first'); return 1; }
      const ups = checkUpdates(reg);
      if (opts.json) console.log(JSON.stringify(ups, null, 2));
      else {
        console.log(ups.length + ' skill(s) with an upstream change since the last register');
        for (const u of ups) console.log('  ' + u.id + '  ' + u.reason + '  ' + (u.from || '-') + ' -> ' + (u.to || '-'));
      }
      return 0;
    }
    const path = writeRegister(reg);
    if (opts.json) { const { previous, regPath, ...body } = reg; console.log(JSON.stringify(body, null, 2)); }
    else {
      const c = reg.counts;
      console.log('register written to ' + path);
      console.log('  skills ' + c.skills + ', licence file ' + c.withLicenceFile + ', no licence file ' + c.withoutLicenceFile + ', upstream ' + c.withUpstream + ' (' + c.upstreamRepos + ' repos), upstream head known ' + c.upstreamLatestKnown + ', unreachable ' + c.upstreamUnreachable);
    }
    return 0;
  }
  console.log('usage: node tools/od/sync.mjs status|update|skills [--od <path>] [--to <sha>] [--offline] [--json] [--check-updates]');
  return cmd ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (e) { console.error('error: ' + e.message); process.exitCode = 1; }
}
