//! The guard on the engine's routes (OD-B1, OD-B2): they run programs and keep files on this
//! computer, so another web page must not reach them. A foreign `Origin` is refused as the engine
//! refuses it, and every request must name this computer as its host: since OD-B3 these routes
//! read project files, so a DNS-rebinding page (a foreign name resolving to 127.0.0.1) must not
//! read them either. Since OD-B5 they read the engine's own projects, so, as in the engine, a
//! page on another local port is another site, and a powered preview reaches nothing here.

use axum::{
    Json,
    extract::{Request, State},
    http::{HeaderMap, Method, StatusCode, header},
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

/// The authority of an `http(s)` origin on this computer.
fn local_authority(origin: &str) -> Option<&str> {
    origin
        .strip_prefix("http://")
        .or_else(|| origin.strip_prefix("https://"))
        .filter(|rest| !rest.contains(['/', '@', '?', '#']) && is_local_host(rest))
}

/// The port an authority names, if it names one.
fn port(authority: &str) -> Option<&str> {
    let after = match authority.strip_prefix('[') {
        Some(v6) => v6.split_once(']')?.1,
        None => authority,
    };
    after.rsplit_once(':').map(|(_, port)| port)
}

/// The engine's rule (`isAllowedBrowserOrigin`): the web app's origin; a page of this computer
/// on the web app's port or on the port the request named; or, to read only, a local page
/// without a port.
fn allowed_origin(origin: &str, host: &str, web_origin: &str, method: &Method) -> bool {
    if origin == web_origin {
        return true;
    }
    let Some(authority) = local_authority(origin) else {
        return false;
    };
    match port(authority) {
        Some(of_page) => {
            let web = web_origin.split_once("://").and_then(|(_, a)| port(a));
            Some(of_page) == web || Some(of_page) == port(host)
        }
        None => method == Method::GET,
    }
}

/// A project's powered preview runs on its own name, `od-<hash>.localhost`. The engine keeps
/// it away from every other route, and sends it nowhere else.
fn from_powered_preview(headers: &HeaderMap) -> bool {
    header_text(headers, header::REFERER)
        .and_then(|referer| referer.split_once("://"))
        .and_then(|(_, rest)| rest.split('/').next())
        .map(|authority| authority.split(':').next().unwrap_or_default())
        .is_some_and(|name| name.starts_with("od-") && name.ends_with(".localhost"))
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
    let host = header_text(headers, header::HOST).unwrap_or("");
    let foreign_page = header_text(headers, header::ORIGIN).is_some_and(|origin| {
        !allowed_origin(origin, host, &state.config.web_origin, request.method())
    });
    if foreign_page || from_powered_preview(headers) {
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

/// Refuse requests carrying a cross-origin `Origin` or powered-preview `Referer`.
pub(crate) fn foreign_origin(
    headers: &HeaderMap,
    web_origin: &str,
    method: &Method,
) -> Option<Response> {
    let host = header_text(headers, header::HOST).unwrap_or("");
    let foreign_page = header_text(headers, header::ORIGIN)
        .is_some_and(|origin| !allowed_origin(origin, host, web_origin, method));
    if foreign_page || from_powered_preview(headers) {
        let body = json!({"error": "Cross-origin requests are not allowed"});
        return Some((StatusCode::FORBIDDEN, Json(body)).into_response());
    }
    None
}
