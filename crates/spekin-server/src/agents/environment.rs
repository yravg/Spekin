//! The environment a probe runs with: the server's own, the Settings overrides, the per-CLI
//! rules the engine applies, and a PATH that reaches the CLI and the user's toolchains.

use std::collections::BTreeMap;
use std::path::PathBuf;

use super::defs::AgentDef;
use super::host::{AgentEnv, AgentHost};
use super::metadata::amr_profile;
use super::resolve::{Launch, amr_opencode};

fn default_to(env: &mut BTreeMap<String, String>, key: &str, value: impl FnOnce() -> String) {
    if env.get(key).is_none_or(|v| v.trim().is_empty()) {
        env.insert(key.to_owned(), value());
    }
}

pub(crate) fn probe_env(
    host: &AgentHost,
    def: &AgentDef,
    configured: &AgentEnv,
    launch: &Launch,
    dirs: &[PathBuf],
    toolchains: &[PathBuf],
) -> BTreeMap<String, String> {
    let mut env = host.env.clone();
    // The definition's own variables, then what Settings says.
    env.extend(def.env.clone());
    if def.id == "reasonix" {
        let own = host.var("REASONIX_HOME").filter(|v| !v.is_empty());
        let reasonix = own.map_or_else(
            || host.home().join(".reasonix").display().to_string(),
            str::to_owned,
        );
        env.insert("REASONIX_HOME".to_owned(), reasonix);
    }
    for (key, value) in configured {
        env.insert(key.clone(), host.expand_home(value));
    }
    let home = || host.home().display().to_string();
    match def.id.as_str() {
        "claude" => {
            // Claude Code offers its plan tool only with this set; a user's value wins.
            env.entry("CLAUDE_CODE_ENABLE_TODO_TOOLS".to_owned())
                .or_insert_with(|| "1".to_owned());
        }
        "codex" => default_to(&mut env, "CODEX_HOME", || {
            host.home().join(".codex").display().to_string()
        }),
        // Both would otherwise install packages into whatever project folder they start in.
        "opencode" | "byok-opencode" => strip_and_disable(&mut env, "OPENCODE"),
        "mimo" => strip_and_disable(&mut env, "MIMOCODE"),
        "amr" => {
            let profile = amr_profile(|key| env.get(key).cloned());
            env.insert("VELA_PROFILE".to_owned(), profile);
            default_to(&mut env, "HOME", home);
            default_to(&mut env, "AMR_CLIENT_SOURCE", || "open_design".to_owned());
            default_to(&mut env, "OPENCODE_ENABLE_EXA", || "1".to_owned());
            default_to(&mut env, "VELA_ENABLE_PARALLEL_MCP", || "1".to_owned());
            // Where vela's private OpenCode keeps its price catalog: in the engine's data folder.
            let data = env.get("OD_DATA_DIR").map(|v| v.trim().to_owned());
            let data = data.filter(|v| !v.is_empty()).map(PathBuf::from);
            if let Some(data) = data.as_deref().or(host.data_dir()) {
                let opencode = data.join("amr/opencode-home").display().to_string();
                default_to(&mut env, "OPENCODE_TEST_HOME", || opencode);
            }
            if let Some(opencode) = amr_opencode(host, configured, dirs) {
                default_to(&mut env, "VELA_OPENCODE_BIN", || {
                    opencode.display().to_string()
                });
            }
        }
        _ => {}
    }
    let current = env.get("PATH").cloned().unwrap_or_default();
    let parts = launch
        .path_prepend
        .iter()
        .map(|dir| dir.display().to_string())
        .chain(current.split(':').map(str::to_owned))
        .chain(toolchains.iter().map(|dir| dir.display().to_string()));
    let mut seen: Vec<String> = Vec::new();
    let mut path: Vec<String> = Vec::new();
    for part in parts.filter(|part| !part.is_empty()) {
        let bare = part.trim_end_matches('/').to_owned();
        if !seen.contains(&bare) {
            seen.push(bare);
            path.push(part);
        }
    }
    env.insert("PATH".to_owned(), path.join(":"));
    env
}

fn strip_and_disable(env: &mut BTreeMap<String, String>, prefix: &str) {
    let dropped: Vec<String> = ["", "_PID", "_RUN_ID", "_SERVER_PASSWORD"]
        .iter()
        .map(|suffix| format!("{prefix}{suffix}"))
        .collect();
    env.retain(|key, _| !dropped.iter().any(|d| d.eq_ignore_ascii_case(key)));
    default_to(env, &format!("{prefix}_DISABLE_PROJECT_CONFIG"), || {
        "true".to_owned()
    });
}
