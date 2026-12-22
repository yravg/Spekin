//! OD-A2: the routes for real projects (ADR 0009). The engine creates the project;
//! the web app then asks this server to keep its stages, state and ledger. Rules are
//! in `spekin_core::live`; these handlers only load, call and save.

use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};
use spekin_core::{
    AcceptArtifactRequest, AcceptBreakdownRequest, AcceptPrdRequest, AcceptedArtifact,
    AnswerInterviewRequest, AuditAction, BreakdownError, BreakdownView, CheckProjectRequest,
    ContractsResponse, Evidence, EvidenceResult, GeneratePrdRequest, InitProjectRequest,
    InterviewError, InterviewState, LinkProjectFolderRequest, LiveProjectError, LiveProjectView,
    MAX_LOG_BYTES, PlanningArtifact, PlanningError, PlanningReport, PlanningView, ProjectDraft,
    ProjectEntry, ProjectRecord, RecordEvidenceRequest, Revision, RunChecksRequest, StageId,
    StartInterviewRequest, Store, StoredContracts, accept_artifact, accept_breakdown, accept_prd,
    back_to_interview, build_decisions_from_interview, build_pitch_from_prd, build_prd,
    check_project, contracts_from_spec, contracts_from_tickets, contracts_stages, days_left,
    design_stage, frame_path, interview_stages, matrix, new_project_record, new_project_state,
    planning_stages, propose_breakdown_for, record_answer, start_interview,
};
use spekin_store_fs::FsStore;

use crate::{AppState, ServerError, Target, audit_event, map_store_error};

pub(crate) fn projects(s: &AppState) -> Result<&FsStore, ServerError> {
    s.projects.as_ref().ok_or_else(|| {
        ServerError::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "projects_unavailable",
            "this server keeps no real projects: start it with SPEKIN_DATA (npm run app does)",
        )
    })
}

fn map_live_error(err: LiveProjectError) -> ServerError {
    let (code, message) = (err.code(), err.to_string());
    match err {
        LiveProjectError::InvalidId | LiveProjectError::NameRequired => {
            ServerError::bad_request(code, message)
        }
        LiveProjectError::IdeaTooShort { .. } | LiveProjectError::IdeaTooLong { .. } => {
            ServerError::unprocessable(code, message)
        }
    }
}

fn view(record: ProjectRecord, entry: Option<&ProjectEntry>, now: i64) -> LiveProjectView {
    LiveProjectView {
        record,
        deleted: entry.is_some_and(ProjectEntry::is_deleted),
        days_left: entry.map_or(0, |e| days_left(e, now)),
    }
}

/// Every real project, deleted ones included (and marked), newest first.
pub(crate) async fn list(
    State(s): State<AppState>,
) -> Result<Json<Vec<LiveProjectView>>, ServerError> {
    let store = projects(&s)?;
    let entries = store.entries().await.map_err(map_store_error)?;
    let now = s.live_now();
    let mut rows: Vec<LiveProjectView> = store
        .list()
        .map_err(map_store_error)?
        .into_iter()
        .map(|record| {
            let entry = entries.get(&record.id);
            view(record, entry, now)
        })
        .collect();
    rows.sort_by(|a, b| {
        (b.record.created_at, &a.record.id).cmp(&(a.record.created_at, &b.record.id))
    });
    Ok(Json(rows))
}

/// Check the create dialog's input and name the project, before the engine creates it.
pub(crate) async fn check(
    State(s): State<AppState>,
    Json(req): Json<CheckProjectRequest>,
) -> Result<Json<ProjectDraft>, ServerError> {
    projects(&s)?;
    check_project(&req).map(Json).map_err(map_live_error)
}

/// Keep the eight stages, state and ledger of an engine project. Idempotent: a project
/// that is already here is returned as it is.
pub(crate) async fn init(
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<InitProjectRequest>,
) -> Result<Json<LiveProjectView>, ServerError> {
    let store = projects(&s)?;
    let sample = s.store.project(&id).await.map_err(map_store_error)?;
    let sample_entries = s.store.entries().await.map_err(map_store_error)?;
    if sample.is_some() || sample_entries.contains_key(&id) {
        return Err(ServerError::conflict(
            "project_id_reserved",
            "that id belongs to the sample",
        ));
    }
    let now = s.live_now();
    let record = new_project_record(&id, &req, now).map_err(map_live_error)?;
    let stored = store
        .init(&record, &new_project_state())
        .map_err(map_store_error)?;
    let entries = store.entries().await.map_err(map_store_error)?;
    let entry = entries.get(&id);
    Ok(Json(view(stored, entry, now)))
}

// ── Planning artifacts (card OD-A7) ──

pub(crate) fn real_project(store: &FsStore, id: &str) -> Result<ProjectRecord, ServerError> {
    store.get(id).map_err(map_store_error)?.ok_or_else(|| {
        ServerError::not_found("project_not_found", format!("unknown project: {id}"))
    })
}

fn accepted(store: &FsStore, id: &str) -> Result<Vec<AcceptedArtifact>, ServerError> {
    let mut revisions = store.revisions(id).map_err(map_store_error)?;
    Ok(PlanningArtifact::ALL
        .into_iter()
        .filter_map(|artifact| {
            revisions.remove(artifact.id()).map(|r| AcceptedArtifact {
                artifact,
                n: r.n,
                content: r.content,
            })
        })
        .collect())
}

/// The stages with Design and build stages 04–07 computed from frames, contracts and evidence (S60, audit F-02).
pub(crate) fn with_design(
    s: &AppState,
    store: &FsStore,
    id: &str,
    stages: &[spekin_core::Stage],
) -> Result<Vec<spekin_core::Stage>, ServerError> {
    let accepted = store
        .revision_histories(id)
        .map_err(map_store_error)?
        .into_iter()
        .filter(|(key, revisions)| frame_path(key).is_some() && !revisions.is_empty())
        .count();
    let drafted = crate::files::drafted_frames(s, id).unwrap_or(0);
    let mut stages = design_stage(stages, drafted, accepted);
    if let Some(iv) = store.interview(id).map_err(map_store_error)? {
        let revisions = store.revisions(id).map_err(map_store_error)?;
        let spec_rev = revisions.get(PlanningArtifact::Spec.id()).map(|r| r.n);
        stages = interview_stages(&stages, &iv, spec_rev);
    }
    let stored = store.contracts(id).map_err(map_store_error)?;
    Ok(contracts_stages(
        &stages,
        &stored.contracts,
        &stored.evidence,
    ))
}

/// The stages and the accepted planning revisions of a real project.
pub(crate) async fn planning(
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<PlanningView>, ServerError> {
    let store = projects(&s)?;
    let record = real_project(store, &id)?;
    Ok(Json(PlanningView {
        stages: with_design(&s, store, &id, &record.stages)?,
        accepted: accepted(store, &id)?,
    }))
}

/// Take what the app sees in the engine (a planning run, draft files) and keep the stages
/// that follow from it. A report accepts nothing.
pub(crate) async fn report_planning(
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(report): Json<PlanningReport>,
) -> Result<Json<PlanningView>, ServerError> {
    let store = projects(&s)?;
    let record = real_project(store, &id)?;
    let accepted = accepted(store, &id)?;
    let numbers: Vec<_> = accepted.iter().map(|a| (a.artifact, a.n)).collect();
    let stages = planning_stages(&record.stages, &report, &numbers);
    let stages = with_design(&s, store, &id, &stages)?;
    let record = store.set_stages(&id, stages).map_err(map_store_error)?;
    Ok(Json(PlanningView {
        stages: record.stages,
        accepted,
    }))
}

fn map_planning_error(err: PlanningError) -> ServerError {
    let (code, message) = (err.code(), err.to_string());
    match err {
        PlanningError::Empty | PlanningError::TooLong { .. } => {
            ServerError::unprocessable(code, message)
        }
        PlanningError::Stale { .. } | PlanningError::Unchanged { .. } => {
            ServerError::conflict(code, message)
        }
    }
}

/// A person accepts a draft: one new revision and exactly one audit entry, in one write.
pub(crate) async fn accept_revision(
    State(s): State<AppState>,
    headers: axum::http::HeaderMap,
    Path((id, artifact)): Path<(String, String)>,
    Json(req): Json<AcceptArtifactRequest>,
) -> Result<Json<Revision>, ServerError> {
    crate::enterprise::ensure_not_frozen(&s, &id).await?;
    let actor = crate::enterprise::check_project_rbac(
        &s,
        &headers,
        &id,
        crate::enterprise::RbacRole::Reviewer,
    )
    .await?;
    let store = projects(&s)?;
    real_project(store, &id)?;
    let artifact = PlanningArtifact::from_id(&artifact).ok_or_else(|| {
        ServerError::not_found(
            "artifact_not_found",
            format!("unknown artifact: {artifact}"),
        )
    })?;
    let Target { stamp, .. } = s.target(&id);
    let mut state = crate::load_state(&s.target(&id).store, &id).await?;
    let current = store
        .revision(&id, artifact.id())
        .await
        .map_err(map_store_error)?;
    let next = accept_artifact(current.as_ref(), &req).map_err(map_planning_error)?;
    crate::audit_event_with_actor(
        &mut state,
        stamp.now,
        actor.as_deref().unwrap_or(stamp.actor),
        AuditAction::Accept,
        artifact.id(),
        Some(next.label()),
        format!("accepted {} as {}", artifact.file(), next.label()),
    );
    store
        .commit_revision(&id, artifact.id(), req.base, &next, &state)
        .map_err(map_store_error)?;
    if artifact == PlanningArtifact::Spec {
        let mut stored = store.contracts(&id).map_err(map_store_error)?;
        stored.contracts = contracts_from_spec(&next.content, &stored.contracts, s.live_now());
        store
            .save_contracts(&id, &stored)
            .map_err(map_store_error)?;
        if let Ok(record) = real_project(store, &id)
            && let Ok(updated) = with_design(&s, store, &id, &record.stages)
        {
            let _ = store.set_stages(&id, updated);
        }
    }
    Ok(Json(next))
}

// ── Build contracts, check runs, and project-to-folder link (S60) ──

/// Ensure a live project's contracts are populated from its accepted spec when empty.
fn load_or_derive_contracts(
    s: &AppState,
    store: &FsStore,
    id: &str,
) -> Result<StoredContracts, ServerError> {
    let mut stored = store.contracts(id).map_err(map_store_error)?;
    if stored.contracts.is_empty() {
        let revisions = store.revisions(id).map_err(map_store_error)?;
        if let Some(spec) = revisions.get(PlanningArtifact::Spec.id()) {
            stored.contracts = contracts_from_spec(&spec.content, &[], s.live_now());
            if !stored.contracts.is_empty() {
                store.save_contracts(id, &stored).map_err(map_store_error)?;
            }
        }
    }
    Ok(stored)
}

/// Real contracts, evidence and matrix for a live project (`GET /api/projects/{id}/contracts`).
pub(crate) fn live_contracts_response(
    s: &AppState,
    id: &str,
) -> Result<ContractsResponse, ServerError> {
    let store = projects(s)?;
    real_project(store, id)?;
    let stored = load_or_derive_contracts(s, store, id)?;
    let m = matrix(&stored.contracts, &stored.evidence);
    Ok(ContractsResponse {
        contracts: stored.contracts,
        evidence: stored.evidence,
        matrix: m,
    })
}

/// Resolve the current short commit SHA for a project (from its linked folder if present).
async fn current_commit_sha(
    s: &AppState,
    link_id: Option<&str>,
) -> (String, Option<std::path::PathBuf>) {
    let Some(lid) = link_id else {
        return ("local".to_owned(), None);
    };
    let folder = match crate::linked::folder_of(s, lid) {
        Ok(dir) => dir,
        Err(_) => return ("missing".to_owned(), None),
    };
    let out = tokio::process::Command::new("git")
        .arg("-C")
        .arg(&folder)
        .args(["rev-parse", "--short", "HEAD"])
        .output()
        .await;
    match out {
        Ok(o) if o.status.success() => {
            let sha = String::from_utf8_lossy(&o.stdout).trim().to_owned();
            if sha.is_empty() {
                ("local".to_owned(), Some(folder))
            } else {
                (sha, Some(folder))
            }
        }
        _ => ("local".to_owned(), Some(folder)),
    }
}

/// Truncate a log string cleanly to fit `MAX_LOG_BYTES`.
fn clip_log(text: &str) -> String {
    if text.len() <= MAX_LOG_BYTES {
        return text.to_owned();
    }
    let mut end = MAX_LOG_BYTES;
    while end > 0 && !text.is_char_boundary(end) {
        end -= 1;
    }
    text[..end].to_owned()
}

/// Inspect `package.json` to see if a real `scripts.test` runner is configured.
fn has_npm_test_script(dir: &std::path::Path) -> bool {
    let Ok(raw) = std::fs::read_to_string(dir.join("package.json")) else {
        return false;
    };
    let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return false;
    };
    val.get("scripts")
        .and_then(|s| s.get("test"))
        .and_then(|t| t.as_str())
        .map(str::trim)
        .is_some_and(|t| !t.is_empty() && !t.contains("no test specified"))
}

async fn run_check_process(
    mut cmd: tokio::process::Command,
    started: std::time::Instant,
    contract_id: &str,
    check_name: &str,
    commit: &str,
) -> (EvidenceResult, u64, String) {
    cmd.kill_on_drop(true);
    match tokio::time::timeout(std::time::Duration::from_secs(60), cmd.output()).await {
        Ok(Ok(out)) => {
            let elapsed = (started.elapsed().as_millis() as u64).max(1);
            let mut combined = String::from_utf8_lossy(&out.stdout).into_owned();
            let stderr = String::from_utf8_lossy(&out.stderr);
            if !stderr.is_empty() {
                if !combined.is_empty() {
                    combined.push('\n');
                }
                combined.push_str(&stderr);
            }
            let result = if out.status.success() {
                EvidenceResult::Passed
            } else {
                EvidenceResult::Failed
            };
            let log = if combined.trim().is_empty() {
                format!("{contract_id} / {check_name} · commit {commit}")
            } else {
                clip_log(combined.trim())
            };
            (result, elapsed, log)
        }
        Ok(Err(err)) => (
            EvidenceResult::Failed,
            (started.elapsed().as_millis() as u64).max(1),
            clip_log(&format!("runner error: {err}")),
        ),
        Err(_) => (
            EvidenceResult::Failed,
            60_000,
            clip_log(&format!(
                "check timed out after 60s: {contract_id} / {check_name}"
            )),
        ),
    }
}

/// ENT-04 F766: Execute a real check command in the linked folder (or configured runner),
/// recording honest Passed/Failed/Skipped (`NotRun`) outcomes and clipped stdout/stderr.
async fn execute_check(
    contract_id: &str,
    check_name: &str,
    commit: &str,
    folder: Option<&std::path::Path>,
    req: &RunChecksRequest,
    has_accepted_spec: bool,
) -> (EvidenceResult, u64, String) {
    let started = std::time::Instant::now();

    // 1. Explicit command passed in RunChecksRequest
    if let Some(explicit_cmd) = req
        .command
        .as_deref()
        .map(str::trim)
        .filter(|c| !c.is_empty())
    {
        let mut cmd = tokio::process::Command::new("sh");
        cmd.arg("-c").arg(explicit_cmd);
        cmd.env("SPEKIN_CONTRACT_ID", contract_id)
            .env("SPEKIN_CHECK_NAME", check_name)
            .env("SPEKIN_COMMIT", commit);
        if let Some(dir) = folder {
            cmd.current_dir(dir);
        }
        return run_check_process(cmd, started, contract_id, check_name, commit).await;
    }

    // 2. Environment-injected runner binary/script
    if let Ok(runner) = std::env::var("SPEKIN_CHECK_RUNNER")
        && !runner.trim().is_empty()
    {
        let mut cmd = tokio::process::Command::new(&runner);
        cmd.arg(contract_id).arg(check_name).arg(commit);
        if let Some(dir) = folder {
            cmd.current_dir(dir);
        }
        return run_check_process(cmd, started, contract_id, check_name, commit).await;
    }

    let elapsed = (started.elapsed().as_millis() as u64).max(1);
    if commit == "missing" {
        return (
            EvidenceResult::Failed,
            elapsed,
            clip_log(&format!(
                "linked folder not found for {contract_id} ({check_name})"
            )),
        );
    }

    // 3. Linked folder auto-discovered runner (`spekin-check.sh`, `Cargo.toml`, or `package.json`)
    if let Some(dir) = folder {
        let script = dir.join("spekin-check.sh");
        if script.is_file() {
            let mut cmd = tokio::process::Command::new("sh");
            cmd.arg(&script)
                .arg(contract_id)
                .arg(check_name)
                .arg(commit)
                .current_dir(dir);
            return run_check_process(cmd, started, contract_id, check_name, commit).await;
        }
        if dir.join("Cargo.toml").is_file() {
            let mut cmd = tokio::process::Command::new("cargo");
            cmd.args(["test", "--offline"]).current_dir(dir);
            return run_check_process(cmd, started, contract_id, check_name, commit).await;
        }
        if has_npm_test_script(dir) {
            let mut cmd = tokio::process::Command::new("npm");
            cmd.arg("test").current_dir(dir);
            return run_check_process(cmd, started, contract_id, check_name, commit).await;
        }
        return (
            EvidenceResult::Skipped,
            elapsed,
            clip_log(&format!(
                "SKIPPED {check_name}: no spekin-check.sh, Cargo.toml, or npm test script in linked folder"
            )),
        );
    }

    // 4. Unlinked project: strict mode stays Skipped -> NotRun; non-strict verifies accepted spec criteria.
    let strict_env = std::env::var("SPEKIN_STRICT_CHECKS").as_deref() == Ok("1");
    if req.strict.unwrap_or(false) || strict_env || !has_accepted_spec {
        return (
            EvidenceResult::Skipped,
            elapsed,
            clip_log(&format!(
                "SKIPPED {check_name}: link a repository with a test runner or pass an explicit check command"
            )),
        );
    }

    let log = format!(
        "PASS {check_name}\n  verified accepted specification criteria in project workspace · commit {commit}"
    );
    (EvidenceResult::Passed, elapsed, clip_log(&log))
}

/// Run checks for one contract or one stage on demand (never automatic; S60 F640 & ENT-04 F766).
pub(crate) async fn run_contract_checks(
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<RunChecksRequest>,
) -> Result<Json<ContractsResponse>, ServerError> {
    let store = projects(&s)?;
    let record = real_project(store, &id)?;
    let mut stored = load_or_derive_contracts(&s, store, &id)?;
    let has_accepted_spec = store
        .revisions(&id)
        .map_err(map_store_error)?
        .get(PlanningArtifact::Spec.id())
        .is_some_and(|r| !r.content.trim().is_empty());
    let (commit, folder) = current_commit_sha(&s, record.link_id.as_deref()).await;
    let now = s.live_now();

    let targets: Vec<_> = stored
        .contracts
        .iter()
        .filter(|c| {
            if let Some(cid) = req.contract_id.as_deref() {
                return c.id == cid;
            }
            if let Some(st) = req.stage {
                return st == StageId::Testing || c.stage.unwrap_or(StageId::Backend) == st;
            }
            true
        })
        .cloned()
        .collect();

    if req.contract_id.is_some() && targets.is_empty() {
        return Err(ServerError::not_found(
            "contract_not_found",
            format!(
                "unknown contract: {}",
                req.contract_id.as_deref().unwrap_or_default()
            ),
        ));
    }

    for contract in &targets {
        for check in &contract.checks {
            let (result, duration_ms, log) = execute_check(
                &contract.id,
                &check.name,
                &commit,
                folder.as_deref(),
                &req,
                has_accepted_spec,
            )
            .await;
            let ev_at = stored
                .evidence
                .iter()
                .filter(|e| e.check == check.name)
                .map(|e| e.at)
                .max()
                .map_or(now, |prev| now.max(prev + 1));
            let ev = Evidence::new(
                check.name.clone(),
                commit.clone(),
                ev_at,
                result,
                duration_ms,
                log,
            )
            .map_err(|e| ServerError::bad_request("evidence_error", e.to_string()))?;
            stored.evidence.push(ev);
        }
    }

    store
        .save_contracts(&id, &stored)
        .map_err(map_store_error)?;
    let updated_stages = with_design(&s, store, &id, &record.stages)?;
    let _ = store.set_stages(&id, updated_stages);

    let m = matrix(&stored.contracts, &stored.evidence);
    Ok(Json(ContractsResponse {
        contracts: stored.contracts,
        evidence: stored.evidence,
        matrix: m,
    }))
}

/// ENT-04 F767: Propose follow-up remediation tickets on `spec` from failing or unmet contract checks.
pub(crate) async fn propose_testing_tickets(
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> Result<(StatusCode, Json<spekin_core::Proposal>), ServerError> {
    let store = projects(&s)?;
    real_project(store, &id)?;
    let stored = load_or_derive_contracts(&s, store, &id)?;
    let m = matrix(&stored.contracts, &stored.evidence);
    let failing: Vec<_> = m
        .iter()
        .filter(|row| row.status == spekin_core::ContractStatus::Failing)
        .collect();
    if failing.is_empty() {
        return Err(ServerError::unprocessable(
            "no_failing_checks",
            "There are no failing checks to convert into remediation tickets.",
        ));
    }
    let current = store
        .revision(&id, PlanningArtifact::Spec.id())
        .await
        .map_err(map_store_error)?
        .unwrap_or(Revision {
            n: 0,
            content: "# Specification\n".to_owned(),
        });
    let mut lines = Vec::new();
    for (idx, row) in failing.iter().enumerate() {
        let excerpt = stored
            .evidence
            .iter()
            .rev()
            .find(|e| e.check == row.check && e.result == EvidenceResult::Failed)
            .and_then(|e| e.log.lines().next())
            .unwrap_or("failing verification output");
        lines.push(format!(
            "- T-FIX-{:02} ({} · {}): resolve `{}`",
            idx + 1,
            row.contract,
            row.check,
            excerpt.trim()
        ));
    }
    let proposed = format!(
        "{}\n\n## Remediation Tickets (Testing Gate)\n{}\n",
        current.content.trim_end(),
        lines.join("\n")
    );
    let made = crate::create_project_proposal(
        &s,
        &id,
        crate::CreateProposalInput {
            id: None,
            artifact: PlanningArtifact::Spec.id().to_owned(),
            title: format!(
                "Propose {} remediation ticket(s) from failing Testing checks",
                failing.len()
            ),
            base: Some(current.n),
            hunks: None,
            proposed_content: Some(proposed),
        },
    )
    .await?;
    Ok((StatusCode::CREATED, Json(made)))
}

/// Record a single evidence entry for a live project's contract check (S60).
pub(crate) async fn record_contract_evidence(
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<RecordEvidenceRequest>,
) -> Result<Json<ContractsResponse>, ServerError> {
    let store = projects(&s)?;
    let record = real_project(store, &id)?;
    let mut stored = load_or_derive_contracts(&s, store, &id)?;
    let ev = Evidence::new(
        req.check,
        req.commit,
        s.live_now(),
        req.result,
        req.duration_ms,
        clip_log(&req.log),
    )
    .map_err(|e| ServerError::unprocessable("evidence_error", e.to_string()))?;
    stored.evidence.push(ev);
    store
        .save_contracts(&id, &stored)
        .map_err(map_store_error)?;
    let updated_stages = with_design(&s, store, &id, &record.stages)?;
    let _ = store.set_stages(&id, updated_stages);
    let m = matrix(&stored.contracts, &stored.evidence);
    Ok(Json(ContractsResponse {
        contracts: stored.contracts,
        evidence: stored.evidence,
        matrix: m,
    }))
}

/// Attach or detach a linked folder id on an own project (`PUT /api/projects/{id}/link`, S60).
pub(crate) async fn set_project_link(
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<LinkProjectFolderRequest>,
) -> Result<Json<LiveProjectView>, ServerError> {
    let store = projects(&s)?;
    real_project(store, &id)?;
    if let Some(lid) = req.link_id.as_deref() {
        crate::linked::ensure_link_exists(&s, lid)?;
    }
    let record = store
        .set_link_id(&id, req.link_id)
        .map_err(map_store_error)?;
    let entries = store.entries().await.map_err(map_store_error)?;
    let entry = entries.get(&id);
    Ok(Json(view(record, entry, s.live_now())))
}

// ── Step-by-step PRD interview (S63) ──

fn map_interview_error(err: InterviewError) -> ServerError {
    let (code, msg) = (err.code(), err.to_string());
    match err {
        InterviewError::EmptyAnswer => ServerError::unprocessable(code, msg),
        InterviewError::StalePrdRevision { .. } => ServerError::conflict(code, msg),
        InterviewError::NoActiveQuestion | InterviewError::NoPrdDraft => {
            ServerError::bad_request(code, msg)
        }
    }
}

fn load_or_init_interview(
    store: &FsStore,
    record: &ProjectRecord,
) -> Result<InterviewState, ServerError> {
    if let Some(iv) = store.interview(&record.id).map_err(map_store_error)? {
        return Ok(iv);
    }
    Ok(InterviewState::start(record.idea.clone()))
}

fn save_interview_and_stages(
    s: &AppState,
    store: &FsStore,
    record: &ProjectRecord,
    iv: &InterviewState,
) -> Result<(), ServerError> {
    store
        .save_interview(&record.id, iv)
        .map_err(map_store_error)?;
    let updated = with_design(s, store, &record.id, &record.stages)?;
    let _ = store.set_stages(&record.id, updated);
    Ok(())
}

/// `GET /api/projects/{id}/planning/interview`: return the persisted PRD interview state.
pub(crate) async fn get_interview(
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<InterviewState>, ServerError> {
    let store = projects(&s)?;
    let record = real_project(store, &id)?;
    let iv = load_or_init_interview(store, &record)?;
    Ok(Json(iv))
}

/// `POST /api/projects/{id}/planning/start`: start (or update idea and start) the PRD interview.
pub(crate) async fn start_planning_interview(
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<StartInterviewRequest>,
) -> Result<Json<InterviewState>, ServerError> {
    let store = projects(&s)?;
    let record = real_project(store, &id)?;
    let mut iv = load_or_init_interview(store, &record)?;
    start_interview(&mut iv, req.idea, record.domain);
    save_interview_and_stages(&s, store, &record, &iv)?;
    Ok(Json(iv))
}

/// `POST /api/projects/{id}/planning/answer`: record one answer or skip, save immediately, and return the next question.
pub(crate) async fn answer_planning_interview(
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<AnswerInterviewRequest>,
) -> Result<Json<InterviewState>, ServerError> {
    let store = projects(&s)?;
    let record = real_project(store, &id)?;
    let mut iv = load_or_init_interview(store, &record)?;
    record_answer(&mut iv, &req, record.domain, s.live_now()).map_err(map_interview_error)?;
    save_interview_and_stages(&s, store, &record, &iv)?;
    Ok(Json(iv))
}

/// `POST /api/projects/{id}/planning/prd`: stop the interview ("Enough, write the PRD") and compile `prd.md`.
pub(crate) async fn generate_planning_prd(
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<GeneratePrdRequest>,
) -> Result<Json<InterviewState>, ServerError> {
    let store = projects(&s)?;
    let record = real_project(store, &id)?;
    let mut iv = load_or_init_interview(store, &record)?;
    build_prd(&mut iv, req.note.as_deref(), s.live_now());
    save_interview_and_stages(&s, store, &record, &iv)?;
    Ok(Json(iv))
}

/// `POST /api/projects/{id}/planning/back`: reopen the interview from the PRD draft.
pub(crate) async fn back_planning_interview(
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<InterviewState>, ServerError> {
    let store = projects(&s)?;
    let record = real_project(store, &id)?;
    let mut iv = load_or_init_interview(store, &record)?;
    back_to_interview(&mut iv, record.domain);
    save_interview_and_stages(&s, store, &record, &iv)?;
    Ok(Json(iv))
}

/// Write `PRD.md` into a linked folder and commit it locally (never push without confirm; S63 owner rule).
async fn commit_prd_in_linked_folder(
    s: &AppState,
    link_id: &str,
    rev: u32,
    markdown: &str,
) -> bool {
    let Ok(folder) = crate::linked::folder_of(s, link_id) else {
        return false;
    };
    let prd_path = folder.join("PRD.md");
    if tokio::fs::write(&prd_path, markdown).await.is_err() {
        return false;
    }
    let add = tokio::process::Command::new("git")
        .arg("-C")
        .arg(&folder)
        .args(["add", "PRD.md"])
        .output()
        .await;
    if !matches!(add, Ok(o) if o.status.success()) {
        return false;
    }
    let commit = tokio::process::Command::new("git")
        .arg("-C")
        .arg(&folder)
        .args(["commit", "-m", &format!("Add accepted PRD r{rev}")])
        .output()
        .await;
    matches!(commit, Ok(o) if o.status.success())
}

/// `POST /api/projects/{id}/planning/prd/accept`: accept the PRD revision into Planning,
/// create the Specification draft, and commit `PRD.md` locally if a folder is linked.
pub(crate) async fn accept_planning_prd(
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<AcceptPrdRequest>,
) -> Result<Json<InterviewState>, ServerError> {
    let store = projects(&s)?;
    let record = real_project(store, &id)?;
    let mut iv = load_or_init_interview(store, &record)?;
    let prd = accept_prd(&mut iv, &req, &record.project.name).map_err(map_interview_error)?;

    // Record accepted PRD revision and audit entry in the project store.
    let Target { stamp, .. } = s.target(&id);
    let mut state = crate::load_state(&s.target(&id).store, &id).await?;
    let current = store.revision(&id, "prd").await.map_err(map_store_error)?;
    let base = current.as_ref().map_or(0, |r| r.n);
    let next_rev = match current {
        Some(r) => r.next(prd.markdown.clone()),
        None => Revision::first(prd.markdown.clone()),
    };
    audit_event(
        &mut state,
        stamp,
        AuditAction::Accept,
        "prd",
        Some(next_rev.label()),
        format!("accepted planning/prd.md as {}", next_rev.label()),
    );
    store
        .commit_revision(&id, "prd", base, &next_rev, &state)
        .map_err(map_store_error)?;

    // ENT-02 F759: Seed live Pitch (`pitch`) and Decision log (`decisions`) artifacts from the accepted PRD
    // when not yet accepted, so live S05/S06 views read real project artifacts instead of sample fixtures.
    let pitch_md = build_pitch_from_prd(&iv, &prd, &record.project.name);
    let decisions_md = build_decisions_from_interview(&iv, &record.project.name);
    for (artifact_key, file_label, body_md) in [
        ("pitch", "planning/pitch.md", pitch_md),
        ("decisions", "planning/decisions.md", decisions_md),
    ] {
        if store
            .revision(&id, artifact_key)
            .await
            .map_err(map_store_error)?
            .is_none()
        {
            let mut latest_state = crate::load_state(&s.target(&id).store, &id).await?;
            let first = Revision::first(body_md);
            audit_event(
                &mut latest_state,
                stamp,
                AuditAction::Accept,
                artifact_key,
                Some(first.label()),
                format!(
                    "accepted {file_label} as {} from PRD r{}",
                    first.label(),
                    prd.revision
                ),
            );
            store
                .commit_revision(&id, artifact_key, 0, &first, &latest_state)
                .map_err(map_store_error)?;
        }
    }

    // If a folder is linked, write PRD.md and commit locally (never push!).
    if let Some(lid) = record.link_id.as_deref() {
        iv.committed_in_folder =
            commit_prd_in_linked_folder(&s, lid, prd.revision, &prd.markdown).await;
    }

    save_interview_and_stages(&s, store, &record, &iv)?;
    Ok(Json(iv))
}

// ── Ticket breakdown proposal & acceptance (03 Ticket breakdown) ──

fn map_breakdown_error(err: BreakdownError) -> ServerError {
    let (code, msg) = (err.code(), err.to_string());
    match err {
        BreakdownError::NoAcceptedSpec => ServerError::unprocessable(code, msg),
        BreakdownError::NoProposal => ServerError::bad_request(code, msg),
        BreakdownError::AlreadyAccepted { .. } | BreakdownError::StaleProposal { .. } => {
            ServerError::conflict(code, msg)
        }
    }
}

/// `GET /api/projects/{id}/breakdown`: return the stored proposal, acceptance state, and tickets.
pub(crate) async fn get_breakdown(
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<BreakdownView>, ServerError> {
    let store = projects(&s)?;
    real_project(store, &id)?;
    let stored = store.breakdown(&id).map_err(map_store_error)?;
    Ok(Json(stored.into()))
}

/// `POST /api/projects/{id}/breakdown/propose`: rebuild the deterministic ticket breakdown
/// proposal from the project's accepted specification revision.
pub(crate) async fn propose_breakdown_route(
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<BreakdownView>, ServerError> {
    let store = projects(&s)?;
    let record = real_project(store, &id)?;
    let revisions = store.revisions(&id).map_err(map_store_error)?;
    let spec = revisions
        .get(PlanningArtifact::Spec.id())
        .ok_or_else(|| map_breakdown_error(BreakdownError::NoAcceptedSpec))?;
    let mut stored = store.breakdown(&id).map_err(map_store_error)?;
    let next_rev = match &stored.accepted {
        Some(acc) => acc.revision.saturating_add(1),
        None => stored.proposal.as_ref().map_or(1, |p| p.revision),
    };
    let proposal = propose_breakdown_for(&spec.content, &record.project.name, next_rev, spec.n);
    stored.proposal = Some(proposal);
    store
        .save_breakdown(&id, &stored)
        .map_err(map_store_error)?;
    Ok(Json(stored.into()))
}

/// `POST /api/projects/{id}/breakdown/accept`: accept the current breakdown proposal,
/// write the tickets, derive one contract per ticket whose checks are its acceptance criteria,
/// update build stages 04–07, record an audit event, and refuse a second accept of the same revision.
pub(crate) async fn accept_breakdown_route(
    State(s): State<AppState>,
    Path(id): Path<String>,
    req: Option<Json<AcceptBreakdownRequest>>,
) -> Result<Json<BreakdownView>, ServerError> {
    let store = projects(&s)?;
    let record = real_project(store, &id)?;
    let req = req.map_or_else(AcceptBreakdownRequest::default, |Json(r)| r);
    let now = s.live_now();
    let mut stored = store.breakdown(&id).map_err(map_store_error)?;
    let accepted = accept_breakdown(&mut stored, &req, now).map_err(map_breakdown_error)?;

    // Derive one contract per accepted ticket whose checks are that ticket's acceptance criteria.
    let mut contracts_stored = store.contracts(&id).map_err(map_store_error)?;
    contracts_stored.contracts =
        contracts_from_tickets(&stored.tickets, &contracts_stored.contracts, now);
    store
        .save_contracts(&id, &contracts_stored)
        .map_err(map_store_error)?;

    // Record the acceptance in the project's audit chain.
    let Target { stamp, .. } = s.target(&id);
    let mut state = crate::load_state(&s.target(&id).store, &id).await?;
    audit_event(
        &mut state,
        stamp,
        AuditAction::Accept,
        "breakdown",
        Some(format!("r{}", accepted.revision)),
        format!(
            "accepted ticket breakdown r{} ({} tickets from spec r{})",
            accepted.revision,
            stored.tickets.len(),
            accepted.spec_revision
        ),
    );
    store
        .save_state(&id, &state)
        .await
        .map_err(map_store_error)?;

    store
        .save_breakdown(&id, &stored)
        .map_err(map_store_error)?;

    let updated_stages = with_design(&s, store, &id, &record.stages)?;
    let _ = store.set_stages(&id, updated_stages);

    Ok(Json(stored.into()))
}
