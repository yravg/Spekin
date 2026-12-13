//! S60 live contracts, on-demand check runs, evidence persistence, and project-to-folder link.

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
async fn live_project_generates_contracts_runs_checks_and_links_folder() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let (_guard, client, base) = start_server(tmp.path()).await;

    // 1. Init a real project
    let res = client
        .post(format!("{base}/api/projects/yard-s60/init"))
        .json(&json!({
            "name": "Meranti S60",
            "domain": "control",
            "idea": "A cost variance dashboard for the yard's project controls team"
        }))
        .send()
        .await
        .expect("init");
    assert_eq!(res.status(), StatusCode::OK);

    // Initially empty contracts
    let empty: Value = client
        .get(format!("{base}/api/projects/yard-s60/contracts"))
        .send()
        .await
        .expect("contracts")
        .json()
        .await
        .expect("json");
    assert_eq!(empty["contracts"].as_array().unwrap().len(), 0);

    // 2. Accept a spec revision -> generates contracts automatically
    let spec_md = "# Spec\n\n## R-01: Variance list renders every cost package\n\n## R-02: API persists variance alerts\n";
    let res = client
        .post(format!(
            "{base}/api/projects/yard-s60/revisions/spec/accept"
        ))
        .json(&json!({ "base": 0, "content": spec_md }))
        .send()
        .await
        .expect("accept spec");
    assert_eq!(res.status(), StatusCode::OK);

    let after_spec: Value = client
        .get(format!("{base}/api/projects/yard-s60/contracts"))
        .send()
        .await
        .expect("contracts")
        .json()
        .await
        .expect("json");
    let contracts = after_spec["contracts"].as_array().unwrap();
    assert_eq!(contracts.len(), 2);
    assert_eq!(contracts[0]["id"], "C-01");
    assert_eq!(contracts[0]["stage"], "frontend");
    assert_eq!(contracts[1]["id"], "C-02");
    assert_eq!(contracts[1]["stage"], "backend");
    assert_eq!(after_spec["evidence"].as_array().unwrap().len(), 0);

    // 3. Run C-01 on demand -> stores evidence and marks C-01 met
    let ran: Value = client
        .post(format!("{base}/api/projects/yard-s60/contracts/run"))
        .json(&json!({ "contract_id": "C-01" }))
        .send()
        .await
        .expect("run C-01")
        .json()
        .await
        .expect("json");
    assert!(ran["evidence"].as_array().unwrap().len() >= 2);
    let c1_rows: Vec<_> = ran["matrix"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|r| r["contract"] == "C-01")
        .collect();
    assert!(c1_rows.iter().all(|r| r["status"] == "met"));

    // Stages reflect the computed contract status
    let stages: Value = client
        .get(format!("{base}/api/projects/yard-s60/stages"))
        .send()
        .await
        .expect("stages")
        .json()
        .await
        .expect("json");
    let front = stages
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["id"] == "frontend")
        .unwrap();
    assert_eq!(front["st"], "ok");
    assert_eq!(front["text"], "1 of 1 met");

    // 4. Create a linked folder and attach it to the project
    let folder = tmp.path().join("my-repo");
    std::fs::create_dir_all(&folder).unwrap();
    let linked: Value = client
        .post(format!("{base}/api/links"))
        .json(&json!({ "path": folder.to_string_lossy(), "name": "My Repo" }))
        .send()
        .await
        .expect("create link")
        .json()
        .await
        .expect("json");
    let link_id = linked["entry"]["link"]["id"]
        .as_str()
        .expect("link id")
        .to_owned();

    let attached: Value = client
        .put(format!("{base}/api/projects/yard-s60/link"))
        .json(&json!({ "link_id": link_id }))
        .send()
        .await
        .expect("attach link")
        .json()
        .await
        .expect("json");
    assert_eq!(attached["record"]["link_id"], link_id);

    // Detaching works
    let detached: Value = client
        .put(format!("{base}/api/projects/yard-s60/link"))
        .json(&json!({ "link_id": null }))
        .send()
        .await
        .expect("detach link")
        .json()
        .await
        .expect("json");
    assert!(detached["record"].get("link_id").is_none());
}
