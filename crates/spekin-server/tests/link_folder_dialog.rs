//! The Link a folder dialog's helpers (owner, 12 Dec 2026): the names offered for a folder
//! (`GET /api/folders/suggest-name`) and the computer's own folder dialog (`/api/folders/pick`),
//! driven over HTTP against the real server binary. The dialog itself is replaced by a stub
//! program through `SPEKIN_FOLDER_PICKER`, so the test never opens a window.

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

/// Start the real server binary with a fresh data root and the given folder-dialog setting.
async fn start_server(data: &Path, picker: &str) -> (ServerGuard, reqwest::Client, String) {
    let port = free_port();
    let bind = format!("127.0.0.1:{port}");
    let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/meranti-yard.json");
    let child = Command::new(env!("CARGO_BIN_EXE_spekin-server"))
        .env("SPEKIN_DATA", data)
        .env("SPEKIN_FIXTURE", &fixture)
        .env("SPEKIN_BIND", &bind)
        .env("SPEKIN_FOLDER_PICKER", picker)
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

fn git(dir: &Path, args: &[&str]) {
    let out = Command::new("git")
        .args(args)
        .current_dir(dir)
        .output()
        .expect("run git");
    assert!(out.status.success(), "git {args:?} failed");
}

async fn json_of(resp: reqwest::Response) -> (StatusCode, Value) {
    let status = resp.status();
    (status, resp.json().await.unwrap_or(Value::Null))
}

fn names(body: &Value) -> Vec<(String, String)> {
    body["candidates"]
        .as_array()
        .expect("candidates")
        .iter()
        .map(|c| {
            (
                c["name"].as_str().unwrap_or("").to_string(),
                c["source"].as_str().unwrap_or("").to_string(),
            )
        })
        .collect()
}

#[tokio::test]
async fn suggest_name_reads_package_json_the_git_remote_and_the_folder() {
    let data = tempfile::TempDir::new().expect("data");
    let root = tempfile::TempDir::new().expect("root");
    let project = root.path().join("Milestonium");
    std::fs::create_dir(&project).expect("mkdir");
    std::fs::write(
        project.join("package.json"),
        r#"{"name":"@yravg/mile-app"}"#,
    )
    .expect("write");
    git(&project, &["init", "-q"]);
    git(
        &project,
        &[
            "remote",
            "add",
            "origin",
            "https://github.com/yravg/yravgMilestone.git",
        ],
    );
    let (_guard, client, base) = start_server(data.path(), "off").await;
    let path = project.to_string_lossy().into_owned();
    let (status, body) = json_of(
        client
            .get(format!("{base}/api/folders/suggest-name"))
            .query(&[("path", path.as_str())])
            .send()
            .await
            .expect("send"),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["path"], json!(path));
    assert_eq!(
        names(&body),
        vec![
            ("mile-app".into(), "package.json".into()),
            ("yravgMilestone".into(), "git remote".into()),
            ("Milestonium".into(), "folder".into()),
        ]
    );

    // A plain folder offers its own name only.
    let plain = root.path().join("notes");
    std::fs::create_dir(&plain).expect("mkdir");
    let (status, body) = json_of(
        client
            .get(format!("{base}/api/folders/suggest-name"))
            .query(&[("path", plain.to_string_lossy().as_ref())])
            .send()
            .await
            .expect("send"),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(names(&body), vec![("notes".into(), "folder".into())]);

    // Not a folder, or not an absolute path: no suggestion, and no error in the console (audit F-25).
    // Link itself still refuses it (links.rs).
    for bad in ["/no/such/folder/anywhere", "relative/path", ""] {
        let (status, body) = json_of(
            client
                .get(format!("{base}/api/folders/suggest-name"))
                .query(&[("path", bad)])
                .send()
                .await
                .expect("send"),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{bad}: {body}");
        assert_eq!(body["candidates"], json!([]), "{bad}: {body}");
    }
}

#[tokio::test]
async fn the_folder_dialog_off_says_why_and_refuses() {
    let data = tempfile::TempDir::new().expect("data");
    let (_guard, client, base) = start_server(data.path(), "off").await;
    let (status, body) = json_of(
        client
            .get(format!("{base}/api/folders/pick"))
            .send()
            .await
            .expect("send"),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["available"], json!(false));
    assert!(body["reason"].as_str().unwrap_or("").contains("turned off"));
    let (status, body) = json_of(
        client
            .post(format!("{base}/api/folders/pick"))
            .send()
            .await
            .expect("send"),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_IMPLEMENTED);
    assert_eq!(body["code"], json!("picker_unavailable"));
}

#[cfg(unix)]
#[tokio::test]
async fn the_folder_dialog_answers_the_chosen_path_or_cancelled() {
    use std::os::unix::fs::PermissionsExt;
    let data = tempfile::TempDir::new().expect("data");
    let bin = tempfile::TempDir::new().expect("bin");
    let chosen = tempfile::TempDir::new().expect("chosen");
    let stub = bin.path().join("pick.sh");
    // osascript prints the POSIX path with a trailing slash; the server drops it.
    std::fs::write(
        &stub,
        format!("#!/bin/sh\necho '{}/'\n", chosen.path().display()),
    )
    .expect("stub");
    std::fs::set_permissions(&stub, std::fs::Permissions::from_mode(0o755)).expect("chmod");
    let (_guard, client, base) = start_server(data.path(), &stub.to_string_lossy()).await;
    let (status, body) = json_of(
        client
            .get(format!("{base}/api/folders/pick"))
            .send()
            .await
            .expect("send"),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["available"], json!(true));
    let (status, body) = json_of(
        client
            .post(format!("{base}/api/folders/pick"))
            .send()
            .await
            .expect("send"),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["cancelled"], json!(false));
    assert_eq!(body["path"], json!(chosen.path().to_string_lossy()));

    // Closing the dialog: osascript exits 1 ("User canceled. (-128)").
    std::fs::write(
        &stub,
        "#!/bin/sh\necho 'User canceled. (-128)' >&2\nexit 1\n",
    )
    .expect("stub");
    let (status, body) = json_of(
        client
            .post(format!("{base}/api/folders/pick"))
            .send()
            .await
            .expect("send"),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["cancelled"], json!(true));
    assert_eq!(body["path"], json!(""));
}

#[tokio::test]
async fn outgoing_lists_the_commits_push_would_send() {
    let data = tempfile::TempDir::new().expect("data");
    let root = tempfile::TempDir::new().expect("root");
    let remote = root.path().join("remote.git");
    let work = root.path().join("site");
    git(
        root.path(),
        &[
            "init",
            "-q",
            "--bare",
            "-b",
            "main",
            remote.to_str().unwrap(),
        ],
    );
    std::fs::create_dir(&work).expect("mkdir");
    let id = ["-c", "user.name=t", "-c", "user.email=t@example.com"];
    git(&work, &["init", "-q", "-b", "main"]);
    git(
        &work,
        &["remote", "add", "origin", remote.to_str().unwrap()],
    );
    std::fs::write(work.join("README.md"), "a\n").expect("write");
    git(&work, &["add", "-A"]);
    git(
        &work,
        &[id[0], id[1], id[2], id[3], "commit", "-q", "-m", "first"],
    );
    git(&work, &["push", "-q", "-u", "origin", "main"]);
    for n in ["second", "third"] {
        std::fs::write(work.join(n), n).expect("write");
        git(&work, &["add", "-A"]);
        git(
            &work,
            &[id[0], id[1], id[2], id[3], "commit", "-q", "-m", n],
        );
    }
    let (_guard, client, base) = start_server(data.path(), "off").await;
    let (status, body) = json_of(
        client
            .post(format!("{base}/api/links"))
            .json(&json!({ "path": work.to_string_lossy() }))
            .send()
            .await
            .expect("link"),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let link = body["entry"]["link"]["id"]
        .as_str()
        .expect("id")
        .to_string();
    let (status, body) = json_of(
        client
            .get(format!("{base}/api/links/{link}/git/outgoing"))
            .send()
            .await
            .expect("send"),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let subjects: Vec<&str> = body["commits"]
        .as_array()
        .expect("commits")
        .iter()
        .map(|c| c["subject"].as_str().unwrap_or(""))
        .collect();
    assert_eq!(subjects, vec!["third", "second"]);
}
