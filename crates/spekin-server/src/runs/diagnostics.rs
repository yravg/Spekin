//! Port of the engine's `buildExecutionDiagnostics` and its helpers (`summarizeToolEvents`,
//! `summarizeModelStepEvents`, `summarizeAssistantMessageEvents`, `classifyTerminalRunError`,
//! `percentileNearestRank`, the `*Diagnostic` builders; runtimes/runs.ts) for a run read back from
//! its own folder. Golden cases: `tools/parity/status-golden.mjs`, tested through `status::body`.

use std::collections::HashMap;
use std::hash::Hash;

use serde_json::{Map, Value};

use super::journal::Record;
use super::{timing, usage};
use crate::conversations::db::{js_number, number, truthy};

const DAEMON: &str = "open-design-daemon";
const RUNTIME: &str = "agent-runtime";
const PROVIDER: &str = "model-provider";
const TRUNCATED: &str = "run_event_ring_buffer_truncated";
const NOT_EXPOSED: &str = "assistant_message_lifecycle_not_exposed_by_runtime";

/// The engine's `TERMINAL_RUN_STATUSES`.
pub(super) fn terminal(status: Option<&Value>) -> bool {
    matches!(
        status.and_then(Value::as_str),
        Some("succeeded" | "failed" | "canceled")
    )
}

/// `availableDiagnostic(value, definition, complete, source)`; a `None` value is `undefined`.
fn available(value: Option<Value>, definition: &str, complete: bool, source: &str) -> Value {
    let mut found = Map::new();
    found.insert("state".into(), "available".into());
    if let Some(value) = value {
        found.insert("value".into(), value);
    }
    found.insert("evidence".into(), "computed".into());
    found.insert("source".into(), source.into());
    found.insert("complete".into(), complete.into());
    found.insert("definition".into(), definition.into());
    Value::Object(found)
}

/// `missingDiagnostic(missingReason, source, state)`; a `None` reason is `undefined`.
fn missing(reason: Option<&str>, source: &str, state: &str) -> Value {
    let mut found = Map::new();
    found.insert("state".into(), state.into());
    found.insert("source".into(), source.into());
    if let Some(reason) = reason {
        found.insert("missingReason".into(), reason.into());
    }
    Value::Object(found)
}

/// `missingDiagnostic(reason, source)`, in the default `not_collected` state.
fn not_collected(reason: Option<&str>, source: &str) -> Value {
    missing(reason, source, "not_collected")
}

/// `optionalDiagnostic(value, definition, complete, missingReason, source)`.
fn optional(
    value: Option<Value>,
    definition: &str,
    complete: bool,
    reason: &str,
    source: &str,
) -> Value {
    match value {
        None => missing(Some(reason), source, "upstream_unavailable"),
        value => available(value, definition, complete, source),
    }
}

/// `optionalDiagnostic(value, definition)` with every default.
fn plain(value: Option<Value>, definition: &str) -> Value {
    optional(
        value,
        definition,
        true,
        "upstream_did_not_emit_metric",
        DAEMON,
    )
}

/// A `Map` keeping the place of the first insertion when a key is set again, as JavaScript's does.
struct Ordered<K, V> {
    places: HashMap<K, usize>,
    values: Vec<V>,
}

impl<K: Hash + Eq, V> Ordered<K, V> {
    fn new() -> Self {
        Self {
            places: HashMap::new(),
            values: Vec::new(),
        }
    }

    fn get_mut(&mut self, key: &K) -> Option<&mut V> {
        self.places.get(key).map(|&place| &mut self.values[place])
    }

    /// The entry of `key`, made by `make` when there is none.
    fn entry(&mut self, key: K, make: impl FnOnce() -> V) -> &mut V {
        let place = match self.places.get(&key) {
            Some(&place) => place,
            None => {
                self.values.push(make());
                self.places.insert(key, self.values.len() - 1);
                self.values.len() - 1
            }
        };
        &mut self.values[place]
    }

    fn set(&mut self, key: K, value: V) {
        match self.places.get(&key) {
            Some(&place) => self.values[place] = value,
            None => {
                self.values.push(value);
                self.places.insert(key, self.values.len() - 1);
            }
        }
    }
}

/// `Number.isFinite(value)` for a value read from JSON, which holds no infinities.
fn finite(value: Option<&Value>) -> Option<f64> {
    value.and_then(Value::as_f64)
}

/// A finite number as a key: JavaScript's `String(n)` and `SameValueZero` both make `-0` and `0`
/// one key.
fn key_of(value: f64) -> u64 {
    if value == 0.0 {
        0.0f64.to_bits()
    } else {
        value.to_bits()
    }
}

/// `text.trim()`: JavaScript's white space and line ends, which take U+FEFF and leave U+0085.
fn js_trim(text: &str) -> &str {
    text.trim_matches(|c: char| (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}')
}

/// A trimmed text that is not empty: `typeof v === 'string' && v.trim()`.
fn trimmed(value: Option<&Value>) -> Option<&str> {
    value
        .and_then(Value::as_str)
        .map(js_trim)
        .filter(|text| !text.is_empty())
}

/// The data of an `agent` event when it is an object (a list too, as `typeof` says).
fn agent_data(record: &Record) -> Option<&Value> {
    (record.event == "agent" && matches!(record.data, Value::Object(_) | Value::Array(_)))
        .then_some(&record.data)
}

/// `Math.round`: the nearest integer, a half going up.
fn round(value: f64) -> f64 {
    let floor = value.floor();
    if value - floor >= 0.5 {
        floor + 1.0
    } else {
        floor
    }
}

/// `Math.max(...values)` for a list that is not empty.
fn max(values: &[f64]) -> Option<f64> {
    values.iter().copied().reduce(f64::max)
}

/// `percentileNearestRank(values, percentile)`.
fn percentile(values: &[f64], percentile: f64) -> Option<f64> {
    if values.is_empty() {
        return None;
    }
    let mut sorted = values.to_vec();
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let rank = (percentile * sorted.len() as f64).ceil() - 1.0;
    let index = if rank > 0.0 { rank as usize } else { 0 };
    sorted.get(index).copied()
}

/// `values.reduce((sum, value) => sum + value, 0)`.
fn sum(values: &[f64]) -> f64 {
    values.iter().fold(0.0, |total, value| total + value)
}

/// What `byName[name]` holds: a count, or the text JavaScript makes of a name the object inherits.
enum Tally {
    Count(f64),
    Text(String),
}

/// `byName[name] = (byName[name] ?? 0) + 1` on a plain object, members of `Object.prototype`
/// included: their function's text gets `1` appended, and `__proto__` takes no text at all.
fn tally(by_name: &mut Ordered<String, Tally>, name: &str) {
    if name == "__proto__" {
        return;
    }
    if let Some(found) = by_name.get_mut(&name.to_owned()) {
        match found {
            Tally::Count(count) => *count += 1.0,
            Tally::Text(text) => text.push('1'),
        }
        return;
    }
    let inherited = match name {
        "constructor" => Some("Object"),
        "__defineGetter__"
        | "__defineSetter__"
        | "hasOwnProperty"
        | "__lookupGetter__"
        | "__lookupSetter__"
        | "isPrototypeOf"
        | "propertyIsEnumerable"
        | "toString"
        | "valueOf"
        | "toLocaleString" => Some(name),
        _ => None,
    };
    let first = match inherited {
        Some(function) => Tally::Text(format!("function {function}() {{ [native code] }}1")),
        None => Tally::Count(1.0),
    };
    by_name.set(name.to_owned(), first);
}

/// What `summarizeToolEvents` returns.
struct ToolSummary {
    total: usize,
    succeeded: usize,
    failed: usize,
    unknown: usize,
    duration: f64,
    by_name: Value,
}

/// One tool call: `{name, startedAt, status, durationMs}`.
struct Call {
    started: Option<f64>,
    /// `None` is `unknown`, then whether it failed.
    failed: Option<bool>,
    duration: Option<f64>,
}

/// `summarizeToolEvents(events)`.
fn tool_summary(events: &[Record]) -> ToolSummary {
    let mut calls: Ordered<String, Call> = Ordered::new();
    let mut by_name: Ordered<String, Tally> = Ordered::new();
    for record in events {
        let Some(data) = agent_data(record) else {
            continue;
        };
        match data.get("type").and_then(Value::as_str) {
            Some("tool_use") => {
                let Some(id) = data.get("id").and_then(Value::as_str) else {
                    continue;
                };
                let name = trimmed(data.get("name")).unwrap_or("unknown");
                let started = finite(data.get("startedAt")).or(record.timestamp);
                calls.set(
                    id.to_owned(),
                    Call {
                        started,
                        failed: None,
                        duration: None,
                    },
                );
                tally(&mut by_name, name);
            }
            Some("tool_result") => {
                let Some(id) = data.get("toolUseId").and_then(Value::as_str) else {
                    continue;
                };
                let Some(call) = calls.get_mut(&id.to_owned()) else {
                    continue;
                };
                call.failed = Some(data.get("isError") == Some(&Value::Bool(true)));
                if let (Some(at), Some(started)) = (record.timestamp, call.started)
                    && at >= started
                {
                    call.duration = Some(at - started);
                }
            }
            _ => {}
        }
    }
    let mut summary = ToolSummary {
        total: calls.values.len(),
        succeeded: 0,
        failed: 0,
        unknown: 0,
        duration: 0.0,
        by_name: Value::Null,
    };
    for call in &calls.values {
        match call.failed {
            Some(false) => summary.succeeded += 1,
            Some(true) => summary.failed += 1,
            None => summary.unknown += 1,
        }
        if let Some(duration) = call.duration {
            summary.duration += duration;
        }
    }
    let mut names: Vec<(&String, usize)> = by_name.places.iter().map(|(k, &v)| (k, v)).collect();
    names.sort_by_key(|&(_, place)| place);
    summary.by_name = Value::Object(
        names
            .into_iter()
            .map(|(name, place)| {
                let value = match &by_name.values[place] {
                    Tally::Count(count) => number(*count),
                    Tally::Text(text) => Value::from(text.as_str()),
                };
                (name.clone(), value)
            })
            .collect(),
    );
    summary
}

/// A step's or a message's last word.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Ending {
    Incomplete,
    Completed,
    Failed,
    Cancelled,
}

impl Ending {
    fn of(status: Option<&Value>) -> Self {
        match status.and_then(Value::as_str) {
            Some("completed") => Self::Completed,
            Some("failed") => Self::Failed,
            Some("cancelled") => Self::Cancelled,
            _ => Self::Incomplete,
        }
    }
}

/// One model step or assistant message as the engine follows it.
#[derive(Clone, Copy)]
struct Span {
    status: Ending,
    started: Option<f64>,
    ended: Option<f64>,
    duration: Option<f64>,
    reasoning: Option<f64>,
}

impl Span {
    const NEW: Self = Self {
        status: Ending::Incomplete,
        started: None,
        ended: None,
        duration: None,
        reasoning: None,
    };

    /// The start and end marks of a lifecycle frame; `end` also takes the status and, when
    /// `precise`, the duration (as given, else from the marks).
    fn apply(&mut self, data: &Value, precise: bool) {
        match data.get("phase").and_then(Value::as_str) {
            Some("start") => {
                if let Some(at) = finite(data.get("startedAtMs")) {
                    self.started = Some(at);
                }
            }
            Some("end") => {
                if let Some(at) = finite(data.get("startedAtMs")) {
                    self.started = Some(at);
                }
                if let Some(at) = finite(data.get("endedAtMs")) {
                    self.ended = Some(at);
                }
                if let Some(given) = finite(data.get("durationMs"))
                    .filter(|d| *d >= 0.0)
                    .filter(|_| precise)
                {
                    self.duration = Some(given);
                } else if let (true, Some(started), Some(ended)) =
                    (precise, self.started, self.ended)
                    && ended >= started
                {
                    self.duration = Some(ended - started);
                }
                self.status = Ending::of(data.get("status"));
            }
            _ => {}
        }
    }
}

/// Counts of spans by their ending, with their measured durations in order.
struct Tallies {
    count: usize,
    durations: Vec<f64>,
    completed: usize,
    failed: usize,
    cancelled: usize,
    incomplete: usize,
}

impl Tallies {
    fn of(spans: &[Span]) -> Self {
        let mut found = Self {
            count: spans.len(),
            durations: Vec::new(),
            completed: 0,
            failed: 0,
            cancelled: 0,
            incomplete: 0,
        };
        for span in spans {
            if let Some(duration) = span.duration.filter(|d| *d >= 0.0) {
                found.durations.push(duration);
            }
            match span.status {
                Ending::Completed => found.completed += 1,
                Ending::Failed => found.failed += 1,
                Ending::Cancelled => found.cancelled += 1,
                Ending::Incomplete => found.incomplete += 1,
            }
        }
        found
    }

    fn duration_complete(&self) -> bool {
        self.count > 0 && self.durations.len() == self.count
    }

    fn total(&self) -> f64 {
        sum(&self.durations)
    }

    fn average(&self) -> Option<f64> {
        (!self.durations.is_empty()).then(|| self.total() / self.durations.len() as f64)
    }
}

/// The key of a model step: `${messageIndex}:${stepIndex}`, or `fallback-N`.
#[derive(Hash, PartialEq, Eq)]
enum StepKey {
    Pair(Option<u64>, u64),
    Fallback(usize),
}

/// What `summarizeModelStepEvents` returns.
struct ModelSteps {
    lifecycle: bool,
    tallies: Tallies,
    retries: usize,
    reasoning: Option<f64>,
    reasoning_complete: bool,
}

/// A diagnostic frame of the agent stream: its data and its name.
fn diagnostic(record: &Record) -> Option<(&Value, Option<&str>)> {
    let data = agent_data(record)?;
    (data.get("type").and_then(Value::as_str) == Some("diagnostic"))
        .then(|| (data, data.get("name").and_then(Value::as_str)))
}

/// `summarizeModelStepEvents(events)`.
fn model_steps(events: &[Record]) -> ModelSteps {
    let mut steps: Ordered<StepKey, Span> = Ordered::new();
    let mut lifecycle = false;
    let mut retries = 0;
    let mut fallback = 0;
    for record in events {
        let Some((data, name)) = diagnostic(record) else {
            continue;
        };
        match name {
            Some("model_retry") => retries += 1,
            Some("model_step_lifecycle") => {
                lifecycle = true;
                let message = finite(data.get("assistantMessageIndex")).map(key_of);
                let key = match finite(data.get("stepIndex")) {
                    Some(step) => StepKey::Pair(message, key_of(step)),
                    None => {
                        fallback += 1;
                        StepKey::Fallback(fallback)
                    }
                };
                let current = steps.entry(key, || Span::NEW);
                if data.get("phase").and_then(Value::as_str) == Some("end") {
                    let usage = data
                        .get("usage")
                        .filter(|u| matches!(u, Value::Object(_) | Value::Array(_)));
                    if let Some(tokens) =
                        finite(usage.and_then(|u| u.get("reasoningTokens"))).filter(|t| *t >= 0.0)
                    {
                        current.reasoning = Some(tokens);
                    }
                }
                let precise = data.get("timingEvidence").and_then(Value::as_str)
                    != Some("first_output_fallback");
                current.apply(data, precise);
            }
            _ => {}
        }
    }
    let tallies = Tallies::of(&steps.values);
    let samples: Vec<f64> = steps
        .values
        .iter()
        .filter_map(|step| step.reasoning)
        .collect();
    ModelSteps {
        lifecycle,
        reasoning: (!samples.is_empty()).then(|| sum(&samples)),
        reasoning_complete: tallies.count > 0 && samples.len() == tallies.count,
        tallies,
        retries,
    }
}

/// The key of an assistant message: its index, or `fallback-N`.
#[derive(Hash, PartialEq, Eq)]
enum MessageKey {
    Index(u64),
    Fallback(usize),
}

/// What `summarizeAssistantMessageEvents` returns.
struct Messages {
    lifecycle: bool,
    tallies: Tallies,
    retries: usize,
    rate_limited: usize,
    timeouts: usize,
    upstream_errors: usize,
    provider: Option<String>,
    model: Option<String>,
}

/// `summarizeAssistantMessageEvents(events)`.
fn messages(events: &[Record]) -> Messages {
    let mut messages: Ordered<MessageKey, Span> = Ordered::new();
    let mut found = Messages {
        lifecycle: false,
        tallies: Tallies::of(&[]),
        retries: 0,
        rate_limited: 0,
        timeouts: 0,
        upstream_errors: 0,
        provider: None,
        model: None,
    };
    let (mut usage_provider, mut usage_model) = (None, None);
    let mut fallback = 0;
    let count = |found: &mut Messages, class: Option<&Value>| match class.and_then(Value::as_str) {
        Some("rate_limited") => found.rate_limited += 1,
        Some("timeout") => found.timeouts += 1,
        Some("upstream_error") => found.upstream_errors += 1,
        _ => {}
    };
    for record in events {
        let Some(data) = agent_data(record) else {
            continue;
        };
        if data.get("type").and_then(Value::as_str) == Some("usage") {
            if let Some(provider) = trimmed(data.get("provider")) {
                usage_provider = Some(provider.to_owned());
            }
            if let Some(model) = trimmed(data.get("model")) {
                usage_model = Some(model.to_owned());
            }
            continue;
        }
        let Some((data, name)) = diagnostic(record) else {
            continue;
        };
        match name {
            Some("model_retry") => {
                found.retries += 1;
                count(&mut found, data.get("errorClass"));
            }
            Some("assistant_message_lifecycle") => {
                found.lifecycle = true;
                if let Some(provider) = trimmed(data.get("provider")) {
                    found.provider = Some(provider.to_owned());
                }
                if let Some(model) = trimmed(data.get("model")) {
                    found.model = Some(model.to_owned());
                }
                let key = match finite(data.get("assistantMessageIndex")) {
                    Some(index) => MessageKey::Index(key_of(index)),
                    None => {
                        fallback += 1;
                        MessageKey::Fallback(fallback)
                    }
                };
                messages.entry(key, || Span::NEW).apply(data, true);
                if data.get("phase").and_then(Value::as_str) == Some("end") {
                    count(&mut found, data.get("errorClass"));
                }
            }
            _ => {}
        }
    }
    found.tallies = Tallies::of(&messages.values);
    found.provider = found.provider.or(usage_provider);
    found.model = found.model.or(usage_model);
    found
}

/// JavaScript's `String(n)` for a finite number.
fn number_text(value: f64) -> String {
    if value == 0.0 {
        return "0".into();
    }
    if value < 0.0 {
        return format!("-{}", number_text(-value));
    }
    // The shortest digits that read back as the value, as JavaScript also takes.
    let scientific = format!("{value:e}");
    let (mantissa, exponent) = scientific.split_once('e').unwrap_or((&scientific, "0"));
    let digits: String = mantissa.chars().filter(char::is_ascii_digit).collect();
    let point = exponent.parse::<i32>().unwrap_or(0) + 1;
    let length = digits.len() as i32;
    if length <= point && point <= 21 {
        format!("{digits}{}", "0".repeat((point - length) as usize))
    } else if 0 < point && point <= 21 {
        format!(
            "{}.{}",
            &digits[..point as usize],
            &digits[point as usize..]
        )
    } else if -6 < point && point <= 0 {
        format!("0.{}{digits}", "0".repeat((-point) as usize))
    } else {
        let shown = point - 1;
        let sign = if shown < 0 { '-' } else { '+' };
        let (first, rest) = digits.split_at(1);
        let rest = if rest.is_empty() {
            String::new()
        } else {
            format!(".{rest}")
        };
        format!("{first}{rest}e{sign}{}", shown.abs())
    }
}

/// JavaScript's `String(value)` for a value read from JSON.
fn js_text(value: &Value) -> String {
    match value {
        Value::Null => "null".into(),
        Value::Bool(flag) => flag.to_string(),
        Value::Number(n) => number_text(n.as_f64().unwrap_or(f64::NAN)),
        Value::String(text) => text.clone(),
        Value::Array(items) => items
            .iter()
            .map(|item| {
                if item.is_null() {
                    String::new()
                } else {
                    js_text(item)
                }
            })
            .collect::<Vec<_>>()
            .join(","),
        Value::Object(_) => "[object Object]".into(),
    }
}

/// `classifyTerminalRunError(run)`.
fn terminal_error_class(state: &Map<String, Value>) -> Option<&'static str> {
    let part = |key: &str| {
        state
            .get(key)
            .filter(|v| !v.is_null())
            .map(js_text)
            .unwrap_or_default()
    };
    let joined = format!("{} {}", part("errorCode"), part("error"));
    let value = js_trim(&joined).to_lowercase();
    let has = |words: &[&str]| words.iter().any(|word| value.contains(word));
    if value.is_empty() {
        None
    } else if has(&["429", "rate limit", "too many requests"]) {
        Some("rate_limited")
    } else if has(&["timeout", "timed out", "deadline exceeded"]) {
        Some("timeout")
    } else if has(&[
        "upstream",
        "service unavailable",
        "bad gateway",
        "gateway timeout",
    ]) {
        Some("upstream_error")
    } else {
        None
    }
}

fn count(value: usize) -> Option<Value> {
    Some(Value::from(value))
}

/// `buildExecutionDiagnostics(run)` for a finished run read back from disk: `state` is its
/// `state.json` (the run object's fields), `events` its journal. `None` for a run not finished.
pub(super) fn build(state: &Map<String, Value>, events: &[Record]) -> Option<Value> {
    if !terminal(state.get("status")) {
        return None;
    }
    let complete = events.first().is_none_or(|first| first.id == 1.0);
    let reason = (!complete).then_some(TRUNCATED);
    let telemetry = state.get("analyticsTelemetry").filter(|t| truthy(Some(t)));
    let timing = timing::summarize(
        state.get("createdAt").and_then(Value::as_f64),
        state.get("updatedAt").and_then(Value::as_f64),
        telemetry,
        events,
    );
    let usage = usage::scan(events, state.get("model").and_then(Value::as_str));
    let tools = tool_summary(events);
    let steps = model_steps(events);
    let messages = messages(events);
    let error_class = terminal_error_class(state);
    let first_model_event = state
        .get("analyticsTelemetry")
        .and_then(|t| t.get("firstModelEventAt"))
        .and_then(Value::as_f64);
    let updated = js_number(state.get("updatedAt"));
    let agent_execution = first_model_event
        .filter(|at| updated >= *at)
        .map(|at| number(round(updated - at)));

    let timing_of = |key: &str| timing.get(key).cloned();
    let usage_of = |key: &str| usage.get(key).cloned();
    let tool = |value: Value, definition: &str| {
        if complete {
            available(Some(value), definition, true, DAEMON)
        } else {
            not_collected(reason, DAEMON)
        }
    };
    let unavailable_cache =
        usage.get("cache_token_source").and_then(Value::as_str) == Some("unavailable");
    let cache_source = if unavailable_cache { PROVIDER } else { RUNTIME };
    let cache_reason = if unavailable_cache {
        "model_provider_did_not_return_cache_usage"
    } else {
        reason.unwrap_or("upstream_did_not_emit_metric")
    };
    let cache = |key: &str, definition: &str| {
        optional(
            usage_of(key),
            definition,
            complete,
            cache_reason,
            cache_source,
        )
    };
    let step_complete = steps.tallies.duration_complete();
    let step = |value: Option<Value>, definition: &str, whole: bool| {
        if !complete {
            not_collected(reason, RUNTIME)
        } else if !steps.lifecycle {
            not_collected(Some(NOT_EXPOSED), RUNTIME)
        } else if value.is_none() {
            missing(
                Some("model_step_duration_boundary_incomplete"),
                RUNTIME,
                "upstream_unavailable",
            )
        } else {
            available(value, definition, whole, RUNTIME)
        }
    };
    let samples = steps.tallies.durations.len();
    let ranked = |value: Option<f64>, definition: &str, minimum: usize| {
        if !complete {
            not_collected(reason, RUNTIME)
        } else if !steps.lifecycle {
            not_collected(Some(NOT_EXPOSED), RUNTIME)
        } else if samples < minimum {
            let why = format!("insufficient_model_step_samples_min_{minimum}");
            missing(Some(&why), RUNTIME, "upstream_unavailable")
        } else {
            available(value.map(number), definition, step_complete, RUNTIME)
        }
    };
    let message_complete = messages.tallies.duration_complete();
    let message = |value: Option<Value>, definition: &str, whole: bool| {
        if !complete {
            not_collected(reason, RUNTIME)
        } else if !messages.lifecycle {
            not_collected(Some(NOT_EXPOSED), RUNTIME)
        } else if value.is_none() {
            missing(
                Some("assistant_message_duration_boundary_incomplete"),
                RUNTIME,
                "upstream_unavailable",
            )
        } else {
            available(value, definition, whole, RUNTIME)
        }
    };
    let anomaly = |value: usize, definition: &str| {
        if complete {
            available(count(value), definition, true, RUNTIME)
        } else {
            not_collected(reason, RUNTIME)
        }
    };
    let thought = usage.get("thought_tokens").and_then(Value::as_f64);
    let reasoning = thought.or(steps.reasoning);
    let reasoning_complete = if thought.is_some() {
        complete
    } else {
        complete && steps.reasoning_complete
    };

    let mut timing_body = Map::new();
    for (key, value) in [
        (
            "queueDurationMs",
            plain(
                timing_of("queue_duration_ms"),
                "run accepted to execution start",
            ),
        ),
        (
            "promptBuildDurationMs",
            plain(
                timing_of("prompt_build_duration_ms"),
                "prompt build start to end",
            ),
        ),
        (
            "launchPreflightDurationMs",
            plain(
                timing_of("launch_preflight_duration_ms"),
                "runtime preflight start to end",
            ),
        ),
        (
            "processSpawnDurationMs",
            plain(
                timing_of("process_spawn_duration_ms"),
                "process spawn start to child ready",
            ),
        ),
        (
            "stdinWriteDurationMs",
            plain(
                timing_of("stdin_write_duration_ms"),
                "prompt stdin write start to end",
            ),
        ),
        (
            "firstModelEventWaitMs",
            plain(
                timing_of("time_to_first_model_event_ms"),
                "execution start to first model event",
            ),
        ),
        (
            "firstVisibleOutputWaitMs",
            plain(
                timing_of("time_to_first_visible_output_ms"),
                "execution start to first visible assistant output",
            ),
        ),
        (
            "agentExecutionDurationMs",
            plain(agent_execution, "first model event to terminal run state"),
        ),
        (
            "toolDurationMs",
            optional(
                timing_of("tool_duration_ms"),
                "sum of paired tool_use to tool_result intervals",
                complete,
                reason.unwrap_or("no_paired_tool_duration"),
                DAEMON,
            ),
        ),
        (
            "artifactWriteDurationMs",
            plain(
                timing_of("artifact_write_duration_ms"),
                "first observed artifact-write tool interval",
            ),
        ),
        (
            "totalDurationMs",
            available(
                timing_of("total_duration_ms"),
                "run accepted to terminal state",
                true,
                DAEMON,
            ),
        ),
    ] {
        timing_body.insert(key.into(), value);
    }
    for (key, from) in [
        ("phaseTimingStatus", "phase_timing_status"),
        ("bottleneckPhase", "bottleneck_phase"),
    ] {
        if let Some(value) = timing.get(from).filter(|v| truthy(Some(v))) {
            timing_body.insert(key.into(), value.clone());
        }
    }

    let tallies = &steps.tallies;
    let measured = |value: Value| (samples > 0).then_some(value);
    let model_steps = object([
        (
            "count",
            step(
                count(tallies.count),
                "unique observed model-step lifecycle records",
                true,
            ),
        ),
        (
            "totalDurationMs",
            step(
                measured(number(tallies.total())),
                "sum of measured model-step durations",
                step_complete,
            ),
        ),
        (
            "averageDurationMs",
            ranked(
                tallies.average(),
                "average measured model-step duration; shown with at least 3 samples",
                3,
            ),
        ),
        (
            "p50DurationMs",
            ranked(
                percentile(&tallies.durations, 0.5),
                "nearest-rank p50 measured model-step duration; shown with at least 3 samples",
                3,
            ),
        ),
        (
            "p90DurationMs",
            ranked(
                percentile(&tallies.durations, 0.9),
                "nearest-rank p90 measured model-step duration; shown with at least 10 samples",
                10,
            ),
        ),
        (
            "maxDurationMs",
            step(
                max(&tallies.durations).map(number),
                "maximum measured model-step duration",
                step_complete,
            ),
        ),
        (
            "over60sCount",
            step(
                measured(Value::from(
                    tallies.durations.iter().filter(|d| **d > 60_000.0).count(),
                )),
                "measured model steps longer than 60 seconds",
                step_complete,
            ),
        ),
        (
            "durationSampleCount",
            step(
                count(samples),
                "model steps with both start and end timing boundaries",
                true,
            ),
        ),
        (
            "completed",
            step(
                count(tallies.completed),
                "model steps ending completed",
                true,
            ),
        ),
        (
            "failed",
            step(count(tallies.failed), "model steps ending failed", true),
        ),
        (
            "cancelled",
            step(
                count(tallies.cancelled),
                "model steps ending cancelled",
                true,
            ),
        ),
        (
            "incomplete",
            step(
                count(tallies.incomplete),
                "model steps without a terminal lifecycle event",
                true,
            ),
        ),
        (
            "retryCount",
            step(
                count(steps.retries),
                "runtime-observed model retry events; retries do not increment model-step count",
                true,
            ),
        ),
        (
            "reasoningTokens",
            optional(
                reasoning.map(number),
                "provider-reported reasoning token count summed across unique model steps when turn-level usage is absent",
                reasoning_complete,
                "model_provider_did_not_return_reasoning_tokens",
                PROVIDER,
            ),
        ),
        (
            "reasoningDurationMs",
            not_collected(
                Some("reasoning_interval_boundaries_not_exposed_by_runtime"),
                RUNTIME,
            ),
        ),
    ]);

    let said = &messages.tallies;
    let said_samples = said.durations.len();
    let assistant_messages = object([
        (
            "count",
            message(
                count(said.count),
                "unique observed assistant-message lifecycle records",
                true,
            ),
        ),
        (
            "totalDurationMs",
            message(
                (said_samples > 0).then(|| number(said.total())),
                "sum of measured assistant-message durations",
                message_complete,
            ),
        ),
        (
            "averageDurationMs",
            message(
                said.average().map(number),
                "average measured assistant-message duration",
                message_complete,
            ),
        ),
        (
            "maxDurationMs",
            message(
                max(&said.durations).map(number),
                "maximum measured assistant-message duration",
                message_complete,
            ),
        ),
        (
            "durationSampleCount",
            message(
                count(said_samples),
                "assistant messages with both timing boundaries",
                true,
            ),
        ),
        (
            "completed",
            message(
                count(said.completed),
                "assistant messages ending completed",
                true,
            ),
        ),
        (
            "failed",
            message(count(said.failed), "assistant messages ending failed", true),
        ),
        (
            "cancelled",
            message(
                count(said.cancelled),
                "assistant messages ending cancelled",
                true,
            ),
        ),
        (
            "incomplete",
            message(
                count(said.incomplete),
                "assistant messages without a terminal lifecycle event",
                true,
            ),
        ),
    ]);

    let at_least_terminal =
        |seen: usize, class: &str| seen.max(usize::from(error_class == Some(class)));
    let anomalies = object([
        (
            "retryCount",
            anomaly(messages.retries, "runtime-observed model retry events"),
        ),
        (
            "rateLimitedCount",
            anomaly(
                at_least_terminal(messages.rate_limited, "rate_limited"),
                "runtime-observed 429 or rate-limit events",
            ),
        ),
        (
            "timeoutCount",
            anomaly(
                at_least_terminal(messages.timeouts, "timeout"),
                "runtime-observed provider timeout events",
            ),
        ),
        (
            "upstreamErrorCount",
            anomaly(
                at_least_terminal(messages.upstream_errors, "upstream_error"),
                "runtime-observed upstream provider errors",
            ),
        ),
    ]);

    let tools_body = object([
        (
            "total",
            tool(
                Value::from(tools.total),
                "count of observed tool_use events",
            ),
        ),
        (
            "succeeded",
            tool(
                Value::from(tools.succeeded),
                "tool_result events without isError",
            ),
        ),
        (
            "failed",
            tool(Value::from(tools.failed), "tool_result events with isError"),
        ),
        (
            "unknown",
            tool(
                Value::from(tools.unknown),
                "tool_use events without a matching terminal result",
            ),
        ),
        (
            "durationMs",
            tool(
                number(tools.duration),
                "sum of paired tool_use to tool_result intervals",
            ),
        ),
        (
            "byName",
            tool(
                tools.by_name,
                "tool_use count grouped by redacted tool name",
            ),
        ),
    ]);

    let prompt_cache = state.get("promptCache");
    let cached = truthy(prompt_cache);
    let hit = truthy(prompt_cache.and_then(|cache| cache.get("hit")));
    let miss_reason = prompt_cache
        .and_then(|cache| cache.get("missReason"))
        .filter(|r| truthy(Some(r)));
    let cache_body = object([
        (
            "inputTokensEffective",
            cache("input_tokens_effective", "normalized full prompt tokens"),
        ),
        (
            "cacheReadInputTokens",
            cache(
                "cache_read_input_tokens",
                "provider-reported cache-read input tokens",
            ),
        ),
        (
            "cacheCreationInputTokens",
            cache(
                "cache_creation_input_tokens",
                "provider-reported cache-write input tokens",
            ),
        ),
        (
            "uncachedInputTokens",
            cache("uncached_input_tokens", "normalized uncached input tokens"),
        ),
        (
            "cacheHitRatio",
            cache(
                "cache_hit_ratio",
                "cache read tokens divided by effective input tokens",
            ),
        ),
        (
            "firstCallInputTokens",
            cache("first_call_input_tokens", "opening model call input tokens"),
        ),
        (
            "firstCallCacheReadInputTokens",
            cache(
                "first_call_cache_read_input_tokens",
                "opening model call cache-read tokens",
            ),
        ),
        (
            "firstCallCacheHitRatio",
            cache(
                "first_call_cache_hit_ratio",
                "opening model call cache read divided by effective input",
            ),
        ),
        (
            "stablePromptCacheHit",
            if cached {
                available(
                    Some(hit.into()),
                    "local stable-prompt hash matched the prior run",
                    true,
                    DAEMON,
                )
            } else {
                not_collected(Some("stable_prompt_cache_not_enabled"), DAEMON)
            },
        ),
        (
            "stablePromptCacheMissReason",
            match miss_reason {
                Some(reason) => available(
                    Some(reason.clone()),
                    "local stable-prompt cache miss classification",
                    true,
                    DAEMON,
                ),
                None => not_collected(
                    Some(if hit {
                        "stable_prompt_cache_hit"
                    } else {
                        "stable_prompt_cache_not_enabled"
                    }),
                    DAEMON,
                ),
            },
        ),
    ]);

    let recorded = |key: &str| state.get(key).filter(|v| truthy(Some(v))).cloned();
    let runtime = |value: Option<Value>, definition: &str, why: &str| match value {
        Some(value) => available(Some(value), definition, true, RUNTIME),
        None => not_collected(Some(why), RUNTIME),
    };
    // The hydrated run's `agentId` is its text, else null.
    let agent_id = state
        .get("agentId")
        .filter(|v| v.as_str().is_some_and(|text| !text.is_empty()))
        .cloned();
    let resolved = recorded("resolvedModelId").or_else(|| messages.model.clone().map(Value::from));
    let environment = object([
        (
            "agentId",
            runtime(agent_id, "requested agent runtime", "agent_id_not_recorded"),
        ),
        (
            "provider",
            runtime(
                messages.provider.clone().map(Value::from),
                "provider id reported by the agent runtime",
                "provider_not_reported_by_runtime",
            ),
        ),
        (
            "requestedModel",
            runtime(
                recorded("model"),
                "requested model configuration",
                "requested_model_not_recorded",
            ),
        ),
        (
            "resolvedModel",
            runtime(
                resolved,
                "runtime-resolved model id",
                "resolved_model_not_reported",
            ),
        ),
        (
            "reasoning",
            runtime(
                recorded("reasoning"),
                "requested reasoning configuration",
                "reasoning_configuration_not_recorded",
            ),
        ),
        (
            "agentCliVersion",
            runtime(
                recorded("preflightAgentCliVersion"),
                "runtime CLI version observed during preflight",
                "agent_cli_version_not_recorded",
            ),
        ),
    ]);

    let mut body = Map::new();
    body.insert("schemaVersion".into(), 1.into());
    body.insert(
        "collectorVersion".into(),
        "open-design-execution-diagnostics-v2".into(),
    );
    if let Some(updated) = state.get("updatedAt") {
        body.insert("collectedAt".into(), updated.clone());
    }
    body.insert(
        "eventStreamCompleteness".into(),
        (if complete { "complete" } else { "partial" }).into(),
    );
    body.insert("timing".into(), Value::Object(timing_body));
    body.insert("modelSteps".into(), model_steps);
    body.insert("assistantMessages".into(), assistant_messages);
    body.insert("anomalies".into(), anomalies);
    body.insert("tools".into(), tools_body);
    body.insert("cache".into(), cache_body);
    body.insert("environment".into(), environment);
    Some(Value::Object(body))
}

fn object<const N: usize>(entries: [(&str, Value); N]) -> Value {
    Value::Object(
        entries
            .into_iter()
            .map(|(key, value)| (key.to_owned(), value))
            .collect(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_read_as_javascript_writes_them() {
        for (value, text) in [
            (0.0, "0"),
            (-0.0, "0"),
            (429.0, "429"),
            (4.29e20, "429000000000000000000"),
            (1e21, "1e+21"),
            (1.5e-7, "1.5e-7"),
            (0.000001, "0.000001"),
            (-12.25, "-12.25"),
            (123456.789, "123456.789"),
        ] {
            assert_eq!(number_text(value), text);
        }
    }

    #[test]
    fn nearest_rank() {
        assert_eq!(percentile(&[5.0, 1.0, 3.0], 0.5), Some(3.0));
        assert_eq!(percentile(&[], 0.5), None);
        assert_eq!(percentile(&[2.0], 0.9), Some(2.0));
    }
}
