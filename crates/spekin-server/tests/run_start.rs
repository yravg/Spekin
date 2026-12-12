//! OD-B9: a run started by this server, behind SPEKIN_ENGINE_RUNS=rust. It spawns a stand-in for
//! the claude CLI (a shell script that prints claude's stream-json), and writes the run folder, the
//! two messages and their events in the engine's database as the engine does. The byte-for-byte
//! comparison with the daemon is tools/parity/run-start-golden.mjs; this test holds the shape, the
//! eligibility rules and the refusals. All made up (Meranti Yard).

use std::path::{Path, PathBuf};
use std::time::Duration;

use axum::{
    Router,
    http::{Method, StatusCode},
};
use rusqlite::Connection;
use serde_json::{Value, json};
use spekin_server::{AppState, router};
use spekin_store_fs::FsStore;

#[path = "support/engine.rs"]
mod engine;
use engine::*;

const TABLES: &str = "
CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, skill_id TEXT, design_system_id TEXT,
  pending_prompt TEXT, metadata_json TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  custom_instructions TEXT, last_user_query_at INTEGER, applied_plugin_snapshot_id TEXT);
CREATE TABLE workspace_projects (project_id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL);
CREATE TABLE tabs (project_id TEXT NOT NULL, name TEXT NOT NULL, position INTEGER NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(project_id, name));
CREATE TABLE tabs_state (project_id TEXT PRIMARY KEY, updated_at INTEGER NOT NULL, state_json TEXT);
CREATE TABLE comment_file_retirements (project_id TEXT NOT NULL, source_file_id TEXT NOT NULL);
CREATE TABLE project_user_submissions (id TEXT PRIMARY KEY, project_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL, accepted_at INTEGER NOT NULL);
CREATE TABLE agent_sessions (conversation_id TEXT NOT NULL, agent_id TEXT NOT NULL);
";

/// claude's stream-json for one short answer, as the engine's mock renderer prints it.
const STREAM: &[&str] = &[
    r#"{"type":"system","subtype":"init","model":"mock-claude","session_id":"s-1"}"#,
    r#"{"type":"stream_event","event":{"type":"message_start","message":{"id":"msg_1","role":"assistant","content":[]}},"session_id":"s-1"}"#,
    r#"{"type":"stream_event","event":{"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}},"session_id":"s-1"}"#,
    r#"{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Berth plan "}},"session_id":"s-1"}"#,
    r#"{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"is ready."}},"session_id":"s-1"}"#,
    r#"{"type":"stream_event","event":{"type":"content_block_stop","index":0},"session_id":"s-1"}"#,
    r#"{"type":"stream_event","event":{"type":"message_delta","delta":{"stop_reason":"end_turn"}},"session_id":"s-1"}"#,
    r#"{"type":"assistant","message":{"id":"msg_1","role":"assistant","content":[{"type":"text","text":"Berth plan is ready."}]},"session_id":"s-1"}"#,
    r#"{"type":"result","subtype":"success","usage":{"input_tokens":12,"output_tokens":40,"cache_creation_input_tokens":0,"cache_read_input_tokens":3},"total_cost_usd":0,"duration_ms":1000,"stop_reason":"end_turn"}"#,
];

/// A stand-in claude CLI: it answers --help as claude does, keeps its arguments and the first
/// stdin line, prints the stream above, or fails when the prompt asks for it.
fn fake_claude(dir: &Path) -> PathBuf {
    use std::os::unix::fs::PermissionsExt;
    let stream = dir.join("stream.jsonl");
    std::fs::write(&stream, STREAM.join("\n") + "\n").expect("stream");
    let bin = dir.join("claude");
    let script = format!(
        "#!/bin/sh\ncase \"$*\" in *--help*) echo '  --include-partial-messages'; exit 0;; esac\n\
         printf '%s\\n' \"$*\" > \"{dir}/argv\"\nIFS= read -r line\nprintf '%s\\n' \"$line\" > \"{dir}/stdin\"\n\
         case \"$line\" in *fail-please*) echo 'upstream failed' >&2; exit 1;; esac\ncat \"{stream}\"\n",
        dir = dir.display(),
        stream = stream.display()
    );
    std::fs::write(&bin, script).expect("fake claude");
    std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o755)).expect("mode");
    bin
}

fn engine_db(data: &Path) -> Connection {
    std::fs::create_dir_all(data.join("od")).expect("od folder");
    let db = Connection::open(data.join("od/app.sqlite")).expect("database");
    db.execute_batch(TABLES).expect("tables");
    db.execute_batch(include_str!("../src/conversations/schema.sql"))
        .expect("conversations");
    db
}

fn plain_project(data: &Path, db: &Connection, id: &str, metadata: Option<&str>) {
    db.execute(
        "INSERT INTO projects (id, name, metadata_json, created_at, updated_at) VALUES (?1, 'Gate log', ?2, 1000, 2000)",
        rusqlite::params![id, metadata],
    )
    .expect("project row");
    db.execute(
        "INSERT INTO conversations (id, project_id, created_at, updated_at) VALUES (?1 || '-chat', ?1, 1000, 1000)",
        [id],
    )
    .expect("conversation row");
    std::fs::create_dir_all(data.join("od/projects").join(id)).expect("project folder");
}

/// OD-B10: a plain first turn as OpenDesign's daemon sent it to the mock claude (recorded by
/// `node tools/parity/run-start-golden.mjs --dump DIR`, scenario "answer").
fn recorded() -> Value {
    serde_json::from_str(include_str!("fixtures/od-b10-daemon-turn.json")).expect("recorded turn")
}

fn state(data: &Path, rust: bool, bin: &Path) -> AppState {
    let state = AppState::from_fixture_json(FIXTURE)
        .expect("fixture")
        .with_projects(FsStore::open(data).expect("data folder"))
        .with_agent_bin(bin.to_path_buf());
    if rust {
        // The engine's address as recorded, with its OD Next rollout off (`npm run app` does both).
        state
            .with_engine_runs(None)
            .with_engine(recorded()["daemonUrl"].as_str().expect("daemon url"))
            .with_od_next_rollout_off()
    } else {
        state
    }
}

fn server(data: &Path, rust: bool, bin: &Path) -> Router {
    router(state(data, rust, bin))
}

fn turn(project: &str, message: &str) -> Value {
    json!({
        "agentId": "claude", "projectId": project, "conversationId": format!("{project}-chat"),
        "message": message, "currentPrompt": message, "userMessageId": "u-1",
        "assistantMessageId": "a-1", "clientRequestId": "c-1", "sessionMode": "design",
        "skillId": null, "designSystemId": null, "attachments": [], "commentAttachments": [], "model": null,
    })
}

async fn served(app: &Router, body: &Value) -> Value {
    let reply = post(app, "/od/api/spekin/served-run-start", body.clone()).await;
    assert_eq!(reply.status, StatusCode::OK);
    reply.json()
}

/// Wait for the run to end and give its status.
async fn ended(app: &Router, id: &str) -> Value {
    for _ in 0..200 {
        let status = get(app, &format!("/od/api/runs/{id}")).await.json();
        if status["status"] != json!("queued") && status["status"] != json!("running") {
            return status;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("run {id} did not end");
}

fn events_of(text: &str) -> Vec<(String, Value)> {
    text.split("\n\n")
        .filter_map(|frame| {
            let event = frame.lines().find_map(|l| l.strip_prefix("event: "))?;
            let data = frame.lines().find_map(|l| l.strip_prefix("data: "))?;
            Some((
                event.to_owned(),
                serde_json::from_str(data).expect("event data"),
            ))
        })
        .collect()
}

#[tokio::test]
async fn a_plain_first_turn_is_run_and_written_as_the_engine_writes_it() {
    let data = tempfile::tempdir().expect("data");
    let tools = tempfile::tempdir().expect("tools");
    let db = engine_db(data.path());
    plain_project(data.path(), &db, "meranti-b9", None);
    let app = server(data.path(), true, &fake_claude(tools.path()));
    let body = turn("meranti-b9", "Draw the berth plan.");
    assert_eq!(served(&app, &body).await["served"], json!(true));

    let reply = post(&app, "/od/api/runs", body).await;
    assert_eq!(reply.status, StatusCode::ACCEPTED, "{}", reply.json());
    let started = reply.json();
    let id = started["runId"].as_str().expect("run id").to_owned();
    assert_eq!(started["assistantMessageId"], json!("a-1"));
    assert_eq!(started["conversationId"], json!("meranti-b9-chat"));
    assert_eq!(started["clientRequestId"], json!("c-1"));
    assert_eq!(started["reused"], json!(false));
    assert_eq!(started["userSubmission"]["id"], json!("u-1"));

    let status = ended(&app, &id).await;
    assert_eq!(status["status"], json!("succeeded"), "{status}");

    // The claude CLI was asked as the engine asks it, and told the request on stdin.
    let argv = std::fs::read_to_string(tools.path().join("argv")).expect("argv");
    for arg in [
        "-p",
        "--input-format stream-json",
        "--output-format stream-json",
        "--verbose",
        "--include-partial-messages",
        "--session-id",
        "--permission-mode bypassPermissions",
    ] {
        assert!(argv.contains(arg), "{arg} in {argv}");
    }
    let stdin: Value =
        serde_json::from_str(&std::fs::read_to_string(tools.path().join("stdin")).expect("stdin"))
            .expect("stdin json");
    assert_eq!(stdin["type"], json!("user"));
    assert!(
        stdin["message"]["content"][0]["text"]
            .as_str()
            .expect("text")
            .contains("Draw the berth plan.")
    );

    // The event stream, in the engine's order: the session diagnostic, start, the agent's events,
    // the closing diagnostics, then end.
    let stream = get(&app, &format!("/od/api/runs/{id}/events")).await;
    let events = events_of(&String::from_utf8(stream.bytes).expect("utf-8"));
    let kinds: Vec<&str> = events.iter().map(|(e, _)| e.as_str()).collect();
    assert_eq!(&kinds[..2], ["diagnostic", "start"], "{kinds:?}");
    assert_eq!(
        events[0].1["nativeSessionRecovery"]["state"],
        json!("no_recoverable_session")
    );
    assert_eq!(
        &kinds[kinds.len() - 3..],
        ["diagnostic", "diagnostic", "end"],
        "{kinds:?}"
    );
    assert_eq!(events[kinds.len() - 2].1["type"], json!("runtime_close"));
    assert_eq!(kinds.last(), Some(&"end"));
    let text: String = events
        .iter()
        .filter(|(e, d)| e == "agent" && d["type"] == json!("text_delta"))
        .map(|(_, d)| d["delta"].as_str().expect("delta"))
        .collect();
    assert_eq!(text, "Berth plan is ready.");
    let end = &events.last().expect("end").1;
    assert_eq!(end["status"], json!("succeeded"));
    assert_eq!(end["code"], json!(0));

    // The run folder: its journal and its state, as the engine reads them back.
    let folder = data.path().join("od/runs").join(&id);
    let journal = std::fs::read_to_string(folder.join("events.jsonl")).expect("journal");
    assert_eq!(journal.lines().count(), events.len());
    let state: Value =
        serde_json::from_str(&std::fs::read_to_string(folder.join("state.json")).expect("state"))
            .expect("state json");
    assert_eq!(state["status"], json!("succeeded"));
    assert_eq!(state["projectId"], json!("meranti-b9"));
    assert_eq!(state["assistantMessageId"], json!("a-1"));
    assert_eq!(state["exitCode"], json!(0));

    // The two messages, the reply's text and events merged, the batches gone.
    let db = Connection::open(data.path().join("od/app.sqlite")).expect("database");
    let (content, run_status, run_id, events_json): (String, String, String, String) = db
        .query_row(
            "SELECT content, run_status, run_id, events_json FROM messages WHERE id = 'a-1'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .expect("reply");
    assert_eq!(content, "Berth plan is ready.");
    assert_eq!(run_status, "succeeded");
    assert_eq!(run_id, id);
    assert!(
        serde_json::from_str::<Value>(&events_json)
            .expect("events")
            .as_array()
            .is_some_and(|e| !e.is_empty())
    );
    let user: String = db
        .query_row("SELECT content FROM messages WHERE id = 'u-1'", [], |r| {
            r.get(0)
        })
        .expect("user");
    assert_eq!(user, "Draw the berth plan.");
    let batches: i64 = db
        .query_row("SELECT COUNT(*) FROM message_event_batches", [], |r| {
            r.get(0)
        })
        .expect("batches");
    assert_eq!(batches, 0);
    let submissions: i64 = db
        .query_row(
            "SELECT COUNT(*) FROM project_user_submissions WHERE id = 'u-1'",
            [],
            |r| r.get(0),
        )
        .expect("submissions");
    assert_eq!(submissions, 1);

    // The run is listed and answered as one of this server's.
    let list = get(&app, "/od/api/runs?projectId=meranti-b9").await;
    assert_eq!(list.status, StatusCode::OK);

    // OD-B13: a second turn in the same conversation is this server's too (it resumes the session).
    let again = turn("meranti-b9", "And the gate log.");
    let answer = served(
        &app,
        &with(
            &again,
            json!({ "userMessageId": "u-2", "assistantMessageId": "a-2" }),
        ),
    )
    .await;
    assert_eq!(answer["served"], json!(true));
}

/// The body with these fields changed or added.
fn with(body: &Value, fields: Value) -> Value {
    let mut out = body.clone();
    for (k, v) in fields.as_object().expect("fields") {
        out[k] = v.clone();
    }
    out
}

#[tokio::test]
async fn a_failing_cli_ends_the_run_failed_with_the_engine_s_shape() {
    let data = tempfile::tempdir().expect("data");
    let tools = tempfile::tempdir().expect("tools");
    let db = engine_db(data.path());
    plain_project(data.path(), &db, "meranti-fail", None);
    let app = server(data.path(), true, &fake_claude(tools.path()));
    let reply = post(&app, "/od/api/runs", turn("meranti-fail", "fail-please")).await;
    assert_eq!(reply.status, StatusCode::ACCEPTED);
    let id = reply.json()["runId"].as_str().expect("run id").to_owned();
    let status = ended(&app, &id).await;
    assert_eq!(status["status"], json!("failed"), "{status}");
    let db = Connection::open(data.path().join("od/app.sqlite")).expect("database");
    let run_status: String = db
        .query_row(
            "SELECT run_status FROM messages WHERE id = 'a-1'",
            [],
            |r| r.get(0),
        )
        .expect("reply");
    assert_eq!(run_status, "failed");
}

#[tokio::test]
async fn every_other_start_is_left_to_the_daemon() {
    let data = tempfile::tempdir().expect("data");
    let tools = tempfile::tempdir().expect("tools");
    let db = engine_db(data.path());
    plain_project(data.path(), &db, "meranti-plain", None);
    plain_project(
        data.path(),
        &db,
        "meranti-proto",
        Some(r#"{"kind":"prototype"}"#),
    );
    let bin = fake_claude(tools.path());

    // Without SPEKIN_ENGINE_RUNS=rust nothing is taken, and a direct start is refused.
    let off = server(data.path(), false, &bin);
    let body = turn("meranti-plain", "Draw the berth plan.");
    assert_eq!(served(&off, &body).await["served"], json!(false));
    let refused = post(&off, "/od/api/runs", body.clone()).await;
    assert_eq!(refused.status, StatusCode::NOT_IMPLEMENTED);

    let on = server(data.path(), true, &bin);
    let cases = [
        ("a project with metadata", turn("meranti-proto", "x")),
        (
            "a skill",
            with(&body, json!({ "skillId": "web-prototype" })),
        ),
        ("another agent", with(&body, json!({ "agentId": "codex" }))),
        // OD-B21 (card A4): references and element comments are Rust's now; a visual mark and a
        // reference that is not a path are not.
        (
            "a visual comment",
            with(
                &body,
                json!({ "commentAttachments": [{ "selectionKind": "visual", "filePath": "index.html", "elementId": "e1" }] }),
            ),
        ),
        (
            "an attachment that is not a path",
            with(&body, json!({ "attachments": [7] })),
        ),
        (
            "an unknown field",
            with(&body, json!({ "research": { "enabled": true } })),
        ),
        (
            "a project the engine does not have",
            turn("meranti-none", "x"),
        ),
    ];
    for (why, case) in cases {
        let answer = served(&on, &case).await;
        assert_eq!(answer["served"], json!(false), "{why}");
        assert!(
            answer["reason"].as_str().is_some_and(|r| !r.is_empty()),
            "{why}"
        );
        let refused = call(
            &on,
            Method::POST,
            "/od/api/runs",
            &[("content-type", "application/json")],
            case.to_string().into_bytes(),
        )
        .await;
        assert_eq!(refused.status, StatusCode::NOT_IMPLEMENTED, "{why}");
    }
    // OD-B10: what the ported composer does not compose is the daemon's too.
    let prompt_cases = [(
        "a deck",
        with(
            &body,
            json!({ "message": "Make a pitch deck", "currentPrompt": "Make a pitch deck" }),
        ),
    )];
    // OD-B19: a deck turn needs the daemon's craft folder, which a server without SPEKIN_OD_ROOT
    // does not know.
    for (why, case) in prompt_cases {
        assert_eq!(served(&on, &case).await["served"], json!(false), "{why}");
    }
    // OD-B19 (card 3c): the legacy composer takes the media and platform signals and form answers.
    let composed_cases = [
        (
            "media",
            json!({ "message": "Add a logo", "currentPrompt": "Add a logo" }),
        ),
        (
            "a platform",
            json!({ "message": "An iOS app", "currentPrompt": "An iOS app" }),
        ),
        (
            "form answers",
            json!({ "currentPrompt": "[form answers — discovery]\n- Output: a page" }),
        ),
    ];
    for (why, extra) in composed_cases {
        assert_eq!(
            served(&on, &with(&body, extra)).await["served"],
            json!(true),
            "{why}"
        );
    }
    let surrogate = body
        .to_string()
        .replace("Draw the berth plan.", "Draw \\ud83d\\ude22");
    let answer = call(
        &on,
        Method::POST,
        "/od/api/spekin/served-run-start",
        &[("content-type", "application/json")],
        surrogate.into_bytes(),
    )
    .await
    .json();
    assert_eq!(answer["served"], json!(false), "{answer}");
    // The engine's settings: personal memory, external MCP servers.
    let od = data.path().join("od");
    std::fs::create_dir_all(od.join("memory")).expect("memory");
    std::fs::write(
        od.join("memory/gate_crew.md"),
        "---\nname: gate crew\n---\n",
    )
    .expect("entry");
    // OD-B19 (card 3c) & OD-B22: personal memory and default ("Same as chat") chat memory
    // extraction are Rust's; a custom extraction provider override stays the daemon's.
    assert_eq!(served(&on, &body).await["served"], json!(true), "memory");
    std::fs::write(
        od.join("memory/.config.json"),
        r#"{"chatExtractionEnabled":true}"#,
    )
    .expect("config");
    assert_eq!(
        served(&on, &body).await["served"],
        json!(true),
        "default chat memory extraction is Rust's (OD-B22)"
    );
    std::fs::write(
        od.join("memory/.config.json"),
        r#"{"chatExtractionEnabled":true,"extraction":{"provider":"openai","apiKey":"test-meranti"}}"#,
    )
    .expect("custom extraction config");
    assert_eq!(
        served(&on, &body).await["served"],
        json!(false),
        "custom memory extraction provider override stays the daemon's"
    );
    std::fs::remove_file(od.join("memory/.config.json")).expect("config gone");
    std::fs::remove_file(od.join("memory/gate_crew.md")).expect("entry gone");
    // OD-B19: an enabled external MCP server goes to the project .mcp.json at spawn.
    std::fs::write(
        od.join("mcp-config.json"),
        r#"{"servers":[{"id":"yard","command":"node","args":["yard.js"]}]}"#,
    )
    .expect("mcp");
    assert_eq!(served(&on, &body).await["served"], json!(true), "MCP");
    std::fs::remove_file(od.join("mcp-config.json")).expect("mcp gone");
    assert_eq!(served(&on, &body).await["served"], json!(true));
    // An engine whose OD Next rollout is on composes the OD Next bundle, which is not ported.
    let next = router(
        AppState::from_fixture_json(FIXTURE)
            .expect("fixture")
            .with_projects(FsStore::open(data.path()).expect("data folder"))
            .with_agent_bin(bin.clone())
            .with_engine_runs(None)
            .with_engine("http://127.0.0.1:9422"),
    );
    let answer = served(&next, &body).await;
    assert_eq!(answer["served"], json!(false));
    assert!(
        answer["reason"]
            .as_str()
            .is_some_and(|r| r.contains("OD Next")),
        "{answer}"
    );
    assert_eq!(
        std::fs::read_dir(data.path().join("od"))
            .expect("od")
            .filter(|e| e.as_ref().is_ok_and(|e| e.file_name() == "runs"))
            .count(),
        0
    );
}

/// Run one turn on a fresh project and give the prompt the CLI received, its argv and state.json.
async fn one_turn(claim_token: bool, body: Value) -> (String, String, Value, PathBuf) {
    let data = tempfile::tempdir().expect("data");
    let tools = tempfile::tempdir().expect("tools");
    let db = engine_db(data.path());
    plain_project(data.path(), &db, "meranti-gate", None);
    let mut state = state(data.path(), true, &fake_claude(tools.path()));
    if claim_token {
        state = state.with_prompt_claiming_tool_token();
    }
    let app = router(state);
    assert_eq!(served(&app, &body).await["served"], json!(true));
    let reply = post(&app, "/od/api/runs", body).await;
    assert_eq!(reply.status, StatusCode::ACCEPTED, "{}", reply.json());
    let id = reply.json()["runId"].as_str().expect("run id").to_owned();
    assert_eq!(ended(&app, &id).await["status"], json!("succeeded"));
    let stdin: Value =
        serde_json::from_str(&std::fs::read_to_string(tools.path().join("stdin")).expect("stdin"))
            .expect("stdin json");
    let prompt = stdin["message"]["content"][0]["text"]
        .as_str()
        .expect("text")
        .to_owned();
    let argv = std::fs::read_to_string(tools.path().join("argv")).expect("argv");
    let state: Value = serde_json::from_str(
        &std::fs::read_to_string(data.path().join("od/runs").join(&id).join("state.json"))
            .expect("state"),
    )
    .expect("state json");
    let cwd = data.path().join("od/projects/meranti-gate");
    (prompt, argv, state, cwd)
}

/// The recorded daemon prompt with this run's done key and project folder.
fn expected_prompt(prompt: &str, cwd: &Path) -> String {
    let key = prompt
        .split("This turn's key is ")
        .nth(1)
        .and_then(|rest| rest.get(..16))
        .expect("the done key");
    recorded()["prompt"]
        .as_str()
        .expect("recorded prompt")
        .replace("{{KEY}}", key)
        .replace("{{CWD}}", &cwd.to_string_lossy())
}

#[tokio::test]
async fn the_agent_gets_the_daemons_prompt_byte_for_byte() {
    let message = recorded()["message"].as_str().expect("message").to_owned();
    let (prompt, argv, state, cwd) = one_turn(true, turn("meranti-gate", &message)).await;
    assert_eq!(prompt, expected_prompt(&prompt, &cwd));
    assert!(prompt.len() > 40_000, "{} bytes", prompt.len());
    assert!(!argv.contains("--model"), "{argv}");
    // The records of it in state.json: the stable prompt hash, and the sections that hold
    // neither the done key nor the project folder, as the daemon recorded them.
    assert_eq!(state["promptCache"], recorded()["promptCache"]);
    let sections = state["promptTelemetry"]["sections"]
        .as_array()
        .expect("sections");
    for want in recorded()["sections"]
        .as_array()
        .expect("recorded sections")
    {
        let got = sections
            .iter()
            .find(|s| s["kind"] == want["kind"])
            .expect("a section");
        for key in ["ordinal", "rawBytes", "redactedBytes", "fingerprint"] {
            assert_eq!(got[key], want[key], "{} {key}", want["kind"]);
        }
    }
    assert_eq!(state["promptTelemetry"]["rawBytes"], json!(prompt.len()));
}

#[tokio::test]
async fn without_a_tool_token_the_prompt_says_so_and_differs_in_that_line_only() {
    let message = recorded()["message"].as_str().expect("message").to_owned();
    let body = with(
        &turn("meranti-gate", &message),
        json!({ "model": "claude-sonnet-4-5" }),
    );
    let (prompt, argv, state, cwd) = one_turn(false, body).await;
    let expected = expected_prompt(&prompt, &cwd);
    let differ: Vec<(&str, &str)> = prompt
        .lines()
        .zip(expected.lines())
        .filter(|(a, b)| a != b)
        .collect();
    assert_eq!(prompt.lines().count(), expected.lines().count());
    assert_eq!(differ.len(), 1, "{differ:?}");
    assert!(
        differ[0].0.contains("`OD_TOOL_TOKEN` is not available"),
        "{differ:?}"
    );
    assert!(
        differ[0].1.contains("`OD_TOOL_TOKEN` is available"),
        "{differ:?}"
    );
    assert!(argv.contains("--model claude-sonnet-4-5"), "{argv}");
    assert_eq!(state["model"], json!("claude-sonnet-4-5"));
    assert_eq!(state["promptCache"]["missReason"], json!("new-session"));
}
