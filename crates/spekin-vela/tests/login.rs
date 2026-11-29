//! The real `spekin-vela` binary against a real `spekin-cloud` on a free loopback port, driven the
//! way OpenDesign's daemon drives `vela` (card OD-C8). Fictional account only.

use std::io::{BufRead, BufReader, Write};
use std::process::{Child, Command, Stdio};
use std::sync::Arc;
use std::sync::mpsc;
use std::time::Duration;

use serde_json::Value;

const BIN: &str = env!("CARGO_BIN_EXE_spekin-vela");
const EMAIL: &str = "ana.fictional@meranti-yard.example";

fn cloud() -> String {
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async move {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let url = format!("http://{}", listener.local_addr().unwrap());
            let c = spekin_cloud::Cloud::new(&url, None, spekin_cloud::system_clock()).unwrap();
            tx.send(url).unwrap();
            axum::serve(listener, spekin_cloud::router(Arc::new(c)))
                .await
                .unwrap();
        });
    });
    rx.recv().unwrap()
}

fn home() -> std::path::PathBuf {
    static N: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let n = N.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    let d = std::env::temp_dir().join(format!("spekin-vela-test-{}-{n}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn vela(api: Option<&str>, amr: &std::path::Path, args: &[&str]) -> Command {
    let mut c = Command::new(BIN);
    c.args(args)
        .env_clear()
        .env("HOME", amr)
        .env("AMR_HOME", amr.join("amr"))
        .env("SPEKIN_VELA_OPEN_BROWSER", "0")
        .env("OPEN_DESIGN_AMR_AUTH_COMPLETION", "stdin-v1");
    if let Some(a) = api {
        c.env("VELA_API_URL", a);
    }
    c
}

fn run(api: Option<&str>, amr: &std::path::Path, args: &[&str]) -> (i32, String, String) {
    let o = vela(api, amr, args).output().unwrap();
    (
        o.status.code().unwrap_or(-1),
        String::from_utf8_lossy(&o.stdout).into(),
        String::from_utf8_lossy(&o.stderr).into(),
    )
}

fn activate(api: &str, code: &str, intent: &str) {
    let body = format!(
        "code={code}&email={}&password=meranti-yard-sample&intent={intent}",
        EMAIL.replace('@', "%40")
    );
    let rt = tokio::runtime::Runtime::new().unwrap();
    let status = rt.block_on(async {
        reqwest::Client::new()
            .post(format!("{api}/activate"))
            .header("content-type", "application/x-www-form-urlencoded")
            .body(body)
            .send()
            .await
            .unwrap()
            .status()
    });
    assert!(status.is_success(), "activation answered {status}");
}

/// Start `login --completion-receipt=stdin-v1`, read lines until the code shows, return them.
fn start_login(
    api: &str,
    amr: &std::path::Path,
) -> (Child, mpsc::Receiver<String>, Vec<String>, String) {
    let mut child = vela(Some(api), amr, &["login", "--completion-receipt=stdin-v1"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let (tx, rx) = mpsc::channel();
    let out = child.stdout.take().unwrap();
    std::thread::spawn(move || {
        for line in BufReader::new(out).lines() {
            let _ = tx.send(line.unwrap());
        }
    });
    let mut seen = Vec::new();
    let code = loop {
        let line = rx
            .recv_timeout(Duration::from_secs(10))
            .expect("login prints its code");
        seen.push(line.clone());
        if let Some(c) = line.strip_prefix("Code: ") {
            break c.to_string();
        }
    };
    (child, rx, seen, code)
}

fn wait_for(rx: &mpsc::Receiver<String>, want: &str) {
    loop {
        let line = rx
            .recv_timeout(Duration::from_secs(15))
            .unwrap_or_else(|_| panic!("no {want:?}"));
        if line == want {
            return;
        }
    }
}

#[test]
fn login_prints_what_the_daemon_parses_then_writes_credentials_and_waits_for_the_receipt() {
    let api = cloud();
    let amr = home();
    let (mut child, rx, seen, code) = start_login(&api, &amr);
    // The exact lines OpenDesign's parseVelaLoginActivation and receipt reader look for.
    assert_eq!(seen[0], "OPEN_DESIGN_AMR_AUTH_COMPLETION\tstdin-v1");
    assert_eq!(seen[1], "Open this URL to continue:");
    assert_eq!(seen[2], format!("{api}/activate?code={code}"));
    assert_eq!(seen[3], "");
    activate(&api, &code, "signup");
    wait_for(
        &rx,
        "OPEN_DESIGN_AMR_AUTH_COMPLETION\tcredentials_persisted",
    );
    child
        .stdin
        .as_mut()
        .unwrap()
        .write_all(b"credentials_accepted\n")
        .unwrap();
    let status = child.wait().unwrap();
    assert!(status.success());
    let mut stderr = String::new();
    std::io::Read::read_to_string(&mut child.stderr.take().unwrap(), &mut stderr).unwrap();
    assert!(
        stderr.contains("could not open browser automatically"),
        "{stderr}"
    );

    let config: Value =
        serde_json::from_str(&std::fs::read_to_string(amr.join("amr/config.json")).unwrap())
            .unwrap();
    let p = &config["profiles"]["prod"];
    assert_eq!(p["user"]["email"], EMAIL);
    assert_eq!(p["apiUrl"], api.as_str());
    assert!(p["controlKey"].as_str().unwrap().starts_with("spk_ck_"));
    assert!(p["runtimeKey"].as_str().unwrap().starts_with("spk_rk_"));
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(amr.join("amr/config.json"))
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(mode & 0o777, 0o600, "credentials are private");
    }

    // billing summary, the way runtimes/defs/amr.ts reads it.
    let (code_, out, _) = run(None, &amr, &["billing", "summary", "--format", "json"]);
    assert_eq!(code_, 0);
    let summary: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(summary["balanceUsd"], "10.00");
    let (_, out, _) = run(None, &amr, &["whoami", "--json"]);
    assert_eq!(serde_json::from_str::<Value>(&out).unwrap()["email"], EMAIL);
    let (_, out, _) = run(None, &amr, &["model", "list", "--all", "--format", "json"]);
    assert_eq!(
        serde_json::from_str::<Value>(&out).unwrap()["source"],
        "remote"
    );

    // logout with the target the daemon passes; a wrong target is refused.
    let user = p["user"]["id"].as_str().unwrap();
    let key_id = p["controlKeyId"].as_str().unwrap();
    let (c, out, _) = run(
        None,
        &amr,
        &[
            "logout",
            "--json",
            "--expected-app-user-id",
            "acct_other",
            "--control-key-id",
            key_id,
        ],
    );
    assert_eq!(c, 1);
    assert_eq!(serde_json::from_str::<Value>(&out).unwrap()["ok"], false);
    let (c, out, _) = run(
        None,
        &amr,
        &[
            "logout",
            "--json",
            "--expected-app-user-id",
            user,
            "--control-key-id",
            key_id,
        ],
    );
    assert_eq!(c, 0);
    let res: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(res["ok"], true);
    assert_eq!(res["revocationPending"], false);
    let config: Value =
        serde_json::from_str(&std::fs::read_to_string(amr.join("amr/config.json")).unwrap())
            .unwrap();
    assert!(config["profiles"]["prod"].get("controlKey").is_none());
    let (c, _, err) = run(None, &amr, &["billing", "summary", "--format", "json"]);
    assert_eq!(c, 1, "{err}");
}

#[test]
fn a_rejected_receipt_puts_the_old_file_back() {
    let api = cloud();
    let amr = home();
    std::fs::create_dir_all(amr.join("amr")).unwrap();
    std::fs::write(
        amr.join("amr/config.json"),
        "{\"profiles\":{\"test\":{\"x\":1}}}",
    )
    .unwrap();
    let (mut child, rx, _, code) = start_login(&api, &amr);
    activate(&api, &code, "signup");
    wait_for(
        &rx,
        "OPEN_DESIGN_AMR_AUTH_COMPLETION\tcredentials_persisted",
    );
    child
        .stdin
        .as_mut()
        .unwrap()
        .write_all(b"credentials_rejected\n")
        .unwrap();
    assert_eq!(child.wait().unwrap().code(), Some(1));
    assert_eq!(
        std::fs::read_to_string(amr.join("amr/config.json")).unwrap(),
        "{\"profiles\":{\"test\":{\"x\":1}}}"
    );
}

#[test]
fn a_refused_sign_in_reports_cancelled() {
    let api = cloud();
    let amr = home();
    let (mut child, rx, _, code) = start_login(&api, &amr);
    let rt = tokio::runtime::Runtime::new().unwrap();
    rt.block_on(async {
        reqwest::Client::new()
            .post(format!("{api}/activate"))
            .header("content-type", "application/x-www-form-urlencoded")
            .body(format!("code={code}&intent=deny"))
            .send()
            .await
            .unwrap()
    });
    wait_for(&rx, "OPEN_DESIGN_AMR_AUTH_COMPLETION\tcancelled");
    assert_eq!(child.wait().unwrap().code(), Some(1));
    assert!(!amr.join("amr/config.json").exists());
}

#[test]
fn without_a_cloud_url_nothing_is_contacted() {
    let amr = home();
    let (c, _, err) = run(None, &amr, &["login", "--completion-receipt=stdin-v1"]);
    assert_eq!(c, 1);
    assert!(err.contains("set VELA_API_URL"), "{err}");
    let (c, out, _) = run(None, &amr, &["--version"]);
    assert_eq!(c, 0);
    assert!(out.starts_with("spekin-vela "));
    let (c, out, _) = run(None, &amr, &["model", "preset", "--format", "json"]);
    assert_eq!((c, out.trim()), (0, "{\"data\":[],\"source\":\"preset\"}"));
    let (c, _, err) = run(None, &amr, &["agent", "run"]);
    assert_eq!(c, 2);
    assert!(err.contains("phase 1"));
}
