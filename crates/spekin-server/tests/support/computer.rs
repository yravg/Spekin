//! A made-up computer for the agent tests: a temporary home, a minimal environment and a fake
//! [`Prober`], so no test runs an agent.

// Each test file that includes this uses its own part of it.
#![allow(dead_code)]

use std::collections::{BTreeMap, VecDeque};
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use async_trait::async_trait;
use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Request, StatusCode},
};
use serde_json::Value;
use spekin_core::MemoryStore;
use spekin_server::agents::{AgentHost, Dialogue, ProbeRequest, ProbeResult, Prober, Turn};
use spekin_server::seed::seed_from_fixture;
use spekin_server::{AppState, Backend, DEFAULT_NOW, router};
use tempfile::TempDir;
use tower::ServiceExt;

/// One probe as the server asked for it.
#[derive(Clone)]
pub struct Call {
    pub key: String,
    pub env: BTreeMap<String, String>,
    pub timeout: Duration,
    pub output_limit: usize,
    /// What the server wrote to a conversation's input, one frame per line.
    pub heard: Vec<Value>,
}

/// What a fake CLI says in a conversation: one line after each thing it is told.
#[derive(Clone, Default)]
pub struct Script {
    pub lines: Vec<String>,
}

/// Answers by `<file under home> <args>`. A call nobody scripted exits 64, and every call is kept.
#[derive(Default)]
pub struct Fake {
    pub home: PathBuf,
    pub answers: Mutex<BTreeMap<String, ProbeResult>>,
    /// Answers used up first, one per call.
    pub once: Mutex<BTreeMap<String, VecDeque<ProbeResult>>>,
    pub scripts: Mutex<BTreeMap<String, Script>>,
    pub calls: Mutex<Vec<Call>>,
    pub delay: Mutex<Duration>,
}

impl Fake {
    fn record(&self, request: &ProbeRequest) -> String {
        let program = request
            .program
            .strip_prefix(&self.home)
            .unwrap_or(&request.program);
        let key = format!("{} {}", program.display(), request.args.join(" "));
        self.calls.lock().unwrap().push(Call {
            key: key.clone(),
            env: request.env.clone(),
            timeout: request.timeout,
            output_limit: request.output_limit,
            heard: Vec::new(),
        });
        key
    }

    fn hears(&self, key: &str, said: &[u8]) {
        let mut calls = self.calls.lock().unwrap();
        let call = calls
            .iter_mut()
            .rev()
            .find(|c| c.key == key)
            .expect("a call");
        for line in String::from_utf8_lossy(said).lines() {
            call.heard
                .push(serde_json::from_str(line).expect("the server writes JSON lines"));
        }
    }
}

#[async_trait]
impl Prober for Fake {
    async fn run(&self, request: ProbeRequest) -> ProbeResult {
        let key = self.record(&request);
        let delay = *self.delay.lock().unwrap();
        tokio::time::sleep(delay).await;
        let queued = self
            .once
            .lock()
            .unwrap()
            .get_mut(&key)
            .and_then(VecDeque::pop_front);
        queued
            .or_else(|| self.answers.lock().unwrap().get(&key).cloned())
            .unwrap_or(ProbeResult::Exited {
                code: 64,
                stdout: String::new(),
                stderr: String::new(),
            })
    }

    async fn converse(&self, request: ProbeRequest, dialogue: &mut dyn Dialogue) {
        let key = self.record(&request);
        let script = self.scripts.lock().unwrap().get(&key).cloned();
        self.hears(&key, &dialogue.open());
        for line in script.unwrap_or_default().lines {
            match dialogue.hear(format!("{line}\n").as_bytes()) {
                Turn::Say(said) => self.hears(&key, &said),
                Turn::Over => return,
            }
        }
        dialogue.end();
    }
}

pub fn ok(stdout: &str) -> ProbeResult {
    ProbeResult::Exited {
        code: 0,
        stdout: format!("{stdout}\n"),
        stderr: String::new(),
    }
}

pub fn exit(code: i32, stderr: &str) -> ProbeResult {
    ProbeResult::Exited {
        code,
        stdout: String::new(),
        stderr: format!("{stderr}\n"),
    }
}

pub struct Machine {
    pub dir: TempDir,
    pub env: BTreeMap<String, String>,
    pub fake: Arc<Fake>,
}

impl Machine {
    pub fn new() -> Self {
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

    pub fn home(&self) -> PathBuf {
        self.fake.home.clone()
    }

    pub fn at(&self, relative: &str) -> String {
        self.home().join(relative).display().to_string()
    }

    pub fn file(&self, relative: &str, content: &str, mode: u32) -> &Self {
        let path = self.home().join(relative);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, content).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(mode)).unwrap();
        self
    }

    /// An executable that answers `--version` with `version`.
    pub fn cli(&self, relative: &str, version: &str) -> &Self {
        self.file(relative, "", 0o755)
            .answer(&format!("{relative} --version"), ok(version))
    }

    pub fn answer(&self, call: &str, result: ProbeResult) -> &Self {
        self.fake
            .answers
            .lock()
            .unwrap()
            .insert(call.to_owned(), result);
        self
    }

    /// An answer given once, before any standing one.
    pub fn once(&self, call: &str, result: ProbeResult) -> &Self {
        self.fake
            .once
            .lock()
            .unwrap()
            .entry(call.to_owned())
            .or_default()
            .push_back(result);
        self
    }

    pub fn script(&self, call: &str, lines: &[Value]) -> &Self {
        let lines = lines.iter().map(Value::to_string).collect();
        self.fake
            .scripts
            .lock()
            .unwrap()
            .insert(call.to_owned(), Script { lines });
        self
    }

    pub fn settings(&self, config: Value) -> &Self {
        let data = self.dir.path().join("od");
        std::fs::create_dir_all(&data).unwrap();
        std::fs::write(data.join("app-config.json"), config.to_string()).unwrap();
        self
    }

    pub fn app(&self) -> Router {
        router(self.state())
    }

    pub fn state(&self) -> AppState {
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

    pub async fn agents(&self) -> Vec<Value> {
        agents_of(self.app()).await
    }

    pub fn calls(&self) -> Vec<String> {
        let calls = self.fake.calls.lock().unwrap();
        let mut keys: Vec<String> = calls.iter().map(|c| c.key.clone()).collect();
        keys.sort();
        keys
    }

    pub fn call(&self, key: &str) -> Call {
        let calls = self.fake.calls.lock().unwrap();
        calls
            .iter()
            .find(|c| c.key == key)
            .unwrap_or_else(|| panic!("no call {key}"))
            .clone()
    }

    pub fn env_of(&self, key: &str) -> BTreeMap<String, String> {
        self.call(key).env
    }
}

/// `GET /api/agents` on one app, so that what the server remembers carries between calls.
pub async fn agents_of(app: Router) -> Vec<Value> {
    let request = Request::get("/api/agents")
        .header("host", "127.0.0.1:8787")
        .body(Body::empty())
        .unwrap();
    let response = app.oneshot(request).await.unwrap();
    let status = response.status();
    let body = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    assert_eq!(status, StatusCode::OK);
    serde_json::from_slice::<Value>(&body).unwrap()["agents"]
        .as_array()
        .unwrap()
        .clone()
}

pub fn agent<'a>(agents: &'a [Value], id: &str) -> &'a Value {
    agents
        .iter()
        .find(|a| a["id"] == id)
        .unwrap_or_else(|| panic!("no agent {id}"))
}
