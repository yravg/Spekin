//! Port of `scanRunEventsForUsageAnalytics` (run-analytics-observability.ts), the keys a run's
//! status shows (OD-B8). The engine's other keys (total, output, model name, …) are not worked out;
//! output and total counts are read only where they decide which frames count.

use std::collections::HashSet;

use serde_json::{Map, Value};

use super::journal::Record;
use crate::conversations::db::number;

/// Which provider's naming the cache figures came in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CacheSource {
    Anthropic,
    OpenAi,
}

/// The figures of one usage frame, or of several merged.
#[derive(Debug, Clone, Copy, Default)]
struct Usage {
    input: Option<f64>,
    output: Option<f64>,
    thought: Option<f64>,
    cache_read: Option<f64>,
    cache_creation: Option<f64>,
    /// `None` is the engine's `unavailable`.
    source: Option<CacheSource>,
}

impl Usage {
    /// Takes from an older frame only what is still missing.
    fn fill_from(&mut self, older: Usage) {
        self.input = self.input.or(older.input);
        self.output = self.output.or(older.output);
        self.thought = self.thought.or(older.thought);
        self.cache_read = self.cache_read.or(older.cache_read);
        self.cache_creation = self.cache_creation.or(older.cache_creation);
        self.source = self.source.or(older.source);
    }

    /// Whether no older frame is read any more: input, output and both cache counters are known.
    fn complete(&self) -> bool {
        self.input.is_some()
            && self.output.is_some()
            && self.cache_read.is_some()
            && self.cache_creation.is_some()
    }

    /// The whole prompt and the part of it not served from cache. Anthropic's input leaves the
    /// cache out; the others' holds it, unless the read is larger than the input.
    fn effective_and_uncached(&self) -> (Option<f64>, Option<f64>) {
        let Some(input) = self.input else {
            return (None, None);
        };
        let read = self.cache_read.unwrap_or(0.0);
        let openai = self.source == Some(CacheSource::OpenAi);
        let additive = self.source == Some(CacheSource::Anthropic)
            || (openai && self.cache_read.is_some() && read > input);
        if additive {
            let effective = input + read + self.cache_creation.unwrap_or(0.0);
            return (Some(effective), Some(input));
        }
        let uncached = self
            .cache_read
            .filter(|_| openai)
            .map(|read| (input - read).max(0.0));
        (Some(input), uncached)
    }

    /// The cache read as a share of the whole prompt.
    fn hit_ratio(&self) -> Option<f64> {
        let effective = self
            .effective_and_uncached()
            .0
            .filter(|total| *total > 0.0)?;
        Some(self.cache_read? / effective)
    }
}

/// A figure: a number, finite and not below zero.
fn figure(value: Option<&Value>) -> Option<f64> {
    value?
        .as_f64()
        .filter(|found| found.is_finite() && *found >= 0.0)
}

/// The first of these names that holds a figure.
fn first_figure(usage: &Value, names: &[&str]) -> Option<f64> {
    names.iter().find_map(|name| figure(usage.get(name)))
}

fn nested_figure(usage: &Value, outer: &str, inner: &str) -> Option<f64> {
    figure(usage.get(outer).and_then(|found| found.get(inner)))
}

/// `extractUsageCacheFields`: every name each runtime uses, in the engine's order.
fn read_usage(usage: &Value) -> Usage {
    let anthropic_read = first_figure(usage, &["cache_read_input_tokens", "cacheReadInputTokens"]);
    let other_read = first_figure(
        usage,
        &[
            "cached_input_tokens",
            "cache_read_tokens",
            "cached_read_tokens",
            "cachedReadTokens",
        ],
    );
    let openai_read = nested_figure(usage, "prompt_tokens_details", "cached_tokens");
    let anthropic_creation = first_figure(
        usage,
        &[
            "cache_creation_input_tokens",
            "cache_write_input_tokens",
            "cacheCreationInputTokens",
        ],
    )
    .or_else(|| nested_figure(usage, "cache_creation", "input_tokens"));
    let other_creation = first_figure(
        usage,
        &[
            "cached_write_tokens",
            "cachedWriteTokens",
            "cache_creation_tokens",
            "cacheCreationTokens",
        ],
    );
    let source = if anthropic_read.is_some() || anthropic_creation.is_some() {
        Some(CacheSource::Anthropic)
    } else if other_read.or(other_creation).or(openai_read).is_some() {
        Some(CacheSource::OpenAi)
    } else {
        None
    };
    Usage {
        input: first_figure(usage, &["input_tokens", "prompt_tokens", "inputTokens"]),
        output: first_figure(
            usage,
            &["output_tokens", "completion_tokens", "outputTokens"],
        ),
        thought: first_figure(
            usage,
            &[
                "thought_tokens",
                "thoughtTokens",
                "reasoning_tokens",
                "reasoning_output_tokens",
            ],
        ),
        cache_read: anthropic_read.or(other_read).or(openai_read),
        cache_creation: anthropic_creation.or(other_creation),
        source,
    }
}

/// JavaScript's truthiness.
fn truthy(value: &Value) -> bool {
    match value {
        Value::Null => false,
        Value::Bool(found) => *found,
        Value::Number(found) => found.as_f64() != Some(0.0),
        Value::String(found) => !found.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    }
}

/// JavaScript's `===` on two values parsed apart: a list or an object equals no other.
fn strictly_equal(one: &Value, other: &Value) -> bool {
    match (one, other) {
        (Value::Bool(one), Value::Bool(other)) => one == other,
        (Value::Number(one), Value::Number(other)) => one.as_f64() == other.as_f64(),
        (Value::String(one), Value::String(other)) => one == other,
        _ => false,
    }
}

/// The data of an `agent` event of this type.
fn agent_data<'a>(record: &'a Record, kind: &str) -> Option<&'a Value> {
    let found = record.data.get("type").and_then(Value::as_str);
    (record.event == "agent" && found == Some(kind)).then_some(&record.data)
}

/// The figures of a usage event: its `usage`, else its `modelUsage`, whichever is first an object
/// or a list. `None` for any other event.
fn usage_frame(record: &Record) -> Option<Usage> {
    let data = agent_data(record, "usage")?;
    ["usage", "modelUsage"]
        .iter()
        .filter_map(|name| data.get(name))
        .find(|found| found.is_object() || found.is_array())
        .map(read_usage)
}

/// The places of session-cumulative totals that are lower than one already seen in their session:
/// a duplicate or late notice.
fn stale_totals(events: &[Record]) -> HashSet<usize> {
    let mut stale = HashSet::new();
    let mut greatest = -1.0;
    let mut session: Option<&Value> = None;
    for (at, record) in events.iter().enumerate() {
        if let Some(id) = agent_data(record, "status")
            .and_then(|data| data.get("sessionId"))
            .filter(|id| truthy(id))
            && !session.is_some_and(|known| strictly_equal(known, id))
        {
            session = Some(id);
            greatest = -1.0;
        }
        let total = agent_data(record, "usage")
            .filter(|data| {
                data.get("usageScope").and_then(Value::as_str) == Some("sessionCumulative")
            })
            .and_then(|data| data.get("usage"))
            .and_then(|usage| first_figure(usage, &["total_tokens", "totalTokens"]));
        match total {
            Some(total) if total < greatest => {
                stale.insert(at);
            }
            Some(total) => greatest = total,
            None => {}
        }
    }
    stale
}

/// The last figures: newest frame first, older ones filling the gaps.
fn last_usage(events: &[Record]) -> Usage {
    let stale = stale_totals(events);
    let mut last = Usage::default();
    for (at, record) in events.iter().enumerate().rev() {
        if stale.contains(&at) {
            continue;
        }
        if let Some(frame) = usage_frame(record) {
            last.fill_from(frame);
            if last.complete() {
                break;
            }
        }
    }
    last
}

/// OD-B14: the scan's `total_tokens` for a claude run, whose usage frames carry no provider total:
/// the effective input plus the output (`scanRunEventsForUsageAnalytics`, the devloop rows'
/// `tokens_used`).
pub(crate) fn total_tokens(events: &[Record]) -> Option<f64> {
    let last = last_usage(events);
    let (effective, _) = last.effective_and_uncached();
    Some(effective? + last.output?)
}

/// What the engine's `scanRunEventsForUsageAnalytics(events, requestedModel, 0)` returns, by its own
/// key names. A key the engine leaves `undefined` is absent. The requested model changes none of
/// these keys: in the engine it only decides how far back the model's name is looked for.
pub(crate) fn scan(events: &[Record], _requested_model: Option<&str>) -> Map<String, Value> {
    let last = last_usage(events);
    // The opening model call: the first usage frame alone, stale or not.
    let first = events.iter().find_map(usage_frame).unwrap_or_default();

    let (effective, uncached) = last.effective_and_uncached();
    let first_call_read = first.input.and(first.cache_read);
    let source = match last.source {
        Some(CacheSource::Anthropic) => "anthropic",
        Some(CacheSource::OpenAi) => "openai",
        None => "unavailable",
    };
    let figures = [
        ("input_tokens_effective", effective),
        ("cache_read_input_tokens", last.cache_read),
        ("cache_creation_input_tokens", last.cache_creation),
        ("uncached_input_tokens", uncached),
        ("cache_hit_ratio", last.hit_ratio()),
        ("first_call_input_tokens", first.input),
        ("first_call_cache_read_input_tokens", first_call_read),
        ("first_call_cache_hit_ratio", first.hit_ratio()),
        ("thought_tokens", last.thought),
    ];
    let mut found: Map<String, Value> = figures
        .into_iter()
        .filter_map(|(key, value)| Some((key.to_owned(), number(value?))))
        .collect();
    found.insert("cache_token_source".to_owned(), Value::from(source));
    found
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use serde::Deserialize;
    use serde_json::value::RawValue;

    use super::super::journal;
    use super::*;

    /// `tools/parity/usage-golden.mjs` writes it from the engine's own answers.
    const GOLDEN: &str = include_str!("golden/usage.json");

    #[derive(Deserialize)]
    struct Golden<'a> {
        #[serde(borrow)]
        cases: Vec<Case<'a>>,
    }

    #[derive(Deserialize)]
    struct Case<'a> {
        name: String,
        #[serde(borrow)]
        input: Vec<&'a RawValue>,
        #[serde(borrow)]
        expected: BTreeMap<String, &'a RawValue>,
    }

    /// Whether a value is the one the engine wrote. A number is read from its text by the standard
    /// library, which rounds correctly; serde_json's own reading may be one step off.
    fn same(expected: &str, actual: &Value) -> bool {
        match expected.parse::<f64>() {
            Ok(number) => actual.as_f64() == Some(number),
            Err(_) => serde_json::from_str::<Value>(expected).is_ok_and(|value| value == *actual),
        }
    }

    #[test]
    fn golden_cases_match_the_engine() {
        let golden: Golden<'_> = serde_json::from_str(GOLDEN).expect("golden file");
        assert!(golden.cases.len() >= 60, "{} cases", golden.cases.len());
        let mut failures = Vec::new();
        for case in &golden.cases {
            let lines: Vec<&str> = case.input.iter().map(|event| event.get()).collect();
            let events = journal::parse(&lines.join("\n"));
            assert_eq!(events.len(), lines.len(), "{}: events lost", case.name);
            for model in [None, Some("default"), Some("model-a")] {
                let actual = scan(&events, model);
                for (key, expected) in &case.expected {
                    match actual.get(key) {
                        Some(value) if same(expected.get(), value) => {}
                        found => failures.push(format!(
                            "{}: {key}: expected {}, found {found:?}",
                            case.name,
                            expected.get()
                        )),
                    }
                }
                for key in actual.keys() {
                    if !case.expected.contains_key(key) {
                        failures.push(format!("{}: {key}: not expected", case.name));
                    }
                }
            }
        }
        assert!(
            failures.is_empty(),
            "{} differences, first:\n{}",
            failures.len(),
            failures[..failures.len().min(20)].join("\n")
        );
    }
}
