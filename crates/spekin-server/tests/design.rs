//! OD-A5 over HTTP: reference images are checked and handed to the engine, and only a person's
//! accept makes a design system revision.

use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};

use axum::{
    Json, Router,
    body::{Body, Bytes},
    extract::{DefaultBodyLimit, Path, State},
    http::{HeaderMap, Method, Request, StatusCode},
    routing::{delete, post},
};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use spekin_server::{AppState, router};
use spekin_store_fs::FsStore;
use tower::ServiceExt;

const SAMPLE: &str = include_str!("../../../fixtures/meranti-yard.json");
const PNG: &[u8] = b"\x89PNG\r\n\x1a\npixels";

struct TempDir(PathBuf);
impl TempDir {
    fn new() -> Self {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!("spekin-design-{}-{n}", std::process::id()));
        std::fs::create_dir_all(&path).expect("temp dir");
        Self(path)
    }
}
impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// What the stand-in engine received: the project id, the content type and the raw body.
type Received = Arc<Mutex<Vec<(String, String, Vec<u8>)>>>;

/// A stand-in for the engine's `POST /api/projects/{id}/upload` and
/// `DELETE /api/projects/{id}/raw/{path}`; a delete is received with the path as its body.
async fn engine(fail: bool) -> (String, Received) {
    let received: Received = Arc::default();
    async fn upload(
        State((received, fail)): State<(Received, bool)>,
        Path(id): Path<String>,
        headers: HeaderMap,
        body: Bytes,
    ) -> (StatusCode, Json<Value>) {
        if fail {
            return (StatusCode::NOT_FOUND, Json(json!({ "error": "no" })));
        }
        let kind = headers["content-type"].to_str().expect("type").to_owned();
        let text = String::from_utf8_lossy(&body).into_owned();
        let name = text
            .split("filename=\"")
            .nth(1)
            .and_then(|rest| rest.split('"').next())
            .expect("filename")
            .to_owned();
        received
            .lock()
            .expect("lock")
            .push((id, kind, body.to_vec()));
        (
            StatusCode::OK,
            Json(
                json!({ "files": [{ "name": format!("references/{name}"), "path": format!("references/{name}") }] }),
            ),
        )
    }
    async fn remove(
        State((received, fail)): State<(Received, bool)>,
        Path((id, path)): Path<(String, String)>,
    ) -> StatusCode {
        if fail {
            return StatusCode::INTERNAL_SERVER_ERROR;
        }
        let mut received = received.lock().expect("lock");
        let gone = received
            .iter()
            .any(|(_, kind, body)| kind == "DELETE" && body == path.as_bytes());
        received.push((id, "DELETE".to_owned(), path.into_bytes()));
        if gone {
            StatusCode::NOT_FOUND
        } else {
            StatusCode::OK
        }
    }
    let app = Router::new()
        .route("/api/projects/{id}/raw/{*path}", delete(remove))
        .route("/api/projects/{id}/upload", post(upload))
        .layer(DefaultBodyLimit::disable())
        .with_state((received.clone(), fail));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind");
    let url = format!("http://{}", listener.local_addr().expect("addr"));
    tokio::spawn(async move {
        axum::serve(listener, app).await.expect("engine");
    });
    (url, received)
}

fn app(dir: &TempDir, engine: &str) -> AppState {
    AppState::from_fixture_json(SAMPLE)
        .expect("fixture")
        .with_projects(FsStore::open(&dir.0).expect("open"))
        .with_engine(engine)
        .with_now(1_790_000_000)
}

async fn call(
    state: &AppState,
    method: Method,
    uri: &str,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut request = Request::builder().method(method).uri(uri);
    if body.is_some() {
        request = request.header("content-type", "application/json");
    }
    let request = request
        .body(body.map_or_else(Body::empty, |b| Body::from(b.to_string())))
        .expect("request");
    let response = router(state.clone())
        .oneshot(request)
        .await
        .expect("response");
    let status = response.status();
    let bytes = response
        .into_body()
        .collect()
        .await
        .expect("body")
        .to_bytes();
    let value = serde_json::from_slice(&bytes)
        .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into_owned()));
    (status, value)
}

async fn project(state: &AppState) {
    let (status, _) = call(
        state,
        Method::POST,
        "/api/projects/p-1/init",
        Some(json!({ "name": "Steel", "domain": "control", "idea": "Track steel tonnage against budget." })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
}

const REFS: &str = "/api/projects/p-1/references";

fn image(name: &str, batch: &str, bytes: &[u8]) -> Value {
    json!({ "name": name, "batch": batch, "consent": true, "content": STANDARD.encode(bytes) })
}

async fn add(state: &AppState, body: Value) -> (StatusCode, Value) {
    call(state, Method::POST, REFS, Some(body)).await
}

#[tokio::test]
async fn an_image_is_checked_handed_to_the_engine_and_listed_once() {
    let dir = TempDir::new();
    let (url, received) = engine(false).await;
    let state = app(&dir, &url);
    project(&state).await;
    let (status, body) = call(&state, Method::GET, REFS, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        body,
        json!({ "references": [], "max_bytes": 10_485_760, "max_per_batch": 30, "keep_days": 30 })
    );

    let (status, body) = add(&state, image("Site Costs.PNG", "b-1", PNG)).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["path"], "references/site-costs.png");
    assert_eq!(body["name"], "Site Costs.PNG");
    assert_eq!(body["mime"], "image/png");
    assert_eq!(body["bytes"], PNG.len());
    let sent = received.lock().expect("lock").clone();
    assert_eq!(sent.len(), 1);
    let (id, kind, raw) = &sent[0];
    assert_eq!(id, "p-1");
    assert!(kind.starts_with("multipart/form-data; boundary="));
    let text = String::from_utf8_lossy(raw);
    // The engine reads `dir` while the file streams in, so it comes first.
    assert!(text.find("name=\"dir\"").unwrap() < text.find("name=\"files\"").unwrap());
    assert!(raw.windows(PNG.len()).any(|w| w == PNG), "the exact bytes");

    // A retry of the same bytes adds nothing.
    let (status, again) = add(&state, image("copy.png", "b-2", PNG)).await;
    assert_eq!((status, &again), (StatusCode::OK, &body));
    assert_eq!(received.lock().expect("lock").len(), 1);
    // Kept across a restart.
    let restarted = app(&dir, &url);
    let (_, listed) = call(&restarted, Method::GET, REFS, None).await;
    assert_eq!(listed["references"], json!([body]));
}

#[tokio::test]
async fn a_wrong_type_a_big_file_and_a_full_batch_are_refused_and_nothing_reaches_the_engine() {
    let dir = TempDir::new();
    let (url, received) = engine(false).await;
    let state = app(&dir, &url);
    project(&state).await;
    let refused = |status: StatusCode, body: &Value, code: &str, want: StatusCode| {
        assert_eq!(
            (status, body["code"].as_str()),
            (want, Some(code)),
            "{body}"
        );
    };

    let (s, b) = add(&state, image("a.png", "b-1", b"<svg></svg>")).await;
    refused(s, &b, "not_an_image", StatusCode::UNPROCESSABLE_ENTITY);
    let mut big = PNG.to_vec();
    big.resize(10 * 1024 * 1024 + 1, 0);
    let (s, b) = add(&state, image("big.png", "b-1", &big)).await;
    refused(s, &b, "file_too_large", StatusCode::PAYLOAD_TOO_LARGE);
    // A body over the route's own cap is refused before it is read as JSON.
    big.resize(12 * 1024 * 1024, 0);
    let (s, b) = add(&state, image("huge.png", "b-1", &big)).await;
    refused(s, &b, "payload_too_large", StatusCode::PAYLOAD_TOO_LARGE);
    let mut body = image("a.png", "b-1", PNG);
    body["consent"] = json!(false);
    let (s, b) = add(&state, body).await;
    refused(s, &b, "consent_required", StatusCode::BAD_REQUEST);
    let mut body = image("a.png", "b-1", PNG);
    body["content"] = json!("not base64 !!");
    let (s, b) = add(&state, body).await;
    refused(s, &b, "invalid_content", StatusCode::BAD_REQUEST);
    let (s, b) = call(
        &state,
        Method::POST,
        "/api/projects/nope/references",
        Some(image("a.png", "b", PNG)),
    )
    .await;
    refused(s, &b, "project_not_found", StatusCode::NOT_FOUND);
    assert!(received.lock().expect("lock").is_empty());

    // Exactly 10 MB is accepted, and the 30th image of a batch; the 31st is not.
    let mut ten = PNG.to_vec();
    ten.resize(10 * 1024 * 1024, 0);
    let (s, b) = add(&state, image("ten.png", "b-9", &ten)).await;
    assert_eq!(s, StatusCode::OK, "{b}");
    for i in 0..30u8 {
        let mut bytes = PNG.to_vec();
        bytes.push(i);
        let (s, b) = add(&state, image(&format!("{i}.png"), "b-1", &bytes)).await;
        assert_eq!(s, StatusCode::OK, "{b}");
    }
    let (s, b) = add(&state, image("31.png", "b-1", b"\x89PNG\r\n\x1a\nlast")).await;
    refused(s, &b, "batch_full", StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(received.lock().expect("lock").len(), 31);
    // Other routes keep the 1 MB cap.
    let (s, b) = call(
        &state,
        Method::POST,
        "/api/projects/p-1/design-system",
        Some(json!({ "draft": "x".repeat(2 * 1024 * 1024) })),
    )
    .await;
    refused(s, &b, "payload_too_large", StatusCode::PAYLOAD_TOO_LARGE);
}

#[tokio::test]
async fn an_engine_that_refuses_or_is_gone_leaves_no_record() {
    let dir = TempDir::new();
    let (url, _) = engine(true).await;
    let state = app(&dir, &url);
    project(&state).await;
    let (s, b) = add(&state, image("a.png", "b-1", PNG)).await;
    assert_eq!(
        (s, b["code"].as_str()),
        (StatusCode::BAD_GATEWAY, Some("engine_refused"))
    );
    let gone = app(&dir, "http://127.0.0.1:1");
    let (s, b) = add(&gone, image("a.png", "b-1", PNG)).await;
    assert_eq!(
        (s, b["code"].as_str()),
        (StatusCode::BAD_GATEWAY, Some("engine_unreachable"))
    );
    let (_, listed) = call(&gone, Method::GET, REFS, None).await;
    assert_eq!(listed["references"], json!([]));
}

/// What the engine was asked to delete, as `project path`.
fn deleted(received: &Received) -> Vec<String> {
    received
        .lock()
        .expect("lock")
        .iter()
        .filter(|(_, kind, _)| kind == "DELETE")
        .map(|(id, _, path)| format!("{id} {}", String::from_utf8_lossy(path)))
        .collect()
}

async fn remove(state: &AppState, path: &str) -> (StatusCode, Value) {
    let body = json!({ "path": path });
    call(state, Method::POST, &format!("{REFS}/remove"), Some(body)).await
}

fn paths(view: &Value) -> Vec<&str> {
    let list = view["references"].as_array().expect("references");
    list.iter().filter_map(|r| r["path"].as_str()).collect()
}

const DAY: i64 = 86_400;
const NOW: i64 = 1_790_000_000;
const JPEG: &[u8] = &[0xff, 0xd8, 0xff, 1, 2, 3];

#[tokio::test]
async fn a_removed_reference_is_deleted_in_the_engine_and_forgotten() {
    let dir = TempDir::new();
    let (url, received) = engine(false).await;
    let state = app(&dir, &url);
    project(&state).await;
    add(&state, image("a.png", "b-1", PNG)).await;
    add(&state, image("b.jpg", "b-1", JPEG)).await;

    let (s, b) = remove(&state, "references/none.png").await;
    assert_eq!(
        (s, b["code"].as_str()),
        (StatusCode::NOT_FOUND, Some("reference_not_found"))
    );
    assert!(
        deleted(&received).is_empty(),
        "only a stored path is deleted"
    );

    // An engine that cannot delete keeps the reference listed.
    let (failing, _) = engine(true).await;
    for url in [failing.as_str(), "http://127.0.0.1:1"] {
        let (s, _) = remove(&app(&dir, url), "references/a.png").await;
        assert_eq!(s, StatusCode::BAD_GATEWAY);
    }

    let (s, b) = remove(&state, "references/a.png").await;
    assert_eq!(s, StatusCode::OK, "{b}");
    assert_eq!(paths(&b), ["references/b.jpg"]);
    assert_eq!(deleted(&received), ["p-1 references/a.png"]);
    let (_, listed) = call(&app(&dir, &url), Method::GET, REFS, None).await;
    assert_eq!(paths(&listed), ["references/b.jpg"]);

    // The same image can be added again.
    let (s, b) = add(&state, image("a.png", "b-2", PNG)).await;
    assert_eq!((s, b["days_left"].as_i64()), (StatusCode::OK, Some(30)));
    // A file the engine no longer has (404) is forgotten too.
    let (s, b) = remove(&state, "references/a.png").await;
    assert_eq!(s, StatusCode::OK, "{b}");
    assert_eq!(paths(&b), ["references/b.jpg"]);
}

#[tokio::test]
async fn a_reference_expires_after_thirty_days_when_the_list_is_read() {
    let dir = TempDir::new();
    let (url, received) = engine(false).await;
    let state = app(&dir, &url);
    project(&state).await;
    add(&state, image("a.png", "b-1", PNG)).await;
    add(
        &state.clone().with_now(NOW + DAY),
        image("b.jpg", "b-1", JPEG),
    )
    .await;

    let last_day = app(&dir, &url).with_now(NOW + 29 * DAY);
    let (_, listed) = call(&last_day, Method::GET, REFS, None).await;
    assert_eq!(listed["references"][0]["days_left"], 1);
    assert_eq!(listed["references"][1]["days_left"], 2);
    assert!(deleted(&received).is_empty());

    // With the engine away an expired one is not listed, and its record waits for a later try.
    let away = app(&dir, "http://127.0.0.1:1").with_now(NOW + 30 * DAY);
    let (s, listed) = call(&away, Method::GET, REFS, None).await;
    assert_eq!(
        (s, paths(&listed)),
        (StatusCode::OK, vec!["references/b.jpg"])
    );

    let due = app(&dir, &url).with_now(NOW + 30 * DAY);
    let (_, listed) = call(&due, Method::GET, REFS, None).await;
    assert_eq!(paths(&listed), ["references/b.jpg"]);
    assert_eq!(deleted(&received), ["p-1 references/a.png"]);
    // Forgotten, not only hidden.
    let (_, listed) = call(&app(&dir, &url), Method::GET, REFS, None).await;
    assert_eq!(paths(&listed), ["references/b.jpg"]);
}

#[tokio::test]
async fn expired_references_of_every_project_are_removed_at_start() {
    let dir = TempDir::new();
    let (url, received) = engine(false).await;
    let state = app(&dir, &url);
    project(&state).await;
    add(&state, image("a.png", "b-1", PNG)).await;
    let early = app(&dir, &url).with_now(NOW + DAY);
    assert_eq!(early.purge_expired_references().await, 0);
    let away = app(&dir, "http://127.0.0.1:1").with_now(NOW + 31 * DAY);
    assert_eq!(away.purge_expired_references().await, 0);
    let due = app(&dir, &url).with_now(NOW + 31 * DAY);
    assert_eq!(due.purge_expired_references().await, 1);
    assert_eq!(deleted(&received), ["p-1 references/a.png"]);
    let (_, listed) = call(&app(&dir, &url), Method::GET, REFS, None).await;
    assert_eq!(listed["references"], json!([]));
}

const DESIGN: &str = "/api/projects/p-1/design-system";
const DRAFT: &str = "# Design system\n\n## Tokens\n\n| Token | Value | Use |\n|---|---|---|\n| color.primary | #1f5fbf | Actions |\n| space.md | 12px | Gaps |\n| radius.md | 8px | Cards |\n";

async fn accept(state: &AppState, base: u32, draft: &str) -> (StatusCode, Value) {
    call(
        state,
        Method::POST,
        "/api/projects/p-1/design-system/accept",
        Some(json!({ "base": base, "draft": draft })),
    )
    .await
}

async fn choose(state: &AppState, draft: &str, token: &str, choice: &str) -> (StatusCode, Value) {
    call(
        state,
        Method::POST,
        "/api/projects/p-1/design-system/draft",
        Some(json!({ "draft": draft, "token": token, "choice": choice })),
    )
    .await
}

/// The design audit entries as (action, revision, reason).
async fn decisions(state: &AppState) -> Vec<(String, Value, String)> {
    let (_, audit) = call(state, Method::GET, "/api/projects/p-1/audit", None).await;
    audit["entries"]
        .as_array()
        .expect("entries")
        .iter()
        .filter(|e| e["target_id"] == "design")
        .map(|e| {
            (
                e["action"].as_str().unwrap_or_default().to_owned(),
                e["revision"].clone(),
                e["reason"].as_str().unwrap_or_default().to_owned(),
            )
        })
        .collect()
}

/// The accepted design system, as design runs, S14 and the hand-off read it.
async fn read(state: &AppState) -> Value {
    call(state, Method::GET, DESIGN, None).await.1
}

#[tokio::test]
async fn accepting_or_dismissing_one_token_stays_in_the_draft_and_makes_no_revision() {
    let dir = TempDir::new();
    let state = app(&dir, "http://127.0.0.1:1");
    project(&state).await;
    let nothing = json!({ "accepted": null, "tokens": [], "proposed": null });

    let (s, view) = choose(&state, DRAFT, "space.md", "accept").await;
    assert_eq!(s, StatusCode::OK, "{view}");
    assert_eq!(view["accepted"], Value::Null);
    assert_eq!(view["tokens"][1]["state"], "accepted");
    assert_eq!(view["tokens"][1]["choice"], "accept");
    // No revision: what S14, design runs and the hand-off read is still empty.
    assert_eq!(read(&state).await, nothing);
    assert_eq!(decisions(&state).await, []);

    // A reject is no revision and exactly one audit entry (C-03).
    let (s, view) = choose(&state, DRAFT, "radius.md", "dismiss").await;
    assert_eq!(s, StatusCode::OK, "{view}");
    assert_eq!(view["tokens"].as_array().map(Vec::len), Some(2));
    assert!(
        !view["proposed"]
            .as_str()
            .expect("text")
            .contains("radius.md")
    );
    assert_eq!(read(&state).await, nothing);
    let rejected = (
        "reject".to_owned(),
        Value::Null,
        "dismissed token radius.md in the style draft".to_owned(),
    );
    assert_eq!(decisions(&state).await, std::slice::from_ref(&rejected));
    let (s, twice) = choose(&state, DRAFT, "radius.md", "dismiss").await;
    // The dismissed token is still in DESIGN.md, so the refusal is "already chosen".
    assert_eq!(
        (s, twice["code"].as_str()),
        (StatusCode::CONFLICT, Some("already_chosen"))
    );
    let (s, unknown) = choose(&state, DRAFT, "color.none", "accept").await;
    assert_eq!(
        (s, unknown["code"].as_str()),
        (StatusCode::UNPROCESSABLE_ENTITY, Some("unknown_token"))
    );
    assert_eq!(decisions(&state).await, [rejected]);

    // The choices are kept: a restart and an edit of another row do not lose them.
    let restarted = app(&dir, "http://127.0.0.1:1");
    let edited = DRAFT.replace("#1f5fbf", "#0a7d55");
    let (_, view) = call(
        &restarted,
        Method::POST,
        DESIGN,
        Some(json!({ "draft": edited })),
    )
    .await;
    assert_eq!(view["tokens"].as_array().map(Vec::len), Some(2));
    assert_eq!(view["tokens"][1]["choice"], "accept");
    assert_eq!(view["accepted"], Value::Null);
}

#[tokio::test]
async fn only_accepting_the_whole_draft_makes_a_revision_with_one_audit_entry() {
    let dir = TempDir::new();
    let state = app(&dir, "http://127.0.0.1:1");
    project(&state).await;
    // An old request for one token is refused instead of accepting the whole draft.
    let (s, body) = call(
        &state,
        Method::POST,
        "/api/projects/p-1/design-system/accept",
        Some(json!({ "base": 0, "draft": DRAFT, "token": "space.md" })),
    )
    .await;
    assert!(s.is_client_error(), "{s} {body}");
    assert_eq!(read(&state).await["accepted"], Value::Null);

    choose(&state, DRAFT, "space.md", "accept").await;
    choose(&state, DRAFT, "radius.md", "dismiss").await;
    let (s, r1) = accept(&state, 0, DRAFT).await;
    assert_eq!((s, r1["n"].as_u64()), (StatusCode::OK, Some(1)), "{r1}");
    // The draft as it is then: Inferred tokens go in, the dismissed one does not.
    assert_eq!(
        r1["content"].as_str(),
        Some(DRAFT.replace("| radius.md | 8px | Cards |\n", "").as_str())
    );
    let (s, stale) = accept(&state, 0, DRAFT).await;
    assert_eq!(
        (s, stale["code"].as_str()),
        (StatusCode::CONFLICT, Some("stale_revision"))
    );
    let (s, same) = accept(&state, 1, DRAFT).await;
    assert_eq!(
        (s, same["code"].as_str()),
        (StatusCode::CONFLICT, Some("already_accepted"))
    );

    // A later draft changes a confirmed value: nothing reads it until the whole draft is
    // accepted, and a conflict nobody decided keeps the confirmed value.
    let changed = DRAFT.replace("#1f5fbf", "#0a7d55").replace("12px", "16px");
    choose(&state, &changed, "space.md", "accept").await;
    let held = read(&state).await;
    assert_eq!(held["accepted"]["n"], 1);
    assert_eq!(held["accepted"]["content"], r1["content"]);
    assert_eq!(held["accepted"]["tokens"][1]["value"], "12px");
    // The export reads that revision too, while the draft already says something else.
    let (s, export) = call(
        &state,
        Method::POST,
        "/api/projects/p-1/export",
        Some(json!({ "drafts": ["DESIGN.md"] })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{export}");
    let exported = &export["manifest"]["artifacts"][0];
    assert_eq!(
        (&exported["artifact_id"], exported["revision_n"].as_u64()),
        (&json!("design"), Some(1))
    );
    let accepted = r1["content"].as_str().map(str::len);
    assert_eq!(
        export["files"][0]["bytes"].as_u64(),
        accepted.map(|n| n as u64)
    );
    let (s, r2) = accept(&state, 1, &changed).await;
    assert_eq!((s, r2["n"].as_u64()), (StatusCode::OK, Some(2)), "{r2}");
    let text = r2["content"].as_str().expect("content");
    assert!(text.contains("| color.primary | #1f5fbf |"), "{text}");
    assert!(text.contains("| space.md | 16px |"), "{text}");
    assert!(!text.contains("radius.md"), "{text}");

    let restarted = app(&dir, "http://127.0.0.1:1");
    assert_eq!(read(&restarted).await["accepted"]["n"], 2);
    let made: Vec<(String, String)> = decisions(&restarted)
        .await
        .into_iter()
        .map(|(action, _, reason)| (action, reason))
        .collect();
    assert_eq!(
        made,
        [
            (
                "reject".to_owned(),
                "dismissed token radius.md in the style draft".to_owned()
            ),
            ("accept".to_owned(), "accepted DESIGN.md as r1".to_owned()),
            ("accept".to_owned(), "accepted DESIGN.md as r2".to_owned()),
        ]
    );
    // The planning view is untouched by the design revision.
    let (_, planning) = call(&restarted, Method::GET, "/api/projects/p-1/planning", None).await;
    assert_eq!(planning["accepted"], json!([]));
    // The sample project has no design system to accept.
    let (s, b) = call(
        &restarted,
        Method::GET,
        "/api/projects/meranti-yard/design-system",
        None,
    )
    .await;
    assert_eq!(
        (s, b["code"].as_str()),
        (StatusCode::NOT_FOUND, Some("project_not_found"))
    );
    let (s, b) = call(
        &restarted,
        Method::POST,
        "/api/projects/meranti-yard/design-system/draft",
        Some(json!({ "draft": DRAFT, "token": "space.md", "choice": "accept" })),
    )
    .await;
    assert_eq!(
        (s, b["code"].as_str()),
        (StatusCode::NOT_FOUND, Some("project_not_found"))
    );
}
