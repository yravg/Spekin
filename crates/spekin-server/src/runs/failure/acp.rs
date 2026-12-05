//! withAcpHandshakeFailureGuidance (dist/runtimes/acp-handshake-failure.js:111) with
//! acpCliSessionRefusalDetails (:70); isAcpCliSessionRefusalText is the classifier's
//! (failure/classify.rs).

use super::classify::is_acp_cli_session_refusal_text;
use super::{is_obj_like, js_trim};
use crate::runs::js::Js;

/// The code a session refusal carries (ACP_CLI_SESSION_REFUSED_CODE).
pub(crate) const ACP_CLI_SESSION_REFUSED_CODE: &str = "AGENT_CLI_SESSION_REFUSED";

fn readable(value: Option<&Js>) -> Option<&str> {
    value
        .and_then(Js::as_str)
        .map(js_trim)
        .filter(|s| !s.is_empty())
}

/// The fields `{...value}` copies: an object's own keys, an array's indexes.
fn spread(value: Option<&Js>, into: &mut Js) {
    match value {
        Some(Js::Obj(fields)) => {
            for (k, v) in fields {
                into.set(k, v.clone());
            }
        }
        Some(Js::Arr(items)) => {
            for (i, v) in items.iter().enumerate() {
                into.set(&i.to_string(), v.clone());
            }
        }
        _ => {}
    }
}

/// withAcpHandshakeFailureGuidance (dist/runtimes/acp-handshake-failure.js:111): a payload whose
/// message is an ACP handshake refusal with no cause the classifier knows gets
/// `AGENT_CLI_SESSION_REFUSED`, `retryable: false` and the runtime name in `details`; any other
/// payload comes back as it was. `agent_name` is the identity's `agentName`.
pub(crate) fn with_acp_handshake_failure_guidance(payload: &Js, agent_name: Option<&str>) -> Js {
    if !matches!(payload, Js::Obj(_)) {
        return payload.clone();
    }
    let nested = payload.get("error").filter(|e| is_obj_like(e));
    let Some(raw) = readable(nested.and_then(|n| n.get("message")))
        .or_else(|| readable(payload.get("message")))
    else {
        return payload.clone();
    };
    if !is_acp_cli_session_refusal_text(raw) {
        return payload.clone();
    }
    let mut details = Js::obj();
    if let Some(existing @ Js::Obj(_)) = nested.and_then(|n| n.get("details")) {
        spread(Some(existing), &mut details);
    }
    details.set("kind", Js::from("agent_cli"));
    details.set("action", Js::from("update_cli"));
    if let Some(agent) = agent_name.map(js_trim).filter(|s| !s.is_empty()) {
        details.set("agent", Js::from(agent));
    }
    let mut error = Js::obj();
    spread(nested, &mut error);
    error.set("code", Js::from(ACP_CLI_SESSION_REFUSED_CODE));
    error.set("message", Js::from(raw));
    error.set("retryable", Js::Bool(false));
    error.set("details", details);
    let mut out = payload.clone();
    out.set("error", error);
    out
}
