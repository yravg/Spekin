// Item 91 (ADR 0003, approved by Enrico 14 Dec 2026): one shared stage layout for every Spekin project.
// Boards S65-S72, one per stage, each with the same layout for a demo, a native live project and a linked
// folder, plus the Files tab. The approved design is the 8 frames of the Spekin project "Spekin"
// (generator docs/design/shared-stage-layout/). These boards are the built screens captured from the sample
// app (tools/canvas/capture-stage-layout.mjs -> stage-layout/captures.json), so the state gate holds them.
// Sample data only: Meranti Yard (demo), Meranti Live (native), Meranti site (linked folder).
import { readFileSync, existsSync } from 'node:fs';
import { STAGES, STAGE_LAYOUT_STATES, boardFile } from '../../../tools/canvas/stage-layout-states.mjs';

export const tier = 'Shared stage layout';
export const order = 10;

const CAPTURES = new URL('./stage-layout/captures.json', import.meta.url);

const SHARED_STORIES = [
  ['F680', 'built', 'Files tab: the folder Explorer of the project (engine files for a native project until a folder is linked).', 'Item 91'],
  ['F681', 'built', 'Document viewer: any stage file opens read-only in place.', 'Item 91'],
  ['F682', 'built', 'Path and git branch chips (demo "sample · main", native "No folder linked" until S60 Link).', 'Item 91'],
  ['F683', 'built', 'One Readiness inspector: stage checklist, stage files, task progress, branch, uncommitted.', 'Item 91'],
  ['F684', 'built', 'Tasks card: tasks.json (linked), ledger tickets (native), sample tickets (demo); one shape.', 'Item 91'],
  ['F685', 'built', 'About this stage in the chat column.', 'Item 91'],
  ['F686', 'built', 'Source badge (Demo · sample, Native · live, Linked · folder) and the status line naming the data source.', 'Item 91'],
  ['F687', 'built', 'Refresh / Unlink whenever a folder is linked.', 'Item 91'],
];

const STAGE_STORIES = {
  planning: [['F688', 'built', 'Plans tab: the plan documents of the project.', 'Item 91'], ['F689', 'built', 'Interview = the PRD interview (S63) for a native project.', 'Item 91']],
  spec: [['F690', 'built', 'Spec file chips above the reader (PRD.md, specs/*).', 'Item 91']],
  design: [['F691', 'built', 'Boards: folder boards, HTML canvases and assets as frames.', 'Item 91'], ['F692', 'built', 'Frame pair and marks (Before | After, S73).', 'Item 91']],
  frontend: [['F693', 'built', 'Modules: the frontend files grouped by folder.', 'Item 91'], ['F694', 'built', 'Contracts and check runs (S60).', 'Item 91']],
  backend: [['F695', 'built', 'Modules: the backend files grouped by folder.', 'Item 91'], ['F694', 'built', 'Contracts and check runs (S60).', 'Item 91']],
  integration: [['F696', 'built', 'Modules: workflows and integration files grouped by folder.', 'Item 91'], ['F694', 'built', 'Contracts and check runs (S60).', 'Item 91']],
  testing: [['F697', 'built', 'Check runs and evidence (S60).', 'Item 91'], ['F698', 'built', 'Test files grouped by folder.', 'Item 91']],
  deploy: [['F699', 'built', 'Deploy cards: live site, releases, safe push (S59, S60).', 'Item 91']],
};

// Board-only marks on the captured markup: NEW / PARTIAL tags on the promoted parts (hidden by the state gate).
// NEW marks on the two parts no project had before (source badge, Files tab), board-only.
const MARKS = [['F686', 'NT'], ['F680', 'NT']];
function marked(K, html) {
  let out = html;
  for (const [f, t] of MARKS) out = out.replace(new RegExp('(data-feature="' + f + '"[^>]*>)'), '$1' + K[t]);
  return out;
}

export function boards(K) {
  const caps = existsSync(CAPTURES) ? JSON.parse(readFileSync(CAPTURES, 'utf8')) : {};
  return STAGES.map(([code, id, name]) => {
    const states = STAGE_LAYOUT_STATES.filter((s) => s.board === code);
    return {
      file: boardFile(code, id),
      code,
      tier: 'SHARED',
      name: 'Shared stage layout: ' + name,
      ext: 'New for Item 91 (approved 14 Dec 2026): ' + name + ' in the one layout every project uses; the demo layout (S35) is the base, linked-only parts are added for every type.',
      lives: 'Every project: /p/:project/' + id + ' (demo with ?view=stage), /l/:link?stage=' + id + '. S35, S59 and S60 keep their numbers as history.',
      reuses: [['S35', 'S35-project-shell'], ['S59', 'S59-linked-project'], ['S60', 'S60-live-stages']],
      views: states.map((s) => ({
        id: s.state,
        label: s.label,
        html:
          (caps.css ? '<style>' + caps.css + '</style>' : '') +
          marked(K, caps[code]?.[s.state] ?? `<div class="sp-app" data-screen="${code}"><p>Not captured yet: run tools/canvas/capture-stage-layout.mjs</p></div>`) +
          K.note('<b>One layout.</b> Demo, native and linked projects show this stage the same way; only the data source differs (badge, status line).', 'left:300px;top:930px;width:420px') +
          K.note('<b>Nothing removed.</b> The stage\'s own screens stay one tab away; Files and the viewer are on every project.', 'left:760px;top:930px;width:380px'),
        entry: s.entry,
        data: s.data,
      })),
      side: {
        must: [
          'The same layout on every project type: top bar with the source badge, path and branch chips; StageBar 01-08; chat column with About this stage; stage tabs with Files and the document viewer; one Readiness inspector with the Tasks card; the status line naming the data source.',
          'Nothing the user had is removed: the demo artifact screens (S04-S41), the native contracts and deployment (S60), the PRD interview (S63) and the linked Organise tab (S64) stay reachable from the shared layout.',
          'No sideways scroll at 1440 x 900 or 390 x 844.',
        ],
        motion: [['Tab switch', 'Stage tabs, Files and the viewer switch in place without animation.']],
        stories: [...SHARED_STORIES, ...STAGE_STORIES[id]],
        where: '<span><b>App:</b> <code>apps/web/src/stage-layout/</code> (StageLayout, StageMain, StageParts, SourceParts).</span><span><b>Adapters:</b> ProjectShell (demo), RealSampleShell and LiveProjectShell (native), LinkedProjectScreen (linked).</span><span><b>Capture:</b> <code>tools/canvas/capture-stage-layout.mjs</code>.</span>',
      },
    };
  });
}
