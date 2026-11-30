//! The agent table, as data: `definitions.json`, written from the built engine by
//! `tools/parity/agent-defs.mjs` (OpenDesign, Apache-2.0; see NOTICE). Never edit it by hand.

use std::collections::BTreeMap;
use std::sync::LazyLock;

use serde::Deserialize;
use serde_json::{Map, Value};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Table {
    pub engine_version: String,
    pub auth_guidance: BTreeMap<String, String>,
    pub own_agent_command_names: Vec<String>,
    /// The environment keys Settings may set, per agent.
    pub settings_env_keys: BTreeMap<String, Vec<String>>,
    pub default_model: Value,
    pub agents: Vec<AgentDef>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AgentDef {
    pub id: String,
    pub bin: String,
    pub fallback_bins: Vec<String>,
    pub bin_env_key: Option<String>,
    pub version_args: Vec<String>,
    pub version_timeout_ms: u64,
    pub version_policy: Option<VersionPolicy>,
    pub auth_probe: Option<Command>,
    /// Only DeepSeek Harness has one: its profile must answer one probe frame.
    pub compatibility_probe: Option<Command>,
    pub model_file: Option<ModelFile>,
    /// The command that gives the model list, for the agents the engine runs one for.
    pub model_probe: Option<ModelProbe>,
    /// What the definition adds to the CLI's environment.
    pub env: BTreeMap<String, String>,
    pub fallback_models: Vec<Value>,
    /// What the engine shows of the definition in `/api/agents`, install links included.
    pub public: Map<String, Value>,
}

impl AgentDef {
    pub(crate) fn name(&self) -> &str {
        self.public
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or(&self.id)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct VersionPolicy {
    pub supported_versions: Vec<String>,
    pub supported_version_pattern: Option<String>,
    pub require_version: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Command {
    pub args: Vec<String>,
    pub timeout_ms: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ModelProbe {
    pub kind: ProbeKind,
    pub args: Vec<String>,
    pub timeout_ms: u64,
}

/// How the engine talks to the CLI for its models.
#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum ProbeKind {
    /// Run it and read what it prints; the parser goes by the agent.
    List,
    /// `pi --list-models`.
    Pi,
    /// The AMR (vela) catalog, with retries.
    Amr,
    /// An ACP handshake over the process's input and output.
    Acp,
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum ModelFile {
    ClaudeRoutes,
    QwenSettings,
}

pub(crate) fn table() -> &'static Table {
    static TABLE: LazyLock<Table> = LazyLock::new(|| {
        serde_json::from_str(include_str!("definitions.json"))
            .expect("definitions.json is the generated agent table")
    });
    &TABLE
}
