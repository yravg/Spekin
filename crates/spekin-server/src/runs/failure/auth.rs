//! The pure half of runtimes/auth.js: classifyAgentServiceFailure (:378),
//! reportsToolPrincipalAuthFailure (:343) and classifyAgentAuthFailure (:163) with the per-agent
//! sign-in readers it calls. The guidance sentences are copied by a script from the compiled daemon.

use super::classify::reports_platform_provider_credential_fault;
use super::patterns::*;
use super::{js_trim, split_crlf};
use crate::runs::js::Js;

pub(crate) const CLAUDE_AUTH_GUIDANCE: &str = "Claude Code is installed but is not authenticated. Run `claude auth login` or open `claude` and complete login in a terminal, then rescan. If OpenDesign was launched outside an interactive shell, your shell rc files (e.g. ~/.zshrc) may not be loaded into its environment.";
pub(crate) const CURSOR_AUTH_GUIDANCE: &str = "Cursor Agent is not authenticated. Run `cursor-agent login`, then `cursor-agent status`, and retry. For automation, ensure CURSOR_API_KEY is set in the OpenDesign process environment.";
const DEEPSEEK_AUTH_GUIDANCE: &str = "DeepSeek TUI is installed but is not authenticated. Add or verify your API key in `~/.deepseek/config.toml` as `api_key = \"...\"`, or expose DEEPSEEK_API_KEY to the OpenDesign daemon process, then retry. If OpenDesign is launched outside an interactive shell, shell rc files such as ~/.zshrc may not be loaded.";
const DEEPSEEK_HARNESS_AUTH_GUIDANCE: &str = "DeepSeek Harness has no model API key configured. Open a terminal and run `dsh web`, then open Settings \u{2192} Models and add your DeepSeek API key. Return to OpenDesign and retry. For automation, expose DEEPSEEK_API_KEY to the OpenDesign process.";
const ANTIGRAVITY_AUTH_GUIDANCE: &str = "Antigravity needs to sign in. The agy CLI's keyring entry has expired or been cleared, and `-p` print mode cannot complete OAuth on its own (it has no field to paste the auth code into).\n\nFix: open a terminal and run `agy` once \u{2014} it will open Google sign-in in your browser, accept the redirect, and store the token in your system keyring. After you finish, return here and retry this chat. You only need to do this once; the keyring entry persists across both terminal and OpenDesign runs.";
const REASONIX_AUTH_GUIDANCE: &str = "DeepSeek Reasonix is installed but is not authenticated. Add your API key in `~/.reasonix/config.json` under `apiKey`, or expose DEEPSEEK_API_KEY to the OpenDesign daemon process, then retry. If OpenDesign is launched outside an interactive shell, shell rc files such as ~/.zshrc may not be loaded.";
pub(crate) const ANTIGRAVITY_QUOTA_GUIDANCE: &str = "Antigravity returned \"RESOURCE_EXHAUSTED: Individual quota reached\" for the current model. Each Antigravity model (Gemini 3 Pro / Flash, Claude 4.6, GPT-OSS) has its own quota.\n\nFix: open `agy` in a terminal and use its Switch Model picker (the menu at the bottom of the TUI) to pick a model with available quota, then retry here. OpenDesign uses whatever model you pick in agy's TUI when the Settings model picker is left on \"Default\". Quotas reset automatically on Antigravity's schedule.";

/// SEVERITY_LABELS (:271).
const SEVERITY_LABELS: [&str; 15] = [
    "err", "error", "errors", "warn", "warning", "fatal", "panic", "critical", "crit", "note",
    "notice", "info", "debug", "trace", "verbose",
];

/// OWN_AGENT_COMMAND_NAMES (:300).
const OWN_AGENT_COMMAND_NAMES: [&str; 36] = [
    "agy",
    "aider",
    "amp",
    "amr",
    "antigravity",
    "atomcode",
    "byok-opencode",
    "claude",
    "codebuddy",
    "codex",
    "copilot",
    "cursor-agent",
    "deepseek",
    "deepseek-harness",
    "devin",
    "dsh",
    "grok",
    "grok-build",
    "hermes",
    "kilo",
    "kimi",
    "kiro",
    "kiro-cli",
    "mimo",
    "opencode",
    "opencode-cli",
    "pi",
    "qoder",
    "qodercli",
    "qwen",
    "reasonix",
    "trae-cli",
    "traecli",
    "vela",
    "vibe",
    "vibe-acp",
];

/// reportsToolPrincipalAuthFailure (runtimes/auth.js:343).
pub(crate) fn reports_tool_principal_auth_failure(text: &str) -> bool {
    if js_trim(text).is_empty() {
        return false;
    }
    for line in split_crlf(text) {
        if !AGENT_AUTH_FAILURE_RE.test(line) {
            continue;
        }
        if AU_247.test(line) {
            return true;
        }
        let Some(prefix) = AU_270.re().captures(line) else {
            continue;
        };
        let speaker = prefix
            .get(1)
            .map_or(String::new(), |m| m.as_str().to_lowercase());
        if SEVERITY_LABELS.contains(&speaker.as_str())
            || AGENT_AUTH_FAILURE_RE.test(&speaker)
            || OWN_AGENT_COMMAND_NAMES.contains(&speaker.as_str())
        {
            continue;
        }
        let whole = prefix.get(0).map_or(0, |m| m.end());
        if AGENT_AUTH_FAILURE_RE.test(&line[whole..]) {
            return true;
        }
    }
    false
}

/// classifyAgentServiceFailure (runtimes/auth.js:378): `AGENT_AUTH_REQUIRED`, `RATE_LIMITED`,
/// `UPSTREAM_UNAVAILABLE` or none.
pub(crate) fn classify_agent_service_failure(text: &str) -> Option<&'static str> {
    if js_trim(text).is_empty() {
        return None;
    }
    if reports_platform_provider_credential_fault(text) {
        return Some("UPSTREAM_UNAVAILABLE");
    }
    if !reports_tool_principal_auth_failure(text) && AGENT_AUTH_FAILURE_RE.test(text) {
        return Some("AGENT_AUTH_REQUIRED");
    }
    if AGENT_RATE_FAILURE_RE.test(text) {
        return Some("RATE_LIMITED");
    }
    if AGENT_UPSTREAM_FAILURE_RE.test(text) {
        return Some("UPSTREAM_UNAVAILABLE");
    }
    None
}

fn is_cursor_auth_failure_text(t: &str) -> bool {
    !js_trim(t).is_empty()
        && [&AU_57, &AU_58, &AU_59, &AU_60, &AU_61, &AU_62]
            .iter()
            .any(|p| p.test(t))
}

fn is_antigravity_auth_failure_text(t: &str) -> bool {
    !js_trim(t).is_empty()
        && [&AU_81, &AU_82, &AU_83, &AU_84, &AU_85, &AU_86]
            .iter()
            .any(|p| p.test(t))
}

/// isDeepSeekAuthFailureText (:88).
fn is_deepseek_auth_failure_text(t: &str) -> bool {
    !js_trim(t).is_empty()
        && (AU_92.test(t)
            || AU_93.test(t)
            || AU_94.test(t)
            || (AU_95.test(t) && AU_95_B.test(t))
            || (AU_96.test(t) && AU_97.test(t)))
}

/// isReasonixAuthFailureText (:131).
fn is_reasonix_auth_failure_text(t: &str) -> bool {
    !js_trim(t).is_empty()
        && ((AU_135.test(t) && AU_136.test(t)) || (AU_136_B.test(t) && AU_137.test(t)))
}

/// isClaudeAuthFailureText (:139): a JSON status answer is believed first.
fn is_claude_auth_failure_text(t: &str) -> bool {
    if js_trim(t).is_empty() {
        return false;
    }
    if let Some(parsed) = Js::parse(t) {
        let flag = |k: &str| parsed.get(k).cloned();
        if flag("authenticated") == Some(Js::Bool(true)) || flag("loggedIn") == Some(Js::Bool(true))
        {
            return false;
        }
        if flag("authenticated") == Some(Js::Bool(false))
            || flag("loggedIn") == Some(Js::Bool(false))
        {
            return true;
        }
    }
    if AU_153.test(t) || AU_153_B.test(t) {
        return false;
    }
    [&AU_156, &AU_157, &AU_158, &AU_159, &AU_160, &AU_161]
        .iter()
        .any(|p| p.test(t))
}

/// classifyAgentAuthFailure (runtimes/auth.js:163): `{status: 'missing', message}` when the agent's
/// output reads as signed out.
pub(crate) fn classify_agent_auth_failure(agent_id: &str, text: &str) -> Option<Js> {
    let message = match agent_id {
        "claude" if is_claude_auth_failure_text(text) => CLAUDE_AUTH_GUIDANCE,
        "cursor-agent" if is_cursor_auth_failure_text(text) => CURSOR_AUTH_GUIDANCE,
        "deepseek" if is_deepseek_auth_failure_text(text) => DEEPSEEK_AUTH_GUIDANCE,
        "deepseek-harness" if is_deepseek_auth_failure_text(text) => DEEPSEEK_HARNESS_AUTH_GUIDANCE,
        "antigravity" if is_antigravity_auth_failure_text(text) => ANTIGRAVITY_AUTH_GUIDANCE,
        "reasonix" if is_reasonix_auth_failure_text(text) => REASONIX_AUTH_GUIDANCE,
        _ => return None,
    };
    Some(Js::obj().with("status", "missing").with("message", message))
}
