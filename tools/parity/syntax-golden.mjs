// Golden cases for the Rust port of the daemon's deliverable syntax check (OD-B16, card 4c):
// finalizeDeliverableSyntax (artifacts/deliverable-syntax-finalization.ts) with its check
// (web-syntax@1), repair decision, metrics and safe fixer (host-safe-fixer@2), in
// crates/spekin-server/src/runs/syntax/. Each case is a made-up Meranti Yard page in a fresh
// temporary folder; the expected answer is the compiled daemon's, with its clocks replaced by
// counters (wall clock 1700000000000 + n, monotonic clock n) so the Rust test can give the same.
// The Rust port asks the daemon's own parsers through crates/spekin-server/src/runs/syntax/oracle.mjs;
// its test replays their recorded answers (runs/golden/syntax_tape.json), which this script also
// checks against those parsers.
//
//   node tools/parity/syntax-golden.mjs           check: exit 1 when the golden or the tape would change
//   node tools/parity/syntax-golden.mjs --write   write the golden again (then re-record the tape:
//     SPEKIN_SYNTAX_TAPE=write cargo test -p spekin-server --release syntax)
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const dist = resolve(root, 'vendor/open-design/apps/daemon/dist');
const target = resolve(root, 'crates/spekin-server/src/runs/golden/syntax.json');
const tapeFile = resolve(root, 'crates/spekin-server/src/runs/golden/syntax_tape.json');
const fin = await import(pathToFileURL(join(dist, 'artifacts/deliverable-syntax-finalization.js')).href);

const page = (body, head = '') => '<!doctype html><html><head><title>Meranti Yard</title>' + head + '</head><body><h1>Meranti Yard</h1>' + body + '</body></html>';
const script = (js, attrs = '') => '<script' + attrs + '>\n' + js + '\n</script>';
const cases = [];
const add = (name, files, more = {}) => cases.push({ name, files, entry: 'index.html', related: [], quiescent: true, kind: 'html', ...more });

add('valid page', { 'index.html': page(script('const berths = 12;\nconsole.log(berths);')) });
add('valid page, no scripts', { 'index.html': page('<p>Quay 3</p>') });
add('external script is not read', { 'index.html': page('<script src="app.js"></script>') });
add('json script is not parsed', { 'index.html': page(script('{ not js', ' type="application/json"')) });
// Each fatal HTML parse error class the check reports.
add('html eof in tag', { 'index.html': '<!doctype html><html><body><div class="yard' });
add('html eof in comment', { 'index.html': '<!doctype html><html><body><!-- crane schedule' });
add('html eof in doctype', { 'index.html': '<!DOCTYPE html' });
add('html eof before tag name', { 'index.html': '<!doctype html><html><body>berth <' });
add('html eof in cdata', { 'index.html': '<!doctype html><html><body><svg><![CDATA[ yard' });
add('html eof in script', { 'index.html': '<!doctype html><html><body><script>const a = 1;' });
add('html eof in style', { 'index.html': '<!doctype html><html><head><style>body { color: red; }' });
add('html eof in script comment-like text', { 'index.html': '<!doctype html><html><body><script><!-- <script>' });
add('html non-fatal error is not reported', { 'index.html': '<html><body><p>no doctype</p></body></html>' });
// JavaScript errors: repaired.
add('missing paren repaired', { 'index.html': page(script('console.log("Quay 3";')) });
add('missing brace repaired', { 'index.html': page(script('function berth() {\n  return 3;\n')) });
add('missing bracket repaired', { 'index.html': page(script('const cranes = [1, 2;')) });
add('unterminated comment repaired', { 'index.html': page(script('/* crane schedule')) });
add('unterminated template repaired', { 'index.html': page(script('const t = `Quay 3')) });
add('unterminated string at the end repaired', { 'index.html': page('<script>const yard = "Meranti</script>') });
add('mismatched quote repaired', { 'index.html': page(script("const label = 'Quay 3\";\nconsole.log(label);")) });
add('html attribute quotes repaired', { 'index.html': page(script('const cell = "<span class="berth">3</span>";\nconsole.log(cell);')) });
add('two missing parens, two patches', { 'index.html': page(script('console.log(1;\nconsole.log(2;')) });
add('module script repaired', { 'index.html': '<script type="module">import yard from "./yard.js"\nyard(</script>' });
add('error in a related file repaired', { 'index.html': page('<script src="app.js"></script>'), 'app.js': 'console.log("crane";\n' }, { related: ['app.js'] });
// JavaScript errors: refused.
add('unterminated string over lines refused', { 'index.html': page(script('const a = "Meranti;\nconsole.log(a);')) });
add('extra brace refused', { 'index.html': page(script('function f() {}\n}')) });
add('missing semicolon refused', { 'index.html': page(script('const a = 1 const b = 2;')) });
add('apostrophe in a string refused', { 'index.html': page(script("const a = 'Meranti's yard';")) });
add('jsx closing tag refused', { 'index.html': page(script('const A = () => <div>yard</span>;', ' type="text/babel"')) });
add('typescript error refused', { 'index.html': page(script('const a: number = ;', ' type="text/typescript"')) });
add('two script errors are ambiguous', { 'index.html': page(script('console.log(1;') + script('const = 2;')) });
add('html error is ambiguous', { 'index.html': '<!doctype html><html><body><div class="yard' });
add('errors in two files refused', { 'index.html': page(script('console.log(1;')), 'app.js': 'console.log(2;' }, { related: ['app.js'] });
// Files and limits.
add('related file missing', { 'index.html': page(script('const a = 1;')) }, { related: ['missing.js'] });
add('related path outside the project', { 'index.html': page(script('const a = 1;')) }, { related: ['../elsewhere.js'] });
add('related non-code file is ignored', { 'index.html': page(''), 'notes.md': '# yard' }, { related: ['notes.md'] });
add('related mjs and cjs files', { 'index.html': page(''), 'a.mjs': 'export const a = 1;', 'b.cjs': 'module.exports = 1;' }, { related: ['b.cjs', 'a.mjs'] });
add('related tsx file with an error', { 'index.html': page(''), 'app.tsx': 'const A = (): JSX.Element => <div>;' }, { related: ['app.tsx'] });
add('symlink outside the project', { 'index.html': page(''), 'link.js': { link: '/etc/hosts' } }, { related: ['link.js'] });
add('entry is a script file', { 'main.js': 'console.log(1;' }, { entry: 'main.js' });
add('entry is not a web file', { 'notes.md': '# yard' }, { entry: 'notes.md' });
add('entry missing', {}, { entry: 'index.html' });
add('not html kind is skipped', { 'deck.html': page('') }, { entry: 'deck.html', kind: 'deck' });
add('process tree not quiescent', { 'index.html': page('') }, { quiescent: false });
// Offsets in UTF-16 units and line ends.
add('emoji before the error', { 'index.html': page(script('const crane = "🏗️";\nconsole.log(crane;')) });
add('crlf line ends', { 'index.html': page(script('const a = 1;\r\nconsole.log(a;\r\n')) });
add('error on the script tag line', { 'index.html': page('<script>console.log(1;</script>') });

function build(c) {
  const dir = mkdtempSync(join(tmpdir(), 'odb16-syntax-'));
  const project = join(dir, 'meranti-yard');
  mkdirSync(project, { recursive: true });
  for (const [path, text] of Object.entries(c.files)) {
    const file = join(project, path);
    mkdirSync(dirname(file), { recursive: true });
    if (typeof text === 'object') symlinkSync(text.link, file);
    else writeFileSync(file, text);
  }
  return { dir, project };
}

const out = [];
for (const c of cases) {
  const { dir, project } = build(c);
  let wall = 1700000000000;
  let mono = 0;
  const result = await fin.finalizeDeliverableSyntax({
    artifactKind: c.kind,
    projectRoot: project,
    entryFile: c.entry,
    relatedPaths: c.related,
    processTreeQuiescent: c.quiescent,
    wallNow: () => wall++,
    monotonicNow: () => mono++,
  });
  const after = {};
  for (const [path, text] of Object.entries(c.files)) {
    if (typeof text === 'object') continue;
    const now = readFileSync(join(project, path), 'utf8');
    if (now !== text) after[path] = now;
  }
  out.push({
    ...c,
    expect: {
      action: result.action,
      ...(result.action === 'warn' ? { location: result.location, reason: result.reason, refusal: result.refusal ?? null } : {}),
      validation: result.action === 'skip' ? null : JSON.stringify(result.validation),
      changed: after,
    },
  });
  rmSync(dir, { recursive: true, force: true });
}
const text = JSON.stringify(out, null, 1) + '\n';

// Key order aside (the Rust test writes the tape with sorted keys).
const canonical = (value) => JSON.stringify(value, (_, v) =>
  v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v);

// The tape: every answer the Rust test replays, asked again of the daemon's parsers.
let tapeOk = true;
if (existsSync(tapeFile)) {
  const tape = JSON.parse(readFileSync(tapeFile, 'utf8'));
  const requests = Object.keys(tape);
  const helper = readFileSync(resolve(root, 'crates/spekin-server/src/runs/syntax/oracle.mjs'), 'utf8');
  const answered = spawnSync(process.execPath, ['--input-type=module', '-e', helper, resolve(root, 'vendor/open-design/apps/daemon/package.json')], {
    input: requests.join('\n') + '\n', encoding: 'utf8', maxBuffer: 1 << 28,
  });
  const lines = answered.stdout.split('\n').filter(Boolean);
  let differ = 0;
  requests.forEach((request, i) => {
    if (canonical(JSON.parse(lines[i] ?? 'null')) !== canonical(tape[request])) differ += 1;
  });
  tapeOk = differ === 0 && lines.length === requests.length;
  console.log('tape: ' + requests.length + ' recorded answers, ' + differ + ' differ from the parsers now');
} else {
  console.log('tape: none recorded yet (SPEKIN_SYNTAX_TAPE=write cargo test -p spekin-server --release syntax)');
  tapeOk = false;
}

const counts = {};
for (const c of out) counts[c.expect.action + (c.expect.reason ? ':' + c.expect.reason : '')] = (counts[c.expect.action + (c.expect.reason ? ':' + c.expect.reason : '')] ?? 0) + 1;
console.log(out.length + ' cases: ' + Object.entries(counts).map(([k, v]) => k + ' ' + v).join(', '));
if (process.argv.includes('--write')) {
  writeFileSync(target, text);
  console.log('wrote ' + target);
} else {
  const current = existsSync(target) ? readFileSync(target, 'utf8') : '';
  if (current !== text) {
    console.log('golden would change: node tools/parity/syntax-golden.mjs --write');
    process.exit(1);
  }
  if (!tapeOk) process.exit(1);
  console.log('golden current');
}
