// Item 91: the states of boards S65-S72 (and S64 redrawn inside the shared layout), one list for the capture
// (tools/canvas/capture-stage-layout.mjs), the board module (boards-stage-layout.mjs) and the gate paths
// (tools/harness/paths/S65.json ... S72.json, written by `node tools/canvas/stage-layout-states.mjs --paths`).
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const STAGES = [
  ['S65', 'planning', '01 Planning'],
  ['S66', 'spec', '02 Specification'],
  ['S67', 'design', '03 Design'],
  ['S68', 'frontend', '04 Frontend'],
  ['S69', 'backend', '05 Backend'],
  ['S70', 'integration', '06 Integration'],
  ['S71', 'testing', '07 Testing'],
  ['S72', 'deploy', '08 Deployment'],
];

const main = (board) => `[data-screen="${board}"] .spk-stage-main`;
const PART_F = { planning: 'F723', spec: 'F725', design: 'F726', frontend: 'F728', backend: 'F730', integration: 'F731', testing: 'F733', deploy: 'F734' };
const partOn = (board, id) => main(board) + ` .sp-tab[aria-selected="true"][data-feature="${PART_F[id]}"]`;
export const boardFile = (board, id) => `${board}-stage-${id}`;
const stageClick = (id) => ({ click: `.sp-stage[data-stage="${id}"]` });
// Demo stages with an artifact screen of their own reach the shared stage view through its Files tab, then the part tab.
const DEMO_OWN = new Set(['planning', 'spec', 'design', 'backend', 'testing']);

export const STAGE_LAYOUT_STATES = [
  ...STAGES.flatMap(([board, id, name]) => [
    {
      board, id, state: 'demo', label: 'Demo (sample)',
      steps: [{ goto: '/p/meranti-yard/frontend' }, stageClick(id), ...(DEMO_OWN.has(id) ? [{ click: '.spk-files-tab' }, { click: '.spk-stage-main .sp-tab >> nth=0' }] : []), { wait: partOn(board, id) }],
      entry: `Demo project › ${name}${DEMO_OWN.has(id) ? ' › Files tab › stage part tab' : ''}.`, data: 'Sample files and the S15 sample tickets; nothing is saved.',
    },
    // The native sample's Planning is the PRD interview (S63, its own board); 02-08 open in the shared layout.
    ...(id === 'planning'
      ? []
      : [{ board, id, state: 'native', label: 'Native (live sample)', steps: [{ goto: '/p/meranti-live/frontend' }, stageClick(id), { wait: main(board) + ' .sp-tab[aria-selected="true"]:not(.spk-files-tab)' }], entry: `Native project (Meranti Live) › ${name}.`, data: 'Engine files until a folder is linked; ledger tickets as tasks.' }]),
    { board, id, state: 'linked', label: 'Linked folder', steps: [{ goto: '/l/meranti-site' }, stageClick(id), { wait: partOn(board, id) }], entry: `Linked folder (Meranti site) › ${name}.`, data: 'The folder read in place: files, tasks.json, git.' },
    { board, id, state: 'files', label: 'Files tab', steps: [{ goto: '/l/meranti-site' }, stageClick(id), { click: '.spk-files-tab' }, { wait: `[data-screen="${board}"] [data-testid="linked-folder-explorer"]` }], entry: `Linked folder › ${name} › Files tab.`, data: 'The folder Explorer (F715); a file opens in the viewer (F716).' },
  ]),
];

/** Writes the checked gate paths of S65-S72. */
function writePaths() {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  for (const [board] of STAGES) {
    const states = {};
    for (const s of STAGE_LAYOUT_STATES.filter((x) => x.board === board)) {
      states[s.state] = { status: 'checked', steps: s.steps };
    }
    const id = STAGES.find((x) => x[0] === board)[1];
    writeFileSync(root + `tools/harness/paths/${board}.json`, JSON.stringify({ board: boardFile(board, id) + '.dc.html', states }, null, 2) + '\n');
  }
  console.log('wrote tools/harness/paths/S65.json ... S72.json');
}
if (process.argv.includes('--paths')) writePaths();
