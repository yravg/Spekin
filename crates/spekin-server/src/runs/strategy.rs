//! What a run's status adds from the engine's database for a staged strategy task: the task as
//! this run saw it (`projectStrategyTask`), and the state of its telemetry (`telemetryForRun`).
//! A task record this server cannot read back as the engine would leaves the run to the engine,
//! which drops the task and marks the record.
//!
//! One difference: the engine also checks the task's frozen skill package, plugin snapshot and
//! prompt schemas; here only the record's own fields, its run chain and the stored texts' hashes
//! are checked.

use std::fmt::Write as _;
use std::path::Path;

use rusqlite::types::ValueRef;
use rusqlite::{Connection, OptionalExtension};
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};

use crate::conversations::db::{failed, number};
use crate::conversations::tasks;
use crate::projects::Refusal;

/// A row as JSON values by column name.
type Row = Map<String, Value>;

fn rows(db: &Connection, sql: &str, key: &str) -> rusqlite::Result<Vec<Row>> {
    let mut query = db.prepare(sql)?;
    let names: Vec<String> = query
        .column_names()
        .iter()
        .map(|n| (*n).to_owned())
        .collect();
    let found = query.query_map([key], |row| {
        let mut map = Row::new();
        for (index, name) in names.iter().enumerate() {
            let value = match row.get_ref(index)? {
                ValueRef::Null | ValueRef::Blob(_) => Value::Null,
                #[allow(clippy::cast_precision_loss)] // As the engine's driver reads them.
                ValueRef::Integer(n) => number(n as f64),
                ValueRef::Real(n) => number(n),
                ValueRef::Text(text) => Value::String(String::from_utf8_lossy(text).into_owned()),
            };
            map.insert(name.clone(), value);
        }
        Ok(map)
    })?;
    found.collect()
}

fn unreadable() -> Refusal {
    Refusal::not_ported("a run whose task record only the engine can judge")
}

fn text<'a>(row: &'a Row, key: &str) -> Result<&'a str, Refusal> {
    row.get(key)
        .and_then(Value::as_str)
        .filter(|text| !text.is_empty())
        .ok_or_else(unreadable)
}

/// A column that holds one of these words, or (with `optional`) nothing.
fn word<'a>(row: &'a Row, key: &str, words: &[&str]) -> Result<&'a str, Refusal> {
    text(row, key).and_then(|found| {
        words
            .contains(&found)
            .then_some(found)
            .ok_or_else(unreadable)
    })
}

fn whole(row: &Row, key: &str) -> Result<u64, Refusal> {
    row.get(key).and_then(Value::as_u64).ok_or_else(unreadable)
}

/// The stored text of a run's turn, still the one that was hashed.
fn intact(row: &Row) -> Result<(), Refusal> {
    let body = row
        .get("final_text")
        .and_then(Value::as_str)
        .ok_or_else(unreadable)?;
    let mut hash = String::new();
    for byte in Sha256::digest(body.as_bytes()) {
        let _ = write!(hash, "{byte:02x}");
    }
    let same = whole(row, "final_text_utf8_bytes")? == body.len() as u64
        && text(row, "final_text_sha256")? == hash;
    same.then_some(()).ok_or_else(unreadable)
}

/// `StrategySettlementFactsV2Schema`: known keys only, each of its type.
fn facts(row: &Row) -> Result<Option<Value>, Refusal> {
    let Some(stored) = row.get("settlement_facts_json").filter(|v| !v.is_null()) else {
        return Ok(None);
    };
    let stored = stored.as_str().ok_or_else(unreadable)?;
    let Ok(Value::Object(facts)) = serde_json::from_str(stored) else {
        return Err(unreadable());
    };
    const KINDS: [&str; 8] = [
        "html",
        "image",
        "video",
        "audio",
        "document",
        "presentation",
        "pdf",
        "text",
    ];
    let one = |value: &Value, words: &[&str]| value.as_str().is_some_and(|v| words.contains(&v));
    let known = facts.iter().all(|(key, value)| match key.as_str() {
        "deliverableValid"
        | "truncated"
        | "todoUnfinished"
        | "askedUserQuestion"
        | "productionReady"
        | "emptyReply"
        | "hostDeliveryFailure" => value.is_boolean(),
        "physicalStatus" => one(value, &["succeeded", "failed", "canceled"]),
        "executionIntent" => one(value, &["produce", "plan_only"]),
        "deliveryState" => one(
            value,
            &[
                "answer",
                "waiting",
                "pending",
                "delivered",
                "incomplete",
                "unknown",
            ],
        ),
        "productionSignal" => one(value, &["accepted", "missing", "rejected", "non_terminal"]),
        "outputGoal" => value
            .as_array()
            .is_some_and(|list| list.len() <= 8 && list.iter().all(|v| one(v, &KINDS))),
        _ => false,
    });
    known
        .then_some(Some(Value::Object(facts)))
        .ok_or_else(unreadable)
}

/// `normalizeStrategySettlementReason`.
fn reason(row: &Row) -> Result<Option<&'static str>, Refusal> {
    let Some(stored) = row.get("settlement_reason").filter(|v| !v.is_null()) else {
        return Ok(None);
    };
    Ok(Some(match stored.as_str() {
        Some("production_ready" | "continued") => "continued",
        Some("question") => "question",
        Some(
            "ended" | "deliverable_valid" | "plan_only" | "truncated" | "todo_unfinished"
            | "text_only" | "empty_reply" | "run_failed" | "canceled" | "interrupted",
        ) => "ended",
        _ => return Err(unreadable()),
    }))
}

/// A database made before the engine had these tables has none of their rows.
fn absent(error: &rusqlite::Error) -> bool {
    error.to_string().contains("no such table: strategy_")
}

/// The task of a run, as that run saw it; `None` for a run of no task. `state` is the run's own
/// record, which must still own the task.
pub(crate) fn projection(
    db: &Connection,
    run: &str,
    state: &Map<String, Value>,
    now: i64,
) -> Result<Option<Map<String, Value>>, Refusal> {
    let owner = state
        .get("odNextTaskInputSnapshot")
        .filter(|v| v.is_object());
    let found = rows(
        db,
        "SELECT e.* FROM strategy_task_runs m
           JOIN strategy_task_executions e ON e.task_execution_id = m.task_execution_id
          WHERE m.run_id = ?1",
        run,
    );
    let task = match found {
        Ok(found) => found.into_iter().next(),
        Err(error) if absent(&error) => None,
        Err(error) => return Err(failed(error)),
    };
    let Some(task) = task else {
        // A run that holds a task's input with no record of the task is the engine's to fail.
        return if owner.is_some() {
            Err(unreadable())
        } else {
            Ok(None)
        };
    };

    let id = text(&task, "task_execution_id")?;
    let project = text(&task, "project_id")?;
    let conversation = text(&task, "conversation_id")?;
    let snapshot = text(&task, "snapshot_id")?;
    let version = text(&task, "strategy_version")?;
    let package = text(&task, "strategy_package_hash")?;
    let outcome = word(
        &task,
        "outcome",
        &[
            "running",
            "clarification_required",
            "plan_ready",
            "completed",
            "blocked",
            "canceled",
        ],
    )?;
    const STAGES: [&str; 4] = ["request", "clarification", "contract_repair", "production"];
    let stage = word(&task, "input_stage", &STAGES)?;
    let optional = |key: &str, words: &[&str]| match task.get(key) {
        None | Some(Value::Null) => Ok(Value::Null),
        Some(_) => word(&task, key, words).map(Value::from),
    };
    let route = optional("route", &["direct_edit", "full_plan"])?;
    let mode = optional("execution_mode", &["simple", "complex"])?;
    let intent = optional("execution_intent", &["produce", "plan_only"])?;
    if whole(&task, "schema_version")? != 1 || text(&task, "strategy_id")? != "od-next-strategy" {
        return Err(unreadable());
    }
    let belongs: Option<i64> = db
        .query_row(
            "SELECT 1 FROM conversations WHERE id = ?1 AND project_id = ?2",
            [conversation, project],
            |row| row.get(0),
        )
        .optional()
        .map_err(failed)?;

    // The run's own record must own the task it is mapped to.
    let frozen: Value = serde_json::from_str(text(&task, "frozen_input_identity_json")?)
        .map_err(|_| unreadable())?;
    let owner = owner.ok_or_else(unreadable)?;
    let ran = |key: &str| state.get(key).and_then(Value::as_str);
    let own = owner.get("taskExecutionId").and_then(Value::as_str) == Some(id)
        && owner.get("manifestSha256").is_some_and(Value::is_string)
        && owner.get("manifestSha256") == frozen.get("taskInputManifestSha256")
        && ran("projectId") == Some(project)
        && ran("conversationId") == Some(conversation)
        && ran("agentId") == Some(text(&task, "selected_agent_id")?);
    // A record from before the stamp has no snapshot of its own, and is shown the task's.
    let stamped = !state.contains_key("appliedPluginSnapshotId")
        || ran("appliedPluginSnapshotId") == Some(snapshot);
    if belongs.is_none() || !own || !stamped {
        return Err(unreadable());
    }

    let chain = rows(
        db,
        "SELECT * FROM strategy_task_runs WHERE task_execution_id = ?1 ORDER BY task_run_index ASC",
        id,
    )
    .map_err(failed)?;
    let mut ids = Vec::new();
    for (index, mapping) in chain.iter().enumerate() {
        if whole(mapping, "task_run_index")? != index as u64 {
            return Err(unreadable());
        }
        word(mapping, "input_stage", &STAGES)?;
        intact(mapping)?;
        ids.push(text(mapping, "run_id")?);
    }
    let latest = text(&task, "latest_run_id")?;
    let ends = ids.first() == Some(&text(&task, "initial_run_id")?)
        && ids.last() == Some(&latest)
        && chain.last().map(|m| text(m, "input_stage")).transpose()? == Some(stage);
    let viewed = ids.iter().position(|id| *id == run).filter(|_| ends);
    let Some(viewed) = viewed else {
        return Err(unreadable());
    };

    let settled = facts(&chain[viewed])?;
    let valid = settled
        .as_ref()
        .and_then(|facts| facts.get("deliverableValid").cloned())
        .or_else(|| {
            let kept = task.get("deliverable_valid").filter(|v| !v.is_null())?;
            (run == latest).then(|| Value::Bool(kept.as_f64() == Some(1.0)))
        });
    let terminal = matches!(outcome, "completed" | "blocked" | "canceled");
    // The task's active run while it runs, its last once it has ended: the latest either way.
    let next = ids.get(viewed + 1).copied().filter(|_| !terminal);
    let mappings: Vec<Value> = ids
        .iter()
        .enumerate()
        .filter(|(_, id)| **id == run || **id == latest || Some(**id) == next)
        .map(|(index, id)| json!({"runId": id, "taskRunIndex": index}))
        .collect();

    let mut shown = Map::new();
    let mut put = |key: &str, value: Option<Value>| {
        if let Some(value) = value {
            shown.insert(key.to_owned(), value);
        }
    };
    put("taskExecutionId", Some(id.into()));
    put(
        "display",
        tasks::display(db, id, project, conversation, now)?,
    );
    put(
        "strategy",
        Some(json!({
            "id": "od-next-strategy", "version": version,
            "packageHash": package, "snapshotId": snapshot,
        })),
    );
    put("inputStage", Some(stage.into()));
    put("settlementReason", reason(&chain[viewed])?.map(Value::from));
    put("settlementFacts", settled);
    put("deliverableValid", valid);
    put("outcome", Some(outcome.into()));
    put("route", Some(route));
    put("executionMode", Some(mode));
    put(
        "executionIntent",
        Some(intent).filter(|intent| intent == "plan_only"),
    );
    put("activeRunId", Some(latest.into()));
    put("runMappings", Some(mappings.into()));
    put("nextRunId", next.map(Value::from));
    put("terminal", Some(terminal.into()));
    Ok(Some(shown))
}

/// The state of a task's trace delivery, with the trace the engine kept a receipt of. `od` is the
/// engine's data folder. `None` where the engine answers nothing.
pub(crate) fn telemetry(db: &Connection, od: &Path, task: &str, now: i64) -> Option<Value> {
    let found = rows(
        db,
        "SELECT * FROM strategy_task_observation_delivery WHERE task_execution_id = ?1",
        task,
    )
    .ok()?;
    let row = found.first();
    let field = |key: &str| row.and_then(|row| row.get(key));
    let words = |key: &str| field(key).filter(|v| v.is_string());
    let dropped = words("drop_reason");
    let status = match field("status") {
        Some(Value::String(status)) if status == "pending" && dropped.is_some_and(|d| d != "") => {
            "failed".into()
        }
        Some(status) if !status.is_null() => status.clone(),
        _ => Value::from("unknown"),
    };
    let key = words("idempotency_key").and_then(Value::as_str);
    let receipt = row.and_then(|_| receipt(od, task, key));
    let kept = |name: &str| {
        receipt
            .as_ref()
            .and_then(|r| r.get(name).cloned())
            .unwrap_or(Value::Null)
    };
    let reason = match (dropped, row) {
        (Some(dropped), _) => dropped.clone(),
        (None, Some(_)) => Value::Null,
        (None, None) => "delivery_not_recorded".into(),
    };
    Some(json!({
        "version": 1, "taskExecutionId": task, "status": status,
        "traceId": kept("traceId"), "protocol": kept("protocol"), "transport": kept("transport"),
        "attemptCount": field("attempt_count").cloned().unwrap_or(Value::Null),
        "reason": reason,
        "environment": field("environment").cloned().unwrap_or(Value::Null),
        "sampledAt": now, "remoteVerification": "not_checked",
    }))
}

fn receipt(od: &Path, task: &str, key: Option<&str>) -> Option<Value> {
    let mut name = String::new();
    for byte in Sha256::digest(task.as_bytes()) {
        let _ = write!(name, "{byte:02x}");
    }
    let file = od.join("task-telemetry-receipts").join(name + ".json");
    let receipt: Value = serde_json::from_slice(&std::fs::read(file).ok()?).ok()?;
    let is = |name: &str| receipt.get(name).and_then(Value::as_str);
    let matches = is("taskExecutionId") == Some(task)
        && key.is_none_or(|key| is("idempotencyKey") == Some(key))
        && is("traceId").is_some_and(|id| !id.is_empty())
        && matches!(is("protocol"), Some("legacy-v1" | "otlp-v4"))
        && matches!(is("transport"), Some("langfuse" | "relay" | "vela"));
    matches.then_some(receipt)
}
