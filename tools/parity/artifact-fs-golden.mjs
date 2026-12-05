// OD-B13: golden cases for the Rust port of the daemon's run artifact snapshot and diff
// (apps/daemon/src/run-artifact-fs.ts, with runtimes/run-artifacts.ts and artifacts/manifest.ts as
// far as the snapshot needs them, inferBaselineHtmlEntry from run-deliverable-validation.ts and the
// run.artifactPaths mapping of server.ts:12424-12433) in crates/spekin-server/src/runs/artifact_fs.rs.
// Needs the engine built (vendor/open-design/apps/daemon/dist).
//
// Each case builds a made-up project tree (Meranti Yard, fictional) on disk, takes the compiled
// daemon's synchronous snapshot, rebuilds the tree as it is after a run, snapshots again and diffs.
// The trees are recorded as they ended up on disk (every file's content, and its mtime read back in
// whole seconds and nanoseconds), so the Rust test can rebuild them in its own temp dir; paths
// under the project are written from the fixed marker <root>.
//
//   node tools/parity/artifact-fs-golden.mjs          check: exit 1 when the golden file would change
//   node tools/parity/artifact-fs-golden.mjs --write  write it again
import {
  chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync,
  statSync, symlinkSync, utimesSync, writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const dist = resolve(root, 'vendor/open-design/apps/daemon/dist');
const load = (name) => import(pathToFileURL(resolve(dist, name)).href);
const target = resolve(root, 'crates/spekin-server/src/runs/golden/artifact_fs.json');
const {
  snapshotProjectArtifacts, diffRunArtifacts, primaryArtifactChangeForRun,
  supportingAssetFilesChangedForRun, createRunArtifactBaselines,
} = await load('run-artifact-fs.js');
const { inferBaselineHtmlEntry } = await load('run-deliverable-validation.js');
const path = (await import('node:path')).default;

// server.ts:12424-12433, as the daemon maps a diff's touched paths to run.artifactPaths.
const artifactPathsOf = (cwd, touchedPaths) => touchedPaths
  .map((filePath) => path.relative(cwd, filePath))
  .map((filePath) => filePath.replaceAll('\\', '/'))
  .filter((filePath) =>
    filePath.length > 0 &&
    filePath !== '..' &&
    !filePath.startsWith('../') &&
    !path.isAbsolute(filePath),
  );

// ---- made-up trees -------------------------------------------------------------------------
const T0 = 1764900000.25; // 2025-12-05, a quarter second past
const T1 = 1764903600.5;
const T2 = 1764907200.125;
/** A file: its content (a string, or {fill: byte, len}) and mtime in seconds; opts.mode chmods it. */
const f = (content, t = T0, mode = null) => ({ content, t, mode });
const sidecar = (more = {}, drop = []) => {
  const m = { version: 1, kind: 'markdown-document', renderer: 'markdown', exports: ['md'], title: 'Meranti Yard brief', ...more };
  for (const k of drop) delete m[k];
  return JSON.stringify(m);
};
const page = (title, body = '') => '<!doctype html><html><head><title>' + title + '</title></head><body>' + body + '</body></html>\n';

const cases = [];
/** before / after: { files: {rel: f() | string}, dirs: {rel: mode|null}, links: {rel: target}, bulk: [...] } */
function add(name, before, after, opts = {}) {
  cases.push({ name, before, after, rootSuffix: opts.rootSuffix ?? '', digest: opts.digest === true });
}

const base = {
  'index.html': f(page('Meranti Yard')),
  'styles/site.css': f('body { color: #233; }\n'),
  'brief.md': f('# Meranti Yard\nBerth plan for the yard.\n'),
};

add('empty project, nothing written', { files: {} }, { files: {} });
add('root missing before and after', { files: {} }, { files: {} }, { rootSuffix: '/missing' });
add('root is a file', { files: { 'plan.txt': f('quay') } }, { files: { 'plan.txt': f('quay 2', T1) } }, { rootSuffix: '/plan.txt' });
add('first page created', { files: {} }, { files: { 'index.html': f(page('Meranti Yard')) } });
add('page edited, size changes', { files: base }, { files: { ...base, 'index.html': f(page('Meranti Yard', '<h1>Quay 4</h1>'), T1) } });
add('page edited, same size, new mtime', { files: base }, { files: { ...base, 'index.html': f(page('Meranti Yarx'), T1) } });
add('page edited, same size, same mtime (hash catches it)', { files: base }, { files: { ...base, 'index.html': f(page('Meranti Yarx')) } });
add('page touched only (mtime)', { files: base }, { files: { ...base, 'index.html': f(page('Meranti Yard'), T1) } });
add('page rewritten identically, same mtime', { files: base }, { files: { ...base } });
add('page deleted', { files: base }, { files: { 'styles/site.css': base['styles/site.css'], 'brief.md': base['brief.md'] } });
add('page renamed', { files: base }, { files: { 'home.html': base['index.html'], 'styles/site.css': base['styles/site.css'], 'brief.md': base['brief.md'] } });
add('render dependencies created and edited', { files: { ...base, 'app.js': f('console.log(1)\n') } }, { files: {
  ...base, 'app.js': f('console.log(22)\n', T1), 'styles/site.css': f('body { color: #244; }\n', T1),
  'mod.mjs': f('export {}\n', T1), 'lib/comp.tsx': f('export const A = 1\n', T1), 'lib/x.ts': f('let x = 1\n', T1),
  'lib/y.cjs': f('module.exports = 1\n', T1), 'lib/z.jsx': f('<A/>\n', T1), 'lib/w.JS': f('w\n', T1),
} });
add('stylesheet touched only', { files: base }, { files: { ...base, 'styles/site.css': f('body { color: #233; }\n', T1) } });
add('stylesheet same size same mtime, new content', { files: base }, { files: { ...base, 'styles/site.css': f('body { color: #234; }\n') } });
add('images created', { files: base }, { files: { ...base,
  'img/hero.png': f('PNG hero', T1), 'img/crane.jpg': f('JPG', T1), 'img/BERTH.JPEG': f('JPEG', T1), 'img/a.gif': f('GIF', T1),
  'img/b.webp': f('WEBP', T1), 'img/c.avif': f('AVIF', T1), 'img/logo.svg': f('<svg/>', T1), 'img/raw.tiff': f('TIFF', T1),
} });
add('video and audio created, one edited', { files: { 'media/tour.mp4': f('MP4') } }, { files: {
  'media/tour.mp4': f('MP4 v2', T1), 'media/walk.mov': f('MOV', T1), 'media/loop.webm': f('WEBM', T1),
  'media/horn.mp3': f('MP3', T1), 'media/bell.wav': f('WAV', T1), 'media/note.m4a': f('M4A', T1), 'media/x.ogg': f('OGG', T1),
} });
add('DESIGN.md created', { files: base }, { files: { ...base, 'DESIGN.md': f('# Meranti design\n', T1) } });
add('design.md in a subfolder edited', { files: { 'systems/yard/design.md': f('# v1\n') } }, { files: { 'systems/yard/design.md': f('# v2\n', T1) } });
add('DESIGN.md touched only', { files: { 'DESIGN.md': f('# d\n') } }, { files: { 'DESIGN.md': f('# d\n', T1) } });
add('design-ish names that are not DESIGN.md', { files: {} }, { files: { 'my-design.md': f('x', T1), 'DESIGN.MD': f('upper', T1), 'docs/Design.Md': f('mixed', T1), 'design.md.bak': f('bak', T1) } });
// No two names in one tree may differ only by case: macOS disks fold case, Linux (CI) does not.
add('preview modules', { files: { 'preview/index.html': f(page('shell')) } }, { files: {
  'preview/index.html': f(page('shell 2'), T1), 'preview/colors.html': f(page('colors'), T1), 'preview/type.htm': f(page('type'), T1),
  'ds/preview/buttons.html': f(page('buttons'), T1), 'preview/sub/deep.html': f(page('deep'), T1), 'kit/PREVIEW/Upper.HTML': f(page('upper'), T1),
  'previews/x.html': f(page('x'), T1),
} });
add('valid manifest sidecar makes a markdown export an artifact', { files: base }, { files: { ...base,
  'exports/brief.md': f('# Export\n', T1), 'exports/brief.md.artifact.json': f(sidecar(), T1),
} });
add('manifest-backed export edited', { files: { 'notes.md': f('a'), 'notes.md.artifact.json': f(sidecar()) } }, { files: { 'notes.md': f('ab', T1), 'notes.md.artifact.json': f(sidecar()) } });
add('manifest-backed export, same size same mtime new content', { files: { 'notes.md': f('aa'), 'notes.md.artifact.json': f(sidecar()) } }, { files: { 'notes.md': f('ab'), 'notes.md.artifact.json': f(sidecar()) } });
add('sidecar appears for an existing file', { files: { 'notes.md': f('a') } }, { files: { 'notes.md': f('a'), 'notes.md.artifact.json': f(sidecar(), T1) } });
add('sidecar removed from an existing export', { files: { 'notes.md': f('a'), 'notes.md.artifact.json': f(sidecar()) } }, { files: { 'notes.md': f('a') } });

const sidecarVariants = [
  ['bad json', '{"version":1,'],
  ['version 2', sidecar({ version: 2 })],
  ['version "1"', sidecar({ version: '1' })],
  ['version 1.0 text', sidecar().replace('"version":1', '"version":1.0')],
  ['kind not allowed', sidecar({ kind: 'spreadsheet' })],
  ['kind missing', sidecar({}, ['kind'])],
  ['renderer not allowed', sidecar({ renderer: 'pdf' })],
  ['exports empty', sidecar({ exports: [] })],
  ['exports bad value', sidecar({ exports: ['md', 'docx'] })],
  ['exports not array', sidecar({ exports: 'md' })],
  ['status ok', sidecar({ status: 'streaming' })],
  ['status bad', sidecar({ status: 'done' })],
  ['status null', sidecar({ status: null })],
  ['primary true', sidecar({ primary: true })],
  ['primary relative', sidecar({ primary: 'a/b.md' })],
  ['primary absolute', sidecar({ primary: '/etc/x' })],
  ['primary drive', sidecar({ primary: 'C:\\x' })],
  ['primary false', sidecar({ primary: false })],
  ['supporting ok', sidecar({ supportingFiles: ['img/a.png', 'b\\c.css'] })],
  ['supporting traversal', sidecar({ supportingFiles: ['../x'] })],
  ['supporting dotdot inside name', sidecar({ supportingFiles: ['a..b'] })],
  ['supporting dot segment', sidecar({ supportingFiles: ['./a'] })],
  ['supporting empty string', sidecar({ supportingFiles: [''] })],
  ['supporting only slashes', sidecar({ supportingFiles: ['//'] })],
  ['supporting not array', sidecar({ supportingFiles: 'a' })],
  ['supporting too many', sidecar({ supportingFiles: Array.from({ length: 129 }, (_, i) => 'f' + i) })],
  ['supporting 128', sidecar({ supportingFiles: Array.from({ length: 128 }, (_, i) => 'f' + i) })],
  ['supporting nul', sidecar({ supportingFiles: ['a\u0000b'] })],
  ['supporting 261 long', sidecar({ supportingFiles: ['a'.repeat(261)] })],
  ['title empty', sidecar({ title: '' })],
  ['title 200 emoji units', sidecar({ title: '\u{1F6A2}'.repeat(100) })],
  ['title 201 units', sidecar({ title: '\u{1F6A2}'.repeat(100) + 'x' })],
  ['title number', sidecar({ title: 5 })],
  ['title missing', sidecar({}, ['title'])],
  ['sourceSkillId empty', sidecar({ sourceSkillId: '' })],
  ['sourceSkillId long', sidecar({ sourceSkillId: 's'.repeat(129) })],
  ['designSystemId null', sidecar({ designSystemId: null })],
  ['designSystemId number', sidecar({ designSystemId: 7 })],
  ['metadata object', sidecar({ metadata: { yard: 'Meranti', n: 1.5e-7, list: [1, 'two'] } })],
  ['metadata array', sidecar({ metadata: [1] })],
  ['metadata null', sidecar({ metadata: null })],
  ['metadata 16 KiB', sidecar({ metadata: { s: 'x'.repeat(16384 - 8) } })],
  ['metadata over 16 KiB', sidecar({ metadata: { s: 'x'.repeat(16384 - 7) } })],
  ['metadata escapes count', sidecar({ metadata: { s: '\n'.repeat(8000) + '\u00e9'.repeat(100) } })],
  ['entry given', sidecar({ entry: 'exports/brief.md' })],
  ['entry blank', sidecar({ entry: '   ' })],
  ['entry traversal', sidecar({ entry: '../brief.md' })],
  ['entry absolute', sidecar({ entry: '/brief.md' })],
  ['entry padded absolute', sidecar({ entry: ' /brief.md ' })],
  ['entry nbsp padded', sidecar({ entry: '\u00a0\ufeffbrief.md\u2028' })],
  ['entry number', sidecar({ entry: 3 })],
  ['top level array', '[1]'],
  ['top level null', 'null'],
  ['bom', '\ufeff' + sidecar()],
  ['duplicate keys, last wins', sidecar().replace('{', '{"kind":"nope",')],
  ['whitespace around', '\n  ' + sidecar() + '  \n'],
  ['trailing garbage', sidecar() + 'x'],
];
for (let at = 0; at < sidecarVariants.length; at += 12) {
  const files = { 'index.html': f(page('Meranti Yard')) };
  const afterFiles = { ...files };
  sidecarVariants.slice(at, at + 12).forEach(([label, raw], i) => {
    const name = 'docs/v' + String(at + i).padStart(2, '0') + '-' + label.replace(/[^a-z0-9]+/gi, '-') + '.md';
    afterFiles[name] = f('# ' + label + '\n', T1);
    afterFiles[name + '.artifact.json'] = f(raw, T1);
  });
  add('manifest sidecar variants ' + (at / 12 + 1), { files }, { files: afterFiles });
}
add('sidecar edge files', { files: {} }, {
  files: {
    'page.html': f(page('p'), T1), 'page.html.artifact.json': f(sidecar(), T1),
    'orphan.md.artifact.json': f(sidecar(), T1),
    'upper.md': f('u', T1), 'UPPER-ONLY.md.ARTIFACT.JSON': f(sidecar(), T1),
    'dirside.md': f('d', T1),
    'dirside.md.artifact.json/inner.html': f(page('inner'), T1),
    'locked.md': f('l', T1), 'locked.md.artifact.json': f(sidecar(), T1, 0o000),
    'twice.md.artifact.json.artifact.json': f(sidecar(), T1),
  },
});
add('dot entries', { files: { '.git/HEAD': f('ref') } }, { files: {
  '.git/HEAD': f('ref 2', T1), '.git/x.html': f(page('git'), T1), '.vscode/a.html': f(page('vs'), T1), '.hidden/deep/b.png': f('png', T1),
  '.html': f(page('dotfile'), T1), '.env': f('K=V', T1), '.DS_Store': f('ds', T1), 'sub/.css': f('dot css', T1), 'sub/..css': f('dotdot css', T1),
} });
add('ignored directories', { files: {} }, { files: {
  'node_modules/pkg/index.html': f(page('nm'), T1), 'a/node_modules/x.js': f('x', T1), 'dist/index.html': f(page('dist'), T1),
  'build/b.css': f('b', T1), '.next/n.html': f('n', T1), '.cache/c.png': f('c', T1), '.turbo/t.js': f('t', T1), '.tmp/t.html': f('t', T1),
  'sub/Dist/kept.html': f(page('kept'), T1), 'sub/BUILD/kept.css': f('kept', T1), 'deep/er/dist/no.html': f('no', T1),
  'dist.html': f(page('file named dist'), T1), 'node_modules.md': f('file', T1),
} });
add('deep nesting', { files: { 'a/b/c/d/e/f/g.html': f(page('g')) } }, { files: {
  'a/b/c/d/e/f/g.html': f(page('g2'), T1), 'a/b/c/d/e/f/h.css': f('h', T1), 'a/b/c/x.md': f('x', T1), 'a/b/y.svg': f('<svg/>', T1),
} });
const MiB = 1024 * 1024;
add('large media: over 1 MiB is not hashed', { files: {
  'media/exact.png': f({ fill: 0x41, len: MiB }), 'media/big.png': f({ fill: 0x42, len: MiB + 1 }),
} }, { files: {
  'media/exact.png': f({ fill: 0x43, len: MiB }), 'media/big.png': f({ fill: 0x44, len: MiB + 1 }),
} });
add('large media rewritten, same size, new mtime', { files: { 'media/big.mp4': f({ fill: 0x45, len: MiB + 7 }) } }, { files: { 'media/big.mp4': f({ fill: 0x46, len: MiB + 7 }, T1) } });
add('large media grows', { files: { 'media/big.mp4': f({ fill: 0x45, len: MiB + 7 }) } }, { files: { 'media/big.mp4': f({ fill: 0x45, len: MiB + 9 }) } });
add('large untracked file', { files: { 'dump.bin': f({ fill: 0x30, len: MiB + 3 }) } }, { files: { 'dump.bin': f({ fill: 0x31, len: MiB + 3 }) } });
add('other files only', { files: { 'README.md': f('# readme\n'), 'data/berths.json': f('[]') } }, { files: {
  'README.md': f('# readme v2\n', T1), 'data/berths.json': f('[1]', T1), 'report.docx': f('DOCX', T1), 'PROMPTS.md': f('p', T1), 'Makefile': f('all:', T1),
} });
add('other file same size same mtime rewrite goes unseen', { files: { 'notes.txt': f('abc') } }, { files: { 'notes.txt': f('abd') } });
add('unreadable page', { files: { 'index.html': f(page('a')) } }, { files: { 'index.html': f(page('b'), T1, 0o000) } });
add('unreadable other file', { files: { 'secret.txt': f('a', T0, 0o000) } }, { files: { 'secret.txt': f('b', T1, 0o000) } });
add('unreadable directory', { files: { 'locked/a.html': f(page('a')) }, dirs: { locked: 0o000 } }, { files: { 'locked/a.html': f(page('a')), 'open.html': f(page('o'), T1) }, dirs: { locked: 0o000 } });
add('symlinks are skipped', { files: { 'real/a.html': f(page('a')) } }, { files: { 'real/a.html': f(page('a')) }, links: { 'link.html': 'real/a.html', 'linkdir': 'real', 'dangling.png': 'nope.png' } });
add('sort order of names', { files: {} }, { files: {
  'c.html': f('c', T1), 'B.html': f('B', T1), 'a.html': f('a', T1), '_x.html': f('_', T1), '10.html': f('10', T1), '9.html': f('9', T1),
  '\u00e9t\u00e9.html': f('e', T1), 'Z/z.html': f('z', T1), 'a-b.html': f('ab', T1), 'a.b.html': f('a.b', T1), '~t.html': f('~', T1),
} });
add('backslashes in names', { files: {} }, { files: { 'preview\\x.html': f('px', T1), 'sub\\DESIGN.md': f('d', T1), 'a\\b.css': f('c', T1), 'one\\root.html': f('r', T1) } });
add('root given with a trailing slash', { files: base }, { files: { ...base, 'index.html': f(page('Meranti Yard v2'), T1) } }, { rootSuffix: '/' });
add('root given through sub/..', { files: { ...base, 'sub/keep.txt': f('k') } }, { files: { ...base, 'sub/keep.txt': f('k'), 'about.html': f(page('about'), T1) } }, { rootSuffix: '/sub/..' });
add('root given through ./', { files: base }, { files: { ...base, 'brief.md': f('changed', T1) } }, { rootSuffix: '/./' });
add('odd names', { files: {} }, { files: {
  'x.': f('x', T1), 'noext': f('n', T1), 'archive.tar.gz': f('t', T1), 'photo.PNG': f('P', T1), 'clip.MoV': f('m', T1),
  'style.CSS': f('c', T1), 'a.html.txt': f('t', T1), 'b.txt.html': f('h', T1), 'page.HTM': f('h', T1), '..html': f('h', T1),
} });
add('sub-millisecond mtimes', { files: {
  'a.html': f('a', 1764900000.123456), 'b.html': f('b', 1764900123.987654321), 'c.css': f('c', 1700000000.0000005),
  'd.txt': f('d', 1000000000.001), 'e.png': f('e', 0.5), 'f.md': f('f', 1764900000.9999999),
} }, { files: {
  'a.html': f('a', 1764900000.123457), 'b.html': f('b', 1764900123.987654321), 'c.css': f('c', 1700000000.0000015),
  'd.txt': f('d', 1000000000.002), 'e.png': f('e', 0.75), 'f.md': f('f', 1764900001.0000001),
} });
add('mtimes near 1970', { files: { 'old.html': f('o', 1.25), 'old.txt': f('t', 86400.5) } }, { files: { 'old.html': f('o', 1.5), 'old.txt': f('t', 86400.5) } });
add('file replaced by a directory', { files: { 'site.html': f(page('site')) } }, { files: { 'site.html/index.html': f(page('site'), T1) } });
add('directory replaced by a file', { files: { 'site/index.html': f(page('site')) } }, { files: { 'site': f('now a file', T1) } });
add('empty directories', { files: { 'a.html': f('a') }, dirs: { 'empty': null, 'nested/empty': null } }, { files: { 'a.html': f('a') }, dirs: { 'empty': null, 'nested/empty': null, 'more': null } });
add('DESIGN.md under node_modules is skipped', { files: {} }, { files: { 'node_modules/ds/DESIGN.md': f('d', T1), 'node_modules/ds/preview/a.html': f('a', T1) } });
add('Meranti Yard iteration', { files: {
  'index.html': f(page('Meranti Yard', '<main>berths</main>')), 'assets/app.js': f('init()\n'), 'assets/site.css': f('main{}\n'),
  'assets/hero.webp': f('WEBP1'), 'DESIGN.md': f('# Meranti\n'), 'preview/index.html': f(page('ds')), 'brief.md': f('# brief\n'),
}, }, { files: {
  'index.html': f(page('Meranti Yard', '<main>berths and cranes</main>'), T2), 'assets/app.js': f('init()\n', T2), 'assets/site.css': f('main{gap:1}\n', T2),
  'assets/hero.webp': f('WEBP2', T2), 'assets/crane.png': f('PNG', T2), 'DESIGN.md': f('# Meranti\n'), 'preview/index.html': f(page('ds')),
  'preview/colors.html': f(page('colors'), T2), 'brief.md': f('# brief v2\n', T2), 'cranes.html': f(page('cranes'), T2),
} });
// The walk's caps: 5000 tracked files and 5000 other files. These record their snapshots as a count
// and a sha1 of the snapshot's JSON text, to keep the golden file small.
add('other-file cap reached', { files: { 'index.html': f(page('a')) }, bulk: [['notes', 'n', '.txt', 5002, 'n', T0]] },
  { files: { 'index.html': f(page('b'), T1), 'zz/late.html': f('late', T1) }, bulk: [['notes', 'n', '.txt', 5002, 'n', T0]] }, { digest: true });
add('tracked-file cap reached', { files: { 'a.md': f('a') }, bulk: [['pages', 'p', '.css', 5001, 'p', T0]] },
  { files: { 'a.md': f('a2', T1), 'b.html': f('b', T1) }, bulk: [['pages', 'p', '.css', 5001, 'p', T0]] }, { digest: true });
add('both caps reached', { files: {}, bulk: [['a', 'h', '.html', 5000, 'h', T0], ['b', 'o', '.txt', 5000, 'o', T0]] },
  { files: { 'c/late.html': f('late', T1), 'b0.html': f('x', T1) }, bulk: [['a', 'h', '.html', 5000, 'h', T0], ['b', 'o', '.txt', 5000, 'o', T0]] }, { digest: true });

// ---- build, run, record ---------------------------------------------------------------------
const tmp = mkdtempSync(join(tmpdir(), 'artifact-fs-'));
const real = join(tmp, 'p');

function unlockAll(dir) {
  if (!existsSync(dir)) return;
  const st = lstatSync(dir);
  if (!st.isDirectory()) return;
  chmodSync(dir, 0o755);
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const s = lstatSync(full);
    if (s.isDirectory()) unlockAll(full);
    else if (!s.isSymbolicLink()) chmodSync(full, 0o644);
  }
}
function wipe() {
  unlockAll(real);
  rmSync(real, { recursive: true, force: true });
}
const bytesOf = (content) => typeof content === 'string' ? Buffer.from(content, 'utf8') : Buffer.alloc(content.len, content.fill);
const readBack = (full) => {
  const ns = statSync(full, { bigint: true }).mtimeNs;
  let sec = ns / 1000000000n;
  let nsec = ns % 1000000000n;
  if (nsec < 0n) { nsec += 1000000000n; sec -= 1n; }
  return [Number(sec), Number(nsec)];
};
/** Builds a tree under real (wiped first) and returns it as recorded. */
function build(spec) {
  wipe();
  mkdirSync(real, { recursive: true });
  const rec = { files: [], dirs: [], links: [], bulk: [] };
  for (const rel of Object.keys(spec.dirs ?? {})) mkdirSync(join(real, rel), { recursive: true });
  for (const [rel, raw] of Object.entries(spec.files)) {
    const file = typeof raw === 'string' ? f(raw) : raw;
    const full = join(real, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, bytesOf(file.content));
    utimesSync(full, file.t, file.t);
    rec.files.push([rel, file.content, ...readBack(full), file.mode]);
  }
  for (const [dir, prefix, ext, count, content, t] of spec.bulk ?? []) {
    mkdirSync(join(real, dir), { recursive: true });
    let stamp = null;
    for (let i = 0; i < count; i += 1) {
      const full = join(real, dir, prefix + String(i).padStart(5, '0') + ext);
      writeFileSync(full, content);
      utimesSync(full, t, t);
      const got = readBack(full);
      if (stamp && (got[0] !== stamp[0] || got[1] !== stamp[1])) throw new Error('bulk mtimes differ');
      stamp = got;
    }
    rec.bulk.push([dir, prefix, ext, count, content, ...stamp]);
  }
  for (const [rel, to] of Object.entries(spec.links ?? {})) {
    symlinkSync(to, join(real, rel));
    rec.links.push([rel, to]);
  }
  for (const [rel, file] of Object.entries(spec.files)) {
    if (typeof file !== 'string' && file.mode !== null) chmodSync(join(real, rel), file.mode);
  }
  const dirModes = Object.entries(spec.dirs ?? {}).sort((a, b) => b[0].length - a[0].length);
  for (const [rel, mode] of dirModes) {
    rec.dirs.push([rel, mode]);
    if (mode !== null) chmodSync(join(real, rel), mode);
  }
  rec.dirs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return rec;
}

const MARK = '<root>';
const mask = (p) => {
  if (p === real) return MARK;
  if (!p.startsWith(real + '/')) throw new Error('outside the root: ' + p);
  return MARK + p.slice(real.length);
};
const snapText = (snap) => JSON.stringify([...snap].map(([key, fp]) => [mask(key), fp]));
const complete = (snap) => diffRunArtifacts(snap, snap).filesWrittenUnknown !== true;
const maskDiff = (diff) => ({
  ...diff,
  touchedPaths: diff.touchedPaths.map(mask),
  contentTouchedPaths: diff.contentTouchedPaths.map(mask),
  renderDependencyTouchedPaths: diff.renderDependencyTouchedPaths.map(mask),
});
const primaryInputs = [
  [null, false, undefined, false], ['prototype', true, undefined, false], ['prototype', false, 'chat', false],
  ['live_artifact', true, undefined, false], ['slide_deck', false, undefined, false], ['template', true, undefined, false],
  ['image', false, undefined, false], ['video', true, undefined, false], ['audio', false, undefined, false],
  ['other', true, undefined, false], ['design_system', true, undefined, false], ['prototype', true, 'ask', false],
  ['prototype', true, 'plan', false], ['prototype', true, undefined, true],
];
const supportingKinds = [null, 'prototype', 'live_artifact', 'slide_deck', 'template', 'image', 'other'];

const out = [];
for (const c of cases) {
  const given = real + c.rootSuffix;
  const beforeTree = build(c.before);
  const before = snapshotProjectArtifacts(given);
  const afterTree = build(c.after);
  const after = snapshotProjectArtifacts(given);
  const diff = diffRunArtifacts(before, after);
  const snapOut = (snap) => {
    const text = snapText(snap);
    return c.digest ? { count: snap.size, sha1: createHash('sha1').update(text).digest('hex') } : JSON.parse(text);
  };
  const expected = {
    before: snapOut(before),
    beforeComplete: complete(before),
    after: snapOut(after),
    afterComplete: complete(after),
    diff: maskDiff(diff),
    reverse: maskDiff(diffRunArtifacts(after, before)),
    // Against a snapshot no scan made (the daemon's WeakMap has no coverage for it); left out
    // where the after tree holds thousands of files.
    fromUnscanned: c.digest ? null : maskDiff(diffRunArtifacts(new Map(), after)),
    artifactPaths: artifactPathsOf(given, diff.touchedPaths),
    baselineEntryBefore: inferBaselineHtmlEntry(given, before.keys()) ?? null,
    baselineEntryAfter: inferBaselineHtmlEntry(given, after.keys()) ?? null,
    primary: primaryInputs.map(([projectKind, hadExistingArtifacts, interactionMode, clarificationRequested]) =>
      primaryArtifactChangeForRun({ diff, projectKind, hadExistingArtifacts, interactionMode, clarificationRequested }) ?? null),
    supporting: supportingKinds.map((kind) => supportingAssetFilesChangedForRun(diff, kind) ?? null),
  };
  out.push({ name: c.name, rootSuffix: c.rootSuffix, digest: c.digest, before: beforeTree, after: afterTree, expected });
}
wipe();
rmSync(tmp, { recursive: true, force: true });

// Path-only cases for inferBaselineHtmlEntry and the artifactPaths mapping (absolute paths only, so
// the answer does not depend on the process's working directory).
const pathInputs = [
  ['/meranti/yard', ['/meranti/yard/index.html', '/meranti/yard/a/b.html', '/meranti/yard/x.htm']],
  ['/meranti/yard/', ['/meranti/yard/about.HTML', '/meranti/yard//deep//c.html', '/meranti/yard/./d.css']],
  ['/meranti/yard', ['/meranti/other/x.html', '/meranti/yard', '/meranti/yard/../yard/e.html', '/meranti/yardx/f.html']],
  ['/meranti/yard', ['/meranti/yard/one.htm']],
  ['/meranti/yard', ['/meranti/yard/one.html', '/meranti/yard/two.html']],
  ['/meranti/yard', ['/meranti/yard/Index.html', '/meranti/yard/index.html.bak']],
  ['/meranti/yard', ['/meranti/yard/a\\b.html', '/meranti/yard/..x.html', '/meranti/yard/../yard2/g.html']],
  ['/', ['/index.html', '/a/b.html', '/']],
  ['/meranti/yard/sub/..', ['/meranti/yard/index.html', '/meranti/yard/sub/s.html']],
  ['/meranti//yard', ['/meranti/yard/k.html', '/meranti/yard/']],
  ['/meranti/yard', []],
  ['/meranti/yard', ['/meranti/yard/..html', '/meranti/yard/.html', '/meranti/yard/...html']],
  ['/a/b/c', ['/a/x/y.html', '/a/b/c/d/e.html', '/a/b/cd.html', '/a', '/']],
];
const paths = pathInputs.map(([cwd, list]) => ({
  cwd, paths: list,
  artifactPaths: artifactPathsOf(cwd, list),
  baselineEntry: inferBaselineHtmlEntry(cwd, list) ?? null,
}));

// createRunArtifactBaselines: a sequence of calls on one registry with a small cap; each step
// records what came back. A snapshot is named by its size.
const ops = [
  ['remember', 'r1', '/p/a', 1], ['remember', 'r2', '/p/b', 2], ['peek', 'r1'], ['remember', 'r3', '/p/a', 3],
  ['peek', 'r1'], ['peek', 'r3'], ['peek', 'r2'], ['take', 'r2'], ['take', 'r2'], ['remember', 'r4', '/p/c', 0],
  ['remember', 'r5', '/p/d', 1], ['peek', 'r1'], ['peek', 'r3'], ['remember', 'r3', '/p/a', 2], ['peek', 'r3'],
  ['remember', 'r6', '/p/c', 1], ['peek', 'r4'], ['take', 'r6'], ['take', 'missing'], ['peek', 'r5'],
];
const registry = createRunArtifactBaselines(3);
const fakeSnap = (n) => new Map(Array.from({ length: n }, (_, i) => ['/x/' + i, { size: i, mtimeMs: 0, hash: null }]));
const baselines = ops.map(([op, id, cwd, n]) => {
  if (op === 'remember') { registry.remember(id, cwd, fakeSnap(n)); return { op, id, cwd, snapshotSize: n, result: null }; }
  const got = registry[op](id);
  return { op, id, result: got ? { cwd: got.cwd, contended: got.contended, snapshotSize: got.before.size } : null };
});

const text = JSON.stringify({
  about: 'Written by tools/parity/artifact-fs-golden.mjs from the compiled daemon (OD-B13): run-artifact-fs.ts snapshots and diffs of made-up Meranti Yard trees.',
  root: MARK,
  cases: out,
  paths,
  baselines,
}) + '\n';
if (process.argv.includes('--write')) {
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, text);
  console.log('artifact-fs-golden: wrote ' + out.length + ' tree cases, ' + paths.length + ' path cases, ' + baselines.length + ' registry steps (' + text.length + ' bytes)');
  process.exit(0);
}
let now = '';
try { now = readFileSync(target, 'utf8'); } catch {}
const same = now === text;
console.log('artifact-fs-golden: ' + out.length + ' tree cases, ' + paths.length + ' path cases; ' + (same ? 'golden current' : 'differs from the daemon: ' + target));
process.exit(same ? 0 : 1);
