//! resolveAgentResumeFailurePolicy (dist/agent-session-resume.js:66) with isAgentResumeFailure
//! (:324) and the per-agent readers it dispatches to (isClaudeResumeFailure :275 and its structured
//! `result` reader :230, codex, OpenCode, AMR, DeepSeek Harness).

use super::patterns::*;
use super::{js_string, js_to_number, js_trim, nullish, str_of};
use crate::runs::js::Js;

/// hasClaudeResumeFailureResultEvent (:230): a `result` line with is_error, no turn and no API time.
fn has_claude_resume_failure_result_event(text: &str) -> bool {
    text.split('\n').any(|line| {
        let trimmed = js_trim(line);
        if !trimmed.starts_with('{') || !trimmed.contains("\"result\"") {
            return false;
        }
        let Some(event) = Js::parse(trimmed) else {
            return false;
        };
        str_of(event.get("type")) == Some("result")
            && event.get("is_error") == Some(&Js::Bool(true))
            && js_to_number(event.get("num_turns")) == 0.0
            && js_to_number(event.get("duration_api_ms")) == 0.0
    })
}

/// isClaudeResumeFailure (:275).
fn is_claude_resume_failure(stderr: &str, stdout: &str) -> bool {
    if !stderr.is_empty() && (AS_215.test(stderr) || AS_216.test(stderr) || AS_217.test(stderr)) {
        return true;
    }
    !stdout.is_empty() && has_claude_resume_failure_result_event(stdout)
}

/// isAgentResumeFailure (:324). `stderr` is `None` where the daemon has undefined.
fn is_agent_resume_failure(agent_id: Option<&str>, stderr: Option<&Js>, stdout: &str) -> bool {
    let err = stderr
        .filter(|v| v.truthy())
        .map(|v| js_string(Some(v)))
        .unwrap_or_default();
    let both = format!("{}\n{stdout}", js_string(stderr));
    match agent_id {
        Some("deepseek-harness") => AS_326.test(&both),
        Some("codex") => !err.is_empty() && (AS_287.test(&err) || AS_288.test(&err)),
        Some("opencode") => !err.is_empty() && (AS_303.test(&err) || AS_304.test(&err)),
        Some("amr") => {
            (!stdout.is_empty() && AS_343.test(stdout)) || AS_345.test(&both) || AS_346.test(&both)
        }
        _ => is_claude_resume_failure(&err, stdout),
    }
}

/// resolveAgentResumeFailurePolicy (dist/agent-session-resume.js:66). `input`:
/// `{agentId, isResuming, resumeSessionId, stderr, stdout}`.
pub(crate) fn resolve_agent_resume_failure_policy(input: &Js) -> Js {
    let attempted = input.get("isResuming") == Some(&Js::Bool(true))
        && str_of(input.get("resumeSessionId")).is_some_and(|s| !s.is_empty());
    let stdout = nullish(input.get("stdout"))
        .map(|v| js_string(Some(v)))
        .unwrap_or_default();
    let failed = attempted
        && is_agent_resume_failure(str_of(input.get("agentId")), input.get("stderr"), &stdout);
    Js::obj()
        .with("resumeFailed", failed)
        .with("clearStaleSession", failed)
        .with("autoReseedFullTranscript", failed)
        .with(
            "reason",
            if failed {
                Js::from("resume_failed")
            } else {
                Js::Null
            },
        )
}
