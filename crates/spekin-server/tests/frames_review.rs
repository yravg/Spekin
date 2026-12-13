//! Item 94 (S73-S75): threads, marks and pairs on a real project's design frames, over the router:
//! each endpoint with a valid input, an unknown frame (404), a bad path (422) and a stale
//! revision (409); the person comes from the gate's header; the hand-off carries the notes.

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
const NOW: i64 = 1_800_000_000;

struct TempDir(PathBuf);

impl TempDir {
    fn new() -> Self {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let path = std::env::temp_dir().join(format!(
            "spekin-review-test-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = std::fs::remove_dir_all(&path);
        std::fs::create_dir_all(&path).expect("temp dir");
        Self(path)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn app(dir: &TempDir, now: i64) -> AppState {
    AppState::from_fixture_json(SAMPLE)
        .expect("fixture")
        .with_projects(FsStore::open(&dir.0).expect("open"))
        .with_now(now)
}

async fn call(
    state: &AppState,
    method: Method,
    uri: &str,
    body: Option<Value>,
    person: Option<&str>,
) -> (StatusCode, Value) {
    let mut request = Request::builder().method(method).uri(uri);
    if body.is_some() {
        request = request.header("content-type", "application/json");
    }
    if let Some(p) = person {
        request = request.header("x-spekin-person", p);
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

async fn get(state: &AppState, uri: &str) -> (StatusCode, Value) {
    call(state, Method::GET, uri, None, None).await
}

async fn post(state: &AppState, uri: &str, body: Value) -> (StatusCode, Value) {
    call(
        state,
        Method::POST,
        uri,
        Some(body),
        Some("rina@meranti.example"),
    )
    .await
}

fn to(rest: &str) -> String {
    format!("/api/projects/{ID}/frames/{rest}")
}

/// A project with `03-design.html` accepted twice (r2).
async fn project(state: &AppState) {
    let (status, _) = call(
        state,
        Method::POST,
        &format!("/api/projects/{ID}/init"),
        Some(json!({ "name": "Steel tonnage", "domain": "control", "idea": "Track steel tonnage weekly." })),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    for (base, content) in [(0, "<h1>one</h1>"), (1, "<h1>two</h1>")] {
        let body = json!({ "path": "03-design.html", "base": base, "content": content });
        let (status, r) = post(state, &to("accept"), body).await;
        assert_eq!(status, StatusCode::OK, "{r}");
    }
}

fn anchor() -> Value {
    json!({ "selector": "button.refresh", "dx": 4, "dy": 2, "x_pct": 12.5, "y_pct": 30.0 })
}

#[tokio::test]
async fn threads_start_reply_resolve_reopen_and_ask_by_the_named_person() {
    let dir = TempDir::new();
    let state = app(&dir, NOW);
    project(&state).await;
    let thread = |path: &str, rev: u32| json!({ "path": path, "revision": rev, "anchor": anchor(), "body": "Files tab should open on the stage folder." });

    let (status, t) = post(&state, &to("threads"), thread("03-design.html", 2)).await;
    assert_eq!(status, StatusCode::OK, "{t}");
    assert_eq!(
        (
            t["id"].as_str(),
            t["revision"].as_u64(),
            t["status"].as_str()
        ),
        (Some("t1"), Some(2), Some("open"))
    );
    assert_eq!(t["comments"][0]["by"], "rina@meranti.example");
    // Unknown frame 404, bad path 422, stale revision 409.
    assert_eq!(
        post(&state, &to("threads"), thread("09-nope.html", 0))
            .await
            .0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        post(&state, &to("threads"), thread("../x.html", 0)).await.0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    let (status, stale) = post(&state, &to("threads"), thread("03-design.html", 1)).await;
    assert_eq!(
        (status, stale["code"].as_str()),
        (StatusCode::CONFLICT, Some("stale_revision")),
        "{stale}"
    );

    // Without the gate's header, the request came from this computer: the owner.
    let (_, r) = call(
        &state,
        Method::POST,
        &to("threads/t1/replies"),
        Some(json!({ "body": "Agreed." })),
        None,
    )
    .await;
    assert_eq!(r["comments"][1]["by"], "owner");
    // The agent cannot answer before an ask.
    let (status, _) = post(&state, &to("threads/t1/answer"), json!({ "body": "Done." })).await;
    assert_eq!(status, StatusCode::CONFLICT);
    let (status, asked) = post(&state, &to("threads/t1/ask"), json!({})).await;
    assert_eq!(status, StatusCode::OK, "{asked}");
    assert!(
        asked["request"]
            .as_str()
            .unwrap()
            .contains("Element: button.refresh")
    );
    let (_, answered) = post(
        &state,
        &to("threads/t1/answer"),
        json!({ "body": "Changed it." }),
    )
    .await;
    assert_eq!(
        (
            answered["comments"][3]["by"].as_str(),
            answered["status"].as_str()
        ),
        (Some("agent"), Some("open"))
    );

    let (status, placed) = post(
        &state,
        &to("threads/t1/place"),
        json!({ "revision": 2, "anchor": anchor() }),
    )
    .await;
    assert_eq!(
        (status, placed["revision"].as_u64()),
        (StatusCode::OK, Some(2)),
        "{placed}"
    );
    let stale = json!({ "revision": 1, "anchor": anchor() });
    assert_eq!(
        post(&state, &to("threads/t1/place"), stale).await.0,
        StatusCode::CONFLICT
    );
    let (status, done) = post(&state, &to("threads/t1/resolve"), json!({})).await;
    assert_eq!(
        (status, done["resolved_by"].as_str()),
        (StatusCode::OK, Some("rina@meranti.example"))
    );
    assert_eq!(
        post(&state, &to("threads/t1/resolve"), json!({})).await.0,
        StatusCode::CONFLICT
    );
    assert_eq!(
        post(&state, &to("threads/t9/reopen"), json!({})).await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        post(&state, &to("threads/t1/reopen"), json!({})).await.0,
        StatusCode::OK
    );

    let (status, open) = get(&state, &to("threads?path=03-design.html&status=open")).await;
    assert_eq!(
        (status, open.as_array().map(Vec::len)),
        (StatusCode::OK, Some(1))
    );
    assert_eq!(
        get(&state, &to("threads?path=03-design.html&status=maybe"))
            .await
            .0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    assert_eq!(
        get(&state, &to("threads?path=a\\b.html")).await.0,
        StatusCode::UNPROCESSABLE_ENTITY
    );

    // Every write is audited under the person who made it, and survives a restart.
    let again = app(&dir, NOW + 1);
    let (_, view) = get(&again, &to("review")).await;
    assert_eq!(
        view["threads"][0]["comments"].as_array().map(Vec::len),
        Some(4)
    );
    let (_, frames) = get(&again, &format!("/api/projects/{ID}/frames")).await;
    let review: Vec<(&str, &str)> = frames["log"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|e| e["action"] == "review")
        .map(|e| (e["actor"].as_str().unwrap(), e["reason"].as_str().unwrap()))
        .collect();
    assert_eq!(
        review[0],
        (
            "rina@meranti.example",
            "started comment thread t1 on 03-design.html r2"
        )
    );
    assert!(review.contains(&(
        "agent",
        "the agent answered comment thread t1 on 03-design.html"
    )));
    assert_eq!(review.len(), 7);
}

#[tokio::test]
async fn marks_are_added_changed_carried_and_never_dropped() {
    let dir = TempDir::new();
    let state = app(&dir, NOW);
    project(&state).await;
    let mark = |rev: u32, feature: &str| json!({ "path": "03-design.html", "revision": rev, "kind": "new", "feature": feature, "label": "Files Explorer", "note": "", "anchor": anchor() });
    let (status, m) = post(&state, &to("marks"), mark(2, "F686")).await;
    assert_eq!(
        (status, m["id"].as_str()),
        (StatusCode::OK, Some("m1")),
        "{m}"
    );
    assert_eq!(
        post(&state, &to("marks"), mark(2, "686")).await.0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    assert_eq!(
        post(&state, &to("marks"), mark(1, "F686")).await.0,
        StatusCode::CONFLICT
    );
    let other = json!({ "path": "nope.html", "revision": 0, "kind": "note", "feature": null, "label": "", "note": "x", "anchor": anchor() });
    assert_eq!(
        post(&state, &to("marks"), other).await.0,
        StatusCode::NOT_FOUND
    );
    let (_, m2) = post(&state, &to("marks"), mark(2, "F690")).await;
    assert_eq!(m2["id"], "m2");

    let (status, changed) = call(
        &state,
        Method::PATCH,
        &to("marks/m1"),
        Some(json!({ "label": "Files explorer tab" })),
        None,
    )
    .await;
    assert_eq!(
        (status, changed["label"].as_str()),
        (StatusCode::OK, Some("Files explorer tab"))
    );

    // r3: m1 found, m2 lost. Both stay.
    let body = json!({ "path": "03-design.html", "base": 2, "content": "<h1>three</h1>" });
    assert_eq!(post(&state, &to("accept"), body).await.0, StatusCode::OK);
    let carry = |found: &[&str], lost: &[&str], rev: u32| json!({ "path": "03-design.html", "revision": rev, "found": found, "lost": lost });
    assert_eq!(
        post(&state, &to("marks/carry"), carry(&["m1"], &[], 3))
            .await
            .0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        post(&state, &to("marks/carry"), carry(&["m1"], &["m2"], 2))
            .await
            .0,
        StatusCode::CONFLICT
    );
    let (status, carried) = post(&state, &to("marks/carry"), carry(&["m1"], &["m2"], 3)).await;
    assert_eq!(
        (status, carried["found"].as_u64(), carried["lost"].as_u64()),
        (StatusCode::OK, Some(1), Some(1)),
        "{carried}"
    );
    let (_, list) = get(&state, &to("marks?path=03-design.html")).await;
    assert_eq!(list[1]["lost_on"], 3);
    assert_eq!(list.as_array().map(Vec::len), Some(2));

    let (status, gone) = call(&state, Method::DELETE, &to("marks/m2"), None, None).await;
    assert_eq!((status, gone["id"].as_str()), (StatusCode::OK, Some("m2")));
    assert_eq!(
        call(&state, Method::DELETE, &to("marks/m2"), None, None)
            .await
            .0,
        StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn pairs_need_both_sides_and_one_pair_per_frame() {
    let dir = TempDir::new();
    let state = app(&dir, NOW);
    project(&state).await;
    let body = json!({ "path": "04-frontend.html", "base": 0, "content": "<h1>f</h1>" });
    assert_eq!(post(&state, &to("accept"), body).await.0, StatusCode::OK);
    let pair = |after: &str, kind: &str, before: &str| json!({ "after": after, "before": { "kind": kind, "path": before }, "labels": { "before": "Today (live app)", "after": "With the feature" } });

    let (status, p) = post(
        &state,
        &to("pairs"),
        pair("03-design.html", "frame", "04-frontend.html"),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{p}");
    assert_eq!(
        (
            p["after_rev_at_pair"].as_u64(),
            p["before_rev_at_pair"].as_u64()
        ),
        (Some(2), Some(1))
    );
    assert_eq!(
        post(
            &state,
            &to("pairs"),
            pair("03-design.html", "frame", "04-frontend.html")
        )
        .await
        .0,
        StatusCode::CONFLICT
    );
    assert_eq!(
        post(
            &state,
            &to("pairs"),
            pair("04-frontend.html", "image", "before/gone.png")
        )
        .await
        .0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        post(
            &state,
            &to("pairs"),
            pair("04-frontend.html", "image", "before/x.svg")
        )
        .await
        .0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    assert_eq!(
        post(
            &state,
            &to("pairs"),
            pair("nope.html", "frame", "04-frontend.html")
        )
        .await
        .0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        post(
            &state,
            &to("pairs"),
            pair("a/../b.html", "frame", "04-frontend.html")
        )
        .await
        .0,
        StatusCode::UNPROCESSABLE_ENTITY
    );

    let (_, view) = get(&state, &to("review")).await;
    assert_eq!(view["pairs"][0]["id"], "p1");
    assert_eq!(view["suggested"], json!([]));
    assert_eq!(
        call(&state, Method::DELETE, &to("pairs/p1"), None, None)
            .await
            .0,
        StatusCode::OK
    );
    assert_eq!(
        call(&state, Method::DELETE, &to("pairs/p1"), None, None)
            .await
            .0,
        StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn the_handoff_carries_marks_and_open_threads_beside_byte_equal_pages() {
    let dir = TempDir::new();
    let state = app(&dir, NOW);
    project(&state).await;
    let (_, before) = post(
        &state,
        &format!("/api/projects/{ID}/handoff"),
        json!({ "framework": "react", "selected": null, "drafts": [] }),
    )
    .await;
    let page = |v: &Value| {
        v["files"]
            .as_array()
            .unwrap()
            .iter()
            .find(|f| f["path"].as_str().unwrap().ends_with(".html"))
            .cloned()
    };
    assert!(page(&before).is_some(), "{before}");
    assert!(!before["files"].to_string().contains("review/"));

    let thread = json!({ "path": "03-design.html", "revision": 2, "anchor": anchor(), "body": "Move the badge left." });
    assert_eq!(post(&state, &to("threads"), thread).await.0, StatusCode::OK);
    let (status, after) = post(
        &state,
        &format!("/api/projects/{ID}/handoff"),
        json!({ "framework": "react", "selected": null, "drafts": [] }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{after}");
    let names: Vec<&str> = after["files"]
        .as_array()
        .unwrap()
        .iter()
        .map(|f| f["path"].as_str().unwrap())
        .collect();
    assert!(
        names.contains(&"review/marks.json") && names.contains(&"review/open-threads.md"),
        "{names:?}"
    );
    // The page itself is byte-equal: same hash, same manifest.
    assert_eq!(page(&before), page(&after));
    assert_eq!(
        before["manifest"]["manifest_id"],
        after["manifest"]["manifest_id"]
    );
    assert!(
        after["prompt"]
            .as_str()
            .unwrap()
            .contains("Move the badge left.")
    );
}
