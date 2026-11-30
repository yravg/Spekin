//! `POST /api/projects`: what the engine checks, in its order, and the record it makes.
//!
//! Ported from the OpenDesign daemon (Apache-2.0, copyright the OpenDesign authors; see NOTICE):
//! routes/project/index.ts, plugins/{resolve-snapshot,apply,scenario-binding,strategy-binding}.ts
//! and contracts plugins/scenario-defaults.ts.

use serde_json::{Map, Value, json};

use super::catalog::catalog;
use super::fields::{
    check_instructions, design_system, filled, is_safe_id, linked_dirs, skill, truthy,
};
use super::refusal::Refusal;

/// The location every project has: the data folder.
const BUILT_IN_LOCATION: &str = "default";
const STRATEGY_PROFILES: [&str; 5] = [
    "prototype",
    "ppt",
    "marketing",
    "hyperframes",
    "motion-design",
];
/// Metadata only the server may write.
const SERVER_OWNED: [&str; 4] = [
    "localCatalogScopes",
    "scenarioBinding",
    "strategyBinding",
    "exampleBinding",
];

/// A project ready to be stored, with its first conversation.
#[derive(Debug)]
pub(crate) struct NewProject {
    pub project: Map<String, Value>,
    pub conversation: Value,
    /// The plugin snapshot the project was bound to, if any.
    pub snapshot: Option<String>,
}

fn text<'a>(map: &'a Map<String, Value>, key: &str) -> Option<&'a str> {
    map.get(key).and_then(Value::as_str)
}

/// The OD Next route exact project metadata describes, if any.
pub(crate) fn strategy_profile(metadata: &Map<String, Value>) -> Option<&'static str> {
    let kind = text(metadata, "kind");
    let intent = metadata.get("intent").filter(|i| !i.is_null());
    match intent.map(|i| i.as_str().unwrap_or("")) {
        Some("marketing") => (kind == Some("prototype")).then_some("marketing"),
        Some("motion-design") => (kind == Some("video")).then_some("motion-design"),
        Some("hyperframes") => (kind == Some("video")).then_some("hyperframes"),
        Some(_) => None,
        None if kind == Some("deck") => Some("ppt"),
        None => (kind == Some("prototype")).then_some("prototype"),
    }
}

/// The scenario plugin a project of this kind is bound to when the user picked none.
pub(crate) fn default_scenario(metadata: &Map<String, Value>) -> Option<&'static str> {
    // The engine asks only for metadata that names its kind.
    let kind = text(metadata, "kind")?;
    Some(match (text(metadata, "intent"), kind) {
        (Some("live-artifact"), _) => "example-live-artifact",
        (Some("web-clone"), _) => "example-web-clone",
        (Some("webgl-experience"), _) => "example-webgl-experience",
        (Some("motion-design"), _) => "od-new-generation",
        (Some("hyperframes"), _) => "example-hyperframes",
        (Some("marketing"), _) | (_, "prototype") => "example-web-prototype",
        (_, "deck") => "example-simple-deck",
        (_, "template" | "brand" | "other") => "od-new-generation",
        (_, "image" | "video" | "audio") => "od-media-generation",
        _ => return None,
    })
}

/// The task profile such a binding carries: only an exact route with its own default plugin.
fn scenario_profile(metadata: &Map<String, Value>, plugin: &str) -> Option<&'static str> {
    let profile = strategy_profile(metadata)?;
    let own = match profile {
        "prototype" | "marketing" => "example-web-prototype",
        "ppt" => "example-simple-deck",
        "motion-design" => "od-new-generation",
        _ => "example-hyperframes",
    };
    (plugin == own).then_some(profile)
}

/// Whether the plugin's required inputs are all there. The engine leaves a project unbound
/// when one is missing.
fn can_bind(plugin: &str, body: &Map<String, Value>) -> bool {
    let sent = |key: &str| body.get(key).filter(|v| v.is_object() || v.is_array());
    let inputs = sent("pluginInputs").or_else(|| sent("inputs"));
    catalog().scenarios.get(plugin).is_some_and(|scenario| {
        scenario.required_inputs.iter().all(|name| {
            inputs
                .and_then(|i| i.get(name))
                .is_some_and(|v| !v.is_null() && v.as_str() != Some(""))
        })
    })
}

/// `skillCatalogScope` and `designSystemCatalogScope`: where the picked item was listed.
fn catalog_scope(body: &Map<String, Value>, field: &str) -> Result<Option<Value>, Refusal> {
    let Some(value) = body.get(field).filter(|v| !v.is_null()) else {
        return Ok(None);
    };
    match (
        filled(value.get("workspaceId")),
        filled(value.get("workspaceMemberId")),
    ) {
        (Some(workspace), Some(member)) => Ok(Some(
            json!({"workspaceId": workspace, "workspaceMemberId": member}),
        )),
        _ => Err(Refusal::bad(format!(
            "Error: {field} must contain workspaceId and workspaceMemberId"
        ))),
    }
}

/// The metadata fields only a folder import or the server may set.
fn check_client_metadata(metadata: &Map<String, Value>) -> Result<(), Refusal> {
    let refused = [
        ("_commentFiles", "_commentFiles is daemon-owned"),
        (
            "baseDir",
            "baseDir can only be set via POST /api/import/folder",
        ),
        (
            "fromTrustedPicker",
            "fromTrustedPicker can only be set via POST /api/import/folder",
        ),
        (
            "orchestratorWorkspace",
            "orchestratorWorkspace can only be set via POST /api/import/folder or POST /api/projects/:id/working-dir",
        ),
    ];
    for (key, message) in refused {
        if metadata.contains_key(key) {
            return Err(Refusal::bad(message));
        }
    }
    match metadata.get("linkedDirs").filter(|d| d.is_array()) {
        Some(dirs) => linked_dirs(dirs).map(|_| ()),
        None => Ok(()),
    }
}

/// `https?://` followed by something, anywhere in the text.
fn names_a_url(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    ["http://", "https://"].iter().any(|scheme| {
        lower
            .match_indices(scheme)
            .any(|(at, _)| lower[at + scheme.len()..].starts_with(|c: char| !c.is_whitespace()))
    })
}

/// Check a create request and build the record. `now` is in milliseconds; `new_id` mints the
/// ids the server chooses. `binds_plugins` is false on the engine's database: the default
/// scenario plugin is bound by a snapshot record that only the engine writes.
pub(crate) fn new_project(
    body: &Map<String, Value>,
    binds_plugins: bool,
    now: i64,
    new_id: &mut dyn FnMut() -> String,
) -> Result<NewProject, Refusal> {
    let id = text(body, "id")
        .filter(|id| is_safe_id(id))
        .ok_or_else(|| Refusal::bad("invalid project id"))?;
    let asked_conversation = match body.get("conversationId") {
        None => None,
        Some(value) => Some(
            value
                .as_str()
                .filter(|id| is_safe_id(id))
                .ok_or_else(|| Refusal::bad("invalid conversation id"))?,
        ),
    };
    let name = filled(body.get("name")).ok_or_else(|| Refusal::bad("name required"))?;
    let metadata = body.get("metadata").and_then(Value::as_object);
    if let Some(metadata) = metadata {
        check_client_metadata(metadata)?;
    }
    check_instructions(body.get("customInstructions"))?;
    let skip_brief = match body.get("skipDiscoveryBrief") {
        None => None,
        Some(Value::Bool(skip)) => Some(*skip),
        Some(_) => return Err(Refusal::bad("skipDiscoveryBrief must be a boolean")),
    };
    let skill_scope = catalog_scope(body, "skillCatalogScope")?;
    let system_scope = catalog_scope(body, "designSystemCatalogScope")?;
    let design_system_id = design_system(body.get("designSystemId"))?;
    let skill_id = skill(body.get("skillId"))?;
    if filled(body.get("pluginId")).is_some() {
        return Err(Refusal::not_ported(
            "creating a project with a chosen plugin",
        ));
    }
    if filled(body.get("projectLocationId")).is_some_and(|l| l != BUILT_IN_LOCATION) {
        return Err(Refusal::bad("unknown project location"));
    }
    let mode = body
        .get("conversationMode")
        .filter(|m| !m.is_null())
        .or_else(|| body.get("sessionMode"))
        .and_then(Value::as_str)
        .filter(|mode| matches!(*mode, "chat" | "plan"))
        .unwrap_or("design");
    let profile = match body.get("automaticStrategyTaskProfile") {
        None => None,
        Some(value) => Some(
            value
                .as_str()
                .filter(|p| STRATEGY_PROFILES.contains(p))
                .ok_or_else(|| Refusal::bad("automaticStrategyTaskProfile is invalid"))?,
        ),
    };
    let snapshot_asked = filled(body.get("appliedPluginSnapshotId")).is_some();
    if let Some(reference) = body.get("exampleReference") {
        let named = filled(reference.get("pluginId")).and(filled(reference.get("source")));
        if named.is_none() {
            return Err(Refusal::bad("exampleReference is invalid"));
        }
        if snapshot_asked {
            return Err(Refusal::bad(
                "exampleReference cannot be combined with pluginId or appliedPluginSnapshotId",
            ));
        }
        return Err(Refusal::not_ported("creating a project from an example"));
    }

    // The automatic route, claimed by the client and checked against the metadata.
    let strategy = match profile {
        Some(profile)
            if mode == "design"
                && !snapshot_asked
                && metadata.and_then(strategy_profile) == Some(profile) =>
        {
            Some(json!({
                "schemaVersion": 1,
                "provenance": "automatic_default",
                "taskProfile": profile,
                "boundAt": now,
            }))
        }
        Some(_) => {
            return Err(Refusal::bad(
                "automaticStrategyTaskProfile does not match this automatic Design route",
            ));
        }
        None => None,
    };
    if snapshot_asked {
        return Err(Refusal::not_ported(
            "creating a project from a plugin snapshot",
        ));
    }

    let pending = match body.get("pendingPrompt") {
        Some(value) if truthy(value) => Some(
            value
                .as_str()
                .ok_or_else(|| Refusal::bad("pendingPrompt must be a string"))?,
        ),
        _ => None,
    };

    // Metadata: the client's, without what the server owns, plus what the server adds.
    let mut scopes = Map::new();
    if !skill_id.is_null()
        && let Some(scope) = skill_scope
    {
        scopes.insert("skill".into(), scope);
    }
    if !design_system_id.is_null()
        && let Some(scope) = system_scope
    {
        scopes.insert("designSystem".into(), scope);
    }
    let clone_with_url = skip_brief.is_none()
        && metadata.is_some_and(|m| text(m, "intent") == Some("web-clone"))
        && pending.is_some_and(names_a_url);
    let mut kept: Map<String, Value> = metadata
        .into_iter()
        .flatten()
        .filter(|(key, _)| !SERVER_OWNED.contains(&key.as_str()))
        .map(|(key, value)| (key.clone(), value.clone()))
        .collect();
    if !scopes.is_empty() {
        kept.insert("localCatalogScopes".into(), Value::Object(scopes));
    }
    if skip_brief == Some(true) || clone_with_url {
        kept.insert("skipDiscoveryBrief".into(), json!(true));
    }
    if let Some(dirs) = kept.get("linkedDirs").filter(|d| d.is_array()) {
        let resolved = linked_dirs(dirs)?;
        kept.insert("linkedDirs".into(), resolved);
    }
    // An empty object stays when the client sent one; otherwise there is no metadata.
    let mut stored = (metadata.is_some() || !kept.is_empty()).then_some(kept);
    if let Some(binding) = &strategy {
        stored
            .get_or_insert_default()
            .insert("strategyBinding".into(), binding.clone());
    }

    // The default scenario plugin, when the user picked none and no route was claimed.
    let mut snapshot = None;
    if binds_plugins
        && mode == "design"
        && strategy.is_none()
        && let Some(metadata) = stored.as_mut()
        && let Some(plugin) = default_scenario(metadata)
        && can_bind(plugin, body)
    {
        let id = new_id();
        let mut binding = json!({
            "schemaVersion": 1,
            "provenance": "automatic_default",
            "pluginId": plugin,
            "snapshotId": id,
            "boundAt": now,
        });
        if let Some(profile) = scenario_profile(metadata, plugin) {
            binding["taskProfile"] = json!(profile);
        }
        metadata.insert("scenarioBinding".into(), binding);
        snapshot = Some(id);
    }

    let conversation = asked_conversation.map_or_else(new_id, str::to_owned);
    let mut project = Map::new();
    project.insert("id".into(), json!(id));
    project.insert("name".into(), json!(name));
    project.insert("skillId".into(), skill_id);
    project.insert("designSystemId".into(), design_system_id);
    if let Some(prompt) = pending {
        project.insert("pendingPrompt".into(), json!(prompt));
    }
    if let Some(metadata) = stored {
        project.insert("metadata".into(), Value::Object(metadata));
    }
    if let Some(snapshot) = &snapshot {
        project.insert("appliedPluginSnapshotId".into(), json!(snapshot));
    }
    if let Some(Value::String(instructions)) = body.get("customInstructions") {
        project.insert("customInstructions".into(), json!(instructions));
    }
    project.insert("createdAt".into(), json!(now));
    project.insert("updatedAt".into(), json!(now));
    project.insert("lastUserQueryAt".into(), Value::Null);
    Ok(NewProject {
        project,
        conversation: json!({
            "id": conversation,
            "projectId": id,
            "title": null,
            "sessionMode": mode,
            "createdAt": now,
            "updatedAt": now,
        }),
        snapshot,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A plugin this file can name but the generated catalog lacks would silently bind nothing.
    #[test]
    fn every_default_scenario_is_in_the_generated_catalog() {
        let kinds = [
            "prototype",
            "deck",
            "template",
            "brand",
            "image",
            "video",
            "audio",
            "other",
        ];
        let intents = [
            None,
            Some("live-artifact"),
            Some("web-clone"),
            Some("webgl-experience"),
            Some("motion-design"),
            Some("hyperframes"),
            Some("marketing"),
        ];
        let mut named = std::collections::BTreeSet::new();
        for kind in kinds {
            for intent in intents {
                let metadata = Map::from_iter(
                    [Some(("kind", kind)), intent.map(|i| ("intent", i))]
                        .into_iter()
                        .flatten()
                        .map(|(k, v)| (k.to_owned(), json!(v))),
                );
                named.insert(default_scenario(&metadata).expect("a default"));
            }
        }
        let listed: Vec<&str> = catalog().scenarios.keys().map(String::as_str).collect();
        assert_eq!(named.into_iter().collect::<Vec<_>>(), listed);
    }
}
