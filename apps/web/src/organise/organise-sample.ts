// S64 sample: the board's own figures (docs/design/spekin-canvas/boards-organiser.mjs), fictional
// Meranti site only. Sample mode draws these so every board state is reached by clicks.
import type { OrganiseDiff, OrganiseJob, OrganiseScan, OrganiseStep } from '@spekin/contracts';

const GIT = {
  repo: true,
  branch: 'main',
  base: '9a3c12e',
  base_full: '9a3c12e5b1d04c7f8e2a6b3c9d0e1f2a3b4c5d6e',
  clean: true,
  dirty: 0,
  ahead: 0,
  upstream: 'origin/main',
};
const GATE = {
  commands: ['npm test', 'npm run build'],
  sources: ['package.json scripts.test', 'package.json scripts.build'],
};

export const SAMPLE_PLAN: OrganiseScan = {
  score: 62,
  verdict: 'Needs structure',
  findings: [
    {
      kind: 'shallow_wrappers',
      text: '3 shallow wrapper files in `src/`',
      count: 3,
    },
    { kind: 'flat_dump', text: 'Flat component dump at root', count: 1 },
    {
      kind: 'detached_tests',
      text: 'Tests detached from feature modules',
      count: 1,
    },
  ],
  moves: [
    {
      from: 'src/Table.tsx',
      to: 'src/features/schedule/ScheduleTable.tsx',
      reason: 'Group UI inside feature module',
      kind: 'group',
      imports: 4,
      risk: 'low',
    },
    {
      from: 'src/table-utils.ts',
      to: 'src/features/schedule/model.ts',
      reason: 'Merge shallow helper into deep module',
      kind: 'group',
      imports: 3,
      risk: 'low',
    },
    {
      from: 'src/helper.ts',
      to: 'src/core/format.ts',
      reason: 'Collapse single-function wrapper',
      kind: 'core',
      imports: 6,
      risk: 'med',
    },
    {
      from: 'tests/app.test.ts',
      to: 'src/features/schedule/schedule.test.ts',
      reason: 'Co-locate test with module contract',
      kind: 'test',
      imports: 2,
      risk: 'low',
    },
  ],
  before: [
    { path: 'src/app.ts', tag: 'entry', mark: 'keep' },
    { path: 'src/Table.tsx', tag: 'move', mark: 'move' },
    { path: 'src/table-utils.ts', tag: 'merge', mark: 'move' },
    { path: 'src/helper.ts', tag: 'collapse', mark: 'move' },
    { path: 'tests/app.test.ts', tag: 'co-locate', mark: 'move' },
  ],
  after: [
    { path: 'src/app.ts', tag: 'entry', mark: 'keep' },
    {
      path: 'src/features/schedule/ScheduleTable.tsx',
      tag: 'feature',
      mark: 'new',
    },
    { path: 'src/features/schedule/model.ts', tag: 'deep module', mark: 'new' },
    {
      path: 'src/features/schedule/schedule.test.ts',
      tag: 'co-located',
      mark: 'new',
    },
    { path: 'src/core/format.ts', tag: 'shared core', mark: 'new' },
  ],
  before_note: 'flat root · 6 files',
  after_note: '3 cohesive modules',
  imports_total: 15,
  files_scanned: 6,
  tiles: { shallow_wrappers: 3, cycle_leaks: 0, colocated_pct: 40 },
  gate: GATE,
  git: GIT,
};

export const SAMPLE_CLEAN: OrganiseScan = {
  ...SAMPLE_PLAN,
  score: 96,
  verdict: 'Enterprise-clean',
  findings: [],
  moves: [],
  before: [],
  after: [],
  before_note: 'nothing to move',
  after_note: 'unchanged',
  imports_total: 0,
  tiles: { shallow_wrappers: 0, cycle_leaks: 0, colocated_pct: 100 },
};

const step = (name: string, state: string, detail: string): OrganiseStep => ({
  name,
  state,
  detail,
});

const BASE_JOB: OrganiseJob = {
  state: 'running',
  step: 2,
  steps: [],
  log: [],
  base: '9a3c12e',
  base_full: GIT.base_full,
  branch: 'main',
  commit: '',
  moves: 4,
  imports: 15,
  broken: 0,
  score_before: 62,
  score_after: 0,
  gate: GATE.commands,
  gate_results: [],
  failed: '',
  output: '',
  suspect: '',
  elapsed_ms: 1400,
  ahead: 0,
  rollback_ms: 0,
  moved: 4,
  imports_done: 11,
  files_touched: 9,
  gate_outputs: [],
  hint: '',
};

const MOVE_LOG = [
  '[10:14:01] Verified clean git tree at 9a3c12e (main)',
  '[10:14:01] git mv src/Table.tsx src/features/schedule/ScheduleTable.tsx',
  '[10:14:01] git mv src/table-utils.ts src/features/schedule/model.ts',
  '[10:14:02] git mv src/helper.ts src/core/format.ts',
  '[10:14:02] git mv tests/app.test.ts src/features/schedule/schedule.test.ts',
];

export const SAMPLE_APPLYING: OrganiseJob = {
  ...BASE_JOB,
  steps: [
    step('1. Move files', 'done', '4 files moved via `git mv` · 0.3 s'),
    step('2. Update imports', 'run', 'Rewriting 15 import specifiers across 9 files…'),
    step('3. Run tests & build', 'queued', ''),
    step('4. Local commit', 'queued', ''),
  ],
  log: [...MOVE_LOG, '[10:14:02] AST import rewrite: 11 of 15 specifiers updated…'],
};

export const SAMPLE_DONE: OrganiseJob = {
  ...BASE_JOB,
  state: 'done',
  step: 4,
  steps: [
    step('1. Move files', 'done', '4 files moved via `git mv` · 0.3 s'),
    step('2. Update imports', 'done', '15 static imports updated across 9 files'),
    step('3. Run tests & build', 'done', 'npm test && npm run build passed'),
    step('4. Local commit', 'done', 'Committed locally on main · c4e81f2 · not pushed'),
  ],
  log: [
    ...MOVE_LOG,
    '[10:14:02] Import rewrite: 15 specifiers updated in 9 files · 0 unresolved',
    '[10:14:08] Local commit c4e81f2 — refactor: organise modules per mattpo-mode (not pushed)',
  ],
  commit: 'c4e81f2',
  score_after: 94,
  imports_done: 15,
  gate_results: ['npm test · exit 0 · 3.1 s', 'npm run build · exit 0 · 2.4 s'],
  gate_outputs: [
    ' RUN  v3.2.4 /meranti-site\n\n Test Files  9 passed (9)\n      Tests  42 passed (42)\n   Duration  3.1s (vitest)',
    'vite v6.3.5 building for production...\n✓ 48 modules transformed.\n✓ built in 2.4s',
  ],
  elapsed_ms: 6400,
  ahead: 1,
};

export const SAMPLE_BLOCKED: OrganiseJob = {
  ...BASE_JOB,
  state: 'failed',
  step: 3,
  steps: [
    step('1. Move files', 'done', '4 files moved via `git mv` · 0.3 s'),
    step('2. Update imports', 'done', '15 static imports updated across 9 files'),
    step('3. Run tests & build', 'fail', 'npm test · exit code 1'),
    step('4. Local commit', 'queued', ''),
  ],
  log: [
    ...MOVE_LOG,
    '[10:14:02] Import rewrite: 15 specifiers updated in 9 files · 0 unresolved',
    '[10:14:05] npm test · exit 1 · 2.9 s',
    '[10:14:05] [rollback] git reset --hard 9a3c12e && git clean -fd — working tree clean.',
  ],
  imports_done: 15,
  failed: 'npm test · exit code 1',
  output:
    "FAIL src/features/schedule/schedule.test.ts\n  Error: Cannot find module '../table-utils' (dynamic string import at line 28)\n    at loadLegacyHelper (src/features/schedule/model.ts:28:14)\nTests: 1 failed, 41 passed (42 total)",
  suspect: 'src/table-utils.ts',
  hint: '`src/table-utils.ts` is loaded via a dynamic string path that static import rewrite did not touch. Exclude that move or update the loader first.',
  rollback_ms: 400,
  elapsed_ms: 4100,
};

export const SAMPLE_DIFF: OrganiseDiff = {
  commit: 'c4e81f2',
  truncated: false,
  text: [
    'commit c4e81f2',
    '    refactor: organise modules per mattpo-mode',
    '',
    ' src/{ => core}/helper.ts → src/core/format.ts         |  0',
    ' src/{Table.tsx => features/schedule/ScheduleTable.tsx} |  4 ++--',
    ' src/{table-utils.ts => features/schedule/model.ts}    |  2 +-',
    ' {tests/app.test.ts => src/features/schedule/schedule.test.ts} |  4 ++--',
    ' 9 files changed, 15 insertions(+), 15 deletions(-)',
  ].join('\n'),
};
