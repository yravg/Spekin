//! IMP-32: server hardening as Axum / tower-http layers.
//!
//! Every rule here is a layer with its own test in
//! `crates/spekin-server/tests/hardening.rs`. The layers add no business rules:
//! they only bound requests, pin CORS to one web origin, add response headers
//! and keep error text free of request data (ADR 0002).

use std::net::Ipv6Addr;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::{
    Json, Router,
    body::Body,
    extract::{Request, State},
    http::{HeaderMap, HeaderValue, Method, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
};
use http_body_util::BodyExt;
use spekin_core::ApiErrorBody;
use tower_http::cors::{AllowOrigin, CorsLayer};

use crate::conversations;
use crate::files;

/// 1 MB request body ceiling.
pub const BODY_LIMIT_BYTES: usize = 1024 * 1024;
/// `POST …/references` carries one image of at most 10 MB as base64 (OD-A5), about 14 MB.
pub const UPLOAD_LIMIT_BYTES: usize = 15 * 1024 * 1024;
/// How much of a refused body is still read and thrown away, so a sender that writes its whole
/// body before reading gets the 413 instead of a broken connection (OD-A8). Past this, give up.
pub const DRAIN_LIMIT_BYTES: usize = 64 * 1024 * 1024;
/// A request that is still running after this long gets a typed 504.
pub const REQUEST_TIMEOUT: Duration = Duration::from_secs(15);
/// `GET /api/agents` waits on other programs: up to eight copies of a CLI, each with its own
/// probe timeout of up to 15 s.
pub const DETECTION_TIMEOUT: Duration = Duration::from_secs(150);
/// The GitHub adapter has its own, independent client timeout.
pub const GITHUB_TIMEOUT: Duration = Duration::from_secs(20);
/// The only web origin CORS is allowed to reflect.
pub const DEFAULT_WEB_ORIGIN: &str = "http://127.0.0.1:5173";
/// The API binds to loopback unless `SPEKIN_BIND` says otherwise.
pub const DEFAULT_BIND: &str = "127.0.0.1:8787";

/// A tiny in-memory log used by the hardening layers. Nothing that came from a
/// request (body, header, token, file path) is ever recorded here: only fixed
/// reason strings, so a test can prove a fake token is not echoed.
#[derive(Clone, Default)]
pub struct Log {
    lines: Arc<Mutex<Vec<String>>>,
}

impl Log {
    pub fn record(&self, line: impl Into<String>) {
        self.lines.lock().expect("log lock").push(line.into());
    }

    pub fn lines(&self) -> Vec<String> {
        self.lines.lock().expect("log lock").clone()
    }
}

pub struct TokenBucket {
    capacity: f64,
    refill_per_sec: f64,
    state: Mutex<(f64, std::time::Instant)>,
}

impl TokenBucket {
    pub fn new(burst: u32, refill_per_sec: u32) -> Self {
        let cap = f64::from(burst.max(1));
        Self {
            capacity: cap,
            refill_per_sec: f64::from(refill_per_sec),
            state: Mutex::new((cap, std::time::Instant::now())),
        }
    }

    pub fn try_acquire(&self) -> bool {
        let mut guard = self.state.lock().expect("rate limiter lock");
        let now = std::time::Instant::now();
        let elapsed = now.duration_since(guard.1).as_secs_f64();
        guard.0 = (guard.0 + elapsed * self.refill_per_sec).min(self.capacity);
        guard.1 = now;
        if guard.0 >= 1.0 {
            guard.0 -= 1.0;
            true
        } else {
            false
        }
    }
}

/// Values behind [`apply_hardening`]. Tests can narrow the timeout or change
/// the web origin without touching process environment.
#[derive(Clone)]
pub struct HardeningConfig {
    pub body_limit: usize,
    pub timeout: Duration,
    /// The longer limit for `GET /api/agents`.
    pub detection_timeout: Duration,
    pub web_origin: String,
    pub enable_hsts: bool,
    pub rate_limit: Option<Arc<TokenBucket>>,
    pub log: Log,
}

impl Default for HardeningConfig {
    fn default() -> Self {
        Self {
            body_limit: BODY_LIMIT_BYTES,
            timeout: REQUEST_TIMEOUT,
            detection_timeout: DETECTION_TIMEOUT,
            web_origin: DEFAULT_WEB_ORIGIN.to_owned(),
            enable_hsts: false,
            rate_limit: None,
            log: Log::default(),
        }
    }
}

impl HardeningConfig {
    pub fn from_env() -> Self {
        let enable_hsts = std::env::var("SPEKIN_HSTS")
            .ok()
            .is_some_and(|v| matches!(v.trim(), "1" | "true" | "yes"));
        let rate_limit = std::env::var("SPEKIN_RATE_LIMIT_BURST")
            .ok()
            .and_then(|v| v.trim().parse::<u32>().ok())
            .filter(|b| *b > 0)
            .map(|burst| {
                let refill = std::env::var("SPEKIN_RATE_LIMIT_PER_SEC")
                    .ok()
                    .and_then(|v| v.trim().parse::<u32>().ok())
                    .unwrap_or(burst);
                Arc::new(TokenBucket::new(burst, refill))
            });
        Self {
            web_origin: std::env::var("SPEKIN_WEB_ORIGIN")
                .unwrap_or_else(|_| DEFAULT_WEB_ORIGIN.to_owned()),
            enable_hsts,
            rate_limit,
            ..Self::default()
        }
    }

    pub fn with_timeout(mut self, timeout: Duration) -> Self {
        self.timeout = timeout;
        self
    }

    pub fn with_web_origin(mut self, origin: impl Into<String>) -> Self {
        self.web_origin = origin.into();
        self
    }

    #[must_use]
    pub fn with_hsts(mut self, enabled: bool) -> Self {
        self.enable_hsts = enabled;
        self
    }

    #[must_use]
    pub fn with_rate_limit(mut self, burst: u32, refill_per_sec: u32) -> Self {
        self.rate_limit = Some(Arc::new(TokenBucket::new(burst, refill_per_sec)));
        self
    }
}

/// The socket address the server binds to. Only `SPEKIN_BIND` changes it;
/// the default is always the loopback interface.
pub fn bind_addr() -> String {
    std::env::var("SPEKIN_BIND").unwrap_or_else(|_| DEFAULT_BIND.to_owned())
}

/// Whether an address stays on the local machine. Used for the startup warning
/// when an operator deliberately binds to a wider interface.
pub fn is_loopback(addr: &str) -> bool {
    let host = addr
        .rsplit_once(':')
        .map_or(addr, |(host, _)| host)
        .trim_matches(['[', ']']);
    host == "localhost"
        || host == "127.0.0.1"
        || host.parse::<Ipv6Addr>().is_ok_and(|ip| ip.is_loopback())
}

/// A typed error that never includes request data.
fn typed_error(status: StatusCode, code: &'static str, message: &'static str) -> Response {
    (
        status,
        Json(ApiErrorBody {
            code: code.to_owned(),
            message: message.to_owned(),
        }),
    )
        .into_response()
}

/// OD-B3: the two routes of the engine's contract that take files.
#[derive(Clone, Copy)]
enum EngineFileRoute {
    /// `POST /od/api/projects/{id}/files`: one file, as JSON or as a form.
    Write,
    /// `POST /od/api/projects/{id}/upload`: a form of files.
    Upload,
}

fn engine_file_route(path: &str) -> Option<EngineFileRoute> {
    let rest = path.strip_prefix("/od/api/projects/")?;
    match rest.split_once('/')?.1 {
        "files" => Some(EngineFileRoute::Write),
        "upload" => Some(EngineFileRoute::Upload),
        _ => None,
    }
}

/// The engine's conversation routes (OD-B7), whose messages carry a whole turn's events.
fn engine_chat_route(path: &str) -> bool {
    path.starts_with("/od/api/projects/") && path.split('/').nth(5) == Some("conversations")
}

/// Buffer the whole body under the byte cap, then put it back for the handlers. A body over the
/// cap is read on, up to [`DRAIN_LIMIT_BYTES`] and the request timeout, before the 413.
///
/// IMP-35 follow-up on #24: tower-http's `RequestBodyLimitLayer` rejects an
/// oversized `Content-Length` up front, but only wraps a chunked body in a
/// `Limited` stream — if a handler never reads that body, no error is ever
/// raised. Reading it here makes the typed 413 unconditional, with or without
/// a `Content-Length`, and keeps the error body free of request data.
async fn streaming_body_limit(
    State(cfg): State<HardeningConfig>,
    req: Request,
    next: Next,
) -> Response {
    let (parts, mut body) = req.into_parts();
    let upload =
        parts.uri.path().starts_with("/api/projects/") && parts.uri.path().ends_with("/references");
    let engine = engine_file_route(parts.uri.path());
    let limit = match engine {
        Some(EngineFileRoute::Write) => files::WRITE_REQUEST_LIMIT,
        Some(EngineFileRoute::Upload) => files::UPLOAD_REQUEST_LIMIT,
        None if upload => UPLOAD_LIMIT_BYTES,
        None if engine_chat_route(parts.uri.path()) => conversations::REQUEST_LIMIT,
        None => cfg.body_limit,
    };
    let mut kept = Vec::new();
    let mut size = 0_usize;
    while let Some(frame) = body.frame().await {
        let Ok(frame) = frame else {
            cfg.log.record("request rejected: body could not be read");
            return typed_error(
                StatusCode::BAD_REQUEST,
                "invalid_body",
                "request body could not be read",
            );
        };
        let Ok(data) = frame.into_data() else {
            continue;
        };
        size = size.saturating_add(data.len());
        if size <= limit {
            kept.extend_from_slice(&data);
        } else if size >= DRAIN_LIMIT_BYTES {
            break;
        } else {
            // Refused: the rest is read and thrown away, so the sender gets the answer.
            kept = Vec::new();
        }
    }
    if size > limit {
        cfg.log.record("request rejected: body too large");
        if engine.is_some() {
            // The engine's own words and shape for a file that is too large.
            let body = serde_json::json!({"error": {
                "code": "PAYLOAD_TOO_LARGE",
                "message": "file too large",
                "details": {"legacyCode": "LIMIT_FILE_SIZE"},
            }});
            return (StatusCode::PAYLOAD_TOO_LARGE, Json(body)).into_response();
        }
        return typed_error(
            StatusCode::PAYLOAD_TOO_LARGE,
            "payload_too_large",
            if upload {
                "an image can be at most 10 MB"
            } else {
                "request body exceeds the 1 MB limit"
            },
        );
    }
    next.run(Request::from_parts(parts, Body::from(kept))).await
}

/// POST routes that carry a body accept `application/json` only. A body-less
/// POST (accept, delete, restore) is allowed through: clients send it with an
/// `Accept` header and no body. The check is about media type, not about echoing
/// anything from the request.
async fn json_only(State(cfg): State<HardeningConfig>, req: Request, next: Next) -> Response {
    if req.method() == Method::POST {
        let content_type = req
            .headers()
            .get(header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok());
        // Browsers and Node send `Content-Length: 0` on a POST that has no body.
        let has_body = req
            .headers()
            .get(header::CONTENT_LENGTH)
            .is_some_and(|length| length != "0")
            || req.headers().contains_key(header::TRANSFER_ENCODING);
        let is_json = content_type.is_some_and(|value| {
            value
                .split(';')
                .next()
                .is_some_and(|mime| mime.trim().eq_ignore_ascii_case("application/json"))
        });
        // The engine's two file routes take forms too (OD-B3), and answer any other body as
        // the engine does: they read JSON and forms only, and their guard refuses a foreign
        // `Origin`, which is what keeps another site's form out.
        let engine = engine_file_route(req.uri().path()).is_some();
        if (has_body || content_type.is_some()) && !is_json && !engine {
            cfg.log
                .record("request rejected: unsupported media type on POST");
            return typed_error(
                StatusCode::UNSUPPORTED_MEDIA_TYPE,
                "unsupported_media_type",
                "POST requests must use application/json",
            );
        }
    }
    next.run(req).await
}

fn route_timeout(cfg: &HardeningConfig, method: &Method, path: &str) -> Duration {
    if ["/api/agents", "/od/api/agents"].contains(&path) {
        return cfg.detection_timeout;
    }
    if (path.starts_with("/od/api/runs/") && path.ends_with("/events")) || path == "/api/mcp/sse" {
        return Duration::from_secs(600);
    }
    let is_long_post = *method == Method::POST
        && (path == "/api/chat/stage"
            || path == "/api/folders/pick"
            || path == "/api/mcp"
            || path == "/api/settings/test"
            || (path.starts_with("/api/projects/")
                && (path.ends_with("/contracts/run")
                    || path.ends_with("/planning/prd")
                    || path.ends_with("/planning/start")
                    || path.ends_with("/planning/answer")
                    || path.ends_with("/proposals")))
            || (path.starts_with("/api/links/")
                && (path.contains("/git/")
                    || path.contains("/organise/")
                    || path.contains("/worktree/")
                    || path.ends_with("/releases")
                    || path.ends_with("/deploy/webhook"))));
    if is_long_post {
        return cfg.detection_timeout.max(Duration::from_secs(120));
    }
    cfg.timeout
}

/// A request that runs too long gets a typed 504, and the handler future is
/// dropped with it.
async fn request_timeout(State(cfg): State<HardeningConfig>, req: Request, next: Next) -> Response {
    let limit = route_timeout(&cfg, req.method(), req.uri().path());
    match tokio::time::timeout(limit, next.run(req)).await {
        Ok(res) => res,
        Err(_) => {
            cfg.log.record("request rejected: timeout");
            typed_error(
                StatusCode::GATEWAY_TIMEOUT,
                "request_timeout",
                "request timed out",
            )
        }
    }
}

async fn rate_limiter(State(cfg): State<HardeningConfig>, req: Request, next: Next) -> Response {
    if let Some(bucket) = &cfg.rate_limit
        && !bucket.try_acquire()
    {
        cfg.log.record("request rejected: rate limit exceeded");
        let mut res = typed_error(
            StatusCode::TOO_MANY_REQUESTS,
            "rate_limited",
            "too many requests; retry shortly",
        );
        res.headers_mut()
            .insert(header::RETRY_AFTER, HeaderValue::from_static("1"));
        return res;
    }
    next.run(req).await
}

/// Security headers on every response. `no-store` is scoped to the API paths, where
/// living-spec, audit and project data are served.
async fn security_headers(
    State(cfg): State<HardeningConfig>,
    req: Request,
    next: Next,
) -> Response {
    let path = req.uri().path().to_owned();
    let forwarded_https = req
        .headers()
        .get("x-forwarded-proto")
        .and_then(|v| v.to_str().ok())
        .is_some_and(|p| p.eq_ignore_ascii_case("https"));
    // `/od/api` is the engine's contract, served here once a group is ported (OD-B2).
    let is_api = path.starts_with("/api") || path.starts_with("/od/api");
    let is_engine = path.starts_with("/od/api");
    let is_frameable_preview = (path.starts_with("/api/links/") && path.contains("/raw/"))
        || (path.starts_with("/api/projects/") && path.contains("/preview/"))
        || (path.starts_with("/od/api/projects/") && path.contains("/preview/"));
    let mut res = next.run(req).await;
    let headers: &mut HeaderMap = res.headers_mut();
    // OD-B5: which server answered. The engine sets nothing like it.
    if is_engine {
        headers.insert("x-spekin-engine", HeaderValue::from_static("rust"));
    }
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    headers.insert(
        header::X_FRAME_OPTIONS,
        HeaderValue::from_static(if is_frameable_preview {
            "SAMEORIGIN"
        } else {
            "DENY"
        }),
    );
    if !is_engine && !headers.contains_key(header::CONTENT_SECURITY_POLICY) {
        headers.insert(
            header::CONTENT_SECURITY_POLICY,
            HeaderValue::from_static(
                "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' http: https: ws: wss:; frame-src 'self' blob: data:; frame-ancestors 'self'",
            ),
        );
    }
    if cfg.enable_hsts || forwarded_https {
        headers.insert(
            header::STRICT_TRANSPORT_SECURITY,
            HeaderValue::from_static("max-age=31536000; includeSubDomains"),
        );
    }
    // The engine's file routes say how a copy may be kept (OD-B3); the rest keep nothing.
    if is_api && !(is_engine && headers.contains_key(header::CACHE_CONTROL)) {
        headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    }
    // The engine names the character set of its JSON (OD-B4).
    if is_engine
        && headers
            .get(header::CONTENT_TYPE)
            .is_some_and(|t| t == "application/json")
    {
        let named = HeaderValue::from_static("application/json; charset=utf-8");
        headers.insert(header::CONTENT_TYPE, named);
    }
    res
}

/// Apply every hardening layer to a router. Added in inner-to-outer order:
/// the body limit sees the routes first, and security headers wrap everything,
/// including rejections generated by the other layers.
pub fn apply_hardening(app: Router, cfg: HardeningConfig) -> Router {
    let origin = cfg
        .web_origin
        .parse::<HeaderValue>()
        .unwrap_or_else(|_| HeaderValue::from_static(DEFAULT_WEB_ORIGIN));
    let cors = CorsLayer::new()
        // `list` checks the request's Origin instead of echoing the configured
        // value to everyone, so a different origin gets no CORS permission.
        // It also refuses `*`, which this server must never send.
        .allow_origin(AllowOrigin::list([origin]))
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::PATCH,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers([
            header::CONTENT_TYPE,
            header::ACCEPT,
            header::AUTHORIZATION,
            header::HeaderName::from_static("x-spekin-person"),
            header::HeaderName::from_static("x-spekin-share"),
            header::HeaderName::from_static("x-spekin-org"),
            header::HeaderName::from_static("x-spekin-signature"),
        ]);

    app.layer(middleware::from_fn_with_state(
        cfg.clone(),
        streaming_body_limit,
    ))
    .layer(middleware::from_fn_with_state(cfg.clone(), json_only))
    .layer(middleware::from_fn_with_state(cfg.clone(), request_timeout))
    .layer(middleware::from_fn_with_state(cfg.clone(), rate_limiter))
    .layer(cors)
    .layer(middleware::from_fn_with_state(cfg, security_headers))
}
