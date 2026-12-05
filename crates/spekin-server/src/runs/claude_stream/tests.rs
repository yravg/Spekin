//! The golden test: `tools/parity/claude-stream-golden.mjs` writes the daemon's own answers
//! (stream events, tool timing stamps, bounded events, stored run JSON) and this replays every case
//! through the port, comparing `JSON.stringify` text byte for byte.

use base64::Engine as _;
use serde::Deserialize;
use serde_json::value::RawValue;
use sha2::{Digest, Sha256};

use super::json;
use super::{
    ClaudeStream, Options, bound_persisted_agent_event, serialize_run_events_for_storage,
    stamp_tool_timing,
};
use crate::runs::js::Js;

/// `tools/parity/claude-stream-golden.mjs` writes it from the engine's own answers.
const GOLDEN: &str = include_str!("../golden/claude_stream.json");
/// The fake clock's start: chunk `i` is fed at `BASE + i`, `flush()` runs at `BASE + chunks`.
const BASE: f64 = 1_700_000_000_000.0;

#[derive(Deserialize)]
struct Golden<'a> {
    #[serde(borrow)]
    inputs: Vec<&'a RawValue>,
    #[serde(borrow)]
    stream: Vec<StreamCase<'a>>,
    #[serde(borrow)]
    timing: Vec<TimingCase<'a>>,
    #[serde(borrow)]
    budget: Vec<BudgetCase<'a>>,
    #[serde(borrow)]
    storage: Vec<StorageCase<'a>>,
}

#[derive(Deserialize)]
struct StreamCase<'a> {
    name: String,
    input: usize,
    cuts: Vec<usize>,
    suppress: bool,
    #[serde(borrow)]
    events: Vec<&'a RawValue>,
}

#[derive(Deserialize)]
struct TimingCase<'a> {
    name: String,
    #[serde(borrow)]
    event: &'a RawValue,
    now: f64,
    #[serde(borrow)]
    expected: &'a RawValue,
}

#[derive(Deserialize)]
struct BudgetCase<'a> {
    name: String,
    #[serde(borrow)]
    event: &'a RawValue,
    #[serde(borrow)]
    expected: Option<&'a RawValue>,
    sha: Option<String>,
    bytes: Option<usize>,
}

#[derive(Deserialize)]
struct StorageCase<'a> {
    name: String,
    #[serde(borrow)]
    events: Vec<&'a RawValue>,
    #[serde(borrow)]
    expected: Option<&'a RawValue>,
    sha: Option<String>,
    bytes: Option<usize>,
}

/// The golden file, read.
fn golden() -> Golden<'static> {
    serde_json::from_str(GOLDEN).expect("golden file")
}

/// A recorded value with its `{"$rep":[unit,count]}` and `{"$cat":[parts]}` strings written out.
fn expand(value: Js) -> Js {
    match value {
        Js::Arr(items) => Js::Arr(items.into_iter().map(expand).collect()),
        Js::Obj(entries) if entries.len() == 1 && entries[0].0 == "$rep" => {
            let Some(Js::Arr(rep)) = entries.into_iter().next().map(|(_, v)| v) else {
                panic!("bad $rep")
            };
            let unit = rep[0].as_str().expect("$rep unit");
            #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
            let count = rep[1].as_f64().expect("$rep count") as usize;
            Js::Str(unit.repeat(count))
        }
        Js::Obj(entries) if entries.len() == 1 && entries[0].0 == "$cat" => {
            let Some(Js::Arr(parts)) = entries.into_iter().next().map(|(_, v)| v) else {
                panic!("bad $cat")
            };
            Js::Str(
                parts
                    .into_iter()
                    .map(|part| expand(part).as_str().expect("$cat part").to_owned())
                    .collect(),
            )
        }
        Js::Obj(entries) => Js::Obj(entries.into_iter().map(|(k, v)| (k, expand(v))).collect()),
        other => other,
    }
}

/// A recorded event as the port reads it.
fn read(raw: &RawValue) -> Js {
    expand(json::parse(raw.get()).expect("golden JSON"))
}

/// The bytes of one recorded input.
fn input_bytes(raw: &RawValue) -> Vec<u8> {
    let value = json::parse(raw.get()).expect("golden input");
    if let Some(Js::Str(b64)) = value.get("b64") {
        return base64::engine::general_purpose::STANDARD
            .decode(b64)
            .expect("base64 input");
    }
    expand(value)
        .as_str()
        .expect("text input")
        .as_bytes()
        .to_vec()
}

/// The SHA-256 of a text, in hex.
fn sha(text: &str) -> String {
    Sha256::digest(text.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// Whether `actual` is what the golden recorded: the same text, or the same SHA-256 and length.
fn same(
    actual: &str,
    expected: Option<&RawValue>,
    digest: Option<&String>,
    bytes: Option<usize>,
) -> bool {
    match (expected, digest) {
        (Some(expected), _) => actual == expected.get(),
        (None, Some(digest)) => sha(actual) == *digest && Some(actual.len()) == bytes,
        (None, None) => false,
    }
}

/// One stream case's events: the input cut before each offset, every chunk fed at its clock
/// value, then `flush()`.
fn replay(bytes: &[u8], cuts: &[usize], suppress: bool) -> Vec<Js> {
    let mut parser = ClaudeStream::new(Options {
        suppress_html_artifacts_after_file_write: suppress,
        observe_children: false,
    });
    let mut events = Vec::new();
    let mut from = 0;
    let mut tick = BASE;
    for &end in cuts.iter().chain(std::iter::once(&bytes.len())) {
        events.extend(parser.feed(&bytes[from..end], tick));
        from = end;
        tick += 1.0;
    }
    events.extend(parser.flush(tick));
    events
}

/// Fails the test with the first differences.
fn report(failures: &[String]) {
    assert!(
        failures.is_empty(),
        "{} differences, first:\n{}",
        failures.len(),
        failures[..failures.len().min(12)].join("\n")
    );
}

/// Every stream case gives the daemon's events, in order, byte for byte.
#[test]
fn stream_cases_match_the_daemon() {
    let golden = golden();
    assert!(golden.stream.len() >= 300, "{} cases", golden.stream.len());
    let inputs: Vec<Vec<u8>> = golden.inputs.iter().map(|raw| input_bytes(raw)).collect();
    let mut failures = Vec::new();
    for case in &golden.stream {
        let events = replay(&inputs[case.input], &case.cuts, case.suppress);
        if events.len() != case.events.len() {
            failures.push(format!(
                "{}: {} events, expected {}",
                case.name,
                events.len(),
                case.events.len()
            ));
        }
        for (at, (event, expected)) in events.iter().zip(&case.events).enumerate() {
            let text = event.stringify();
            let ok = match json::parse(expected.get()) {
                Some(found) if found.get("$sha").is_some() => {
                    let digest = found.get("$sha").and_then(Js::as_str).map(str::to_owned);
                    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
                    let bytes = found.get("bytes").and_then(Js::as_f64).map(|n| n as usize);
                    same(&text, None, digest.as_ref(), bytes)
                }
                _ => text == expected.get(),
            };
            if !ok {
                let short: String = text.chars().take(400).collect();
                let want: String = expected.get().chars().take(400).collect();
                failures.push(format!(
                    "{} #{at}:\n  got  {short}\n  want {want}",
                    case.name
                ));
                break;
            }
        }
    }
    report(&failures);
}

/// `stamp_tool_timing` stamps what `stampToolTiming` stamps.
#[test]
fn tool_timing_matches_the_daemon() {
    let golden = golden();
    let mut failures = Vec::new();
    for case in &golden.timing {
        let mut event = read(case.event);
        stamp_tool_timing(&mut event, case.now);
        if event.stringify() != case.expected.get() {
            failures.push(format!("{}: got {}", case.name, event.stringify()));
        }
    }
    report(&failures);
}

/// `bound_persisted_agent_event` bounds as `boundPersistedAgentEvent` does.
#[test]
fn bounded_events_match_the_daemon() {
    let golden = golden();
    let mut failures = Vec::new();
    for case in &golden.budget {
        let out = bound_persisted_agent_event(&read(case.event)).stringify();
        if !same(&out, case.expected, case.sha.as_ref(), case.bytes) {
            let short: String = out.chars().take(600).collect();
            failures.push(format!("{}: {} bytes: {short}", case.name, out.len()));
        }
    }
    report(&failures);
}

/// `serialize_run_events_for_storage` writes what `serializeRunEventsForStorage` writes.
#[test]
fn stored_events_match_the_daemon() {
    let golden = golden();
    let mut failures = Vec::new();
    for case in &golden.storage {
        let events: Vec<Js> = case.events.iter().map(|raw| read(raw)).collect();
        let out = serialize_run_events_for_storage(&events);
        if !same(&out, case.expected, case.sha.as_ref(), case.bytes) {
            let short: String = out.chars().take(600).collect();
            failures.push(format!("{}: {} bytes: {short}", case.name, out.len()));
        }
    }
    report(&failures);
}
