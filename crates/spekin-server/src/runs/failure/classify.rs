//! classifyRunFailure and isResumableFailure (dist/run-failure-classification.js), with the pure
//! helpers they call from other daemon files: runFailureEvidence (services/run-failure-evidence.js),
//! summarizeRunToolProgress (run-diagnostics.js:308), isAcpHandshakeRpcErrorText
//! (runtimes/acp-handshake-id.js), classifyAmrAccountFailure and
//! reportsPlatformProviderCredentialFault (integrations/vela-errors.js), and
//! isModelWindowLimitFailure / isMembershipConcurrencyLimitFailure (@open-design/contracts).
//!
//! The daemon reads the host OS when the input has no `hostOs`; this port reads only the input and
//! takes a missing one as "not Windows". isHostSynthesizedAcpEmission is a WeakSet of live objects in
//! the daemon, never true for an event read back from JSON, so it is false here.

use super::auth::{classify_agent_service_failure, reports_tool_principal_auth_failure};
use super::patterns::*;
use super::re::Pat;
use super::{
    arr, get, is_obj_like, normalize_code, nullish, read_bool, read_string, str_of, truthy,
};
use crate::runs::js::{Js, number};

const AMR_CONTINUATION_ERROR_CODE: &str = "OPENCODE_COMPACTION_CONTINUATION_INCOMPLETE";

fn event_name(rec: &Js) -> Option<&str> {
    str_of(rec.get("event"))
}

fn data_of(rec: &Js) -> Option<&Js> {
    rec.get("data")
}

/// eventErrorText (:18).
fn event_error_text(data: Option<&Js>, parts: &mut Vec<String>) {
    let payload = data.filter(|d| is_obj_like(d));
    let nested = get(payload, "error").filter(|d| is_obj_like(d));
    let nested_data = get(nested, "data").filter(|d| is_obj_like(d));
    parts.extend(read_string(get(payload, "message")));
    parts.extend(read_string(get(payload, "code")));
    parts.extend(read_string(get(nested, "message")));
    parts.extend(read_string(get(nested, "code")));
    parts.extend(read_string(get(nested_data, "message")));
    if let Some(n) = get(nested_data, "statusCode").and_then(Js::as_f64) {
        parts.push(format!("statusCode:{}", number(n)));
    }
}

/// eventStderrText (:37).
fn event_stderr_text(data: Option<&Js>, parts: &mut Vec<String>) {
    if let Some(s) = str_of(data) {
        let t = super::js_trim(s);
        if !t.is_empty() {
            parts.push(t.to_owned());
            return;
        }
    }
    let payload = data.filter(|d| is_obj_like(d));
    parts.extend(read_string(get(payload, "chunk")));
    parts.extend(read_string(get(payload, "text")));
}

/// latestRetryable (:48).
fn latest_retryable(events: &[Js]) -> Option<bool> {
    for rec in events.iter().rev() {
        let payload = data_of(rec).filter(|d| is_obj_like(d));
        let nested = get(payload, "error").filter(|d| is_obj_like(d));
        let nested_data = get(nested, "data").filter(|d| is_obj_like(d));
        let r = read_bool(get(payload, "retryable"))
            .or_else(|| read_bool(get(nested, "retryable")))
            .or_else(|| read_bool(get(nested_data, "isRetryable")));
        if r.is_some() {
            return r;
        }
    }
    None
}

/// terminalAttemptEvents (:73): the events from the last `start`.
fn terminal_attempt_events(events: &[Js]) -> &[Js] {
    match events.iter().rposition(|r| event_name(r) == Some("start")) {
        Some(i) => &events[i..],
        None => events,
    }
}

/// summarizeRunToolProgress (run-diagnostics.js:308): (toolCallSeen, hasOutstandingTool).
pub(super) fn tool_progress(events: &[Js]) -> (bool, bool) {
    let mut outstanding: Vec<String> = Vec::new();
    let mut idless_uses = 0u32;
    let mut idless_results = 0u32;
    let mut seen = false;
    for event in events {
        if event_name(event) == Some("start") {
            outstanding.clear();
            idless_uses = 0;
            idless_results = 0;
            seen = false;
            continue;
        }
        let data = data_of(event).filter(|d| is_obj_like(d));
        let kind = str_of(get(data, "type"));
        if kind == Some("tool_use") {
            seen = true;
            match str_of(get(data, "id")) {
                Some(id) => {
                    if !outstanding.iter().any(|o| o == id) {
                        outstanding.push(id.to_owned());
                    }
                }
                None => idless_uses += 1,
            }
        }
        if kind == Some("tool_result") {
            match str_of(get(data, "toolUseId")) {
                Some(id) => outstanding.retain(|o| o != id),
                None => idless_results += 1,
            }
        }
    }
    (
        seen,
        !outstanding.is_empty() || idless_results < idless_uses,
    )
}

/// inferFailureStageFromEvents (:81).
fn infer_stage(events: &[Js], fallback: &'static str) -> &'static str {
    let mut first_token = false;
    let mut artifact = false;
    let (tool_seen, outstanding) = tool_progress(events);
    for rec in events {
        let name = event_name(rec);
        if name == Some("live_artifact") {
            artifact = true;
        }
        if name != Some("agent") {
            continue;
        }
        let data = data_of(rec).filter(|d| is_obj_like(d));
        match str_of(get(data, "type")) {
            Some("text_delta" | "thinking_delta") => first_token = true,
            Some("artifact" | "live_artifact") => artifact = true,
            _ => {}
        }
    }
    if artifact {
        "artifact_write"
    } else if outstanding {
        "tool_outstanding"
    } else if tool_seen {
        "post_tool_resume"
    } else if first_token {
        "child_close"
    } else {
        fallback
    }
}

/// The error code `input.errorCode ?? input.status.errorCode`, as written.
fn raw_code(input: &Js) -> Option<&Js> {
    nullish(input.get("errorCode")).or_else(|| nullish(get(input.get("status"), "errorCode")))
}

/// collectFailureText (:110).
fn collect_failure_text(input: &Js, events: &[Js]) -> String {
    let mut parts: Vec<String> = Vec::new();
    parts.extend(read_string(get(input.get("status"), "error")));
    let code = normalize_code(raw_code(input));
    if !code.is_empty() {
        parts.push(code);
    }
    for rec in events.iter().rev() {
        if parts.len() >= 24 {
            break;
        }
        match event_name(rec) {
            Some("error" | "agent") => event_error_text(data_of(rec), &mut parts),
            Some("stderr") => event_stderr_text(data_of(rec), &mut parts),
            _ => {}
        }
    }
    parts.join("\n")
}

fn is_hard_quota_text(t: &str) -> bool {
    FC_142.test(t)
}
fn is_rate_limit_text(t: &str) -> bool {
    FC_149.test(t)
}
fn is_workspace_credits_text(t: &str) -> bool {
    FC_153.test(t)
}
fn is_timeout_text(t: &str) -> bool {
    FC_157.test(t)
}
fn is_empty_output_text(t: &str) -> bool {
    FC_161.test(t)
}
fn is_tool_error_text(t: &str) -> bool {
    is_plugin_artifact_missing_text(t) || (FC_167.test(t) && FC_168.test(t))
}
fn is_plugin_artifact_missing_text(t: &str) -> bool {
    FC_171.test(t)
}
fn is_agent_config_invalid_text(t: &str) -> bool {
    [
        &FC_175, &FC_176, &FC_177, &FC_178, &FC_179, &FC_180, &FC_181, &FC_182,
    ]
    .iter()
    .any(|p| p.test(t))
}
fn is_cli_not_installed_text(t: &str) -> bool {
    FC_190.test(t)
}
fn is_bundled_binary_missing_text(t: &str) -> bool {
    FC_194.test(t)
}
fn client_environment_failure_detail(t: &str) -> Option<&'static str> {
    if FC_218.test(t) {
        Some("host_policy_block")
    } else if FC_220.test(t) {
        Some("local_storage_failure")
    } else if FC_222.test(t) {
        Some("certificate_failure")
    } else if FC_224.test(t) {
        Some("proxy_configuration")
    } else if FC_216.test(t) {
        Some("network_configuration")
    } else {
        None
    }
}
fn is_git_bash_missing_text(t: &str) -> bool {
    FC_231.test(t)
}
fn is_spawn_failure_text(t: &str) -> bool {
    FC_235.test(t)
}
fn is_agent_protocol_error_text(t: &str) -> bool {
    [&FC_238, &FC_239, &FC_240, &FC_241, &FC_242]
        .iter()
        .any(|p| p.test(t))
}
fn is_acp_frame_too_large_text(t: &str) -> bool {
    FC_245.test(t)
}
fn is_fabricated_role_marker_text(t: &str) -> bool {
    FC_248.test(t)
}
fn is_permission_request_not_found_text(t: &str) -> bool {
    FC_251.test(t)
}
fn is_auth_detail_text(t: &str) -> bool {
    FC_255.test(t)
}
fn is_session_resume_expired_text(t: &str) -> bool {
    FC_264.test(t) || FC_265.test(t) || FC_266.test(t) || FC_267.test(t)
}
fn is_transient_credential_refresh_text(t: &str) -> bool {
    FC_279.test(t) || FC_280.test(t)
}
fn prompt_too_large_detail(t: &str) -> Option<&'static str> {
    if FC_283.test(t) || FC_284.test(t) {
        Some("request_too_large")
    } else if FC_292.test(t) {
        Some("prompt_too_large")
    } else {
        None
    }
}
fn client_request_failure_detail(t: &str) -> Option<&'static str> {
    if FC_298.test(t) || FC_299.test(t) {
        Some("attachment_media_type_unsupported")
    } else if FC_302.test(t) {
        Some("tool_schema_invalid")
    } else if FC_305.test(t) {
        Some("prompt_tokenization_failed")
    } else if FC_308.test(t) || FC_309.test(t) {
        Some("provider_resource_not_found")
    } else {
        None
    }
}
fn is_upstream_detail_text(t: &str) -> bool {
    is_upstream_client_error_text(t) || FC_316.test(t)
}
fn is_upstream_client_error_text(t: &str) -> bool {
    FC_320.test(t)
}

/// `(?:^|\n)\s*(?:Not Found|…)\s*(?=\n|$)` (:331) with the look-ahead consuming instead, which
/// finds the same texts.
static BYOK_BARE_NOT_FOUND: Pat = Pat::new(
    r"(?:^|\n)\s*(?:Not Found|Resource not found|The requested resource was not found)\s*(?:\n|$)",
    true,
);
/// `/…\bNot Found\s*(?=$|\n)/im` (:335): the multiline `$` is "before a JavaScript line end, or at
/// the end", written out.
static BYOK_STREAM_NOT_FOUND: Pat = Pat::new(
    "\\bopencode (?:session error|event stream):[^\\n]*\\bNot Found\\s*(?:$|[\\n\\r\u{2028}\u{2029}])",
    true,
);

/// isByokOpenCodeProviderNotFoundText (:328).
fn is_byok_open_code_provider_not_found_text(agent_id: Option<&str>, t: &str) -> bool {
    agent_id == Some("byok-opencode")
        && (BYOK_BARE_NOT_FOUND.test(t)
            || FC_333.test(t)
            || BYOK_STREAM_NOT_FOUND.test(t)
            || FC_337.test(t)
            || FC_338.test(t))
}

/// modelUnavailableDetail (:340).
fn model_unavailable_detail(t: &str) -> Option<&'static str> {
    if FC_341.test(t) {
        Some("cli_version_incompatible")
    } else if FC_344.test(t) {
        Some("model_disabled")
    } else if FC_351.test(t) {
        Some("local_model_not_loaded")
    } else if FC_353.test(t) {
        Some("provider_routing_error")
    } else if FC_356.test(t) {
        Some("model_not_supported")
    } else if FC_359.test(t) {
        Some("model_not_found")
    } else {
        None
    }
}

/// wasBlockedByModelCapabilityPreflight (:364).
fn was_blocked_by_model_capability_preflight(events: &[Js]) -> bool {
    events.iter().any(|e| {
        let data = data_of(e).filter(|d| is_obj_like(d));
        event_name(e) == Some("diagnostic")
            && str_of(get(data, "type")) == Some("model_capability_preflight")
            && str_of(get(data, "status")) == Some("incompatible")
    })
}

/// authDetail (:374).
fn auth_detail(t: &str) -> &'static str {
    if FC_375.test(t) {
        "refresh_token_reused"
    } else if FC_379.test(t) || FC_383.test(t) {
        "stale_profile"
    } else if FC_386.test(t) {
        "invalid_api_key"
    } else if FC_389.test(t) {
        "missing_api_key"
    } else {
        "auth_required"
    }
}

fn upstream_client_error_detail(t: &str) -> &'static str {
    if FC_398.test(t) {
        "region_not_supported"
    } else {
        "upstream_client_error"
    }
}

/// upstreamDetail (:402).
fn upstream_detail(t: &str) -> &'static str {
    if FC_403.test(t) {
        "provider_routing_error"
    } else if FC_406.test(t) {
        "provider_high_demand"
    } else if FC_408.test(t) {
        "stream_disconnected"
    } else if is_upstream_client_error_text(t) {
        upstream_client_error_detail(t)
    } else if FC_414.test(t) {
        "upstream_5xx"
    } else {
        "network_error"
    }
}

fn is_process_crash_signal(s: &str) -> bool {
    matches!(s, "SIGSEGV" | "SIGABRT" | "SIGILL" | "SIGTRAP" | "SIGBUS")
}

/// forcedSignalName (:435).
fn forced_signal_name(error_code: &str, signal: Option<&Js>) -> Option<String> {
    let named = match error_code.strip_prefix("AGENT_SIGNAL_") {
        Some(rest) => rest.to_owned(),
        None => str_of(signal).unwrap_or("").to_owned(),
    };
    (named == "SIGKILL" || is_process_crash_signal(&named)).then_some(named)
}

/// signalInterruptClassification (:457).
fn signal_interrupt_classification(
    error_code: &str,
    text: &str,
    retryable_hint: Option<bool>,
    signal_override: Option<&str>,
) -> Option<Js> {
    let interrupt_exit = error_code == "AGENT_EXIT_130";
    let signal = match error_code.strip_prefix("AGENT_SIGNAL_") {
        Some(rest) => rest,
        None => signal_override.unwrap_or(""),
    };
    if signal.is_empty() && !interrupt_exit {
        return None;
    }
    let none = Opts::default();
    if signal == "SIGKILL" {
        return Some(classification(
            "process_exit",
            "signal_killed",
            "child_close",
            false,
            "none",
            none,
        ));
    }
    if is_process_crash_signal(signal) || is_process_crash_text(text) {
        return Some(classification(
            "process_exit",
            "process_crashed",
            "child_close",
            false,
            "none",
            none,
        ));
    }
    if signal == "SIGINT" || interrupt_exit {
        if is_upstream_detail_text(text) {
            return Some(classification(
                "upstream_unavailable",
                upstream_detail(text),
                "first_token_wait",
                retryable_hint.unwrap_or(true),
                "retry",
                none,
            ));
        }
        return Some(classification(
            "process_exit",
            "interrupted",
            "child_close",
            false,
            "none",
            none,
        ));
    }
    Some(classification(
        "process_exit",
        "terminated_unknown",
        "child_close",
        false,
        "none",
        none,
    ))
}

fn tool_error_detail(t: &str) -> &'static str {
    if is_plugin_artifact_missing_text(t) {
        "plugin_artifact_missing"
    } else {
        "tool_error"
    }
}

/// processExitDetail (:498).
fn process_exit_detail(error_code: &str, t: &str) -> &'static str {
    if is_cli_not_installed_text(t) || error_code == "AGENT_UNAVAILABLE" {
        "cli_not_installed"
    } else if is_git_bash_missing_text(t) {
        "git_bash_missing"
    } else if FC_505.test(t) {
        "spawn_enoexec"
    } else if FC_507.test(t) {
        "spawn_ebadf"
    } else if FC_509.test(t) {
        "spawn_eperm"
    } else if is_spawn_failure_text(t) {
        "spawn_failed"
    } else if FC_513.test(t) {
        "stdin_write_eof"
    } else if is_process_crash_text(t) {
        "process_crashed"
    } else if is_agent_config_invalid_text(t) {
        "agent_config_invalid"
    } else if is_fabricated_role_marker_text(t) {
        "fabricated_role_marker"
    } else if FC_521.test(t) {
        "qoder_stop_sequence"
    } else if is_agent_protocol_error_text(t) {
        "agent_protocol_error"
    } else if error_code.starts_with("AGENT_EXIT_") {
        "exit_code"
    } else if error_code == "AGENT_TERMINATED_UNKNOWN" {
        "terminated_unknown"
    } else if error_code == "AGENT_EXECUTION_FAILED" {
        "execution_failed"
    } else {
        "unknown"
    }
}

fn is_process_crash_text(t: &str) -> bool {
    FC_536.test(t) || FC_538.test(t)
}
fn is_managed_runtime_startup_failure_text(t: &str) -> bool {
    FC_564.test(t)
}
fn is_account_suspended_text(t: &str) -> bool {
    FC_595.test(t) || FC_597.test(t) || FC_599.test(t)
}

/// isWindowsTooOldForBundledRuntime (:628) with windowsBuildNumber (:607).
fn is_windows_too_old_for_bundled_runtime(t: &str, host_os: Option<&Js>) -> bool {
    if str_of(get(host_os, "platform")) != Some("win32") {
        return false;
    }
    let release = super::js_string(get(host_os, "release"));
    let Some(build) = FC_610.re().captures(&release).and_then(|c| c.get(1)) else {
        return false;
    };
    let build: f64 = build.as_str().parse().unwrap_or(f64::NAN);
    if build >= 17763.0 {
        return false;
    }
    FC_632.test(t) && is_managed_runtime_startup_failure_text(t)
}

fn is_cpu_unsupported_crash_text(t: &str) -> bool {
    FC_635.test(t) || (FC_637.test(t) && is_managed_runtime_startup_failure_text(t))
}

/// readRuntimeCloseReason (:647).
fn read_runtime_close_reason(events: &[Js]) -> Option<&str> {
    events.iter().rev().find_map(|rec| {
        if event_name(rec) != Some("diagnostic") {
            return None;
        }
        let data = data_of(rec).filter(|d| is_obj_like(d));
        if str_of(get(data, "type")) == Some("runtime_close") {
            str_of(get(data, "rpc_close_reason"))
        } else {
            None
        }
    })
}

/// hasDaemonTimeoutVerdict (:687).
fn has_daemon_timeout_verdict(events: &[Js]) -> bool {
    events.iter().rev().any(|rec| {
        if event_name(rec) != Some("error") {
            return false;
        }
        let payload = data_of(rec).filter(|d| is_obj_like(d));
        let nested = get(payload, "error").filter(|d| is_obj_like(d));
        let details = get(nested, "details").filter(|d| is_obj_like(d));
        str_of(get(details, "kind")) == Some("acp_stage_timeout")
    })
}

/// executionFailedDetail (:710).
fn execution_failed_detail(events: &[Js]) -> &'static str {
    match read_runtime_close_reason(events) {
        Some("stream_error") => "stream_error",
        Some("exit_nonzero") => "exit_nonzero",
        Some("fatal_rpc_error") => "fatal_rpc_error",
        _ => "execution_failed",
    }
}

/// isResumableFailure (dist/run-failure-classification.js:732).
pub(crate) fn is_resumable_failure(failure: &Js) -> bool {
    if !truthy(failure.get("retryable")) {
        return false;
    }
    let category = str_of(failure.get("failure_category"));
    let detail = str_of(failure.get("failure_detail"));
    if category == Some("upstream_unavailable")
        && matches!(
            detail,
            Some(
                "stream_disconnected"
                    | "upstream_5xx"
                    | "network_error"
                    | "provider_high_demand"
                    | "provider_routing_error"
            )
        )
    {
        return true;
    }
    category == Some("timeout") && detail == Some("inactivity_timeout")
}

#[derive(Default, Clone, Copy)]
struct Opts {
    structured_provider_evidence: bool,
    evidence_level: Option<&'static str>,
}

const STRUCTURED: Opts = Opts {
    structured_provider_evidence: false,
    evidence_level: Some("structured_code"),
};

fn spe(on: bool) -> Opts {
    Opts {
        structured_provider_evidence: on,
        evidence_level: None,
    }
}

/// classification (:750).
#[allow(clippy::too_many_lines, clippy::fn_params_excessive_bools)]
fn classification(
    category: &str,
    detail: &str,
    stage: &str,
    retryable: bool,
    action: &str,
    options: Opts,
) -> Js {
    let policy = matches!(
        detail,
        "hard_quota"
            | "model_window_limit"
            | "membership_concurrency_limit"
            | "workspace_credits_exhausted"
            | "amr_insufficient_balance"
            | "amr_tier_upgrade_required"
    ) || category == "entitlement_required";
    let local_model = matches!(
        detail,
        "cli_version_incompatible" | "local_model_not_loaded"
    );
    let client_request = matches!(
        detail,
        "attachment_media_type_unsupported"
            | "tool_schema_invalid"
            | "prompt_tokenization_failed"
            | "provider_resource_not_found"
    );
    let transport = !options.structured_provider_evidence
        && matches!(detail, "stream_disconnected" | "network_error");
    let provider = (category == "model_unavailable" && !local_model)
        || (category == "upstream_unavailable" && !transport && !client_request)
        || (category == "rate_limit" && !policy);
    let environment = matches!(
        detail,
        "auth_required"
            | "stale_profile"
            | "refresh_token_reused"
            | "missing_api_key"
            | "invalid_api_key"
            | "cli_not_installed"
            | "git_bash_missing"
            | "agent_config_invalid"
            | "cpu_unsupported"
            | "os_unsupported"
            | "host_policy_block"
            | "local_storage_failure"
            | "certificate_failure"
            | "proxy_configuration"
            | "network_configuration"
    ) || local_model;
    let product = matches!(
        detail,
        "agent_protocol_error"
            | "acp_frame_too_large"
            | "bundled_binary_missing"
            | "empty_output"
            | "fabricated_role_marker"
            | "permission_request_not_found"
            | "plugin_artifact_missing"
    ) || client_request
        || category == "prompt_too_large";
    let mechanism = if policy {
        "policy_rejection"
    } else if provider {
        "provider_rejection"
    } else if transport {
        "transport_failure"
    } else if detail == "acp_frame_too_large" {
        "frame_too_large"
    } else if detail == "agent_protocol_error" {
        "protocol_violation"
    } else if category == "empty_output" {
        "empty_completion"
    } else if category == "timeout" {
        if detail == "inactivity_timeout" {
            "stream_idle_timeout"
        } else if stage == "post_tool_resume" {
            "post_tool_resume_timeout"
        } else {
            "acp_response_deadline"
        }
    } else if category == "tool_error" {
        "tool_execution_failure"
    } else if detail == "interrupted" {
        "unknown"
    } else if category == "process_exit" {
        "child_exit"
    } else {
        "unknown"
    };
    let domain = if policy {
        "policy_admission"
    } else if provider {
        "provider_control_plane"
    } else if transport {
        "cross_boundary"
    } else if environment {
        "client_environment"
    } else if product {
        "client_product"
    } else if category == "timeout" || category == "process_exit" {
        "cross_boundary"
    } else {
        "unknown"
    };
    let inferred = if detail == "membership_concurrency_limit" {
        "structured_code"
    } else if detail == "interrupted" {
        "lifecycle_signal"
    } else if transport {
        "legacy_text"
    } else if provider {
        if options.structured_provider_evidence {
            "structured_code"
        } else {
            "legacy_text"
        }
    } else if detail == "agent_protocol_error" || detail == "acp_frame_too_large" {
        "protocol_error"
    } else if category == "timeout" {
        "lifecycle_signal"
    } else if detail == "bundled_binary_missing" || environment {
        "stderr_fallback"
    } else if matches!(detail, "fatal_rpc_error" | "stream_error" | "exit_nonzero") {
        "close_reason"
    } else if detail == "unknown" {
        "unknown"
    } else {
        "legacy_text"
    };
    let evidence = options.evidence_level.unwrap_or(inferred);
    let owner = match domain {
        "policy_admission" => "policy_owner",
        "provider_control_plane" => "provider_owner",
        "client_environment" => "client_environment",
        "client_product" => "open_design",
        "cross_boundary" => "shared_boundary",
        _ => "unknown",
    };
    Js::obj()
        .with("failure_category", category)
        .with("failure_detail", detail)
        .with("failure_stage", stage)
        .with("failure_mechanism", mechanism)
        .with("failure_domain", domain)
        .with("evidence_level", evidence)
        .with("repair_owner", owner)
        .with("admission_status", "unknown")
        .with("classifier_version", "run-failure-v3")
        .with("retryable", retryable)
        .with("user_action", action)
}

fn retry_action(retryable: bool) -> &'static str {
    if retryable { "retry" } else { "none" }
}

/// classifyRunFailureBase (:869). `events` stands for `input.events`.
#[allow(clippy::too_many_lines)]
fn classify_base(input: &Js, all_events: &[Js]) -> Option<Js> {
    let result = str_of(input.get("result"));
    if result == Some("success") {
        return None;
    }
    let events = terminal_attempt_events(all_events);
    if result == Some("cancelled") {
        let origin = nullish(input.get("cancelOrigin"))
            .cloned()
            .unwrap_or_else(|| Js::from("unknown"));
        return Some(
            Js::obj()
                .with("failure_category", "user_cancel")
                .with("failure_detail", "user_cancelled")
                .with("failure_stage", infer_stage(events, "first_token_wait"))
                .with("retryable", false)
                .with("user_action", "none")
                .with("cancel_origin", origin.clone())
                .with("terminal_trigger", origin),
        );
    }
    let error_code = normalize_code(raw_code(input));
    let ec = error_code.as_str();
    if ec == "OD_NEXT_TASK_BLOCKED" {
        return Some(
            classification(
                "process_exit",
                "execution_failed",
                "finalize",
                false,
                "none",
                STRUCTURED,
            )
            .with("failure_mechanism", "unknown")
            .with("failure_domain", "unknown")
            .with("repair_owner", "unknown"),
        );
    }
    let text = collect_failure_text(input, events);
    let t = text.as_str();
    let hint = latest_retryable(events);
    let close_reason = read_runtime_close_reason(events);
    let timeout_verdict = has_daemon_timeout_verdict(events);
    let agent_id = str_of(input.get("agentId"));
    let none = Opts::default();
    if agent_id == Some("amr")
        && events.iter().any(|e| {
            let data = data_of(e).filter(|d| is_obj_like(d));
            let details = get(get(data, "error").filter(|d| is_obj_like(d)), "details")
                .filter(|d| is_obj_like(d));
            event_name(e) == Some("error")
                && str_of(get(details, "code")) == Some(AMR_CONTINUATION_ERROR_CODE)
        })
    {
        return Some(classification(
            "process_exit",
            "continuation_incomplete",
            infer_stage(events, "post_tool_resume"),
            false,
            "none",
            none,
        ));
    }
    let amr = amr_account_failure_code(t);
    let byok_not_found = is_byok_open_code_provider_not_found_text(agent_id, t);
    if ec == "DAEMON_RESTARTED" {
        return Some(classification(
            "process_exit",
            "interrupted",
            "finalize",
            true,
            "retry",
            none,
        ));
    }
    if is_account_suspended_text(t) {
        return Some(classification(
            "auth",
            "account_suspended",
            infer_stage(events, "session_init"),
            false,
            "none",
            none,
        ));
    }
    if ec == "AMR_INSUFFICIENT_BALANCE" || amr == Some("AMR_INSUFFICIENT_BALANCE") {
        let o = if ec == "AMR_INSUFFICIENT_BALANCE" {
            STRUCTURED
        } else {
            none
        };
        return Some(classification(
            "insufficient_balance",
            "amr_insufficient_balance",
            "session_init",
            false,
            "recharge",
            o,
        ));
    }
    if ec == "AMR_TIER_UPGRADE_REQUIRED" || amr == Some("AMR_TIER_UPGRADE_REQUIRED") {
        let o = if ec == "AMR_TIER_UPGRADE_REQUIRED" {
            STRUCTURED
        } else {
            none
        };
        return Some(classification(
            "entitlement_required",
            "amr_tier_upgrade_required",
            "session_init",
            false,
            "upgrade",
            o,
        ));
    }
    let structured_auth = matches!(
        ec,
        "AMR_AUTH_REQUIRED" | "AGENT_AUTH_REQUIRED" | "UNAUTHORIZED"
    );
    if structured_auth || amr == Some("AMR_AUTH_REQUIRED") {
        let o = if structured_auth { STRUCTURED } else { none };
        return Some(classification(
            "auth",
            auth_detail(t),
            "session_init",
            false,
            "login",
            o,
        ));
    }
    if reports_platform_provider_credential_fault(t) {
        return Some(classification(
            "upstream_unavailable",
            "upstream_5xx",
            infer_stage(events, "first_token_wait"),
            false,
            "none",
            none,
        ));
    }
    if let Some(forced) = forced_signal_name(ec, get(input.get("status"), "signal")) {
        if !is_timeout_text(t) && ec != "TIMEOUT" && !timeout_verdict {
            if let Some(c) = signal_interrupt_classification(ec, t, hint, Some(&forced)) {
                return Some(c);
            }
        }
    }
    let prompt_size = prompt_too_large_detail(t);
    if ec == "AGENT_PROMPT_TOO_LARGE" || prompt_size.is_some() {
        let o = if ec == "AGENT_PROMPT_TOO_LARGE" {
            STRUCTURED
        } else {
            none
        };
        return Some(classification(
            "prompt_too_large",
            prompt_size.unwrap_or("prompt_too_large"),
            "prompt_send",
            false,
            "reduce_context",
            o,
        ));
    }
    let model_detail = if ec == "AMR_MODEL_UNAVAILABLE" {
        Some("model_not_found")
    } else {
        model_unavailable_detail(t)
    };
    if let Some(detail) = model_detail {
        let stage = if detail == "cli_version_incompatible"
            && was_blocked_by_model_capability_preflight(events)
        {
            "preflight"
        } else {
            "model_select"
        };
        return Some(classification(
            "model_unavailable",
            detail,
            stage,
            false,
            "switch_model",
            spe(ec == "AMR_MODEL_UNAVAILABLE"),
        ));
    }
    if let Some(detail) = client_request_failure_detail(t) {
        return Some(classification(
            "upstream_unavailable",
            detail,
            "prompt_send",
            false,
            "none",
            none,
        ));
    }
    if is_session_resume_expired_text(t) {
        return Some(classification(
            "process_exit",
            "session_resume_expired",
            "session_init",
            true,
            "retry",
            none,
        ));
    }
    if is_transient_credential_refresh_text(t) {
        return Some(classification(
            "process_exit",
            "credential_refresh_contention",
            "session_init",
            true,
            "retry",
            none,
        ));
    }
    if ec == "AGENT_UNAVAILABLE" {
        return Some(classification(
            "process_exit",
            "cli_not_installed",
            "spawn",
            false,
            "install_cli",
            none,
        ));
    }
    if is_bundled_binary_missing_text(t) {
        return Some(classification(
            "process_exit",
            "bundled_binary_missing",
            "spawn",
            false,
            "none",
            none,
        ));
    }
    let service = classify_agent_service_failure(t);
    let environment = client_environment_failure_detail(t);
    let structured_service = matches!(
        ec,
        "RATE_LIMITED" | "UPSTREAM_UNAVAILABLE" | "AGENT_CONNECTION_DROPPED"
    );
    if let Some(detail) = environment {
        if !structured_service {
            return Some(classification(
                "process_exit",
                detail,
                "spawn",
                false,
                "none",
                none,
            ));
        }
    }
    if is_cli_not_installed_text(t) {
        return Some(classification(
            "process_exit",
            "cli_not_installed",
            "spawn",
            false,
            "install_cli",
            none,
        ));
    }
    if is_git_bash_missing_text(t) {
        return Some(classification(
            "process_exit",
            "git_bash_missing",
            "spawn",
            false,
            "install_cli",
            none,
        ));
    }
    if is_agent_config_invalid_text(t) {
        return Some(classification(
            "process_exit",
            "agent_config_invalid",
            "session_init",
            false,
            "fix_config",
            none,
        ));
    }
    if is_spawn_failure_text(t) {
        return Some(classification(
            "process_exit",
            process_exit_detail(ec, t),
            "spawn",
            false,
            "install_cli",
            none,
        ));
    }
    if is_acp_frame_too_large_text(t) {
        return Some(classification(
            "process_exit",
            "acp_frame_too_large",
            infer_stage(events, "child_close"),
            false,
            "none",
            none,
        ));
    }
    if is_agent_protocol_error_text(t) && !is_acp_handshake_rpc_error_text(Some(t)) {
        let action = if hint == Some(false) { "none" } else { "retry" };
        return Some(classification(
            "process_exit",
            process_exit_detail(ec, t),
            "child_close",
            hint.unwrap_or(true),
            action,
            none,
        ));
    }
    if reports_tool_principal_auth_failure(t) {
        return Some(classification(
            "tool_error",
            "tool_error",
            "tool_execution",
            false,
            "none",
            none,
        ));
    }
    if service == Some("AGENT_AUTH_REQUIRED") || is_auth_detail_text(t) {
        return Some(classification(
            "auth",
            auth_detail(t),
            "session_init",
            false,
            "login",
            none,
        ));
    }
    if agent_id == Some("amr") && is_membership_concurrency_limit_failure(t) {
        return Some(classification(
            "rate_limit",
            "membership_concurrency_limit",
            "session_init",
            false,
            "none",
            none,
        ));
    }
    if ec == "RATE_LIMITED"
        || service == Some("RATE_LIMITED")
        || is_hard_quota_text(t)
        || is_rate_limit_text(t)
    {
        if is_model_window_limit_failure(t) {
            return Some(classification(
                "rate_limit",
                "model_window_limit",
                "session_init",
                true,
                "retry",
                none,
            ));
        }
        let hard = is_hard_quota_text(t);
        let credits = is_workspace_credits_text(t);
        let retryable = if hard { false } else { hint.unwrap_or(true) };
        let detail = if credits {
            "workspace_credits_exhausted"
        } else if hard {
            "hard_quota"
        } else {
            "rate_limit_429"
        };
        let action = if retryable {
            "retry"
        } else if credits {
            "recharge"
        } else {
            "none"
        };
        return Some(classification(
            "rate_limit",
            detail,
            "session_init",
            retryable,
            action,
            spe(ec == "RATE_LIMITED"),
        ));
    }
    if ec == "UPSTREAM_UNAVAILABLE"
        || ec == "AGENT_CONNECTION_DROPPED"
        || service == Some("UPSTREAM_UNAVAILABLE")
        || is_upstream_detail_text(t)
        || byok_not_found
    {
        let structured = ec == "UPSTREAM_UNAVAILABLE" || ec == "AGENT_CONNECTION_DROPPED";
        let client_error = byok_not_found || is_upstream_client_error_text(t);
        let retryable = if client_error {
            false
        } else {
            hint.unwrap_or(true)
        };
        let detail = if client_error {
            upstream_client_error_detail(t)
        } else {
            upstream_detail(t)
        };
        return Some(classification(
            "upstream_unavailable",
            detail,
            infer_stage(events, "first_token_wait"),
            retryable,
            retry_action(retryable),
            spe(structured),
        ));
    }
    if close_reason == Some("empty_output") || is_empty_output_text(t) {
        return Some(classification(
            "empty_output",
            "empty_output",
            infer_stage(events, "first_token_wait"),
            hint.unwrap_or(true),
            "retry",
            none,
        ));
    }
    if is_timeout_text(t) || ec == "TIMEOUT" || timeout_verdict {
        let retryable = hint.unwrap_or(true);
        let inactivity = FC_1166.test(t);
        let acp_stage = timeout_verdict || FC_1177.test(t);
        let trigger = if FC_1178.test(t) {
            Some("first_output_deadline")
        } else if inactivity {
            Some("inactivity_watchdog")
        } else if acp_stage {
            Some("acp_stage_timeout")
        } else {
            None
        };
        let mut out = classification(
            "timeout",
            if inactivity {
                "inactivity_timeout"
            } else {
                "timeout"
            },
            infer_stage(events, "first_token_wait"),
            retryable,
            retry_action(retryable),
            none,
        );
        if let Some(trigger) = trigger {
            out.set("terminal_trigger", Js::from(trigger));
        }
        return Some(out);
    }
    if is_tool_error_text(t) {
        let artifact_missing = is_plugin_artifact_missing_text(t);
        let retryable = hint.unwrap_or(!artifact_missing);
        let stage = if artifact_missing {
            "artifact_write"
        } else {
            "tool_execution"
        };
        return Some(classification(
            "tool_error",
            tool_error_detail(t),
            stage,
            retryable,
            retry_action(retryable),
            none,
        ));
    }
    if is_fabricated_role_marker_text(t) {
        let retryable = hint.unwrap_or(true);
        return Some(classification(
            "process_exit",
            "fabricated_role_marker",
            "child_close",
            retryable,
            retry_action(retryable),
            none,
        ));
    }
    if is_permission_request_not_found_text(t) {
        let retryable = hint.unwrap_or(true);
        return Some(classification(
            "process_exit",
            "permission_request_not_found",
            "child_close",
            retryable,
            retry_action(retryable),
            none,
        ));
    }
    if is_cpu_unsupported_crash_text(t) {
        return Some(classification(
            "process_exit",
            "cpu_unsupported",
            infer_stage(events, "session_init"),
            false,
            "none",
            none,
        ));
    }
    if is_windows_too_old_for_bundled_runtime(t, nullish(input.get("hostOs"))) {
        return Some(classification(
            "process_exit",
            "os_unsupported",
            infer_stage(events, "session_init"),
            false,
            "none",
            none,
        ));
    }
    if is_acp_handshake_rpc_error_text(Some(t))
        && !is_process_crash_text(t)
        && !is_managed_runtime_startup_failure_text(t)
    {
        return Some(classification(
            "process_exit",
            "agent_protocol_error",
            "session_init",
            false,
            "install_cli",
            none,
        ));
    }
    if close_reason == Some("fatal_rpc_error")
        && (ec == "AGENT_EXECUTION_FAILED"
            || ec == "AGENT_TERMINATED_UNKNOWN"
            || ec.starts_with("AGENT_SIGNAL_")
            || ec.starts_with("AGENT_EXIT_"))
    {
        let retryable = hint.unwrap_or(true);
        return Some(classification(
            "process_exit",
            "fatal_rpc_error",
            infer_stage(events, "child_close"),
            retryable,
            retry_action(retryable),
            none,
        ));
    }
    if let Some(c) = signal_interrupt_classification(ec, t, hint, None) {
        return Some(c);
    }
    if ec.starts_with("AGENT_EXIT_")
        || ec == "AGENT_TERMINATED_UNKNOWN"
        || ec == "AGENT_EXECUTION_FAILED"
    {
        let base = process_exit_detail(ec, t);
        let refined = if base == "execution_failed" {
            execution_failed_detail(events)
        } else {
            base
        };
        let default_retryable = refined == "stream_error" || refined == "fatal_rpc_error";
        let retryable = hint.unwrap_or(default_retryable);
        return Some(classification(
            "process_exit",
            refined,
            infer_stage(events, "child_close"),
            retryable,
            retry_action(retryable),
            none,
        ));
    }
    Some(classification(
        "unknown",
        "unknown",
        "finalize",
        hint.unwrap_or(false),
        retry_action(hint == Some(true)),
        none,
    ))
}

/// isAcpHandshakeRpcErrorText (runtimes/acp-handshake-id.js:41) with acpRpcErrorId: the first
/// `json-rpc id N:` names request 1 or 2.
pub(super) fn is_acp_handshake_rpc_error_text(text: Option<&str>) -> bool {
    static ID: Pat = Pat::new(r"\bjson-rpc id (\d+):", true);
    let Some(text) = text.filter(|t| !t.is_empty()) else {
        return false;
    };
    let Some(digits) = ID.re().captures(text).and_then(|c| c.get(1)) else {
        return false;
    };
    let id: f64 = digits.as_str().parse().unwrap_or(f64::NAN);
    (1.0..=2.0).contains(&id)
}

/// isAcpCliSessionRefusalText (dist/run-failure-classification.js:1301).
pub(crate) fn is_acp_cli_session_refusal_text(text: &str) -> bool {
    if !is_acp_handshake_rpc_error_text(Some(text)) {
        return false;
    }
    let probe = Js::obj()
        .with("result", "failed")
        .with(
            "status",
            Js::obj().with("status", "failed").with("error", text),
        )
        .with("errorCode", "AGENT_EXECUTION_FAILED");
    classify_base(&probe, &[]).is_some_and(|f| {
        str_of(f.get("failure_detail")) == Some("agent_protocol_error")
            && str_of(f.get("failure_stage")) == Some("session_init")
    })
}

/// classifyRunFailure (dist/run-failure-classification.js:1312). `None` where the daemon returns
/// undefined (a run that succeeded).
pub(crate) fn classify_run_failure(input: &Js) -> Option<Js> {
    let all_events: &[Js] = arr(input.get("events"));
    let failure = classify_base(input, all_events)?;
    if str_of(input.get("result")) == Some("cancelled") {
        let mut out = failure;
        if let Some(trigger) = input.get("terminalTrigger").filter(|v| v.truthy()) {
            out.set("terminal_trigger", trigger.clone());
        }
        return Some(out);
    }
    let trigger: Option<Js> = nullish(input.get("terminalTrigger"))
        .or_else(|| failure.get("terminal_trigger"))
        .cloned();
    let events = terminal_attempt_events(all_events);
    let failure_text = collect_failure_text(input, events);
    let trigger_is = |s: &str| trigger.as_ref().and_then(Js::as_str) == Some(s);
    let stage = str_of(failure.get("failure_stage"));
    let mechanism: Option<Js> = if str_of(failure.get("failure_category")) == Some("timeout") {
        if FC_1325.test(&failure_text) {
            Some(Js::from("startup_readiness_timeout"))
        } else if trigger_is("first_output_deadline") {
            Some(Js::from("first_output_deadline"))
        } else if trigger_is("acp_stage_timeout") {
            Some(Js::from(match stage {
                Some("post_tool_resume") => "post_tool_resume_timeout",
                Some("tool_execution" | "tool_outstanding") => "tool_execution_failure",
                _ => "acp_response_deadline",
            }))
        } else if trigger_is("inactivity_watchdog") {
            Some(Js::from("stream_idle_timeout"))
        } else {
            failure.get("failure_mechanism").cloned()
        }
    } else {
        failure.get("failure_mechanism").cloned()
    };
    let pending = events.iter().rposition(|e| {
        matches!(
            event_name(e),
            Some("run_retry_attempted" | "run_resume_attempted")
        )
    });
    let evidence_events: &[Js] = match pending {
        Some(i) => &events[i + 1..],
        None => events,
    };
    let evidence_failure = match pending {
        Some(_) => classify_base(input, evidence_events).unwrap_or_else(|| failure.clone()),
        None => failure.clone(),
    };
    let mut out = failure.clone();
    if let Some(m) = mechanism.filter(Js::truthy) {
        out.set("failure_mechanism", m);
    }
    if pending.is_some() {
        for key in [
            "failure_mechanism",
            "failure_domain",
            "evidence_level",
            "repair_owner",
        ] {
            out.set(key, evidence_failure.get(key).cloned().unwrap_or(Js::Null));
        }
    }
    if let Js::Obj(fields) = run_failure_evidence(input, &evidence_failure, evidence_events) {
        for (k, v) in fields {
            out.set(&k, v);
        }
    }
    if let Some(trigger) = trigger.filter(Js::truthy) {
        out.set("terminal_trigger", trigger);
    }
    Some(out)
}

/// admissionPhase (services/run-failure-evidence.js:11).
fn admission_phase(input: &Js, events: &[Js]) -> &'static str {
    let status_error = str_of(get(input.get("status"), "error"));
    if let Some(ev) = input.get("admissionEvidence").filter(|v| v.truthy()) {
        if truthy(ev.get("executionEvidenceSeen")) {
            return "during_execution";
        }
        if truthy(ev.get("attemptStarted"))
            && truthy(ev.get("acp"))
            && !truthy(ev.get("promptSent"))
            && is_acp_handshake_rpc_error_text(status_error)
        {
            return "before_execution";
        }
        return "unknown";
    }
    let Some(start) = events.iter().find(|e| event_name(e) == Some("start")) else {
        return "unknown";
    };
    let start_data = data_of(start).filter(|d| is_obj_like(d));
    let acp = str_of(input.get("agentId")) == Some("amr")
        || str_of(get(start_data, "streamFormat")) == Some("acp-json-rpc");
    let mut prompt_sent = !acp;
    for event in events {
        let name = event_name(event);
        if matches!(name, Some("error" | "end")) {
            break;
        }
        let data = data_of(event).filter(|d| is_obj_like(d));
        if get(data, "hostSynthesized") == Some(&Js::Bool(true)) {
            continue;
        }
        if name == Some("stdout") {
            if prompt_sent && str_of(get(data, "chunk")).is_some_and(|c| !c.is_empty()) {
                return "during_execution";
            }
            continue;
        }
        if name == Some("live_artifact") {
            if prompt_sent {
                return "during_execution";
            }
            continue;
        }
        if name != Some("agent") {
            continue;
        }
        let kind = str_of(get(data, "type"));
        if kind == Some("error") {
            break;
        }
        let label = str_of(get(data, "label"));
        if kind == Some("status") && label == Some("waiting_for_first_output") {
            prompt_sent = true;
            continue;
        }
        if !prompt_sent {
            continue;
        }
        if matches!(kind, Some("text_delta" | "thinking_delta"))
            && str_of(get(data, "delta")).is_some_and(|d| !super::js_trim(d).is_empty())
        {
            return "during_execution";
        }
        if kind == Some("status") && matches!(label, Some("tool_call" | "tool_call_update")) {
            return "during_execution";
        }
        if matches!(kind, Some("artifact" | "live_artifact")) {
            return "during_execution";
        }
        if !acp && kind == Some("tool_use") {
            return "during_execution";
        }
    }
    if acp && !prompt_sent && is_acp_handshake_rpc_error_text(status_error) {
        return "before_execution";
    }
    "unknown"
}

/// JavaScript `===` on two property reads (absent counts as undefined; objects never equal).
fn strict_equal(a: Option<&Js>, b: Option<&Js>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(Js::Null), Some(Js::Null)) => true,
        (Some(Js::Bool(x)), Some(Js::Bool(y))) => x == y,
        (Some(Js::Num(x)), Some(Js::Num(y))) => x == y,
        (Some(Js::Str(x)), Some(Js::Str(y))) => x == y,
        _ => false,
    }
}

/// verifiedModelSelectionMismatch (services/run-failure-evidence.js:87).
fn verified_model_selection_mismatch(input: &Js, events: &[Js]) -> bool {
    if str_of(input.get("agentId")) != Some("amr") {
        return false;
    }
    let start = events.iter().find(|e| event_name(e) == Some("start"));
    let selected = start
        .and_then(data_of)
        .filter(|d| is_obj_like(d))
        .and_then(|d| d.get("model"));
    let Some(selected_str) =
        str_of(selected).filter(|s| !super::js_trim(s).is_empty() && *s != "default")
    else {
        return false;
    };
    let error_index = events.iter().rposition(|e| event_name(e) == Some("error"));
    let upto = error_index.map_or(0, |i| i);
    for event in events[..upto].iter().rev() {
        let data = data_of(event).filter(|d| is_obj_like(d));
        if event_name(event) == Some("agent")
            && str_of(get(data, "type")) == Some("status")
            && str_of(get(data, "label")) == Some("model")
        {
            if !strict_equal(get(data, "model"), selected) {
                return false;
            }
            break;
        }
    }
    let error_event = error_index.map(|i| &events[i]);
    let error = get(
        error_event.and_then(data_of).filter(|d| is_obj_like(d)),
        "error",
    )
    .filter(|d| is_obj_like(d));
    let details = get(error, "details").filter(|d| is_obj_like(d));
    let Some(supported) = get(details, "supportedRequestKinds").and_then(Js::as_array) else {
        return false;
    };
    const KINDS: [&str; 7] = [
        "chat_completions",
        "responses",
        "image_generations",
        "image_edits",
        "video_generations",
        "audio_generations",
        "embeddings",
    ];
    strict_equal(get(error, "message"), get(input.get("status"), "error"))
        && str_of(get(error, "code")) == Some("AMR_MODEL_UNAVAILABLE")
        && str_of(get(details, "model")) == Some(selected_str)
        && str_of(get(details, "requestKind")) == Some("chat_completions")
        && !supported.is_empty()
        && supported
            .iter()
            .all(|k| k.as_str().is_some_and(|k| KINDS.contains(&k)))
        && !supported
            .iter()
            .any(|k| k.as_str() == Some("chat_completions"))
}

/// runFailureEvidence (services/run-failure-evidence.js:126): the fields it adds, in its order.
fn run_failure_evidence(input: &Js, failure: &Js, events: &[Js]) -> Js {
    let code = str_of(raw_code(input));
    let provider_verdict = matches!(
        code,
        Some("UPSTREAM_UNAVAILABLE" | "AGENT_CONNECTION_DROPPED")
    ) && str_of(failure.get("failure_mechanism"))
        == Some("policy_rejection");
    let detail = str_of(failure.get("failure_detail"));
    let category = str_of(failure.get("failure_category"));
    let policy_reason = if !provider_verdict
        && matches!(
            detail,
            Some(
                "model_window_limit"
                    | "membership_concurrency_limit"
                    | "hard_quota"
                    | "workspace_credits_exhausted"
                    | "amr_insufficient_balance"
                    | "amr_tier_upgrade_required"
                    | "entitlement_required"
            )
        ) {
        detail.unwrap_or("none")
    } else if !provider_verdict && category == Some("entitlement_required") {
        "entitlement_required"
    } else {
        "none"
    };
    let phase = admission_phase(input, events);
    let status = if phase == "during_execution" {
        "admitted"
    } else if phase == "before_execution" && policy_reason != "none" {
        "rejected_policy"
    } else {
        "unknown"
    };
    let common = Js::obj()
        .with("classifier_version", "run-failure-v3")
        .with("policy_reason", policy_reason)
        .with("admission_phase", phase)
        .with("admission_status", status);
    if provider_verdict {
        return common
            .with("failure_mechanism", "provider_rejection")
            .with("failure_domain", "provider_control_plane")
            .with("repair_owner", "provider_owner")
            .with("evidence_level", "structured_code");
    }
    if category == Some("model_unavailable")
        && matches!(
            detail,
            Some("model_not_found" | "model_not_supported" | "provider_routing_error")
        )
    {
        let mismatch = verified_model_selection_mismatch(input, events);
        let out = common
            .with(
                "failure_mechanism",
                if mismatch {
                    "invalid_model_selection"
                } else {
                    "model_route_unavailable"
                },
            )
            .with(
                "failure_domain",
                if mismatch {
                    "client_product"
                } else {
                    "cross_boundary"
                },
            )
            .with(
                "repair_owner",
                if mismatch {
                    "open_design"
                } else {
                    "shared_boundary"
                },
            );
        return if mismatch {
            out.with("evidence_level", "structured_error")
        } else {
            out
        };
    }
    common
}

/// isModelWindowLimitFailure (@open-design/contracts runtime/model-window-limit.ts:31).
fn is_model_window_limit_failure(t: &str) -> bool {
    static CODE: Pat = Pat::new(r"\bmodel_limit_exceeded\b", true);
    static SENTENCE: Pat = Pat::new(r"\b\d+\s*-?\s*hour usage limit\b", true);
    !t.is_empty() && (CODE.test(t) || SENTENCE.test(t))
}

/// isMembershipConcurrencyLimitFailure (@open-design/contracts runtime/membership-concurrency-limit.ts:2).
fn is_membership_concurrency_limit_failure(t: &str) -> bool {
    static CODE: Pat = Pat::new(r"\btier_limit_exceeded\b", true);
    static SENTENCE: Pat = Pat::new(r"\bmembership concurrency limit exceeded\b", true);
    !t.is_empty() && CODE.test(t) && SENTENCE.test(t)
}

/// A match of `word` with no `[\w.-]` on either side: the daemon's `(?<![\w.-])…(?![\w.-])`,
/// checked around each match (the alternatives cannot overlap one another).
fn whole_code(re: &Pat, text: &str) -> bool {
    let code_char = |c: char| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-');
    re.re().find_iter(text).any(|m| {
        !text[..m.start()].chars().next_back().is_some_and(code_char)
            && !text[m.end()..].chars().next().is_some_and(code_char)
    })
}

/// reportsPlatformProviderCredentialFault (integrations/vela-errors.js:131).
pub(super) fn reports_platform_provider_credential_fault(text: &str) -> bool {
    static CODE: Pat = Pat::new(r"upstream_provider_(?:unauthenticated|forbidden)", true);
    whole_code(&CODE, text)
}

/// classifyAmrAccountFailure (integrations/vela-errors.js:197): only the code, which is all the
/// classifier reads.
fn amr_account_failure_code(text: &str) -> Option<&'static str> {
    static AUTH_CODE: Pat = Pat::new("auth_required|unauthenticated", false);
    // AUTH_SESSION_NOUN's look-ahead `session(?![\w./:-]*[\w])`: the run of `[\w./:-]` after the
    // word holds no word character, so it is `[./:-]*` then a character outside the set, or the end.
    // In the second order `\s+` follows the word, which already satisfies the look-ahead.
    static INVALID_SESSION_A: Pat = Pat::new(
        r"\b(?:invalid|expired|revoked)\s+session[./:-]*(?:$|[^\w./:-])",
        true,
    );
    static INVALID_SESSION_B: Pat = Pat::new(
        r"\bsession\s+(?:(?:has|have|is|are|was|were)\s+)?(?:expired|invalid|revoked|no longer valid)\b",
        true,
    );
    let value = text.to_lowercase();
    if super::js_trim(&value).is_empty() {
        return None;
    }
    if contains_insufficient_balance_signal(&value) {
        return Some("AMR_INSUFFICIENT_BALANCE");
    }
    if value.contains("tier_model_not_entitled") || value.contains("tier_request_kind_not_entitled")
    {
        return Some("AMR_TIER_UPGRADE_REQUIRED");
    }
    let signed_out = value
        .split('\n')
        .any(|line| VE_107.test(line) && VE_108.test(line));
    if whole_code(&AUTH_CODE, &value)
        || signed_out
        || INVALID_SESSION_A.test(&value)
        || INVALID_SESSION_B.test(&value)
    {
        return Some("AMR_AUTH_REQUIRED");
    }
    None
}

fn contains_insufficient_balance_signal(value: &str) -> bool {
    const SIGNALS: [&str; 14] = [
        "insufficient_balance",
        "insufficient balance",
        "insufficient wallet balance",
        "insufficient credits",
        "insufficient credit",
        "insufficient funds",
        "not enough balance",
        "not enough credits",
        "balance is empty",
        "balance too low",
        "billing balance",
        "\u{9884}\u{6263}\u{8d39}\u{989d}\u{5ea6}\u{5931}\u{8d25}",
        "\u{4f59}\u{989d}\u{4e0d}\u{8db3}",
        "\u{989d}\u{5ea6}\u{4e0d}\u{8db3}",
    ];
    SIGNALS.iter().any(|s| value.contains(s)) || (value.contains("quota") && VE_39.test(value))
}
