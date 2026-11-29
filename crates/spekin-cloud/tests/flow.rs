//! Spekin cloud end to end through the router (card OD-C8): device sign-in on the activation page,
//! keys handed out once, whoami, wallet and billing, logout, expiry and refusals.
//! Accounts are fictional (Meranti Yard).

use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use spekin_cloud::{Clock, Cloud, router};
use tower::ServiceExt;

const EMAIL: &str = "ana.fictional@meranti-yard.example";
const PASSWORD: &str = "meranti-yard-sample";

struct T {
    app: axum::Router,
    now: Arc<AtomicU64>,
}

fn setup(dir: Option<std::path::PathBuf>) -> T {
    let now = Arc::new(AtomicU64::new(1_795_910_400_000));
    let n = now.clone();
    let clock: Clock = Arc::new(move || n.load(Ordering::SeqCst));
    let cloud = Cloud::new("http://127.0.0.1:8791", dir, clock).unwrap();
    T {
        app: router(Arc::new(cloud)),
        now,
    }
}

async fn call(t: &T, req: Request<Body>) -> (StatusCode, String) {
    let res = t.app.clone().oneshot(req).await.unwrap();
    let status = res.status();
    let body = res.into_body().collect().await.unwrap().to_bytes();
    (status, String::from_utf8(body.to_vec()).unwrap())
}

async fn post_json(t: &T, path: &str, body: Value, key: Option<&str>) -> (StatusCode, Value) {
    let mut req = Request::post(path).header(header::CONTENT_TYPE, "application/json");
    if let Some(k) = key {
        req = req.header(header::AUTHORIZATION, format!("Bearer {k}"));
    }
    let (s, text) = call(t, req.body(Body::from(body.to_string())).unwrap()).await;
    (s, serde_json::from_str(&text).unwrap_or(Value::Null))
}

async fn get(t: &T, path: &str, key: Option<&str>) -> (StatusCode, String) {
    let mut req = Request::get(path);
    if let Some(k) = key {
        req = req.header(header::AUTHORIZATION, format!("Bearer {k}"));
    }
    call(t, req.body(Body::empty()).unwrap()).await
}

async fn get_json(t: &T, path: &str, key: Option<&str>) -> (StatusCode, Value) {
    let (s, text) = get(t, path, key).await;
    (s, serde_json::from_str(&text).unwrap_or(Value::Null))
}

async fn form(t: &T, fields: &[(&str, &str)]) -> (StatusCode, String) {
    let body: Vec<String> = fields
        .iter()
        .map(|(k, v)| format!("{k}={}", v.replace('@', "%40").replace(' ', "+")))
        .collect();
    let req = Request::post("/activate")
        .header(header::CONTENT_TYPE, "application/x-www-form-urlencoded")
        .body(Body::from(body.join("&")))
        .unwrap();
    call(t, req).await
}

async fn start(t: &T) -> Value {
    let (s, v) = post_json(
        t,
        "/api/v1/cli/device-authorizations",
        json!({ "clientName": "spekin-vela" }),
        None,
    )
    .await;
    assert_eq!(s, StatusCode::CREATED);
    v
}

async fn outcome(t: &T, d: &Value) -> (StatusCode, Value) {
    let id = d["deviceAuthorizationId"].as_str().unwrap();
    post_json(
        t,
        &format!("/api/v1/cli/device-authorizations/{id}/outcome"),
        json!({ "deviceCode": d["deviceCode"] }),
        None,
    )
    .await
}

/// Sign up through the activation page and exchange the code; returns (control key, outcome body).
async fn sign_up(t: &T) -> (String, Value) {
    let d = start(t).await;
    let code = d["userCode"].as_str().unwrap();
    let (s, html) = form(
        t,
        &[
            ("code", code),
            ("email", EMAIL),
            ("password", PASSWORD),
            ("name", "Ana Fictional"),
            ("intent", "signup"),
        ],
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{html}");
    assert!(html.contains("You are signed in") && html.contains(EMAIL));
    let (s, v) = outcome(t, &d).await;
    assert_eq!(s, StatusCode::OK);
    (v["controlKey"].as_str().unwrap().to_string(), v)
}

#[tokio::test]
async fn device_start_gives_a_code_and_the_activation_url() {
    let t = setup(None);
    let d = start(&t).await;
    let code = d["userCode"].as_str().unwrap();
    assert_eq!(
        spekin_core::cloud::normalize_user_code(code).as_deref(),
        Some(code)
    );
    assert_eq!(d["verificationUri"], "http://127.0.0.1:8791/activate");
    assert_eq!(
        d["verificationUriComplete"],
        format!("http://127.0.0.1:8791/activate?code={code}")
    );
    assert_eq!(d["expiresIn"], 900);
    assert_eq!(d["interval"], 2);
    assert_eq!(d["deviceCode"].as_str().unwrap().len(), 64);
    let (s, html) = get(&t, &format!("/activate?code={}", code.to_lowercase()), None).await;
    assert_eq!(s, StatusCode::OK);
    assert!(
        html.contains(&format!("value=\"{code}\"")),
        "code prefilled in normal form"
    );
}

#[tokio::test]
async fn sign_up_then_keys_once_then_whoami_wallet_billing_models() {
    let t = setup(None);
    let d = start(&t).await;
    assert_eq!(outcome(&t, &d).await.1["status"], "pending");
    let code = d["userCode"].as_str().unwrap();
    form(
        &t,
        &[
            ("code", code),
            ("email", EMAIL),
            ("password", PASSWORD),
            ("intent", "signup"),
        ],
    )
    .await;
    let (s, v) = outcome(&t, &d).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(v["status"], "approved");
    assert!(v["controlKey"].as_str().unwrap().starts_with("spk_ck_"));
    assert!(v["runtimeKey"].as_str().unwrap().starts_with("spk_rk_"));
    assert!(v["controlKeyId"].as_str().unwrap().starts_with("ck_"));
    assert_eq!(v["apiUrl"], "http://127.0.0.1:8791");
    assert_eq!(v["user"]["email"], EMAIL);
    assert_eq!(
        outcome(&t, &d).await.0,
        StatusCode::CONFLICT,
        "keys are handed out once"
    );

    let key = v["controlKey"].as_str().unwrap();
    let (s, me) = get_json(&t, "/api/v1/me", Some(key)).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(me["email"], EMAIL);
    let (s, w) = get_json(&t, "/api/v1/wallet/balance", Some(key)).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(w["balanceUsd"], "10.00");
    assert_eq!(w["updatedAt"], "2026-11-29T00:00:00Z");
    let (_, b) = get_json(&t, "/api/v1/billing/summary", Some(key)).await;
    assert_eq!(b["balanceUsd"], "10.00");
    assert_eq!(b["balances"]["totalAvailableCredits"], 1000);
    assert!(
        b.get("membershipTier").is_none(),
        "no tier reads as free in OpenDesign"
    );
    let (_, ws) = get_json(&t, "/api/v1/workspaces", Some(key)).await;
    let item = &ws["items"][0];
    assert_eq!(ws["items"].as_array().unwrap().len(), 1);
    assert_eq!(item["workspaceType"], "personal");
    assert_eq!(item["role"], "owner");
    assert_eq!(item["memberStatus"], "active");
    assert_eq!(item["lifecycleState"], "active");
    assert!(item["workspaceId"].as_str().unwrap().starts_with("ws_"));
    let (_, r) = get_json(&t, "/api/v1/referrals/me", Some(key)).await;
    assert_eq!(
        (
            r["campaignStatus"].as_str(),
            r["canShare"].as_bool(),
            r["shareBlockReason"].as_str()
        ),
        (Some("ended"), Some(false), Some("ended"))
    );
    let (s, mc) = get_json(
        &t,
        "/api/v1/message-center/messages?locale=en&filter=all&limit=100",
        None,
    )
    .await;
    assert_eq!(s, StatusCode::OK, "public message centre needs no key");
    assert_eq!(
        mc,
        json!({ "messages": [], "nextCursor": null, "unreadCount": 0 })
    );
    let (_, m) = get_json(&t, "/api/v1/models", Some(key)).await;
    assert_eq!(m, json!({ "source": "remote", "data": [] }));
}

#[tokio::test]
async fn sign_in_with_the_right_password_only() {
    let t = setup(None);
    sign_up(&t).await;
    let d = start(&t).await;
    let code = d["userCode"].as_str().unwrap();
    let (s, html) = form(
        &t,
        &[
            ("code", code),
            ("email", EMAIL),
            ("password", "wrong-password-1"),
            ("intent", "signin"),
        ],
    )
    .await;
    assert_eq!(s, StatusCode::UNAUTHORIZED);
    assert!(html.contains("The email or the password is wrong."));
    let (s, _) = form(
        &t,
        &[
            ("code", code),
            ("email", "nobody@meranti-yard.example"),
            ("password", PASSWORD),
            ("intent", "signin"),
        ],
    )
    .await;
    assert_eq!(
        s,
        StatusCode::UNAUTHORIZED,
        "an unknown email gets the same answer"
    );
    assert_eq!(outcome(&t, &d).await.1["status"], "pending");
    let (s, _) = form(
        &t,
        &[
            ("code", code),
            ("email", &EMAIL.to_uppercase()),
            ("password", PASSWORD),
            ("intent", "signin"),
        ],
    )
    .await;
    assert_eq!(s, StatusCode::OK, "email is case-insensitive");
    assert_eq!(outcome(&t, &d).await.1["status"], "approved");
}

#[tokio::test]
async fn refusals_bad_email_short_password_duplicate_unknown_code() {
    let t = setup(None);
    sign_up(&t).await;
    let d = start(&t).await;
    let code = d["userCode"].as_str().unwrap();
    let (s, html) = form(
        &t,
        &[
            ("code", code),
            ("email", "not-an-email"),
            ("password", PASSWORD),
            ("intent", "signup"),
        ],
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    assert!(html.contains("enter an email address"));
    let (s, _) = form(
        &t,
        &[
            ("code", code),
            ("email", "new@meranti-yard.example"),
            ("password", "short"),
            ("intent", "signup"),
        ],
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (s, _) = form(
        &t,
        &[
            ("code", code),
            ("email", EMAIL),
            ("password", PASSWORD),
            ("intent", "signup"),
        ],
    )
    .await;
    assert_eq!(s, StatusCode::CONFLICT);
    let (s, _) = form(
        &t,
        &[
            ("code", "BBBB-BBBB"),
            ("email", EMAIL),
            ("password", PASSWORD),
            ("intent", "signin"),
        ],
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = form(
        &t,
        &[
            ("code", "nope"),
            ("email", EMAIL),
            ("password", PASSWORD),
            ("intent", "signin"),
        ],
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (s, _) = post_json(
        &t,
        "/api/v1/cli/device-authorizations/da_x/outcome",
        json!({ "deviceCode": "x" }),
        None,
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let id = d["deviceAuthorizationId"].as_str().unwrap();
    let (s, _) = post_json(
        &t,
        &format!("/api/v1/cli/device-authorizations/{id}/outcome"),
        json!({ "deviceCode": "wrong" }),
        None,
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND, "the device code must match");
}

#[tokio::test]
async fn deny_and_expiry() {
    let t = setup(None);
    let d = start(&t).await;
    let (s, html) = form(
        &t,
        &[
            ("code", d["userCode"].as_str().unwrap()),
            ("intent", "deny"),
        ],
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    assert!(html.contains("Sign-in refused"));
    assert_eq!(outcome(&t, &d).await.0, StatusCode::FORBIDDEN);

    let d = start(&t).await;
    t.now.fetch_add(15 * 60 * 1000, Ordering::SeqCst);
    assert_eq!(outcome(&t, &d).await.0, StatusCode::GONE);
}

#[tokio::test]
async fn keys_are_checked_and_logout_revokes() {
    let t = setup(None);
    for path in [
        "/api/v1/me",
        "/api/v1/wallet/balance",
        "/api/v1/billing/summary",
        "/api/v1/models",
    ] {
        assert_eq!(
            get(&t, path, None).await.0,
            StatusCode::UNAUTHORIZED,
            "{path} without a key"
        );
        assert_eq!(
            get(&t, path, Some("spk_ck_unknown")).await.0,
            StatusCode::UNAUTHORIZED,
            "{path} with a wrong key"
        );
    }
    let (key, v) = sign_up(&t).await;
    let (s, _) = post_json(
        &t,
        "/api/v1/cli/logout",
        json!({ "controlKeyId": "ck_other" }),
        Some(&key),
    )
    .await;
    assert_eq!(s, StatusCode::CONFLICT);
    let (s, out) = post_json(
        &t,
        "/api/v1/cli/logout",
        json!({ "controlKeyId": v["controlKeyId"] }),
        Some(&key),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(out["ok"], true);
    assert_eq!(
        get(&t, "/api/v1/wallet/balance", Some(&key)).await.0,
        StatusCode::UNAUTHORIZED
    );
}

#[tokio::test]
async fn accounts_and_keys_survive_a_restart_without_plain_secrets() {
    let dir = std::env::temp_dir().join(format!("spekin-cloud-test-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let (key, _) = sign_up(&setup(Some(dir.clone()))).await;
    let saved = std::fs::read_to_string(dir.join("cloud.json")).unwrap();
    assert!(!saved.contains(&key), "keys are stored hashed");
    assert!(!saved.contains(PASSWORD), "passwords are stored hashed");
    let again = setup(Some(dir.clone()));
    let (s, me) = get_json(&again, "/api/v1/me", Some(&key)).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(me["email"], EMAIL);
    std::fs::remove_dir_all(&dir).unwrap();
}

#[tokio::test]
async fn health() {
    let t = setup(None);
    let (s, v) = get_json(&t, "/api/health", None).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(v["service"], "spekin-cloud");
}
