//! OD-A6: the hand-off (S34) and export (S25) routes of a real project.

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use axum::Router;
use axum::body::Body;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, Method, Request, StatusCode};
use axum::routing::get;
use http_body_util::BodyExt;
use serde_json::{Value, json};
use spekin_core::{ASSET_MAX_BYTES, ProjectState, Revision, Store, sha256_hex};
use spekin_server::{AppState, router};
use spekin_store_fs::FsStore;
use tower::ServiceExt;

const SAMPLE: &str = include_str!("../../../fixtures/meranti-yard.json");
const ID: &str = "0f8e6b1a-0001-4000-8000-000000000001";
const NOW: i64 = 1_800_000_000;
const PAGE: &str = "<!doctype html><h1>Tonnage</h1>";

struct TempDir(PathBuf);

impl TempDir {
    fn new() -> Self {
        static N: AtomicUsize = AtomicUsize::new(0);
        let path = std::env::temp_dir().join(format!(
            "spekin-bundle-test-{}-{}",
            std::process::id(),
            N.fetch_add(1, Ordering::SeqCst)
        ));
        let _ = std::fs::remove_dir_all(&path);
        std::fs::create_dir_all(&path).expect("temp dir");
        TempDir(path)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn app(dir: &TempDir) -> AppState {
    AppState::from_fixture_json(SAMPLE)
        .expect("fixture")
        .with_projects(FsStore::open(&dir.0).expect("open"))
        .with_now(NOW)
}

async fn raw(
    state: &AppState,
    method: Method,
    uri: &str,
    body: Option<&Value>,
) -> (StatusCode, HeaderMap, Vec<u8>) {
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
    let (status, headers) = (response.status(), response.headers().clone());
    let bytes = response
        .into_body()
        .collect()
        .await
        .expect("body")
        .to_bytes();
    (status, headers, bytes.to_vec())
}

async fn post(state: &AppState, uri: &str, body: &Value) -> (StatusCode, Value) {
    let (status, _, bytes) = raw(state, Method::POST, uri, Some(body)).await;
    let value = serde_json::from_slice(&bytes)
        .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into_owned()));
    (status, value)
}

fn url(tail: &str) -> String {
    format!("/api/projects/{ID}/{tail}")
}

async fn project(dir: &TempDir) -> AppState {
    let state = app(dir);
    let body = json!({ "name": "Steel tonnage", "domain": "control", "idea": "Track steel tonnage against budget weekly." });
    assert_eq!(post(&state, &url("init"), &body).await.0, StatusCode::OK);
    state
}

async fn accept(state: &AppState, path: &str, base: u32, content: &str) {
    let body = json!({ "path": path, "base": base, "content": content });
    let (status, body) = post(state, &url("frames/accept"), &body).await;
    assert_eq!(status, StatusCode::OK, "{body}");
}

fn preview(selected: Value, drafts: &[&str]) -> Value {
    json!({ "framework": "react", "selected": selected, "drafts": drafts })
}

async fn exports(state: &AppState) -> Vec<(String, String)> {
    let (_, _, bytes) = raw(state, Method::GET, &url("audit"), None).await;
    let audit: Value = serde_json::from_slice(&bytes).expect("audit");
    audit["entries"]
        .as_array()
        .expect("entries")
        .iter()
        .filter(|e| e["action"] == "export")
        .map(|e| {
            let text = |k: &str| e[k].as_str().unwrap().to_owned();
            (text("target_id"), text("reason"))
        })
        .collect()
}

#[tokio::test]
async fn the_hand_off_zip_holds_accepted_pages_only_and_is_the_same_twice() {
    let dir = TempDir::new();
    let state = project(&dir).await;
    accept(&state, "index.html", 0, PAGE).await;

    let request = preview(Value::Null, &["index.html", "new.html"]);
    let (status, view) = post(&state, &url("handoff"), &request).await;
    assert_eq!(status, StatusCode::OK, "{view}");
    let id = view["manifest"]["manifest_id"].as_str().unwrap().to_owned();
    assert_eq!(view["manifest"]["artifacts"].as_array().unwrap().len(), 1);
    assert_eq!(view["manifest"]["artifacts"][0]["revision_label"], "r1");
    assert_eq!(view["items"][1]["id"], "new.html");
    assert_eq!(view["items"][1]["accepted_n"], Value::Null);
    assert!(view["prompt"].as_str().unwrap().contains(&id));
    assert!(view["prompt"].as_str().unwrap().contains(PAGE));
    assert_eq!(view["last_export"], Value::Null);
    assert!(
        exports(&state).await.is_empty(),
        "a preview records nothing"
    );

    let seal = json!({ "request": request, "manifest_id": id });
    let uri = url("handoff/zip");
    let (status, headers, one) = raw(&state, Method::POST, &uri, Some(&seal)).await;
    assert_eq!(status, StatusCode::OK, "{}", String::from_utf8_lossy(&one));
    assert_eq!(headers["content-type"], "application/zip");
    assert_eq!(
        headers["content-disposition"],
        format!("attachment; filename=\"spekin-handoff-{id}.zip\"")
    );
    let (_, _, two) = raw(&state, Method::POST, &uri, Some(&seal)).await;
    assert_eq!(one, two);
    assert!(one.starts_with(b"PK\x03\x04"));
    let holds = |needle: &str| one.windows(needle.len()).any(|w| w == needle.as_bytes());
    assert!(holds("frames/index-r1.html") && holds("GUIDE.md") && holds(PAGE));

    let recorded = exports(&state).await;
    assert_eq!(recorded.len(), 2);
    assert_eq!(recorded[0].0, format!("handoff:{id}"));
    assert!(recorded[0].1.contains("downloaded"), "{}", recorded[0].1);

    let (_, view) = post(&state, &url("handoff"), &request).await;
    assert_eq!(
        view["last_export"],
        json!({ "manifest_id": id, "changed": [] })
    );

    // A new accept makes a new manifest; the old id is refused.
    accept(&state, "index.html", 1, "<h1>second</h1>").await;
    let (_, view) = post(&state, &url("handoff"), &request).await;
    assert_eq!(
        view["last_export"],
        json!({ "manifest_id": id, "changed": ["index.html"] })
    );
    let next = view["manifest"]["manifest_id"].as_str().unwrap().to_owned();
    assert_ne!(next, id);
    let (status, body) = post(&state, &uri, &seal).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["code"], "manifest_changed");
    assert_eq!(exports(&state).await.len(), 2, "a refusal records nothing");

    let seal = json!({ "request": request, "manifest_id": next });
    let (status, body) = post(&state, &url("handoff/copied"), &seal).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(
        body["last_export"],
        json!({ "manifest_id": next, "changed": [] })
    );
    let recorded = exports(&state).await;
    assert!(recorded[2].1.contains("copied"), "{}", recorded[2].1);
}

#[tokio::test]
async fn drafts_takes_unknown_ids_and_empty_selections_are_refused() {
    let dir = TempDir::new();
    let state = project(&dir).await;
    accept(&state, "index.html", 0, PAGE).await;
    let drafts = ["new.html", "index.take-a-1.html"];
    for (selected, status, code) in [
        (
            json!(["new.html"]),
            StatusCode::UNPROCESSABLE_ENTITY,
            "draft_not_accepted",
        ),
        (
            json!(["index.take-a-1.html"]),
            StatusCode::UNPROCESSABLE_ENTITY,
            "not_selectable",
        ),
        (
            json!(["gone.html"]),
            StatusCode::NOT_FOUND,
            "artifact_not_found",
        ),
    ] {
        let (got, body) = post(&state, &url("handoff"), &preview(selected.clone(), &drafts)).await;
        assert_eq!((got, body["code"].as_str()), (status, Some(code)), "{body}");
        let seal = json!({ "request": preview(selected, &drafts), "manifest_id": "m-0" });
        let (got, body) = post(&state, &url("handoff/zip"), &seal).await;
        assert_eq!((got, body["code"].as_str()), (status, Some(code)), "{body}");
    }
    let seal = json!({ "request": preview(json!([]), &drafts), "manifest_id": "m-0" });
    for tail in ["handoff/zip", "handoff/copied"] {
        let (status, body) = post(&state, &url(tail), &seal).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
        assert_eq!(body["code"], "empty_selection");
    }
    let (status, body) = post(
        &state,
        &url("handoff"),
        &json!({ "framework": "cobol", "selected": null, "drafts": [] }),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    assert!(exports(&state).await.is_empty());
}

#[tokio::test]
async fn the_export_holds_the_accepted_markdown_and_design_and_is_the_same_twice() {
    let dir = TempDir::new();
    let state = project(&dir).await;
    let request = json!({ "drafts": ["spec.md"] });
    let (status, view) = post(&state, &url("export"), &request).await;
    assert_eq!(status, StatusCode::OK, "{view}");
    assert_eq!(view["manifest"], Value::Null);
    let seal = json!({ "request": request, "manifest_id": "x-0" });
    let (status, body) = post(&state, &url("export/zip"), &seal).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");

    let body = json!({ "base": 0, "content": "# Spec\n\n- R-1 one\n" });
    assert_eq!(
        post(&state, &url("revisions/spec/accept"), &body).await.0,
        StatusCode::OK
    );
    // The design system is accepted through OD-A5's route; here its revision is written directly.
    let store = FsStore::open(&dir.0).expect("open");
    let kept: ProjectState = store.load_state(ID).await.expect("load").expect("state");
    let design = Revision {
        n: 1,
        content: "# Design system\n".into(),
    };
    store
        .commit_revision(ID, "design", 0, &design, &kept)
        .expect("design");

    let request = json!({ "drafts": [] });
    let (_, view) = post(&state, &url("export"), &request).await;
    let id = view["manifest"]["manifest_id"].as_str().unwrap().to_owned();
    let names: Vec<_> = view["files"]
        .as_array()
        .unwrap()
        .iter()
        .map(|f| f["path"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["DESIGN.md", "MANIFEST.json", "spec.md"]);
    let seal = json!({ "request": request, "manifest_id": id });
    let uri = url("export/zip");
    let (status, headers, one) = raw(&state, Method::POST, &uri, Some(&seal)).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        headers["content-disposition"],
        format!("attachment; filename=\"spekin-export-{id}.zip\"")
    );
    assert_eq!(raw(&state, Method::POST, &uri, Some(&seal)).await.2, one);
    assert_eq!(exports(&state).await[0].0, format!("export:{id}"));

    // The export's own record is not a hand-off record.
    let (_, handoff) = post(&state, &url("handoff"), &preview(Value::Null, &[])).await;
    assert_eq!(handoff["last_export"], Value::Null);
    let (_, view) = post(&state, &url("export"), &request).await;
    assert_eq!(
        view["last_export"],
        json!({ "manifest_id": id, "changed": [] })
    );
}

/// The project folder a stand-in engine serves: path and bytes. `broken` answers 500.
type Folder = Arc<Mutex<BTreeMap<String, Vec<u8>>>>;

async fn engine(files: &[(&str, &[u8])]) -> (String, Folder) {
    let folder: Folder = Arc::new(Mutex::new(
        files
            .iter()
            .map(|(path, data)| ((*path).to_owned(), data.to_vec()))
            .collect(),
    ));
    async fn serve(
        State(folder): State<Folder>,
        Path((id, path)): Path<(String, String)>,
    ) -> (StatusCode, Vec<u8>) {
        assert_eq!(id, ID);
        if path == "broken.js" {
            return (StatusCode::INTERNAL_SERVER_ERROR, Vec::new());
        }
        match folder.lock().expect("lock").get(&path) {
            Some(data) => (StatusCode::OK, data.clone()),
            None => (StatusCode::NOT_FOUND, b"{}".to_vec()),
        }
    }
    let app = Router::new()
        .route("/api/projects/{id}/raw/{*path}", get(serve))
        .with_state(folder.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind");
    let url = format!("http://{}", listener.local_addr().expect("addr"));
    tokio::spawn(async move {
        axum::serve(listener, app).await.expect("engine");
    });
    (url, folder)
}

const LINKED: &str = r#"<link rel="stylesheet" href="css/site.css"><img src="img/logo%20mark.png"><img src="gone.png"><img src="big.png"><script src="https://cdn.example.com/x.js"></script>"#;

#[tokio::test]
async fn the_hand_off_holds_the_files_a_page_links_to_read_from_the_engine() {
    let dir = TempDir::new();
    let logo: &[u8] = &[0x89, b'P', b'N', b'G', 0xff, 0x00];
    let big = vec![7_u8; ASSET_MAX_BYTES + 1];
    let (url, folder) = engine(&[
        ("css/site.css", b"body { background: url(../img/back.png) }"),
        ("img/logo mark.png", logo),
        ("img/back.png", b"back"),
        ("big.png", &big),
    ])
    .await;
    let state = project(&dir).await.with_engine(&url);
    accept(&state, "index.html", 0, LINKED).await;

    let request = preview(Value::Null, &[]);
    let (status, view) = post(&state, &self::url("handoff"), &request).await;
    assert_eq!(status, StatusCode::OK, "{view}");
    let assets = view["manifest"]["assets"].as_array().expect("assets");
    let names: Vec<&str> = assets.iter().filter_map(|a| a["name"].as_str()).collect();
    assert_eq!(
        names,
        [
            "frames/css/site.css",
            "frames/img/back.png",
            "frames/img/logo mark.png"
        ]
    );
    assert_eq!(assets[2]["sha256"], sha256_hex(logo));
    let left: Vec<&str> = view["manifest"]["unbundled"]
        .as_array()
        .expect("unbundled")
        .iter()
        .filter_map(|l| l["label"].as_str())
        .collect();
    assert_eq!(
        left,
        [
            "big.png (too large for the zip)",
            "gone.png (not in the project folder)",
            "https://cdn.example.com/x.js (remote address: listed, not fetched)",
        ]
    );

    let id = view["manifest"]["manifest_id"]
        .as_str()
        .expect("id")
        .to_owned();
    let seal = json!({ "request": request, "manifest_id": id });
    let zip = self::url("handoff/zip");
    let (status, _, one) = raw(&state, Method::POST, &zip, Some(&seal)).await;
    assert_eq!(status, StatusCode::OK);
    let (_, _, two) = raw(&state, Method::POST, &zip, Some(&seal)).await;
    assert_eq!(one, two);
    assert!(
        one.windows(logo.len()).any(|w| w == logo),
        "the exact bytes"
    );
    let reason = &exports(&state).await[0].1;
    assert!(reason.contains("and 3 linked files"), "{reason}");

    // A linked file that changed since the manifest was shown makes it another one.
    folder
        .lock()
        .expect("lock")
        .insert("img/back.png".into(), b"new".to_vec());
    let (status, body) = post(&state, &zip, &seal).await;
    assert_eq!(
        (status, body["code"].as_str()),
        (StatusCode::CONFLICT, Some("manifest_changed"))
    );
}

#[tokio::test]
async fn a_hand_off_with_links_needs_an_engine_that_answers() {
    let dir = TempDir::new();
    let state = project(&dir).await;
    accept(
        &state,
        "index.html",
        0,
        r#"<script src="broken.js"></script>"#,
    )
    .await;
    let request = preview(Value::Null, &[]);
    let uri = url("handoff");
    let (status, body) = post(&state, &uri, &request).await;
    assert_eq!(
        (status, body["code"].as_str()),
        (StatusCode::SERVICE_UNAVAILABLE, Some("engine_unavailable"))
    );
    let gone = state.clone().with_engine("http://127.0.0.1:1");
    let (status, body) = post(&gone, &uri, &request).await;
    assert_eq!(
        (status, body["code"].as_str()),
        (StatusCode::BAD_GATEWAY, Some("engine_unreachable"))
    );
    let (engine_url, _) = engine(&[]).await;
    let broken = state.clone().with_engine(engine_url);
    let (status, body) = post(&broken, &uri, &request).await;
    assert_eq!(
        (status, body["code"].as_str()),
        (StatusCode::BAD_GATEWAY, Some("engine_refused"))
    );
    // Nothing ticked reads nothing.
    let (status, _) = post(&state, &uri, &preview(json!([]), &[])).await;
    assert_eq!(status, StatusCode::OK);
}

#[tokio::test]
async fn only_real_projects_have_bundles() {
    let dir = TempDir::new();
    let state = project(&dir).await;
    let handoff = preview(Value::Null, &[]);
    for id in ["nope", "meranti-yard"] {
        let (status, _) = post(&state, &format!("/api/projects/{id}/handoff"), &handoff).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{id}");
        let (status, _) = post(
            &state,
            &format!("/api/projects/{id}/export"),
            &json!({ "drafts": [] }),
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{id}");
    }
    let sample = AppState::from_fixture_json(SAMPLE).expect("fixture");
    let (status, body) = post(&sample, &url("handoff"), &handoff).await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(body["code"], "projects_unavailable");
}
