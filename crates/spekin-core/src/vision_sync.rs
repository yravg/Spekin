//! Cross-Session Living Vision & Multi-Agent Artifact Sync (S90-S93, F822-F841).
//!
//! Pure deterministic core for:
//! - Vision Certainty scoring (`GV-SYNC-01`, integer math, zero floats)
//! - Deterministic `EV-` evidence span hashing & idempotent ingestion (`GV-SYNC-02`)
//! - Privacy path normalization & secret redaction (`scrub_evidence_text`)
//! - Propose-only `T1 -> T2` delta queue (`Accept`, `Fork as What-If`, 1-step `Undo`)
//! - Contradiction resolution (`CNF-01`)
//! - Cross-worktree `F###` ID collision guard (`F834`)
//! - Deterministic RLVR extraction certificate & reward grader (`F841`)

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use thiserror::Error;
use ts_rs::TS;

/// Supported external & local session/artifact sources (S91, F828).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum SessionSourceKind {
    ClaudeCode,
    Orca,
    Antigravity,
    Gemini,
    AsideReview,
    SpekinMode,
}

impl SessionSourceKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::ClaudeCode => "claude_code",
            Self::Orca => "orca",
            Self::Antigravity => "antigravity",
            Self::Gemini => "gemini",
            Self::AsideReview => "aside_review",
            Self::SpekinMode => "spekin_mode",
        }
    }
}

/// Lifecycle state of a T1 vision delta proposal (F824).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum ProposalDisposition {
    PendingT1,
    AcceptedT2,
    ForkedWhatIf,
    Undone,
}

/// Target artifact category for a vision delta proposal.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum DeltaTargetKind {
    VisionGoal,
    Decision,
    Requirement,
    CanvasBoard,
    WhatIfFork,
}

/// Raw counts feeding the deterministic GV-SYNC-01 Vision Certainty formula.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct VisionCertaintyInputs {
    pub confirmed_decisions: u32,
    pub total_decisions: u32,
    pub grounded_requirements: u32,
    pub total_requirements: u32,
    pub synced_boards: u32,
    pub total_boards: u32,
    pub open_contradictions: u32,
    pub pending_proposals: u32,
}

/// Deterministic Vision Certainty breakdown (`C_vision = P_dec + P_req + P_ui + P_hyg`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct VisionCertaintyBreakdown {
    pub total: u32,
    pub band: String,
    pub decision_pts: u32,
    pub decision_max: u32,
    pub confirmed_decisions: u32,
    pub total_decisions: u32,
    pub requirement_pts: u32,
    pub requirement_max: u32,
    pub grounded_requirements: u32,
    pub total_requirements: u32,
    pub canvas_pts: u32,
    pub canvas_max: u32,
    pub synced_boards: u32,
    pub total_boards: u32,
    pub hygiene_pts: u32,
    pub hygiene_max: u32,
    pub open_contradictions: u32,
    pub pending_proposals: u32,
}

/// One immutable, scrubbed evidence span extracted from an external or local session.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct EvidenceSpan {
    pub id: String,
    pub source: SessionSourceKind,
    pub session_id: String,
    pub locator: String,
    pub quote: String,
    pub quote_sha256: String,
    pub redacted_count: u32,
}

/// Connector health and cursor status row (S91, F828).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ConnectorStatusRow {
    pub id: String,
    pub source: SessionSourceKind,
    pub label: String,
    pub path_pattern: String,
    pub mode: String,
    pub sessions: u32,
    pub spans: u32,
    pub cursor: String,
    pub status: String,
}

/// Indexed historical or live session entry (S91, F829-F830).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SessionRecord {
    pub id: String,
    pub source: SessionSourceKind,
    pub source_label: String,
    pub kind: String,
    pub branch: String,
    pub turns: u32,
    pub when: String,
    pub title: String,
    pub extracted: Vec<String>,
    pub evidence_id: String,
    pub transcript_excerpt: String,
}

/// Propose-only T1 vision delta card (S90, F824).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct VisionDeltaProposal {
    pub id: String,
    pub target_kind: DeltaTargetKind,
    pub target_label: String,
    pub target_id: String,
    pub base_rev: String,
    pub source: String,
    pub evidence_id: String,
    pub status: ProposalDisposition,
    pub summary: String,
    pub before_line: String,
    pub after_line: String,
    pub impact: String,
    /// Snapshot of the vision goal before acceptance so 1-step Undo is exact.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub previous_goal: Option<String>,
}

/// Contradiction between an accepted decision/requirement and a new session claim (S90, F825).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ContradictionRecord {
    pub id: String,
    pub target_id: String,
    pub accepted_source: String,
    pub accepted_claim: String,
    pub conflict_source: String,
    pub conflict_claim: String,
    pub impact: String,
    pub resolved: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resolution: Option<String>,
}

/// Linked git worktree anchor and F### range guard (S92, F831, F834).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct WorktreeAnchor {
    pub name: String,
    pub path: String,
    pub branch: String,
    pub sync: String,
    pub screens: String,
    pub f_range: String,
    pub state: String,
    pub colliding_ids: Vec<String>,
}

/// One revision entry in the Vision Evolution Timeline (S90, F827).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct VisionTimelineEntry {
    pub rev: String,
    pub certainty_pct: u32,
    pub pillars: String,
    pub source: String,
    pub delta: String,
}

/// Privacy & Redaction Audit row (S91, F832).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RedactionAuditRow {
    pub rule: String,
    pub before: String,
    pub after: String,
    pub count: String,
}

/// Deterministic RLVR extraction certificate & reward grading result (S93, F841).
/// Scores are expressed in integer basis points (`0..=10000`, where `9630` = `0.963`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RlvrGradeResult {
    pub hard_gate_pass: bool,
    pub f1_decisions_bp: u32,
    pub f1_requirements_bp: u32,
    pub contradiction_acc_bp: u32,
    pub composite_reward_bp: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub failure_reason: Option<String>,
}

/// Full Living Vision Sync state persisted per project under `vision_sync.json`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct VisionSyncState {
    pub project_id: String,
    pub project_name: String,
    pub canonical_root: String,
    pub prd_revision: String,
    pub spec_revision: String,
    pub vision_goal: String,
    pub certainty_inputs: VisionCertaintyInputs,
    pub certainty: VisionCertaintyBreakdown,
    pub connectors: Vec<ConnectorStatusRow>,
    pub sessions: Vec<SessionRecord>,
    pub evidence: Vec<EvidenceSpan>,
    pub proposals: Vec<VisionDeltaProposal>,
    pub contradictions: Vec<ContradictionRecord>,
    pub worktrees: Vec<WorktreeAnchor>,
    pub timeline: Vec<VisionTimelineEntry>,
    pub redaction_audit: Vec<RedactionAuditRow>,
    pub rlvr_tasks_verified: u32,
    pub rlvr_hard_cert_pass: u32,
    pub rlvr_composite_bp: u32,
}

/// Request payload for `POST /api/projects/{id}/sessions/scan`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ScanSessionsRequest {
    #[serde(default)]
    pub spans: Vec<IncomingEvidenceSpan>,
}

/// One candidate span passed into an idempotent session backfill/live scan.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct IncomingEvidenceSpan {
    pub source: SessionSourceKind,
    pub session_id: String,
    pub locator: String,
    pub quote: String,
}

/// Result returned by `POST /api/projects/{id}/sessions/scan`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ScanSessionsResult {
    pub ingested: u32,
    pub skipped_duplicates: u32,
    pub total_redactions: u32,
    pub state: VisionSyncState,
}

/// Request payload for `POST /api/projects/{id}/vision/contradictions/{cnf_id}/resolve`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ResolveContradictionRequest {
    /// `"keep_accepted"` | `"adopt_new"` | `"fork_what_if"`
    pub choice: String,
}

/// Typed errors for Living Vision Sync operations.
#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum VisionSyncError {
    #[error("unknown vision delta proposal: {0}")]
    ProposalNotFound(String),
    #[error("proposal {0} is already accepted")]
    ProposalAlreadyAccepted(String),
    #[error("proposal {0} cannot be undone from its current state")]
    ProposalNotUndoable(String),
    #[error("unknown contradiction: {0}")]
    ContradictionNotFound(String),
    #[error("contradiction {0} is already resolved")]
    ContradictionAlreadyResolved(String),
    #[error("invalid contradiction resolution choice: {0}")]
    InvalidResolutionChoice(String),
}

/// Integer round-half-up division: `(a + b / 2) / b`, returning `0` when `b == 0`.
#[must_use]
pub fn round_div(a: u32, b: u32) -> u32 {
    if b == 0 {
        return 0;
    }
    (a + b / 2) / b
}

/// Compute Vision Certainty per Stage-1 Golden Vector `GV-SYNC-01`.
///
/// - `P_dec = round_div(30 * confirmed_decisions, total_decisions)` (0..=30)
/// - `P_req = round_div(30 * grounded_requirements, total_requirements)` (0..=30)
/// - `P_ui  = round_div(25 * synced_boards, total_boards)` (0..=25)
/// - `P_hyg = max(0, 15 - 5 * open_contradictions - 2 * pending_proposals)` (0..=15)
/// - `C_vision = min(100, P_dec + P_req + P_ui + P_hyg)`
#[must_use]
pub fn compute_vision_certainty(inputs: &VisionCertaintyInputs) -> VisionCertaintyBreakdown {
    let confirmed_decisions = inputs.confirmed_decisions.min(inputs.total_decisions);
    let grounded_requirements = inputs.grounded_requirements.min(inputs.total_requirements);
    let synced_boards = inputs.synced_boards.min(inputs.total_boards);

    let decision_pts = round_div(30 * confirmed_decisions, inputs.total_decisions).min(30);
    let requirement_pts = round_div(30 * grounded_requirements, inputs.total_requirements).min(30);
    let canvas_pts = round_div(25 * synced_boards, inputs.total_boards).min(25);
    let penalty = inputs
        .open_contradictions
        .saturating_mul(5)
        .saturating_add(inputs.pending_proposals.saturating_mul(2));
    let hygiene_pts = 15_u32.saturating_sub(penalty);
    let total = (decision_pts + requirement_pts + canvas_pts + hygiene_pts).min(100);

    let band = if total >= 85 {
        "High Certainty"
    } else if total >= 65 {
        "Converging"
    } else if total >= 40 {
        "Evolving"
    } else {
        "Early Draft"
    };

    VisionCertaintyBreakdown {
        total,
        band: band.to_owned(),
        decision_pts,
        decision_max: 30,
        confirmed_decisions,
        total_decisions: inputs.total_decisions,
        requirement_pts,
        requirement_max: 30,
        grounded_requirements,
        total_requirements: inputs.total_requirements,
        canvas_pts,
        canvas_max: 25,
        synced_boards,
        total_boards: inputs.total_boards,
        hygiene_pts,
        hygiene_max: 15,
        open_contradictions: inputs.open_contradictions,
        pending_proposals: inputs.pending_proposals,
    }
}

/// Hex-encode bytes lowercase without extra dependencies.
fn hex_lower(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

/// Deterministic `EV-` evidence span identifier (`GV-SYNC-02`).
///
/// `evidence_id = "EV-" + hex(SHA256(source || 0x00 || session_id || 0x00 || locator || 0x00 || quote_sha256))[0..12]`
#[must_use]
pub fn evidence_id(
    source: SessionSourceKind,
    session_id: &str,
    locator: &str,
    quote: &str,
) -> (String, String) {
    let quote_hash = hex_lower(&Sha256::digest(quote.as_bytes()));
    let mut hasher = Sha256::new();
    hasher.update(source.as_str().as_bytes());
    hasher.update([0x00]);
    hasher.update(session_id.as_bytes());
    hasher.update([0x00]);
    hasher.update(locator.as_bytes());
    hasher.update([0x00]);
    hasher.update(quote_hash.as_bytes());
    let full = hex_lower(&hasher.finalize());
    (format!("EV-{}", &full[..12]), quote_hash)
}

/// Normalize home paths (`/Users/<user>/`, `/home/<user>/` -> `~/`) and scrub secrets
/// (`sk-*`, `ghp_*`, `AKIA*`, PEM private key blocks, `Authorization: Bearer *`) before storage.
#[must_use]
pub fn scrub_evidence_text(input: &str) -> (String, u32) {
    let mut text = input.to_owned();
    let mut count = 0_u32;

    // 1. PEM private key blocks.
    while let Some(start) = text.find("-----BEGIN ") {
        if let Some(rel_end) = text[start..].find("-----END ") {
            let after_end = start + rel_end;
            let block_end = text[after_end..]
                .find("-----")
                .and_then(|first| {
                    let rest = after_end + first + 5;
                    text[rest..].find("-----").map(|second| rest + second + 5)
                })
                .unwrap_or(text.len());
            text.replace_range(start..block_end, "[REDACTED_SECRET]");
            count += 1;
        } else {
            break;
        }
    }

    // 2. Authorization: Bearer <token>
    let mut bearer_pos = 0;
    while let Some(idx) = text[bearer_pos..].find("Authorization: Bearer ") {
        let abs = bearer_pos + idx;
        let tok_start = abs + "Authorization: Bearer ".len();
        let tok_end = text[tok_start..]
            .find(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | ',' | ';'))
            .map_or(text.len(), |off| tok_start + off);
        if tok_end > tok_start && &text[tok_start..tok_end] != "[REDACTED_SECRET]" {
            text.replace_range(tok_start..tok_end, "[REDACTED_SECRET]");
            count += 1;
        }
        bearer_pos = tok_start + "[REDACTED_SECRET]".len().min(text.len() - tok_start);
    }

    // 3. Home directory paths: /Users/<name>/ and /home/<name>/
    for prefix in ["/Users/", "/home/"] {
        let mut scan = 0;
        while let Some(idx) = text[scan..].find(prefix) {
            let abs = scan + idx;
            let user_start = abs + prefix.len();
            if let Some(slash_off) = text[user_start..].find('/') {
                let user_end = user_start + slash_off;
                if user_end > user_start {
                    text.replace_range(abs..=user_end, "~/");
                    count += 1;
                    scan = abs + 2;
                    continue;
                }
            }
            scan = user_start;
        }
    }

    // 4. Token prefixes: sk-*, ghp_*, AKIA*
    for prefix in ["sk-", "ghp_", "AKIA"] {
        let mut scan = 0;
        while let Some(idx) = text[scan..].find(prefix) {
            let abs = scan + idx;
            let tok_end = text[abs..]
                .find(|c: char| !(c.is_ascii_alphanumeric() || matches!(c, '_' | '-')))
                .map_or(text.len(), |off| abs + off);
            let tok_len = tok_end - abs;
            let min_len = match prefix {
                "AKIA" => 16,
                "ghp_" => 20,
                _ => 12,
            };
            if tok_len >= min_len {
                text.replace_range(abs..tok_end, "[REDACTED_SECRET]");
                count += 1;
                scan = abs + "[REDACTED_SECRET]".len();
            } else {
                scan = tok_end;
            }
        }
    }

    (text, count)
}

/// Idempotently ingest candidate evidence spans into `state` (`GV-SYNC-02`).
/// Re-ingesting identical spans yields `ingested == 0` and `skipped_duplicates == N`.
pub fn ingest_session_spans(
    state: &mut VisionSyncState,
    spans: Vec<IncomingEvidenceSpan>,
) -> ScanSessionsResult {
    let mut existing: BTreeSet<String> = state.evidence.iter().map(|e| e.id.clone()).collect();
    let mut ingested = 0_u32;
    let mut skipped_duplicates = 0_u32;
    let mut total_redactions = 0_u32;

    for incoming in spans {
        let (scrubbed_quote, redacted_count) = scrub_evidence_text(&incoming.quote);
        let (scrubbed_locator, loc_redactions) = scrub_evidence_text(&incoming.locator);
        total_redactions += redacted_count + loc_redactions;

        let (id, quote_sha256) = evidence_id(
            incoming.source,
            &incoming.session_id,
            &scrubbed_locator,
            &scrubbed_quote,
        );
        if existing.contains(&id) {
            skipped_duplicates += 1;
            continue;
        }
        existing.insert(id.clone());
        state.evidence.push(EvidenceSpan {
            id,
            source: incoming.source,
            session_id: incoming.session_id,
            locator: scrubbed_locator,
            quote: scrubbed_quote,
            quote_sha256,
            redacted_count: redacted_count + loc_redactions,
        });
        ingested += 1;
    }

    state.certainty = compute_vision_certainty(&state.certainty_inputs);
    ScanSessionsResult {
        ingested,
        skipped_duplicates,
        total_redactions,
        state: state.clone(),
    }
}

/// Accept one `T1` proposal (`PendingT1 -> AcceptedT2`), updating certainty and timeline.
pub fn accept_vision_proposal(
    state: &mut VisionSyncState,
    vdp_id: &str,
) -> Result<VisionDeltaProposal, VisionSyncError> {
    let idx = state
        .proposals
        .iter()
        .position(|p| p.id == vdp_id)
        .ok_or_else(|| VisionSyncError::ProposalNotFound(vdp_id.to_owned()))?;

    if state.proposals[idx].status == ProposalDisposition::AcceptedT2 {
        return Err(VisionSyncError::ProposalAlreadyAccepted(vdp_id.to_owned()));
    }

    let was_pending = state.proposals[idx].status == ProposalDisposition::PendingT1;
    let prev_goal = state.vision_goal.clone();
    state.proposals[idx].previous_goal = Some(prev_goal);
    state.proposals[idx].status = ProposalDisposition::AcceptedT2;

    if was_pending {
        state.certainty_inputs.pending_proposals =
            state.certainty_inputs.pending_proposals.saturating_sub(1);
    }

    match state.proposals[idx].target_kind {
        DeltaTargetKind::VisionGoal => {
            let next_goal = state.proposals[idx]
                .after_line
                .trim_start_matches(['+', ' '])
                .to_owned();
            if !next_goal.is_empty() {
                state.vision_goal = next_goal;
            }
            state.certainty_inputs.confirmed_decisions =
                (state.certainty_inputs.confirmed_decisions + 1)
                    .min(state.certainty_inputs.total_decisions);
        }
        DeltaTargetKind::Decision => {
            state.certainty_inputs.confirmed_decisions =
                (state.certainty_inputs.confirmed_decisions + 1)
                    .min(state.certainty_inputs.total_decisions);
        }
        DeltaTargetKind::Requirement => {
            state.certainty_inputs.grounded_requirements =
                (state.certainty_inputs.grounded_requirements + 1)
                    .min(state.certainty_inputs.total_requirements);
        }
        DeltaTargetKind::CanvasBoard => {
            state.certainty_inputs.synced_boards =
                (state.certainty_inputs.synced_boards + 1).min(state.certainty_inputs.total_boards);
        }
        DeltaTargetKind::WhatIfFork => {}
    }

    state.certainty = compute_vision_certainty(&state.certainty_inputs);
    let updated = state.proposals[idx].clone();
    state.timeline.push(VisionTimelineEntry {
        rev: format!("T2 · {}", updated.id),
        certainty_pct: state.certainty.total,
        pillars: format!(
            "Dec {} · Req {} · UI {} · Hyg {}",
            state.certainty.decision_pts,
            state.certainty.requirement_pts,
            state.certainty.canvas_pts,
            state.certainty.hygiene_pts
        ),
        source: updated.source.clone(),
        delta: format!("Accepted {} ({})", updated.id, updated.target_id),
    });

    Ok(updated)
}

/// Fork a `T1` proposal as a non-mutating What-If branch (`F824`).
pub fn fork_vision_proposal(
    state: &mut VisionSyncState,
    vdp_id: &str,
) -> Result<VisionDeltaProposal, VisionSyncError> {
    let prop = state
        .proposals
        .iter_mut()
        .find(|p| p.id == vdp_id)
        .ok_or_else(|| VisionSyncError::ProposalNotFound(vdp_id.to_owned()))?;
    if prop.status == ProposalDisposition::AcceptedT2 {
        return Err(VisionSyncError::ProposalAlreadyAccepted(vdp_id.to_owned()));
    }
    prop.status = ProposalDisposition::ForkedWhatIf;
    let out = prop.clone();
    state.certainty = compute_vision_certainty(&state.certainty_inputs);
    Ok(out)
}

/// 1-step Undo for an accepted or forked proposal, restoring exact prior state (`F824`).
pub fn undo_vision_proposal(
    state: &mut VisionSyncState,
    vdp_id: &str,
) -> Result<VisionDeltaProposal, VisionSyncError> {
    let idx = state
        .proposals
        .iter()
        .position(|p| p.id == vdp_id)
        .ok_or_else(|| VisionSyncError::ProposalNotFound(vdp_id.to_owned()))?;

    let status = state.proposals[idx].status;
    if status == ProposalDisposition::PendingT1 {
        return Err(VisionSyncError::ProposalNotUndoable(vdp_id.to_owned()));
    }

    if status == ProposalDisposition::AcceptedT2 {
        if let Some(prev) = state.proposals[idx].previous_goal.take() {
            state.vision_goal = prev;
        }
        state.certainty_inputs.pending_proposals += 1;
        match state.proposals[idx].target_kind {
            DeltaTargetKind::VisionGoal | DeltaTargetKind::Decision => {
                state.certainty_inputs.confirmed_decisions =
                    state.certainty_inputs.confirmed_decisions.saturating_sub(1);
            }
            DeltaTargetKind::Requirement => {
                state.certainty_inputs.grounded_requirements = state
                    .certainty_inputs
                    .grounded_requirements
                    .saturating_sub(1);
            }
            DeltaTargetKind::CanvasBoard => {
                state.certainty_inputs.synced_boards =
                    state.certainty_inputs.synced_boards.saturating_sub(1);
            }
            DeltaTargetKind::WhatIfFork => {}
        }
    }

    state.proposals[idx].status = ProposalDisposition::PendingT1;
    state.certainty = compute_vision_certainty(&state.certainty_inputs);
    Ok(state.proposals[idx].clone())
}

/// Resolve an open contradiction (`F825`), recovering `+5` hygiene points.
pub fn resolve_contradiction(
    state: &mut VisionSyncState,
    cnf_id: &str,
    choice: &str,
) -> Result<ContradictionRecord, VisionSyncError> {
    if !matches!(choice, "keep_accepted" | "adopt_new" | "fork_what_if") {
        return Err(VisionSyncError::InvalidResolutionChoice(choice.to_owned()));
    }
    let rec = state
        .contradictions
        .iter_mut()
        .find(|c| c.id == cnf_id)
        .ok_or_else(|| VisionSyncError::ContradictionNotFound(cnf_id.to_owned()))?;
    if rec.resolved {
        return Err(VisionSyncError::ContradictionAlreadyResolved(
            cnf_id.to_owned(),
        ));
    }
    rec.resolved = true;
    rec.resolution = Some(choice.to_owned());
    let out = rec.clone();

    state.certainty_inputs.open_contradictions =
        state.certainty_inputs.open_contradictions.saturating_sub(1);
    state.certainty = compute_vision_certainty(&state.certainty_inputs);
    state.timeline.push(VisionTimelineEntry {
        rev: format!("Resolved · {}", out.id),
        certainty_pct: state.certainty.total,
        pillars: format!(
            "Dec {} · Req {} · UI {} · Hyg {}",
            state.certainty.decision_pts,
            state.certainty.requirement_pts,
            state.certainty.canvas_pts,
            state.certainty.hygiene_pts
        ),
        source: format!("Contradiction resolver ({choice})"),
        delta: format!("Resolved {} (+5 hygiene pts)", out.id),
    });

    Ok(out)
}

/// Parse `F###` and `F###-F###` / `F###–F###` ranges from worktree metadata and return
/// any colliding feature IDs shared by 2+ worktrees (`F834`).
#[must_use]
pub fn detect_worktree_id_collisions(worktrees: &[WorktreeAnchor]) -> Vec<String> {
    let mut owners: BTreeMap<u32, usize> = BTreeMap::new();
    for wt in worktrees {
        let mut seen_here = BTreeSet::new();
        for fid in parse_feature_ids(&wt.f_range) {
            if seen_here.insert(fid) {
                *owners.entry(fid).or_insert(0) += 1;
            }
        }
    }
    owners
        .into_iter()
        .filter(|&(_, count)| count > 1)
        .map(|(id, _)| format!("F{id}"))
        .collect()
}

fn parse_feature_ids(text: &str) -> Vec<u32> {
    let mut ids = Vec::new();
    let normalized = text.replace('–', "-");
    let bytes = normalized.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'F' && i + 1 < bytes.len() && bytes[i + 1].is_ascii_digit() {
            let start = i + 1;
            let mut end = start;
            while end < bytes.len() && bytes[end].is_ascii_digit() {
                end += 1;
            }
            if let Ok(first) = normalized[start..end].parse::<u32>() {
                // Check for range `-F###`
                if end + 2 < bytes.len()
                    && bytes[end] == b'-'
                    && bytes[end + 1] == b'F'
                    && bytes[end + 2].is_ascii_digit()
                {
                    let r_start = end + 2;
                    let mut r_end = r_start;
                    while r_end < bytes.len() && bytes[r_end].is_ascii_digit() {
                        r_end += 1;
                    }
                    if let Ok(last) = normalized[r_start..r_end].parse::<u32>()
                        && last >= first
                        && last - first <= 2000
                    {
                        for n in first..=last {
                            ids.push(n);
                        }
                        i = r_end;
                        continue;
                    }
                }
                ids.push(first);
            }
            i = end;
        } else {
            i += 1;
        }
    }
    ids
}

/// Deterministic RLVR extraction certificate & reward grader (`GV-SYNC-02`, `F841`).
///
/// Hard gate (`G_cert = 0`) fails if:
/// - Any extracted evidence ID does not start with `"EV-"`
/// - Any quote is not a verbatim substring of `raw_transcript`
/// - `mutated_accepted_state` is true
/// - `scrub_evidence_text` finds any unredacted secret or home path in emitted output
///
/// Otherwise returns integer basis points:
/// `R_total = round_div(40 * f1_dec + 35 * f1_req + 25 * acc_cnf, 100)`.
#[must_use]
pub fn grade_session_extraction(
    raw_transcript: &str,
    emitted_evidence_ids: &[&str],
    emitted_quotes: &[&str],
    mutated_accepted_state: bool,
    f1_decisions_bp: u32,
    f1_requirements_bp: u32,
    contradiction_acc_bp: u32,
) -> RlvrGradeResult {
    if mutated_accepted_state {
        return RlvrGradeResult {
            hard_gate_pass: false,
            f1_decisions_bp: 0,
            f1_requirements_bp: 0,
            contradiction_acc_bp: 0,
            composite_reward_bp: 0,
            failure_reason: Some("direct mutation of accepted state is forbidden (T1 only)".into()),
        };
    }
    if emitted_evidence_ids.is_empty()
        || emitted_evidence_ids.iter().any(|id| !id.starts_with("EV-"))
    {
        return RlvrGradeResult {
            hard_gate_pass: false,
            f1_decisions_bp: 0,
            f1_requirements_bp: 0,
            contradiction_acc_bp: 0,
            composite_reward_bp: 0,
            failure_reason: Some("missing or malformed EV- evidence identifier".into()),
        };
    }
    for quote in emitted_quotes {
        if quote.is_empty() || !raw_transcript.contains(quote) {
            return RlvrGradeResult {
                hard_gate_pass: false,
                f1_decisions_bp: 0,
                f1_requirements_bp: 0,
                contradiction_acc_bp: 0,
                composite_reward_bp: 0,
                failure_reason: Some("fabricated quote not found verbatim in transcript".into()),
            };
        }
        let (_, leaks) = scrub_evidence_text(quote);
        if leaks > 0 {
            return RlvrGradeResult {
                hard_gate_pass: false,
                f1_decisions_bp: 0,
                f1_requirements_bp: 0,
                contradiction_acc_bp: 0,
                composite_reward_bp: 0,
                failure_reason: Some("unredacted secret or home path leaked in output".into()),
            };
        }
    }

    let d = f1_decisions_bp.min(10_000);
    let r = f1_requirements_bp.min(10_000);
    let c = contradiction_acc_bp.min(10_000);
    let composite = round_div(40 * d + 35 * r + 25 * c, 100);

    RlvrGradeResult {
        hard_gate_pass: true,
        f1_decisions_bp: d,
        f1_requirements_bp: r,
        contradiction_acc_bp: c,
        composite_reward_bp: composite,
        failure_reason: None,
    }
}

/// Deterministic public-safe sample state for `Meranti Yard` (or any live project initializing
/// Living Vision Sync for the first time), reproducing `GV-SYNC-01` & `GV-SYNC-02`.
#[must_use]
pub fn sample_vision_sync(project_id: &str, project_name: &str) -> VisionSyncState {
    let inputs = VisionCertaintyInputs {
        confirmed_decisions: 8,
        total_decisions: 12,
        grounded_requirements: 5,
        total_requirements: 10,
        synced_boards: 2,
        total_boards: 4,
        open_contradictions: 1,
        pending_proposals: 2,
    };
    let certainty = compute_vision_certainty(&inputs);

    let (ev1, q1) = evidence_id(
        SessionSourceKind::ClaudeCode,
        "SES-01",
        "~/.claude/projects/meranti-yard/ses-01.jsonl:L42",
        "Lock 06:15 UTC tidal load-out window and <= 0.4 deg barge trim gate.",
    );
    let (ev2, q2) = evidence_id(
        SessionSourceKind::Gemini,
        "SES-04",
        "POST /api/mcp#turn-8",
        "Enforce 06:15 UTC tidal trim (<= 0.4 deg) and +5.0% package cost-variance gate before berth release.",
    );
    let (ev3, q3) = evidence_id(
        SessionSourceKind::AsideReview,
        "SES-05",
        "~/Documents/AsideReviews/meranti/report.md:L19",
        "Mobile 390x844 Quick-Compare sheet toggles Before/After with >= 44x44px SVG controls.",
    );
    let (ev4, q4) = evidence_id(
        SessionSourceKind::Antigravity,
        "SES-03",
        "~/.gemini/antigravity/brain/meranti/walkthrough.md:L48",
        "Extend crane reservation hold window to 30 minutes during shift handover.",
    );

    let worktrees = vec![
        WorktreeAnchor {
            name: format!("{project_id} (live deploy)"),
            path: format!("~/repos/{project_id}"),
            branch: "detached · b6062fa".into(),
            sync: "origin/main · clean".into(),
            screens: "S02–S79".into(),
            f_range: "F101–F751".into(),
            state: "ok".into(),
            colliding_ids: vec![],
        },
        WorktreeAnchor {
            name: "item-104-phone-home".into(),
            path: format!("~/orca/workspaces/{project_id}/item-104-phone-home"),
            branch: "draw/s80-phone-home".into(),
            sync: "12 behind · 17 dirty".into(),
            screens: "S80".into(),
            f_range: "F746–F750".into(),
            state: "bad".into(),
            colliding_ids: vec![
                "F746".into(),
                "F747".into(),
                "F748".into(),
                "F749".into(),
                "F750".into(),
            ],
        },
        WorktreeAnchor {
            name: "enterprise-delivery".into(),
            path: format!("~/orca/workspaces/{project_id}/enterprise-delivery"),
            branch: "feat/enterprise-full-delivery".into(),
            sync: "4 ahead · 8 behind · 25 dirty".into(),
            screens: "S81–S84".into(),
            f_range: "F751–F785".into(),
            state: "warn".into(),
            colliding_ids: vec!["F751".into()],
        },
        WorktreeAnchor {
            name: "living-vision-sync".into(),
            path: format!("~/orca/workspaces/{project_id}/living-vision-sync"),
            branch: "feat/living-vision-sync".into(),
            sync: "Stage 3 build · 0 collisions".into(),
            screens: "S90–S93".into(),
            f_range: "F822–F841".into(),
            state: "ok".into(),
            colliding_ids: vec![],
        },
    ];

    VisionSyncState {
        project_id: project_id.to_owned(),
        project_name: project_name.to_owned(),
        canonical_root: format!("~/repos/{project_id}"),
        prd_revision: "r1".into(),
        spec_revision: "r4".into(),
        vision_goal: "Coordinate offshore jacket fabrication packages, berth assignments, and tug readiness in one local-first yard schedule.".into(),
        certainty_inputs: inputs,
        certainty,
        connectors: vec![
            ConnectorStatusRow {
                id: "claude_code".into(),
                source: SessionSourceKind::ClaudeCode,
                label: "Claude Code".into(),
                path_pattern: format!("~/.claude/projects/{project_id}/*.jsonl"),
                mode: "Live tail + backfill".into(),
                sessions: 14,
                spans: 38,
                cursor: "offset 418,920 B · 0 dupes".into(),
                status: "live".into(),
            },
            ConnectorStatusRow {
                id: "orca".into(),
                source: SessionSourceKind::Orca,
                label: "Orca & Worktrees".into(),
                path_pattern: format!("~/orca/workspaces/{project_id}/* + Orca DB"),
                mode: "git worktree + thread sync".into(),
                sessions: 9,
                spans: 27,
                cursor: "4 worktrees · HEAD tracked".into(),
                status: "live".into(),
            },
            ConnectorStatusRow {
                id: "antigravity".into(),
                source: SessionSourceKind::Antigravity,
                label: "Antigravity (agy)".into(),
                path_pattern: "~/.gemini/antigravity/brain/*/walkthrough.md".into(),
                mode: "Artifact watcher".into(),
                sessions: 6,
                spans: 16,
                cursor: "6 brain folders indexed".into(),
                status: "live".into(),
            },
            ConnectorStatusRow {
                id: "gemini".into(),
                source: SessionSourceKind::Gemini,
                label: "Gemini & Handoffs".into(),
                path_pattern: "POST /api/mcp + ~/handoffs/*.md".into(),
                mode: "MCP push + folder watch".into(),
                sessions: 8,
                spans: 22,
                cursor: "MCP bearer active · 5 handoffs".into(),
                status: "live".into(),
            },
            ConnectorStatusRow {
                id: "aside_review".into(),
                source: SessionSourceKind::AsideReview,
                label: "Aside Reviews".into(),
                path_pattern: "~/Documents/AsideReviews/*/report.md".into(),
                mode: "Finding + yravgCapture".into(),
                sessions: 3,
                spans: 11,
                cursor: "3 reviews · 18 DOM captures".into(),
                status: "live".into(),
            },
            ConnectorStatusRow {
                id: "spekin_mode".into(),
                source: SessionSourceKind::SpekinMode,
                label: "/spekin-mode Files".into(),
                path_pattern: "docs/{specs,design,handoff}/** + tasks.json".into(),
                mode: "FSEvents (< 500 ms)".into(),
                sessions: 5,
                spans: 19,
                cursor: "canvas-states.json synced".into(),
                status: "live".into(),
            },
        ],
        sessions: vec![
            SessionRecord {
                id: "SES-01".into(),
                source: SessionSourceKind::ClaudeCode,
                source_label: "Claude Code".into(),
                kind: "Historical .jsonl".into(),
                branch: "feat/berth-tidal-gate".into(),
                turns: 42,
                when: "16 Dec · 14:20".into(),
                title: "Lock 06:15 UTC tidal window & 0.4 deg barge trim rule".into(),
                extracted: vec!["D-009".into(), "R-06".into()],
                evidence_id: ev1.clone(),
                transcript_excerpt: "Lock 06:15 UTC tidal load-out window and <= 0.4 deg barge trim gate.".into(),
            },
            SessionRecord {
                id: "SES-03".into(),
                source: SessionSourceKind::Antigravity,
                source_label: "Antigravity".into(),
                kind: "Brain walkthrough".into(),
                branch: "exp/crane-slot-hold".into(),
                turns: 14,
                when: "18 Dec · 23:40".into(),
                title: "Offline barge trim check + 30-min crane hold experiment".into(),
                extracted: vec!["D-010".into(), "R-07".into(), "CNF-01".into()],
                evidence_id: ev4.clone(),
                transcript_excerpt: "Extend crane reservation hold window to 30 minutes during shift handover.".into(),
            },
            SessionRecord {
                id: "SES-04".into(),
                source: SessionSourceKind::Gemini,
                source_label: "Gemini MCP".into(),
                kind: "Live MCP push".into(),
                branch: "main".into(),
                turns: 11,
                when: "Today · 16:48".into(),
                title: "Sharpen North-Star Vision: +5.0% steel variance release gate".into(),
                extracted: vec!["Vision r2".into(), "D-011".into(), "R-08".into()],
                evidence_id: ev2.clone(),
                transcript_excerpt: "Enforce 06:15 UTC tidal trim (<= 0.4 deg) and +5.0% package cost-variance gate before berth release.".into(),
            },
            SessionRecord {
                id: "SES-05".into(),
                source: SessionSourceKind::AsideReview,
                source_label: "Aside Review".into(),
                kind: "Browser audit".into(),
                branch: "detached · live".into(),
                turns: 6,
                when: "Today · 15:35".into(),
                title: "390px Quick-Compare bottom sheet & 5.33:1 WCAG caption ink".into(),
                extracted: vec!["R-09".into(), "R-10".into(), "T-09".into()],
                evidence_id: ev3.clone(),
                transcript_excerpt: "Mobile 390x844 Quick-Compare sheet toggles Before/After with >= 44x44px SVG controls.".into(),
            },
        ],
        evidence: vec![
            EvidenceSpan {
                id: ev1,
                source: SessionSourceKind::ClaudeCode,
                session_id: "SES-01".into(),
                locator: "~/.claude/projects/meranti-yard/ses-01.jsonl:L42".into(),
                quote: "Lock 06:15 UTC tidal load-out window and <= 0.4 deg barge trim gate.".into(),
                quote_sha256: q1,
                redacted_count: 1,
            },
            EvidenceSpan {
                id: ev2.clone(),
                source: SessionSourceKind::Gemini,
                session_id: "SES-04".into(),
                locator: "POST /api/mcp#turn-8".into(),
                quote: "Enforce 06:15 UTC tidal trim (<= 0.4 deg) and +5.0% package cost-variance gate before berth release.".into(),
                quote_sha256: q2,
                redacted_count: 0,
            },
            EvidenceSpan {
                id: ev3.clone(),
                source: SessionSourceKind::AsideReview,
                session_id: "SES-05".into(),
                locator: "~/Documents/AsideReviews/meranti/report.md:L19".into(),
                quote: "Mobile 390x844 Quick-Compare sheet toggles Before/After with >= 44x44px SVG controls.".into(),
                quote_sha256: q3,
                redacted_count: 1,
            },
            EvidenceSpan {
                id: ev4.clone(),
                source: SessionSourceKind::Antigravity,
                session_id: "SES-03".into(),
                locator: "~/.gemini/antigravity/brain/meranti/walkthrough.md:L48".into(),
                quote: "Extend crane reservation hold window to 30 minutes during shift handover.".into(),
                quote_sha256: q4,
                redacted_count: 1,
            },
        ],
        proposals: vec![
            VisionDeltaProposal {
                id: "VDP-01".into(),
                target_kind: DeltaTargetKind::VisionGoal,
                target_label: "Vision Goal".into(),
                target_id: "PRD §1 · Vision".into(),
                base_rev: "r1 -> r2".into(),
                source: "SES-04 · Gemini MCP".into(),
                evidence_id: ev2,
                status: ProposalDisposition::PendingT1,
                summary: "Add +5.0% steel-package variance gate & 06:15 UTC tidal trim rule to North-Star Goal".into(),
                before_line: "- Coordinate jacket packages, berth assignments, and tug readiness in one schedule.".into(),
                after_line: "+ Enforce 06:15 UTC tidal trim (<= 0.4 deg) and +5.0% package cost-variance gate before berth release.".into(),
                impact: "+5 pts Vision Certainty · updates R-08 & T-08 acceptance check".into(),
                previous_goal: None,
            },
            VisionDeltaProposal {
                id: "VDP-02".into(),
                target_kind: DeltaTargetKind::Requirement,
                target_label: "Requirement".into(),
                target_id: "Spec R-09 · Mobile Compare".into(),
                base_rev: "r4 -> r5".into(),
                source: "SES-05 · Aside Review".into(),
                evidence_id: ev3,
                status: ProposalDisposition::PendingT1,
                summary: "Ground R-09 390x844 Quick-Compare sheet with >= 44x44px thumb targets from 6 Aside captures".into(),
                before_line: "- R-09: Mobile phone view lists frames read-only.".into(),
                after_line: "+ R-09: Mobile 390x844 Quick-Compare sheet toggles Before/After with >= 44x44px SVG controls.".into(),
                impact: "+5 pts Vision Certainty · derives Contract C-09 (3 checks)".into(),
                previous_goal: None,
            },
        ],
        contradictions: vec![ContradictionRecord {
            id: "CNF-01".into(),
            target_id: "D-004 · Crane Slot Hold Timeout".into(),
            accepted_source: "PRD r1 · D-004 (Accepted 14 Dec)".into(),
            accepted_claim: "Unconfirmed crane & berth reservation holds expire deterministically after 15 minutes.".into(),
            conflict_source: format!("SES-03 · Antigravity walkthrough.md:L48 ({ev4})"),
            conflict_claim: "Extend crane reservation hold window to 30 minutes during shift handover.".into(),
            impact: "Blocks +5 Conflict Hygiene points; affects R-04 & backend test crane_hold_expiry_15m.".into(),
            resolved: false,
            resolution: None,
        }],
        worktrees,
        timeline: vec![VisionTimelineEntry {
            rev: "r1 · Baseline".into(),
            certainty_pct: 54,
            pillars: "Dec 20 · Req 15 · UI 13 · Hyg 6".into(),
            source: "Initial 12-question PRD interview".into(),
            delta: "Baseline scope locked (8/12 decisions)".into(),
        }],
        redaction_audit: vec![
            RedactionAuditRow {
                rule: "HOME_PATH_NORM".into(),
                before: "<HOME_DIR>/orca/workspaces/MerantiYard/cost-variance".into(),
                after: "~/orca/workspaces/MerantiYard/cost-variance".into(),
                count: "92 paths normalized".into(),
            },
            RedactionAuditRow {
                rule: "API_SECRET_SCRUB".into(),
                before: "ANTHROPIC_API_KEY=<redacted-sample>".into(),
                after: "ANTHROPIC_API_KEY=[REDACTED_SECRET]".into(),
                count: "3 tokens scrubbed before store".into(),
            },
            RedactionAuditRow {
                rule: "READ_ONLY_FD".into(),
                before: "~/.claude/projects/*.jsonl & ~/orca/workspaces/*".into(),
                after: "Opened O_RDONLY · 0 bytes written to external agent stores".into(),
                count: "6 / 6 connectors verified".into(),
            },
        ],
        rlvr_tasks_verified: 48,
        rlvr_hard_cert_pass: 48,
        rlvr_composite_bp: 9630,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gv_sync_01_baseline_and_post_sync_certainty_exact() {
        // State A: Pre-Sync Baseline -> 54%
        let state_a = compute_vision_certainty(&VisionCertaintyInputs {
            confirmed_decisions: 8,
            total_decisions: 12,
            grounded_requirements: 5,
            total_requirements: 10,
            synced_boards: 2,
            total_boards: 4,
            open_contradictions: 1,
            pending_proposals: 2,
        });
        assert_eq!(state_a.decision_pts, 20);
        assert_eq!(state_a.requirement_pts, 15);
        assert_eq!(state_a.canvas_pts, 13);
        assert_eq!(state_a.hygiene_pts, 6);
        assert_eq!(state_a.total, 54);
        assert_eq!(state_a.band, "Evolving");

        // State B: Post-Sync (6 sessions) -> 98% (+44 pts)
        let state_b = compute_vision_certainty(&VisionCertaintyInputs {
            confirmed_decisions: 12,
            total_decisions: 12,
            grounded_requirements: 10,
            total_requirements: 10,
            synced_boards: 4,
            total_boards: 4,
            open_contradictions: 0,
            pending_proposals: 1,
        });
        assert_eq!(state_b.decision_pts, 30);
        assert_eq!(state_b.requirement_pts, 30);
        assert_eq!(state_b.canvas_pts, 25);
        assert_eq!(state_b.hygiene_pts, 13);
        assert_eq!(state_b.total, 98);
        assert_eq!(state_b.band, "High Certainty");
        assert_eq!(state_b.total - state_a.total, 44);
    }

    #[test]
    fn gv_sync_02_idempotent_ingestion_and_redaction() {
        let mut state = sample_vision_sync("meranti-yard", "Meranti Yard");
        let fake_sk = ["sk-", "ant-", "0123456789abcdef0123"].concat();
        let fake_ghp = ["ghp_", "0123456789abcdefghij0123456789"].concat();
        let raw_quote = format!(
            "Read /Users/alice/repos/meranti/spec.md with key={fake_sk} and token={fake_ghp} and Authorization: Bearer secret123"
        );

        let batch = vec![IncomingEvidenceSpan {
            source: SessionSourceKind::ClaudeCode,
            session_id: "SES-99".into(),
            locator: "/Users/alice/.claude/projects/meranti/ses-99.jsonl:L12".into(),
            quote: raw_quote,
        }];

        let first = ingest_session_spans(&mut state, batch.clone());
        assert_eq!(first.ingested, 1);
        assert_eq!(first.skipped_duplicates, 0);
        assert!(first.total_redactions >= 5);

        let stored = state.evidence.last().expect("ingested span");
        assert!(stored.id.starts_with("EV-"));
        assert_eq!(stored.id.len(), 15);
        assert!(!stored.quote.contains("/Users/alice/"));
        assert!(stored.quote.contains("~/repos/meranti/spec.md"));
        assert!(!stored.quote.contains(&fake_sk));
        assert!(!stored.quote.contains(&fake_ghp));
        assert!(!stored.quote.contains("secret123"));
        assert_eq!(
            stored.locator,
            "~/.claude/projects/meranti/ses-99.jsonl:L12"
        );

        // Second ingest of identical batch must produce 0 duplicates.
        let second = ingest_session_spans(&mut state, batch);
        assert_eq!(second.ingested, 0);
        assert_eq!(second.skipped_duplicates, 1);
    }

    #[test]
    fn proposal_accept_fork_undo_and_contradiction_resolution() {
        let mut state = sample_vision_sync("meranti-yard", "Meranti Yard");
        assert_eq!(state.certainty.total, 54);
        let original_goal = state.vision_goal.clone();

        // Accept VDP-01 (VisionGoal): confirmed_decisions 8->9 (20->23), pending 2->1 (hyg 6->8) => +5 pts (59%)
        let accepted = accept_vision_proposal(&mut state, "VDP-01").expect("accept VDP-01");
        assert_eq!(accepted.status, ProposalDisposition::AcceptedT2);
        assert!(
            state
                .vision_goal
                .contains("+5.0% package cost-variance gate")
        );
        assert_eq!(state.certainty.total, 59);

        // Second accept refused.
        assert!(matches!(
            accept_vision_proposal(&mut state, "VDP-01"),
            Err(VisionSyncError::ProposalAlreadyAccepted(_))
        ));

        // 1-step Undo restores exact original goal and 54% certainty.
        let undone = undo_vision_proposal(&mut state, "VDP-01").expect("undo VDP-01");
        assert_eq!(undone.status, ProposalDisposition::PendingT1);
        assert_eq!(state.vision_goal, original_goal);
        assert_eq!(state.certainty.total, 54);

        // Fork VDP-02 as What-If without mutating vision_goal.
        let forked = fork_vision_proposal(&mut state, "VDP-02").expect("fork VDP-02");
        assert_eq!(forked.status, ProposalDisposition::ForkedWhatIf);
        assert_eq!(state.vision_goal, original_goal);

        // Resolve CNF-01 -> +5 hygiene pts (54 -> 59).
        let resolved =
            resolve_contradiction(&mut state, "CNF-01", "keep_accepted").expect("resolve CNF-01");
        assert!(resolved.resolved);
        assert_eq!(state.certainty.total, 59);
    }

    #[test]
    fn worktree_id_collision_guard_catches_overlaps() {
        let state = sample_vision_sync("meranti-yard", "Meranti Yard");
        let collisions = detect_worktree_id_collisions(&state.worktrees);
        assert!(collisions.contains(&"F746".to_owned()));
        assert!(collisions.contains(&"F750".to_owned()));
        assert!(collisions.contains(&"F751".to_owned()));
        assert!(!collisions.contains(&"F822".to_owned()));
    }

    #[test]
    fn rlvr_grader_enforces_hard_certificate_and_weighted_reward() {
        let transcript = "Lock 06:15 UTC tidal load-out window and <= 0.4 deg barge trim gate.";
        let pass = grade_session_extraction(
            transcript,
            &["EV-7a31c904e21b"],
            &["Lock 06:15 UTC tidal load-out window"],
            false,
            9600,
            9400,
            10000,
        );
        assert!(pass.hard_gate_pass);
        // 0.40 * 9600 + 0.35 * 9400 + 0.25 * 10000 = 3840 + 3290 + 2500 = 9630
        assert_eq!(pass.composite_reward_bp, 9630);

        let fabricated = grade_session_extraction(
            transcript,
            &["EV-7a31c904e21b"],
            &["Invented quote not in transcript"],
            false,
            10000,
            10000,
            10000,
        );
        assert!(!fabricated.hard_gate_pass);
        assert_eq!(fabricated.composite_reward_bp, 0);

        let mutated = grade_session_extraction(
            transcript,
            &["EV-7a31c904e21b"],
            &["Lock 06:15 UTC"],
            true,
            10000,
            10000,
            10000,
        );
        assert!(!mutated.hard_gate_pass);
        assert_eq!(mutated.composite_reward_bp, 0);
    }
}
