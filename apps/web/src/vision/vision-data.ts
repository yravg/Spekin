// Deterministic sample/fallback Living Vision Sync state & pure GV-SYNC-01 calculator
// matching crates/spekin-core/src/vision_sync.rs (zero floats, zero raw secrets).
import type {
  VisionCertaintyBreakdown,
  VisionCertaintyInputs,
  VisionSyncState,
} from '@spekin/contracts';

export function roundDiv(a: number, b: number): number {
  if (b <= 0) return 0;
  return Math.floor((a + Math.floor(b / 2)) / b);
}

export function computeVisionCertainty(inputs: VisionCertaintyInputs): VisionCertaintyBreakdown {
  const confirmed = Math.min(inputs.confirmed_decisions, inputs.total_decisions);
  const grounded = Math.min(inputs.grounded_requirements, inputs.total_requirements);
  const synced = Math.min(inputs.synced_boards, inputs.total_boards);

  const decision_pts = Math.min(30, roundDiv(30 * confirmed, inputs.total_decisions));
  const requirement_pts = Math.min(30, roundDiv(30 * grounded, inputs.total_requirements));
  const canvas_pts = Math.min(25, roundDiv(25 * synced, inputs.total_boards));
  const penalty = inputs.open_contradictions * 5 + inputs.pending_proposals * 2;
  const hygiene_pts = Math.max(0, 15 - penalty);
  const total = Math.min(100, decision_pts + requirement_pts + canvas_pts + hygiene_pts);

  const band =
    total >= 85
      ? 'High Certainty'
      : total >= 65
        ? 'Converging'
        : total >= 40
          ? 'Evolving'
          : 'Early Draft';

  return {
    total,
    band,
    decision_pts,
    decision_max: 30,
    confirmed_decisions: confirmed,
    total_decisions: inputs.total_decisions,
    requirement_pts,
    requirement_max: 30,
    grounded_requirements: grounded,
    total_requirements: inputs.total_requirements,
    canvas_pts,
    canvas_max: 25,
    synced_boards: synced,
    total_boards: inputs.total_boards,
    hygiene_pts,
    hygiene_max: 15,
    open_contradictions: inputs.open_contradictions,
    pending_proposals: inputs.pending_proposals,
  };
}

export function sampleVisionSyncState(projectId = 'meranti-yard', projectName = 'Meranti Yard'): VisionSyncState {
  const inputs: VisionCertaintyInputs = {
    confirmed_decisions: 8,
    total_decisions: 12,
    grounded_requirements: 5,
    total_requirements: 10,
    synced_boards: 2,
    total_boards: 4,
    open_contradictions: 1,
    pending_proposals: 2,
  };
  return {
    project_id: projectId,
    project_name: projectName,
    canonical_root: '~/repos/' + projectId,
    prd_revision: 'r1',
    spec_revision: 'r4',
    vision_goal:
      'Coordinate offshore jacket fabrication packages, berth assignments, and tug readiness in one local-first yard schedule.',
    certainty_inputs: inputs,
    certainty: computeVisionCertainty(inputs),
    connectors: [
      {
        id: 'claude_code',
        source: 'claude_code',
        label: 'Claude Code',
        path_pattern: '~/.claude/projects/' + projectId + '/*.jsonl',
        mode: 'Live tail + backfill',
        sessions: 14,
        spans: 38,
        cursor: 'offset 418,920 B · 0 dupes',
        status: 'live',
      },
      {
        id: 'orca',
        source: 'orca',
        label: 'Orca & Worktrees',
        path_pattern: '~/orca/workspaces/' + projectId + '/* + Orca DB',
        mode: 'git worktree + thread sync',
        sessions: 9,
        spans: 27,
        cursor: '4 worktrees · HEAD tracked',
        status: 'live',
      },
      {
        id: 'antigravity',
        source: 'antigravity',
        label: 'Antigravity (agy)',
        path_pattern: '~/.gemini/antigravity/brain/*/walkthrough.md',
        mode: 'Artifact watcher',
        sessions: 6,
        spans: 16,
        cursor: '6 brain folders indexed',
        status: 'live',
      },
      {
        id: 'gemini',
        source: 'gemini',
        label: 'Gemini & Handoffs',
        path_pattern: 'POST /api/mcp + ~/handoffs/*.md',
        mode: 'MCP push + folder watch',
        sessions: 8,
        spans: 22,
        cursor: 'MCP bearer active · 5 handoffs',
        status: 'live',
      },
      {
        id: 'aside_review',
        source: 'aside_review',
        label: 'Aside Reviews',
        path_pattern: '~/Documents/AsideReviews/*/report.md',
        mode: 'Finding + yravgCapture',
        sessions: 3,
        spans: 11,
        cursor: '3 reviews · 18 DOM captures',
        status: 'live',
      },
      {
        id: 'spekin_mode',
        source: 'spekin_mode',
        label: '/spekin-mode Files',
        path_pattern: 'docs/{specs,design,handoff}/** + tasks.json',
        mode: 'FSEvents (< 500 ms)',
        sessions: 5,
        spans: 19,
        cursor: 'canvas-states.json synced',
        status: 'live',
      },
    ],
    sessions: [
      {
        id: 'SES-01',
        source: 'claude_code',
        source_label: 'Claude Code',
        kind: 'Historical .jsonl',
        branch: 'feat/berth-tidal-gate',
        turns: 42,
        when: '16 Dec · 14:20',
        title: 'Lock 06:15 UTC tidal window & 0.4 deg barge trim rule',
        extracted: ['D-009', 'R-06'],
        evidence_id: 'EV-7a31c904e21b',
        transcript_excerpt: 'Lock 06:15 UTC tidal load-out window and <= 0.4 deg barge trim gate.',
      },
      {
        id: 'SES-03',
        source: 'antigravity',
        source_label: 'Antigravity',
        kind: 'Brain walkthrough',
        branch: 'exp/crane-slot-hold',
        turns: 14,
        when: '18 Dec · 23:40',
        title: 'Offline barge trim check + 30-min crane hold experiment',
        extracted: ['D-010', 'R-07', 'CNF-01'],
        evidence_id: 'EV-2f88d61c77a0',
        transcript_excerpt: 'Extend crane reservation hold window to 30 minutes during shift handover.',
      },
      {
        id: 'SES-04',
        source: 'gemini',
        source_label: 'Gemini MCP',
        kind: 'Live MCP push',
        branch: 'main',
        turns: 11,
        when: 'Today · 16:48',
        title: 'Sharpen North-Star Vision: +5.0% steel variance release gate',
        extracted: ['Vision r2', 'D-011', 'R-08'],
        evidence_id: 'EV-5e19b044c8f2',
        transcript_excerpt:
          'Enforce 06:15 UTC tidal trim (<= 0.4 deg) and +5.0% package cost-variance gate before berth release.',
      },
      {
        id: 'SES-05',
        source: 'aside_review',
        source_label: 'Aside Review',
        kind: 'Browser audit',
        branch: 'detached · live',
        turns: 6,
        when: 'Today · 15:35',
        title: '390px Quick-Compare bottom sheet & 5.33:1 WCAG caption ink',
        extracted: ['R-09', 'R-10', 'T-09'],
        evidence_id: 'EV-b340e71991ca',
        transcript_excerpt:
          'Mobile 390x844 Quick-Compare sheet toggles Before/After with >= 44x44px SVG controls.',
      },
    ],
    evidence: [
      {
        id: 'EV-5e19b044c8f2',
        source: 'gemini',
        session_id: 'SES-04',
        locator: 'POST /api/mcp#turn-8',
        quote:
          'Enforce 06:15 UTC tidal trim (<= 0.4 deg) and +5.0% package cost-variance gate before berth release.',
        quote_sha256: '5e19b044c8f2',
        redacted_count: 0,
      },
      {
        id: 'EV-b340e71991ca',
        source: 'aside_review',
        session_id: 'SES-05',
        locator: '~/Documents/AsideReviews/meranti/report.md:L19',
        quote:
          'Mobile 390x844 Quick-Compare sheet toggles Before/After with >= 44x44px SVG controls.',
        quote_sha256: 'b340e71991ca',
        redacted_count: 1,
      },
      {
        id: 'EV-2f88d61c77a0',
        source: 'antigravity',
        session_id: 'SES-03',
        locator: '~/.gemini/antigravity/brain/meranti/walkthrough.md:L48',
        quote: 'Extend crane reservation hold window to 30 minutes during shift handover.',
        quote_sha256: '2f88d61c77a0',
        redacted_count: 1,
      },
    ],
    proposals: [
      {
        id: 'VDP-01',
        target_kind: 'vision_goal',
        target_label: 'Vision Goal',
        target_id: 'PRD §1 · Vision',
        base_rev: 'r1 -> r2',
        source: 'SES-04 · Gemini MCP',
        evidence_id: 'EV-5e19b044c8f2',
        status: 'pending_t1',
        summary: 'Add +5.0% steel-package variance gate & 06:15 UTC tidal trim rule to North-Star Goal',
        before_line: '- Coordinate jacket packages, berth assignments, and tug readiness in one schedule.',
        after_line:
          '+ Enforce 06:15 UTC tidal trim (<= 0.4 deg) and +5.0% package cost-variance gate before berth release.',
        impact: '+5 pts Vision Certainty · updates R-08 & T-08 acceptance check',
        previous_goal: null,
      },
      {
        id: 'VDP-02',
        target_kind: 'requirement',
        target_label: 'Requirement',
        target_id: 'Spec R-09 · Mobile Compare',
        base_rev: 'r4 -> r5',
        source: 'SES-05 · Aside Review',
        evidence_id: 'EV-b340e71991ca',
        status: 'pending_t1',
        summary: 'Ground R-09 390x844 Quick-Compare sheet with >= 44x44px thumb targets from 6 Aside captures',
        before_line: '- R-09: Mobile phone view lists frames read-only.',
        after_line:
          '+ R-09: Mobile 390x844 Quick-Compare sheet toggles Before/After with >= 44x44px SVG controls.',
        impact: '+5 pts Vision Certainty · derives Contract C-09 (3 checks)',
        previous_goal: null,
      },
    ],
    contradictions: [
      {
        id: 'CNF-01',
        target_id: 'D-004 · Crane Slot Hold Timeout',
        accepted_source: 'PRD r1 · D-004 (Accepted 14 Dec)',
        accepted_claim: 'Unconfirmed crane & berth reservation holds expire deterministically after 15 minutes.',
        conflict_source: 'SES-03 · Antigravity walkthrough.md:L48 (EV-2f88d61c77a0)',
        conflict_claim: 'Extend crane reservation hold window to 30 minutes during shift handover.',
        impact: 'Blocks +5 Conflict Hygiene points; affects R-04 & backend test crane_hold_expiry_15m.',
        resolved: false,
        resolution: null,
      },
    ],
    worktrees: [
      {
        name: projectId + ' (live deploy)',
        path: '~/repos/' + projectId,
        branch: 'detached · b6062fa',
        sync: 'origin/main · clean',
        screens: 'S02–S79',
        f_range: 'F101–F751',
        state: 'ok',
        colliding_ids: [],
      },
      {
        name: 'item-104-phone-home',
        path: '~/orca/workspaces/' + projectId + '/item-104-phone-home',
        branch: 'draw/s80-phone-home',
        sync: '12 behind · 17 dirty',
        screens: 'S80',
        f_range: 'F746–F750',
        state: 'bad',
        colliding_ids: ['F746', 'F747', 'F748', 'F749', 'F750'],
      },
      {
        name: 'enterprise-delivery',
        path: '~/orca/workspaces/' + projectId + '/enterprise-delivery',
        branch: 'feat/enterprise-full-delivery',
        sync: '4 ahead · 8 behind · 25 dirty',
        screens: 'S81–S84',
        f_range: 'F751–F785',
        state: 'warn',
        colliding_ids: ['F751'],
      },
      {
        name: 'living-vision-sync',
        path: '~/orca/workspaces/' + projectId + '/living-vision-sync',
        branch: 'feat/living-vision-sync',
        sync: 'Stage 3 build · 0 collisions',
        screens: 'S90–S93',
        f_range: 'F822–F841',
        state: 'ok',
        colliding_ids: [],
      },
    ],
    timeline: [
      {
        rev: 'r1 · Baseline',
        certainty_pct: 54,
        pillars: 'Dec 20 · Req 15 · UI 13 · Hyg 6',
        source: 'Initial 12-question PRD interview',
        delta: 'Baseline scope locked (8/12 decisions)',
      },
    ],
    redaction_audit: [
      {
        rule: 'HOME_PATH_NORM',
        before: '<HOME_DIR>/orca/workspaces/MerantiYard/cost-variance',
        after: '~/orca/workspaces/MerantiYard/cost-variance',
        count: '92 paths normalized',
      },
      {
        rule: 'API_SECRET_SCRUB',
        before: 'ANTHROPIC_API_KEY=<redacted-sample>',
        after: 'ANTHROPIC_API_KEY=[REDACTED_SECRET]',
        count: '3 tokens scrubbed before store',
      },
      {
        rule: 'READ_ONLY_FD',
        before: '~/.claude/projects/*.jsonl & ~/orca/workspaces/*',
        after: 'Opened O_RDONLY · 0 bytes written to external agent stores',
        count: '6 / 6 connectors verified',
      },
    ],
    rlvr_tasks_verified: 48,
    rlvr_hard_cert_pass: 48,
    rlvr_composite_bp: 9630,
  };
}
