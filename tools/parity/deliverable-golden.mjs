// Golden cases for the Rust port of the daemon's end-of-run deliverable check
// (validateRunDeliverable and validateProjectDeliverable, run-deliverable-validation.ts;
// validateChatRunDeliverable and runTouchedArtifactPaths, runtimes/chat-run-records.ts;
// findTouchedLinkedPage, artifacts/linked-page-delivery.ts) in
// crates/spekin-server/src/runs/deliverable.rs. Every project folder here is made up (Meranti Yard);
// each case is built in a fresh temporary folder and the expected answer is the compiled daemon's,
// written as the daemon's JSON.stringify of it.
//
//   node tools/parity/deliverable-golden.mjs           check: exit 1 when the golden would change
//   node tools/parity/deliverable-golden.mjs --write   write it again
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const dist = resolve(root, 'vendor/open-design/apps/daemon/dist');
const target = resolve(root, 'crates/spekin-server/src/runs/golden/deliverable.json');
const validation = await import(pathToFileURL(join(dist, 'run-deliverable-validation.js')).href);
const records = await import(pathToFileURL(join(dist, 'runtimes/chat-run-records.js')).href);

// Files are written relative to the case's temporary root: projects live under projects/<id>.
// A file is { path, text, pad?, mode? } (pad: that many spaces after text), { path, link } (a
// symbolic link to link) or { path, dir: true }. "{root}" in any input string is the root.
const cases = [];
const P = 'projects/meranti-yard/';
const f = (path, text = '<!doctype html><title>Meranti Yard</title>', more = {}) => ({ path: P + path, text, ...more });
const page = (path, links = [], extra = '') =>
  f(path, '<!doctype html><html><head><title>Meranti Yard</title></head><body>' + links.map((h) => '<a href="' + h + '">go</a>').join('') + extra + '</body></html>');
const base = { projectId: 'meranti-yard', runStatus: 'succeeded', artifactCount: 1 };
const run = (name, files, input = {}) => cases.push({ name, call: 'run', files, input: { ...base, ...input } });
const project = (name, files, input = {}) => cases.push({ name, call: 'project', files, input: { projectId: 'meranti-yard', ...input } });
const chat = (name, files, input = {}) => cases.push({ name, call: 'chat', files, input: { ...base, ...input } });
const touched = (name, run) => cases.push({ name, call: 'touched', files: [], input: { run } });
const baseline = (name, paths) => cases.push({ name, call: 'baseline', files: [], input: { projectRoot: '{root}/' + P.slice(0, -1), paths } });
const proto = { kind: 'prototype' };

// Plain projects, entry inferred from the folder.
run('no project folder', []);
run('empty project folder', [{ path: P.slice(0, -1), dir: true }]);
run('one index.html', [f('index.html')]);
run('index.html among other pages', [f('index.html'), f('about.html'), f('pages/team.html')]);
run('two root pages, no index', [f('quay.html'), f('berth.html')]);
run('one root page not named index', [f('yard-plan.html'), f('notes.md', '# notes')]);
run('one nested page only', [f('pages/yard.html')]);
run('two nested pages only', [f('pages/yard.html'), f('pages/quay.html')]);
run('uppercase INDEX.HTML is not the index', [f('INDEX.HTML'), f('other.htm')]);
run('one .htm page', [f('yard.htm')]);
run('images only, one', [f('hero.png', 'png')]);
run('images only, two', [f('hero.png', 'png'), f('crane.jpg', 'jpg')]);
run('video only', [f('walkthrough.mp4', 'mp4')]);
run('audio only', [f('briefing.mp3', 'mp3')]);
run('markdown only', [f('README.md', '# Meranti Yard')]);
run('DESIGN.md beside index.html', [f('DESIGN.md', '# Design'), f('index.html')]);
run('DESIGN.md alone', [f('DESIGN.md', '# Design')]);
run('a sketch- image', [f('sketch-1.png', 'png')]);
run('build folders, dotfiles and manifests are not files', [f('node_modules/pkg/index.html'), f('dist/index.html'), f('.hidden.html'), f('index.html.artifact.json', '{}'), f('yard.html')]);
run('only build folders', [f('dist/index.html'), f('Node_Modules/a.html')]);
run('deck-like html', [f('deck.html', '<!doctype html><section class="slide">1</section><section class="slide">2</section>')], { projectMetadata: { kind: 'deck' } });

// Run status and artifact count gates.
run('failed run', [f('index.html')], { runStatus: 'failed' });
run('canceled run', [f('index.html')], { runStatus: 'canceled' });
run('running run', [f('index.html')], { runStatus: 'running' });
run('artifactCount 0 with files present', [f('index.html')], { artifactCount: 0 });
run('artifactCount negative', [f('index.html')], { artifactCount: -2 });
run('artifactCount Infinity', [f('index.html')], { artifactCount: 'Infinity' });
run('artifactCount fractional', [f('index.html')], { artifactCount: 0.5 });
run('failed run with no project', [], { runStatus: 'failed', projectId: null });
run('no project id', [f('index.html')], { projectId: null });
run('unsafe project id', [f('index.html')], { projectId: 'meranti yard' });
run('dot project id', [], { projectId: '..' });

// Project kinds.
run('prototype with index', [f('index.html')], { projectMetadata: proto });
run('prototype with markdown only', [f('README.md', '# x')], { projectMetadata: proto });
run('template with one nested page', [f('t/one.html')], { projectMetadata: { kind: 'template' } });
run('image kind, one image among others', [f('hero.png', 'png'), f('notes.md', '# n')], { projectMetadata: { kind: 'image' } });
run('image kind, two images', [f('hero.png', 'png'), f('crane.webp', 'webp')], { projectMetadata: { kind: 'image' } });
run('image kind, html entry', [f('index.html'), f('hero.png', 'png')], { projectMetadata: { kind: 'image' } });
run('video kind, video among others', [f('walkthrough.mov', 'mov'), f('script.md', '# s')], { projectMetadata: { kind: 'video' } });
run('video kind, html only', [f('index.html')], { projectMetadata: { kind: 'video' } });
run('video kind, HyperFrames model, html', [f('index.html')], { projectMetadata: { kind: 'video', videoModel: 'hyperframes-html' } });
run('video kind, hyperframes intent, html', [f('comp.html'), f('notes.md', '#')], { projectMetadata: { kind: 'video', intent: 'hyperframes' } });
run('audio kind', [f('track.wav', 'wav'), f('cover.png', 'png')], { projectMetadata: { kind: 'audio' } });
run('brand kind, pdf beside DESIGN.md', [f('brand.pdf', 'pdf'), f('DESIGN.md', '# d')], { projectMetadata: { kind: 'brand' } });
run('brand kind, DESIGN.md only', [f('DESIGN.md', '# d')], { projectMetadata: { kind: 'brand' } });
run('deck kind, pptx beside notes', [f('deck.pptx', 'pptx'), f('notes.md', '# n')], { projectMetadata: { kind: 'deck' } });
run('other kind, image', [f('hero.png', 'png')], { projectMetadata: { kind: 'other' } });
run('unknown kind', [f('hero.png', 'png'), f('a.md', '#')], { projectMetadata: { kind: 'poster' } });
run('motion-design picks its one html', [f('scene/motion.html'), f('a.md', '#'), f('b.md', '#')], { projectMetadata: { intent: 'motion-design' } });
run('motion-design with two html', [f('scene/a.html'), f('scene/b.html')], { projectMetadata: { intent: 'motion-design' } });

// metadata.entryFile.
run('entryFile present', [f('index.html'), f('pages/home.html')], { projectMetadata: { entryFile: 'pages/home.html' } });
run('entryFile missing on disk', [f('index.html')], { projectMetadata: { entryFile: 'pages/home.html' } });
run('entryFile with backslashes and spaces', [f('pages/home.html')], { projectMetadata: { entryFile: ' pages\\home.html\n' } });
run('entryFile escaping the project', [f('index.html')], { projectMetadata: { entryFile: '../other/index.html' } });
run('entryFile absolute', [f('index.html')], { projectMetadata: { entryFile: '/index.html' } });
run('entryFile with a dot segment', [f('index.html')], { projectMetadata: { entryFile: './index.html' } });
run('entryFile not a string', [f('index.html')], { projectMetadata: { entryFile: 7 } });
run('entryFile of the wrong kind', [f('brief.md', '#'), f('index.html')], { projectMetadata: { kind: 'prototype', entryFile: 'brief.md' } });
run('entryFile an ignored file', [f('dist/app.html'), f('index.html')], { projectMetadata: { entryFile: 'dist/app.html' } });

// touchedPaths.
run('entry touched', [f('index.html'), f('notes.md', '#')], { touchedPaths: ['index.html'] });
run('touchedPaths empty', [f('index.html')], { touchedPaths: [] });
run('only a non-artifact touched', [f('index.html'), f('notes.md', '#')], { touchedPaths: ['notes.md', 'styles.css'] });
run('touched path absolute inside', [f('index.html')], { touchedPaths: ['{root}/' + P + 'index.html'] });
run('touched path with dot segments', [f('index.html')], { touchedPaths: ['./pages/../index.html'] });
run('touched path outside', [f('index.html')], { touchedPaths: ['../other/index.html', '', '{root}/elsewhere/index.html'] });
run('failed run with touched entry', [f('index.html')], { runStatus: 'failed', touchedPaths: ['index.html'] });

// Linked pages of a prototype.
run('linked page touched', [page('index.html', ['about.html']), page('about.html')], { projectMetadata: proto, touchedPaths: ['about.html'] });
run('linked page two hops', [page('index.html', ['pages/a.html']), page('pages/a.html', ['b.html']), page('pages/b.html')], { projectMetadata: proto, touchedPaths: ['pages/b.html'] });
run('linked page up a folder', [page('index.html', ['pages/a.html']), page('pages/a.html', ['../c.html']), page('c.html')], { projectMetadata: proto, touchedPaths: ['c.html'] });
run('linked page with query and fragment', [page('index.html', ['about.html?tab=1#top']), page('about.html')], { projectMetadata: proto, touchedPaths: ['about.html'] });
run('link absolute to the made-up origin', [page('index.html', ['/about.html']), page('about.html')], { projectMetadata: proto, touchedPaths: ['about.html'] });
run('external and special links are not followed', [page('index.html', ['https://example.com/about.html', '//example.com/about.html', 'mailto:yard@example.com', '#about.html', 'javascript:void(0)', 'HTTPS://x/about.html']), page('about.html')], { projectMetadata: proto, touchedPaths: ['about.html'] });
run('touched page not linked', [page('index.html', ['quay.html']), page('quay.html'), page('about.html')], { projectMetadata: proto, touchedPaths: ['about.html'] });
run('linked page of a non-prototype', [page('index.html', ['about.html']), page('about.html')], { projectMetadata: { kind: 'other' }, touchedPaths: ['about.html'] });
run('linked page without metadata', [page('index.html', ['about.html']), page('about.html')], { touchedPaths: ['about.html'] });
run('link to a non-html file', [page('index.html', ['notes.md']), f('notes.md', '#')], { projectMetadata: proto, touchedPaths: ['notes.md'] });
run('first touched page in link order', [page('index.html', ['b.html', 'a.html']), page('a.html'), page('b.html')], { projectMetadata: proto, touchedPaths: ['a.html', 'b.html'] });
run('base href to a folder', [f('index.html', '<html><head><base href="pages/"></head><body><a href="a.html">a</a></body></html>'), page('pages/a.html')], { projectMetadata: proto, touchedPaths: ['pages/a.html'] });
run('base href elsewhere', [f('index.html', '<base href="https://example.com/"><a href="about.html">a</a>'), page('about.html')], { projectMetadata: proto, touchedPaths: ['about.html'] });
run('only the first base counts', [f('index.html', '<base href="pages/"><base href="other/"><a href="a.html">a</a>'), page('pages/a.html'), page('other/a.html')], { projectMetadata: proto, touchedPaths: ['other/a.html', 'pages/a.html'] });
run('empty base href', [f('index.html', '<base href=""><a href="about.html">a</a>'), page('about.html')], { projectMetadata: proto, touchedPaths: ['about.html'] });
run('encoded file name', [page('index.html', ['my%20page.html']), page('my page.html')], { projectMetadata: proto, touchedPaths: ['my page.html'] });
run('raw space in href', [page('index.html', ['my page.html']), page('my page.html')], { projectMetadata: proto, touchedPaths: ['my page.html'] });
run('bad percent escape', [page('index.html', ['bad%zz.html', 'ok.html']), page('bad%zz.html'), page('ok.html')], { projectMetadata: proto, touchedPaths: ['bad%zz.html'] });
run('non-ascii file name', [page('index.html', ['café.html']), page('café.html')], { projectMetadata: proto, touchedPaths: ['café.html'] });
run('links in script, comment and textarea are not links', [f('index.html', '<script>var s = "<a href=\'a.html\'>";</script><!-- <a href="b.html"> --><textarea><a href="c.html"></textarea><style>a[href="d.html"]{}</style><a href="e.html">e</a>'), page('a.html'), page('b.html'), page('c.html'), page('d.html'), page('e.html')], { projectMetadata: proto, touchedPaths: ['a.html', 'b.html', 'c.html', 'd.html'] });
run('area, uppercase and unquoted links', [f('index.html', '<map><AREA HREF=a.html></map><A Href=\'b.html\'>b</A>'), page('a.html'), page('b.html')], { projectMetadata: proto, touchedPaths: ['b.html'] });
run('named reference in href', [f('index.html', '<a href="a&amp;b.html">x</a>'), page('a&b.html')], { projectMetadata: proto, touchedPaths: ['a&b.html'] });
run('numeric reference in href', [f('index.html', '<a href="&#99;.html">c</a>'), page('c.html')], { projectMetadata: proto, touchedPaths: ['c.html'] });
run('whitespace around href', [f('index.html', '<a href="  \n about.html \t">x</a>'), page('about.html')], { projectMetadata: proto, touchedPaths: ['about.html'] });
run('duplicate href attribute keeps the first', [f('index.html', '<a href="a.html" href="b.html">x</a>'), page('a.html'), page('b.html')], { projectMetadata: proto, touchedPaths: ['b.html'] });
run('a cycle of links', [page('index.html', ['a.html']), page('a.html', ['index.html', 'b.html']), page('b.html', ['a.html'])], { projectMetadata: proto, touchedPaths: ['zzz.html'] });
run('entry page too big to read', [f('index.html', '<a href="about.html">a</a>', { pad: 524300 }), page('about.html')], { projectMetadata: proto, touchedPaths: ['about.html'] });
run('linked page through a symlink is not read', [page('index.html', ['a.html']), { path: P + 'a.html', link: '../outside.html' }, { path: 'projects/outside.html', text: '<a href="b.html">b</a>' }, page('b.html')], { projectMetadata: proto, touchedPaths: ['b.html'] });
run('touched linked page with entryFile', [page('pages/home.html', ['team.html']), page('pages/team.html')], { projectMetadata: { kind: 'prototype', entryFile: 'pages/home.html' }, touchedPaths: ['pages/team.html'] });

// baselineEntryFile.
run('baseline entry touched', [f('index.html'), f('v2.html')], { projectMetadata: proto, touchedPaths: ['v2.html'], baselineEntryFile: 'v2.html' });
run('baseline entry without touchedPaths', [f('index.html'), f('v2.html')], { projectMetadata: proto, baselineEntryFile: 'v2.html' });
run('baseline entry of a non-prototype', [f('index.html'), f('v2.html')], { projectMetadata: { kind: 'other' }, touchedPaths: ['v2.html'], baselineEntryFile: 'v2.html' });
run('baseline entry missing', [f('index.html')], { projectMetadata: proto, touchedPaths: ['index.html'], baselineEntryFile: 'v2.html' });
run('baseline entry unsafe', [f('index.html')], { projectMetadata: proto, touchedPaths: ['index.html'], baselineEntryFile: '../v2.html' });

// Independent output.
run('independent output beside the entry', [f('index.html'), f('report.html')], { projectMetadata: proto, touchedPaths: ['report.html'], allowIndependentOutput: true });
run('independent output not allowed', [f('index.html'), f('report.html')], { projectMetadata: proto, touchedPaths: ['report.html'] });
run('independent output without touchedPaths', [f('a.html'), f('b.html')], { projectMetadata: proto, allowIndependentOutput: true });
run('independent output, touchedPaths empty', [f('index.html')], { projectMetadata: proto, touchedPaths: [], allowIndependentOutput: true });
run('independent output, primary valid', [f('index.html'), f('report.html')], { projectMetadata: proto, touchedPaths: ['index.html', 'report.html'], allowIndependentOutput: true });
run('independent output, two touched, one candidate wanted', [f('index.html'), f('report.html'), f('summary.md', '#')], { projectMetadata: proto, touchedPaths: ['summary.md', 'report.html'], allowIndependentOutput: true });
run('independent output, two touched, multiple allowed', [f('index.html'), f('report.html'), f('summary.md', '#')], { projectMetadata: proto, touchedPaths: ['summary.md', 'report.html', 'summary.md'], allowIndependentOutput: true, allowMultipleOutputCandidates: true });
run('independent output, a missing candidate', [f('index.html'), f('report.html')], { projectMetadata: proto, touchedPaths: ['report.html', 'ghost.html'], allowIndependentOutput: true, allowMultipleOutputCandidates: true });
run('independent output, type mismatch first', [f('index.html')], { projectMetadata: { kind: 'image' }, touchedPaths: ['index.html'], allowIndependentOutput: true });
run('independent output, entry missing first', [f('a.html'), f('b.html')], { projectMetadata: proto, touchedPaths: ['b.html'], allowIndependentOutput: true });
run('independent output, multiple allowed, one touched', [f('a.html'), f('b.html')], { projectMetadata: proto, touchedPaths: ['b.html'], allowIndependentOutput: true, allowMultipleOutputCandidates: true });
run('independent output, failed run', [f('index.html'), f('report.html')], { runStatus: 'failed', projectMetadata: proto, touchedPaths: ['report.html'], allowIndependentOutput: true });

// Readability and the project folder.
run('entry not readable', [f('index.html', '<html>', { mode: 0 })]);
run('imported folder (baseDir)', [{ path: 'imported/index.html', text: '<html>' }], { projectId: 'meranti-import', projectMetadata: { baseDir: '{root}/imported' } });
run('baseDir not absolute', [f('index.html'), { path: 'imported/other.html', text: '<html>' }], { projectMetadata: { baseDir: 'imported' } });

// The project-scoped question (validateProjectDeliverable).
project('project: index', [f('index.html')]);
project('project: nothing', []);
project('project: no id', [f('index.html')], { projectId: null });
project('project: prototype markdown', [f('a.md', '#')], { projectMetadata: proto });
project('project: entryFile missing', [f('index.html')], { projectMetadata: { entryFile: 'x.html' } });
project('project: baseline ignored without touched paths', [f('index.html'), f('v2.html')], { projectMetadata: proto, baselineEntryFile: 'v2.html' });

// validateChatRunDeliverable: the project record's metadata wins over the run's.
chat('chat: no record, run metadata', [f('index.html')], { record: null, runProjectMetadata: { kind: 'image' } });
chat('chat: record metadata wins', [f('index.html')], { record: { metadataJson: '{"kind":"prototype"}' }, runProjectMetadata: { kind: 'image' } });
chat('chat: record without metadata', [f('index.html')], { record: { metadataJson: null }, runProjectMetadata: { kind: 'image' } });
chat('chat: record metadata not JSON', [f('index.html')], { record: { metadataJson: '{kind' }, runProjectMetadata: { kind: 'video' } });
chat('chat: record metadata null', [f('index.html')], { record: { metadataJson: 'null' }, runProjectMetadata: { kind: 'video' } });
chat('chat: nothing', [f('index.html')], { record: null });
chat('chat: touched', [page('index.html', ['about.html']), page('about.html')], { record: { metadataJson: '{"kind":"prototype"}' }, touchedPaths: ['about.html'] });
chat('chat: failed', [f('index.html')], { record: null, runStatus: 'failed' });
chat('chat: no project id', [f('index.html')], { record: null, projectId: null, runProjectMetadata: { kind: 'image' } });

// runTouchedArtifactPaths.
touched('touched: none', {});
touched('touched: no diff', { artifactOutcome: {} });
touched('touched: list', { artifactOutcome: { diff: { touchedPaths: ['index.html', '', 3, null, 'pages/a.html'] } } });
touched('touched: empty list', { artifactOutcome: { diff: { touchedPaths: [] } } });
touched('touched: not a list', { artifactOutcome: { diff: { touchedPaths: 'index.html' } } });

// inferBaselineHtmlEntry.
baseline('baseline: index among pages', ['{root}/' + P + 'a.html', '{root}/' + P + 'index.html', '{root}/' + P + 'b.htm']);
baseline('baseline: one root page', ['{root}/' + P + 'Yard.HTML', '{root}/' + P + 'pages/index.html', '{root}/' + P + 'notes.md']);
baseline('baseline: two root pages', ['{root}/' + P + 'a.html', '{root}/' + P + 'b.html']);
baseline('baseline: none', []);
baseline('baseline: outside the root', ['{root}/projects/other.html', '{root}/' + P + 'pages/x.html']);

const subst = (value, dir) => typeof value === 'string'
  ? value.replaceAll('{root}', dir)
  : Array.isArray(value) ? value.map((v) => subst(v, dir))
    : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, subst(v, dir)]))
      : value;

const out = [];
for (const item of cases) {
  const dir = mkdtempSync(join(tmpdir(), 'deliverable-golden-'));
  for (const file of item.files) {
    const full = join(dir, file.path);
    if (file.dir) { mkdirSync(full, { recursive: true }); continue; }
    mkdirSync(dirname(full), { recursive: true });
    if (file.link) { symlinkSync(file.link, full); continue; }
    writeFileSync(full, file.text + ' '.repeat(file.pad ?? 0));
    if (file.mode !== undefined) chmodSync(full, file.mode);
  }
  const input = subst(item.input, dir);
  const projectsRoot = join(dir, 'projects');
  let result;
  if (item.call === 'run' || item.call === 'project') {
    const call = { projectsRoot, ...input };
    if (typeof call.artifactCount === 'string') call.artifactCount = Number(call.artifactCount);
    result = item.call === 'run' ? await validation.validateRunDeliverable(call) : await validation.validateProjectDeliverable(call);
  } else if (item.call === 'chat') {
    const { record, runProjectMetadata, projectId, ...rest } = input;
    const row = record ? { id: projectId, name: 'Meranti Yard', createdAt: 1, updatedAt: 2, ...record } : undefined;
    const db = { prepare: () => ({ get: () => row }) };
    result = await records.validateChatRunDeliverable({
      db, projectsRoot, run: { projectId, ...(runProjectMetadata ? { projectMetadata: runProjectMetadata } : {}) }, ...rest,
    });
  } else if (item.call === 'touched') {
    result = records.runTouchedArtifactPaths(input.run);
  } else {
    result = validation.inferBaselineHtmlEntry(input.projectRoot, input.paths);
  }
  for (const file of item.files) if (file.mode !== undefined) chmodSync(join(dir, file.path), 0o644);
  rmSync(dir, { recursive: true, force: true });
  const files = item.files.map((file) => file.pad ? { ...file } : file);
  out.push({ name: item.name, call: item.call, files, input: item.input, expected: result === undefined ? null : JSON.stringify(result) });
}

const text = JSON.stringify({ about: 'Written by tools/parity/deliverable-golden.mjs from the compiled daemon (OD-B13).', cases: out }) + '\n';
if (text.includes(tmpdir())) throw new Error('a temporary path leaked into the golden');
if (process.argv.includes('--write')) {
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, text);
  console.log('deliverable-golden: wrote ' + out.length + ' cases to ' + target);
  process.exit(0);
}
let now = '';
try { now = readFileSync(target, 'utf8'); } catch {}
console.log('deliverable-golden: ' + out.length + ' cases; ' + (now === text ? 'golden current' : 'differs from the daemon: ' + target));
process.exit(now === text ? 0 : 1);
