// Single-source @spec-to-canvas + @tastestack-mode board definitions for Spekin Cross-Session Living Vision Sync (S90-S93, F822-F841).
// 20 buildable vertical-slice tickets across 4 screens, 20 states (4 live Before + 16 After), real Spekin chrome slices, 100% Spekin CSS tokens.
import {
  SAMPLE_PROJECT,
  CERTAINTY_BEFORE,
  CERTAINTY_AFTER,
  VISION_GOAL,
  VISION_TIMELINE,
  CONNECTORS,
  SESSIONS,
  PROPOSALS,
  CONTRADICTIONS,
  WORKTREES,
  TRANSCRIPT_TURNS,
  REDACTION_AUDIT,
  RLVR_STATS,
} from './sample/meranti-vision-sync.mjs';

export const esc = (s) =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const SVG_PATHS = {
  pulse: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
  git: '<circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M6 21V9a9 9 0 0 0 9 9"/>',
  sync: '<path d="M21 2v6h-6"/><path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M3 22v-6h6"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  alert: '<path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><path d="M12 9v4M12 17h.01"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>',
  layers: '<path d="M12 2 2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5M2 12l10 5 10-5"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  doc: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M16 13H8M16 17H8"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  fork: '<circle cx="12" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><circle cx="18" cy="6" r="3"/><path d="M18 9v1a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V9M12 12v3"/>',
  undo: '<path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"/>',
  panel: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18"/>',
  chevR: '<path d="M9 6l6 6-6 6"/>',
  terminal: '<polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>',
};

export const ic = (name, size = 14) =>
  `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${SVG_PATHS[name] || SVG_PATHS.pulse}</svg>`;

const newBadge = (f, label) => `<span class="newtag">NEW · ${f} · ${esc(label)}</span>`;
const partBadge = (f, label) => `<span class="parttag">PARTIAL · ${f} · ${esc(label)}</span>`;
const noteBox = (trigger, rest) => `<div class="note"><b>${esc(trigger)}</b> ${esc(rest)}</div>`;
const partNote = (exists, missing) =>
  `<div class="note pn"><b>Exists:</b> ${esc(exists)} <b>Missing:</b> ${esc(missing)}</div>`;

const actBtn = (label, { f, does, cls = 'ghost', sm = true, icon = '', pressed = null, ariaLabel = '' } = {}) =>
  `<button type="button" class="sp-btn ${cls}${sm ? ' sm' : ''}"${ariaLabel ? ` aria-label="${esc(ariaLabel)}" title="${esc(ariaLabel)}"` : ''}${pressed !== null ? ` aria-pressed="${pressed}"` : ''} data-does="${esc(does)}" data-feature="${f}">${icon ? ic(icon, 13) : ''}${esc(label)}</button>`;

function realChromeWindow(imgSrc, mainHtml, { notesHtml = '', fullWidthBody = false } = {}) {
  const dockedNotes = !notesHtml
    ? ''
    : `<div class="vs-notes-bar">${notesHtml}</div>`;
  return `<div class="ux-win">
  <img class="ux-chrome-top" ${imgSrc('chrome-top')} alt="Real Spekin top bar and 8-stage bar chrome" width="1440" height="106">
  <div class="ux-chrome-body">
    ${fullWidthBody ? '' : `<img class="ux-chrome-chat" ${imgSrc('chrome-chat')} alt="Real Spekin stage chat chrome" width="344" height="794">`}
    <section class="ux-main${fullWidthBody ? ' ux-main-full' : ''}" aria-label="Living Vision Sync work area">${mainHtml}${dockedNotes}</section>
  </div>
</div>`;
}

function beforeWindow(imgSrc, key, caption, defects) {
  return `<div class="ux-win ux-before-win">
  <img class="ux-before-img" ${imgSrc(key)} alt="${esc(caption)}" width="1440" height="900">
  <div class="ux-before-strip">
    <span class="pill warn">TODAY · LIVE CAPTURE</span>
    <b>${esc(caption)}</b>
    <span>${esc(defects)}</span>
  </div>
</div>`;
}

function certaintyStrip({ mode = 'after', f = 'F822', markPart = false } = {}) {
  const c = mode === 'before' ? CERTAINTY_BEFORE : CERTAINTY_AFTER;
  return `<div class="vs-cert-bar${markPart ? ' part' : ''}"${markPart ? ` data-feature="${f}"` : ''}>${markPart ? partBadge(f, 'VISION CERTAINTY METER') : ''}
    <div class="vs-cert-score">
      <span class="lbl">VISION CERTAINTY (GV-SYNC-01)</span>
      <div class="vs-score-row">
        <b>${c.total}%</b>
        <span class="pill ${c.total >= 85 ? 'ok' : 'warn'}">${esc(c.band)}${c.delta ? ' · ' + esc(c.delta) : ''}</span>
        <span class="ux-dim-mono">Baseline 54% → 98% across 6 synced sessions</span>
      </div>
    </div>
    <div class="vs-pillars">
      <div class="vs-pil"><span>Decisions</span><b>${c.decisionPts}/${c.decisionMax}</b><small>${c.confirmedDecisions}/${c.totalDecisions} confirmed</small></div>
      <div class="vs-pil"><span>Requirements</span><b>${c.requirementPts}/${c.requirementMax}</b><small>${c.groundedRequirements}/${c.totalRequirements} grounded</small></div>
      <div class="vs-pil"><span>UI Boards</span><b>${c.canvasPts}/${c.canvasMax}</b><small>${c.syncedBoards}/${c.totalBoards} synced</small></div>
      <div class="vs-pil"><span>Hygiene</span><b>${c.hygienePts}/${c.hygieneMax}</b><small>${c.openContradictions} conflicts · ${c.pendingProposals} parked</small></div>
    </div>
  </div>`;
}

export function buildAllBoards(imgSrc) {
  // =========================================================================
  // BOARD S90 · LIVING VISION HUB, CERTAINTY & T1->T2 RECONCILIATION (F822–F826)
  // =========================================================================
  const s90TopBar = (activeSub = 'ledger') => `<div class="ux-tabs-row">
    <span class="ux-tab">PRD Interview <b>r2</b></span>
    <span class="ux-tab active">Living Vision &amp; Sync <b>98%</b></span>
    <span class="ux-tab">Decisions <b>12</b></span>
    <span class="ux-tab">Ticket Breakdown <b>10</b></span>
    <span class="ux-tab">Files <b>4</b></span>
  </div>
  <div class="ux-studio-bar">
    <div class="ux-filter-pills">
      ${actBtn('Vision & Pillars', { f: 'F822', does: 'Opens Living Vision summary and 4-pillar certainty breakdown', cls: activeSub === 'ledger' ? 'ink' : 'ghost', pressed: activeSub === 'ledger', icon: 'pulse' })}
      ${actBtn('T1 Proposals (2)', { f: 'F823', does: 'Filters to pending T1 Vision, PRD, and Spec delta proposals awaiting human T2 accept', cls: activeSub === 'proposal' ? 'ink' : 'ghost', pressed: activeSub === 'proposal', icon: 'layers' })}
      ${actBtn('Contradictions (1 · CNF-01)', { f: 'F824', does: 'Opens side-by-side cross-session contradiction resolver', cls: activeSub === 'contradiction' ? 'ink' : 'ghost', pressed: activeSub === 'contradiction', icon: 'alert' })}
      ${actBtn('Provenance & Timeline', { f: 'F826', does: 'Opens monotonic Vision evolution timeline r1 (54%) -> r3 (98%)', cls: activeSub === 'provenance' ? 'ink' : 'ghost', pressed: activeSub === 'provenance', icon: 'clock' })}
    </div>
    <span class="ux-fill"></span>
    ${actBtn('Undo last T2 (r2)', { f: 'F823', does: 'Reverts most recent T2 proposal acceptance using hash-chained undo_token', icon: 'undo' })}
    ${actBtn('Scan 6 sources now', { f: 'F822', does: 'Runs idempotent backfill + worktree sync across Claude, Orca, Antigravity, Gemini, Aside, and /spekin-mode', cls: 'ink', icon: 'sync' })}
  </div>`;

  const s90Ledger = realChromeWindow(
    imgSrc,
    `${s90TopBar('ledger')}
    <div class="vs-body">
      ${certaintyStrip({ mode: 'after', f: 'F822', markPart: true })}
      <div class="vs-goal-card part" data-feature="F825">${partBadge('F825', 'PROVENANCE-LINKED GOAL')}
        <div class="ux-pop-hd">
          <b>North-Star Product Vision · <code>PRD §1 · Accepted r2</code></b>
          <span class="pill ok">Grounded by 6 sessions · 14 EV spans</span>
        </div>
        <p class="vs-goal-p">${esc(VISION_GOAL.after)}</p>
        <div class="vs-ev-chips">
          ${SESSIONS.slice(0, 4).map((s) => actBtn(`${s.id} · ${s.source} (${s.extracted.join(', ')})`, { f: 'F825', does: `Opens provenance drawer at ${s.evidenceId} in ${s.id}`, icon: 'link' })).join('')}
        </div>
      </div>
      <div class="vs-tl-card new" data-feature="F826">${newBadge('F826', 'MONOTONIC VISION TIMELINE')}
        <span class="lbl">VISION CONVERGENCE HISTORY (54% → 76% → 98%)</span>
        <div class="vs-tl-grid">
          ${VISION_TIMELINE.map((n, i) => `<div class="vs-tl-step${i === 2 ? ' cur' : ''}">
            <div class="ux-pop-hd"><b>${esc(n.rev)}</b><span class="pill ${i === 2 ? 'ok' : 'mute'}">${esc(n.certainty)}</span></div>
            <code>${esc(n.pillars)}</code>
            <small>${esc(n.source)} — ${esc(n.delta)}</small>
          </div>`).join('')}
        </div>
      </div>
    </div>`,
    {
      notesHtml:
        partNote('01 Planning only stored static 12-question interview answers (S63) with 0 cross-session updates.', 'Computes deterministic integer Vision Certainty (54% -> 98%, GV-SYNC-01) across Decisions, Requirements, UI Boards, and Hygiene.') +
        partNote('PRD §1 had no link to sessions.', 'Click any SES-## provenance chip to open the scrubbed transcript turn or worktree diff.'),
    },
  );

  const s90Proposals = realChromeWindow(
    imgSrc,
    `${s90TopBar('proposal')}
    <div class="vs-body">
      <div class="vs-prop-list new" data-feature="F823">${newBadge('F823', 'PROPOSE-ONLY T1 -> T2 QUEUE')}
        ${PROPOSALS.map((p) => `<article class="vs-prop-card ${p.status === 'forked_what_if' ? 'forked' : ''}">
          <div class="ux-pop-hd">
            <b>${esc(p.id)} · ${esc(p.targetId)} (${esc(p.baseRev)})</b>
            <span class="pill acc">${esc(p.source)} · ${esc(p.evidenceId)}</span>
            <span class="pill ${p.status === 'forked_what_if' ? 'mute' : 'warn'}">${p.status === 'forked_what_if' ? 'Parked What-If' : 'Pending T1 Review'}</span>
          </div>
          <div class="stt">${esc(p.summary)}</div>
          <div class="ux-inline-diff">
            <div class="del">${esc(p.beforeLine)}</div>
            <div class="add">${esc(p.afterLine)}</div>
          </div>
          <div class="ux-pop-ft">
            <span class="ux-dim-mono">${esc(p.impact)}</span>
            <span class="ux-fill"></span>
            ${actBtn('Inspect EV quote', { f: 'F825', does: `Opens scrubbed verbatim session quote ${p.evidenceId}`, icon: 'eye' })}
            ${actBtn('Fork as What-If', { f: 'F823', does: `Parks ${p.id} in non-mutating What-If branch without altering accepted PRD/Spec`, icon: 'fork' })}
            ${actBtn('Reject', { f: 'F823', does: `Marks ${p.id} rejected in hash-chained audit ledger` })}
            ${actBtn('Accept into canonical spec (T2)', { f: 'F823', does: `Commits ${p.id} as next revision, updates contracts/tickets, and issues 1-step undo_token`, cls: 'ink', icon: 'check' })}
          </div>
        </article>`).join('')}
      </div>
    </div>`,
    {
      notesHtml:
        noteBox('Strict T1 -> T2 Propose-Only Law', 'No background session or MCP call ever mutates accepted PRD/Spec text directly; only human Accept (T2) bumps the revision.') +
        noteBox('Fork as What-If', 'parks speculative brainstorming ideas (like multi-yard federation) safely without losing them or polluting v1 scope.'),
    },
  );

  const s90Contradiction = realChromeWindow(
    imgSrc,
    `${s90TopBar('contradiction')}
    <div class="vs-body">
      ${certaintyStrip({ mode: 'before', f: 'F822' })}
      <div class="vs-cnf-card new" data-feature="F824">${newBadge('F824', 'CONTRADICTION RESOLVER')}
        <div class="ux-pop-hd">
          <b>${esc(CONTRADICTIONS[0].id)} · ${esc(CONTRADICTIONS[0].targetId)}</b>
          <span class="pill bad">Blocks +5 Hygiene pts · Silent drift prevented</span>
        </div>
        <p class="ux-dim-p">${esc(CONTRADICTIONS[0].impact)}</p>
        <div class="ux-conflict-cols">
          <div class="ux-conf-side">
            <span class="pill ok">ACCEPTED TRUTH · ${esc(CONTRADICTIONS[0].acceptedSource)}</span>
            <b>15-Minute Deterministic Hold Expiry</b>
            <p class="tx-dim-sample">${esc(CONTRADICTIONS[0].acceptedClaim)}</p>
            ${actBtn('Keep accepted 15m rule (D-004)', { f: 'F824', does: 'Resolves CNF-01 in favor of accepted D-004 (15m hold), logs rationale, and awards +5 Hygiene pts', cls: 'ink', icon: 'check' })}
          </div>
          <div class="ux-conf-side">
            <span class="pill warn">INCOMING SESSION · ${esc(CONTRADICTIONS[0].conflictSource)}</span>
            <b>30-Minute Shift-Handover Hold Proposal</b>
            <p class="tx-dim-sample">${esc(CONTRADICTIONS[0].conflictClaim)}</p>
            ${actBtn('Supersede D-004 with 30m (bumps PRD r2)', { f: 'F824', does: 'Adopts 30m rule as D-004 r2, marks contract C-04 stale for re-verification, and resolves CNF-01', icon: 'sync' })}
          </div>
        </div>
      </div>
    </div>`,
    {
      notesHtml:
        noteBox('Contradiction Detector (CNF-01)', 'catches when an Antigravity or Claude session assumes a 30-min timeout that conflicts with accepted D-004 (15 min).') +
        noteBox('Resolving CNF-01', 'immediately recalculates Hygiene (+5 pts) and marks affected 05 Backend checks stale if the rule changed.'),
    },
  );

  const s90Provenance = realChromeWindow(
    imgSrc,
    `${s90TopBar('provenance')}
    <div class="vs-body vs-two-col">
      <div class="vs-goal-card">
        <b>Accepted Spec Requirements · Session Grounding Matrix (10 / 10)</b>
        <div class="ux-mini-tbl">
          <div class="ux-mini-tr head"><span>Req / Decision</span><span>Rule Summary</span><span>Grounded By</span><span>Ticket</span></div>
          <div class="ux-mini-tr"><span><code>R-06 · D-009</code></span><span>06:15 UTC tidal &amp; 0.4 deg trim</span><span><code>SES-01</code> Claude</span><span><code>T-06</code></span></div>
          <div class="ux-mini-tr"><span><code>R-07 · D-010</code></span><span>Offline barge trim check</span><span><code>SES-03</code> Antigravity</span><span><code>T-07</code></span></div>
          <div class="ux-mini-tr"><span><code>R-08 · D-011</code></span><span>+5.0% steel variance gate</span><span><code>SES-04</code> Gemini MCP</span><span><code>T-08</code></span></div>
          <div class="ux-mini-tr"><span><code>R-09 · D-012</code></span><span>390px Quick-Compare sheet</span><span><code>SES-05</code> Aside</span><span><code>T-09</code></span></div>
        </div>
      </div>
      <aside class="vs-prov-drawer part" data-feature="F825">${partBadge('F825', 'VERBATIM EV QUOTE DRAWER')}
        <div class="ux-pop-hd"><b>Provenance · <code>EV-5e19b044c8f2</code></b><span class="pill ok">SHA Verified</span></div>
        <div class="ux-dim-mono">Source: SES-04 (Gemini MCP + ~/handoffs/meranti-vision-2026-12-19.md) · Turn #8</div>
        <div class="vs-quote-box">“If a steel package forecast exceeds +5.0% over baseline ($14.2M -&gt; $15.0M on P-01), berth release should pause for commercial sign-off.”</div>
        <div class="ux-pop-ft">
          ${actBtn('Open full session SES-04', { f: 'F825', does: 'Jumps to S91 transcript reader focused on SES-04 Turn #8', cls: 'ink', icon: 'eye' })}
          ${actBtn('Open Ticket T-08', { f: 'F825', does: 'Opens T-08 in 01 Planning Ticket Breakdown view' })}
        </div>
      </aside>
    </div>`,
    {
      notesHtml:
        partNote('Requirements in SpecPart.tsx had zero link back to the brainstorming session or review finding that created them.', 'Every D-###, R-##, and T-## links 1-to-1 to content-addressed EV-12hex quotes across all 6 tools.') +
        noteBox('Audit-grade traceability', 'lets anyone click from a 05 Backend check straight back to the exact turn where the rule was decided.'),
    },
  );

  // =========================================================================
  // BOARD S91 · MULTI-AGENT CONNECTORS, BACKFILL & SCRUBBED TRANSCRIPTS (F827–F831)
  // =========================================================================
  const s91Bar = (tab = 'sources') => `<div class="ux-studio-bar">
    <b>Cross-Session Connectors &amp; Transcript Ledger · ${esc(SAMPLE_PROJECT.name)}</b>
    <span class="pill ok">6 / 6 connectors live · Read-only O_RDONLY</span>
    <span class="ux-fill"></span>
    <div class="ux-filter-pills">
      ${actBtn('6 Connectors', { f: 'F827', does: 'Shows live connector matrix for Claude, Orca, Antigravity, Gemini, Aside, and /spekin-mode', cls: tab === 'sources' ? 'ink' : 'ghost', pressed: tab === 'sources' })}
      ${actBtn('Historical Backfill', { f: 'F828', does: 'Opens idempotent historical session backfill scanner and dedupe report', cls: tab === 'backfill' ? 'ink' : 'ghost', pressed: tab === 'backfill' })}
      ${actBtn('Transcript Reader', { f: 'F829', does: 'Opens unified multi-agent session reader with inline extraction highlights', cls: tab === 'transcript' ? 'ink' : 'ghost', pressed: tab === 'transcript' })}
      ${actBtn('Privacy Gate', { f: 'F831', does: 'Opens GV-SYNC-02 path normalization and secret redaction audit', cls: tab === 'privacy' ? 'ink' : 'ghost', pressed: tab === 'privacy' })}
    </div>
  </div>`;

  const s91Sources = realChromeWindow(
    imgSrc,
    `${s91Bar('sources')}
    <div class="vs-body">
      <div class="vs-conn-grid part" data-feature="F827">${partBadge('F827', '6-SOURCE CONNECTOR MATRIX')}
        ${CONNECTORS.map((c) => `<div class="vs-conn-card">
          <div class="ux-pop-hd"><b>${esc(c.label)}</b><span class="pill ok">LIVE · ${c.sessions} sess</span></div>
          <code class="vs-path">${esc(c.pathPattern)}</code>
          <div class="ux-dim-mono">${esc(c.mode)} · <b>${c.spans} EV spans</b> · ${esc(c.cursor)}</div>
          <div class="ux-pop-ft">
            ${actBtn('Rescan cursor', { f: 'F828', does: `Advances monotonic byte/mtime cursor for ${c.label} with 0 duplicates`, icon: 'sync' })}
            ${actBtn('Browse sessions', { f: 'F829', does: `Filters transcript list to ${c.label} sessions`, icon: 'eye' })}
          </div>
        </div>`).join('')}
      </div>
      <div class="vs-wt-box part" data-feature="F830">${partBadge('F830', 'GIT WORKTREE AUTO-DISCOVERY')}
        <div class="ux-pop-hd"><b>ProjectAnchors · Linked Git Worktrees (<code>git worktree list --porcelain</code>)</b><span class="pill mute">${esc(SAMPLE_PROJECT.canonicalRoot)}</span></div>
        <div class="ux-mini-tbl">
          <div class="ux-mini-tr head"><span>Worktree</span><span>Branch &amp; Sync</span><span>Screens</span><span>Feature Range</span></div>
          ${WORKTREES.map((w) => `<div class="ux-mini-tr"><span><b>${esc(w.name)}</b></span><span><code>${esc(w.branch)}</code> · ${esc(w.sync)}</span><span><code>${esc(w.screens)}</code></span><span class="tone-${w.state}">${esc(w.fRange)}</span></div>`).join('')}
        </div>
      </div>
    </div>`,
    {
      notesHtml:
        partNote('linked.rs hardcoded AGENT_DIRS=[".claude",".crafts-src",".worktrees"] and scanned only 1 root folder.', 'ProjectAnchors auto-discovers all sibling Orca/Claude git worktrees and tails 6 session sources in read-only mode.') +
        partNote('Single-folder link missed sibling branches.', 'git worktree list auto-attaches Meranti Yard worktrees with zero cross-app leakage.'),
    },
  );

  const s91Backfill = realChromeWindow(
    imgSrc,
    `${s91Bar('backfill')}
    <div class="vs-body">
      <div class="vs-backfill-card new" data-feature="F828">${newBadge('F828', 'IDEMPOTENT HISTORICAL BACKFILL')}
        <div class="ux-pop-hd">
          <b>Historical Backfill Complete · 45 Past Sessions Indexed (1,284 Turns → 133 Verbatim EV Spans)</b>
          <span class="pill ok">0 duplicates on re-run (SHA-256 EV-12hex)</span>
        </div>
        <div class="ux-mini-tbl">
          <div class="ux-mini-tr head"><span>Session</span><span>Agent &amp; Branch</span><span>Title &amp; When</span><span>Extracted</span></div>
          ${SESSIONS.map((s) => `<div class="ux-mini-tr">
            <span><b><code>${esc(s.id)}</code></b> (${s.turns}t)</span>
            <span>${esc(s.source)} · <code>${esc(s.branch)}</code></span>
            <span>${esc(s.title)} · <small>${esc(s.when)}</small></span>
            <span><b>${esc(s.extracted.join(', '))}</b></span>
          </div>`).join('')}
        </div>
        <div class="ux-pop-ft">
          <span class="ux-dim-mono">Re-scanning identical files takes 38 ms via byte-offset cursors and emits 0 duplicate T1 proposals.</span>
          <span class="ux-fill"></span>
          ${actBtn('Run Historical Backfill (All 6 Sources)', { f: 'F828', does: 'Executes POST /api/projects/{id}/sessions/scan across historical transcripts and handoffs', cls: 'ink', icon: 'sync' })}
        </div>
      </div>
    </div>`,
    {
      notesHtml:
        noteBox('Already-happened sessions recovered', 'backfills months of Claude .jsonl, Orca threads, Antigravity brain files, Aside reports, and ~/handoffs in one click.') +
        noteBox('Content-addressed EV-12hex IDs', 'guarantee that re-running backfill never creates duplicate proposals or resets reviewed decisions.'),
    },
  );

  const s91Transcript = realChromeWindow(
    imgSrc,
    `${s91Bar('transcript')}
    <div class="vs-body vs-two-col">
      <div class="vs-sess-list">
        <span class="lbl">ATTRIBUTED SESSIONS (6 RECENT)</span>
        ${SESSIONS.slice(0, 4).map((s, idx) => `<div class="ux-thread-card${idx === 3 ? ' active' : ''}">
          <div class="ux-th-meta"><b>${esc(s.id)} · ${esc(s.source)}</b><span>${esc(s.when)}</span></div>
          <b>${esc(s.title)}</b>
          <div class="ux-pop-ft">
            <span class="pill mute">${esc(s.branch)}</span>
            ${actBtn('Open turns', { f: 'F829', does: `Loads scrubbed turns for ${s.id} in unified reader`, cls: idx === 3 ? 'ink' : 'ghost' })}
          </div>
        </div>`).join('')}
      </div>
      <div class="vs-reader new" data-feature="F829">${newBadge('F829', 'UNIFIED TRANSCRIPT READER')}
        <div class="ux-pop-hd"><b>SES-04 · Gemini MCP + Handoff</b><span class="pill acc">11 turns · 2 extracted spans</span></div>
        ${TRANSCRIPT_TURNS.map((t) => `<div class="vs-turn">
          <div class="ux-th-meta"><b>${esc(t.seq)} · ${esc(t.speaker)}</b><span>${esc(t.time)} · <code>${esc(t.ev)}</code></span></div>
          <p>${esc(t.text)}</p>
          <div class="ux-pop-ft">
            <span class="pill ok">${esc(t.tag)}</span>
            <span class="ux-fill"></span>
            ${actBtn('Propose T1 Spec Delta from turn', { f: 'F829', does: `Creates a reviewable T1 VisionDeltaProposal anchored to ${t.ev}`, icon: 'layers' })}
          </div>
        </div>`).join('')}
      </div>
    </div>`,
    {
      notesHtml:
        noteBox('Unified Multi-Agent Reader', 'normalizes Claude JSONL, Orca SQLite/threads, Antigravity Markdown, and Gemini MCP turns into one searchable timeline.') +
        noteBox('Select any turn -> Propose T1 Delta', 'lets the owner promote a missed brainstorming insight straight into a reviewable PRD/Spec diff.'),
    },
  );

  const s91Privacy = realChromeWindow(
    imgSrc,
    `${s91Bar('privacy')}
    <div class="vs-body">
      <div class="vs-priv-card new" data-feature="F831">${newBadge('F831', 'PRIVACY & SECRET REDACTION GATE')}
        <div class="ux-pop-hd">
          <b>Deterministic Privacy, Secret Scrubbing &amp; Read-Only Guarantee (GV-SYNC-02)</b>
          <span class="pill ok">0 raw secrets · 0 personal home paths · O_RDONLY</span>
        </div>
        <div class="ux-mini-tbl">
          <div class="ux-mini-tr head"><span>Guard Rule</span><span>Raw Input Pattern</span><span>Scrubbed Stored Output</span><span>Verified</span></div>
          ${REDACTION_AUDIT.map((r) => `<div class="ux-mini-tr">
            <span><b><code>${esc(r.rule)}</code></b></span>
            <span><code>${esc(r.before)}</code></span>
            <span class="tone-ok"><code>${esc(r.after)}</code></span>
            <span><b>${esc(r.count)}</b></span>
          </div>`).join('')}
        </div>
        <div class="ux-pop-ft">
          ${actBtn('Verify Redaction & Public-Repo Gate', { f: 'F831', does: 'Runs deterministic secret/path scrubber check across all stored EV spans', cls: 'ink', icon: 'shield' })}
        </div>
      </div>
    </div>`,
    {
      notesHtml:
        noteBox('Scrubbed before persistence', 'API keys (sk-*, ghp_*, Bearer) and /Users/<owner> paths are normalized in memory before writing vision_sync.json.') +
        noteBox('Strict O_RDONLY external descriptors', 'Spekin never modifies ~/.claude, ~/.gemini, ~/handoffs, or sibling worktrees during sync.'),
    },
  );

  // =========================================================================
  // BOARD S92 · /SPEKIN-MODE LIVE CANVAS, WORKTREE COLLISION GUARD & TICKET SYNC (F832–F836)
  // =========================================================================
  const s92Bar = (tab = 'boardstream') => `<div class="ux-studio-bar">
    <b>03 Design &amp; /spekin-mode Live Artifact Sync</b>
    <span class="pill ok">FSEvents active · 340 ms latency</span>
    <span class="ux-fill"></span>
    <div class="ux-filter-pills">
      ${actBtn('Live Board Stream', { f: 'F832', does: 'Shows live FSEvents watcher streaming .dc.html and canvas-states.json across worktrees', cls: tab === 'boardstream' ? 'ink' : 'ghost', pressed: tab === 'boardstream' })}
      ${actBtn('Worktree ID Guard (2)', { f: 'F833', does: 'Opens cross-worktree S## and F### ID collision detector and safe renumber plan', cls: tab === 'idguard' ? 'ink' : 'ghost', pressed: tab === 'idguard' })}
      ${actBtn('Ticket & Contract Reconcile', { f: 'F834', does: 'Reconciles spec r4 -> r5 and canvas F### tickets with 03 Breakdown and 04-07 contracts', cls: tab === 'reconcile' ? 'ink' : 'ghost', pressed: tab === 'reconcile' })}
      ${actBtn('Aside + MCP Bridge', { f: 'F835', does: 'Shows AsideReviews yravgCapture ingestion and /spekin-mode MCP push status', cls: tab === 'aside' ? 'ink' : 'ghost', pressed: tab === 'aside' })}
    </div>
  </div>`;

  const s92Stream = realChromeWindow(
    imgSrc,
    `${s92Bar('boardstream')}
    <div class="vs-body">
      <div class="vs-watch-card part" data-feature="F832">${partBadge('F832', 'LIVE FSEVENTS ARTIFACT STREAM')}
        <div class="ux-pop-hd"><b>Live /spekin-mode Stage 1–3 Watcher (<code>notify</code> FSEvents · Zero Manual Relink)</b><span class="pill ok">4 / 4 boards synced</span></div>
        <div class="ux-mini-tbl">
          <div class="ux-mini-tr head"><span>Timestamp</span><span>Worktree &amp; File</span><span>Detected Artifact Delta</span><span>Action</span></div>
          <div class="ux-mini-tr"><span><code>16:58:04</code></span><span><code>living-vision-sync · docs/specs/*.md</code></span><span>Stage 1 Spec + GV-SYNC-01 locked (20 F###)</span><span class="tone-ok">Indexed</span></div>
          <div class="ux-mini-tr"><span><code>16:58:19</code></span><span><code>design-workflow-ux · canvas-states.json</code></span><span>5 boards (S85–S89 · 25 states · F786–F815)</span><span class="tone-ok">Preview ready</span></div>
          <div class="ux-mini-tr"><span><code>16:54:11</code></span><span><code>main · breakdown.json</code></span><span>PR #199 merged 03 Ticket Breakdown (F746–F751)</span><span class="tone-warn">ID shift alert</span></div>
        </div>
        <div class="ux-pop-ft">
          ${actBtn('Preview sibling worktree boards in 03 Design', { f: 'F832', does: 'Loads unmerged sibling worktree .dc.html boards read-only inside 03 Design studio', cls: 'ink', icon: 'eye' })}
        </div>
      </div>
    </div>`,
    {
      notesHtml:
        partNote('linked.rs cached scans behind manual Relink and ignored sibling worktrees.', 'Rust notify watcher streams spec.md, .dc.html, canvas-states.json, and tasks.json changes in < 500 ms across every project worktree.') +
        noteBox('See unmerged UI canvases immediately', 'boards drawn in ~/orca/workspaces/<App>/<branch> appear in 03 Design with a Worktree Draft badge before merge.'),
    },
  );

  const s92IdGuard = realChromeWindow(
    imgSrc,
    `${s92Bar('idguard')}
    <div class="vs-body">
      <div class="vs-cnf-card new" data-feature="F833">${newBadge('F833', 'CROSS-WORKTREE S## / F### COLLISION GUARD')}
        <div class="ux-pop-hd">
          <b>Permanent ID Lock Guard · 2 Worktree Feature Collisions Caught Before Merge</b>
          <span class="pill bad">F746–F751 overlap against origin/main</span>
        </div>
        <div class="ux-mini-tbl">
          <div class="ux-mini-tr head"><span>Worktree</span><span>Screen IDs</span><span>Current F###</span><span>Deterministic Safe Rebase Range</span></div>
          <div class="ux-mini-tr"><span><code>origin/main (PR #199)</code></span><span><code>S02–S79</code></span><span><code>F101–F751</code></span><span class="tone-ok">Canonical lock ceiling</span></div>
          <div class="ux-mini-tr"><span><code>item-104-phone-home</code></span><span><code>S80</code></span><span class="tone-bad"><code>F746–F750</code></span><span class="tone-ok">Remap → <code>F816–F820</code> (reserved)</span></div>
          <div class="ux-mini-tr"><span><code>enterprise-delivery</code></span><span><code>S81–S84</code></span><span class="tone-warn"><code>F751–F785</code></span><span class="tone-ok">Remap <code>F751 → F821</code> · keep <code>F752–F785</code></span></div>
          <div class="ux-mini-tr"><span><code>design-workflow-ux</code></span><span><code>S85–S89</code></span><span><code>F786–F815</code></span><span class="tone-ok">0 collisions · ready</span></div>
          <div class="ux-mini-tr"><span><code>living-vision-sync</code></span><span><code>S90–S93</code></span><span><code>F822–F841</code></span><span class="tone-ok">0 collisions · buffer F816–F821 respected</span></div>
        </div>
        <div class="ux-pop-ft">
          ${actBtn('Copy collision-free F### remap plan', { f: 'F833', does: 'Copies exact deterministic F### remap table for S80 and ENT-01 rebase', cls: 'ink', icon: 'git' })}
        </div>
      </div>
    </div>`,
    {
      notesHtml:
        noteBox('Catches real-world parallel agent collisions', 'compares screens.lock.json and data-feature="F###" across main and every active worktree automatically.') +
        noteBox('Deterministic buffer allocation', 'proposes exact non-overlapping F### slots so parallel Orca/Gemini/Claude branches never break check:rules on merge.'),
    },
  );

  const s92Reconcile = realChromeWindow(
    imgSrc,
    `${s92Bar('reconcile')}
    <div class="vs-body">
      <div class="vs-prop-card new" data-feature="F834">${newBadge('F834', 'SPEC r4->r5 TO TICKET & CONTRACT RECONCILER')}
        <div class="ux-pop-hd"><b>Spec Revision Diff Reconciler · <code>Spec r4 → r5</code> vs Accepted Breakdown <code>r1</code></b><span class="pill warn">2 new tickets · 1 updated criterion</span></div>
        <div class="ux-mini-tbl">
          <div class="ux-mini-tr head"><span>Delta</span><span>Ticket / Requirement</span><span>Lane &amp; Contract Impact</span><span>Status</span></div>
          <div class="ux-mini-tr"><span class="tone-ok"><b>+ ADDED</b></span><span><code>T-09 ← R-09</code> 390px Quick-Compare sheet</span><span><code>frontend · C-09</code> (3 new checks)</span><span>Ready to accept</span></div>
          <div class="ux-mini-tr"><span class="tone-ok"><b>+ ADDED</b></span><span><code>T-10 ← R-10</code> 5.33:1 WCAG AA metadata ink</span><span><code>design -> frontend · C-10</code></span><span>Ready to accept</span></div>
          <div class="ux-mini-tr"><span class="tone-warn"><b>~ CHANGED</b></span><span><code>T-08 ← R-08</code> +5.0% steel variance gate</span><span><code>backend · C-08</code> evidence marked stale</span><span>Needs re-run</span></div>
          <div class="ux-mini-tr"><span><b>= KEPT</b></span><span><code>T-01..T-07</code> Unchanged requirements</span><span><code>C-01..C-07</code> passing evidence preserved</span><span>Untouched</span></div>
        </div>
        <div class="ux-pop-ft">
          ${actBtn('Propose Breakdown r2 (preserve C-01..C-07)', { f: 'F834', does: 'Rebuilds BreakdownProposal r2 preserving unchanged ticket IDs and marking only C-08 stale', cls: 'ink', icon: 'check' })}
        </div>
      </div>
    </div>`,
    {
      notesHtml:
        noteBox('Closes P1 spec-revision diff gap', 'when session sync advances Spec r4 -> r5, unchanged contracts keep their evidence while changed contracts turn stale honestly.') +
        noteBox('Works for both Native & Linked projects', 'maps linked repo spec.md + tasks.json into the same 03 Ticket Breakdown engine.'),
    },
  );

  const s92AsideMcp = realChromeWindow(
    imgSrc,
    `${s92Bar('aside')}
    <div class="vs-body vs-two-col">
      <div class="vs-goal-card new" data-feature="F835">${newBadge('F835', 'ASIDE & YRAVGCAPTURE BRIDGE')}
        <div class="ux-pop-hd"><b>Aside Browser Review Ingest · <code>SES-05</code></b><span class="pill ok">6 DOM captures linked</span></div>
        <p class="ux-dim-p">Parses <code>~/Documents/AsideReviews/*/report.md</code> findings and <code>captures/*.txt</code> (React component, selector, computed styles) into ready-to-accept spec/ticket proposals.</p>
        <div class="ux-q-list">
          <div class="ux-q-item"><b>Finding #1 (HIGH) · .ux-ph-sheet</b><span>Missing 390px Before/After Quick-Compare sheet → mapped to <code>R-09 / F812</code></span></div>
          <div class="ux-q-item"><b>Finding #2 (MEDIUM) · .parttag</b><span>Contrast 3.19:1 FAIL → mapped to <code>R-10 / F811</code> (7.99:1 AAA)</span></div>
        </div>
        ${actBtn('Queue 2 Aside findings as T1 proposals', { f: 'F835', does: 'Converts verified Aside findings with yravgCapture selectors into T1 VisionDeltaProposals', cls: 'ink' })}
      </div>
      <div class="vs-goal-card part" data-feature="F836">${partBadge('F836', '/SPEKIN-MODE MCP PUSH HOOK')}
        <div class="ux-pop-hd"><b>Live <code>/api/mcp</code> Push &amp; Offline Spool</b><span class="pill acc">JSON-RPC 2.0</span></div>
        <p class="ux-dim-p">Any Gemini, Claude Code, Orca, or Antigravity session running <code>/spekin-mode</code> pushes stage milestones live—or spools to <code>~/.spekin/spool/*.jsonl</code> when offline.</p>
        <code>spekin.sync_session_turn · spekin.propose_vision_delta · spekin.register_canvas_manifest</code>
        <div class="ux-pop-ft">
          ${actBtn('Copy /spekin-mode MCP config', { f: 'F836', does: 'Copies bearer-authenticated /api/mcp endpoint config for Claude, Gemini, and Orca', icon: 'terminal' })}
        </div>
      </div>
    </div>`,
    {
      notesHtml:
        noteBox('AsideReviews -> Living Spec loop', 'browser defects found by Aside carry their exact yravgCapture DOM selector into R-## and T-## tickets.') +
        partNote('ENT-03 mcp.rs (unmerged) only had generic proposal read/write.', 'Adds dedicated session-turn, vision-delta, and canvas-manifest MCP tools with offline spooling.'),
    },
  );

  // =========================================================================
  // BOARD S93 · 390PX MOBILE TRIAGE, 1024PX RAIL, CMD+K & RLVR GATE (F837–F841)
  // =========================================================================
  const s93Phone = realChromeWindow(
    imgSrc,
    `<div class="ux-phone-showcase">
      <div class="ux-phone-device part" data-feature="F837">${partBadge('F837', '390PX MOBILE VISION TRIAGE')}
        <div class="ux-ph-top">
          <span class="ux-mark-s">S</span><b>Meranti Yard · Vision</b><span class="ux-fill"></span><span class="pill ok">98% (+44)</span>
        </div>
        <div class="ux-ph-list">
          <div class="ux-ph-card">
            <div class="ux-fh-top"><b>6 Sessions Synced</b><span class="pill mute">Dec 30/30 · Req 30/30</span></div>
            <span class="ux-dim-mono">Claude · Orca · Antigravity · Gemini · Aside · /spekin-mode</span>
          </div>
        </div>
        <div class="ux-ph-sheet">
          <div class="ux-grabber"></div>
          <div class="ux-pop-hd"><b>T1 Proposal · VDP-01</b><span class="pill warn">PRD §1 r1→r2</span></div>
          <p class="ux-dim-p">Add +5.0% steel variance release gate from SES-04 (Gemini MCP · Turn #8).</p>
          <div class="ux-ph-thumbbar">
            ${actBtn('EV Quote', { f: 'F837', does: 'Opens verbatim EV-5e19b044c8f2 quote on 390x844 phone (44px touch target)' })}
            ${actBtn('What-If', { f: 'F837', does: 'Parks VDP-01 as non-mutating What-If from phone thumb bar (44px target)' })}
            ${actBtn('Accept T2', { f: 'F837', does: 'Accepts VDP-01 into PRD r2 from mobile thumb zone (44x44px target)', cls: 'ink', icon: 'check' })}
          </div>
        </div>
      </div>
      <div class="ux-phone-notes">
        <div class="ux-spec-card">
          <b>Review Brainstorming Anywhere (390 × 844 · 0 Overflow)</b>
          <ul class="ux-clean-list">
            <li>Lets you review overnight Orca, Claude Code, Gemini, or Antigravity session proposals on your phone in seconds.</li>
            <li>Every action button in the bottom triage sheet meets <b>&gt;= 44 × 44 px</b> touch target rules with <code>scrollWidth &lt;= 390 px</code>.</li>
            <li>Also enables phone acceptance for pending <b>03 Ticket Breakdown</b> proposals from reconciled spec updates.</li>
          </ul>
        </div>
      </div>
    </div>`,
    {
      fullWidthBody: true,
      notesHtml:
        partNote('LivePhoneTabs.tsx had no Vision Certainty pulse, no session feed, and no mobile T1->T2 accept sheet.', 'Adds 390x844 Vision Pulse card + 44x44px thumb-zone T1 proposal triage sheet with 0 horizontal overflow.') +
        noteBox('One-handed morning review', 'accept or park overnight multi-agent discoveries from your phone; desktop worktrees see the updated PRD/Spec immediately.'),
    },
  );

  const s93Band1024 = realChromeWindow(
    imgSrc,
    `<div class="ux-1024-stage">
      <div class="ux-1024-frame part" data-feature="F838">${partBadge('F838', '1024PX COMPACT VISION LEDGER')}
        <div class="ux-1024-top">
          <span class="ux-mark-s">S</span><b>Meranti Yard</b><span class="pill mute">S93</span><span class="ux-dim-mono"><b>01 Plan · Vision 98%</b> · 02 Spec r5 · 03 Design · 04 FE · 05 BE · 06 Int · 07 Test · 08 Deploy</span>
          <span class="ux-fill"></span><span class="pill ok">1024 × 768 · 0 overflow</span>
        </div>
        <div class="ux-1024-body">
          <aside class="ux-chat-rail">
            ${actBtn('', { f: 'F838', does: 'Toggles 44px Session Stream rail at 1024-1439px (Cmd/Ctrl+\\)', icon: 'panel', ariaLabel: 'Toggle Session rail (Cmd+\\)' })}
            <span class="ux-rail-vert">6 Sessions</span>
          </aside>
          <div class="ux-1024-pv">
            <div class="ux-spec-card">
              <b>Vision Certainty 98% (+44 pts) · 2-Column Pillar Grid at 1024px</b>
              <p>Container query <code>@container spk</code> wraps the 4 certainty pillars into a clean 2×2 grid and collapses the session list to a 44px rail so diff hunks keep 680px width.</p>
            </div>
          </div>
          <aside class="ux-1024-insp">
            <b>Pending T1 (2)</b>
            <div class="ux-thread-card"><b>VDP-01 · PRD §1 r2</b><p>+5.0% steel variance gate (SES-04).</p></div>
            ${actBtn('Accept VDP-01 (T2)', { f: 'F838', does: 'Accepts VDP-01 inside 1024px split layout with 0 sideways scroll', cls: 'ink' })}
          </aside>
        </div>
      </div>
    </div>`,
    {
      fullWidthBody: true,
      notesHtml:
        partNote('Multi-column tables in linked/planning views risked horizontal squeeze below 1280px.', 'Container-query 2x2 pillar grid + 44px collapsible session rail keep 0px horizontal overflow at 1024x768.') +
        noteBox('Press Cmd/Ctrl + \\', 'expands or collapses the session stream rail without losing active diff scroll position.'),
    },
  );

  const s93Palette = realChromeWindow(
    imgSrc,
    `<div class="ux-pal-stage">
      <div class="ux-pal-box new" data-feature="F839">${newBadge('F839', 'CMD+K GLOBAL SESSION & DECISION SEARCH')}
        <div class="ux-pal-search">${ic('search', 15)}<span>tidal window 06:15…</span><kbd class="sp-kbd">ESC</kbd></div>
        <div class="ux-pal-group">CROSS-SESSION EVIDENCE, DECISIONS &amp; WORKTREES</div>
        <div class="ux-pal-list">
          ${actBtn('SES-01 (Claude Code) · Turn #19: Lock 06:15 UTC tidal window & 0.4 deg trim · EV-7a31c904e21b', { f: 'F839', does: 'Opens SES-01 in S91 Transcript Reader scrolled to Turn #19', cls: 'ink' })}
          ${actBtn('Decision D-009 (Accepted r2) · Berth tidal window check → Spec R-06 & Ticket T-06', { f: 'F839', does: 'Opens Decision D-009 provenance card in S90 Living Vision Hub' })}
          ${actBtn('Scan all 6 session sources & sibling git worktrees now · Cmd+Shift+S', { f: 'F839', does: 'Triggers idempotent historical + live session scan from anywhere in Spekin' })}
          ${actBtn('Resolve open contradiction CNF-01 (15m vs 30m crane hold)', { f: 'F839', does: 'Jumps straight to S90 Contradiction Resolver for CNF-01' })}
        </div>
      </div>
    </div>`,
    {
      notesHtml:
        noteBox('Instant recall across every AI tool', 'press Cmd/Ctrl+K and type any phrase to find whether you discussed it in Claude Code, Orca, Gemini, or Antigravity.') +
        noteBox('Keyboard-first triage', 'Cmd+Shift+S triggers an immediate 6-source sync from any stage.'),
    },
  );

  const s93Rlvr = realChromeWindow(
    imgSrc,
    `<div class="ux-craft-stage">
      <div class="ux-craft-grid">
        <div class="ux-spec-card new" data-feature="F840">${newBadge('F840', 'QWEN4 DISTILLER & RLVR VERIFIER')}
          <b>Deterministic Certificate &amp; RLVR Reward Gate (Stage 2b)</b>
          <ul class="ux-clean-list">
            <li><b>Engine:</b> ${esc(RLVR_STATS.model)} (option-gated, default deterministic AST/Markdown extractor).</li>
            <li><b>Hard Certificate Gate:</b> <b>${esc(RLVR_STATS.hardCertPass)}</b> — rejects any candidate lacking an exact normalized substring match in <code>SessionStore</code>.</li>
            <li><b>Dr. GRPO / DAPO Reward:</b> <code>R = ${esc(RLVR_STATS.compositeReward)}</code> (Decision F1 <code>${esc(RLVR_STATS.f1Decisions)}</code> · Req/FID F1 <code>${esc(RLVR_STATS.f1Requirements)}</code> · Contradiction Acc <code>${esc(RLVR_STATS.contradictionAcc)}</code>).</li>
          </ul>
          ${actBtn('Run 48-vector RLVR certificate check', { f: 'F840', does: 'Runs deterministic certificate verifier against 48 golden session-extraction vectors', cls: 'ink', icon: 'check' })}
        </div>
        <div class="ux-spec-card part" data-feature="F841">${partBadge('F841', 'WCAG AA+ & PUBLIC-FIXTURE RATCHET')}
          <b>Tastestack Slop, Contrast &amp; Privacy Ratchet</b>
          <div class="ux-tok-row"><span class="pill ok">15.65:1 AAA</span><span><code>--ink</code> on <code>--canvas</code> primary prose</span></div>
          <div class="ux-tok-row"><span class="pill ok">5.33:1 AA</span><span><code>--ink-dim</code> on <code>--surface</code> session metadata</span></div>
          <div class="ux-tok-row"><span class="pill ok">7.99:1 AAA</span><span><code>--ux-part-ink</code> on <code>--ux-part-bg</code> PARTIAL &amp; T1 pills</span></div>
          <div class="ux-tok-row"><span class="pill ok">0 SECRETS</span><span>100% Meranti Yard synthetic fixtures · 0 raw hex · 0 emojis</span></div>
          ${actBtn('Verify check:rules & slop-scan 100 (A)', { f: 'F841', does: 'Verifies 0 errors on slop-scan.mjs, >= 5.33:1 contrast, and 0 rules.mjs breaches', icon: 'shield' })}
        </div>
      </div>
    </div>`,
    {
      notesHtml:
        noteBox('Zero-hallucination guarantee (F840)', 'even when local Qwen4 summarizes 50-turn chats, the Rust certificate verifier drops any claim without a verbatim EV-12hex quote.') +
        partNote('Raw session text could carry weak contrast captions or private paths.', 'Enforces >= 5.33:1 AA contrast, 0 raw hex/emojis, and synthetic Meranti fixtures across all 4 boards.'),
    },
  );

  return [
    {
      code: 'S90',
      shortTitle: 'Living Vision Hub',
      file: 'S90-living-vision-hub',
      tier: 'VISION SYNC · WAVE 1',
      title: 'Living Vision Hub: Deterministic Certainty (54% → 98%), T1→T2 Delta Queue & Contradiction Resolver',
      extendsText: 'S63 / S65 / S66 Planning & Specification views (LivePrdInterviewScreen.tsx, StageParts.tsx, spekin-core::vision_sync)',
      livesIn: '/p/:project/planning?artifact=vision & /l/:link/planning (01 Planning & 02 Specification)',
      beforeScore: 'Static PRD r1 · 0 cross-session sync · Certainty 54%',
      afterScore: 'Slop 100 (A) · 0E 0W · Certainty 98% (+44 pts · GV-SYNC-01)',
      states: [
        {
          id: 'before',
          label: 'Before (today)',
          entry: 'Projects > Meranti Yard > 01 Planning stage (today).',
          data: 'Live capture s90-before.png (1440x900).',
          html: beforeWindow(
            imgSrc,
            's90-before',
            'Today: 01 Planning / Project Shell (od-a2-s35.png + S63 PRD Interview)',
            'Gaps: PRD freezes after initial 12-question interview; external Claude, Orca, Gemini, and Antigravity brainstorming never updates Vision, Decisions, or Spec.',
          ),
        },
        {
          id: 'ledger',
          label: 'After · Vision & 98% Certainty',
          entry: 'Projects > Meranti Yard > 01 Planning > click Living Vision & Sync tab.',
          data: 'sample/meranti-vision-sync.mjs -> CERTAINTY_AFTER (98%), VISION_GOAL.after, VISION_TIMELINE.',
          html: s90Ledger,
        },
        {
          id: 'proposal',
          label: 'After · T1→T2 Proposal Queue',
          entry: '01 Planning > Living Vision & Sync > click T1 Proposals (2).',
          data: 'sample/meranti-vision-sync.mjs -> PROPOSALS (VDP-01, VDP-02, VDP-06).',
          html: s90Proposals,
        },
        {
          id: 'contradiction',
          label: 'After · Contradiction Resolver',
          entry: '01 Planning > Living Vision & Sync > click Contradictions (1 · CNF-01).',
          data: 'sample/meranti-vision-sync.mjs -> CERTAINTY_BEFORE (54%) & CONTRADICTIONS[0].',
          html: s90Contradiction,
        },
        {
          id: 'provenance',
          label: 'After · EV Quote Provenance',
          entry: '01 Planning > Living Vision & Sync > click Provenance & Timeline > select EV-5e19b044c8f2.',
          data: 'sample/meranti-vision-sync.mjs -> SESSIONS & EV-5e19b044c8f2 quote.',
          html: s90Provenance,
        },
      ],
      must: [
        '[F822] Computes deterministic integer Vision Certainty (GV-SYNC-01: 54% -> 98%) across Decisions (30), Requirements (30), UI Boards (25), and Hygiene (15) with zero floats.',
        '[F823] Enforces propose-only T1 -> T2 workflow: session discoveries queue diffed proposals with Accept (T2), Fork as What-If, Reject, and 1-step Undo.',
        '[F824] Flags cross-session contradictions (CNF-01: 15m vs 30m hold) side-by-side so conflicting chats never silently overwrite accepted D-### decisions.',
        '[F825] Links every Vision sentence, D-### decision, R-## requirement, and T-## ticket to content-addressed verbatim EV-12hex session quotes.',
        '[F826] Visualizes monotonic Vision convergence across revisions (r1 54% -> r2 76% -> r3 98%) naming which sessions sharpened each pillar.',
      ],
      motion: [
        ['Certainty Pillar Fill', '180ms cubic-bezier(.22,1,.36,1) width transition on T2 accept'],
        ['Provenance Drawer', '150ms sp-rise slide-in from right rail; Esc returns focus to chip'],
        ['Reduce Motion', '0ms instant state swap and instant meter update without animation.'],
      ],
      where: [
        '<b>Rust core:</b> <code>crates/spekin-core/src/vision_sync.rs</code> (<code>compute_vision_certainty</code>, <code>VisionDeltaProposal</code>, <code>ContradictionRecord</code>).',
        '<b>Server &amp; store:</b> <code>crates/spekin-store-fs/src/lib.rs</code> (<code>vision_sync.json</code>) &amp; <code>crates/spekin-server/src/live.rs</code>.',
        '<b>Web UI:</b> <code>apps/web/src/planning/LivingVisionScreen.tsx</code> &amp; <code>LiveProjectShell.tsx</code>.',
      ],
      stories: [
        {
          id: 'F822',
          src: 'GV-SYNC-01',
          status: 'partial',
          severity: 'P0',
          tool: 'spekin-spec (Golden Vector GV-SYNC-01)',
          summary: 'Living Vision header & deterministic 4-pillar Vision Certainty score (54% → 98%).',
          exists: 'LivePrdInterviewScreen.tsx renders a static one-time PRD r1 document with no certainty score or ongoing vision evolution.',
          missing: 'Living Vision tab in 01 Planning computing pure-integer C_vision (Decisions 30 + Reqs 30 + UI 25 + Hygiene 15) from accepted artifacts and session spans.',
          location: '01 Planning > Living Vision & Sync tab (apps/web/src/planning/LivingVisionScreen.tsx & crates/spekin-core/src/vision_sync.rs).',
          does: 'Evaluates round_half_up integer certainty across confirmed decisions, EV-grounded requirements, synced worktree boards, and open contradictions.',
          blockedBy: 'None.',
          accept: 'Rust unit test and UI state reproduce GV-SYNC-01 State A = 54% (20+15+13+6) and State B = 98% (30+30+25+13) identically.',
        },
        {
          id: 'F823',
          src: 'AI-T1T2',
          status: 'new',
          severity: 'P0',
          tool: 'spekin-mode (ratchets-and-golden-vectors)',
          summary: 'Propose-only T1 → T2 Vision, PRD & Spec delta queue with Fork What-If & 1-step Undo.',
          location: 'Living Vision > T1 Proposals view (apps/web/src/planning/LivingVisionScreen.tsx & POST /api/projects/{id}/vision/proposals/{id}/{accept,fork,undo}).',
          does: 'Displays +/- unified text diffs extracted from sessions; human Accept (T2) bumps PRD/Spec revision with audit hash and undo_token; Fork parks What-If safely.',
          blockedBy: 'F822.',
          accept: 'Ingesting 6 sessions creates pending_t1 cards without mutating PRD r1; clicking Accept T2 advances PRD to r2 and Undo restores r1 cleanly.',
        },
        {
          id: 'F824',
          src: 'SYNC-CNF',
          status: 'new',
          severity: 'P0',
          tool: 'mattpo domain-modeling (Conflict Invariant)',
          summary: 'Cross-session Contradiction Detector & side-by-side resolution gate (CNF-01).',
          location: 'Living Vision > Contradictions view (crates/spekin-core/src/vision_sync.rs & LivingVisionScreen.tsx).',
          does: 'Detects numeric/policy clashes between incoming session claims and accepted D-###/R-## rules, deducts 5 Hygiene pts per open clash, and resolves side-by-side.',
          blockedBy: 'F822.',
          accept: 'SES-03 30m hold vs D-004 15m hold raises CNF-01; clicking Keep accepted 15m rule resolves CNF-01 and increases Hygiene from 8 to 13.',
        },
        {
          id: 'F825',
          src: 'SYNC-PROV',
          status: 'partial',
          severity: 'P1',
          tool: 'impeccable critique (Traceability & Trust)',
          summary: 'End-to-end EV-12hex Provenance chips & verbatim scrubbed quote drawer.',
          exists: 'StageParts.tsx SpecPart lists R-01.. headings with no provenance back to conversations, handoffs, or browser reviews.',
          missing: 'Clickable SES-## / EV-12hex provenance badges on every Vision goal, D-### decision, and R-## requirement opening the exact scrubbed quote.',
          location: 'Living Vision & 02 Specification requirement rows (LivingVisionScreen.tsx & StageParts.tsx).',
          does: 'Renders contributing session chips per requirement and opens a right-hand drawer showing the SHA-verified verbatim turn and deep link to S91.',
          blockedBy: 'F823.',
          accept: 'Click SES-04 chip on PRD §1 Vision; drawer displays verbatim Turn #8 quote EV-5e19b044c8f2 and Open full session jumps to S91.',
        },
        {
          id: 'F826',
          src: 'SYNC-TL',
          status: 'new',
          severity: 'P1',
          tool: 'impeccable critique (Visibility of System Status)',
          summary: 'Monotonic Vision Convergence Timeline (r1 54% → r2 76% → r3 98%).',
          location: 'Living Vision footer & Provenance tab (apps/web/src/planning/LivingVisionScreen.tsx).',
          does: 'Tracks every accepted vision/spec milestone chronologically with 4-pillar score snapshots and contributing session IDs.',
          blockedBy: 'F822.',
          accept: 'After accepting backfill and live MCP proposals, timeline displays r1 (54%) -> r2 (76%) -> r3 (98%) with exact pillar deltas.',
        },
      ],
    },

    // =========================================================================
    // BOARD S91 · CONNECTORS, HISTORICAL BACKFILL & TRANSCRIPT READER (F827–F831)
    // =========================================================================
    {
      code: 'S91',
      shortTitle: 'Connectors & Backfill',
      file: 'S91-session-connectors-backfill',
      tier: 'VISION SYNC · WAVE 1',
      title: 'Cross-Session Connectors: 6-Source Live Tail, Historical Backfill, Worktree Discovery & Privacy Gate',
      extendsText: 'S20 Agent Inbox & S59 Linked Project (crates/spekin-server/src/linked.rs, agents/, conversations/)',
      livesIn: '/p/:project/sessions & /l/:link?tab=sessions (Workspace Session & Worktree Ledger)',
      beforeScore: 'linked.rs skips .claude/.worktrees · 0 external transcripts',
      afterScore: 'Slop 100 (A) · 6/6 read-only connectors · 0 duplicate backfills',
      states: [
        {
          id: 'before',
          label: 'Before (today)',
          entry: 'Projects > open linked repo Meranti Yard (/l/meranti-yard) (today).',
          data: 'Live capture s91-before.png (1440x900).',
          html: beforeWindow(
            imgSrc,
            's91-before',
            'Today: Linked Project S59 (od-a11-05-linked.png)',
            'Gaps: Scans only 1 folder on manual Relink, skips .claude & .worktrees, ignores ~/orca/workspaces/*, ~/.claude/projects/*.jsonl, Antigravity, Gemini, and ~/handoffs.',
          ),
        },
        {
          id: 'sources',
          label: 'After · 6 Connectors & Worktrees',
          entry: 'Projects > Meranti Yard > click Sessions & Sync > 6 Connectors.',
          data: 'sample/meranti-vision-sync.mjs -> CONNECTORS (6 sources) & WORKTREES (4 worktrees).',
          html: s91Sources,
        },
        {
          id: 'backfill',
          label: 'After · Historical Backfill',
          entry: 'Sessions & Sync > click Historical Backfill.',
          data: 'sample/meranti-vision-sync.mjs -> SESSIONS (SES-01..SES-06, 0 duplicates).',
          html: s91Backfill,
        },
        {
          id: 'transcript',
          label: 'After · Transcript Reader',
          entry: 'Sessions & Sync > click Transcript Reader > select SES-04 (Gemini MCP).',
          data: 'sample/meranti-vision-sync.mjs -> SESSIONS[3] & TRANSCRIPT_TURNS.',
          html: s91Transcript,
        },
        {
          id: 'privacy',
          label: 'After · Privacy & O_RDONLY Gate',
          entry: 'Sessions & Sync > click Privacy Gate.',
          data: 'sample/meranti-vision-sync.mjs -> REDACTION_AUDIT (GV-SYNC-02).',
          html: s91Privacy,
        },
      ],
      must: [
        '[F827] Connects Claude Code (.jsonl), Orca (worktrees + threads), Antigravity (brain/*.md), Gemini (/api/mcp + ~/handoffs), AsideReviews, and /spekin-mode files.',
        '[F828] Backfills historical already-happened sessions idempotently via content-addressed EV-12hex hashes and monotonic byte-offset cursors (0 duplicates).',
        '[F829] Renders normalized multi-agent transcripts with highlighted extracted D-###/R-##/F### spans and 1-click Propose T1 Spec Delta on any turn.',
        '[F830] Discovers all sibling git worktrees via git worktree list --porcelain (~/orca/workspaces/<App>/*) under one ProjectAnchors identity without file duplication.',
        '[F831] Scrubs API secrets (sk-*, ghp_*, Bearer) and normalizes /Users/<owner> -> ~/ before persistence while opening external stores strictly O_RDONLY (GV-SYNC-02).',
      ],
      motion: [
        ['Live Connector Pulse', 'Quiet static dot in reduced-motion; 1.8s opacity pulse on new byte-cursor advance'],
        ['Turn Highlight Scroll', '140ms scroll-into-view when jumping from EV chip to transcript turn'],
        ['Reduce Motion', '0ms instant tab and transcript jump; 0 running animations.'],
      ],
      where: [
        '<b>Rust ingestion engine:</b> <code>crates/spekin-server/src/ingest/{mod,claude,orca,antigravity,handoffs,redact}.rs</code>.',
        '<b>Linked repo anchors:</b> <code>crates/spekin-server/src/linked.rs</code> (<code>discover_worktrees</code>).',
        '<b>Web UI:</b> <code>apps/web/src/sessions/SessionSyncScreen.tsx</code>.',
      ],
      stories: [
        {
          id: 'F827',
          src: 'SYNC-CONN',
          status: 'partial',
          severity: 'P0',
          tool: 'spekin-spec + impeccable status visibility',
          summary: '6-source read-only session connector matrix with byte-offset cursors & health badges.',
          exists: 'agents/detect.rs probes installed CLI binaries (claude, codex), and conversations/db.rs stores only in-app Spekin chats.',
          missing: 'Read-only connectors for Claude Code .jsonl, Orca worktrees/DB, Antigravity brain artifacts, Gemini MCP/handoffs, AsideReviews, and /spekin-mode.',
          location: 'Sessions & Sync > 6 Connectors (crates/spekin-server/src/ingest/mod.rs & SessionSyncScreen.tsx).',
          does: 'Displays each source path pattern, live/idle cursor offset, attributed session count, and EV span count with per-source Rescan.',
          blockedBy: 'None.',
          accept: 'GET /api/projects/{id}/sessions lists all 6 connector states and attributes fixture sessions matching ProjectAnchors with 0 cross-app leaks.',
        },
        {
          id: 'F828',
          src: 'GV-SYNC-02',
          status: 'new',
          severity: 'P0',
          tool: 'spekin-spec (Golden Vector GV-SYNC-02)',
          summary: 'Idempotent historical session backfill scanner with content-addressed EV-12hex dedupe.',
          location: 'POST /api/projects/{id}/sessions/scan & Historical Backfill view (crates/spekin-core/src/vision_sync.rs & SessionSyncScreen.tsx).',
          does: 'Scans historical transcripts/handoffs on disk, computes SHA-256 EV-12hex IDs, skips already-seen byte offsets, and queues net-new T1 proposals.',
          blockedBy: 'F827.',
          accept: 'Running POST .../sessions/scan twice on 6 historical fixture sessions yields 133 EV spans on run 1 and 0 duplicate spans or proposals on run 2.',
        },
        {
          id: 'F829',
          src: 'SYNC-READ',
          status: 'new',
          severity: 'P1',
          tool: 'impeccable critique (Recognition Rather Than Recall)',
          summary: 'Unified multi-agent transcript reader with inline extraction tags & manual Propose T1 trigger.',
          location: 'Sessions & Sync > Transcript Reader (apps/web/src/sessions/SessionSyncScreen.tsx).',
          does: 'Renders normalized turns across Claude, Orca, Antigravity, Gemini, and Aside, highlights extracted spans, and lets the user propose a T1 delta from any turn.',
          blockedBy: 'F828.',
          accept: 'Click SES-04 in session list; Turn #8 renders with EV-5e19b044c8f2 badge and clicking Propose T1 Spec Delta creates a draft proposal card.',
        },
        {
          id: 'F830',
          src: 'SYNC-WT',
          status: 'partial',
          severity: 'P0',
          tool: 'mattpo domain-modeling (ProjectAnchors)',
          summary: 'Multi-worktree auto-discovery (git worktree list --porcelain) across ~/orca/workspaces/<App>/*.',
          exists: 'linked.rs inspects only the single folder path registered at link creation and prunes .worktrees/.claude.',
          missing: 'Automatic git worktree list --porcelain resolution attaching all sibling branches, ahead/behind counts, and docs/design boards to the same project.',
          location: 'crates/spekin-server/src/linked.rs & ProjectAnchors table in SessionSyncScreen.tsx.',
          does: 'Resolves git_common_dir and enumerates every attached worktree with branch, ahead/behind, dirty count, and declared S##/F### ranges.',
          blockedBy: 'F827.',
          accept: 'Link main repo checkout; ProjectAnchors lists all attached sibling worktrees with accurate branch, dirty count, and screen ranges.',
        },
        {
          id: 'F831',
          src: 'SEC-SCRUB',
          status: 'new',
          severity: 'P0',
          tool: 'AGENTS.md Rule 8 + rules.mjs R7',
          summary: 'Deterministic home-path normalization, secret redaction & O_RDONLY external store guard.',
          location: 'crates/spekin-core/src/vision_sync.rs (scrub_evidence_text) & Privacy Gate tab.',
          does: 'Replaces /Users/<user> and /home/<user> with ~, scrubs API keys/tokens (sk-*, ghp_*, AKIA*, Bearer, PEM) prior to saving, and enforces read-only file opens.',
          blockedBy: 'None.',
          accept: 'GV-SYNC-02 unit test confirms raw API keys and host home prefixes never appear in stored JSON or proposals, and external files keep identical mtime/hash.',
        },
      ],
    },

    // =========================================================================
    // BOARD S92 · /SPEKIN-MODE LIVE CANVAS, ID COLLISION GUARD & TICKETS (F832–F836)
    // =========================================================================
    {
      code: 'S92',
      shortTitle: '/spekin-mode & Worktrees',
      file: 'S92-spekin-mode-canvas-worktrees',
      tier: 'VISION SYNC · WAVE 2',
      title: '/spekin-mode Live Watcher: Worktree Canvas Sync, S##/F### Collision Guard, Ticket Reconciler & Aside Bridge',
      extendsText: 'S67 / S59 / 03 Ticket Breakdown (linked.rs, breakdown.rs, LiveDesign.tsx, LiveBreakdownScreen.tsx)',
      livesIn: '/p/:project/design?view=sync & /p/:project/planning?artifact=tickets',
      beforeScore: 'Manual Relink only · No worktree canvas or ID collision guard',
      afterScore: 'Slop 100 (A) · < 500ms FSEvents · Automated S##/F### collision guard',
      states: [
        {
          id: 'before',
          label: 'Before (today)',
          entry: 'Projects > Meranti Yard > 03 Design stage (today).',
          data: 'Live capture s92-before.png (1440x900).',
          html: beforeWindow(
            imgSrc,
            's92-before',
            'Today: 03 Design Board (od-a3-canvas.png)',
            'Gaps: Unmerged /spekin-mode boards in ~/orca/workspaces/* are invisible; parallel branches silently collide on F### IDs; spec r4->r5 updates do not reconcile tickets.',
          ),
        },
        {
          id: 'boardstream',
          label: 'After · FSEvents Board Stream',
          entry: '03 Design > click Live Sync & Worktrees pill > Live Board Stream.',
          data: 'sample/meranti-vision-sync.mjs -> CONNECTORS[5] & WORKTREES.',
          html: s92Stream,
        },
        {
          id: 'idguard',
          label: 'After · S## / F### Collision Guard',
          entry: '03 Design > Live Sync & Worktrees > click Worktree ID Guard (2).',
          data: 'sample/meranti-vision-sync.mjs -> WORKTREES (F746-F751 collision & F816-F821 remap).',
          html: s92IdGuard,
        },
        {
          id: 'reconcile',
          label: 'After · Spec→Ticket Reconciler',
          entry: '03 Design > Live Sync & Worktrees > click Ticket & Contract Reconcile.',
          data: 'sample/meranti-vision-sync.mjs -> Spec r4->r5 vs Breakdown r1 diff.',
          html: s92Reconcile,
        },
        {
          id: 'aside',
          label: 'After · Aside + MCP Bridge',
          entry: '03 Design > Live Sync & Worktrees > click Aside + MCP Bridge.',
          data: 'sample/meranti-vision-sync.mjs -> SESSIONS[4] (Aside) & MCP tools.',
          html: s92AsideMcp,
        },
      ],
      must: [
        '[F832] Streams /spekin-mode Stage 1–3 file changes (docs/specs/*.md, *.dc.html, canvas-states.json, tasks.json) across all worktrees via FSEvents in < 500 ms.',
        '[F833] Detects S## and F### ID collisions across parallel unmerged worktrees (e.g. F746–F751 overlap) and computes collision-free remap ranges before merge.',
        '[F834] Reconciles Spec rN -> rN+1 updates against accepted 03 Ticket Breakdowns, preserving unchanged C-## contract evidence and marking only changed checks stale.',
        '[F835] Ingests AsideReviews/*/report.md findings and yravgCapture DOM selectors directly into T1 requirement and ticket proposals.',
        '[F836] Exposes /spekin-mode MCP push tools (sync_session_turn, propose_vision_delta, register_canvas_manifest) with ~/.spekin/spool offline fallback.',
      ],
      motion: [
        ['FSEvents Stream Row', '140ms sp-rise subtle background highlight on newly detected artifact'],
        ['Reconcile Diff Expand', '120ms height reveal with tabular column alignment'],
        ['Reduce Motion', 'Instant row insertion and tab switch with 0ms animation.'],
      ],
      where: [
        '<b>Rust core &amp; server:</b> <code>crates/spekin-core/src/{vision_sync,breakdown}.rs</code>, <code>crates/spekin-server/src/ingest/watcher.rs</code>, <code>mcp.rs</code>.',
        '<b>Web UI:</b> <code>apps/web/src/sessions/WorktreeCanvasSyncView.tsx</code> &amp; <code>LiveBreakdownScreen.tsx</code>.',
      ],
      stories: [
        {
          id: 'F832',
          src: 'SYNC-WATCH',
          status: 'partial',
          severity: 'P0',
          tool: 'spekin-canvas + impeccable responsiveness',
          summary: 'Live FSEvents watcher streaming /spekin-mode specs, .dc.html boards & tasks.json across worktrees.',
          exists: 'linked.rs uses a passive TTL scan cache refreshed only when the user opens a route or clicks Relink.',
          missing: 'Debounced notify file watcher across canonical root + attached git worktrees pushing SSE artifact updates and read-only worktree board previews.',
          location: 'crates/spekin-server/src/ingest/watcher.rs & 03 Design Live Sync view.',
          does: 'Watches docs/specs, docs/design, docs/handoff, PRD.md, spec.md, and tasks.json across worktrees and emits live SSE refresh events within 500 ms.',
          blockedBy: 'F830.',
          accept: 'Write a new .dc.html board or canvas-states.json in an attached worktree; 03 Design Live Sync lists the board within 500 ms without clicking Relink.',
        },
        {
          id: 'F833',
          src: 'ID-GUARD',
          status: 'new',
          severity: 'P1',
          tool: 'spekin-mode (ids-travel-end-to-end)',
          summary: 'Cross-worktree permanent S## & F### ID collision detector and deterministic remap planner.',
          location: 'crates/spekin-core/src/vision_sync.rs (detect_id_collisions) & Worktree ID Guard view.',
          does: 'Scans screens.lock.json and data-feature="F###" across origin/main and every sibling worktree, flagging overlaps and computing safe remap slots.',
          blockedBy: 'F830.',
          accept: 'Given main at F751 and sibling worktree using F746-F750, detector flags exact overlap and recommends next free contiguous range above max.',
        },
        {
          id: 'F834',
          src: 'PIPE-DIFF',
          status: 'new',
          severity: 'P1',
          tool: 'mattpo domain-modeling (Breakdown Reconciliation)',
          summary: 'Spec revision (rN → rN+1) to Ticket Breakdown & Contract diff reconciler (native + linked).',
          location: 'crates/spekin-core/src/breakdown.rs (reconcile_breakdown) & LiveBreakdownScreen.tsx.',
          does: 'Diffs added/changed/unchanged requirements when Spec advances, keeps unchanged T-## IDs and passing C-## evidence, and marks modified contracts stale.',
          blockedBy: 'F823, F832.',
          accept: 'Advance Spec r4 -> r5 (+2 added reqs, 1 edited req, 7 unchanged); Breakdown r2 keeps C-01..C-07 evidence intact, marks C-08 stale, and adds T-09..T-10.',
        },
        {
          id: 'F835',
          src: 'ASIDE-SYNC',
          status: 'new',
          severity: 'P1',
          tool: 'aside-test-loop + aside-capture integration',
          summary: 'Aside Review & yravgCapture DOM-evidence bridge to T1 spec/ticket proposals.',
          location: 'crates/spekin-server/src/ingest/aside.rs & Aside + MCP Bridge panel.',
          does: 'Parses AsideReviews/<app>*/report.md findings and captures/*.txt (selector, React component, computed styles) into grounded T1 proposals.',
          blockedBy: 'F827.',
          accept: 'Point connector at fixture Aside review with 2 findings and captures; both appear with exact CSS selectors ready to queue as T1 proposals.',
        },
        {
          id: 'F836',
          src: 'MCP-PUSH',
          status: 'partial',
          severity: 'P2',
          tool: 'spekin-mode + enterprise mcp.rs',
          summary: 'Real-time /spekin-mode MCP push tools with ~/.spekin/spool offline fallback.',
          exists: 'Unmerged enterprise-delivery mcp.rs defines basic project/proposal read-write tools without session-turn or canvas-manifest registration.',
          missing: 'MCP tools spekin.sync_session_turn, spekin.propose_vision_delta, and spekin.register_canvas_manifest plus local JSONL spool when server is stopped.',
          location: 'crates/spekin-server/src/mcp.rs & ~/.spekin/spool replay on startup.',
          does: 'Accepts live JSON-RPC pushes from Claude, Gemini, Orca, and Antigravity sessions, and replays spooled JSONL turns automatically on server boot.',
          blockedBy: 'F827.',
          accept: 'POST spekin.propose_vision_delta to /api/mcp (and test spool file on boot); both create verified pending_t1 proposals with audit provenance.',
        },
      ],
    },

    // =========================================================================
    // BOARD S93 · 390PX MOBILE, 1024PX RAIL, CMD+K & RLVR VERIFIER (F837–F841)
    // =========================================================================
    {
      code: 'S93',
      shortTitle: 'Mobile, Cmd+K & RLVR',
      file: 'S93-mobile-1024-palette-rlvr',
      tier: 'VISION SYNC · WAVE 2 & 2B',
      title: 'Mobile Vision Triage (390px), 1024px Split Ledger, Cmd+K Cross-Agent Search & RLVR Certificate Gate',
      extendsText: 'T01 / T02 / S61 Mobile Tabs, Palette & RLVR Verifier (LivePhoneTabs.tsx, Palette.tsx, spekin-core::vision_rlvr)',
      livesIn: '/p/:project/planning across 390x844 mobile, 1024x768 desktop, Cmd+K, and Stage 2b RLVR gate',
      beforeScore: 'No mobile Vision/Breakdown accept · No Cmd+K session search',
      afterScore: 'Slop 100 (A) · 390px & 1024px 0 overflow · 48/48 RLVR cert pass',
      states: [
        {
          id: 'before',
          label: 'Before (390 & 1024)',
          entry: 'Open /p/meranti-yard/planning on 390x844 phone (today).',
          data: 'Live capture s93-before.png.',
          html: beforeWindow(
            imgSrc,
            's93-before',
            'Today: Mobile & 1024px Planning / Design Views',
            'Gaps: Phone users cannot review T1 session proposals or accept pending breakdowns; Cmd+K cannot search across Claude/Orca/Gemini sessions; no RLVR extraction verifier.',
          ),
        },
        {
          id: 'phone390',
          label: 'After · 390px Vision Triage',
          entry: 'Open /p/meranti-yard/planning on 390x844 phone > tap Living Vision (98% · 2 T1).',
          data: 'sample/meranti-vision-sync.mjs -> PROPOSALS[0] in mobile thumb-zone sheet.',
          html: s93Phone,
        },
        {
          id: 'band1024',
          label: 'After · 1024px Split Rail',
          entry: 'Resize window to 1024x768 on 01 Planning > Living Vision & Sync.',
          data: 'sample/meranti-vision-sync.mjs -> CERTAINTY_AFTER at 1024x768.',
          html: s93Band1024,
        },
        {
          id: 'palette',
          label: 'After · Cmd+K Session Search',
          entry: 'Press Cmd/Ctrl+K > type "tidal window 06:15".',
          data: 'sample/meranti-vision-sync.mjs -> SESSIONS[0] & D-009 palette hits.',
          html: s93Palette,
        },
        {
          id: 'rlvr',
          label: 'After · RLVR & WCAG Gate',
          entry: 'Living Vision > click Extractor & RLVR Gate.',
          data: 'sample/meranti-vision-sync.mjs -> RLVR_STATS (48/48 cert pass) & WCAG ratios.',
          html: s93Rlvr,
        },
      ],
      must: [
        '[F837] Delivers 390x844 mobile Vision Pulse card and >= 44x44px thumb-zone T1 -> T2 proposal & breakdown accept sheet with 0 horizontal overflow.',
        '[F838] Adapts Living Vision to 1024–1439px via @container spk (2x2 pillar grid + 44px collapsible session rail via Cmd+\\, 0 px² overlap).',
        '[F839] Indexes attributed session turns, EV quotes, D-### decisions, and CNF contradictions inside Cmd/Ctrl+K global search.',
        '[F840] Pairs option-gated local Qwen4 / deterministic AST session extraction with a hard Rust substring-certificate verifier and 48-task Dr. GRPO/DAPO RLVR suite.',
        '[F841] Enforces >= 5.33:1 WCAG AA metadata contrast (7.99:1 AAA PARTIAL/T1 pills), 0 raw hex/emojis, and 100% synthetic public-safe fixtures.',
      ],
      motion: [
        ['Mobile T1 Triage Sheet', '200ms cubic-bezier(.23,1,.32,1) translateY bottom-sheet entrance'],
        ['1024px Session Rail', '160ms cubic-bezier(.22,1,.36,1) width collapse preserving scroll'],
        ['Reduce Motion', '0ms instant sheet open and rail toggle without transform animation.'],
      ],
      where: [
        '<b>Mobile &amp; responsive UI:</b> <code>apps/web/src/mobile/LivePhoneTabs.tsx</code>, <code>docs/design/spekin-canvas/css/zz-band-1024.css</code>, <code>workspace/Palette.tsx</code>.',
        '<b>Stage 2b deterministic &amp; RLVR engine:</b> <code>crates/spekin-core/src/vision_rlvr.rs</code> &amp; <code>fixtures/rlvr/vision_sync_48.jsonl</code>.',
      ],
      stories: [
        {
          id: 'F837',
          src: 'MOB-VISION',
          status: 'partial',
          severity: 'P1',
          tool: 'impeccable audit (WCAG 2.5.5 44px Touch & 390px Mobile)',
          summary: 'Mobile 390x844 Vision Certainty pulse & 44x44px thumb-zone T1 / Breakdown accept sheet.',
          exists: 'LivePhoneTabs.tsx shows accepted tickets read-only and has no mobile review surface for T1 session proposals or pending ticket breakdowns.',
          missing: 'Mobile Vision tab & bottom triage sheet with >= 44x44px EV Quote, What-If, and Accept T2 (plus Breakdown Accept) controls.',
          location: 'apps/web/src/mobile/LivePhoneTabs.tsx.',
          does: 'Renders 98% Vision Pulse summary and swipe-safe T1/Breakdown review cards at 390x844 with scrollWidth <= 390 and 44px hit targets.',
          blockedBy: 'F823.',
          accept: 'At 390x844, open Planning > Vision, tap Accept T2 on VDP-01; revision updates to r2 with 0 console errors and scrollWidth === 390.',
        },
        {
          id: 'F838',
          src: 'RESP-1024',
          status: 'partial',
          severity: 'P1',
          tool: 'impeccable adapt (1024px Container Band)',
          summary: '1024px container-query 2x2 certainty grid & 44px collapsible Session Stream rail (Cmd+\\).',
          exists: 'Desktop multi-pane views squeeze main content below 1280px when chat and right inspector sit open together.',
          missing: '@container spk rules collapsing the session list to a 44px vertical rail and wrapping the 4 certainty pillars into 2x2 cards at 1024-1439px.',
          location: 'docs/design/spekin-canvas/css/zz-band-1024.css & LivingVisionScreen.tsx.',
          does: 'Maintains >= 660px main diff reader width and 0 horizontal overflow at 1024x768 with Cmd+\\ rail toggle.',
          blockedBy: 'F822.',
          accept: 'At 1024x768 on S90/S91, horizontal scrollWidth <= 1024 and pressing Cmd+\\ toggles the 44px session rail cleanly.',
        },
        {
          id: 'F839',
          src: 'CMD-SEARCH',
          status: 'new',
          severity: 'P2',
          tool: 'impeccable critique (Power-User Efficiency)',
          summary: 'Cmd/Ctrl+K global search across Claude, Orca, Antigravity, Gemini & Aside session evidence.',
          location: 'apps/web/src/workspace/Palette.tsx & GET /api/projects/{id}/sessions?q=.',
          does: 'Searches across attributed session titles, EV quotes, D-### decisions, and CNF contradictions, jumping straight to the matching turn or proposal.',
          blockedBy: 'F828.',
          accept: 'Press Cmd+K and type "06:15"; palette lists SES-01 Turn #19 and Decision D-009, and Enter opens the exact transcript turn.',
        },
        {
          id: 'F840',
          src: 'STAGE-2B-RLVR',
          status: 'new',
          severity: 'P1',
          tool: 'spekin-mode (engine-and-rlvr-slice.md)',
          summary: 'Option-gated local Qwen4 / AST distiller, Rust quote-certificate verifier & 48-task RLVR grader.',
          location: 'crates/spekin-core/src/vision_rlvr.rs & fixtures/rlvr/vision_sync_48.jsonl.',
          does: 'Verifies every extracted T1 proposal against exact normalized substring certificates (G_cert) and scores local Qwen4 outputs via Dr. GRPO/DAPO F1 reward.',
          blockedBy: 'F828, F831.',
          accept: 'cargo test -p spekin-core vision_rlvr passes 48/48 golden vectors with 0 hallucinated quotes/IDs accepted (G_cert = 0 on synthetic hallucination test).',
        },
        {
          id: 'F841',
          src: 'TASTE-100',
          status: 'partial',
          severity: 'P0',
          tool: 'tastemaker slop-scan + contrast.mjs + rules.mjs',
          summary: 'WCAG AA (>= 5.33:1) contrast floor, zero-slop semantics & public-repo fixture isolation ratchet.',
          exists: 'Legacy secondary text uses --ink-faint (2.78:1) and white-on-amber .parttag (3.19:1).',
          missing: '>= 5.33:1 --ink-dim metadata, 7.99:1 AAA --ux-part-ink badges, semantic button landmarks, 0 raw hex/emojis, and 100% Meranti synthetic fixtures.',
          location: 'docs/design/living-vision-sync/* & apps/web/src/{planning,sessions}/*.',
          does: 'Locks contrast, semantic buttons, token purity, and privacy checks across all Living Vision Sync boards and Stage 3 components.',
          blockedBy: 'None.',
          accept: 'slop-scan.mjs reports score >= 99 (A) · 0 errors · 0 warnings; contrast.mjs >= 5.33:1 AA; lint_boards.mjs passes 4/4 boards (20 states).',
        },
      ],
    },
  ];
}
