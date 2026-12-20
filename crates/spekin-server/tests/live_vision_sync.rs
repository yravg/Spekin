//! Integration tests for Cross-Session Living Vision Sync (S90-S93, F822-F841):
//! GET /vision -> idempotent POST /sessions/scan (with redaction) -> accept VDP-01 ->
//! 409 already_accepted -> 1-step undo -> fork VDP-02 -> resolve CNF-01 ->
//! audit hash chain verifies -> survives FsStore server restart.

use axum::body::Body;
use axum::http::{Method, Request, StatusCode};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use spekin_core::{AuditResponse, ProposalDisposition, ScanSessionsResult, VisionSyncState};
use spekin_server::{AppState, router};
use spekin_store_fs::FsStore;
use tower::ServiceExt;

const SAMPLE: &str = include_str!("../../../fixtures/meranti-yard.json");

fn state_for(dir: &std::path::Path) -> AppState {
    AppState::from_fixture_json(SAMPLE)
        .expect("sample fixture")
        .with_now(1_735_689_600)
        .with_projects(FsStore::open(dir).expect("open FsStore"))
}

async fn call(
    app: &axum::Router,
    method: Method,
    uri: &str,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let req = Request::builder()
        .method(method)
        .uri(uri)
        .header("content-type", "application/json")
        .body(match body {
            Some(v) => Body::from(v.to_string()),
            None => Body::empty(),
        })
        .unwrap();
    let res = app.clone().oneshot(req).await.unwrap();
    let status = res.status();
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    let json = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (status, json)
}

#[tokio::test]
async fn living_vision_sync_end_to_end_idempotency_t1_t2_undo_audit_and_restart() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let app = router(state_for(tmp.path()));

    // 1. Create a live project.
    let (st, _) = call(
        &app,
        Method::POST,
        "/api/projects/harbour-vision/init",
        Some(json!({ "name": "Harbour Vision", "idea": "Offshore load-out control with tidal gate" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // 2. GET /vision seeds deterministic GV-SYNC-01 baseline (54%).
    let (st, v_json) = call(
        &app,
        Method::GET,
        "/api/projects/harbour-vision/vision",
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let initial: VisionSyncState = serde_json::from_value(v_json).expect("VisionSyncState");
    assert_eq!(initial.certainty.total, 54);
    assert_eq!(initial.connectors.len(), 6);

    // 3. POST /sessions/scan ingests & redacts secrets/home paths; second call is idempotent (0 dupes).
    let synthetic_token = ["sk-", "ant-", "0123456789abcdef0123"].concat();
    let scan_body = json!({
        "spans": [{
            "source": "claude_code",
            "session_id": "SES-88",
            "locator": "/Users/dev/.claude/projects/harbour/ses-88.jsonl:L10",
            "quote": format!("Inspect /Users/dev/repos/harbour with key={synthetic_token}")
        }]
    });
    let (st, scan1_json) = call(
        &app,
        Method::POST,
        "/api/projects/harbour-vision/sessions/scan",
        Some(scan_body.clone()),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let scan1: ScanSessionsResult = serde_json::from_value(scan1_json).expect("ScanSessionsResult");
    assert_eq!(scan1.ingested, 1);
    assert_eq!(scan1.skipped_duplicates, 0);
    assert!(scan1.total_redactions >= 3);
    let last_ev = scan1.state.evidence.last().expect("ingested span");
    assert!(last_ev.id.starts_with("EV-"));
    assert!(!last_ev.quote.contains(&synthetic_token));
    assert!(!last_ev.quote.contains("/Users/dev/"));

    let (st, scan2_json) = call(
        &app,
        Method::POST,
        "/api/projects/harbour-vision/sessions/scan",
        Some(scan_body),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let scan2: ScanSessionsResult = serde_json::from_value(scan2_json).expect("ScanSessionsResult");
    assert_eq!(scan2.ingested, 0);
    assert_eq!(scan2.skipped_duplicates, 1);

    // 4. Accept VDP-01 (T1 -> T2), verify 409 on repeat, then 1-step Undo.
    let (st, acc_json) = call(
        &app,
        Method::POST,
        "/api/projects/harbour-vision/vision/proposals/VDP-01/accept",
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let after_accept: VisionSyncState = serde_json::from_value(acc_json).expect("VisionSyncState");
    assert_eq!(after_accept.certainty.total, 59);
    assert_eq!(
        after_accept.proposals[0].status,
        ProposalDisposition::AcceptedT2
    );

    let (st, dup_err) = call(
        &app,
        Method::POST,
        "/api/projects/harbour-vision/vision/proposals/VDP-01/accept",
        None,
    )
    .await;
    assert_eq!(st, StatusCode::CONFLICT);
    assert_eq!(dup_err["code"], "already_accepted");

    let (st, undo_json) = call(
        &app,
        Method::POST,
        "/api/projects/harbour-vision/vision/proposals/VDP-01/undo",
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let after_undo: VisionSyncState = serde_json::from_value(undo_json).expect("VisionSyncState");
    assert_eq!(after_undo.certainty.total, 54);
    assert_eq!(
        after_undo.proposals[0].status,
        ProposalDisposition::PendingT1
    );

    // 5. Fork VDP-02 as What-If and resolve CNF-01 (+5 pts -> 59%).
    let (st, fork_json) = call(
        &app,
        Method::POST,
        "/api/projects/harbour-vision/vision/proposals/VDP-02/fork",
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let after_fork: VisionSyncState = serde_json::from_value(fork_json).expect("VisionSyncState");
    assert_eq!(
        after_fork.proposals[1].status,
        ProposalDisposition::ForkedWhatIf
    );

    let (st, res_json) = call(
        &app,
        Method::POST,
        "/api/projects/harbour-vision/vision/contradictions/CNF-01/resolve",
        Some(json!({ "choice": "keep_accepted" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let after_resolve: VisionSyncState = serde_json::from_value(res_json).expect("VisionSyncState");
    assert!(after_resolve.contradictions[0].resolved);
    assert_eq!(after_resolve.certainty.total, 59);

    // 6. Audit hash chain verifies cleanly with zero errors.
    let (st, audit_json) = call(
        &app,
        Method::GET,
        "/api/projects/harbour-vision/audit",
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let audit: AuditResponse = serde_json::from_value(audit_json).expect("AuditResponse");
    assert_eq!(audit.error, None);
    assert!(audit.entries.iter().any(|e| e.target_id == "VDP-01"));
    assert!(audit.entries.iter().any(|e| e.target_id == "CNF-01"));

    // 7. Survives server restart on same FsStore directory.
    let restarted = router(state_for(tmp.path()));
    let (st, persisted_json) = call(
        &restarted,
        Method::GET,
        "/api/projects/harbour-vision/vision",
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let persisted: VisionSyncState =
        serde_json::from_value(persisted_json).expect("VisionSyncState");
    assert_eq!(persisted.certainty.total, 59);
    assert!(persisted.contradictions[0].resolved);
    assert_eq!(
        persisted.proposals[1].status,
        ProposalDisposition::ForkedWhatIf
    );
}
