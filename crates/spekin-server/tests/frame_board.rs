//! Item 103: capture, groups and a read-only share over the router.

use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};

use axum::body::Body;
use axum::http::{Method, Request, StatusCode};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use spekin_server::{AppState, router};
use spekin_store_fs::FsStore;
use tower::ServiceExt;

const SAMPLE: &str = include_str!("../../../fixtures/meranti-yard.json");
const ID: &str = "0f8e6b1a-2c3d-4e5f-9a0b-1c2d3e4f5a6c";

struct TempDir(PathBuf);
impl TempDir {
    fn new() -> Self {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let path = std::env::temp_dir().join(format!(
            "spekin-board-test-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = std::fs::remove_dir_all(&path);
        std::fs::create_dir_all(&path).unwrap();
        Self(path)
    }
}
impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn app(dir: &TempDir) -> AppState {
    AppState::from_fixture_json(SAMPLE)
        .unwrap()
        .with_projects(FsStore::open(&dir.0).unwrap())
}

async fn call(
    state: &AppState,
    method: Method,
    uri: &str,
    body: Option<Value>,
    share: bool,
) -> (StatusCode, Value) {
    let mut request = Request::builder().method(method).uri(uri);
    if body.is_some() {
        request = request.header("content-type", "application/json");
    }
    if share {
        request = request.header("x-spekin-share", "token1234");
    }
    let request = request
        .body(body.map_or_else(Body::empty, |b| Body::from(b.to_string())))
        .unwrap();
    let response = router(state.clone()).oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    let value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (status, value)
}

async fn init(state: &AppState) {
    let (status, _) = call(
        state,
        Method::POST,
        &format!("/api/projects/{ID}/init"),
        Some(json!({ "name": "Steel tonnage", "domain": "control", "idea": "Track steel tonnage weekly." })),
        false,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
}

#[tokio::test]
async fn capture_is_the_next_run_groups_move_together_and_a_share_cannot_write() {
    let dir = TempDir::new();
    let state = app(&dir);
    init(&state).await;
    let base = format!("/api/projects/{ID}/frames/board");

    let (status, cap) = call(
        &state,
        Method::POST,
        &(base.clone() + "/capture"),
        Some(
            json!({ "title": "Viewport", "html": "<h1>Board</h1>", "width": 1440, "height": 900 }),
        ),
        false,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{cap}");
    assert!(cap["html"].as_str().unwrap().contains("1440x900"));
    let path = cap["path"].as_str().unwrap();

    let (status, kept) = call(
        &state,
        Method::POST,
        &(base.clone() + "/captured"),
        Some(json!({ "path": path })),
        false,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{kept}");
    assert_eq!(kept["pending"][0], path);

    let (status, taken) = call(
        &state,
        Method::POST,
        &(base.clone() + "/context"),
        Some(json!({})),
        false,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(taken["context"].as_str().unwrap().contains(path));
    let (status, again) = call(
        &state,
        Method::POST,
        &(base.clone() + "/context"),
        Some(json!({})),
        false,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(again["context"], "");

    let (status, group) = call(
        &state,
        Method::POST,
        &(base.clone() + "/groups"),
        Some(json!({ "paths": ["a.html", "b.html"] })),
        false,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{group}");
    let gid = group["id"].as_str().unwrap();
    let (status, _) = call(
        &state,
        Method::POST,
        &format!("{base}/groups/{gid}/rename"),
        Some(json!({ "name": "Planning" })),
        false,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, _) = call(
        &state,
        Method::POST,
        &format!("{base}/groups/{gid}/collapse"),
        Some(json!({ "collapsed": true })),
        false,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, moved) = call(
        &state,
        Method::POST,
        &format!("{base}/groups/{gid}/move"),
        Some(json!({ "dx": 24, "dy": 0 })),
        false,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(moved["x"], 24);
    assert_eq!(moved["paths"].as_array().unwrap().len(), 2);

    let (status, link) = call(
        &state,
        Method::POST,
        &(base.clone() + "/share"),
        Some(json!({ "scope": "frame", "path": "a.html" })),
        false,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{link}");
    assert_eq!(link["read_only"], true);
    let token = link["token"].as_str().unwrap();
    let (status, opened) = call(
        &state,
        Method::GET,
        &format!("/api/share/{token}"),
        None,
        false,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{opened}");
    assert_eq!(opened["project_id"], ID);
    assert_eq!(opened["read_only"], true);

    let (status, denied) = call(
        &state,
        Method::POST,
        &(base.clone() + "/groups"),
        Some(json!({ "paths": ["c.html"] })),
        true,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{denied}");

    let raw = r#"<web-capture>[{"id":"cap_1","selector":".hero","label":"Hero banner","tag":"section","url":"https://example.com","title":"Landing","outerHTML":"<section class=\"hero\"><h1>Hello</h1></section>","rect":{"x":0,"y":0,"width":1200,"height":420},"cssRules":[".hero { padding: 24px; }"]}]</web-capture>"#;
    let (status, wc) = call(
        &state,
        Method::POST,
        &(base.clone() + "/web-capture"),
        Some(json!({ "raw": raw })),
        false,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{wc}");
    assert_eq!(wc["path"], "capture-1.html");
    assert_eq!(wc["items_count"], 1);
    assert!(
        wc["html"].as_str().unwrap().contains("Hero")
            || wc["html"].as_str().unwrap().contains("Hello")
    );

    let (status, bad_wc) = call(
        &state,
        Method::POST,
        &(base.clone() + "/web-capture"),
        Some(json!({ "raw": "not valid web-capture" })),
        false,
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{bad_wc}");

    let (status, denied_wc) = call(
        &state,
        Method::POST,
        &(base + "/web-capture"),
        Some(json!({ "raw": raw })),
        true,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{denied_wc}");
}
