//! failureCardStderrTail (dist/run-diagnostics.js:438) with summarizeStreamTailText (:410),
//! countLines (:376) and truncateUtf8 (:392): the last 20 lines of a run's stderr, redacted, at most
//! 4 KiB of UTF-8, marked when earlier output was dropped.
//!
//! truncateUtf8 drops UTF-16 code units, so a cut through a character outside the Basic
//! Multilingual Plane can leave half of it (a lone surrogate) in the daemon's string; a Rust string
//! cannot hold that, so here the whole character goes.

use super::{js_trim_end, split_crlf};
use crate::runs::prompt::redact_secrets;

/// STDERR_TAIL_MAX_LINES.
const MAX_LINES: usize = 20;
/// STDERR_TAIL_MAX_BYTES.
const MAX_BYTES: usize = 4 * 1024;
/// STDERR_TAIL_TRUNCATION_MARKER.
pub(crate) const STDERR_TAIL_TRUNCATION_MARKER: &str = "[earlier stderr omitted]";

/// failureCardStderrTail (dist/run-diagnostics.js:438): `None` where the daemon returns undefined.
pub(crate) fn failure_card_stderr_tail(text: &str) -> Option<String> {
    let line_count = split_crlf(text).filter(|l| !l.is_empty()).count();
    if line_count == 0 {
        return None;
    }
    let lines: Vec<&str> = split_crlf(js_trim_end(text)).collect();
    let start = lines.len().saturating_sub(MAX_LINES);
    let line_truncated = start > 0;
    let mut tail = redact_secrets(&lines[start..].join("\n"));
    let mut byte_truncated = false;
    while tail.len() > MAX_BYTES {
        tail.pop();
        byte_truncated = true;
    }
    if super::js_trim(&tail).is_empty() {
        return None;
    }
    Some(if line_truncated || byte_truncated {
        format!("{STDERR_TAIL_TRUNCATION_MARKER}\n{tail}")
    } else {
        tail
    })
}
