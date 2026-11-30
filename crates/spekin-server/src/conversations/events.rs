//! A message's run events as the engine keeps and shows them: adjacent deltas folded, payloads
//! held under the engine's size budget, protocol markers kept out of the text.
//!
//! Ported from the OpenDesign daemon and contracts (Apache-2.0, copyright the OpenDesign authors;
//! see NOTICE): apps/daemon/src/db.ts, runtimes/run-event-payload-budget.ts,
//! artifacts/text-suppression.ts and the marker modules of packages/contracts.

use std::sync::OnceLock;

use regex::Regex;
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};

/// The largest UTF-8 size of one stored event's JSON.
const EVENT_BUDGET: usize = 64 * 1024;
/// What a string is shortened to when its event is over the budget, halved as needed.
const STRING_BUDGET: usize = 16 * 1024;
const MIN_STRING_BUDGET: usize = 256;
const SUMMARY_SCALAR_MAX: usize = 1024;
const OMIT_FIELD_MIN: usize = 512;
const MAX_DEPTH: usize = 64;
/// How far back, in UTF-16 units, a protocol tail may reach across text events.
const TAIL_LOOKBACK: usize = 512;

fn pattern(cell: &'static OnceLock<Regex>, source: &str) -> &'static Regex {
    cell.get_or_init(|| Regex::new(source).expect("a fixed pattern"))
}

fn kind(event: &Value) -> &str {
    event.get("kind").and_then(Value::as_str).unwrap_or("")
}

/// A `text` or `thinking` event with its text: the deltas that fold into one.
fn delta(event: &Value) -> Option<(&str, &str)> {
    let kind = kind(event);
    let text = event.get("text")?.as_str()?;
    matches!(kind, "text" | "thinking").then_some((kind, text))
}

/// Add `event`'s text to `last` when both are deltas of the same kind.
fn folded(last: Option<&mut Value>, event: &Value) -> bool {
    let (Some(last), Some((kind_in, more))) = (last, delta(event)) else {
        return false;
    };
    if kind(last) != kind_in {
        return false;
    }
    match last.get_mut("text") {
        Some(Value::String(text)) => {
            text.push_str(more);
            true
        }
        _ => false,
    }
}

fn is_todo_tool(event: &Value) -> bool {
    static NAME: OnceLock<Regex> = OnceLock::new();
    let name = pattern(
        &NAME,
        r"(?i)^(?:todowrite|todo_write|update_plan|write_todos)$|(?:^|__)todo_?write$",
    );
    kind(event) == "tool_use"
        && event
            .get("name")
            .and_then(Value::as_str)
            .is_some_and(|n| name.is_match(n))
}

/// `compactAdjacentMessageAgentEvents`: adjacent deltas joined, and a repeated to-do snapshot
/// kept once.
pub(crate) fn compact(incoming: &[Value]) -> Vec<Value> {
    let mut events: Vec<Value> = Vec::with_capacity(incoming.len());
    for event in incoming {
        if folded(events.last_mut(), event) {
            continue;
        }
        if let Some(last) = events.last()
            && is_todo_tool(last)
            && is_todo_tool(event)
            && last.get("id") == event.get("id")
            && last.get("name") == event.get("name")
            && last == event
        {
            continue;
        }
        events.push(event.clone());
    }
    events
}

/// `mergeMessageAgentEvents`: a batch of the run added to the events so far.
pub(crate) fn merge(existing: &[Value], incoming: &[Value]) -> Vec<Value> {
    let mut events = compact(existing);
    for event in incoming {
        if kind(event).is_empty() {
            continue;
        }
        if folded(events.last_mut(), event) {
            continue;
        }
        if delta(event).is_none() && events.last() == Some(event) {
            continue;
        }
        events.push(event.clone());
    }
    events
}

/// The text of a run's delta without the turn's protocol markers.
pub(crate) fn without_markers(text: &str) -> String {
    static DONE: OnceLock<Regex> = OnceLock::new();
    static NEXT: OnceLock<Regex> = OnceLock::new();
    static NEXT_TRAIL: OnceLock<Regex> = OnceLock::new();
    static FOCUS: OnceLock<Regex> = OnceLock::new();
    if !text.contains('<') {
        return text.to_owned();
    }
    let text = pattern(&DONE, r"(?i)<od-done(?-u:\b)[^>]*>").replace_all(text, "");
    let text = if text.contains('<') {
        let stripped = pattern(
            &NEXT,
            r"(?i)<od-next(?-u:\b)[^>]*>[\s\S]*?</od-next\s*>|</?od-next(?-u:\b)[^>]*>",
        )
        .replace_all(&text, "");
        pattern(&NEXT_TRAIL, r"[ \t]*(?:\r?\n[ \t]*)+$")
            .replace(&stripped, "")
            .into_owned()
    } else {
        text.into_owned()
    };
    pattern(&FOCUS, r"(?i)</?od-focus(?-u:\b)[^>]*>")
        .replace_all(&text, "")
        .into_owned()
}

/// `scrubDsmlToolProtocolTail`: one agent's closing tags, only at the very end of the text.
pub(crate) fn without_protocol_tail(text: &str) -> String {
    static TAIL: OnceLock<Regex> = OnceLock::new();
    pattern(
        &TAIL,
        r"(?i)</\s*(?:[|｜]\s*){2}DSML\s*(?:[|｜]\s*){2}parameter\s*>\s*</\s*(?:[|｜]\s*){2}DSML\s*(?:[|｜]\s*){2}invoke\s*>\s*</\s*(?:[|｜]\s*){2}DSML\s*(?:[|｜]\s*){2}tool_calls\s*>\s*$",
    )
    .replace(text, "")
    .into_owned()
}

fn utf16(text: &str) -> usize {
    text.encode_utf16().count()
}

/// The start of `text`, at most `units` UTF-16 units, as JavaScript's `slice` counts.
pub(crate) fn head(text: &str, units: usize) -> &str {
    let mut count = 0;
    for (at, c) in text.char_indices() {
        count += c.len_utf16();
        if count > units {
            return &text[..at];
        }
    }
    text
}

fn tail(text: &str, units: usize) -> &str {
    let mut count = 0;
    for (at, c) in text.char_indices().rev() {
        count += c.len_utf16();
        if count > units {
            return &text[at + c.len_utf8()..];
        }
    }
    text
}

fn event_text(event: &Value) -> Option<&str> {
    (kind(event) == "text").then(|| event.get("text")?.as_str())?
}

/// The same tail, spread over the last text events of an assistant's message.
pub(crate) fn without_protocol_tail_in(mut events: Vec<Value>) -> Vec<Value> {
    let mut suffix = String::new();
    for text in events.iter().rev().filter_map(event_text) {
        let room = TAIL_LOOKBACK.saturating_sub(utf16(&suffix));
        if room == 0 {
            break;
        }
        suffix.insert_str(0, tail(text, room));
    }
    let mut remove = utf16(&suffix) - utf16(&without_protocol_tail(&suffix));
    let mut emptied = Vec::new();
    for (index, event) in events.iter_mut().enumerate().rev() {
        if remove == 0 {
            break;
        }
        let Some(text) = event_text(event) else {
            continue;
        };
        let length = utf16(text);
        if remove >= length {
            remove -= length;
            emptied.push(index);
            continue;
        }
        let kept = head(text, length - remove).to_owned();
        event["text"] = Value::from(kept);
        remove = 0;
    }
    // Collected from the end, so each removal leaves the earlier indexes right.
    for index in emptied {
        events.remove(index);
    }
    events
}

// ---- The size budget ----

fn json_text(value: &Value) -> String {
    value.to_string()
}

fn fits(event: &Value) -> bool {
    json_text(event).len() <= EVENT_BUDGET
}

fn digest(text: &str) -> String {
    Sha256::digest(text.as_bytes())
        .iter()
        .take(6)
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn marker(original: usize, omitted: usize, digest: &str) -> String {
    format!("\n…[open-design: truncated {omitted} of {original} bytes, sha256 {digest}]…\n")
}

fn omitted_field(text: &str) -> String {
    format!(
        "[open-design: omitted {} bytes of full content, sha256 {}]",
        text.len(),
        digest(text)
    )
}

/// The head and tail of a string over `budget` bytes, with what was cut named between them.
fn truncated(text: &str, budget: usize) -> String {
    let original = text.len();
    if original <= budget {
        return text.to_owned();
    }
    let digest = digest(text);
    let keep = budget.saturating_sub(marker(original, original, &digest).len());
    let mut head_end = keep.div_ceil(2);
    while head_end > 0 && !text.is_char_boundary(head_end) {
        head_end -= 1;
    }
    let mut tail_start = original - (keep - keep.div_ceil(2));
    while tail_start < original && !text.is_char_boundary(tail_start) {
        tail_start += 1;
    }
    let tail_start = tail_start.max(head_end);
    format!(
        "{}{}{}",
        &text[..head_end],
        marker(original, tail_start - head_end, &digest),
        &text[tail_start..]
    )
}

fn cap_strings(value: &Value, budget: usize, depth: usize) -> Value {
    match value {
        Value::String(text) => Value::from(truncated(text, budget)),
        _ if depth >= MAX_DEPTH => value.clone(),
        Value::Array(list) => list
            .iter()
            .map(|v| cap_strings(v, budget, depth + 1))
            .collect(),
        Value::Object(map) => Value::Object(
            map.iter()
                .map(|(k, v)| (k.clone(), cap_strings(v, budget, depth + 1)))
                .collect(),
        ),
        _ => value.clone(),
    }
}

fn string_budgets() -> impl Iterator<Item = usize> {
    std::iter::successors(Some(STRING_BUDGET), |b| Some(b / 2))
        .take_while(|b| *b >= MIN_STRING_BUDGET)
}

/// The small fields of a record, up to half the budget, after what is already kept.
fn summary(value: Option<&Value>, mut kept: Map<String, Value>) -> Map<String, Value> {
    let mut bytes = json_text(&Value::Object(kept.clone())).len();
    let Some(Value::Object(map)) = value else {
        return kept;
    };
    for (key, entry) in map {
        if kept.contains_key(key) {
            continue;
        }
        let small = match entry {
            Value::String(text) => text.len() <= SUMMARY_SCALAR_MAX,
            Value::Number(_) | Value::Bool(_) | Value::Null => true,
            _ => false,
        };
        if !small {
            continue;
        }
        let entry_bytes = json_text(&json!({ key: entry })).len();
        if bytes + entry_bytes > EVENT_BUDGET / 2 {
            break;
        }
        kept.insert(key.clone(), entry.clone());
        bytes += entry_bytes;
    }
    kept
}

fn with_truncation(mut event: Map<String, Value>, original: usize) -> Value {
    let previous = event
        .get("truncated")
        .and_then(|t| t.get("originalBytes"))
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let original = previous.max(original as u64);
    event.insert("truncated".into(), json!({ "originalBytes": original }));
    Value::Object(event)
}

/// The line counts of a Write or Edit row, taken before its text is shortened.
fn with_diff_stat(name: &str, original: Option<&Value>, shortened: Value) -> Value {
    let (Some(Value::Object(original)), Value::Object(mut short)) = (original, shortened.clone())
    else {
        return shortened;
    };
    if original.contains_key("od_diff_stat") {
        return shortened;
    }
    let lines = |text: &str| text.split('\n').count();
    let text = |key: &str| original.get(key).and_then(Value::as_str);
    let tool = name.to_lowercase();
    let stat = if let ("write" | "write_file", Some(content)) = (tool.as_str(), text("content")) {
        if short.get("content") == original.get("content") {
            return shortened;
        }
        json!({"added": lines(content), "removed": 0})
    } else if let ("edit", Some(old)) = (tool.as_str(), text("old_string")) {
        if short.get("old_string") == original.get("old_string")
            && short.get("new_string") == original.get("new_string")
        {
            return shortened;
        }
        json!({"added": lines(text("new_string").unwrap_or("")), "removed": lines(old)})
    } else {
        return shortened;
    };
    short.insert("od_diff_stat".into(), stat);
    Value::Object(short)
}

fn bound_tool_use(event: &Map<String, Value>) -> Value {
    let input = event.get("input");
    let input_json = input.map_or_else(|| "null".to_owned(), json_text);
    let name = event.get("name").and_then(Value::as_str).unwrap_or("");
    for budget in string_budgets() {
        let mut candidate = event.clone();
        if let Some(input) = input {
            let short = cap_strings(input, budget, 0);
            candidate.insert("input".into(), with_diff_stat(name, Some(input), short));
        }
        let candidate = with_truncation(candidate, input_json.len());
        if fits(&candidate) {
            return candidate;
        }
    }
    let mut kept = Map::new();
    if let Some(stat) = with_diff_stat(name, input, json!({})).get("od_diff_stat") {
        kept.insert("od_diff_stat".into(), stat.clone());
    }
    kept.insert(
        "od_truncated_input".into(),
        Value::from(omitted_field(&input_json)),
    );
    let mut bounded = event.clone();
    bounded.insert("input".into(), Value::Object(summary(input, kept)));
    with_truncation(bounded, input_json.len())
}

/// A string, or what JavaScript's `String(value ?? '')` makes of the rest.
fn as_string(value: Option<&Value>) -> String {
    match value {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(text)) => text.clone(),
        Some(other) => other.to_string(),
    }
}

fn bound_tool_result(event: &Map<String, Value>) -> Value {
    let content = as_string(event.get("content"));
    let mut candidate = Value::Object(event.clone());
    for budget in string_budgets() {
        let mut shorter = event.clone();
        shorter.insert("content".into(), Value::from(truncated(&content, budget)));
        candidate = with_truncation(shorter, content.len());
        if fits(&candidate) {
            break;
        }
    }
    candidate
}

/// A stdout line no parser knew: cursor-agent's full file copies go first, then long strings.
fn bound_line(line: &str) -> (String, Option<usize>) {
    if fits(&json!({"kind": "raw", "line": line})) {
        return (line.to_owned(), None);
    }
    let original = line.len();
    let line_fits = |candidate: &str| {
        fits(&json!({"kind": "raw", "line": candidate, "truncated": {"originalBytes": original}}))
    };
    let first = line.trim_start().chars().next();
    if matches!(first, Some('{' | '['))
        && let Ok(mut structured) = serde_json::from_str::<Value>(line)
    {
        omit_full_files(&mut structured);
        for budget in string_budgets() {
            let candidate = json_text(&cap_strings(&structured, budget, 0));
            if line_fits(&candidate) {
                return (candidate, Some(original));
            }
        }
    }
    for budget in string_budgets() {
        let candidate = truncated(line, budget);
        if line_fits(&candidate) || budget == MIN_STRING_BUDGET {
            return (candidate, Some(original));
        }
    }
    (truncated(line, MIN_STRING_BUDGET), Some(original))
}

fn omit_full_files(line: &mut Value) {
    if line.get("type").and_then(Value::as_str) != Some("tool_call") {
        return;
    }
    let Some(Value::Object(calls)) = line.get_mut("tool_call") else {
        return;
    };
    for (name, call) in calls {
        let Some(Value::Object(success)) = call.pointer_mut("/result/success") else {
            continue;
        };
        let mut fields = vec!["beforeFullFileContent", "afterFullFileContent"];
        if name == "readToolCall" {
            fields.push("content");
        }
        for field in fields {
            let Some(Value::String(text)) = success.get(field) else {
                continue;
            };
            if text.len() >= OMIT_FIELD_MIN {
                let note = omitted_field(text);
                success.insert(field.into(), Value::from(note));
            }
        }
    }
}

fn bound_generic(event: &Map<String, Value>) -> Value {
    let whole = Value::Object(event.clone());
    let original = json_text(&whole).len();
    for budget in string_budgets() {
        let Value::Object(mut short) = cap_strings(&whole, budget, 0) else {
            break;
        };
        if let Some(kind) = event.get("kind") {
            short.insert("kind".into(), kind.clone());
        }
        let candidate = with_truncation(short, original);
        if fits(&candidate) {
            return candidate;
        }
    }
    summarized(event)
}

fn summarized(event: &Map<String, Value>) -> Value {
    let whole = Value::Object(event.clone());
    let original = json_text(&whole).len();
    let kept = Map::from_iter(
        event
            .get("kind")
            .map(|kind| ("kind".to_owned(), kind.clone())),
    );
    with_truncation(summary(Some(&whole), kept), original)
}

/// `boundPersistedAgentEvent`: unchanged when it fits or is the answer's own text, otherwise
/// shortened until it fits.
pub(crate) fn bounded(event: Value) -> Value {
    let Value::Object(map) = &event else {
        return event;
    };
    if matches!(kind(&event), "text" | "thinking") || fits(&event) {
        return event;
    }
    let short = match kind(&event) {
        "raw" => {
            let line = as_string(map.get("line"));
            let (short, original) = bound_line(&line);
            let mut bounded = map.clone();
            bounded.insert("line".into(), Value::from(short));
            with_truncation(bounded, original.unwrap_or(line.len()))
        }
        "tool_result" => bound_tool_result(map),
        "tool_use" => bound_tool_use(map),
        _ => bound_generic(map),
    };
    if fits(&short) { short } else { summarized(map) }
}

/// The `events_json` text of a list of events, every event within the budget.
pub(crate) fn for_storage(events: &[Value]) -> String {
    let parts: Vec<String> = events
        .iter()
        .map(|event| {
            let text = json_text(event);
            if text.len() <= EVENT_BUDGET {
                text
            } else {
                json_text(&bounded(event.clone()))
            }
        })
        .collect();
    format!("[{}]", parts.join(","))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn markers_leave_the_stored_text_of_a_batch() {
        let text =
            "Ready<od-done key=\"abcd1234\"/> now\n<od-next key=\"abcd1234\" value=\"x\"/>\n";
        assert_eq!(without_markers(text), "Ready now");
        assert_eq!(
            without_markers("a<od-focus open=\"x.html\"/>b <br>"),
            "ab <br>"
        );
    }

    #[test]
    fn a_long_result_is_cut_in_the_middle_and_says_so() {
        let long = "Meranti ".repeat(10_000);
        let event = bounded(json!({"kind": "tool_result", "toolUseId": "t", "content": long}));
        let content = event["content"].as_str().expect("content");
        assert!(content.len() <= STRING_BUDGET, "{}", content.len());
        assert!(content.contains("[open-design: truncated "));
        assert_eq!(event["truncated"]["originalBytes"], 80_000);
        assert_eq!(event["toolUseId"], "t");
        // Bounding it again changes nothing.
        assert_eq!(bounded(event.clone()), event);
    }

    #[test]
    fn a_record_too_wide_to_shorten_is_summarized() {
        let wide: Map<String, Value> = (0..9000)
            .map(|i| (format!("berth{i:05}"), json!(i)))
            .collect();
        let event = bounded(json!({"kind": "tool_use", "id": "w", "name": "Plan", "input": wide}));
        assert!(fits(&event));
        assert!(
            event["input"]["od_truncated_input"]
                .as_str()
                .is_some_and(|note| note.starts_with("[open-design: omitted "))
        );
    }
}
