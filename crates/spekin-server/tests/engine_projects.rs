//! OD-B2: the engine's `projects` group served by this server under `/od/api/projects` (ADR 0009).
//! The parity gate compares the answers with the engine's recordings; these tests pin what a
//! recording cannot show: durability, files on disk, the guards and Spekin's own routes.

use axum::{
    Router,
    body::{Body, to_bytes},
    http::{HeaderMap, Method, Request, StatusCode, header},
};
use serde_json::{Value, json};
use spekin_server::{AppState, router};
use spekin_store_fs::FsStore;
use tower::ServiceExt;

const FIXTURE: &str = include_str!("../../../fixtures/meranti-yard.json");
const HOST: &str = "127.0.0.1:8787";

fn app(data: &std::path::Path) -> Router {
    let state = AppState::from_fixture_json(FIXTURE)
        .expect("fixture")
        .with_projects(FsStore::open(data).expect("data folder"));
    router(state)
}

async fn send(
    app: &Router,
    method: Method,
    path: &str,
    body: Option<Value>,
    headers: &[(&str, &str)],
) -> (StatusCode, HeaderMap, Value) {
    let mut request = Request::builder().method(method).uri(path);
    if !headers.iter().any(|(name, _)| *name == "host") {
        request = request.header(header::HOST, HOST);
    }
    for (name, value) in headers {
        request = request.header(*name, *value);
    }
    let body = match body {
        Some(value) => {
            let text = value.to_string();
            request = request
                .header(header::CONTENT_TYPE, "application/json")
                .header(header::CONTENT_LENGTH, text.len());
            Body::from(text)
        }
        None => Body::empty(),
    };
    let response = app
        .clone()
        .oneshot(request.body(body).expect("request"))
        .await
        .expect("response");
    let (parts, body) = response.into_parts();
    let bytes = to_bytes(body, usize::MAX).await.expect("body");
    let value = serde_json::from_slice(&bytes)
        .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into_owned()));
    (parts.status, parts.headers, value)
}

async fn get(app: &Router, path: &str) -> (StatusCode, Value) {
    let (status, _, body) = send(app, Method::GET, path, None, &[]).await;
    (status, body)
}

async fn with_body(app: &Router, method: Method, path: &str, body: Value) -> (StatusCode, Value) {
    let (status, _, answer) = send(app, method, path, Some(body), &[]).await;
    (status, answer)
}

async fn create(app: &Router, body: Value) -> (StatusCode, Value) {
    with_body(app, Method::POST, "/od/api/projects", body).await
}

async fn make(app: &Router, id: &str) -> Value {
    let (status, body) = create(
        app,
        json!({"id": id, "name": format!("Meranti {id}"), "metadata": {"kind": "prototype"}}),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body
}

fn is_uuid(value: &Value) -> bool {
    let text = value.as_str().unwrap_or_default();
    let parts: Vec<&str> = text.split('-').collect();
    parts.iter().map(|p| p.len()).collect::<Vec<_>>() == [8, 4, 4, 4, 12]
        && parts
            .iter()
            .all(|p| p.chars().all(|c| c.is_ascii_hexdigit()))
        && parts[2].starts_with('4')
}

#[tokio::test]
async fn a_created_project_is_listed_read_and_still_there_after_a_restart() {
    let data = tempfile::tempdir().expect("temp");
    let first = app(data.path());
    let made = make(&first, "gate").await;
    let snapshot = &made["appliedPluginSnapshotId"];
    assert!(is_uuid(&made["conversationId"]), "{made}");
    assert!(is_uuid(snapshot), "{made}");
    assert_eq!(
        made["project"]["metadata"]["scenarioBinding"]["snapshotId"],
        *snapshot
    );
    assert_eq!(
        made["project"]["metadata"]["scenarioBinding"]["taskProfile"],
        "prototype"
    );
    assert!(made["project"]["createdAt"].as_i64().expect("ms") > 1_700_000_000_000);
    tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    make(&first, "berth").await;

    let restarted = app(data.path());
    let (status, list) = get(&restarted, "/od/api/projects").await;
    assert_eq!(status, StatusCode::OK);
    let rows = list["projects"].as_array().expect("rows");
    assert_eq!(
        rows.iter().map(|r| &r["id"]).collect::<Vec<_>>(),
        ["berth", "gate"]
    );
    assert_eq!(rows[0]["status"], json!({"value": "not_started"}));
    assert_eq!(rows[0]["workspaceId"], Value::Null);

    let (status, one) = get(&restarted, "/od/api/projects/gate").await;
    assert_eq!(status, StatusCode::OK);
    let folder = data.path().join("od/projects/gate");
    assert_eq!(one["resolvedDir"], folder.to_str().expect("path"));
    assert!(!folder.exists(), "reading makes no folder");
    get(&restarted, "/od/api/projects/gate?ensureDir=true").await;
    assert!(folder.is_dir());
}

#[tokio::test]
async fn a_second_conversation_id_or_project_id_is_refused_and_changes_nothing() {
    let data = tempfile::tempdir().expect("temp");
    let app = app(data.path());
    let body = json!({"id": "gate", "name": "Gate", "conversationId": "talk"});
    assert_eq!(create(&app, body.clone()).await.0, StatusCode::OK);
    let (status, again) = create(&app, body).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(
        again["error"]["message"],
        "SqliteError: UNIQUE constraint failed: projects.id"
    );
    let (status, other) = create(
        &app,
        json!({"id": "berth", "name": "B", "conversationId": "talk"}),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(
        other["error"]["message"],
        "SqliteError: UNIQUE constraint failed: conversations.id"
    );
    assert_eq!(
        get(&app, "/od/api/projects").await.1["projects"]
            .as_array()
            .expect("rows")
            .len(),
        1
    );
}

#[tokio::test]
async fn what_needs_parts_of_the_engine_that_are_not_ported_is_refused_not_faked() {
    let data = tempfile::tempdir().expect("temp");
    let app = app(data.path());
    for body in [
        json!({"id": "a", "name": "A", "pluginId": "od-default"}),
        json!({"id": "a", "name": "A", "appliedPluginSnapshotId": "s"}),
        json!({"id": "a", "name": "A", "exampleReference": {"pluginId": "p", "source": "s"}}),
    ] {
        let (status, answer) = create(&app, body).await;
        assert_eq!(status, StatusCode::NOT_IMPLEMENTED, "{answer}");
        assert_eq!(answer["error"]["code"], "NOT_IMPLEMENTED");
    }
    let (status, _, answer) = send(
        &app,
        Method::POST,
        "/od/api/projects",
        Some(json!({"id": "a", "name": "A"})),
        &[
            ("x-od-workspace-id", "w"),
            ("x-od-workspace-member-id", "m"),
        ],
    )
    .await;
    assert_eq!(status, StatusCode::NOT_IMPLEMENTED, "{answer}");
    assert_eq!(
        get(&app, "/od/api/projects").await.1,
        json!({"projects": []})
    );
}

#[tokio::test]
async fn a_patch_replaces_metadata_but_keeps_what_the_server_owns() {
    let data = tempfile::tempdir().expect("temp");
    let app = app(data.path());
    let made = make(&app, "gate").await;
    tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    let path = "/od/api/projects/gate";
    let (status, answer) = with_body(
        &app,
        Method::PATCH,
        path,
        json!({"name": "West gate", "metadata": {"kind": "other"}, "id": "x", "createdAt": 1}),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    let project = &answer["project"];
    assert_eq!(project["id"], "gate");
    assert_eq!(project["name"], "West gate");
    assert_eq!(project["createdAt"], made["project"]["createdAt"]);
    assert!(project["updatedAt"].as_i64() > made["project"]["updatedAt"].as_i64());
    assert_eq!(project["metadata"]["kind"], "other");
    assert_eq!(
        project["metadata"]["scenarioBinding"],
        made["project"]["metadata"]["scenarioBinding"]
    );
    assert_eq!(
        project.get("workspaceId"),
        None,
        "the engine's patch answer has none"
    );
    // A refused patch changes nothing.
    let (status, _) = with_body(
        &app,
        Method::PATCH,
        path,
        json!({"name": "Lost", "metadata": {"scenarioBinding": {}}}),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(get(&app, path).await.1["project"]["name"], "West gate");
}

#[tokio::test]
async fn delete_is_permanent_and_removes_the_project_files() {
    let data = tempfile::tempdir().expect("temp");
    let app = app(data.path());
    make(&app, "gate").await;
    make(&app, "berth").await;
    for id in ["gate", "berth"] {
        get(&app, &format!("/od/api/projects/{id}?ensureDir=1")).await;
        std::fs::write(
            data.path().join("od/projects").join(id).join("index.html"),
            "x",
        )
        .expect("file");
    }
    let (status, _, answer) = send(&app, Method::DELETE, "/od/api/projects/gate", None, &[]).await;
    assert_eq!((status, answer), (StatusCode::OK, json!({"ok": true})));
    assert!(!data.path().join("od/projects/gate").exists());
    assert!(data.path().join("od/projects/berth/index.html").is_file());
    assert_eq!(
        get(&app, "/od/api/projects/gate").await.0,
        StatusCode::NOT_FOUND
    );
    let (status, _, _) = send(&app, Method::DELETE, "/od/api/projects/gate", None, &[]).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn deleting_never_removes_files_of_a_project_this_server_does_not_keep() {
    let data = tempfile::tempdir().expect("temp");
    let app = app(data.path());
    let engines = data.path().join("od/projects/engine-only");
    std::fs::create_dir_all(&engines).expect("folder");
    let (status, _, _) = send(
        &app,
        Method::DELETE,
        "/od/api/projects/engine-only",
        None,
        &[],
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    for id in ["..", "%2e%2e", "a%2F..%2F.."] {
        let (status, _, _) = send(
            &app,
            Method::DELETE,
            &format!("/od/api/projects/{id}"),
            None,
            &[],
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{id}");
    }
    assert!(engines.is_dir() && data.path().join("od/projects").is_dir());
}

#[tokio::test]
async fn tabs_are_saved_and_read_back() {
    let data = tempfile::tempdir().expect("temp");
    let app = app(data.path());
    make(&app, "gate").await;
    let path = "/od/api/projects/gate/tabs";
    assert_eq!(
        get(&app, path).await.1,
        json!({"tabs": [], "active": null, "hasSavedState": false})
    );
    let (status, saved) = with_body(
        &app,
        Method::PUT,
        path,
        json!({"tabs": ["a.html"], "active": "a.html"}),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{saved}");
    assert_eq!(saved["hasSavedState"], true);
    assert_eq!(get(&app, path).await.1, saved);
    assert_eq!(get(&self::app(data.path()), path).await.1, saved);
}

#[tokio::test]
async fn a_foreign_page_or_host_cannot_reach_the_projects() {
    let data = tempfile::tempdir().expect("temp");
    let app = app(data.path());
    make(&app, "gate").await;
    let foreign = [("origin", "https://example.invalid")];
    let (status, _, answer) = send(&app, Method::GET, "/od/api/projects", None, &foreign).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(
        answer,
        json!({"error": "Cross-origin requests are not allowed"})
    );
    for method in [Method::DELETE, Method::PATCH] {
        let body = (method == Method::PATCH).then(|| json!({"name": "x"}));
        let (status, _, _) = send(
            &app,
            method,
            "/od/api/projects/gate",
            body,
            &[("host", "evil.example")],
        )
        .await;
        assert_eq!(status, StatusCode::FORBIDDEN);
    }
    assert_eq!(
        get(&app, "/od/api/projects/gate").await.1["project"]["name"],
        "Meranti gate"
    );
}

#[tokio::test]
async fn spekins_own_project_routes_are_untouched() {
    let data = tempfile::tempdir().expect("temp");
    let app = app(data.path());
    make(&app, "gate").await;
    // Spekin's list is its own shape and knows nothing of the engine-shaped record.
    assert_eq!(get(&app, "/api/projects").await.1, json!([]));
    assert_eq!(
        get(&app, "/api/projects/gate").await.0,
        StatusCode::NOT_FOUND
    );
    let (status, _) = with_body(
        &app,
        Method::POST,
        "/api/projects/gate/init",
        json!({"name": "Gate"}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _, _) = send(&app, Method::DELETE, "/od/api/projects/gate", None, &[]).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        get(&app, "/api/projects")
            .await
            .1
            .as_array()
            .expect("rows")
            .len(),
        1
    );
}

#[tokio::test]
async fn project_answers_are_not_cached() {
    let data = tempfile::tempdir().expect("temp");
    let (_, headers, _) = send(
        &app(data.path()),
        Method::GET,
        "/od/api/projects",
        None,
        &[],
    )
    .await;
    assert_eq!(headers[header::CACHE_CONTROL], "no-store");
}

#[tokio::test]
async fn without_a_data_folder_the_server_says_so() {
    let app = router(AppState::from_fixture_json(FIXTURE).expect("fixture"));
    let (status, body) = get(&app, "/od/api/projects").await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(body["error"]["code"], "projects_unavailable");
}
