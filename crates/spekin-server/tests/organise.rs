//! Codebase organiser (S64, Item 75) over HTTP against the real server binary and a git
//! repository the test makes in a temp dir with the `git` command itself. The gate is the
//! fixture's own `npm test` (`node --test`), so a broken move really fails and really rolls back.
//!
//! Proves: the plan is read-only; apply moves the file, rewrites its import, runs the gate and
//! writes one local commit; a failing gate rolls back to the base commit; a dirty tree, a stale
//! base and a move outside the plan are refused; nothing is ever pushed.

use std::path::Path;
use std::process::{Child, Command};
use std::time::Duration;

use reqwest::StatusCode;
use serde_json::{Value, json};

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

const IDENTITY: [(&str, &str); 6] = [
    ("GIT_AUTHOR_NAME", "Fixture"),
    ("GIT_AUTHOR_EMAIL", "fixture@example.invalid"),
    ("GIT_COMMITTER_NAME", "Fixture"),
    ("GIT_COMMITTER_EMAIL", "fixture@example.invalid"),
    ("GIT_CONFIG_NOSYSTEM", "1"),
    ("GIT_CONFIG_GLOBAL", "/dev/null"),
];

async fn start_server(data: &Path) -> (ServerGuard, reqwest::Client, String) {
    let port = free_port();
    let bind = format!("127.0.0.1:{port}");
    let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/meranti-yard.json");
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_spekin-server"));
    cmd.env("SPEKIN_DATA", data)
        .env("SPEKIN_FIXTURE", &fixture)
        .env("SPEKIN_BIND", &bind);
    for (k, v) in IDENTITY {
        cmd.env(k, v);
    }
    let guard = ServerGuard {
        child: cmd.spawn().expect("spawn the server binary"),
    };
    let client = reqwest::Client::new();
    let base = format!("http://{bind}");
    for _ in 0..100 {
        if let Ok(resp) = client.get(format!("{base}/api/health")).send().await
            && resp.status().is_success()
        {
            return (guard, client, base);
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    panic!("server did not become healthy on {base}");
}

fn git(dir: &Path, args: &[&str]) -> String {
    let mut cmd = Command::new("git");
    cmd.args(args).current_dir(dir);
    for (k, v) in IDENTITY {
        cmd.env(k, v);
    }
    let out = cmd.output().expect("run git");
    assert!(
        out.status.success(),
        "git {args:?} failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

fn write(dir: &Path, rel: &str, text: &str) {
    let p = dir.join(rel);
    std::fs::create_dir_all(p.parent().expect("parent")).expect("mkdir");
    std::fs::write(p, text).expect("write");
}

/// A small ESM project whose test lives detached in `tests/`; `extra_test` adds a test that
/// only passes while the old path exists (a string path no import rewrite can see).
fn make_project(dir: &Path, extra_test: bool) {
    git(dir, &["init", "-q", "-b", "main"]);
    write(
        dir,
        "package.json",
        r#"{ "name": "fixture", "type": "module", "scripts": { "test": "node --test" } }"#,
    );
    write(
        dir,
        "src/table.mjs",
        "export const total = (xs) => xs.reduce((a, b) => a + b, 0);\n",
    );
    write(
        dir,
        "src/app.mjs",
        "import { total } from './table.mjs';\nexport const run = () => total([1, 2, 3]);\n",
    );
    write(
        dir,
        "tests/table.test.mjs",
        "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { total } from '../src/table.mjs';\n\ntest('total', () => assert.equal(total([1, 2]), 3));\n",
    );
    if extra_test {
        write(
            dir,
            "src/paths.test.mjs",
            "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { existsSync } from 'node:fs';\n\ntest('legacy loader path', () => assert.ok(existsSync('tests/table.test.mjs'), 'missing tests/table.test.mjs'));\n",
        );
    }
    write(dir, ".gitignore", "node_modules/\n");
    git(dir, &["add", "-A"]);
    git(dir, &["commit", "-q", "-m", "first"]);
}

async fn link(client: &reqwest::Client, base: &str, dir: &Path) -> String {
    let resp = client
        .post(format!("{base}/api/links"))
        .json(&json!({ "path": dir.to_string_lossy() }))
        .send()
        .await
        .expect("create request");
    assert_eq!(resp.status(), StatusCode::OK, "create failed");
    let body: Value = resp.json().await.expect("create body");
    body["entry"]["link"]["id"]
        .as_str()
        .expect("link id")
        .to_string()
}

async fn post(client: &reqwest::Client, url: String, body: Value) -> (StatusCode, Value) {
    let resp = client.post(url).json(&body).send().await.expect("post");
    let status = resp.status();
    (status, resp.json().await.unwrap_or(Value::Null))
}

async fn wait_done(client: &reqwest::Client, base: &str, id: &str) -> Value {
    for _ in 0..600 {
        let job: Value = client
            .get(format!("{base}/api/links/{id}/organise/apply"))
            .send()
            .await
            .expect("status")
            .json()
            .await
            .expect("status body");
        if job["state"] != "running" {
            return job;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    panic!("organise run did not finish");
}

fn snapshot(dir: &Path) -> (String, String) {
    (
        git(dir, &["rev-parse", "HEAD"]),
        git(dir, &["status", "--porcelain"]),
    )
}

#[tokio::test]
async fn scan_is_read_only_and_proposes_a_concrete_plan() {
    let data = tempfile::tempdir().expect("data");
    let project = tempfile::tempdir().expect("project");
    make_project(project.path(), false);
    // An agent worktree copy and node_modules must never be read.
    write(
        project.path(),
        ".claude/worktrees/x/tests/table.test.mjs",
        "x",
    );
    write(project.path(), "node_modules/dep/tests/table.test.mjs", "x");
    write(project.path(), ".gitignore", "node_modules/\n.claude/\n");
    git(project.path(), &["commit", "-qam", "ignore agent copies"]);
    let (_g, client, base) = start_server(data.path()).await;
    let id = link(&client, &base, project.path()).await;
    let before = snapshot(project.path());

    let (status, scan) = post(
        &client,
        format!("{base}/api/links/{id}/organise/scan"),
        json!({}),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{scan}");
    assert_eq!(snapshot(project.path()), before, "scan touched the folder");
    assert_eq!(scan["moves"].as_array().expect("moves").len(), 1, "{scan}");
    assert_eq!(scan["moves"][0]["from"], "tests/table.test.mjs");
    assert_eq!(scan["moves"][0]["to"], "src/table.test.mjs");
    assert_eq!(scan["moves"][0]["imports"], 1);
    assert_eq!(scan["gate"]["commands"], json!(["npm test"]));
    assert_eq!(scan["git"]["clean"], true);
    assert_eq!(scan["git"]["branch"], "main");
    assert!(scan["score"].as_u64().expect("score") < 100);
    let scanned = scan["files_scanned"].as_u64().expect("files");
    assert_eq!(scanned, 3, "excluded folders were read: {scan}");
}

#[tokio::test]
async fn apply_moves_rewrites_imports_runs_the_gate_and_commits_locally() {
    let data = tempfile::tempdir().expect("data");
    let project = tempfile::tempdir().expect("project");
    make_project(project.path(), false);
    let (_g, client, base) = start_server(data.path()).await;
    let id = link(&client, &base, project.path()).await;
    let (_, scan) = post(
        &client,
        format!("{base}/api/links/{id}/organise/scan"),
        json!({}),
    )
    .await;
    let base_sha = scan["git"]["base"].as_str().expect("base").to_string();

    let (status, job) = post(
        &client,
        format!("{base}/api/links/{id}/organise/apply"),
        json!({ "base": base_sha, "moves": [{ "from": "tests/table.test.mjs", "to": "src/table.test.mjs" }] }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{job}");
    let job = wait_done(&client, &base, &id).await;
    assert_eq!(job["state"], "done", "{job}");
    assert_eq!(job["imports"], 1);
    assert_eq!(job["broken"], 0);
    assert!(
        job["steps"]
            .as_array()
            .expect("steps")
            .iter()
            .all(|s| s["state"] == "done"),
        "{job}"
    );

    let p = project.path();
    assert!(!p.join("tests/table.test.mjs").exists());
    let moved = std::fs::read_to_string(p.join("src/table.test.mjs")).expect("moved file");
    assert!(moved.contains("from './table.mjs'"), "{moved}");
    assert_eq!(git(p, &["rev-list", "--count", "HEAD"]), "2");
    assert_eq!(
        git(p, &["log", "-1", "--pretty=%s"]),
        "refactor: organise modules per mattpo-mode"
    );
    assert_eq!(job["commit"], git(p, &["rev-parse", "--short", "HEAD"]));
    assert_eq!(git(p, &["status", "--porcelain"]), "");
    // git mv keeps history: the rename is recorded as a rename.
    assert!(git(p, &["show", "--stat", "-M", "HEAD"]).contains("=>"));

    // Diff and revert of the organiser's own commit.
    let sha = job["commit"].as_str().expect("sha");
    let diff: Value = client
        .get(format!("{base}/api/links/{id}/organise/diff?commit={sha}"))
        .send()
        .await
        .expect("diff")
        .json()
        .await
        .expect("diff body");
    assert!(
        diff["text"]
            .as_str()
            .expect("text")
            .contains("src/table.test.mjs")
    );
    let bad = client
        .get(format!("{base}/api/links/{id}/organise/diff?commit=HEAD~1"))
        .send()
        .await
        .expect("bad diff");
    assert_eq!(bad.status(), StatusCode::BAD_REQUEST);
    let (status, rev) = post(
        &client,
        format!("{base}/api/links/{id}/organise/revert"),
        json!({ "commit": sha }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{rev}");
    assert_eq!(rev["ok"], true, "{rev}");
    assert!(p.join("tests/table.test.mjs").exists());
}

#[tokio::test]
async fn a_failing_gate_rolls_back_to_the_base_commit() {
    let data = tempfile::tempdir().expect("data");
    let project = tempfile::tempdir().expect("project");
    make_project(project.path(), true);
    let (_g, client, base) = start_server(data.path()).await;
    let id = link(&client, &base, project.path()).await;
    let before = snapshot(project.path());
    let (_, scan) = post(
        &client,
        format!("{base}/api/links/{id}/organise/scan"),
        json!({}),
    )
    .await;
    let moves: Vec<Value> = scan["moves"]
        .as_array()
        .expect("moves")
        .iter()
        .map(|m| json!({ "from": m["from"], "to": m["to"] }))
        .collect();
    assert!(!moves.is_empty(), "{scan}");
    let (status, _) = post(
        &client,
        format!("{base}/api/links/{id}/organise/apply"),
        json!({ "base": scan["git"]["base"], "moves": moves }),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let job = wait_done(&client, &base, &id).await;
    assert_eq!(job["state"], "failed", "{job}");
    assert_eq!(job["step"], 3, "{job}");
    assert_eq!(job["steps"][2]["state"], "fail");
    assert_eq!(job["commit"], "");
    assert_eq!(job["suspect"], "tests/table.test.mjs", "{job}");
    assert!(
        job["log"]
            .to_string()
            .contains("[rollback] git reset --hard"),
        "{job}"
    );
    // Exactly the state before apply: same HEAD, nothing changed, nothing left half-moved.
    assert_eq!(snapshot(project.path()), before);
    assert!(project.path().join("tests/table.test.mjs").exists());
    assert!(!project.path().join("src/table.test.mjs").exists());
}

#[tokio::test]
async fn a_dirty_tree_a_stale_base_and_unplanned_moves_are_refused() {
    let data = tempfile::tempdir().expect("data");
    let project = tempfile::tempdir().expect("project");
    make_project(project.path(), false);
    let (_g, client, base) = start_server(data.path()).await;
    let id = link(&client, &base, project.path()).await;
    let (_, scan) = post(
        &client,
        format!("{base}/api/links/{id}/organise/scan"),
        json!({}),
    )
    .await;
    let base_sha = scan["git"]["base"].clone();
    let good = json!([{ "from": "tests/table.test.mjs", "to": "src/table.test.mjs" }]);

    // Unplanned move (could point anywhere): refused.
    let (status, body) = post(
        &client,
        format!("{base}/api/links/{id}/organise/apply"),
        json!({ "base": base_sha, "moves": [{ "from": "src/app.mjs", "to": "../escape.mjs" }] }),
    )
    .await;
    assert_eq!(
        (status, body["code"].as_str()),
        (StatusCode::CONFLICT, Some("move_not_in_plan"))
    );

    // Stale base: refused.
    let (status, body) = post(
        &client,
        format!("{base}/api/links/{id}/organise/apply"),
        json!({ "base": "0000000", "moves": good }),
    )
    .await;
    assert_eq!(
        (status, body["code"].as_str()),
        (StatusCode::CONFLICT, Some("stale_plan"))
    );

    // Empty selection: refused.
    let (status, _) = post(
        &client,
        format!("{base}/api/links/{id}/organise/apply"),
        json!({ "base": base_sha, "moves": [] }),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    // Uncommitted work: refused, and the work is untouched.
    write(project.path(), "src/app.mjs", "// my unsaved edit\n");
    let (_, rescan) = post(
        &client,
        format!("{base}/api/links/{id}/organise/scan"),
        json!({}),
    )
    .await;
    assert_eq!(rescan["git"]["clean"], false);
    let (status, body) = post(
        &client,
        format!("{base}/api/links/{id}/organise/apply"),
        json!({ "base": base_sha, "moves": good }),
    )
    .await;
    assert_eq!(
        (status, body["code"].as_str()),
        (StatusCode::CONFLICT, Some("dirty_tree")),
        "{body}"
    );
    assert_eq!(
        std::fs::read_to_string(project.path().join("src/app.mjs")).expect("read"),
        "// my unsaved edit\n"
    );
    assert!(project.path().join("tests/table.test.mjs").exists());

    // No run yet: null, not an error.
    let none: Value = client
        .get(format!("{base}/api/links/{id}/organise/apply"))
        .send()
        .await
        .expect("status")
        .json()
        .await
        .expect("null");
    assert!(none.is_null());

    // An unknown link: 404s.
    let resp = client
        .get(format!("{base}/api/links/nope/organise/apply"))
        .send()
        .await
        .expect("status");
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
    let (status, _) = post(
        &client,
        format!("{base}/api/links/nope/organise/scan"),
        json!({}),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn cancel_during_the_gate_rolls_back() {
    let data = tempfile::tempdir().expect("data");
    let project = tempfile::tempdir().expect("project");
    make_project(project.path(), false);
    write(
        project.path(),
        "src/slow.test.mjs",
        "import test from 'node:test';\n\ntest('slow', () => new Promise((r) => setTimeout(r, 20000)));\n",
    );
    git(project.path(), &["add", "-A"]);
    git(project.path(), &["commit", "-qm", "slow test"]);
    let (_g, client, base) = start_server(data.path()).await;
    let id = link(&client, &base, project.path()).await;
    let before = snapshot(project.path());
    let (_, scan) = post(
        &client,
        format!("{base}/api/links/{id}/organise/scan"),
        json!({}),
    )
    .await;
    let (status, _) = post(
        &client,
        format!("{base}/api/links/{id}/organise/apply"),
        json!({ "base": scan["git"]["base"], "moves": [{ "from": "tests/table.test.mjs", "to": "src/table.test.mjs" }] }),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    // Wait until the gate is running, then cancel.
    for _ in 0..100 {
        let job: Value = client
            .get(format!("{base}/api/links/{id}/organise/apply"))
            .send()
            .await
            .expect("status")
            .json()
            .await
            .expect("body");
        if job["step"] == 3 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let (status, _) = post(
        &client,
        format!("{base}/api/links/{id}/organise/cancel"),
        json!({}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let job = wait_done(&client, &base, &id).await;
    assert_eq!(job["state"], "cancelled", "{job}");
    assert_eq!(snapshot(project.path()), before);
    let (status, _) = post(
        &client,
        format!("{base}/api/links/{id}/organise/cancel"),
        json!({}),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
}
