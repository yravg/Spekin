//! Which projects and conversations still wait for an answer to a question form
//! (`listProjectsAwaitingInput`, `listConversationsAwaitingInput`, db.ts): the newest reply that
//! shows a form, with no message of the user after it. Asked here for the one project or
//! conversation a run list names.

use rusqlite::{Connection, params};

use super::question_form::emitted_renderable_question_form;

pub(crate) enum Part {
    Project,
    Conversation,
}

pub(crate) fn waiting(db: &Connection, part: Part, id: &str) -> rusqlite::Result<bool> {
    let of = match part {
        Part::Project => "c.project_id",
        Part::Conversation => "m.conversation_id",
    };
    let mut candidates = db.prepare(&format!(
        "SELECT m.conversation_id, m.created_at, m.position, m.content
           FROM messages m
           JOIN conversations c ON c.id = m.conversation_id
          WHERE {of} = ?1 AND m.role = 'assistant'
            AND (LOWER(m.content) LIKE '%<question-form%' OR LOWER(m.content) LIKE '%<ask-question%')
          ORDER BY m.created_at DESC, m.position DESC"
    ))?;
    let mut rows = candidates.query([id])?;
    while let Some(row) = rows.next()? {
        let content: String = row.get(3)?;
        if !emitted_renderable_question_form(&content) {
            continue;
        }
        let conversation: String = row.get(0)?;
        let at: rusqlite::types::Value = row.get(1)?;
        let position: rusqlite::types::Value = row.get(2)?;
        let answered = db
            .prepare(
                "SELECT 1 FROM messages reply
                  WHERE reply.conversation_id = ?1 AND reply.role = 'user'
                    AND (reply.created_at > ?2 OR (reply.created_at = ?2 AND reply.position > ?3))
                  LIMIT 1",
            )?
            .exists(params![conversation, at, position])?;
        return Ok(!answered);
    }
    Ok(false)
}
