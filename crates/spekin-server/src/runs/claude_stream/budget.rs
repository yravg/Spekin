//! The run event payload budget (`run-event-payload-budget.ts`): one stored or streamed run event
//! stays within 64 KiB of JSON. Long strings are cut to a head, a marker (bytes left out, original
//! size, a digest) and a tail; a structure too large even then is summarised.

use sha2::{Digest, Sha256};

use super::json::{self, js_string};
use crate::runs::js::Js;

/// `RUN_EVENT_JSON_BUDGET_BYTES`.
const JSON_BUDGET: usize = 64 * 1024;
/// `RUN_EVENT_STRING_PAYLOAD_BUDGET_BYTES` halved down to `MIN_STRING_PAYLOAD_BYTES`
/// (`stringBudgets()`).
const STRING_BUDGETS: [usize; 7] = [16384, 8192, 4096, 2048, 1024, 512, 256];
/// `MIN_STRING_PAYLOAD_BYTES`.
const MIN_STRING: usize = 256;
/// `SUMMARY_SCALAR_MAX_BYTES`.
const SUMMARY_SCALAR_MAX: usize = 1024;
/// `OMIT_FIELD_MIN_BYTES`.
const OMIT_FIELD_MIN: usize = 512;
/// `MAX_WALK_DEPTH`.
const MAX_WALK_DEPTH: usize = 64;
/// Names every plain JavaScript object answers to through its prototype, so `key in summary` is
/// true for them before they are set.
const PROTOTYPE_KEYS: [&str; 12] = [
    "constructor",
    "__defineGetter__",
    "__defineSetter__",
    "hasOwnProperty",
    "__lookupGetter__",
    "__lookupSetter__",
    "isPrototypeOf",
    "propertyIsEnumerable",
    "toString",
    "valueOf",
    "__proto__",
    "toLocaleString",
];

/// `eventFitsBudget`: the event's JSON is at most 64 KiB of UTF-8.
fn fits(event: &Js) -> bool {
    event.stringify().len() <= JSON_BUDGET
}

/// `payloadDigest`: the first 12 hex digits of the text's SHA-256.
fn digest(value: &str) -> String {
    let hash = Sha256::digest(value.as_bytes());
    hash.iter().take(6).map(|b| format!("{b:02x}")).collect()
}

/// `truncationMarker`.
fn truncation_marker(original: usize, omitted: usize, digest: &str) -> String {
    format!("\n…[open-design: truncated {omitted} of {original} bytes, sha256 {digest}]…\n")
}

/// `omittedFieldMarker`.
fn omitted_field_marker(value: &str) -> String {
    format!(
        "[open-design: omitted {} bytes of full content, sha256 {}]",
        value.len(),
        digest(value)
    )
}

/// `truncateTextToUtf8Budget`: the text cut to at most `budget` bytes, head and tail kept on
/// character boundaries around the marker.
pub(crate) fn truncate_text(value: &str, budget: usize) -> String {
    let original = value.len();
    if original <= budget {
        return value.to_owned();
    }
    let digest = digest(value);
    let reserve = truncation_marker(original, original, &digest).len();
    let keep = budget.saturating_sub(reserve);
    let mut head_end = keep.div_ceil(2);
    while head_end > 0 && !value.is_char_boundary(head_end) {
        head_end -= 1;
    }
    let mut tail_start = original - (keep - keep.div_ceil(2));
    while tail_start < original && !value.is_char_boundary(tail_start) {
        tail_start += 1;
    }
    tail_start = tail_start.max(head_end);
    format!(
        "{}{}{}",
        &value[..head_end],
        truncation_marker(original, tail_start - head_end, &digest),
        &value[tail_start..]
    )
}

/// `capStringLeaves`: every string longer than `budget` bytes shortened, the shape kept.
fn cap_leaves(value: &Js, budget: usize, depth: usize) -> Js {
    match value {
        Js::Str(s) if s.len() > budget => Js::Str(truncate_text(s, budget)),
        _ if depth >= MAX_WALK_DEPTH => value.clone(),
        Js::Arr(items) => Js::Arr(
            items
                .iter()
                .map(|item| cap_leaves(item, budget, depth + 1))
                .collect(),
        ),
        Js::Obj(entries) => Js::Obj(
            entries
                .iter()
                .map(|(key, entry)| (key.clone(), cap_leaves(entry, budget, depth + 1)))
                .collect(),
        ),
        _ => value.clone(),
    }
}

/// `omitCursorFullContentFields`: a cursor-agent `tool_call` line with its full-file copies
/// replaced by a marker.
fn omit_cursor_full_content(line: &Js) -> Js {
    if line.get("type").and_then(Js::as_str) != Some("tool_call") {
        return line.clone();
    }
    let Some(Js::Obj(calls)) = line.get("tool_call") else {
        return line.clone();
    };
    let mut tool_call: Option<Js> = None;
    for (tool, call) in calls {
        let Some(success) = call
            .get("result")
            .filter(|r| r.is_record())
            .and_then(|r| r.get("success"))
        else {
            continue;
        };
        if !call.is_record() || !success.is_record() {
            continue;
        }
        let mut fields = vec!["beforeFullFileContent", "afterFullFileContent"];
        if tool == "readToolCall" {
            fields.push("content");
        }
        let mut next_success: Option<Js> = None;
        for field in fields {
            let Some(Js::Str(value)) = success.get(field) else {
                continue;
            };
            if value.len() < OMIT_FIELD_MIN {
                continue;
            }
            let marker = omitted_field_marker(value);
            next_success
                .get_or_insert_with(|| success.clone())
                .set(field, Js::Str(marker));
        }
        let Some(next_success) = next_success else {
            continue;
        };
        let mut result = call.get("result").cloned().unwrap_or(Js::Null);
        result.set("success", next_success);
        let mut next_call = call.clone();
        next_call.set("result", result);
        tool_call
            .get_or_insert_with(|| line.get("tool_call").cloned().unwrap_or(Js::Null))
            .set(tool, next_call);
    }
    match tool_call {
        Some(tool_call) => {
            let mut next = line.clone();
            next.set("tool_call", tool_call);
            next
        }
        None => line.clone(),
    }
}

/// `parseJsonLine`: the line as JSON when it starts like an object or an array.
fn parse_json_line(line: &str) -> Option<Js> {
    let first = line.trim_start_matches(json::is_js_space).chars().next();
    if first != Some('{') && first != Some('[') {
        return None;
    }
    json::parse(line)
}

/// The `{ kind: 'raw', line, truncated? }` event a raw line is measured as (`rawEventFits`).
fn raw_fits(line: &str, truncated: Option<usize>) -> bool {
    let mut event = Js::obj().with("kind", "raw").with("line", line);
    if let Some(original) = truncated {
        event.set("truncated", truncation(original));
    }
    fits(&event)
}

/// `{ originalBytes }`.
#[allow(clippy::cast_precision_loss)] // Byte counts, far below 2^53.
fn truncation(original: usize) -> Js {
    Js::obj().with("originalBytes", original as f64)
}

/// The `parsed` argument of `boundRawAgentLine`: left out, or a value already parsed.
pub(crate) enum Parsed {
    Undefined,
    Value(Js),
}

/// `boundRawAgentLine`: the line, shortened when its `raw` event would not fit, and the original
/// size when it was.
fn bound_raw_line(line: &str, parsed: Parsed) -> (String, Option<usize>) {
    if raw_fits(line, None) {
        return (line.to_owned(), None);
    }
    let original = line.len();
    let structured = match parsed {
        Parsed::Value(value) => Some(value),
        Parsed::Undefined => parse_json_line(line),
    };
    if let Some(structured @ (Js::Obj(_) | Js::Arr(_))) = structured {
        let slim = if structured.is_record() {
            omit_cursor_full_content(&structured)
        } else {
            structured
        };
        for budget in STRING_BUDGETS {
            let candidate = cap_leaves(&slim, budget, 0).stringify();
            if raw_fits(&candidate, Some(original)) {
                return (candidate, Some(original));
            }
        }
    }
    for budget in STRING_BUDGETS {
        let candidate = truncate_text(line, budget);
        if raw_fits(&candidate, Some(original)) || budget == MIN_STRING {
            return (candidate, Some(original));
        }
    }
    (truncate_text(line, MIN_STRING), Some(original))
}

/// `boundedRawAgentEvent`: the `raw` event for a stdout line no parser recognised.
pub(crate) fn bounded_raw_agent_event(line: &str, parsed: Parsed) -> Js {
    let (line, truncated) = bound_raw_line(line, parsed);
    let event = Js::obj().with("type", "raw").with("line", line);
    match truncated {
        Some(original) => event.with("truncated", truncation(original)),
        None => event,
    }
}

/// `lineCount`: `split('\n').length`.
#[allow(clippy::cast_precision_loss)]
fn line_count(value: &str) -> f64 {
    (value.matches('\n').count() + 1) as f64
}

/// `withOriginalDiffStat`: a shortened Write or Edit input keeps the `+N −M` of the original as
/// `od_diff_stat`.
fn with_original_diff_stat(
    name: Option<&Js>,
    original: Option<&Js>,
    shortened: Option<Js>,
) -> Option<Js> {
    let (Some(original), Some(mut shortened)) = (original, shortened.clone()) else {
        return shortened;
    };
    if !original.is_record() || !shortened.is_record() || original.get("od_diff_stat").is_some() {
        return Some(shortened);
    }
    let tool = match name {
        None | Some(Js::Null) => String::new(),
        Some(name) => js_string(Some(name)).to_lowercase(),
    };
    if (tool == "write" || tool == "write_file")
        && let Some(Js::Str(content)) = original.get("content")
    {
        if shortened.get("content") == original.get("content") {
            return Some(shortened);
        }
        let stat = Js::obj()
            .with("added", line_count(content))
            .with("removed", 0.0);
        shortened.set("od_diff_stat", stat);
        return Some(shortened);
    }
    if tool == "edit"
        && let Some(Js::Str(old)) = original.get("old_string")
    {
        if shortened.get("old_string") == original.get("old_string")
            && shortened.get("new_string") == original.get("new_string")
        {
            return Some(shortened);
        }
        let next = original
            .get("new_string")
            .and_then(Js::as_str)
            .unwrap_or("");
        let stat = Js::obj()
            .with("added", line_count(next))
            .with("removed", line_count(old));
        shortened.set("od_diff_stat", stat);
        return Some(shortened);
    }
    Some(shortened)
}

/// `summarizeRecord`: `keep`, then the record's small scalar fields in order until half the
/// budget is used.
fn summarize_record(value: Option<&Js>, keep: Js) -> Js {
    let mut summary = keep;
    let mut bytes = summary.stringify().len();
    let Some(Js::Obj(entries)) = value else {
        return summary;
    };
    for (key, entry) in entries {
        if summary.get(key).is_some() || PROTOTYPE_KEYS.contains(&key.as_str()) {
            continue;
        }
        let small = match entry {
            Js::Str(s) => s.len() <= SUMMARY_SCALAR_MAX,
            Js::Num(_) | Js::Bool(_) | Js::Null => true,
            _ => false,
        };
        if !small {
            continue;
        }
        let entry_bytes = Js::obj().with(key, entry.clone()).stringify().len();
        if bytes + entry_bytes > JSON_BUDGET / 2 {
            break;
        }
        summary.set(key, entry.clone());
        bytes += entry_bytes;
    }
    summary
}

/// `withTruncation`: `truncated.originalBytes`, the larger of the event's own and `original`.
fn with_truncation(mut event: Js, original: usize) -> Js {
    #[allow(clippy::cast_precision_loss)]
    let original = original as f64;
    let previous = event
        .get("truncated")
        .and_then(|t| t.get("originalBytes"))
        .and_then(Js::as_f64)
        .unwrap_or(0.0);
    event.set(
        "truncated",
        Js::obj().with("originalBytes", previous.max(original)),
    );
    event
}

/// `{ ...event, [key]: value }` where an `undefined` value leaves the key out of the JSON.
fn with_field(event: &Js, key: &str, value: Option<Js>) -> Js {
    let mut next = event.clone();
    if let Some(value) = value {
        next.set(key, value);
    }
    next
}

/// `boundToolUse`: the input's strings shortened, else the input summarised.
fn bound_tool_use(event: &Js) -> Js {
    let input = event.get("input");
    let name = event.get("name");
    let input_json = input.map_or_else(|| "null".to_owned(), Js::stringify);
    let original = input_json.len();
    for budget in STRING_BUDGETS {
        let shortened =
            with_original_diff_stat(name, input, input.map(|i| cap_leaves(i, budget, 0)));
        let candidate = with_truncation(with_field(event, "input", shortened), original);
        if fits(&candidate) {
            return candidate;
        }
    }
    let diff_stat = with_original_diff_stat(name, input, Some(Js::obj()));
    let mut keep = Js::obj();
    if let Some(stat) = diff_stat
        .as_ref()
        .and_then(|d| d.get("od_diff_stat"))
        .filter(|s| s.truthy())
    {
        keep.set("od_diff_stat", stat.clone());
    }
    keep.set(
        "od_truncated_input",
        Js::Str(omitted_field_marker(&input_json)),
    );
    let summary = summarize_record(input, keep);
    with_truncation(with_field(event, "input", Some(summary)), original)
}

/// `String(value ?? '')`.
fn string_or_empty(value: Option<&Js>) -> String {
    match value {
        None | Some(Js::Null) => String::new(),
        Some(Js::Str(s)) => s.clone(),
        other => js_string(other),
    }
}

/// `boundToolResult`: the content shortened until the event fits.
fn bound_tool_result(event: &Js) -> Js {
    let content = string_or_empty(event.get("content"));
    let original = content.len();
    let mut candidate = event.clone();
    for budget in STRING_BUDGETS {
        candidate = with_truncation(
            with_field(
                event,
                "content",
                Some(Js::Str(truncate_text(&content, budget))),
            ),
            original,
        );
        if fits(&candidate) {
            return candidate;
        }
    }
    candidate
}

/// `boundRaw`: the line bounded as a raw stdout line.
fn bound_raw(event: &Js) -> Js {
    let line = string_or_empty(event.get("line"));
    let (bounded, truncated) = bound_raw_line(&line, Parsed::Undefined);
    let original = truncated.unwrap_or(line.len());
    with_truncation(with_field(event, "line", Some(Js::Str(bounded))), original)
}

/// `boundGeneric`: every long string shortened, the kind kept; else a summary.
fn bound_generic(event: &Js) -> Js {
    let original = event.stringify().len();
    let kind = event.get("kind").cloned();
    for budget in STRING_BUDGETS {
        let shortened = cap_leaves(event, budget, 0);
        let candidate = with_truncation(with_field(&shortened, "kind", kind.clone()), original);
        if fits(&candidate) {
            return candidate;
        }
    }
    with_truncation(
        summarize_record(Some(event), with_field(&Js::obj(), "kind", kind)),
        original,
    )
}

/// `summarizedEvent`: the last resort, the event's kind and small scalars.
fn summarized_event(event: &Js) -> Js {
    let original = event.stringify().len();
    let kind = event.get("kind").cloned();
    with_truncation(
        summarize_record(Some(event), with_field(&Js::obj(), "kind", kind)),
        original,
    )
}

/// `boundPersistedAgentEvent`: the event as it may be stored, unchanged when it fits the budget or
/// is `text`/`thinking`, else a copy whose payload is shortened until it fits.
pub(crate) fn bound_persisted_agent_event(event: &Js) -> Js {
    if !event.is_record() {
        return event.clone();
    }
    let kind = event.get("kind").and_then(Js::as_str);
    if kind == Some("text") || kind == Some("thinking") || fits(event) {
        return event.clone();
    }
    let bounded = match kind {
        Some("raw") => bound_raw(event),
        Some("tool_result") => bound_tool_result(event),
        Some("tool_use") => bound_tool_use(event),
        _ => bound_generic(event),
    };
    if fits(&bounded) {
        bounded
    } else {
        summarized_event(event)
    }
}

/// `serializeRunEventsForStorage`: the `events_json` text for a run's events, every event bounded.
pub(crate) fn serialize_run_events_for_storage(events: &[Js]) -> String {
    let parts: Vec<String> = events
        .iter()
        .map(|event| {
            let json = event.stringify();
            let kind = event.get("kind").and_then(Js::as_str);
            if event.is_record()
                && kind != Some("text")
                && kind != Some("thinking")
                && json.len() > JSON_BUDGET
            {
                bound_persisted_agent_event(event).stringify()
            } else {
                json
            }
        })
        .collect();
    format!("[{}]", parts.join(","))
}
