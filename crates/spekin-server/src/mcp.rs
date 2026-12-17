//! ENT-03 F762: Spekin MCP JSON-RPC 2.0 server (`POST /api/mcp`) and scoped 256-bit bearer token
//! management (`GET / POST / DELETE /api/mcp/token`).
//!
//! External IDEs (Claude Code, Cursor, Windsurf, Orca) read accepted specifications, PRDs,
//! contracts, and audit trails over `resources/list` & `resources/read`, and submit reviewable
//! `Proposal` diffs (`spekin_propose_change`) or check evidence (`spekin_record_evidence`) over
//! `tools/call` — never bypassing human acceptance review.

use std::path::{Path as FsPath, PathBuf};
use std::sync::Arc;

use axum::{
    Json, Router,
    extract::State,
    http::{HeaderMap, StatusCode, header},
    routing::{get, post},
};
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use spekin_core::{EvidenceResult, PlanningArtifact, RecordEvidenceRequest, Store};
use subtle::ConstantTimeEq;

use crate::{AppState, CreateProposalInput, ServerError, create_project_proposal, map_store_error};

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct StoredMcpToken {
    hash_hex: Option<String>,
    token_hint: Option<String>,
}

pub struct McpTokenStore {
    path: Option<PathBuf>,
    mem: tokio::sync::Mutex<StoredMcpToken>,
}

impl McpTokenStore {
    pub fn memory() -> Arc<Self> {
        Arc::new(Self {
            path: None,
            mem: tokio::sync::Mutex::new(StoredMcpToken::default()),
        })
    }

    pub fn at(path: PathBuf) -> Arc<Self> {
        let initial = std::fs::read_to_string(&path)
            .ok()
            .and_then(|t| serde_json::from_str::<StoredMcpToken>(&t).ok())
            .unwrap_or_default();
        Arc::new(Self {
            path: Some(path),
            mem: tokio::sync::Mutex::new(initial),
        })
    }

    fn persist(&self, state: &StoredMcpToken) -> Result<(), ServerError> {
        let Some(file) = &self.path else {
            return Ok(());
        };
        if let Some(dir) = file.parent() {
            std::fs::create_dir_all(dir).map_err(|e| {
                ServerError::new(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "mcp_store_error",
                    format!("Could not create MCP directory: {e}"),
                )
            })?;
        }
        let text = serde_json::to_string_pretty(state).unwrap_or_else(|_| "{}".to_owned()) + "\n";
        save_private(file, &text).map_err(|e| {
            ServerError::new(
                StatusCode::INTERNAL_SERVER_ERROR,
                "mcp_store_error",
                format!("Could not save MCP token hash: {e}"),
            )
        })
    }

    pub async fn status(&self) -> (bool, Option<String>) {
        let g = self.mem.lock().await;
        (g.hash_hex.is_some(), g.token_hint.clone())
    }

    pub async fn rotate(&self) -> Result<(String, String), ServerError> {
        let mut raw = [0_u8; 32];
        getrandom::fill(&mut raw).map_err(|_| {
            ServerError::new(
                StatusCode::INTERNAL_SERVER_ERROR,
                "entropy_error",
                "Could not generate MCP bearer token",
            )
        })?;
        let token = format!("spk_mcp_{}", URL_SAFE_NO_PAD.encode(raw));
        let tail = &token[token.len().saturating_sub(4)..];
        let hint = format!("spk_mcp_••••{tail}");
        let hash_hex = sha256_hex(token.as_bytes());
        let next = StoredMcpToken {
            hash_hex: Some(hash_hex),
            token_hint: Some(hint.clone()),
        };
        let mut g = self.mem.lock().await;
        self.persist(&next)?;
        *g = next;
        Ok((token, hint))
    }

    pub async fn revoke(&self) -> Result<(), ServerError> {
        let next = StoredMcpToken::default();
        let mut g = self.mem.lock().await;
        self.persist(&next)?;
        *g = next;
        Ok(())
    }

    pub async fn verify(&self, candidate: &str) -> bool {
        let g = self.mem.lock().await;
        let Some(stored_hex) = g.hash_hex.as_deref() else {
            return false;
        };
        let candidate_hex = sha256_hex(candidate.trim().as_bytes());
        stored_hex
            .as_bytes()
            .ct_eq(candidate_hex.as_bytes())
            .into()
    }
}

fn sha256_hex(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(64);
    for b in digest {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

fn save_private(path: &FsPath, text: &str) -> std::io::Result<()> {
    let tmp = path.with_extension(format!("mcp-tmp-{}", std::process::id()));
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
        .route(
            "/api/mcp/token",
            get(token_status).post(rotate_token).delete(revoke_token),
        )
        .route("/api/mcp", post(handle_rpc))
}

#[derive(Serialize)]
struct McpTokenStatus {
    active: bool,
    token_hint: Option<String>,
    endpoint: &'static str,
}

#[derive(Serialize)]
struct McpTokenIssued {
    active: bool,
    token: String,
    token_hint: String,
    endpoint: &'static str,
}

async fn token_status(State(s): State<AppState>) -> Json<McpTokenStatus> {
    let (active, token_hint) = s.mcp_tokens.status().await;
    Json(McpTokenStatus {
        active,
        token_hint,
        endpoint: "/api/mcp",
    })
}

async fn rotate_token(State(s): State<AppState>) -> Result<Json<McpTokenIssued>, ServerError> {
    let (token, token_hint) = s.mcp_tokens.rotate().await?;
    Ok(Json(McpTokenIssued {
        active: true,
        token,
        token_hint,
        endpoint: "/api/mcp",
    }))
}

async fn revoke_token(State(s): State<AppState>) -> Result<StatusCode, ServerError> {
    s.mcp_tokens.revoke().await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Debug, Deserialize)]
struct JsonRpcRequest {
    #[allow(dead_code)]
    #[serde(default)]
    jsonrpc: String,
    #[serde(default)]
    id: Value,
    method: String,
    #[serde(default)]
    params: Value,
}

fn rpc_ok(id: Value, result: Value) -> Json<Value> {
    Json(json!({
        "jsonrpc": "2.0",
        "id": id,
        "result": result
    }))
}

fn rpc_err(id: Value, code: i64, message: impl Into<String>) -> Json<Value> {
    Json(json!({
        "jsonrpc": "2.0",
        "id": id,
        "error": {
            "code": code,
            "message": message.into()
        }
    }))
}

fn bearer_token(headers: &HeaderMap) -> Option<&str> {
    headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.trim().strip_prefix("Bearer "))
        .map(str::trim)
        .filter(|t| !t.is_empty())
}

async fn list_resources(s: &AppState) -> Result<Vec<Value>, ServerError> {
    let mut resources = Vec::new();
    // Sample project resources
    for artifact in ["spec", "pitch", "decisions", "interview"] {
        if let Ok(Some(rev)) = s.store.revision("meranti-yard", artifact).await {
            resources.push(json!({
                "uri": format!("spekin://projects/meranti-yard/{artifact}"),
                "name": format!("Meranti Yard · {artifact} r{}", rev.n),
                "mimeType": "text/markdown"
            }));
        }
    }
    // Live FsStore project resources
    if let Some(fs) = s.projects.as_ref() {
        for record in fs.list().map_err(map_store_error)? {
            let revs = fs.revisions(&record.id).map_err(map_store_error)?;
            for artifact in ["prd", "spec", "pitch", "decisions", "interview"] {
                if let Some(rev) = revs.get(artifact) {
                    resources.push(json!({
                        "uri": format!("spekin://projects/{}/{artifact}", record.id),
                        "name": format!("{} · {artifact} r{}", record.project.name, rev.n),
                        "mimeType": "text/markdown"
                    }));
                }
            }
        }
    }
    let _ = PlanningArtifact::ALL;
    Ok(resources)
}

async fn read_resource(s: &AppState, uri: &str) -> Result<Value, String> {
    let rest = uri
        .strip_prefix("spekin://projects/")
        .ok_or_else(|| format!("Unsupported resource URI: {uri}"))?;
    let (project_id, artifact) = rest
        .split_once('/')
        .ok_or_else(|| format!("Expected spekin://projects/<id>/<artifact>, got {uri}"))?;
    let target = s.target(project_id);
    if artifact == "contracts" {
        if target.live {
            let resp = crate::live::live_contracts_response(s, project_id)
                .map_err(|e| e.message)?;
            let text = serde_json::to_string_pretty(&resp).unwrap_or_default();
            return Ok(json!({
                "contents": [{ "uri": uri, "mimeType": "application/json", "text": text }]
            }));
        }
    }
    let rev = target
        .store
        .revision(project_id, artifact)
        .await
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("No accepted '{artifact}' revision found on project '{project_id}'"))?;
    Ok(json!({
        "contents": [{
            "uri": uri,
            "mimeType": "text/markdown",
            "text": rev.content,
            "revision": rev.n
        }]
    }))
}

async fn handle_rpc(
    State(s): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<JsonRpcRequest>,
) -> Result<Json<Value>, ServerError> {
    let Some(token) = bearer_token(&headers) else {
        return Err(ServerError::new(
            StatusCode::UNAUTHORIZED,
            "mcp_unauthorized",
            "Missing Authorization: Bearer <spk_mcp_token> header.",
        ));
    };
    if !s.mcp_tokens.verify(token).await {
        return Err(ServerError::new(
            StatusCode::UNAUTHORIZED,
            "mcp_unauthorized",
            "Invalid or revoked Spekin MCP bearer token.",
        ));
    }

    match req.method.as_str() {
        "initialize" => Ok(rpc_ok(
            req.id,
            json!({
                "protocolVersion": "2025-03-26",
                "capabilities": {
                    "resources": { "listChanged": false },
                    "tools": { "listChanged": false }
                },
                "serverInfo": {
                    "name": "spekin-mcp",
                    "version": env!("CARGO_PKG_VERSION")
                }
            }),
        )),
        "resources/list" => {
            let resources = list_resources(&s).await?;
            Ok(rpc_ok(req.id, json!({ "resources": resources })))
        }
        "resources/read" => {
            let uri = req
                .params
                .get("uri")
                .and_then(Value::as_str)
                .unwrap_or_default();
            match read_resource(&s, uri).await {
                Ok(val) => Ok(rpc_ok(req.id, val)),
                Err(msg) => Ok(rpc_err(req.id, -32602, msg)),
            }
        }
        "tools/list" => Ok(rpc_ok(
            req.id,
            json!({
                "tools": [
                    {
                        "name": "spekin_propose_change",
                        "description": "Create an exact diff Proposal on a project artifact for human review (never overwrites accepted revisions directly).",
                        "inputSchema": {
                            "type": "object",
                            "required": ["project_id", "artifact", "title", "proposed_content"],
                            "properties": {
                                "project_id": { "type": "string" },
                                "artifact": { "type": "string" },
                                "title": { "type": "string" },
                                "proposed_content": { "type": "string" }
                            }
                        }
                    },
                    {
                        "name": "spekin_record_evidence",
                        "description": "Record verified test check execution evidence against a build contract.",
                        "inputSchema": {
                            "type": "object",
                            "required": ["project_id", "check", "commit", "passed", "duration_ms", "log"],
                            "properties": {
                                "project_id": { "type": "string" },
                                "check": { "type": "string" },
                                "commit": { "type": "string" },
                                "passed": { "type": "boolean" },
                                "duration_ms": { "type": "integer" },
                                "log": { "type": "string" }
                            }
                        }
                    }
                ]
            }),
        )),
        "tools/call" => {
            let tool_name = req
                .params
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or_default();
            let args = req.params.get("arguments").cloned().unwrap_or(Value::Null);
            match tool_name {
                "spekin_propose_change" => {
                    let project_id = args
                        .get("project_id")
                        .and_then(Value::as_str)
                        .unwrap_or_default();
                    let artifact = args
                        .get("artifact")
                        .and_then(Value::as_str)
                        .unwrap_or("spec")
                        .to_owned();
                    let title = args
                        .get("title")
                        .and_then(Value::as_str)
                        .unwrap_or("MCP proposed change")
                        .to_owned();
                    let proposed_content = args
                        .get("proposed_content")
                        .and_then(Value::as_str)
                        .map(str::to_owned);
                    match create_project_proposal(
                        &s,
                        project_id,
                        CreateProposalInput {
                            id: None,
                            artifact,
                            title,
                            base: None,
                            hunks: None,
                            proposed_content,
                        },
                    )
                    .await
                    {
                        Ok(proposal) => Ok(rpc_ok(
                            req.id,
                            json!({
                                "isError": false,
                                "proposal": proposal,
                                "content": [{
                                    "type": "text",
                                    "text": format!("Created pending Proposal {} against base r{}.", proposal.id, proposal.base)
                                }]
                            }),
                        )),
                        Err(err) => Ok(rpc_ok(
                            req.id,
                            json!({
                                "isError": true,
                                "content": [{ "type": "text", "text": err.message }]
                            }),
                        )),
                    }
                }
                "spekin_record_evidence" => {
                    let project_id = args
                        .get("project_id")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_owned();
                    let check = args
                        .get("check")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_owned();
                    let commit = args
                        .get("commit")
                        .and_then(Value::as_str)
                        .unwrap_or("local")
                        .to_owned();
                    let passed = args
                        .get("passed")
                        .and_then(Value::as_bool)
                        .unwrap_or(false);
                    let duration_ms = args
                        .get("duration_ms")
                        .and_then(Value::as_u64)
                        .unwrap_or(1);
                    let log = args
                        .get("log")
                        .and_then(Value::as_str)
                        .unwrap_or("recorded via MCP")
                        .to_owned();
                    let ev_req = RecordEvidenceRequest {
                        check,
                        commit,
                        result: if passed {
                            EvidenceResult::Passed
                        } else {
                            EvidenceResult::Failed
                        },
                        duration_ms,
                        log,
                    };
                    match crate::live::record_contract_evidence(
                        State(s.clone()),
                        axum::extract::Path(project_id),
                        Json(ev_req),
                    )
                    .await
                    {
                        Ok(_) => Ok(rpc_ok(
                            req.id,
                            json!({
                                "isError": false,
                                "content": [{ "type": "text", "text": "Recorded check evidence." }]
                            }),
                        )),
                        Err(err) => Ok(rpc_ok(
                            req.id,
                            json!({
                                "isError": true,
                                "content": [{ "type": "text", "text": err.message }]
                            }),
                        )),
                    }
                }
                other => Ok(rpc_err(req.id, -32601, format!("Unknown MCP tool: {other}"))),
            }
        }
        other => Ok(rpc_err(
            req.id,
            -32601,
            format!("Method not found: {other}"),
        )),
    }
}
