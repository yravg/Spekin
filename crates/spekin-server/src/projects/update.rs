//! `PATCH /api/projects/{id}` and the saved tabs: the engine's checks and merges.
//!
//! Ported from the OpenDesign daemon (Apache-2.0, copyright the OpenDesign authors; see NOTICE):
//! routes/project/index.ts and db.ts.

use serde_json::{Map, Value, json};

use super::fields::{check_instructions, design_system, linked_dirs, skill, truthy};
use super::refusal::Refusal;

/// Bindings the server wrote; a patch keeps them and may only send them back unchanged.
const BINDINGS: [&str; 3] = ["scenarioBinding", "strategyBinding", "exampleBinding"];

/// Check the new metadata against the old and put back what the server owns.
fn check_metadata(next: &Value, old: Option<&Map<String, Value>>) -> Result<Value, Refusal> {
    let had = |key: &str| old.and_then(|m| m.get(key));
    if next.is_null() {
        for key in ["strategyBinding", "exampleBinding"] {
            if had(key).is_some() {
                return Err(Refusal::bad(format!(
                    "metadata cannot be cleared while {key} is daemon-owned"
                )));
            }
        }
        return Ok(Value::Null);
    }
    let Some(sent) = next.as_object() else {
        return Ok(next.clone());
    };
    if sent.contains_key("_commentFiles") {
        return Err(Refusal::bad("_commentFiles is daemon-owned"));
    }
    // A scope may be sent back as it is (absent and null are the same).
    if let Some(scopes) = sent.get("localCatalogScopes")
        && scopes != had("localCatalogScopes").unwrap_or(&Value::Null)
    {
        return Err(Refusal::bad(
            "localCatalogScopes can only be set during project creation",
        ));
    }
    for key in BINDINGS {
        if sent.get(key).is_some_and(|value| had(key) != Some(value)) {
            return Err(Refusal::bad(format!("{key} is daemon-owned")));
        }
    }
    if sent
        .get("fromTrustedPicker")
        .is_some_and(|value| had("fromTrustedPicker") != Some(value))
    {
        return Err(Refusal::bad(
            "fromTrustedPicker can only be set via POST /api/import/folder",
        ));
    }
    if sent.contains_key("baseDir") {
        return Err(Refusal::bad(
            "baseDir can only be set via POST /api/import/folder",
        ));
    }
    if sent.contains_key("orchestratorWorkspace") {
        return Err(Refusal::bad(
            "orchestratorWorkspace can only be set via POST /api/import/folder or POST /api/projects/:id/working-dir",
        ));
    }
    let mut merged = sent.clone();
    for key in ["localCatalogScopes"].into_iter().chain(BINDINGS) {
        if let Some(value) = had(key).filter(|v| truthy(v)) {
            merged.insert(key.into(), value.clone());
        }
    }
    if let Some(dirs) = merged.get("linkedDirs").filter(|d| truthy(d)) {
        let resolved = linked_dirs(dirs)?;
        merged.insert("linkedDirs".into(), resolved);
    }
    Ok(Value::Object(merged))
}

/// A changed skill or design system no longer comes from the scope it was picked in.
fn drop_scopes(patch: &mut Map<String, Value>, project: &Map<String, Value>) {
    let changed: Vec<&str> = [("skillId", "skill"), ("designSystemId", "designSystem")]
        .into_iter()
        .filter(|(field, _)| {
            patch
                .get(*field)
                .is_some_and(|v| project.get(*field) != Some(v))
        })
        .map(|(_, scope)| scope)
        .collect();
    if changed.is_empty() {
        return;
    }
    let current = patch
        .get("metadata")
        .filter(|m| m.is_object())
        .or_else(|| project.get("metadata"));
    let Some(mut metadata) = current.and_then(Value::as_object).cloned() else {
        return;
    };
    let Some(Value::Object(mut scopes)) = metadata.remove("localCatalogScopes") else {
        return;
    };
    for scope in changed {
        scopes.remove(scope);
    }
    if !scopes.is_empty() {
        metadata.insert("localCatalogScopes".into(), Value::Object(scopes));
    }
    patch.insert("metadata".into(), Value::Object(metadata));
}

/// Apply a patch to a project. Nothing changes when it is refused.
pub(crate) fn apply_patch(
    project: &mut Map<String, Value>,
    mut patch: Map<String, Value>,
    now: i64,
) -> Result<(), Refusal> {
    if let Some(next) = patch.get("metadata") {
        let old = project.get("metadata").and_then(Value::as_object);
        let checked = check_metadata(next, old)?;
        patch.insert("metadata".into(), checked);
    }
    check_instructions(patch.get("customInstructions"))?;
    if let Some(value) = patch.get("designSystemId") {
        let checked = design_system(Some(value))?;
        patch.insert("designSystemId".into(), checked);
    }
    if let Some(value) = patch.get("skillId") {
        let checked = skill(Some(value))?;
        patch.insert("skillId".into(), checked);
    }
    drop_scopes(&mut patch, project);
    match patch.get("name") {
        None | Some(Value::String(_)) => {}
        // The engine's database says so.
        Some(Value::Null) => {
            return Err(Refusal::bad(
                "SqliteError: NOT NULL constraint failed: projects.name",
            ));
        }
        Some(_) => return Err(Refusal::bad("name must be a string")),
    }
    if !matches!(
        patch.get("pendingPrompt"),
        None | Some(Value::Null | Value::String(_))
    ) {
        return Err(Refusal::bad("pendingPrompt must be a string"));
    }

    let updated = patch
        .get("updatedAt")
        .filter(|v| v.is_number())
        .cloned()
        .unwrap_or_else(|| json!(now));
    for key in ["name", "skillId", "designSystemId"] {
        if let Some(value) = patch.remove(key) {
            project.insert(key.into(), value);
        }
    }
    // These are left out of the answer when they hold nothing.
    for key in ["pendingPrompt", "metadata", "customInstructions"] {
        let Some(value) = patch.remove(key) else {
            continue;
        };
        let empty = if key == "metadata" {
            !truthy(&value)
        } else {
            value.is_null()
        };
        if empty {
            project.remove(key);
        } else {
            project.insert(key.into(), value);
        }
    }
    project.insert("updatedAt".into(), updated);
    Ok(())
}

/// One browser tab: an id and a label, with the optional fields that hold something.
fn browser_tab(value: &Value) -> Option<Value> {
    let named = |key: &str| {
        value
            .get(key)
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
    };
    let mut tab = Map::new();
    tab.insert("id".into(), json!(named("id")?));
    tab.insert("label".into(), json!(named("label")?));
    if let Some(after) = value
        .get("insertAfter")
        .filter(|v| v.is_null() || v.is_string())
    {
        tab.insert("insertAfter".into(), after.clone());
    }
    for key in ["title", "url", "iconUrl"] {
        if let Some(text) = named(key) {
            tab.insert(key.into(), json!(text));
        }
    }
    Some(Value::Object(tab))
}

/// The tabs a `PUT` saves, or the engine's refusal text.
pub(crate) fn new_tabs(body: &Map<String, Value>) -> Result<Map<String, Value>, &'static str> {
    let list = |key: &str| match body.get(key) {
        None => Some(Vec::new()),
        Some(value) => value.as_array().cloned(),
    };
    let tabs = list("tabs")
        .filter(|tabs| tabs.iter().all(Value::is_string))
        .ok_or("tabs must be string[]")?;
    let browser = list("browserTabs").ok_or("browserTabs must be an array")?;
    let browser: Vec<Value> = browser.iter().filter_map(browser_tab).collect();
    let mut state = Map::new();
    state.insert("tabs".into(), Value::Array(tabs));
    state.insert(
        "active".into(),
        body.get("active")
            .filter(|a| a.is_string())
            .cloned()
            .unwrap_or(Value::Null),
    );
    if !browser.is_empty() {
        state.insert("browserTabs".into(), Value::Array(browser));
    }
    Ok(state)
}
