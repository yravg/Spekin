//! How a failed close is named: run-result.js (runResultFromStatus, deriveRunErrorCode),
//! claude-diagnostics.js (diagnoseClaudeCliFailure), and the pure pieces of server.ts's close
//! handler: createSseErrorPayload with http/api-errors.js createCompatApiError,
//! rewriteKnownAgentStreamError, the run's deriveRpcCloseReason and its runtime_close diagnostic,
//! retryAnalyticsBase, and the failed-close error choice that uses them (server.js:14606-14650).

use super::acp::with_acp_handshake_failure_guidance;
use super::auth::{ANTIGRAVITY_QUOTA_GUIDANCE, classify_agent_service_failure};
use super::patterns::*;
use super::{get, js_string, js_trim, nullish, str_of, truthy, utf16_tail};
use crate::runs::js::{Js, number};
use crate::runs::prompt::{is_js_space, redact_secrets};

/// runResultFromStatus (dist/run-result.js:15).
pub(crate) fn run_result_from_status(status: &str) -> &'static str {
    match status {
        "succeeded" => "success",
        "canceled" => "cancelled",
        _ => "failed",
    }
}

/// deriveRunErrorCode (dist/run-result.js:22): `input` is the run's status body
/// `{status, errorCode, exitCode, signal}`; `None` where the daemon returns undefined.
pub(crate) fn derive_run_error_code(input: &Js) -> Option<String> {
    let result = run_result_from_status(str_of(input.get("status")).unwrap_or(""));
    if result == "success" {
        return None;
    }
    let explicit = input.get("errorCode");
    if result == "cancelled" {
        return nullish(explicit).map(|v| js_string(Some(v)));
    }
    if let Some(code) = explicit.filter(|v| v.truthy()) {
        return Some(js_string(Some(code)));
    }
    if let Some(signal) = input.get("signal").filter(|v| v.truthy()) {
        return Some(format!("AGENT_SIGNAL_{}", js_string(Some(signal))));
    }
    if let Some(code) = input.get("exitCode").and_then(Js::as_f64) {
        if code != 0.0 {
            return Some(format!("AGENT_EXIT_{}", number(code)));
        }
    }
    Some("AGENT_TERMINATED_UNKNOWN".to_owned())
}

/// The run's deriveRpcCloseReason (dist/server.js:11319), with the closure's state as arguments:
/// the reason a close handler marked earlier, and `run.cancelRequested`.
pub(crate) fn derive_rpc_close_reason(
    pending: Option<&str>,
    cancel_requested: bool,
    status: &str,
    code: Option<f64>,
    signal: Option<&str>,
) -> String {
    if let Some(p) = pending.filter(|p| !p.is_empty()) {
        return p.to_owned();
    }
    if cancel_requested || status == "canceled" {
        return "cancel_requested".to_owned();
    }
    if signal.is_some_and(|s| !s.is_empty()) {
        return "signal".to_owned();
    }
    match code {
        Some(c) if c == 0.0 => "exit_0".to_owned(),
        Some(_) => "exit_nonzero".to_owned(),
        None => "unknown".to_owned(),
    }
}

/// The `runtime_close` diagnostic finishWithRetryDecision emits (dist/server.js:11402) before it
/// classifies, which classifyRunFailure reads back.
pub(crate) fn runtime_close_diagnostic(
    reason: &str,
    status: &str,
    code: Option<f64>,
    signal: Option<&str>,
) -> Js {
    let mut out = Js::obj()
        .with("type", "runtime_close")
        .with("rpc_close_reason", reason)
        .with("status", status);
    if let Some(c) = code {
        out.set("exit_code", Js::from(c));
    }
    if let Some(s) = signal.filter(|s| !s.is_empty()) {
        out.set("signal", Js::from(s));
    }
    out
}

/// retryAnalyticsBase (dist/server.js:11113) as a function of what the closure reads. `input`:
/// `runProjectKind` (what resolveRunProjectKindForAnalytics answered), `designSystemId`, `projectId`,
/// `conversationId`, `run` `{id, projectId, conversationId}`, `agentProviderId` and `modelId` (already
/// through agentIdToTracking / modelIdForTracking), `decision`, `failure`, `errorCode`. A value
/// JavaScript would leave undefined is left out, as JSON.stringify leaves it out.
pub(crate) fn retry_analytics_base(input: &Js) -> Js {
    let design_system = str_of(input.get("runProjectKind")) == Some("design_system")
        || str_of(input.get("designSystemId")).is_some_and(|s| !s.is_empty());
    let run = input.get("run");
    let mut out = Js::obj()
        .with(
            "page_name",
            if design_system {
                "design_system_project"
            } else {
                "chat_panel"
            },
        )
        .with(
            "area",
            if design_system {
                "design_system_generation"
            } else {
                "chat_panel"
            },
        );
    let mut put = |key: &str, value: Option<&Js>| {
        if let Some(v) = value {
            out.set(key, v.clone());
        }
    };
    put(
        "project_id",
        input
            .get("projectId")
            .filter(|v| v.as_str().is_some())
            .or_else(|| get(run, "projectId")),
    );
    let conversation = match input.get("conversationId").filter(|v| v.as_str().is_some()) {
        Some(v) => v.clone(),
        None => nullish(get(run, "conversationId"))
            .cloned()
            .unwrap_or(Js::Null),
    };
    put("conversation_id", Some(&conversation));
    put("run_id", get(run, "id"));
    put("retry_of_run_id", get(run, "id"));
    let decision = input.get("decision");
    put("retry_attempt_index", get(decision, "retryAttemptIndex"));
    put("retry_max_attempts", get(decision, "retryMaxAttempts"));
    put("retry_strategy", get(decision, "retryStrategy"));
    put("agent_provider_id", input.get("agentProviderId"));
    put("model_id", input.get("modelId"));
    let failure = input.get("failure");
    for (from, to) in [
        ("failure_category", "failure_category"),
        ("failure_detail", "failure_detail"),
        ("failure_stage", "failure_stage"),
        ("terminal_trigger", "terminal_trigger"),
    ] {
        put(to, get(failure, from).filter(|v| v.truthy()));
    }
    put("error_code", input.get("errorCode").filter(|v| v.truthy()));
    out
}

/// createSseErrorPayload (dist/server.js:1707) over createCompatApiError (dist/http/api-errors.js:2):
/// `{message, error: {code, message, ...init}}`.
pub(crate) fn sse_error_payload(code: &str, message: &str, init: &Js) -> Js {
    let mut error = Js::obj().with("code", code).with("message", message);
    if let Js::Obj(fields) = init {
        for (k, v) in fields {
            error.set(k, v.clone());
        }
    }
    Js::obj().with("message", message).with("error", error)
}

/// rewriteKnownAgentStreamError (dist/server.js:1710). A message that is not a string reads as "".
pub(crate) fn rewrite_known_agent_stream_error(
    agent_id: &str,
    message: &str,
    failure_text: &str,
) -> String {
    let trimmed = js_trim(message);
    let raw = if trimmed.is_empty() {
        "Agent stream error"
    } else {
        trimmed
    };
    let combined = format!("{raw}\n{failure_text}");
    if SV_1715.test(&combined)
        && SV_1716.test(&combined)
        && (matches!(agent_id, "opencode" | "mimo" | "amr") || SV_1717.test(&combined))
    {
        return "The run failed due to an unknown upstream streaming error. Please retry."
            .to_owned();
    }
    if agent_id == "antigravity" && SV_1724.test(&combined) {
        return ANTIGRAVITY_QUOTA_GUIDANCE.to_owned();
    }
    raw.to_owned()
}

/// envValue (claude-diagnostics.js:3): the first key whose upper case is `key`, trimmed, non-empty.
fn env_value(env: Option<&Js>, key: &str) -> Option<String> {
    let Some(Js::Obj(fields)) = env else {
        return None;
    };
    let (_, value) = fields.iter().find(|(k, _)| k.to_uppercase() == key)?;
    let trimmed = js_trim(value.as_str()?);
    (!trimmed.is_empty()).then(|| trimmed.to_owned())
}

/// body (claude-diagnostics.js:12).
fn diagnostic_body(input: &Js) -> String {
    ["stderrTail", "stdoutTail"]
        .iter()
        .filter_map(|k| str_of(input.get(k)).filter(|s| !s.is_empty()))
        .collect::<Vec<_>>()
        .join("\n")
}

/// selectedClaudeCompatibleRuntime (claude-diagnostics.js:38): is the binary OpenClaude.
fn is_open_claude(input: &Js) -> bool {
    let Some(bin) = str_of(input.get("resolvedBin"))
        .map(js_trim)
        .filter(|b| !b.is_empty())
    else {
        return false;
    };
    let slashed = bin.replace('\\', "/");
    let trimmed = slashed.trim_end_matches('/');
    let base = trimmed.rsplit('/').next().unwrap_or("");
    let lower = base.to_lowercase();
    let stem = ["exe", "cmd", "bat"]
        .iter()
        .find_map(|ext| {
            let cut = lower.len().checked_sub(ext.len() + 1)?;
            (lower.is_char_boundary(cut) && lower[cut..] == format!(".{ext}"))
                .then(|| &lower[..cut])
        })
        .unwrap_or(&lower);
    stem == "openclaude"
}

/// withContext (claude-diagnostics.js:17).
fn with_context(message: &str, detail: &str, input: &Js, code: Option<&str>) -> Js {
    let config_dir = env_value(input.get("env"), "CLAUDE_CONFIG_DIR");
    let base_url = env_value(input.get("env"), "ANTHROPIC_BASE_URL");
    let label = if is_open_claude(input) {
        "OpenClaude"
    } else {
        "Claude Code"
    };
    let redacted = redact_secrets(&diagnostic_body(input));
    let mut collapsed = String::with_capacity(redacted.len());
    let mut in_space = false;
    for c in redacted.chars() {
        if is_js_space(c) {
            if !in_space {
                collapsed.push(' ');
            }
            in_space = true;
        } else {
            collapsed.push(c);
            in_space = false;
        }
    }
    let tail = utf16_tail(js_trim(&collapsed), 240);
    let mut context: Vec<String> = vec![message.to_owned(), detail.to_owned()];
    if !tail.is_empty() {
        context.push(format!("Claude output: {tail}"));
    }
    if let Some(dir) = config_dir {
        context.push(format!("Effective CLAUDE_CONFIG_DIR: {dir}."));
    }
    if base_url.is_some() {
        context.push(format!(
            "ANTHROPIC_BASE_URL is set for this {label} process."
        ));
    }
    let joined = context
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    let mut out = Js::obj()
        .with("message", redact_secrets(message))
        .with("detail", redact_secrets(&joined))
        .with("retryable", true);
    if let Some(code) = code {
        out.set("code", Js::from(code));
    }
    out
}

/// diagnoseClaudeCliFailure (dist/claude-diagnostics.js:47): the CLI diagnosis of a failed Claude Code
/// close. `input`: `{agentId, exitCode, signal, stderrTail, stdoutTail, env, resolvedBin}`, env and
/// resolvedBin as plain values. `None` where the daemon returns null.
#[allow(clippy::too_many_lines)]
pub(crate) fn diagnose_claude_cli_failure(input: &Js) -> Option<Js> {
    if str_of(input.get("agentId")) != Some("claude") {
        return None;
    }
    if input.get("exitCode").and_then(Js::as_f64) == Some(0.0) && !truthy(input.get("signal")) {
        return None;
    }
    let text = diagnostic_body(input);
    let t = text.as_str();
    let normalized = text.to_lowercase();
    let env = input.get("env");
    let custom = env_value(env, "ANTHROPIC_BASE_URL").is_some();
    let config_dir = env_value(env, "CLAUDE_CONFIG_DIR").is_some();
    let open_claude = is_open_claude(input);
    let label = if open_claude {
        "OpenClaude"
    } else {
        "Claude Code"
    };
    let endpoint = if open_claude {
        "its configured endpoint"
    } else {
        "the Anthropic API"
    };
    let ctx = |m: &str, d: &str| Some(with_context(m, d, input, None));
    if custom && (CD_61.test(t) || CD_62.test(t) || CD_63.test(t)) {
        return ctx(
            "Claude Code could not reach the configured custom Anthropic endpoint.",
            "ANTHROPIC_BASE_URL appears to point at a local or proxy endpoint that refused the connection. Start or fix that proxy, clear the stale endpoint, or remove the custom endpoint to retry with standard Claude Code auth.",
        );
    }
    let dropped = [
        &CD_81, &CD_82, &CD_83, &CD_84, &CD_85, &CD_86, &CD_87, &CD_88, &CD_89, &CD_90, &CD_91,
        &CD_92,
    ]
    .iter()
    .any(|p| p.test(t));
    if dropped {
        if custom {
            let fallback = if open_claude {
                "check the OpenClaude endpoint configuration."
            } else {
                "remove ANTHROPIC_BASE_URL to retry with standard Claude Code auth."
            };
            return Some(with_context(
                &format!(
                    "{label} lost its connection to the configured custom Anthropic endpoint before the response finished."
                ),
                &format!(
                    "The connection to ANTHROPIC_BASE_URL was closed mid-stream \u{2014} often a proxy or relay that drops long-lived streaming requests, and most likely on large generations. Retry; if it keeps happening, raise the proxy idle/stream timeout, or {fallback}"
                ),
                input,
                Some("AGENT_CONNECTION_DROPPED"),
            ));
        }
        return Some(with_context(
            &format!("{label} lost its connection to {endpoint} before the response finished."),
            "The network connection was closed mid-response \u{2014} common on unstable networks, VPNs, or proxies that drop long-lived streaming requests, and most likely on large generations. Retry the request.",
            input,
            Some("AGENT_CONNECTION_DROPPED"),
        ));
    }
    let auth = [&CD_102, &CD_103, &CD_104, &CD_105, &CD_106, &CD_107]
        .iter()
        .any(|p| p.test(t));
    if auth && custom {
        return ctx(
            "Claude Code could not authenticate with the configured custom Anthropic endpoint.",
            "Check ANTHROPIC_BASE_URL, proxy credentials, endpoint authentication environment, and model access. Remove the custom endpoint only if you want to retry with standard Claude Code auth.",
        );
    }
    if auth {
        if open_claude {
            return ctx(
                "OpenClaude could not authenticate with its configured endpoint.",
                "The spawned OpenClaude process exited before producing a response. Check the OpenClaude API key, endpoint, and local configuration, then retry.",
            );
        }
        let hint = if config_dir {
            "The configured Claude config directory may contain stale or expired auth state."
        } else {
            "If you use multiple Claude profiles, set CLAUDE_CONFIG_DIR in Settings so OpenDesign spawns the same profile that works in your terminal."
        };
        return ctx(
            "Claude Code could not authenticate. Run `claude`, use `/login`, then retry the OpenDesign request.",
            &format!("The spawned Claude Code process exited before producing a response. {hint}"),
        );
    }
    let model = CD_120.test(t) || CD_121.test(t) || CD_122.test(t);
    if model && custom {
        return ctx(
            "Claude Code could not access the selected model through the configured custom endpoint.",
            "The custom ANTHROPIC_BASE_URL or proxy may not expose the model Claude Code selected. Change the model, fix the endpoint/proxy, or remove ANTHROPIC_BASE_URL and retry with standard Claude Code auth.",
        );
    }
    if CD_126.test(t) || CD_127.test(t) || CD_128.test(t) || CD_129.test(t) {
        return ctx(
            "Claude Code appears to be using credentials from a different local environment.",
            "Re-authenticate Claude Code in the same Windows, WSL, or shell environment that OpenDesign uses. On native Windows, check Windows Credential Manager if `/login` does not repair the session.",
        );
    }
    if CD_133.test(t) && CD_134.test(t) {
        let (m, d) = if config_dir {
            (
                "Claude Code failed while using the configured Claude profile.",
                "Re-run `claude` and `/login` for that profile, then retry OpenDesign.",
            )
        } else {
            (
                "Claude Code may be using a different or stale local profile than your terminal.",
                "Run `claude` and `/login`, or set CLAUDE_CONFIG_DIR in Settings when you use multiple Claude profiles.",
            )
        };
        return ctx(m, d);
    }
    let exit_one = input.get("exitCode").and_then(Js::as_f64) == Some(1.0);
    if js_trim(t).is_empty() && exit_one && custom {
        return ctx(
            "Claude Code exited before producing diagnostics while using a custom Anthropic endpoint.",
            "Check ANTHROPIC_BASE_URL, proxy credentials, endpoint authentication environment, and model access. Remove the custom endpoint only if you want to retry with standard Claude Code auth.",
        );
    }
    if js_trim(t).is_empty() && exit_one {
        if open_claude {
            return ctx(
                "OpenClaude exited before producing diagnostics.",
                "Check the OpenClaude API key, endpoint, and local configuration, then retry.",
            );
        }
        let (m, d) = if config_dir {
            (
                "Claude Code exited before producing diagnostics while using the configured Claude profile.",
                "Re-run `claude` and `/login` for that profile, then retry OpenDesign.",
            )
        } else {
            (
                "Claude Code exited before producing diagnostics.",
                "Run `claude`, use `/login`, and retry. If you use multiple Claude profiles, set CLAUDE_CONFIG_DIR in Settings so OpenDesign uses the same profile as your terminal.",
            )
        };
        return ctx(m, d);
    }
    if normalized.contains("anthropic_base_url") && custom {
        return ctx(
            "Claude Code failed while using a custom Anthropic endpoint.",
            "Check the ANTHROPIC_BASE_URL endpoint, proxy, model access, and authentication settings, then retry.",
        );
    }
    None
}

/// The error a failed close sends when the run is not already terminal (dist/server.js:14606-14650),
/// for every agent but OpenCode's session-log recovery (that one reads files). `input`:
/// `{agentId, agentName, exitCode, signal, stderrTail, stdoutTail, env, resolvedBin}`. `None` where
/// the daemon sends nothing.
pub(crate) fn failed_close_error_payload(input: &Js) -> Option<Js> {
    let agent_id = str_of(input.get("agentId")).unwrap_or("");
    let stderr = str_of(input.get("stderrTail")).unwrap_or("");
    let stdout = str_of(input.get("stdoutTail")).unwrap_or("");
    let both = format!("{stderr}\n{stdout}");
    let service = classify_agent_service_failure(&both);
    if let Some(diagnostic) = diagnose_claude_cli_failure(input) {
        let code = str_of(diagnostic.get("code"))
            .or(service)
            .unwrap_or("AGENT_EXECUTION_FAILED");
        let mut init = Js::obj();
        if let Some(r) = diagnostic.get("retryable") {
            init.set("retryable", r.clone());
        }
        let mut details = Js::obj();
        if let Some(d) = diagnostic.get("detail") {
            details.set("detail", d.clone());
        }
        init.set("details", details);
        return Some(sse_error_payload(
            code,
            str_of(diagnostic.get("message")).unwrap_or(""),
            &init,
        ));
    }
    let first = if stderr.is_empty() { stdout } else { stderr };
    if let Some(code) = service {
        let detail = js_trim(first);
        let message = if detail.is_empty() {
            "The model service returned an error."
        } else {
            detail
        };
        return Some(sse_error_payload(
            code,
            message,
            &Js::obj().with("retryable", true),
        ));
    }
    let rewritten = rewrite_known_agent_stream_error(agent_id, js_trim(first), &both);
    if rewritten == "Agent stream error" {
        return None;
    }
    let payload = sse_error_payload(
        "AGENT_EXECUTION_FAILED",
        &rewritten,
        &Js::obj().with("retryable", true),
    );
    Some(with_acp_handshake_failure_guidance(
        &payload,
        str_of(input.get("agentName")),
    ))
}
