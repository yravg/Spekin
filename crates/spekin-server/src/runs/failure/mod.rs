//! OD-B18 (run card 2): the daemon's failure classification, retry policy and CLI-failure diagnosis,
//! ported from vendor/open-design/apps/daemon/src (Apache-2.0, copyright the OpenDesign authors; see NOTICE).
//! The compiled daemon is the oracle: tools/parity/failure-golden.mjs runs every function here on the
//! same made-up inputs and writes runs/golden/failure.json, which `failure_matches_the_daemon` replays.
//!
//! Inputs and outputs that mirror daemon objects are [`Js`] values, so key order and number text are
//! JavaScript's. A daemon value that would be undefined is an absent key here.
#![allow(dead_code, unused_imports)]

mod acp;
mod auth;
mod classify;
#[rustfmt::skip]
mod patterns;
mod re;
mod result;
mod resume;
mod retry;
mod tail;

pub(crate) use acp::{ACP_CLI_SESSION_REFUSED_CODE, with_acp_handshake_failure_guidance};
pub(crate) use auth::{
    CLAUDE_AUTH_GUIDANCE, CURSOR_AUTH_GUIDANCE, classify_agent_auth_failure,
    classify_agent_service_failure, reports_tool_principal_auth_failure,
};
pub(crate) use classify::{
    classify_run_failure, is_acp_cli_session_refusal_text, is_resumable_failure,
};
pub(crate) use result::{
    derive_rpc_close_reason, derive_run_error_code, diagnose_claude_cli_failure,
    failed_close_error_payload, retry_analytics_base, rewrite_known_agent_stream_error,
    run_result_from_status, runtime_close_diagnostic, sse_error_payload,
};
pub(crate) use resume::resolve_agent_resume_failure_policy;
pub(crate) use retry::{
    POST_TOOL_RESUME_CONTINUATION_PROMPT, compute_retry_backoff_ms, decide_post_tool_resume,
    decide_safe_run_retry,
};
pub(crate) use tail::{STDERR_TAIL_TRUNCATION_MARKER, failure_card_stderr_tail};

use crate::runs::js::{Js, number};
use crate::runs::prompt::is_js_space;

/// A property read through optional chaining: `value?.[key]`.
fn get<'a>(value: Option<&'a Js>, key: &str) -> Option<&'a Js> {
    value.and_then(|v| v.get(key))
}

fn str_of(value: Option<&Js>) -> Option<&str> {
    value.and_then(Js::as_str)
}

/// Null and absent both read as "nullish" (`??`).
fn nullish(value: Option<&Js>) -> Option<&Js> {
    value.filter(|v| !matches!(v, Js::Null))
}

fn truthy(value: Option<&Js>) -> bool {
    value.is_some_and(Js::truthy)
}

/// `value && typeof value === 'object'` (arrays included).
fn is_obj_like(value: &Js) -> bool {
    matches!(value, Js::Obj(_) | Js::Arr(_))
}

/// The value as an array of records, empty when it is not an array.
fn arr(value: Option<&Js>) -> &[Js] {
    value.and_then(Js::as_array).map_or(&[], Vec::as_slice)
}

/// readString: a string with something besides white space, trimmed.
fn read_string(value: Option<&Js>) -> Option<String> {
    str_of(value)
        .map(js_trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
}

/// readBool.
fn read_bool(value: Option<&Js>) -> Option<bool> {
    match value {
        Some(Js::Bool(b)) => Some(*b),
        _ => None,
    }
}

/// normalizeCode: a string trimmed and upper-cased, else "".
fn normalize_code(value: Option<&Js>) -> String {
    str_of(value).map_or(String::new(), |s| js_trim(s).to_uppercase())
}

/// `String.prototype.trim` (JavaScript's white space and line ends).
fn js_trim(s: &str) -> &str {
    s.trim_matches(is_js_space)
}

fn js_trim_end(s: &str) -> &str {
    s.trim_end_matches(is_js_space)
}

/// `String(value)`.
fn js_string(value: Option<&Js>) -> String {
    match value {
        None => "undefined".to_owned(),
        Some(Js::Null) => "null".to_owned(),
        Some(Js::Bool(b)) => b.to_string(),
        Some(Js::Num(n)) => number(*n),
        Some(Js::Str(s)) => s.clone(),
        Some(Js::Arr(items)) => items
            .iter()
            .map(|v| {
                if matches!(v, Js::Null) {
                    String::new()
                } else {
                    js_string(Some(v))
                }
            })
            .collect::<Vec<_>>()
            .join(","),
        Some(Js::Obj(_)) => "[object Object]".to_owned(),
    }
}

/// `Number(value)` for what JSON can hold.
fn js_to_number(value: Option<&Js>) -> f64 {
    match value {
        None | Some(Js::Obj(_)) => f64::NAN,
        Some(Js::Null) => 0.0,
        Some(Js::Bool(b)) => f64::from(u8::from(*b)),
        Some(Js::Num(n)) => *n,
        Some(Js::Str(s)) => string_to_number(s),
        Some(Js::Arr(items)) => match items.as_slice() {
            [] => 0.0,
            [one] if !matches!(one, Js::Arr(_) | Js::Obj(_)) => {
                string_to_number(&js_string(Some(one)))
            }
            _ => f64::NAN,
        },
    }
}

/// StringToNumber: decimal (with exponent), 0x / 0o / 0b integers, Infinity; "" is 0.
fn string_to_number(s: &str) -> f64 {
    let t = js_trim(s);
    if t.is_empty() {
        return 0.0;
    }
    for (prefix, radix) in [
        ("0x", 16),
        ("0X", 16),
        ("0o", 8),
        ("0O", 8),
        ("0b", 2),
        ("0B", 2),
    ] {
        if let Some(digits) = t.strip_prefix(prefix) {
            if digits.is_empty() || !digits.chars().all(|c| c.is_digit(radix)) {
                return f64::NAN;
            }
            return digits.chars().fold(0.0, |acc, c| {
                acc * f64::from(radix) + f64::from(c.to_digit(radix).unwrap_or(0))
            });
        }
    }
    match t {
        "Infinity" | "+Infinity" => return f64::INFINITY,
        "-Infinity" => return f64::NEG_INFINITY,
        _ => {}
    }
    let body = t.strip_prefix(['+', '-']).unwrap_or(t);
    let numeric = body
        .chars()
        .all(|c| c.is_ascii_digit() || matches!(c, '.' | 'e' | 'E' | '+' | '-'));
    if !numeric || !body.starts_with(|c: char| c.is_ascii_digit() || c == '.') {
        return f64::NAN;
    }
    t.parse().unwrap_or(f64::NAN)
}

/// `text.split(/\r?\n/)`.
fn split_crlf(text: &str) -> impl Iterator<Item = &str> {
    let count = text.split('\n').count();
    text.split('\n').enumerate().map(move |(i, piece)| {
        if i + 1 < count {
            piece.strip_suffix('\r').unwrap_or(piece)
        } else {
            piece
        }
    })
}

/// `s.slice(-n)` in UTF-16 code units; a character that would be cut in half is left out.
fn utf16_tail(s: &str, n: usize) -> &str {
    let mut units = 0;
    let mut start = s.len();
    for (i, c) in s.char_indices().rev() {
        units += c.len_utf16();
        if units > n {
            break;
        }
        start = i;
    }
    &s[start..]
}

#[cfg(test)]
mod tests {
    use serde::Deserialize;

    use super::*;

    const GOLDEN: &str = include_str!("../golden/failure.json");

    #[derive(Deserialize)]
    struct Golden {
        cases: Vec<Case>,
    }

    #[derive(Deserialize)]
    struct Case {
        #[serde(rename = "fn")]
        func: String,
        name: String,
        input: Js,
        #[serde(default)]
        random: Option<f64>,
        output: String,
    }

    fn text(v: Option<&Js>) -> &str {
        v.and_then(Js::as_str).unwrap_or("")
    }

    fn or_undefined(v: Option<Js>) -> String {
        v.map_or_else(|| "undefined".to_owned(), |v| v.stringify())
    }

    fn or_null(v: Option<Js>) -> String {
        v.map_or_else(|| "null".to_owned(), |v| v.stringify())
    }

    fn run(case: &Case) -> String {
        let input = &case.input;
        let random = case.random.unwrap_or(0.0);
        match case.func.as_str() {
            "classify" => or_undefined(classify_run_failure(input)),
            "resumable" => is_resumable_failure(input).to_string(),
            "safe_retry" => decide_safe_run_retry(input, random).stringify(),
            "post_tool" => or_null(decide_post_tool_resume(input, random)),
            "backoff" => {
                let n = compute_retry_backoff_ms(
                    input
                        .get("attempt")
                        .and_then(Js::as_f64)
                        .unwrap_or(f64::NAN),
                    input.get("category").and_then(Js::as_str),
                    random,
                );
                number(n)
            }
            "run_result" => Js::from(run_result_from_status(text(Some(input)))).stringify(),
            "error_code" => or_undefined(derive_run_error_code(input).map(Js::from)),
            "rpc_close" => Js::from(derive_rpc_close_reason(
                input.get("pending").and_then(Js::as_str),
                input.get("cancelRequested") == Some(&Js::Bool(true)),
                text(input.get("status")),
                input.get("code").and_then(Js::as_f64),
                input.get("signal").and_then(Js::as_str),
            ))
            .stringify(),
            "analytics" => retry_analytics_base(input).stringify(),
            "sse" => sse_error_payload(
                text(input.get("code")),
                text(input.get("message")),
                input.get("init").unwrap_or(&Js::obj()),
            )
            .stringify(),
            "rewrite" => Js::from(rewrite_known_agent_stream_error(
                text(input.get("agentId")),
                text(input.get("message")),
                text(input.get("failureText")),
            ))
            .stringify(),
            "diagnose" => or_null(diagnose_claude_cli_failure(input)),
            "service" => or_null(classify_agent_service_failure(text(Some(input))).map(Js::from)),
            "tool_principal" => reports_tool_principal_auth_failure(text(Some(input))).to_string(),
            "agent_auth" => or_null(classify_agent_auth_failure(
                text(input.get("agentId")),
                text(input.get("text")),
            )),
            "handshake" => with_acp_handshake_failure_guidance(
                input.get("payload").unwrap_or(&Js::Null),
                input.get("agentName").and_then(Js::as_str),
            )
            .stringify(),
            "refusal" => is_acp_cli_session_refusal_text(text(Some(input))).to_string(),
            "stderr_tail" => {
                or_undefined(failure_card_stderr_tail(text(Some(input))).map(Js::from))
            }
            "resume_policy" => resolve_agent_resume_failure_policy(input).stringify(),
            "failed_close" => or_undefined(failed_close_error_payload(input)),
            other => panic!("unknown golden function {other}"),
        }
    }

    #[test]
    fn failure_matches_the_daemon() {
        let golden: Golden = serde_json::from_str(GOLDEN).expect("golden");
        assert!(
            golden.cases.len() >= 150,
            "the golden lost cases: {}",
            golden.cases.len()
        );
        let mut differ = Vec::new();
        for case in &golden.cases {
            let got = run(case);
            if got != case.output {
                differ.push(format!(
                    "{} / {}\n  rust:   {got}\n  daemon: {}",
                    case.func, case.name, case.output
                ));
            }
        }
        assert!(
            differ.is_empty(),
            "{} of {} cases differ:\n{}",
            differ.len(),
            golden.cases.len(),
            differ.join("\n")
        );
    }

    #[test]
    fn every_daemon_pattern_compiles() {
        let _ = classify_run_failure(
            &Js::obj()
                .with("result", "failed")
                .with("status", Js::obj().with("error", "x")),
        );
        for agent in [
            "claude",
            "cursor-agent",
            "deepseek",
            "deepseek-harness",
            "antigravity",
            "reasonix",
        ] {
            let _ = classify_agent_auth_failure(agent, "x");
        }
    }

    #[test]
    fn helpers_read_as_javascript_does() {
        assert_eq!(split_crlf("a\r\nb\r").collect::<Vec<_>>(), vec!["a", "b\r"]);
        assert_eq!(utf16_tail("ab\u{1F600}cd", 3), "cd");
        assert_eq!(utf16_tail("abc", 5), "abc");
        assert!(js_to_number(Some(&Js::from(" 0 "))).abs() < f64::EPSILON);
        assert!(js_to_number(Some(&Js::from("inf"))).is_nan());
        assert!(js_to_number(None).is_nan());
        assert_eq!(js_string(None), "undefined");
    }

    #[test]
    fn the_runtime_close_diagnostic_is_what_the_classifier_reads() {
        let d = runtime_close_diagnostic("exit_nonzero", "failed", Some(1.0), None);
        assert_eq!(
            d.stringify(),
            r#"{"type":"runtime_close","rpc_close_reason":"exit_nonzero","status":"failed","exit_code":1}"#
        );
    }
}
