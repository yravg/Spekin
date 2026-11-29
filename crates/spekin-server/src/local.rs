//! The guard on the engine's routes (OD-B1, OD-B2): they run programs and keep files on this
//! computer, so another web page must not reach them. A foreign `Origin` is refused as the engine
//! refuses it, and every request must name this computer as its host: since OD-B3 these routes
//! read project files, so a DNS-rebinding page (a foreign name resolving to 127.0.0.1) must not
//! read them either.

use axum::{
    Json,
    extract::{Request, State},
    http::{HeaderMap, StatusCode, header},
    middleware::Next,
    response::{IntoResponse, Response},
};
use serde_json::json;

use crate::AppState;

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

/// The middleware for those routes.
pub(crate) async fn local_only(
    State(state): State<AppState>,
    request: Request,
    next: Next,
) -> Response {
    let headers = request.headers();
    if let Some(origin) = header_text(headers, header::ORIGIN)
        && origin != state.config.web_origin
        && !is_local_origin(origin)
    {
        let body = json!({"error": "Cross-origin requests are not allowed"});
        return (StatusCode::FORBIDDEN, Json(body)).into_response();
    }
    if let Some(refused) = foreign_host(headers) {
        return refused;
    }
    next.run(request).await
}

/// The refusal of a request that does not name this computer as its host. Every one of these
/// routes asks this, also one that takes another origin (a sandboxed frame's `null`).
pub(crate) fn foreign_host(headers: &HeaderMap) -> Option<Response> {
    if header_text(headers, header::HOST).is_some_and(is_local_host) {
        return None;
    }
    let body = json!({"error": {
        "code": "FORBIDDEN",
        "message": "request host must be a loopback daemon address",
        "details": {"header": "host"},
    }});
    Some((StatusCode::FORBIDDEN, Json(body)).into_response())
}
