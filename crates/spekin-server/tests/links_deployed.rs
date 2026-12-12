//! Linked projects reaching Deployed (IMP-76 to IMP-82): releases from tags, the forward-only
//! stage move, the live site check, the push guard and Relink, each driven over HTTP against the
//! real server binary and a git repository the test makes in a temp dir. No git internals are
//! mocked: every fixture is made with the `git` command itself.
//!
//! As in `links.rs`, the registry is read from `$SPEKIN_DATA`, so the server runs as a child
//! process with its own environment.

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

/// Run git in `dir` with a fixed identity and fixed dates, and fail the test if it fails.
fn git(dir: &Path, args: &[&str]) -> String {
    git_at(dir, args, "2026-12-01T10:00:00Z")
}

/// Run git in `dir` with the author, committer and tagger date set to `date`.
fn git_at(dir: &Path, args: &[&str], date: &str) -> String {
    let out = Command::new("git")
        .args(args)
        .current_dir(dir)
        .env("GIT_AUTHOR_NAME", "Fixture")
        .env("GIT_AUTHOR_EMAIL", "fixture@example.invalid")
        .env("GIT_COMMITTER_NAME", "Fixture")
        .env("GIT_COMMITTER_EMAIL", "fixture@example.invalid")
        .env("GIT_AUTHOR_DATE", date)
        .env("GIT_COMMITTER_DATE", date)
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .output()
        .expect("run git");
    assert!(
        out.status.success(),
        "git {args:?} failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

/// A fresh repository on branch `main` with one commit.
fn make_repo(dir: &Path) {
    git(dir, &["init", "-q", "-b", "main"]);
    std::fs::write(dir.join("README.md"), "# Fixture\n").expect("write readme");
    git(dir, &["add", "-A"]);
    git(dir, &["commit", "-q", "-m", "first"]);
}

/// Link `dir` through the API and return the link id.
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

async fn get_json(client: &reqwest::Client, url: &str) -> (StatusCode, Value) {
    let resp = client.get(url).send().await.expect("get request");
    let status = resp.status();
    (status, resp.json().await.expect("json body"))
}

/// Ticket 01: only vX.Y and vX.Y.Z tags are releases, newest version first, with the tag's date,
/// commit and (for an annotated tag) notes.
#[tokio::test]
async fn releases_come_from_version_tags_newest_first() {
    let data = tempfile::TempDir::new().expect("data temp dir");
    let project = tempfile::TempDir::new().expect("project temp dir");
    make_repo(project.path());
    let first = git(project.path(), &["rev-parse", "HEAD"]);
    git_at(
        project.path(),
        &["tag", "-a", "v1.2", "-m", "First cut\n\nWhat went out."],
        "2026-12-02T10:00:00Z",
    );
    git(project.path(), &["tag", "v1.2-beta"]);
    git(project.path(), &["tag", "release-1"]);
    git(project.path(), &["tag", "1.2.3"]);
    std::fs::write(project.path().join("app.txt"), "two\n").expect("write");
    git(project.path(), &["add", "-A"]);
    git_at(
        project.path(),
        &["commit", "-q", "-m", "second"],
        "2026-12-03T10:00:00Z",
    );
    let second = git(project.path(), &["rev-parse", "HEAD"]);
    git(project.path(), &["tag", "v1.10.0"]);

    let (_server, client, base) = start_server(data.path()).await;
    let id = link(&client, &base, project.path()).await;

    let (status, body) = get_json(&client, &format!("{base}/api/links/{id}/releases")).await;
    assert_eq!(status, StatusCode::OK, "releases: {body}");
    let releases = body["releases"].as_array().expect("releases array");
    let names: Vec<&str> = releases.iter().filter_map(|r| r["tag"].as_str()).collect();
    assert_eq!(names, ["v1.10.0", "v1.2"], "releases: {body}");

    // A lightweight tag: the commit's date, no notes.
    assert_eq!(releases[0]["commit"], second.as_str(), "releases: {body}");
    assert_eq!(releases[0]["notes"], "", "releases: {body}");
    assert_eq!(releases[0]["date"], 1_796_292_000, "releases: {body}");
    // An annotated tag: the commit it points at (not the tag object), its own date and message.
    assert_eq!(releases[1]["commit"], first.as_str(), "releases: {body}");
    assert_eq!(releases[1]["date"], 1_796_205_600, "releases: {body}");
    assert_eq!(
        releases[1]["notes"], "First cut\n\nWhat went out.",
        "releases: {body}"
    );
}

/// Ticket 01: a folder that is not a git repository has no releases, and a folder that has gone
/// answers 409 `folder_not_found`, like the other folder reads.
#[tokio::test]
async fn releases_of_a_plain_folder_are_empty_and_a_missing_folder_is_a_conflict() {
    let data = tempfile::TempDir::new().expect("data temp dir");
    let plain = tempfile::TempDir::new().expect("plain temp dir");
    std::fs::write(plain.path().join("notes.md"), "plain\n").expect("write");
    let gone = tempfile::TempDir::new().expect("gone temp dir");
    let gone_dir = gone.path().join("gone-project");
    std::fs::create_dir(&gone_dir).expect("mkdir");

    let (_server, client, base) = start_server(data.path()).await;
    let plain_id = link(&client, &base, plain.path()).await;
    let (status, body) = get_json(&client, &format!("{base}/api/links/{plain_id}/releases")).await;
    assert_eq!(status, StatusCode::OK, "plain releases: {body}");
    assert_eq!(body["releases"], json!([]), "plain releases: {body}");

    let gone_id = link(&client, &base, &gone_dir).await;
    std::fs::remove_dir(&gone_dir).expect("remove the folder");
    let (status, body) = get_json(&client, &format!("{base}/api/links/{gone_id}/releases")).await;
    assert_eq!(status, StatusCode::CONFLICT, "gone releases: {body}");
    assert_eq!(body["code"], "folder_not_found", "gone releases: {body}");
}

/// Ticket 02: opening (GET) or refreshing (POST the same path again) a linked project with at least
/// one release moves it into `deploy` once, with one audit entry, and never back.
#[tokio::test]
async fn the_first_release_moves_the_project_into_deploy_forward_only() {
    let data = tempfile::TempDir::new().expect("data temp dir");
    let project = tempfile::TempDir::new().expect("project temp dir");
    make_repo(project.path());

    let (_server, client, base) = start_server(data.path()).await;
    let id = link(&client, &base, project.path()).await;
    let detail_url = format!("{base}/api/links/{id}");

    // No release: the project stays where new links start.
    let (status, body) = get_json(&client, &detail_url).await;
    assert_eq!(status, StatusCode::OK, "detail: {body}");
    assert_eq!(body["entry"]["link"]["current_stage"], "planning", "{body}");
    assert_eq!(
        body["entry"]["link"]["audit"]["entries"],
        json!([]),
        "{body}"
    );

    // A tag that is not a release moves nothing.
    git(project.path(), &["tag", "v1.0-rc1"]);
    let (_, body) = get_json(&client, &detail_url).await;
    assert_eq!(body["entry"]["link"]["current_stage"], "planning", "{body}");

    // The first release: opening the project moves it into deploy with one audit entry.
    git(project.path(), &["tag", "v1.0"]);
    let (_, body) = get_json(&client, &detail_url).await;
    assert_eq!(body["entry"]["link"]["current_stage"], "deploy", "{body}");
    let entries = body["entry"]["link"]["audit"]["entries"]
        .as_array()
        .expect("audit entries");
    assert_eq!(entries.len(), 1, "{body}");
    assert_eq!(entries[0]["action"], "stage_move", "{body}");
    assert_eq!(entries[0]["revision"], "v1.0", "{body}");

    // Opening it again and refreshing it write nothing more.
    let (_, body) = get_json(&client, &detail_url).await;
    assert_eq!(
        body["entry"]["link"]["audit"]["entries"]
            .as_array()
            .map(Vec::len),
        Some(1),
        "{body}"
    );
    link(&client, &base, project.path()).await;

    // Deleting the tag never moves the project back, through the detail or the list.
    git(project.path(), &["tag", "-d", "v1.0"]);
    let (_, body) = get_json(&client, &detail_url).await;
    assert_eq!(body["entry"]["link"]["current_stage"], "deploy", "{body}");
    assert_eq!(
        body["entry"]["link"]["audit"]["entries"]
            .as_array()
            .map(Vec::len),
        Some(1),
        "{body}"
    );
    let (_, list) = get_json(&client, &format!("{base}/api/links")).await;
    assert_eq!(
        list["links"][0]["link"]["current_stage"], "deploy",
        "{list}"
    );
}

/// Ticket 02: refreshing (linking the same folder again) is the other way a release is noticed.
#[tokio::test]
async fn refreshing_a_released_project_moves_it_into_deploy() {
    let data = tempfile::TempDir::new().expect("data temp dir");
    let project = tempfile::TempDir::new().expect("project temp dir");
    make_repo(project.path());
    let (_server, client, base) = start_server(data.path()).await;
    link(&client, &base, project.path()).await;
    git(project.path(), &["tag", "-a", "v0.1.0", "-m", "first"]);
    let resp = client
        .post(format!("{base}/api/links"))
        .json(&json!({ "path": project.path().to_string_lossy() }))
        .send()
        .await
        .expect("refresh request");
    let body: Value = resp.json().await.expect("refresh body");
    assert_eq!(body["entry"]["link"]["current_stage"], "deploy", "{body}");
    assert_eq!(
        body["entry"]["link"]["audit"]["entries"]
            .as_array()
            .map(Vec::len),
        Some(1),
        "{body}"
    );
}
