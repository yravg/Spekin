//! Port of `summarizeRunTimingAnalytics` (run-analytics-observability.ts), the keys a run's status
//! shows. The golden cases come from the engine itself (`tools/parity/timing-golden.mjs`).

use std::collections::{HashMap, HashSet};

use serde_json::{Map, Value};

use super::journal::Record;
use crate::conversations::db::number;

/// A tool call that has no result yet.
struct OpenTool {
    /// Its place in the engine's `Map`: kept when the same id replaces it.
    place: usize,
    /// When it started, perhaps by the producer's clock.
    started: f64,
    /// When the daemon saw it.
    observed: f64,
}

/// What the journal says about the run's tools and artifact writes.
#[derive(Default)]
struct Tools {
    calls: usize,
    /// The sum of every paired call, of every attempt.
    duration: f64,
    /// The spans of the current attempt's calls, as `(start, end)`; an end of `None` is the
    /// engine's `undefined` run end.
    spans: Vec<(f64, Option<f64>)>,
    first_use_at: Option<f64>,
    last_activity_at: Option<f64>,
    write_started_at: Option<f64>,
    write_ended_at: Option<f64>,
    live_artifact_seen: bool,
    /// A result closed an id that two attempts shared.
    ambiguous: bool,
}

/// What the engine's `summarizeRunTimingAnalytics` returns for
/// `{runCreatedAt, runUpdatedAt, analyticsCapturedAt: runUpdatedAt, telemetry, events}`, by its own
/// key names. A key the engine leaves `undefined` is absent. `telemetry` is the run record's
/// `analyticsTelemetry`, when it has one.
pub(crate) fn summarize(
    created_at: Option<f64>,
    updated_at: Option<f64>,
    telemetry: Option<&Value>,
    events: &[Record],
) -> Map<String, Value> {
    // A mark as the record holds it (`None` is `undefined`); anything but an object has none.
    let mark = |key: &str| telemetry.and_then(|marks| marks.get(key));
    // A mark the engine can measure from: `Number.isFinite`.
    let at = |key: &str| finite(mark(key));

    let start = nullish(mark("startChatRunStartedAt"), mark("startRequestedAt"));
    let start_at = finite(start);
    let attempt_start = nullish(mark("attemptStartedAt"), start).map(to_number);
    let tools = scan(events, attempt_start, updated_at);

    let first_model_event_at = match mark("firstModelEventAt") {
        None | Some(Value::Null) => tools.first_use_at.or_else(|| at("firstTokenAt")),
        found => finite(found),
    };
    // The engine's `phaseAnchorFromMarks`: the earliest sign that the model was responding.
    let anchor = ["firstModelResponseAt", "firstModelEventAt", "firstTokenAt"]
        .into_iter()
        .filter_map(|key| at(key).filter(|value| *value >= 0.0))
        .reduce(f64::min);
    let first_visible_at = finite(nullish(mark("firstVisibleOutputAt"), mark("firstTokenAt")));
    let first_write_at = match mark("firstArtifactWriteAt") {
        None | Some(Value::Null) => tools
            .write_ended_at
            .or_else(|| tools.last_activity_at.filter(|_| tools.live_artifact_seen)),
        found => finite(found),
    };

    let mut result = Map::new();
    // `undefined - number` is `NaN`, which JSON writes as `null`.
    let total = match (created_at, updated_at) {
        (Some(created), Some(updated)) => round(at_least_zero(updated - created)),
        _ => f64::NAN,
    };
    result.insert("total_duration_ms".into(), number(total));

    // In the engine's order: the first of two equally long phases is the bottleneck.
    let mut phases: Vec<(&str, f64)> = Vec::new();
    let mut phase = |name: &'static str, key: Option<&str>, from: Option<f64>, to: Option<f64>| {
        if let Some(duration) = duration_between(from, to) {
            if let Some(key) = key {
                result.insert(key.into(), number(duration));
            }
            phases.push((name, duration));
        }
    };
    phase("queued", Some("queue_duration_ms"), created_at, start_at);
    for (name, key, from, to) in [
        (
            "prompt_build",
            "prompt_build_duration_ms",
            "promptBuildStartAt",
            "promptBuildEndAt",
        ),
        (
            "launch_preflight",
            "launch_preflight_duration_ms",
            "launchPreflightStartAt",
            "launchPreflightEndAt",
        ),
        (
            "process_spawn",
            "process_spawn_duration_ms",
            "processSpawnStartedAt",
            "processSpawnedAt",
        ),
        (
            "stdin_write",
            "stdin_write_duration_ms",
            "stdinWriteStartAt",
            "stdinWriteEndAt",
        ),
    ] {
        phase(name, Some(key), at(from), at(to));
    }
    let init_start = nullish(
        mark("stdinWriteEndAt"),
        nullish(mark("modelCallStartAt"), mark("processSpawnedAt")),
    );
    phase("runtime_init", None, finite(init_start), anchor);
    let occupancy = occupancy_within(&tools.spans, anchor, updated_at);
    if let Some(active) = duration_between(anchor, updated_at) {
        phases.push(("stream_output", at_least_zero(active - occupancy)));
    }
    if tools.calls > 0 {
        phases.push(("tool_execution", occupancy));
    }
    // The last two measured phases, after the two pushed by hand.
    let write_end = tools.write_ended_at.or(first_write_at);
    if let Some(duration) = duration_between(tools.write_started_at, write_end) {
        result.insert("artifact_write_duration_ms".into(), number(duration));
        phases.push(("artifact_write", duration));
    }
    if let Some(duration) = duration_between(updated_at, updated_at) {
        phases.push(("finalize", duration));
    }

    for (key, to) in [
        ("time_to_first_model_event_ms", first_model_event_at),
        ("time_to_first_visible_output_ms", first_visible_at),
    ] {
        if let Some(duration) = duration_between(start_at, to) {
            result.insert(key.into(), number(duration));
        }
    }
    if tools.calls > 0 {
        result.insert("tool_duration_ms".into(), number(round(tools.duration)));
    }

    // A journal that lost its first records cannot say which phase was longest.
    let reliable = events.first().is_none_or(|first| first.id == 1.0) && !tools.ambiguous;
    let largest = phases
        .into_iter()
        .reduce(|best, next| if next.1 > best.1 { next } else { best });
    if let Some((name, _)) = largest.filter(|_| reliable) {
        result.insert("bottleneck_phase".into(), name.into());
    }

    // A `null` or text mark counts as measured here: only `undefined` does not.
    let measured = [
        start.is_some(),
        mark("promptBuildStartAt").is_some(),
        mark("promptBuildEndAt").is_some(),
        mark("processSpawnStartedAt").is_some(),
        mark("processSpawnedAt").is_some(),
        mark("modelCallStartAt").is_some(),
        anchor.is_some(),
        updated_at.is_some(),
    ];
    let status = if measured.iter().all(|found| !found) {
        "missing"
    } else if reliable && measured.iter().all(|found| *found) {
        "complete"
    } else {
        "partial"
    };
    result.insert("phase_timing_status".into(), status.into());
    result
}

/// The engine's one pass over the journal, and the closing of the calls still open at the end.
fn scan(events: &[Record], attempt_start: Option<f64>, run_end: Option<f64>) -> Tools {
    let in_current_attempt = |observed: f64| attempt_start.is_none_or(|start| observed >= start);
    let mut tools = Tools::default();
    let mut open: HashMap<&str, OpenTool> = HashMap::new();
    let mut places = 0;
    // A name outlives a replaced opener: only a result or another name removes it.
    let mut names: HashMap<&str, &str> = HashMap::new();
    let mut displaced: HashSet<&str> = HashSet::new();
    let mut seen: HashSet<&str> = HashSet::new();

    for record in events {
        // The engine's `readNumber`: finite and not negative.
        let Some(ts) = record.timestamp.filter(|ts| ts.is_finite() && *ts >= 0.0) else {
            continue;
        };
        let data = &record.data;
        let kind = data.get("type").and_then(Value::as_str);
        let agent = record.event == "agent";
        if record.event == "live_artifact" || (agent && kind == Some("live_artifact")) {
            tools.live_artifact_seen = true;
        }
        if !agent {
            continue;
        }
        let text = |key: &str| data.get(key).and_then(Value::as_str);
        match (kind, text("id"), text("toolUseId")) {
            (Some("tool_use"), Some(id), _) => {
                seen.insert(id);
                let producer_start = finite(data.get("startedAt"));
                let started = producer_start.unwrap_or(ts);
                // A retry starts its ids again: an opener left by an earlier attempt gives way.
                let reused = match (open.get(id), attempt_start) {
                    (Some(prior), Some(start)) => prior.observed < start && ts >= start,
                    _ => false,
                };
                if reused {
                    displaced.insert(id);
                }
                match open.get_mut(id) {
                    Some(prior) if reused => {
                        prior.started = started;
                        prior.observed = ts;
                    }
                    Some(prior) => {
                        if let Some(earlier) = producer_start.filter(|at| *at < prior.started) {
                            prior.started = earlier;
                        }
                    }
                    None => {
                        let tool = OpenTool {
                            place: places,
                            started,
                            observed: ts,
                        };
                        places += 1;
                        open.insert(id, tool);
                    }
                }
                let name = text("name").map(trim).filter(|name| !name.is_empty());
                if let Some(name) = name {
                    names.insert(id, name);
                }
                tools.first_use_at.get_or_insert(started);
                tools.last_activity_at = Some(ts);
                if tools.write_started_at.is_none() && writes_artifact(name) {
                    tools.write_started_at = Some(started);
                }
            }
            (Some("tool_result"), _, Some(id)) => {
                let Some(tool) = open.get(id).filter(|tool| ts >= tool.started) else {
                    continue;
                };
                tools.duration += ts - tool.started;
                tools.ambiguous |= displaced.contains(id);
                if in_current_attempt(tool.observed) {
                    tools.spans.push((tool.started, Some(ts)));
                }
                tools.last_activity_at = Some(ts);
                if tools.write_ended_at.is_none() && writes_artifact(names.get(id).copied()) {
                    tools.write_ended_at = Some(ts);
                }
                open.remove(id);
                names.remove(id);
            }
            _ => {}
        }
    }
    tools.calls = seen.len();

    // A call the run never closed occupied the clock until the run ended.
    let mut left: Vec<OpenTool> = open
        .into_values()
        .filter(|tool| in_current_attempt(tool.observed))
        .collect();
    left.sort_by_key(|tool| tool.place);
    tools
        .spans
        .extend(left.into_iter().map(|tool| (tool.started, run_end)));
    tools
}

/// The engine's `toolOccupancyWithin`: how much of the window some tool was running.
fn occupancy_within(spans: &[(f64, Option<f64>)], from: Option<f64>, to: Option<f64>) -> f64 {
    let (Some(from), Some(to)) = (from, to) else {
        return 0.0;
    };
    if to <= from {
        return 0.0;
    }
    let mut clipped: Vec<(f64, f64)> = spans
        .iter()
        .filter_map(|&(start, end)| {
            let (start, end) = (start.max(from), end?.min(to));
            (end > start).then_some((start, end))
        })
        .collect();
    // Stable, as the engine's sort: spans that start together keep their order.
    clipped.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut total = 0.0;
    let mut cursor = f64::NEG_INFINITY;
    for (start, end) in clipped {
        let start = start.max(cursor);
        if end > start {
            total += end - start;
            cursor = end;
        }
    }
    round(total)
}

/// The engine's `durationBetween`, for marks that are finite numbers or nothing.
fn duration_between(start: Option<f64>, end: Option<f64>) -> Option<f64> {
    let (start, end) = (start?, end?);
    (start.is_finite() && end.is_finite() && end >= start).then(|| round(end - start))
}

/// JavaScript's `Math.round`: a half goes up.
fn round(value: f64) -> f64 {
    let floor = value.floor();
    if value - floor >= 0.5 {
        floor + 1.0
    } else {
        floor
    }
}

/// `Math.max(0, value)`, which keeps `NaN` (`f64::max` would drop it).
fn at_least_zero(value: f64) -> f64 {
    if value < 0.0 { 0.0 } else { value }
}

/// JavaScript's `first ?? second`.
fn nullish<'a>(first: Option<&'a Value>, second: Option<&'a Value>) -> Option<&'a Value> {
    match first {
        None | Some(Value::Null) => second,
        found => found,
    }
}

/// The value when `Number.isFinite` takes it.
fn finite(value: Option<&Value>) -> Option<f64> {
    value
        .and_then(Value::as_f64)
        .filter(|value| value.is_finite())
}

/// JavaScript's `Number(value)`, which `<` and `>=` apply to a mark that is not a number.
fn to_number(value: &Value) -> f64 {
    match value {
        Value::Null => 0.0,
        Value::Bool(flag) => f64::from(u8::from(*flag)),
        Value::Number(found) => found.as_f64().unwrap_or(f64::NAN),
        Value::String(text) => text_to_number(text),
        // A list is compared as its items joined by commas.
        Value::Array(items) => match items.as_slice() {
            [] | [Value::Null] => 0.0,
            [Value::Bool(_)] => f64::NAN,
            [only] => to_number(only),
            _ => f64::NAN,
        },
        Value::Object(_) => f64::NAN,
    }
}

/// `Number(text)`.
fn text_to_number(text: &str) -> f64 {
    let text = trim(text);
    if text.is_empty() {
        return 0.0;
    }
    for (prefix, radix) in [("0x", 16), ("0o", 8), ("0b", 2)] {
        if text
            .get(..2)
            .is_some_and(|start| start.eq_ignore_ascii_case(prefix))
        {
            let digits = &text[2..];
            if digits.is_empty() {
                return f64::NAN;
            }
            return digits
                .chars()
                .try_fold(0.0, |sum, digit| {
                    Some(sum * f64::from(radix) + f64::from(digit.to_digit(radix)?))
                })
                .unwrap_or(f64::NAN);
        }
    }
    match text {
        "Infinity" | "+Infinity" => f64::INFINITY,
        "-Infinity" => f64::NEG_INFINITY,
        // Rust also reads `inf` and `nan`, which JavaScript does not.
        _ if text
            .chars()
            .all(|c| c.is_ascii_digit() || matches!(c, '.' | 'e' | 'E' | '+' | '-')) =>
        {
            text.parse().unwrap_or(f64::NAN)
        }
        _ => f64::NAN,
    }
}

/// JavaScript's `text.trim()`: unlike Rust's, it takes U+FEFF and leaves U+0085.
fn trim(text: &str) -> &str {
    text.trim_matches(|c: char| c == '\u{feff}' || (c.is_whitespace() && c != '\u{85}'))
}

/// Whether a tool of this name writes an artifact.
fn writes_artifact(name: Option<&str>) -> bool {
    matches!(name, Some("Write" | "Edit" | "MultiEdit"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn records(events: &Value) -> Vec<Record> {
        events
            .as_array()
            .expect("events")
            .iter()
            .map(|event| Record {
                id: event["id"].as_f64().expect("id"),
                event: event["event"].as_str().expect("event").to_owned(),
                data: event.get("data").cloned().unwrap_or(Value::Null),
                raw: None,
                timestamp: event.get("timestamp").and_then(Value::as_f64),
            })
            .collect()
    }

    fn same(found: Option<&Value>, expected: Option<&Value>) -> bool {
        match (found, expected) {
            (Some(Value::Number(a)), Some(Value::Number(b))) => a.as_f64() == b.as_f64(),
            (a, b) => a == b,
        }
    }

    #[test]
    fn every_golden_case_matches_the_engine() {
        let golden: Value =
            serde_json::from_str(include_str!("golden/timing.json")).expect("golden");
        let cases = golden["cases"].as_array().expect("cases");
        assert!(cases.len() >= 60);
        let mut failures = Vec::new();
        for case in cases {
            let input = &case["input"];
            let found = summarize(
                input.get("runCreatedAt").and_then(Value::as_f64),
                input.get("runUpdatedAt").and_then(Value::as_f64),
                input.get("telemetry"),
                &records(&input["events"]),
            );
            let expected = case["expected"].as_object().expect("expected");
            let extra = found.keys().filter(|key| !expected.contains_key(*key));
            for key in expected.keys().chain(extra) {
                if !same(found.get(key), expected.get(key)) {
                    failures.push(format!(
                        "{}: {key}: found {:?}, the engine gives {:?}",
                        case["name"],
                        found.get(key),
                        expected.get(key)
                    ));
                }
            }
        }
        assert!(
            failures.is_empty(),
            "{} differences:\n{}",
            failures.len(),
            failures[..failures.len().min(40)].join("\n")
        );
    }
}
