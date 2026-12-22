//! ENT-01 (F821, F752, F754, F755): route-aware timeouts & CORS, 256-bit revocable/TTL share tokens
//! with server-side cookie/bearer read-only enforcement, dead OD_BIN cleanup, and StoredSettings
//! hand-off/export rule injection.

use std::time::Duration;

use axum::{
    Router,
    body::Body,
    http::{Method, Request, StatusCode, header},
    routing::{get, post},
};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use spekin_core::{AcceptArtifactRequest, InitProjectRequest};
use spekin_server::{
    AppState,
    hardening::{HardeningConfig, apply_hardening},
    router,
};
use spekin_store_fs::FsStore;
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

async fn call_json(app: &Router, req: Request<Body>) -> (StatusCode, axum::http::HeaderMap, Value) {
    let (status, headers, bytes) = call_raw(app, req).await;
    let val = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (status, headers, val)
}

#[tokio::test]
async fn f751_extended_routes_survive_short_default_timeout_and_cors_allows_put_patch_delete() {
    let cfg = HardeningConfig::from_env()
        .with_timeout(Duration::from_millis(25))
        .with_web_origin("https://spekin.example.test");
    let slow = || async {
        tokio::time::sleep(Duration::from_millis(65)).await;
        "ok"
    };
    let app = apply_hardening(
        Router::new()
            .route("/api/fast-timeout", get(slow))
            .route("/api/chat/stage", post(slow))
            .route("/api/folders/pick", post(slow))
            .route("/api/links/m1/git/push", post(slow))
            .route("/api/projects/p1/contracts/run", post(slow))
            .route("/od/api/runs/r1/events", get(slow)),
        cfg,
    );

    // Normal route still times out at 25 ms -> 504
    let (st, _, _) = call_json(
        &app,
        Request::get("/api/fast-timeout")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::GATEWAY_TIMEOUT);

    // Long-running interactive/LLM/git/check/SSE routes use extended timeouts -> 200
    for (method, uri) in [
        (Method::POST, "/api/chat/stage"),
        (Method::POST, "/api/folders/pick"),
        (Method::POST, "/api/links/m1/git/push"),
        (Method::POST, "/api/projects/p1/contracts/run"),
        (Method::GET, "/od/api/runs/r1/events"),
    ] {
        let mut builder = Request::builder().method(method.clone()).uri(uri);
        let body = if method == Method::POST {
            builder = builder.header(header::CONTENT_TYPE, "application/json");
            Body::from("{}")
        } else {
            Body::empty()
        };
        let (status, _, _) = call_raw(&app, builder.body(body).unwrap()).await;
        assert_eq!(
            status,
            StatusCode::OK,
            "route {uri} should not 504 at 65 ms"
        );
    }

    // CORS preflight allows PUT, PATCH, DELETE and x-spekin-person / x-spekin-share
    for method in ["PUT", "PATCH", "DELETE"] {
        let req = Request::builder()
            .method(Method::OPTIONS)
            .uri("/api/chat/stage")
            .header(header::ORIGIN, "https://spekin.example.test")
            .header(header::ACCESS_CONTROL_REQUEST_METHOD, method)
            .header(
                header::ACCESS_CONTROL_REQUEST_HEADERS,
                "content-type,x-spekin-person,x-spekin-share",
            )
            .body(Body::empty())
            .unwrap();
        let (status, headers, _) = call_raw(&app, req).await;
        assert_eq!(status, StatusCode::OK, "CORS preflight for {method}");
        let allow_methods = headers
            .get(header::ACCESS_CONTROL_ALLOW_METHODS)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        assert!(
            allow_methods.contains(method),
            "allow-methods '{allow_methods}' must include {method}"
        );
        let allow_headers = headers
            .get(header::ACCESS_CONTROL_ALLOW_HEADERS)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_ascii_lowercase();
        assert!(allow_headers.contains("x-spekin-person"), "{allow_headers}");
        assert!(allow_headers.contains("x-spekin-share"), "{allow_headers}");
    }
}

#[tokio::test]
async fn f752_share_token_is_256_bit_revocable_ttl_checked_and_cookie_read_only() {
    let tmp = tempfile::tempdir().unwrap();
    let fs = FsStore::open(tmp.path()).unwrap();
    let state = AppState::from_fixture_json(SAMPLE)
        .unwrap()
        .with_now(1_760_000_000)
        .with_projects(fs);
    let app = router(state.clone());

    // Create live project
    let init = InitProjectRequest {
        name: "Meranti Live Share".to_owned(),
        domain: None,
        idea: Some("Build an offshore schedule variance tracker for Meranti".to_owned()),
    };
    let (st, _, _) = call_json(
        &app,
        Request::post("/api/projects/live-share/init")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(serde_json::to_string(&init).unwrap()))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // Issue share with 3600s TTL
    let (st, _, share) = call_json(
        &app,
        Request::post("/api/projects/live-share/frames/board/share")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({ "scope": "project", "ttl_seconds": 3600 }).to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let token = share["token"].as_str().expect("token string").to_owned();
    assert!(
        token.len() >= 43,
        "256-bit base64url token must be >= 43 chars, got {token}"
    );
    assert!(
        !token.starts_with("s1"),
        "token must not be SystemTime nanos hex: {token}"
    );
    assert_eq!(share["expires_at"], json!(1_760_003_600_i64));

    // Opening share sets HttpOnly spk_share cookie
    let (st, headers, opened) = call_json(
        &app,
        Request::get(format!("/api/share/{token}"))
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(opened["project_id"], json!("live-share"));
    assert_eq!(opened["read_only"], json!(true));
    let set_cookie = headers
        .get(header::SET_COOKIE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    assert!(
        set_cookie.contains(&format!("spk_share={token}")) && set_cookie.contains("HttpOnly"),
        "expected HttpOnly spk_share cookie, got: {set_cookie}"
    );

    // A write carrying Cookie: spk_share=<token> WITHOUT x-spekin-share header is blocked server-side with 403
    let (st, _, err_body) = call_json(
        &app,
        Request::put("/api/settings")
            .header(header::CONTENT_TYPE, "application/json")
            .header(header::COOKIE, format!("spk_share={token}"))
            .body(Body::from(
                json!({ "repo_structure": "standard" }).to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);
    assert_eq!(err_body["code"], json!("read_only_share"));

    // Revoking the share returns 204 and subsequent open returns 410 Gone
    let (st, _, _) = call_raw(
        &app,
        Request::delete(format!(
            "/api/projects/live-share/frames/board/share/{token}"
        ))
        .body(Body::empty())
        .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::NO_CONTENT);

    let (st, _, gone) = call_json(
        &app,
        Request::get(format!("/api/share/{token}"))
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::GONE);
    assert_eq!(gone["code"], json!("share_revoked"));
}

#[tokio::test]
async fn f755_export_zip_injects_cursor_rules_claude_rules_and_repo_structure_from_settings() {
    let tmp = tempfile::tempdir().unwrap();
    let fs = FsStore::open(tmp.path()).unwrap();
    let state = AppState::from_fixture_json(SAMPLE)
        .unwrap()
        .with_settings(tmp.path().join("settings.json"))
        .with_projects(fs);
    let app = router(state);

    // Init project and accept a Spec revision so export has an accepted artifact
    let init = InitProjectRequest {
        name: "Meranti Bundle Project".to_owned(),
        domain: None,
        idea: Some("Build a project control bundle verification workspace".to_owned()),
    };
    let (st, _, _) = call_json(
        &app,
        Request::post("/api/projects/p-bundle/init")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(serde_json::to_string(&init).unwrap()))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let accept_req = AcceptArtifactRequest {
        base: 0,
        content: "# Specification\n\n- R-01: Track variance alerts above 3%.\n".to_owned(),
    };
    let (st, _, _) = call_json(
        &app,
        Request::post("/api/projects/p-bundle/revisions/spec/accept")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(serde_json::to_string(&accept_req).unwrap()))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // Configure Workspace Settings: include_cursor_rules=true, include_claude_rules=true, repo_structure="monorepo"
    let (st, _, _) = call_json(
        &app,
        Request::put("/api/settings")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({
                    "handoff_format": "all",
                    "include_cursor_rules": true,
                    "include_claude_rules": true,
                    "repo_structure": "monorepo"
                })
                .to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // Preview export to get manifest_id
    let (st, _, view) = call_json(
        &app,
        Request::post("/api/projects/p-bundle/export")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(json!({ "drafts": [] }).to_string()))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let manifest_id = view["manifest"]["manifest_id"]
        .as_str()
        .expect("manifest_id")
        .to_owned();

    // Download export zip
    let (st, _, zip_bytes) = call_raw(
        &app,
        Request::post("/api/projects/p-bundle/export/zip")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({ "manifest_id": manifest_id, "request": { "drafts": [] } }).to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let zip_str = String::from_utf8_lossy(&zip_bytes);
    assert!(
        zip_str.contains(".cursor/rules/spekin.mdc"),
        "zip must include .cursor/rules/spekin.mdc when include_cursor_rules=true"
    );
    assert!(
        zip_str.contains("CLAUDE.md") && zip_str.contains("AGENTS.md"),
        "zip must include CLAUDE.md and AGENTS.md when include_claude_rules=true"
    );
    assert!(
        zip_str.contains("apps/") && zip_str.contains("crates/"),
        "zip must reflect monorepo repo_structure"
    );
}
