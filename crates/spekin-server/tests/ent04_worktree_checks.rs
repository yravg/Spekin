//! ENT-04 (S82, F764-F770): SPEKIN_ALLOWED_ROOTS sandbox, isolated git-worktree coding diff
//! proposals (preserving dirty main tree and catching apply conflicts), real contract check
//! execution (failing scripts fail; unconfigured strict checks stay NotRun), review report
//! follow-up ticket proposals, annotated semver release tags, and HMAC-SHA256 deploy webhooks.

use std::path::Path;
use std::process::Command;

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

fn init_git_repo(dir: &Path) {
    std::fs::create_dir_all(dir.join("src")).unwrap();
    std::fs::write(
        dir.join("src/threshold.ts"),
        "export const VARIANCE_ALERT_PCT = 0.05;\n",
    )
    .unwrap();
    for args in [
        &["init", "-b", "main"][..],
        &["config", "user.email", "test@meranti.example"][..],
        &["config", "user.name", "Meranti Builder"][..],
        &["add", "-A"][..],
        &["commit", "-m", "Initial threshold 5%"][..],
    ] {
        let out = Command::new("git")
            .arg("-C")
            .arg(dir)
            .args(args)
            .output()
            .unwrap();
        assert!(out.status.success(), "git {:?} failed: {:?}", args, out);
    }
}

async fn call_json(app: &Router, req: Request<Body>) -> (StatusCode, Value) {
    let res = app.clone().oneshot(req).await.expect("router responds");
    let status = res.status();
    let bytes = res.into_body().collect().await.expect("body").to_bytes();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

#[tokio::test]
async fn f770_f764_allowed_roots_blocks_outside_paths_and_worktree_proposal_preserves_dirty_tree() {
    let tmp = tempfile::tempdir().unwrap();
    let allowed_dir = tmp.path().join("allowed");
    let outside_dir = tmp.path().join("outside");
    let repo_dir = allowed_dir.join("meranti-site");
    std::fs::create_dir_all(&outside_dir).unwrap();
    init_git_repo(&repo_dir);

    let fs = FsStore::open(tmp.path().join("data")).unwrap();
    let state = AppState::from_fixture_json(SAMPLE)
        .unwrap()
        .with_projects(fs)
        .with_allowed_roots(vec![allowed_dir.clone()]);
    let app = router(state);

    // F770: Linking a folder outside allowed_roots returns 403 path_outside_allowed_roots
    let (st, err) = call_json(
        &app,
        Request::post("/api/links")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({
                    "path": outside_dir.to_string_lossy(),
                    "name": "Forbidden Repo"
                })
                .to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);
    assert_eq!(err["code"], json!("path_outside_allowed_roots"));

    // Linking inside allowed_roots succeeds
    let (st, linked) = call_json(
        &app,
        Request::post("/api/links")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({
                    "path": repo_dir.to_string_lossy(),
                    "name": "Meranti Site"
                })
                .to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let link_id = linked["entry"]["link"]["id"].as_str().unwrap().to_owned();

    // Put an uncommitted dirty edit on a DIFFERENT file in the user's main working tree
    let dirty_notes = repo_dir.join("LOCAL_NOTES.md");
    std::fs::write(&dirty_notes, "Uncommitted owner scratch notes\n").unwrap();

    // F764: Propose a coding change in an isolated git worktree
    let (st, wp) = call_json(
        &app,
        Request::post(format!("/api/links/{link_id}/worktree/propose"))
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({
                    "ticket_id": "T-07",
                    "title": "Tighten variance alert threshold to 3%",
                    "edits": [
                        {
                            "path": "src/threshold.ts",
                            "content": "export const VARIANCE_ALERT_PCT = 0.03;\n"
                        }
                    ]
                })
                .to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let wp_id = wp["id"].as_str().expect("worktree proposal id").to_owned();
    assert!(wp["patch"].as_str().unwrap().contains("0.03"));

    // Main working tree file MUST STILL BE 0.05 before apply, and LOCAL_NOTES.md untouched!
    assert_eq!(
        std::fs::read_to_string(repo_dir.join("src/threshold.ts")).unwrap(),
        "export const VARIANCE_ALERT_PCT = 0.05;\n"
    );
    assert_eq!(
        std::fs::read_to_string(&dirty_notes).unwrap(),
        "Uncommitted owner scratch notes\n"
    );

    // Simulate a conflicting dirty edit to src/threshold.ts -> apply must refuse with 409!
    std::fs::write(
        repo_dir.join("src/threshold.ts"),
        "export const VARIANCE_ALERT_PCT = 0.99; // conflicting local edit\n",
    )
    .unwrap();
    let (st, conflict) = call_json(
        &app,
        Request::post(format!(
            "/api/links/{link_id}/worktree/proposals/{wp_id}/apply"
        ))
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from("{}"))
        .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::CONFLICT);
    assert_eq!(conflict["code"], json!("worktree_patch_conflict"));

    // Restore clean src/threshold.ts (keeping LOCAL_NOTES.md dirty!) -> apply succeeds & commits locally
    std::fs::write(
        repo_dir.join("src/threshold.ts"),
        "export const VARIANCE_ALERT_PCT = 0.05;\n",
    )
    .unwrap();
    let (st, applied) = call_json(
        &app,
        Request::post(format!(
            "/api/links/{link_id}/worktree/proposals/{wp_id}/apply"
        ))
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from("{}"))
        .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(applied["status"], json!("applied"));
    assert_eq!(
        std::fs::read_to_string(repo_dir.join("src/threshold.ts")).unwrap(),
        "export const VARIANCE_ALERT_PCT = 0.03;\n"
    );
    // Unrelated dirty scratch file is still untouched and uncommitted
    assert_eq!(
        std::fs::read_to_string(&dirty_notes).unwrap(),
        "Uncommitted owner scratch notes\n"
    );
}

#[tokio::test]
async fn f766_f767_f768_f769_real_check_execution_ticket_proposal_semver_release_and_hmac_webhook()
{
    let tmp = tempfile::tempdir().unwrap();
    let repo_dir = tmp.path().join("meranti-checks");
    init_git_repo(&repo_dir);

    // Write a real failing check script inside the linked repository
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let script = repo_dir.join("spekin-check.sh");
        std::fs::write(
            &script,
            "#!/bin/sh\necho 'AssertionError: expected 0.03 got 0.05' >&2\nexit 1\n",
        )
        .unwrap();
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
    }

    let fs = FsStore::open(tmp.path().join("data")).unwrap();
    let state = AppState::from_fixture_json(SAMPLE)
        .unwrap()
        .with_projects(fs);
    let app = router(state);

    // Link repo and init project
    let (st, linked) = call_json(
        &app,
        Request::post("/api/links")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({ "path": repo_dir.to_string_lossy(), "name": "Meranti Checks" }).to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let link_id = linked["entry"]["link"]["id"].as_str().unwrap().to_owned();

    let (st, _) = call_json(
        &app,
        Request::post("/api/projects/p-checks/init")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                serde_json::to_string(&InitProjectRequest {
                    name: "Meranti Checks Project".to_owned(),
                    domain: Some(ProjectDomain::Control),
                    idea: Some("Verify real contract checks and release tags.".to_owned()),
                })
                .unwrap(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, _) = call_json(
        &app,
        Request::post("/api/projects/p-checks/revisions/spec/accept")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                serde_json::to_string(&AcceptArtifactRequest {
                    base: 0,
                    content: "# Spec\n\n## R-01: Variance alert threshold 3.0%\n".to_owned(),
                })
                .unwrap(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // F766 (part 1): Running with strict=true while unlinked and no runner stays NotRun (skipped)
    let (st, unlinked_strict) = call_json(
        &app,
        Request::post("/api/projects/p-checks/contracts/run")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({ "contract_id": "C-01", "strict": true }).to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert!(
        unlinked_strict["matrix"]
            .as_array()
            .unwrap()
            .iter()
            .all(|r| r["status"] == "not_run"),
        "strict unlinked check without runner must remain not_run: {unlinked_strict}"
    );

    // Attach linked repo with failing spekin-check.sh -> F766 records real Failed status & stderr log!
    let (st, _) = call_json(
        &app,
        Request::put("/api/projects/p-checks/link")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(json!({ "link_id": link_id }).to_string()))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, failed_run) = call_json(
        &app,
        Request::post("/api/projects/p-checks/contracts/run")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(json!({ "contract_id": "C-01" }).to_string()))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert!(
        failed_run["matrix"]
            .as_array()
            .unwrap()
            .iter()
            .all(|r| r["status"] == "failing")
    );
    let last_log = failed_run["evidence"].as_array().unwrap().last().unwrap()["log"]
        .as_str()
        .unwrap();
    assert!(last_log.contains("AssertionError: expected 0.03 got 0.05"));

    // F767: Propose follow-up remediation ticket in Specification from failing checks
    let (st, ticket_prop) = call_json(
        &app,
        Request::post("/api/projects/p-checks/testing/propose-tickets")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from("{}"))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    assert_eq!(ticket_prop["artifact"], json!("spec"));

    // F768: Invalid release tag is rejected with 422; valid v1.3.0 creates annotated git tag
    let (st, _) = call_json(
        &app,
        Request::post(format!("/api/links/{link_id}/releases"))
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({ "tag": "not-semver", "notes": "bad" }).to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::UNPROCESSABLE_ENTITY);

    let (st, rel) = call_json(
        &app,
        Request::post(format!("/api/links/{link_id}/releases"))
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({
                    "tag": "v1.3.0",
                    "notes": "Tighten variance alert threshold to 3.0%"
                })
                .to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    assert_eq!(rel["tag"], json!("v1.3.0"));
    assert_eq!(
        rel["notes"],
        json!("Tighten variance alert threshold to 3.0%")
    );

    // F769: Signed CI/CD deployment webhook produces valid HMAC-SHA256 signature
    let (st, hook) = call_json(
        &app,
        Request::post(format!("/api/links/{link_id}/deploy/webhook"))
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({
                    "tag": "v1.3.0",
                    "secret": "webhook-signing-key-demo"
                })
                .to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let sig = hook["signature"].as_str().expect("hmac signature");
    assert!(sig.starts_with("sha256=") && sig.len() == 71);
}
