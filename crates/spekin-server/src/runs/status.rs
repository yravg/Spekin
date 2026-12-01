//! The status of a finished run as the engine answers it from the run's own folder
//! (`hydrateDurableRun` then `statusBody`, runtimes/runs.ts). Golden cases come from the engine
//! itself (`tools/parity/status-golden.mjs`).

use serde_json::{Map, Value};

use super::diagnostics;
use super::journal::Record;
use crate::conversations::db::truthy;

/// `statusBody(run)` for a run the engine reads back from disk: `state` is its `state.json` (a
/// finished run), `events` its journal, `events_log_path` that journal's path. A key the engine
/// leaves `undefined` is absent.
///
/// The hydrated run has no project metadata, no child process and no cancel request; its media
/// policy and tool bundle are the defaults. Frames the engine adds to the journal of a run a
/// daemon restart stopped are the caller's to add to `events`.
pub(crate) fn body(
    state: &Map<String, Value>,
    events: &[Record],
    events_log_path: &str,
) -> Map<String, Value> {
    let get = |key: &str| state.get(key);
    // `run.key ?? fallback`.
    let or = |key: &str, fallback: Value| {
        get(key)
            .filter(|v| !v.is_null())
            .cloned()
            .unwrap_or(fallback)
    };
    // What hydration keeps of a text field: the text, else null.
    let text = |key: &str| {
        get(key)
            .filter(|v| v.is_string())
            .cloned()
            .unwrap_or(Value::Null)
    };
    // A field kept as it is when it passes `keep`, else left out.
    let kept = |key: &str, keep: &dyn Fn(&Value) -> bool| get(key).filter(|v| keep(v)).cloned();
    let present = |v: &Value| truthy(Some(v));
    let null = || Value::Null;

    let mut entries: Vec<(&str, Option<Value>)> = vec![("id", get("id").cloned())];
    for key in [
        "projectId",
        "conversationId",
        "assistantMessageId",
        "clientRequestId",
        "agentId",
    ] {
        entries.push((key, Some(text(key))));
    }
    for key in [
        "designSystemId",
        "designSystemRequestedId",
        "designSystemSelectionSource",
        "designSystemDigest",
    ] {
        entries.push((key, Some(or(key, null()))));
    }
    let snapshot = kept("appliedPluginSnapshotId", &|v| {
        v.as_str().is_some_and(|s| !s.is_empty())
    });
    entries.extend([
        (
            "appliedPluginSnapshotId",
            Some(snapshot.unwrap_or(Value::Null)),
        ),
        ("pluginId", Some(or("pluginId", null()))),
        (
            "strategyRolloutDecision",
            Some(or("strategyRolloutDecision", null())),
        ),
        ("status", get("status").cloned()),
        ("createdAt", get("createdAt").cloned()),
        ("updatedAt", get("updatedAt").cloned()),
        ("startedAt", get("startedAt").cloned()),
        ("terminalAt", Some(or("terminalAt", null()))),
        ("cancelRequested", Some(false.into())),
        ("cancelOrigin", Some(or("cancelOrigin", null()))),
        ("terminalTrigger", Some(or("terminalTrigger", null()))),
        ("childPid", Some(null())),
        ("processGroupId", Some(null())),
        ("childExited", Some(true.into())),
        (
            "childExitObservedAt",
            Some(or("childExitObservedAt", null())),
        ),
        ("exitCode", get("exitCode").cloned()),
        ("signal", get("signal").cloned()),
    ]);
    for key in [
        "error",
        "errorCode",
        "failureCategory",
        "failureDetail",
        "failureAction",
        "retryable",
    ] {
        entries.push((key, Some(or(key, null()))));
    }
    entries.extend([
        ("resumable", Some(or("resumable", false.into()))),
        (
            "endedWithUnfinishedWork",
            Some(truthy(get("endedWithUnfinishedWork")).into()),
        ),
        (
            "mediaTaskFailures",
            kept("mediaTaskFailures", &|v| {
                v.as_array().is_some_and(|list| !list.is_empty())
            }),
        ),
        ("artifactCount", kept("artifactCount", &Value::is_number)),
        ("artifactPaths", kept("artifactPaths", &Value::is_array)),
        ("eventsLogPath", Some(events_log_path.into())),
        (
            "workspace",
            Some(serde_json::json!({
                "storage": { "kind": "od-owned", "baseDir": null },
                "provenance": null,
            })),
        ),
        (
            "mediaExecution",
            Some(serde_json::json!({ "mode": "enabled" })),
        ),
        ("toolBundle", Some(serde_json::json!({ "mcpServers": [] }))),
        ("promptCache", kept("promptCache", &present)),
        (
            "nativeSessionRecovery",
            kept("nativeSessionRecovery", &present),
        ),
        ("browserUse", kept("browserUse", &present)),
        ("clientType", kept("clientType", &Value::is_string)),
        (
            "externalPluginAnalytics",
            kept("externalPluginAnalytics", &present),
        ),
        (
            "manualResumeAttemptCount",
            kept("manualResumeAttemptCount", &Value::is_number),
        ),
        (
            "rechargeWaitDurationMs",
            kept("rechargeWaitDurationMs", &Value::is_number),
        ),
        (
            "artifactOriginStatus",
            kept("artifactOriginStatus", &Value::is_string),
        ),
        (
            "artifactVersionId",
            kept("artifactVersionId", &Value::is_string),
        ),
        (
            "deliverableValid",
            kept("deliverableValid", &Value::is_boolean),
        ),
        (
            "deliverableValidation",
            kept("deliverableValidation", &Value::is_string),
        ),
        (
            "deliverableEntryFile",
            kept("deliverableEntryFile", &Value::is_string),
        ),
        (
            "deliverableArtifactKind",
            kept("deliverableArtifactKind", &Value::is_string),
        ),
        (
            "deliverableSyntaxRepair",
            kept("deliverableSyntaxRepair", &present),
        ),
        (
            "deliverableSyntaxValidation",
            kept("deliverableSyntaxValidation", &present),
        ),
        ("strategyTask", kept("strategyTask", &present)),
        ("terminalLifecycle", kept("terminalLifecycle", &present)),
        ("executionDiagnostics", diagnostics::build(state, events)),
    ]);
    entries
        .into_iter()
        .filter_map(|(key, value)| Some((key.to_owned(), value?)))
        .collect()
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use serde::Deserialize;

    use super::super::journal;
    use super::*;

    /// `tools/parity/status-golden.mjs` writes it from the engine's own answers. Each case holds
    /// its body as the leaves that differ from an earlier case's (`from`); see the generator.
    const GOLDEN: &str = include_str!("golden/status.json");

    #[derive(Deserialize)]
    struct Golden {
        cases: Vec<Case>,
    }

    #[derive(Deserialize)]
    struct Case {
        name: String,
        state: Map<String, Value>,
        events: String,
        from: Option<usize>,
        changed: BTreeMap<String, Value>,
        removed: Vec<String>,
    }

    /// A body as JSON-pointer leaves: a non-empty object is walked into, anything else is a leaf.
    fn flatten(value: &Value, path: String, into: &mut BTreeMap<String, Value>) {
        match value {
            Value::Object(map) if !map.is_empty() => {
                for (key, inner) in map {
                    let key = key.replace('~', "~0").replace('/', "~1");
                    flatten(inner, format!("{path}/{key}"), into);
                }
            }
            _ => {
                into.insert(path, value.clone());
            }
        }
    }

    /// JSON equality, numbers compared as `f64`.
    fn same(one: &Value, other: &Value) -> bool {
        match (one, other) {
            (Value::Number(a), Value::Number(b)) => a.as_f64() == b.as_f64(),
            (Value::Array(a), Value::Array(b)) => {
                a.len() == b.len() && a.iter().zip(b).all(|(x, y)| same(x, y))
            }
            (Value::Object(a), Value::Object(b)) => {
                a.len() == b.len()
                    && a.iter()
                        .all(|(key, x)| b.get(key).is_some_and(|y| same(x, y)))
            }
            _ => one == other,
        }
    }

    #[test]
    fn golden_cases_match_the_engine() {
        let golden: Golden = serde_json::from_str(GOLDEN).expect("golden file");
        assert!(golden.cases.len() >= 60, "{} cases", golden.cases.len());
        let mut bodies: Vec<BTreeMap<String, Value>> = Vec::new();
        let mut failures = Vec::new();
        for case in &golden.cases {
            let mut expected = case
                .from
                .map(|from| bodies[from].clone())
                .unwrap_or_default();
            for path in &case.removed {
                expected.remove(path);
            }
            expected.extend(case.changed.clone());
            bodies.push(expected.clone());

            let id = case.state["id"].as_str().expect("id");
            let events = journal::parse(&case.events);
            let found = body(
                &case.state,
                &events,
                &format!("/meranti/runs/{id}/events.jsonl"),
            );
            // Read back from its text, as the golden numbers were.
            let text = serde_json::to_string(&Value::Object(found)).expect("body text");
            let mut leaves = BTreeMap::new();
            flatten(
                &serde_json::from_str(&text).expect("body"),
                String::new(),
                &mut leaves,
            );
            for (path, value) in &expected {
                match leaves.get(path) {
                    Some(found) if same(found, value) => {}
                    found => failures.push(format!(
                        "{}: {path}: expected {value}, found {found:?}",
                        case.name
                    )),
                }
            }
            for path in leaves.keys().filter(|path| !expected.contains_key(*path)) {
                failures.push(format!("{}: {path}: not expected", case.name));
            }
        }
        assert!(
            failures.is_empty(),
            "{} differences, first:\n{}",
            failures.len(),
            failures[..failures.len().min(30)].join("\n")
        );
    }
}
