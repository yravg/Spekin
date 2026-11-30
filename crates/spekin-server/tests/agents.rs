//! OD-B1: the `health` and `agents` groups of the engine's API (ADR 0009). Detection runs against a
//! temporary home with a fake [`Prober`], so no test runs an agent. The recorded engine answers are
//! checked by `npm run gate:od:fixture`.

use std::collections::BTreeMap;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use async_trait::async_trait;
use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Request, StatusCode, header},
};
use serde_json::{Value, json};
use spekin_core::MemoryStore;
use spekin_server::agents::{AgentHost, ProbeRequest, ProbeResult, Prober, SpawnFailure};
use spekin_server::hardening::HardeningConfig;
use spekin_server::seed::seed_from_fixture;
use spekin_server::{AppState, Backend, DEFAULT_NOW, router};
use tempfile::TempDir;
use tower::ServiceExt;

/// Answers by `<file under home> <args>`. A call nobody scripted exits 64, and every call is kept.
#[derive(Default)]
struct Fake {
    home: PathBuf,
    answers: Mutex<BTreeMap<String, ProbeResult>>,
    calls: Mutex<Vec<(String, BTreeMap<String, String>)>>,
    delay: Mutex<Duration>,
}

#[async_trait]
impl Prober for Fake {
    async fn run(&self, request: ProbeRequest) -> ProbeResult {
        let program = request
            .program
            .strip_prefix(&self.home)
            .unwrap_or(&request.program);
        let key = format!("{} {}", program.display(), request.args.join(" "));
        self.calls.lock().unwrap().push((key.clone(), request.env));
        let delay = *self.delay.lock().unwrap();
        tokio::time::sleep(delay).await;
        self.answers
            .lock()
            .unwrap()
            .get(&key)
            .cloned()
            .unwrap_or(ProbeResult::Exited {
                code: 64,
                stdout: String::new(),
                stderr: String::new(),
            })
    }
}

fn ok(stdout: &str) -> ProbeResult {
    ProbeResult::Exited {
        code: 0,
        stdout: format!("{stdout}\n"),
        stderr: String::new(),
    }
}

fn exit(code: i32, stderr: &str) -> ProbeResult {
    ProbeResult::Exited {
        code,
        stdout: String::new(),
        stderr: format!("{stderr}\n"),
    }
}

struct Machine {
    dir: TempDir,
    env: BTreeMap<String, String>,
    fake: Arc<Fake>,
}

impl Machine {
    fn new() -> Self {
        let dir = TempDir::new().unwrap();
        let home = dir.path().join("home");
        std::fs::create_dir_all(&home).unwrap();
        let env = BTreeMap::from([
            ("HOME".to_owned(), home.display().to_string()),
            ("OD_AGENT_HOME".to_owned(), home.display().to_string()),
            ("PATH".to_owned(), home.join("bin").display().to_string()),
        ]);
        let fake = Arc::new(Fake {
            home,
            ..Fake::default()
        });
        Self { dir, env, fake }
    }

    fn home(&self) -> PathBuf {
        self.fake.home.clone()
    }

    fn at(&self, relative: &str) -> String {
        self.home().join(relative).display().to_string()
    }

    fn file(&self, relative: &str, content: &str, mode: u32) -> &Self {
        let path = self.home().join(relative);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, content).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(mode)).unwrap();
        self
    }

    /// An executable that answers `--version` with `version`.
    fn cli(&self, relative: &str, version: &str) -> &Self {
        self.file(relative, "", 0o755)
            .answer(&format!("{relative} --version"), ok(version))
    }

    fn answer(&self, call: &str, result: ProbeResult) -> &Self {
        self.fake
            .answers
            .lock()
            .unwrap()
            .insert(call.to_owned(), result);
        self
    }

    fn settings(&self, config: Value) -> &Self {
        let data = self.dir.path().join("od");
        std::fs::create_dir_all(&data).unwrap();
        std::fs::write(data.join("app-config.json"), config.to_string()).unwrap();
        self
    }

    fn app(&self) -> Router {
        router(self.state())
    }

    fn state(&self) -> AppState {
        let text = std::fs::read_to_string(
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/meranti-yard.json"),
        )
        .unwrap();
        let (id, seed) = seed_from_fixture(&text, DEFAULT_NOW).unwrap();
        let state = AppState::with_store(Backend::Memory(MemoryStore::from_seed(id, seed)));
        let host = AgentHost::new(
            self.env.clone(),
            Some(self.dir.path().join("od")),
            self.fake.clone(),
        );
        state.with_agent_host(host)
    }

    async fn agents(&self) -> Vec<Value> {
        let (status, body) = send(self.app(), get("/api/agents")).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        serde_json::from_str::<Value>(&body).unwrap()["agents"]
            .as_array()
            .unwrap()
            .clone()
    }

    fn calls(&self) -> Vec<String> {
        let mut calls: Vec<String> = self
            .fake
            .calls
            .lock()
            .unwrap()
            .iter()
            .map(|(call, _)| call.clone())
            .collect();
        calls.sort();
        calls
    }

    fn env_of(&self, call: &str) -> BTreeMap<String, String> {
        let calls = self.fake.calls.lock().unwrap();
        calls
            .iter()
            .find(|(c, _)| c == call)
            .unwrap_or_else(|| panic!("no call {call}"))
            .1
            .clone()
    }
}

fn agent<'a>(agents: &'a [Value], id: &str) -> &'a Value {
    agents
        .iter()
        .find(|a| a["id"] == id)
        .unwrap_or_else(|| panic!("no agent {id}"))
}

fn reasons(agent: &Value) -> Vec<&str> {
    agent["diagnostics"].as_array().map_or_else(Vec::new, |d| {
        d.iter().map(|d| d["reason"].as_str().unwrap()).collect()
    })
}

fn get(uri: &str) -> Request<Body> {
    Request::get(uri)
        .header(header::HOST, "127.0.0.1:8787")
        .body(Body::empty())
        .unwrap()
}

/// As `curl -X POST`, a browser and the gate send a body-less POST: with a zero length.
fn post(uri: &str) -> Request<Body> {
    Request::post(uri)
        .header(header::HOST, "127.0.0.1:8787")
        .header(header::CONTENT_LENGTH, "0")
        .body(Body::empty())
        .unwrap()
}

async fn send(app: Router, request: Request<Body>) -> (StatusCode, String) {
    let response = app.oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    (status, String::from_utf8(bytes.to_vec()).unwrap())
}

#[tokio::test]
async fn health_answers_in_the_engines_shape() {
    let (status, body) = send(Machine::new().app(), get("/api/health")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        serde_json::from_str::<Value>(&body).unwrap(),
        json!({"ok": true, "version": "0.27.3", "amrTerminalReporter": {
            "status": "active", "pending": 0, "delivered": 0, "unsupported": 0,
            "terminalFailed": 0, "oldestPendingAgeMs": null}})
    );
}

#[tokio::test]
async fn an_empty_computer_lists_every_agent_as_not_found_and_runs_nothing() {
    let machine = Machine::new();
    let agents = machine.agents().await;
    assert_eq!(agents.len(), 27);
    assert_eq!(
        (agents[0]["id"].as_str(), agents[26]["id"].as_str()),
        (Some("amr"), Some("atomcode"))
    );
    assert!(
        agents
            .iter()
            .all(|a| a["available"] == false && a["modelsSource"] == "fallback")
    );
    assert!(
        agents
            .iter()
            .all(|a| a.get("path").is_none() && a.get("version").is_none())
    );
    let claude = agent(&agents, "claude");
    let diagnostic = &claude["diagnostics"][0];
    assert_eq!(diagnostic["reason"], "not-on-path");
    assert_eq!(
        diagnostic["message"],
        "Claude Code (`claude`) was not found on your PATH."
    );
    assert_eq!(diagnostic["searchedDirs"][0], machine.at("bin"));
    assert!(diagnostic["searchedDirs"].as_array().unwrap().len() <= 24);
    assert_eq!(
        diagnostic["fixActions"],
        json!([{"kind": "openInstall"}, {"kind": "setEnv", "envKey": "CLAUDE_BIN"}, {"kind": "rescan"}])
    );
    assert_eq!(
        claude["docsUrl"],
        "https://docs.anthropic.com/en/docs/claude-code"
    );
    assert_eq!(
        agent(&agents, "amr")["installUrl"],
        "https://open-design.ai/cloud/dashboard"
    );
    // Probe-only fields of the table stay inside the server.
    for hidden in ["fallbackBins", "authProbe", "versionPolicy", "helpArgs"] {
        assert!(claude.get(hidden).is_none(), "{hidden}");
    }
    assert!(machine.calls().is_empty());
}

#[tokio::test]
async fn a_cli_is_found_by_name_by_fallback_name_and_in_the_toolchain_folders() {
    let machine = Machine::new();
    machine
        .cli("bin/openclaude", "2.1.0 (Claude Code)")
        .answer("bin/openclaude auth status", ok(r#"{"loggedIn": true}"#))
        .cli(".local/bin/aider", "aider 0.80.0\nsecond line");
    let agents = machine.agents().await;
    let claude = agent(&agents, "claude");
    assert_eq!(claude["available"], true);
    assert_eq!(claude["path"], machine.at("bin/openclaude"));
    assert_eq!(claude["version"], "2.1.0 (Claude Code)");
    assert_eq!(claude["authStatus"], "ok");
    assert!(claude.get("diagnostics").is_none());
    assert_eq!(agent(&agents, "aider")["version"], "aider 0.80.0");
    // Only the version and sign-in probes: no model list, help or flag probe.
    assert_eq!(
        machine.calls(),
        [
            ".local/bin/aider --version",
            "bin/openclaude --version",
            "bin/openclaude auth status",
        ]
    );
}

#[tokio::test]
async fn sign_in_state_is_missing_unknown_or_given_by_an_api_key() {
    let mut machine = Machine::new();
    machine
        .cli("bin/codex", "codex-cli 0.99.0")
        .answer("bin/codex login status", exit(1, "Not logged in"))
        .cli("bin/cursor-agent", "1")
        .answer(
            "bin/cursor-agent status",
            exit(2, "status service did not answer"),
        )
        .cli("bin/claude", "2");
    machine
        .env
        .insert("ANTHROPIC_API_KEY".to_owned(), "test-key".to_owned());
    let agents = machine.agents().await;
    let codex = agent(&agents, "codex");
    assert_eq!(codex["authStatus"], "missing");
    assert_eq!(
        codex["authMessage"],
        "Codex CLI appears to be installed but is not authenticated. Sign in with the CLI in a terminal, then rescan. If OpenDesign was launched outside an interactive shell, your shell rc files (e.g. ~/.zshrc) may not be loaded into its environment."
    );
    assert_eq!(
        codex["diagnostics"][0],
        json!({"reason": "auth-missing", "severity": "error", "message": codex["authMessage"], "detail": "Not logged in", "fixActions": [{"kind": "openDocs"}, {"kind": "rescan"}]})
    );
    let cursor = agent(&agents, "cursor-agent");
    assert_eq!(cursor["authStatus"], "unknown");
    assert_eq!(
        cursor["authMessage"],
        "Cursor Agent authentication status could not be verified with `cursor-agent status`."
    );
    assert_eq!(reasons(cursor), ["auth-unknown"]);
    assert_eq!(agent(&agents, "claude")["authStatus"], "ok");
    assert!(
        !machine
            .calls()
            .contains(&"bin/claude auth status".to_owned())
    );
}

#[tokio::test]
async fn a_codex_provider_key_from_its_config_file_counts_as_signed_in() {
    let mut machine = Machine::new();
    machine.cli("bin/codex", "1").file(
        ".codex/config.toml",
        "model_provider = \"azure\" # mine\n[model_providers.azure]\nenv_key = \"MY_KEY\"\n",
        0o600,
    );
    machine
        .env
        .insert("MY_KEY".to_owned(), "test-key".to_owned());
    assert_eq!(agent(&machine.agents().await, "codex")["authStatus"], "ok");
    assert_eq!(machine.calls(), ["bin/codex --version"]);
}

#[tokio::test]
async fn a_bin_variable_wins_over_the_path_and_an_invalid_one_is_ignored() {
    let mut machine = Machine::new();
    machine
        .cli("bin/qodercli", "from-path")
        .cli("override/qoder", "from-env")
        .cli("bin/traecli", "trae");
    machine
        .env
        .insert("QODER_BIN".to_owned(), machine.at("override/qoder"));
    machine
        .env
        .insert("TRAE_CLI_BIN".to_owned(), machine.at("override/missing"));
    let agents = machine.agents().await;
    let qoder = agent(&agents, "qoder");
    assert_eq!(
        (&qoder["path"], &qoder["version"]),
        (&json!(machine.at("override/qoder")), &json!("from-env"))
    );
    assert_eq!(
        agent(&agents, "trae-cli")["path"],
        machine.at("bin/traecli")
    );
}

#[tokio::test]
async fn a_settings_override_wins_and_an_invalid_one_is_named() {
    let machine = Machine::new();
    machine
        .cli("bin/copilot", "from-path")
        .cli("override/copilot", "from-settings")
        .cli("override/dsh", "0.1.1-rc.2")
        .settings(json!({"agentCliEnv": {
            "copilot": {"COPILOT_BIN": "  ~/override/copilot "},
            "kiro": {"KIRO_BIN": "~/override/missing-kiro"},
            // Not a key Settings may set: dropped.
            "deepseek-harness": {"DSH_BIN": "~/override/dsh"},
        }}));
    let agents = machine.agents().await;
    assert_eq!(agent(&agents, "copilot")["version"], "from-settings");
    assert_eq!(agent(&agents, "deepseek-harness")["available"], false);
    let kiro = &agent(&agents, "kiro")["diagnostics"][0];
    assert_eq!(kiro["reason"], "configured-bin-invalid");
    assert_eq!(kiro["detail"], "~/override/missing-kiro");
    assert_eq!(
        kiro["message"],
        "Kiro CLI's configured binary (KIRO_BIN) was not found or is not executable."
    );
}

#[tokio::test]
async fn settings_api_keys_need_a_base_url_or_an_explicit_choice() {
    let machine = Machine::new();
    machine
        .cli("bin/claude", "2")
        .cli("bin/codex", "1")
        .answer("bin/claude auth status", ok(r#"{"loggedIn": false}"#))
        .settings(json!({
            "agentCliEnv": {"claude": {"ANTHROPIC_API_KEY": "stale"}, "codex": {"OPENAI_API_KEY": "chosen"}},
            "agentCliEnvIntent": {"codex": {"apiKeyOverride": true}},
        }));
    let agents = machine.agents().await;
    assert_eq!(agent(&agents, "claude")["authStatus"], "missing");
    assert_eq!(agent(&agents, "codex")["authStatus"], "ok");
}

#[tokio::test]
async fn a_broken_install_is_walked_past_and_reported_when_nothing_else_is_there() {
    let mut machine = Machine::new();
    let path = format!("{}:{}", machine.at("bin"), machine.at("bin2"));
    machine.env.insert("PATH".to_owned(), path);
    machine
        .cli("bin/kimi", "never")
        .answer("bin/kimi --version", exit(127, ""))
        .cli("bin2/kimi", "kimi 1.0.0")
        .cli("bin/vibe-acp", "never")
        .answer(
            "bin/vibe-acp --version",
            ProbeResult::Failed(SpawnFailure::NotFound),
        )
        .cli("bin/deepseek", "never")
        .answer(
            "bin/deepseek --version",
            ProbeResult::Failed(SpawnFailure::NotExecutable),
        )
        .cli("bin/kilo", "never")
        .answer(
            "bin/kilo --version",
            exit(1, "Error: Cannot find module '/x'"),
        )
        .cli("bin/hermes", "never")
        .answer("bin/hermes --version", exit(1, "no such option"))
        .cli("bin/devin", "never")
        .answer(
            "bin/devin --version",
            ProbeResult::Killed {
                stdout: String::new(),
                stderr: String::new(),
            },
        );
    let agents = machine.agents().await;
    assert_eq!(agent(&agents, "kimi")["path"], machine.at("bin2/kimi"));
    for (id, reason) in [
        ("vibe", "shim-broken"),
        ("deepseek", "not-executable"),
        ("kilo", "shim-broken"),
    ] {
        let found = agent(&agents, id);
        assert_eq!(found["available"], false, "{id}");
        assert_eq!(reasons(found), [reason], "{id}");
        assert_eq!(found["diagnostics"][0]["detail"], found["path"], "{id}");
        assert!(found.get("version").is_none(), "{id}");
    }
    // It ran and failed, or never ended: installed, version unknown.
    for id in ["hermes", "devin"] {
        let found = agent(&agents, id);
        assert_eq!(
            (&found["available"], &found["version"]),
            (&json!(true), &Value::Null),
            "{id}"
        );
    }
}

#[tokio::test]
async fn the_harness_needs_a_version_and_its_profile() {
    let machine = Machine::new();
    machine.cli("bin/dsh", "not a version");
    let agents = machine.agents().await;
    let found = agent(&agents, "deepseek-harness");
    assert_eq!(reasons(found), ["version-probe-failed"]);
    assert_eq!(
        (&found["available"], &found["version"]),
        (&json!(false), &Value::Null)
    );

    machine.cli("bin/dsh", "v9.9.9");
    let agents = machine.agents().await;
    assert_eq!(
        reasons(agent(&agents, "deepseek-harness")),
        ["runtime-profile-incompatible"]
    );

    machine.file(".dsh/profiles/open-design/package.json", "{}", 0o644);
    let agents = machine.agents().await;
    assert_eq!(
        reasons(agent(&agents, "deepseek-harness")),
        ["runtime-profile-incompatible"]
    );

    machine.answer(
        "bin/dsh --profile open-design --probe",
        ok(r#"{"v":1,"type":"probe","runtime":"open-design","protocol_version":1,"plugin_version":"0.4.0","capabilities":{"session_resume":true,"session_cancel":true,"structured_events":true}}"#),
    );
    let agents = machine.agents().await;
    let found = agent(&agents, "deepseek-harness");
    assert_eq!(
        (&found["available"], &found["version"]),
        (&json!(true), &json!("9.9.9"))
    );
    assert_eq!(found["diagnostics"][0]["reason"], "untested-version");
    assert_eq!(
        found["diagnostics"][0]["message"],
        "DeepSeek Harness 9.9.9 has not been tested with this OpenDesign build."
    );

    machine.cli("bin/dsh", "0.1.2-rc.4");
    assert!(
        agent(&machine.agents().await, "deepseek-harness")
            .get("diagnostics")
            .is_none()
    );
}

#[tokio::test]
async fn model_lists_are_read_from_the_clis_own_files() {
    let machine = Machine::new();
    machine
        .cli("bin/claude", "2")
        .cli("bin/qwen", "1")
        .file(".config/mms/model-routes.json", r#"{"routes":{"z-route":{},"a-route":{},"bad id":{}}}"#, 0o600)
        .file(".qwen/settings.json", r#"{"modelProviders":{"z":[{"id":"zed"}],"a":[{"id":"ay"}]},"model":{"name":"picked"}}"#, 0o600);
    let agents = machine.agents().await;
    let ids = |id: &str| -> Vec<String> {
        agent(&agents, id)["models"]
            .as_array()
            .unwrap()
            .iter()
            .map(|m| m["id"].as_str().unwrap().to_owned())
            .collect()
    };
    assert_eq!(
        ids("claude")[..4],
        ["default", "z-route", "a-route", "sonnet"]
    );
    assert_eq!(
        ids("qwen"),
        [
            "default",
            "zed",
            "ay",
            "picked",
            "qwen3-coder-plus",
            "qwen3-coder-flash"
        ]
    );
    assert_eq!(agent(&agents, "claude")["modelsSource"], "live");
}

#[tokio::test]
async fn probes_get_the_engines_environment() {
    let machine = Machine::new();
    machine.cli("bin/opencode", "1.4.0").cli("bin/claude", "2");
    let agents = machine.agents().await;
    assert_eq!(
        agent(&agents, "byok-opencode")["path"],
        machine.at("bin/opencode")
    );
    let calls = machine.env_of("bin/opencode --version");
    assert_eq!(calls["OPENCODE_DISABLE_PROJECT_CONFIG"], "true");
    let path = &calls["PATH"];
    assert!(path.starts_with(&machine.at("bin")), "{path}");
    assert!(path.contains(&machine.at(".local/bin")), "{path}");
    assert_eq!(
        machine.env_of("bin/claude --version")["CLAUDE_CODE_ENABLE_TODO_TOOLS"],
        "1"
    );
}

#[tokio::test]
async fn detection_may_take_longer_than_other_requests() {
    let machine = Machine::new();
    machine.cli("bin/claude", "2");
    *machine.fake.delay.lock().unwrap() = Duration::from_millis(200);
    let mut state = machine.state();
    state.config = HardeningConfig::default().with_timeout(Duration::from_millis(20));
    assert_eq!(
        send(router(state), get("/api/agents")).await.0,
        StatusCode::OK
    );
}

#[tokio::test]
async fn the_stream_sends_each_agent_then_done() {
    let machine = Machine::new();
    for uri in ["/api/agents?stream=1", "/api/agents?stream=true"] {
        let response = machine.app().oneshot(get(uri)).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(
            response.headers()[header::CONTENT_TYPE],
            "text/event-stream"
        );
        let body = to_bytes(response.into_body(), usize::MAX).await.unwrap();
        let body = String::from_utf8(body.to_vec()).unwrap();
        let events: Vec<&str> = body.split("\n\n").filter(|e| !e.is_empty()).collect();
        assert_eq!(events.len(), 28);
        assert!(
            events[..27]
                .iter()
                .all(|e| e.starts_with("event: agent\ndata: {"))
        );
        assert_eq!(events[27], "event: done\ndata: {}");
    }
}

#[tokio::test]
async fn the_action_routes_refuse_like_the_engine_and_run_nothing() {
    let machine = Machine::new();
    machine.cli("bin/agy", "1").cli("bin/dsh", "0.1.2-rc.1");
    let answer = |uri: &str| {
        let (app, request) = (machine.app(), post(uri));
        async move {
            let (status, body) = send(app, request).await;
            (status, serde_json::from_str::<Value>(&body).unwrap())
        }
    };
    assert_eq!(
        answer("/api/agents/claude/oauth-launch").await,
        (
            StatusCode::BAD_REQUEST,
            json!({"ok": false, "error": "oauth-launch is only supported for antigravity, got claude"})
        )
    );
    assert_eq!(
        answer("/api/agents/claude/companion/install").await,
        (
            StatusCode::BAD_REQUEST,
            json!({"error": {"code": "BAD_REQUEST", "message": "This agent has no OpenDesign connection component."}})
        )
    );
    // Both open a terminal or install software: not ported, and said so.
    let (status, body) = answer("/api/agents/antigravity/oauth-launch").await;
    assert_eq!(
        (status, &body["ok"]),
        (StatusCode::NOT_IMPLEMENTED, &json!(false))
    );
    let (status, body) = answer("/api/agents/deepseek-harness/companion/install").await;
    assert_eq!(
        (status, &body["error"]["code"]),
        (StatusCode::NOT_IMPLEMENTED, &json!("NOT_IMPLEMENTED"))
    );
    assert!(machine.calls().is_empty());
}

#[tokio::test]
async fn another_web_page_cannot_start_detection_or_an_action() {
    let machine = Machine::new();
    machine.cli("bin/claude", "2");
    for mut request in [
        get("/api/agents"),
        get("/api/agents?stream=1"),
        post("/api/agents/antigravity/oauth-launch"),
    ] {
        request
            .headers_mut()
            .insert(header::ORIGIN, "http://evil.example".parse().unwrap());
        let (status, body) = send(machine.app(), request).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        assert_eq!(body, r#"{"error":"Cross-origin requests are not allowed"}"#);
    }
    // A name that only resolves to this computer (DNS rebinding) cannot post.
    let mut request = post("/api/agents/claude/oauth-launch");
    request
        .headers_mut()
        .insert(header::HOST, "evil.example".parse().unwrap());
    assert_eq!(send(machine.app(), request).await.0, StatusCode::FORBIDDEN);
    assert!(machine.calls().is_empty());
    // OD-B5: as in the engine, another local port is another site.
    let mut request = get("/api/agents");
    request
        .headers_mut()
        .insert(header::ORIGIN, "http://localhost:3000".parse().unwrap());
    assert_eq!(send(machine.app(), request).await.0, StatusCode::FORBIDDEN);
    for origin in ["http://127.0.0.1:5173", "http://localhost:5173"] {
        let mut request = get("/api/agents");
        request
            .headers_mut()
            .insert(header::ORIGIN, origin.parse().unwrap());
        assert_eq!(
            send(machine.app(), request).await.0,
            StatusCode::OK,
            "{origin}"
        );
    }
}

#[cfg(unix)]
#[tokio::test]
async fn the_real_prober_reports_exit_codes_missing_files_and_hangs() {
    use spekin_server::agents::ProcessProber;
    let run = |program: &str, script: &str, ms: u64| {
        let request = ProbeRequest {
            program: program.into(),
            args: vec!["-c".into(), script.into()],
            env: BTreeMap::from([("ONLY".to_owned(), "this".to_owned())]),
            timeout: Duration::from_millis(ms),
        };
        async move { ProcessProber.run(request).await }
    };
    // The child gets the given environment and nothing else.
    assert_eq!(
        run(
            "/bin/sh",
            "echo \"$ONLY${CARGO_MANIFEST_DIR}\"; echo bad >&2; exit 3",
            5_000
        )
        .await,
        ProbeResult::Exited {
            code: 3,
            stdout: "this\n".into(),
            stderr: "bad\n".into()
        }
    );
    assert_eq!(
        run("/spk-no-such-file", "", 1_000).await,
        ProbeResult::Failed(SpawnFailure::NotFound)
    );
    assert_eq!(
        run("/etc/hosts", "", 1_000).await,
        ProbeResult::Failed(SpawnFailure::NotExecutable)
    );
    let started = std::time::Instant::now();
    assert_eq!(
        run("/bin/sh", "echo early; sleep 30", 400).await,
        ProbeResult::Killed {
            stdout: "early\n".into(),
            stderr: String::new()
        }
    );
    assert!(started.elapsed() < Duration::from_secs(10));
    // It ended well and only a process it left behind holds the pipe: that is an answer.
    assert_eq!(
        run("/bin/sh", "echo done; sleep 5 & exit 0", 400).await,
        ProbeResult::Exited {
            code: 0,
            stdout: "done\n".into(),
            stderr: String::new()
        }
    );
    // A flood of output is cut off instead of filling memory.
    assert!(matches!(
        run("/bin/sh", "yes", 5_000).await,
        ProbeResult::Killed { .. }
    ));
}
