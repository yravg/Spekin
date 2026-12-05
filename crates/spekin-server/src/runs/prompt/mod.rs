//! OD-B10 (run card 3): the prompt a run started here sends the agent, byte for byte what
//! OpenDesign's daemon sends for the same turn. Only the daemon's legacy composer is ported, for the
//! turns [`super::start`] takes (a plain project, claude, design mode, nothing attached); the
//! OD Next bundle (the daemon's default composer) is not, so a start the OD Next rollout would take
//! stays the daemon's.
//!
//! The pieces, in the daemon's order (server.ts `startChatRun`, runtimes/chat-prompt-inputs.ts
//! `composeChatAgentTextPayload`): the system prompt (prompts/system.ts `composeSystemPrompt`, slim
//! core), the runtime tool prompt, the per-turn host protocol (done, next-step and artifact-focus
//! markers keyed by the run's done key), the Design Files workspace hint, the echo guard and the user
//! request. The daemon's text is in `legacy.json`, cut out of the compiled daemon by
//! `tools/parity/prompt-golden.mjs` with sentinel inputs; the order, the conditions and the
//! variable parts are composed here. `promptTelemetry` and `promptCache` (the stable prompt hash
//! and the resume rule) come with it.
//!
//! Ported from the OpenDesign daemon (Apache-2.0, copyright the OpenDesign authors; see NOTICE).

// OD-B19 (card 3c): the derivations a Rust start passes to [`compose_with`]; start.rs wires them.
#[cfg_attr(not(test), allow(dead_code))]
pub(crate) mod craft;
#[cfg_attr(not(test), allow(dead_code))]
pub(crate) mod intent;
#[cfg_attr(not(test), allow(dead_code))]
pub(crate) mod mcp;
#[cfg_attr(not(test), allow(dead_code))]
pub(crate) mod memory;
pub(crate) mod od_next;
pub(crate) mod od_next_follow;
mod redact;
pub(crate) use redact::redact_prompt_text;
pub(crate) use redact::redact_secrets;
mod telemetry;
pub(crate) mod todo_recall;

use std::sync::OnceLock;

use regex::Regex;
use serde::Deserialize;
use sha2::{Digest, Sha256};

use super::js::Js;
pub(crate) use redact::JS_SPACE;
pub(crate) use redact::is_js_space;
use telemetry::Section;

const SEP: &str = "\n\n---\n\n";

/// The daemon's prompt text (`legacy.json`).
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Text {
    system_head: String,
    locale_block: String,
    system_middle: String,
    user_instructions_head: String,
    system_tail: String,
    system_end: String,
    platform_block: String,
    deck_block: String,
    media_block: String,
    memory_head: String,
    memory_rewrite: String,
    memory_verify: String,
    memory_end: String,
    form_system_override: String,
    form_generic_override: String,
    form_head: String,
    form_answered: String,
    form_discovery: String,
    form_generic: String,
    form_transcript: String,
    mcp_head: String,
    mcp_tail: String,
    continuation_head: String,
    continuation_tail: String,
    craft_head: String,
    craft_intro: String,
    runtime_tool: String,
    token_yes: String,
    token_no: String,
    host_done: String,
    host_next: String,
    next_rule_default: String,
    next_rule_locale: String,
    host_focus: String,
    workspace_intro: String,
    workspace_empty: String,
    echo_guard: String,
}

fn text() -> &'static Text {
    static TEXT: OnceLock<Text> = OnceLock::new();
    TEXT.get_or_init(|| serde_json::from_str(include_str!("legacy.json")).expect("legacy.json"))
}

/// `{{NAME}}` placeholders filled in one pass, so a value is never read as a placeholder.
fn fill(template: &str, values: &[(&str, &str)]) -> String {
    let mut out = String::with_capacity(template.len());
    let mut rest = template;
    while let Some(at) = rest.find("{{") {
        out.push_str(&rest[..at]);
        let after = &rest[at..];
        match values
            .iter()
            .find(|(name, _)| after.starts_with(&format!("{{{{{name}}}}}")))
        {
            Some((name, value)) => {
                out.push_str(value);
                rest = &after[name.len() + 4..];
            }
            None => {
                out.push_str("{{");
                rest = &after[2..];
            }
        }
    }
    out.push_str(rest);
    out
}

/// JavaScript's `String.prototype.trim`.
pub(crate) fn js_trim(value: &str) -> &str {
    value.trim_matches(is_js_space)
}

/// `normalizePromptLocale`: the trimmed tag, or `None` for none and for English.
fn prompt_locale(locale: Option<&str>) -> Option<&str> {
    let tag = js_trim(locale?);
    (!tag.is_empty() && tag.to_lowercase() != "en").then_some(tag)
}

/// `promptLanguageName`.
fn language_name(tag: &str) -> &str {
    match tag {
        "zh-CN" => "Simplified Chinese",
        "zh-TW" => "Traditional Chinese",
        other => other,
    }
}

/// `composeSystemPrompt` for a plain run: slim core, claude, design mode, no skill, design
/// system, metadata or critique; the locale, the user-level custom instructions, the personal memory
/// (OD-B19) and the conversation's latched deck, media and platform signals (OD-B19) are what change
/// it. Project-level instructions are not an input: the daemon's legacy inputs leave them out (and a
/// project with them is not taken here).
pub(crate) fn system_prompt(
    locale: Option<&str>,
    user_instructions: &str,
    signals: &intent::Signals,
    memory: &memory::Memory,
    craft: Option<&craft::Craft>,
) -> String {
    let t = text();
    let mut out = t.system_head.clone();
    if let Some(tag) = prompt_locale(locale) {
        out.push_str(&fill(
            &t.locale_block,
            &[("TAG", tag), ("NAME", language_name(tag))],
        ));
        out.push_str(SEP);
    }
    out.push_str(&t.system_middle);
    let body = js_trim(&memory.body);
    if !body.is_empty() {
        out.push_str(&t.memory_head);
        out.push_str(body);
        if memory.rewrite {
            out.push_str(&t.memory_rewrite);
        }
        if memory.verify {
            out.push_str(&t.memory_verify);
        }
        out.push_str(&t.memory_end);
    }
    let user = js_trim(user_instructions);
    if !user.is_empty() {
        out.push_str(&t.user_instructions_head);
        out.push_str(user);
    }
    // OD-B19: the craft references (`## Active craft references — <sections>`).
    if let Some(craft) = craft {
        let body = js_trim(&craft.body);
        if !body.is_empty() {
            out.push_str(&t.craft_head);
            if !craft.sections.is_empty() {
                out.push_str(" — ");
                out.push_str(&craft.sections.join(", "));
            }
            out.push_str(&t.craft_intro);
            out.push_str(body);
        }
    }
    out.push_str(&t.system_tail);
    // The turn-variable blocks, in the daemon's order (`slimTurnVariableParts`).
    for (on, block) in [
        (signals.platform, &t.platform_block),
        (signals.deck, &t.deck_block),
        (signals.media, &t.media_block),
    ] {
        if on {
            out.push_str(block);
        }
    }
    out.push_str(&t.system_end);
    out
}

/// `createAgentRuntimeToolPrompt(daemonUrl, toolTokenGrant)`.
pub(crate) fn runtime_tool_prompt(daemon_url: &str, tool_token: bool) -> String {
    let t = text();
    let token = if tool_token {
        &t.token_yes
    } else {
        &t.token_no
    };
    fill(
        &t.runtime_tool,
        &[("DAEMON_URL", daemon_url), ("TOKEN_LINE", token)],
    )
}

/// `renderChatTurnHostProtocolInstructions(key, 'ordinary', locale)`: done marker, next steps,
/// artifact focus.
pub(crate) fn host_protocol(key: &str, locale: Option<&str>) -> [String; 3] {
    let t = text();
    let rule = match prompt_locale(locale) {
        Some(tag) => fill(
            &t.next_rule_locale,
            &[("TAG", tag), ("NAME", language_name(tag))],
        ),
        None => t.next_rule_default.clone(),
    };
    [
        fill(&t.host_done, &[("KEY", key)]),
        fill(&t.host_next, &[("KEY", key), ("LANGUAGE_RULE", &rule)]),
        fill(&t.host_focus, &[("KEY", key)]),
    ]
}

/// A project file or folder as `listFiles` / `listProjectFolders` give it.
#[derive(Debug, Clone, Default)]
pub(crate) struct Entry {
    pub path: Option<String>,
    pub name: Option<String>,
    pub kind: Option<String>,
    /// `Number(entry.size)`: `NaN` when there is none.
    pub size: f64,
}

impl Entry {
    /// From an entry of the files API (`files::disk::list`, `folders`).
    pub(crate) fn from_value(value: &serde_json::Value) -> Self {
        let text = |key: &str| {
            value
                .get(key)
                .and_then(serde_json::Value::as_str)
                .map(str::to_owned)
        };
        Entry {
            path: text("path"),
            name: text("name"),
            kind: text("kind").filter(|k| !k.is_empty()),
            size: value
                .get("size")
                .and_then(serde_json::Value::as_f64)
                .unwrap_or(f64::NAN),
        }
    }
}

/// `Math.round`.
fn js_round(value: f64) -> f64 {
    (value + 0.5).floor()
}

/// `formatProjectEntrySize`.
fn entry_size(size: f64) -> String {
    if !size.is_finite() || size <= 0.0 {
        return String::new();
    }
    if size < 1024.0 {
        return format!("{} B", super::js::number(js_round(size)));
    }
    if size < 1024.0 * 1024.0 {
        return format!("{} KB", super::js::number(js_round(size / 1024.0)));
    }
    format!("{} MB", to_fixed_1(size / (1024.0 * 1024.0)))
}

/// `Number.prototype.toFixed(1)` for a positive number: on an exact tie the larger neighbour.
fn to_fixed_1(value: f64) -> String {
    let tenths = value * 10.0;
    if tenths - tenths.floor() == 0.5 {
        let n = tenths.floor() + 1.0;
        return format!("{:.1}", n / 10.0);
    }
    format!("{value:.1}")
}

/// `formatDesignFilesEntryLine(entry, fallbackKind)`.
fn entry_line(entry: &Entry, kind: &str) -> Option<String> {
    let path = entry
        .path
        .as_deref()
        .filter(|p| !p.is_empty())
        .or(entry.name.as_deref())
        .filter(|p| !p.is_empty())?;
    let size = if kind == "folder" {
        String::new()
    } else {
        entry_size(entry.size)
    };
    let label = [kind, size.as_str()]
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(", ");
    Some(format!("- `{path}` ({label})"))
}

fn plural(n: usize, word: &str) -> String {
    format!("{n} {word}{}", if n == 1 { "" } else { "s" })
}

/// `formatDesignFilesWorkspaceHint(cwd, files, folders)`.
pub(crate) fn workspace_hint(cwd: Option<&str>, files: &[Entry], folders: &[Entry]) -> String {
    let Some(cwd) = cwd.filter(|c| !js_trim(c).is_empty()) else {
        return String::new();
    };
    let t = text();
    let folder_lines: Vec<String> = folders
        .iter()
        .take(40)
        .filter_map(|f| entry_line(f, "folder"))
        .collect();
    let file_lines: Vec<String> = files
        .iter()
        .take(80)
        .filter_map(|f| entry_line(f, f.kind.as_deref().unwrap_or("file")))
        .collect();
    let mut lines = vec![
        fill(&t.workspace_intro, &[("CWD", cwd)]),
        String::new(),
        format!(
            "Current Design Files snapshot: {}, {}.",
            plural(folders.len(), "folder"),
            plural(files.len(), "file")
        ),
    ];
    if !folder_lines.is_empty() {
        let omitted = folders.len() - folder_lines.len();
        lines.push(String::new());
        lines.push("Folders:".into());
        lines.extend(folder_lines.iter().cloned());
        if omitted > 0 {
            lines.push(format!("- ... {} omitted", plural(omitted, "more folder")));
        }
    }
    if !file_lines.is_empty() {
        let omitted = files.len() - file_lines.len();
        lines.push(String::new());
        lines.push("Files:".into());
        lines.extend(file_lines.iter().cloned());
        if omitted > 0 {
            lines.push(format!("- ... {} omitted", plural(omitted, "more file")));
        }
    }
    if folder_lines.is_empty() && file_lines.is_empty() {
        lines.push(String::new());
        lines.push(t.workspace_empty.clone());
    }
    lines.join("\n")
}

/// server.ts `FORM_ANSWERS_HEADER_RE`, as JavaScript reads it.
fn form_answers_header() -> &'static Regex {
    static HEADER: OnceLock<Regex> = OnceLock::new();
    HEADER.get_or_init(|| {
        intent::js_regex(
            r"^\s*\[form answers(?:\s*[\x{2014}\-:]\s*([^\]\r\n]+))?\]\s*(?:\r?\n|$)",
            true,
        )
    })
}

/// The id of the form whose answers this prompt submits (`(match[1] || 'form').trim()`, then only
/// `[\w.-]`), when it is one.
fn form_id(prompt: &str) -> Option<String> {
    let captures = form_answers_header().captures(prompt)?;
    let raw = captures.get(1).map_or("form", |m| m.as_str());
    let raw = Some(js_trim(raw))
        .filter(|r| !r.is_empty())
        .unwrap_or("form");
    let id: String = raw
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-'))
        .collect();
    Some(if id.is_empty() { "form".to_owned() } else { id })
}

/// The legacy `formOverride` (server.ts startChatRun) for a turn whose current prompt submits a
/// form's answers: the strong override for the discovery and task-type forms, the generic one else.
pub(crate) fn form_override(current_prompt: &str) -> &'static str {
    let t = text();
    match form_id(current_prompt)
        .map(|id| id.to_ascii_lowercase())
        .as_deref()
    {
        Some("discovery" | "task-type") => &t.form_system_override,
        Some(_) => &t.form_generic_override,
        None => "",
    }
}

/// `formAnswerTransitionForCurrentPrompt`.
fn form_transition(current_prompt: &str) -> Option<String> {
    let t = text();
    let trimmed = js_trim(current_prompt);
    if trimmed.is_empty() {
        return None;
    }
    let id = form_id(trimmed)?;
    let lower = id.to_ascii_lowercase();
    let last = if lower == "discovery" || lower == "task-type" {
        &t.form_discovery
    } else {
        &t.form_generic
    };
    Some(
        [
            t.form_head.as_str(),
            trimmed,
            "",
            &fill(&t.form_answered, &[("FORM_ID", &id)]),
            last,
        ]
        .join("\n"),
    )
}

/// `renderResumeContinuationContext(originalRequest)`.
fn continuation_context(original: Option<&str>) -> Option<String> {
    let request = js_trim(original?);
    if request.is_empty() {
        return None;
    }
    let t = text();
    Some(format!(
        "{}{request}{}",
        t.continuation_head, t.continuation_tail
    ))
}

/// `composeChatUserRequestForAgent(message, currentPrompt, { skipTranscript, previousTurnTaskList,
/// resumeContinuationOriginalRequest })`: OD-B17 (card 4d): the task list an earlier turn declared goes
/// first when any of it is still open; OD-B19: a turn of submitted form answers gets the transition
/// block, and OD-B18 (card 2b) a continuation the daemon could not resume names the request first.
pub(crate) fn user_request(
    message: &str,
    current_prompt: &str,
    resuming: bool,
    task_list: &[todo_recall::RecalledTodo],
    continuation: Option<&str>,
) -> String {
    let source = if resuming { current_prompt } else { message };
    let body = if js_trim(source).is_empty() {
        "(No extra typed instruction.)".to_owned()
    } else {
        source.to_owned()
    };
    let mut parts: Vec<String> = Vec::new();
    parts.extend(continuation_context(continuation));
    parts.extend(todo_recall::render(task_list));
    match form_transition(current_prompt) {
        None => parts.push(body),
        Some(transition) if resuming => parts.push(transition),
        Some(transition) => {
            parts.push(transition);
            parts.push(text().form_transcript.clone());
            parts.push(body);
        }
    }
    parts.join("\n\n")
}

/// A resumed turn: the stable prompt hash the session was last sent (`agent_sessions`), if any.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Resume {
    pub stored_hash: Option<String>,
}

/// What a plain turn's prompt is made of.
#[derive(Debug, Clone)]
pub(crate) struct Input<'a> {
    pub locale: Option<&'a str>,
    /// The app's user-level custom instructions (`app-config.json` `customInstructions`).
    pub user_instructions: &'a str,
    pub daemon_url: &'a str,
    /// Whether the agent has a tool token (`OD_TOOL_TOKEN`); the prompt says which.
    pub tool_token: bool,
    pub done_key: &'a str,
    pub cwd: Option<&'a str>,
    pub files: &'a [Entry],
    pub folders: &'a [Entry],
    pub message: &'a str,
    pub current_prompt: &'a str,
    pub resume: Option<Resume>,
    /// OD-B17: the task list an earlier turn of the conversation last declared, whole.
    pub task_list: &'a [todo_recall::RecalledTodo],
}

/// OD-B19 (card 3c): what startChatRun derives for a turn beyond [`Input`]; the default is a plain
/// turn's (no signal, no memory, no connected MCP server, no continuation).
#[derive(Debug, Clone, Default)]
pub(crate) struct Extra<'a> {
    /// The conversation's latched intent signals ([`intent::latch`] of [`intent::fresh`]).
    pub signals: intent::Signals,
    /// The personal memory ([`memory::read`]).
    pub memory: memory::Memory,
    /// The enabled external MCP servers holding a live token ([`mcp::servers`] `.connected`).
    pub mcp_connected: &'a [mcp::Server],
    /// OD-B18 (card 2b): the request a refused session was working on, when this turn continues it
    /// (`resumeContinuationOriginalRequest`).
    pub resume_continuation_original_request: Option<&'a str>,
}

/// The composed prompt and what the run records of it.
#[derive(Debug, Clone)]
pub(crate) struct Composed {
    /// The text the agent receives (the stdin frame's text).
    pub prompt: String,
    /// `state.json` `promptTelemetry`.
    pub telemetry: Js,
    /// `state.json` `promptCache`.
    pub cache: Js,
    /// The SHA-256 of the stable instructions: what `agent_sessions.stable_prompt_hash` keeps for
    /// the resume rule. Nothing here writes `agent_sessions` yet (run card 4).
    #[allow(dead_code)]
    pub stable_hash: String,
}

fn trimmed_join<'a>(parts: impl IntoIterator<Item = &'a str>) -> String {
    parts
        .into_iter()
        .map(js_trim)
        .filter(|p| !p.is_empty())
        .collect::<Vec<_>>()
        .join(SEP)
}

/// `describeStablePromptCache`. A resumed turn whose stable prompt changed is named
/// `stable-prompt-changed`; the daemon also lists the changed sections there, which is not ported
/// (resume itself is run card 4), so `changedSections` stays `null`.
pub(crate) fn prompt_cache(resume: Option<&Resume>, hash: &str) -> Js {
    let (hit, reason) = match resume {
        None => (false, Js::from("new-session")),
        Some(r) if r.stored_hash.as_deref() == Some(hash) => (true, Js::Null),
        Some(Resume { stored_hash: None }) => (false, Js::from("missing-stored-hash")),
        Some(_) => (false, Js::from("stable-prompt-changed")),
    };
    Js::obj()
        .with("stablePromptHash", hash)
        .with("hit", hit)
        .with("missReason", reason)
        .with("changedSections", Js::Null)
}

/// The daemon's legacy prompt for a turn with what startChatRun derived for it.
pub(crate) fn compose_with(input: &Input<'_>, extra: &Extra<'_>) -> Composed {
    compose_with_craft(input, extra, None)
}

/// [`compose_with`] with the turn's craft references ([`craft::load`] of
/// [`craft::plain_requirements`]; a deck turn's typography section).
pub(crate) fn compose_with_craft(
    input: &Input<'_>,
    extra: &Extra<'_>,
    craft: Option<&craft::Craft>,
) -> Composed {
    compose_turn(
        input,
        extra,
        &Turn {
            craft,
            system_prompt: None,
        },
    )
}

/// OD-B19: what a turn adds beyond [`Extra`] (kept apart so start.rs's `Extra` literal builds).
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct Turn<'a> {
    /// The craft references ([`craft::load`] of [`craft::plain_requirements`]).
    pub craft: Option<&'a craft::Craft>,
    /// A3: the body's `systemPrompt` (a project's design-system instructions), `None` when the body has
    /// none: the third stable part, and the last client instruction while the stable part is sent.
    pub system_prompt: Option<&'a str>,
}

/// The daemon's legacy prompt for a turn with everything startChatRun derived for it.
pub(crate) fn compose_turn(input: &Input<'_>, extra: &Extra<'_>, turn: &Turn<'_>) -> Composed {
    let craft = turn.craft;
    let body_system = turn.system_prompt.unwrap_or_default();
    let t = text();
    let daemon_system = system_prompt(
        input.locale,
        input.user_instructions,
        &extra.signals,
        &extra.memory,
        craft,
    );
    let runtime_tool = runtime_tool_prompt(input.daemon_url, input.tool_token);
    let stable = [daemon_system.as_str(), runtime_tool.as_str(), body_system]
        .map(js_trim)
        .join(SEP);
    let stable_hash = format!("{:x}", Sha256::digest(stable.as_bytes()));
    let resuming = input.resume.is_some();
    let include_stable = input
        .resume
        .as_ref()
        .is_none_or(|r| r.stored_hash.as_deref() != Some(stable_hash.as_str()));
    let cache = prompt_cache(input.resume.as_ref(), &stable_hash);
    let [done, next, focus] = host_protocol(input.done_key, input.locale);
    let client_system = trimmed_join([
        done.as_str(),
        next.as_str(),
        focus.as_str(),
        if include_stable { body_system } else { "" },
    ]);
    let mcp_directive = mcp::directive(extra.mcp_connected);
    let client_instruction = trimmed_join([mcp_directive.as_str(), client_system.as_str()]);
    let cwd_hint = workspace_hint(input.cwd, input.files, input.folders);
    let form_override = form_override(input.current_prompt);
    let request = user_request(
        input.message,
        input.current_prompt,
        resuming,
        input.task_list,
        extra.resume_continuation_original_request,
    );
    let instruction = trimmed_join([
        if include_stable {
            daemon_system.as_str()
        } else {
            ""
        },
        if include_stable {
            runtime_tool.as_str()
        } else {
            ""
        },
        client_instruction.as_str(),
    ]);
    let mut prompt = String::new();
    if !instruction.is_empty() {
        prompt.push_str("# Instructions (read first)\n\n");
        prompt.push_str(form_override);
        prompt.push_str(&instruction);
        prompt.push_str(&cwd_hint);
        prompt.push_str(&t.echo_guard);
        prompt.push_str("\n\n---\n");
    } else if !cwd_hint.is_empty() || !form_override.is_empty() {
        prompt.push_str("# Instructions\n\n");
        prompt.push_str(form_override);
        prompt.push_str(&cwd_hint);
        prompt.push_str(&t.echo_guard);
        prompt.push_str("\n\n---\n");
    }
    prompt.push_str("# User request\n\n");
    prompt.push_str(&request);
    let cwd_paths = input.cwd.map(|c| vec![c.to_owned()]).unwrap_or_default();
    let none = || Some(Vec::new());
    let sections = [
        Section {
            kind: "formOverride",
            content: form_override,
            metadata: None,
        },
        Section {
            kind: "daemonSystemPrompt",
            content: &daemon_system,
            metadata: None,
        },
        Section {
            kind: "runtimeToolPrompt",
            content: &runtime_tool,
            metadata: None,
        },
        Section {
            kind: "researchCommandContract",
            content: "",
            metadata: None,
        },
        Section {
            kind: "runContextPrompt",
            content: "",
            metadata: None,
        },
        Section {
            kind: "browserUsePromptGuard",
            content: "",
            metadata: None,
        },
        Section {
            kind: "clientSystemPrompt",
            content: &client_instruction,
            metadata: None,
        },
        Section {
            kind: "echoGuard",
            content: &t.echo_guard,
            metadata: None,
        },
        Section {
            kind: "userRequest",
            content: &request,
            metadata: None,
        },
        Section {
            kind: "skillPrompt",
            content: "",
            metadata: None,
        },
        Section {
            kind: "designSystemPrompt",
            content: "",
            metadata: None,
        },
        Section {
            kind: "pluginStagePrompt",
            content: "",
            metadata: None,
        },
        Section {
            kind: "cwdHint",
            content: &cwd_hint,
            metadata: Some(cwd_paths),
        },
        Section {
            kind: "linkedDirsHint",
            content: "",
            metadata: none(),
        },
        Section {
            kind: "attachments",
            content: "",
            metadata: none(),
        },
        Section {
            kind: "commentAttachments",
            content: "",
            metadata: none(),
        },
        Section {
            kind: "promptImagePaths",
            content: "",
            metadata: none(),
        },
    ];
    let telemetry = telemetry::build(&prompt, &sections);
    Composed {
        prompt,
        telemetry,
        cache,
        stable_hash,
    }
}

/// The daemon's intent-signal vocabularies (prompts/system.ts `DECK_INTENT_SIGNAL`,
/// `MEDIA_INTENT_SIGNAL`, `PLATFORM_INTENT_SIGNAL`; contracts od-next-device-frame.ts `IOS_SIGNAL`,
/// `ANDROID_SIGNAL`, `MOBILE_APP_SIGNAL`), matched more widely than the daemon does: on the whole
/// text (the daemon reads only the user's own words of a packed transcript), with Unicode case
/// folding and without the non-phone veto. A turn the daemon would give a deck, media or platform
/// block, or latch a device platform for, is therefore always one this server leaves to it.
fn signal_patterns() -> &'static [Regex; 6] {
    static PATTERNS: OnceLock<[Regex; 6]> = OnceLock::new();
    PATTERNS.get_or_init(|| {
        let js = |p: &str| {
            let p = p.replace(r"\b", r"(?-u:\b)").replace(r"\s", &format!("[{JS_SPACE}]"));
            Regex::new(&format!("(?i){p}")).expect("a signal pattern")
        };
        [
            js(r"\b(slides?|deck|keynote|presentation|power\s?point|pitch\s?deck|(?:seed|pre[-\s]?seed|investor|fundraising|startup)\s+pitch|ppt(x)?|slideshow|carousel)\b|幻灯|简报|讲稿|演示|路演|汇报|宣讲|课件|讲解|演讲|提案"),
            js(r"\b(image|images|photo|picture|video|audio|music|voice(over)?|sound|illustration|logo|banner|poster|icon set|wallpaper|avatar|imagen|midjourney|flux|veo|sora|suno)\b|图片|图像|生成图|配图|插画|海报|壁纸|头像|视频|短片|音频|音乐|配音|音效|表情包"),
            js(r"\b(ios|iphone|ipad|android|tablet|responsive|mobile app|native app|desktop app|cross[- ]platform|multi[- ]platform)\b|移动端|手机端|安卓|苹果|平板|响应式|跨端|多端|双端"),
            js(r"\b(?:ios|swiftui|uikit|app store)\b|iphone|苹果\s*(?:手机|app|应用)"),
            js(r"\b(?:android|jetpack compose|apk|harmonyos|harmony os|material (?:design|you|3)|google pixel|pixel\s?\d+|samsung galaxy|galaxy s\d+)\b|安卓|鸿蒙"),
            js(r"\b(?:mobile|phone|smartphone|handheld)[- ]?(?:app|application)s?\b|\bmobile[- ]first app\b|\bnative app\b|手机\s*(?:app|应用|端|软件)|移动(?:端|应用|\s*app)"),
        ]
    })
}

/// Whether the daemon might read an intent signal (deck, media, platform, device platform) in
/// this text; see [`signal_patterns`].
pub(crate) fn may_signal(text: &str) -> bool {
    signal_patterns().iter().any(|p| p.is_match(text))
}

/// Whether the text is a submitted form's answers (server.ts `FORM_ANSWERS_HEADER_RE`, read
/// widely): those turns get the daemon's form override and transition block.
pub(crate) fn may_be_form_answers(text: &str) -> bool {
    text.trim_start_matches(is_js_space)
        .to_lowercase()
        .starts_with("[form answers")
}

#[cfg(test)]
mod od_next_tests;
#[cfg(test)]
mod tests;
