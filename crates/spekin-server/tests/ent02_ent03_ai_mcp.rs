//! ENT-02 & ENT-03 (S81, F757-F763): multi-provider Rust LlmProvider, dynamic domain/attachment
//! PRD interview, live planning artifacts, POST/GET proposals, live skill execution, Spekin MCP
//! JSON-RPC 2.0 (/api/mcp), and POST /api/settings/test connection probe.

use std::sync::{Arc, Mutex};

use async_trait::async_trait;
use axum::{
    Router,
    body::Body,
    http::{Request, StatusCode, header},
};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use spekin_core::{AcceptArtifactRequest, InitProjectRequest, ProjectDomain};
use spekin_server::{
    AppState,
    llm::{LlmCompletion, LlmError, LlmPromptRequest, LlmTransport},
    router,
};
use spekin_store_fs::FsStore;
use tower::ServiceExt;

const SAMPLE: &str = include_str!("../../../fixtures/meranti-yard.json");

#[derive(Clone, Default)]
struct RecordingLlm {
    calls: Arc<Mutex<Vec<(String, String, String)>>>,
}

#[async_trait]
impl LlmTransport for RecordingLlm {
    async fn complete(&self, req: LlmPromptRequest) -> Result<LlmCompletion, LlmError> {
        self.calls.lock().unwrap().push((
            req.provider.clone(),
            req.model_id.clone(),
            req.prompt.clone(),
        ));
        Ok(LlmCompletion {
            text: format!(
                "Grounded response from {} ({}) for stage task.",
                req.provider, req.model_id
            ),
            provider: req.provider,
            model_id: req.model_id,
            latency_ms: 12,
        })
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
async fn f757_f763_multi_provider_llm_runner_and_connection_probe_use_stored_settings_without_leaking_keys()
 {
    let fake_llm = RecordingLlm::default();
    let state = AppState::from_fixture_json(SAMPLE)
        .unwrap()
        .with_llm_transport(fake_llm.clone());
    let app = router(state);

    // Save OpenAI provider settings with a write-only placeholder key
    let secret = "test-placeholder-token-4321";
    let (st, _) = call_json(
        &app,
        Request::put("/api/settings")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({
                    "provider": "openai",
                    "model_id": "gpt-5.4",
                    "api_key": secret
                })
                .to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // F763: Probe connection via POST /api/settings/test
    let (st, probe) = call_json(
        &app,
        Request::post("/api/settings/test")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from("{}"))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(probe["ok"], json!(true));
    assert_eq!(probe["provider"], json!("openai"));
    assert_eq!(probe["model_id"], json!("gpt-5.4"));
    assert!(
        !probe.to_string().contains(secret),
        "probe response must never echo raw API key"
    );

    // F757: Stage chat uses configured OpenAI provider instead of failing on missing Claude CLI
    let (st, chat) = call_json(
        &app,
        Request::post("/api/chat/stage")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({
                    "project_id": "meranti-yard",
                    "project_name": "Meranti Yard",
                    "stage": "Specification",
                    "message": "Review variance alert thresholds for offshore packages."
                })
                .to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(chat["model"], json!("gpt-5.4"));
    assert!(
        chat["reply"]
            .as_str()
            .unwrap_or("")
            .contains("openai (gpt-5.4)")
    );
    let recorded = fake_llm.calls.lock().unwrap();
    assert!(recorded.len() >= 2);
}

#[tokio::test]
async fn f758_f759_dynamic_interview_adapts_by_domain_and_attachments_and_seeds_live_planning_artifacts()
 {
    let tmp = tempfile::tempdir().unwrap();
    let fs = FsStore::open(tmp.path()).unwrap();
    let state = AppState::from_fixture_json(SAMPLE)
        .unwrap()
        .with_projects(fs);
    let app = router(state);

    // Init Control project with attached references in idea
    let (st, _) = call_json(
        &app,
        Request::post("/api/projects/p-control/init")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                serde_json::to_string(&InitProjectRequest {
                    name: "Meranti Control".to_owned(),
                    domain: Some(ProjectDomain::Control),
                    idea: Some(
                        "Build a WBS schedule and cost variance workspace.\n\nAttached references:\n- wireframe-home.png (image)\n- wst-spec.md (doc)"
                            .to_owned(),
                    ),
                })
                .unwrap(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // Init Finance project
    let (st, _) = call_json(
        &app,
        Request::post("/api/projects/p-finance/init")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                serde_json::to_string(&InitProjectRequest {
                    name: "Meranti Finance".to_owned(),
                    domain: Some(ProjectDomain::Finance),
                    idea: Some(
                        "Build an AP invoice three-way match and inventory reorder workspace."
                            .to_owned(),
                    ),
                })
                .unwrap(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // Start both interviews: questions/recommendations must differ by domain and mention attachments
    let (st, iv_ctrl) = call_json(
        &app,
        Request::post("/api/projects/p-control/planning/start")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from("{}"))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, iv_fin) = call_json(
        &app,
        Request::post("/api/projects/p-finance/planning/start")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from("{}"))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let q_ctrl = &iv_ctrl["current_question"];
    let q_fin = &iv_fin["current_question"];
    assert_ne!(
        q_ctrl["recommended"], q_fin["recommended"],
        "Control and Finance domains must receive domain-specific interview recommendations"
    );
    let ctrl_combined = format!("{} {}", q_ctrl["question"], q_ctrl["recommended"]);
    assert!(
        ctrl_combined.contains("wireframe-home.png") || ctrl_combined.contains("wst-spec.md"),
        "interview must acknowledge attached references: {ctrl_combined}"
    );

    // Record an answer, compile PRD, and accept PRD -> F759 seeds live pitch & decisions artifacts
    let (st, _) = call_json(
        &app,
        Request::post("/api/projects/p-control/planning/answer")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({ "answer": "Project controls manager reviews WBS variance weekly." })
                    .to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, _) = call_json(
        &app,
        Request::post("/api/projects/p-control/planning/prd")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from("{}"))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, _) = call_json(
        &app,
        Request::post("/api/projects/p-control/planning/prd/accept")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(json!({ "revision": 1 }).to_string()))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, planning) = call_json(
        &app,
        Request::get("/api/projects/p-control/planning")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let accepted = planning["accepted"].as_array().expect("accepted list");
    assert!(
        accepted.iter().any(|a| a["artifact"] == "pitch"),
        "accepting PRD must populate live pitch artifact: {planning}"
    );
    assert!(
        accepted.iter().any(|a| a["artifact"] == "decisions"),
        "accepting PRD must populate live decisions artifact: {planning}"
    );
}

#[tokio::test]
async fn f760_f761_f762_live_proposals_skills_and_mcp_jsonrpc_flow() {
    let tmp = tempfile::tempdir().unwrap();
    let fs = FsStore::open(tmp.path()).unwrap();
    let state = AppState::from_fixture_json(SAMPLE)
        .unwrap()
        .with_llm_transport(RecordingLlm::default())
        .with_projects(fs);
    let app = router(state);

    // Init project & accept spec r1
    let (st, _) = call_json(
        &app,
        Request::post("/api/projects/p-prop/init")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                serde_json::to_string(&InitProjectRequest {
                    name: "Meranti Proposals".to_owned(),
                    domain: Some(ProjectDomain::Control),
                    idea: Some(
                        "Build an offshore variance specification and MCP workflow.".to_owned(),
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
        Request::post("/api/projects/p-prop/revisions/spec/accept")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                serde_json::to_string(&AcceptArtifactRequest {
                    base: 0,
                    content: "# Specification\nR-VAR-02: Alert above 5.0% variance.\n".to_owned(),
                })
                .unwrap(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // F760: Create proposal via POST /api/projects/{id}/proposals
    let (st, created) = call_json(
        &app,
        Request::post("/api/projects/p-prop/proposals")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({
                    "artifact": "spec",
                    "title": "Tighten variance alert threshold to 3.0%",
                    "proposed_content": "# Specification\nR-VAR-02: Alert above 3.0% variance.\n"
                })
                .to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let pid = created["id"].as_str().expect("proposal id").to_owned();
    assert_eq!(created["base"], json!(1));

    // List proposals shows pending proposal
    let (st, listed) = call_json(
        &app,
        Request::get("/api/projects/p-prop/proposals")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert!(
        listed["proposals"]
            .as_array()
            .unwrap()
            .iter()
            .any(|p| p["id"] == pid && p["status"] == "pending")
    );

    // Accept proposal advances spec to r2
    let (st, rev2) = call_json(
        &app,
        Request::post(format!("/api/projects/p-prop/proposals/{pid}/accept"))
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(rev2["n"], json!(2));
    assert!(rev2["content"].as_str().unwrap().contains("3.0%"));

    // F761: Run a skill from the library to emit a reviewable Proposal without mutating spec r2
    let (st, skills_list) = call_json(
        &app,
        Request::get("/api/skills").body(Body::empty()).unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let first_skill_id = skills_list["skills"][0]["manifest"]["id"]
        .as_str()
        .expect("seeded template skill")
        .to_owned();

    let (st, skill_prop) = call_json(
        &app,
        Request::post(format!("/api/projects/p-prop/skills/{first_skill_id}/run"))
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(json!({ "artifact": "spec" }).to_string()))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    assert_eq!(skill_prop["base"], json!(2));

    // F762: Spekin MCP JSON-RPC 2.0 requires bearer token
    let (st, unauth) = call_json(
        &app,
        Request::post("/api/mcp")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize" }).to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);
    assert_eq!(unauth["code"], json!("mcp_unauthorized"));

    // Issue MCP bearer token
    let (st, issued) = call_json(
        &app,
        Request::post("/api/mcp/token")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from("{}"))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let mcp_token = issued["token"].as_str().expect("mcp token").to_owned();
    assert!(mcp_token.starts_with("spk_mcp_") && mcp_token.len() >= 50);

    // GET /api/mcp/token masks the secret
    let (st, meta) = call_json(
        &app,
        Request::get("/api/mcp/token").body(Body::empty()).unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(meta["active"], json!(true));
    assert!(!meta.to_string().contains(&mcp_token));

    // Authenticated JSON-RPC initialize + resources/read + tools/call spekin_propose_change
    let (st, init_rpc) = call_json(
        &app,
        Request::post("/api/mcp")
            .header(header::CONTENT_TYPE, "application/json")
            .header(header::AUTHORIZATION, format!("Bearer {mcp_token}"))
            .body(Body::from(
                json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize" }).to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(
        init_rpc["result"]["serverInfo"]["name"],
        json!("spekin-mcp")
    );

    let (st, read_rpc) = call_json(
        &app,
        Request::post("/api/mcp")
            .header(header::CONTENT_TYPE, "application/json")
            .header(header::AUTHORIZATION, format!("Bearer {mcp_token}"))
            .body(Body::from(
                json!({
                    "jsonrpc": "2.0",
                    "id": 2,
                    "method": "resources/read",
                    "params": { "uri": "spekin://projects/p-prop/spec" }
                })
                .to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert!(
        read_rpc["result"]["contents"][0]["text"]
            .as_str()
            .unwrap_or("")
            .contains("3.0%")
    );

    let (st, tool_rpc) = call_json(
        &app,
        Request::post("/api/mcp")
            .header(header::CONTENT_TYPE, "application/json")
            .header(header::AUTHORIZATION, format!("Bearer {mcp_token}"))
            .body(Body::from(
                json!({
                    "jsonrpc": "2.0",
                    "id": 3,
                    "method": "tools/call",
                    "params": {
                        "name": "spekin_propose_change",
                        "arguments": {
                            "project_id": "p-prop",
                            "artifact": "spec",
                            "title": "Add audit reason requirement via MCP",
                            "proposed_content": "# Specification\nR-VAR-02: Alert above 3.0% variance with audit reason.\n"
                        }
                    }
                })
                .to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(tool_rpc["result"]["isError"], json!(false));

    // Revoke MCP token -> subsequent call is 401
    let res = app
        .clone()
        .oneshot(
            Request::delete("/api/mcp/token")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::NO_CONTENT);

    let (st, _) = call_json(
        &app,
        Request::post("/api/mcp")
            .header(header::CONTENT_TYPE, "application/json")
            .header(header::AUTHORIZATION, format!("Bearer {mcp_token}"))
            .body(Body::from(
                json!({ "jsonrpc": "2.0", "id": 4, "method": "initialize" }).to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);
}
