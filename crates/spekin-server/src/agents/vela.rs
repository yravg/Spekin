//! AMR's model catalog, `vela model list --all --format json`: the ids the engine keeps, their
//! prices and its order, with the engine's retries.
//!
//! Ported from the OpenDesign daemon (Apache-2.0; see NOTICE): runtimes/defs/amr.ts.

use std::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::LazyLock;
use std::time::Duration;

use regex::{Captures, Regex};
use serde::Deserialize;
use serde_json::value::RawValue;
use serde_json::{Map, Value, json};

use super::lists::trim;
use super::models::Ordered;
use super::probe::{ProbeRequest, ProbeResult, Prober};

/// The waits before the second and third try.
const RETRY_AFTER: [Duration; 2] = [Duration::from_millis(250), Duration::from_millis(750)];
/// A failure is worth another try only when its message says one of these.
const PASSING: [&str; 11] = [
    "deadline exceeded",
    "timed out",
    "timeout",
    "temporarily unavailable",
    "temporary failure",
    "econnreset",
    "econnrefused",
    "enotfound",
    "502",
    "503",
    "504",
];
/// These lead the list, in this order.
const PREFERRED: [&str; 3] = [
    "deepseek-v4.1-flash",
    "deepseek-v4-flash",
    "deepseek-v4-pro",
];
/// OpenCode's catalog providers, the first that prices a model winning.
const PRICE_PROVIDERS: [&str; 3] = ["opencode", "opencode-go", "openrouter"];

/// Run the catalog command, again after a passing failure. `None` when no list was read.
pub(crate) async fn catalog(
    prober: &dyn Prober,
    request: impl Fn() -> ProbeRequest,
    home: &Path,
) -> Option<Vec<Value>> {
    let mut waits = RETRY_AFTER.iter();
    loop {
        let sent = request();
        let command = format!("{} {}", sent.program.display(), sent.args.join(" "));
        let env = sent.env.clone();
        let failure = match prober.run(sent).await {
            ProbeResult::Exited {
                code: 0, stdout, ..
            } => match parse(&stdout) {
                Ok(models) => return Some(priced(models, &env, home)),
                Err(why) => why,
            },
            ProbeResult::Exited { stderr, .. } | ProbeResult::Killed { stderr, .. } => {
                format!("Command failed: {command}\n{stderr}")
            }
            ProbeResult::Failed(_) => return None,
        };
        let failure = failure.to_lowercase();
        if !PASSING.iter().any(|p| failure.contains(p)) {
            return None;
        }
        tokio::time::sleep(*waits.next()?).await;
    }
}

/// The chat models of a `{"source": "remote", "data": [...]}` answer, in the engine's order.
fn parse(stdout: &str) -> Result<Vec<Value>, String> {
    let parsed: Value =
        serde_json::from_str(stdout).map_err(|e| format!("Invalid vela model JSON: {e}"))?;
    if parsed["source"] != "remote" {
        return Err(format!(
            "Invalid vela model JSON source: expected remote, got {}",
            parsed["source"]
        ));
    }
    let data = parsed["data"]
        .as_array()
        .ok_or("Invalid vela model JSON: expected data array")?;
    let mut seen = BTreeSet::new();
    let mut models: Vec<(String, Value)> = Vec::new();
    for item in data {
        let Some(id) = item["id"].as_str().and_then(normalize_id) else {
            continue;
        };
        if !chats(&id) || !seen.insert(id.clone()) {
            continue;
        }
        let model = with_prices(json!({"id": id, "label": id}), item);
        models.push((id, model));
    }
    // A stable sort: equal names keep the catalog's order.
    models.sort_by(|(a, _), (b, _)| {
        let rank = |id: &str| {
            PREFERRED
                .iter()
                .position(|p| *p == id)
                .unwrap_or(usize::MAX)
        };
        rank(a).cmp(&rank(b)).then_with(|| locale_order(a, b))
    });
    Ok(models.into_iter().map(|(_, model)| model).collect())
}

/// JavaScript's `localeCompare` for the ASCII a model id is made of: marks before digits before
/// letters, case deciding only between otherwise equal names (lower first).
fn locale_order(a: &str, b: &str) -> Ordering {
    const MARKS: &str = " _-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$";
    let primary = |c: char| match MARKS.find(c) {
        Some(at) => (0, at as u32),
        None if c.is_ascii_digit() => (1, u32::from(c)),
        None => (2, u32::from(c.to_ascii_lowercase())),
    };
    a.chars()
        .map(primary)
        .cmp(b.chars().map(primary))
        .then_with(|| {
            let upper = |c: char| c.is_ascii_uppercase();
            a.chars().map(upper).cmp(b.chars().map(upper))
        })
}

/// The link-facing slug of a catalog id (`vela/public_model_glm_5_1` is `glm-5.1`).
fn normalize_id(raw: &str) -> Option<String> {
    /// Names written with underscores whose version needs its dot back.
    static VERSIONED: LazyLock<Vec<(Regex, &str)>> = LazyLock::new(|| {
        [
            (
                r"(?i)^claude[_-](haiku|opus|sonnet)[_-](\d+)[_-](\d+)(.*)$",
                "claude-",
            ),
            (r"(?i)^gpt_(\d+)_(\d+)(.*)$", "gpt-"),
            (r"(?i)^gemini_(\d+)_(\d+)(.*)$", "gemini-"),
            (r"(?i)^minimax_m(\d+)_(\d+)(.*)$", "minimax-m"),
        ]
        .map(|(pattern, name)| (Regex::new(pattern).expect("a fixed pattern"), name))
        .into()
    });
    const KNOWN: [(&str, &str); 6] = [
        ("deepseek_v3_2", "deepseek-v3.2"),
        ("deepseek-v3-2", "deepseek-v3.2"),
        ("kimi_k2_6", "kimi-k2.6"),
        ("kimi_k2_7_code", "kimi-k2.7-code"),
        ("glm_5_1", "glm-5.1"),
        ("glm_5", "glm-5"),
    ];
    let id = trim(raw);
    let id = id.strip_prefix("vela/").unwrap_or(id);
    let id = id.strip_prefix("public_model_").unwrap_or(id);
    if id.is_empty() {
        return None;
    }
    if let Some((_, slug)) = KNOWN.iter().find(|(k, _)| k.eq_ignore_ascii_case(id)) {
        return Some((*slug).to_owned());
    }
    let dashed = |s: &str| s.replace('_', "-");
    for (pattern, name) in VERSIONED.iter() {
        let Some(found) = pattern.captures(id) else {
            continue;
        };
        let part = |n: usize| found.get(n).map_or("", |m| m.as_str());
        // Claude names its family first.
        let (family, major) = match found.len() {
            5 => (format!("{}-", part(1).to_lowercase()), 2),
            _ => (String::new(), 1),
        };
        return Some(format!(
            "{name}{family}{}.{}{}",
            part(major),
            part(major + 1),
            dashed(part(major + 2))
        ));
    }
    Some(dashed(id))
}

/// Image and video models are in the catalog too; the chat surface cannot drive them.
fn chats(id: &str) -> bool {
    let id = normalize_id(id).unwrap_or_else(|| trim(id).to_owned());
    let id = id.to_lowercase();
    ![
        "gpt-image-",
        "nano-banana-",
        "seedream-",
        "seedance-",
        "doubao-seedance-",
        "veo-",
        "imagen-",
    ]
    .iter()
    .any(|media| id.starts_with(media))
}

// ---- Prices and the metadata beside them ----

const INPUT: &str = "input";
const OUTPUT: &str = "output";

/// A price: a number, or a string holding one, that is finite and not negative.
fn finite(value: &Value) -> Option<f64> {
    let price = match value {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => trim(s).parse().ok(),
        _ => None,
    }?;
    (price.is_finite() && price >= 0.0).then_some(price)
}

/// The price in dollars per million tokens, under any of the names catalogs use. `side` is
/// `input` or `output`; the other spelling of it is `prompt` or `completion`.
fn price(item: &Map<String, Value>, side: &str) -> Option<f64> {
    let other = if side == INPUT {
        "prompt"
    } else {
        "completion"
    };
    let first = |keys: &[String]| keys.iter().find_map(|k| item.get(k).and_then(finite));
    let inside = |under: &str, key: &str| item.get(under)?.get(key).and_then(finite);
    first(&[
        format!("{side}PriceUsdPerMillion"),
        format!("{side}_price_usd_per_million"),
        format!("{side}PricePerMillion"),
        format!("{side}_price_per_million"),
        format!("{other}PriceUsdPerMillion"),
        format!("{other}_price_usd_per_million"),
    ])
    .or_else(|| {
        ["cost", "pricing", "price"]
            .iter()
            .find_map(|k| inside(k, side))
    })
    .or_else(|| {
        let key = format!("{side}_cost_per_token");
        first(&[key.clone(), format!("{other}_cost_per_token")])
            .or_else(|| inside("cost", &key))
            .or_else(|| inside("pricing", &key))
            .map(|per_token| per_token * 1_000_000.0)
    })
}

/// As JavaScript writes a number: a whole one without a decimal point.
fn number(value: f64) -> Value {
    if value.fract() == 0.0 && value.abs() < 9e15 {
        json!(value as i64)
    } else {
        json!(value)
    }
}

/// What the item says about cost, capability and context size, the cost filled in from the price.
fn metadata(item: &Map<String, Value>, input: Option<f64>) -> Map<String, Value> {
    let nested = item.get("metadata").and_then(Value::as_object);
    let own = nested.unwrap_or(item);
    let mut out = Map::new();
    let one_of = |key: &str, words: &[&str]| {
        own.get(key)
            .filter(|v| v.as_str().is_some_and(|v| words.contains(&v)))
    };
    if let Some(cost) = one_of("cost", &["low", "medium", "high", "very_high"]) {
        out.insert("cost".to_owned(), cost.clone());
    }
    if let Some(capability) = one_of("capability", &["standard", "advanced", "best_quality"]) {
        out.insert("capability".to_owned(), capability.clone());
    }
    const CONTEXT: [&str; 2] = ["contextWindowTokens", "context_window_tokens"];
    let context = CONTEXT
        .iter()
        .map(|k| own.get(*k))
        .chain(
            CONTEXT
                .iter()
                .chain(&["contextLength", "context_length"])
                .map(|k| item.get(*k)),
        )
        .flatten()
        .filter_map(Value::as_f64)
        .find(|n| n.fract() == 0.0 && *n > 0.0 && *n <= 1e9);
    if let Some(context) = context {
        out.insert("contextWindowTokens".to_owned(), number(context));
    }
    if let Some(input) = input.filter(|_| !out.contains_key("cost")) {
        let cost = match input {
            p if p <= 0.5 => "low",
            p if p <= 1.0 => "medium",
            p if p <= 4.0 => "high",
            _ => "very_high",
        };
        out.insert("cost".to_owned(), json!(cost));
    }
    out
}

fn with_prices(mut model: Value, item: &Value) -> Value {
    let Some(item) = item.as_object() else {
        return model;
    };
    for key in ["enabled", "default"] {
        if let Some(flag) = item.get(key).filter(|v| v.is_boolean()) {
            model[key] = flag.clone();
        }
    }
    let input = price(item, INPUT);
    if let Some(input) = input {
        model["inputPriceUsdPerMillion"] = number(input);
    }
    if let Some(output) = price(item, OUTPUT) {
        model["outputPriceUsdPerMillion"] = number(output);
    }
    let metadata = metadata(item, input);
    if !metadata.is_empty() {
        model["metadata"] = Value::Object(metadata);
    }
    model
}

// ---- Prices vela left out, from OpenCode's cached catalog ----

#[derive(Deserialize)]
struct Provider {
    models: Ordered,
}

/// The first catalog file there is that holds an object.
fn opencode_catalog(
    env: &BTreeMap<String, String>,
    home: &Path,
) -> Option<BTreeMap<String, Box<RawValue>>> {
    let set = |key: &str| env.get(key).map(|v| trim(v)).filter(|v| !v.is_empty());
    let cache = set("HOME")
        .map_or_else(|| home.to_owned(), PathBuf::from)
        .join(".amr/opencode-cache");
    set("OPENCODE_TEST_HOME")
        .map(PathBuf::from)
        .into_iter()
        .chain([cache])
        .find_map(|dir| {
            let text = std::fs::read_to_string(dir.join("opencode/models.json")).ok()?;
            serde_json::from_str(&text).ok()
        })
}

fn priced(models: Vec<Value>, env: &BTreeMap<String, String>, home: &Path) -> Vec<Value> {
    let unpriced = |m: &Value| m.get("inputPriceUsdPerMillion").is_none();
    if !models.iter().any(unpriced) {
        return models;
    }
    let Some(catalog) = opencode_catalog(env, home) else {
        return models;
    };
    let providers: Vec<Provider> = PRICE_PROVIDERS
        .iter()
        .filter_map(|id| serde_json::from_str(catalog.get(*id)?.get()).ok())
        .collect();
    models
        .into_iter()
        .map(|mut model| {
            if !unpriced(&model) {
                return model;
            }
            let id = model["id"].as_str().unwrap_or_default().to_owned();
            let Some(found) = providers.iter().find_map(|p| lookup(&p.models, &id)) else {
                return model;
            };
            let (prices, mut metadata) = found;
            // What vela said about the model stays over the catalog's.
            if let Some(own) = model["metadata"].as_object() {
                metadata.extend(own.clone());
            }
            for (key, value) in prices {
                model[key] = value;
            }
            if !metadata.is_empty() {
                model["metadata"] = Value::Object(metadata);
            }
            model
        })
        .collect()
}

type Price = (Vec<(&'static str, Value)>, Map<String, Value>);

/// A catalog entry's prices, when it gives an input price.
fn entry_price(entry: &Value) -> Option<Price> {
    let entry = entry.as_object()?;
    let input = price(entry, INPUT)?;
    let mut prices = vec![("inputPriceUsdPerMillion", number(input))];
    if let Some(output) = price(entry, OUTPUT) {
        prices.push(("outputPriceUsdPerMillion", number(output)));
    }
    Some((prices, metadata(entry, Some(input))))
}

/// `claude-sonnet-4.6` is `claude-sonnet-4-6` in some catalogs.
fn dashed_version(id: &str) -> String {
    static VERSION: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"-(\d+)\.(\d+)").expect("a fixed pattern"));
    VERSION
        .replace_all(id, |found: &Captures| {
            let whole = found.get(0).expect("the match");
            match id.as_bytes().get(whole.end()) {
                None | Some(b'-') => format!("-{}-{}", &found[1], &found[2]),
                Some(_) => whole.as_str().to_owned(),
            }
        })
        .into_owned()
}

fn lookup_keys(id: &str) -> Vec<String> {
    let mut keys = vec![id.to_owned(), dashed_version(id)];
    let released = id.strip_suffix("-preview");
    keys.extend(released.map(str::to_owned));
    if id.starts_with("gemini-") {
        keys.push(format!("google/{id}"));
        keys.extend(released.map(|r| format!("google/{r}")));
    }
    for (family, vendor) in [
        ("glm-", "z-ai"),
        ("kimi-", "moonshotai"),
        ("minimax-", "minimax"),
        ("mimo-", "xiaomi"),
        ("claude-", "anthropic"),
        ("gpt-", "openai"),
    ] {
        if id.starts_with(family) {
            keys.push(format!("{vendor}/{id}"));
            if family == "claude-" {
                keys.push(format!("{vendor}/{}", dashed_version(id)));
            }
        }
    }
    keys
}

/// By the entry's name, then by the last part of any entry's id.
fn lookup(models: &Ordered, id: &str) -> Option<Price> {
    let keys = lookup_keys(id);
    let named = |key: &String| models.0.iter().rev().find(|(k, _)| k == key);
    keys.iter()
        .find_map(|key| entry_price(&named(key)?.1))
        .or_else(|| {
            models.0.iter().find_map(|(key, entry)| {
                let id = entry["id"].as_str().unwrap_or(key);
                let last = id.rsplit('/').next().unwrap_or(id);
                keys.iter().any(|k| k == last).then(|| entry_price(entry))?
            })
        })
}
