//! OD-B5: the first switch to Rust. This server reads and writes the engine's own project
//! records (`SPEKIN_DATA/od/app.sqlite`) instead of keeping a copy, so a project either server
//! made is seen by both. These tests build that database with the engine's table definitions
//! (OpenDesign's `db.ts`, the columns this server touches) and pin what the recorded parity
//! cases cannot show: the shared records, what is left to the engine, the guards the switch
//! needs, and reads while another process writes. The live proof `tools/e2e/live/od-b5.mjs`
//! checks the same against the real daemon.

use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

use axum::{
    Router,
    http::{Method, StatusCode, header},
};
use rusqlite::{Connection, params};
use serde_json::{Value, json};

#[path = "support/engine.rs"]
mod engine;
use engine::*;

const SCHEMA: &str = "
CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, skill_id TEXT, design_system_id TEXT,
  pending_prompt TEXT, metadata_json TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  custom_instructions TEXT, last_user_query_at INTEGER, applied_plugin_snapshot_id TEXT);
CREATE TABLE workspace_projects (project_id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL);
CREATE TABLE conversations (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, title TEXT,
  session_mode TEXT NOT NULL DEFAULT 'design', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE);
CREATE TABLE tabs (project_id TEXT NOT NULL, name TEXT NOT NULL, position INTEGER NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(project_id, name),
  FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE);
CREATE TABLE tabs_state (project_id TEXT PRIMARY KEY, updated_at INTEGER NOT NULL, state_json TEXT,
  FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE);
";

/// The engine's database as it leaves it on disk: write-ahead logging, foreign keys.
fn engine_db(data: &Path) -> Connection {
    std::fs::create_dir_all(data.join("od")).expect("od folder");
    let db = Connection::open(data.join("od/app.sqlite")).expect("database");
    db.pragma_update(None, "journal_mode", "WAL").expect("wal");
    db.pragma_update(None, "foreign_keys", true).expect("keys");
    db.execute_batch(SCHEMA).expect("schema");
    db
}

/// A project the engine made: its row, and a page in its folder.
fn engine_project(db: &Connection, data: &Path, id: &str, metadata: Value) {
    db.execute(
        "INSERT INTO projects (id, name, pending_prompt, metadata_json, created_at, updated_at)
         VALUES (?1, 'Gate log', 'A gate log', ?2, 1000, 2000)",
        params![id, metadata.to_string()],
    )
    .expect("project row");
    let folder = data.join("od/projects").join(id);
    std::fs::create_dir_all(&folder).expect("folder");
    std::fs::write(folder.join("index.html"), PAGE).expect("page");
}

fn count(db: &Connection, table: &str, id: &str) -> i64 {
    let column = if table == "projects" {
        "id"
    } else {
        "project_id"
    };
    db.query_row(
        &format!("SELECT COUNT(*) FROM {table} WHERE {column} = ?1"),
        [id],
        |row| row.get(0),
    )
    .expect("count")
}

fn records_kept_by_rust(data: &Path) -> usize {
    std::fs::read_dir(data.join("engine/projects")).map_or(0, |d| d.count())
}

async fn served(app: &Router, query: &str) -> Value {
    let reply = get(app, &format!("/od/api/spekin/served?{query}")).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.json());
    reply.json()["served"].clone()
}

#[tokio::test]
async fn a_project_the_engine_made_is_read_with_its_files_and_nothing_is_copied() {
    let data = tempfile::tempdir().expect("temp");
    let db = engine_db(data.path());
    let app = app(data.path());
    // Made after this server started, as a run in the live app makes it.
    engine_project(&db, data.path(), "gate", json!({"kind": "prototype"}));

    let read = get(&app, "/od/api/projects/gate").await;
    assert_eq!(read.status, StatusCode::OK, "{}", read.json());
    assert_eq!(
        read.json()["project"],
        json!({"id": "gate", "name": "Gate log", "skillId": null, "designSystemId": null,
               "pendingPrompt": "A gate log", "metadata": {"kind": "prototype"},
               "createdAt": 1000, "updatedAt": 2000, "lastUserQueryAt": null, "workspaceId": null})
    );
    assert!(
        read.json()["resolvedDir"]
            .as_str()
            .expect("dir")
            .ends_with("od/projects/gate")
    );
    let files = get(&app, "/od/api/projects/gate/files").await;
    assert_eq!(
        files.json()["files"][0]["name"],
        "index.html",
        "{}",
        files.json()
    );
    let raw = get(&app, "/od/api/projects/gate/raw/index.html").await;
    assert_eq!(raw.bytes, PAGE.as_bytes());
    assert_eq!(records_kept_by_rust(data.path()), 0);

    let unknown = get(&app, "/od/api/projects/nope").await;
    assert_eq!(unknown.status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn what_this_server_changes_is_in_the_engine_database() {
    let data = tempfile::tempdir().expect("temp");
    let db = engine_db(data.path());
    let app = app(data.path());
    project(&app, "made-here").await;
    assert_eq!(count(&db, "projects", "made-here"), 1);
    assert_eq!(count(&db, "conversations", "made-here"), 1);
    assert_eq!(records_kept_by_rust(data.path()), 0);
    let again = post(
        &app,
        "/od/api/projects",
        json!({"id": "made-here", "name": "Twice"}),
    )
    .await;
    assert_eq!(again.status, StatusCode::BAD_REQUEST);
    assert_eq!(
        again.json()["error"]["message"],
        "SqliteError: UNIQUE constraint failed: projects.id"
    );

    let patched = send_json(
        &app,
        Method::PATCH,
        "/od/api/projects/made-here",
        json!({"name": "Renamed"}),
    )
    .await;
    assert_eq!(patched.status, StatusCode::OK, "{}", patched.json());
    let name: String = db
        .query_row(
            "SELECT name FROM projects WHERE id = 'made-here'",
            [],
            |r| r.get(0),
        )
        .expect("row");
    assert_eq!(name, "Renamed");

    let tabs = "/od/api/projects/made-here/tabs";
    let saved = send_json(
        &app,
        Method::PUT,
        tabs,
        json!({"tabs": ["a.html", "b.html"], "active": "b.html"}),
    )
    .await;
    assert_eq!(saved.status, StatusCode::OK, "{}", saved.json());
    assert_eq!(count(&db, "tabs", "made-here"), 2);
    // The engine keeps the state without the time, which has its own column.
    let state: String = db
        .query_row(
            "SELECT state_json FROM tabs_state WHERE project_id = 'made-here'",
            [],
            |r| r.get(0),
        )
        .expect("state");
    assert_eq!(
        serde_json::from_str::<Value>(&state).expect("json"),
        json!({"tabs": ["a.html", "b.html"], "active": "b.html"})
    );
    assert_eq!(get(&app, tabs).await.json(), saved.json());

    let removed = call(
        &app,
        Method::DELETE,
        "/od/api/projects/made-here",
        &[],
        Vec::new(),
    )
    .await;
    assert_eq!(removed.status, StatusCode::OK, "{}", removed.json());
    for table in ["projects", "conversations", "tabs", "tabs_state"] {
        assert_eq!(count(&db, table, "made-here"), 0, "{table}");
    }
}

/// A plugin snapshot is a record of the engine's plugin system, which this server does not write.
#[tokio::test]
async fn no_plugin_snapshot_is_claimed_that_the_engine_database_does_not_hold() {
    let data = tempfile::tempdir().expect("temp");
    let _db = engine_db(data.path());
    let app = app(data.path());
    let made = post(
        &app,
        "/od/api/projects",
        json!({"id": "deck", "name": "Deck", "metadata": {"kind": "deck"}}),
    )
    .await;
    assert_eq!(made.status, StatusCode::OK, "{}", made.json());
    let made = made.json();
    assert_eq!(made.get("appliedPluginSnapshotId"), None, "{made}");
    assert_eq!(made["project"].get("appliedPluginSnapshotId"), None);
    assert_eq!(made["project"]["metadata"], json!({"kind": "deck"}));
    let read = get(&app, "/od/api/projects/deck").await;
    assert_eq!(read.json()["project"]["metadata"], json!({"kind": "deck"}));
}

#[tokio::test]
async fn tabs_the_engine_saved_are_read() {
    let data = tempfile::tempdir().expect("temp");
    let db = engine_db(data.path());
    engine_project(&db, data.path(), "gate", json!({"kind": "prototype"}));
    let app = app(data.path());
    let tabs = "/od/api/projects/gate/tabs";
    assert_eq!(
        get(&app, tabs).await.json(),
        json!({"tabs": [], "active": null, "hasSavedState": false})
    );
    // An engine before saved state: the rows alone.
    db.execute_batch(
        "INSERT INTO tabs VALUES ('gate', 'b.html', 1, 1); INSERT INTO tabs VALUES ('gate', 'a.html', 0, 0);",
    )
    .expect("rows");
    assert_eq!(
        get(&app, tabs).await.json(),
        json!({"tabs": ["a.html", "b.html"], "active": "b.html", "hasSavedState": true})
    );
    db.execute(
        "INSERT INTO tabs_state VALUES ('gate', 3000, ?1)",
        [json!({"tabs": ["c.html"], "active": null}).to_string()],
    )
    .expect("state");
    assert_eq!(
        get(&app, tabs).await.json(),
        json!({"tabs": ["c.html"], "active": null, "hasSavedState": true, "updatedAt": 3000})
    );
}

#[tokio::test]
async fn workspace_projects_and_imported_folders_are_left_to_the_engine() {
    let data = tempfile::tempdir().expect("temp");
    let db = engine_db(data.path());
    let outside = tempfile::tempdir().expect("temp");
    engine_project(&db, data.path(), "plain", json!({"kind": "prototype"}));
    engine_project(&db, data.path(), "team", json!({"kind": "prototype"}));
    engine_project(
        &db,
        data.path(),
        "imported",
        json!({"kind": "prototype", "baseDir": outside.path()}),
    );
    engine_project(
        &db,
        data.path(),
        "elsewhere",
        json!({"kind": "prototype", "projectLocationId": "disk-2"}),
    );
    db.execute("INSERT INTO workspace_projects VALUES ('team', 'w-1')", [])
        .expect("bound");
    let app = app(data.path());
    for id in ["team", "imported", "elsewhere"] {
        for route in ["", "/files", "/raw/index.html", "/tabs", "/preview-url"] {
            let reply = get(&app, &format!("/od/api/projects/{id}{route}")).await;
            assert_eq!(
                reply.status,
                StatusCode::NOT_IMPLEMENTED,
                "{id}{route}: {}",
                reply.json()
            );
        }
        assert_eq!(served(&app, &format!("project={id}")).await, false, "{id}");
    }
    assert_eq!(served(&app, "project=plain").await, true);
    // Unknown here is unknown to the engine too: the same 404 from either.
    assert_eq!(served(&app, "project=nope").await, true);
    let list = get(&app, "/od/api/projects").await.json();
    let ids: Vec<&str> = list["projects"]
        .as_array()
        .expect("projects")
        .iter()
        .filter_map(|p| p["id"].as_str())
        .collect();
    assert!(
        !ids.contains(&"team"),
        "a workspace's project is not listed without it: {ids:?}"
    );
    assert!(ids.contains(&"plain"));
}

#[tokio::test]
async fn it_serves_only_what_it_can_read_from_the_engine_and_only_its_own_preview_scopes() {
    let data = tempfile::tempdir().expect("temp");
    // No engine database: this server's own records are not the engine's.
    let alone = app(data.path());
    project(&alone, "gate").await;
    assert_eq!(served(&alone, "project=gate").await, false);

    let shared = tempfile::tempdir().expect("temp");
    let db = engine_db(shared.path());
    engine_project(&db, shared.path(), "gate", json!({"kind": "prototype"}));
    let app = app(shared.path());
    assert_eq!(
        served(&app, "project=gate&scope=made-by-the-engine").await,
        false
    );
    let url = get(&app, "/od/api/projects/gate/preview-url?file=index.html")
        .await
        .json()["url"]
        .as_str()
        .expect("url")
        .to_owned();
    let scope = url.split('/').nth(5).expect("scope").to_owned();
    assert_eq!(
        served(&app, &format!("project=gate&scope={scope}")).await,
        true
    );
    assert_eq!(
        served(&app, &format!("project=other&scope={scope}")).await,
        false
    );
}

#[tokio::test]
async fn every_engine_answer_says_this_server_gave_it() {
    let data = tempfile::tempdir().expect("temp");
    let app = app(data.path());
    for path in [
        "/od/api/health",
        "/od/api/agents",
        "/od/api/projects",
        "/od/api/projects/nope",
    ] {
        let reply = get(&app, path).await;
        assert_eq!(
            reply
                .headers
                .get("x-spekin-engine")
                .and_then(|v| v.to_str().ok()),
            Some("rust"),
            "{path}"
        );
    }
    let refused = call(
        &app,
        Method::GET,
        "/od/api/projects",
        &[("host", "evil.example")],
        Vec::new(),
    )
    .await;
    assert_eq!(refused.status, StatusCode::FORBIDDEN);
    assert!(refused.headers.contains_key("x-spekin-engine"));
    let rebound = call(
        &app,
        Method::GET,
        "/od/api/health",
        &[("host", "evil.example")],
        Vec::new(),
    )
    .await;
    assert_eq!(rebound.status, StatusCode::FORBIDDEN);
    // Spekin's own routes are not the engine's.
    assert!(
        !get(&app, "/api/health")
            .await
            .headers
            .contains_key("x-spekin-engine")
    );
}

/// The engine's rule (`isAllowedBrowserOrigin`): the web app's port or this server's, on this
/// computer. Another local port is another site: now that this server reads the engine's
/// projects, such a page must not reach their files.
#[tokio::test]
async fn a_page_on_another_local_port_cannot_reach_the_engine_routes() {
    let data = tempfile::tempdir().expect("temp");
    let db = engine_db(data.path());
    engine_project(&db, data.path(), "gate", json!({"kind": "prototype"}));
    let app = app(data.path());
    let upload = "/od/api/projects/gate/upload";
    for origin in [
        "http://localhost:3000",
        "http://127.0.0.1:4000",
        "http://localhost",
    ] {
        let headers = [
            ("origin", origin),
            ("content-type", "multipart/form-data; boundary=spk"),
        ];
        let reply = call(
            &app,
            Method::POST,
            upload,
            &headers,
            b"--spk--\r\n".to_vec(),
        )
        .await;
        assert_eq!(reply.status, StatusCode::FORBIDDEN, "{origin}");
    }
    let read = |origin: &'static str| {
        let app = app.clone();
        async move {
            call(
                &app,
                Method::GET,
                "/od/api/projects/gate/raw/index.html",
                &[("origin", origin)],
                Vec::new(),
            )
            .await
            .status
        }
    };
    assert_eq!(read("http://localhost:3000").await, StatusCode::FORBIDDEN);
    // The web app (SPEKIN_WEB_ORIGIN, under either local name) and this server's own port.
    for origin in [
        "http://127.0.0.1:5173",
        "http://localhost:5173",
        "http://localhost:8787",
    ] {
        assert_eq!(read(origin).await, StatusCode::OK, "{origin}");
    }
    // A portless local page may read, as the engine lets it.
    assert_eq!(read("http://localhost").await, StatusCode::OK);
}

/// The engine keeps its powered previews (`od-<hash>.localhost`) away from every other route.
#[tokio::test]
async fn a_powered_preview_cannot_read_project_files_here() {
    let data = tempfile::tempdir().expect("temp");
    let db = engine_db(data.path());
    engine_project(&db, data.path(), "gate", json!({"kind": "prototype"}));
    let app = app(data.path());
    let referer = "http://od-0123456789abcdef0123456789abcdef.localhost:8790/api/projects/gate/powered/index.html";
    let reply = call(
        &app,
        Method::GET,
        "/od/api/projects/gate/raw/index.html",
        &[("referer", referer)],
        Vec::new(),
    )
    .await;
    assert_eq!(reply.status, StatusCode::FORBIDDEN);
    let own = [("referer", "http://127.0.0.1:5173/p/gate")];
    let reply = call(
        &app,
        Method::GET,
        "/od/api/projects/gate/raw/index.html",
        &own,
        Vec::new(),
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK);
}

/// Replace a file the way a careful writer does: a temporary file, then a rename. The
/// temporary file is outside the project here; one left inside would be listed while it lasts,
/// by this server as by the engine.
fn replace(path: &Path, bytes: &[u8]) {
    let temp = path
        .ancestors()
        .nth(3)
        .expect("data folder")
        .join("page.writing");
    std::fs::write(&temp, bytes).expect("temp");
    std::fs::rename(&temp, path).expect("rename");
}

/// Another process keeps replacing a page by rename, and changing the record in the database,
/// while this server lists, reads and versions: every answer is one whole page or the other.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn reads_and_versions_during_renamed_writes_are_never_torn() {
    let data = tempfile::tempdir().expect("temp");
    let db = engine_db(data.path());
    engine_project(&db, data.path(), "gate", json!({"kind": "prototype"}));
    let page = |letter: &str| {
        format!(
            "<!doctype html><title>{letter}</title><p>{}</p>",
            letter.repeat(700_000)
        )
    };
    let (a, b) = (page("a"), page("b"));
    let file = data.path().join("od/projects/gate/index.html");
    replace(&file, a.as_bytes());
    let app = app(data.path());
    let stop = std::sync::Arc::new(AtomicBool::new(false));
    let writer = {
        let (stop, file, a, b) = (stop.clone(), file.clone(), a.clone(), b.clone());
        std::thread::spawn(move || {
            let mut turns = 0_u32;
            while !stop.load(Ordering::Relaxed) {
                turns += 1;
                replace(
                    &file,
                    if turns.is_multiple_of(2) {
                        a.as_bytes()
                    } else {
                        b.as_bytes()
                    },
                );
                db.execute(
                    "UPDATE projects SET updated_at = updated_at + 1 WHERE id = 'gate'",
                    [],
                )
                .expect("engine write");
            }
            turns
        })
    };
    let whole = |text: &[u8]| text == a.as_bytes() || text == b.as_bytes();
    let base = "/od/api/projects/gate";
    for round in 0..60 {
        let raw = get(&app, &format!("{base}/raw/index.html")).await;
        assert!(
            whole(&raw.bytes),
            "round {round}: {} bytes",
            raw.bytes.len()
        );
        let list = get(&app, &format!("{base}/files")).await.json();
        assert_eq!(list["files"].as_array().expect("files").len(), 1, "{list}");
        assert_eq!(list["files"][0]["size"], a.len(), "{list}");
        let made = post(
            &app,
            &format!("{base}/files/index.html/versions"),
            json!({}),
        )
        .await;
        assert_eq!(
            made.status,
            StatusCode::OK,
            "round {round}: {}",
            made.json()
        );
        let id = made.json()["version"]["id"]
            .as_str()
            .expect("id")
            .to_owned();
        let kept = get(&app, &format!("{base}/files/index.html/versions/{id}"))
            .await
            .json();
        let content = kept["content"].as_str().expect("content");
        assert!(
            whole(content.as_bytes()),
            "round {round}: {} bytes kept",
            content.len()
        );
        assert_eq!(kept["version"]["size"], content.len(), "round {round}");
    }
    stop.store(true, Ordering::Relaxed);
    let turns = writer.join().expect("writer");
    assert!(turns > 20, "the writer ran while we read: {turns} turns");
    let versions = get(
        &app,
        &format!("{base}/files/index.html/versions?bootstrap=0"),
    )
    .await;
    assert_eq!(versions.status, StatusCode::OK);
    assert_eq!(
        versions.header(header::CONTENT_TYPE),
        "application/json; charset=utf-8"
    );
}
