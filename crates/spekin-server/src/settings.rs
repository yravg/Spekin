//! Workspace settings (S79, Item 105 P1.4): LLM provider, write-only API key (masked hint only),
//! local model endpoint, coding hand-off export preferences, and default local storage path.
//! Stored atomically at `$SPEKIN_DATA/settings.json` with mode `0600` (readable by this user only),
//! or in memory when no data folder is configured. Raw API keys are never echoed in responses.

use std::path::{Path as FsPath, PathBuf};
use std::sync::Arc;

use axum::extract::State;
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
}

impl Default for StoredSettings {
    fn default() -> Self {
        Self {
            provider: "anthropic".to_string(),
            model_id: "claude-sonnet-4-6".to_string(),
            api_key: String::new(),
            local_endpoint: String::new(),
            handoff_format: "markdown".to_string(),
            include_cursor_rules: true,
            include_claude_rules: true,
            repo_structure: "monorepo".to_string(),
            default_storage_path: String::new(),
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
    mem: tokio::sync::Mutex<StoredSettings>,
}

impl SettingsStore {
    pub fn memory() -> Arc<Self> {
        Arc::new(Self {
            path: None,
            mem: tokio::sync::Mutex::new(StoredSettings::default()),
        })
    }

    pub fn at(path: PathBuf) -> Arc<Self> {
        let initial = match std::fs::read_to_string(&path) {
            Ok(text) => serde_json::from_str::<StoredSettings>(&text).unwrap_or_default(),
            Err(_) => StoredSettings::default(),
        };
        Arc::new(Self {
            path: Some(path),
            mem: tokio::sync::Mutex::new(initial),
        })
    }

    async fn read(&self) -> StoredSettings {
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
        }

        if let Some(v) = req.include_cursor_rules {
            next.include_cursor_rules = v;
        }
        if let Some(v) = req.include_claude_rules {
            next.include_claude_rules = v;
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
            let body = serde_json::to_string_pretty(&next)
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
    Router::new().route("/api/settings", get(get_settings).put(put_settings))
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
        Ok(saved) => (StatusCode::OK, Json(WorkspaceSettingsView::from(&saved))).into_response(),
        Err((status, msg)) => (
            status,
            Json(json!({ "error": { "code": "invalid_settings", "message": msg } })),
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
    }
}
