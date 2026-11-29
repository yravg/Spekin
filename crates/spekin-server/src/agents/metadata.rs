//! AMR's console link. The other install and documentation links are part of the agent table.

use super::host::{AgentEnv, AgentHost};

const DEFAULT_CONSOLE: &str = "https://open-design.ai/cloud";

/// `prod` unless one of the two profile variables names another known profile.
pub(crate) fn amr_profile(var: impl Fn(&str) -> Option<String>) -> String {
    let set = |key: &str| var(key).filter(|v| !v.is_empty());
    let raw = set("OPEN_DESIGN_AMR_PROFILE")
        .or_else(|| set("VELA_PROFILE"))
        .unwrap_or_default();
    match raw.trim() {
        known @ ("prod" | "test" | "feature-test" | "local") => known.to_owned(),
        _ => "prod".to_owned(),
    }
}

fn origin(value: Option<&str>) -> Option<String> {
    let origin = value?.trim().trim_end_matches('/');
    (!origin.is_empty()).then(|| origin.to_owned())
}

/// The console AMR's install link opens, for the profile Settings selects. Only https is shown.
pub(crate) fn amr_install_url(host: &AgentHost, configured: &AgentEnv) -> Option<String> {
    let server = |key: &str| host.var(key).map(str::to_owned);
    let selected = amr_profile(|key| configured.get(key).cloned().or_else(|| server(key)));
    let mapped = host
        .var("OD_VELA_WEB_URLS")
        .and_then(|raw| serde_json::from_str::<serde_json::Value>(raw).ok())
        .and_then(|map| origin(map.get(&selected)?.as_str()));
    let packaged = || {
        (selected == amr_profile(server))
            .then(|| origin(host.var("OD_VELA_WEB_URL")))
            .flatten()
    };
    let chosen = ["OPEN_DESIGN_AMR_PROFILE", "VELA_PROFILE"]
        .iter()
        .any(|key| configured.get(*key).is_some_and(|v| !v.trim().is_empty()));
    let public = || match selected.as_str() {
        "prod" if chosen => Some(DEFAULT_CONSOLE.to_owned()),
        "test" if chosen => Some("https://open-design.powerformer.net/cloud".to_owned()),
        "local" if chosen => Some("http://localhost:5173".to_owned()),
        _ => None,
    };
    let console = mapped
        .or_else(packaged)
        .or_else(public)
        .unwrap_or_else(|| DEFAULT_CONSOLE.to_owned());
    Some(format!("{console}/dashboard")).filter(|url| url.starts_with("https://"))
}
