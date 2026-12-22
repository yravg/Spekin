//! ENT-04 F764: Isolated git-worktree coding runner producing reviewable diff Proposals
//! (`POST /api/links/{id}/worktree/propose`, `GET /api/links/{id}/worktree/proposals`,
//! `POST /api/links/{id}/worktree/proposals/{pid}/apply`, and `.../discard`).
//!
//! Every coding proposal is generated inside a throwaway detached `git worktree`, diffed against
//! `HEAD`, and cleaned up immediately so uncommitted edits in the owner's main working tree are
//! never touched. Applying a proposal runs `git apply --check` first (returning `409 Conflict` if
//! dirty local files conflict) and commits ONLY the proposal's files locally (never pushing).

use std::path::{Path, PathBuf};

use axum::{
    Json, Router,
    extract::{Path as PathParam, State},
    http::StatusCode,
    routing::{get, post},
};
use serde::{Deserialize, Serialize};
use spekin_store_fs::DocStore;

use crate::linked::{data_root, folder_of, run as git_run};
use crate::{AppState, ServerError, map_store_error};

const WORKTREE_DIR: &str = "worktree_proposals";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorktreeFileEdit {
    pub path: String,
    pub content: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ProposeWorktreeRequest {
    pub ticket_id: Option<String>,
    pub title: String,
    pub prompt: Option<String>,
    #[serde(default)]
    pub edits: Vec<WorktreeFileEdit>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorktreeProposal {
    pub id: String,
    pub link_id: String,
    pub ticket_id: Option<String>,
    pub title: String,
    pub base_commit: String,
    pub patch: String,
    pub files_changed: Vec<String>,
    /// `"pending"`, `"applied"`, or `"discarded"`.
    pub status: String,
    pub applied_commit: Option<String>,
    pub created_at: i64,
}

pub(crate) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/links/{id}/worktree/propose", post(propose))
        .route("/api/links/{id}/worktree/proposals", get(list_proposals))
        .route(
            "/api/links/{id}/worktree/proposals/{pid}/apply",
            post(apply_proposal),
        )
        .route(
            "/api/links/{id}/worktree/proposals/{pid}/discard",
            post(discard_proposal),
        )
}

fn store_of(s: &AppState) -> Result<DocStore, ServerError> {
    let root = data_root(s).ok_or_else(|| {
        ServerError::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "worktree_unavailable",
            "Start Spekin with SPEKIN_DATA to persist worktree proposals.",
        )
    })?;
    DocStore::open(root.join(WORKTREE_DIR)).map_err(map_store_error)
}

fn safe_relative_path(root: &Path, rel: &str) -> Result<PathBuf, ServerError> {
    let trimmed = rel.trim();
    if trimmed.is_empty() || trimmed.starts_with('/') || trimmed.contains('\\') {
        return Err(ServerError::bad_request(
            "invalid_edit_path",
            format!("Invalid relative file path: {rel}"),
        ));
    }
    let mut out = root.to_path_buf();
    for seg in trimmed.split('/') {
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." || seg == ".git" {
            return Err(ServerError::bad_request(
                "invalid_edit_path",
                format!("Path cannot traverse '..' or '.git': {rel}"),
            ));
        }
        out.push(seg);
    }
    Ok(out)
}

fn unique_temp_path(prefix: &str) -> PathBuf {
    let mut rand_bytes = [0_u8; 8];
    let _ = getrandom::fill(&mut rand_bytes);
    let hex: String = rand_bytes.iter().map(|b| format!("{b:02x}")).collect();
    std::env::temp_dir().join(format!("{prefix}-{}-{hex}", std::process::id()))
}

async fn cleanup_worktree(repo: &Path, wt_dir: &Path) {
    let wt_str = wt_dir.to_string_lossy().into_owned();
    let _ = git_run(repo, &["worktree", "remove", "--force", &wt_str]).await;
    let _ = std::fs::remove_dir_all(wt_dir);
    let _ = git_run(repo, &["worktree", "prune"]).await;
}

async fn propose(
    State(s): State<AppState>,
    PathParam(link_id): PathParam<String>,
    Json(req): Json<ProposeWorktreeRequest>,
) -> Result<(StatusCode, Json<WorktreeProposal>), ServerError> {
    let title = req.title.trim().to_owned();
    if title.is_empty() {
        return Err(ServerError::bad_request(
            "title_required",
            "A worktree proposal requires a non-empty title.",
        ));
    }
    let repo = folder_of(&s, &link_id)?;
    let head_out = git_run(&repo, &["rev-parse", "--short", "HEAD"]).await?;
    if !head_out.success() || head_out.text.trim().is_empty() {
        return Err(ServerError::unprocessable(
            "not_a_git_repo",
            "Worktree proposals require a linked git repository with at least one commit.",
        ));
    }
    let base_commit = head_out.text.trim().to_owned();

    let wt_dir = unique_temp_path("spekin-wt");
    let wt_str = wt_dir.to_string_lossy().into_owned();
    let add_wt = git_run(&repo, &["worktree", "add", "--detach", &wt_str, "HEAD"]).await?;
    if !add_wt.success() {
        return Err(ServerError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "worktree_create_failed",
            format!(
                "Could not create isolated git worktree: {}",
                add_wt.text.trim()
            ),
        ));
    }

    let build_result: Result<(String, Vec<String>), ServerError> = async {
        let mut edits = req.edits;
        if edits.is_empty() {
            let prompt_text = req
                .prompt
                .as_deref()
                .map(str::trim)
                .filter(|p| !p.is_empty())
                .unwrap_or(&title);
            let settings = s.settings.read().await;
            let summary = match s
                .llm
                .complete_with_settings(
                    &settings,
                    "You are Spekin's isolated worktree coding assistant. Summarise the change concisely.",
                    prompt_text,
                    512,
                )
                .await
            {
                Ok(done) => done.text,
                Err(_) => format!("Worktree proposal for: {prompt_text}"),
            };
            let slug = req
                .ticket_id
                .as_deref()
                .unwrap_or("proposal")
                .chars()
                .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
                .collect::<String>();
            edits.push(WorktreeFileEdit {
                path: format!("docs/proposals/{slug}.md"),
                content: format!("# {title}\n\n{summary}\n"),
            });
        }

        for edit in &edits {
            let full = safe_relative_path(&wt_dir, &edit.path)?;
            if let Some(parent) = full.parent() {
                std::fs::create_dir_all(parent).map_err(|e| {
                    ServerError::new(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        "worktree_write_failed",
                        format!("Could not create folder in worktree: {e}"),
                    )
                })?;
            }
            std::fs::write(&full, &edit.content).map_err(|e| {
                ServerError::new(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "worktree_write_failed",
                    format!("Could not write file in worktree: {e}"),
                )
            })?;
        }

        let _ = git_run(&wt_dir, &["add", "-N", "."]).await?;
        let diff_out = git_run(&wt_dir, &["diff", "--binary", "HEAD"]).await?;
        let names_out = git_run(&wt_dir, &["diff", "--name-only", "HEAD"]).await?;
        let mut patch = diff_out.text;
        if !patch.ends_with('\n') && !patch.is_empty() {
            patch.push('\n');
        }
        let files_changed: Vec<String> = names_out
            .text
            .lines()
            .map(str::trim)
            .filter(|l| !l.is_empty())
            .map(str::to_owned)
            .collect();
        if patch.trim().is_empty() || files_changed.is_empty() {
            return Err(ServerError::unprocessable(
                "empty_worktree_diff",
                "The worktree run produced no diff against HEAD.",
            ));
        }
        Ok((patch, files_changed))
    }
    .await;

    cleanup_worktree(&repo, &wt_dir).await;
    let (patch, files_changed) = build_result?;

    let store = store_of(&s)?;
    let existing = store.list::<WorktreeProposal>().map_err(map_store_error)?;
    let id = format!("WP-{:02}", existing.len() + 1);
    let proposal = WorktreeProposal {
        id: id.clone(),
        link_id,
        ticket_id: req.ticket_id,
        title,
        base_commit,
        patch,
        files_changed,
        status: "pending".to_owned(),
        applied_commit: None,
        created_at: s.live_now(),
    };
    store.create(&id, &proposal).map_err(map_store_error)?;
    Ok((StatusCode::CREATED, Json(proposal)))
}

#[derive(Serialize)]
struct WorktreeListResponse {
    proposals: Vec<WorktreeProposal>,
}

async fn list_proposals(
    State(s): State<AppState>,
    PathParam(link_id): PathParam<String>,
) -> Result<Json<WorktreeListResponse>, ServerError> {
    let store = store_of(&s)?;
    let mut proposals: Vec<WorktreeProposal> = store
        .list::<WorktreeProposal>()
        .map_err(map_store_error)?
        .into_iter()
        .filter(|p| p.link_id == link_id)
        .collect();
    proposals.sort_by(|a, b| b.id.cmp(&a.id));
    Ok(Json(WorktreeListResponse { proposals }))
}

async fn apply_proposal(
    State(s): State<AppState>,
    PathParam((link_id, pid)): PathParam<(String, String)>,
) -> Result<Json<WorktreeProposal>, ServerError> {
    let repo = folder_of(&s, &link_id)?;
    let store = store_of(&s)?;
    let mut proposal = store
        .get::<WorktreeProposal>(&pid)
        .map_err(map_store_error)?
        .filter(|p| p.link_id == link_id)
        .ok_or_else(|| {
            ServerError::not_found(
                "worktree_proposal_not_found",
                format!("Unknown worktree proposal: {pid}"),
            )
        })?;
    if proposal.status != "pending" {
        return Err(ServerError::conflict(
            "worktree_proposal_settled",
            format!("Worktree proposal {pid} is already {}.", proposal.status),
        ));
    }

    let patch_path = unique_temp_path("spekin-patch").with_extension("patch");
    std::fs::write(&patch_path, &proposal.patch).map_err(|e| {
        ServerError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "patch_write_failed",
            format!("Could not stage patch file: {e}"),
        )
    })?;
    let patch_str = patch_path.to_string_lossy().into_owned();

    // 1. Dry-run check first: never clobber dirty or conflicting working tree files!
    let check = git_run(&repo, &["apply", "--check", &patch_str]).await;
    if !matches!(&check, Ok(out) if out.success()) {
        let _ = std::fs::remove_file(&patch_path);
        let detail = check.map(|o| o.text).unwrap_or_default();
        return Err(ServerError::conflict(
            "worktree_patch_conflict",
            format!(
                "Cannot apply worktree proposal {pid} cleanly onto working tree: {}",
                detail.trim()
            ),
        ));
    }

    // 2. Apply cleanly, stage ONLY the proposal's files, and create a local commit (never push).
    let applied = git_run(&repo, &["apply", &patch_str]).await;
    let _ = std::fs::remove_file(&patch_path);
    let applied = applied?;
    if !applied.success() {
        return Err(ServerError::conflict(
            "worktree_patch_conflict",
            format!("git apply failed: {}", applied.text.trim()),
        ));
    }

    let mut add_args: Vec<&str> = vec!["add", "--"];
    for f in &proposal.files_changed {
        add_args.push(f.as_str());
    }
    let _ = git_run(&repo, &add_args).await?;

    let msg = format!("Apply {}: {}", proposal.id, proposal.title);
    let mut commit_args: Vec<&str> = vec!["commit", "-m", &msg, "--"];
    for f in &proposal.files_changed {
        commit_args.push(f.as_str());
    }
    let commit_out = git_run(&repo, &commit_args).await?;
    let new_sha = if commit_out.success() {
        git_run(&repo, &["rev-parse", "--short", "HEAD"])
            .await
            .ok()
            .map(|o| o.text.trim().to_owned())
            .filter(|h| !h.is_empty())
    } else {
        None
    };

    proposal.status = "applied".to_owned();
    proposal.applied_commit = new_sha;
    store.put(&pid, &proposal).map_err(map_store_error)?;
    Ok(Json(proposal))
}

async fn discard_proposal(
    State(s): State<AppState>,
    PathParam((link_id, pid)): PathParam<(String, String)>,
) -> Result<Json<WorktreeProposal>, ServerError> {
    let store = store_of(&s)?;
    let mut proposal = store
        .get::<WorktreeProposal>(&pid)
        .map_err(map_store_error)?
        .filter(|p| p.link_id == link_id)
        .ok_or_else(|| {
            ServerError::not_found(
                "worktree_proposal_not_found",
                format!("Unknown worktree proposal: {pid}"),
            )
        })?;
    proposal.status = "discarded".to_owned();
    store.put(&pid, &proposal).map_err(map_store_error)?;
    Ok(Json(proposal))
}
