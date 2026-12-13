//! Link-in-place (owner rule, 11 Dec 2026): a link record points at a folder that already exists
//! on this computer, and Spekin reads it in place — never copying, cloning or moving anything.
//!
//! The links module reads its registry from `$SPEKIN_DATA`, and the workspace forbids unsafe code,
//! so the test cannot touch the environment in-process. It starts the real server binary with
//! `SPEKIN_DATA` on the child — the same way `npm run app` does — and drives the API over HTTP.
//! The child gets its own environment, so no variable can race another test.

use std::path::Path;
use std::process::{Child, Command};
use std::time::Duration;

use reqwest::StatusCode;
use serde_json::{Value, json};

/// Kill the server process on drop, so a failing test never leaks it.
struct ServerGuard {
    child: Child,
}

impl Drop for ServerGuard {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn free_port() -> u16 {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind free port");
    listener.local_addr().expect("local addr").port()
}

/// Start the real server binary pointed at a fresh data root, and wait for `/api/health`.
async fn start_server(data: &Path) -> (ServerGuard, reqwest::Client, String) {
    let port = free_port();
    let bind = format!("127.0.0.1:{port}");
    let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/meranti-yard.json");
    let child = Command::new(env!("CARGO_BIN_EXE_spekin-server"))
        .env("SPEKIN_DATA", data)
        .env("SPEKIN_FIXTURE", &fixture)
        .env("SPEKIN_BIND", &bind)
        .spawn()
        .expect("spawn the server binary");

    let guard = ServerGuard { child };
    let client = reqwest::Client::new();
    let base = format!("http://{bind}");

    // Wait for the server to answer /api/health.
    let mut ready = false;
    for _ in 0..100 {
        if let Ok(resp) = client.get(format!("{base}/api/health")).send().await
            && resp.status().is_success()
        {
            ready = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert!(ready, "server did not become healthy on {base}");

    (guard, client, base)
}

/// The whole link-in-place flow in one function: link a folder that exists, read it back through
/// the detail, list, files and content routes, prove the data root holds only the record, unlink,
/// and finally refuse a path that is not a folder.
#[tokio::test]
async fn link_a_folder_in_place_read_it_back_and_refuse_a_missing_one() {
    let data = tempfile::TempDir::new().expect("data temp dir");
    let project = tempfile::TempDir::new().expect("project temp dir");
    std::fs::write(project.path().join("README.md"), "# Demo project\n").expect("write readme");
    std::fs::write(
        project.path().join("tasks.json"),
        r#"{"tasks":[{"title":"Ship the first cut","done":false}]}"#,
    )
    .expect("write tasks");

    let (_server, client, base) = start_server(data.path()).await;

    // Linking an existing folder: the record points at the very folder, in place.
    let resp = client
        .post(format!("{base}/api/links"))
        .json(&json!({ "path": project.path().to_string_lossy() }))
        .send()
        .await
        .expect("create request");
    assert_eq!(resp.status(), StatusCode::OK, "create failed");
    let detail: Value = resp.json().await.expect("create body");
    let id = detail["entry"]["link"]["id"]
        .as_str()
        .expect("link id")
        .to_string();
    assert_eq!(detail["entry"]["present"], true, "create body: {detail}");
    let canonical = std::fs::canonicalize(project.path()).expect("canonical");
    assert_eq!(
        detail["entry"]["link"]["path"].as_str(),
        Some(canonical.to_string_lossy().as_ref()),
        "the record must point at the folder that already exists, not a copy: {detail}"
    );
    let tasks = detail["entry"]["link"]["tasks"].to_string();
    assert!(
        tasks.contains("Ship the first cut"),
        "the task list was not read from the folder: {tasks}"
    );
    assert_eq!(
        detail["entry"]["link"]["stages"].as_array().map(Vec::len),
        Some(8),
        "every linked project carries the eight stages: {detail}"
    );

    // Reading it back: the detail route and the list route agree, and neither copied anything.
    let resp = client
        .get(format!("{base}/api/links/{id}"))
        .send()
        .await
        .expect("detail request");
    assert_eq!(resp.status(), StatusCode::OK, "detail failed");
    let detail: Value = resp.json().await.expect("detail body");
    assert_eq!(
        detail["entry"]["link"]["id"],
        id.as_str(),
        "detail body: {detail}"
    );

    let resp = client
        .get(format!("{base}/api/links"))
        .send()
        .await
        .expect("list request");
    assert_eq!(resp.status(), StatusCode::OK, "list failed");
    let list: Value = resp.json().await.expect("list body");
    let links = list["links"].as_array().expect("links array");
    assert_eq!(links.len(), 1, "list body: {list}");
    assert_eq!(links[0]["link"]["id"], id.as_str(), "list body: {list}");

    // The files and content routes walk the folder in place and read its own bytes.
    let resp = client
        .get(format!("{base}/api/links/{id}/files"))
        .send()
        .await
        .expect("files request");
    assert_eq!(resp.status(), StatusCode::OK, "files failed");
    let files: Value = resp.json().await.expect("files body");
    let listed = files["files"].to_string();
    assert!(
        listed.contains("README.md") && listed.contains("tasks.json"),
        "files body: {files}"
    );

    let resp = client
        .get(format!("{base}/api/links/{id}/content?path=README.md"))
        .send()
        .await
        .expect("content request");
    assert_eq!(resp.status(), StatusCode::OK, "content failed");
    let content: Value = resp.json().await.expect("content body");
    assert_eq!(content["binary"], false, "content body: {content}");
    assert_eq!(
        content["content"].as_str(),
        Some("# Demo project\n"),
        "content body: {content}"
    );

    // The data root holds only the link record: one JSON per id, nothing else.
    let records: Vec<String> = std::fs::read_dir(data.path().join("links"))
        .expect("links dir")
        .filter_map(|e| e.ok())
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(records.len(), 1, "link records: {records:?}");
    assert!(records[0].ends_with(".json"), "link records: {records:?}");

    // Unlinking removes the record and never the folder.
    let resp = client
        .delete(format!("{base}/api/links/{id}"))
        .send()
        .await
        .expect("unlink request");
    assert_eq!(resp.status(), StatusCode::OK, "unlink failed");
    let removed: Value = resp.json().await.expect("unlink body");
    assert_eq!(removed["removed"], true, "unlink body: {removed}");
    assert_eq!(removed["id"], id.as_str(), "unlink body: {removed}");
    assert!(
        project.path().join("README.md").is_file(),
        "the folder must survive unlink"
    );
    let remaining = std::fs::read_dir(data.path().join("links"))
        .map(|dir| dir.filter_map(|e| e.ok()).count())
        .unwrap_or(0);
    assert_eq!(remaining, 0, "the record must be gone after unlink");

    // A path that is not a folder is refused with its own code, never taken silently.
    let missing = data.path().join("no-such-folder");
    let resp = client
        .post(format!("{base}/api/links"))
        .json(&json!({ "path": missing.to_string_lossy() }))
        .send()
        .await
        .expect("missing request");
    assert_eq!(
        resp.status(),
        StatusCode::UNPROCESSABLE_ENTITY,
        "a missing path was accepted"
    );
    let body: Value = resp.json().await.expect("refusal body");
    assert_eq!(body["code"], "folder_not_found", "refusal body: {body}");
}

/// Audit F-09: the scan sees the folder as git does. `.gitignore` is honoured, agent worktree copies
/// (`.claude/`) and nested checkouts (a `.git` file) are skipped, and the files list comes from it.
#[tokio::test]
async fn the_scan_honours_gitignore_and_skips_agent_worktrees_and_nested_checkouts() {
    let data = tempfile::TempDir::new().expect("data temp dir");
    let project = tempfile::TempDir::new().expect("project temp dir");
    let root = project.path();
    let write = |rel: &str, body: &str| {
        let path = root.join(rel);
        std::fs::create_dir_all(path.parent().expect("parent")).expect("mkdir");
        std::fs::write(path, body).expect("write");
    };
    write(".gitignore", "secret/\n*.log\n");
    write("README.md", "# Demo\n");
    write("src/app.ts", "export {};\n");
    write("secret/keys.txt", "no\n");
    write("run.log", "no\n");
    write(".claude/worktrees/feature/src/app.ts", "copy\n");
    write(".claude/settings.json", "{}\n");
    write("wt/.git", "gitdir: /elsewhere\n");
    write("wt/src/app.ts", "copy\n");
    write("node_modules/x/index.js", "dep\n");

    let (_server, client, base) = start_server(data.path()).await;
    let resp = client
        .post(format!("{base}/api/links"))
        .json(&json!({ "path": root.to_string_lossy() }))
        .send()
        .await
        .expect("create request");
    assert_eq!(resp.status(), StatusCode::OK, "create failed");
    let detail: Value = resp.json().await.expect("create body");
    let id = detail["entry"]["link"]["id"]
        .as_str()
        .expect("link id")
        .to_string();
    let files: Value = client
        .get(format!("{base}/api/links/{id}/files"))
        .send()
        .await
        .expect("files request")
        .json()
        .await
        .expect("files body");
    let listed: Vec<&str> = files["files"]
        .as_array()
        .expect("files array")
        .iter()
        .filter_map(Value::as_str)
        .collect();
    assert_eq!(
        listed,
        vec![".gitignore", "README.md", "src/app.ts"],
        "files body: {files}"
    );
    assert_eq!(files["truncated"], false);

    // Simulate a legacy links/<id>.json written before 2a4466c that still had .claude/worktrees paths.
    let record_path = data.path().join("links").join(format!("{id}.json"));
    let mut stored: Value =
        serde_json::from_str(&std::fs::read_to_string(&record_path).expect("read record"))
            .expect("parse record");
    stored["stages"][0]["files"]
        .as_array_mut()
        .expect("planning files")
        .push(json!(".claude/worktrees/feature/docs/plan.md"));
    std::fs::write(
        &record_path,
        serde_json::to_string_pretty(&stored).expect("serialize record"),
    )
    .expect("rewrite record");

    let healed: Value = client
        .get(format!("{base}/api/links/{id}"))
        .send()
        .await
        .expect("healed detail request")
        .json()
        .await
        .expect("healed detail body");
    let healed_str = healed.to_string();
    assert!(
        !healed_str.contains(".claude/"),
        "detail must heal stale .claude paths from persisted records: {healed_str}"
    );
}
