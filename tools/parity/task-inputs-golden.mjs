// OD-B21 (card A4): the compiled daemon as the oracle for Spekin's references and comments
// (crates/spekin-server/src/runs/task_inputs.rs, references.rs). It writes
// crates/spekin-server/src/runs/golden/task_inputs.json from the daemon's own functions:
//   - freeze cases: a made-up project folder (files, a symlink, folders), the body's attachments, the
//     comment count and, for a follow-up, the snapshot it inherits, frozen by
//     createOdNextTaskInputSnapshot: the manifest bytes, the frozen files (name, mode, SHA-256), the
//     bundle's two fact slots (loadOdNextTaskInputSnapshot), or the error the daemon's freeze throws;
//   - comment cases: normalizeCommentAttachments (stored as sent) and renderCommentAttachmentHint;
//   - reference cases: resolveSafeProjectAttachments and formatProjectAttachmentHint.
// Test images are generated here (never copied from the machine); every name is fictional (Meranti Yard).
//
//   node tools/parity/task-inputs-golden.mjs          check: exit 1 when the file is not what the daemon gives now
//   node tools/parity/task-inputs-golden.mjs --write  write it again
import { createHash } from 'node:crypto';
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { deflateSync } from 'node:zlib';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const dist = resolve(root, 'vendor/open-design/apps/daemon/dist');
const load = (name) => import(pathToFileURL(resolve(dist, name)).href);
const snap = await load('strategies/od-next/task-input-snapshot.js');
const pi = await load('runtimes/chat-prompt-inputs.js');
const out = resolve(root, 'crates/spekin-server/src/runs/golden/task_inputs.json');
const write = process.argv.includes('--write');

// ---- generated test content ----
function crc32(buf) {
  let c, crc = 0xffffffff;
  for (const b of buf) { c = (crc ^ b) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; }
  return (crc ^ 0xffffffff) >>> 0;
}
function png(w, h, rgb) {
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(rgb, y * (w * 3 + 1) + 1 + x * 3);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const b64 = (buf) => ({ b64: Buffer.from(buf).toString('base64') });
const text = (s) => ({ b64: Buffer.from(s, 'utf8').toString('base64') });
const GATE_PNG = b64(png(4, 3, [0x1f, 0x6f, 0x8b]));
const CRANE_PNG = b64(png(2, 2, [0xe0, 0x7a, 0x1c]));
const JPEG = b64(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]));
const MiB = 1024 * 1024;

// One file entry: { path, b64 } | { path, fill: bytes } | { path, dir: true } | { path, link: target }.
const yard = [
  { path: 'references/gate-photo.png', ...GATE_PNG },
  { path: 'references/crane.png', ...CRANE_PNG },
  { path: 'notes/yard plan.txt', ...text('Meranti Yard, berth 4: two cranes on the night shift.\n') },
  { path: 'notes/bays.json', ...text(' {"bays": [1, 2, 3]}') },
  { path: 'gate-log.html', ...text('<!doctype html><title>Gate log</title>') },
];
const freezeCases = [
  { name: 'one image reference', files: yard, attachments: ['references/gate-photo.png'] },
  { name: 'references in order', files: yard, attachments: ['notes/yard plan.txt', 'references/gate-photo.png', 'gate-log.html', 'notes/bays.json'] },
  { name: 'a JPEG named .png (the type by the bytes)', files: [{ path: 'references/lying.png', ...JPEG }], attachments: ['references/lying.png'] },
  { name: 'types by the bytes', files: [
    { path: 'a.gif', ...text('GIF89a....') }, { path: 'a.webp', b64: Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')]).toString('base64') },
    { path: 'a.pdf', ...text('%PDF-1.7\n') }, { path: 'a.zip', b64: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0]).toString('base64') },
    { path: 'a.svg', ...text('\n  <SVG xmlns="http://www.w3.org/2000/svg"/>') }, { path: 'a.html', ...text('<HTML></HTML>') },
    { path: 'bad.json', ...text('{"crane": }') }, { path: 'a.bin', b64: Buffer.from([0xc3, 0x28, 0x00]).toString('base64') },
    { path: 'empty.txt', b64: '' }, { path: 'bom.txt', ...text('﻿{"a":1}') }, { path: 'nbsp.json', ...text(' [1]') },
  ], attachments: ['a.gif', 'a.webp', 'a.pdf', 'a.zip', 'a.svg', 'a.html', 'bad.json', 'a.bin', 'empty.txt', 'bom.txt', 'nbsp.json'] },
  { name: 'the same reference twice, an empty entry, an absolute path inside', files: yard, attachments: ['', 'references/crane.png', 'references/crane.png', '@ROOT@/notes/bays.json', './references/../gate-log.html'] },
  { name: 'a symlink', files: [...yard, { path: 'link.png', link: 'references/gate-photo.png' }], attachments: ['link.png'] },
  { name: 'a symlinked folder', files: [...yard, { path: 'refs', link: 'references' }], attachments: ['refs/crane.png'] },
  { name: 'a path outside the project', files: yard, outside: [{ path: 'secret.txt', ...text('not the project') }], attachments: ['../outside/secret.txt'] },
  { name: 'a symlink out of the project', files: [{ path: 'out.txt', link: '../outside/secret.txt' }], outside: [{ path: 'secret.txt', ...text('not the project') }], attachments: ['out.txt'] },
  { name: 'a missing file', files: yard, attachments: ['references/missing.png'] },
  { name: 'a folder', files: yard, attachments: ['references'] },
  { name: 'a file at the per-file cap', files: [{ path: 'big.txt', fill: 16 * MiB }], attachments: ['big.txt'] },
  { name: 'a file over the per-file cap', files: [{ path: 'big.txt', fill: 16 * MiB + 1 }], attachments: ['big.txt'] },
  { name: 'files over the task byte cap', files: [{ path: 'a.txt', fill: 11 * MiB }, { path: 'b.txt', fill: 11 * MiB }, { path: 'c.txt', fill: 11 * MiB }], attachments: ['a.txt', 'b.txt', 'c.txt'] },
  { name: '32 files', files: Array.from({ length: 32 }, (_, i) => ({ path: 'bay-' + i + '.txt', ...text('bay ' + i) })), attachments: Array.from({ length: 32 }, (_, i) => 'bay-' + i + '.txt') },
  { name: '33 files (too many)', files: Array.from({ length: 33 }, (_, i) => ({ path: 'bay-' + i + '.txt', ...text('bay ' + i) })), attachments: Array.from({ length: 33 }, (_, i) => 'bay-' + i + '.txt') },
  { name: 'comments only', files: yard, attachments: [], commentCount: 2 },
  { name: 'nothing attached', files: yard, attachments: [] },
  { name: 'a follow-up inherits', files: yard, attachments: [], commentCount: 1, prior: { attachments: ['references/gate-photo.png', 'notes/yard plan.txt'] } },
  { name: 'a follow-up adds one and repeats one', files: yard, attachments: ['references/crane.png', 'references/gate-photo.png'], prior: { attachments: ['references/gate-photo.png', 'notes/yard plan.txt'] } },
  { name: 'a follow-up of a follow-up', files: yard, attachments: ['gate-log.html'], prior: { attachments: ['references/crane.png'], prior: { attachments: ['references/gate-photo.png'] } } },
  { name: 'inherited within the count cap (repeats skipped)', files: Array.from({ length: 20 }, (_, i) => ({ path: 'bay-' + i + '.txt', ...text('bay ' + i) })), attachments: Array.from({ length: 13 }, (_, i) => 'bay-' + (i + 7) + '.txt'), prior: { attachments: Array.from({ length: 20 }, (_, i) => 'bay-' + i + '.txt') } },
  { name: 'inherited past the count cap', files: Array.from({ length: 33 }, (_, i) => ({ path: 'bay-' + i + '.txt', ...text('bay ' + i) })), attachments: Array.from({ length: 13 }, (_, i) => 'bay-' + (i + 20) + '.txt'), prior: { attachments: Array.from({ length: 20 }, (_, i) => 'bay-' + i + '.txt') } },
];

function materialize(dir, files) {
  for (const f of files) {
    const p = join(dir, f.path);
    mkdirSync(dirname(p), { recursive: true });
    if (f.dir) mkdirSync(p, { recursive: true });
    else if (f.link) symlinkSync(f.link, p);
    else if (f.fill !== undefined) writeFileSync(p, Buffer.alloc(f.fill, 0x6d));
    else writeFileSync(p, Buffer.from(f.b64, 'base64'));
  }
}
const sha = (b) => createHash('sha256').update(b).digest('hex');
const CONFIG = snap.buildOdNextTaskConfigurationV1({ taskType: 'discovery', locale: undefined, selectedAgentId: 'claude', sessionMode: 'design', model: undefined, reasoning: undefined, serviceTier: undefined, mediaExecution: { mode: 'enabled' }, route: 'full_plan', mode: 'unresolved' });
const taskId = (n) => 'odnext_' + String(n).padStart(32, '0');

function freeze(c) {
  const base = mkdtempSync(join(tmpdir(), 'spk-odb21-freeze-'));
  try {
    const project = join(base, 'project');
    mkdirSync(project, { recursive: true });
    materialize(project, c.files ?? []);
    if (c.outside) materialize(join(base, 'outside'), c.outside);
    const snapshots = join(base, 'od-next-task-inputs');
    const chain = [];
    for (let p = c; p; p = p.prior) chain.unshift(p);
    let descriptor = null;
    let result = null;
    for (const [i, step] of chain.entries()) {
      const attachments = step.attachments.map((a) => a.replace('@ROOT@', project));
      try {
        descriptor = snap.createOdNextTaskInputSnapshot({ snapshotsRoot: snapshots, taskExecutionId: taskId(i + 1), taskConfiguration: CONFIG, projectRoot: project, projectAttachments: attachments.filter((v) => typeof v === 'string' && v.length > 0), uploadRoot: join(base, 'uploads'), imagePaths: [], commentCount: step.commentCount ?? 0, linkedDirectoryCount: 0, mcpServerCount: 0, ...(descriptor ? { inheritedSnapshot: descriptor } : {}) });
      } catch (error) {
        if (i < chain.length - 1) throw new Error(c.name + ': a prior step failed: ' + error.message);
        result = { error: error.code ?? 'ERROR' };
        break;
      }
      if (i === chain.length - 1) {
        const dir = join(snapshots, descriptor.taskExecutionId);
        const loaded = snap.loadOdNextTaskInputSnapshot(descriptor, snapshots);
        const mode = (p) => (statSync(p).mode & 0o777).toString(8);
        result = {
          manifest: readFileSync(join(dir, 'manifest.json'), 'utf8'),
          files: readdirSync(join(dir, 'attachments')).sort().map((name) => ({ name, mode: mode(join(dir, 'attachments', name)), sha256: sha(readFileSync(join(dir, 'attachments', name))) })),
          modes: { snapshot: mode(dir), attachments: mode(join(dir, 'attachments')), manifest: mode(join(dir, 'manifest.json')) },
          attachmentFacts: loaded.attachmentFactsText,
          workspaceFacts: loaded.workspaceInputFactsText,
          references: loaded.attachmentReferences,
        };
      }
    }
    return result;
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}

const meranti = (over = {}) => ({ id: 'c-1', order: 1, filePath: 'gate-log.html', elementId: 'crane-table', selector: 'main > table.crane', label: 'Crane table', comment: 'Make the crane column wider', currentText: 'Crane Bay', pagePosition: { x: 12, y: 80, width: 640, height: 220 }, htmlHint: '<table class="crane">', ...over });
const commentCases = [
  { name: 'as Spekin sends one', comments: [meranti()] },
  { name: 'none', comments: [] },
  { name: 'not a list', comments: { id: 'c-1' } },
  { name: 'defaults and order', comments: [meranti({ id: '  ', order: 'x', label: '  ', pagePosition: null }), meranti({ order: 0.5 }), meranti({ order: -3, id: 'neg' }), meranti({ order: 2.5, id: 'half' })] },
  { name: 'dropped entries', comments: [null, 7, 'x', { filePath: 'a.html', elementId: 'e' }, { elementId: 'e', selector: 's' }, meranti()] },
  { name: 'whitespace and cuts', comments: [meranti({ comment: '  keep\tinner  space ', currentText: ' a \n\n b '.repeat(40), htmlHint: 'h'.repeat(181), intent: 'i'.repeat(300) })] },
  { name: 'a cut through an emoji', comments: [meranti({ currentText: 'x'.repeat(156) + '\u{1F6A2}tail' })] },
  { name: 'intent as the comment', comments: [meranti({ comment: '', intent: ' widen  it ' })] },
  { name: 'a query', comments: [meranti({ commentContext: 'query' })] },
  { name: 'a style', comments: [meranti({ style: { color: ' rgb(1, 2,  3) ', fontWeight: 700, lineHeight: '\n', textAlign: 'center', fontFamily: 'f'.repeat(130), unknown: 'x' } })] },
  { name: 'a deck slide', comments: [meranti({ slideIndex: 2.7 }), meranti({ id: 'c-2', order: 2, slideIndex: -1 })] },
  { name: 'pod (not ported)', comments: [meranti({ selectionKind: 'pod', podMembers: [{ elementId: 'a', selector: 'b' }] })] },
  { name: 'visual (not ported)', comments: [meranti({ selectionKind: 'visual', screenshotPath: '/tmp/x.png' })] },
  { name: 'images (not ported)', comments: [meranti({ imageAttachments: [{ path: '/tmp/x.png' }] })] },
];
const comments = commentCases.map((c) => {
  const normalized = pi.normalizeCommentAttachments(c.comments);
  // A cut through a surrogate pair leaves a lone surrogate this port's strings cannot hold: not ported.
  const lone = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(JSON.stringify(normalized).replace(/\\u/g, '\\u'));
  const loneText = normalized.some((n) => /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(JSON.stringify(n, (k, v) => v) && Object.values(n).filter((v) => typeof v === 'string').join('\n')));
  const ported = !loneText && !lone && !(Array.isArray(c.comments) && c.comments.some((x) => x && typeof x === 'object' && (x.selectionKind === 'pod' || x.selectionKind === 'visual' || (Array.isArray(x.imageAttachments) && x.imageAttachments.length > 0))));
  return ported
    ? { name: c.name, comments: c.comments, ported, normalized: JSON.stringify(normalized), hint: pi.renderCommentAttachmentHint(normalized) }
    : { name: c.name, comments: c.comments, ported, normalized: null, hint: null };
});
const referenceCases = [
  { name: 'kept and dropped', files: yard, attachments: ['references/gate-photo.png', '', 'references/missing.png', '../outside.txt', 'references', '@ROOT@/gate-log.html', 'notes/yard plan.txt'] },
  { name: 'none', files: yard, attachments: [] },
];
const references = referenceCases.map((c) => {
  const base = mkdtempSync(join(tmpdir(), 'spk-odb21-refs-'));
  try {
    const project = join(base, 'project');
    mkdirSync(project, { recursive: true });
    materialize(project, c.files);
    const safe = pi.resolveSafeProjectAttachments(project, c.attachments.map((a) => a.replace('@ROOT@', project))).map((a) => a.split(project).join('@ROOT@'));
    return { name: c.name, files: c.files, attachments: c.attachments, safe, hint: pi.formatProjectAttachmentHint(safe) };
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

const golden = {
  about: 'OD-B21 (card A4): the daemon\'s attachment freeze, comment normaliser and reference list, recorded by tools/parity/task-inputs-golden.mjs from the compiled daemon (fictional Meranti Yard content, generated images).',
  configuration: CONFIG,
  freeze: freezeCases.map((c) => ({ name: c.name, case: c, expect: freeze(c) })),
  comments,
  references,
};
const textOut = JSON.stringify(golden, null, 1) + '\n';
let current = null;
try { current = readFileSync(out, 'utf8'); } catch {}
const errors = golden.freeze.filter((c) => c.expect.error).length;
if (write) {
  writeFileSync(out, textOut);
  console.log('task-inputs-golden: wrote ' + golden.freeze.length + ' freeze cases (' + errors + ' refused by the daemon), ' + comments.length + ' comment cases, ' + references.length + ' reference cases');
} else if (current !== textOut) {
  console.error('task-inputs-golden: ' + out + ' is not what the daemon gives now; run with --write');
  process.exit(1);
} else {
  console.log('task-inputs-golden: ' + golden.freeze.length + ' freeze cases (' + errors + ' refused by the daemon), ' + comments.length + ' comment cases, ' + references.length + ' reference cases; current');
}
