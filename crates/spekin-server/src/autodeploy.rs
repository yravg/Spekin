//! Stage 08 Deployment (S72) local per-app autodeploy endpoints over `tools/app/deploy-app.mjs`.
//!
//! - `GET  /api/links/{id}/autodeploy`        -> live port, `launchd` service state, probe & recent log lines
//! - `GET  /api/links/{id}/autodeploy/logs`   -> tail of `~/.local/share/spekin/deploys/<id>.log` (paths scrubbed)
//! - `POST /api/links/{id}/autodeploy/deploy` -> pin, build, install/restart `launchd` service & wait for health (`local_only`)
//! - `POST /api/links/{id}/autodeploy/stop`   -> stop and unload the `launchd` service & watcher (`local_only`)

use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use axum::{
    Json,
    body::Bytes,
    extract::{Path as PathParam, Query, State},
    http::StatusCode,
};
use serde::Deserialize;
use spekin_core::{
    AutodeployActionResult, AutodeployLogsView, AutodeployRunRequest, AutodeployStatusView,
    LinkedProject, SITE_UP, scrub_home_paths,
};
use spekin_store_fs::DocStore;
use tokio::process::Command;
use tokio::time::timeout;

use crate::{AppState, ServerError, map_store_error};

const LINKS_DIR: &str = "links";

const STATUS_TIMEOUT: Duration = Duration::from_secs(15);
const LOGS_TIMEOUT: Duration = Duration::from_secs(10);
const STOP_TIMEOUT: Duration = Duration::from_secs(25);
const DEPLOY_TIMEOUT: Duration = Duration::from_secs(300);
const RESERVED_PORTS: [u16; 5] = [5173, 8787, 5180, 8790, 8791];

#[derive(Deserialize)]
pub(crate) struct IdPath {
    pub(crate) id: String,
}

#[derive(Deserialize, Default)]
pub(crate) struct LogsQuery {
    #[serde(default)]
    lines: Option<usize>,
}

fn validate_id(id: &str) -> Result<(), ServerError> {
    if id.is_empty()
        || id.starts_with('-')
        || !id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err(ServerError::bad_request(
            "invalid_link_id",
            format!("invalid linked app id: `{id}`"),
        ));
    }
    Ok(())
}

fn registry() -> Result<DocStore, ServerError> {
    let root = std::env::var_os("SPEKIN_DATA")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .ok_or_else(|| {
            ServerError::new(
                StatusCode::SERVICE_UNAVAILABLE,
                "links_unavailable",
                "this server keeps no link records: start it with SPEKIN_DATA (npm run app does)",
            )
        })?;
    DocStore::open(root.join(LINKS_DIR)).map_err(map_store_error)
}

fn load_record(store: &DocStore, id: &str) -> Result<LinkedProject, ServerError> {
    validate_id(id)?;
    store
        .get::<LinkedProject>(id)
        .map_err(map_store_error)?
        .ok_or_else(|| {
            ServerError::not_found("link_not_found", format!("no linked folder with id `{id}`"))
        })
}

fn deploy_script_path() -> Result<PathBuf, ServerError> {
    if let Some(custom) = std::env::var_os("SPEKIN_DEPLOY_APP_SCRIPT").filter(|v| !v.is_empty()) {
        let p = PathBuf::from(custom);
        if p.is_file() {
            return Ok(p);
        }
        return Err(ServerError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "autodeploy_script_missing",
            "configured SPEKIN_DEPLOY_APP_SCRIPT does not point to a file",
        ));
    }
    let manifest_rel = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tools/app/deploy-app.mjs");
    if manifest_rel.is_file() {
        return Ok(manifest_rel);
    }
    let cwd_rel = PathBuf::from("tools/app/deploy-app.mjs");
    if cwd_rel.is_file() {
        return Ok(cwd_rel);
    }
    Err(ServerError::new(
        StatusCode::INTERNAL_SERVER_ERROR,
        "autodeploy_script_missing",
        "tools/app/deploy-app.mjs could not be located",
    ))
}

fn node_binary() -> PathBuf {
    if let Some(custom) = std::env::var_os("SPEKIN_NODE_BIN").filter(|v| !v.is_empty()) {
        return PathBuf::from(custom);
    }
    if let Some(path_var) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_var) {
            let candidate = dir.join("node");
            if candidate.is_file() {
                return candidate;
            }
        }
    }
    for candidate in ["/opt/homebrew/bin/node", "/usr/local/bin/node"] {
        let p = Path::new(candidate);
        if p.is_file() {
            return p.to_path_buf();
        }
    }
    PathBuf::from("node")
}

fn home_string() -> Option<String> {
    std::env::var("HOME").ok().filter(|s| !s.is_empty())
}

struct ScriptOutput {
    code: i32,
    stdout: String,
    stderr: String,
}

async fn run_script(args: &[String], max_wait: Duration) -> Result<ScriptOutput, ServerError> {
    let script = deploy_script_path()?;
    let node = node_binary();
    let mut cmd = Command::new(node);
    cmd.arg(script).args(args).kill_on_drop(true);

    let output = timeout(max_wait, cmd.output())
        .await
        .map_err(|_| {
            ServerError::new(
                StatusCode::GATEWAY_TIMEOUT,
                "autodeploy_timeout",
                format!("deploy-app timed out after {} seconds", max_wait.as_secs()),
            )
        })?
        .map_err(|err| {
            ServerError::new(
                StatusCode::INTERNAL_SERVER_ERROR,
                "autodeploy_spawn_failed",
                format!("could not start node for deploy-app: {err}"),
            )
        })?;

    Ok(ScriptOutput {
        code: output.status.code().unwrap_or(1),
        stdout: String::from_utf8_lossy(&output.stdout).trim().to_string(),
        stderr: String::from_utf8_lossy(&output.stderr).trim().to_string(),
    })
}

async fn fetch_status_view(id: &str) -> Result<AutodeployStatusView, ServerError> {
    let args = vec!["status".to_string(), id.to_string()];
    let out = run_script(&args, STATUS_TIMEOUT).await?;
    let home = home_string();
    if out.code != 0 {
        let msg = if !out.stderr.is_empty() {
            &out.stderr
        } else {
            &out.stdout
        };
        return Err(ServerError::new(
            StatusCode::BAD_GATEWAY,
            "autodeploy_status_failed",
            scrub_home_paths(msg, home.as_deref()),
        ));
    }
    let mut view: AutodeployStatusView = serde_json::from_str(&out.stdout).map_err(|err| {
        ServerError::new(
            StatusCode::BAD_GATEWAY,
            "autodeploy_bad_json",
            format!("deploy-app returned invalid status JSON: {err}"),
        )
    })?;
    view.recent_logs = view
        .recent_logs
        .into_iter()
        .filter(|l| !l.trim().is_empty())
        .map(|l| scrub_home_paths(&l, home.as_deref()))
        .collect();
    Ok(view)
}

fn unix_now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

pub(crate) async fn status(
    State(_s): State<AppState>,
    PathParam(IdPath { id }): PathParam<IdPath>,
) -> Result<Json<AutodeployStatusView>, ServerError> {
    let store = registry()?;
    let record = load_record(&store, &id)?;
    let view = fetch_status_view(&record.id).await?;
    Ok(Json(view))
}

pub(crate) async fn logs(
    State(_s): State<AppState>,
    PathParam(IdPath { id }): PathParam<IdPath>,
    Query(q): Query<LogsQuery>,
) -> Result<Json<AutodeployLogsView>, ServerError> {
    let store = registry()?;
    let record = load_record(&store, &id)?;
    let count = q.lines.unwrap_or(60).clamp(1, 200);
    let args = vec![
        "logs".to_string(),
        record.id.clone(),
        "--lines".to_string(),
        count.to_string(),
    ];
    let out = run_script(&args, LOGS_TIMEOUT).await?;
    let home = home_string();
    if out.code != 0 {
        let msg = if !out.stderr.is_empty() {
            &out.stderr
        } else {
            &out.stdout
        };
        return Err(ServerError::new(
            StatusCode::BAD_GATEWAY,
            "autodeploy_logs_failed",
            scrub_home_paths(msg, home.as_deref()),
        ));
    }
    let text = scrub_home_paths(&out.stdout, home.as_deref());
    let lines = if text.trim().is_empty() {
        Vec::new()
    } else {
        text.lines().map(str::to_string).collect()
    };
    Ok(Json(AutodeployLogsView {
        id: record.id,
        lines,
        text,
    }))
}

pub(crate) async fn deploy(
    State(_s): State<AppState>,
    PathParam(IdPath { id }): PathParam<IdPath>,
    body: Bytes,
) -> Result<Json<AutodeployActionResult>, ServerError> {
    let store = registry()?;
    let record = load_record(&store, &id)?;
    if !Path::new(&record.path).is_dir() {
        return Err(ServerError::conflict(
            "folder_missing",
            "the linked folder is not at its path on this computer; relink it before deploying",
        ));
    }

    let req: AutodeployRunRequest = if body.is_empty() {
        AutodeployRunRequest::default()
    } else {
        serde_json::from_slice(&body).map_err(|err| {
            ServerError::bad_request(
                "invalid_json",
                format!("invalid deploy request body: {err}"),
            )
        })?
    };

    if let Some(p) = req.port {
        if p < 1024 {
            return Err(ServerError::unprocessable(
                "invalid_port",
                "port must be between 1024 and 65535",
            ));
        }
        if RESERVED_PORTS.contains(&p) {
            return Err(ServerError::conflict(
                "port_reserved",
                format!("port {p} is reserved by Spekin itself"),
            ));
        }
    }

    let mut args = vec!["deploy".to_string(), record.id.clone()];
    if let Some(p) = req.port {
        args.push("--port".to_string());
        args.push(p.to_string());
    }
    if req.watch {
        args.push("--watch".to_string());
    }
    if req.allow_dirty {
        args.push("--allow-dirty".to_string());
    }

    let out = run_script(&args, DEPLOY_TIMEOUT).await?;
    let home = home_string();
    if out.code != 0 {
        let raw = if !out.stderr.is_empty() {
            &out.stderr
        } else {
            &out.stdout
        };
        let scrubbed = scrub_home_paths(raw, home.as_deref());
        if scrubbed.contains("refused") || scrubbed.contains("reserved by the Spekin platform") {
            return Err(ServerError::conflict("autodeploy_refused", scrubbed));
        }
        return Err(ServerError::new(
            StatusCode::BAD_GATEWAY,
            "autodeploy_failed",
            scrubbed,
        ));
    }

    let status_view = fetch_status_view(&record.id).await?;
    if let Ok(Some(mut latest)) = store.get::<LinkedProject>(&record.id)
        && status_view.health.up
        && !latest.hosting.url_by_owner
        && (latest.hosting.url.is_empty() || latest.hosting.provider == "Local launchd")
    {
        latest.hosting.url = status_view.url.clone();
        if latest.hosting.provider.is_empty() {
            latest.hosting.provider = "Local launchd".to_string();
        }
        latest.hosting.status = SITE_UP.to_string();
        latest.updated_at = unix_now();
        let _ = store.put(&record.id, &latest);
    }

    let summary = scrub_home_paths(
        if out.stdout.is_empty() {
            "Deployed locally."
        } else {
            &out.stdout
        },
        home.as_deref(),
    );

    Ok(Json(AutodeployActionResult {
        ok: status_view.health.up,
        summary,
        status: status_view,
    }))
}

pub(crate) async fn stop(
    State(_s): State<AppState>,
    PathParam(IdPath { id }): PathParam<IdPath>,
) -> Result<Json<AutodeployActionResult>, ServerError> {
    let store = registry()?;
    let record = load_record(&store, &id)?;
    let args = vec!["stop".to_string(), record.id.clone()];
    let out = run_script(&args, STOP_TIMEOUT).await?;
    let home = home_string();
    if out.code != 0 {
        let raw = if !out.stderr.is_empty() {
            &out.stderr
        } else {
            &out.stdout
        };
        return Err(ServerError::new(
            StatusCode::BAD_GATEWAY,
            "autodeploy_stop_failed",
            scrub_home_paths(raw, home.as_deref()),
        ));
    }
    let status_view = fetch_status_view(&record.id).await?;
    let summary = scrub_home_paths(
        if out.stdout.is_empty() {
            "Stopped local service."
        } else {
            &out.stdout
        },
        home.as_deref(),
    );
    Ok(Json(AutodeployActionResult {
        ok: true,
        summary,
        status: status_view,
    }))
}
