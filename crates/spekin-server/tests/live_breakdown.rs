//! Integration tests for the live ticket breakdown flow:
//! PRD accept -> spec accept -> propose -> accept -> contracts derived per ticket
//! with acceptance criteria as checks -> stages 04–07 reflect contracts -> second
//! accept refused -> survives server restart (FsStore).

use axum::body::Body;
use axum::http::{Method, Request, StatusCode};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use spekin_core::{AuditResponse, BreakdownView, ContractsResponse, Stage, StageId, StageTone};
use spekin_server::{AppState, router};
use spekin_store_fs::FsStore;
use tower::ServiceExt;

const SAMPLE: &str = include_str!("../../../fixtures/meranti-yard.json");

const SPEC_MD: &str = "\
# Specification — Harbour Ops

## Overview
Context skipped as a meta section.

## R-01: Daily berth schedule view
Displays today's vessel berths on desktop and mobile.
- Renders vessels sorted by arrival window
- Shows an empty state when no vessels are scheduled

## R-02: Persist berth assignments API
Stores and validates berth assignments in the backend store.
Depends on R-01 for display order.

## AC-3: Port webhook integration sync
- Sends signed webhook on berth confirmation
- Retries failed deliveries up to 3 times

## R-04: End-to-end verification checks
Runs regression checks covering R-01 and R-02.
";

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
async fn breakdown_propose_accept_contracts_stages_refusal_and_restart() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let app = router(state_for(tmp.path()));

    // 1. Create a live project.
    let (st, _) = call(
        &app,
        Method::POST,
        "/api/projects/harbour-ops/init",
        Some(json!({ "name": "Harbour Ops", "idea": "Daily berth schedule for harbour pilots" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // Before spec acceptance, GET breakdown returns empty state and POST propose is refused.
    let (st, empty_json) = call(
        &app,
        Method::GET,
        "/api/projects/harbour-ops/breakdown",
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let empty: BreakdownView = serde_json::from_value(empty_json).expect("BreakdownView");
    assert!(empty.proposal.is_none());
    assert!(empty.accepted.is_none());
    assert!(empty.tickets.is_empty());

    let (st, err_json) = call(
        &app,
        Method::POST,
        "/api/projects/harbour-ops/breakdown/propose",
        None,
    )
    .await;
    assert_eq!(st, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(err_json["code"], "no_accepted_spec");

    // 2. Complete PRD interview and accept PRD.
    let (st, _) = call(
        &app,
        Method::POST,
        "/api/projects/harbour-ops/planning/start",
        Some(json!({ "idea": "Daily berth schedule for harbour pilots" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, _) = call(
        &app,
        Method::POST,
        "/api/projects/harbour-ops/planning/answer",
        Some(json!({ "answer": "Harbour pilots and dock supervisors" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, _) = call(
        &app,
        Method::POST,
        "/api/projects/harbour-ops/planning/prd",
        Some(json!({})),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, _) = call(
        &app,
        Method::POST,
        "/api/projects/harbour-ops/planning/prd/accept",
        Some(json!({ "revision": 1 })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // 3. Accept the specification.
    let (st, _) = call(
        &app,
        Method::POST,
        "/api/projects/harbour-ops/revisions/spec/accept",
        Some(json!({ "base": 0, "content": SPEC_MD })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // 4. Propose the breakdown.
    let (st, prop_json) = call(
        &app,
        Method::POST,
        "/api/projects/harbour-ops/breakdown/propose",
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let proposed: BreakdownView = serde_json::from_value(prop_json).expect("BreakdownView");
    let proposal = proposed.proposal.expect("proposal created");
    assert_eq!(proposal.revision, 1);
    assert_eq!(proposal.spec_revision, 1);
    assert_eq!(proposal.tickets.len(), 4);
    assert!(proposed.accepted.is_none());
    assert!(
        proposed.tickets.is_empty(),
        "no ticket exists before accept"
    );

    // 5. Accept the breakdown.
    let (st, acc_json) = call(
        &app,
        Method::POST,
        "/api/projects/harbour-ops/breakdown/accept",
        Some(json!({ "revision": 1 })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let accepted_view: BreakdownView = serde_json::from_value(acc_json).expect("BreakdownView");
    let acc = accepted_view.accepted.expect("accepted metadata");
    assert_eq!(acc.revision, 1);
    assert_eq!(acc.spec_revision, 1);
    assert_eq!(acc.accepted_at, 1_735_689_600);
    assert_eq!(accepted_view.tickets.len(), 4);

    // 6. Second accept of the same revision must be refused with 409 Conflict.
    let (st, dup_json) = call(
        &app,
        Method::POST,
        "/api/projects/harbour-ops/breakdown/accept",
        Some(json!({ "revision": 1 })),
    )
    .await;
    assert_eq!(st, StatusCode::CONFLICT);
    assert_eq!(dup_json["code"], "already_accepted");

    // 7. Contracts: one per ticket, checks equal acceptance criteria, tied via ticket_id.
    let (st, contracts_json) = call(
        &app,
        Method::GET,
        "/api/projects/harbour-ops/contracts",
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let contracts_resp: ContractsResponse =
        serde_json::from_value(contracts_json).expect("ContractsResponse");
    assert_eq!(contracts_resp.contracts.len(), 4);
    for (ticket, contract) in accepted_view
        .tickets
        .iter()
        .zip(contracts_resp.contracts.iter())
    {
        assert_eq!(contract.ticket_id.as_deref(), Some(ticket.id.as_str()));
        let check_names: Vec<&str> = contract.checks.iter().map(|c| c.name.as_str()).collect();
        let acceptance: Vec<&str> = ticket.acceptance.iter().map(String::as_str).collect();
        assert_eq!(check_names, acceptance);
    }

    // 8. Stages 04-07 honestly show their contracts.
    let (st, stages_json) = call(&app, Method::GET, "/api/projects/harbour-ops/stages", None).await;
    assert_eq!(st, StatusCode::OK);
    let stages: Vec<Stage> = serde_json::from_value(stages_json).expect("stages");
    for stage_id in [
        StageId::Frontend,
        StageId::Backend,
        StageId::Integration,
        StageId::Testing,
    ] {
        let stage = stages
            .iter()
            .find(|s| s.id == stage_id)
            .expect("stage present");
        assert_eq!(
            stage.st,
            StageTone::Half,
            "stage {:?} should reflect unrun contracts: {:?}",
            stage_id,
            stage.text
        );
    }

    // 9. Audit log contains the breakdown acceptance entry and verifies cleanly.
    let (st, audit_json) = call(&app, Method::GET, "/api/projects/harbour-ops/audit", None).await;
    assert_eq!(st, StatusCode::OK);
    let audit: AuditResponse = serde_json::from_value(audit_json).expect("AuditResponse");
    assert_eq!(audit.error, None);
    assert!(
        audit
            .entries
            .iter()
            .any(|e| e.target_id == "breakdown" && e.revision.as_deref() == Some("r1")),
        "audit log should record breakdown acceptance"
    );

    // 10. Simulate a server restart with a fresh AppState on the same FsStore directory.
    let restarted = router(state_for(tmp.path()));
    let (st, persisted_json) = call(
        &restarted,
        Method::GET,
        "/api/projects/harbour-ops/breakdown",
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let persisted: BreakdownView = serde_json::from_value(persisted_json).expect("persisted");
    assert_eq!(persisted.accepted.as_ref().map(|a| a.revision), Some(1));
    assert_eq!(persisted.tickets.len(), 4);

    let (st, persisted_contracts) = call(
        &restarted,
        Method::GET,
        "/api/projects/harbour-ops/contracts",
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let persisted_contracts: ContractsResponse =
        serde_json::from_value(persisted_contracts).expect("persisted contracts");
    assert_eq!(persisted_contracts.contracts.len(), 4);
    assert_eq!(
        persisted_contracts.contracts[0].ticket_id.as_deref(),
        Some("T-01")
    );
}

#[tokio::test]
async fn booking_domain_and_stale_breakdown_proposal_refusal() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let app = router(state_for(tmp.path()));

    // Init a Consumer booking project ("booking" domain).
    let (st, created) = call(
        &app,
        Method::POST,
        "/api/projects/court-booker/init",
        Some(json!({
            "name": "Court Booker",
            "domain": "booking",
            "idea": "Hourly court booking with 15-minute holds, QRIS payments, and club schedule controls"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(created["record"]["domain"], "booking");

    // Accept spec r1 -> propose r1 -> accept r1 -> accept spec r2 -> propose r2.
    let (st, _) = call(
        &app,
        Method::POST,
        "/api/projects/court-booker/revisions/spec/accept",
        Some(json!({ "base": 0, "content": SPEC_MD })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, _) = call(
        &app,
        Method::POST,
        "/api/projects/court-booker/breakdown/propose",
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, _) = call(
        &app,
        Method::POST,
        "/api/projects/court-booker/breakdown/accept",
        Some(json!({ "revision": 1 })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let spec_v2 = format!("{SPEC_MD}\n## R-05: Refund rules\nAutomatic refund under cap.\n");
    let (st, _) = call(
        &app,
        Method::POST,
        "/api/projects/court-booker/revisions/spec/accept",
        Some(json!({ "base": 1, "content": spec_v2 })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, prop2) = call(
        &app,
        Method::POST,
        "/api/projects/court-booker/breakdown/propose",
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(prop2["proposal"]["revision"], 2);

    // Accepting stale revision 1 while proposal is at revision 2 must fail with 409 stale_proposal.
    let (st, stale_err) = call(
        &app,
        Method::POST,
        "/api/projects/court-booker/breakdown/accept",
        Some(json!({ "revision": 1 })),
    )
    .await;
    assert_eq!(st, StatusCode::CONFLICT);
    assert_eq!(stale_err["code"], "stale_proposal");

    // Accepting current revision 2 succeeds, and a second accept of revision 2 fails with 409 already_accepted.
    let (st, acc2) = call(
        &app,
        Method::POST,
        "/api/projects/court-booker/breakdown/accept",
        Some(json!({ "revision": 2 })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(acc2["accepted"]["revision"], 2);
    assert_eq!(acc2["tickets"].as_array().unwrap().len(), 5);

    let (st, dup_err) = call(
        &app,
        Method::POST,
        "/api/projects/court-booker/breakdown/accept",
        Some(json!({ "revision": 2 })),
    )
    .await;
    assert_eq!(st, StatusCode::CONFLICT);
    assert_eq!(dup_err["code"], "already_accepted");
}
