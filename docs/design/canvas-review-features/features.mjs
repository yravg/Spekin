// Item 94 (Enrico, 13 Dec 2026, via Aside): three Design-canvas review features, drawn as Design frames inside Spekin.
// Findings 2, 3 and 4 of docs/handoff/supplement-2026-12-13-shared-stage-layout.md. Findings 1, 6, 10 and 11 stay held.
// Each feature is one frame (S73, S74, S75) with its states; every state names its Entry and its Data.
import { mk, note, mini, shotMini, frame, win, pickRow, phone } from './kit.mjs';

const LD = 'apps/web/src/shell/LiveDesign.tsx';
const FRAMES = ['01-planning.html', '02-spec.html', '03-design.html', '04-frontend.html'];
const P = '6bda5595-6564-41ce-b18c-f10be5d0b500';
const pv = (w, inner) => `<div class="pv" style="width:${w}px">${inner}</div>`;
const pr = (x, y, cls, t, f) => `<span class="pin ${cls}" style="left:${x}px;top:${y}px"${f ? ` data-feature="${f}"` : ''}>${t}</span>`;

// ---------- S73 · Before / After frame pair (finding 2) ----------
const pairChip = (on) => `<span class="pair" data-feature="F701" data-does="Switches the frame between its Before and After side"><span class="${on === 'b' ? 'on' : ''}">Before</span><span class="${on === 'a' ? 'on' : ''}">After</span></span>`;
const pairBoard = (side, extra = '') => `<div class="bt">Design frames<span>11 frames · 1 pair · nothing is accepted</span></div>
 ${frame({ title: '03-design.html', extra: pairChip(side) + mk('new', 'F701', ''), x: 24, y: 44, w: 440, h: 270, sel: true, cls: 'out-new', body: side === 'b' ? shotMini('before/design-board.png · Today') : mini('03-design.html · With the feature') })}
 ${frame({ title: '04-frontend.html', extra: '<span class="btn" data-feature="F700" data-does="Pairs this frame with a Before">⇄ Pair</span>', x: 500, y: 44, body: mini('04-frontend.html') })}
 ${frame({ title: '05-backend.html', extra: '<span class="btn" data-feature="F700" data-does="Pairs this frame with a Before">⇄ Pair</span>', x: 500, y: 300, body: mini('05-backend.html') })}
 ${extra}`;

const plainBoard = `<div class="bt">Design frames<span>11 frames · no pairs</span></div>
 ${frame({ title: '03-design.html', extra: '<span class="btn on">⇄ Pair</span>', x: 24, y: 44, w: 440, h: 270, sel: true, body: mini('03-design.html') })}
 ${frame({ title: '04-frontend.html', x: 500, y: 44, body: mini('04-frontend.html') })}`;
const S73 = {
  S: 'S73', slug: 's73-frame-pair', finding: 2, name: 'Before / After frame pair',
  title: 'Before / After frame pair on the Design canvas',
  ext: '<b>Extends</b> the live Design board (S51, <code>LiveDesign.tsx</code>) and its Compare view (S33, <code>LiveReview</code>). Two frames, or a frame and a screenshot, become one pair with a Before | After switch. The pages themselves do not change.',
  today: 'Compare (S33) puts two <b>revisions of one page</b> side by side, for Accept and Reject. There is no way to tie a page to a different frame or to a screenshot of the running app; Item 91 drew the switch inside each page instead.',
  features: [
    { f: 'F692', kind: 'part', label: 'Frame pair with a Before | After switch', exists: `${LD}: Compare view (LiveReview) compares revisions of one page`, missing: 'A pair of two different frames (or a frame and an image), kept on the board' },
    { f: 'F700', kind: 'new', label: 'Pair with… (pick a frame or upload a screenshot)', exists: 'nothing; images under before/ are files, not frames', missing: 'A Pair button on each frame head and a pick dialog' },
    { f: 'F701', kind: 'new', label: 'Before | After switch on the frame head and in Preview', exists: 'nothing', missing: 'One frame card that shows either side; B and A keys in Preview' },
    { f: 'F702', kind: 'new', label: 'Pair health: side changed or gone', exists: 'Accepted rN / Draft pill on the frame head', missing: 'Revision of each side at pairing time, and a warning when a side is gone' },
  ],
  states: [
    { id: 'empty', label: 'Empty', entry: 'Spekin › Design › Canvas, a project with frames and no pairs', data: 'GET /api/projects/{id}/frames · pairs: []',
      after: () => win({ S: 'S73', tools: mk('new', 'F700', 'pair'), work: `<div class="bt">Design frames<span>11 frames · no pairs · nothing is accepted</span></div>
 ${frame({ title: '03-design.html', extra: '<span class="btn out-new" data-feature="F700" data-does="Pairs this frame with a Before">⇄ Pair</span>', x: 24, y: 44, sel: true, body: mini('03-design.html') })}
 ${frame({ title: '04-frontend.html', extra: '<span class="btn" data-feature="F700">⇄ Pair</span>', x: 344, y: 44, body: mini('04-frontend.html') })}
 ${frame({ title: '05-backend.html', extra: '<span class="btn" data-feature="F700">⇄ Pair</span>', x: 664, y: 44, body: mini('05-backend.html') })}
 ${frame({ title: '06-integration.html', extra: '<span class="btn" data-feature="F700">⇄ Pair</span>', x: 24, y: 300, body: mini('06-integration.html') })}
 ${note(360, 330, 'No pairs yet.', 'Every frame head gets <b>⇄ Pair</b>. Nothing else on the board changes; a frame without a pair looks as it does today.', 260)}` }) },
    { id: 'pairing', label: 'Pairing', entry: 'Frame head › ⇄ Pair', data: 'Candidates: frames of the project + images under before/ (GET /api/projects/{id}/frames, /od/api/projects/{id}/files)',
      after: () => win({ S: 'S73', work: plainBoard + `<div class="shim"></div><div class="dlg" style="left:220px;top:30px;width:520px" data-feature="F700">
  <h3>Pair 03-design.html with a Before ${mk('new', 'F700', '')}</h3>
  <div class="dim" style="margin-bottom:8px">The Before side is shown when you switch; neither file changes.</div>
  <div class="o on">◉ <b>Screenshot</b> before/design-board.png <span class="dim">· 1440×900 · uploaded 13 Dec</span></div>
  <div class="o">○ <b>Frame</b> 03-design-v1.html <span class="dim">· r2 accepted</span></div>
  <div class="o">○ <b>Upload a screenshot…</b> <span class="dim">png, jpg or webp</span></div>
  <div class="f">Before label <span class="in">Today (live app)</span></div><div class="f">After label&nbsp; <span class="in">With the feature</span></div>
  <div class="acts"><span class="btn">Cancel</span><span class="btn ink">Pair</span></div></div>` }) },
    { id: 'after', label: 'In use · After', entry: 'Board, a paired frame (default side After)', data: 'pairs: [{after: 03-design.html r1, before: before/design-board.png}]',
      after: () => win({ S: 'S73', work: pairBoard('a') + note(24, 370, 'One card, two sides.', 'The Before file is folded into the pair, so the board shows one card. Double click opens Preview on the side shown.', 300) }) },
    { id: 'before', label: 'In use · Before', entry: 'Paired frame › Before (or B in Preview)', data: 'The Before side: image or frame at the revision it has now',
      after: () => win({ S: 'S73', view: 'Preview', crumb: '03-design.html · Before', pick: pickRow('03-design.html', FRAMES), tools: pairChip('b') + mk('new', 'F701', 'b / a keys'), work: pv(700, shotMini('before/design-board.png · Today (live app)')) + note(740, 30, 'Before | After in Preview.', 'The switch sits in the tool row next to Edit element; <b>B</b> and <b>A</b> switch, the frame picker keeps the pair.', 220) }) },
    { id: 'compare', label: 'Compare', entry: 'Paired frame › Compare', data: 'LiveReview sides: revisions + the pair Before side',
      after: () => win({ S: 'S73', view: 'Compare', crumb: '03-design.html', pick: pickRow('03-design.html', FRAMES), work: `<div style="padding:10px 16px;display:flex;gap:8px;align-items:center;font-size:var(--t12)"><span class="chip warn">Nothing accepted yet</span><span class="btn">Draft r1 ▾</span> against <span class="btn on out-part" data-feature="F692">Before (pair): design-board.png ▾</span>${mk('part', 'F692', 'compare side')}<span class="sp"></span><span class="btn ink">Accept draft r1 as r1</span><span class="btn">Reject draft r1</span></div>
 <div style="position:absolute;left:16px;right:16px;top:52px;bottom:12px;display:grid;grid-template-columns:1fr 1fr;gap:12px"><div><b style="font-size:var(--t12)">Before · Today (live app)</b><div class="fb" style="height:300px;margin-top:4px">${shotMini('design-board.png')}</div></div><div><b style="font-size:var(--t12)">Draft r1 · With the feature</b><div class="fb" style="height:300px;margin-top:4px">${mini('03-design.html')}</div></div></div>
 ${note(380, 400, 'Compare already exists.', 'Today it lists revisions only. The pair adds its Before side to the "against" list; no line diff for an image side.', 300)}` }) },
    { id: 'stale', label: 'Edge · side changed or gone', entry: 'Board after a new revision of the After side, or after the Before file was deleted', data: 'pair.after_rev 1, frame now r3 · pair.before path missing (404)',
      after: () => win({ S: 'S73', work: `<div class="bt">Design frames<span>11 frames · 2 pairs</span></div>
 ${frame({ title: '03-design.html', r: 3, status: 'Accepted r3', extra: pairChip('a') + '<span class="chip info" data-feature="F702">paired at r1</span>' + mk('new', 'F702', ''), x: 24, y: 44, w: 440, h: 250, body: mini('03-design.html r3') })}
 ${frame({ title: '04-frontend.html', extra: pairChip('b') + '<span class="chip bad" data-feature="F702">Before file is gone</span>', x: 500, y: 44, w: 440, h: 250, body: `<div style="position:absolute;inset:0;display:grid;place-items:center;text-align:center;font-size:var(--t12);color:var(--ink-dim)"><div><b>before/frontend.png was deleted</b><br>The After side is safe.<br><span class="btn" style="display:inline-block;margin-top:6px">Pick another Before</span> <span class="btn" style="display:inline-block">Unpair</span></div></div>` })}
 ${note(24, 350, 'A revision never breaks a pair.', 'The pair follows the file path; the chip says the After side moved on since pairing (r1 → r3). Compare still offers both.', 280)}
 ${note(500, 350, 'A missing side is said, not hidden.', 'Spekin keeps the pair and asks; it never pairs with a guess.', 260)}` }) },
    { id: 'phone', label: 'Phone', entry: 'Phone · Design › Frames', data: 'Same frames + pairs; read-only switch on phone', phone: true,
      after: () => phone({ S: 'S73', body: `<div class="row1 out-new"><div class="th1">${mini('')}</div><div class="tx"><b>03-design.html</b><span class="chip warn">Draft r1</span></div>${pairChip('a')}</div>
 <div class="row1"><div class="th1">${mini('')}</div><div class="tx"><b>04-frontend.html</b><span class="chip warn">Draft r1</span></div><span class="dim">⋯</span></div>
 <div class="row1"><div class="th1">${mini('')}</div><div class="tx"><b>05-backend.html</b><span class="chip warn">Draft r1</span></div><span class="dim">⋯</span></div>
 <div style="margin-top:10px">${mk('new', 'F701', 'phone switch')}</div>
 <p class="dim" style="font-size:var(--t12)">Tap opens the frame full screen with the same Before | After switch on top. Pairing stays on desktop, like canvas editing today.</p>` }) },
  ],
  before: [['board', 'Today: Design board, 8 frames, no pairs', `/p/${P}/design`], ['compare', 'Today: Compare is two revisions of one page (S33)', 'Design › 03-design.html › Compare'], ['preview', 'Today: Preview with Edit element on', 'Design › 03-design.html › Preview'], ['phone', 'Today: phone Frames list', '390×844']],
};

// ---------- S74 · NEW / PARTIAL marks and a notes layer (finding 3) ----------
const markTool = (on, n) => `<span class="btn${on ? ' on' : ''} out-new" data-feature="F703" data-does="Shows or hides the marks layer; the page does not change">◈ Marks${n !== undefined ? ' ' + n : ''}</span>`;
const pagePv = (w = 700, inner = '') => pv(w, mini('03-design.html') + inner);
const markPins = `${pr(120, 70, 'new', 'NEW F680', 'F704')}${pr(430, 92, 'part', 'PART F682', 'F704')}${pr(260, 300, 'new', 'NEW F686', 'F704')}${pr(560, 380, 'nt', '✎ 1', 'F705')}`;
const markList = (sel) => `<div class="it ${sel === 1 ? 'on' : ''}"><span class="mk new">NEW · F680</span> <b>Files Explorer</b><br>Linked folders only today.</div>
 <div class="it"><span class="mk part">PARTIAL · F682</span> <b>Path and branch chips</b><br>Shown for linked; native has none.</div>
 <div class="it"><span class="mk new">NEW · F686</span> <b>Project type badge</b></div>
 <div class="it"><b>✎ Note</b> · Readiness rows<br>“Same rows as the inspector; do not invent a new list.”</div>`;
const S74 = {
  S: 'S74', slug: 's74-marks-layer', finding: 3, name: 'NEW / PARTIAL marks and notes layer',
  title: 'NEW / PARTIAL marks and a notes layer on frames',
  ext: '<b>Extends</b> Preview and Canvas of the live Design board. Marks (NEW, PARTIAL, note, feature ID) live in a layer above the page, saved beside it. <b>The page file never changes</b>: unlike Edit element, nothing is sent to the agent.',
  today: 'Edit element (F221) lets you click a part of the page and ask the agent to <b>change the page</b>. There is no layer that only annotates. Item 91 drew its marks and navy notes into the page HTML.',
  features: [
    { f: 'F703', kind: 'new', label: 'Marks layer toggle with count (Preview and Canvas)', exists: 'nothing', missing: 'A Marks button in the tool row; on/off is per person, not saved into the page' },
    { f: 'F704', kind: 'new', label: 'Mark pin: NEW or PARTIAL with a feature ID and label', exists: `${LD}: Edit element picks one element (F221) but changes the page`, missing: 'Pick a point or element, choose NEW / PARTIAL, type F-number and label' },
    { f: 'F705', kind: 'new', label: 'Navy note pin', exists: 'nothing', missing: 'A note pin with free text, same placing as a mark' },
    { f: 'F706', kind: 'new', label: 'Marks list: filter, group by feature ID, jump to pin', exists: 'nothing', missing: 'Right pane; groups and clusters when there are many' },
    { f: 'F707', kind: 'new', label: 'Marks carried to the next revision; lost ones listed', exists: 'Accept makes rN (live_frames.rs)', missing: 'Re-anchor by element on each revision, list what lost its element' },
  ],
  states: [
    { id: 'empty', label: 'Empty', entry: 'Preview › ◈ Marks (layer on, no marks yet)', data: 'GET /api/projects/{id}/frames/marks?path=03-design.html → []',
      after: () => win({ S: 'S74', view: 'Preview', crumb: '03-design.html', pick: pickRow('03-design.html', FRAMES), tools: markTool(true, 0) + '<span class="btn">Edit element</span>', work: pagePv(700) + `<div class="hint">Click a point or a part of the page to drop a mark. The page does not change.</div><div class="pane" data-feature="F706"><h4>Marks ${mk('new', 'F706', '')}</h4><div class="dim">None on r1 yet.</div><div class="it">Kinds: <span class="mk new">NEW</span> <span class="mk part">PARTIAL</span> <b>✎ note</b></div></div>` + note(250, 250, 'Marks are not Edit element.', 'Edit element asks the agent to change the page. A mark only sits above it, so the frame stays byte-equal.', 260) }) },
    { id: 'add', label: 'Adding a mark', entry: 'Layer on › click a point', data: 'POST …/marks {path, revision:1, kind, feature, label, note, anchor}',
      after: () => win({ S: 'S74', view: 'Preview', crumb: '03-design.html', pick: pickRow('03-design.html', FRAMES), tools: markTool(true, 3), work: pagePv(700, markPins.replace(pr(560, 380, 'nt', '✎ 1', 'F705'), '')) + `<div class="dlg" style="left:300px;top:120px;width:280px" data-feature="F704"><h3>New mark ${mk('new', 'F704', '')}</h3><div class="f"><span class="pair"><span class="on">NEW</span><span>PARTIAL</span><span>✎ Note</span></span></div><div class="f">Feature <span class="in">F687</span></div><div class="f">Label <span class="in">Refresh button</span></div><div class="f">Note <span class="in">Linked folders only</span></div><div class="dim">On: <code>button.refresh</code> · r1</div><div class="acts"><span class="btn">Cancel</span><span class="btn ink">Add mark</span></div></div><div class="pane"><h4>Marks · 3</h4>${markList(0).split('<div class="it"><b>✎')[0]}</div>` }) },
    { id: 'inuse', label: 'In use', entry: 'Preview of a frame with marks, layer on', data: 'marks: 3 marks + 1 note on r1',
      after: () => win({ S: 'S74', view: 'Preview', crumb: '03-design.html', pick: pickRow('03-design.html', FRAMES), tools: markTool(true, 4), work: pagePv(700, markPins) + `<div class="pane"><h4>Marks · 4 <span class="sp"></span><span class="pair"><span class="on">All</span><span>NEW</span><span>PART</span></span></h4>${markList(1)}</div>` + note(150, 470, 'Click a pin or a row:', 'both highlight. Drag a pin to move it; Delete removes it. Feature IDs link to the feature list of the spec.', 300) }) },
    { id: 'off', label: 'Layer off', entry: 'Preview › ◈ Marks off', data: 'Same marks, not drawn; page served unchanged',
      after: () => win({ S: 'S74', view: 'Preview', crumb: '03-design.html', pick: pickRow('03-design.html', FRAMES), tools: markTool(false, 4), work: pv(960, mini('03-design.html')) + note(560, 380, 'Off means the page as it is.', 'Hand off and Accept use the page file; marks go to the hand-off as marks.json beside it (decision 4).', 300) }) },
    { id: 'board', label: 'On the board', entry: 'Canvas with the layer on', data: 'mark counts per frame',
      after: () => win({ S: 'S74', tools: markTool(true), work: `<div class="bt">Design frames<span>11 frames · 34 marks</span></div>
 ${frame({ title: '03-design.html', extra: '<span class="chip info" data-feature="F703">4 marks</span>', x: 24, y: 44, sel: true, body: mini('03-design.html') + pr(40, 40, 'new', '3', '') + pr(200, 120, 'nt', '1', '') })}
 ${frame({ title: '04-frontend.html', extra: '<span class="chip info">26 marks</span>', x: 344, y: 44, body: mini('04-frontend.html') + pr(120, 70, 'many', '+26', '') })}
 ${frame({ title: '05-backend.html', extra: '<span class="chip info">4 marks</span>', x: 664, y: 44, body: mini('05-backend.html') + pr(80, 90, 'part', '4', '') })}
 ${frame({ title: '06-integration.html', x: 24, y: 300, body: mini('06-integration.html') })}
 ${note(360, 330, 'Small boards show counts, not labels.', 'Pins group by area on a thumbnail; open Preview to read them.', 260)}` }) },
    { id: 'many', label: 'Edge · many marks', entry: 'Preview of 04-frontend.html, 26 marks', data: '26 marks, 9 feature IDs',
      after: () => win({ S: 'S74', view: 'Preview', crumb: '04-frontend.html', pick: pickRow('04-frontend.html', FRAMES), tools: markTool(true, 26), work: pv(700, mini('04-frontend.html') + pr(60, 60, 'many', '+7', 'F706') + pr(300, 80, 'new', 'NEW F688', '') + pr(470, 60, 'many', '+5', '') + pr(120, 220, 'part', 'PART F690', '') + pr(380, 260, 'many', '+9', '') + pr(560, 330, 'new', 'NEW F694', '') + pr(200, 420, 'nt', '✎ 3', '')) + `<div class="pane"><h4>Marks · 26 <span class="sp"></span><span class="dim">⌕</span></h4><div class="pair"><span class="on">By feature</span><span>By kind</span></div>
  <div class="it"><b>F688</b> · 7 marks <span class="mk new">NEW</span></div><div class="it"><b>F690</b> · 5 marks <span class="mk part">PARTIAL</span></div><div class="it"><b>F694</b> · 4 marks <span class="mk new">NEW</span></div><div class="it"><b>F693</b> · 3 marks</div><div class="it"><b>F695 · F696 · F697</b> · 4 marks</div><div class="it"><b>✎ Notes</b> · 3</div><div class="dim">+ 2 more groups</div></div>` + note(250, 470, 'Clusters, not overlap.', 'Pins closer than 24 px join into a +n bubble; click zooms that area.', 260) }) },
    { id: 'moved', label: 'Edge · new revision', entry: 'Accept r3 of a frame that had 24 marks on r2', data: 'marks re-anchored on r3: 22 found, 2 lost',
      after: () => win({ S: 'S74', view: 'Preview', crumb: '04-frontend.html · r3', pick: pickRow('04-frontend.html', FRAMES), tools: markTool(true, 24), work: `<div class="ban" data-feature="F707">${mk('new', 'F707', '')} 22 of 24 marks found their element on r3. 2 lost it; they stay listed until you place or delete them.</div>` + `<div style="position:absolute;left:0;right:0;top:36px;bottom:0">${pv(700, mini('04-frontend.html r3') + pr(300, 80, 'new', 'NEW F688', '') + pr(380, 260, 'many', '+9', '') + pr(520, 140, 'part lost', 'PART F690', ''))}</div><div class="pane" style="top:36px"><h4>Marks · 24</h4><div class="it lost"><b>Lost on r3 (2)</b><br>PART F690 · readiness rows<br>NEW F697 · tasks card<br><span class="acts" style="margin-top:4px"><span class="btn">Place again</span><span class="btn">Delete</span></span></div><div class="it"><b>Found (22)</b> · moved with their element</div><div class="it">Made on r2 · shown on r3</div></div>` + note(60, 470, 'Nothing is dropped silently.', 'A mark keeps the element it was put on (anchor) and the revision it was made on.', 280) }) },
    { id: 'phone', label: 'Phone', entry: 'Phone · Frames › 03-design.html', data: 'marks read-only on phone', phone: true,
      after: () => phone({ S: 'S74', title: '03-design.html', body: `<div style="position:relative;height:430px;border:1px solid var(--line);border-radius:8px;background:var(--surface)">${mini('03-design.html')}${pr(40, 60, 'new', 'F680', '')}${pr(220, 90, 'part', 'F682', '')}${pr(120, 260, 'nt', '✎', '')}</div><div style="margin-top:8px">${markTool(true, 4)} ${mk('new', 'F703', 'phone: read')}</div>`, sheet: `<div class="sheet"><div class="grab"></div><b>NEW · F680 · Files Explorer</b><span class="dim">Linked folders only today.</span><span class="dim">Adding marks stays on desktop (decision 5).</span></div>` }) },
  ],
  before: [['preview', 'Today: Preview with Edit element on; a pick changes the page', 'Design › 03-design.html › Preview'], ['board', 'Today: marks only exist drawn into the pages', `/p/${P}/design`], ['phone', 'Today: phone Frames list', '390×844']],
};

// ---------- S75 · Comment threads that stay on a frame (finding 4) ----------
const cTool = (n) => `<span class="btn on out-new" data-feature="F708" data-does="Shows comment pins; click the page to start a thread">✉ Comments ${n}</span>`;
const cPins = `${pr(140, 80, 'cm', '1', 'F708')}${pr(460, 120, 'cm', '2', 'F708')}${pr(300, 330, 'cm done', '✓', 'F708')}`;
const thread1 = `<div class="it on th" data-feature="F709"><div class="cm"><b>Enrico</b> · on r1 · 21:40<br>Files tab should open on the stage folder, not the root.</div><div class="cm"><b>lead</b> · 21:52<br>Agreed; drawn in S65. Will change in the build.</div><div class="rep">Reply…</div><div class="acts"><span class="btn ink">Resolve</span><span class="btn" data-does="Puts this thread into the Design chat as a change request">Ask the agent</span></div></div>`;
const S75 = {
  S: 'S75', slug: 's75-comment-threads', finding: 4, name: 'Comment threads on a frame',
  title: 'Comment threads that stay on a frame',
  ext: '<b>Extends</b> Preview and Canvas of the live Design board. A thread is pinned to a point of a frame and kept with the revision it was made on; reply, resolve, reopen. The Design chat stays as it is.',
  today: 'The Design chat (S35) is one conversation for the whole stage, and Edit element sends a change to the agent. Nothing stays on a frame: Item 91 had to put its five decisions in the supplement.',
  features: [
    { f: 'F708', kind: 'new', label: 'Comment pin on a frame (point + revision)', exists: 'nothing', missing: 'A Comments button; click a point to start a thread' },
    { f: 'F709', kind: 'new', label: 'Thread: reply, resolve, reopen', exists: `${LD}: DesignChat is one stage-wide chat`, missing: 'Per-thread replies and status, by signed-in people' },
    { f: 'F710', kind: 'new', label: 'Open-comment count on the frame head', exists: 'Draft / Accepted pill only', missing: 'n open on each frame; a filter for frames with open threads' },
    { f: 'F711', kind: 'new', label: 'Thread on an older revision', exists: 'Accept / Revert make revisions (live_frames.rs)', missing: '“on r2 · page changed”, View r2 opens Compare r2 against now' },
    { f: 'F712', kind: 'part', label: 'Ask the agent from a thread', exists: `${LD}: Edit element sends one change to the agent (F221)`, missing: 'Send a thread as the change request, linked back to the thread' },
  ],
  states: [
    { id: 'empty', label: 'Empty', entry: 'Preview › ✉ Comments (none yet)', data: 'GET /api/projects/{id}/frames/threads?path=03-design.html → []',
      after: () => win({ S: 'S75', view: 'Preview', crumb: '03-design.html', pick: pickRow('03-design.html', FRAMES), tools: cTool(0), work: pagePv(700) + `<div class="hint">Click a point of the page to start a thread on r1.</div><div class="pane"><h4>Comments ${mk('new', 'F709', '')}</h4><div class="dim">No threads on this frame.</div><div class="it">A thread stays on this frame and remembers revision r1.</div></div>` }) },
    { id: 'inuse', label: 'In use', entry: 'Preview with threads, thread 1 open', data: 'threads: 2 open, 1 resolved; replies by people in people.json',
      after: () => win({ S: 'S75', view: 'Preview', crumb: '03-design.html', pick: pickRow('03-design.html', FRAMES), tools: cTool(2), work: pagePv(700, cPins) + `<div class="pane"><h4>Comments · 2 open <span class="sp"></span><span class="pair"><span class="on">Open</span><span>Resolved 1</span></span></h4>${thread1}<div class="it"><b>2</b> · Enrico · on r1<br>Is Readiness the same inspector as today?</div>${mk('part', 'F712', 'ask the agent')}</div>` + note(60, 460, 'People talk here; the agent only acts when asked.', '“Ask the agent” sends the thread through the same path as Edit element and links the reply back.', 320) }) },
    { id: 'resolved', label: 'Resolved', entry: 'Thread › Resolve, filter Resolved', data: 'thread.status resolved, resolved_by, resolved_at',
      after: () => win({ S: 'S75', view: 'Preview', crumb: '03-design.html', pick: pickRow('03-design.html', FRAMES), tools: cTool(1), work: pagePv(700, cPins) + `<div class="pane"><h4>Comments <span class="sp"></span><span class="pair"><span>Open 1</span><span class="on">Resolved 2</span></span></h4><div class="it done"><b>✓ 1</b> · Files tab opens on the stage folder<br>Resolved by Enrico · 22:05 <span class="btn">Reopen</span></div><div class="it done"><b>✓ 3</b> · Badge wording<br>Resolved by lead · 21:58</div></div>` }) },
    { id: 'board', label: 'On the board', entry: 'Canvas', data: 'open thread count per frame',
      after: () => win({ S: 'S75', tools: '<span class="btn out-new" data-feature="F710">Open comments only</span>', work: `<div class="bt">Design frames<span>11 frames · 5 open threads</span></div>
 ${frame({ title: '03-design.html', extra: '<span class="chip info out-new" data-feature="F710">✉ 2 open</span>' + mk('new', 'F710', ''), x: 24, y: 44, sel: true, body: mini('03-design.html') })}
 ${frame({ title: '04-frontend.html', extra: '<span class="chip info">✉ 3 open</span>', x: 344, y: 44, body: mini('04-frontend.html') })}
 ${frame({ title: '05-backend.html', extra: '<span class="chip ok">✉ all resolved</span>', x: 664, y: 44, body: mini('05-backend.html') })}
 ${frame({ title: '06-integration.html', x: 24, y: 300, body: mini('06-integration.html') })}
 ${note(360, 330, 'Approval reads the counts.', 'Decision 5 of Item 91 (accept each frame) gets a check: a frame with open threads warns before Accept.', 280)}` }) },
    { id: 'revision', label: 'Edge · revision changed', entry: 'A thread made on r2; the frame is now r3', data: 'thread.revision 2, frame revision 3; anchor found / not found on r3',
      after: () => win({ S: 'S75', view: 'Preview', crumb: '03-design.html · r3', pick: pickRow('03-design.html', FRAMES), tools: cTool(2), work: pagePv(700, pr(140, 80, 'cm', '1', '') + pr(660, 20, 'cm lost', '2', '')) + `<div class="pane"><div class="it on th" data-feature="F711"><span class="chip warn">on r2 · page changed since</span><div class="cm"><b>Enrico</b> · on r2<br>Move the badge left of the path.</div><div class="acts"><span class="btn">View r2</span><span class="btn">Compare r2 · r3</span></div>${mk('new', 'F711', '')}</div><div class="it lost"><b>2</b> · on r2 · its element is gone in r3<br>Pinned to the frame edge.<span class="acts" style="margin-top:4px"><span class="btn">Place again</span><span class="btn">Resolve</span></span></div></div>` + note(60, 440, 'A thread never moves to another page silently.', 'It keeps r2. View r2 opens Compare (S33) with r2 against the current revision.', 300) }) },
    { id: 'many', label: 'Edge · many threads', entry: 'Preview of a frame with 40 threads', data: '40 threads (12 open)',
      after: () => win({ S: 'S75', view: 'Preview', crumb: '04-frontend.html', pick: pickRow('04-frontend.html', FRAMES), tools: cTool(12), work: pv(700, mini('04-frontend.html') + pr(80, 70, 'many', '+8', '') + pr(400, 90, 'cm', '4', '') + pr(250, 260, 'many', '+11', '') + pr(560, 380, 'cm', '9', '')) + `<div class="pane"><h4>Comments · 12 open <span class="sp"></span>⌕</h4><div class="pair"><span class="on">Open 12</span><span>Resolved 28</span><span>Mine</span></div><div class="it"><b>4</b> · Path chip cut at 1024</div><div class="it"><b>9</b> · Tasks card empty state</div><div class="it"><b>11</b> · Stage bar labels</div><div class="it"><b>+8</b> · near the top bar</div><div class="dim">+ 8 more open</div></div>` }) },
    { id: 'phone', label: 'Phone', entry: 'Phone · Review tab', data: 'threads; reply and resolve on phone', phone: true,
      after: () => phone({ S: 'S75', title: '03-design.html', body: `<div style="position:relative;height:400px;border:1px solid var(--line);border-radius:8px;background:var(--surface)">${mini('03-design.html')}${pr(60, 60, 'cm', '1', '')}${pr(250, 110, 'cm', '2', '')}</div><div style="margin-top:8px">${mk('new', 'F709', 'phone thread')}</div>`, sheet: `<div class="sheet"><div class="grab"></div><b>1 · Enrico · on r1</b><span>Files tab should open on the stage folder.</span><span class="dim">lead: Agreed; drawn in S65.</span><div class="rep">Reply…</div><div class="acts"><span class="btn ink">Resolve</span></div></div>` }) },
  ],
  before: [['board', 'Today: the Design board has no comments on frames', `/p/${P}/design`], ['preview', 'Today: Edit element sends a change to the agent', 'Design › 03-design.html › Preview'], ['compare', 'Today: Compare shows revisions (used by View r2)', 'Design › 03-design.html › Compare'], ['phone', 'Today: phone Review tab is for drafts', '390×844']],
};

export const FEATURES = [S73, S74, S75];
