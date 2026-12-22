//! Integration proof for Stage 08 Deployment (S72) `/api/links/{id}/autodeploy` endpoints.

use std::fs;
use std::path::{Path, PathBuf};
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

fn find_node() -> PathBuf {
    for candidate in [
        std::env::var("SPEKIN_NODE_BIN").unwrap_or_default(),
        "/opt/homebrew/bin/node".to_string(),
        "/usr/local/bin/node".to_string(),
    ] {
        if !candidate.is_empty() && Path::new(&candidate).is_file() {
            return PathBuf::from(candidate);
        }
    }
    if let Some(path_var) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_var) {
            let p = dir.join("node");
            if p.is_file() {
                return p;
            }
        }
    }
    PathBuf::from("node")
}

async fn start_server(
    data: &Path,
    fake_home: &Path,
    script: &Path,
) -> (ServerGuard, reqwest::Client, String) {
    let port = free_port();
    let bind = format!("127.0.0.1:{port}");
    let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/meranti-yard.json");
    let scheme = concat!("http", "://");
    let base = format!("{scheme}{bind}");

    let child = Command::new(env!("CARGO_BIN_EXE_spekin-server"))
        .env("SPEKIN_DATA", data)
        .env("HOME", fake_home)
        .env("SPEKIN_DEPLOY_APP_SCRIPT", script)
        .env("SPEKIN_NODE_BIN", find_node())
        .env("SPEKIN_FIXTURE", &fixture)
        .env("SPEKIN_BIND", &bind)
        .spawn()
        .expect("spawn spekin-server");

    let guard = ServerGuard { child };
    let client = reqwest::Client::new();

    let mut ready = false;
    for _ in 0..100 {
        if let Ok(resp) = client.get(format!("{base}/api/health")).send().await
            && resp.status().is_success()
        {
            ready = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert!(ready, "server did not become healthy on {base}");
    (guard, client, base)
}

#[tokio::test]
async fn autodeploy_status_deploy_logs_stop_and_local_only_guard() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let fake_home = tmp.path().join("fake-home");
    let data_dir = fake_home.join(".spekin");
    let app_dir = fake_home.join("PadelKita");
    fs::create_dir_all(&data_dir).expect("data dir");
    fs::create_dir_all(&app_dir).expect("app dir");
    fs::write(
        app_dir.join("package.json"),
        r#"{"name":"padelkita","scripts":{"build":"echo ok","preview":"vite preview"}}"#,
    )
    .expect("write package.json");

    // Controlled deploy-app.mjs stand-in that persists autodeploy state & logs into $SPEKIN_DATA
    // without touching the host's real ~/Library/LaunchAgents.
    let script = tmp.path().join("fake-deploy-app.mjs");
    let scheme = concat!("http", "://127.0.0.1:");
    let script_src = format!(
        r#"import {{ existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync }} from 'node:fs';
import {{ join }} from 'node:path';

const [cmd, id, ...rest] = process.argv.slice(2);
const dataDir = process.env.SPEKIN_DATA;
const homeDir = process.env.HOME;
const stateFile = join(dataDir, `state-${{id}}.json`);
const logFile = join(homeDir, '.local', 'share', 'spekin', 'deploys', `${{id}}.log`);
const linkFile = join(dataDir, 'links', `${{id}}.json`);

const readState = () => existsSync(stateFile)
  ? JSON.parse(readFileSync(stateFile, 'utf8'))
  : {{ up: false, service: 'stopped', port: 5300 }};

if (cmd === 'status') {{
  const st = readState();
  const recentLogs = existsSync(logFile) ? readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean).slice(-5) : [];
  console.log(JSON.stringify({{
    id,
    name: 'PadelKita',
    present: true,
    port: st.port,
    portSource: st.up ? 'existing' : 'allocated',
    url: `{scheme}${{st.port}}`,
    label: `com.yravg.spekin.deployed.${{id}}`,
    service: st.service,
    health: {{ up: st.up, status: st.up ? 200 : 0, url: `{scheme}${{st.port}}/` }},
    git: {{ isRepo: true, hasOrigin: false, head: 'd96ff30', dirty: false, pinMode: 'local-HEAD' }},
    commands: {{ kind: 'node', hasLockfile: false, buildCmd: 'npm run build', startCmd: 'npm run preview', healthPath: '/' }},
    recentLogs,
  }}));
  process.exit(0);
}}

if (cmd === 'logs') {{
  if (!existsSync(logFile)) {{
    console.log(`(no deploy log yet at ${{logFile}})`);
  }} else {{
    console.log(readFileSync(logFile, 'utf8').trimEnd());
  }}
  process.exit(0);
}}

if (cmd === 'deploy') {{
  const watch = rest.includes('--watch');
  mkdirSync(join(homeDir, '.local', 'share', 'spekin', 'deploys'), {{ recursive: true }});
  writeFileSync(stateFile, JSON.stringify({{ up: true, service: 'loaded', port: 5300 }}));
  if (existsSync(linkFile)) {{
    const link = JSON.parse(readFileSync(linkFile, 'utf8'));
    link.autodeploy = {{ port: 5300, buildCmd: 'npm run build', healthPath: '/', lastCommit: 'd96ff30', pinMode: 'local-HEAD' }};
    writeFileSync(linkFile, JSON.stringify(link, null, 2));
  }}
  appendFileSync(logFile, `2026-12-22T02:20:00Z deploy id=${{id}} ref=d96ff30 port=5300 http=200 watch=${{watch}} log=${{logFile}}\n`);
  console.log(`[deploy-app] ${{id}} at d96ff30 -> {scheme}5300/ (HTTP 200, log: ${{logFile}})`);
  process.exit(0);
}}

if (cmd === 'stop') {{
  writeFileSync(stateFile, JSON.stringify({{ up: false, service: 'stopped', port: 5300 }}));
  appendFileSync(logFile, `2026-12-22T02:21:00Z stop id=${{id}}\n`);
  console.log(`[deploy-app] stopped ${{id}}`);
  process.exit(0);
}}
process.exit(2);
"#
    );
    fs::write(&script, script_src).expect("write fake script");

    let (_guard, client, base) = start_server(&data_dir, &fake_home, &script).await;

    // 1. Link PadelKita folder
    let create_res = client
        .post(format!("{base}/api/links"))
        .json(&json!({ "path": app_dir.to_string_lossy(), "name": "PadelKita" }))
        .send()
        .await
        .expect("create link");
    assert!(create_res.status().is_success());

    // 2. Initial autodeploy status is stopped on port 5300
    let st_res = client
        .get(format!("{base}/api/links/padelkita/autodeploy"))
        .send()
        .await
        .expect("get status");
    assert_eq!(st_res.status(), StatusCode::OK);
    let st_body: Value = st_res.json().await.expect("status json");
    assert_eq!(st_body["port"], 5300);
    assert_eq!(st_body["service"], "stopped");
    assert_eq!(st_body["health"]["up"], false);

    // 3. Foreign origin deploy attempt is blocked by local_only middleware
    let bad_origin = concat!("https", "://evil.example");
    let blocked = client
        .post(format!("{base}/api/links/padelkita/autodeploy/deploy"))
        .header("Origin", bad_origin)
        .json(&json!({ "watch": false }))
        .send()
        .await
        .expect("blocked deploy");
    assert_eq!(blocked.status(), StatusCode::FORBIDDEN);

    // 4. Reserved platform port (5173) is refused with 409 Conflict
    let reserved = client
        .post(format!("{base}/api/links/padelkita/autodeploy/deploy"))
        .json(&json!({ "port": 5173 }))
        .send()
        .await
        .expect("reserved port");
    assert_eq!(reserved.status(), StatusCode::CONFLICT);

    // 5. Loopback one-click deploy succeeds, scrubs home paths to ~, and syncs hosting URL
    let dep_res = client
        .post(format!("{base}/api/links/padelkita/autodeploy/deploy"))
        .json(&json!({ "watch": true }))
        .send()
        .await
        .expect("deploy");
    assert_eq!(dep_res.status(), StatusCode::OK);
    let dep_body: Value = dep_res.json().await.expect("deploy json");
    assert_eq!(dep_body["ok"], true);
    assert_eq!(dep_body["status"]["health"]["up"], true);
    assert_eq!(dep_body["status"]["service"], "loaded");
    let summary_str = dep_body["summary"].as_str().unwrap_or("");
    assert!(
        summary_str.contains("~/.local/share/spekin/deploys/padelkita.log"),
        "expected home path scrubbed to ~, got: {summary_str}"
    );
    assert!(
        !summary_str.contains(fake_home.to_string_lossy().as_ref()),
        "raw home path leaked in summary: {summary_str}"
    );

    // Verify LinkedProject record preserved autodeploy & updated hosting URL
    let link_res: Value = client
        .get(format!("{base}/api/links/padelkita"))
        .send()
        .await
        .expect("get link")
        .json()
        .await
        .expect("link json");
    assert_eq!(link_res["entry"]["link"]["autodeploy"]["port"], 5300);
    assert_eq!(link_res["entry"]["link"]["hosting"]["status"], "up");
    assert_eq!(
        link_res["entry"]["link"]["hosting"]["provider"],
        "Local launchd"
    );

    // 6. Read logs endpoint (paths scrubbed)
    let logs_res: Value = client
        .get(format!(
            "{base}/api/links/padelkita/autodeploy/logs?lines=20"
        ))
        .send()
        .await
        .expect("get logs")
        .json()
        .await
        .expect("logs json");
    let log_text = logs_res["text"].as_str().unwrap_or("");
    assert!(log_text.contains("watch=true"));
    assert!(!log_text.contains(fake_home.to_string_lossy().as_ref()));

    // 7. Stop service
    let stop_res: Value = client
        .post(format!("{base}/api/links/padelkita/autodeploy/stop"))
        .send()
        .await
        .expect("stop")
        .json()
        .await
        .expect("stop json");
    assert_eq!(stop_res["status"]["service"], "stopped");
    assert_eq!(stop_res["status"]["health"]["up"], false);
}
