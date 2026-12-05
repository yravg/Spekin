//! OD-B13: `agent_sessions` and native resume for the claude runs this server starts, as the
//! daemon does them (agent-session-resume.ts `resolveAgentResumeContext`,
//! `evaluateResumeInvalidation`; db.ts `upsertAgentSession`, `latestCompletedAssistantMessageId`;
//! native-session-recovery.ts; prompts/stable-sections.ts; server.ts `persistDeliveredAgentSessionState`).
//!
//! Ported from the OpenDesign daemon (Apache-2.0, copyright the OpenDesign authors; see NOTICE).

use rusqlite::{Connection, OptionalExtension, params};
use sha2::{Digest, Sha256};

use super::js::Js;

/// The stored row of a conversation's claude session.
#[derive(Debug, Clone, Default)]
pub(crate) struct Stored {
    pub session_id: String,
    pub stable_prompt_hash: Option<String>,
    pub stable_prompt_sections: Option<String>,
    pub model: Option<String>,
    pub cwd: Option<String>,
    pub last_message_id: Option<String>,
}

/// `resolveAgentResumeContext` for agent `claude`.
#[derive(Debug, Clone)]
pub(crate) struct Context {
    pub stored_session_id: Option<String>,
    pub resume_session_id: Option<String>,
    pub new_session_id: String,
    pub is_resuming: bool,
    pub stored_stable_hash: Option<String>,
    pub stored_sections: Option<Vec<(String, String)>>,
    pub invalidation: Option<&'static str>,
    /// OD-B19: the stored row's cursor (`storedLastMessageId`), present even when the guard refused it.
    pub stored_last_message: Option<String>,
}

/// `getAgentSessionRecord(db, conversation, 'claude')`.
pub(crate) fn stored(db: &Connection, conversation: &str) -> rusqlite::Result<Option<Stored>> {
    db.query_row(
        "SELECT session_id, stable_prompt_hash, stable_prompt_sections, model, cwd, last_message_id \
           FROM agent_sessions WHERE conversation_id = ?1 AND agent_id = 'claude'",
        [conversation],
        |r| {
            Ok(Stored {
                session_id: r.get(0)?,
                stable_prompt_hash: r.get(1)?,
                stable_prompt_sections: r.get(2)?,
                model: r.get(3)?,
                cwd: r.get(4)?,
                last_message_id: r.get(5)?,
            })
        },
    )
    .optional()
}

/// `latestCompletedAssistantMessageId(db, conversation, exclude, resumable)`.
fn latest_completed_assistant(
    db: &Connection,
    conversation: &str,
    exclude: &str,
    resumable: Option<&str>,
) -> rusqlite::Result<Option<String>> {
    db.query_row(
        "SELECT id FROM messages \
          WHERE conversation_id = ?1 AND role = 'assistant' \
            AND (id != ?2 OR id = ?3) \
            AND (run_status = 'succeeded' OR id = ?3) \
          ORDER BY position DESC LIMIT 1",
        params![conversation, exclude, resumable],
        |r| r.get(0),
    )
    .optional()
}

/// `evaluateResumeInvalidation`.
fn invalidation(
    stored: &Stored,
    model: Option<&str>,
    cwd: &str,
    latest: Option<&str>,
) -> Option<&'static str> {
    if stored.model.as_deref() != model {
        return Some("model_changed");
    }
    if stored.cwd.as_deref() != Some(cwd) {
        return Some("cwd_changed");
    }
    let Some(cursor) = stored.last_message_id.as_deref() else {
        return Some("missing_cursor");
    };
    if latest != Some(cursor) {
        return Some("conversation_advanced");
    }
    None
}

/// `resolveAgentResumeContext(db, { conversationId, agentId: 'claude', currentModel, currentCwd,
/// currentAssistantMessageId })`; `new_session` is the freshly minted id (`randomUUID()`).
pub(crate) fn resolve(
    db: &Connection,
    conversation: &str,
    model: Option<&str>,
    cwd: &str,
    assistant_message: &str,
    new_session: String,
) -> rusqlite::Result<Context> {
    let record = stored(db, conversation)?;
    let reason = match &record {
        Some(r) => {
            let latest = latest_completed_assistant(
                db,
                conversation,
                assistant_message,
                r.last_message_id.as_deref(),
            )?;
            invalidation(r, model, cwd, latest.as_deref())
        }
        None => None,
    };
    let resumable = record.is_some() && reason.is_none();
    Ok(Context {
        stored_session_id: record.as_ref().map(|r| r.session_id.clone()),
        resume_session_id: resumable
            .then(|| record.as_ref().map(|r| r.session_id.clone()))
            .flatten(),
        new_session_id: new_session,
        is_resuming: resumable,
        stored_stable_hash: if resumable {
            record.as_ref().and_then(|r| r.stable_prompt_hash.clone())
        } else {
            None
        },
        stored_sections: if resumable {
            record
                .as_ref()
                .and_then(|r| parse_sections(r.stable_prompt_sections.as_deref()))
        } else {
            None
        },
        invalidation: reason,
        stored_last_message: record.as_ref().and_then(|r| r.last_message_id.clone()),
    })
}

/// `STABLE_SECTION_NAMES`, in declaration order.
const SECTION_NAMES: [&str; 15] = [
    "memory",
    "intent",
    "mode",
    "design-system",
    "skill",
    "craft",
    "plugin",
    "strategy",
    "instructions",
    "locale",
    "media",
    "critique",
    "mcp",
    "runtime",
    "client-system",
];

/// `parseStableSections`: known names with non-empty string values, in declaration order.
pub(crate) fn parse_sections(raw: Option<&str>) -> Option<Vec<(String, String)>> {
    let raw = raw.filter(|r| !r.is_empty())?;
    let parsed: serde_json::Value = serde_json::from_str(raw).ok()?;
    let map = parsed.as_object()?;
    Some(
        SECTION_NAMES
            .iter()
            .filter_map(|name| {
                map.get(*name)
                    .and_then(serde_json::Value::as_str)
                    .filter(|v| !v.is_empty())
                    .map(|v| ((*name).to_owned(), v.to_owned()))
            })
            .collect(),
    )
}

/// What the stable prefix of a plain legacy claude turn is made of (`defaultSystemPromptInputs`
/// plus `runtimeToolPrompt`), for the section digests.
pub(crate) struct SectionInputs<'a> {
    /// `readMemoryConfig`: `profileEnabled`, `rewriteEnabled`, `verifyEnabled`.
    pub memory_hooks: [bool; 3],
    /// OD-B19 (card 3c): the personal memory body and the latched deck, media and platform signals.
    pub memory_body: &'a str,
    pub signals: [bool; 3],
    pub user_instructions: &'a str,
    pub locale: Option<&'a str>,
    pub runtime_tool_prompt: &'a str,
    /// OD-B19: the craft references a deck turn loads, and (A3) the body's `systemPrompt`.
    pub craft: Option<&'a super::prompt::craft::Craft>,
    pub client_system_prompt: Option<&'a str>,
}

/// `stableStringify` of `[[key, value], ...]` (object keys sorted by UTF-16 code unit).
fn stable_text(pairs: &[(&str, Js)]) -> String {
    Js::Arr(
        pairs
            .iter()
            .map(|(k, v)| Js::Arr(vec![Js::from(*k), sorted(v)]))
            .collect(),
    )
    .stringify()
}

fn sorted(value: &Js) -> Js {
    match value {
        Js::Obj(entries) => {
            let mut entries: Vec<(String, Js)> = entries
                .iter()
                .map(|(k, v)| (k.clone(), sorted(v)))
                .collect();
            entries.sort_by(|(a, _), (b, _)| a.encode_utf16().cmp(b.encode_utf16()));
            Js::Obj(entries)
        }
        Js::Arr(items) => Js::Arr(items.iter().map(sorted).collect()),
        other => other.clone(),
    }
}

fn digest(pairs: &[(&str, Js)]) -> String {
    format!("{:x}", Sha256::digest(stable_text(pairs).as_bytes()))[..16].to_owned()
}

/// `computeStableSectionHashes` for a plain legacy claude turn: the sections whose inputs are
/// present, in declaration order.
pub(crate) fn sections(input: &SectionInputs<'_>) -> Vec<(String, String)> {
    let [profile, rewrite, verify] = input.memory_hooks;
    let mut out = vec![
        (
            "memory",
            digest(&[
                ("memoryBody", Js::from(input.memory_body)),
                (
                    "memoryHooks",
                    Js::obj()
                        .with("profile", profile)
                        .with("rewrite", rewrite)
                        .with("verify", verify),
                ),
            ]),
        ),
        (
            "intent",
            digest(&[
                ("freeformDeckSignal", Js::Bool(input.signals[0])),
                ("mediaHintSignal", Js::Bool(input.signals[1])),
                ("platformHintSignal", Js::Bool(input.signals[2])),
            ]),
        ),
        (
            "mode",
            digest(&[
                ("sessionMode", Js::from("design")),
                ("executionProfile", Js::from("filesystem")),
                ("streamFormat", Js::from("claude-stream-json")),
            ]),
        ),
    ];
    // OD-B19: the craft references (`craftBody`, `craftSections`), only when craft loaded.
    if let Some(craft) = input.craft {
        let sections = craft
            .sections
            .iter()
            .map(|s| Js::from(s.as_str()))
            .collect();
        out.push((
            "craft",
            digest(&[
                ("craftBody", Js::from(craft.body.as_str())),
                ("craftSections", Js::Arr(sections)),
            ]),
        ));
    }
    out.push((
        "instructions",
        digest(&[("userInstructions", Js::from(input.user_instructions))]),
    ));
    if let Some(locale) = input.locale {
        out.push(("locale", digest(&[("locale", Js::from(locale))])));
    }
    out.push((
        "media",
        digest(&[
            ("mediaExecution", Js::obj().with("mode", "enabled")),
            ("audioVoiceOptions", Js::Arr(Vec::new())),
        ]),
    ));
    out.push((
        "runtime",
        digest(&[
            ("agentId", Js::from("claude")),
            ("promptCoreVariant", Js::from("slim")),
            ("runtimeToolPrompt", Js::from(input.runtime_tool_prompt)),
        ]),
    ));
    // OD-B19 (A3): the body's `systemPrompt`, when it has one.
    if let Some(system_prompt) = input.client_system_prompt {
        out.push((
            "client-system",
            digest(&[("clientSystemPrompt", Js::from(system_prompt))]),
        ));
    }
    out.into_iter().map(|(k, v)| (k.to_owned(), v)).collect()
}

/// `serializeStableSections`.
pub(crate) fn sections_json(sections: &[(String, String)]) -> String {
    Js::Obj(
        sections
            .iter()
            .map(|(k, v)| (k.clone(), Js::from(v.as_str())))
            .collect(),
    )
    .stringify()
}

/// `describeChangedStableSections(stored, current)`: the sections whose digest differs, in
/// declaration order, or `["unattributed"]`.
pub(crate) fn changed_sections(
    stored: Option<&[(String, String)]>,
    current: &[(String, String)],
) -> Js {
    let get = |list: Option<&[(String, String)]>, name: &str| {
        list.and_then(|l| l.iter().find(|(k, _)| k == name).map(|(_, v)| v.clone()))
    };
    let changed: Vec<Js> = SECTION_NAMES
        .iter()
        .filter(|name| get(stored, name) != get(Some(current), name))
        .map(|name| Js::from(*name))
        .collect();
    if changed.is_empty() {
        Js::Arr(vec![Js::from("unattributed")])
    } else {
        Js::Arr(changed)
    }
}

/// `readMemoryConfig(dataDir)`'s three hook flags (each on unless `false`).
pub(crate) fn memory_hooks(data: &std::path::Path) -> [bool; 3] {
    let config: serde_json::Value = std::fs::read(data.join("memory").join(".config.json"))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or(serde_json::Value::Null);
    let on = |key: &str| config.get(key) != Some(&serde_json::Value::Bool(false));
    [
        on("profileEnabled"),
        on("rewriteEnabled"),
        on("verifyEnabled"),
    ]
}

/// `upsertAgentSession`: one row per conversation and agent.
#[allow(clippy::too_many_arguments)] // The daemon's columns, one argument each.
pub(crate) fn upsert(
    db: &Connection,
    conversation: &str,
    session: &str,
    stable_hash: &str,
    sections: &str,
    model: Option<&str>,
    cwd: &str,
    last_message: &str,
    input_tokens: Option<f64>,
    now: f64,
) -> rusqlite::Result<usize> {
    let tokens = input_tokens.filter(|t| t.fract() == 0.0 && *t >= 0.0 && *t <= 1_000_000_000.0);
    db.execute(
        "INSERT INTO agent_sessions \
           (conversation_id, agent_id, session_id, stable_prompt_hash, stable_prompt_sections, \
            model, cwd, last_message_id, last_input_tokens, updated_at) \
           VALUES (?1, 'claude', ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9) \
         ON CONFLICT(conversation_id, agent_id) \
           DO UPDATE SET session_id = excluded.session_id, \
                         stable_prompt_hash = excluded.stable_prompt_hash, \
                         stable_prompt_sections = excluded.stable_prompt_sections, \
                         model = excluded.model, \
                         cwd = excluded.cwd, \
                         last_message_id = excluded.last_message_id, \
                         last_input_tokens = excluded.last_input_tokens, \
                         updated_at = excluded.updated_at",
        params![
            conversation,
            session,
            stable_hash,
            sections,
            model,
            cwd,
            last_message,
            tokens,
            now
        ],
    )
}

/// `redactNativeSessionHandle` for an opaque claude session id.
fn handle(session: Option<&str>) -> Js {
    match session {
        Some(id) => Js::obj()
            .with("present", true)
            .with("kind", "opaque-id")
            .with("display", Js::Null)
            .with("sha256", format!("{:x}", Sha256::digest(id.as_bytes())))
            .with("redacted", true),
        None => Js::obj()
            .with("present", false)
            .with("kind", "opaque-id")
            .with("display", Js::Null)
            .with("sha256", Js::Null)
            .with("redacted", false),
    }
}

fn recovery(state: &str, session: Option<&str>, guard: Option<&str>, at: f64) -> Js {
    Js::obj()
        .with("agentId", "claude")
        .with("state", state)
        .with("acquisition", "daemon-specified")
        .with("continuation", "native-resume-by-id")
        .with("handle", handle(session))
        .with("guardReason", guard.map_or(Js::Null, Js::from))
        .with("fallbackReason", Js::Null)
        .with("updatedAt", at)
}

/// `initialNativeSessionRecoveryMetadata` for claude (resume supported).
pub(crate) fn initial_recovery(ctx: &Context, at: f64) -> Js {
    let session = if ctx.invalidation.is_some() {
        ctx.stored_session_id
            .as_deref()
            .or(ctx.resume_session_id.as_deref())
    } else {
        ctx.resume_session_id.as_deref()
    };
    let state = if ctx.is_resuming && session.is_some() {
        "resume_attempted"
    } else if ctx.invalidation.is_some() {
        "resume_skipped"
    } else {
        "no_recoverable_session"
    };
    let guard = (state == "resume_skipped")
        .then_some(ctx.invalidation)
        .flatten();
    recovery(state, session, guard, at)
}

/// `markNativeSessionCaptured` after a delivered turn.
pub(crate) fn captured_recovery(session: &str, resumed: bool, at: f64) -> Js {
    recovery(
        if resumed {
            "resumed"
        } else {
            "captured_not_resumed"
        },
        Some(session),
        None,
        at,
    )
}

/// OD-B18: `markNativeSessionAutoReseeded` (native-session-recovery.ts): the refused session's
/// handle on the attempt's record, its state `auto_reseeded`, the reason `resume_failed`.
pub(crate) fn auto_reseeded_recovery(previous: &Js, previous_session: Option<&str>, at: f64) -> Js {
    let mut out = previous.clone();
    out.set("state", Js::from("auto_reseeded"));
    out.set("handle", handle(previous_session));
    out.set("fallbackReason", Js::from("resume_failed"));
    out.set("updatedAt", Js::Num(at));
    out
}

/// OD-B18: `clearAgentSession` (db.ts): the conversation's claude session is gone, so the next
/// attempt starts a fresh one.
pub(crate) fn clear(db: &Connection, conversation: &str) -> rusqlite::Result<usize> {
    db.execute(
        "DELETE FROM agent_sessions WHERE conversation_id = ?1 AND agent_id = 'claude'",
        [conversation],
    )
}

/// The diagnostic event that carries a recovery record.
pub(crate) fn diagnostic(recovery: Js) -> Js {
    Js::obj()
        .with("type", "native_session_recovery")
        .with("nativeSessionRecovery", recovery)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Recorded from the daemon (mock claude, rollout off, OD_TOOL_TOKEN granted, daemon at
    /// http://127.0.0.1:9452, no locale, no instructions, memory hooks on).
    #[test]
    fn sections_match_a_recorded_daemon_turn() {
        let tool = super::super::prompt::runtime_tool_prompt("http://127.0.0.1:9452", true);
        let got = sections(&SectionInputs {
            memory_hooks: [true, true, true],
            memory_body: "",
            signals: [false; 3],
            user_instructions: "",
            locale: None,
            runtime_tool_prompt: &tool,
            craft: None,
            client_system_prompt: None,
        });
        assert_eq!(
            sections_json(&got),
            r#"{"memory":"aa556211dbbf6b60","intent":"dc39983760cd1bbb","mode":"f9f429d0c4c93db5","instructions":"212477e6577dde49","media":"9d9c119470526e18","runtime":"b0d733d2540d7b0f"}"#
        );
    }

    #[test]
    fn changed_sections_name_what_moved() {
        let a = vec![
            ("memory".to_owned(), "1".to_owned()),
            ("runtime".to_owned(), "2".to_owned()),
        ];
        let b = vec![
            ("memory".to_owned(), "1".to_owned()),
            ("runtime".to_owned(), "3".to_owned()),
        ];
        assert_eq!(changed_sections(Some(&a), &b).stringify(), r#"["runtime"]"#);
        assert_eq!(
            changed_sections(Some(&a), &a).stringify(),
            r#"["unattributed"]"#
        );
        assert_eq!(
            changed_sections(None, &a).stringify(),
            r#"["memory","runtime"]"#
        );
    }
}
