//! ENT-07 (S84, F781-F785): Offline ECDSA P-256 `SPK1` license engine & seat quota enforcement,
//! 14-day evaluation, USD/IDR Enterprise proforma quotes, honest Midtrans QRIS / Stripe checkout &
//! constant-time HMAC-SHA256 webhooks, and `/api/health/ready` container readiness probe.

use axum::{
    Router,
    body::Body,
    http::{Request, StatusCode, header},
};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use spekin_server::{
    AppState,
    billing::{Spk1Claims, Spk1Keypair},
    router,
};
use spekin_store_fs::FsStore;
use tower::ServiceExt;

const SAMPLE: &str = include_str!("../../../fixtures/meranti-yard.json");

async fn call_json(app: &Router, req: Request<Body>) -> (StatusCode, Value) {
    let res = app.clone().oneshot(req).await.expect("router responds");
    let status = res.status();
    let bytes = res.into_body().collect().await.expect("body").to_bytes();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

fn hmac_hex(secret: &str, payload: &[u8]) -> String {
    let key = ring::hmac::Key::new(ring::hmac::HMAC_SHA256, secret.as_bytes());
    let tag = ring::hmac::sign(&key, payload);
    tag.as_ref().iter().map(|b| format!("{b:02x}")).collect()
}

#[tokio::test]
async fn f781_spk1_ecdsa_p256_offline_license_key_verification_and_quota_enforcement() {
    let tmp = tempfile::tempdir().unwrap();
    let fs = FsStore::open(tmp.path().join("data")).unwrap();
    let kp = Spk1Keypair::generate().expect("ecdsa p256 keypair");
    let now = 1_765_900_000_i64;

    let state = AppState::from_fixture_json(SAMPLE)
        .unwrap()
        .with_now(now)
        .with_projects(fs)
        .with_license_public_key(kp.public_key_bytes());
    let app = router(state);

    // 1. Valid SPK1 token (2 seats, enterprise tier) verifies offline and activates
    let valid_token = kp.issue(&Spk1Claims {
        org: "meranti-eng".to_owned(),
        tier: "enterprise".to_owned(),
        seats: 2,
        iat: now,
        exp: now + 365 * 86_400,
    });
    assert!(valid_token.starts_with("SPK1."));

    let (st, activated) = call_json(
        &app,
        Request::post("/api/billing/license")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({ "license_key": valid_token }).to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(activated["tier"], json!("enterprise"));
    assert_eq!(activated["seats"], json!(2));
    assert_eq!(activated["verified_offline"], json!(true));

    // 2. Tampered payload with original signature is rejected -> 422 invalid_license
    let parts: Vec<&str> = valid_token.split('.').collect();
    let forged_payload = base64::Engine::encode(
        &base64::engine::general_purpose::URL_SAFE_NO_PAD,
        json!({
            "org": "meranti-eng",
            "tier": "enterprise",
            "seats": 9999,
            "iat": now,
            "exp": now + 365 * 86_400
        })
        .to_string(),
    );
    let tampered = format!("SPK1.{forged_payload}.{}", parts[2]);
    let (st, err) = call_json(
        &app,
        Request::post("/api/billing/license")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(json!({ "license_key": tampered }).to_string()))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(err["code"], json!("invalid_license"));

    // 3. Expired SPK1 token is rejected -> 422 license_expired
    let expired_token = kp.issue(&Spk1Claims {
        org: "meranti-eng".to_owned(),
        tier: "enterprise".to_owned(),
        seats: 10,
        iat: now - 10_000,
        exp: now - 1,
    });
    let (st, exp_err) = call_json(
        &app,
        Request::post("/api/billing/license")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({ "license_key": expired_token }).to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(exp_err["code"], json!("license_expired"));

    // 4. Seat quota enforcement (licensed seats = 2): org creation takes seat 1, second member takes seat 2, third member -> 409 seat_quota_exceeded
    let (st, org) = call_json(
        &app,
        Request::post("/api/orgs")
            .header(header::CONTENT_TYPE, "application/json")
            .header("x-spekin-person", "arik@meranti.local")
            .body(Body::from(
                json!({ "name": "Meranti Engineering", "slug": "meranti-eng" }).to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let org_id = org["id"].as_str().unwrap().to_owned();

    let (st, _) = call_json(
        &app,
        Request::patch(format!("/api/orgs/{org_id}/members"))
            .header(header::CONTENT_TYPE, "application/json")
            .header("x-spekin-person", "arik@meranti.local")
            .body(Body::from(
                json!({ "email": "rina@meranti.local", "role": "admin" }).to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, quota_err) = call_json(
        &app,
        Request::patch(format!("/api/orgs/{org_id}/members"))
            .header(header::CONTENT_TYPE, "application/json")
            .header("x-spekin-person", "arik@meranti.local")
            .body(Body::from(
                json!({ "email": "budi@meranti.local", "role": "reviewer" }).to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::CONFLICT);
    assert_eq!(quota_err["code"], json!("seat_quota_exceeded"));
}

#[tokio::test]
async fn f782_f785_billing_trial_quote_checkout_hmac_webhooks_and_health_readiness() {
    let tmp = tempfile::tempdir().unwrap();
    let fs = FsStore::open(tmp.path().join("data")).unwrap();
    let webhook_secret = "whsec-test-hmac-verify-2026";
    let state = AppState::from_fixture_json(SAMPLE)
        .unwrap()
        .with_now(1_765_900_000)
        .with_projects(fs)
        .with_billing_webhook_secret(webhook_secret);
    let app = router(state);

    // 1. GET /api/billing/config lists USD & IDR tiers
    let (st, cfg) = call_json(
        &app,
        Request::get("/api/billing/config")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(cfg["plans"].as_array().unwrap().len(), 4);

    // 2. POST /api/billing/trial starts 14-day evaluation
    let (st, trial) = call_json(
        &app,
        Request::post("/api/billing/trial")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(json!({ "org": "meranti-eng" }).to_string()))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(trial["trial_days_left"], json!(14));
    assert_eq!(trial["active_tier"], json!("pro_trial"));

    // 3. POST /api/billing/quote computes USD & IDR Enterprise proforma quote
    let (st, quote) = call_json(
        &app,
        Request::post("/api/billing/quote")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({
                    "org_name": "PT Meranti Offshore Engineering",
                    "seats": 25,
                    "billing_cycle": "annual"
                })
                .to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert!(quote["quote_id"].as_str().unwrap().starts_with("Q-"));
    assert!(quote["total_idr"].as_u64().unwrap() > 0);
    assert!(quote["total_usd"].as_u64().unwrap() > 0);

    // 4. POST /api/billing/checkout reports honest unconfigured state without live merchant keys
    let (st, checkout) = call_json(
        &app,
        Request::post("/api/billing/checkout")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({ "provider": "midtrans_qris", "plan": "team", "seats": 5 }).to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(checkout["provider"], json!("midtrans_qris"));
    assert_eq!(checkout["merchant_configured"], json!(false));

    // 5. POST /api/billing/webhook verifies HMAC-SHA256 signature (invalid -> 401, valid -> upgrades tier)
    let payload = json!({
        "provider": "midtrans_qris",
        "event": "settlement",
        "org": "meranti-eng",
        "plan": "team",
        "seats": 10
    })
    .to_string();

    let (st_bad, bad_err) = call_json(
        &app,
        Request::post("/api/billing/webhook")
            .header(header::CONTENT_TYPE, "application/json")
            .header("x-spekin-signature", "deadbeef")
            .body(Body::from(payload.clone()))
            .unwrap(),
    )
    .await;
    assert_eq!(st_bad, StatusCode::UNAUTHORIZED);
    assert_eq!(bad_err["code"], json!("invalid_webhook_signature"));

    let valid_sig = hmac_hex(webhook_secret, payload.as_bytes());
    let (st_ok, ok_res) = call_json(
        &app,
        Request::post("/api/billing/webhook")
            .header(header::CONTENT_TYPE, "application/json")
            .header("x-spekin-signature", valid_sig)
            .body(Body::from(payload))
            .unwrap(),
    )
    .await;
    assert_eq!(st_ok, StatusCode::OK);
    assert_eq!(ok_res["active_tier"], json!("team"));
    assert_eq!(ok_res["seats"], json!(10));

    // 6. F785: GET /api/health/ready returns container readiness probe while /api/health preserves engine parity
    let (st_ready, ready) = call_json(
        &app,
        Request::get("/api/health/ready")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(st_ready, StatusCode::OK);
    assert_eq!(ready["status"], json!("ok"));
    assert_eq!(ready["store"], json!("fs"));
    assert_eq!(ready["enterprise"], json!(true));
}
