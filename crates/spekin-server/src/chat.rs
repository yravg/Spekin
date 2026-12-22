//! Stage chat runner (`POST /api/chat/stage`, PR #201 + ENT-02 F757 & ENT-03 F761):
//! - Supports `/skill-id` slash-skill grounding from the workspace `SkillLibrary`.
//! - Routes non-editing turns to the configured multi-provider Rust `LlmService` (`anthropic`,
//!   `openai`, `openrouter`, `local` HTTP) when an API provider or injected transport is configured.
//! - Uses the local folder-scoped Claude CLI when running local-CLI mode or when per-message
//!   `allow_edits` is requested, exposing only selected built-in file tools (`--strict-mcp-config`,
//!   `--setting-sources ""`, no `Bash`).

use std::path::PathBuf;
use std::time::{Duration, Instant};

use axum::{
    Json,
    extract::State,
    http::{HeaderMap, Method, StatusCode},
    response::{IntoResponse, Response},
};
use serde::{Deserialize, Serialize};
use spekin_core::Store;
use tokio::process::Command;
use tokio::time::timeout;

use crate::{AppState, ServerError, settings::StoredSettings};

const CHAT_TIMEOUT: Duration = Duration::from_secs(90);
const MAX_MESSAGE_CHARS: usize = 8_000;
const MAX_HISTORY_TURNS: usize = 12;

#[derive(Debug, Deserialize)]
pub(crate) struct ChatHistoryTurn {
    pub role: String,
    pub text: String,
}

#[derive(Debug, Deserialize)]
pub(crate) struct StageChatRequest {
    #[serde(default)]
    pub project_id: String,
    #[serde(default)]
    pub project_name: String,
    #[serde(default)]
    pub stage: String,
    pub message: String,
    #[serde(default)]
    pub context: Vec<String>,
    #[serde(default)]
    pub history: Vec<ChatHistoryTurn>,
    #[serde(default)]
    pub allow_edits: bool,
}

#[derive(Debug, Serialize)]
pub(crate) struct StageChatResponse {
    pub reply: String,
    pub model: String,
    pub elapsed_ms: u64,
}

/// Find the local `claude` CLI binary without spawning anything.
fn resolve_claude_bin() -> Option<PathBuf> {
    for var in ["SPEKIN_CHAT_BIN", "CLAUDE_BIN"] {
        if let Ok(val) = std::env::var(var) {
            let trimmed = val.trim();
            if !trimmed.is_empty() {
                let p = PathBuf::from(trimmed);
                if p.is_file() {
                    return Some(p);
                }
            }
        }
    }
    if let Ok(path_var) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_var) {
            let candidate = dir.join("claude");
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    if let Ok(home) = std::env::var("HOME") {
        let local = PathBuf::from(home).join(".local/bin/claude");
        if local.is_file() {
            return Some(local);
        }
    }
    for fixed in ["/opt/homebrew/bin/claude", "/usr/local/bin/claude"] {
        let p = PathBuf::from(fixed);
        if p.is_file() {
            return Some(p);
        }
    }
    None
}

/// Assemble a concise, grounded prompt from the stage chat request.
#[cfg(test)]
pub(crate) fn build_prompt(req: &StageChatRequest) -> String {
    build_prompt_with_mode(req, true)
}

fn build_prompt_with_mode(req: &StageChatRequest, folder_cli_mode: bool) -> String {
    let mut out = String::new();
    let project = if req.project_name.trim().is_empty() {
        req.project_id.trim()
    } else {
        req.project_name.trim()
    };
    let stage = if req.stage.trim().is_empty() {
        "Design"
    } else {
        req.stage.trim()
    };
    out.push_str("You are Spekin, a concise product and UI design assistant.\n");
    if !project.is_empty() {
        out.push_str(&format!("Project: {project} · Stage: {stage}\n"));
    }
    if !req.context.is_empty() {
        let items: Vec<&str> = req
            .context
            .iter()
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .take(20)
            .collect();
        if !items.is_empty() {
            out.push_str(&format!("Active context: {}\n", items.join(", ")));
        }
    }
    if !req.history.is_empty() {
        out.push_str("\nEarlier messages:\n");
        let start = req.history.len().saturating_sub(MAX_HISTORY_TURNS);
        for turn in &req.history[start..] {
            let role = if turn.role == "user" {
                "User"
            } else {
                "Spekin"
            };
            let text: String = turn.text.trim().chars().take(1_500).collect();
            if !text.is_empty() {
                out.push_str(&format!("{role}: {text}\n"));
            }
        }
    }
    out.push_str("\nUser message:\n");
    out.push_str(req.message.trim());
    if !folder_cli_mode {
        out.push_str(
            "\n\nReply directly and concisely in plain Markdown. Do not claim to have edited files on disk.",
        );
    } else if req.allow_edits {
        out.push_str("\n\nYou are working in this project's folder. Answer questions directly. For this turn, the user explicitly enabled file edits. Inspect the relevant project files and make the requested changes in this project folder. Do not read or modify files outside it. Do not run shell commands, create commits, push, or deploy. Reply directly and concisely in plain Markdown, and accurately say which files you changed.");
    } else {
        out.push_str("\n\nYou are working in this project's folder in read-only mode. Answer questions directly using the available project file-reading tools. Do not edit or create files. Do not run shell commands, create commits, push, or deploy. Reply directly and concisely in plain Markdown.");
    }
    out
}

fn should_use_http_llm(s: &AppState, settings: &StoredSettings, allow_edits: bool) -> bool {
    if allow_edits {
        return false;
    }
    if s.llm.has_custom_transport() {
        return true;
    }
    let provider = settings.provider.trim().to_ascii_lowercase();
    match provider.as_str() {
        "" | "anthropic" => !settings.api_key.trim().is_empty(),
        "local" => !settings.local_endpoint.trim().is_empty(),
        _ => true,
    }
}

pub(crate) async fn stage_chat(
    State(s): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<StageChatRequest>,
) -> Result<Response, ServerError> {
    if let Some(refused) =
        crate::local::foreign_origin(&headers, &s.config.web_origin, &Method::POST)
    {
        return Ok(refused);
    }
    let message = req.message.trim();
    if message.is_empty() {
        return Err(ServerError::bad_request(
            "message_required",
            "Write a message before sending.",
        ));
    }
    if message.chars().count() > MAX_MESSAGE_CHARS {
        return Err(ServerError::bad_request(
            "message_too_long",
            format!("Message is too long (maximum {MAX_MESSAGE_CHARS} characters)."),
        ));
    }

    let mut skill_block = String::new();
    if let Some(slash) = message.strip_prefix('/') {
        let skill_key = slash.split_whitespace().next().unwrap_or("").trim();
        if !skill_key.is_empty()
            && let Ok(lib) = s.store.library().await
            && let Some(skill) = lib.get(skill_key)
        {
            let body_excerpt: String = skill.manifest.body.chars().take(2_000).collect();
            skill_block = format!(
                "\n\nActive workspace skill `/{}` ({}):\n{}",
                skill.manifest.id, skill.manifest.title, body_excerpt
            );
        }
    }

    let settings = s.settings.read().await;
    if should_use_http_llm(&s, &settings, req.allow_edits) {
        let mut system =
            "You are Spekin, a living-spec product, architecture, and verification assistant."
                .to_owned();
        system.push_str(&skill_block);
        let prompt = build_prompt_with_mode(&req, false);
        return match s
            .llm
            .complete_with_settings(&settings, &system, &prompt, 1_536)
            .await
        {
            Ok(done) => Ok(Json(StageChatResponse {
                reply: done.text,
                model: done.model_id,
                elapsed_ms: done.latency_ms,
            })
            .into_response()),
            Err(err) => {
                let status = match err.code {
                    "provider_unconfigured" | "missing_api_key" => StatusCode::SERVICE_UNAVAILABLE,
                    "agent_timeout" => StatusCode::GATEWAY_TIMEOUT,
                    "invalid_provider" => StatusCode::BAD_REQUEST,
                    _ => StatusCode::BAD_GATEWAY,
                };
                Err(ServerError::new(status, err.code, err.message))
            }
        };
    }
    drop(settings);

    if let Some(refused) = crate::local::foreign_host(&headers) {
        return Ok(refused);
    }

    if req.project_id.trim().is_empty() {
        return Err(ServerError::bad_request(
            "project_required",
            "Open a project before sending a stage chat message.",
        ));
    }
    let folder =
        match crate::linked::folder_for_stage_chat(&s, req.project_id.trim())? {
            Some(folder) => folder,
            None => crate::projects::folder_for_stage_chat(&s, req.project_id.trim())?.ok_or_else(
                || ServerError::not_found("project_not_found", "The project is not available."),
            )?,
        };
    if !folder.is_dir() {
        return Err(ServerError::new(
            StatusCode::CONFLICT,
            "project_folder_not_found",
            "The project folder is no longer available on this computer.",
        ));
    }
    let bin = resolve_claude_bin().ok_or_else(|| {
        ServerError::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "agent_unavailable",
            "No local Claude CLI was found on this computer.",
        )
    })?;

    let mut prompt = build_prompt_with_mode(&req, true);
    if !skill_block.is_empty() {
        prompt.push_str(&skill_block);
    }
    let started = Instant::now();
    let mut cmd = Command::new(&bin);
    let tools = if req.allow_edits {
        "Read,Edit,Write,Glob,Grep"
    } else {
        "Read,Glob,Grep"
    };
    let permission_mode = if req.allow_edits {
        "acceptEdits"
    } else {
        "plan"
    };
    cmd.current_dir(&folder)
        .arg("-p")
        .arg(&prompt)
        .arg("--output-format")
        .arg("text")
        .arg("--no-session-persistence")
        .arg("--permission-mode")
        .arg(permission_mode)
        .arg("--tools")
        .arg(tools)
        .arg("--strict-mcp-config")
        .arg("--setting-sources")
        .arg("")
        .kill_on_drop(true);

    let output = match timeout(CHAT_TIMEOUT, cmd.output()).await {
        Ok(Ok(out)) => out,
        Ok(Err(err)) => {
            return Err(ServerError::new(
                StatusCode::BAD_GATEWAY,
                "agent_failed",
                format!("Could not start the local agent: {err}"),
            ));
        }
        Err(_) => {
            return Err(ServerError::new(
                StatusCode::GATEWAY_TIMEOUT,
                "agent_timeout",
                "The local agent did not answer in time.",
            ));
        }
    };

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let detail = if !stderr.is_empty() {
            stderr
        } else if !stdout.is_empty() {
            stdout
        } else {
            format!("exit status {}", output.status)
        };
        let snippet: String = detail.chars().take(400).collect();
        return Err(ServerError::new(
            StatusCode::BAD_GATEWAY,
            "agent_failed",
            format!("The local agent returned an error: {snippet}"),
        ));
    }

    let reply = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if reply.is_empty() {
        return Err(ServerError::new(
            StatusCode::BAD_GATEWAY,
            "agent_empty",
            "The local agent returned an empty reply.",
        ));
    }

    let elapsed_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
    Ok(Json(StageChatResponse {
        reply,
        model: "Claude".to_string(),
        elapsed_ms,
    })
    .into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn build_prompt_includes_project_context_and_history() {
        let req = StageChatRequest {
            project_id: "bakau-permits".into(),
            project_name: "Bakau Permits".into(),
            stage: "Design".into(),
            message: "How should we highlight expiring permits?".into(),
            context: vec!["F-03 Permit list".into(), "DESIGN.md".into()],
            history: vec![ChatHistoryTurn {
                role: "user".into(),
                text: "Earlier question".into(),
            }],
            allow_edits: false,
        };
        let prompt = build_prompt(&req);
        assert!(prompt.contains("Bakau Permits"));
        assert!(prompt.contains("F-03 Permit list, DESIGN.md"));
        assert!(prompt.contains("User: Earlier question"));
        assert!(prompt.contains("How should we highlight expiring permits?"));
    }
}
