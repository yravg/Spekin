//! S63 PRD interview endpoints: start, answer/skip, Enough write the PRD, accept PRD
//! (including local commit of PRD.md in a linked folder without pushing).

use std::path::Path;
use std::process::{Child, Command};
use std::time::Duration;

use reqwest::StatusCode;
use serde_json::{Value, json};

struct ServerGuard {
    child: Child,
}

impl Drop for ServerGuard {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn free_port() -> u16 {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind free port");
    listener.local_addr().expect("local addr").port()
}

async fn start_server(data: &Path) -> (ServerGuard, reqwest::Client, String) {
    let port = free_port();
    let bind = format!("127.0.0.1:{port}");
    let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/meranti-yard.json");
    let child = Command::new(env!("CARGO_BIN_EXE_spekin-server"))
        .env("SPEKIN_DATA", data)
        .env("SPEKIN_FIXTURE", &fixture)
        .env("SPEKIN_BIND", &bind)
        .spawn()
        .expect("spawn server");
    let guard = ServerGuard { child };
    let client = reqwest::Client::new();
    let base = format!("http://{bind}");
    for _ in 0..80 {
        if let Ok(r) = client.get(format!("{base}/api/health")).send().await
            && r.status() == StatusCode::OK
        {
            return (guard, client, base);
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("server did not answer /api/health");
}

#[tokio::test]
async fn prd_interview_flow_and_linked_folder_local_commit() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let (_guard, client, base) = start_server(tmp.path()).await;

    // Create a git repo folder to link
    let repo = tmp.path().join("linked-yard");
    std::fs::create_dir_all(&repo).unwrap();
    for args in [
        &["init"][..],
        &["config", "user.email", "test@meranti.example"][..],
        &["config", "user.name", "Test"][..],
    ] {
        assert!(
            Command::new("git")
                .current_dir(&repo)
                .args(args)
                .status()
                .unwrap()
                .success()
        );
    }
    std::fs::write(repo.join("README.md"), "# Meranti Yard\n").unwrap();
    assert!(
        Command::new("git")
            .current_dir(&repo)
            .args(["add", "README.md"])
            .status()
            .unwrap()
            .success()
    );
    assert!(
        Command::new("git")
            .current_dir(&repo)
            .args(["commit", "-m", "Init"])
            .status()
            .unwrap()
            .success()
    );

    // Init project and attach linked folder
    let init = client
        .post(format!("{base}/api/projects/yard-s63/init"))
        .json(&json!({
            "name": "Meranti S63",
            "domain": "control",
            "idea": "A cost variance dashboard for the yard's project controls team"
        }))
        .send()
        .await
        .expect("init");
    assert_eq!(init.status(), StatusCode::OK);

    let linked: Value = client
        .post(format!("{base}/api/links"))
        .json(&json!({ "path": repo.to_string_lossy(), "name": "Linked Yard" }))
        .send()
        .await
        .expect("link")
        .json()
        .await
        .expect("json");
    let link_id = linked["entry"]["link"]["id"].as_str().unwrap().to_owned();
    let attach = client
        .put(format!("{base}/api/projects/yard-s63/link"))
        .json(&json!({ "link_id": link_id }))
        .send()
        .await
        .expect("attach");
    assert_eq!(attach.status(), StatusCode::OK);

    // 1. Start interview
    let started: Value = client
        .post(format!("{base}/api/projects/yard-s63/planning/start"))
        .json(&json!({}))
        .send()
        .await
        .expect("start")
        .json()
        .await
        .expect("json");
    assert_eq!(started["phase"], "asking");
    assert_eq!(started["current_question"]["id"], "Q-01");

    // 2. Answer Q-01, skip Q-02
    let ans1: Value = client
        .post(format!("{base}/api/projects/yard-s63/planning/answer"))
        .json(&json!({ "answer": "The project controls lead" }))
        .send()
        .await
        .expect("answer 1")
        .json()
        .await
        .expect("json");
    assert_eq!(ans1["answers"][0]["decision_id"], "D-001");
    assert_eq!(ans1["current_question"]["id"], "Q-02");

    let ans2: Value = client
        .post(format!("{base}/api/projects/yard-s63/planning/answer"))
        .json(&json!({ "skip": true }))
        .send()
        .await
        .expect("skip 2")
        .json()
        .await
        .expect("json");
    assert_eq!(ans2["answers"][1]["decision_id"], "OQ-01");
    assert_eq!(ans2["current_question"]["id"], "Q-03");

    // 3. Enough, write the PRD
    let prd: Value = client
        .post(format!("{base}/api/projects/yard-s63/planning/prd"))
        .json(&json!({}))
        .send()
        .await
        .expect("prd")
        .json()
        .await
        .expect("json");
    assert_eq!(prd["phase"], "prd_draft");
    assert_eq!(prd["prd"]["revision"], 1);
    assert_eq!(prd["prd"]["decided_count"], 1);
    assert_eq!(prd["prd"]["open_count"], 1);

    // 4. Accept PRD r1 -> commits PRD.md locally in linked folder, never pushes
    let accepted: Value = client
        .post(format!("{base}/api/projects/yard-s63/planning/prd/accept"))
        .json(&json!({ "revision": 1 }))
        .send()
        .await
        .expect("accept")
        .json()
        .await
        .expect("json");
    assert_eq!(accepted["phase"], "accepted");
    assert_eq!(accepted["accepted_revision"], 1);
    assert_eq!(accepted["committed_in_folder"], true);
    assert!(repo.join("PRD.md").is_file());

    // Stage bar updated: Planning Ready, Spec Draft from PRD r1
    let stages: Value = client
        .get(format!("{base}/api/projects/yard-s63/stages"))
        .send()
        .await
        .expect("stages")
        .json()
        .await
        .expect("json");
    let arr = stages.as_array().unwrap();
    let plan = arr.iter().find(|s| s["id"] == "planning").unwrap();
    let spec = arr.iter().find(|s| s["id"] == "spec").unwrap();
    assert_eq!(plan["st"], "ok");
    assert_eq!(plan["text"], "Ready · PRD r1");
    assert_eq!(spec["st"], "half");
    assert_eq!(spec["text"], "Draft from PRD r1");

    // 5. Accept the spec draft generated from PRD r1 as spec r1 -> derives contracts and updates stages
    let spec_draft = accepted["spec_draft_markdown"]
        .as_str()
        .expect("spec_draft_markdown present after PRD accept");
    assert!(spec_draft.contains("## R-01:"));

    let spec_rev: Value = client
        .post(format!(
            "{base}/api/projects/yard-s63/revisions/spec/accept"
        ))
        .json(&json!({ "base": 0, "content": spec_draft }))
        .send()
        .await
        .expect("accept spec")
        .json()
        .await
        .expect("json");
    assert_eq!(spec_rev["n"], 1);

    let stages_after: Value = client
        .get(format!("{base}/api/projects/yard-s63/stages"))
        .send()
        .await
        .expect("stages after spec accept")
        .json()
        .await
        .expect("json");
    let arr_after = stages_after.as_array().unwrap();
    let spec_after = arr_after.iter().find(|s| s["id"] == "spec").unwrap();
    assert_eq!(spec_after["st"], "ok");
    assert_eq!(spec_after["text"], "Accepted r1");

    let contracts: Value = client
        .get(format!("{base}/api/projects/yard-s63/contracts"))
        .send()
        .await
        .expect("contracts")
        .json()
        .await
        .expect("json");
    let contract_list = contracts["contracts"].as_array().expect("contracts array");
    assert!(
        !contract_list.is_empty(),
        "accepting spec draft must derive contracts for stages 04-07"
    );
    let testing_after = arr_after.iter().find(|s| s["id"] == "testing").unwrap();
    assert_eq!(testing_after["st"], "half");
}
