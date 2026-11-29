//! Why an agent is unavailable, or what to check, in the engine's words.

use std::path::PathBuf;

use serde_json::{Value, json};

use super::classify::{Auth, AuthStatus, NotInvocable};
use super::defs::AgentDef;
use super::host::AgentEnv;

/// The page needs only enough folders to show where the server looked.
const MAX_SEARCHED_DIRS: usize = 24;

fn set_env(def: &AgentDef) -> Option<Value> {
    def.bin_env_key
        .as_ref()
        .map(|key| json!({"kind": "setEnv", "envKey": key}))
}

fn intent(kind: &str) -> Value {
    json!({"kind": kind})
}

/// Nothing to run: a Settings override that points nowhere, or no match on the search path.
pub(crate) fn not_found(def: &AgentDef, configured: &AgentEnv, searched: &[PathBuf]) -> Value {
    let name = def.name();
    if let Some(key) = &def.bin_env_key
        && let Some(raw) = configured
            .get(key)
            .map(|v| v.trim())
            .filter(|v| !v.is_empty())
    {
        return json!({
            "reason": "configured-bin-invalid",
            "severity": "error",
            "message": format!("{name}'s configured binary ({key}) was not found or is not executable."),
            "detail": raw,
            "fixActions": [{"kind": "setEnv", "envKey": key}, {"kind": "clearEnv", "envKey": key}, intent("rescan")],
        });
    }
    let searched: Vec<String> = searched
        .iter()
        .take(MAX_SEARCHED_DIRS)
        .map(|d| d.display().to_string())
        .collect();
    let actions: Vec<Value> = [
        Some(intent("openInstall")),
        set_env(def),
        Some(intent("rescan")),
    ]
    .into_iter()
    .flatten()
    .collect();
    json!({
        "reason": "not-on-path",
        "severity": "error",
        "message": format!("{name} (`{}`) was not found on your PATH.", def.bin),
        "searchedDirs": searched,
        "fixActions": actions,
    })
}

/// A file that matched but could not be started.
pub(crate) fn not_invocable(def: &AgentDef, program: &str, cause: NotInvocable) -> Value {
    let name = def.name();
    let (reason, message, docs) = match cause {
        NotInvocable::NotExecutable => (
            "not-executable",
            format!(
                "{name} was found but is not executable. Restore its execute permission or choose a different binary, then rescan."
            ),
            None,
        ),
        NotInvocable::MissingTarget => (
            "shim-broken",
            format!(
                "{name} was found but could not be launched — its wrapper or shim points at a missing target."
            ),
            Some(intent("openDocs")),
        ),
    };
    let actions: Vec<Value> = [set_env(def), docs, Some(intent("rescan"))]
        .into_iter()
        .flatten()
        .collect();
    json!({"reason": reason, "severity": "error", "message": message, "detail": program, "fixActions": actions})
}

/// No version where one is required, or one this build has not tested.
pub(crate) fn version(def: &AgentDef, version: Option<&str>) -> Value {
    let name = def.name();
    let supported = def
        .version_policy
        .as_ref()
        .map(|p| p.supported_versions.join(", "));
    let expected = supported
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "a supported version".to_owned());
    let actions = [intent("openDocs"), intent("openInstall"), intent("rescan")];
    match version {
        None => json!({
            "reason": "version-probe-failed",
            "severity": "error",
            "message": format!("{name} was found, but OpenDesign could not verify its version."),
            "detail": format!("Expected {expected}."),
            "fixActions": actions,
        }),
        Some(version) => json!({
            "reason": "untested-version",
            "severity": "warning",
            "message": format!("{name} {version} has not been tested with this OpenDesign build."),
            "detail": format!("Tested versions: {expected}."),
            "fixActions": actions,
        }),
    }
}

pub(crate) fn incompatible(def: &AgentDef) -> Value {
    json!({
        "reason": "runtime-profile-incompatible",
        "severity": "error",
        "message": format!("{} is installed, but its OpenDesign profile is missing or incompatible.", def.name()),
        "detail": "Install the pinned OpenDesign profile bundle in Harness profile `open-design`, then rescan.",
        "fixActions": [intent("openDocs"), intent("rescan")],
    })
}

/// A signed-out or unreadable account; nothing when it is signed in.
pub(crate) fn auth(def: &AgentDef, auth: &Auth) -> Option<Value> {
    let name = def.name();
    let (reason, severity, otherwise) = match auth.status {
        AuthStatus::Ok => return None,
        AuthStatus::Missing => (
            "auth-missing",
            "error",
            format!("{name} is installed but not authenticated."),
        ),
        AuthStatus::Unknown => (
            "auth-unknown",
            "warning",
            format!("{name} authentication status could not be verified."),
        ),
    };
    let mut out = json!({
        "reason": reason,
        "severity": severity,
        "message": auth.message.clone().unwrap_or(otherwise),
        "fixActions": [intent("openDocs"), intent("rescan")],
    });
    if let Some(detail) = &auth.detail {
        out["detail"] = json!(detail);
    }
    Some(out)
}
