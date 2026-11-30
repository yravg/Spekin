//! OD-B7: conversations read and written on the engine's own database, as in `npm run app`: what
//! a run writes there is answered at once, nothing is copied, and what only the engine can answer
//! whole is left to it. The answers themselves are held to the engine's by the parity gate
//! (`tools/parity/cases/conversations`). All made up (Meranti Yard).

use std::path::Path;

use axum::{
    Router,
    http::{Method, StatusCode, header},
};
use rusqlite::{Connection, params};
use serde_json::{Value, json};

#[path = "support/engine.rs"]
mod engine;
use engine::*;

/// The engine's tables: the projects as OD-B5's test has them, the conversations as the engine
/// defines them, and the two tables that make a conversation the engine's alone.
const PROJECTS: &str = "
CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, skill_id TEXT, design_system_id TEXT,
  pending_prompt TEXT, metadata_json TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  custom_instructions TEXT, last_user_query_at INTEGER, applied_plugin_snapshot_id TEXT);
CREATE TABLE workspace_projects (project_id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL);
CREATE TABLE tabs (project_id TEXT NOT NULL, name TEXT NOT NULL, position INTEGER NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(project_id, name));
CREATE TABLE tabs_state (project_id TEXT PRIMARY KEY, updated_at INTEGER NOT NULL, state_json TEXT);
CREATE TABLE strategy_task_executions (task_execution_id TEXT PRIMARY KEY, revision INTEGER NOT NULL DEFAULT 0,
  project_id TEXT NOT NULL, conversation_id TEXT NOT NULL, outcome TEXT NOT NULL,
  deliverable_valid INTEGER, blocked_visible_text TEXT, created_at INTEGER NOT NULL);
CREATE TABLE strategy_task_runs (task_execution_id TEXT NOT NULL, run_id TEXT NOT NULL UNIQUE,
  task_run_index INTEGER NOT NULL, display_timing_json TEXT, settlement_reason TEXT,
  settlement_facts_json TEXT);
CREATE TABLE comment_file_retirements (project_id TEXT NOT NULL, source_file_id TEXT NOT NULL);
";

fn engine_db(data: &Path) -> Connection {
    std::fs::create_dir_all(data.join("od")).expect("od folder");
    let db = Connection::open(data.join("od/app.sqlite")).expect("database");
    db.pragma_update(None, "journal_mode", "WAL").expect("wal");
    db.pragma_update(None, "foreign_keys", true).expect("keys");
    db.execute_batch(PROJECTS).expect("projects");
    db.execute_batch(include_str!("../src/conversations/schema.sql"))
        .expect("conversations");
    db
}

fn engine_project(db: &Connection, id: &str, metadata: Value) {
    db.execute(
        "INSERT INTO projects (id, name, metadata_json, created_at, updated_at)
         VALUES (?1, 'Gate log', ?2, 1000, 2000)",
        params![id, metadata.to_string()],
    )
    .expect("project row");
    db.execute(
        "INSERT INTO conversations (id, project_id, created_at, updated_at)
         VALUES (?1 || '-chat', ?1, 1000, 1000)",
        [id],
    )
    .expect("conversation row");
}

/// A turn as the engine pins it when a run starts: the prompt, and the answer still being written.
fn engine_turn(db: &Connection, conversation: &str, run: &str) {
    db.execute(
        "INSERT INTO messages (id, conversation_id, role, content, position, created_at)
         VALUES (?1 || '-ask', ?2, 'user', 'Add a berth column', 0, 1100)",
        [run, conversation],
    )
    .expect("prompt");
    db.execute(
        "INSERT INTO messages (id, conversation_id, role, content, run_id, run_status, events_json,
           started_at, position, created_at)
         VALUES (?1 || '-answer', ?2, 'assistant', '', ?1, 'running',
           '[{\"kind\":\"status\",\"label\":\"model\"}]', 1200, 1, 1200)",
        [run, conversation],
    )
    .expect("answer");
}

/// One flush of a run's stream, as `appendMessageAgentEvents` writes it.
fn flush(db: &Connection, message: &str, events: Value) {
    db.execute(
        "INSERT INTO message_event_batches (message_id, events_json, created_at) VALUES (?1, ?2, 1300)",
        params![message, events.to_string()],
    )
    .expect("batch");
}

const BASE: &str = "/od/api/projects/gate/conversations";

async fn read(app: &Router, path: &str) -> Value {
    let reply = get(app, path).await;
    assert_eq!(reply.status, StatusCode::OK, "{path}: {}", reply.json());
    assert_eq!(
        reply.header("x-spekin-engine".parse().expect("name")),
        "rust"
    );
    reply.json()
}

async fn served(app: &Router, query: &str) -> Value {
    read(app, &format!("/od/api/spekin/served?{query}")).await["served"].clone()
}

#[tokio::test]
async fn what_a_run_writes_in_the_engine_database_is_read_at_once() {
    let data = tempfile::tempdir().expect("temp");
    let db = engine_db(data.path());
    let app = app(data.path());
    // All made after this server started, as in the live app.
    engine_project(&db, "gate", json!({"kind": "prototype"}));
    engine_turn(&db, "gate-chat", "run1");
    let messages = format!("{BASE}/gate-chat/messages");

    let first = read(&app, &messages).await;
    assert_eq!(first["messages"][1]["content"], "");
    flush(
        &db,
        "run1-answer",
        json!([{"kind": "text", "text": "Adding"}]),
    );
    let second = read(&app, &messages).await;
    assert_eq!(second["messages"][1]["content"], "Adding");
    flush(
        &db,
        "run1-answer",
        json!([{"kind": "text", "text": " it.<od-done key=\"abcd1234\"/>"}]),
    );
    let third = read(&app, &messages).await;
    assert_eq!(third["messages"][1]["content"], "Adding it.");
    assert_eq!(
        third["messages"][1]["events"],
        json!([{"kind": "status", "label": "model"},
               {"kind": "text", "text": "Adding it.<od-done key=\"abcd1234\"/>"}])
    );
    let list = read(&app, BASE).await;
    assert_eq!(
        list["conversations"][0]["latestRun"],
        json!({"status": "running", "startedAt": 1200})
    );
    assert_eq!(list["conversations"][0]["messageCount"], 2);

    // The end of the run: the engine folds the batches into the row in one change.
    db.execute_batch(
        "BEGIN;
         UPDATE messages SET content = 'Added it.', events_json = '[]', run_status = 'succeeded',
           ended_at = 1500 WHERE id = 'run1-answer';
         DELETE FROM message_event_batches;
         COMMIT;",
    )
    .expect("the run ends");
    let ended = read(&app, &messages).await;
    assert_eq!(ended["messages"][1]["content"], "Added it.");
    assert_eq!(
        read(&app, BASE).await["conversations"][0]["latestRun"],
        json!({"status": "succeeded", "startedAt": 1200, "endedAt": 1500, "durationMs": 300})
    );
}

#[tokio::test]
async fn a_change_made_here_lands_in_the_engine_tables_and_no_other_database_is_made() {
    let data = tempfile::tempdir().expect("temp");
    let db = engine_db(data.path());
    engine_project(&db, "gate", json!({"kind": "prototype"}));
    let app = app(data.path());

    let made = post(&app, BASE, json!({"title": "Berth plan"})).await;
    assert_eq!(made.status, StatusCode::OK, "{}", made.json());
    let id = made.json()["conversation"]["id"]
        .as_str()
        .expect("id")
        .to_owned();
    let saved = send_json(
        &app,
        Method::PUT,
        &format!("{BASE}/{id}/messages/m1"),
        json!({"role": "user", "content": "Hello", "createdAt": 5}),
    )
    .await;
    assert_eq!(saved.status, StatusCode::OK, "{}", saved.json());

    let row: (String, i64, i64) = db
        .query_row(
            "SELECT m.content, m.created_at, m.position FROM messages m
             JOIN conversations c ON c.id = m.conversation_id WHERE c.id = ?1",
            [&id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .expect("the engine's row");
    assert_eq!(row, ("Hello".to_owned(), 5, 0));
    let touched: i64 = db
        .query_row(
            "SELECT updated_at FROM projects WHERE id = 'gate'",
            [],
            |row| row.get(0),
        )
        .expect("project");
    assert!(touched > 2000, "the project's time moved: {touched}");
    assert!(!data.path().join("engine/conversations.sqlite").exists());
}

#[tokio::test]
async fn without_the_engine_the_database_is_never_made_and_a_removed_project_takes_its_talk() {
    let data = tempfile::tempdir().expect("temp");
    let app = app(data.path());
    project(&app, "gate").await;
    let listed = read(&app, BASE).await;
    assert_eq!(listed["conversations"].as_array().map(Vec::len), Some(1));
    assert!(!data.path().join("od/app.sqlite").exists());

    let gone = call(
        &app,
        Method::DELETE,
        "/od/api/projects/gate",
        &[],
        Vec::new(),
    )
    .await;
    assert_eq!(gone.status, StatusCode::OK, "{}", gone.json());
    assert_eq!(get(&app, BASE).await.status, StatusCode::NOT_FOUND);
    project(&app, "gate").await;
    let again = read(&app, BASE).await;
    assert_eq!(again["conversations"].as_array().map(Vec::len), Some(1));
}

#[tokio::test]
async fn what_only_the_engine_answers_whole_is_left_to_it() {
    let data = tempfile::tempdir().expect("temp");
    let db = engine_db(data.path());
    let app = app(data.path());
    engine_project(&db, "gate", json!({"kind": "prototype"}));
    engine_turn(&db, "gate-chat", "run1");
    // An empty brand extraction: the engine writes its transcript when it is first read.
    engine_project(
        &db,
        "brand",
        json!({"kind": "brand", "importedFrom": "brand-extraction"}),
    );
    // Comment files a cloud workspace shares.
    engine_project(
        &db,
        "shared",
        json!({"kind": "prototype", "_commentFiles": {"schemaVersion": 1}}),
    );
    engine_project(&db, "team", json!({"kind": "prototype"}));
    db.execute(
        "INSERT INTO workspace_projects (project_id, workspace_id) VALUES ('team', 'w')",
        [],
    )
    .expect("binding");

    assert_eq!(
        served(&app, "project=gate&conversation=gate-chat").await,
        true
    );
    // An unknown conversation: both servers answer the same 404.
    assert_eq!(served(&app, "project=gate&conversation=nope").await, true);
    for (project, kind) in [
        ("brand", "messages"),
        ("shared", "comments"),
        ("team", "messages"),
    ] {
        let query = format!("project={project}&conversation={project}-chat");
        assert_eq!(served(&app, &query).await, false, "{project}");
        let reply = get(
            &app,
            &format!("/od/api/projects/{project}/conversations/{project}-chat/{kind}"),
        )
        .await;
        assert_eq!(
            reply.status,
            StatusCode::NOT_IMPLEMENTED,
            "{project}: {}",
            reply.json()
        );
    }
    // Their conversation lists are the same from both, and the project itself is still served.
    read(&app, "/od/api/projects/brand/conversations").await;
    assert_eq!(served(&app, "project=brand").await, true);
    // Once the brand project has a transcript, it is read here.
    engine_turn(&db, "brand-chat", "run3");
    assert_eq!(
        served(&app, "project=brand&conversation=brand-chat").await,
        true
    );
}

/// One run of a staged strategy task, as the engine maps it, with the answer it wrote.
fn task_run(db: &Connection, task: &str, index: i64, run: &str, timing: Value, facts: Value) {
    let text = |value: Value| (!value.is_null()).then(|| value.to_string());
    db.execute(
        "INSERT INTO strategy_task_runs (task_execution_id, run_id, task_run_index,
           display_timing_json, settlement_facts_json) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![task, run, index, text(timing), text(facts)],
    )
    .expect("task run");
}

fn task(db: &Connection, id: &str, conversation: &str, outcome: &str, delivered: i64, why: &str) {
    db.execute(
        "INSERT INTO strategy_task_executions (task_execution_id, revision, project_id,
           conversation_id, outcome, deliverable_valid, blocked_visible_text, created_at)
         VALUES (?1, 3, 'gate', ?2, ?3, ?4, ?5, 1000)",
        params![id, conversation, outcome, delivered, why],
    )
    .expect("task");
}

fn answer(db: &Connection, position: i64, run: &str, events: Value) {
    db.execute(
        "INSERT INTO messages (id, conversation_id, role, content, run_id, run_status, events_json,
           position, created_at)
         VALUES (?1 || '-answer', 'gate-chat', 'assistant', '', ?1, 'succeeded', ?2, ?3, 1200)",
        params![run, events.to_string(), position],
    )
    .expect("answer");
}

#[tokio::test]
async fn a_staged_task_s_turns_carry_their_place_and_state() {
    let data = tempfile::tempdir().expect("temp");
    let db = engine_db(data.path());
    let app = app(data.path());
    engine_project(&db, "gate", json!({"kind": "prototype"}));
    let ran = |start: i64, end: i64| json!({"status": "succeeded", "spans": [{"start": start, "end": end, "attempt": 0}], "settledAt": end});

    // Two runs, one logical turn: plan, then the files.
    task(&db, "built", "gate-chat", "completed", 1, "");
    task_run(&db, "built", 0, "plan", ran(1000, 1400), json!(null));
    task_run(&db, "built", 1, "make", ran(2000, 2500), json!(null));
    // Blocked, with words for the person.
    task(
        &db,
        "stuck",
        "gate-chat",
        "blocked",
        0,
        "The berth list is missing.",
    );
    task_run(&db, "stuck", 0, "wait", ran(3000, 3100), json!(null));
    // Work left over: done only if the reply closed with this run's marker, outside code.
    for (id, run, text) in [
        ("left", "open", "`<od-done key=\"k1\"/>` Still to do."),
        ("shut", "closed", "<od-done key=\"k1\"/> All done."),
    ] {
        task(&db, id, "gate-chat", "completed", 0, "");
        let timing = json!({"status": "succeeded", "spans": []});
        task_run(&db, id, 0, run, timing, json!({"todoUnfinished": true}));
        answer(
            &db,
            if run == "open" { 3 } else { 4 },
            run,
            json!([{"kind": "done_key", "key": "k1"}, {"kind": "text", "text": text}]),
        );
    }
    // Still running.
    task(&db, "live", "gate-chat", "running", 0, "");
    task_run(
        &db,
        "live",
        0,
        "now",
        json!({"status": "running", "spans": [{"start": 4000, "attempt": 0}]}),
        json!(null),
    );
    // A mapping whose task row is gone, and one that belongs to another conversation.
    task_run(&db, "gone", 2, "old", json!(null), json!(null));
    task(&db, "other", "elsewhere-chat", "completed", 1, "");
    task_run(&db, "other", 0, "stray", ran(1, 2), json!(null));
    for (position, run) in [
        (0, "plan"),
        (1, "make"),
        (2, "wait"),
        (5, "now"),
        (6, "old"),
        (7, "stray"),
    ] {
        answer(&db, position, run, json!([]));
    }

    assert_eq!(
        served(&app, "project=gate&conversation=gate-chat").await,
        true
    );
    let reply = read(&app, &format!("{BASE}/gate-chat/messages")).await;
    let turn = |run: &str| {
        reply["messages"]
            .as_array()
            .expect("messages")
            .iter()
            .find(|m| m["runId"] == run)
            .expect("turn")
            .clone()
    };
    let make = turn("make");
    assert_eq!(make["strategyTaskExecutionId"], "built");
    assert_eq!(make["strategyTaskRunIndex"], 1);
    assert_eq!(make["strategyTaskDelivered"], true);
    assert_eq!(make["strategyTaskBlocked"], false);
    assert_eq!(make["strategyTaskBlockedText"], json!(null));
    let mut display = make["taskDisplay"].clone();
    assert!(display["observedAt"].as_i64().expect("now") > 1_700_000_000_000);
    display
        .as_object_mut()
        .expect("display")
        .remove("observedAt");
    assert_eq!(
        display,
        json!({"id": "built", "currentRunId": "make", "runIds": ["plan", "make"], "revision": 4,
               "state": "completed", "elapsedMs": 1500, "ticking": false})
    );
    assert_eq!(turn("plan")["taskDisplay"]["currentRunId"], "make");
    let wait = turn("wait");
    assert_eq!(wait["strategyTaskBlocked"], true);
    assert_eq!(
        wait["strategyTaskBlockedText"],
        "The berth list is missing."
    );
    assert_eq!(turn("open")["taskDisplay"]["state"], "incomplete");
    assert_eq!(turn("open")["taskDisplay"]["elapsedMs"], json!(null));
    assert_eq!(turn("closed")["taskDisplay"]["state"], "completed");
    let now = turn("now")["taskDisplay"].clone();
    assert_eq!(now["state"], "running");
    assert_eq!(now["ticking"], true);
    assert_eq!(
        now["elapsedMs"],
        json!(now["observedAt"].as_i64().expect("now") - 4000)
    );
    let old = turn("old");
    assert_eq!(old["strategyTaskRunIndex"], 2);
    assert_eq!(old["strategyTaskDelivered"], false);
    assert!(old.get("taskDisplay").is_none());
    assert!(turn("stray").get("strategyTaskExecutionId").is_none());
}

#[tokio::test]
async fn the_routes_keep_the_engine_guard_and_its_size_limit() {
    let data = tempfile::tempdir().expect("temp");
    let app = app(data.path());
    project(&app, "gate").await;
    for headers in [
        [("origin", "https://example.invalid")],
        [("host", "yard.example.invalid")],
    ] {
        let reply = call(&app, Method::GET, BASE, &headers, Vec::new()).await;
        assert_eq!(reply.status, StatusCode::FORBIDDEN, "{headers:?}");
    }
    let chat = read(&app, BASE).await["conversations"][0]["id"]
        .as_str()
        .expect("id")
        .to_owned();
    let path = format!("{BASE}/{chat}/messages/big");
    // A turn's events can be far over this server's 1 MB limit; the engine takes 4 MB.
    let two = json!({"role": "user", "content": "x".repeat(2 * 1024 * 1024)});
    let reply = send_json(&app, Method::PUT, &path, two).await;
    assert_eq!(reply.status, StatusCode::OK);
    assert_eq!(
        reply.header(header::CONTENT_TYPE),
        "application/json; charset=utf-8"
    );
    let five = json!({"role": "user", "content": "x".repeat(5 * 1024 * 1024)});
    let reply = send_json(&app, Method::PUT, &path, five).await;
    assert_eq!(reply.status, StatusCode::PAYLOAD_TOO_LARGE);
    // What the database refuses is a 500 in words, never a crash.
    let bad = send_json(
        &app,
        Method::PUT,
        &format!("{BASE}/{chat}/messages/bad"),
        json!({"content": "x"}),
    )
    .await;
    assert_eq!(
        bad.status,
        StatusCode::INTERNAL_SERVER_ERROR,
        "{}",
        bad.json()
    );
}
