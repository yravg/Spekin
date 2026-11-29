//! `spekin-vela`: Spekin's stand-in for the closed-source `vela` CLI (card OD-C8, Option B in
//! docs/research/opendesign-cloud-protocol.md). OpenDesign's daemon runs it as `VELA_BIN`; it
//! talks to `spekin-cloud` and never to open-design.ai.
//!
//! What the daemon expects, and where it is read in vendor/open-design/apps/daemon/src:
//! - `login --completion-receipt=stdin-v1` (integrations/vela.ts `spawnVelaLoginAttempt`,
//!   `beginLoginActivationCapture`, `parseVelaLoginActivation`): stdout lines
//!   `OPEN_DESIGN_AMR_AUTH_COMPLETION\tstdin-v1`, `Open this URL to continue:` + URL, `Code: <code>`;
//!   stderr `could not open browser automatically` when no browser opened; after the credentials
//!   are written, `OPEN_DESIGN_AMR_AUTH_COMPLETION\tcredentials_persisted`, then wait for
//!   `credentials_accepted` / `credentials_rejected` on stdin and exit 0 / 1.
//! - The credentials file `$AMR_HOME/config.json` (default `~/.amr`), `profiles.<profile>` with
//!   `controlKey`, `controlKeyId`, `runtimeKey`, `apiUrl`, `linkUrl`, `user {id, email, name?, plan?}`
//!   (integrations/vela.ts `readRawVelaLoginStatus`, `readVelaLogoutTarget`, `forgetVelaLogin`).
//! - `logout --json --expected-app-user-id <id> --control-key-id <id>` and
//!   `logout --retry-pending --json` print `{ "ok": true, "revocationPending": bool }` (routes/vela.ts).
//! - `billing summary --format json` prints `{ balanceUsd, membershipTier?, ... }`
//!   (runtimes/defs/amr.ts `fetchVelaBillingSummary`, integrations/vela-billing.ts `parseBillingSummary`).
//! - `model preset --format json` / `model list --all --format json` print
//!   `{ "source": "preset" | "remote", "data": [...] }` (runtimes/defs/amr.ts `parseVelaModelJson`).
//! - `--version`.
//!
//! This file holds the pure parts (arguments, config file edits); `main.rs` does the IO.

use serde_json::{Map, Value, json};

pub const COMPLETION_PREFIX: &str = "OPEN_DESIGN_AMR_AUTH_COMPLETION\t";
pub const VERSION: &str = concat!(
    "spekin-vela ",
    env!("CARGO_PKG_VERSION"),
    " (Spekin cloud; vela CLI protocol)"
);

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Command {
    Version,
    Help,
    Login {
        receipt: bool,
    },
    Logout {
        json: bool,
        expected_user: Option<String>,
        control_key_id: Option<String>,
        retry_pending: bool,
    },
    BillingSummary,
    ModelPreset,
    ModelList,
    Whoami {
        json: bool,
    },
    Status {
        json: bool,
    },
    /// Anything the daemon may call that phase 1 does not answer (agent run, workspaces, ...).
    Unsupported(String),
}

fn flag_value(args: &[String], name: &str) -> Option<String> {
    let eq = format!("{name}=");
    args.iter().enumerate().find_map(|(i, a)| {
        if a == name {
            args.get(i + 1).cloned()
        } else {
            a.strip_prefix(&eq).map(str::to_string)
        }
    })
}

/// Parse the arguments after the program name.
pub fn parse_args(args: &[String]) -> Command {
    let has = |f: &str| args.iter().any(|a| a == f);
    let words: Vec<&str> = args
        .iter()
        .map(String::as_str)
        .filter(|a| !a.starts_with('-'))
        .collect();
    if words.is_empty() {
        return if has("--version") || has("-v") {
            Command::Version
        } else {
            Command::Help
        };
    }
    match words.as_slice() {
        ["version", ..] => Command::Version,
        ["help", ..] => Command::Help,
        ["login", ..] => Command::Login {
            receipt: flag_value(args, "--completion-receipt").as_deref() == Some("stdin-v1"),
        },
        ["logout", ..] => Command::Logout {
            json: has("--json"),
            expected_user: flag_value(args, "--expected-app-user-id"),
            control_key_id: flag_value(args, "--control-key-id"),
            retry_pending: has("--retry-pending"),
        },
        ["billing", "summary", ..] => Command::BillingSummary,
        ["model", "preset", ..] | ["models", "preset", ..] => Command::ModelPreset,
        ["model", "list", ..] | ["models", "list", ..] | ["models"] => Command::ModelList,
        ["whoami", ..] => Command::Whoami {
            json: has("--json"),
        },
        ["status", ..] => Command::Status {
            json: has("--json"),
        },
        _ => Command::Unsupported(args.join(" ")),
    }
}

/// The env lookups the shim uses, so tests can pass a map.
pub trait Env {
    fn get(&self, key: &str) -> Option<String>;
}

impl<F: Fn(&str) -> Option<String>> Env for F {
    fn get(&self, key: &str) -> Option<String> {
        self(key)
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty())
    }
}

/// `OPEN_DESIGN_AMR_PROFILE`, then `VELA_PROFILE`, then `prod` (integrations/vela-profile.ts).
pub fn profile_name(env: &impl Env) -> String {
    let p = env
        .get("OPEN_DESIGN_AMR_PROFILE")
        .or_else(|| env.get("VELA_PROFILE"))
        .unwrap_or_default();
    if ["prod", "test", "feature-test", "local"].contains(&p.as_str()) {
        p
    } else {
        "prod".into()
    }
}

/// `$AMR_HOME/config.json` (with `~` expanded), else `$HOME/.amr/config.json`.
pub fn config_path(env: &impl Env) -> Option<std::path::PathBuf> {
    let home = env.get("HOME");
    let dir = match env.get("AMR_HOME") {
        Some(h) if h == "~" => std::path::PathBuf::from(home?),
        Some(h) if h.starts_with("~/") => std::path::Path::new(&home?).join(&h[2..]),
        Some(h) => std::path::PathBuf::from(h),
        None => std::path::Path::new(&home?).join(".amr"),
    };
    Some(dir.join("config.json"))
}

/// The cloud to talk to: `VELA_API_URL`, else the saved profile's `apiUrl`. There is no built-in
/// default, so the shim can never fall back to open-design.ai.
pub fn api_url(env: &impl Env, profile: Option<&Value>) -> Option<String> {
    env.get("VELA_API_URL")
        .or_else(|| profile?.get("apiUrl")?.as_str().map(str::to_string))
        .map(|u| u.trim_end_matches('/').to_string())
        .filter(|u| u.starts_with("http://") || u.starts_with("https://"))
}

pub fn profile<'a>(config: &'a Value, name: &str) -> Option<&'a Value> {
    config.get("profiles")?.get(name)
}

/// Signed in = a runtime key and no pending login (what readRawVelaLoginStatus checks).
pub fn signed_in(profile: Option<&Value>) -> bool {
    profile.is_some_and(|p| {
        p.get("runtimeKey")
            .and_then(Value::as_str)
            .is_some_and(|k| !k.trim().is_empty())
            && p.get("pendingLogin").is_none()
    })
}

fn object(v: &mut Value) -> &mut Map<String, Value> {
    if !v.is_object() {
        *v = json!({});
    }
    v.as_object_mut().expect("just made an object")
}

const CREDENTIAL_FIELDS: [&str; 5] = [
    "controlKey",
    "controlKeyId",
    "runtimeKey",
    "user",
    "pendingLogin",
];

/// The config after a login: the profile gets the new credentials; other profiles and other
/// fields are kept. `approved` is the cloud's outcome body.
pub fn with_login(mut config: Value, name: &str, approved: &Value) -> Value {
    let profiles = object(
        object(&mut config)
            .entry("profiles")
            .or_insert_with(|| json!({})),
    );
    let p = object(profiles.entry(name).or_insert_with(|| json!({})));
    for f in CREDENTIAL_FIELDS {
        p.remove(f);
    }
    for f in [
        "controlKey",
        "controlKeyId",
        "runtimeKey",
        "apiUrl",
        "linkUrl",
        "user",
    ] {
        if let Some(v) = approved.get(f) {
            p.insert(f.to_string(), v.clone());
        }
    }
    config
}

/// The config after a logout: the same fields `forgetVelaLogin` drops.
pub fn without_login(mut config: Value, name: &str) -> Value {
    if let Some(p) = config
        .get_mut("profiles")
        .and_then(|p| p.get_mut(name))
        .and_then(Value::as_object_mut)
    {
        for f in CREDENTIAL_FIELDS {
            p.remove(f);
        }
    }
    config
}

/// Queue a revocation the cloud did not confirm, for `logout --retry-pending`.
pub fn with_pending_revocation(
    mut config: Value,
    api_url: &str,
    control_key: &str,
    control_key_id: &str,
) -> Value {
    let list = object(&mut config)
        .entry("pendingRevocations")
        .or_insert_with(|| json!([]));
    if !list.is_array() {
        *list = json!([]);
    }
    list.as_array_mut().expect("just made an array").push(
        json!({ "apiUrl": api_url, "controlKey": control_key, "controlKeyId": control_key_id }),
    );
    config
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn a(s: &str) -> Vec<String> {
        s.split_whitespace().map(str::to_string).collect()
    }

    fn env(pairs: &[(&str, &str)]) -> impl Env {
        let m: HashMap<String, String> = pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        move |k: &str| m.get(k).cloned()
    }

    #[test]
    fn the_commands_the_daemon_runs() {
        assert_eq!(parse_args(&a("--version")), Command::Version);
        assert_eq!(
            parse_args(&a("login --completion-receipt=stdin-v1")),
            Command::Login { receipt: true }
        );
        assert_eq!(parse_args(&a("login")), Command::Login { receipt: false });
        assert_eq!(
            parse_args(&a(
                "logout --json --expected-app-user-id acct_1 --control-key-id ck_1"
            )),
            Command::Logout {
                json: true,
                expected_user: Some("acct_1".into()),
                control_key_id: Some("ck_1".into()),
                retry_pending: false
            }
        );
        assert_eq!(
            parse_args(&a("logout --retry-pending --json")),
            Command::Logout {
                json: true,
                expected_user: None,
                control_key_id: None,
                retry_pending: true
            }
        );
        assert_eq!(
            parse_args(&a("billing summary --format json")),
            Command::BillingSummary
        );
        assert_eq!(
            parse_args(&a("model preset --format json")),
            Command::ModelPreset
        );
        assert_eq!(
            parse_args(&a("model list --all --format json")),
            Command::ModelList
        );
        assert_eq!(
            parse_args(&a("whoami --json")),
            Command::Whoami { json: true }
        );
        assert_eq!(
            parse_args(&a("agent run")),
            Command::Unsupported("agent run".into())
        );
        assert_eq!(parse_args(&[]), Command::Help);
    }

    #[test]
    fn profile_config_path_and_cloud_url() {
        assert_eq!(profile_name(&env(&[])), "prod");
        assert_eq!(profile_name(&env(&[("VELA_PROFILE", "local")])), "local");
        assert_eq!(
            profile_name(&env(&[
                ("OPEN_DESIGN_AMR_PROFILE", "test"),
                ("VELA_PROFILE", "local")
            ])),
            "test"
        );
        assert_eq!(profile_name(&env(&[("VELA_PROFILE", "weird")])), "prod");
        assert_eq!(
            config_path(&env(&[("HOME", "/h")])).unwrap(),
            std::path::Path::new("/h/.amr/config.json")
        );
        assert_eq!(
            config_path(&env(&[("HOME", "/h"), ("AMR_HOME", "~/x")])).unwrap(),
            std::path::Path::new("/h/x/config.json")
        );
        assert_eq!(
            config_path(&env(&[("AMR_HOME", "/data/amr")])).unwrap(),
            std::path::Path::new("/data/amr/config.json")
        );
        assert_eq!(
            api_url(&env(&[("VELA_API_URL", "http://127.0.0.1:8791/")]), None).as_deref(),
            Some("http://127.0.0.1:8791")
        );
        let p = json!({ "apiUrl": "http://127.0.0.1:9" });
        assert_eq!(
            api_url(&env(&[]), Some(&p)).as_deref(),
            Some("http://127.0.0.1:9")
        );
        assert_eq!(api_url(&env(&[]), None), None, "no default cloud, ever");
        assert_eq!(api_url(&env(&[("VELA_API_URL", "file:///x")]), None), None);
    }

    #[test]
    fn login_and_logout_edit_only_their_profile() {
        let before = json!({ "profiles": { "test": { "runtimeKey": "keep" }, "prod": { "pendingLogin": {}, "custom": 1 } }, "other": true });
        let approved = json!({ "status": "approved", "controlKey": "ck", "controlKeyId": "ck_1", "runtimeKey": "rk", "apiUrl": "http://c", "linkUrl": "http://c/link", "user": { "id": "acct_1", "email": "ana@meranti-yard.example" } });
        let after = with_login(before, "prod", &approved);
        let p = profile(&after, "prod").unwrap();
        assert_eq!(p["controlKey"], "ck");
        assert_eq!(p["user"]["id"], "acct_1");
        assert_eq!(p["custom"], 1);
        assert!(p.get("pendingLogin").is_none() && p.get("status").is_none());
        assert!(signed_in(Some(p)));
        assert_eq!(after["profiles"]["test"]["runtimeKey"], "keep");
        assert_eq!(after["other"], true);
        let out = without_login(after, "prod");
        let p = profile(&out, "prod").unwrap();
        assert!(!signed_in(Some(p)));
        assert_eq!(
            p["apiUrl"], "http://c",
            "the endpoint stays, like forgetVelaLogin"
        );
        assert_eq!(out["profiles"]["test"]["runtimeKey"], "keep");
        let q = with_pending_revocation(out, "http://c", "ck", "ck_1");
        assert_eq!(q["pendingRevocations"][0]["controlKeyId"], "ck_1");
        assert!(
            with_login(json!(null), "prod", &approved)["profiles"]["prod"]["runtimeKey"] == "rk"
        );
    }
}
