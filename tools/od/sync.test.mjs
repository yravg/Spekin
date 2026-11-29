// node --test tools/od/sync.test.mjs
// Runs offline: builds a throwaway "upstream" git repo from tools/od/fixtures/od-v1 and od-v2,
// clones it as the OpenDesign checkout, and replaces ls-remote for skill upstreams with a JSON file.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  status, update, buildRegister, writeRegister, checkUpdates, frontmatter, parseUpstream,
  upstreamOf, itemKey, parseArgs, main, SYNC_LOG, REGISTER,
} from './sync.mjs';

const FIX = fileURLToPath(new URL('./fixtures/', import.meta.url));
const run = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
let tmp, remote, od, root, c1, c2;

function commitTree(dir, src, msg) {
  run(dir, 'rm', '-r', '-q', '--ignore-unmatch', '.');
  cpSync(src, dir, { recursive: true });
  run(dir, 'add', '-A');
  run(dir, '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-q', '-m', msg);
  return run(dir, 'rev-parse', 'HEAD');
}

before(() => {
  tmp = mkdtempSync(join(tmpdir(), 'spk-odsync-'));
  remote = join(tmp, 'remote');
  od = join(tmp, 'od');
  root = join(tmp, 'root');
  execFileSync('git', ['init', '-q', '-b', 'main', remote]);
  c1 = commitTree(remote, join(FIX, 'od-v1'), 'v1');
  execFileSync('git', ['clone', '-q', remote, od]);
  c2 = commitTree(remote, join(FIX, 'od-v2'), 'v2');
  delete process.env.SPK_OD_LSREMOTE_FIXTURE;
});
after(() => rmSync(tmp, { recursive: true, force: true }));

test('parseArgs reads flags and values', () => {
  assert.deepEqual(parseArgs(['skills', '--od', 'x', '--check-updates', '--json']), { _: ['skills'], od: 'x', checkUpdates: true, json: true });
});

test('frontmatter and upstream parsing', () => {
  const fm = frontmatter('---\nname: a\ndescription: |\n  long\nod:\n  mode: image\n  upstream: "https://github.com/o/r/tree/main/skills/a"\n---\n# a');
  assert.equal(fm.name, 'a');
  assert.equal(fm.od.upstream, 'https://github.com/o/r/tree/main/skills/a');
  assert.deepEqual(parseUpstream('https://github.com/o/r/tree/main/skills/a'), { url: 'https://github.com/o/r/tree/main/skills/a', repo: 'https://github.com/o/r', ref: 'main', path: 'skills/a' });
  assert.deepEqual(parseUpstream('https://github.com/o/r.git'), { url: 'https://github.com/o/r.git', repo: 'https://github.com/o/r', ref: null, path: null });
  assert.equal(parseUpstream('https://example.com/x').repo, null);
  assert.equal(upstreamOf('---\nname: b\n---\n# b\n\n## Source\n\nSee https://github.com/o/b/tree/master/b.\n').url, 'https://github.com/o/b/tree/master/b');
  assert.equal(upstreamOf('---\nname: c\n---\n# c\nno links').url, null);
});

test('itemKey groups skills, design systems and plugins', () => {
  assert.deepEqual(itemKey('skills/a/SKILL.md'), ['skills', 'a']);
  assert.equal(itemKey('skills/README.md'), null);
  assert.equal(itemKey('design-systems/_schema/x.ts'), null);
  assert.deepEqual(itemKey('design-systems/one/DESIGN.md'), ['designSystems', 'one']);
  assert.deepEqual(itemKey('plugins/_official/examples/ex1/assets/a.mp3'), ['plugins', '_official/examples/ex1']);
  assert.deepEqual(itemKey('plugins/community/c1/open-design.json'), ['plugins', 'community/c1']);
});

test('status: pinned, latest and commits behind (offline, from fetched origin/main)', () => {
  run(od, 'fetch', '-q', 'origin', 'main');
  const s = status({ od, offline: true });
  assert.equal(s.pinned, c1);
  assert.equal(s.latest, c2);
  assert.equal(s.behind, 1);
});

test('status: ls-remote path (local remote, no network)', () => {
  const s = status({ od });
  assert.equal(s.latest, c2);
  assert.equal(s.latestVia, 'ls-remote');
  assert.equal(s.behind, 1);
});

test('skills register v1: licence files, upstreams, ourCopyFrom', () => {
  process.env.SPK_OD_LSREMOTE_FIXTURE = join(FIX, 'lsremote.json');
  const reg = buildRegister({ od, root, now: '2026-11-29T00:00:00.000Z' });
  assert.deepEqual(Object.keys(reg.skills), ['alpha', 'beta', 'gamma']);
  assert.equal(reg.skills.alpha.licenceFile, 'skills/alpha/LICENSE');
  assert.equal(reg.skills.alpha.source, 'https://github.com/example-org/alpha-skills');
  assert.equal(reg.skills.alpha.ref, 'main');
  assert.equal(reg.skills.alpha.upstreamLatest, '1111111111111111111111111111111111111111');
  assert.equal(reg.skills.alpha.ourCopyFrom, c1);
  assert.equal(reg.skills.beta.upstreamFrom, 'body');
  assert.equal(reg.skills.beta.upstream, 'https://github.com/example-org/beta-skills/tree/master/beta');
  assert.equal(reg.skills.gamma.licenceFile, null);
  assert.equal(reg.skills.gamma.upstream, null);
  assert.deepEqual(reg.counts, { skills: 3, withLicenceFile: 1, withoutLicenceFile: 2, withUpstream: 2, upstreamRepos: 2, upstreamLatestKnown: 2, upstreamUnreachable: 0 });
  assert.equal(reg.skills.alpha.upstreamCheck, 'ok');
  writeRegister(reg);
  assert.ok(existsSync(join(root, REGISTER)));
});

test('skills --offline keeps the last known upstream heads', () => {
  delete process.env.SPK_OD_LSREMOTE_FIXTURE;
  const reg = buildRegister({ od, root, offline: true });
  assert.equal(reg.skills.alpha.upstreamLatest, '1111111111111111111111111111111111111111');
  assert.equal(reg.skills.alpha.refreshedAt, '2026-11-29T00:00:00.000Z');
  assert.equal(reg.skills.alpha.upstreamCheck, 'offline, last known head');
});

test('update: moves the checkout to upstream main and writes the sync log', () => {
  const r = update({ od, root, offline: true, date: '2026-11-29' });
  assert.equal(r.from, c1);
  assert.equal(r.to, c2);
  assert.equal(run(od, 'rev-parse', 'HEAD'), c2);
  assert.deepEqual(r.diff.skills, { added: ['delta'], removed: ['gamma'], changed: ['alpha'], total: 3 });
  assert.deepEqual(r.diff.designSystems, { added: ['two'], removed: [], changed: [], total: 2 });
  assert.deepEqual(r.diff.plugins, { added: [], removed: [], changed: ['_official/examples/ex1'], total: 2 });
  assert.deepEqual(r.diff.licences, { added: ['skills/delta/LICENSE.txt'], removed: [], changed: ['skills/alpha/LICENSE'] });
  const log = readFileSync(join(root, SYNC_LOG), 'utf8');
  assert.match(log, /^# OpenDesign sync log/);
  assert.match(log, new RegExp('## 2026-11-29 ' + c1.slice(0, 7) + ' to ' + c2.slice(0, 7)));
  assert.match(log, /\| Skills \| 1 \| 1 \| 1 \| 3 \|/);
  assert.match(log, /Changed: `skills\/alpha\/LICENSE`/);
  // update never commits in the checkout or anywhere else
  assert.equal(run(od, 'status', '--porcelain'), '');
});

test('update --to an older sha goes back and the newest log entry comes first', () => {
  const r = update({ od, root, offline: true, to: c1, date: '2026-11-30' });
  assert.equal(run(od, 'rev-parse', 'HEAD'), c1);
  assert.deepEqual(r.diff.skills.added, ['gamma']);
  const log = readFileSync(join(root, SYNC_LOG), 'utf8');
  assert.ok(log.indexOf('## 2026-11-30') < log.indexOf('## 2026-11-29'));
  assert.throws(() => update({ od, root, offline: true, to: 'deadbeef' }), /not found/);
});

test('skills --check-updates lists skills whose upstream moved', () => {
  run(od, 'checkout', '-q', '--detach', c2);
  process.env.SPK_OD_LSREMOTE_FIXTURE = join(FIX, 'lsremote-moved.json');
  const reg = buildRegister({ od, root });
  const ups = checkUpdates(reg);
  assert.deepEqual(ups.map((u) => u.id + ':' + u.reason), ['alpha:upstream moved', 'delta:new in register']);
  // check-updates does not rewrite the register
  const before = readFileSync(join(root, REGISTER), 'utf8');
  const logs = [];
  const orig = console.log; console.log = (s) => logs.push(s);
  try { assert.equal(main(['skills', '--check-updates', '--od', od, '--root', root]), 0); } finally { console.log = orig; }
  assert.match(logs[0], /^2 skill\(s\)/);
  assert.equal(readFileSync(join(root, REGISTER), 'utf8'), before);
  delete process.env.SPK_OD_LSREMOTE_FIXTURE;
});

test('missing checkout gives a clear error', () => {
  assert.throws(() => status({ od: join(tmp, 'nope') }), /not found .*--od/);
});
