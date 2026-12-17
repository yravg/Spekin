//! ENT-02 F757 & ENT-03 F763: Multi-provider Rust LLM runner reading `StoredSettings`
//! (`anthropic`, `openai`, `openrouter`, `local` OpenAI-compatible HTTP, and local CLI fallback),
//! with an injectable [`LlmTransport`] for deterministic offline integration testing.
//! Raw API keys are scrubbed from every error string and never echoed in responses.

use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::process::Command;
use tokio::time::timeout;

use crate::settings::StoredSettings;

const HTTP_LLM_TIMEOUT: Duration = Duration::from_secs(60);
const CLI_LLM_TIMEOUT: Duration = Duration::from_secs(90);

#[derive(Debug, Clone)]
pub struct LlmPromptRequest {
    pub provider: String,
    pub model_id: String,
    pub api_key: String,
    pub local_endpoint: String,
    pub system: String,
    pub prompt: String,
    pub max_tokens: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LlmCompletion {
    pub text: String,
    pub provider: String,
    pub model_id: String,
    pub latency_ms: u64,
}

#[derive(Debug, Clone)]
pub struct LlmError {
    pub code: &'static str,
    pub message: String,
}

impl LlmError {
    pub fn new(code: &'static str, message: impl Into<String>, secret_to_scrub: &str) -> Self {
        let mut msg = message.into();
        let trimmed = secret_to_scrub.trim();
        if !trimmed.is_empty() && msg.contains(trimmed) {
            msg = msg.replace(trimmed, "[REDACTED]");
        }
        Self { code, message: msg }
    }
}

#[async_trait]
pub trait LlmTransport: Send + Sync {
    async fn complete(&self, req: LlmPromptRequest) -> Result<LlmCompletion, LlmError>;
}

/// Default production transport: calls the configured HTTP API (`anthropic`, `openai`,
/// `openrouter`, `local` OpenAI-compatible) or falls back to an installed local agent CLI.
pub struct DefaultLlmTransport {
    client: reqwest::Client,
}

impl Default for DefaultLlmTransport {
    fn default() -> Self {
        Self::new()
    }
}

impl DefaultLlmTransport {
    pub fn new() -> Self {
        let client = reqwest::Client::builder()
            .timeout(HTTP_LLM_TIMEOUT)
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        Self { client }
    }
}

/// Find an installed local agent CLI (`SPEKIN_CHAT_BIN`, `CLAUDE_BIN`, `claude`, `codex`).
pub(crate) fn resolve_local_cli_bin() -> Option<PathBuf> {
    for var in ["SPEKIN_CHAT_BIN", "CLAUDE_BIN", "CODEX_BIN"] {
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
        for bin_name in ["claude", "codex"] {
            for dir in std::env::split_paths(&path_var) {
                let candidate = dir.join(bin_name);
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
    }
    if let Ok(home) = std::env::var("HOME") {
        for bin_name in ["claude", "codex"] {
            let local = PathBuf::from(&home).join(".local/bin").join(bin_name);
            if local.is_file() {
                return Some(local);
            }
        }
    }
    for fixed in [
        "/opt/homebrew/bin/claude",
        "/usr/local/bin/claude",
        "/opt/homebrew/bin/codex",
    ] {
        let p = PathBuf::from(fixed);
        if p.is_file() {
            return Some(p);
        }
    }
    None
}

async fn run_cli_fallback(req: &LlmPromptRequest) -> Result<LlmCompletion, LlmError> {
    let bin = resolve_local_cli_bin().ok_or_else(|| {
        LlmError::new(
            "provider_unconfigured",
            format!(
                "No API key or local endpoint configured for '{}', and no local agent CLI was found.",
                req.provider
            ),
            &req.api_key,
        )
    })?;
    let is_codex = bin
        .file_name()
        .and_then(|s| s.to_str())
        .is_some_and(|n| n.contains("codex"));
    let combined = if req.system.trim().is_empty() {
        req.prompt.clone()
    } else {
        format!("{}\n\n{}", req.system.trim(), req.prompt.trim())
    };
    let started = Instant::now();
    let mut cmd = Command::new(&bin);
    cmd.current_dir(std::env::temp_dir()).kill_on_drop(true);
    if is_codex {
        cmd.arg("exec").arg(&combined);
    } else {
        cmd.arg("-p")
            .arg(&combined)
            .arg("--output-format")
            .arg("text")
            .arg("--no-session-persistence")
            .arg("--tools")
            .arg("");
    }
    let output = match timeout(CLI_LLM_TIMEOUT, cmd.output()).await {
        Ok(Ok(out)) => out,
        Ok(Err(err)) => {
            return Err(LlmError::new(
                "agent_failed",
                format!("Could not start local CLI agent: {err}"),
                &req.api_key,
            ));
        }
        Err(_) => {
            return Err(LlmError::new(
                "agent_timeout",
                "The local CLI agent timed out.",
                &req.api_key,
            ));
        }
    };
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_owned();
        let detail: String = stderr.chars().take(300).collect();
        return Err(LlmError::new(
            "agent_failed",
            format!("Local CLI agent returned non-zero status: {detail}"),
            &req.api_key,
        ));
    }
    let reply = String::from_utf8_lossy(&output.stdout).trim().to_owned();
    if reply.is_empty() {
        return Err(LlmError::new(
            "agent_empty",
            "Local CLI agent returned an empty response.",
            &req.api_key,
        ));
    }
    let latency_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
    Ok(LlmCompletion {
        text: reply,
        provider: "local-cli".to_owned(),
        model_id: if is_codex {
            "codex-cli".to_owned()
        } else {
            "claude-cli".to_owned()
        },
        latency_ms,
    })
}

fn extract_openai_text(body: &Value) -> Option<String> {
    body.get("choices")
        .and_then(Value::as_array)
        .and_then(|arr| arr.first())
        .and_then(|choice| {
            choice
                .get("message")
                .and_then(|m| m.get("content"))
                .and_then(Value::as_str)
                .or_else(|| choice.get("text").and_then(Value::as_str))
        })
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
}

fn extract_anthropic_text(body: &Value) -> Option<String> {
    body.get("content")
        .and_then(Value::as_array)
        .and_then(|arr| {
            let joined: Vec<&str> = arr
                .iter()
                .filter_map(|part| part.get("text").and_then(Value::as_str))
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .collect();
            (!joined.is_empty()).then(|| joined.join("\n"))
        })
}

#[async_trait]
impl LlmTransport for DefaultLlmTransport {
    async fn complete(&self, req: LlmPromptRequest) -> Result<LlmCompletion, LlmError> {
        let provider = req.provider.trim().to_lowercase();
        let key = req.api_key.trim();
        let started = Instant::now();

        match provider.as_str() {
            "anthropic" => {
                if key.is_empty() {
                    return run_cli_fallback(&req).await;
                }
                let model = if req.model_id.trim().is_empty() {
                    "claude-sonnet-5-5"
                } else {
                    req.model_id.trim()
                };
                let payload = json!({
                    "model": model,
                    "max_tokens": req.max_tokens.max(64),
                    "system": req.system,
                    "messages": [{ "role": "user", "content": req.prompt }],
                });
                let res = self
                    .client
                    .post("https://api.anthropic.com/v1/messages")
                    .header("x-api-key", key)
                    .header("anthropic-version", "2023-06-01")
                    .json(&payload)
                    .send()
                    .await
                    .map_err(|e| {
                        LlmError::new(
                            "llm_transport",
                            format!("Anthropic request failed: {e}"),
                            key,
                        )
                    })?;
                if !res.status().is_success() {
                    return Err(LlmError::new(
                        "llm_upstream",
                        format!("Anthropic answered HTTP {}", res.status().as_u16()),
                        key,
                    ));
                }
                let body: Value = res.json().await.map_err(|e| {
                    LlmError::new("llm_invalid_json", format!("Invalid JSON: {e}"), key)
                })?;
                let text = extract_anthropic_text(&body).ok_or_else(|| {
                    LlmError::new("llm_empty", "Anthropic returned no text content.", key)
                })?;
                Ok(LlmCompletion {
                    text,
                    provider,
                    model_id: model.to_owned(),
                    latency_ms: u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX),
                })
            }
            "openai" | "openrouter" | "local" => {
                let url = match provider.as_str() {
                    "openai" => {
                        if key.is_empty() {
                            return Err(LlmError::new(
                                "missing_api_key",
                                "Save an OpenAI API key in Workspace Settings first.",
                                key,
                            ));
                        }
                        "https://api.openai.com/v1/chat/completions".to_owned()
                    }
                    "openrouter" => {
                        if key.is_empty() {
                            return Err(LlmError::new(
                                "missing_api_key",
                                "Save an OpenRouter API key in Workspace Settings first.",
                                key,
                            ));
                        }
                        "https://openrouter.ai/api/v1/chat/completions".to_owned()
                    }
                    _ => {
                        let base = req.local_endpoint.trim().trim_end_matches('/');
                        if base.is_empty() {
                            return run_cli_fallback(&req).await;
                        }
                        format!("{base}/chat/completions")
                    }
                };
                let model = if req.model_id.trim().is_empty() {
                    "gpt-5.4"
                } else {
                    req.model_id.trim()
                };
                let mut messages = Vec::new();
                if !req.system.trim().is_empty() {
                    messages.push(json!({ "role": "system", "content": req.system.trim() }));
                }
                messages.push(json!({ "role": "user", "content": req.prompt }));
                let payload = json!({
                    "model": model,
                    "max_tokens": req.max_tokens.max(64),
                    "messages": messages,
                });
                let mut builder = self.client.post(&url).json(&payload);
                if !key.is_empty() {
                    builder = builder.bearer_auth(key);
                }
                let res = builder.send().await.map_err(|e| {
                    LlmError::new(
                        "llm_transport",
                        format!("{provider} request failed: {e}"),
                        key,
                    )
                })?;
                if !res.status().is_success() {
                    return Err(LlmError::new(
                        "llm_upstream",
                        format!("{provider} answered HTTP {}", res.status().as_u16()),
                        key,
                    ));
                }
                let body: Value = res.json().await.map_err(|e| {
                    LlmError::new("llm_invalid_json", format!("Invalid JSON: {e}"), key)
                })?;
                let text = extract_openai_text(&body).ok_or_else(|| {
                    LlmError::new("llm_empty", format!("{provider} returned no choices."), key)
                })?;
                Ok(LlmCompletion {
                    text,
                    provider,
                    model_id: model.to_owned(),
                    latency_ms: u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX),
                })
            }
            other => Err(LlmError::new(
                "invalid_provider",
                format!("Unsupported LLM provider '{other}'."),
                key,
            )),
        }
    }
}

#[derive(Clone)]
pub struct LlmService {
    transport: Arc<dyn LlmTransport>,
    custom_transport: bool,
}

impl Default for LlmService {
    fn default() -> Self {
        Self {
            transport: Arc::new(DefaultLlmTransport::new()),
            custom_transport: false,
        }
    }
}

impl LlmService {
    pub fn new(transport: Arc<dyn LlmTransport>) -> Self {
        Self {
            transport,
            custom_transport: true,
        }
    }

    #[must_use]
    pub fn has_custom_transport(&self) -> bool {
        self.custom_transport
    }

    pub async fn complete_with_settings(
        &self,
        settings: &StoredSettings,
        system: &str,
        prompt: &str,
        max_tokens: u32,
    ) -> Result<LlmCompletion, LlmError> {
        self.transport
            .complete(LlmPromptRequest {
                provider: settings.provider.clone(),
                model_id: settings.model_id.clone(),
                api_key: settings.api_key.clone(),
                local_endpoint: settings.local_endpoint.clone(),
                system: system.to_owned(),
                prompt: prompt.to_owned(),
                max_tokens,
            })
            .await
    }

    pub async fn probe(&self, settings: &StoredSettings) -> Result<LlmCompletion, LlmError> {
        self.complete_with_settings(
            settings,
            "You are a connection health probe. Answer with OK.",
            "Respond with the single word OK.",
            32,
        )
        .await
    }
}
