// OD-B22: the compiled daemon as the oracle for Spekin's chat memory extraction
// (crates/spekin-server/src/runs/prompt/memory.rs, memory_extract.rs). It writes
// crates/spekin-server/src/runs/golden/memory_extract.json from the daemon's own functions:
//   - deriveId: deriveMemoryId (ASCII slugs, >48 truncation, CJK / emoji FNV-1a base-36);
//   - heuristic: extractFromMessage (all 15 EN/ZH patterns, truncation, within-message dedupe,
//     form profile capture & merge, config flags, exact <data>/memory/*.md and MEMORY.md);
//   - llm: extractWithLLM with localCliRunner (exact system & user prompts, JSON/fence/prose
//     parsing, 6-entry cap, alreadyKnown dedupe, duplicate-turn dedupe, resulting disk files);
//   - annotation: distillAnnotationsToMemory with localCliRunner (feedback/rule filter, bare
//     highlight skipped, exact payload & resulting disk files).
// Every name and fact is fictional (Meranti Yard).
//
//   node tools/parity/memory-extract-golden.mjs          check: exit 1 when out of date
//   node tools/parity/memory-extract-golden.mjs --write  rewrite the golden file
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const dist = resolve(root, 'vendor/open-design/apps/daemon/dist');
const load = (name) => import(pathToFileURL(resolve(dist, name)).href);
const mem = await load('memory.js');
const llm = await load('memory-llm.js');
const out = resolve(root, 'crates/spekin-server/src/runs/golden/memory_extract.json');
const write = process.argv.includes('--write');

function snapshotMemoryDir(dataDir) {
  const dir = join(dataDir, 'memory');
  let names;
  try {
    names = readdirSync(dir).filter((n) => n.endsWith('.md')).sort();
  } catch {
    return {};
  }
  const files = {};
  for (const name of names) {
    files[name] = readFileSync(join(dir, name), 'utf8');
  }
  return files;
}

function setupData(config, initialFiles = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'spk-mem-golden-'));
  const memDir = join(dir, 'memory');
  mkdirSync(memDir, { recursive: true });
  if (config !== null) {
    writeFileSync(join(memDir, '.config.json'), JSON.stringify(config));
  }
  for (const [name, content] of Object.entries(initialFiles)) {
    writeFileSync(join(memDir, name), content);
  }
  return dir;
}

// ---- 1. deriveMemoryId cases ----
const deriveIdInputs = [
  ['feedback', 'Berth 4 crane clearance'],
  ['user', 'Meranti Yard Lead Planner!'],
  ['project', 'a'.repeat(60) + ' tail'],
  ['user', '新加坡海事码头'],
  ['feedback', '始终保留紧凑表格'],
  ['rule', '🚢⚓'],
  ['bogus', 'Fallback Type'],
  ['reference', '   ---   '],
];
const deriveId = deriveIdInputs.map(([type, name]) => ({
  type,
  name,
  id: mem.deriveMemoryId(type, name),
}));

// ---- 2. extractFromMessage (heuristic + form profile) cases ----
const heuristicSpecs = [
  {
    name: 'disabled memory skips',
    config: { enabled: false, chatExtractionEnabled: true },
    message: 'Remember: always show Berth 4 totals',
  },
  {
    name: 'chatExtractionEnabled false skips',
    config: { enabled: true, chatExtractionEnabled: false },
    message: 'Remember: always show Berth 4 totals',
  },
  {
    name: 'chatExtractionEnabled string skips',
    config: { enabled: true, chatExtractionEnabled: 'yes' },
    message: 'Remember: always show Berth 4 totals',
  },
  {
    name: 'english multi-pattern remember + role + preference + location + goal',
    config: { enabled: true, chatExtractionEnabled: true },
    message: [
      'Please remember that Berth 4 runs two cranes on night shift.',
      'Note to self: check crane 2 sling log before noon.',
      "I'm a senior yard planner. I prefer compact tables with metric tonnes.",
      "I'm based in Batam, and I live in Nagoya Hill.",
      "I'd like to finish the Meranti Yard gate dashboard before Friday.",
    ].join('\n'),
  },
  {
    name: 'english short capture skipped and long truncated with dollar signs',
    config: { enabled: true, chatExtractionEnabled: true },
    message: [
      'I prefer x.',
      'Remember: keep budget under $$500 and $& markers — ' + 'meranti '.repeat(35),
    ].join('\n'),
  },
  {
    name: 'chinese patterns and CJK FNV-1a ids',
    config: { enabled: true, chatExtractionEnabled: true },
    message: [
      '记住：夜班四号泊位必须保留双吊机记录。',
      '我是海事调度工程师，我喜欢深海蓝高对比表格，我偏好公制单位。',
      '我再巴淡岛，我住在港湾北区。',
      '我希望在本周内完成美兰提码头门岗看板。',
      '备忘：周四早会核对吊索清单',
    ].join('\n'),
  },
  {
    name: 'discovery form answers seed profile and merge canonical labels',
    config: { enabled: true, chatExtractionEnabled: true, profileEnabled: true },
    initialFiles: {
      'user_profile.md': '---\nname: Work profile\ndescription: Role, audience, domain, and delivery defaults captured at onboarding.\ntype: profile\nsource: heuristic\n---\n\n- Role: Dock engineer\n- Domain: Offshore yard\n',
      'MEMORY.md': '# Memory\n\nThis is your auto-memory index.\n\n- [Work profile](user_profile.md) — Role, audience, domain, and delivery defaults captured at onboarding.',
    },
    message: [
      '[form answers — discovery-brief]',
      '- role: Senior yard planner [value: planner]',
      '- Primary audience: Harbour ops team',
      '- Aesthetic / taste: (skipped)',
      '- Custom note: Meranti Berth 4',
      '',
      'Build the berth schedule board.',
    ].join('\n'),
  },
  {
    name: 'bare form answers header qualifies, non-profile form id ignored',
    config: { enabled: true, chatExtractionEnabled: true },
    message: '[form answers]\n- Domain: Meranti Yard logistics\n',
  },
  {
    name: 'non-profile form id skipped for profile',
    config: { enabled: true, chatExtractionEnabled: true },
    message: '[form answers — survey-only]\n- Domain: Meranti Yard logistics\n',
  },
  {
    name: 'profileEnabled false skips profile but runs regexes',
    config: { enabled: true, chatExtractionEnabled: true, profileEnabled: false },
    message: '[form answers — discovery]\n- Role: Planner\n\nI prefer metric tonnes.',
  },
];

const heuristic = [];
for (const spec of heuristicSpecs) {
  const dir = setupData(spec.config, spec.initialFiles ?? {});
  try {
    const written = await mem.extractFromMessage(dir, spec.message);
    heuristic.push({
      name: spec.name,
      config: spec.config,
      initialFiles: spec.initialFiles ?? {},
      message: spec.message,
      writtenIds: written.map((w) => w.id),
      files: snapshotMemoryDir(dir),
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---- 3. extractWithLLM cases ----
const llmSpecs = [
  {
    name: 'fenced JSON with 7 entries caps at 6 and skips invalid/existing',
    config: { enabled: true, chatExtractionEnabled: true },
    initialFiles: {
      'feedback_existing_pref.md': '---\nname: Existing Pref\ndescription: Already known\ntype: feedback\nsource: manual\n---\n\nKeep compact.',
      // Unlinked in MEMORY.md, but listMemoryEntries still sees it for alreadyKnown!
    },
    conversationId: 'conv-meranti-1',
    userMessage: 'Always format Berth 4 logs in metric tonnes.',
    assistantMessage: 'Updated the gate log table to use metric tonnes.',
    rawReply: '```json\n' + JSON.stringify({
      entries: [
        { type: 'feedback', name: '  existing pref  ', description: 'dup', body: 'Duplicate should be skipped' },
        { type: 'invalid', name: 'Bad type', description: 'x', body: 'Ignored' },
        { type: 'project', name: 'Berth 4 Metric Log', description: 'Use metric tonnes on Berth 4', body: 'All Meranti Yard Berth 4 crane logs use metric tonnes.' },
        { type: 'rule', name: 'Two-line Rule', description: 'Checkable rule', body: 'Assertion: Every crane weight shows t.\nCheck: Inspect table cells.' },
        { type: 'reference', name: 'Shift Board', description: 'Harbour board #14', body: 'Night shift handoffs track on harbour board #14.' },
        { type: 'user', name: 'Night Planner', description: 'Works night shifts', body: 'User coordinates Meranti night crane shifts.' },
        { type: 'feedback', name: 'Fifth Entry', description: 'd5', body: 'Body 5' },
        { type: 'feedback', name: 'Sixth Entry', description: 'd6', body: 'Body 6' },
        { type: 'feedback', name: 'Seventh Over Cap', description: 'd7', body: 'Body 7 must be dropped by cap 6' },
      ],
    }) + '\n```',
  },
  {
    name: 'prose wrapped JSON fallback',
    config: { enabled: true, chatExtractionEnabled: true },
    conversationId: 'conv-meranti-2',
    userMessage: 'We refer to the east pier as Pier B.',
    assistantMessage: '',
    rawReply: 'Sure, here is the JSON:\n{"entries":[{"type":"reference","name":"East Pier Alias","description":"East pier is Pier B","body":"Meranti east pier is called Pier B."}]}\nDone.',
  },
];

const llmCases = [];
for (const spec of llmSpecs) {
  llm.__resetMemoryTurnDedupeForTests();
  const dir = setupData(spec.config, spec.initialFiles ?? {});
  const capturedCalls = [];
  try {
    const written = await llm.extractWithLLM(
      dir,
      { userMessage: spec.userMessage, assistantMessage: spec.assistantMessage },
      {
        chatAgentId: 'claude',
        conversationId: spec.conversationId,
        localCliRunner: async ({ system, user }) => {
          capturedCalls.push({ system, user });
          return spec.rawReply;
        },
      },
    );
    // Second call with identical conversation + message + reply must be deduped (0 extra calls).
    const second = await llm.extractWithLLM(
      dir,
      { userMessage: spec.userMessage, assistantMessage: spec.assistantMessage },
      {
        chatAgentId: 'claude',
        conversationId: spec.conversationId,
        localCliRunner: async ({ system, user }) => {
          capturedCalls.push({ system, user });
          return spec.rawReply;
        },
      },
    );
    llmCases.push({
      name: spec.name,
      config: spec.config,
      initialFiles: spec.initialFiles ?? {},
      conversationId: spec.conversationId,
      userMessage: spec.userMessage,
      assistantMessage: spec.assistantMessage,
      rawReply: spec.rawReply,
      calls: capturedCalls,
      writtenIds: written.map((w) => w.id),
      secondWrittenIds: second.map((w) => w.id),
      files: snapshotMemoryDir(dir),
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---- 4. distillAnnotationsToMemory cases ----
const annotationSpecs = [
  {
    name: 'element annotation keeps feedback and rule, drops project/user',
    config: { enabled: true, chatExtractionEnabled: true },
    annotations: [
      {
        id: 'c-1',
        comment: 'Always keep crane table columns wide enough for timestamps',
        label: 'Crane table',
        currentText: 'Berth 4 crane log',
        selectionKind: 'element',
        intent: 'critique',
        markKind: 'box',
      },
      {
        id: 'c-2',
        comment: '   ',
        label: 'Empty highlight ignored',
      },
    ],
    userMessage: 'Adjust the crane table layout.',
    assistantMessage: 'Widened the crane table columns.',
    rawReply: JSON.stringify({
      entries: [
        { type: 'feedback', name: 'Wide Timestamp Columns', description: 'Keep timestamp columns wide', body: 'Always leave enough width for full timestamps in crane tables.' },
        { type: 'project', name: 'Dropped Project Noise', description: 'nope', body: 'Must be filtered out by annotation distiller.' },
        { type: 'rule', name: 'No Clipped Timestamps', description: 'Timestamps never wrap', body: 'Assertion: Timestamps render on one line.\nCheck: Measure table cell height.' },
      ],
    }),
  },
  {
    name: 'bare highlight without comment skips runner',
    config: { enabled: true, chatExtractionEnabled: true },
    annotations: [{ id: 'c-bare', comment: '', label: 'Header' }],
    userMessage: 'Check this',
    assistantMessage: 'Checked',
    rawReply: '{"entries":[{"type":"feedback","name":"Should Not Run","description":"","body":"x"}]}',
  },
];

const annotationCases = [];
for (const spec of annotationSpecs) {
  llm.__resetMemoryTurnDedupeForTests();
  const dir = setupData(spec.config, {});
  const capturedCalls = [];
  try {
    const written = await llm.distillAnnotationsToMemory(
      dir,
      {
        annotations: spec.annotations,
        userMessage: spec.userMessage,
        assistantMessage: spec.assistantMessage,
      },
      {
        chatAgentId: 'claude',
        conversationId: 'conv-ann-1',
        localCliRunner: async ({ system, user }) => {
          capturedCalls.push({ system, user });
          return spec.rawReply;
        },
      },
    );
    annotationCases.push({
      name: spec.name,
      config: spec.config,
      annotations: spec.annotations,
      userMessage: spec.userMessage,
      assistantMessage: spec.assistantMessage,
      rawReply: spec.rawReply,
      calls: capturedCalls,
      writtenIds: written.map((w) => w.id),
      files: snapshotMemoryDir(dir),
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const payload = JSON.stringify({ deriveId, heuristic, llm: llmCases, annotation: annotationCases }, null, 2) + '\n';
if (write) {
  writeFileSync(out, payload);
  console.log(`memory-extract-golden: wrote ${deriveId.length} id, ${heuristic.length} heuristic, ${llmCases.length} llm, ${annotationCases.length} annotation cases`);
} else {
  const existing = readFileSync(out, 'utf8');
  if (existing !== payload) {
    console.error('memory-extract-golden: out of date (run with --write)');
    process.exit(1);
  }
  console.log(`memory-extract-golden: ${deriveId.length} id, ${heuristic.length} heuristic, ${llmCases.length} llm, ${annotationCases.length} annotation cases; current`);
}
