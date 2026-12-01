//! OD-B8: a finished run's status, event replay and run list, answered from the engine's own run
//! folders as the engine answers them once it reads them back from disk. What only the engine's
//! memory can answer is left to it. The answers are held to the engine's by the parity gate
//! (`tools/parity/cases/runs`). All made up (Meranti Yard).

use std::path::Path;

use axum::{
    Router,
    http::{Method, StatusCode, header},
};
use rusqlite::{Connection, params};
use serde_json::{Value, json};
use spekin_server::{AppState, router};
use spekin_store_fs::FsStore;

#[path = "support/engine.rs"]
mod engine;
use engine::*;

/// Long ago: far more than the engine keeps a finished run in memory.
const OLD: i64 = 1_700_000_000_000;

const TABLES: &str = "
CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, skill_id TEXT, design_system_id TEXT,
  pending_prompt TEXT, metadata_json TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  custom_instructions TEXT, last_user_query_at INTEGER, applied_plugin_snapshot_id TEXT);
CREATE TABLE workspace_projects (project_id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL);
CREATE TABLE tabs (project_id TEXT NOT NULL, name TEXT NOT NULL, position INTEGER NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(project_id, name));
CREATE TABLE tabs_state (project_id TEXT PRIMARY KEY, updated_at INTEGER NOT NULL, state_json TEXT);
CREATE TABLE comment_file_retirements (project_id TEXT NOT NULL, source_file_id TEXT NOT NULL);
";

fn engine_db(data: &Path) -> Connection {
    std::fs::create_dir_all(data.join("od")).expect("od folder");
    let db = Connection::open(data.join("od/app.sqlite")).expect("database");
    db.execute_batch(TABLES).expect("projects");
    db.execute_batch(include_str!("../src/conversations/schema.sql"))
        .expect("conversations");
    db
}

fn engine_project(db: &Connection, id: &str) {
    db.execute(
        "INSERT INTO projects (id, name, metadata_json, created_at, updated_at)
         VALUES (?1, 'Gate log', '{\"kind\":\"prototype\"}', 1000, 2000)",
        [id],
    )
    .expect("project row");
    db.execute(
        "INSERT INTO conversations (id, project_id, created_at, updated_at)
         VALUES (?1 || '-chat', ?1, 1000, 1000)",
        [id],
    )
    .expect("conversation row");
}

fn state(id: &str, project: &str, status: &str, ended: i64) -> Value {
    json!({
        "schemaVersion": 1, "id": id, "projectId": project,
        "conversationId": format!("{project}-chat"), "assistantMessageId": format!("{id}-reply"),
        "clientRequestId": null, "requestFingerprint": null, "agentId": "claude",
        "status": status, "createdAt": ended - 900, "updatedAt": ended, "startedAt": ended - 800,
        "terminalAt": if status == "running" { Value::Null } else { json!(ended) },
        "exitCode": 0, "signal": null, "error": null, "errorCode": null, "artifactCount": 0,
        "deliverableValid": true, "deliverableValidation": "valid",
    })
}

const JOURNAL: &str = concat!(
    "{\"id\":1,\"event\":\"start\",\"data\":{\"runId\":\"r\",\"zeta\":1,\"alpha\":1e+21},\"timestamp\":1}\n",
    "{\"id\":2,\"event\":\"agent\",\"data\":{\"type\":\"text_delta\",\"delta\":\"Berth \\u2028 é\"},\"timestamp\":2}\n",
    "{\"id\":3,\"event\":\"end\",\"data\":{\"code\":0,\"status\":\"succeeded\"},\"timestamp\":3}\n",
);

const REPLAY: [&str; 3] = [
    "id: 1\nevent: start\ndata: {\"runId\":\"r\",\"zeta\":1,\"alpha\":1e+21}\n\n",
    "id: 2\nevent: agent\ndata: {\"type\":\"text_delta\",\"delta\":\"Berth \\u2028 é\"}\n\n",
    "id: 3\nevent: end\ndata: {\"code\":0,\"status\":\"succeeded\"}\n\n",
];

fn run(data: &Path, state: &Value, journal: &str) {
    let folder = data.join("od/runs").join(state["id"].as_str().expect("id"));
    std::fs::create_dir_all(&folder).expect("run folder");
    std::fs::write(folder.join("state.json"), format!("{state}\n")).expect("state");
    std::fs::write(folder.join("events.jsonl"), journal).expect("journal");
}

fn server(data: &Path, engine_started: Option<i64>) -> Router {
    let state = AppState::from_fixture_json(FIXTURE)
        .expect("fixture")
        .with_projects(FsStore::open(data).expect("data folder"));
    router(match engine_started {
        Some(at) => state.with_engine_started(at),
        None => state,
    })
}

async fn served(app: &Router, question: &str) -> bool {
    let reply = get(app, &format!("/od/api/spekin/{question}")).await;
    assert_eq!(reply.status, StatusCode::OK, "{question}: {}", reply.json());
    reply.json()["served"] == json!(true)
}

fn text(reply: &Reply) -> String {
    String::from_utf8(reply.bytes.clone()).expect("utf-8")
}

#[tokio::test]
async fn a_finished_run_is_replayed_in_the_engine_s_event_format() {
    let data = tempfile::tempdir().expect("tempdir");
    let db = engine_db(data.path());
    engine_project(&db, "meranti-runs");
    run(
        data.path(),
        &state("run-a", "meranti-runs", "succeeded", OLD),
        JOURNAL,
    );
    let app = server(data.path(), None);
    assert!(served(&app, "served-run?id=run-a&view=events").await);

    let reply = get(&app, "/od/api/runs/run-a/events").await;
    assert_eq!(reply.status, StatusCode::OK);
    assert_eq!(text(&reply), REPLAY.concat());
    assert_eq!(reply.header(header::CONTENT_TYPE), "text/event-stream");
    assert_eq!(
        reply.header(header::CACHE_CONTROL),
        "no-cache, no-transform"
    );
    assert_eq!(
        reply.headers.get("x-accel-buffering").expect("buffering"),
        "no"
    );
    assert_eq!(
        reply.headers.get("x-spekin-engine").expect("engine"),
        "rust"
    );

    // The cursor: the header first, then `after`; past the end, the last event once more.
    for (path, header, expected) in [
        ("?after=1", None, REPLAY[1..].concat()),
        ("?after=1", Some("2"), REPLAY[2..].concat()),
        ("", Some("0x2"), REPLAY[2..].concat()),
        ("?after=3", None, REPLAY[2].to_owned()),
        ("?after=99", None, REPLAY[2].to_owned()),
        ("?after=later", None, REPLAY.concat()),
        ("?after=-4", None, REPLAY.concat()),
        ("?after=1&after=2", None, REPLAY.concat()),
        ("?after=1.5", None, REPLAY[1..].concat()),
    ] {
        let headers: Vec<(&str, &str)> = header.map(|v| ("last-event-id", v)).into_iter().collect();
        let path = format!("/od/api/runs/run-a/events{path}");
        let reply = call(&app, Method::GET, &path, &headers, Vec::new()).await;
        assert_eq!(text(&reply), expected, "{path} {header:?}");
    }
}

#[tokio::test]
async fn a_run_the_restart_cut_off_ends_with_the_frames_the_engine_adds() {
    let data = tempfile::tempdir().expect("tempdir");
    let db = engine_db(data.path());
    engine_project(&db, "meranti-runs");
    let first = JOURNAL.lines().next().expect("line").to_owned() + "\n";
    for (id, status) in [("run-failed", "failed"), ("run-stopped", "canceled")] {
        let mut cut = state(id, "meranti-runs", status, OLD);
        cut["terminalRecoveryReason"] = json!("daemon_restart");
        run(data.path(), &cut, &first);
    }
    let app = server(data.path(), None);
    let failed = text(&get(&app, "/od/api/runs/run-failed/events?after=1").await);
    assert_eq!(
        failed,
        format!(
            "id: 2\nevent: error\ndata: {{\"error\":{{\"code\":\"DAEMON_RESTARTED\",\"message\":\"Run interrupted because the daemon restarted.\",\"retryable\":true}}}}\n\n\
             id: 3\nevent: end\ndata: {{\"code\":1,\"signal\":null,\"status\":\"failed\",\"terminalAt\":{OLD},\"resumable\":false,\"endedWithUnfinishedWork\":false}}\n\n"
        )
    );
    let stopped = text(&get(&app, "/od/api/runs/run-stopped/events?after=1").await);
    assert_eq!(
        stopped,
        format!(
            "id: 2\nevent: end\ndata: {{\"code\":null,\"signal\":null,\"status\":\"canceled\",\"terminalAt\":{OLD},\"resumable\":false,\"endedWithUnfinishedWork\":false}}\n\n"
        )
    );
}

#[tokio::test]
async fn only_a_run_the_engine_reads_back_from_disk_is_served() {
    let data = tempfile::tempdir().expect("tempdir");
    let db = engine_db(data.path());
    engine_project(&db, "meranti-runs");
    engine_project(&db, "meranti-team");
    db.execute(
        "INSERT INTO workspace_projects (project_id, workspace_id) VALUES (?1, 'w')",
        params!["meranti-team"],
    )
    .expect("binding");
    let now = i64::try_from(
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("clock")
            .as_millis(),
    )
    .expect("millis");
    run(
        data.path(),
        &state("run-old", "meranti-runs", "failed", OLD),
        JOURNAL,
    );
    run(
        data.path(),
        &state("run-new", "meranti-runs", "succeeded", now - 60_000),
        JOURNAL,
    );
    run(
        data.path(),
        &state("run-live", "meranti-runs", "running", OLD),
        JOURNAL,
    );
    run(
        data.path(),
        &state("run-team", "meranti-team", "succeeded", OLD),
        JOURNAL,
    );
    let mut unchecked = state("run-unchecked", "meranti-runs", "succeeded", OLD);
    unchecked
        .as_object_mut()
        .expect("object")
        .remove("deliverableValid");
    run(data.path(), &unchecked, JOURNAL);
    // Cut off by a restart, and rewritten since without the mark: the engine that cut it off still
    // adds the closing frames from memory, which nothing on disk says.
    let mut cut = state("run-cut", "meranti-runs", "canceled", OLD);
    cut["errorCode"] = json!("DAEMON_RESTARTED");
    run(data.path(), &cut, JOURNAL);

    let app = server(data.path(), None);
    for (id, status, events) in [
        ("run-old", true, true),
        // Just ended: the engine still holds it in memory and may know more.
        ("run-new", false, false),
        ("run-live", false, false),
        ("run-cut", false, false),
        ("run-team", false, false),
        // The engine checks the deliverable when asked, and writes what it finds.
        ("run-unchecked", false, true),
        ("run-missing", false, false),
        ("..", false, false),
    ] {
        for (view, expected) in [("status", status), ("events", events)] {
            let question = format!("served-run?id={id}&view={view}");
            assert_eq!(served(&app, &question).await, expected, "{question}");
        }
    }
    // Asked directly, this server refuses rather than answer short.
    for path in [
        "/od/api/runs/run-live",
        "/od/api/runs/run-live/events",
        "/od/api/runs/run-new",
    ] {
        assert_eq!(
            get(&app, path).await.status,
            StatusCode::NOT_IMPLEMENTED,
            "{path}"
        );
    }
    let missing = get(&app, "/od/api/runs/run-missing").await;
    assert_eq!(missing.status, StatusCode::NOT_FOUND);
    assert_eq!(
        missing.json(),
        json!({"error": {"code": "NOT_FOUND", "message": "run not found"}})
    );

    // An engine started after the run ended has read it back from disk too.
    let restarted = server(data.path(), Some(now - 1_000));
    assert!(served(&restarted, "served-run?id=run-new&view=status").await);
    assert!(!served(&restarted, "served-run?id=run-live&view=events").await);
}

#[tokio::test]
async fn a_status_and_a_list_of_one_run_are_answered_and_longer_lists_are_the_engine_s() {
    let data = tempfile::tempdir().expect("tempdir");
    let db = engine_db(data.path());
    engine_project(&db, "meranti-runs");
    engine_project(&db, "meranti-two");
    run(
        data.path(),
        &state("run-a", "meranti-runs", "succeeded", OLD),
        JOURNAL,
    );
    run(
        data.path(),
        &state("run-b", "meranti-two", "succeeded", OLD),
        JOURNAL,
    );
    run(
        data.path(),
        &state("run-c", "meranti-two", "failed", OLD + 5),
        JOURNAL,
    );
    db.execute(
        "INSERT INTO messages (id, conversation_id, role, content, position, created_at)
         VALUES ('ask', 'meranti-runs-chat', 'assistant',
                 '<question-form id=\"berth\">{\"questions\":[{\"id\":\"q\",\"label\":\"Which berth?\",\"type\":\"text\"}]}</question-form>', 0, 1)",
        [],
    )
    .expect("message");
    let app = server(data.path(), None);

    let reply = get(&app, "/od/api/runs/run-a").await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.json());
    let status = reply.json();
    assert_eq!(status["status"], "succeeded");
    assert_eq!(status["childPid"], Value::Null);
    assert_eq!(status["executionDiagnostics"]["schemaVersion"], 1);
    assert!(
        status["eventsLogPath"]
            .as_str()
            .expect("path")
            .ends_with("od/runs/run-a/events.jsonl")
    );
    assert!(status.get("strategyTask").is_none());

    let one = "projectId=meranti-runs";
    assert!(served(&app, &format!("served-runs?{one}")).await);
    let list = get(&app, &format!("/od/api/runs?{one}")).await.json();
    assert_eq!(list["runs"], json!([status]));
    assert_eq!(list["awaitingInputProjectIds"], json!(["meranti-runs"]));
    assert_eq!(
        list["awaitingInputConversationIds"],
        json!(["meranti-runs-chat"])
    );
    let none = get(&app, &format!("/od/api/runs?{one}&status=active"))
        .await
        .json();
    assert_eq!(
        none,
        json!({"runs": [], "awaitingInputProjectIds": [], "awaitingInputConversationIds": []})
    );

    // Two runs: their order is the order the engine happened to load them in.
    assert!(!served(&app, "served-runs?projectId=meranti-two").await);
    assert_eq!(
        get(&app, "/od/api/runs?projectId=meranti-two").await.status,
        StatusCode::NOT_IMPLEMENTED
    );
    assert!(served(&app, "served-runs?projectId=meranti-two&status=failed").await);
    assert!(
        served(
            &app,
            "served-runs?projectId=meranti-two&conversationId=none"
        )
        .await
    );
    // Without a project the engine lists its memory.
    assert!(!served(&app, "served-runs?status=active").await);
    assert_eq!(
        get(&app, "/od/api/runs").await.status,
        StatusCode::NOT_IMPLEMENTED
    );
}

#[tokio::test]
async fn another_origin_and_a_workspace_are_not_answered() {
    let data = tempfile::tempdir().expect("tempdir");
    let db = engine_db(data.path());
    engine_project(&db, "meranti-runs");
    run(
        data.path(),
        &state("run-a", "meranti-runs", "succeeded", OLD),
        JOURNAL,
    );
    let app = server(data.path(), None);
    let path = "/od/api/runs/run-a/events";
    let foreign = call(
        &app,
        Method::GET,
        path,
        &[("origin", "https://example.invalid")],
        Vec::new(),
    )
    .await;
    assert_eq!(foreign.status, StatusCode::FORBIDDEN);
    let rebound = call(
        &app,
        Method::GET,
        path,
        &[("host", "example.invalid")],
        Vec::new(),
    )
    .await;
    assert_eq!(rebound.status, StatusCode::FORBIDDEN);
    let team = call(
        &app,
        Method::GET,
        path,
        &[
            ("x-od-workspace-id", "w"),
            ("x-od-workspace-member-id", "m"),
        ],
        Vec::new(),
    )
    .await;
    assert_eq!(team.status, StatusCode::NOT_IMPLEMENTED);
}
