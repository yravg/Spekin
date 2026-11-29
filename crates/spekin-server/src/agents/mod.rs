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

mod classify;
mod defs;
mod detect;
mod diagnostics;
mod environment;
mod host;
mod metadata;
mod models;
mod probe;
mod resolve;

use std::convert::Infallible;
use std::sync::Arc;

use axum::{
    Json, Router,
    extract::{Path, Query, Request, State},
    http::{HeaderMap, Method, StatusCode, header},
    middleware::{self, Next},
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
pub use probe::{ProbeRequest, ProbeResult, Prober, ProcessProber, SpawnFailure};

use crate::AppState;
use detect::{Folders, detect};

pub(crate) fn engine_version() -> &'static str {
    &defs::table().engine_version
}

#[derive(Deserialize)]
struct ListQuery {
    stream: Option<String>,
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
    let folders = Arc::new(Folders::of(&host));
    let all = defs::table().agents.iter().map(move |def| {
        let (host, settings, folders) = (host.clone(), settings.clone(), folders.clone());
        async move { detect(&host, def, &settings, &folders).await }
    });
    if !matches!(query.stream.as_deref(), Some("1" | "true")) {
        let agents: Vec<Value> = join_all(all).await;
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

/// `localhost`, `127.x.x.x` or `[::1]`, with or without a port.
fn is_local_host(authority: &str) -> bool {
    let host = match authority.strip_prefix('[') {
        Some(v6) => v6.split_once(']').map_or("", |(host, _)| host),
        None => authority
            .split_once(':')
            .map_or(authority, |(host, _)| host),
    };
    host.eq_ignore_ascii_case("localhost")
        || host
            .parse::<std::net::IpAddr>()
            .is_ok_and(|ip| ip.is_loopback())
}

/// An `http(s)` origin on this computer.
fn is_local_origin(origin: &str) -> bool {
    origin
        .strip_prefix("http://")
        .or_else(|| origin.strip_prefix("https://"))
        .is_some_and(|rest| !rest.contains(['/', '@', '?', '#']) && is_local_host(rest))
}

/// A header's text; an unreadable one is empty, which no check accepts.
fn header_text(headers: &HeaderMap, name: header::HeaderName) -> Option<&str> {
    headers.get(name).map(|v| v.to_str().unwrap_or(""))
}

/// These routes start programs, so another web page must not reach them: a foreign `Origin` is
/// refused as the engine refuses it, and a `POST` must also name this computer as its host.
async fn local_only(State(state): State<AppState>, request: Request, next: Next) -> Response {
    let headers = request.headers();
    if let Some(origin) = header_text(headers, header::ORIGIN)
        && origin != state.config.web_origin
        && !is_local_origin(origin)
    {
        let body = json!({"error": "Cross-origin requests are not allowed"});
        return refuse(StatusCode::FORBIDDEN, body);
    }
    if request.method() == Method::POST
        && !header_text(headers, header::HOST).is_some_and(is_local_host)
    {
        let body = json!({"error": {
            "code": "FORBIDDEN",
            "message": "request host must be a loopback daemon address",
            "details": {"header": "host"},
        }});
        return refuse(StatusCode::FORBIDDEN, body);
    }
    next.run(request).await
}

pub(crate) fn routes(state: &AppState) -> Router<AppState> {
    Router::new()
        .route("/api/agents", get(list))
        .route("/api/agents/{id}/oauth-launch", post(oauth_launch))
        .route(
            "/api/agents/{id}/companion/install",
            post(install_companion),
        )
        .route_layer(middleware::from_fn_with_state(state.clone(), local_only))
}
