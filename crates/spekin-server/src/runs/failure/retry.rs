//! run-retry-policy.js: decideSafeRunRetry (:139), decidePostToolResumeRecovery (:40) and
//! computeRetryBackoffMs (:32). The daemon's jitter calls `input.random ?? Math.random`; here the
//! sample is a parameter.

use super::{get, str_of, truthy};
use crate::runs::js::Js;

pub(crate) const DEFAULT_SAFE_RUN_RETRY_MAX_ATTEMPTS: f64 = 1.0;
pub(crate) const SAFE_RUN_RETRY_STRATEGY: &str = "same_run_transient";
pub(crate) const NATIVE_SESSION_CONTINUE_STRATEGY: &str = "native_session_continue";
pub(crate) const POST_TOOL_RESUME_CONTINUATION_PROMPT: &str = "Continue the interrupted turn from the current native session. Treat every tool result already committed in this session as completed and do not repeat those tool calls. Continue from the latest tool result and finish the original user request.";
pub(crate) const RATE_LIMIT_RETRY_BASE_DELAY_MS: f64 = 1_000.0;
pub(crate) const TRANSIENT_RETRY_BASE_DELAY_MS: f64 = 500.0;
pub(crate) const RETRY_BACKOFF_MULTIPLIER: f64 = 2.0;
pub(crate) const MAX_RETRY_BACKOFF_DELAY_MS: f64 = 8_000.0;

/// JavaScript `Math.round` (halves go up).
fn js_round(x: f64) -> f64 {
    let f = x.floor();
    if x - f >= 0.5 { f + 1.0 } else { f }
}

/// computeRetryBackoffMs (run-retry-policy.js:32): equal jitter in [delay/2, delay].
pub(crate) fn compute_retry_backoff_ms(
    attempt_index: f64,
    category: Option<&str>,
    random: f64,
) -> f64 {
    let exponent = (attempt_index.floor() - 1.0).max(0.0);
    let base = if category == Some("rate_limit") {
        RATE_LIMIT_RETRY_BASE_DELAY_MS
    } else {
        TRANSIENT_RETRY_BASE_DELAY_MS
    };
    let capped = (base * RETRY_BACKOFF_MULTIPLIER.powf(exponent)).min(MAX_RETRY_BACKOFF_DELAY_MS);
    let half = capped / 2.0;
    let jitter = if random.is_finite() {
        random.clamp(0.0, 1.0)
    } else {
        0.0
    };
    js_round(half + jitter * half)
}

/// normalizeAttemptCount (:75): only a finite, non-negative number counts.
fn attempt_count(v: Option<&Js>) -> f64 {
    match v.and_then(Js::as_f64) {
        Some(n) if n.is_finite() && n >= 0.0 => n.floor(),
        _ => 0.0,
    }
}

/// normalizeMaxAttempts (:80): absent is the default; null or junk is 0.
fn max_attempts(v: Option<&Js>) -> f64 {
    match v {
        None => DEFAULT_SAFE_RUN_RETRY_MAX_ATTEMPTS,
        Some(Js::Num(n)) if n.is_finite() && *n >= 0.0 => n.floor(),
        Some(_) => 0.0,
    }
}

fn is_transient_upstream(detail: Option<&str>) -> bool {
    matches!(
        detail,
        Some(
            "stream_disconnected"
                | "upstream_5xx"
                | "provider_high_demand"
                | "provider_routing_error"
                | "network_error"
        )
    )
}

/// transientSuppressedReason (:87).
fn transient_suppressed_reason(
    category: Option<&Js>,
    detail: Option<&str>,
    stage: Option<&Js>,
) -> Option<&'static str> {
    let Some(category) = category else {
        return Some("missing_failure_signal");
    };
    let stage_str = stage.and_then(Js::as_str);
    match category.as_str() {
        Some("rate_limit") => {
            (detail != Some("rate_limit_429")).then_some("non_retryable_category")
        }
        Some("upstream_unavailable") => {
            (!is_transient_upstream(detail)).then_some("non_retryable_category")
        }
        Some("empty_output") => (!(stage.is_none() || stage_str == Some("first_token_wait")))
            .then_some("unsafe_failure_stage"),
        Some("timeout") => {
            (stage_str != Some("first_token_wait")).then_some("unsafe_failure_stage")
        }
        Some("process_exit") => {
            if detail == Some("agent_protocol_error") {
                return (stage_str == Some("session_init")).then_some("unsafe_failure_stage");
            }
            (!matches!(
                detail,
                Some(
                    "qoder_stop_sequence"
                        | "session_resume_expired"
                        | "credential_refresh_contention"
                        | "stream_error"
                        | "fatal_rpc_error"
                )
            ))
            .then_some("non_retryable_category")
        }
        _ => Some("non_retryable_category"),
    }
}

/// decideSafeRunRetry (run-retry-policy.js:139). `random` is the jitter sample the daemon draws.
pub(crate) fn decide_safe_run_retry(input: &Js, random: f64) -> Js {
    let attempts = attempt_count(input.get("attemptCount"));
    let max = max_attempts(input.get("maxAttempts"));
    let index = attempts + 1.0;
    let base = Js::obj()
        .with("retryAttemptIndex", index)
        .with("retryMaxAttempts", max)
        .with("retryStrategy", SAFE_RUN_RETRY_STRATEGY);
    let suppress = |reason: &str| {
        base.clone()
            .with("shouldRetry", false)
            .with("retrySuppressedReason", reason)
    };
    if str_of(input.get("result")) != Some("failed") {
        return suppress("not_failed");
    }
    let side = super::nullish(input.get("sideEffects"));
    if truthy(get(side, "cancelRequested")) {
        return suppress("cancel_requested");
    }
    let Some(failure) = input.get("failure").filter(|f| f.truthy()) else {
        return suppress("missing_failure_signal");
    };
    let detail = str_of(failure.get("failure_detail"));
    if detail == Some("continuation_incomplete") {
        return suppress(if attempts >= max {
            "attempt_limit_reached"
        } else {
            "unsafe_failure_stage"
        });
    }
    if detail == Some("hard_quota") {
        return suppress("hard_quota");
    }
    let category = failure.get("failure_category");
    let reason = transient_suppressed_reason(category, detail, failure.get("failure_stage"));
    if reason == Some("non_retryable_category") {
        return suppress("non_retryable_category");
    }
    if !truthy(failure.get("retryable")) {
        return suppress("not_retryable");
    }
    if let Some(reason) = reason {
        return suppress(reason);
    }
    if attempts >= max {
        return suppress("attempt_limit_reached");
    }
    for (key, reason) in [
        ("userVisibleOutputSeen", "user_visible_output_seen"),
        ("toolCallSeen", "tool_call_seen"),
        ("artifactWriteSeen", "artifact_write_seen"),
        ("liveArtifactSeen", "live_artifact_seen"),
    ] {
        if truthy(get(side, key)) {
            return suppress(reason);
        }
    }
    base.with("shouldRetry", true)
        .with("retryReason", "transient_failure")
        .with(
            "retryDelayMs",
            compute_retry_backoff_ms(index, category.and_then(Js::as_str), random),
        )
}

/// decidePostToolResumeRecovery (run-retry-policy.js:40), the decision server.ts keeps as
/// `postToolResumeDecision`: `None` where the daemon returns null. The continuation takes no delay,
/// so `_random` is unused; it is there so both retry decisions are called alike.
pub(crate) fn decide_post_tool_resume(input: &Js, _random: f64) -> Option<Js> {
    let continuations = attempt_count(input.get("continuationAttemptCount"));
    let total = attempt_count(input.get("totalRetryAttemptCount"));
    let max = max_attempts(input.get("maxAttempts"));
    let failure = super::nullish(input.get("failure"));
    let side = super::nullish(input.get("sideEffects"));
    let stage = str_of(get(failure, "failure_stage"));
    let category = str_of(get(failure, "failure_category"));
    let detail = str_of(get(failure, "failure_detail"));
    let transient = stage == Some("post_tool_resume")
        && get(failure, "retryable") == Some(&Js::Bool(true))
        && ((category == Some("timeout") && detail == Some("inactivity_timeout"))
            || (category == Some("upstream_unavailable") && is_transient_upstream(detail)));
    let continuation = detail == Some("continuation_incomplete")
        && stage == Some("post_tool_resume")
        && input.get("hasVerifiedAmrContinuation") == Some(&Js::Bool(true));
    if str_of(input.get("result")) != Some("failed")
        || truthy(get(side, "cancelRequested"))
        || continuations >= max
        || !truthy(input.get("supportsNativeSessionContinue"))
        || !truthy(input.get("hasNativeSession"))
        || !truthy(get(side, "toolCallSeen"))
        || !(transient || continuation)
    {
        return None;
    }
    Some(
        Js::obj()
            .with("shouldRetry", true)
            .with("retryAttemptIndex", total + 1.0)
            .with("retryMaxAttempts", total + max - continuations)
            .with("retryStrategy", NATIVE_SESSION_CONTINUE_STRATEGY)
            .with("retryReason", "post_tool_resume")
            .with("retryDelayMs", 0.0),
    )
}
