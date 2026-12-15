//! The computer detection looks at: its environment, its home folder, the engine's Settings file
//! and the way to run a probe. Built from the process once; tests build their own.

use std::collections::BTreeMap;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde_json::Value;

use super::defs::table;
use super::probe::{Prober, ProcessProber};

/// One agent's environment overrides from Settings (`agentCliEnv`).
pub(crate) type AgentEnv = BTreeMap<String, String>;

/// API keys Settings keeps only beside a base URL, or when the user chose to use them.
const AUTH_KEYS: [(&str, &[&str], &str); 2] = [
    (
        "claude",
        &["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"],
        "ANTHROPIC_BASE_URL",
    ),
    (
        "codex",
        &["CODEX_API_KEY", "OPENAI_API_KEY"],
        "OPENAI_BASE_URL",
    ),
];

pub struct AgentHost {
    pub(crate) env: BTreeMap<String, String>,
    /// The engine's data folder, where `app-config.json` is.
    data_dir: Option<PathBuf>,
    pub(crate) prober: Arc<dyn Prober>,
    /// The last AMR model list seen, per profile, while this server runs.
    amr_models: Mutex<BTreeMap<String, Vec<Value>>>,
    /// How long one agent list is reused (audit F-12: every page probed 25 CLIs, 3.5 s). Zero is
    /// off, which is what a test host gets; the real server keeps it for 15 s.
    list_ttl: std::time::Duration,
    /// The last agent list, when it was made, and the settings it was made with.
    list_cache: Mutex<Option<(std::time::Instant, String, Vec<Value>)>>,
}

impl AgentHost {
    pub fn new(
        env: BTreeMap<String, String>,
        data_dir: Option<PathBuf>,
        prober: Arc<dyn Prober>,
    ) -> Self {
        Self {
            env,
            data_dir,
            prober,
            amr_models: Mutex::default(),
            list_ttl: std::time::Duration::ZERO,
            list_cache: Mutex::default(),
        }
    }

    /// Reuse an agent list for `ttl` (zero turns the cache off).
    #[must_use]
    pub fn with_list_ttl(mut self, ttl: std::time::Duration) -> Self {
        self.list_ttl = ttl;
        self
    }

    /// The cached list made with these settings, while it is fresh.
    pub(crate) fn cached_list(&self, key: &str) -> Option<Vec<Value>> {
        let cache = self.list_cache.lock().ok()?;
        let (at, made_with, agents) = cache.as_ref()?;
        (made_with == key && at.elapsed() < self.list_ttl).then(|| agents.clone())
    }

    pub(crate) fn keep_list(&self, key: String, agents: &[Value]) {
        if self.list_ttl.is_zero() {
            return;
        }
        if let Ok(mut cache) = self.list_cache.lock() {
            *cache = Some((std::time::Instant::now(), key, agents.to_vec()));
        }
    }

    /// Drop any cached agent list so the next `/api/agents` call re-probes immediately.
    pub(crate) fn clear_list_cache(&self) {
        if let Ok(mut cache) = self.list_cache.lock() {
            *cache = None;
        }
    }

    pub(crate) fn data_dir(&self) -> Option<&Path> {
        self.data_dir.as_deref()
    }

    /// Keep `found` as the profile's list; with nothing found, give back the one kept.
    pub(crate) fn remembered_models(
        &self,
        profile: &str,
        found: Option<Vec<Value>>,
    ) -> Option<Vec<Value>> {
        // A poisoned lock still holds whole lists: every write is one insert.
        let mut kept = self
            .amr_models
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        match found {
            Some(models) => {
                kept.insert(profile.to_owned(), models.clone());
                Some(models)
            }
            None => kept.get(profile).cloned(),
        }
    }

    /// This process, and the engine data folder `npm run app` uses (`$SPEKIN_DATA/od`).
    pub fn from_process() -> Self {
        let env: BTreeMap<String, String> = std::env::vars_os()
            .filter_map(|(k, v)| Some((k.into_string().ok()?, v.into_string().ok()?)))
            .collect();
        let data_dir = env
            .get("SPEKIN_DATA")
            .filter(|v| !v.is_empty())
            .map(|v| PathBuf::from(v).join("od"));
        // SPEKIN_AGENTS_CACHE_SECS changes how long the list is reused; 0 turns it off.
        let ttl = env
            .get("SPEKIN_AGENTS_CACHE_SECS")
            .and_then(|v| v.trim().parse::<u64>().ok())
            .unwrap_or(15);
        Self::new(env, data_dir, Arc::new(ProcessProber))
            .with_list_ttl(std::time::Duration::from_secs(ttl))
    }

    pub(crate) fn var(&self, key: &str) -> Option<&str> {
        self.env.get(key).map(String::as_str)
    }

    pub(crate) fn home(&self) -> PathBuf {
        match self.var("HOME").filter(|v| !v.is_empty()) {
            Some(home) => PathBuf::from(home),
            None => std::env::home_dir().unwrap_or_default(),
        }
    }

    /// `~` and `~/…` mean the home folder.
    pub(crate) fn expand_home(&self, value: &str) -> String {
        if value == "~" {
            return self.home().display().to_string();
        }
        match value.strip_prefix("~/") {
            Some(rest) => self.home().join(rest).display().to_string(),
            None => value.to_owned(),
        }
    }

    /// The Settings overrides, read on every request as the engine does. A missing or broken
    /// file means none; any other read error is the caller's to report.
    pub(crate) async fn settings(&self) -> std::io::Result<BTreeMap<String, AgentEnv>> {
        let Some(dir) = &self.data_dir else {
            return Ok(BTreeMap::new());
        };
        match tokio::fs::read(dir.join("app-config.json")).await {
            Ok(bytes) => Ok(serde_json::from_slice(&bytes)
                .map(|config| allowed_overrides(&config))
                .unwrap_or_default()),
            Err(error) if error.kind() == ErrorKind::NotFound => Ok(BTreeMap::new()),
            Err(error) => Err(error),
        }
    }
}

/// `agentCliEnv` cut down to the keys Settings may set, blank values dropped.
fn allowed_overrides(config: &Value) -> BTreeMap<String, AgentEnv> {
    let Some(agents) = config.get("agentCliEnv").and_then(Value::as_object) else {
        return BTreeMap::new();
    };
    let mut out: BTreeMap<String, AgentEnv> = BTreeMap::new();
    for (id, values) in agents {
        let (Some(allowed), Some(values)) = (table().settings_env_keys.get(id), values.as_object())
        else {
            continue;
        };
        let env: AgentEnv = values
            .iter()
            .filter(|(key, _)| allowed.contains(key))
            .filter_map(|(key, v)| Some((key.clone(), v.as_str()?.trim().to_owned())))
            .filter(|(_, value)| !value.is_empty())
            .collect();
        if !env.is_empty() {
            out.insert(id.clone(), env);
        }
    }
    for (id, keys, base_url) in AUTH_KEYS {
        let chosen = config["agentCliEnvIntent"][id]["apiKeyOverride"] == Value::Bool(true);
        if let Some(env) = out.get_mut(id)
            && !chosen
            && !env.contains_key(base_url)
        {
            env.retain(|key, _| !keys.contains(&key.as_str()));
        }
    }
    out
}

#[cfg(test)]
mod list_cache_tests {
    use super::*;

    fn host(ttl: u64) -> AgentHost {
        AgentHost::new(BTreeMap::new(), None, Arc::new(ProcessProber))
            .with_list_ttl(std::time::Duration::from_secs(ttl))
    }

    #[test]
    fn a_list_is_reused_for_the_same_settings_until_it_expires() {
        let agents = vec![serde_json::json!({"id": "claude"})];
        let on = host(60);
        assert_eq!(on.cached_list("a"), None);
        on.keep_list("a".into(), &agents);
        assert_eq!(on.cached_list("a"), Some(agents.clone()));
        // Other settings (a changed agent path) never get the old list.
        assert_eq!(on.cached_list("b"), None);
        // A test host keeps nothing: every request probes.
        let off = host(0);
        off.keep_list("a".into(), &agents);
        assert_eq!(off.cached_list("a"), None);
    }
}
