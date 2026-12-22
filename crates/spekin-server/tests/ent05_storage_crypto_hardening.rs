//! ENT-05 (F771-F774): 0002_enterprise.sql schema & LiveStore hybrid persistence bridge,
//! AES-256-GCM secret encryption at rest with SPEKIN_MASTER_KEY, native Axum SPA static
//! serving (SPEKIN_SERVE_DIST), CSP/HSTS/X-Frame-Options headers, and token-bucket rate limiting.

use axum::{
    Router,
    body::Body,
    http::{Request, StatusCode, header},
};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use spekin_server::{AppState, hardening::HardeningConfig, live_store::LiveStore, router};
use spekin_store_fs::FsStore;
use spekin_store_pg::ENTERPRISE_MIGRATIONS;
use tower::ServiceExt;

const SAMPLE: &str = include_str!("../../../fixtures/meranti-yard.json");

async fn call_raw(
    app: &Router,
    req: Request<Body>,
) -> (StatusCode, axum::http::HeaderMap, Vec<u8>) {
    let res = app.clone().oneshot(req).await.expect("router responds");
    let status = res.status();
    let headers = res.headers().clone();
    let bytes = res.into_body().collect().await.expect("body").to_bytes();
    (status, headers, bytes.to_vec())
}

#[tokio::test]
async fn f771_enterprise_pg_migration_sql_and_livestore_fs_bridge_roundtrip() {
    // 1. 0002_enterprise.sql covers all enterprise tables cleanly
    for table in [
        "spekin_orgs",
        "spekin_org_members",
        "spekin_sso_configs",
        "spekin_live_projects",
        "spekin_links",
        "spekin_worktree_proposals",
        "spekin_baseline_freezes",
        "spekin_brand_settings",
        "spekin_billing_state",
    ] {
        assert!(
            ENTERPRISE_MIGRATIONS.contains(table),
            "0002_enterprise.sql missing {table}"
        );
    }

    // 2. LiveStore trait bridge works uniformly over FsStore
    let tmp = tempfile::tempdir().unwrap();
    let fs = FsStore::open(tmp.path().join("data")).unwrap();
    fs.put_doc(
        "orgs",
        "org-meranti",
        &json!({ "id": "org-meranti", "name": "Meranti Engineering" }),
    )
    .await
    .unwrap();
    let loaded = fs
        .get_doc("orgs", "org-meranti")
        .await
        .unwrap()
        .expect("org doc");
    assert_eq!(loaded["name"], json!("Meranti Engineering"));
    let all = fs.list_docs("orgs").await.unwrap();
    assert_eq!(all.len(), 1);
    assert!(fs.delete_doc("orgs", "org-meranti").await.unwrap());
    assert!(fs.get_doc("orgs", "org-meranti").await.unwrap().is_none());
}

#[tokio::test]
async fn f772_aes_256_gcm_encrypts_api_keys_at_rest_and_decrypts_in_memory() {
    let tmp = tempfile::tempdir().unwrap();
    let settings_file = tmp.path().join("settings.json");
    let master_key = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    let state = AppState::from_fixture_json(SAMPLE)
        .unwrap()
        .with_master_key(master_key)
        .with_settings(settings_file.clone());
    let app = router(state);

    let secret = "anthropic-live-key-secret-value-9876";
    let (st, _, body) = call_raw(
        &app,
        Request::put("/api/settings")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({
                    "provider": "anthropic",
                    "api_key": secret
                })
                .to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let view: Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(view["has_api_key"], json!(true));
    assert_eq!(view["api_key_hint"], json!("••••9876"));

    // On disk, settings.json MUST NOT contain the raw secret — it must hold AES-256-GCM ciphertext (`enc:v1:...`)!
    let disk_raw = std::fs::read_to_string(&settings_file).unwrap();
    assert!(
        !disk_raw.contains(secret),
        "raw secret leaked to disk: {disk_raw}"
    );
    assert!(
        disk_raw.contains("enc:v1:"),
        "expected AES-256-GCM envelope on disk: {disk_raw}"
    );

    // Reloading with the same master key decrypts transparently
    let reloaded = AppState::from_fixture_json(SAMPLE)
        .unwrap()
        .with_master_key(master_key)
        .with_settings(settings_file);
    let app2 = router(reloaded);
    let (st2, _, body2) = call_raw(
        &app2,
        Request::get("/api/settings").body(Body::empty()).unwrap(),
    )
    .await;
    assert_eq!(st2, StatusCode::OK);
    let view2: Value = serde_json::from_slice(&body2).unwrap();
    assert_eq!(view2["has_api_key"], json!(true));
    assert_eq!(view2["api_key_hint"], json!("••••9876"));
}

#[tokio::test]
async fn f773_f774_static_spa_serving_csp_hsts_and_token_bucket_rate_limiter() {
    let tmp = tempfile::tempdir().unwrap();
    let dist = tmp.path().join("dist");
    std::fs::create_dir_all(dist.join("assets")).unwrap();
    std::fs::write(
        dist.join("index.html"),
        "<!doctype html><html><body><div id=\"root\">Spekin Production Bundle</div></body></html>",
    )
    .unwrap();
    std::fs::write(
        dist.join("assets/app.js"),
        "console.log('spekin-prod-asset');\n",
    )
    .unwrap();

    let mut state = AppState::from_fixture_json(SAMPLE)
        .unwrap()
        .with_static_dist(dist);
    state.config = HardeningConfig::default()
        .with_hsts(true)
        .with_rate_limit(3, 1);
    let app = router(state);

    // 1. Static JS asset served with correct MIME type + CSP + HSTS headers
    let (st_js, hdr_js, body_js) = call_raw(
        &app,
        Request::get("/assets/app.js").body(Body::empty()).unwrap(),
    )
    .await;
    assert_eq!(st_js, StatusCode::OK);
    assert!(
        hdr_js
            .get(header::CONTENT_TYPE)
            .unwrap()
            .to_str()
            .unwrap()
            .contains("javascript")
    );
    assert!(hdr_js.contains_key("content-security-policy"));
    assert!(hdr_js.contains_key("strict-transport-security"));
    assert_eq!(
        hdr_js.get("x-frame-options").unwrap().to_str().unwrap(),
        "DENY"
    );
    assert!(String::from_utf8_lossy(&body_js).contains("spekin-prod-asset"));

    // 2. Deep SPA route (/settings/enterprise) falls back to index.html
    let (st_spa, hdr_spa, body_spa) = call_raw(
        &app,
        Request::get("/settings/enterprise")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(st_spa, StatusCode::OK);
    assert!(
        hdr_spa
            .get(header::CONTENT_TYPE)
            .unwrap()
            .to_str()
            .unwrap()
            .contains("text/html")
    );
    assert!(String::from_utf8_lossy(&body_spa).contains("Spekin Production Bundle"));

    // 3. Unknown /api/* route still returns 404 (never HTML fallback!)
    let (st_api, _, _) = call_raw(
        &app,
        Request::get("/api/does-not-exist")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(st_api, StatusCode::NOT_FOUND);

    // 4. Token-bucket rate limiter triggers 429 after 3 burst requests
    let (st_429, hdr_429, body_429) = call_raw(
        &app,
        Request::get("/api/health").body(Body::empty()).unwrap(),
    )
    .await;
    assert_eq!(st_429, StatusCode::TOO_MANY_REQUESTS);
    assert!(hdr_429.contains_key(header::RETRY_AFTER));
    let err_json: Value = serde_json::from_slice(&body_429).unwrap();
    assert_eq!(err_json["code"], json!("rate_limited"));
}
