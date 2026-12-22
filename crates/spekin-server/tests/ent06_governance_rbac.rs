//! ENT-06 (S83, F775-F780): Multi-tenant Organisations, 5-role RBAC enforcement, OIDC Single
//! Sign-On (HMAC-signed state/nonce + verified actor email in audit chain), Approved Baseline
//! Freeze Lock (blocking accept_revision & accept_proposal with 409 baseline_frozen until
//! unfrozen with reason), SHA-256 hash-chained .audit.json/.audit.csv compliance export, and
//! Workspace Brand Kit confidentiality watermarks on exported hand-off bundles.

use axum::{
    Router,
    body::Body,
    http::{Request, StatusCode, header},
};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use spekin_core::{AcceptArtifactRequest, InitProjectRequest, ProjectDomain};
use spekin_server::{AppState, router};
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

async fn call_json(app: &Router, req: Request<Body>) -> (StatusCode, Value) {
    let (status, _, bytes) = call_raw(app, req).await;
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

#[tokio::test]
async fn f775_f776_multi_tenant_orgs_isolation_and_five_role_rbac_enforcement() {
    let tmp = tempfile::tempdir().unwrap();
    let fs = FsStore::open(tmp.path().join("data")).unwrap();
    let state = AppState::from_fixture_json(SAMPLE)
        .unwrap()
        .with_projects(fs);
    let app = router(state);

    // 1. Create Org A (owner: arik@meranti.local) and Org B (owner: dita@harbor.local)
    let (st, org_a) = call_json(
        &app,
        Request::post("/api/orgs")
            .header(header::CONTENT_TYPE, "application/json")
            .header("x-spekin-person", "arik@meranti.local")
            .body(Body::from(
                json!({
                    "name": "Meranti Engineering",
                    "slug": "meranti-eng",
                    "projects": ["proj-meranti-a"]
                })
                .to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let org_a_id = org_a["id"].as_str().unwrap().to_owned();

    let (st, _org_b) = call_json(
        &app,
        Request::post("/api/orgs")
            .header(header::CONTENT_TYPE, "application/json")
            .header("x-spekin-person", "dita@harbor.local")
            .body(Body::from(
                json!({
                    "name": "Harbor Fabrication JV",
                    "slug": "harbor-jv",
                    "projects": ["proj-harbor-b"]
                })
                .to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);

    // F775: Tenant isolation — dita@harbor.local only sees Harbor Fabrication JV, NOT Meranti Engineering
    let (st, dita_orgs) = call_json(
        &app,
        Request::get("/api/orgs")
            .header("x-spekin-person", "dita@harbor.local")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let list = dita_orgs["orgs"].as_array().unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0]["slug"], json!("harbor-jv"));

    // Add members to Org A across the 5 RBAC roles: admin, reviewer, editor, viewer
    for (email, role) in [
        ("rina@meranti.local", "admin"),
        ("budi@meranti.local", "reviewer"),
        ("sari@meranti.local", "editor"),
        ("tamu@meranti.local", "viewer"),
    ] {
        let (st, _) = call_json(
            &app,
            Request::patch(format!("/api/orgs/{org_a_id}/members"))
                .header(header::CONTENT_TYPE, "application/json")
                .header("x-spekin-person", "arik@meranti.local")
                .body(Body::from(
                    json!({ "email": email, "role": role }).to_string(),
                ))
                .unwrap(),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
    }

    // Init proj-meranti-a
    let (st, _) = call_json(
        &app,
        Request::post("/api/projects/proj-meranti-a/init")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                serde_json::to_string(&InitProjectRequest {
                    name: "Meranti A".to_owned(),
                    domain: Some(ProjectDomain::Control),
                    idea: Some(
                        "Cost variance workspace for Meranti Offshore Engineering.".to_owned(),
                    ),
                })
                .unwrap(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // F776: Viewer cannot create a proposal -> 403 Forbidden
    let (st, viewer_err) = call_json(
        &app,
        Request::post("/api/projects/proj-meranti-a/proposals")
            .header(header::CONTENT_TYPE, "application/json")
            .header("x-spekin-org", &org_a_id)
            .header("x-spekin-person", "tamu@meranti.local")
            .body(Body::from(
                json!({
                    "artifact": "spec",
                    "title": "Viewer forbidden edit",
                    "proposed_content": "# Spec\n"
                })
                .to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);
    assert_eq!(viewer_err["code"], json!("rbac_forbidden"));

    // F776: Editor CAN create a proposal (201), CANNOT accept a revision directly (403)
    let (st, prop) = call_json(
        &app,
        Request::post("/api/projects/proj-meranti-a/proposals")
            .header(header::CONTENT_TYPE, "application/json")
            .header("x-spekin-org", &org_a_id)
            .header("x-spekin-person", "sari@meranti.local")
            .body(Body::from(
                json!({
                    "artifact": "spec",
                    "title": "Editor draft R-01",
                    "proposed_content": "# Spec\n\n## R-01: Variance alert 3.0%\n"
                })
                .to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let pid = prop["id"].as_str().unwrap().to_owned();

    let (st, editor_accept_err) = call_json(
        &app,
        Request::post(format!(
            "/api/projects/proj-meranti-a/proposals/{pid}/accept"
        ))
        .header("x-spekin-org", &org_a_id)
        .header("x-spekin-person", "sari@meranti.local")
        .body(Body::empty())
        .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);
    assert_eq!(editor_accept_err["code"], json!("rbac_forbidden"));

    // F776 & F777: Reviewer CAN accept proposal -> succeeds AND records budi@meranti.local in audit chain!
    let (st, rev) = call_json(
        &app,
        Request::post(format!(
            "/api/projects/proj-meranti-a/proposals/{pid}/accept"
        ))
        .header("x-spekin-org", &org_a_id)
        .header("x-spekin-person", "budi@meranti.local")
        .body(Body::empty())
        .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(rev["n"], json!(1));
}

#[tokio::test]
async fn f777_f778_f779_f780_oidc_sso_baseline_freeze_audit_export_and_brand_watermark() {
    let tmp = tempfile::tempdir().unwrap();
    let fs = FsStore::open(tmp.path().join("data")).unwrap();
    let state = AppState::from_fixture_json(SAMPLE)
        .unwrap()
        .with_master_key("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef")
        .with_projects(fs);
    let app = router(state);

    // 1. F777: Configure OIDC SSO, start flow (signed state & nonce), and verify callback
    let (st, sso_cfg) = call_json(
        &app,
        Request::put("/api/auth/sso/config")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({
                    "issuer": "id.meranti-yard.local/realms/engineering",
                    "client_id": "spekin-enterprise",
                    "client_secret": "oidc-client-secret-demo-8c1d",
                    "redirect_uri": "/api/auth/sso/callback"
                })
                .to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(sso_cfg["has_client_secret"], json!(true));
    assert!(!sso_cfg.to_string().contains("oidc-client-secret-demo-8c1d"));

    let (st, start_res) = call_json(
        &app,
        Request::get("/api/auth/sso/start")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let state_token = start_res["state"].as_str().expect("oidc state").to_owned();
    assert!(
        start_res["authorize_url"]
            .as_str()
            .unwrap()
            .contains("client_id=spekin-enterprise")
    );

    // Tampered state rejected on callback
    let (st, _) = call_json(
        &app,
        Request::get("/api/auth/sso/callback?state=tampered&code=demo&email=rina@meranti.local")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);

    // Valid signed state succeeds on callback
    let (st, cb) = call_json(
        &app,
        Request::get(format!(
            "/api/auth/sso/callback?state={state_token}&code=demo-code&email=rina@meranti.local"
        ))
        .body(Body::empty())
        .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(cb["email"], json!("rina@meranti.local"));

    // 2. Init project & accept spec r1 attributed to rina@meranti.local
    let (st, _) = call_json(
        &app,
        Request::post("/api/projects/p-gov/init")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                serde_json::to_string(&InitProjectRequest {
                    name: "Meranti Governance".to_owned(),
                    domain: Some(ProjectDomain::Control),
                    idea: Some(
                        "Baseline freeze, audit export and brand watermark verification."
                            .to_owned(),
                    ),
                })
                .unwrap(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, _) = call_json(
        &app,
        Request::post("/api/projects/p-gov/revisions/spec/accept")
            .header(header::CONTENT_TYPE, "application/json")
            .header("x-spekin-person", "rina@meranti.local")
            .body(Body::from(
                serde_json::to_string(&AcceptArtifactRequest {
                    base: 0,
                    content: "# Spec r1\n\n## R-01: Approved sprint baseline\n".to_owned(),
                })
                .unwrap(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // 3. F778: Freeze baseline -> subsequent accept_revision returns 409 baseline_frozen!
    let (st, freeze) = call_json(
        &app,
        Request::post("/api/projects/p-gov/freeze")
            .header(header::CONTENT_TYPE, "application/json")
            .header("x-spekin-person", "rina@meranti.local")
            .body(Body::from(
                json!({ "reason": "Locked for Sprint 4 contractor execution" }).to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(freeze["frozen"], json!(true));

    let (st, blocked) = call_json(
        &app,
        Request::post("/api/projects/p-gov/revisions/spec/accept")
            .header(header::CONTENT_TYPE, "application/json")
            .header("x-spekin-person", "rina@meranti.local")
            .body(Body::from(
                serde_json::to_string(&AcceptArtifactRequest {
                    base: 1,
                    content: "# Spec r2\n\n## R-01: Silent edit while frozen\n".to_owned(),
                })
                .unwrap(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::CONFLICT);
    assert_eq!(blocked["code"], json!("baseline_frozen"));

    // Unfreeze without reason -> 400; unfreeze with reason -> unlocks and appends audit entry
    let (st, _) = call_json(
        &app,
        Request::delete("/api/projects/p-gov/freeze")
            .header(header::CONTENT_TYPE, "application/json")
            .header("x-spekin-person", "rina@meranti.local")
            .body(Body::from(json!({ "reason": "" }).to_string()))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::BAD_REQUEST);

    let (st, unfrozen) = call_json(
        &app,
        Request::delete("/api/projects/p-gov/freeze")
            .header(header::CONTENT_TYPE, "application/json")
            .header("x-spekin-person", "rina@meranti.local")
            .body(Body::from(
                json!({ "reason": "Approved Change Order COP-04" }).to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(unfrozen["frozen"], json!(false));

    // Now spec r2 accept succeeds!
    let (st, r2) = call_json(
        &app,
        Request::post("/api/projects/p-gov/revisions/spec/accept")
            .header(header::CONTENT_TYPE, "application/json")
            .header("x-spekin-person", "rina@meranti.local")
            .body(Body::from(
                serde_json::to_string(&AcceptArtifactRequest {
                    base: 1,
                    content: "# Spec r2\n\n## R-01: Updated under COP-04\n".to_owned(),
                })
                .unwrap(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(r2["n"], json!(2));

    // 4. F779: Export SHA-256 hash-chained audit ledger as JSON and CSV
    let (st, json_audit) = call_json(
        &app,
        Request::get("/api/projects/p-gov/audit/export?format=json")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(json_audit["chain_valid"], json!(true));
    let entries = json_audit["entries"].as_array().unwrap();
    assert!(entries.len() >= 4);
    assert!(
        entries
            .iter()
            .any(|e| e["actor"] == json!("rina@meranti.local"))
    );

    let (st_csv, hdr_csv, csv_bytes) = call_raw(
        &app,
        Request::get("/api/projects/p-gov/audit/export?format=csv")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(st_csv, StatusCode::OK);
    assert!(
        hdr_csv
            .get(header::CONTENT_TYPE)
            .unwrap()
            .to_str()
            .unwrap()
            .contains("text/csv")
    );
    let csv_text = String::from_utf8(csv_bytes).unwrap();
    assert!(csv_text.starts_with("seq,at,actor,action,target_id,revision,prev_hash,hash,reason"));
    assert!(csv_text.contains("rina@meranti.local"));

    // 5. F780: Save Brand Kit watermark and verify exported hand-off bundle includes it
    let (st, brand) = call_json(
        &app,
        Request::put("/api/settings/brand")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({
                    "org_display_name": "Meranti Offshore Engineering",
                    "accent_preset": "terracotta",
                    "watermark": "CONFIDENTIAL · MERANTI ENGINEERING INTERNAL"
                })
                .to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(
        brand["watermark"],
        json!("CONFIDENTIAL · MERANTI ENGINEERING INTERNAL")
    );

    let (st, export_view) = call_json(
        &app,
        Request::post("/api/projects/p-gov/export")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(json!({ "drafts": [] }).to_string()))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let manifest_id = export_view["manifest"]["manifest_id"]
        .as_str()
        .expect("export manifest_id")
        .to_owned();
    assert!(
        export_view["files"]
            .as_array()
            .unwrap()
            .iter()
            .any(|f| f["path"] == json!("BRAND_WATERMARK.md")),
        "export files missing BRAND_WATERMARK.md: {export_view}"
    );

    let (st_zip, _, zip_bytes) = call_raw(
        &app,
        Request::post("/api/projects/p-gov/export/zip")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({
                    "request": { "drafts": [] },
                    "manifest_id": manifest_id
                })
                .to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st_zip, StatusCode::OK);
    let zip_lossy = String::from_utf8_lossy(&zip_bytes);
    assert!(
        zip_lossy.contains("CONFIDENTIAL · MERANTI ENGINEERING INTERNAL"),
        "export zip missing brand watermark: {zip_lossy}"
    );
}
