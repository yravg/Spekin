import { existsSync, readFileSync } from 'node:fs';
// Codebase organiser for linked projects (S64, Item 75, 13 Dec 2026).
// Drawn inside the S59 8-stage linked-project workspace shell (TopBar with S64 screen chip + favourite star + Cmd/Ctrl+K,
// 01 Planning -> 08 Deployment StageBar, left workspace rail, Files / Organise tab, right Audit Inspector).
// Binding owner rule: read-only until explicit approval; apply updates imports, runs tests/build, commits locally; push
// always asks separately. Drawn only (open: null in screens.ts) until owner approval.
// Sample: fictional Meranti site linked folder only; no real path or client data.

export const tier = 'Linked projects';
export const order = 9;

// Item 91: S64 is redrawn inside the shared stage layout. Its states are the built screens captured from the
// sample app (tools/canvas/capture-stage-layout.mjs); the hand-drawn shell below stays only as the fallback.
const CAPTURES = new URL('./stage-layout/captures.json', import.meta.url);
const CAPS = existsSync(CAPTURES) ? JSON.parse(readFileSync(CAPTURES, 'utf8')) : {};
const S64_CAPTURED = CAPS.S64 ?? {};
const APP_CSS = CAPS.css ? '<style>' + CAPS.css + '</style>' : '';

export function boards(K) {
  const { ic, btn, pill, note, NT, navMark, SCR } = K;
  const STAGES = [
    ['01', 'planning', 'Planning'],
    ['02', 'spec', 'Specification'],
    ['03', 'design', 'Design'],
    ['04', 'frontend', 'Frontend'],
    ['05', 'backend', 'Backend'],
    ['06', 'integration', 'Integration'],
    ['07', 'testing', 'Testing'],
    ['08', 'deploy', 'Deployment'],
  ];
  const LK = K.S.LINKED;
  const src = LK.links[0];
  const L = {
    id: src.id,
    name: src.name,
    path: src.path,
    branch: src.git.branch,
    upstream: src.git.upstream,
    files: src.stages,
  };
  const recent = [
    ...LK.links.map((l) => ({
      id: l.id,
      name: l.name,
      link: true,
      at: l.updated_at * 1000,
      tone: l.present && l.current_stage === 'deploy' && l.site.status === 'up' ? 'ok' : l.present ? 'half' : 'ring',
    })),
    ...LK.projects.map((p) => ({ id: p.id, name: p.name, link: false, at: p.createdAt, tone: 'ring' })),
  ]
    .sort((a, b) => b.at - a.at)
    .slice(0, 5);

  const stageText = (id) => {
    if (id === 'deploy') return 'v1.4.0 · up';
    const n = L.files[id].length;
    return n === 1 ? '1 file' : n + ' files';
  };

  const topBar = (gitLine) => `<header class="sp-top">
${navMark('F103')}
<div class="ap-grp">
<button type="button" class="sp-proj" data-does="Opens the quick project switcher (Cmd/Ctrl+K), most recent first" data-feature="F103"><b>${L.name}</b><span>/</span><span>linked</span><kbd class="sp-kbd">⌘K</kbd></button>${SCR}
<span class="sp-sep"></span>
<button type="button" class="sp-chip lp-path-chip" data-does="Copies the linked folder path" data-feature="F626">${ic('link', 12)}<code>${L.path}</code></button>
<span class="sp-chip lp-git-chip">${gitLine}</span>
</div>
<span class="sp-fill"></span>
${btn('Refresh', { sm: true, icon: 'history', does: 'Reads the linked folder again (files, git status, stage summary)', f: 'F626' })}
${btn('Unlink', { sm: true, cls: 'plain', does: 'Removes the link record; the folder on disk is never touched', f: 'F635' })}
</header>`;

  const stageBar = () => `<nav class="sp-stagebar" aria-label="Workflow stages">
<ol class="sp-stl">${STAGES.map(([n, id, name]) => `<li style="display:contents"><button type="button" class="sp-stage" data-stage="${id}"${id === 'frontend' ? ' aria-current="page"' : ''} data-does="Switches the main workspace to ${name} in place, no reload" data-feature="F627"><span class="nm"><i>${n}</i>${name}</span><span class="ss"><span class="dot ok"></span>${stageText(id)}</span></button></li>`).join('')}</ol>
${btn('Readiness', { icon: 'flag', does: 'Toggles the readiness and organiser audit inspector beside the work area', f: 'F101' })}
</nav>`;

  const rail = () => `<aside class="lp-rail" aria-label="Linked project navigation">
<div class="lp-rsec">
<div class="lp-rhead"><b>Organiser rules</b><span>read-only first</span></div>
<div class="lp-rbox">
<p>Proposes a deep-module move plan per <code>/mattpo-mode</code>. Applies only after your explicit approval; push always asks separately.</p>
</div>
</div>
<div class="lp-rsec">
<div class="lp-rhead"><b>Recent</b><span>newest first</span></div>
${recent.map((r) => `<button type="button" class="int-rp"${r.link && r.id === L.id ? ' aria-current="page"' : ''} data-does="Opens ${r.name}" data-feature="${r.link ? 'F626' : 'F121'}"><i class="dot ${r.tone}"></i><span>${r.name}</span></button>`).join('\n')}
</div>
<div class="lp-rfoot">
<button type="button" class="int-nav" data-does="Opens All projects" data-feature="F121">${ic('list', 15)}All projects</button>
</div>
</aside>`;

  const inspector = ({ badge, sub, stats }) => `<aside class="sp-insp" aria-label="Inspector" data-feature="F108">
<div class="sp-ih"><div class="a"><b>Organiser audit</b>${pill(badge)}<span class="sp-fill"></span></div><div class="s">${sub}</div></div>
<div class="sp-itabs" role="tablist"><button type="button" role="tab" aria-selected="true" data-does="Shows codebase structure audit metrics" data-feature="F671">Audit</button><button type="button" role="tab" aria-selected="false" data-does="Shows stage readiness overview" data-feature="F108">Readiness</button></div>
<div class="sp-ib"><div class="lp-insp-list">
${stats.map(([k, v]) => `<div class="lp-insp-stat"><span>${k}</span><b>${v}</b></div>`).join('')}
</div></div>
</aside>`;

  const tabs = (statusPill) => `<div class="sp-tabs" role="tablist" aria-label="Stage views" data-feature="F104">
<button type="button" role="tab" class="sp-tab" aria-selected="false" data-does="Shows the structured Frontend overview" data-feature="F104">${ic('grid', 14)}Overview</button>
<button type="button" role="tab" class="sp-tab" aria-selected="false" data-does="Shows the Clausarium-style subfolder Explorer" data-feature="F628">${ic('layers', 14)}Files<span class="lp-tab-n">4</span></button>
<button type="button" role="tab" class="sp-tab" aria-selected="true" data-does="Opens the AI codebase organiser for this linked folder" data-feature="F671">${ic('spark', 14)}Organise</button>
<span class="sp-fill"></span>
${pill(statusPill)}
</div>`;

  const shell = ({ gitLine, tabPill, workInner, insp }) => `<div class="ap-root" data-screen="S64"><div class="sp-app" data-screen="S64">${topBar(gitLine)}${stageBar()}<div class="sp-body">${rail()}<section class="sp-main" aria-label="${L.name} codebase organiser">${tabs(tabPill)}<div class="sp-work"><div class="org-work">${workInner}</div>${inspector(insp)}</div></section></div></div></div>`;

  // ---------- State 1: plan (default — audit summary + Before/After trees + selectable move plan) ----------
  const MOVES = [
    ['src/Table.tsx', 'src/features/schedule/ScheduleTable.tsx', 'Group UI inside feature module', '4 imports', ['ok', 'Low']],
    ['src/table-utils.ts', 'src/features/schedule/model.ts', 'Merge shallow helper into deep module', '3 imports', ['ok', 'Low']],
    ['src/helper.ts', 'src/core/format.ts', 'Collapse single-function wrapper', '6 imports', ['warn', 'Med']],
    ['tests/app.test.ts', 'src/features/schedule/schedule.test.ts', 'Co-locate test with module contract', '2 imports', ['ok', 'Low']],
  ];
  const planWork = `<div class="org-guard" role="status">${ic('lock', 15)}<span><b>Read-only until you approve.</b> Inspect the before/after tree and move plan below. Nothing changes on disk until you press Approve &amp; apply plan; push always asks separately.</span></div>
<div class="org-audit isnew" data-feature="F671">${NT}
<div class="org-score-col">
<div class="org-score"><b>62</b><span>/ 100</span></div>
<div class="org-audit-info">
<div class="org-audit-row"><h1>Enterprise structure audit</h1>${pill(['warn', 'Needs structure'])}${pill(['mute', '/mattpo-mode'])}</div>
<ul class="org-issues">
<li><i></i>3 shallow wrapper files in <code>src/</code></li>
<li><i></i>Flat component dump at root</li>
<li><i></i>Tests detached from feature modules</li>
</ul>
</div>
</div>
<div class="org-audit-acts">${btn('Re-scan', { sm: true, icon: 'history', does: 'Re-runs the read-only structure audit against the linked folder', f: 'F671' })}${btn('Approve & apply plan', { sm: true, cls: 'ink', icon: 'check', does: 'Applies the 4 selected moves, updates 15 imports, runs tests/build, and commits locally (never pushes)', f: 'F674' })}</div>
</div>
<div class="org-trees isnew" data-feature="F672">${NT}
<div class="org-tree-card"><div class="org-tree-hd"><b>Before (current folder)</b><span>flat root · 6 files</span></div>
<ul class="org-tree-list">
<li>${ic('doc', 13)}src/app.ts<em>entry</em></li>
<li class="mv">${ic('doc', 13)}src/Table.tsx<em>move</em></li>
<li class="mv">${ic('doc', 13)}src/table-utils.ts<em>merge</em></li>
<li class="mv">${ic('doc', 13)}src/helper.ts<em>collapse</em></li>
<li class="mv">${ic('doc', 13)}tests/app.test.ts<em>co-locate</em></li>
</ul></div>
<div class="org-tree-card"><div class="org-tree-hd"><b>After (proposed deep modules)</b><span>3 cohesive modules</span></div>
<ul class="org-tree-list">
<li>${ic('doc', 13)}src/app.ts<em>entry</em></li>
<li class="nw">${ic('doc', 13)}src/features/schedule/ScheduleTable.tsx<em>feature</em></li>
<li class="nw">${ic('doc', 13)}src/features/schedule/model.ts<em>deep module</em></li>
<li class="nw">${ic('doc', 13)}src/features/schedule/schedule.test.ts<em>co-located</em></li>
<li class="nw">${ic('doc', 13)}src/core/format.ts<em>shared core</em></li>
</ul></div>
</div>
<div class="org-plan isnew" role="table" aria-label="Proposed move plan" data-feature="F673">${NT}
<div class="org-plan-hd"><b>Proposed move plan</b><span>4 of 4 selected · 15 import paths · working tree clean</span></div>
<div class="org-tbl-hd" role="row"><span></span><span>Source → Target</span><span>Reason</span><span>Imports</span><span>Risk</span></div>
${MOVES.map(([from, to, why, imp, rk]) => `<div class="org-tbl-row" role="row">
<button type="button" class="org-chk" role="checkbox" aria-checked="true" aria-label="Include move ${from} to ${to}" data-does="Toggles whether ${from} is included in the apply plan" data-feature="F673">${ic('check', 11, 2.5)}</button>
<span class="org-path"><span class="from">${from}</span><span class="arr">→</span><span class="to">${to}</span></span>
<span class="org-why">${why}</span>
<span class="org-imp">${imp}</span>
${pill(rk)}
</div>`).join('')}
<div class="org-plan-ft"><span>Requires clean git tree · gate <code>npm test &amp;&amp; npm run build</code> · then one local commit</span>${btn('Approve & apply plan (4 moves)', { sm: true, cls: 'ink', icon: 'check', does: 'Confirms and starts the 4-step apply pipeline (move, update imports, test/build, local commit)', f: 'F674' })}</div>
</div>`;

  const vPlan = shell({
    gitLine: 'main · clean · 0 ahead',
    tabPill: ['warn', 'Plan ready · read-only'],
    workInner: planWork,
    insp: {
      badge: ['warn', 'Score 62 / 100'],
      sub: 'Read-only proposal · 4 moves',
      stats: [
        ['Moves selected', '4 / 4'],
        ['Imports affected', '15 paths'],
        ['Working tree', 'Clean (9a3c12e)'],
        ['Git policy', 'Local commit only'],
      ],
    },
  })
    + note('<b>Read-only until approved (binding rule).</b> Scanning and selecting moves never touch disk. Apply is disabled if the folder has uncommitted edits.', 'left:280px;top:790px;width:390px')
    + note('<b>Deep-module audit (/mattpo-mode).</b> Flags shallow wrappers, flat dumps and detached tests; each row shows import impact and risk.', 'left:700px;top:790px;width:360px');

  // ---------- State 2: applying (step-by-step live execution + log + cancel/rollback note) ----------
  const applyWork = `<div class="org-steps isnew" data-feature="F675">${NT}
<div class="lp-shd"><div class="lp-shd-t"><div class="lp-shd-row"><h1>Applying approved move plan</h1>${pill(['inf', 'Step 2 of 4 · Updating imports'])}</div><p>Running inside <code>${L.path}</code> on branch <code>main</code> from base commit <code>9a3c12e</code>.</p></div></div>
<ol class="org-step-list">
<li class="org-step done"><div class="org-step-top">${ic('check', 14)}1. Move files</div><p>4 files moved via <code>git mv</code> · 0.3 s</p></li>
<li class="org-step run"><div class="org-step-top">${ic('spark', 14)}2. Update imports</div><p>Rewriting 15 import specifiers across 9 files…</p></li>
<li class="org-step"><div class="org-step-top">${ic('req', 14)}3. Run tests &amp; build</div><p>Queued: <code>npm test &amp;&amp; npm run build</code></p></li>
<li class="org-step"><div class="org-step-top">${ic('lock', 14)}4. Local commit</div><p>Commits locally on <code>main</code>; never pushes</p></li>
</ol>
</div>
<div class="org-log isnew" data-feature="F675">${NT}
<div class="org-plan-hd"><b>Live execution log</b><span>step 2 of 4 · 1.4 s elapsed</span></div>
<pre>[10:14:01] Verified clean git tree at 9a3c12e (main)
[10:14:01] git mv src/Table.tsx src/features/schedule/ScheduleTable.tsx
[10:14:01] git mv src/table-utils.ts src/features/schedule/model.ts
[10:14:02] git mv src/helper.ts src/core/format.ts
[10:14:02] git mv tests/app.test.ts src/features/schedule/schedule.test.ts
[10:14:02] AST import rewrite: 11 of 15 specifiers updated…</pre>
</div>
<div class="org-safe">
<p><b>Safe cancel &amp; automatic rollback:</b> Cancelling now — or any failed test in step 3 — resets the folder cleanly back to <code>9a3c12e</code> so nothing is left half-moved.</p>
${btn('Cancel & rollback', { sm: true, cls: 'plain', icon: 'undo', does: 'Stops execution and restores the linked folder cleanly to base commit 9a3c12e', f: 'F675' })}
</div>`;

  const vApplying = shell({
    gitLine: 'main · applying · 9a3c12e',
    tabPill: ['inf', 'Applying · 2 / 4'],
    workInner: applyWork,
    insp: {
      badge: ['inf', 'Running'],
      sub: 'Step 2 of 4 · Update imports',
      stats: [
        ['Base commit', '9a3c12e'],
        ['Files moved', '4 / 4'],
        ['Imports updated', '11 / 15'],
        ['Push behaviour', 'Never automatic'],
      ],
    },
  })
    + note('<b>Four gated steps.</b> Moves use <code>git mv</code> to keep history; imports rewrite via AST; tests and build must pass before any local commit is written.', 'left:280px;top:780px;width:400px')
    + note('<b>Always reversible.</b> Cancel &amp; rollback runs <code>git reset --hard 9a3c12e</code> and removes empty target folders.', 'left:710px;top:780px;width:340px');

  // ---------- State 3: done (metrics + green test proof + local commit SHA + explicit Push confirm CTA) ----------
  const doneWork = `<div class="sp-banner ok isnew" role="status" data-feature="F676">${NT}<span class="ib">${ic('check', 16)}</span><p><b>Organise complete and verified locally.</b> Local commit <code>c4e81f2</code> is ready on <code>main</code>. Nothing has been pushed to <code>origin/main</code>.</p></div>
<div class="org-metrics isnew" data-feature="F676">${NT}
<div class="org-metric"><span>Structure score</span><b>62 → 94</b><em>+32 · enterprise-clean</em></div>
<div class="org-metric"><span>Files moved</span><b>4 moves</b><em>15 imports rewritten · 0 broken</em></div>
<div class="org-metric"><span>Test &amp; build proof</span><b>42 / 42 pass</b><em>vitest 3.1 s · build clean</em></div>
<div class="org-metric"><span>Local commit</span><b>c4e81f2</b><em>main · 1 ahead of origin/main</em></div>
</div>
<div class="org-proof isnew" data-feature="F676">${NT}
<div class="lp-sh"><b>Verification proof</b><span>all checks passed before commit</span></div>
<ul class="org-proof-list">
<li><span class="dot ok"></span>Import graph resolved cleanly across 9 files<em>0 unresolved</em></li>
<li><span class="dot ok"></span><code>npm test</code> — 42 passed, 0 failed<em>3.1 s</em></li>
<li><span class="dot ok"></span><code>npm run build</code> — production bundle clean<em>2.4 s</em></li>
<li><span class="dot ok"></span>Local commit <code>c4e81f2</code> — refactor: organise modules per mattpo-mode<em>not pushed</em></li>
</ul>
</div>
<div class="org-pushbar isnew" data-feature="F677">${NT}
<p><b>Push stays gated:</b> review the diff locally, or open the S59 Push confirm dialog when you are ready to send <code>c4e81f2</code> to <code>origin/main</code>.</p>
<div class="org-pushbar-acts">${btn('View commit diff', { sm: true, icon: 'diff', does: 'Opens the read-only git diff for local commit c4e81f2', f: 'F676' })}${btn('Revert commit', { sm: true, cls: 'plain', icon: 'undo', does: 'Reverts local commit c4e81f2 cleanly on main', f: 'F676' })}${btn('Push to origin (confirm)…', { sm: true, cls: 'ink', icon: 'share', does: 'Opens the S59 push confirm dialog; nothing leaves this computer until you press Push there', f: 'F677' })}</div>
</div>`;

  const vDone = shell({
    gitLine: 'main · clean · 1 ahead',
    tabPill: ['ok', 'Applied · c4e81f2'],
    workInner: doneWork,
    insp: {
      badge: ['ok', 'Score 94 / 100'],
      sub: 'Verified locally · 1 ahead',
      stats: [
        ['Local commit', 'c4e81f2'],
        ['Tests', '42 / 42 pass'],
        ['Build', 'Clean'],
        ['Remote origin', 'Not pushed'],
      ],
    },
  })
    + note('<b>Green proof before commit.</b> A local commit is created only after tests and build pass. Before/after metrics confirm the improvement.', 'left:280px;top:780px;width:390px')
    + note('<b>Explicit push confirm (binding rule).</b> Push to origin opens the S59 push dialog showing commit <code>c4e81f2</code>; never auto-pushed.', 'left:700px;top:780px;width:360px');

  // ---------- State 4: blocked / failed (tests failed -> automatic rollback to clean git state) ----------
  const blockedWork = `<div class="sp-banner bad isnew" role="alert" data-feature="F678">${NT}<span class="ib">${ic('alert', 16)}</span><p><b>Tests failed after moving files — rolled back automatically.</b> Your linked folder is back at clean commit <code>9a3c12e</code>; no commit was created and nothing was left broken.</p></div>
<div class="org-steps">
<ol class="org-step-list">
<li class="org-step done"><div class="org-step-top">${ic('check', 14)}1. Move files</div><p>4 files moved</p></li>
<li class="org-step done"><div class="org-step-top">${ic('check', 14)}2. Update imports</div><p>15 static imports updated</p></li>
<li class="org-step fail"><div class="org-step-top">${ic('alert', 14)}3. Run tests &amp; build</div><p>1 test failed · aborted</p></li>
<li class="org-step done"><div class="org-step-top">${ic('undo', 14)}Rollback complete</div><p>Clean tree restored at <code>9a3c12e</code></p></li>
</ol>
</div>
<div class="org-log isnew" data-feature="F678">${NT}
<div class="org-plan-hd"><b>Failing check output</b><span>npm test · exit code 1 · rolled back in 0.4 s</span></div>
<pre class="fail">FAIL src/features/schedule/schedule.test.ts
  Error: Cannot find module '../table-utils' (dynamic string import at line 28)
    at loadLegacyHelper (src/features/schedule/model.ts:28:14)
Tests: 1 failed, 41 passed (42 total)
[rollback] git reset --hard 9a3c12e &amp;&amp; git clean -fd — working tree clean.</pre>
</div>
<div class="org-safe">
<p><b>Why it stopped:</b> <code>src/table-utils.ts</code> is loaded via a dynamic string path that static import rewrite did not touch. Exclude that move or update the loader first.</p>
<div class="org-pushbar-acts">${btn('Back to move plan', { sm: true, cls: 'plain', does: 'Returns to the editable move plan with all selections preserved', f: 'F678' })}${btn('Exclude failing move & re-plan', { sm: true, cls: 'ink', icon: 'spark', does: 'Unchecks src/table-utils.ts and returns to the move plan for approval', f: 'F678' })}</div>
</div>`;

  const vBlocked = shell({
    gitLine: 'main · clean · 0 ahead',
    tabPill: ['bad', 'Rolled back'],
    workInner: blockedWork,
    insp: {
      badge: ['bad', 'Rolled back'],
      sub: 'Step 3 failed · tree clean',
      stats: [
        ['Restored commit', '9a3c12e'],
        ['Working tree', 'Clean'],
        ['Failed check', 'npm test (1 fail)'],
        ['Local commit', 'None created'],
      ],
    },
  })
    + note('<b>Zero broken repos.</b> Any failing test or build triggers an immediate rollback to base commit <code>9a3c12e</code> before returning control.', 'left:280px;top:780px;width:390px')
    + note('<b>Actionable recovery.</b> Shows the exact failing test line and lets you exclude the risky move and re-approve.', 'left:700px;top:780px;width:350px');

  // ---------- State 5: clean (already enterprise-clean empty state) ----------
  const cleanWork = `<div class="org-clean isnew" data-feature="F679">${NT}
<div class="org-clean-hd">
<div class="org-score ok"><b>96</b><span>/ 100</span></div>
<div>
<div class="org-audit-row"><h1>Codebase structure is enterprise-clean</h1>${pill(['ok', 'No moves needed'])}${pill(['mute', '/mattpo-mode'])}</div>
<p>Meranti site already follows deep-module boundaries, co-located tests, and clean feature directories. No file moves or import rewrites are recommended.</p>
</div>
</div>
<div class="org-clean-grid">
<div class="org-clean-tile"><span>Module depth</span><b>Deep modules</b><em>0 shallow pass-through wrappers</em></div>
<div class="org-clean-tile"><span>Boundaries</span><b>Clean imports</b><em>0 cross-feature cycle leaks</em></div>
<div class="org-clean-tile"><span>Verification</span><b>Co-located tests</b><em>100% of feature modules covered</em></div>
</div>
<div class="org-pushbar-acts">${btn('Re-check structure', { sm: true, cls: 'ink', icon: 'history', does: 'Re-runs the read-only /mattpo-mode structure audit on the linked folder', f: 'F679' })}${btn('Open Files explorer', { sm: true, icon: 'layers', does: 'Switches to the S59 Clausarium-style subfolder Explorer tab', f: 'F628' })}</div>
</div>`;

  const vClean = shell({
    gitLine: 'main · clean · 0 ahead',
    tabPill: ['ok', 'Clean · 96 / 100'],
    workInner: cleanWork,
    insp: {
      badge: ['ok', 'Score 96 / 100'],
      sub: 'Checked just now · 0 issues',
      stats: [
        ['Proposed moves', '0'],
        ['Shallow wrappers', '0'],
        ['Working tree', 'Clean'],
        ['Last audit', 'Just now'],
      ],
    },
  })
    + note('<b>Honest empty state.</b> When a linked repo already meets the enterprise standard, no filler moves are invented.', 'left:280px;top:780px;width:380px')
    + note('<b>Re-check anytime.</b> Read-only re-scan takes a few seconds and never alters the folder.', 'left:690px;top:780px;width:330px');

  return [{
    file: 'S64-codebase-organiser',
    code: 'S64',
    tier: 'LINKED',
    name: 'Codebase organiser: audit, move plan, apply and rollback',
    ext: 'New, added for Item 75 (13 Dec 2026): AI codebase organiser inside the S59 linked-project workspace. Always proposes a read-only before/after move plan first; applies only after explicit approval, updates imports, runs tests/build, commits locally, and gates push behind confirm.',
    lives: 'Inside the shared stage layout (Item 91) of a linked folder (/l/:link?tab=organise), beside the stage tab and Files.',
    reuses: [['S59', 'S59-linked-project'], ['S35', 'S35-project-shell']],
    views: [
      { id: 'plan', label: 'Move plan', html: vPlan, entry: 'Linked project (S59) › Organise tab.', data: 'POST /api/links/{id}/organise/scan (read-only audit + move plan).' },
      { id: 'applying', label: 'Applying', html: vApplying, entry: 'Move plan › Approve & apply plan.', data: 'POST /api/links/{id}/organise/apply (streamed 4-step pipeline).' },
      { id: 'done', label: 'Applied', html: vDone, entry: 'Applying › all 4 steps pass.', data: 'Local commit SHA + test/build proof; Push opens S59 Push confirm.' },
      { id: 'blocked', label: 'Rolled back', html: vBlocked, entry: 'Applying › step 3 (tests/build) fails.', data: 'Automatic git reset --hard to base commit + failing check log.' },
      { id: 'clean', label: 'Already clean', html: vClean, entry: 'Linked project (S59) › Organise tab (clean repo).', data: 'POST /api/links/{id}/organise/scan (0 moves, score >= 90).' },
    ].map((v) =>
      S64_CAPTURED[v.id]
        ? {
            ...v,
            html:
              APP_CSS +
              S64_CAPTURED[v.id].replace(/(data-feature="F671"[^>]*>)/, '$1' + NT) +
              note('<b>Inside the shared layout.</b> Organise is a tab of the linked folder\'s stage screen (Item 91), beside the stage tab and Files.', 'left:300px;top:930px;width:420px') +
              note('<b>Read-only first.</b> Nothing moves until you approve the plan; push always asks separately.', 'left:760px;top:930px;width:380px'),
          }
        : v,
    ),
    side: {
      must: [
        'Strictly read-only until explicit user approval: scanning, inspecting before/after trees, and toggling move rows never touch disk.',
        'Shows the /mattpo-mode structure audit score, key structural issues, side-by-side Before/After tree, and selectable move plan with source -> target, reason, import-impact count, and risk tag.',
        'Requires a clean git working tree before Apply; runs 4 gated steps (1. git mv files, 2. AST import rewrite, 3. tests & build, 4. local commit).',
        'Automatic rollback to base commit if tests or build fail or if cancelled, showing the exact failing log so the folder is never left broken.',
        'Never auto-pushes: Done state shows local commit SHA and proof with an explicit Push to origin (confirm) button wired to S59 push confirm.',
      ],
      motion: [
        ['Tab switch', 'Switches between Overview, Files and Organise in place without animation.'],
        ['Live log', 'Appends lines smoothly during apply; Reduce Motion shows updates immediately.'],
        ['Rollback banner', 'Appears immediately on step 3 failure once tree is restored.'],
      ],
      stories: [
        ['F671', 'built', 'Read-only /mattpo-mode structure audit summary: score, key structural issues and Re-scan.', 'Item 75'],
        ['F672', 'built', 'Side-by-side Before / After folder tree preview.', 'Item 75'],
        ['F673', 'built', 'Selectable move plan table: source -> target, reason, import-impact badge, risk tag.', 'Item 75'],
        ['F674', 'built', 'Explicit approval gate: Approve & apply plan CTA with read-only notice and clean-tree check.', 'Item 75'],
        ['F675', 'built', 'Live 4-step execution progress (Move, Update imports, Tests & build, Local commit) with log and Cancel & rollback.', 'Item 75'],
        ['F676', 'built', 'Applied result: before/after metrics, green test/build proof, local commit SHA, diff and revert.', 'Item 75'],
        ['F677', 'built', 'Explicit Push to origin (confirm) gate wired to S59 push confirm; never auto-pushed.', 'Item 75'],
        ['F678', 'built', 'Blocked/failed state: automatic git rollback to base commit, failing check log, and exclude & re-plan.', 'Item 75'],
        ['F679', 'built', 'Already enterprise-clean empty state with high score, boundary summary, and Re-check structure.', 'Item 75'],
      ],
      where: '<span><b>Route:</b> <code>/l/:link?tab=organise</code> (inside S59).</span><span><b>API (planned):</b> <code>POST /api/links/{id}/organise/scan</code>, <code>POST /api/links/{id}/organise/apply</code> (Rust).</span><span><b>Registry:</b> S64 in <code>apps/web/src/workspace/screens.ts</code> (<code>open: null</code> until approved &amp; built).</span>',
    },
  }];
}
