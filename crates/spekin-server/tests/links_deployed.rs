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

/// A local test site: `/ok` answers 200 at once, `/slow` answers 200 after 3.2 s, `/error` 500,
/// `/moved` 301. It counts every request, so a test can prove no check ran unasked.
async fn test_site() -> (String, std::sync::Arc<std::sync::atomic::AtomicUsize>) {
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind test site");
    let addr = listener.local_addr().expect("site addr");
    let hits = Arc::new(AtomicUsize::new(0));
    let counter = hits.clone();
    tokio::spawn(async move {
        loop {
            let Ok((mut socket, _)) = listener.accept().await else {
                return;
            };
            counter.fetch_add(1, Ordering::SeqCst);
            tokio::spawn(async move {
                let mut buf = [0u8; 2048];
                let n = socket.read(&mut buf).await.unwrap_or(0);
                let request = String::from_utf8_lossy(&buf[..n]).into_owned();
                let path = request.split_whitespace().nth(1).unwrap_or("/").to_string();
                let head = match path.as_str() {
                    "/ok" => "200 OK",
                    "/slow" => {
                        tokio::time::sleep(Duration::from_millis(3_200)).await;
                        "200 OK"
                    }
                    "/moved" => "301 Moved Permanently\r\nLocation: /error",
                    _ => "500 Internal Server Error",
                };
                let reply =
                    format!("HTTP/1.1 {head}\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok");
                let _ = socket.write_all(reply.as_bytes()).await;
                let _ = socket.shutdown().await;
            });
        }
    });
    (format!("http://{addr}"), hits)
}

async fn set_url(client: &reqwest::Client, base: &str, id: &str, url: &str) -> Value {
    let resp = client
        .patch(format!("{base}/api/links/{id}"))
        .json(
            &json!({ "hosting": { "provider": "", "url": url, "status": "", "last_checked": "" } }),
        )
        .send()
        .await
        .expect("patch request");
    assert_eq!(resp.status(), StatusCode::OK, "patch failed");
    resp.json().await.expect("patch body")
}

async fn check(client: &reqwest::Client, base: &str, id: &str) -> (StatusCode, Value) {
    let resp = client
        .post(format!("{base}/api/links/{id}/live/check"))
        .send()
        .await
        .expect("check request");
    let status = resp.status();
    (status, resp.json().await.expect("check body"))
}

/// Ticket 03: the owner's address, a check only when asked, and up, slow, down or not set.
#[tokio::test]
async fn the_live_site_is_checked_only_when_asked_and_reads_up_slow_down_or_not_set() {
    use std::sync::atomic::Ordering;
    let data = tempfile::TempDir::new().expect("data temp dir");
    let project = tempfile::TempDir::new().expect("project temp dir");
    make_repo(project.path());
    let (site, hits) = test_site().await;
    let (_server, client, base) = start_server(data.path()).await;
    let id = link(&client, &base, project.path()).await;

    // No address: "not set", never down, and nothing is requested.
    let (status, hosting) = check(&client, &base, &id).await;
    assert_eq!(status, StatusCode::OK, "{hosting}");
    assert_eq!(hosting["status"], "not_set", "{hosting}");

    // Setting the address, opening the project and listing links never run a check.
    let body = set_url(&client, &base, &id, &format!("{site}/ok")).await;
    assert_eq!(
        body["entry"]["link"]["hosting"]["url_by_owner"], true,
        "{body}"
    );
    get_json(&client, &format!("{base}/api/links/{id}")).await;
    get_json(&client, &format!("{base}/api/links")).await;
    assert_eq!(hits.load(Ordering::SeqCst), 0, "a check ran unasked");

    let (_, hosting) = check(&client, &base, &id).await;
    assert_eq!(hosting["status"], "up", "{hosting}");
    assert!(
        hosting["response_ms"].as_i64().unwrap_or(-1) >= 0,
        "{hosting}"
    );
    assert!(
        hosting["last_checked"]
            .as_str()
            .is_some_and(|s| s.ends_with(" GMT")),
        "{hosting}"
    );
    assert_eq!(hits.load(Ordering::SeqCst), 1);
    // The result is stored on the record.
    let (_, body) = get_json(&client, &format!("{base}/api/links/{id}")).await;
    assert_eq!(body["entry"]["link"]["hosting"]["status"], "up", "{body}");

    // A 3xx answer counts as up; the redirect is not followed (one request only).
    set_url(&client, &base, &id, &format!("{site}/moved")).await;
    let (_, hosting) = check(&client, &base, &id).await;
    assert_eq!(hosting["status"], "up", "{hosting}");
    assert_eq!(hits.load(Ordering::SeqCst), 2);

    set_url(&client, &base, &id, &format!("{site}/error")).await;
    let (_, hosting) = check(&client, &base, &id).await;
    assert_eq!(hosting["status"], "down", "{hosting}");

    set_url(&client, &base, &id, &format!("{site}/slow")).await;
    let (_, hosting) = check(&client, &base, &id).await;
    assert_eq!(hosting["status"], "slow", "{hosting}");
    assert!(
        hosting["response_ms"].as_i64().unwrap_or(0) > 3_000,
        "{hosting}"
    );

    // Nothing listens on this port: down.
    let closed = format!("http://127.0.0.1:{}/", free_port());
    set_url(&client, &base, &id, &closed).await;
    let (_, hosting) = check(&client, &base, &id).await;
    assert_eq!(hosting["status"], "down", "{hosting}");
    assert_eq!(hosting["response_ms"], 0, "{hosting}");

    // Not a web address: refused, nothing stored as down.
    set_url(&client, &base, &id, "ftp://example.invalid/").await;
    let (status, body) = check(&client, &base, &id).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    assert_eq!(body["code"], "invalid_site_address", "{body}");
}

/// Ticket 03: an address the owner set is never replaced by a detected one; a detected one fills
/// the field only while the owner has set none.
#[tokio::test]
async fn the_owners_address_wins_over_a_detected_one() {
    let data = tempfile::TempDir::new().expect("data temp dir");
    let project = tempfile::TempDir::new().expect("project temp dir");
    make_repo(project.path());
    std::fs::write(project.path().join("CNAME"), "detected.example\n").expect("write cname");
    let (_server, client, base) = start_server(data.path()).await;
    let id = link(&client, &base, project.path()).await;
    let (_, body) = get_json(&client, &format!("{base}/api/links/{id}")).await;
    assert_eq!(
        body["entry"]["link"]["hosting"]["url"], "https://detected.example",
        "{body}"
    );

    set_url(&client, &base, &id, "https://mine.example").await;
    link(&client, &base, project.path()).await; // refresh: the CNAME is read again
    let (_, body) = get_json(&client, &format!("{base}/api/links/{id}")).await;
    assert_eq!(
        body["entry"]["link"]["hosting"]["url"], "https://mine.example",
        "{body}"
    );
    assert_eq!(
        body["entry"]["link"]["hosting"]["url_by_owner"], true,
        "{body}"
    );

    // Clearing the owner's address hands the field back to detection on the next refresh.
    set_url(&client, &base, &id, "").await;
    link(&client, &base, project.path()).await;
    let (_, body) = get_json(&client, &format!("{base}/api/links/{id}")).await;
    assert_eq!(
        body["entry"]["link"]["hosting"]["url"], "https://detected.example",
        "{body}"
    );
}

/// Ticket 04: the owner's override survives a re-check and a restart, and clearing it shows the
/// last measured result again.
#[tokio::test]
async fn an_override_survives_a_recheck_and_a_restart_until_cleared() {
    let data = tempfile::TempDir::new().expect("data temp dir");
    let project = tempfile::TempDir::new().expect("project temp dir");
    make_repo(project.path());
    let (site, _hits) = test_site().await;
    let (server, client, base) = start_server(data.path()).await;
    let id = link(&client, &base, project.path()).await;
    set_url(&client, &base, &id, &format!("{site}/error")).await;
    let (_, hosting) = check(&client, &base, &id).await;
    assert_eq!(hosting["status"], "down", "{hosting}");

    let override_url = format!("{base}/api/links/{id}/live/override");
    let resp = client
        .put(&override_url)
        .json(&json!({ "status": "up" }))
        .send()
        .await
        .expect("override request");
    assert_eq!(resp.status(), StatusCode::OK);
    let view: Value = resp.json().await.expect("override body");
    assert_eq!(
        view,
        json!({ "status": "up", "overridden": true, "measured": "down" })
    );

    // A value the owner cannot choose is refused.
    let resp = client
        .put(&override_url)
        .json(&json!({ "status": "not_set" }))
        .send()
        .await
        .expect("bad override request");
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
    let body: Value = resp.json().await.expect("refusal body");
    assert_eq!(body["code"], "invalid_site_status", "{body}");

    // A re-check measures again but never touches the override.
    let (_, hosting) = check(&client, &base, &id).await;
    assert_eq!(hosting["status"], "down", "{hosting}");
    assert_eq!(hosting["override_status"], "up", "{hosting}");

    // A restart: the override is on the record, not in memory.
    drop(server);
    let (_server, client, base) = start_server(data.path()).await;
    let (_, body) = get_json(&client, &format!("{base}/api/links/{id}")).await;
    assert_eq!(
        body["entry"]["link"]["hosting"]["override_status"], "up",
        "{body}"
    );

    let resp = client
        .delete(format!("{base}/api/links/{id}/live/override"))
        .send()
        .await
        .expect("clear request");
    assert_eq!(resp.status(), StatusCode::OK);
    let view: Value = resp.json().await.expect("clear body");
    assert_eq!(
        view,
        json!({ "status": "down", "overridden": false, "measured": "down" })
    );
}

/// A bare repository in `remote` as `origin` of `dir`, with `main` pushed and tracking it.
fn add_upstream(dir: &Path, remote: &Path) {
    git(remote, &["init", "-q", "--bare", "-b", "main"]);
    git(dir, &["remote", "add", "origin", &remote.to_string_lossy()]);
    git(dir, &["push", "-q", "-u", "origin", "main"]);
}

/// Ticket 05: one read gives site status (with the override flag), latest release, last push
/// (the newest commit time on the upstream branch) and uncommitted changes; nothing is missing.
#[tokio::test]
async fn the_summary_gives_every_field_or_an_explicit_empty() {
    let data = tempfile::TempDir::new().expect("data temp dir");
    let project = tempfile::TempDir::new().expect("project temp dir");
    let remote = tempfile::TempDir::new().expect("remote temp dir");
    make_repo(project.path());

    let (_server, client, base) = start_server(data.path()).await;
    let id = link(&client, &base, project.path()).await;
    let summary_url = format!("{base}/api/links/{id}/summary");

    // A repository with no upstream, no release and no address.
    let (status, s) = get_json(&client, &summary_url).await;
    assert_eq!(status, StatusCode::OK, "{s}");
    assert_eq!(
        s,
        json!({
            "present": true,
            "current_stage": "planning",
            "site": { "status": "not_set", "overridden": false, "measured": "" },
            "site_url": "",
            "latest_release": null,
            "last_push": null,
            "uncommitted": 0,
        })
    );

    // Pushed once (2026-12-01T10:00:00Z), then a later local commit that is not pushed, a
    // release, a changed file, and an override.
    add_upstream(project.path(), remote.path());
    std::fs::write(project.path().join("later.txt"), "later\n").expect("write");
    git(project.path(), &["add", "-A"]);
    git_at(
        project.path(),
        &["commit", "-q", "-m", "not pushed"],
        "2026-12-05T10:00:00Z",
    );
    git(project.path(), &["tag", "v1.0.0"]);
    std::fs::write(project.path().join("dirty.txt"), "dirty\n").expect("write");
    set_url(&client, &base, &id, "https://site.example").await;
    client
        .put(format!("{base}/api/links/{id}/live/override"))
        .json(&json!({ "status": "down" }))
        .send()
        .await
        .expect("override");

    let (_, s) = get_json(&client, &summary_url).await;
    assert_eq!(s["present"], true, "{s}");
    assert_eq!(s["latest_release"]["tag"], "v1.0.0", "{s}");
    assert_eq!(
        s["last_push"], 1_796_119_200,
        "last push is the upstream's newest commit: {s}"
    );
    assert_eq!(s["uncommitted"], 1, "{s}");
    assert_eq!(s["site"]["status"], "down", "{s}");
    assert_eq!(s["site"]["overridden"], true, "{s}");
    assert_eq!(s["site_url"], "https://site.example", "{s}");

    // The folder has gone: still one answer, with the git fields explicitly empty.
    let gone = tempfile::TempDir::new().expect("gone temp dir");
    let gone_dir = gone.path().join("gone-project");
    std::fs::create_dir(&gone_dir).expect("mkdir");
    let gone_id = link(&client, &base, &gone_dir).await;
    std::fs::remove_dir(&gone_dir).expect("remove");
    let (status, s) = get_json(&client, &format!("{base}/api/links/{gone_id}/summary")).await;
    assert_eq!(status, StatusCode::OK, "{s}");
    assert_eq!(s["present"], false, "{s}");
    assert_eq!(s["latest_release"], Value::Null, "{s}");
    assert_eq!(s["last_push"], Value::Null, "{s}");
    assert_eq!(s["uncommitted"], Value::Null, "{s}");
    assert_eq!(s["site"]["status"], "not_set", "{s}");
}

async fn push(
    client: &reqwest::Client,
    base: &str,
    id: &str,
    branch: &str,
    ahead: i64,
) -> (StatusCode, Value) {
    let resp = client
        .post(format!("{base}/api/links/{id}/git/push"))
        .json(&json!({ "branch": branch, "ahead": ahead }))
        .send()
        .await
        .expect("push request");
    let status = resp.status();
    (status, resp.json().await.expect("push body"))
}

/// The ref a bare remote holds for `branch`, or `None`.
fn remote_ref(remote: &Path, refname: &str) -> Option<String> {
    let out = Command::new("git")
        .args(["rev-parse", "--verify", "-q", refname])
        .current_dir(remote)
        .output()
        .expect("rev-parse");
    out.status
        .success()
        .then(|| String::from_utf8_lossy(&out.stdout).trim().to_string())
}

/// Ticket 06: no upstream is refused with a reason and nothing is pushed; a stale confirm asks
/// again; a confirmed push sends the current branch only (no other branch, no tag) to its own
/// upstream.
#[tokio::test]
async fn a_push_goes_only_when_confirmed_and_only_to_the_current_branch_upstream() {
    let data = tempfile::TempDir::new().expect("data temp dir");
    let project = tempfile::TempDir::new().expect("project temp dir");
    let remote = tempfile::TempDir::new().expect("remote temp dir");
    make_repo(project.path());
    let (_server, client, base) = start_server(data.path()).await;
    let id = link(&client, &base, project.path()).await;

    // No upstream: refused with a reason, and the status no longer reads git's error as a name.
    let (_, status) = get_json(&client, &format!("{base}/api/links/{id}/git")).await;
    assert_eq!(status["upstream"], "", "{status}");
    let (code, body) = push(&client, &base, &id, "main", 0).await;
    assert_eq!(code, StatusCode::CONFLICT, "{body}");
    assert_eq!(body["code"], "no_upstream", "{body}");

    add_upstream(project.path(), remote.path());
    let pushed_before = remote_ref(remote.path(), "refs/heads/main");
    for n in 0..2 {
        std::fs::write(project.path().join(format!("f{n}.txt")), "x\n").expect("write");
        git(project.path(), &["add", "-A"]);
        git(project.path(), &["commit", "-q", "-m", &format!("c{n}")]);
    }
    git(project.path(), &["tag", "-a", "v9.9.9", "-m", "local only"]);
    git(project.path(), &["branch", "side"]);
    let (_, status) = get_json(&client, &format!("{base}/api/links/{id}/git")).await;
    assert_eq!(status["upstream"], "origin/main", "{status}");
    assert_eq!(status["ahead"], 2, "{status}");

    // The prompt showed 1 commit, the folder has 2: ask again, push nothing.
    let (code, body) = push(&client, &base, &id, "main", 1).await;
    assert_eq!(code, StatusCode::CONFLICT, "{body}");
    assert_eq!(body["code"], "push_confirm_stale", "{body}");
    assert_eq!(body["ahead"], 2, "{body}");
    assert_eq!(body["branch"], "main", "{body}");
    assert_eq!(remote_ref(remote.path(), "refs/heads/main"), pushed_before);

    // Confirmed: main goes to its upstream, and nothing else does.
    let (code, body) = push(&client, &base, &id, "main", 2).await;
    assert_eq!(code, StatusCode::OK, "{body}");
    assert_eq!(body["ok"], true, "{body}");
    let head = git(project.path(), &["rev-parse", "HEAD"]);
    assert_eq!(remote_ref(remote.path(), "refs/heads/main"), Some(head));
    assert_eq!(
        remote_ref(remote.path(), "refs/heads/side"),
        None,
        "another branch was pushed"
    );
    assert_eq!(
        remote_ref(remote.path(), "refs/tags/v9.9.9"),
        None,
        "a tag was pushed"
    );

    // Nothing left to push.
    let (code, body) = push(&client, &base, &id, "main", 0).await;
    assert_eq!(code, StatusCode::CONFLICT, "{body}");
    assert_eq!(body["code"], "nothing_to_push", "{body}");
}

/// Ticket 06: a rejected (non-fast-forward) push is reported and never retried with force: the
/// remote keeps the commit someone else pushed.
#[tokio::test]
async fn a_rejected_push_is_reported_and_never_forced() {
    let data = tempfile::TempDir::new().expect("data temp dir");
    let project = tempfile::TempDir::new().expect("project temp dir");
    let remote = tempfile::TempDir::new().expect("remote temp dir");
    let other = tempfile::TempDir::new().expect("other clone temp dir");
    make_repo(project.path());
    add_upstream(project.path(), remote.path());

    // Someone else pushes first.
    git(
        other.path(),
        &["clone", "-q", &remote.path().to_string_lossy(), "."],
    );
    std::fs::write(other.path().join("theirs.txt"), "theirs\n").expect("write");
    git(other.path(), &["add", "-A"]);
    git(other.path(), &["commit", "-q", "-m", "theirs"]);
    git(other.path(), &["push", "-q", "origin", "main"]);
    let theirs = remote_ref(remote.path(), "refs/heads/main");

    std::fs::write(project.path().join("mine.txt"), "mine\n").expect("write");
    git(project.path(), &["add", "-A"]);
    git(project.path(), &["commit", "-q", "-m", "mine"]);

    let (_server, client, base) = start_server(data.path()).await;
    let id = link(&client, &base, project.path()).await;
    let (code, body) = push(&client, &base, &id, "main", 1).await;
    assert_eq!(code, StatusCode::OK, "{body}");
    assert_eq!(body["ok"], false, "{body}");
    let output = body["output"].as_str().unwrap_or_default();
    assert!(output.contains("rejected"), "{body}");
    assert_eq!(
        remote_ref(remote.path(), "refs/heads/main"),
        theirs,
        "the remote was rewritten"
    );
}

async fn relink(
    client: &reqwest::Client,
    base: &str,
    id: &str,
    path: &Path,
) -> (StatusCode, Value) {
    let resp = client
        .post(format!("{base}/api/links/{id}/relink"))
        .json(&json!({ "path": path.to_string_lossy() }))
        .send()
        .await
        .expect("relink request");
    let status = resp.status();
    (status, resp.json().await.expect("relink body"))
}

/// Ticket 07: a folder that moved is "not found" until the owner relinks it; Relink keeps the id,
/// the stage, the hosting and the history, and accepts only a folder of the same repository.
#[tokio::test]
async fn relink_points_a_moved_project_at_its_new_folder_and_keeps_everything() {
    let data = tempfile::TempDir::new().expect("data temp dir");
    let home = tempfile::TempDir::new().expect("home temp dir");
    let old_dir = home.path().join("demo-app");
    std::fs::create_dir(&old_dir).expect("mkdir");
    make_repo(&old_dir);
    git(&old_dir, &["tag", "v1.0"]);

    let (_server, client, base) = start_server(data.path()).await;
    let id = link(&client, &base, &old_dir).await;
    set_url(&client, &base, &id, "https://demo.example").await;
    let (_, before) = get_json(&client, &format!("{base}/api/links/{id}")).await;
    assert_eq!(
        before["entry"]["link"]["current_stage"], "deploy",
        "{before}"
    );

    // The folder moves: the project says so, and reads refuse with folder_not_found.
    let new_dir = home.path().join("moved").join("demo-app-renamed");
    std::fs::create_dir_all(new_dir.parent().expect("parent")).expect("mkdir");
    std::fs::rename(&old_dir, &new_dir).expect("move the folder");
    let (_, body) = get_json(&client, &format!("{base}/api/links/{id}")).await;
    assert_eq!(body["entry"]["present"], false, "{body}");
    let (status, body) = get_json(&client, &format!("{base}/api/links/{id}/files")).await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(body["code"], "folder_not_found", "{body}");

    // Another repository is refused with a reason, and the record is unchanged.
    let other = tempfile::TempDir::new().expect("other temp dir");
    git_at(
        other.path(),
        &["init", "-q", "-b", "main"],
        "2026-12-01T10:00:00Z",
    );
    std::fs::write(other.path().join("x.txt"), "x\n").expect("write");
    git(other.path(), &["add", "-A"]);
    git_at(
        other.path(),
        &["commit", "-q", "-m", "other"],
        "2026-11-01T10:00:00Z",
    );
    let (status, body) = relink(&client, &base, &id, other.path()).await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(body["code"], "not_same_repo", "{body}");

    // A path that is not a folder.
    let (status, body) = relink(&client, &base, &id, &home.path().join("nowhere")).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    assert_eq!(body["code"], "folder_not_found", "{body}");

    // The same repository at its new place: same id, present again, everything kept.
    let (status, body) = relink(&client, &base, &id, &new_dir).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let link_after = &body["entry"]["link"];
    assert_eq!(body["entry"]["present"], true, "{body}");
    assert_eq!(link_after["id"], id.as_str(), "{body}");
    let canonical = std::fs::canonicalize(&new_dir).expect("canonical");
    assert_eq!(
        link_after["path"],
        canonical.to_string_lossy().as_ref(),
        "{body}"
    );
    assert_eq!(link_after["current_stage"], "deploy", "{body}");
    assert_eq!(
        link_after["hosting"]["url"], "https://demo.example",
        "{body}"
    );
    assert_eq!(
        link_after["audit"], before["entry"]["link"]["audit"],
        "{body}"
    );
    assert_eq!(
        link_after["created_at"], before["entry"]["link"]["created_at"],
        "{body}"
    );
    let (status, _) = get_json(&client, &format!("{base}/api/links/{id}/files")).await;
    assert_eq!(status, StatusCode::OK);

    // Refreshing the relinked folder (linking its new path again) is the same link, not a new one.
    assert_eq!(link(&client, &base, &new_dir).await, id);
    let (_, list) = get_json(&client, &format!("{base}/api/links")).await;
    assert_eq!(list["links"].as_array().map(Vec::len), Some(1), "{list}");

    // A folder another link already points at is refused.
    let second = tempfile::TempDir::new().expect("second temp dir");
    git(
        second.path(),
        &["clone", "-q", &new_dir.to_string_lossy(), "."],
    );
    let second_id = link(&client, &base, second.path()).await;
    assert_ne!(second_id, id);
    let (status, body) = relink(&client, &base, &id, second.path()).await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(body["code"], "path_already_linked", "{body}");
}

/// Ticket 07 (owner, 12 Dec 2026): a plain folder that is not a git repository can be relinked,
/// and relinking a repository's link to a plain folder keeps the repository it knew.
#[tokio::test]
async fn relink_accepts_a_plain_folder() {
    let data = tempfile::TempDir::new().expect("data temp dir");
    let home = tempfile::TempDir::new().expect("home temp dir");
    let old_dir = home.path().join("notes");
    std::fs::create_dir(&old_dir).expect("mkdir");
    std::fs::write(old_dir.join("plan.md"), "# plan\n").expect("write");
    let (_server, client, base) = start_server(data.path()).await;
    let id = link(&client, &base, &old_dir).await;

    let new_dir = home.path().join("notes-moved");
    std::fs::rename(&old_dir, &new_dir).expect("move the folder");
    let (status, body) = relink(&client, &base, &id, &new_dir).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["entry"]["present"], true, "{body}");
    assert_eq!(body["entry"]["link"]["id"], id.as_str(), "{body}");
    assert_eq!(body["entry"]["link"]["repo_roots"], json!([]), "{body}");

    // A repository's link relinked to a plain folder: accepted, and the known repository stays.
    let repo = home.path().join("app");
    std::fs::create_dir(&repo).expect("mkdir");
    make_repo(&repo);
    let root = git(&repo, &["rev-list", "--max-parents=0", "HEAD"]);
    let repo_id = link(&client, &base, &repo).await;
    let plain = tempfile::TempDir::new().expect("plain temp dir");
    let (status, body) = relink(&client, &base, &repo_id, plain.path()).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["entry"]["link"]["repo_roots"], json!([root]), "{body}");
}

/// Ticket 07 (owner, 12 Dec 2026): an old link that never recorded its repository accepts the
/// new folder and records its repository from then on.
#[tokio::test]
async fn relink_of_an_old_link_records_the_new_folders_repository() {
    let data = tempfile::TempDir::new().expect("data temp dir");
    let home = tempfile::TempDir::new().expect("home temp dir");
    let old_dir = home.path().join("legacy");
    std::fs::create_dir(&old_dir).expect("mkdir");
    make_repo(&old_dir);
    let root = git(&old_dir, &["rev-list", "--max-parents=0", "HEAD"]);

    let (server, client, base) = start_server(data.path()).await;
    let id = link(&client, &base, &old_dir).await;
    drop(server);
    // Make it an old record: written before `repo_roots` existed.
    let record_path = data.path().join("links").join(format!("{id}.json"));
    let mut record: Value =
        serde_json::from_str(&std::fs::read_to_string(&record_path).expect("read record"))
            .expect("record json");
    record.as_object_mut().expect("object").remove("repo_roots");
    std::fs::write(&record_path, record.to_string()).expect("write record");
    // The folder moves before the link is opened again, so it never learns its repository.
    let new_dir = home.path().join("legacy-moved");
    std::fs::rename(&old_dir, &new_dir).expect("move the folder");

    let (_server, client, base) = start_server(data.path()).await;
    let (_, before) = get_json(&client, &format!("{base}/api/links/{id}")).await;
    assert_eq!(before["entry"]["link"]["repo_roots"], json!([]), "{before}");
    let (status, body) = relink(&client, &base, &id, &new_dir).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["entry"]["link"]["repo_roots"], json!([root]), "{body}");

    // From now on another repository is refused.
    let other = tempfile::TempDir::new().expect("other temp dir");
    git(other.path(), &["init", "-q", "-b", "main"]);
    std::fs::write(other.path().join("x.txt"), "x\n").expect("write");
    git(other.path(), &["add", "-A"]);
    git_at(
        other.path(),
        &["commit", "-q", "-m", "other"],
        "2026-11-01T10:00:00Z",
    );
    let (status, body) = relink(&client, &base, &id, other.path()).await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(body["code"], "not_same_repo", "{body}");
}
