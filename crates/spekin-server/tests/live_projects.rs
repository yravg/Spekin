//! OD-A2: the API for real projects: init, list, stages, usage, delete and restore,
//! kept on disk beside the untouched sample.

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
const IDEA: &str = "Track steel tonnage against budget for every package, weekly.";
const ID: &str = "0f8e6b1a-2c3d-4e5f-9a0b-1c2d3e4f5a6b";
const NOW: i64 = 1_800_000_000;
const DAY: i64 = 86_400;

struct TempDir(PathBuf);

impl TempDir {
    fn new() -> Self {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let path = std::env::temp_dir().join(format!(
            "spekin-live-test-{}-{}",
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

/// A server as `npm run app` starts it: the sample in memory plus real projects on disk.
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

async fn get(state: &AppState, uri: &str) -> (StatusCode, Value) {
    call(state, Method::GET, uri, None).await
}

async fn post(state: &AppState, uri: &str, body: Option<Value>) -> (StatusCode, Value) {
    call(state, Method::POST, uri, body).await
}

async fn init(state: &AppState, id: &str, name: &str) -> (StatusCode, Value) {
    post(
        state,
        &format!("/api/projects/{id}/init"),
        Some(json!({ "name": name, "domain": "control", "idea": IDEA })),
    )
    .await
}

#[tokio::test]
async fn check_names_the_project_from_the_idea_or_says_why_not() {
    let dir = TempDir::new();
    let state = app(&dir, NOW);
    let (status, body) = post(
        &state,
        "/api/projects/check",
        Some(json!({ "domain": "dashboard", "idea": IDEA })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["name"], "Track steel tonnage against budget for");
    assert_eq!(body["idea"], IDEA);

    let (status, body) = post(
        &state,
        "/api/projects/check",
        Some(json!({ "domain": "dashboard", "idea": "too short" })),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(body["code"], "idea_too_short");
}

#[tokio::test]
async fn init_creates_the_eight_stages_once_and_the_project_routes_serve_them() {
    let dir = TempDir::new();
    let state = app(&dir, NOW);
    assert_eq!(
        get(&state, &format!("/api/projects/{ID}")).await.0,
        StatusCode::NOT_FOUND
    );

    let (status, first) = init(&state, ID, "Steel tonnage").await;
    assert_eq!(status, StatusCode::OK, "{first}");
    assert_eq!(first["record"]["id"], ID);
    assert_eq!(first["record"]["domain"], "control");
    assert_eq!(first["record"]["created_at"], NOW);
    assert_eq!(first["deleted"], false);

    // Again, with other words: the stored project is returned unchanged.
    let (status, again) = init(&state, ID, "Another name").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(again, first);

    let (status, project) = get(&state, &format!("/api/projects/{ID}")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(project["name"], "Steel tonnage");
    assert_eq!(project["spec"], "");

    let (status, stages) = get(&state, &format!("/api/projects/{ID}/stages")).await;
    assert_eq!(status, StatusCode::OK);
    let stages = stages.as_array().expect("array");
    assert_eq!(stages.len(), 8);
    assert_eq!(stages[0]["id"], "planning");
    assert!(
        stages
            .iter()
            .all(|s| s["st"] == "ring" && s["text"] == "Not started")
    );

    let (status, usage) = get(&state, &format!("/api/projects/{ID}/usage")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        (usage["used"].as_u64(), usage["cap"].as_u64()),
        (Some(0), Some(5000))
    );

    // A real project never gets the sample's contracts.
    let (status, contracts) = get(&state, &format!("/api/projects/{ID}/contracts")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        contracts,
        json!({ "contracts": [], "evidence": [], "matrix": [] })
    );
}

#[tokio::test]
async fn projects_are_listed_newest_first_and_survive_a_restart() {
    let dir = TempDir::new();
    init(&app(&dir, NOW), "older", "Older").await;
    init(&app(&dir, NOW + 60), "newer", "Newer").await;

    let (status, list) = get(&app(&dir, NOW + 120), "/api/projects").await;
    assert_eq!(status, StatusCode::OK);
    let ids: Vec<_> = list
        .as_array()
        .expect("array")
        .iter()
        .map(|row| row["record"]["id"].as_str().unwrap().to_owned())
        .collect();
    // The sample is not a real project and is never in this list.
    assert_eq!(ids, ["newer", "older"]);
}

#[tokio::test]
async fn delete_and_restore_persist_and_are_audited_on_the_project() {
    let dir = TempDir::new();
    let state = app(&dir, NOW);
    init(&state, ID, "Steel tonnage").await;
    let sample_audit = get(&state, "/api/projects/meranti-yard/audit").await.1;

    let (status, entry) = post(&state, &format!("/api/projects/{ID}/delete"), None).await;
    assert_eq!(status, StatusCode::OK, "{entry}");
    assert_eq!(entry["deleted_at"], NOW);
    let (status, body) = post(&state, &format!("/api/projects/{ID}/delete"), None).await;
    assert_eq!(
        (status, body["code"].as_str()),
        (StatusCode::CONFLICT, Some("already_deleted"))
    );

    let restarted = app(&dir, NOW + DAY);
    let row = &get(&restarted, "/api/projects").await.1[0];
    assert_eq!(row["deleted"], true);
    assert_eq!(row["days_left"], 29);
    // Initialising a deleted project does not bring it back.
    assert_eq!(
        init(&restarted, ID, "Steel tonnage").await.1["deleted"],
        true
    );

    let (status, entry) = post(&restarted, &format!("/api/projects/{ID}/restore"), None).await;
    assert_eq!(status, StatusCode::OK, "{entry}");
    assert_eq!(entry["deleted_at"], Value::Null);
    assert_eq!(
        get(&app(&dir, NOW + DAY), "/api/projects").await.1[0]["deleted"],
        false
    );

    let (_, audit) = get(&restarted, &format!("/api/projects/{ID}/audit")).await;
    let actions: Vec<_> = audit["entries"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| (e["action"].clone(), e["actor"].clone()))
        .collect();
    assert_eq!(actions.len(), 2, "{audit}");
    assert!(actions.iter().all(|(_, actor)| actor == "local-user"));
    assert_eq!(audit["error"], Value::Null);
    assert_eq!(
        get(&restarted, "/api/projects/meranti-yard/audit").await.1,
        sample_audit,
        "the sample's chain is not touched"
    );
}

#[tokio::test]
async fn the_restore_window_closes_after_thirty_days() {
    let dir = TempDir::new();
    let state = app(&dir, NOW);
    init(&state, ID, "Steel tonnage").await;
    post(&state, &format!("/api/projects/{ID}/delete"), None).await;
    let (status, body) = post(
        &app(&dir, NOW + 31 * DAY),
        &format!("/api/projects/{ID}/restore"),
        None,
    )
    .await;
    assert_eq!(
        (status, body["code"].as_str()),
        (StatusCode::CONFLICT, Some("window_closed"))
    );
}

#[tokio::test]
async fn the_ledger_of_a_real_project_is_its_own_and_durable() {
    let dir = TempDir::new();
    let state = app(&dir, NOW);
    init(&state, ID, "Steel tonnage").await;
    let (status, body) = post(
        &state,
        &format!("/api/projects/{ID}/runs/reserve"),
        Some(json!({
            "run_id": "run-1", "person_id": "local", "idempotency_key": "k-1",
            "estimate": { "min": 1, "max": 4, "reserve": 5 }
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (_, usage) = get(&app(&dir, NOW), &format!("/api/projects/{ID}/usage")).await;
    assert_eq!(usage["reserved"], 5);
}

#[tokio::test]
async fn a_run_settles_with_the_tokens_the_agent_reports_and_open_holds_are_listed() {
    let dir = TempDir::new();
    let state = app(&dir, NOW);
    init(&state, ID, "Steel tonnage").await;
    let reserve = |run: &str| {
        json!({
            "run_id": run, "person_id": "local", "idempotency_key": run,
            "estimate": { "min": 18, "max": 30, "reserve": 36 }
        })
    };
    let uri = format!("/api/projects/{ID}/runs/reserve");
    assert_eq!(
        post(&state, &uri, Some(reserve("run-1"))).await.0,
        StatusCode::OK
    );
    assert_eq!(
        post(&state, &uri, Some(reserve("run-2"))).await.0,
        StatusCode::OK
    );

    let active = format!("/api/projects/{ID}/runs/active");
    let (status, body) = get(&state, &active).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body.as_array().map(Vec::len), Some(2), "{body}");
    assert_eq!(body[0]["run_id"], "run-1");
    assert_eq!(body[0]["reserved"], 36);

    let settle = format!("/api/projects/{ID}/runs/settle");
    let (status, body) = post(
        &state,
        &settle,
        Some(json!({ "run_id": "run-1", "actual": 0, "tokens": { "input_tokens": 12000, "output_tokens": 3000 } })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(
        (body["charged"].as_u64(), body["refunded"].as_u64()),
        (Some(15), Some(21))
    );
    let (status, body) = post(
        &state,
        &settle,
        Some(
            json!({ "run_id": "run-2", "actual": 0, "note": "the agent reported no token usage" }),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["charged"], 0);

    let again = app(&dir, NOW);
    assert_eq!(get(&again, &active).await.1, json!([]));
    assert_eq!(
        get(&again, &format!("/api/projects/{ID}/usage")).await.1["used"],
        15
    );
    let (_, audit) = get(&again, &format!("/api/projects/{ID}/audit")).await;
    let said = audit.to_string();
    assert!(
        said.contains("settled run run-1 at 15 cr (12000 input + 3000 output tokens)"),
        "{said}"
    );
    assert!(
        said.contains("settled run run-2 at 0 cr (the agent reported no token usage)"),
        "{said}"
    );

    let (status, _) = get(&state, "/api/projects/no-such-project/runs/active").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, body) = post(
        &state,
        &settle,
        Some(json!({ "run_id": "run-1", "actual": 0, "note": "x".repeat(201) })),
    )
    .await;
    assert_eq!(
        (status, body["code"].as_str()),
        (StatusCode::BAD_REQUEST, Some("note_too_long"))
    );
}

#[tokio::test]
async fn init_refuses_bad_ids_bad_bodies_and_the_sample() {
    let dir = TempDir::new();
    let state = app(&dir, NOW);
    for id in ["meranti-yard", "kenari-fleet"] {
        let (status, body) = init(&state, id, "Mine now").await;
        assert_eq!(
            (status, body["code"].as_str()),
            (StatusCode::CONFLICT, Some("project_id_reserved")),
            "{id}"
        );
    }
    let (status, body) = init(&state, ".hidden", "A").await;
    assert_eq!(
        (status, body["code"].as_str()),
        (StatusCode::BAD_REQUEST, Some("invalid_project_id"))
    );
    let (status, body) = init(&state, "abc", "   ").await;
    assert_eq!(
        (status, body["code"].as_str()),
        (StatusCode::BAD_REQUEST, Some("name_required"))
    );
    let (status, body) = post(
        &state,
        "/api/projects/abc/init",
        Some(json!({ "name": "A", "domain": "control", "idea": "short" })),
    )
    .await;
    assert_eq!(
        (status, body["code"].as_str()),
        (StatusCode::UNPROCESSABLE_ENTITY, Some("idea_too_short"))
    );
    assert_eq!(get(&state, "/api/projects").await.1, json!([]));
}

#[tokio::test]
async fn without_a_data_folder_the_new_routes_say_so_and_the_sample_still_works() {
    let state = AppState::from_fixture_json(SAMPLE).expect("fixture");
    let (status, body) = get(&state, "/api/projects").await;
    assert_eq!(
        (status, body["code"].as_str()),
        (
            StatusCode::SERVICE_UNAVAILABLE,
            Some("projects_unavailable")
        )
    );
    assert_eq!(
        init(&state, ID, "A").await.0,
        StatusCode::SERVICE_UNAVAILABLE
    );
    assert_eq!(
        get(&state, "/api/projects/meranti-yard/stages").await.0,
        StatusCode::OK
    );
    assert_eq!(get(&state, "/api/projects/deleted").await.0, StatusCode::OK);
}

// OD-A7: planning drafts are reported, a person accepts them one by one, and the stage bar follows.

async fn report(state: &AppState, uri: &str, body: Value) -> (StatusCode, Value) {
    post(state, uri, Some(body)).await
}

fn stage<'a>(view: &'a Value, id: &str) -> &'a Value {
    view["stages"]
        .as_array()
        .expect("stages")
        .iter()
        .find(|s| s["id"] == id)
        .expect("stage")
}

#[tokio::test]
async fn planning_reports_move_the_stage_bar_and_survive_a_restart() {
    let dir = TempDir::new();
    let state = app(&dir, NOW);
    init(&state, ID, "Steel tonnage").await;
    let uri = format!("/api/projects/{ID}/planning");

    let (status, view) = get(&state, &uri).await;
    assert_eq!(status, StatusCode::OK, "{view}");
    assert_eq!(view["accepted"], json!([]));
    assert_eq!(stage(&view, "planning")["text"], "Not started");

    let (status, view) = report(&state, &uri, json!({ "running": true, "drafts": [] })).await;
    assert_eq!(status, StatusCode::OK, "{view}");
    assert_eq!(stage(&view, "planning")["text"], "In progress");

    let all = json!(["interview", "decisions", "pitch", "spec"]);
    let (_, view) = report(&state, &uri, json!({ "running": false, "drafts": all })).await;
    assert_eq!(stage(&view, "planning")["text"], "Ready for review");
    assert_eq!(stage(&view, "spec")["text"], "Draft to review");

    // The same stages come from the project list and the stages route after a restart.
    let again = app(&dir, NOW + 1);
    let (_, stages) = get(&again, &format!("/api/projects/{ID}/stages")).await;
    assert_eq!(stages[0]["text"], "Ready for review");
}

#[tokio::test]
async fn only_accept_makes_a_revision_and_it_is_audited() {
    let dir = TempDir::new();
    let state = app(&dir, NOW);
    init(&state, ID, "Steel tonnage").await;
    let planning = format!("/api/projects/{ID}/planning");
    let pitch = format!("/api/projects/{ID}/revisions/pitch/accept");
    report(
        &state,
        &planning,
        json!({ "running": false, "drafts": ["pitch"] }),
    )
    .await;
    let (_, view) = get(&state, &planning).await;
    assert_eq!(view["accepted"], json!([]), "a report accepts nothing");

    let (status, r1) = post(
        &state,
        &pitch,
        Some(json!({ "base": 0, "content": "# Pitch" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{r1}");
    assert_eq!(r1, json!({ "n": 1, "content": "# Pitch" }));

    let (status, error) = post(
        &state,
        &pitch,
        Some(json!({ "base": 0, "content": "# Other" })),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "{error}");
    assert_eq!(error["code"], "stale_revision");
    let (status, error) = post(
        &state,
        &pitch,
        Some(json!({ "base": 1, "content": "# Pitch" })),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "{error}");
    assert_eq!(error["code"], "already_accepted");
    let (status, error) = post(&state, &pitch, Some(json!({ "base": 1, "content": " " }))).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{error}");

    let (_, r2) = post(
        &state,
        &pitch,
        Some(json!({ "base": 1, "content": "# Pitch v2" })),
    )
    .await;
    assert_eq!(r2["n"], 2);

    let again = app(&dir, NOW + 1);
    let (_, view) = get(&again, &planning).await;
    assert_eq!(
        view["accepted"],
        json!([{ "artifact": "pitch", "n": 2, "content": "# Pitch v2" }])
    );
    let (_, audit) = get(&again, &format!("/api/projects/{ID}/audit")).await;
    let accepted = audit.to_string().matches("accepted pitch.md").count();
    assert_eq!(accepted, 2, "{audit}");
}

#[tokio::test]
async fn planning_refuses_other_artifacts_unknown_projects_and_the_sample() {
    let dir = TempDir::new();
    let state = app(&dir, NOW);
    init(&state, ID, "Steel tonnage").await;
    let body = Some(json!({ "base": 0, "content": "x" }));
    let (status, error) = post(
        &state,
        &format!("/api/projects/{ID}/revisions/tickets/accept"),
        body.clone(),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{error}");
    assert_eq!(error["code"], "artifact_not_found");
    for id in ["no-such", "meranti-yard"] {
        let (status, error) = get(&state, &format!("/api/projects/{id}/planning")).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{error}");
        let (status, _) = post(
            &state,
            &format!("/api/projects/{id}/revisions/pitch/accept"),
            body.clone(),
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }
    let (status, _) = report(
        &state,
        &format!("/api/projects/{ID}/planning"),
        json!({ "running": false, "drafts": ["tickets"] }),
    )
    .await;
    assert!(status.is_client_error());
}

#[tokio::test]
async fn frames_accept_reject_and_revert_make_revisions_only_where_they_should() {
    let dir = TempDir::new();
    let state = app(&dir, NOW);
    init(&state, ID, "Steel tonnage").await;
    let frames = format!("/api/projects/{ID}/frames");
    let to = |verb: &str| format!("/api/projects/{ID}/frames/{verb}");

    let (status, view) = get(&state, &frames).await;
    assert_eq!(status, StatusCode::OK, "{view}");
    assert_eq!(view, json!({ "frames": [], "log": [] }));

    let accept = |base: u32, content: &str| {
        Some(json!({ "path": "index.html", "base": base, "content": content }))
    };
    let (status, r1) = post(&state, &to("accept"), accept(0, "<h1>one</h1>")).await;
    assert_eq!(status, StatusCode::OK, "{r1}");
    assert_eq!(r1, json!({ "n": 1, "content": "<h1>one</h1>" }));
    let (_, r2) = post(&state, &to("accept"), accept(1, "<h1>two</h1>")).await;
    assert_eq!(r2["n"], 2);

    let (status, rejected) = post(
        &state,
        &to("reject"),
        Some(json!({ "path": "index.html", "base": 2, "draft": 3 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{rejected}");
    assert_eq!(
        rejected["frames"][0]["revisions"].as_array().unwrap().len(),
        2
    );

    let (status, r3) = post(
        &state,
        &to("revert"),
        Some(json!({ "path": "index.html", "base": 2, "to": 1 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{r3}");
    assert_eq!(r3, json!({ "n": 3, "content": "<h1>one</h1>" }));

    // A restarted server keeps the history and the decisions.
    let again = app(&dir, NOW + 1);
    let (_, view) = get(&again, &frames).await;
    assert_eq!(
        view["frames"],
        json!([{ "path": "index.html", "revisions": [
            { "n": 1, "content": "<h1>one</h1>" },
            { "n": 2, "content": "<h1>two</h1>" },
            { "n": 3, "content": "<h1>one</h1>" }
        ] }])
    );
    let decisions: Vec<(&str, &str)> = view["log"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| (e["action"].as_str().unwrap(), e["reason"].as_str().unwrap()))
        .collect();
    assert_eq!(
        decisions,
        vec![
            ("accept", "accepted index.html as r1"),
            ("accept", "accepted index.html as r2"),
            (
                "reject",
                "rejected draft r3 of index.html; no revision made"
            ),
            ("revert", "reverted index.html to the text of r1, as r3"),
        ]
    );
    // Frame decisions are not planning artifacts.
    let (_, planning) = get(&again, &format!("/api/projects/{ID}/planning")).await;
    assert_eq!(planning["accepted"], json!([]));
}

#[tokio::test]
async fn frame_decisions_are_refused_when_stale_unknown_or_not_a_frame() {
    let dir = TempDir::new();
    let state = app(&dir, NOW);
    init(&state, ID, "Steel tonnage").await;
    let to = |verb: &str| format!("/api/projects/{ID}/frames/{verb}");
    let body =
        |path: &str, base: u32| Some(json!({ "path": path, "base": base, "content": "<p>x</p>" }));

    for (path, code) in [
        ("../escape.html", "invalid_frame_path"),
        ("notes.md", "invalid_frame_path"),
        ("index.take-ab12-1.html", "take_not_accepted"),
    ] {
        let (status, error) = post(&state, &to("accept"), body(path, 0)).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{path} {error}");
        assert_eq!(error["code"], code, "{path}");
    }
    let (status, error) = post(&state, &to("accept"), body("index.html", 4)).await;
    assert_eq!(status, StatusCode::CONFLICT, "{error}");
    assert_eq!(error["code"], "stale_revision");
    let (status, error) = post(
        &state,
        &to("revert"),
        Some(json!({ "path": "index.html", "base": 0, "to": 1 })),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{error}");
    assert_eq!(error["code"], "revision_not_found");
    let (_, view) = get(&state, &format!("/api/projects/{ID}/frames")).await;
    assert_eq!(
        view,
        json!({ "frames": [], "log": [] }),
        "a refusal writes nothing"
    );

    for uri in [
        "/api/projects/nope/frames/accept".to_string(),
        "/api/projects/meranti-yard/frames/accept".to_string(),
    ] {
        let (status, error) = post(&state, &uri, body("index.html", 0)).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{uri} {error}");
        assert_eq!(error["code"], "project_not_found", "{uri}");
    }
}
