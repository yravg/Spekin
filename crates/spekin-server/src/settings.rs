//! Workspace settings (S79, Item 105 P1.4): LLM provider, write-only API key (masked hint only),
//! local model endpoint, coding hand-off export preferences, and default local storage path.
//! Stored atomically at `$SPEKIN_DATA/settings.json` with mode `0600` (readable by this user only),
//! or in memory when no data folder is configured. Raw API keys are never echoed in responses.

use std::path::{Path as FsPath, PathBuf};
use std::sync::Arc;

use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::AppState;

const ALLOWED_PROVIDERS: &[&str] = &["anthropic", "openai", "local", "openrouter"];
const ALLOWED_HANDOFF_FORMATS: &[&str] = &["markdown", "cursor", "claude", "all"];
const ALLOWED_REPO_STRUCTURES: &[&str] = &["monorepo", "standard", "custom"];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct StoredSettings {
    pub provider: String,
    pub model_id: String,
    pub api_key: String,
    pub local_endpoint: String,
    pub handoff_format: String,
    pub include_cursor_rules: bool,
    pub include_claude_rules: bool,
    pub repo_structure: String,
    pub default_storage_path: String,
    pub handoff_configured: bool,
}

impl Default for StoredSettings {
    fn default() -> Self {
        Self {
            provider: "anthropic".to_string(),
            model_id: "claude-sonnet-5-5".to_string(),
            api_key: String::new(),
            local_endpoint: String::new(),
            handoff_format: "markdown".to_string(),
            include_cursor_rules: true,
            include_claude_rules: true,
            repo_structure: "monorepo".to_string(),
            default_storage_path: String::new(),
            handoff_configured: false,
        }
    }
}

/// Safe public view returned over HTTP: never includes the raw API key.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct WorkspaceSettingsView {
    pub provider: String,
    pub model_id: String,
    pub has_api_key: bool,
    pub api_key_hint: Option<String>,
    pub local_endpoint: String,
    pub handoff_format: String,
    pub include_cursor_rules: bool,
    pub include_claude_rules: bool,
    pub repo_structure: String,
    pub default_storage_path: String,
}

impl From<&StoredSettings> for WorkspaceSettingsView {
    fn from(s: &StoredSettings) -> Self {
        let trimmed = s.api_key.trim();
        let has_api_key = !trimmed.is_empty();
        let api_key_hint = if has_api_key {
            let chars: Vec<char> = trimmed.chars().collect();
            let tail: String = chars.iter().skip(chars.len().saturating_sub(4)).collect();
            Some(format!("••••{tail}"))
        } else {
            None
        };
        Self {
            provider: s.provider.clone(),
            model_id: s.model_id.clone(),
            has_api_key,
            api_key_hint,
            local_endpoint: s.local_endpoint.clone(),
            handoff_format: s.handoff_format.clone(),
            include_cursor_rules: s.include_cursor_rules,
            include_claude_rules: s.include_claude_rules,
            repo_structure: s.repo_structure.clone(),
            default_storage_path: s.default_storage_path.clone(),
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpdateSettingsRequest {
    pub provider: Option<String>,
    pub model_id: Option<String>,
    pub api_key: Option<String>,
    pub clear_api_key: Option<bool>,
    pub local_endpoint: Option<String>,
    pub handoff_format: Option<String>,
    pub include_cursor_rules: Option<bool>,
    pub include_claude_rules: Option<bool>,
    pub repo_structure: Option<String>,
    pub default_storage_path: Option<String>,
}

pub struct SettingsStore {
    path: Option<PathBuf>,
    master_key: std::sync::Mutex<Option<crate::crypto::MasterKey>>,
    mem: tokio::sync::Mutex<StoredSettings>,
}

impl SettingsStore {
    pub fn memory() -> Arc<Self> {
        Arc::new(Self {
            path: None,
            master_key: std::sync::Mutex::new(crate::crypto::MasterKey::from_env()),
            mem: tokio::sync::Mutex::new(StoredSettings::default()),
        })
    }

    #[cfg(test)]
    pub fn at(path: PathBuf) -> Arc<Self> {
        Self::at_with_key(path, crate::crypto::MasterKey::from_env())
    }

    pub fn at_with_key(path: PathBuf, key: Option<crate::crypto::MasterKey>) -> Arc<Self> {
        let mut initial = match std::fs::read_to_string(&path) {
            Ok(text) => serde_json::from_str::<StoredSettings>(&text).unwrap_or_default(),
            Err(_) => StoredSettings::default(),
        };
        if let Some(k) = &key
            && let Ok(plain) = k.decrypt(&initial.api_key)
        {
            initial.api_key = plain;
        }
        Arc::new(Self {
            path: Some(path),
            master_key: std::sync::Mutex::new(key),
            mem: tokio::sync::Mutex::new(initial),
        })
    }

    pub fn set_master_key(&self, key: Option<crate::crypto::MasterKey>) {
        if let Ok(mut guard) = self.master_key.lock() {
            *guard = key;
        }
    }

    pub(crate) async fn read(&self) -> StoredSettings {
        let guard = self.mem.lock().await;
        guard.clone()
    }

    async fn update(
        &self,
        req: UpdateSettingsRequest,
    ) -> Result<StoredSettings, (StatusCode, String)> {
        let mut guard = self.mem.lock().await;
        let mut next = guard.clone();

        if let Some(provider) = req.provider {
            let p = provider.trim().to_lowercase();
            if !ALLOWED_PROVIDERS.contains(&p.as_str()) {
                return Err((
                    StatusCode::BAD_REQUEST,
                    format!(
                        "Unsupported provider '{p}'. Choose anthropic, openai, local, or openrouter."
                    ),
                ));
            }
            next.provider = p;
        }

        if let Some(model_id) = req.model_id {
            let m = model_id.trim().to_string();
            if m.len() > 160 {
                return Err((
                    StatusCode::BAD_REQUEST,
                    "Model ID is too long (max 160 characters).".to_string(),
                ));
            }
            next.model_id = m;
        }

        if req.clear_api_key == Some(true) {
            next.api_key.clear();
        } else if let Some(key) = req.api_key {
            let trimmed = key.trim();
            if !trimmed.is_empty() {
                if trimmed.len() > 512 {
                    return Err((StatusCode::BAD_REQUEST, "API key is too long.".to_string()));
                }
                next.api_key = trimmed.to_string();
            }
        }

        if let Some(endpoint) = req.local_endpoint {
            let ep = endpoint.trim().to_string();
            if !ep.is_empty() && !ep.starts_with("http://") && !ep.starts_with("https://") {
                return Err((
                    StatusCode::BAD_REQUEST,
                    "Local model endpoint must start with http:// or https://.".to_string(),
                ));
            }
            next.local_endpoint = ep;
        }

        if let Some(fmt) = req.handoff_format {
            let f = fmt.trim().to_lowercase();
            if !ALLOWED_HANDOFF_FORMATS.contains(&f.as_str()) {
                return Err((
                    StatusCode::BAD_REQUEST,
                    format!("Unsupported hand-off format '{f}'."),
                ));
            }
            next.handoff_format = f;
            next.handoff_configured = true;
        }

        if let Some(v) = req.include_cursor_rules {
            next.include_cursor_rules = v;
            next.handoff_configured = true;
        }
        if let Some(v) = req.include_claude_rules {
            next.include_claude_rules = v;
            next.handoff_configured = true;
        }

        if let Some(repo) = req.repo_structure {
            let r = repo.trim().to_lowercase();
            if !ALLOWED_REPO_STRUCTURES.contains(&r.as_str()) {
                return Err((
                    StatusCode::BAD_REQUEST,
                    format!("Unsupported repository structure '{r}'."),
                ));
            }
            next.repo_structure = r;
            next.handoff_configured = true;
        }

        if let Some(path) = req.default_storage_path {
            let p = path.trim().to_string();
            if p.len() > 1024 {
                return Err((
                    StatusCode::BAD_REQUEST,
                    "Storage path is too long.".to_string(),
                ));
            }
            next.default_storage_path = p;
        }

        if let Some(file) = &self.path {
            let mut disk_copy = next.clone();
            let active_key = self.master_key.lock().ok().and_then(|g| g.clone());
            if let Some(k) = active_key
                && !disk_copy.api_key.is_empty()
            {
                disk_copy.api_key = k
                    .encrypt(&disk_copy.api_key)
                    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?;
            }
            let body = serde_json::to_string_pretty(&disk_copy)
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
                + "\n";
            save_private(file, &body).map_err(|e| {
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    format!("Could not save settings: {e}"),
                )
            })?;
        }

        *guard = next.clone();
        Ok(next)
    }
}

fn save_private(path: &FsPath, text: &str) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension(format!("tmp-{}", std::process::id()));
    std::fs::write(&tmp, text)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600))?;
    }
    std::fs::rename(&tmp, path)
}

pub(crate) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/settings", get(get_settings).put(put_settings))
        .route("/api/settings/models", get(list_models))
        .route("/api/settings/test", axum::routing::post(test_connection))
}

#[derive(Debug, Clone, Default, Deserialize)]
struct TestConnectionRequest {
    provider: Option<String>,
    model_id: Option<String>,
    local_endpoint: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct TestConnectionResponse {
    pub ok: bool,
    pub provider: String,
    pub model_id: String,
    pub latency_ms: u64,
    pub message: String,
}

async fn test_connection(
    State(state): State<AppState>,
    Json(req): Json<TestConnectionRequest>,
) -> Response {
    let mut effective = state.settings.read().await;
    if let Some(p) = req
        .provider
        .map(|s| s.trim().to_lowercase())
        .filter(|s| !s.is_empty())
    {
        if !ALLOWED_PROVIDERS.contains(&p.as_str()) {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": { "code": "invalid_provider", "message": format!("Unsupported provider '{p}'.") } })),
            )
                .into_response();
        }
        effective.provider = p;
    }
    if let Some(m) = req
        .model_id
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())
    {
        effective.model_id = m;
    }
    if let Some(ep) = req
        .local_endpoint
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())
    {
        effective.local_endpoint = ep;
    }

    match state.llm.probe(&effective).await {
        Ok(done) => (
            StatusCode::OK,
            Json(TestConnectionResponse {
                ok: true,
                provider: done.provider,
                model_id: done.model_id,
                latency_ms: done.latency_ms,
                message: "Connection verified.".to_owned(),
            }),
        )
            .into_response(),
        Err(err) => (
            StatusCode::OK,
            Json(TestConnectionResponse {
                ok: false,
                provider: effective.provider,
                model_id: effective.model_id,
                latency_ms: 0,
                message: err.message,
            }),
        )
            .into_response(),
    }
}

async fn get_settings(State(state): State<AppState>) -> Response {
    let s = state.settings.read().await;
    (StatusCode::OK, Json(WorkspaceSettingsView::from(&s))).into_response()
}

async fn put_settings(
    State(state): State<AppState>,
    Json(req): Json<UpdateSettingsRequest>,
) -> Response {
    match state.settings.update(req).await {
        Ok(saved) => {
            // Re-run agent detection on the next read after provider/model changes.
            state.agents.clear_list_cache();
            (StatusCode::OK, Json(WorkspaceSettingsView::from(&saved))).into_response()
        }
        Err((status, msg)) => (
            status,
            Json(json!({ "error": { "code": "invalid_settings", "message": msg } })),
        )
            .into_response(),
    }
}

#[derive(Debug, Clone, Deserialize)]
struct ModelsQuery {
    provider: Option<String>,
    local_endpoint: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ProviderModelOption {
    pub id: String,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ProviderModelsResponse {
    pub provider: String,
    /// `"live"` when fetched from the provider API, `"fallback"` otherwise.
    pub source: String,
    pub models: Vec<ProviderModelOption>,
    pub note: Option<String>,
}

fn fallback_models(provider: &str) -> Vec<ProviderModelOption> {
    let pairs: &[(&str, &str)] = match provider {
        "anthropic" => &[
            ("claude-sonnet-5-5", "Claude Sonnet 5.5"),
            ("claude-opus-5", "Claude Opus 5"),
            ("claude-fable-5", "Claude Fable 5"),
            ("claude-haiku-5", "Claude Haiku 5"),
        ],
        "openai" => &[
            ("gpt-5.4", "GPT-5.4"),
            ("gpt-5.4-mini", "GPT-5.4 mini"),
            ("o3", "o3"),
        ],
        "openrouter" => &[
            (
                "anthropic/claude-sonnet-5-5",
                "Anthropic: Claude Sonnet 5.5",
            ),
            ("anthropic/claude-opus-5", "Anthropic: Claude Opus 5"),
            ("openai/gpt-5.4", "OpenAI: GPT-5.4"),
        ],
        "local" => &[("Qwen4-35B-A3B-4bit", "Qwen4-35B-A3B-4bit (local)")],
        _ => &[],
    };
    pairs
        .iter()
        .map(|(id, label)| ProviderModelOption {
            id: (*id).to_string(),
            label: (*label).to_string(),
        })
        .collect()
}

fn parse_models_json(body: &serde_json::Value) -> Vec<ProviderModelOption> {
    let Some(arr) = body.get("data").and_then(|v| v.as_array()) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for item in arr {
        let Some(id) = item.get("id").and_then(|v| v.as_str()).map(str::trim) else {
            continue;
        };
        if id.is_empty() {
            continue;
        }
        let label = item
            .get("display_name")
            .or_else(|| item.get("name"))
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(id);
        out.push(ProviderModelOption {
            id: id.to_string(),
            label: label.to_string(),
        });
        if out.len() >= 100 {
            break;
        }
    }
    out
}

async fn fetch_provider_models(
    provider: &str,
    api_key: &str,
    local_endpoint: &str,
) -> Result<Vec<ProviderModelOption>, String> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(4))
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    let req = match provider {
        "anthropic" => {
            if api_key.trim().is_empty() {
                return Err("Save an Anthropic API key to fetch live models.".to_string());
            }
            client
                .get("https://api.anthropic.com/v1/models")
                .header("x-api-key", api_key.trim())
                .header("anthropic-version", "2023-06-01")
        }
        "openai" => {
            if api_key.trim().is_empty() {
                return Err("Save an OpenAI API key to fetch live models.".to_string());
            }
            client
                .get("https://api.openai.com/v1/models")
                .bearer_auth(api_key.trim())
        }
        "openrouter" => {
            let mut r = client.get("https://openrouter.ai/api/v1/models");
            if !api_key.trim().is_empty() {
                r = r.bearer_auth(api_key.trim());
            }
            r
        }
        "local" => {
            let base = local_endpoint.trim().trim_end_matches('/');
            if base.is_empty() || (!base.starts_with("http://") && !base.starts_with("https://")) {
                return Err("Enter a local endpoint URL (http://…) to fetch models.".to_string());
            }
            let url = format!("{base}/models");
            let mut r = client.get(url);
            if !api_key.trim().is_empty() {
                r = r.bearer_auth(api_key.trim());
            }
            r
        }
        other => return Err(format!("Unsupported provider '{other}'.")),
    };

    let res = req
        .send()
        .await
        .map_err(|e| format!("Could not reach {provider} models endpoint: {e}"))?;
    if !res.status().is_success() {
        return Err(format!(
            "{provider} models endpoint answered HTTP {}.",
            res.status().as_u16()
        ));
    }
    let body: serde_json::Value = res
        .json()
        .await
        .map_err(|e| format!("Invalid JSON from {provider} models endpoint: {e}"))?;
    let models = parse_models_json(&body);
    if models.is_empty() {
        return Err(format!("{provider} returned an empty model list."));
    }
    Ok(models)
}

async fn list_models(State(state): State<AppState>, Query(q): Query<ModelsQuery>) -> Response {
    let saved = state.settings.read().await;
    let provider = q
        .provider
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&saved.provider)
        .to_lowercase();
    if !ALLOWED_PROVIDERS.contains(&provider.as_str()) {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": { "code": "invalid_provider", "message": format!("Unsupported provider '{provider}'.") } })),
        )
            .into_response();
    }
    let local_endpoint = q
        .local_endpoint
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&saved.local_endpoint);

    match fetch_provider_models(&provider, &saved.api_key, local_endpoint).await {
        Ok(models) => (
            StatusCode::OK,
            Json(ProviderModelsResponse {
                provider,
                source: "live".to_string(),
                models,
                note: None,
            }),
        )
            .into_response(),
        Err(note) => (
            StatusCode::OK,
            Json(ProviderModelsResponse {
                models: fallback_models(&provider),
                provider,
                source: "fallback".to_string(),
                note: Some(note),
            }),
        )
            .into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use axum::http::Request;
    use tower::ServiceExt;

    #[tokio::test]
    async fn settings_get_put_and_secret_masking() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("settings.json");
        let state =
            AppState::from_fixture_json(include_str!("../../../fixtures/meranti-yard.json"))
                .unwrap()
                .with_settings(file.clone());
        let app = crate::router(state);

        // Default GET
        let res = app
            .clone()
            .oneshot(Request::get("/api/settings").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let bytes = axum::body::to_bytes(res.into_body(), usize::MAX)
            .await
            .unwrap();
        let view: WorkspaceSettingsView = serde_json::from_slice(&bytes).unwrap();
        assert!(!view.has_api_key);
        assert_eq!(view.api_key_hint, None);
        assert_eq!(view.provider, "anthropic");

        // PUT with API key, handoff prefs, storage path
        let payload = json!({
            "provider": "local",
            "model_id": "qwen4-35b",
            "api_key": "test-placeholder-secret-7890",
            "local_endpoint": "http://127.0.0.1:8080/v1",
            "handoff_format": "claude",
            "include_cursor_rules": false,
            "include_claude_rules": true,
            "repo_structure": "standard",
            "default_storage_path": "/Users/sample/SpekinProjects"
        });
        let res = app
            .clone()
            .oneshot(
                Request::put("/api/settings")
                    .header("content-type", "application/json")
                    .body(Body::from(payload.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let bytes = axum::body::to_bytes(res.into_body(), usize::MAX)
            .await
            .unwrap();
        let raw_json = String::from_utf8(bytes.to_vec()).unwrap();
        assert!(!raw_json.contains("test-placeholder-secret"));
        let view: WorkspaceSettingsView = serde_json::from_str(&raw_json).unwrap();
        assert!(view.has_api_key);
        assert_eq!(view.api_key_hint.as_deref(), Some("••••7890"));
        assert_eq!(view.provider, "local");
        assert_eq!(view.default_storage_path, "/Users/sample/SpekinProjects");

        // Reload from disk preserves key & settings
        let reloaded = SettingsStore::at(file);
        let s = reloaded.read().await;
        assert_eq!(s.api_key, "test-placeholder-secret-7890");
        assert_eq!(s.handoff_format, "claude");

        // Clear key
        let res = app
            .clone()
            .oneshot(
                Request::put("/api/settings")
                    .header("content-type", "application/json")
                    .body(Body::from(json!({ "clear_api_key": true }).to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let bytes = axum::body::to_bytes(res.into_body(), usize::MAX)
            .await
            .unwrap();
        let view: WorkspaceSettingsView = serde_json::from_slice(&bytes).unwrap();
        assert!(!view.has_api_key);
        assert_eq!(view.api_key_hint, None);

        // Invalid endpoint -> 400
        let res = app
            .clone()
            .oneshot(
                Request::put("/api/settings")
                    .header("content-type", "application/json")
                    .body(Body::from(
                        json!({ "local_endpoint": "ftp://bad" }).to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::BAD_REQUEST);

        // Fallback models for anthropic when no API key is saved
        let res = app
            .clone()
            .oneshot(
                Request::get("/api/settings/models?provider=anthropic")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let bytes = axum::body::to_bytes(res.into_body(), usize::MAX)
            .await
            .unwrap();
        let models: ProviderModelsResponse = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(models.provider, "anthropic");
        assert_eq!(models.source, "fallback");
        assert!(models.models.iter().any(|m| m.id == "claude-sonnet-5-5"));
        assert!(!models.models.iter().any(|m| m.id == "claude-sonnet-4-6"));
    }

    #[tokio::test]
    async fn settings_models_fetches_live_from_local_endpoint() {
        let mock_app = Router::new().route(
            "/v1/models",
            get(|| async {
                Json(json!({
                    "data": [
                        { "id": "Qwen4-35B-A3B-4bit", "name": "Qwen4 35B" },
                        { "id": "claude-sonnet-5-5" }
                    ]
                }))
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let srv = tokio::spawn(async move {
            let _ = axum::serve(listener, mock_app).await;
        });

        let state =
            AppState::from_fixture_json(include_str!("../../../fixtures/meranti-yard.json"))
                .unwrap();
        let app = crate::router(state);
        let uri = format!(
            "/api/settings/models?provider=local&local_endpoint=http://127.0.0.1:{}/v1",
            addr.port()
        );
        let res = app
            .oneshot(Request::get(&uri).body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let bytes = axum::body::to_bytes(res.into_body(), usize::MAX)
            .await
            .unwrap();
        let models: ProviderModelsResponse = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(models.source, "live");
        assert_eq!(models.models.len(), 2);
        assert_eq!(models.models[0].id, "Qwen4-35B-A3B-4bit");
        assert_eq!(models.models[1].id, "claude-sonnet-5-5");
        srv.abort();
    }
}
