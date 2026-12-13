//! People and access (S62, owner approved 13 Dec 2026), over HTTP against the real server binary:
//! the owner adds a person and gets a code once; the right code signs in, a wrong one never does,
//! five wrong tries lock that e-mail; a new code, a pause or a removal ends the session and says why.

use std::path::Path;
use std::process::{Child, Command};
use std::time::Duration;

use reqwest::StatusCode;
use serde_json::{Value, json};

struct ServerGuard(Child);

impl Drop for ServerGuard {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

async fn start(data: &Path) -> (ServerGuard, reqwest::Client, String) {
    let port = std::net::TcpListener::bind("127.0.0.1:0")
        .expect("bind")
        .local_addr()
        .expect("addr")
        .port();
    let bind = format!("127.0.0.1:{port}");
    let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/meranti-yard.json");
    let child = Command::new(env!("CARGO_BIN_EXE_spekin-server"))
        .env("SPEKIN_DATA", data)
        .env("SPEKIN_FIXTURE", &fixture)
        .env("SPEKIN_BIND", &bind)
        .spawn()
        .expect("spawn");
    let guard = ServerGuard(child);
    let client = reqwest::Client::new();
    let base = format!("http://{bind}");
    for _ in 0..100 {
        if client
            .get(format!("{base}/api/health"))
            .send()
            .await
            .is_ok_and(|r| r.status().is_success())
        {
            return (guard, client, base);
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    panic!("server did not start");
}

async fn post(c: &reqwest::Client, url: String, body: Value) -> (StatusCode, Value) {
    let r = c.post(url).json(&body).send().await.expect("send");
    let status = r.status();
    (status, r.json().await.expect("json"))
}

#[tokio::test]
async fn people_and_access_over_http() {
    let data = tempfile::TempDir::new().expect("data");
    let (_g, c, base) = start(data.path()).await;

    let list: Value = c
        .get(format!("{base}/api/people"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(list["people"], json!([]));

    let (st, added) = post(
        &c,
        format!("{base}/api/people"),
        json!({ "email": "Budi@Meranti.example" }),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let code = added["code"].as_str().unwrap().to_owned();
    assert_eq!(code.len(), 23);
    let (st, _) = post(
        &c,
        format!("{base}/api/people"),
        json!({ "email": "budi@meranti.example" }),
    )
    .await;
    assert_eq!(st, StatusCode::CONFLICT);

    // The file keeps only hashes, readable by this user only.
    let text = std::fs::read_to_string(data.path().join("people.json")).unwrap();
    assert!(!text.contains(&code));
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            std::fs::metadata(data.path().join("people.json"))
                .unwrap()
                .permissions()
                .mode()
                & 0o777,
            0o600
        );
    }

    // A wrong code is refused with the tries left; an unknown e-mail reads the same.
    let (st, wrong) = post(
        &c,
        format!("{base}/api/people/sign-in"),
        json!({ "email": "budi@meranti.example", "code": "nope" }),
    )
    .await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);
    assert_eq!(wrong["tries_left"], 4);
    let (st, unknown) = post(
        &c,
        format!("{base}/api/people/sign-in"),
        json!({ "email": "who@x.example", "code": "nope" }),
    )
    .await;
    assert_eq!(
        (st, unknown["tries_left"].clone()),
        (StatusCode::UNAUTHORIZED, json!(4))
    );

    // The right code gets in.
    let (st, ok) = post(
        &c,
        format!("{base}/api/people/sign-in"),
        json!({ "email": "budi@meranti.example", "code": code, "device": "iPhone", "stay": true }),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let token = ok["token"].as_str().unwrap().to_owned();
    let (st, who) = post(
        &c,
        format!("{base}/api/people/session"),
        json!({ "token": token }),
    )
    .await;
    assert_eq!(
        (st, who["email"].clone()),
        (StatusCode::OK, json!("budi@meranti.example"))
    );
    // Added without a scope: full, as before item 92.
    assert_eq!(who["scope"], json!("full"));

    // Five wrong tries lock that e-mail, even for the right code.
    for left in [4, 3, 2, 1] {
        let (st, r) = post(
            &c,
            format!("{base}/api/people/sign-in"),
            json!({ "email": "budi@meranti.example", "code": "x" }),
        )
        .await;
        assert_eq!(
            (st, r["tries_left"].clone()),
            (StatusCode::UNAUTHORIZED, json!(left))
        );
    }
    let (st, locked) = post(
        &c,
        format!("{base}/api/people/sign-in"),
        json!({ "email": "budi@meranti.example", "code": "x" }),
    )
    .await;
    assert_eq!(
        (st, locked["error"].clone()),
        (StatusCode::TOO_MANY_REQUESTS, json!("locked"))
    );
    let (st, _) = post(
        &c,
        format!("{base}/api/people/sign-in"),
        json!({ "email": "budi@meranti.example", "code": code }),
    )
    .await;
    assert_eq!(st, StatusCode::TOO_MANY_REQUESTS);
    let list: Value = c
        .get(format!("{base}/api/people"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(list["people"][0]["status"], "locked");

    // A new code ends the session and says why; it also clears the lock.
    let (_, renewed) = post(
        &c,
        format!("{base}/api/people/code"),
        json!({ "email": "budi@meranti.example" }),
    )
    .await;
    let (st, gone) = post(
        &c,
        format!("{base}/api/people/session"),
        json!({ "token": token }),
    )
    .await;
    assert_eq!(
        (st, gone["reason"].clone()),
        (StatusCode::UNAUTHORIZED, json!("code"))
    );
    let new_code = renewed["code"].as_str().unwrap();
    let (st, ok) = post(
        &c,
        format!("{base}/api/people/sign-in"),
        json!({ "email": "budi@meranti.example", "code": new_code }),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let token = ok["token"].as_str().unwrap().to_owned();

    let (st, _) = post(
        &c,
        format!("{base}/api/people/pause"),
        json!({ "email": "budi@meranti.example", "paused": true }),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let (_, gone) = post(
        &c,
        format!("{base}/api/people/session"),
        json!({ "token": token }),
    )
    .await;
    assert_eq!(gone["reason"], "paused");
    let (st, _) = post(
        &c,
        format!("{base}/api/people/remove"),
        json!({ "email": "budi@meranti.example" }),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let list: Value = c
        .get(format!("{base}/api/people"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(list["people"], json!([]));
}

/// Item 92: a samples-only person (read-only sample projects), kept apart from full people.
#[tokio::test]
async fn a_samples_only_person_over_http() {
    let data = tempfile::tempdir().unwrap();
    let (_g, c, base) = start(data.path()).await;
    let (st, bad) = post(
        &c,
        format!("{base}/api/people"),
        json!({ "email": "bot@meranti.example", "scope": "admin" }),
    )
    .await;
    assert_eq!(
        (st, bad["error"].clone()),
        (StatusCode::UNPROCESSABLE_ENTITY, json!("bad_scope"))
    );
    let (st, added) = post(
        &c,
        format!("{base}/api/people"),
        json!({ "email": "bot@meranti.example", "scope": "samples" }),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(added["scope"], json!("samples"));
    let code = added["code"].as_str().unwrap().to_owned();
    let list: Value = c
        .get(format!("{base}/api/people"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(list["people"][0]["scope"], json!("samples"));
    let (st, ok) = post(
        &c,
        format!("{base}/api/people/sign-in"),
        json!({ "email": "bot@meranti.example", "code": code, "device": "Mac", "stay": true }),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let (st, who) = post(
        &c,
        format!("{base}/api/people/session"),
        json!({ "token": ok["token"] }),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(who["scope"], json!("samples"));
    let text = std::fs::read_to_string(data.path().join("people.json")).unwrap();
    assert!(text.contains("\"scope\": \"samples\"") || text.contains("\"scope\":\"samples\""));
}
