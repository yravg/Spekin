//! The engine's parsers for the model lists a CLI prints. `None` means "not a list": the
//! engine then shows the agent table's fallback list.
//!
//! Ported from the OpenDesign daemon (Apache-2.0; see NOTICE): runtimes/defs/{codex,opencode,
//! cursor-agent,grok-build,codebuddy,deepseek-harness}.ts and agent-protocol/pi-rpc/models.ts.

use std::collections::BTreeSet;
use std::sync::LazyLock;

use regex::Regex;
use serde::Deserialize;
use serde_json::{Map, Value, json};

use super::defs::table;
use super::models::Ordered;

type Models = Option<Vec<Value>>;

/// The agent's parser, for the agents whose list is what a command prints.
pub(crate) fn parse(agent: &str, stdout: &str) -> Models {
    match agent {
        "codex" => codex(stdout),
        "opencode" => opencode(stdout),
        "cursor-agent" => cursor(stdout),
        "grok-build" => Some(grok(stdout)),
        "codebuddy" => codebuddy(stdout),
        "deepseek-harness" => harness(stdout),
        _ => None,
    }
}

/// JavaScript's `trim`, which also drops a byte order mark.
pub(crate) fn trim(text: &str) -> &str {
    text.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

/// The string at `value`, trimmed; empty when it is not a string.
pub(crate) fn trimmed(value: &Value) -> &str {
    value.as_str().map_or("", trim)
}

macro_rules! fixed {
    ($name:ident, $pattern:expr) => {
        static $name: LazyLock<Regex> =
            LazyLock::new(|| Regex::new($pattern).expect("a fixed pattern"));
    };
}

fn default_model() -> Value {
    table().default_model.clone()
}

/// The default model, then each `(id, entry)` once; `None` when there is nothing but the default.
fn listed(entries: impl IntoIterator<Item = (String, Value)>) -> Models {
    let all = after_default(entries);
    (all.len() > 1).then_some(all)
}

fn after_default(entries: impl IntoIterator<Item = (String, Value)>) -> Vec<Value> {
    let default = default_model();
    let mut seen = BTreeSet::from([trimmed(&default["id"]).to_owned()]);
    let mut all = vec![default];
    all.extend(
        entries
            .into_iter()
            .filter(|(id, _)| seen.insert(id.clone()))
            .map(|(_, model)| model),
    );
    all
}

fn plain(id: &str) -> (String, Value) {
    (id.to_owned(), json!({"id": id, "label": id}))
}

/// Trimmed lines that say something and are not comments.
fn lines(text: &str) -> impl Iterator<Item = &str> {
    text.split('\n')
        .map(trim)
        .filter(|line| !line.is_empty() && !line.starts_with('#'))
}

// ---- Codex: `codex debug models` ----

fn codex(stdout: &str) -> Models {
    let parsed: Value = serde_json::from_str(stdout).ok()?;
    let models = match &parsed {
        Value::Array(models) => models,
        other => other.get("models")?.as_array()?,
    };
    listed(models.iter().filter_map(codex_model))
}

fn codex_model(entry: &Value) -> Option<(String, Value)> {
    if !entry.is_object() || entry["visibility"] == "hidden" {
        return None;
    }
    let name = |key: &str| Some(trimmed(&entry[key])).filter(|v| !v.is_empty());
    let id = match entry["slug"].as_str() {
        Some(slug) => trim(slug),
        None => trimmed(&entry["id"]),
    };
    if id.is_empty() {
        return None;
    }
    let label = name("display_name").or_else(|| name("name")).unwrap_or(id);
    let mut model = json!({"id": id, "label": label});
    let speeds: Vec<&str> = entry["additional_speed_tiers"]
        .as_array()
        .into_iter()
        .flatten()
        .map(trimmed)
        .filter(|speed| !speed.is_empty())
        .collect();
    let tiers = service_tiers(&entry["service_tiers"]).or_else(|| {
        // The only speed tier that is also a service tier.
        speeds
            .iter()
            .any(|s| s.to_lowercase() == "fast")
            .then(|| vec![json!({"id": "priority", "label": "Fast"})])
    });
    if !speeds.is_empty() {
        model["additionalSpeedTiers"] = json!(speeds);
    }
    if let Some(tiers) = tiers {
        model["serviceTierOptions"] = json!(tiers);
    }
    Some((id.to_owned(), model))
}

fn service_tiers(raw: &Value) -> Models {
    let mut seen = BTreeSet::new();
    let tiers: Vec<Value> = raw
        .as_array()?
        .iter()
        .filter_map(|tier| {
            let id = trimmed(&tier["id"]);
            if id.is_empty() || !seen.insert(id) {
                return None;
            }
            let label = [trimmed(&tier["name"]), trimmed(&tier["label"]), id]
                .into_iter()
                .find(|l| !l.is_empty());
            Some(json!({"id": id, "label": label}))
        })
        .collect();
    (!tiers.is_empty()).then_some(tiers)
}

// ---- OpenCode: `opencode models --verbose` ----

fixed!(
    OPENCODE_ID,
    "^[A-Za-z0-9][A-Za-z0-9._-]*/[A-Za-z0-9][A-Za-z0-9._/:@-]*$"
);
fixed!(OPENCODE_VARIANT, "^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$");

/// The JSON object that starts at line `start`, and its last line.
fn verbose_metadata(lines: &[&str], start: usize) -> Option<(String, usize)> {
    let mut buffer = String::new();
    for (index, line) in lines.iter().enumerate().skip(start) {
        buffer.push_str(line);
        buffer.push('\n');
        // A nested object closes first: read on until the whole value parses.
        if line.trim_end().ends_with('}') && serde_json::from_str::<Value>(&buffer).is_ok() {
            return Some((buffer, index));
        }
    }
    None
}

/// The metadata's variant names, in the order it has them.
fn variants(metadata: &str) -> Vec<String> {
    #[derive(Deserialize)]
    struct Metadata {
        variants: Ordered,
    }
    serde_json::from_str::<Metadata>(metadata).map_or_else(
        |_| Vec::new(),
        |m| {
            m.variants
                .0
                .into_iter()
                .map(|(id, _)| id)
                .filter(|id| OPENCODE_VARIANT.is_match(id))
                .collect()
        },
    )
}

fn opencode(stdout: &str) -> Models {
    let lines: Vec<&str> = stdout.split('\n').collect();
    let mut seen = BTreeSet::new();
    let mut entries = Vec::new();
    let mut index = 0;
    while index < lines.len() {
        let id = trim(lines[index]);
        if OPENCODE_ID.is_match(id) && seen.insert(id) {
            let mut model = json!({"id": id, "label": id});
            let starts_object = lines
                .get(index + 1)
                .is_some_and(|next| next.trim_start().starts_with('{'));
            if starts_object && let Some((metadata, end)) = verbose_metadata(&lines, index + 1) {
                let names = variants(&metadata);
                if !names.is_empty() {
                    let default = json!({"id": "default", "label": "Default"});
                    let named = names.iter().map(|v| json!({"id": v, "label": v}));
                    model["reasoningOptions"] =
                        std::iter::once(default).chain(named).collect::<Value>();
                }
                index = end;
            }
            entries.push((id.to_owned(), model));
        }
        index += 1;
    }
    listed(entries)
}

// ---- Cursor Agent: `cursor-agent models` ----

fixed!(NO_MODELS, "(?i)no models available");
fixed!(HEADING, "(?i)^(available models|models)$");
fixed!(
    CURSOR_LINE,
    r"^([A-Za-z0-9][A-Za-z0-9._/:@-]*)(?:\s+-\s+(.+))?$"
);

fn cursor(stdout: &str) -> Models {
    // Signed out it prints a sentence instead of a list.
    if NO_MODELS.is_match(stdout) {
        return None;
    }
    listed(
        lines(stdout)
            .filter(|line| !HEADING.is_match(line))
            .filter_map(|line| {
                let found = CURSOR_LINE.captures(line)?;
                let id = found.get(1)?.as_str();
                let label = found
                    .get(2)
                    .map(|l| trim(l.as_str()))
                    .filter(|l| !l.is_empty())
                    .unwrap_or(id);
                Some((id.to_owned(), json!({"id": id, "label": label})))
            }),
    )
}

// ---- Grok Build: `grok models` ----

fixed!(
    GROK_LINE,
    r"(?i)^\*?\s*-?\s*(grok-[a-z0-9][a-z0-9._-]*)(?:\s+\(default\))?\s*$"
);

/// Always an answer: with no model id in it, the default model alone.
fn grok(stdout: &str) -> Vec<Value> {
    after_default(
        stdout
            .split('\n')
            .filter_map(|line| Some(plain(GROK_LINE.captures(trim(line))?.get(1)?.as_str()))),
    )
}

// ---- Codebuddy: the catalog in `codebuddy --help` ----

fixed!(
    CODEBUDDY_HELP,
    r"(?is)--model <model>.*?Currently supported:\s*\(([^)]*)\)"
);

fn codebuddy(stdout: &str) -> Models {
    let advertised = CODEBUDDY_HELP.captures(stdout)?.get(1)?.as_str();
    listed(
        advertised
            .split(',')
            .map(trim)
            .filter(|id| !id.is_empty())
            .map(plain),
    )
}

// ---- Pi: `pi --list-models`, a table with a header ----

pub(crate) fn pi(stdout: &str) -> Models {
    listed(lines(stdout).skip(1).filter_map(|line| {
        let mut parts = line.split_whitespace();
        let (provider, model) = (parts.next()?, parts.next()?);
        Some(plain(&format!("{provider}/{model}")))
    }))
}

// ---- DeepSeek Harness: one `models` frame ----

fn harness(stdout: &str) -> Models {
    let mut frames = stdout.split('\n').filter(|line| !trim(line).is_empty());
    let (Some(line), None) = (frames.next(), frames.next()) else {
        return None;
    };
    let frame: Value = serde_json::from_str(line).ok()?;
    if frame["v"].as_f64() != Some(1.0)
        || frame["type"] != "models"
        || frame["runtime"] != "open-design"
    {
        return None;
    }
    // One model that is not well formed spoils the frame.
    let models: Option<Vec<(String, Value)>> = frame["models"]
        .as_array()?
        .iter()
        .map(harness_model)
        .collect();
    let models = models.filter(|m| !m.is_empty())?;
    Some(after_default(models))
}

/// A string that is there and not empty.
fn given<'a>(entry: &'a Map<String, Value>, key: &str) -> Option<&'a str> {
    entry.get(key)?.as_str().filter(|v| !v.is_empty())
}

fn harness_model(model: &Value) -> Option<(String, Value)> {
    let model = model.as_object()?;
    let provider = given(model, "provider")?;
    let provider_name = given(model, "provider_name")?;
    let name = given(model, "name")?;
    let id = format!("{provider}/{}", given(model, "id")?);
    let mut out = json!({"id": id, "label": format!("{name} · {provider_name}")});
    if let Some(raw) = model.get("reasoning_options") {
        let mut seen = BTreeSet::new();
        let mut efforts = Vec::new();
        for effort in raw.as_array()? {
            let effort = effort.as_object()?;
            let (id, name) = (given(effort, "id")?, given(effort, "name")?);
            let default = match effort.get("default") {
                Some(value) => value.as_bool()?,
                None => false,
            };
            if seen.insert(id) {
                let mut option = json!({"id": id, "label": name});
                if default {
                    option["default"] = json!(true);
                }
                efforts.push(option);
            }
        }
        if !efforts.is_empty() {
            out["reasoningOptions"] = json!(efforts);
        }
    }
    Some((id, out))
}
