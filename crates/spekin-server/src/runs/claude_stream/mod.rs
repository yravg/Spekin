//! Claude Code's stream-json parser (card OD-B9), ported from OpenDesign's daemon
//! (`apps/daemon/src/runtimes/claude-stream.ts`, `createClaudeStreamHandler`). It turns the CLI's
//! `--output-format stream-json --verbose` stdout into the small events a run streams and stores:
//! `status`, `text_delta`, `thinking_delta`, `tool_use` (and its early forms), `tool_result`,
//! `turn_end`, `usage`, `error` and `raw`. Every event is the object the daemon hands to
//! `onEvent`, keys in the same order, so `Js::stringify` writes what `JSON.stringify` writes.
//!
//! Not ported, as the daemon uses them only for OD Next runs: the child evidence collector and the
//! `suppressForwardedSubagentEvents` option.
//!
//! `tools/parity/claude-stream-golden.mjs` records the daemon's own events for the golden test.

mod budget;
pub(crate) mod child;
mod guard;
mod json;
mod scanner;
#[cfg(test)]
mod tests;

use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

use regex::Regex;

use budget::{Parsed, bounded_raw_agent_event};
pub(crate) use budget::{bound_persisted_agent_event, serialize_run_events_for_storage};
use guard::RoleGuard;
use json::{is_js_space, js_string, js_trim, utf16_len};
use scanner::{PathScanner, scanner_for};

use crate::runs::js::Js;

/// The handler's options (`ClaudeStreamHandlerOptions`); the daemon passes `true` for claude.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct Options {
    pub suppress_html_artifacts_after_file_write: bool,
    /// OD-B17: `observeClaudeNativeChildBehavior` (a claude run with a strategy task): the sub-agent
    /// evidence collector reads every frame, and a sub-agent's own frames are evidence only
    /// (`suppressForwardedSubagentEvents`).
    pub observe_children: bool,
}

/// JavaScript's `\s`, as a regex class.
const JS_SPACE: &str = r"[\t\n\x0B\x0C\r \x{A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}]";

/// `TASK_CREATED_RESULT_RE`: `Task #7 created successfully`.
static TASK_CREATED: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(&format!(
        r"(?-u:\b)Task{JS_SPACE}+#([A-Za-z0-9_-]+){JS_SPACE}+created successfully"
    ))
    .expect("task pattern")
});
/// `TASK_LIST_ROW_RE`: `#7 [in_progress] Draft copy` (`.` stops at JavaScript's line ends).
static TASK_LIST_ROW: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(&format!(
        r"^#([A-Za-z0-9_-]+){JS_SPACE}+\[([^\]]*)\]{JS_SPACE}*([^\n\r\x{{2028}}\x{{2029}}]*)$"
    ))
    .expect("task row pattern")
});
/// `isHtmlArtifact`'s `type="text/html"` check.
static HTML_ARTIFACT_TYPE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(&format!(
        r#"(?i)(?-u:\b)type{JS_SPACE}*={JS_SPACE}*["']text/html["']"#
    ))
    .expect("artifact type pattern")
});
/// `isFileWriteToolUse`'s extension check (`/iu`: Unicode case folding).
static WRITE_PATH_EXT: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\.(html|htm|css|js|jsx|ts|tsx|md)$").expect("extension pattern")
});
/// `isHtmlWriteToolInput`'s path check.
static HTML_PATH: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\.(?:html?|xhtml)$").expect("html path pattern"));
/// `isHtmlWriteToolInput`'s content check.
static HTML_CONTENT: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(&format!(
        r"(?i)<!doctype{JS_SPACE}+html(?-u:\b)|<html(?-u:\b)"
    ))
    .expect("html content pattern")
});

/// One content block's scratch (`BlockState`).
struct Block {
    kind: Option<Js>,
    name: Option<Js>,
    id: Option<Js>,
    input: String,
    input_value: Option<Js>,
    scanner: Option<PathScanner>,
    started_at: Option<f64>,
    target_path: Option<String>,
}

impl Block {
    /// `state.type === 'tool_use'`.
    fn is_tool_use(&self) -> bool {
        self.kind.as_ref().and_then(Js::as_str) == Some("tool_use")
    }

    /// `state.id` when it is a string.
    fn id_str(&self) -> Option<&str> {
        self.id.as_ref().and_then(Js::as_str)
    }
}

/// One row of the runtime's task plan (`RuntimeTask`).
#[derive(Clone)]
struct Task {
    id: String,
    content: String,
    status: &'static str,
    active_form: Option<String>,
}

/// The parser's state for one run (`createClaudeStreamHandler`).
pub(crate) struct ClaudeStream {
    options: Options,
    children: Option<child::Collector>,
    buffer: String,
    now: f64,
    out: Vec<Js>,
    blocks: Vec<(String, Block)>,
    emitted_tool_use_ids: HashSet<String>,
    current_message_id: Option<String>,
    text_streamed: HashSet<String>,
    thinking_streamed: HashSet<String>,
    current_message_streamed_text: bool,
    current_message_streamed_thinking: bool,
    role_guards: HashMap<String, RoleGuard>,
    runtime_tasks: Vec<(String, Task)>,
    runtime_task_slot_by_id: HashMap<String, String>,
    pending_task_create_slots: HashMap<String, String>,
    pending_task_list_ids: HashSet<String>,
    canonical_task_ids: HashSet<String>,
    next_runtime_task_id: i64,
    suppress_next_artifact_text: bool,
    suppress_duplicate_artifact_text: bool,
    artifact_open_candidate: String,
    pending_artifact_text: String,
    duplicate_artifact_candidate: String,
    recent_write_contents: Vec<String>,
    wrote_html_file_this_turn: bool,
    turn_end_emitted: HashSet<String>,
}

/// `obj[key]` when it is a string.
fn str_of<'a>(value: &'a Js, key: &str) -> Option<&'a str> {
    value.get(key).and_then(Js::as_str)
}

/// `value ?? null`.
fn or_null(value: Option<&Js>) -> Js {
    value.cloned().unwrap_or(Js::Null)
}

/// `value != null` (neither null nor undefined).
fn is_present(value: Option<&Js>) -> bool {
    !matches!(value, None | Some(Js::Null))
}

/// `{ ...object, [key]: value }` where an `undefined` value leaves the key out of the JSON.
fn with_opt(object: Js, key: &str, value: Option<Js>) -> Js {
    match value {
        Some(value) => object.with(key, value),
        None => object,
    }
}

/// `typeof x === 'string' && x` as a condition: a non-empty string.
fn non_empty(value: Option<&str>) -> Option<&str> {
    value.filter(|s| !s.is_empty())
}

/// `perRequestUsageFrom`: the finite token figures of an assistant message's `usage`.
fn per_request_usage(usage: Option<&Js>) -> Option<Js> {
    let usage = usage.filter(|u| u.is_record())?;
    let mut out = Js::obj();
    let mut seen = false;
    for key in [
        "input_tokens",
        "output_tokens",
        "cache_creation_input_tokens",
        "cache_read_input_tokens",
    ] {
        if let Some(Js::Num(n)) = usage.get(key)
            && n.is_finite()
        {
            out.set(key, Js::Num(*n));
            seen = true;
        }
    }
    seen.then_some(out)
}

/// `stringifyToolResult`: a tool result's content as text; `None` where `JSON.stringify` gives
/// `undefined` (no content at all).
fn stringify_tool_result(content: Option<&Js>) -> Option<String> {
    match content? {
        Js::Str(s) => Some(s.clone()),
        Js::Arr(items) => Some(
            items
                .iter()
                .map(|c| {
                    if c.is_record() && str_of(c, "type") == Some("text") {
                        js_string(c.get("text"))
                    } else {
                        c.stringify()
                    }
                })
                .collect::<Vec<_>>()
                .join("\n"),
        ),
        other => Some(other.stringify()),
    }
}

/// `normalizeTaskStatus`.
fn normalize_task_status(value: Option<&str>) -> &'static str {
    match value {
        Some("completed" | "complete" | "done") => "completed",
        Some("in_progress" | "doing" | "active") => "in_progress",
        Some("stopped" | "failed" | "canceled" | "cancelled") => "stopped",
        _ => "pending",
    }
}

/// JavaScript's `Number(string)`.
fn js_number(text: &str) -> f64 {
    let t = js_trim(text);
    if t.is_empty() {
        return 0.0;
    }
    let radix = |digits: &str, base: u32| -> f64 {
        if digits.is_empty() || !digits.chars().all(|c| c.is_digit(base)) {
            return f64::NAN;
        }
        digits.chars().fold(0.0, |acc, c| {
            acc * f64::from(base) + f64::from(c.to_digit(base).unwrap_or(0))
        })
    };
    let lower = t.get(..2).map(str::to_ascii_lowercase);
    match lower.as_deref() {
        Some("0x") => return radix(&t[2..], 16),
        Some("0o") => return radix(&t[2..], 8),
        Some("0b") => return radix(&t[2..], 2),
        _ => {}
    }
    match t {
        "Infinity" | "+Infinity" => return f64::INFINITY,
        "-Infinity" => return f64::NEG_INFINITY,
        _ => {}
    }
    let body = t.strip_prefix(['+', '-']).unwrap_or(t);
    let (mantissa, exponent) = match body.find(['e', 'E']) {
        Some(at) => (&body[..at], Some(&body[at + 1..])),
        None => (body, None),
    };
    let (whole, fraction) = mantissa.split_once('.').unwrap_or((mantissa, ""));
    let digits = |s: &str| s.bytes().all(|b| b.is_ascii_digit());
    let mantissa_ok =
        digits(whole) && digits(fraction) && !(whole.is_empty() && fraction.is_empty());
    let exponent_ok = exponent.is_none_or(|e| {
        let e = e.strip_prefix(['+', '-']).unwrap_or(e);
        !e.is_empty() && digits(e)
    });
    if !mantissa_ok || !exponent_ok {
        return f64::NAN;
    }
    t.parse::<f64>().unwrap_or(f64::NAN)
}

/// `Number.isSafeInteger`.
fn is_safe_integer(n: f64) -> bool {
    n.is_finite() && n.trunc() == n && n.abs() <= 9_007_199_254_740_991.0
}

/// `/^(?:API Error:\s*)?Prompt is too long\.?$/i` on the trimmed message (ASCII case only).
fn is_prompt_too_long(message: &str) -> bool {
    /// The text after `prefix`, matched without regard to ASCII case.
    fn strip_ci<'a>(text: &'a str, prefix: &str) -> Option<&'a str> {
        let head = text.get(..prefix.len())?;
        head.eq_ignore_ascii_case(prefix)
            .then(|| &text[prefix.len()..])
    }
    let message = js_trim(message);
    let rest =
        strip_ci(message, "api error:").map_or(message, |r| r.trim_start_matches(is_js_space));
    matches!(strip_ci(rest, "prompt is too long"), Some("" | "."))
}

/// `normalizeArtifactEchoContent`: no BOM, `\n` line ends, no leading or trailing whitespace or
/// literal `\r`/`\n` escapes.
fn normalize_artifact_echo(value: &str) -> String {
    let value = value.strip_prefix('\u{feff}').unwrap_or(value);
    let value = value.replace("\r\n", "\n").replace('\r', "\n");
    let mut s = value.as_str();
    loop {
        if let Some(rest) = s.strip_prefix("\\r").or_else(|| s.strip_prefix("\\n")) {
            s = rest;
        } else if let Some(c) = s.chars().next().filter(|c| is_js_space(*c)) {
            s = &s[c.len_utf8()..];
        } else {
            break;
        }
    }
    loop {
        if let Some(rest) = s.strip_suffix("\\r").or_else(|| s.strip_suffix("\\n")) {
            s = rest;
        } else if let Some(c) = s.chars().next_back().filter(|c| is_js_space(*c)) {
            s = &s[..s.len() - c.len_utf8()];
        } else {
            break;
        }
    }
    s.to_owned()
}

/// `artifactOpenCandidateLength`: how much of the text's end could be the start of `<artifact`.
fn artifact_open_candidate_length(text: &str, open_tag: &str) -> usize {
    let max = (open_tag.len() - 1).min(utf16_len(text));
    for len in (1..=max).rev() {
        if len <= text.len()
            && text.is_char_boundary(text.len() - len)
            && open_tag.starts_with(&text[text.len() - len..])
        {
            return len;
        }
    }
    0
}

/// `isFileWriteToolUse`: a Write, Edit, `write_file` or `replace` call that writes a page,
/// a stylesheet, script or Markdown, or carries text.
fn is_file_write_tool_use(name: Option<&Js>, input: &Js) -> bool {
    let Some(name) = name.and_then(Js::as_str) else {
        return false;
    };
    if !input.is_record() {
        return false;
    }
    let path = str_of(input, "file_path")
        .or_else(|| str_of(input, "path"))
        .unwrap_or("");
    if !matches!(name, "Write" | "Edit" | "write_file" | "replace") {
        return false;
    }
    if WRITE_PATH_EXT.is_match(path) {
        return true;
    }
    str_of(input, "content").is_some() || str_of(input, "new_string").is_some()
}

/// `fileWriteContent`: the text a write puts down.
fn file_write_content(input: &Js) -> Option<&str> {
    if !input.is_record() {
        return None;
    }
    str_of(input, "content").or_else(|| str_of(input, "new_string"))
}

/// `isHtmlWriteToolInput`: the write is a web page, by its path or its text.
fn is_html_write_tool_input(input: &Js) -> bool {
    if !input.is_record() {
        return false;
    }
    let raw_path = match input.get("file_path") {
        None | Some(Js::Null) => input.get("filePath"),
        found => found,
    };
    if raw_path
        .and_then(Js::as_str)
        .is_some_and(|p| HTML_PATH.is_match(p))
    {
        return true;
    }
    file_write_content(input).is_some_and(|c| HTML_CONTENT.is_match(c))
}

/// `assistantText`: an assistant message's text blocks, joined and trimmed.
fn assistant_text(content: &[Js]) -> String {
    let parts: Vec<&str> = content
        .iter()
        .filter(|b| b.is_record() && str_of(b, "type") == Some("text"))
        .filter_map(|b| str_of(b, "text"))
        .collect();
    js_trim(&parts.join("\n")).to_owned()
}

/// `errorResultMessage`: why an `is_error` result failed.
fn error_result_message(obj: &Js) -> String {
    if let Some(Js::Arr(errors)) = obj.get("errors") {
        let parts: Vec<&str> = errors
            .iter()
            .filter_map(Js::as_str)
            .filter(|s| !s.is_empty())
            .collect();
        if !parts.is_empty() {
            return parts.join("\n");
        }
    }
    if let Some(result) = str_of(obj, "result").filter(|r| !js_trim(r).is_empty()) {
        return result.to_owned();
    }
    if let Some(subtype) = non_empty(str_of(obj, "subtype")) {
        return format!("Claude run failed: {subtype}");
    }
    "Claude run failed".to_owned()
}

/// A `result` frame's stop reason: `stop_reason`, else `terminal_reason`.
fn result_stop_reason(obj: &Js) -> Option<&str> {
    non_empty(str_of(obj, "stop_reason")).or_else(|| non_empty(str_of(obj, "terminal_reason")))
}

/// `tool-timing.ts` `stampToolTiming(event, clock)`: a `tool_use` or `tool_in_flight` event
/// without a numeric `startedAt` gets `now`; a `tool_result` without `completedAt` gets it.
pub(crate) fn stamp_tool_timing(event: &mut Js, now: f64) {
    let key = match str_of(event, "type") {
        Some("tool_use" | "tool_in_flight") => "startedAt",
        Some("tool_result") => "completedAt",
        _ => return,
    };
    if !matches!(event.get(key), Some(Js::Num(_))) {
        event.set(key, Js::Num(now));
    }
}

impl ClaudeStream {
    /// A fresh parser for one run.
    pub fn new(options: Options) -> Self {
        ClaudeStream {
            options,
            children: options.observe_children.then(child::Collector::new),
            buffer: String::new(),
            now: 0.0,
            out: Vec::new(),
            blocks: Vec::new(),
            emitted_tool_use_ids: HashSet::new(),
            current_message_id: None,
            text_streamed: HashSet::new(),
            thinking_streamed: HashSet::new(),
            current_message_streamed_text: false,
            current_message_streamed_thinking: false,
            role_guards: HashMap::new(),
            runtime_tasks: Vec::new(),
            runtime_task_slot_by_id: HashMap::new(),
            pending_task_create_slots: HashMap::new(),
            pending_task_list_ids: HashSet::new(),
            canonical_task_ids: HashSet::new(),
            next_runtime_task_id: 1,
            suppress_next_artifact_text: false,
            suppress_duplicate_artifact_text: false,
            artifact_open_candidate: String::new(),
            pending_artifact_text: String::new(),
            duplicate_artifact_candidate: String::new(),
            recent_write_contents: Vec::new(),
            wrote_html_file_this_turn: false,
            turn_end_emitted: HashSet::new(),
        }
    }

    /// `feed(chunk)`: one stdout chunk, decoded as Node decodes a Buffer (invalid UTF-8 becomes
    /// U+FFFD, per chunk). Every complete line is parsed; a line that is not JSON becomes a bounded
    /// `raw` event. `now` is `Date.now()` for the timestamps stamped while reading this chunk.
    pub fn feed(&mut self, chunk: &[u8], now: f64) -> Vec<Js> {
        self.now = now;
        self.buffer.push_str(&String::from_utf8_lossy(chunk));
        let buffer = std::mem::take(&mut self.buffer);
        let mut start = 0;
        while let Some(nl) = buffer[start..].find('\n') {
            let line = js_trim(&buffer[start..start + nl]);
            start += nl + 1;
            if line.is_empty() {
                continue;
            }
            match json::parse(line) {
                Some(obj) => self.handle_object(&obj),
                None => {
                    let event = bounded_raw_agent_event(line, Parsed::Value(Js::Null));
                    self.out.push(event);
                }
            }
        }
        self.buffer = buffer[start..].to_owned();
        std::mem::take(&mut self.out)
    }

    /// `flush()`: the last line without a newline, then any artifact text still held back.
    pub fn flush(&mut self, now: f64) -> Vec<Js> {
        self.now = now;
        let rest = js_trim(&std::mem::take(&mut self.buffer)).to_owned();
        if !rest.is_empty() {
            match json::parse(&rest) {
                Some(obj) => self.handle_object(&obj),
                None => {
                    let event = bounded_raw_agent_event(&rest, Parsed::Undefined);
                    self.out.push(event);
                }
            }
        }
        self.flush_pending_artifact_text();
        std::mem::take(&mut self.out)
    }

    /// `finishOpenChildEvidence(reason)` then `childEvidenceCoverage()` at `now`: the facts of the
    /// sub-agents still open and the coverage; nothing when the run does not observe sub-agents.
    pub fn finish_children(
        &mut self,
        reason: child::Termination,
        now: f64,
    ) -> (Vec<Js>, Option<Js>) {
        match self.children.as_mut() {
            Some(children) => {
                let facts = children.finish(reason, now);
                (facts, Some(children.coverage()))
            }
            None => (Vec::new(), None),
        }
    }

    /// `onEvent(event)`: the event goes to the caller with this chunk's others.
    fn emit(&mut self, event: Js) {
        self.out.push(event);
    }

    /// `emitTurnEndOnce`: one `turn_end` per main-turn message, whichever frame carried it.
    fn emit_turn_end_once(
        &mut self,
        message_id: Option<String>,
        stop_reason: &str,
        parent: Option<&Js>,
    ) {
        if is_present(parent) {
            return;
        }
        if let Some(id) = message_id
            && !self.turn_end_emitted.insert(id)
        {
            return;
        }
        self.emit(
            Js::obj()
                .with("type", "turn_end")
                .with("stopReason", stop_reason),
        );
        if stop_reason != "tool_use" {
            self.reset_artifact_echo_dedup();
        }
    }

    /// `resetArtifactEchoDedupForNextTurn`.
    fn reset_artifact_echo_dedup(&mut self) {
        self.recent_write_contents.clear();
        self.wrote_html_file_this_turn = false;
    }

    /// `nextGeneratedRuntimeTaskId`: the next number no task answers to yet.
    fn next_generated_task_id(&mut self) -> String {
        while self
            .runtime_task_slot_by_id
            .contains_key(&self.next_runtime_task_id.to_string())
        {
            self.next_runtime_task_id += 1;
        }
        let id = self.next_runtime_task_id.to_string();
        self.next_runtime_task_id += 1;
        id
    }

    /// `noteRuntimeTaskId`: numbering continues after a numeric id the runtime used.
    fn note_task_id(&mut self, id: &str) {
        let n = js_number(id);
        #[allow(clippy::cast_precision_loss, clippy::cast_possible_truncation)]
        if is_safe_integer(n) && n >= self.next_runtime_task_id as f64 {
            self.next_runtime_task_id = n as i64 + 1;
        }
    }

    /// Where the plan keeps a slot (`runtimeTasks.get(slot)`).
    fn task_index(&self, slot: &str) -> Option<usize> {
        self.runtime_tasks.iter().position(|(s, _)| s == slot)
    }

    /// `runtimeTasks.set(slot, task)`: an existing slot keeps its place.
    fn set_task(&mut self, slot: &str, task: Task) {
        match self.task_index(slot) {
            Some(at) => self.runtime_tasks[at].1 = task,
            None => self.runtime_tasks.push((slot.to_owned(), task)),
        }
    }

    /// `bindRuntimeTaskId`: point the id the runtime reported at the slot, retiring the old one.
    fn bind_task_id(&mut self, slot: &str, id: &str) {
        let Some(at) = self.task_index(slot) else {
            return;
        };
        self.note_task_id(id);
        let old = self.runtime_tasks[at].1.id.clone();
        if old != id {
            if self
                .runtime_task_slot_by_id
                .get(&old)
                .is_some_and(|s| s == slot)
            {
                self.runtime_task_slot_by_id.remove(&old);
            }
            id.clone_into(&mut self.runtime_tasks[at].1.id);
        }
        self.runtime_task_slot_by_id
            .insert(id.to_owned(), slot.to_owned());
    }

    /// `emitTaskSnapshot`: the plan as one `TodoWrite` tool call.
    fn emit_task_snapshot(&mut self, event_id: String) {
        let todos = self
            .runtime_tasks
            .iter()
            .map(|(_, task)| {
                let row = Js::obj()
                    .with("content", task.content.as_str())
                    .with("status", task.status);
                match task.active_form.as_deref().filter(|a| !a.is_empty()) {
                    Some(active) => row.with("activeForm", active),
                    None => row,
                }
            })
            .collect();
        let input = Js::obj().with("todos", Js::Arr(todos));
        self.emit(
            Js::obj()
                .with("type", "tool_use")
                .with("id", event_id)
                .with("name", "TodoWrite")
                .with("input", input),
        );
    }

    /// `emitCanonicalTaskSnapshot`: TaskCreate and TaskUpdate become the plan snapshot; true when
    /// the call was shown that way instead of as itself.
    fn emit_canonical_task_snapshot(
        &mut self,
        tool_use_id: Option<&Js>,
        name: Option<&Js>,
        input: &Js,
    ) -> bool {
        let (Some(Js::Str(tool_use_id)), Some(Js::Str(name))) = (tool_use_id, name) else {
            return false;
        };
        if name == "TaskList" {
            self.pending_task_list_ids.insert(tool_use_id.clone());
            return false;
        }
        if !input.is_record() {
            return false;
        }
        if self.canonical_task_ids.contains(tool_use_id) {
            return true;
        }
        let subject_or = |fallback: Option<&str>| -> Option<String> {
            str_of(input, "subject")
                .or_else(|| str_of(input, "description"))
                .or(fallback)
                .map(str::to_owned)
        };
        let status = normalize_task_status(str_of(input, "status"));
        if name == "TaskCreate" {
            let content = subject_or(None).unwrap_or_default();
            if content.is_empty() {
                return false;
            }
            let id = match non_empty(str_of(input, "taskId")) {
                Some(id) => {
                    self.note_task_id(id);
                    id.to_owned()
                }
                None => self.next_generated_task_id(),
            };
            let slot = format!("create:{tool_use_id}");
            let active_form = str_of(input, "activeForm")
                .filter(|a| !a.is_empty())
                .map(str::to_owned);
            self.set_task(
                &slot,
                Task {
                    id: id.clone(),
                    content,
                    status,
                    active_form,
                },
            );
            self.runtime_task_slot_by_id.insert(id, slot.clone());
            self.pending_task_create_slots
                .insert(tool_use_id.clone(), slot);
        } else if name == "TaskUpdate" {
            let Some(task_id) = str_of(input, "taskId") else {
                return false;
            };
            let Some(slot) = self.runtime_task_slot_by_id.get(task_id).cloned() else {
                return false;
            };
            let Some(at) = self.task_index(&slot) else {
                return false;
            };
            let existing = self.runtime_tasks[at].1.clone();
            let content = subject_or(Some(&existing.content)).unwrap_or_default();
            let active_form = match str_of(input, "activeForm").filter(|a| !a.is_empty()) {
                Some(active) => Some(active.to_owned()),
                None => existing.active_form.clone(),
            };
            self.runtime_tasks[at].1 = Task {
                id: existing.id,
                content,
                status,
                active_form,
            };
        } else {
            return false;
        }
        self.canonical_task_ids.insert(tool_use_id.clone());
        if self.runtime_tasks.is_empty() {
            return false;
        }
        self.emit_task_snapshot(format!("{tool_use_id}:todo-task"));
        true
    }

    /// `mergeTaskListResult`: the rows of a TaskList answer merged into the plan; true on change.
    fn merge_task_list_result(&mut self, content: &str) -> bool {
        let mut changed = false;
        for line in content.split('\n') {
            let Some(row) = TASK_LIST_ROW.captures(js_trim(line)) else {
                continue;
            };
            let (Some(id), Some(status), Some(subject)) = (row.get(1), row.get(2), row.get(3))
            else {
                continue;
            };
            let id = id.as_str();
            let slot = self
                .runtime_task_slot_by_id
                .get(id)
                .cloned()
                .unwrap_or_else(|| format!("task:{id}"));
            let existing = self
                .task_index(&slot)
                .map(|at| self.runtime_tasks[at].1.clone());
            let subject = js_trim(subject.as_str());
            let content = if subject.is_empty() {
                existing
                    .as_ref()
                    .map(|e| e.content.clone())
                    .unwrap_or_default()
            } else {
                subject.to_owned()
            };
            let status = normalize_task_status(Some(js_trim(status.as_str())));
            if content.is_empty() {
                continue;
            }
            if existing
                .as_ref()
                .is_some_and(|e| e.content == content && e.status == status)
            {
                continue;
            }
            let active_form = existing
                .and_then(|e| e.active_form)
                .filter(|a| !a.is_empty());
            self.set_task(
                &slot,
                Task {
                    id: id.to_owned(),
                    content,
                    status,
                    active_form,
                },
            );
            self.runtime_task_slot_by_id.insert(id.to_owned(), slot);
            self.note_task_id(id);
            changed = true;
        }
        changed
    }

    /// `absorbTaskToolResult`: a TaskCreate answer binds the real id; a TaskList answer refills
    /// the plan.
    fn absorb_task_tool_result(
        &mut self,
        tool_use_id: Option<&Js>,
        content: Option<&str>,
        is_error: bool,
    ) {
        let Some(Js::Str(tool_use_id)) = tool_use_id else {
            return;
        };
        if let Some(slot) = self.pending_task_create_slots.remove(tool_use_id) {
            if is_error {
                return;
            }
            let created = TASK_CREATED
                .captures(content.unwrap_or("undefined"))
                .and_then(|c| c.get(1));
            if let Some(created) = created {
                self.bind_task_id(&slot, created.as_str());
            }
            return;
        }
        if !self.pending_task_list_ids.remove(tool_use_id) || is_error {
            return;
        }
        // Without content the daemon throws here; nothing is merged.
        let Some(content) = content else { return };
        if self.merge_task_list_result(content) {
            self.emit_task_snapshot(format!("{tool_use_id}:todo-task"));
        }
    }

    /// `emitToolUse`: one `tool_use` event, noting what a file write wrote so its echo can be
    /// swallowed.
    fn emit_tool_use(&mut self, id: Option<Js>, name: Option<Js>, input: Js) {
        if self.emit_canonical_task_snapshot(id.as_ref(), name.as_ref(), &input) {
            return;
        }
        if is_file_write_tool_use(name.as_ref(), &input) {
            self.suppress_next_artifact_text = true;
            if let Some(content) = file_write_content(&input).filter(|c| !c.is_empty()) {
                self.wrote_html_file_this_turn =
                    self.wrote_html_file_this_turn || is_html_write_tool_input(&input);
                self.recent_write_contents
                    .push(normalize_artifact_echo(content));
                if self.recent_write_contents.len() > 5 {
                    self.recent_write_contents.remove(0);
                }
            }
        }
        let event = with_opt(Js::obj().with("type", "tool_use"), "id", id);
        let event = with_opt(event, "name", name).with("input", input);
        self.emit(event);
    }

    /// `blockKey`: `<message id or anon>:<index>`.
    fn block_key(&self, index: Option<&Js>) -> String {
        format!(
            "{}:{}",
            self.current_message_id.as_deref().unwrap_or("anon"),
            js_string(index)
        )
    }

    /// Where the open blocks keep a key (`blocks.get(key)`).
    fn block_at(&self, key: &str) -> Option<usize> {
        self.blocks.iter().position(|(k, _)| k == key)
    }

    /// `wrapperToolUseInput`: the streamed input when it parses, else the wrapper's own.
    fn wrapper_tool_use_input(&self, block: &Js) -> Js {
        if let Some(id) = str_of(block, "id") {
            let open = self
                .blocks
                .iter()
                .map(|(_, b)| b)
                .find(|b| b.is_tool_use() && b.id_str() == Some(id));
            if let Some(open) = open.filter(|b| !js_trim(&b.input).is_empty())
                && let Some(parsed) = json::parse(&open.input)
            {
                return parsed;
            }
        }
        or_null(block.get("input"))
    }

    /// `emitSafeText`: text through the artifact-echo filter and the message's role-marker guard;
    /// thinking goes through as it is.
    fn emit_safe_text(&mut self, message_id: Option<&str>, text: &str, event_type: &str) {
        let mut text = text.to_owned();
        if event_type == "text_delta" {
            text = self.strip_duplicate_artifact_text(&text);
            if text.is_empty() {
                return;
            }
        }
        let message_id = message_id.filter(|id| !id.is_empty());
        let Some(message_id) = message_id.filter(|_| event_type == "text_delta") else {
            self.emit(Js::obj().with("type", event_type).with("delta", text));
            return;
        };
        let guard = self
            .role_guards
            .entry(message_id.to_owned())
            .or_insert_with(|| RoleGuard::new(message_id));
        if guard.contaminated {
            return;
        }
        let safe = guard.feed_text(&text);
        let warning = if guard.contaminated {
            guard.warning_event()
        } else {
            None
        };
        if !safe.is_empty() {
            self.emit(Js::obj().with("type", event_type).with("delta", safe));
        }
        if let Some(warning) = warning {
            self.emit(warning);
        }
    }

    /// `stripDuplicateArtifactText`: after a file write, an `<artifact>` that only repeats what was
    /// written is dropped; a possible `<artifact` start at the end is held until it is decided.
    fn strip_duplicate_artifact_text(&mut self, text: &str) -> String {
        if !self.suppress_next_artifact_text
            && !self.suppress_duplicate_artifact_text
            && self.artifact_open_candidate.is_empty()
            && self.recent_write_contents.is_empty()
        {
            return text.to_owned();
        }
        const OPEN_TAG: &str = "<artifact";
        const CLOSE_TAG: &str = "</artifact>";
        let current = format!(
            "{}{text}",
            std::mem::take(&mut self.artifact_open_candidate)
        );
        if self.suppress_duplicate_artifact_text {
            self.duplicate_artifact_candidate.push_str(&current);
            let Some(close) = self.duplicate_artifact_candidate.find(CLOSE_TAG) else {
                return String::new();
            };
            let held = std::mem::take(&mut self.duplicate_artifact_candidate);
            let (candidate, rest) = held.split_at(close + CLOSE_TAG.len());
            self.suppress_duplicate_artifact_text = false;
            self.suppress_next_artifact_text = false;
            let duplicate = self.is_redundant_written_artifact(candidate);
            if !self.options.suppress_html_artifacts_after_file_write {
                self.recent_write_contents.clear();
            }
            let kept = if duplicate { "" } else { candidate };
            let tail = self.strip_duplicate_artifact_text(rest);
            return format!("{kept}{tail}");
        }
        let Some(open) = current.find(OPEN_TAG) else {
            let length = artifact_open_candidate_length(&current, OPEN_TAG);
            if (self.suppress_next_artifact_text || !self.recent_write_contents.is_empty())
                && length > 0
            {
                let cut = current.len() - length;
                self.artifact_open_candidate = current[cut..].to_owned();
                return current[..cut].to_owned();
            }
            return current;
        };
        self.suppress_duplicate_artifact_text = true;
        self.suppress_next_artifact_text = false;
        self.duplicate_artifact_candidate = current[open..].to_owned();
        let prefix = format!(
            "{}{}",
            std::mem::take(&mut self.pending_artifact_text),
            &current[..open]
        );
        let tail = self.strip_duplicate_artifact_text("");
        format!("{prefix}{tail}")
    }

    /// `isRedundantWrittenArtifact`: the artifact's body is a file just written, or (with the
    /// option on) it is an HTML artifact after an HTML file was written this turn.
    fn is_redundant_written_artifact(&self, candidate: &str) -> bool {
        let (Some(gt), Some(close)) = (candidate.find('>'), candidate.rfind("</artifact>")) else {
            return false;
        };
        if close <= gt {
            return false;
        }
        if self.options.suppress_html_artifacts_after_file_write
            && HTML_ARTIFACT_TYPE.is_match(&candidate[..=gt])
            && self.wrote_html_file_this_turn
        {
            return true;
        }
        let body = normalize_artifact_echo(&candidate[gt + 1..close]);
        self.recent_write_contents.contains(&body)
    }

    /// `flushPendingArtifactText`: text held back as a possible echo is let through after all.
    fn flush_pending_artifact_text(&mut self) {
        let text = format!(
            "{}{}{}",
            self.pending_artifact_text,
            self.artifact_open_candidate,
            self.duplicate_artifact_candidate
        );
        if text.is_empty() {
            return;
        }
        self.pending_artifact_text.clear();
        self.artifact_open_candidate.clear();
        self.duplicate_artifact_candidate.clear();
        self.suppress_next_artifact_text = false;
        self.suppress_duplicate_artifact_text = false;
        self.recent_write_contents.clear();
        self.wrote_html_file_this_turn = false;
        let message_id = self.current_message_id.clone();
        self.emit_safe_text(message_id.as_deref(), &text, "text_delta");
    }

    /// `handleObject`: one parsed stdout line.
    fn handle_object(&mut self, obj: &Js) {
        if !obj.is_record() {
            return;
        }
        if let Some(children) = self.children.as_mut() {
            let facts = children.observe(obj, self.now);
            self.out.extend(facts);
        }
        if self.options.observe_children
            && obj
                .get("parent_tool_use_id")
                .and_then(Js::as_str)
                .is_some_and(|p| !js_trim(p).is_empty())
        {
            return;
        }
        let kind = str_of(obj, "type");
        let subtype = str_of(obj, "subtype");
        if kind == Some("system") {
            match subtype {
                Some("init") => {
                    let event = Js::obj()
                        .with("type", "status")
                        .with("label", "initializing")
                        .with("model", or_null(obj.get("model")))
                        .with("sessionId", or_null(obj.get("session_id")));
                    self.emit(event);
                    return;
                }
                Some("status") => {
                    let label = obj
                        .get("status")
                        .filter(|s| **s != Js::Null)
                        .cloned()
                        .unwrap_or_else(|| Js::from("working"));
                    self.emit(Js::obj().with("type", "status").with("label", label));
                    return;
                }
                Some("thinking_tokens") => {
                    if let Some(Js::Num(tokens)) = obj.get("estimated_tokens")
                        && tokens.is_finite()
                        && *tokens > 0.0
                    {
                        self.emit(
                            Js::obj()
                                .with("type", "thinking_tokens")
                                .with("tokens", *tokens),
                        );
                    }
                    return;
                }
                _ => {}
            }
        }
        if kind == Some("stream_event")
            && let Some(event) = obj.get("event").filter(|e| e.is_record())
        {
            self.handle_stream_event(event, obj.get("parent_tool_use_id"));
            return;
        }
        let message = obj.get("message").filter(|m| m.is_record());
        let content = message
            .and_then(|m| m.get("content"))
            .and_then(Js::as_array);
        if kind == Some("assistant")
            && let (Some(message), Some(content)) = (message, content)
        {
            self.handle_assistant(obj, message, content);
            return;
        }
        if kind == Some("user")
            && let Some(content) = content
        {
            for block in content.iter().filter(|b| b.is_record()) {
                if str_of(block, "type") != Some("tool_result") {
                    continue;
                }
                let text = stringify_tool_result(block.get("content"));
                let is_error = block.get("is_error").is_some_and(Js::truthy);
                self.absorb_task_tool_result(block.get("tool_use_id"), text.as_deref(), is_error);
                let event = with_opt(
                    Js::obj().with("type", "tool_result"),
                    "toolUseId",
                    block.get("tool_use_id").cloned(),
                );
                let event = with_opt(event, "content", text.map(Js::Str)).with("isError", is_error);
                self.emit(event);
            }
            return;
        }
        if kind == Some("result") {
            self.handle_result(obj);
        }
    }

    /// The `assistant` wrapper: per-request usage, tool calls not yet emitted, text and thinking a
    /// build without partial messages carries only here, the legacy stop reason and an in-stream
    /// error.
    fn handle_assistant(&mut self, obj: &Js, message: &Js, content: &[Js]) {
        let explicit = str_of(message, "id").map(str::to_owned);
        let text_message_id = explicit.clone().or_else(|| {
            self.current_message_id
                .clone()
                .filter(|_| self.current_message_streamed_text)
        });
        let thinking_message_id = explicit.clone().or_else(|| {
            self.current_message_id
                .clone()
                .filter(|_| self.current_message_streamed_thinking)
        });
        if let Some(id) = explicit.as_deref().filter(|id| !id.is_empty()) {
            self.current_message_id = Some(id.to_owned());
            if let Some(usage) = per_request_usage(message.get("usage")) {
                self.emit(
                    Js::obj()
                        .with("type", "request_usage")
                        .with("requestId", id)
                        .with("usage", usage),
                );
            }
        }
        let text_done = text_message_id
            .as_deref()
            .is_some_and(|id| !id.is_empty() && self.text_streamed.contains(id));
        let thinking_done = thinking_message_id
            .as_deref()
            .is_some_and(|id| !id.is_empty() && self.thinking_streamed.contains(id));
        let stop_reason = non_empty(str_of(message, "stop_reason"));
        for block in content.iter().filter(|b| b.is_record()) {
            let block_type = str_of(block, "type");
            if block_type == Some("tool_use") {
                if let Some(id) = str_of(block, "id")
                    && !self.emitted_tool_use_ids.insert(id.to_owned())
                {
                    continue;
                }
                let input = self.wrapper_tool_use_input(block);
                self.emit_tool_use(block.get("id").cloned(), block.get("name").cloned(), input);
            } else if let (false, Some("text"), Some(text)) =
                (text_done, block_type, non_empty(str_of(block, "text")))
            {
                self.emit_safe_text(text_message_id.as_deref(), text, "text_delta");
            } else if let (false, Some("thinking"), Some(text)) = (
                thinking_done,
                block_type,
                non_empty(str_of(block, "thinking")),
            ) {
                self.emit_safe_text(thinking_message_id.as_deref(), text, "thinking_delta");
            }
        }
        let parent = obj.get("parent_tool_use_id");
        if let Some(stop_reason) = stop_reason {
            let id = explicit.clone().or_else(|| self.current_message_id.clone());
            self.emit_turn_end_once(id, stop_reason, parent);
        }
        if let Some(error) = str_of(obj, "error").filter(|e| !js_trim(e).is_empty())
            && !is_present(parent)
        {
            let text = assistant_text(content);
            let message = if text.is_empty() {
                error.to_owned()
            } else {
                text
            };
            self.emit(
                Js::obj()
                    .with("type", "error")
                    .with("message", message)
                    .with("code", error),
            );
        }
        self.current_message_streamed_text = false;
        self.current_message_streamed_thinking = false;
    }

    /// The `result` frame: `usage`, the per-turn reset, and the terminal `error` of a failed run.
    fn handle_result(&mut self, obj: &Js) {
        let is_error = obj.get("is_error") == Some(&Js::Bool(true));
        let stop_reason = result_stop_reason(obj);
        let event = Js::obj()
            .with("type", "usage")
            .with("usage", or_null(obj.get("usage")))
            .with("costUsd", or_null(obj.get("total_cost_usd")))
            .with("durationMs", or_null(obj.get("duration_ms")))
            .with("stopReason", stop_reason);
        self.emit(if is_error {
            event.with("isError", true)
        } else {
            event
        });
        if stop_reason != Some("tool_use") {
            self.reset_artifact_echo_dedup();
        }
        if is_error {
            let message = error_result_message(obj);
            let code = if is_prompt_too_long(&message) {
                "AGENT_PROMPT_TOO_LARGE".to_owned()
            } else {
                non_empty(str_of(obj, "subtype"))
                    .unwrap_or("result_error")
                    .to_owned()
            };
            self.emit(
                Js::obj()
                    .with("type", "error")
                    .with("message", message)
                    .with("code", code)
                    .with("terminal", true),
            );
        }
    }

    /// `handleStreamEvent`: the partial-message frames (`--include-partial-messages`).
    fn handle_stream_event(&mut self, ev: &Js, parent: Option<&Js>) {
        let kind = str_of(ev, "type");
        if kind == Some("message_delta")
            && let Some(delta) = ev.get("delta").filter(|d| d.is_record())
        {
            if let Some(stop_reason) = non_empty(str_of(delta, "stop_reason")) {
                let id = self.current_message_id.clone();
                self.emit_turn_end_once(id, stop_reason, parent);
            }
            return;
        }
        match kind {
            Some("message_start") => self.message_start(ev),
            Some("content_block_start") => {
                if let Some(block) = ev.get("content_block").filter(|b| b.is_record()) {
                    self.content_block_start(ev, block);
                }
            }
            Some("content_block_delta") => {
                if let Some(delta) = ev.get("delta").filter(|d| d.is_record()) {
                    self.content_block_delta(ev, delta);
                }
            }
            Some("content_block_stop") => self.content_block_stop(ev),
            _ => {}
        }
    }

    /// `message_start`: a new message; held artifact text is let out and the old guard dropped.
    fn message_start(&mut self, ev: &Js) {
        self.flush_pending_artifact_text();
        if let Some(id) = self
            .current_message_id
            .as_deref()
            .filter(|id| !id.is_empty())
        {
            self.role_guards.remove(id);
        }
        self.current_message_id = ev
            .get("message")
            .filter(|m| m.is_record())
            .and_then(|m| str_of(m, "id"))
            .map(str::to_owned);
        self.current_message_streamed_text = false;
        self.current_message_streamed_thinking = false;
        if let Some(Js::Num(ttft)) = ev.get("ttft_ms") {
            self.emit(
                Js::obj()
                    .with("type", "status")
                    .with("label", "streaming")
                    .with("ttftMs", *ttft),
            );
        }
    }

    /// `content_block_start`: the block's scratch; a tool call gets its path scanner and start time.
    fn content_block_start(&mut self, ev: &Js, block: &Js) {
        let key = self.block_key(ev.get("index"));
        let is_tool_use = str_of(block, "type") == Some("tool_use");
        let state = Block {
            kind: block.get("type").cloned(),
            name: block.get("name").cloned(),
            id: block.get("id").cloned(),
            input: String::new(),
            input_value: block.get("input").cloned(),
            scanner: if is_tool_use {
                scanner_for(str_of(block, "name"))
            } else {
                None
            },
            started_at: is_tool_use.then_some(self.now),
            target_path: None,
        };
        match self.block_at(&key) {
            Some(at) => self.blocks[at].1 = state,
            None => self.blocks.push((key, state)),
        }
        if str_of(block, "type") == Some("thinking") {
            self.emit(Js::obj().with("type", "thinking_start"));
        }
    }

    /// `content_block_delta`: text, thinking, or a piece of a tool call's JSON input.
    fn content_block_delta(&mut self, ev: &Js, delta: &Js) {
        let delta_type = str_of(delta, "type");
        if let (Some("text_delta"), Some(text)) = (delta_type, str_of(delta, "text")) {
            if let Some(id) = self.current_message_id.clone().filter(|id| !id.is_empty()) {
                self.text_streamed.insert(id);
            }
            self.current_message_streamed_text = true;
            let id = self.current_message_id.clone();
            self.emit_safe_text(id.as_deref(), text, "text_delta");
            return;
        }
        if let (Some("thinking_delta"), Some(thinking)) = (delta_type, str_of(delta, "thinking")) {
            if !thinking.is_empty() {
                if let Some(id) = self.current_message_id.clone().filter(|id| !id.is_empty()) {
                    self.thinking_streamed.insert(id);
                }
                self.current_message_streamed_thinking = true;
            }
            let id = self.current_message_id.clone();
            self.emit_safe_text(id.as_deref(), thinking, "thinking_delta");
            return;
        }
        let (Some("input_json_delta"), Some(partial)) = (delta_type, str_of(delta, "partial_json"))
        else {
            return;
        };
        let key = self.block_key(ev.get("index"));
        let now = self.now;
        let Some(at) = self.block_at(&key) else {
            return;
        };
        let state = &mut self.blocks[at].1;
        if !state.is_tool_use() {
            return;
        }
        state.input.push_str(partial);
        let (Some(Js::Str(id)), Some(Js::Str(name))) = (state.id.clone(), state.name.clone())
        else {
            return;
        };
        let mut events = vec![
            Js::obj()
                .with("type", "tool_input_delta")
                .with("id", id.as_str())
                .with("name", name.as_str())
                .with("delta", partial),
        ];
        let update = state
            .scanner
            .as_mut()
            .and_then(|scanner| scanner.push(partial));
        let started_at = state.started_at.unwrap_or(now);
        if let Some(update) = update {
            if let Some(path) = update.path {
                state.target_path = Some(path.clone());
                events.push(
                    Js::obj()
                        .with("type", "tool_input_target")
                        .with("id", id.as_str())
                        .with("name", name.as_str())
                        .with("path", path)
                        .with("startedAt", started_at),
                );
            }
            if let (Some(lines), Some(path)) = (update.lines, state.target_path.clone()) {
                events.push(
                    Js::obj()
                        .with("type", "tool_input_progress")
                        .with("id", id.as_str())
                        .with("name", name.as_str())
                        .with("path", path)
                        .with("lines", lines)
                        .with("startedAt", started_at),
                );
            }
        }
        self.out.extend(events);
    }

    /// `content_block_stop`: a tool call whose input finished streaming is emitted, unless the
    /// wrapper already did.
    fn content_block_stop(&mut self, ev: &Js) {
        let key = self.block_key(ev.get("index"));
        let Some(at) = self.block_at(&key) else {
            return;
        };
        let (_, state) = self.blocks.remove(at);
        if !state.is_tool_use() {
            return;
        }
        let Some(id) = state.id_str().map(str::to_owned) else {
            return;
        };
        if self.emitted_tool_use_ids.contains(&id) {
            return;
        }
        if !js_trim(&state.input).is_empty() {
            if let Some(input) = json::parse(&state.input) {
                self.emit_tool_use(state.id.clone(), state.name.clone(), input);
                self.emitted_tool_use_ids.insert(id);
            }
        } else if let Some(input) = state.input_value.clone() {
            self.emit_tool_use(state.id.clone(), state.name.clone(), input);
            self.emitted_tool_use_ids.insert(id);
        }
    }
}
