// Golden cases for the Rust port of what OpenDesign's daemon writes into its database about a
// successful run's files (crates/spekin-server/src/runs/produced.rs, card OD-B13):
//   associateRunProducedFiles        runtimes/run-produced-files.ts:126-152
//   captureRunChatArtifactSnapshots  chat-artifacts/run-capture.ts (capture.ts, store.ts, blob-store.ts, quota.ts)
//   freezeAndRenderChatArtifactCovers with no renderer (a plain, non-desktop daemon) and a made-up
//                                    video frame extractor in place of ffmpeg (chat-artifacts/cover.ts)
//   setMessageArtifactHtmlVersionIds chat-artifacts/store.ts
// Each case makes a fresh daemon database with the daemon's own schema (openDatabase, db.js), a
// made-up "Meranti Yard" project folder and blob root, runs the compiled functions in order with
// randomUUID and Date.now replaced by counters, and records every step's answer, every row of the
// tables they write (with SQLite's storage class), and every file under the blob root. The case's
// temporary folder is written as {BASE}.
//
//   node tools/parity/produced-golden.mjs          check: exit 1 when the golden is not what the daemon gives now
//   node tools/parity/produced-golden.mjs --write  write it again
import crypto, { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const dist = resolve(root, 'vendor/open-design/apps/daemon/dist');
const target = resolve(root, 'crates/spekin-server/src/runs/golden/produced.json');
const load = (file) => import(pathToFileURL(join(dist, file)).href);

// Every id and time the functions make, from counters the Rust replay runs too.
let idCount = 0;
let clockNext = 0;
let clockCalls = 0;
const CLOCK_STEP = 7;
const idFor = (n) => '00000000-0000-4000-8000-' + n.toString(16).padStart(12, '0');
crypto.randomUUID = () => idFor(++idCount);
syncBuiltinESMExports();
Date.now = () => { clockCalls += 1; const at = clockNext; clockNext += CLOCK_STEP; return at; };

const { openDatabase, closeDatabase } = await load('db.js');
const { associateRunProducedFiles } = await load('runtimes/run-produced-files.js');
const { captureRunChatArtifactSnapshots } = await load('chat-artifacts/run-capture.js');
const { freezeAndRenderChatArtifactCovers } = await load('chat-artifacts/cover.js');
const { setMessageArtifactHtmlVersionIds } = await load('chat-artifacts/store.js');
const { createChatArtifactBlobStore } = await load('chat-artifacts/blob-store.js');
const { DEFAULT_CHAT_ARTIFACT_QUOTA } = await load('chat-artifacts/quota.js');

const TABLES = ['projects', 'conversations', 'messages', 'workspace_artifacts', 'chat_artifact_blobs', 'chat_artifact_snapshots', 'message_artifacts', 'comment_file_retirements'];
const DUMPED = ['messages', 'workspace_artifacts', 'chat_artifact_blobs', 'chat_artifact_snapshots', 'message_artifacts'];

// --- made-up files ---------------------------------------------------------------------------
const png = (seed) => Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.from('meranti-yard-png:' + seed)]).toString('base64');
const html = (title) => '<!doctype html><html><head><title>' + title + '</title><link rel="stylesheet" href="style.css"></head><body><h1>' + title + '</h1></body></html>\n';
const svg = (label) => '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><text x="2" y="14">' + label + '</text></svg>\n';
const T0 = 1764900000; // seconds; every file's mtime is set from here
const file = (path, body, mtime, b64 = false) => (b64 ? { path, b64: body, mtime } : { path, text: body, mtime });

const baseRows = () => [
  { table: 'projects', values: { id: 'meranti-yard', name: 'Meranti Yard gate', created_at: 1764000000000, updated_at: 1764000000000 } },
  { table: 'conversations', values: { id: 'conv-1', project_id: 'meranti-yard', title: 'Gate brochure', created_at: 1764000000000, updated_at: 1764000000000 } },
  { table: 'messages', values: { id: 'msg-u1', conversation_id: 'conv-1', role: 'user', content: 'Draw the Meranti Yard gate brochure', position: 0, created_at: 1764000001000 } },
  { table: 'messages', values: { id: 'msg-a1', conversation_id: 'conv-1', role: 'assistant', content: 'Done.', position: 1, created_at: 1764000002000, run_id: 'run-1', run_status: 'succeeded' } },
  { table: 'messages', values: { id: 'msg-u2', conversation_id: 'conv-1', role: 'user', content: 'Make the hero darker', position: 2, created_at: 1764000003000 } },
  { table: 'messages', values: { id: 'msg-a2', conversation_id: 'conv-1', role: 'assistant', content: 'Darker now.', position: 3, created_at: 1764000004000, run_id: 'run-2', run_status: 'succeeded' } },
];

const cases = [];
const add = (name, steps, extra = {}) => cases.push({ name, rows: [...baseRows(), ...(extra.rows ?? [])], blobs: extra.blobs ?? [], clockStart: 1764900000000 + cases.length * 100000, steps });
const turn = (touched, more = {}) => [
  { call: 'produced', args: { messageId: more.messageId ?? 'msg-a1', touched, ...(more.maxFiles ? { maxFiles: more.maxFiles } : {}) } },
  { call: 'capture', args: { messageId: more.messageId ?? 'msg-a1', runId: more.runId ?? 'run-1', touched, ...(more.quota ? { quota: more.quota } : {}), ...(more.maxRefs ? { maxRefs: more.maxRefs } : {}), ...(more.htmlVersionIds ? { htmlVersionIds: more.htmlVersionIds } : {}), ...(more.noRunId ? { runId: null } : {}) } },
  { call: 'covers', args: { ...(more.frames ? { frames: more.frames } : {}), ...(more.quota ? { quota: more.quota } : {}) } },
];
const withFiles = (files, steps, extra = {}) => [{ ...steps[0], files, ...extra }, ...steps.slice(1)];

// 1-5: one kind at a time, then all of them.
add('one html page', withFiles([file('index.html', html('Meranti Yard'), T0 + 1)], turn(['index.html'])));
add('one png image', withFiles([file('hero.png', png('hero'), T0 + 2.5, true)], turn(['hero.png'])));
add('one svg sketch', withFiles([file('plan.svg', svg('gate plan'), T0 + 3.25)], turn(['plan.svg'])));
add('sketch-named png and a .sketch.json', withFiles([file('sketch-1.png', png('sk1'), T0 + 4, true), file('gate.sketch.json', '{"strokes":[]}\n', T0 + 5)], turn(['sketch-1.png', 'gate.sketch.json'])));
const everyKind = [
  file('index.html', html('Meranti Yard'), T0 + 10.125), file('style.css', 'h1{color:#204020}\n', T0 + 11), file('notes.md', '# Gate notes\n', T0 + 12),
  file('hero.png', png('hero-all'), T0 + 13.5, true), file('plan.svg', svg('plan'), T0 + 14), file('walk.mp4', 'fake-mp4-meranti', T0 + 15),
  file('bell.mp3', 'fake-mp3', T0 + 16), file('spec.pdf', '%PDF-1.4 meranti', T0 + 17), file('data.json', '{"gate":1}', T0 + 18), file('blob.bin', 'xx', T0 + 19),
  file('slides.pptx', 'pk', T0 + 20), file('brief.docx', 'pk', T0 + 21), file('sheet.xlsx', 'pk', T0 + 22), file('app.tsx', 'export {}', T0 + 23), file('clip.webm', 'webm', T0 + 24), file('photo.JPG', png('upper'), T0 + 25, true),
];
add('every kind in one turn', withFiles(everyKind, turn(everyKind.map((f) => f.path))));
// 6-8: a second turn.
add('second turn reuses the workspace artifact and stores new bytes', [
  ...withFiles([file('index.html', html('v1'), T0 + 30), file('hero.png', png('v1'), T0 + 31, true)], turn(['index.html', 'hero.png'])),
  ...withFiles([file('index.html', html('v2'), T0 + 40), file('hero.png', png('v2'), T0 + 41, true)], turn(['hero.png', 'index.html'], { messageId: 'msg-a2', runId: 'run-2' })),
]);
add('second turn with the same image bytes dedupes the blob', [
  ...withFiles([file('hero.png', png('same'), T0 + 50, true)], turn(['hero.png'])),
  ...withFiles([file('hero.png', png('same'), T0 + 60, true)], turn(['hero.png'], { messageId: 'msg-a2', runId: 'run-2' })),
]);
add('the same message captured twice replaces its refs', [
  ...withFiles([file('a.png', png('a'), T0 + 70, true), file('b.html', html('b'), T0 + 71)], turn(['a.png', 'b.html'])),
  ...turn(['b.html']),
]);
// 9: produced_files_json already filled.
add('produced_files_json already written by the client', withFiles([file('index.html', html('x'), T0 + 80)], turn(['index.html'])),
  { rows: [{ table: 'messages', values: { id: 'msg-a3', conversation_id: 'conv-1', role: 'assistant', content: '', position: 5, created_at: 1764000005000, produced_files_json: '[{"name":"client.html"}]' } }] });
cases.at(-1).steps.forEach((s) => { if (s.args.messageId) s.args.messageId = 'msg-a3'; });
// 10-11: more than 64.
const many = Array.from({ length: 70 }, (_, i) => file('pages/p' + String(i).padStart(2, '0') + '.css', 'p{margin:' + i + 'px}', T0 + 100 + (i % 9) * 0.5));
add('70 files: 64 kept, newest first, ties in touched order', withFiles(many, turn(many.map((f) => f.path))));
const tricky = [...Array.from({ length: 3 }, () => 'pages/p00.css'), '@out:outside.png', '@root', ...many.map((f) => f.path)];
add('70 files after duplicates and outside paths', withFiles(many, turn(tricky)));
// 12-15: deleted, missing, empty, outside.
add('a touched file deleted before the end', withFiles([file('gone.png', png('gone'), T0 + 200, true), file('gone.html', html('gone'), T0 + 201), file('kept.png', png('kept'), T0 + 202, true)], turn(['gone.png', 'gone.html', 'kept.png']), { remove: ['gone.png', 'gone.html'] }));
add('every touched file missing', turn(['nothing.png', 'nothing.html']));
add('no touched files', turn([]));
add('outside the project and the project itself', withFiles([file('inside.md', '# in', T0 + 210)], turn(['@out:outside.png', '@root', '@out:project-other/x.html', 'inside.md', 'sub/../inside.md', './inside.md'])));
// 16-17: odd files.
add('a touched directory and a dot-dot name', withFiles([file('assets/a.css', 'a{}', T0 + 220), file('..notes.md', 'dots', T0 + 221)], turn(['assets', '..notes.md']), { dirs: [{ path: 'assets', mtime: T0 + 222 }] }));
add('an unreadable image', withFiles([file('locked.png', png('locked'), T0 + 230, true)], turn(['locked.png']), { chmod: [{ path: 'locked.png', mode: 0 }] }));
// 18-20: quota.
add('image over the per-blob cap', withFiles([file('big.png', png('big-' + 'x'.repeat(200)), T0 + 240, true), file('small.png', png('s'), T0 + 241, true)], turn(['big.png', 'small.png'], { quota: { perBlobMaxBytes: 100 } })));
add('project budget spent', withFiles([file('one.png', png('one-' + 'y'.repeat(60)), T0 + 250, true), file('two.png', png('two-' + 'z'.repeat(60)), T0 + 251, true)], turn(['one.png', 'two.png'], { quota: { projectMaxBytes: 150 } })));
add('total budget spent', withFiles([file('one.png', png('t1-' + 'y'.repeat(60)), T0 + 255, true), file('two.png', png('t2-' + 'z'.repeat(60)), T0 + 256, true)], turn(['one.png', 'two.png'], { quota: { totalMaxBytes: 150 } })));
// 21-22: a snapshot the media path already froze.
const mediaBytes = Buffer.from(png('media'), 'base64');
const mediaDigest = 'sha256:' + createHash('sha256').update(mediaBytes).digest('hex');
const mediaKey = 'objects/' + mediaDigest.slice(7, 9) + '/' + mediaDigest.slice(9, 11) + '/' + mediaDigest.slice(7);
const mediaRows = (runId) => [
  { table: 'workspace_artifacts', values: { id: 'wa-media', project_id: 'meranti-yard', current_path: 'render.png', kind: 'image', mime: 'image/png', current_digest: mediaDigest, current_size: mediaBytes.length, current_mtime: 1764800000000, created_at: 1764800000000, updated_at: 1764800000000 } },
  { table: 'chat_artifact_blobs', values: { digest: mediaDigest, storage_key: mediaKey, byte_size: mediaBytes.length, mime: 'image/png', created_at: 1764800000000, last_verified_at: 1764800000000 } },
  { table: 'chat_artifact_snapshots', values: { id: 'snap-media-old', project_id: 'meranti-yard', workspace_artifact_id: 'wa-media', source_path_at_capture: 'render.png', kind: 'image', mime: 'image/png', content_digest: mediaDigest, capture_state: 'ready', run_id: runId, created_at: 1764800000000, ready_at: 1764800000001 } },
  { table: 'chat_artifact_snapshots', values: { id: 'snap-media', project_id: 'meranti-yard', workspace_artifact_id: 'wa-media', source_path_at_capture: 'render.png', kind: 'image', mime: 'image/png', content_digest: mediaDigest, capture_state: 'ready', run_id: runId, created_at: 1764800000005, ready_at: 1764800000006 } },
  { table: 'chat_artifact_snapshots', values: { id: 'snap-media-failed', project_id: 'meranti-yard', workspace_artifact_id: null, source_path_at_capture: 'render.png', kind: 'image', capture_state: 'failed', failure_code: 'quota_exceeded', run_id: runId, created_at: 1764800000009 } },
];
const mediaBlob = [{ key: mediaKey, b64: mediaBytes.toString('base64') }];
add('reuses the snapshot the media path froze for this run', withFiles([file('render.png', png('overwritten-later'), T0 + 260, true)], turn(['render.png'])), { rows: mediaRows('run-1'), blobs: mediaBlob });
add('a snapshot from another run is not reused', withFiles([file('render.png', png('fresh'), T0 + 261, true)], turn(['render.png'])), { rows: mediaRows('run-0'), blobs: mediaBlob });
add('no run id: nothing is reused', withFiles([file('render.png', png('fresh2'), T0 + 262, true)], turn(['render.png'], { noRunId: true })), { rows: mediaRows('run-1'), blobs: mediaBlob });
// 24: a pending comment-file retirement on the live identity stops the capture.
add('a pending comment-file retirement stops the capture', withFiles([file('a.html', html('a'), T0 + 270), file('b.png', png('b'), T0 + 271, true)], turn(['b.png', 'a.html'])), {
  rows: [
    { table: 'workspace_artifacts', values: { id: 'wa-a', project_id: 'meranti-yard', current_path: 'a.html', kind: 'html', mime: 'text/html; charset=utf-8', created_at: 1764800000000, updated_at: 1764800000000 } },
    { table: 'comment_file_retirements', values: { project_id: 'meranti-yard', source_file_id: 'wa-a', workspace_id: 'ws-1', creator_member_id: 'm-1', fact_json: '{"sourceFileId":"wa-a","sourceFilePath":"a.html"}', committed: 0 } },
  ],
});
add('a retirement for another file lets it through', withFiles([file('a.html', html('a'), T0 + 272)], turn(['a.html'])), {
  rows: [
    { table: 'workspace_artifacts', values: { id: 'wa-a', project_id: 'meranti-yard', current_path: 'a.html', kind: 'html', created_at: 1764800000000, updated_at: 1764800000000 } },
    { table: 'comment_file_retirements', values: { project_id: 'meranti-yard', source_file_id: 'wa-z', workspace_id: 'ws-1', creator_member_id: 'm-1', fact_json: '{"sourceFileId":"wa-z","sourceFilePath":"z.html"}', committed: 1 } },
  ],
});
add('a tombstoned identity at the path gets a fresh one', withFiles([file('a.html', html('again'), T0 + 274)], turn(['a.html'])), {
  rows: [{ table: 'workspace_artifacts', values: { id: 'wa-dead', project_id: 'meranti-yard', current_path: null, kind: 'html', created_at: 1764800000000, updated_at: 1764800000001, deleted_at: 1764800000001 } }],
});
// 27-28: html lineage.
add('html version lineage at capture and backfilled after', [
  ...withFiles([file('index.html', html('i'), T0 + 280), file('about.html', html('a'), T0 + 281), file('hero.png', png('h'), T0 + 282, true)], turn(['index.html', 'about.html', 'hero.png'], { htmlVersionIds: { 'index.html': 'ver-index-1', 'hero.png': 'ver-not-html' } })),
  { call: 'html', args: { messageId: 'msg-a1', versions: [['index.html', 'ver-index-2'], ['about.html', 'ver-about-1'], ['', 'ver-empty'], ['missing.html', 'ver-missing'], ['hero.png', '']] } },
  { call: 'html', args: { messageId: 'msg-a1', versions: [['about.html', 'ver-about-2']] } },
  { call: 'html', args: { messageId: 'msg-a1', versions: [] } },
]);
// 29-33: video covers through the made-up extractor.
const vids = (n, base) => Array.from({ length: n }, (_, i) => file('clips/v' + i + '.mp4', 'video-' + i + '-' + 'm'.repeat(i), base + i));
add('video covers: frame, decoder failure, timeout, empty and missing output', withFiles(vids(5, T0 + 300), turn(vids(5, 0).map((f) => f.path), { frames: { 'clips/v1.mp4': 'throw', 'clips/v2.mp4': 'timeout', 'clips/v3.mp4': 'empty', 'clips/v4.mp4': 'none' } })));
add('only four video frames per run', withFiles(vids(6, T0 + 310), turn(vids(6, 0).map((f) => f.path))));
add('a video deleted before its cover', withFiles([file('gone.mp4', 'v', T0 + 320), file('kept.mov', 'mov', T0 + 321)], turn(['gone.mp4', 'kept.mov'])).map((s) => (s.call === 'covers' ? { ...s, remove: ['gone.mp4'] } : s)));
add('two videos with the same frame share one blob', withFiles([file('a.mp4', 'a', T0 + 330), file('b.mp4', 'b', T0 + 331)], turn(['a.mp4', 'b.mp4'], { frames: { 'a.mp4': 'same', 'b.mp4': 'same' } })));
add('video frame over the thumbnail cap', withFiles([file('a.mp4', 'a', T0 + 340)], turn(['a.mp4'], { quota: { thumbnailMaxBytes: 10 } })));
add('identical frame passes a spent total budget', withFiles([file('a.mp4', 'a', T0 + 345), file('b.mp4', 'b', T0 + 346)], turn(['a.mp4', 'b.mp4'], { frames: { 'a.mp4': 'same', 'b.mp4': 'same' }, quota: { totalMaxBytes: 16 } })));
// 35-38: names, times and caps.
add('names with spaces and accents', withFiles([file('brosur kayu é/gerbang 門.png', png('u'), T0 + 350, true), file('brosur kayu é/catatan.md', 'é', T0 + 351)], turn(['brosur kayu é/gerbang 門.png', 'brosur kayu é/catatan.md'])));
add('fractional and equal mtimes', withFiles([file('a.md', 'a', T0 + 360.000123), file('b.md', 'b', T0 + 360.000123), file('c.md', 'c', T0 + 359.999999), file('d.png', png('d'), T0 + 361.1, true)], turn(['a.md', 'b.md', 'c.md', 'd.png'])));
add('small caps on files and refs', withFiles([file('a.png', png('ca'), T0 + 370, true), file('b.html', html('cb'), T0 + 371), file('c.md', 'c', T0 + 372)], turn(['@out:x.png', 'a.png', 'a.png', 'b.html', 'c.md'], { maxFiles: 2, maxRefs: 2 })));
add('an existing ref list is replaced', withFiles([file('n.png', png('n'), T0 + 380, true)], turn(['n.png'])), {
  rows: [
    { table: 'workspace_artifacts', values: { id: 'wa-old', project_id: 'meranti-yard', current_path: 'old.html', kind: 'html', created_at: 1764800000000, updated_at: 1764800000000 } },
    { table: 'message_artifacts', values: { message_id: 'msg-a1', ordinal: 0, id: 'ma-old', workspace_artifact_id: 'wa-old', display_policy: 'latest_with_static_preview', label_at_capture: 'old.html', kind: 'html', created_at: 1764800000000 } },
  ],
});
add('produced files for a message that does not exist', withFiles([file('a.md', 'a', T0 + 390)], [{ call: 'produced', args: { messageId: 'msg-none', touched: ['a.md'] } }]));

// --- running ---------------------------------------------------------------------------------
function typedRows(db, table) {
  const cols = db.prepare('SELECT name FROM pragma_table_info(?)').all(table).map((c) => c.name);
  const select = cols.map((c) => 'typeof("' + c + '"), "' + c + '"').join(', ');
  return db.prepare('SELECT ' + select + ' FROM "' + table + '" ORDER BY rowid').raw().all().map((raw) => {
    const out = [];
    for (let i = 0; i < raw.length; i += 2) {
      const [type, value] = [raw[i], raw[i + 1]];
      out.push(type === 'null' ? null : type === 'integer' ? ['integer', String(value)] : type === 'real' ? ['real', String(value)] : type === 'text' ? ['text', value] : ['blob', Buffer.from(value).toString('hex')]);
    }
    return out;
  });
}
function tree(dir) {
  const out = [];
  const walk = (at) => {
    for (const name of readdirSync(at).sort()) {
      const full = join(at, name);
      const rel = relative(dir, full);
      if (statSync(full).isDirectory()) { out.push([rel, 'dir']); walk(full); }
      else { const bytes = readFileSync(full); out.push([rel, createHash('sha256').update(bytes).digest('hex'), bytes.length]); }
    }
  };
  if (existsSync(dir)) walk(dir);
  return out.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}
const touchedPath = (base, project, p) => (p === '@root' ? project : p.startsWith('@out:') ? join(base, p.slice(5)) : project + '/' + p);
const frameFor = (behaviour, rel, absolutePath) => {
  if (behaviour === 'same') return Buffer.from('JPEGFRAME:same');
  return Buffer.from('JPEGFRAME:' + rel + ':' + statSync(absolutePath).size);
};

let schema = null;
const outCases = [];
for (const c of cases) {
  const base = mkdtempSync(join(tmpdir(), 'spekin-produced-'));
  const project = join(base, 'project');
  const data = join(base, 'data');
  mkdirSync(project, { recursive: true });
  const db = openDatabase(base, { dataDir: join(base, 'db') });
  if (!schema) {
    schema = db.prepare("SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND (tbl_name IN (" + TABLES.map(() => '?').join(',') + ")) ORDER BY CASE type WHEN 'table' THEN 0 ELSE 1 END, rowid").all(...TABLES).map((r) => r.sql);
  }
  for (const row of c.rows) {
    const cols = Object.keys(row.values);
    db.prepare('INSERT INTO ' + row.table + ' (' + cols.join(', ') + ') VALUES (' + cols.map(() => '?').join(', ') + ')').run(...cols.map((k) => row.values[k]));
  }
  const blobRoot = join(data, 'chat-artifact-blobs');
  for (const blob of c.blobs) { mkdirSync(dirname(join(blobRoot, blob.key)), { recursive: true }); writeFileSync(join(blobRoot, blob.key), Buffer.from(blob.b64, 'base64')); }
  idCount = 0; clockNext = c.clockStart; clockCalls = 0;
  const blobs = createChatArtifactBlobStore({ dataDir: data });
  let lastRows = [];
  const steps = [];
  const results = [];
  for (const step of c.steps) {
    const recorded = { call: step.call, args: step.args };
    if (step.files) {
      recorded.files = [];
      for (const f of step.files) {
        const full = join(project, f.path);
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, f.b64 ? Buffer.from(f.b64, 'base64') : f.text);
        utimesSync(full, f.mtime, f.mtime);
        const mtimeNs = String(statSync(full, { bigint: true }).mtimeNs);
        recorded.files.push({ path: f.path, ...(f.b64 ? { b64: f.b64 } : { text: f.text }), mtimeNs });
      }
    }
    if (step.dirs) {
      recorded.dirs = step.dirs.map((d) => { const full = join(project, d.path); utimesSync(full, d.mtime, d.mtime); return { path: d.path, mtimeNs: String(statSync(full, { bigint: true }).mtimeNs) }; });
    }
    if (step.remove) { recorded.remove = step.remove; for (const p of step.remove) rmSync(join(project, p)); }
    if (step.chmod) { recorded.chmod = step.chmod; for (const m of step.chmod) chmodSync(join(project, m.path), m.mode); }
    const a = step.args;
    const quota = { ...DEFAULT_CHAT_ARTIFACT_QUOTA, ...(a.quota ?? {}) };
    const deps = { db, blobs, quota };
    let result;
    if (step.call === 'produced') {
      result = await associateRunProducedFiles(db, { messageId: a.messageId, projectRoot: project, touchedPaths: a.touched.map((p) => touchedPath(base, project, p)), ...(a.maxFiles ? { maxFiles: a.maxFiles } : {}) });
    } else if (step.call === 'capture') {
      try {
        const report = await captureRunChatArtifactSnapshots(deps, {
          projectId: 'meranti-yard', projectRoot: project, messageId: a.messageId, ...(a.runId ? { runId: a.runId } : {}),
          touchedPaths: a.touched.map((p) => touchedPath(base, project, p)),
          ...(a.htmlVersionIds ? { htmlVersionIds: a.htmlVersionIds } : {}), ...(a.maxRefs ? { maxRefs: a.maxRefs } : {}),
        });
        lastRows = report.rows;
        result = report;
      } catch {
        result = { threw: true };
      }
    } else if (step.call === 'covers') {
      const frames = a.frames ?? {};
      result = await freezeAndRenderChatArtifactCovers(deps, {
        projectRoot: project, rows: lastRows, renderer: null,
        videoFrameExtractor: async ({ absolutePath, outputPath }) => {
          const rel = relative(project, absolutePath).split('\\').join('/');
          const behaviour = frames[rel] ?? 'frame';
          if (behaviour === 'throw') throw new Error('decoder refused ' + rel);
          if (behaviour === 'timeout') throw new Error('video first frame exceeded 10000ms');
          if (behaviour === 'none') return;
          writeFileSync(outputPath, behaviour === 'empty' ? Buffer.alloc(0) : frameFor(behaviour, rel, absolutePath));
        },
      });
    } else if (step.call === 'html') {
      result = setMessageArtifactHtmlVersionIds(db, a.messageId, new Map(a.versions));
    }
    steps.push(recorded);
    results.push(result);
  }
  for (const step of c.steps) for (const m of step.chmod ?? []) chmodSync(join(project, m.path), 0o644);
  const tables = Object.fromEntries(DUMPED.map((t) => [t, typedRows(db, t)]));
  const expected = { results, ids: idCount, clockCalls, tables, blobFiles: tree(data) };
  closeDatabase();
  rmSync(base, { recursive: true, force: true });
  const text = JSON.stringify({ name: c.name, rows: c.rows, blobs: c.blobs, clockStart: c.clockStart, steps, expected }).split(base).join('{BASE}');
  outCases.push(JSON.parse(text));
}

const golden = JSON.stringify({
  about: 'Written by tools/parity/produced-golden.mjs from the compiled daemon (OD-B13). Ids are ' + idFor(1) + ' upward; the clock starts at clockStart and steps by clockStep.',
  clockStep: CLOCK_STEP,
  defaultQuota: DEFAULT_CHAT_ARTIFACT_QUOTA,
  schema,
  cases: outCases,
}) + '\n';
if (golden.includes(tmpdir()) || golden.includes(root)) throw new Error('produced-golden: a local path leaked into the golden');
if (process.argv.includes('--write')) {
  writeFileSync(target, golden);
  console.log('produced-golden: wrote ' + outCases.length + ' cases');
  process.exit(0);
}
let now = '';
try { now = readFileSync(target, 'utf8'); } catch {}
console.log('produced-golden: ' + outCases.length + ' cases, ' + (now === golden ? 'current' : 'differs from the daemon: ' + target));
process.exit(now === golden ? 0 : 1);
