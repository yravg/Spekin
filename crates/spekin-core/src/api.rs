//! Typed HTTP API request and error payloads shared between `spekin-server` and `@spekin/contracts`.
//!
//! Pure data structures only (no HTTP or IO). Every type derives `ts_rs::TS`.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::{
    ArtifactRevisionRecord, AuditEntry, AuditError, BoardSnapshot, ContextChip, Contract, Evidence,
    ManifestSelection, MatrixRow, ModelSourceKind, ProjectEntry, RequiredInput, Revision,
    RunEstimate, RunTokens, SkillEdit, SkillManifest, StageId, UpdatePolicy,
};

/// Typed error body returned by `spekin-server` on 4xx/5xx responses.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ApiErrorBody {
    pub code: String,
    pub message: String,
}

/// Request body for `POST /api/projects/{id}/proposals/{pid}/reject`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RejectProposalRequest {
    pub reason: String,
}

/// Request body for `POST /api/projects/{id}/runs/estimate`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct EstimateRunRequest {
    pub min: u32,
    pub max: u32,
    pub reserve: u32,
}

/// Request body for `POST /api/projects/{id}/runs/reserve`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ReserveRunRequest {
    pub run_id: String,
    pub person_id: String,
    pub idempotency_key: String,
    pub estimate: RunEstimate,
    /// Who bills the run; Hosted when absent. Any other source holds no credits.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub source: Option<ModelSourceKind>,
}

/// Request body for `POST /api/skills/check-update`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CheckSkillUpdateRequest {
    pub old: SkillManifest,
    pub new: SkillManifest,
    pub policy: UpdatePolicy,
}

/// Request body for `POST /api/projects/{id}/revisions/{artifact}/revert` (IMP-31).
/// The earlier revision's content is written as a new revision; history is never rewritten.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RevertRevisionRequest {
    pub to: Revision,
}

/// Request body for `POST /api/projects/{id}/runs/settle` (IMP-31).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SettleRunRequest {
    pub run_id: String,
    /// Credits to charge. Not read when `tokens` is sent.
    pub actual: u32,
    /// The usage the run reported (OD-A3): the server then works out the charge.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub tokens: Option<RunTokens>,
    /// Why the charge is what it is, kept in the audit log. At most [`SETTLE_NOTE_MAX`] characters.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub note: Option<String>,
}

/// The longest note a settlement keeps.
pub const SETTLE_NOTE_MAX: usize = 200;

/// Request body for `POST /api/projects/{id}/context`.
/// When `board` is omitted, the server uses the project's seeded board snapshot.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct BuildContextRequest {
    pub chips: Vec<ContextChip>,
    #[serde(default)]
    pub board: Option<BoardSnapshot>,
}

/// Request body for `POST /api/projects/{id}/handoff/manifest`.
/// When `revisions` or `inputs` are omitted, the server uses the project's seeded records.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct BuildManifestRequest {
    pub selection: ManifestSelection,
    #[serde(default)]
    pub revisions: Option<Vec<ArtifactRevisionRecord>>,
    #[serde(default)]
    pub inputs: Option<Vec<RequiredInput>>,
}

/// The audit view served by `GET /api/projects/{id}/audit` (IMP-31).
///
/// The head hash is held by the server *apart* from the log (the lead's follow-up on #21):
/// `verify` is checked against that separate anchor, and `error` is null only when both the
/// hash chain and the head are intact. The log itself never carries its own head in this view.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AuditResponse {
    pub entries: Vec<AuditEntry>,
    /// The head hash the server keeps apart from the log.
    pub head_hash: String,
    /// Typed verify failure, or null when the chain and the separate head agree.
    pub error: Option<AuditError>,
}

/// One row of `GET /api/projects/deleted` (IMP-31): an IMP-29 entry with the
/// whole-day countdown S27 shows ("27 days left").
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct DeletedProjectView {
    pub entry: ProjectEntry,
    pub days_left: i64,
}

/// Response for `GET /api/projects/{id}/contracts` (IMP-33). The matrix carries
/// the status of every check, so a missing check is shown as `not_run`, never passed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ContractsResponse {
    pub contracts: Vec<Contract>,
    pub evidence: Vec<Evidence>,
    pub matrix: Vec<MatrixRow>,
}

/// Request body for `POST /api/skills/{id}/copy` (IMP-34).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CopySkillRequest {
    pub new_id: String,
    pub new_title: String,
}

/// Request body for `PUT /api/skills/{id}` (IMP-34). Only a user copy can be edited.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct EditSkillRequest {
    #[serde(default)]
    #[ts(optional)]
    pub title: Option<String>,
    #[serde(default)]
    #[ts(optional)]
    pub description: Option<String>,
    #[serde(default)]
    #[ts(optional)]
    pub stages: Option<Vec<StageId>>,
    #[serde(default)]
    #[ts(optional)]
    pub body: Option<String>,
}

/// Request body for `POST /api/skills/github` (IMP-34). `git_ref` is pinned to a SHA.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AddGithubSkillRequest {
    pub repo: String,
    pub path: String,
    pub git_ref: String,
    pub policy: UpdatePolicy,
}

/// Request body for `POST /api/skills/{id}/check` (IMP-34). A GitHub skill is checked
/// through the injected adapter; other kinds need a candidate `new` manifest.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SkillCheckRequest {
    #[serde(default)]
    #[ts(optional)]
    pub new: Option<SkillManifest>,
    #[serde(default)]
    #[ts(optional)]
    pub policy: Option<UpdatePolicy>,
}

/// Convert the wire edit request into the pure core edit (IMP-34).
impl From<EditSkillRequest> for SkillEdit {
    fn from(req: EditSkillRequest) -> Self {
        Self {
            title: req.title,
            description: req.description,
            stages: req.stages,
            body: req.body,
        }
    }
}
