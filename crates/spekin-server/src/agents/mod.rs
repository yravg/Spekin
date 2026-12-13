//! OD-B1: the `agents` group of the engine's API (ADR 0009), with the same paths and answers:
//! which agent CLIs this computer has, their versions and sign-in state.
//!
//! `GET /api/agents` (add `?stream=1` for server-sent events, one per agent as it settles). The
//! two action routes answer the engine's refusals; the actions themselves (open a terminal,
//! install software) are not ported.
//!
//! Ported from the OpenDesign daemon (Apache-2.0, copyright the OpenDesign authors; see NOTICE):
//! runtimes/{detection,executables,launch,env,auth,diagnostics,metadata,mmd-routes,
//! qwen-settings}.ts, app-config.ts and routes/{static-resource,daemon}.ts.

mod acp;
mod app_config;
mod classify;
mod defs;
mod detect;
mod diagnostics;
mod environment;
mod host;
mod lists;
mod metadata;
mod models;
mod probe;
mod resolve;
mod vela;

use std::convert::Infallible;
use std::sync::Arc;

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::StatusCode,
    middleware,
    response::{
        IntoResponse, Response,
        sse::{Event, Sse},
    },
    routing::{get, post},
};
use futures_util::StreamExt;
use futures_util::future::join_all;
use futures_util::stream::{self, FuturesUnordered};
use serde::Deserialize;
use serde_json::{Value, json};

pub use host::AgentHost;
pub use probe::{Dialogue, ProbeRequest, ProbeResult, Prober, ProcessProber, SpawnFailure, Turn};

use crate::AppState;
use crate::local::local_only;
use detect::{Folders, detect};

pub(crate) fn engine_version() -> &'static str {
    &defs::table().engine_version
}

/// The engine's agent ids in its order (`AGENT_DEFS.map((agent) => agent.id)`).
pub(crate) fn agent_ids() -> Vec<String> {
    defs::table().agents.iter().map(|a| a.id.clone()).collect()
}

#[derive(Deserialize)]
struct ListQuery {
    stream: Option<String>,
    /// `fresh=1`: probe again now (Models and usage, Rescan), and keep the new list.
    fresh: Option<String>,
}

fn refuse(status: StatusCode, body: Value) -> Response {
    (status, Json(body)).into_response()
}

/// Every agent in the table's order, or each as soon as it settles when streamed.
async fn list(State(state): State<AppState>, Query(query): Query<ListQuery>) -> Response {
    let host: Arc<AgentHost> = state.agents.clone();
    let settings = match host.settings().await {
        Ok(settings) => Arc::new(settings),
        Err(error) => {
            let body = json!({"error": error.to_string()});
            return refuse(StatusCode::INTERNAL_SERVER_ERROR, body);
        }
    };
    let streamed = matches!(query.stream.as_deref(), Some("1" | "true"));
    let fresh = matches!(query.fresh.as_deref(), Some("1" | "true"));
    let key = format!("{settings:?}");
    if !streamed
        && !fresh
        && let Some(agents) = host.cached_list(&key)
    {
        return Json(json!({"agents": agents})).into_response();
    }
    let folders = Arc::new(Folders::of(&host));
    let keeper = host.clone();
    let all = defs::table().agents.iter().map(move |def| {
        let (host, settings, folders) = (host.clone(), settings.clone(), folders.clone());
        async move { detect(&host, def, &settings, &folders).await }
    });
    if !streamed {
        let agents: Vec<Value> = join_all(all).await;
        keeper.keep_list(key, &agents);
        return Json(json!({"agents": agents})).into_response();
    }
    let agents = all
        .collect::<FuturesUnordered<_>>()
        .map(|agent| Event::default().event("agent").data(agent.to_string()));
    let done = stream::once(async { Event::default().event("done").data("{}") });
    let events = agents.chain(done).map(Ok::<_, Infallible>);
    ([("x-accel-buffering", "no")], Sse::new(events)).into_response()
}

async fn oauth_launch(Path(id): Path<String>) -> Response {
    let (status, error) = if id == "antigravity" {
        let why = "oauth-launch is not ported to this server yet (it opens a terminal and runs agy): use the engine";
        (StatusCode::NOT_IMPLEMENTED, why.to_owned())
    } else {
        let why = format!("oauth-launch is only supported for antigravity, got {id}");
        (StatusCode::BAD_REQUEST, why)
    };
    refuse(status, json!({"ok": false, "error": error}))
}

async fn install_companion(Path(id): Path<String>) -> Response {
    let (status, code, message) = if id == "deepseek-harness" {
        (
            StatusCode::NOT_IMPLEMENTED,
            "NOT_IMPLEMENTED",
            "installing the DeepSeek Harness connection is not ported to this server yet: use the engine",
        )
    } else {
        (
            StatusCode::BAD_REQUEST,
            "BAD_REQUEST",
            "This agent has no OpenDesign connection component.",
        )
    };
    refuse(status, json!({"error": {"code": code, "message": message}}))
}

pub(crate) fn routes(state: &AppState) -> Router<AppState> {
    Router::new()
        // OD-B5: the engine's own paths, which the web app's proxy sends here.
        .route("/od/api/health", get(crate::health::health))
        .route("/od/api/agents", get(list))
        // ADR 0010: the app settings Planning reads and writes (the chosen agent).
        .route(
            "/od/api/app-config",
            get(app_config::get_config).put(app_config::put_config),
        )
        .route("/api/agents", get(list))
        .route("/api/agents/{id}/oauth-launch", post(oauth_launch))
        .route(
            "/api/agents/{id}/companion/install",
            post(install_companion),
        )
        .route_layer(middleware::from_fn_with_state(state.clone(), local_only))
}
