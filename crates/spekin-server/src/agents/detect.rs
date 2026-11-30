//! One agent's detection, in the engine's order: find the CLI, ask its version (walking past
//! copies that cannot start), check what the table requires, then read sign-in state and models.
//! The only commands run are the version, sign-in and profile probes in the table.

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::time::Duration;

use regex::Regex;
use serde_json::{Map, Value, json};

use super::classify::{self, Auth, AuthStatus, VersionOutcome};
use super::defs::{AgentDef, Command};
use super::environment::probe_env;
use super::host::{AgentEnv, AgentHost};
use super::metadata::amr_install_url;
use super::probe::{OUTPUT_LIMIT, ProbeRequest, ProbeResult};
use super::resolve::{Launch, launch, search_dirs, toolchain_dirs};
use super::{diagnostics, models};

/// How many copies of a CLI that cannot start are tried before giving up.
const MAX_ATTEMPTS: usize = 8;

/// The folders searched, listed once for a whole detection pass.
pub(crate) struct Folders {
    search: Vec<PathBuf>,
    toolchains: Vec<PathBuf>,
}

impl Folders {
    pub(crate) fn of(host: &AgentHost) -> Self {
        Self {
            search: search_dirs(host),
            toolchains: toolchain_dirs(host),
        }
    }
}

struct Detection<'a> {
    host: &'a AgentHost,
    def: &'a AgentDef,
    configured: AgentEnv,
}

impl Detection<'_> {
    async fn probe(
        &self,
        launch: &Launch,
        env: &BTreeMap<String, String>,
        args: &[String],
        timeout_ms: u64,
    ) -> ProbeResult {
        self.host
            .prober
            .run(ProbeRequest {
                program: launch.program.clone(),
                args: args.to_vec(),
                env: env.clone(),
                timeout: Duration::from_millis(timeout_ms),
                output_limit: OUTPUT_LIMIT,
            })
            .await
    }

    async fn version(&self, launch: &Launch, env: &BTreeMap<String, String>) -> VersionOutcome {
        let def = self.def;
        let result = self
            .probe(launch, env, &def.version_args, def.version_timeout_ms)
            .await;
        match classify::version_outcome(&result) {
            // Only DeepSeek Harness has a version rule of its own.
            VersionOutcome::Spawned(Some(raw)) if def.version_policy.is_some() => {
                VersionOutcome::Spawned(classify::harness_version(&raw))
            }
            outcome => outcome,
        }
    }

    /// The table's entry as the engine shows it, before what this pass found.
    fn shown(&self) -> Map<String, Value> {
        let mut out = self.def.public.clone();
        if self.def.id == "amr"
            && let Some(url) = amr_install_url(self.host, &self.configured)
        {
            out.insert("installUrl".to_owned(), json!(url));
        }
        out
    }

    /// `path` and `version` appear only when detection got that far.
    fn unavailable(
        &self,
        diagnostic: Value,
        path: Option<&Launch>,
        version: Option<Option<String>>,
    ) -> Value {
        let mut out = self.shown();
        out.insert("models".to_owned(), json!(self.def.fallback_models));
        out.insert("modelsSource".to_owned(), json!("fallback"));
        out.insert("available".to_owned(), json!(false));
        if let Some(launch) = path {
            out.insert(
                "path".to_owned(),
                json!(launch.selected.display().to_string()),
            );
        }
        if let Some(version) = version {
            out.insert("version".to_owned(), json!(version));
        }
        out.insert("diagnostics".to_owned(), json!([diagnostic]));
        Value::Object(out)
    }

    async fn compatible(
        &self,
        probe: &Command,
        launch: &Launch,
        env: &BTreeMap<String, String>,
    ) -> bool {
        let home = env
            .get("DSH_HOME")
            .map(|v| v.trim())
            .filter(|v| !v.is_empty())
            .map_or_else(|| self.host.home().join(".dsh"), PathBuf::from);
        if !home.join("profiles/open-design/package.json").exists() {
            return false;
        }
        matches!(
            self.probe(launch, env, &probe.args, probe.timeout_ms).await,
            ProbeResult::Exited { code: 0, stdout, .. } if classify::is_harness_probe_frame(&stdout)
        )
    }

    /// `None` for an agent the engine never asks about sign-in.
    async fn auth(&self, launch: &Launch, env: &BTreeMap<String, String>) -> Option<Auth> {
        let probe = self.def.auth_probe.as_ref()?;
        let set = |key: &str| env.get(key).is_some_and(|v| !v.trim().is_empty());
        let satisfied = match self.def.id.as_str() {
            "codex" => set("CODEX_API_KEY") || set("OPENAI_API_KEY"),
            // An enterprise provider signs in without a Claude.ai account.
            "claude" => {
                set("ANTHROPIC_API_KEY")
                    || set("ANTHROPIC_AUTH_TOKEN")
                    || ["CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX"]
                        .iter()
                        .any(|key| env.get(*key).is_some_and(|v| v == "1"))
            }
            _ => false,
        };
        if satisfied {
            return Some(Auth::ok());
        }
        // A Codex provider of the user's own keeps its key in a variable its config names.
        if self.def.id == "codex" {
            let home = env
                .get("CODEX_HOME")
                .map(|v| v.trim())
                .filter(|v| !v.is_empty());
            let home = home.map_or_else(
                || self.host.home().join(".codex"),
                |v| PathBuf::from(self.host.expand_home(v)),
            );
            if let Ok(toml) = tokio::fs::read_to_string(home.join("config.toml")).await
                && classify::codex_provider_env_key(&toml).is_some_and(|key| set(&key))
            {
                return Some(Auth::ok());
            }
        }
        let result = self.probe(launch, env, &probe.args, probe.timeout_ms).await;
        let program = launch.program.display().to_string();
        let (id, name) = (&self.def.id, self.def.name());
        Some(classify::auth_outcome(
            id,
            name,
            &program,
            &probe.args,
            &result,
        ))
    }

    async fn run(&self, folders: &Folders) -> Value {
        let find =
            |skip: &[PathBuf]| launch(self.host, self.def, &self.configured, &folders.search, skip);
        let env_for = |found: &Launch| {
            let Folders { search, toolchains } = folders;
            probe_env(
                self.host,
                self.def,
                &self.configured,
                found,
                search,
                toolchains,
            )
        };
        let Some(mut found) = find(&[]) else {
            let why = diagnostics::not_found(self.def, &self.configured, &folders.search);
            return self.unavailable(why, None, None);
        };
        let mut env = env_for(&found);
        let mut outcome = self.version(&found, &env).await;
        // A name on PATH only proves a file is there: walk past copies that cannot start.
        let mut tried: Vec<PathBuf> = Vec::new();
        while matches!(outcome, VersionOutcome::NotInvocable(_)) && tried.len() < MAX_ATTEMPTS {
            tried.push(found.selected.clone());
            match find(&tried) {
                Some(next) if !tried.contains(&next.selected) => found = next,
                _ => break,
            }
            env = env_for(&found);
            outcome = self.version(&found, &env).await;
        }
        let version = match outcome {
            VersionOutcome::NotInvocable(cause) => {
                let program = found.program.display().to_string();
                let why = diagnostics::not_invocable(self.def, &program, cause);
                return self.unavailable(why, Some(&found), None);
            }
            VersionOutcome::Spawned(version) => version,
        };
        let policy = self.def.version_policy.as_ref();
        if policy.is_some_and(|p| p.require_version) && version.is_none() {
            let why = diagnostics::version(self.def, None);
            return self.unavailable(why, Some(&found), Some(None));
        }
        if let Some(probe) = &self.def.compatibility_probe
            && !self.compatible(probe, &found, &env).await
        {
            let why = diagnostics::incompatible(self.def);
            return self.unavailable(why, Some(&found), Some(version));
        }
        let untested = policy.zip(version.as_deref()).and_then(|(policy, v)| {
            let exact = policy.supported_versions.iter().any(|s| s == v);
            let line = policy
                .supported_version_pattern
                .as_deref()
                .and_then(|p| Regex::new(p).ok())
                .is_some_and(|p| p.is_match(v));
            (!exact && !line).then(|| diagnostics::version(self.def, Some(v)))
        });
        let ((models, source), auth) = tokio::join!(
            models::models(self.host, self.def, &found.program, &env),
            self.auth(&found, &env)
        );
        let mut out = self.shown();
        out.insert("models".to_owned(), json!(models));
        out.insert("modelsSource".to_owned(), json!(source));
        out.insert("available".to_owned(), json!(true));
        out.insert(
            "path".to_owned(),
            json!(found.selected.display().to_string()),
        );
        out.insert("version".to_owned(), json!(version));
        if let Some(auth) = &auth {
            let status = match auth.status {
                AuthStatus::Ok => "ok",
                AuthStatus::Missing => "missing",
                AuthStatus::Unknown => "unknown",
            };
            out.insert("authStatus".to_owned(), json!(status));
            if let Some(message) = &auth.message {
                out.insert("authMessage".to_owned(), json!(message));
            }
        }
        let wrong: Vec<Value> = untested
            .into_iter()
            .chain(auth.as_ref().and_then(|a| diagnostics::auth(self.def, a)))
            .collect();
        if !wrong.is_empty() {
            out.insert("diagnostics".to_owned(), json!(wrong));
        }
        Value::Object(out)
    }
}

/// One agent, given the Settings overrides of all of them.
pub(crate) async fn detect(
    host: &AgentHost,
    def: &AgentDef,
    settings: &BTreeMap<String, AgentEnv>,
    folders: &Folders,
) -> Value {
    // `byok-opencode` is OpenCode with the user's own key: it shares OpenCode's overrides.
    let owner = if def.id == "byok-opencode" {
        "opencode"
    } else {
        &def.id
    };
    let configured = settings.get(owner).cloned().unwrap_or_default();
    Detection {
        host,
        def,
        configured,
    }
    .run(folders)
    .await
}
