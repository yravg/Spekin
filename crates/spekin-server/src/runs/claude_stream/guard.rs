//! The role-marker guard (`role-marker-guard.ts`, #3247): it stops a message's text at the first
//! line the model wrote as `## user`, `## assistant`, `## assist` or `## system`, across delta
//! boundaries, and names the marker it found.

use std::sync::LazyLock;

use regex::Regex;

use super::json::utf16_len;
use crate::runs::js::Js;

/// `FABRICATED_ROLE_MARKER_RE`. JavaScript checks the character after the role word with a
/// lookahead; here the pattern takes that character and the match drops it again.
static FIRST_MARKER: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?:^|\n)[ \t]*##[ \t]+(?:user|assistant|assist|system)[^a-z]")
        .expect("marker pattern")
});
/// `NEWLINE_ANCHORED_ROLE_MARKER_RE`, used once the kept tail no longer starts the message.
static LINE_MARKER: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"\n[ \t]*##[ \t]+(?:user|assistant|assist|system)[^a-z]").expect("marker pattern")
});
/// `FIRST_CHUNK_PENDING_MARKER_TAIL_RE`: a role word that ends the text, not yet confirmed.
static FIRST_PENDING: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?:^|\n)[ \t]*##[ \t]+(?:user|assistant|assist|system)$").expect("marker pattern")
});
/// `NEWLINE_ANCHORED_PENDING_MARKER_TAIL_RE`.
static LINE_PENDING: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"\n[ \t]*##[ \t]+(?:user|assistant|assist|system)$").expect("marker pattern")
});

/// `TAIL_BUFFER_SIZE`: how much of the text already let through is kept, in UTF-16 units.
const TAIL_UNITS: usize = 64;

/// One message's guard (`createRoleMarkerGuard(messageId)`).
pub(crate) struct RoleGuard {
    message_id: String,
    tail: String,
    pending: String,
    first_chunk: bool,
    pub(crate) contaminated: bool,
    marker: Option<String>,
}

impl RoleGuard {
    /// A clean guard for one message id.
    pub(crate) fn new(message_id: &str) -> Self {
        RoleGuard {
            message_id: message_id.to_owned(),
            tail: String::new(),
            pending: String::new(),
            first_chunk: true,
            contaminated: false,
            marker: None,
        }
    }

    /// `feedText`: the part of `text` that is safe to show now. A complete role word at the very
    /// end is held back until the next delta says what follows it.
    pub(crate) fn feed_text(&mut self, text: &str) -> String {
        if self.contaminated || text.is_empty() {
            return String::new();
        }
        let buffer = format!("{}{}{text}", self.tail, self.pending);
        let (marker, pending) = if self.first_chunk {
            (&*FIRST_MARKER, &*FIRST_PENDING)
        } else {
            (&*LINE_MARKER, &*LINE_PENDING)
        };
        let emitted = self.tail.len();
        if let Some(found) = marker.find(&buffer) {
            self.contaminated = true;
            let text = found.as_str();
            let without_next = text
                .char_indices()
                .last()
                .map_or(text, |(at, _)| &text[..at]);
            self.marker = Some(without_next.trim_matches(['\n', ' ', '\t']).to_owned());
            self.pending.clear();
            if found.start() <= emitted {
                return String::new();
            }
            return buffer[emitted..found.start()].to_owned();
        }
        let hold_from = pending
            .find(&buffer)
            .map_or(buffer.len(), |found| found.start().max(emitted));
        let safe = buffer[emitted..hold_from].to_owned();
        self.pending = buffer[hold_from..].to_owned();
        let full = format!("{}{safe}", self.tail);
        let total = utf16_len(&full);
        if total > TAIL_UNITS {
            // Keep the last 64 UTF-16 units. A pair cut in half leaves JavaScript a lone surrogate,
            // which no marker can start with; it is dropped here.
            let mut skip = total - TAIL_UNITS;
            let mut start = 0;
            for (at, c) in full.char_indices() {
                if skip == 0 {
                    start = at;
                    break;
                }
                skip = skip.saturating_sub(c.len_utf16());
                start = at + c.len_utf8();
            }
            self.tail = full[start..].to_owned();
            self.first_chunk = false;
        } else {
            self.tail = full;
        }
        safe
    }

    /// `warningEvent()`: the `fabricated_role_marker` event once a marker was found.
    pub(crate) fn warning_event(&self) -> Option<Js> {
        if !self.contaminated {
            return None;
        }
        let marker = self.marker.as_deref().filter(|m| !m.is_empty())?;
        Some(
            Js::obj()
                .with("type", "fabricated_role_marker")
                .with("marker", marker)
                .with("messageId", self.message_id.as_str()),
        )
    }
}
