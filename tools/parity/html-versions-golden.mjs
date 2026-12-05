// Golden cases for the Rust port of the end-of-run HTML work in
// crates/spekin-server/src/runs/html_versions.rs (OD-B13):
//   1. snapshotAiHtmlVersionsForRun (apps/daemon/src/run-html-version-snapshots.ts) with the parts of
//      project-file-versions.ts it drives (.file-versions/<24 hex>/manifest.json and NNNN-<id>.html);
//   2. the inferred artifact sidecars written when a run closes (server.ts ~17420-17445, the loop
//      copied below as written there, over the compiled listFiles / isRunTouchedProjectFile /
//      reconcileHtmlArtifactManifest of projects.ts).
// Each case builds a made-up project folder (fictional "Meranti Yard" pages only) in a temporary
// directory, runs the COMPILED daemon functions (apps/daemon/dist) over it and records every file
// and folder left behind, byte for byte. Version ids (randomUUID) and Date.now() are replaced by
// fixed values; the ids are recorded in the order the Rust port asks for them (the order of the
// touched paths), whatever order the daemon's parallel work happened to draw them in.
//
//   node tools/parity/html-versions-golden.mjs          check: exit 1 if the golden would change
//   node tools/parity/html-versions-golden.mjs --write  write it again
import crypto from 'node:crypto';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const dist = path.resolve(repo, 'vendor/open-design/apps/daemon/dist');
const target = path.resolve(repo, 'crates/spekin-server/src/runs/golden/html_versions.json');

// Fixed ids: every randomUUID the daemon draws comes from this pool.
let pool = [];
let drawn = 0;
crypto.randomUUID = () => {
  const id = pool[drawn];
  drawn += 1;
  if (!id) throw new Error('id pool exhausted');
  return id;
};
syncBuiltinESMExports();
let clock = 0;
Date.now = () => clock;

const { snapshotAiHtmlVersionsForRun } = await import(pathToFileURL(path.join(dist, 'run-html-version-snapshots.js')).href);
const { listFiles, isRunTouchedProjectFile, reconcileHtmlArtifactManifest, resolveProjectDir } =
  await import(pathToFileURL(path.join(dist, 'projects.js')).href);

const cases = [];
let caseNo = 0;

function makeIds(step) {
  const out = [];
  for (let n = 1; n <= 9; n += 1) {
    out.push('00000000-0000-4000-8000-' + String(caseNo).padStart(4, '0') + String(step).padStart(4, '0') + String(n).padStart(4, '0'));
  }
  return out;
}

/** Lay a setup list out under root: {path, text} | {path, base64} | {dir} | {link, target}; mtime in ms. */
function lay(root, items) {
  for (const item of items) {
    if (item.dir !== undefined) {
      fs.mkdirSync(path.join(root, item.dir), { recursive: true });
      continue;
    }
    if (item.link !== undefined) {
      fs.mkdirSync(path.dirname(path.join(root, item.link)), { recursive: true });
      fs.symlinkSync(item.target, path.join(root, item.link));
      continue;
    }
    if (item.remove !== undefined) {
      fs.rmSync(path.join(root, item.remove), { recursive: true, force: true });
      continue;
    }
    const full = path.join(root, item.path);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, item.base64 !== undefined ? Buffer.from(item.base64, 'base64') : item.text);
    if (item.mtime !== undefined) fs.utimesSync(full, new Date(item.mtime), new Date(item.mtime));
  }
}

/** Every folder, file and link under root, sorted by path. */
function tree(root) {
  const out = [];
  const walk = (rel) => {
    const full = rel ? path.join(root, rel) : root;
    for (const name of fs.readdirSync(full).sort()) {
      const childRel = rel ? rel + '/' + name : name;
      const st = fs.lstatSync(path.join(root, childRel));
      if (st.isSymbolicLink()) out.push({ path: childRel, link: fs.readlinkSync(path.join(root, childRel)) });
      else if (st.isDirectory()) {
        out.push({ path: childRel, dir: true });
        walk(childRel);
      } else {
        const bytes = fs.readFileSync(path.join(root, childRel));
        const text = bytes.toString('utf8');
        out.push(Buffer.from(text, 'utf8').equals(bytes) ? { path: childRel, text } : { path: childRel, base64: bytes.toString('base64') });
      }
    }
  };
  walk('');
  return out;
}

function scrub(text, root) {
  const real = fs.realpathSync(root);
  return String(text).split(real).join('<root>').split(root).join('<root>');
}

/** The new ids, in the order of the work list (touched HTML paths inside the project, deduped). */
function idsInWorkOrder(root, projectRoot, touched, pooled) {
  const byFile = new Map();
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.name === 'manifest.json' && dir.includes('.file-versions')) {
        let raw;
        try { raw = JSON.parse(fs.readFileSync(full, 'utf8')); } catch { continue; }
        for (const entry of Array.isArray(raw?.entries) ? raw.entries : []) {
          if (pooled.has(entry?.id)) byFile.set(raw.fileName, entry.id);
        }
      }
    }
  };
  walk(root);
  const seen = new Set();
  const ids = [];
  for (const filePath of touched) {
    if (!/\.html?$/i.test(filePath)) continue;
    const rel = path.relative(projectRoot, filePath);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue;
    if (seen.has(rel)) continue;
    seen.add(rel);
    const safe = rel.replace(/\\/g, '/').split('/').filter(Boolean).join('/');
    if (byFile.has(safe)) ids.push(byFile.get(safe));
  }
  if (ids.length !== new Set(ids).size || ids.length !== [...pooled].filter((id) => [...byFile.values()].includes(id)).length) {
    throw new Error('could not order the drawn ids');
  }
  return ids;
}

function swapIds(text, rename) {
  if (rename.size === 0) return text;
  const re = new RegExp([...rename.keys()].join('|'), 'g');
  return text.replace(re, (id) => rename.get(id));
}

/** Apply an id renaming to every file name and file text under root. */
function canonicalise(root, rename) {
  if ([...rename].every(([a, b]) => a === b)) return;
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        walk(full);
        continue;
      }
      if (!e.isFile()) continue;
      const text = fs.readFileSync(full);
      const swapped = swapIds(text.toString('latin1'), rename);
      if (swapped !== text.toString('latin1')) fs.writeFileSync(full, Buffer.from(swapped, 'latin1'));
      const name = swapIds(e.name, rename);
      if (name !== e.name) fs.renameSync(full, path.join(dir, name));
    }
  };
  walk(root);
}

/**
 * A snapshot case: setup, then steps; each step may lay more files, then runs
 * snapshotAiHtmlVersionsForRun with touched paths given relative to the temporary root.
 */
async function snapshot(name, { projectId = 'meranti-yard', projectRoot = 'projects/meranti-yard', setup = [], steps, messageVaries = false }) {
  caseNo += 1;
  const root = fs.mkdtempSync(path.join(tmpdir(), 'odb13-html-versions-'));
  try {
    lay(root, setup);
    const recorded = [];
    for (const [index, step] of steps.entries()) {
      lay(root, step.lay ?? []);
      pool = makeIds(index + 1);
      drawn = 0;
      clock = step.now ?? 1767225600000 + index * 60000;
      const touched = step.touched.map((rel) => path.join(root, rel));
      let outcome;
      try {
        const result = await snapshotAiHtmlVersionsForRun({
          projectsRoot: path.join(root, 'projects'),
          projectId,
          projectRoot: path.join(root, projectRoot),
          diff: { touchedPaths: touched },
          prompt: step.prompt === undefined ? 'Draw the Meranti Yard landing page' : step.prompt,
          ...(step.promptSource ? { promptSource: step.promptSource } : {}),
        });
        outcome = { result };
      } catch (err) {
        outcome = {
          error: {
            name: err.name,
            code: err.code,
            message: scrub(err.message, root),
            failures: (err.failures ?? []).map((f) => ({ fileName: f.fileName, message: scrub(f.message, root) })),
          },
        };
      }
      const pooled = new Set(pool.slice(0, drawn));
      const drawnInWorkOrder = idsInWorkOrder(root, path.join(root, projectRoot), touched, pooled);
      // The daemon's parallel pages draw ids in whatever order their I/O ends; rename them on disk
      // (and in the result) so the n-th page in touched order holds the n-th id, as the port draws.
      const rename = new Map(drawnInWorkOrder.map((id, n) => [id, pool[n]]));
      canonicalise(root, rename);
      if (outcome.result) outcome.result = JSON.parse(swapIds(JSON.stringify(outcome.result), rename));
      const ids = pool.slice(0, drawnInWorkOrder.length);
      recorded.push({
        lay: step.lay ?? [],
        touched: step.touched,
        prompt: step.prompt === undefined ? 'Draw the Meranti Yard landing page' : step.prompt,
        promptSource: step.promptSource ?? null,
        now: clock,
        ids,
        ...outcome,
        after: tree(root),
      });
    }
    cases.push({ name, kind: 'snapshot', projectId, projectRoot, setup, messageVaries, steps: recorded });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

/** A run-close case: setup (with mtimes), then the server.ts loop with the run's start time. */
async function reconcile(name, { projectDir = 'projects/meranti-yard', setup, runStart }) {
  caseNo += 1;
  const root = fs.mkdtempSync(path.join(tmpdir(), 'odb13-html-versions-'));
  try {
    lay(root, setup);
    const before = new Set(tree(root).map((e) => e.path));
    const projectsDir = path.join(root, 'projects');
    const projectId = path.basename(projectDir);
    // As server.ts writes it (the external-folder form passes metadata.baseDir instead).
    const metadata = projectDir.startsWith('projects/') ? undefined : { baseDir: path.join(root, projectDir) };
    const runStartTimeMs = runStart;
    {
      // ---- server.ts ~17428-17445, unchanged but for names ----
      try {
        const files = await listFiles(projectsDir, projectId, { metadata });
        const dir = resolveProjectDir(projectsDir, projectId, metadata);
        for (const f of files) {
          const ext = f.name.slice(f.name.lastIndexOf('.')).toLowerCase();
          if (ext !== '.html' && ext !== '.htm') continue;
          try {
            const filePath = path.join(dir, f.name);
            const st = await fs.promises.stat(filePath);
            if (!isRunTouchedProjectFile(st.mtimeMs, runStartTimeMs)) continue;
            await reconcileHtmlArtifactManifest(projectsDir, projectId, f.name, metadata);
          } catch { /* per-file best-effort */ }
        }
      } catch { /* project-level best-effort */ }
    }
    const after = tree(root);
    const written = after.filter((e) => !before.has(e.path)).map((e) => e.path).sort();
    cases.push({ name, kind: 'reconcile', projectDir, setup, runStart, written, after });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

const P = 'projects/meranti-yard/';
const page = (title) => '<!doctype html><html><head><title>' + title + '</title></head><body><h1>' + title + '</h1></body></html>';
const manifest = (fileName, body) => JSON.stringify({ schemaVersion: 2, fileName, ...body }, null, 2);
const key = (name) => crypto.createHash('sha256').update(name).digest('hex').slice(0, 24);
const store = (name) => P + '.file-versions/' + key(name) + '/';
const digest = (text) => crypto.createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');

// ---------------------------------------------------------------- snapshots
await snapshot('first version of one page', {
  setup: [{ path: P + 'index.html', text: page('Meranti Yard') }],
  steps: [{ touched: [P + 'index.html'], promptSource: 'message' }],
});
await snapshot('second version after a change', {
  setup: [{ path: P + 'index.html', text: page('Meranti Yard') }],
  steps: [
    { touched: [P + 'index.html'], promptSource: 'message' },
    { lay: [{ path: P + 'index.html', text: page('Meranti Yard, berths') }], touched: [P + 'index.html'], prompt: 'Add the berths', promptSource: 'message' },
  ],
});
await snapshot('unchanged content is not versioned again', {
  setup: [{ path: P + 'index.html', text: page('Meranti Yard') }],
  steps: [
    { touched: [P + 'index.html'], promptSource: 'message' },
    { touched: [P + 'index.html'], prompt: 'Nothing to change', promptSource: 'message' },
    { lay: [{ path: P + 'index.html', text: page('Meranti Yard v3') }], touched: [P + 'index.html'], prompt: null },
  ],
});
await snapshot('several pages and non-html files', {
  setup: [
    { path: P + 'index.html', text: page('Home') },
    { path: P + 'tide-table.html', text: page('Tide table') },
    { path: P + 'styles.css', text: 'h1{color:teal}' },
    { path: P + 'crane.png', base64: 'iVBORw0KGgo=' },
    { path: P + 'notes.md', text: '# Meranti notes' },
  ],
  steps: [{ touched: [P + 'styles.css', P + 'tide-table.html', P + 'crane.png', P + 'index.html', P + 'notes.md'], promptSource: 'message' }],
});
await snapshot('nested paths and .htm', {
  setup: [
    { path: P + 'pages/about.html', text: page('About the yard') },
    { path: P + 'a/b/c/deep.htm', text: page('Deep') },
  ],
  steps: [{ touched: [P + 'pages/about.html', P + 'a/b/c/deep.htm'] }],
});
await snapshot('upper-case extensions', {
  setup: [
    { path: P + 'BERTHS.HTML', text: page('Berths') },
    { path: P + 'Gate.Htm', text: page('Gate') },
  ],
  steps: [{ touched: [P + 'BERTHS.HTML', P + 'Gate.Htm'], promptSource: 'project' }],
});
await snapshot('the same path twice is versioned once', {
  setup: [{ path: P + 'index.html', text: page('Twice') }],
  steps: [{ touched: [P + 'index.html', P + 'index.html'] }],
});
await snapshot('paths outside the project are skipped', {
  setup: [
    { path: P + 'index.html', text: page('Inside') },
    { path: 'projects/meranti-yard2/index.html', text: page('Sibling') },
    { path: 'elsewhere/out.html', text: page('Elsewhere') },
  ],
  steps: [{ touched: ['projects/meranti-yard2/index.html', 'elsewhere/out.html', P + 'index.html'] }],
});
await snapshot('no touched paths', {
  setup: [{ path: P + 'index.html', text: page('Quiet') }],
  steps: [{ touched: [] }],
});
await snapshot('empty project id', {
  projectId: '',
  setup: [{ path: P + 'index.html', text: page('No id') }],
  steps: [{ touched: [P + 'index.html'] }],
});
await snapshot('unsafe project id', {
  projectId: '..',
  setup: [{ path: P + 'index.html', text: page('Dots') }],
  steps: [{ touched: [P + 'index.html'] }],
});
await snapshot('unsafe project id with two pages', {
  projectId: 'meranti yard',
  setup: [{ path: P + 'index.html', text: page('Space') }, { path: P + 'b.html', text: page('B') }],
  steps: [{ touched: [P + 'index.html', P + 'b.html'] }],
});
await snapshot('prompt kinds', {
  setup: [{ path: P + 'index.html', text: page('One') }],
  steps: [
    { touched: [P + 'index.html'], prompt: null },
    { lay: [{ path: P + 'index.html', text: page('Two') }], touched: [P + 'index.html'], prompt: '   \n\t ' , promptSource: 'message' },
    { lay: [{ path: P + 'index.html', text: page('Three') }], touched: [P + 'index.html'], prompt: '  Make the quay map bigger \u2028', promptSource: 'message' },
  ],
});
await snapshot('existing manual version with the same content', {
  setup: [
    { path: P + 'index.html', text: page('Manual') },
    { path: store('index.html') + '0001-m1.html', text: page('Older') },
    { path: store('index.html') + '0002-m2.html', text: page('Manual') },
    { path: store('index.html') + 'manifest.json', text: manifest('index.html', {
      currentVersionId: 'm2',
      entries: [
        { id: 'm1', fileName: 'index.html', version: 1, label: 'Version 1', createdAt: 1764547200000, source: 'ai', prompt: 'first', size: 10, mime: 'text/html; charset=utf-8', kind: 'html', contentPath: '0001-m1.html', contentDigest: digest(page('Older')), promptSource: 'message' },
        { id: 'm2', fileName: 'index.html', version: 2, label: 'Hand edit', createdAt: 1764547300000, source: 'manual', prompt: null, size: 99, mime: 'text/html; charset=utf-8', kind: 'html', contentPath: '0002-m2.html', promptSource: 'manual', parentVersionId: 'm1' },
      ],
    }) },
  ],
  steps: [{ touched: [P + 'index.html'], promptSource: 'message' }],
});
await snapshot('existing manual versions, new content', {
  setup: [
    { path: P + 'index.html', text: page('After manual') },
    { path: store('index.html') + '0001-m1.html', text: page('Older') },
    { path: store('index.html') + '0002-m2.html', text: page('Manual') },
    { path: store('index.html') + 'manifest.json', text: manifest('index.html', {
      currentVersionId: 'm2',
      entries: [
        { id: 'm1', fileName: 'index.html', version: 1, label: 'Version 1', createdAt: 1764547200000, source: 'ai', prompt: 'first', size: 10, mime: 'text/html; charset=utf-8', kind: 'html', contentPath: '0001-m1.html', contentDigest: digest(page('Older')), promptSource: 'message' },
        { id: 'm2', fileName: 'index.html', version: 2, label: 'Hand edit', createdAt: 1764547300000, source: 'manual', prompt: null, size: 99, mime: 'text/html; charset=utf-8', kind: 'html', contentPath: '0002-m2.html', promptSource: 'manual', restoreFromVersionId: 'm1', parentVersionId: 'm1', contentDigest: digest(page('Manual')) },
      ],
    }) },
  ],
  steps: [{ touched: [P + 'index.html'], promptSource: 'message' }],
});
await snapshot('legacy manifest with damaged entries', {
  setup: [
    { path: P + 'index.html', text: page('Legacy') },
    { path: store('index.html') + 'l2.html', text: page('Legacy') },
    { path: store('index.html') + 'manifest.json', text: JSON.stringify({
      fileName: 'whatever.html',
      entries: [
        { id: 'l1', version: '3', label: '  ', size: '12', mime: 7, prompt: '  first prompt  ', source: 'sync' },
        { id: 'bad id', version: 1 },
        null,
        ['l9'],
        { id: 'l2', version: null, createdAt: '1764547200000', kind: 'deck', contentPath: 'l2.html', promptSource: 'restore', contentDigest: 'ABC' },
      ],
    }) },
  ],
  steps: [{ touched: [P + 'index.html'] }],
});
await snapshot('legacy manifest, changed content', {
  setup: [
    { path: P + 'index.html', text: page('Legacy changed') },
    { path: store('index.html') + 'l2.html', text: page('Legacy') },
    { path: store('index.html') + 'manifest.json', text: JSON.stringify({
      schemaVersion: '1',
      entries: [
        { id: 'l1', version: '3', label: '  ', size: '12', mime: 7, prompt: '  first prompt  ', source: 'sync', createdAt: [] },
        { id: 'l2', version: [4], createdAt: ' 0x10 ', size: true, kind: 'deck', contentPath: '../l2.html', promptSource: 'restore', restoreFromVersionId: 'l1', contentDigest: digest('x'), origin: { entrySurface: 'unknown', runId: 'r1' } },
        { id: 'l3', version: '1e1', createdAt: '-Infinity', size: '', label: 'Kept label', origin: { entrySurface: 'external_mcp', externalPluginId: 'open-design', pluginWorkflowId: 'wf.1', runId: 'run:9' } },
        { id: 'l4', version: 'x', createdAt: { a: 1 }, size: [1, 2], origin: { entrySurface: 'od_cli', externalPluginId: null } },
        { id: 'l5', version: 2.5, createdAt: 1.5e3, size: -0, origin: { entrySurface: 'open_design_ui', pluginWorkflowId: '' } },
      ],
    }) },
  ],
  steps: [{ touched: [P + 'index.html'], promptSource: 'message' }],
});
await snapshot('corrupt manifest fails that page only', {
  messageVaries: true,
  setup: [
    { path: P + 'index.html', text: page('Corrupt') },
    { path: P + 'quay.html', text: page('Quay') },
    { path: store('index.html') + 'manifest.json', text: '{"schemaVersion": 2, "entries": [' },
  ],
  steps: [{ touched: [P + 'index.html', P + 'quay.html'] }],
});
await snapshot('manifest that is not an object', {
  setup: [
    { path: P + 'index.html', text: page('Array') },
    { path: P + 'b.html', text: page('Null') },
    { path: P + 'c.html', text: page('Text') },
    { path: store('index.html') + 'manifest.json', text: '[1,2]' },
    { path: store('b.html') + 'manifest.json', text: 'null' },
    { path: store('c.html') + 'manifest.json', text: '"entries"' },
  ],
  steps: [{ touched: [P + 'index.html', P + 'b.html', P + 'c.html'] }],
});
await snapshot('deleted store starts again', {
  setup: [
    { path: P + 'index.html', text: page('Again') },
    { path: store('index.html') + '0001-d1.html', text: page('Again') },
    { path: store('index.html') + 'manifest.json', text: manifest('index.html', {
      currentVersionId: 'd1', deletedAt: 1764547200000,
      entries: [{ id: 'd1', version: 1, createdAt: 1764547100000, contentPath: '0001-d1.html' }],
    }) },
  ],
  steps: [{ touched: [P + 'index.html'], promptSource: 'message' }],
});
await snapshot('plugin origin on the current version', {
  setup: [
    { path: P + 'index.html', text: page('Origin') },
    { path: store('index.html') + '0001-o1.html', text: page('Origin') },
    { path: store('index.html') + 'manifest.json', text: manifest('index.html', {
      currentVersionId: 'o1',
      entries: [{ id: 'o1', version: 1, createdAt: 1764547100000, contentPath: '0001-o1.html', origin: { runId: 'run-7', entrySurface: 'external_mcp', pluginWorkflowId: 'wf-2', externalPluginId: 'open-design', extra: 1 } }],
    }) },
  ],
  steps: [{ touched: [P + 'index.html'] }],
});
await snapshot('invalid origin is dropped and dedupe holds', {
  setup: [
    { path: P + 'index.html', text: page('Bad origin') },
    { path: store('index.html') + '0001-o1.html', text: page('Bad origin') },
    { path: store('index.html') + 'manifest.json', text: manifest('index.html', {
      currentVersionId: 'o1',
      entries: [{ id: 'o1', version: 1, createdAt: 1764547100000, contentPath: '0001-o1.html', origin: { entrySurface: 'external_mcp', externalPluginId: 'other' } }],
    }) },
  ],
  steps: [{ touched: [P + 'index.html'] }],
});
await snapshot('current content file missing', {
  setup: [
    { path: P + 'index.html', text: page('Missing') },
    { path: store('index.html') + 'manifest.json', text: manifest('index.html', {
      currentVersionId: 'g1',
      entries: [{ id: 'g1', version: 4, createdAt: 1764547100000, contentPath: '0004-g1.html' }],
    }) },
  ],
  steps: [{ touched: [P + 'index.html'] }],
});
await snapshot('current version id not in the entries', {
  setup: [
    { path: P + 'index.html', text: page('Stray') },
    { path: store('index.html') + 'g1.html', text: page('Stray') },
    { path: store('index.html') + 'manifest.json', text: manifest('index.html', {
      currentVersionId: 'nope',
      entries: [{ id: 'g1', version: 1, createdAt: 1764547100000 }],
    }) },
  ],
  steps: [{ touched: [P + 'index.html'] }],
});
await snapshot('touched page no longer on disk', {
  setup: [{ path: P + 'kept.html', text: page('Kept') }],
  steps: [{ touched: [P + 'gone.html', P + 'kept.html'] }],
});
await snapshot('reserved folders fail', {
  setup: [
    { path: P + '.live-artifacts/live.html', text: page('Live') },
    { path: P + 'x/.file-versions/y.html', text: page('Inner') },
  ],
  steps: [{ touched: [P + '.live-artifacts/live.html', P + 'x/.file-versions/y.html'] }],
});
await snapshot('imported folder keeps versions under the projects root', {
  projectRoot: 'imported/meranti-site',
  setup: [{ path: 'imported/meranti-site/index.html', text: page('Imported') }, { dir: 'projects/meranti-yard' }],
  steps: [{ touched: ['imported/meranti-site/index.html'], promptSource: 'message' }],
});
await snapshot('multibyte and invalid UTF-8 content', {
  setup: [
    { path: P + 'kampung.html', text: '<h1>Dermaga Meranti — ü 港 🚢</h1>' },
    { path: P + 'broken.html', base64: Buffer.from([0x3c, 0x70, 0x3e, 0xff, 0xfe, 0xe2, 0x82, 0x3c, 0x2f, 0x70, 0x3e]).toString('base64') },
  ],
  steps: [{ touched: [P + 'kampung.html', P + 'broken.html'] }],
});
await snapshot('fractional and huge version numbers', {
  setup: [
    { path: P + 'index.html', text: page('Numbers') },
    { path: P + 'big.html', text: page('Big') },
    { path: store('index.html') + 'manifest.json', text: manifest('index.html', {
      currentVersionId: null,
      entries: [{ id: 'f1', version: 2.5, createdAt: 1764547100000 }, { id: 'f2', version: -4, createdAt: 1764547100001 }],
    }) },
    { path: store('big.html') + 'manifest.json', text: manifest('big.html', {
      entries: [{ id: 'h1', version: 1e21, createdAt: 1764547100000 }],
    }) },
  ],
  steps: [{ touched: [P + 'index.html', P + 'big.html'] }],
});
await snapshot('empty page', {
  setup: [{ path: P + 'blank.html', text: '' }],
  steps: [{ touched: [P + 'blank.html'] }, { touched: [P + 'blank.html'] }],
});
await snapshot('names with spaces, unicode and a backslash', {
  setup: [
    { path: P + 'Meranti Yard ü.html', text: page('Spaced') },
    { path: P + 'gate\\north.html', text: page('Backslash') },
  ],
  steps: [{ touched: [P + 'Meranti Yard ü.html', P + 'gate\\north.html'] }],
});
await snapshot('two failures', {
  setup: [{ path: P + 'ok.html', text: page('Ok') }],
  steps: [{ touched: [P + 'gone-1.html', P + 'ok.html', P + 'gone-2.htm'] }],
});
await snapshot('manifest.json is a folder', {
  setup: [{ path: P + 'index.html', text: page('Folder') }, { dir: store('index.html') + 'manifest.json' }],
  steps: [{ touched: [P + 'index.html'] }],
});
await snapshot('a touched folder named like a page', {
  setup: [{ dir: P + 'folder.html' }],
  steps: [{ touched: [P + 'folder.html'] }],
});
await snapshot('four runs on two pages', {
  setup: [{ path: P + 'index.html', text: page('A1') }, { path: P + 'berths.html', text: page('B1') }],
  steps: [
    { touched: [P + 'berths.html', P + 'index.html'], promptSource: 'message', now: 1767225600123 },
    { lay: [{ path: P + 'index.html', text: page('A2') }], touched: [P + 'index.html', P + 'berths.html'], prompt: 'Change A', promptSource: 'message' },
    { lay: [{ path: P + 'berths.html', text: page('B2') }, { path: P + 'index.html', text: page('A3') }], touched: [P + 'berths.html', P + 'index.html'], prompt: 'Both', promptSource: 'message' },
    { touched: [P + 'index.html'], prompt: 'Again' },
  ],
});

// ---------------------------------------------------------------- run-close sidecars
const T = 1767225600000;
await reconcile('touched page gets an inferred sidecar', {
  setup: [{ path: P + 'index.html', text: page('Home'), mtime: T + 5000 }],
  runStart: T,
});
await reconcile('deck names', {
  setup: [
    { path: P + 'pitch-deck.html', text: page('Pitch'), mtime: T + 1 },
    { path: P + 'Quay-SLIDES.HTML', text: page('Slides'), mtime: T + 2 },
    { path: P + 'slides.htm', text: page('Htm slides'), mtime: T + 3 },
    { path: P + 'pitch.HTM', text: page('Pitch htm'), mtime: T + 4 },
  ],
  runStart: T,
});
await reconcile('sidecar already present', {
  setup: [
    { path: P + 'index.html', text: page('Home'), mtime: T + 10 },
    { path: P + 'index.html.artifact.json', text: '{"version":1,"kind":"html","title":"Home","entry":"index.html","renderer":"html","exports":["html"]}' },
    { path: P + 'broken.html', text: page('Broken'), mtime: T + 10 },
    { path: P + 'broken.html.artifact.json', text: 'not json' },
    { path: P + 'dir.html', text: page('Dir'), mtime: T + 10 },
    { dir: P + 'dir.html.artifact.json' },
  ],
  runStart: T,
});
await reconcile('mtime grace of one second', {
  setup: [
    { path: P + 'old.html', text: page('Old'), mtime: T - 1001 },
    { path: P + 'edge.html', text: page('Edge'), mtime: T - 1000 },
    { path: P + 'just.html', text: page('Just'), mtime: T - 999 },
    { path: P + 'ancient.html', text: page('Ancient'), mtime: 86400000 },
  ],
  runStart: T,
});
await reconcile('non-html files are left alone', {
  setup: [
    { path: P + 'notes.md', text: '# notes', mtime: T + 1 },
    { path: P + 'logo.svg', text: '<svg/>', mtime: T + 1 },
    { path: P + 'page.html.bak', text: page('Bak'), mtime: T + 1 },
    { path: P + 'html', text: 'no dot', mtime: T + 1 },
  ],
  runStart: T,
});
await reconcile('nested, hidden and ignored folders', {
  setup: [
    { path: P + 'pages/about.html', text: page('About'), mtime: T + 1 },
    { path: P + 'pages/deep/er/tide.htm', text: page('Tide'), mtime: T + 1 },
    { path: P + 'node_modules/pkg/readme.html', text: page('Pkg'), mtime: T + 1 },
    { path: P + 'dist/index.html', text: page('Dist'), mtime: T + 1 },
    { path: P + 'DerivedData-x/a.html', text: page('Derived'), mtime: T + 1 },
    { path: P + '.hidden/a.html', text: page('Hidden'), mtime: T + 1 },
    { path: P + '.dot.html', text: page('Dot'), mtime: T + 1 },
    { path: P + 'Build/b.html', text: page('Build upper'), mtime: T + 1 },
  ],
  runStart: T,
});
await reconcile('vite entry with a config file', {
  setup: [
    { path: P + 'index.html', text: '<div id="app"></div><script type="module" src="/src/main.ts"></script>', mtime: T + 1 },
    { path: P + 'vite.config.ts', text: 'export default {}', mtime: T + 1 },
    { path: P + 'sub/index.htm', text: '<SCRIPT TYPE=\'module\' defer SRC="/src/x.js">', mtime: T + 1 },
  ],
  runStart: T,
});
await reconcile('vite entry from package.json', {
  setup: [
    { path: P + 'index.html', text: '<script type="module" src="/src/main.js"></script>', mtime: T + 1 },
    { path: P + 'package.json', text: '{"devDependencies":{"vite":"^6"}}', mtime: T + 1 },
    { path: P + 'other.html', text: '<script type="module" src="/src/main.js"></script>', mtime: T + 1 },
  ],
  runStart: T,
});
await reconcile('index without vite', {
  setup: [
    { path: P + 'index.html', text: '<script type="module" src="/src/main.js"></script>', mtime: T + 1 },
    { path: P + 'package.json', text: '{"dependencies":{"vite":""}}', mtime: T + 1 },
    { path: P + 'pages/index.html', text: '<script type="module" src="./main.js"></script>', mtime: T + 1 },
    { dir: P + 'vite.config.js' },
  ],
  runStart: T,
});
await reconcile('names the manifest check refuses or changes', {
  setup: [
    { path: P + 'a..b.html', text: page('Dots'), mtime: T + 1 },
    { path: P + 'x'.repeat(201) + '.html', text: page('Long'), mtime: T + 1 },
    { path: P + 'y'.repeat(195) + '.html', text: page('Long enough'), mtime: T + 1 },
    { path: P + ' spaced .html', text: page('Spaced'), mtime: T + 1 },
    { path: P + 'Dermaga ü.html', text: page('Unicode'), mtime: 1767225600999.5 },
  ],
  runStart: T,
});
await reconcile('links are not followed', {
  setup: [
    { path: 'elsewhere/real.html', text: page('Real'), mtime: T + 1 },
    { link: P + 'linked.html', target: '../../elsewhere/real.html' },
    { path: P + 'own.html', text: page('Own'), mtime: T + 1 },
    { link: P + 'own.html.artifact.json', target: '../../elsewhere/missing.json' },
  ],
  runStart: T,
});
await reconcile('imported folder', {
  projectDir: 'imported/meranti-site',
  setup: [
    { path: 'imported/meranti-site/index.html', text: page('Imported'), mtime: T + 1 },
    { path: 'imported/meranti-site/old.html', text: page('Old'), mtime: T - 5000 },
  ],
  runStart: T,
});
await reconcile('missing project folder', { setup: [{ dir: 'projects' }], runStart: T });

const text = JSON.stringify({ about: 'OD-B13 golden: tools/parity/html-versions-golden.mjs over the compiled daemon; fictional data only.', cases }, null, 1) + '\n';
if (process.argv.includes('--write')) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, text);
  console.log(cases.length + ' cases written to ' + path.relative(repo, target));
  process.exit(0);
}
const old = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : '';
if (old === text) {
  console.log(cases.length + ' cases, golden unchanged');
  process.exit(0);
}
console.log('golden would change: run with --write');
process.exit(1);
