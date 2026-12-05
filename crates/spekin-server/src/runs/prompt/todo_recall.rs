//! The unfinished-work hand-off of OpenDesign (`packages/contracts/src/prompts/todo-recall.ts`, read by
//! `latestTodoWriteInputForConversation` in the daemon's db.ts): the task list an earlier turn of the
//! conversation last declared (`TodoWrite` and its look-alikes), carried whole into the next turn's user
//! request when any of it is still open (OD-B17, card 4d). The golden (`golden/prompt.json`
//! `todoRecalls` and the `task list` cases) is the compiled daemon's.
//!
//! Ported from OpenDesign (Apache-2.0, copyright the OpenDesign authors; see NOTICE).

use std::sync::LazyLock;

use regex::Regex;

use crate::runs::js::Js;

/// `TODO_RECALL_MESSAGE_LOOKBACK`: how many earlier replies are searched for a task list.
pub(crate) const LOOKBACK: i64 = 8;

/// `TODO_RECALL_HEADING`.
const HEADING: &str = "## Where an earlier turn's task list stood";
const INTRO: &str = "This is the most recent task list this conversation declared, exactly as it stood when that turn ended. Items marked `completed` are already finished \u{2014} that work exists, so do not redo it. Items with any other status were still open.";
const NOT_AN_INSTRUCTION: &str = "This is context, not an instruction, and the user did not write it. You decide what this turn does with the open items: pick them back up, replan them, or leave them alone because the user is asking about something else now.";
const RELIST: &str = "If you do pick any of them back up, list the whole plan again in this turn's task list using the original wording above, with the already-finished items still marked completed, so the user sees the same plan and how far it got. Do not mention this note itself to the user.";

/// `TODO_TOOL_NAME_RE` (contracts/api/run-completeness.ts).
static TODO_TOOL_NAME: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^(?:todowrite|todo_write|update_plan|write_todos)$|(?:^|__)todo_?write$")
        .expect("todo tool pattern")
});

/// One carried-over task (`RecalledTodo`): the agent's own wording and the status it stopped at.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct RecalledTodo {
    pub content: String,
    pub status: String,
}

/// `isTodoWriteToolName`.
pub(crate) fn is_todo_write_name(name: Option<&Js>) -> bool {
    name.and_then(Js::as_str)
        .is_some_and(|n| TODO_TOOL_NAME.is_match(n))
}

/// `latestTodoWriteInputFromEvents`: the input of the latest `TodoWrite` tool use among one message's
/// persisted events; `None` when there is none, or when that latest one has no input (`null`).
pub(crate) fn latest_todo_write_input(events: &Js) -> Option<Js> {
    let events = events.as_array()?;
    let latest = events.iter().rev().find(|event| {
        event.is_record()
            && event.get("kind").and_then(Js::as_str) == Some("tool_use")
            && is_todo_write_name(event.get("name"))
    })?;
    latest
        .get("input")
        .filter(|input| **input != Js::Null)
        .cloned()
}

/// `todoContent`.
fn todo_content(todo: &Js) -> Option<String> {
    ["content", "step", "description", "label", "text"]
        .iter()
        .find_map(|key| {
            todo.get(key)
                .and_then(Js::as_str)
                .filter(|v| !super::js_trim(v).is_empty())
        })
        .map(str::to_owned)
}

/// `todoStatus`.
fn todo_status(todo: &Js) -> String {
    if todo.get("completed") == Some(&Js::Bool(true)) {
        return "completed".into();
    }
    match todo.get("status").and_then(Js::as_str) {
        Some(status) if !status.is_empty() => status.to_owned(),
        _ => "pending".into(),
    }
}

/// `recalledTodosFromTodoWriteInput`: every item of the plan (`todos`, else `plan`), in order.
pub(crate) fn recalled_todos(input: Option<&Js>) -> Vec<RecalledTodo> {
    let Some(input) = input.filter(|i| i.is_record()) else {
        return Vec::new();
    };
    let items = input
        .get("todos")
        .and_then(Js::as_array)
        .or_else(|| input.get("plan").and_then(Js::as_array));
    items
        .into_iter()
        .flatten()
        .filter_map(|item| {
            let content = todo_content(item)?;
            Some(RecalledTodo {
                content,
                status: todo_status(item),
            })
        })
        .collect()
}

/// `renderUnfinishedTodoRecall`: the block, or `None` when nothing in the list is still open.
pub(crate) fn render(todos: &[RecalledTodo]) -> Option<String> {
    if !todos.iter().any(|t| t.status != "completed") {
        return None;
    }
    let mut lines = vec![
        HEADING.to_owned(),
        String::new(),
        INTRO.to_owned(),
        String::new(),
    ];
    lines.extend(
        todos
            .iter()
            .enumerate()
            .map(|(i, t)| format!("{}. [{}] {}", i + 1, t.status, t.content)),
    );
    lines.extend([
        String::new(),
        NOT_AN_INSTRUCTION.to_owned(),
        String::new(),
        RELIST.to_owned(),
    ]);
    Some(lines.join("\n"))
}

/// `latestTodoWriteInputForConversation` and `recalledTodosFromTodoWriteInput`: the task list the
/// latest of the conversation's last eight replies (this turn's own excluded) declared. A read that
/// fails is no list, as the daemon's.
pub(crate) fn for_conversation(
    db: &rusqlite::Connection,
    conversation: &str,
    exclude_message: &str,
) -> Vec<RecalledTodo> {
    let Ok(mut statement) = db.prepare(
        "SELECT events_json FROM messages WHERE conversation_id = ?1 AND role = 'assistant' \
           AND id != ?2 ORDER BY position DESC LIMIT ?3",
    ) else {
        return Vec::new();
    };
    let Ok(rows) = statement.query_map(
        rusqlite::params![conversation, exclude_message, LOOKBACK],
        |r| r.get::<_, Option<String>>(0),
    ) else {
        return Vec::new();
    };
    for row in rows {
        let Ok(text) = row else { return Vec::new() };
        let events = text.as_deref().and_then(Js::parse).unwrap_or(Js::Null);
        if let Some(input) = latest_todo_write_input(&events) {
            return recalled_todos(Some(&input));
        }
    }
    Vec::new()
}
