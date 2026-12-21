//! Stage chat is loopback-guarded; file edits require explicit per-message approval and stay in
//! the known project folder. A test CLI records its cwd and argv and simulates approved writes.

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

async fn start_server(
    data: &Path,
    cli: &Path,
    capture: &Path,
    args: &Path,
) -> (ServerGuard, reqwest::Client, String) {
    let port = free_port();
    let bind = format!("127.0.0.1:{port}");
    let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/meranti-yard.json");
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_spekin-server"));
    cmd.env("SPEKIN_DATA", data)
        .env("SPEKIN_FIXTURE", fixture)
        .env("SPEKIN_BIND", &bind)
        .env("SPEKIN_CHAT_BIN", cli)
        .env("SPEKIN_CHAT_TEST_CWD", capture)
        .env("SPEKIN_CHAT_TEST_ARGS", args);
    let guard = ServerGuard {
        child: cmd.spawn().expect("spawn Spekin server"),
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

#[cfg(unix)]
#[tokio::test]
async fn linked_stage_chat_runs_file_tools_inside_the_linked_folder_only() {
    use std::os::unix::fs::PermissionsExt;

    let temp = tempfile::tempdir().expect("temp dir");
    let data = temp.path().join("data");
    let folder = temp.path().join("linked-app");
    std::fs::create_dir_all(&folder).expect("create linked app");
    std::fs::write(
        folder.join("index.html"),
        "<title>Fixture</title><h1>Old</h1>",
    )
    .expect("seed board");

    let cli = temp.path().join("fake-claude");
    std::fs::write(
        &cli,
        "#!/bin/sh\nprintf '%s\\n' \"$PWD\" > \"$SPEKIN_CHAT_TEST_CWD\"\nprintf '%s\\n' \"$@\" > \"$SPEKIN_CHAT_TEST_ARGS\"\nprintf 'new file from fake agent\\n' > generated.txt\nprintf 'Updated generated.txt.'\n",
    )
    .expect("write fake CLI");
    let mut permissions = std::fs::metadata(&cli)
        .expect("fake CLI metadata")
        .permissions();
    permissions.set_mode(0o700);
    std::fs::set_permissions(&cli, permissions).expect("make fake CLI executable");
    let cwd_capture = temp.path().join("chat-cwd.txt");
    let args_capture = temp.path().join("chat-args.txt");
    let (_server, client, base) = start_server(&data, &cli, &cwd_capture, &args_capture).await;

    let linked: Value = client
        .post(format!("{base}/api/links"))
        .json(&json!({ "path": folder, "name": "Editable fixture" }))
        .send()
        .await
        .expect("create link request")
        .error_for_status()
        .expect("create link")
        .json()
        .await
        .expect("link response");
    let id = linked["entry"]["link"]["id"].as_str().expect("link id");

    let blocked = client
        .post(format!("{base}/api/chat/stage"))
        .header("origin", "https://attacker.example")
        .json(&json!({ "project_id": id, "message": "Please create generated.txt", "allow_edits": true }))
        .send()
        .await
        .expect("foreign-origin request");
    assert_eq!(blocked.status(), StatusCode::FORBIDDEN);
    assert!(
        !args_capture.exists(),
        "foreign origin must not start the CLI"
    );

    let read_only = client
        .post(format!("{base}/api/chat/stage"))
        .json(&json!({ "project_id": id, "message": "What is in this project?" }))
        .send()
        .await
        .expect("read-only stage chat request");
    assert_eq!(read_only.status(), StatusCode::OK);
    let read_only_args = std::fs::read_to_string(&args_capture).expect("captured read-only args");
    assert!(read_only_args.contains("--permission-mode\nplan\n"));
    assert!(read_only_args.contains("--tools\nRead,Glob,Grep\n"));
    assert!(read_only_args.contains("--strict-mcp-config\n"));
    assert!(!read_only_args.contains("Read,Edit,Write"));
    // The fake CLI script writes unconditionally; remove its test artifact before the approved turn.
    std::fs::remove_file(folder.join("generated.txt")).expect("remove fake read-only artifact");

    let response = client
        .post(format!("{base}/api/chat/stage"))
        .json(&json!({
            "project_id": id,
            "project_name": "Editable fixture",
            "stage": "Design",
            "message": "Please create generated.txt",
            "context": ["index.html"],
            "history": [],
            "allow_edits": true
        }))
        .send()
        .await
        .expect("stage chat request");
    assert_eq!(response.status(), StatusCode::OK);
    let answer: Value = response.json().await.expect("stage chat answer");
    assert_eq!(answer["reply"], "Updated generated.txt.");
    assert_eq!(
        std::fs::read_to_string(&cwd_capture)
            .expect("captured cwd")
            .trim(),
        folder
            .canonicalize()
            .expect("canonical folder")
            .to_string_lossy()
    );
    let args = std::fs::read_to_string(&args_capture).expect("captured args");
    assert!(args.contains("--permission-mode\nacceptEdits\n"));
    assert!(args.contains("--tools\nRead,Edit,Write,Glob,Grep\n"));
    assert!(args.contains("--strict-mcp-config\n"));
    assert!(args.contains("--setting-sources\n\n"));
    assert!(!args.contains("Bash"));
    assert_eq!(
        std::fs::read_to_string(folder.join("generated.txt")).expect("agent wrote only in link"),
        "new file from fake agent\n"
    );
    assert!(!temp.path().join("generated.txt").exists());

    let missing = client
        .post(format!("{base}/api/chat/stage"))
        .json(&json!({ "project_id": "not-a-project", "message": "create a file" }))
        .send()
        .await
        .expect("unknown project request");
    assert_eq!(missing.status(), StatusCode::NOT_FOUND);
    assert_eq!(
        std::fs::read_to_string(&args_capture).expect("CLI was not rerun"),
        args
    );
}
