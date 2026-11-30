//! An agent's model list, as the engine finds it: read from the CLI's own file with nothing
//! executed (Claude's model routes, Qwen's settings), or asked of the CLI with the engine's own
//! command (OD-B6). Anything that fails, hangs or says nothing gives the agent table's fallback
//! list. A command is only ever an argument list: no shell is involved.

use std::collections::BTreeMap;
use std::path::Path;
use std::sync::LazyLock;
use std::time::Duration;

use regex::Regex;
use serde::Deserialize;
use serde::de::{Deserializer, MapAccess, Visitor};
use serde_json::{Value, json};

use super::acp::Handshake;
use super::defs::{AgentDef, ModelFile, ModelProbe, ProbeKind, table};
use super::host::AgentHost;
use super::lists;
use super::probe::{ProbeRequest, ProbeResult};
use super::vela;

/// The engine reads up to 8 MB of a model list, and 1 MB of AMR's.
const LIST_LIMIT: usize = 8 * 1024 * 1024;
const AMR_LIMIT: usize = 1024 * 1024;
/// The engine's ceiling for a time limit taken from `OD_ACP_TIMEOUT_MS`.
const MAX_ACP_MS: f64 = 86_400_000.0;

type Env = BTreeMap<String, String>;

/// A JSON object's entries in the order the file has them.
pub(crate) struct Ordered(pub(crate) Vec<(String, Value)>);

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

/// What a model entry may carry beside its name.
const OPTIONS: [&str; 3] = [
    "additionalSpeedTiers",
    "serviceTierOptions",
    "reasoningOptions",
];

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
        for option in OPTIONS {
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

/// The list in the CLI's own file, merged with the table's; `None` when it names no model.
async fn file_models(
    host: &AgentHost,
    def: &AgentDef,
    kind: ModelFile,
    env: &Env,
) -> Option<Vec<Value>> {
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
    (!found.is_empty()).then(|| merged(&found, &def.fallback_models))
}

/// The ACP time limit: the engine's, unless `OD_ACP_TIMEOUT_MS` sets one (0: no limit, which
/// here means the engine's own ceiling).
fn acp_timeout(env: &Env, usual: u64) -> Duration {
    let Some(raw) = env.get("OD_ACP_TIMEOUT_MS") else {
        return Duration::from_millis(usual);
    };
    let ms = match lists::trim(raw) {
        "" => Some(0.0),
        text => text.parse::<f64>().ok().filter(|ms| ms.is_finite()),
    };
    match ms.map(|ms| ms.floor().clamp(0.0, MAX_ACP_MS)) {
        None => Duration::from_millis(usual),
        Some(0.0) => Duration::from_millis(MAX_ACP_MS as u64),
        Some(ms) => Duration::from_millis(ms as u64),
    }
}

/// Run the agent's own list command; `None` when it gives no list.
async fn probe_models(
    host: &AgentHost,
    def: &AgentDef,
    probe: &ModelProbe,
    program: &Path,
    env: &Env,
) -> Option<Vec<Value>> {
    let usual = Duration::from_millis(probe.timeout_ms);
    let request = |timeout, output_limit| ProbeRequest {
        program: program.to_owned(),
        args: probe.args.clone(),
        env: env.clone(),
        timeout,
        output_limit,
    };
    // What the command printed, when it ended well.
    let printed = async || match host.prober.run(request(usual, LIST_LIMIT)).await {
        ProbeResult::Exited {
            code: 0, stdout, ..
        } => Some(stdout),
        _ => None,
    };
    match probe.kind {
        ProbeKind::List => lists::parse(&def.id, &printed().await?),
        ProbeKind::Pi => lists::pi(&printed().await?),
        ProbeKind::Amr => {
            let request = || request(usual, AMR_LIMIT);
            vela::catalog(host.prober.as_ref(), request, &host.home()).await
        }
        ProbeKind::Acp => {
            let mut handshake = Handshake::new(std::env::temp_dir());
            let asked = request(acp_timeout(env, probe.timeout_ms), LIST_LIMIT);
            host.prober.converse(asked, &mut handshake).await;
            handshake.models()
        }
    }
}

/// A listed model the table also knows keeps the table's extra options when the CLI gave none.
fn filled(mut models: Vec<Value>, fallbacks: &[Value]) -> Vec<Value> {
    let empty = |v: Option<&Value>| v.and_then(Value::as_array).is_none_or(Vec::is_empty);
    for model in &mut models {
        let Some(known) = fallbacks.iter().find(|f| f["id"] == model["id"]) else {
            continue;
        };
        for option in OPTIONS {
            if empty(model.get(option)) && !empty(known.get(option)) {
                model[option] = known[option].clone();
            }
        }
    }
    models
}

/// The agent's list and where it came from (`live` or `fallback`). `program` is the CLI that
/// answered the version probe, `env` the environment it was run with.
pub(crate) async fn models(
    host: &AgentHost,
    def: &AgentDef,
    program: &Path,
    env: &Env,
) -> (Vec<Value>, &'static str) {
    let found = match (def.model_file, &def.model_probe) {
        (Some(kind), _) => file_models(host, def, kind, env).await,
        (None, Some(probe)) => probe_models(host, def, probe, program, env).await,
        (None, None) => None,
    };
    let found = found.filter(|models| !models.is_empty());
    // AMR has no fallback list: its last one for the same profile stands in.
    let found = match (&def.model_probe, found) {
        (Some(probe), found) if matches!(probe.kind, ProbeKind::Amr) => {
            let profile = env.get("VELA_PROFILE").map_or("", String::as_str);
            host.remembered_models(profile, found)
        }
        (_, found) => found,
    };
    match found {
        Some(models) => (filled(models, &def.fallback_models), "live"),
        None => (def.fallback_models.clone(), "fallback"),
    }
}
