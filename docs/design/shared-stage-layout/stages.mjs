// Item 91 (13 Dec 2026): one shared stage layout for every Spekin project (demo, native live, linked folder).
// Data for the eight stage boards S65 to S72. The demo canvas (S35 project shell, ProjectShell.tsx) is the base;
// parts that exist only in linked projects (commit 0c0c2ac, linked/LinkedStageViews.tsx) are added, marked NEW or PARTIAL.
// Sample data is fictional only: Meranti Yard (demo), Meranti Live (native), Meranti site (linked folder).

const LSV = 'apps/web/src/linked/LinkedStageViews.tsx';
const LPS = 'apps/web/src/linked/LinkedProjectScreen.tsx';

// Shared parts on every stage board. kind: new | part. where: where it lives today. missing: what the shared layout adds.
export const SHARED = [
  { f: 'F680', kind: 'new', label: 'Files tab: folder Explorer', where: `${LSV}:598 LinkedFilesExplorer (linked only, 0c0c2ac)`, missing: 'Demo and native projects have no Files tab; native reads its engine files, demo its sample folder' },
  { f: 'F681', kind: 'new', label: 'Document viewer', where: `${LSV}:947 LinkedFileViewer (linked only, 0c0c2ac)`, missing: 'Opens any .md / code file of the stage in place, for every project type' },
  { f: 'F682', kind: 'part', label: 'Path and git branch chips in the top bar', where: `${LPS}:298 (linked TopBar chips)`, missing: 'Demo shows "sample · main"; native shows the linked folder after S60 Link, else "No folder linked"' },
  { f: 'F683', kind: 'part', label: 'Readiness: stage files, tasks, branch, uncommitted', where: `${LPS} Readiness inspector (linked) + demo S35 readiness checklist`, missing: 'One inspector: the demo checklist on top, the linked rows below, for all three' },
  { f: 'F684', kind: 'new', label: 'Tasks card (tasks.json)', where: `${LSV}:65 LinkedTasksCards (linked only)`, missing: 'Native reads tasks from its ledger, demo from the sample tickets (S15)' },
  { f: 'F685', kind: 'part', label: '"About this stage" summary', where: `${LPS} left panel "Write a summary" (linked only)`, missing: 'Moves into the chat column as the first context card, so demo and native get it too' },
  { f: 'F686', kind: 'new', label: 'Source badge: Demo · Native · Linked', where: 'none today: three shells (ProjectShell, LiveProjectShell, LinkedProjectScreen)', missing: 'One StageLayout component fed by a per-source adapter; the badge says where the data comes from' },
  { f: 'F687', kind: 'part', label: 'Refresh and Unlink', where: `${LPS}:748-767 (linked only)`, missing: 'Shown whenever a folder is linked (linked, or native after S60 Link); hidden on demo' },
];

const C = (cells) => `<tr>${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`;

export const STAGES = [
  {
    n: '01', id: 'planning', name: 'Planning', S: 'S65', demoScreen: 'S04 to S07 (Interview, Decision log, Pitch)',
    tabs: ['Interview', 'Decision log', 'Pitch', ['Plans', 'new', 'F688'], ['Tasks', 'new', 'F684'], ['Files', 'new', 'F680']],
    active: 'Decision log',
    own: [
      { f: 'F688', kind: 'new', label: 'Plans tab: plan documents of the folder', where: `${LSV}:92 LinkedPlanningView (linked only)`, missing: 'Native lists its accepted planning drafts here; demo its sample plan' },
      { f: 'F689', kind: 'part', label: 'Interview tab is the PRD interview for real projects', where: 'S63 LivePrdInterviewScreen (native, 32e480e)', missing: 'Same tab name and place for all three; demo keeps the S04 sample interview' },
    ],
    work: `<h3 class="wt">Decision log <span class="pill">12 decisions</span></h3>
      <table class="tb"><thead><tr><th>#</th><th>Question</th><th>Decision</th><th>Alternatives</th><th>When</th></tr></thead><tbody>
      ${C(['D-01', 'Who reads it first?', 'Project controls lead', 'Site manager', '24 Nov'])}
      ${C(['D-02', 'How long is a look-ahead?', '3 weeks, set per project', 'Fixed 2 weeks', '25 Nov'])}
      ${C(['D-03', 'What counts as a variance alert?', 'Forecast cost over budget by more than 2%', 'Any overrun', '25 Nov'])}
      ${C(['D-04', 'Where do numbers come from?', 'Imported cost report, never typed', 'Manual entry', '26 Nov'])}
      </tbody></table>
      <div class="sub">Plans <span class="mk new" data-feature="F688">NEW · F688 · PLANS</span></div>
      <div class="cards3"><div class="cd"><b>docs/plan/roadmap.md</b><span>Linked: read in place</span></div><div class="cd"><b>Planning draft r3</b><span>Native: accepted draft</span></div><div class="cd"><b>Sample plan</b><span>Demo: sample</span></div></div>`,
    notes: [['Click a plan', 'it opens in the document viewer (F681) in place; Back returns to the list.'], ['Answer the last interview question', 'native writes PRD.md; a linked folder commits it locally, never pushes (S63).']],
    supply: { demo: 'Sample interview, decision log, pitch (sample/meranti-yard)', native: 'PRD interview + planning drafts (GET /api/projects/{id}/planning)', linked: 'Plan docs and tasks.json read in place (GET /api/links/{id}/files)' },
    retire: `${LSV}:92 LinkedPlanningView`,
  },
  {
    n: '02', id: 'spec', name: 'Specification', S: 'S66', demoScreen: 'S07 Spec document, S40 Skills',
    tabs: ['Spec document', 'Skills', 'Records', 'Export', ['Files', 'new', 'F680']],
    active: 'Spec document',
    own: [
      { f: 'F690', kind: 'part', label: 'Spec file chips above the reader (PRD.md, specs/*)', where: `${LSV}:239 LinkedSpecView (linked only)`, missing: 'Demo and native show one spec; the chips let a project with several spec files pick one' },
    ],
    work: `<div class="chips"><span class="chip on">PRD.md</span><span class="chip">specs/variance.md</span><span class="chip">specs/import.md</span><span class="mk part" data-feature="F690">PARTIAL · F690 · SPEC FILES</span></div>
      <h3 class="wt">02 Specification <span class="pill ok">r14 · accepted</span></h3>
      <div class="doc"><b>1. Goal</b><p>Give the project controls lead a weekly variance view from the imported cost report, with alerts when forecast cost runs more than 2% over budget.</p><b>2. Users</b><p>Project controls lead (owner), site manager (viewer).</p><b>3. Screens</b><p>Variance table, alert list, look-ahead, import.</p></div>`,
    notes: [['Pick a spec file chip', 'the reader shows that file; demo and native have one chip (their spec).'], ['Accept a revision', 'same Accept as today (S07); linked folders show it read-only until committed.']],
    supply: { demo: 'Sample spec r14 + skills', native: 'Accepted spec revisions (GET /api/projects/{id})', linked: 'docs/PRD.md and spec files in the folder' },
    retire: `${LSV}:239 LinkedSpecView`,
  },
  {
    n: '03', id: 'design', name: 'Design', S: 'S67', demoScreen: 'S31 Frames canvas (FramesCanvasWorkArea.tsx)',
    tabs: ['Canvas', 'References', 'Style', 'Design system', 'Hand-off', ['Files', 'new', 'F680']],
    active: 'Canvas',
    own: [
      { f: 'F691', kind: 'part', label: 'Folder boards and HTML canvases shown as frames', where: `${LSV}:375 LinkedDesignView (linked gallery only)`, missing: 'Linked .html boards become frames on the same canvas, with Accept / Takes like native' },
      { f: 'F692', kind: 'part', label: 'Before | After and NEW / PARTIAL marks on a frame', where: 'nowhere in the app (found while drawing this canvas inside Spekin)', missing: 'A frame pair toggle and mark pins on the canvas; see the Spekin findings in the supplement' },
    ],
    work: `<div class="board"><div class="fr"><i></i><b>Variance table</b><span class="pill ok">Accepted r3</span></div><div class="fr"><i></i><b>Alert list</b><span class="pill">Draft</span></div><div class="fr"><i></i><b>Look-ahead</b><span class="pill">Draft</span></div><div class="fr lk"><i></i><b>boards/import.html</b><span class="pill">From folder</span><span class="mk part" data-feature="F691">PARTIAL · F691 · FOLDER BOARDS</span></div></div>
      <div class="sub">Before | After pair <span class="mk part" data-feature="F692">PARTIAL · F692 · FRAME PAIR</span></div>`,
    notes: [['Drop an .html board into the folder', 'it appears as a frame after Refresh; Accept writes revision r1.'], ['Double click a frame', 'Preview opens, as in the demo canvas (S31).']],
    supply: { demo: 'Sample frames + takes (sample canvas)', native: 'Agent pages as frames (GET /od/api/projects/{id}/files)', linked: 'boards/*.html and design assets in the folder' },
    retire: `${LSV}:375 LinkedDesignView`,
  },
  ...['frontend', 'backend', 'integration'].map((id, i) => {
    const name = ['Frontend', 'Backend', 'Integration'][i];
    const f = ['F693', 'F695', 'F696'][i];
    const mods = [
      ['app/src/screens', ['VarianceTable.tsx', 'AlertList.tsx', 'LookAhead.tsx']],
      ['crates/core/src', ['variance.rs', 'import.rs', 'alerts.rs']],
      ['.github/workflows', ['ci.yml', 'pages.yml', 'release.yml']],
    ][i];
    const contract = [
      ['C-01', 'Variance table renders every cost package', 'Accepted', 'pass'],
      ['C-04', 'GET /variance returns forecast and budget per package', 'Accepted', 'pass'],
      ['C-07', 'Import then alert runs end to end on the sample report', 'Draft', 'not run'],
    ][i];
    return {
      n: '0' + (4 + i), id, name, S: ['S68', 'S69', 'S70'][i], demoScreen: 'S35 stage overview + S60 contracts (native)',
      tabs: ['Overview', ['Contracts', 'part', 'F694'], ['Modules', 'new', f], 'Preview', 'Compare', ['Files', 'new', 'F680']],
      active: 'Contracts',
      own: [
        { f: 'F694', kind: 'part', label: 'Contracts table and on-demand check runs', where: 'apps/web/src/stages/RealStageViews.tsx:61 ContractsTable (native S60, 556cc6a)', missing: 'Demo shows its sample contract; linked reads contracts from the folder spec' },
        { f, kind: 'new', label: 'Modules: the folder grouped by subfolder', where: `${LSV}:503 LinkedBuildStageView (linked only)`, missing: 'Native shows the engine files of this stage; demo its sample modules' },
      ],
      work: `<h3 class="wt">${'0' + (4 + i)} ${name} <span class="pill">3 contracts</span><span class="mk part" data-feature="F694">PARTIAL · F694 · CONTRACTS</span></h3>
        <table class="tb"><thead><tr><th>Contract</th><th>What it proves</th><th>Status</th><th>Last run</th></tr></thead><tbody>
        ${C([contract[0], contract[1], contract[2], contract[3]])}${C(['C-0' + (2 + i * 3), 'Empty and error states are shown, never blank', 'Accepted', 'pass'])}${C(['C-0' + (3 + i * 3), 'Numbers match the sample report to the cent', 'Draft', 'not run'])}
        </tbody></table>
        <div class="sub">Modules <span class="mk new" data-feature="${f}">NEW · ${f} · MODULES</span></div>
        <div class="cards3"><div class="cd"><b>${mods[0]}</b><span>${mods[1].join(' · ')}</span></div><div class="cd"><b>tests</b><span>${mods[1].length} files</span></div><div class="cd"><b>docs</b><span>2 files</span></div></div>`,
      notes: [['Click Run checks', 'the contracts run on demand and write evidence (S60); demo shows the sample result.'], ['Click a module', 'the Files tab opens on that subfolder.']],
      supply: { demo: 'Sample contracts and modules', native: 'Contracts from the spec (GET /api/projects/{id}/contracts) + check runs', linked: 'Subfolders of the stage, read in place; contracts from the folder spec' },
      retire: `${LSV}:503 LinkedBuildStageView (for ${name})`,
    };
  }),
  {
    n: '07', id: 'testing', name: 'Testing', S: 'S71', demoScreen: 'S18 Verification and review report',
    tabs: ['Review report', ['Check runs', 'part', 'F697'], ['Test files', 'new', 'F698'], ['Files', 'new', 'F680']],
    active: 'Review report',
    own: [
      { f: 'F697', kind: 'part', label: 'Check runs with evidence', where: 'S60 native check runs (RealStageViews.tsx, 556cc6a)', missing: 'Demo shows the sample report; linked runs the folder test command on demand' },
      { f: 'F698', kind: 'new', label: 'Test files grouped by folder', where: `${LSV}:503 LinkedBuildStageView (testing, linked only)`, missing: 'Same grouping for native engine files; demo sample tests' },
    ],
    work: `<h3 class="wt">Review of build 0412 against spec r14 <span class="pill warn">2 open</span></h3>
      <div class="cards3"><div class="cd"><b>Spec coverage</b><span>12 of 14 criteria</span></div><div class="cd"><b>Standards</b><span>2 warnings</span></div><div class="cd"><b>Evidence</b><span>9 files</span></div></div>
      <div class="sub">Check runs <span class="mk part" data-feature="F697">PARTIAL · F697 · CHECK RUNS</span></div>
      <table class="tb"><tbody>${C(['npm test', '142 passed', '2 min ago'])}${C(['cargo test', '153 passed', '2 min ago'])}</tbody></table>
      <div class="sub">Test files <span class="mk new" data-feature="F698">NEW · F698 · TEST FILES</span></div>`,
    notes: [['Click Run checks', 'runs the project test command; the evidence row links to the log.'], ['Open a finding', 'it jumps to the contract it breaks.']],
    supply: { demo: 'Sample report S18', native: 'Check runs and evidence (S60)', linked: 'Test files + test command of the folder' },
    retire: `${LSV}:503 LinkedBuildStageView (for Testing)`,
  },
  {
    n: '08', id: 'deploy', name: 'Deployment', S: 'S72', demoScreen: 'S35 stage overview (demo has no deploy view)',
    tabs: ['Overview', ['Releases', 'part', 'F699'], ['Files', 'new', 'F680']],
    active: 'Overview',
    own: [
      { f: 'F699', kind: 'part', label: 'Live site check, releases, safe push', where: `${LPS} Deployment (linked S59) + RealStageViews.tsx:330 DeploymentSummaryCard (native S60)`, missing: 'Demo gets the same cards with sample values; one card set for all three' },
    ],
    work: `<h3 class="wt">08 Deployment <span class="pill">Not yet</span><span class="mk part" data-feature="F699">PARTIAL · F699 · DEPLOY CARDS</span></h3>
      <div class="cards3"><div class="cd"><b>Live site</b><span>200 · 312 ms · checked 2 min ago</span></div><div class="cd"><b>Latest release</b><span>None yet (tag vX.Y)</span></div><div class="cd"><b>Waiting to push</b><span>3 commits · Push asks first</span></div></div>
      <table class="tb"><tbody>${C(['v0.3.0', '12 Dec', 'site up'])}${C(['v0.2.1', '2 Dec', 'site up'])}</tbody></table>`,
    notes: [['Click Push', 'a confirm shows branch, upstream and commit count; never forced (ADR 0011).'], ['Tag vX.Y', 'a release row appears; the stage moves forward only.']],
    supply: { demo: 'Sample site and releases', native: 'Deployment summary (S60) after Link', linked: 'Tags, site check, push (S59)' },
    retire: `${LPS} Deployment branch (linked) and S60 duplicate cards`,
  },
];

export const SOURCES = {
  demo: { project: 'Meranti Yard', badge: 'Demo · sample', path: 'sample folder', branch: 'sample · main', files: '24', tasks: '7 of 11', unc: '0', status: 'Demo · sample data. Nothing you do here is saved.' },
  native: { project: 'Meranti Live', badge: 'Native · live', path: 'No folder linked · Link', branch: 'No git', files: '9', tasks: '3 of 8', unc: '–', status: 'Native project · saved on this computer.' },
  linked: { project: 'Meranti site', badge: 'Linked · folder', path: '~/dev/meranti-site', branch: 'main · 3 uncommitted', files: '31', tasks: '5 of 9', unc: '3', status: 'Linked folder · read in place, nothing is copied.' },
};
