//! What the engine adds to a staged strategy task's turns when it lists messages: each run's place
//! in its task, and the task's state as the chat shows it (`strategyTaskTurnsForRunIds` and
//! `projectTaskDisplay`). Read only: the engine's tasks are its own to move.
//!
//! One difference: the engine leaves the state out for a task record it cannot read back whole;
//! here it is made from the two columns' worth of facts it needs.

use std::collections::HashMap;

use regex::Regex;
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Map, Value, json};

use super::db::{column, failed, number, text, truthy};
use super::messages;
use crate::projects::Refusal;

/// A database made before the engine had strategy tasks has none to show.
fn no_task_tables(error: &rusqlite::Error) -> bool {
    error.to_string().contains("no such table: strategy_task_")
}

/// A run's place in its task, if the task is this conversation's or its record is gone.
fn turn(
    db: &Connection,
    run: &str,
    project: &str,
    conversation: &str,
) -> rusqlite::Result<Option<Map<String, Value>>> {
    let query = db.prepare_cached(
        "SELECT r.task_execution_id AS task, r.task_run_index AS run_index, t.outcome AS outcome,
                t.deliverable_valid AS valid, t.blocked_visible_text AS why
           FROM strategy_task_runs r
           LEFT JOIN strategy_task_executions t ON t.task_execution_id = r.task_execution_id
          WHERE r.run_id = ?1
            AND (t.task_execution_id IS NULL OR (t.project_id = ?2 AND t.conversation_id = ?3))",
    );
    let mut query = match query {
        Ok(query) => query,
        Err(error) if no_task_tables(&error) => return Ok(None),
        Err(error) => return Err(error),
    };
    let found = query
        .query_row(params![run, project, conversation], |row| {
            Ok((
                text(row, "task")?,
                column(row, "run_index")?,
                text(row, "outcome")?,
                column(row, "valid")?,
                text(row, "why")?,
            ))
        })
        .optional()?;
    let Some((Some(task), Some(index @ Value::Number(_)), outcome, valid, why)) = found else {
        return Ok(None);
    };
    let is = |word: &str| outcome.as_deref() == Some(word);
    let why = why.filter(|why| is("blocked") && !why.trim().is_empty());
    let fields = json!({
        "strategyTaskExecutionId": task,
        "strategyTaskRunIndex": index,
        "strategyTaskDelivered": is("completed") && valid == Some(json!(1)),
        "strategyTaskBlocked": is("blocked"),
        "strategyTaskBlockedText": why,
    });
    Ok(fields.as_object().cloned())
}

/// One stretch of a run's work; an open one has no end yet.
struct Span {
    start: f64,
    end: Option<f64>,
    attempt: f64,
}

/// `display_timing_json`, or nothing when any of it is not as the engine writes it.
struct Timing {
    spans: Vec<Span>,
    status: String,
    done: Option<Value>,
    handoff_ended_at: Option<f64>,
}

fn timing(text: Option<&str>) -> Option<Timing> {
    let value: Value = serde_json::from_str(text.filter(|t| !t.is_empty())?).ok()?;
    let instant = |v: &Value| v.as_f64().filter(|n| *n >= 0.0);
    // A field that may be left out, but must be an instant when it is there.
    let optional = |name: &str| match value.get(name) {
        None => Some(None),
        Some(v) => instant(v).map(Some),
    };
    optional("settledAt")?;
    let handoff_ended_at = optional("handoffEndedAt")?;
    let spans = value.get("spans")?.as_array()?.iter().map(|span| {
        let start = instant(span.get("start")?)?;
        let attempt = instant(span.get("attempt")?).filter(|n| n.fract() == 0.0)?;
        let end = match span.get("end") {
            None => None,
            Some(end) => Some(end.as_f64().filter(|end| *end >= start)?),
        };
        Some(Span {
            start,
            end,
            attempt,
        })
    });
    Some(Timing {
        spans: spans.collect::<Option<Vec<_>>>()?,
        status: value.get("status")?.as_str()?.to_owned(),
        done: value.get("done").cloned(),
        handoff_ended_at,
    })
}

struct Run {
    revision: f64,
    outcome: Option<String>,
    run: String,
    index: f64,
    timing: Option<Timing>,
    reason: Option<String>,
    facts: Option<String>,
}

fn runs(
    db: &Connection,
    task: &str,
    project: &str,
    conversation: &str,
) -> rusqlite::Result<Vec<Run>> {
    let mut query = db.prepare_cached(
        "SELECT t.revision AS revision, t.outcome AS outcome, r.run_id AS run,
                r.task_run_index AS run_index, r.display_timing_json AS timing,
                r.settlement_reason AS reason, r.settlement_facts_json AS facts
           FROM strategy_task_executions t
           JOIN strategy_task_runs r ON r.task_execution_id = t.task_execution_id
          WHERE t.project_id = ?1 AND t.conversation_id = ?2 AND t.task_execution_id = ?3
          ORDER BY t.created_at, t.rowid, r.task_run_index",
    )?;
    let rows = query.query_map(params![project, conversation, task], |row| {
        let figure = |name| Ok::<_, rusqlite::Error>(column(row, name)?.and_then(|v| v.as_f64()));
        Ok(Run {
            revision: figure("revision")?.unwrap_or(0.0),
            outcome: text(row, "outcome")?,
            run: text(row, "run")?.unwrap_or_default(),
            index: figure("run_index")?.unwrap_or(0.0),
            timing: timing(text(row, "timing")?.as_deref()),
            reason: text(row, "reason")?,
            facts: text(row, "facts")?,
        })
    })?;
    rows.collect()
}

/// Whether the latest run's reply closed with its own done marker.
fn concluded(db: &Connection, run: &str, conversation: &str) -> Result<bool, Refusal> {
    let message: Option<String> = db
        .query_row(
            "SELECT id FROM messages WHERE run_id = ?1 AND conversation_id = ?2
              AND role = 'assistant' ORDER BY position DESC LIMIT 1",
            [run, conversation],
            |row| row.get(0),
        )
        .optional()
        .map_err(failed)?;
    let Some(message) = message else {
        return Ok(false);
    };
    let found = messages::get(db, &message, Some(conversation))?;
    Ok(found.is_some_and(|m| done_conclusion(m.get("events"))))
}

/// The task as the chat shows it (`TaskDisplayProjection`); nothing for a task with no run here.
pub(crate) fn display(
    db: &Connection,
    task: &str,
    project: &str,
    conversation: &str,
    now: i64,
) -> Result<Option<Value>, Refusal> {
    let rows = runs(db, task, project, conversation).map_err(failed)?;
    let Some(latest) = rows.last() else {
        return Ok(None);
    };
    let facts: Value = latest
        .facts
        .as_deref()
        .and_then(|f| serde_json::from_str(f).ok())
        .unwrap_or_else(|| json!({}));
    let fact = |name: &str| truthy(facts.get(name));
    let physical = match &latest.timing {
        Some(timing) => Some(timing.status.as_str()),
        None => facts.get("physicalStatus").and_then(Value::as_str),
    };
    let noted = latest.timing.as_ref().and_then(|t| t.done.as_ref());
    let mut done = noted == Some(&Value::Bool(true));
    if noted.is_none() && physical == Some("succeeded") && fact("todoUnfinished") {
        done = concluded(db, &latest.run, conversation)?;
    }
    let running = latest.outcome.as_deref() == Some("running");
    let queued_next = running && latest.index > 0.0 && latest.timing.is_none();
    let state = if physical == Some("running") || queued_next {
        "running"
    } else if physical == Some("queued") || (running && latest.timing.is_none()) {
        "preparing"
    } else if physical == Some("failed") {
        "failed"
    } else if physical == Some("canceled") || latest.outcome.as_deref() == Some("canceled") {
        "canceled"
    } else if latest.reason.as_deref() == Some("question") || fact("askedUserQuestion") {
        "waiting"
    } else if fact("todoUnfinished") && !done {
        "incomplete"
    } else if running {
        "preparing"
    } else {
        "completed"
    };

    // The task's own time: from each run's spans, a run's first attempt carrying on the last.
    let (mut trusted, mut began) = (true, false);
    let mut segments: Vec<(f64, Option<f64>)> = Vec::new();
    for (position, row) in rows.iter().enumerate() {
        let Some(timing) = &row.timing else {
            if position == rows.len() - 1 && row.outcome.as_deref() == Some("running") {
                if let Some(last) = segments.last_mut().filter(|_| queued_next) {
                    last.1 = None;
                }
            } else {
                trusted = false;
            }
            continue;
        };
        // A successor can fail before it starts; its handoff still ends the work before it.
        if let (true, Some(ended), Some(last)) = (
            row.index > 0.0,
            timing.handoff_ended_at,
            segments.last_mut(),
        ) {
            last.1 = Some(ended);
        }
        for span in &timing.spans {
            began = true;
            match segments.last_mut().filter(|_| span.attempt == 0.0) {
                Some(prior) => prior.1 = span.end,
                None => segments.push((span.start, span.end)),
            }
        }
    }
    let elapsed: f64 = segments
        .iter()
        .map(|(start, end)| (end.unwrap_or(now as f64) - start).max(0.0))
        .sum();
    Ok(Some(json!({
        "id": task,
        "currentRunId": latest.run,
        "runIds": rows.iter().map(|row| row.run.as_str()).collect::<Vec<_>>(),
        "revision": number(1.0 + latest.revision),
        "state": state,
        "elapsedMs": (trusted && began).then(|| number(elapsed)),
        "observedAt": now,
        "ticking": state == "running" && segments.last().is_some_and(|s| s.1.is_none()),
    })))
}

/// Add to each turn of a staged task what the engine adds when it lists a conversation.
pub(crate) fn mark(
    db: &Connection,
    messages: &mut [Value],
    project: &str,
    conversation: &str,
    now: i64,
) -> Result<(), Refusal> {
    let mut shown: HashMap<String, Option<Value>> = HashMap::new();
    for message in messages {
        let Some(run) = message.get("runId").and_then(Value::as_str) else {
            continue;
        };
        if run.is_empty() {
            continue;
        }
        let Some(mut fields) = turn(db, run, project, conversation).map_err(failed)? else {
            continue;
        };
        let task = fields["strategyTaskExecutionId"]
            .as_str()
            .unwrap_or_default()
            .to_owned();
        if !shown.contains_key(&task) {
            // A task that cannot be shown must not stop the conversation being read.
            let made = display(db, &task, project, conversation, now).unwrap_or(None);
            shown.insert(task.clone(), made);
        }
        if let Some(Some(display)) = shown.get(&task) {
            fields.insert("taskDisplay".to_owned(), display.clone());
        }
        if let Some(map) = message.as_object_mut() {
            map.extend(fields);
        }
    }
    Ok(())
}

/// The ranges of Markdown code in `text`: fenced blocks, then inline spans outside them.
fn code_ranges(text: &str) -> Vec<(usize, usize)> {
    let opening = Regex::new(r"^```(?:[A-Za-z0-9_][A-Za-z0-9_+-]*)?\s*$").expect("pattern");
    let closing = Regex::new(r"^```\s*$").expect("pattern");
    let inline = Regex::new("`[^`]+`").expect("pattern");
    let mut ranges = Vec::new();
    let (mut position, mut fence) = (0, None);
    // Only a line that has ended can open or close a fence.
    while let Some(length) = text[position..].find('\n') {
        let line = &text[position..position + length];
        match fence {
            None if opening.is_match(line) => fence = Some(position),
            Some(start) if closing.is_match(line) => {
                ranges.push((start, position + length + 1));
                fence = None;
            }
            _ => {}
        }
        position += length + 1;
    }
    if let Some(start) = fence {
        ranges.push((start, text.len()));
    }
    for found in inline.find_iter(text) {
        let at = found.start();
        if !ranges.iter().any(|(start, end)| at >= *start && at < *end) {
            ranges.push((at, found.end()));
        }
    }
    ranges
}

/// `eventsHaveAuthenticatedDoneConclusion`: the run's own done marker outside code, with an
/// answer after it.
fn done_conclusion(events: Option<&Value>) -> bool {
    let Some(events) = events.and_then(Value::as_array) else {
        return false;
    };
    let (mut key, mut said) = ("", String::new());
    for event in events {
        let field = |name: &str| event.get(name).and_then(Value::as_str);
        match field("kind") {
            Some("done_key") if key.is_empty() => key = field("key").unwrap_or("").trim(),
            Some("text") => said.push_str(field("text").unwrap_or("")),
            _ => {}
        }
    }
    if key.is_empty() {
        return false;
    }
    let marker = format!("<od-done key=\"{key}\"/>");
    let code = code_ranges(&said);
    said.match_indices(&marker)
        .find(|(at, _)| !code.iter().any(|(start, end)| at >= start && at < end))
        .is_some_and(|(at, _)| {
            let after = &said[at + marker.len()..];
            !after
                .trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
                .is_empty()
        })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::done_conclusion;

    fn closed(text: &str) -> bool {
        let events = json!([{"kind": "done_key", "key": " k1 "}, {"kind": "text", "text": text}]);
        done_conclusion(Some(&events))
    }

    #[test]
    fn only_the_run_s_own_marker_outside_code_with_an_answer_after_it_counts() {
        assert!(closed("<od-done key=\"k1\"/> Done."));
        assert!(closed(
            "```\n<od-done key=\"k1\"/>\n```\n<od-done key=\"k1\"/>\nDone."
        ));
        assert!(!closed("<od-done key=\"k1\"/>  \n"));
        assert!(!closed("<od-done key=\"k2\"/> Done."));
        assert!(!closed("`<od-done key=\"k1\"/>` Done."));
        assert!(!closed("```html\n<od-done key=\"k1\"/> Done."));
        assert!(!done_conclusion(Some(
            &json!([{"kind": "text", "text": "Done."}])
        )));
        assert!(!done_conclusion(None));
    }
}
