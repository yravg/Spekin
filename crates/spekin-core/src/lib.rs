//! Spekin domain core.
//!
//! Pure functions and data types shared by the server and (through generated TypeScript)
//! the browser UI. No IO here: the server loads data and calls into this crate.
//! Field names follow the sample project (fixtures/meranti-yard.json), so the boards,
//! the app and the API read the same shapes (canvas-to-app rule 15, R-ARC-3).

pub mod api;
pub mod assets;
pub mod audit;
pub mod breakdown;
pub mod bundle;
pub mod cloud;
pub mod context;
pub mod contracts;
pub mod design_system;
pub mod frame_board;
pub mod frames;
pub mod frames_review;
pub mod genui;
pub mod github_source;
pub mod handoff;
pub mod interview;
pub mod ledger;
pub mod linked;
pub mod live;
pub mod model_source;
pub mod organise;
pub mod people;
pub mod planning;
pub mod project;
pub mod proposal;
pub mod references;
pub mod restore;
pub mod revision;
pub mod skill_library;
pub mod skills;
pub mod stage;
pub mod store;
pub mod vision_sync;

pub use api::{
    AddGithubSkillRequest, ApiErrorBody, AuditResponse, BuildContextRequest, BuildManifestRequest,
    CheckSkillUpdateRequest, ContractsResponse, CopySkillRequest, DeletedProjectView,
    EditSkillRequest, EstimateRunRequest, RejectProposalRequest, ReserveRunRequest,
    RevertRevisionRequest, SETTLE_NOTE_MAX, SettleRunRequest, SkillCheckRequest,
};
pub use assets::{ASSET_MAX_BYTES, ASSETS_MAX_BYTES, ASSETS_MAX_FILES, AssetFile};
pub use audit::{
    AuditAction, AuditEntry, AuditError, AuditEvent, AuditLog, GENESIS_HASH, head_hash, verify,
    verify_with_head,
};
pub use breakdown::{
    AcceptBreakdownRequest, AcceptedBreakdown, BreakdownError, BreakdownProposal, BreakdownView,
    StoredBreakdown, Ticket, TicketLane, accept_breakdown, contracts_from_tickets,
    propose_breakdown, propose_breakdown_for,
};
pub use bundle::{
    Bundle, BundleEntry, BundleError, BundleItem, BundleSource, BundleView, DESIGN_KEY, ExportOf,
    ExportRequest, HandoffFramework, HandoffRequest, LastExport, SealExportRequest,
    SealHandoffRequest, crc32, export_bundle, handoff_bundle, last_export, wanted_assets,
    zip_store,
};
pub use context::{
    BoardArtifact, BoardSnapshot, ContextChip, ContextItemStatus, RequestContext,
    RequestContextItem, build_context, format_token_estimate,
};
pub use contracts::{
    Check, CheckKind, Contract, ContractStatus, Evidence, EvidenceError, EvidenceResult,
    GateResult, MAX_LOG_BYTES, MatrixRow, OwnerLane, RecordEvidenceRequest, RunChecksRequest,
    StoredContracts, check_status, contracts_for_stage, contracts_from_spec, contracts_stages,
    gate, matrix, sample_contracts, sample_evidence, sample_matrix, status,
};
pub use design_system::{
    AcceptDesignRequest, AcceptedDesign, ChooseTokenRequest, DESIGN_ARTIFACT, DESIGN_FILE,
    DesignError, DesignRequest, DesignToken, DesignTokenView, DesignView, DraftChoice, DraftMark,
    TokenState, accept_design, choose_token, design_view, parse_tokens,
};
pub use frame_board::{
    BoardError, Capture, DesignBoard, FrameGroup, ShareGrant, ShareScope, WebCaptureFrame,
    WebCaptureItem, WebCaptureRect, capture_page, context_block, find_active_share, find_share,
    group_frames, issue_share, issue_share_with_expiry, move_group, parse_web_capture,
    remember_capture, rename_group, revoke_share, set_collapsed, take_context,
    web_capture_to_frame,
};
pub use frames::{
    AcceptFrameRequest, FRAME_MAX_BYTES, FRAME_PATH_MAX, FrameError, FrameRevisions, FramesView,
    RejectFrameRequest, RevertFrameRequest, accept_frame, frame_key, frame_path, is_take_path,
    reject_frame, revert_frame,
};
pub use frames_review::{
    AGENT, Anchor, CarryMarksRequest, Comment, CommentKind, FrameFacts, FramePair, Mark, MarkKind,
    MarkPatch, NewMarkRequest, NewPairRequest, NewThreadRequest, PairLabels, PairSide,
    PairSideKind, PairSuggestion, PlaceRequest, REVIEW_ITEMS_MAX, REVIEW_LABEL_MAX,
    REVIEW_TEXT_MAX, ReplyRequest, ReviewError, ReviewView, Thread, ThreadStatus,
};
pub use genui::{
    AllowedActionKind, ChecklistItem, ChecklistStatus, ComparisonOption, GenUiAction, GenUiCard,
    GenUiFamily, GenUiValidation, Provenance, QuestionOption, RejectionReason, validate_genui,
    validate_genui_json,
};
pub use github_source::{
    BundleFile, GitHubRepo, GitHubSourceError, LicenseFile, MAX_BUNDLE_BYTES, MAX_FILE_BYTES,
    MAX_FILES, PinnedSource, SkillBundle, assemble_bundle, build_notice, check_bundle_limits,
    is_license_path, join_relative, license_from, listed_files, parse_github_repo, plan_updates,
    skill_md_path,
};
pub use handoff::{
    ArtifactRevisionRecord, ArtifactRevisionState, Manifest, ManifestArtifact, ManifestAsset,
    ManifestError, ManifestExclusion, ManifestInput, ManifestInputStatus, ManifestLink,
    ManifestLinkReason, ManifestSelection, ManifestSelectionItem, RequiredInput, build_manifest,
    sha256_hex,
};
pub use interview::{
    AcceptPrdRequest, AnswerInterviewRequest, GeneratePrdRequest, InterviewAnswer, InterviewError,
    InterviewPhase, InterviewQuestion, InterviewState, MAX_INTERVIEW_QUESTIONS, PrdDraft,
    PrdSection, StartInterviewRequest, accept_prd, back_to_interview,
    build_decisions_from_interview, build_pitch_from_prd, build_prd, build_spec_draft_from_prd,
    extract_attached_references, interview_stages, next_question_for, record_answer,
    start_interview,
};
pub use ledger::{
    CRIT_THRESHOLD_PCT, Ledger, LedgerCaps, LedgerEntry, LedgerEntryKind, LedgerError,
    OutsideUsage, Reservation, ReservationStatus, RunEstimate, RunTokens, Settlement,
    TOKENS_PER_CREDIT, UsageSeverity, UsageSnapshot, WARN_THRESHOLD_PCT, estimate, severity_for,
    usage_credits,
};
pub use linked::{
    AutodeployActionResult, AutodeployCommands, AutodeployGitInfo, AutodeployHealth,
    AutodeployLogsView, AutodeployRunRequest, AutodeployStatusView, DEPLOY_STAGE, FileContentView,
    FilesResponse, FolderPick, FolderPicker, GitAction, GitCommitRequest, GitFile, GitPushRequest,
    GitStatus, LINKED_STAGE_ORDER, LinkCreateRequest, LinkDetail, LinkSummary, LinkUpdateRequest,
    LinkedAutodeploy, LinkedEntry, LinkedHosting, LinkedProject, LinkedRelease, LinkedStage,
    LinkedTaskFile, LinkedTaskItem, LinksResponse, NameCandidate, NameSuggestion, OutgoingCommit,
    OutgoingResponse, PushRefusal, PushUpstream, ReleasesResponse, RelinkRequest, SITE_DOWN,
    SITE_NOT_SET, SITE_SLOW, SITE_UP, SLOW_AFTER_MS, SiteOverrideRequest, SiteStatusView,
    TASK_FILE_NAMES, UnlinkResponse, assign_stages, classify_site, clear_site_override,
    default_current_stage, detect_hosting, effective_site_status, is_task_file, link_id,
    link_summary, move_to_deploy_on_release, name_candidates, owner_sets_hosting, parse_outgoing,
    parse_task_items, plan_push, refresh_hosting, release_version, releases_from_tags,
    roots_after_relink, same_repository, scrub_home_paths, set_site_override,
    site_status_without_check, stage_of_path,
};
pub use live::{
    CheckProjectRequest, IDEA_MAX_CHARS, IDEA_MIN_CHARS, InitProjectRequest,
    LinkProjectFolderRequest, LiveProjectError, LiveProjectView, NAME_MAX_CHARS, ProjectDomain,
    ProjectDraft, ProjectRecord, check_project, is_project_id, new_project_record,
    new_project_state,
};
pub use model_source::{
    ApiKeyStatus, CapabilityCheckResult, CapabilityError, CapabilityRegistry, ConnectorStatus,
    JobRequirements, LocalCliSource, ModelAvailability, ModelCapability, ModelSource,
    ModelSourceKind, PricePerUnit,
};
pub use organise::{
    ORGANISE_COMMIT_MESSAGE, ORGANISE_EXCLUDED_DIRS, OrganiseApplyRequest, OrganiseDiff,
    OrganiseFinding, OrganiseGate, OrganiseGit, OrganiseInput, OrganiseJob, OrganiseMove,
    OrganiseMoveRef, OrganiseRevertRequest, OrganiseScan, OrganiseStep, OrganiseTiles,
    OrganiseTreeEntry, detect_gate, import_sites, is_code_file, is_commit_id, organise_excluded,
    plan_organise, resolve_import, rewrite_imports, suspect_move, unresolved_imports,
};
pub use planning::{
    ARTIFACT_MAX_BYTES, AcceptArtifactRequest, AcceptedArtifact, PlanningArtifact, PlanningError,
    PlanningReport, PlanningView, accept_artifact, design_stage, planning_stages,
};
pub use project::{Fixture, FixtureError, Project};
pub use proposal::{Hunk, Proposal, ProposalError, Rejection, accept, reject, revert};
pub use references::{
    AddReferenceRequest, ImageType, Intake, ListedReference, REFERENCE_BATCH_MAX, REFERENCE_DIR,
    REFERENCE_KEEP_DAYS, REFERENCE_MAX_BYTES, Reference, ReferenceError, ReferencesView,
    RemoveReferenceRequest, check_reference, is_expired, reference_days_left,
};
pub use restore::{
    ProjectEntry, RESTORE_WINDOW_DAYS, RestoreError, SECONDS_PER_DAY, Timestamp, WINDOW_SECONDS,
    days_left, delete, purge_due, restore, window_close,
};
pub use revision::Revision;
pub use skill_library::{
    DiffLine, DiffOp, HeldUpdate, LibrarySkill, SkillEdit, SkillHistoryAction, SkillHistoryEntry,
    SkillLibrary, SkillLibraryError, SkillSourceInfo, SkillSourceKind, SkillUpdateOutcome,
    SkillsResponse,
};
pub use skills::{
    AllowedContext, ContextItem, HoldReason, SkillError, SkillManifest, SkillSource, UpdateCheck,
    UpdateDecision, UpdatePolicy, check_update, classify_update, enforce, parse_skill_md,
};
pub use stage::{Stage, StageId, StageTone};
pub use store::{MemoryStore, ProjectState, Store, StoreError, StoreSeed};
pub use vision_sync::{
    ConnectorStatusRow, ContradictionRecord, DeltaTargetKind, EvidenceSpan, IncomingEvidenceSpan,
    ProposalDisposition, RedactionAuditRow, ResolveContradictionRequest, RlvrGradeResult,
    ScanSessionsRequest, ScanSessionsResult, SessionRecord, SessionSourceKind,
    VisionCertaintyBreakdown, VisionCertaintyInputs, VisionDeltaProposal, VisionSyncError,
    VisionSyncState, VisionTimelineEntry, WorktreeAnchor, accept_vision_proposal,
    compute_vision_certainty, detect_worktree_id_collisions, evidence_id, fork_vision_proposal,
    grade_session_extraction, ingest_session_spans, resolve_contradiction, round_div,
    sample_vision_sync, scrub_evidence_text, undo_vision_proposal,
};
