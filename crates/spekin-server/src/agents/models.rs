//! The two model lists the engine reads from a CLI's own file, with nothing executed: Claude's
//! model routes and Qwen's settings. Lists the engine gets by running the CLI are not ported:
//! this server shows the agent table's fallback list for those.

use std::collections::BTreeMap;
use std::sync::LazyLock;

use regex::Regex;
use serde::Deserialize;
use serde::de::{Deserializer, MapAccess, Visitor};
use serde_json::{Value, json};

use super::defs::{AgentDef, ModelFile, table};
use super::host::AgentHost;

/// A JSON object's entries in the order the file has them.
struct Ordered(Vec<(String, Value)>);

impl<'de> Deserialize<'de> for Ordered {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct Entries;
        impl<'de> Visitor<'de> for Entries {
            type Value = Ordered;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("an object")
            }
            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Ordered, A::Error> {
                let mut entries = Vec::new();
                while let Some(entry) = map.next_entry()? {
                    entries.push(entry);
                }
                Ok(Ordered(entries))
            }
        }
        deserializer.deserialize_map(Entries)
    }
}

fn route_ids(text: &str) -> Vec<String> {
    #[derive(Deserialize)]
    struct Routes {
        routes: Ordered,
    }
    let routes: Option<Routes> = serde_json::from_str(text).ok();
    routes.map_or_else(Vec::new, |r| {
        r.routes.0.into_iter().map(|(id, _)| id).collect()
    })
}

/// Every provider's model ids, then the selected model.
fn settings_ids(text: &str) -> Vec<String> {
    #[derive(Deserialize)]
    struct Providers {
        #[serde(rename = "modelProviders")]
        providers: Ordered,
    }
    let Ok(settings) = serde_json::from_str::<Value>(text) else {
        return Vec::new();
    };
    let mut ids = Vec::new();
    let mut push = |value: &Value| ids.extend(value.as_str().map(str::to_owned));
    // Read again for the providers' order; nothing when it is not an object.
    if let Ok(ordered) = serde_json::from_str::<Providers>(text) {
        for (_, entries) in ordered.providers.0 {
            entries
                .as_array()
                .into_iter()
                .flatten()
                .for_each(|e| push(&e["id"]));
        }
    }
    match &settings["model"] {
        selected @ Value::Object(_) => {
            push(&selected["id"]);
            push(&selected["name"]);
        }
        selected => push(selected),
    }
    ids
}

fn sanitize(id: &str) -> Option<&str> {
    static SHAPE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new("^[A-Za-z0-9][A-Za-z0-9._/:@-]*$").expect("a fixed pattern"));
    let id = id.trim();
    (id.len() <= 200 && SHAPE.is_match(id)).then_some(id)
}

/// Default, then the file's ids, then the fallbacks; each id once. A model the table also knows
/// keeps the table's extra options.
fn merged(ids: &[String], fallbacks: &[Value]) -> Vec<Value> {
    let known: BTreeMap<&str, &Value> = fallbacks
        .iter()
        .filter_map(|m| Some((m["id"].as_str()?, m)))
        .collect();
    let default = &table().default_model;
    let candidates = std::iter::once((default["id"].as_str(), default["label"].as_str()))
        .chain(ids.iter().map(|id| (Some(id.as_str()), None)))
        .chain(
            fallbacks
                .iter()
                .map(|m| (m["id"].as_str(), m["label"].as_str())),
        );
    let mut seen: Vec<&str> = Vec::new();
    let mut out = Vec::new();
    for (id, label) in candidates {
        let Some(id) = id.and_then(sanitize).filter(|id| !seen.contains(id)) else {
            continue;
        };
        seen.push(id);
        let label = label.filter(|l| !l.trim().is_empty()).unwrap_or(id);
        let mut model = json!({"id": id, "label": label});
        for option in [
            "additionalSpeedTiers",
            "serviceTierOptions",
            "reasoningOptions",
        ] {
            if let Some(extra) = known.get(id).and_then(|m| m.get(option))
                && extra.as_array().is_some_and(|a| !a.is_empty())
            {
                model[option] = extra.clone();
            }
        }
        out.push(model);
    }
    out
}

type IdReader = fn(&str) -> Vec<String>;

/// The agent's list and where it came from (`live` or `fallback`).
pub(crate) async fn models(
    host: &AgentHost,
    def: &AgentDef,
    env: &BTreeMap<String, String>,
) -> (Vec<Value>, &'static str) {
    let Some(kind) = def.model_file else {
        return (def.fallback_models.clone(), "fallback");
    };
    let (variable, default, ids): (&str, &str, IdReader) = match kind {
        ModelFile::ClaudeRoutes => (
            "MMD_MODEL_ROUTES_FILE",
            ".config/mms/model-routes.json",
            route_ids,
        ),
        ModelFile::QwenSettings => ("QWEN_SETTINGS_FILE", ".qwen/settings.json", settings_ids),
    };
    let set = |key: &str| env.get(key).map(|v| v.trim()).filter(|v| !v.is_empty());
    let home = set("HOME").map_or_else(|| host.home(), Into::into);
    let file = match set(variable) {
        Some("~") => home,
        Some(named) => named
            .strip_prefix("~/")
            .map_or_else(|| named.into(), |rest| home.join(rest)),
        None => home.join(default),
    };
    let text = tokio::fs::read_to_string(file).await.unwrap_or_default();
    let found: Vec<String> = ids(&text)
        .iter()
        .filter_map(|id| sanitize(id).map(str::to_owned))
        .collect();
    if found.is_empty() {
        return (def.fallback_models.clone(), "fallback");
    }
    (merged(&found, &def.fallback_models), "live")
}
