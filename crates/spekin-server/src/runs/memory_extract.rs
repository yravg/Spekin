//! OD-B22: chat memory extraction in Rust (`chatExtractionEnabled`):
//! - Pre-prompt heuristic + onboarding/discovery form profile capture (`memory.ts`
//!   `extractFromMessage`, `captureProfileFromForm`; `od-card.ts` `parseFormAnswers`).
//! - Post-run background LLM extraction and inline-annotation distillation (`memory-llm.ts`
//!   `extractWithLLM`, `distillAnnotationsToMemory`, local `claude` CLI transport).
//!
//! Ported from the OpenDesign daemon (Apache-2.0, copyright the OpenDesign authors; see NOTICE).

use std::collections::{HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use regex::Regex;
use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

use super::js::Js;
use super::prompt::memory::{self, Entry};
use super::prompt::{JS_SPACE, js_trim};

/// `MEMORY_REPLY_CAP` (server.ts): 32 KiB of streamed visible reply text captured per run.
pub(crate) const MEMORY_REPLY_CAP: usize = 32 * 1024;
/// `LOCAL_CLI_TIMEOUT_MS` (memory-llm.ts).
const LOCAL_CLI_TIMEOUT: Duration = Duration::from_secs(60);
/// `RECENT_LLM_TURN_LIMIT` (memory-llm.ts).
const RECENT_LLM_TURN_LIMIT: usize = 256;
const PROFILE_MEMORY_ID: &str = "user_profile";
const STDOUT_TAIL_CAP: usize = 64_000;
const STDERR_TAIL_CAP: usize = 8_000;

/// `SYSTEM_PROMPT` (memory-llm.ts 81-110).
pub(crate) const SYSTEM_PROMPT: &str = r#"You are a memory extractor for a personal AI design assistant.

Given the user's most recent message (and optionally the assistant's reply), plus a snapshot of the existing memory store, decide whether ANYTHING in this turn is worth remembering across future conversations.

A fact is worth remembering when ALL of these are true:
- It's about the user, their preferences, their tools, their ongoing work, OR a stable reference (a Linear board id, a Slack channel, a teammate name).
- It will plausibly still be true in a week.
- It would change how an assistant responds in a later, unrelated chat.

A fact is NOT worth remembering when ANY of these is true:
- It's a transient state (current task, what file they're editing right now).
- It's already captured in the existing memory.
- It's just the user asking a question or describing a one-off bug.
- It's something the assistant said about itself.
- It's a code snippet, an output, or a paste.

Output STRICT JSON in this exact shape — nothing else, no prose, no markdown fences:
{
  "entries": [
    { "type": "user|feedback|project|reference", "name": "short title (≤ 60 chars)", "description": "one-line summary (≤ 140 chars)", "body": "the actual remembered fact, 1-3 sentences" }
  ]
}

If there's nothing worth remembering, return: {"entries": []}

Type rules:
- user: who they are, role, expertise, long-term goals
- feedback: corrections / preferences about how to work ("don't add comments unless asked")
- project: ongoing initiatives, deadlines, why-decisions; usually time-bounded
- reference: pointers to external systems (Linear projects, Slack channels, dashboards)"#;

/// `ANNOTATION_SYSTEM_PROMPT` (memory-llm.ts 119-143).
pub(crate) const ANNOTATION_SYSTEM_PROMPT: &str = r#"You are a memory distiller for a personal AI design assistant.

The user just reviewed a generated design artifact and left inline annotations — comments, highlights, or drawn marks — each attached to a specific element. Your job is to distill any STANDING design preference or constraint the user is expressing, so future generations honor it without the user repeating themselves.

Only extract a fact when the annotation expresses a durable preference that should apply to FUTURE work — never a one-off tweak to this single element.
- "make THIS button green" → one-off, do NOT remember.
- "always use the brand green for primary actions" / a complaint they clearly keep making → durable, remember.
- "too busy" / "太花了" as a recurring critique → remember as feedback about visual density / decoration.

Generalize the wording so it is not tied to this one element, page, or run.

Output STRICT JSON in this exact shape — nothing else, no prose, no markdown fences:
{
  "entries": [
    { "type": "feedback|rule", "name": "short title (≤ 60 chars)", "description": "one-line summary (≤ 140 chars)", "body": "the remembered preference/rule" }
  ]
}

If nothing is durable, return: {"entries": []}

Type rules:
- feedback: a preference about how to work or what the user likes/dislikes ("keep decoration minimal — at most two accent colors").
- rule: an enforceable, checkable constraint. The body MUST be exactly two lines:
  Assertion: <what must always hold in the output>
  Check: <how to verify it on a rendered artifact>"#;

// ---------------------------------------------------------------------------------------------
// UTF-16 helpers matching JavaScript String.prototype.slice / .length
// ---------------------------------------------------------------------------------------------

fn utf16_len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// Slice a string to at most `max_units` UTF-16 code units (never splitting a surrogate pair).
pub(crate) fn slice_utf16(s: &str, max_units: usize) -> String {
    let mut out = String::new();
    let mut count = 0usize;
    for ch in s.chars() {
        let len = ch.len_utf16();
        if count + len > max_units {
            break;
        }
        out.push(ch);
        count += len;
    }
    out
}

/// `truncate(s, max)` (memory.ts 1192-1195).
fn truncate(s: &str, max: usize) -> String {
    if utf16_len(s) <= max {
        return s.to_owned();
    }
    let head = slice_utf16(s, max.saturating_sub(1));
    format!("{}…", js_trim(&head))
}

/// `String.prototype.replace(/\$1/g, captured)` — supports JS replacement escapes (`$$`, `$&`, `` $` ``, `$'`).
fn apply_template(template: &str, captured: &str) -> String {
    let mut out = String::with_capacity(template.len() + captured.len());
    let mut rest = template;
    let mut offset = 0usize;
    while let Some(pos) = rest.find("$1") {
        let abs = offset + pos;
        out.push_str(&rest[..pos]);
        let mut chars = captured.chars().peekable();
        while let Some(c) = chars.next() {
            if c == '$' {
                match chars.peek().copied() {
                    Some('$') => {
                        chars.next();
                        out.push('$');
                    }
                    Some('&') => {
                        chars.next();
                        out.push_str("$1");
                    }
                    Some('`') => {
                        chars.next();
                        out.push_str(&template[..abs]);
                    }
                    Some('\'') => {
                        chars.next();
                        out.push_str(&template[abs + 2..]);
                    }
                    _ => out.push('$'),
                }
            } else {
                out.push(c);
            }
        }
        rest = &rest[pos + 2..];
        offset = abs + 2;
    }
    out.push_str(rest);
    out
}

// ---------------------------------------------------------------------------------------------
// Form answer parsing & profile capture (od-card.ts 470-514, memory.ts 948-1081)
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ParsedForm {
    pub id: String,
    pub pairs: Vec<(String, String)>,
}

const CANONICAL_PROFILE_LABELS: [&str; 11] = [
    "Role",
    "Organization size",
    "Use cases",
    "Discovery source",
    "Company / Team",
    "Domain",
    "Primary audience",
    "Aesthetic / taste",
    "Default deliverables",
    "Locale / Language",
    "Current goals",
];

fn canonical_profile_label(label: &str) -> String {
    let trimmed = js_trim(label);
    if trimmed.is_empty() {
        return String::new();
    }
    let lower = trimmed.to_lowercase();
    CANONICAL_PROFILE_LABELS
        .iter()
        .find(|c| c.to_lowercase() == lower)
        .map_or_else(|| trimmed.to_owned(), |c| (*c).to_owned())
}

fn is_profile_form_id(id: &str) -> bool {
    let lower = js_trim(id).to_lowercase();
    lower.is_empty()
        || lower.contains("discovery")
        || lower.contains("profile")
        || lower.contains("task")
}

/// `parseFormAnswers` (od-card.ts 478-514).
pub(crate) fn parse_form_answers(message: &str) -> Option<ParsedForm> {
    if !message.contains("[form answers") {
        return None;
    }
    static HEADER: OnceLock<Regex> = OnceLock::new();
    static LINE: OnceLock<Regex> = OnceLock::new();
    static VALUE_TAG: OnceLock<Regex> = OnceLock::new();
    let header_re = HEADER.get_or_init(|| {
        let s = format!("[{JS_SPACE}]");
        Regex::new(&format!(
            r"(?i)^{s}*\[form answers(?:{s}*[—\-:]{s}*([^\]]+))?\]{s}*$"
        ))
        .expect("form header")
    });
    let line_re = LINE.get_or_init(|| {
        let s = format!("[{JS_SPACE}]");
        Regex::new(&format!(r"^{s}*-{s}+([^:]+):{s}*(.*)$")).expect("form line")
    });
    let value_tag_re = VALUE_TAG.get_or_init(|| {
        let s = format!("[{JS_SPACE}]");
        Regex::new(&format!(r"(?i){s}*\[value:[^\]]*\]{s}*$")).expect("value tag")
    });

    let mut id = String::new();
    let mut started = false;
    let mut pairs = Vec::new();
    for raw_line in message.split('\n') {
        let line = raw_line.strip_suffix('\r').unwrap_or(raw_line);
        if !started {
            if let Some(cap) = header_re.captures(line) {
                started = true;
                id = cap
                    .get(1)
                    .map(|m| js_trim(m.as_str()).to_owned())
                    .unwrap_or_default();
            }
            continue;
        }
        let Some(cap) = line_re.captures(line) else {
            if js_trim(line).is_empty() {
                continue;
            }
            if !pairs.is_empty() {
                break;
            }
            continue;
        };
        let label = js_trim(cap.get(1).map_or("", |m| m.as_str()));
        let value = js_trim(cap.get(2).map_or("", |m| m.as_str()));
        if label.is_empty() || value.is_empty() || value == "(skipped)" {
            continue;
        }
        let cleaned = value_tag_re.replace(value, "");
        let clean_value = js_trim(&cleaned).to_owned();
        pairs.push((label.to_owned(), clean_value));
    }
    started.then_some(ParsedForm { id, pairs })
}

fn upsert_ordered(map: &mut Vec<(String, String)>, key: String, val: String) {
    if let Some((_, existing)) = map.iter_mut().find(|(k, _)| *k == key) {
        *existing = val;
    } else {
        map.push((key, val));
    }
}

fn parse_profile_body(body: &str) -> Vec<(String, String)> {
    static FIELD: OnceLock<Regex> = OnceLock::new();
    let re = FIELD.get_or_init(|| {
        let s = format!("[{JS_SPACE}]");
        Regex::new(&format!(r"^{s}*-{s}+([^:]+):{s}*(.*)$")).expect("profile line")
    });
    let mut map = Vec::new();
    for raw_line in body.split('\n') {
        let line = raw_line.strip_suffix('\r').unwrap_or(raw_line);
        let Some(cap) = re.captures(line) else {
            continue;
        };
        let label = canonical_profile_label(cap.get(1).map_or("", |m| m.as_str()));
        let value = js_trim(cap.get(2).map_or("", |m| m.as_str())).to_owned();
        if label.is_empty() {
            continue;
        }
        upsert_ordered(&mut map, label, value);
    }
    map
}

fn render_profile_body(map: &[(String, String)]) -> String {
    map.iter()
        .map(|(k, v)| format!("- {k}: {v}"))
        .collect::<Vec<_>>()
        .join("\n")
}

fn capture_profile_from_form(data: &Path, parsed: &ParsedForm) -> Result<Option<Entry>, String> {
    if parsed.pairs.is_empty() {
        return Ok(None);
    }
    let existing = memory::read_entry(data, PROFILE_MEMORY_ID);
    let mut merged = parse_profile_body(existing.as_ref().map_or("", |e| e.body.as_str()));
    for (raw_label, raw_val) in &parsed.pairs {
        let label = canonical_profile_label(raw_label);
        let value = js_trim(raw_val).to_owned();
        if label.is_empty() {
            continue;
        }
        upsert_ordered(&mut merged, label, value);
    }
    if merged.is_empty() {
        return Ok(None);
    }
    memory::upsert_entry(
        data,
        Some(PROFILE_MEMORY_ID),
        "profile",
        "Work profile",
        "Role, audience, domain, and delivery defaults captured at onboarding.",
        &render_profile_body(&merged),
        "heuristic",
    )
    .map(Some)
}

// ---------------------------------------------------------------------------------------------
// Pre-prompt heuristic extraction (`extractFromMessage`, memory.ts 769-901, 1083-1190)
// ---------------------------------------------------------------------------------------------

struct Pattern {
    re: Regex,
    kind: &'static str,
    name: &'static str,
    description: &'static str,
    body: &'static str,
}

fn remember_patterns() -> &'static [Pattern] {
    static PATTERNS: OnceLock<Vec<Pattern>> = OnceLock::new();
    PATTERNS.get_or_init(|| {
        let s = format!("[{JS_SPACE}]");
        let build = |raw: &str| Regex::new(&raw.replace("{S}", &s)).expect("memory regex");
        vec![
            // English (7)
            Pattern {
                re: build(r"(?i)(?:^|(?-u:\b))(?:please{S}+)?remember(?:{S}+that)?[:{S}]+([^\n]{4,400})"),
                kind: "feedback",
                name: "Remembered note",
                description: "User asked to remember: $1",
                body: "- Remembered: $1\n\nWhen to apply: keep this in mind for future replies.",
            },
            Pattern {
                re: build(r"(?i)(?:^|(?-u:\b))note{S}+to{S}+self[:{S}]+([^\n]{4,400})"),
                kind: "feedback",
                name: "Note to self",
                description: "Note: $1",
                body: "- Note: $1",
            },
            Pattern {
                re: build(r"(?i)(?:^|(?-u:\b))i(?:'m|{S}+am){S}+(?:a|an|the){S}+([^.\n]{3,200})"),
                kind: "user",
                name: "User role",
                description: "User is a $1",
                body: "- Role / identity: $1\n\nWhen to apply: any chat — frame examples and recommendations around this background.",
            },
            Pattern {
                re: build(r"(?i)(?:^|(?-u:\b))i{S}+prefer{S}+([^.\n]{3,200})"),
                kind: "feedback",
                name: "User preference",
                description: "User prefers $1",
                body: "- Preference: $1\n\nWhen to apply: factor this in whenever a relevant choice comes up.",
            },
            Pattern {
                re: build(r"(?i)(?:^|(?-u:\b))i(?:'m|{S}+am){S}+(?:in|based{S}+in|located{S}+in|living{S}+in){S}+([^.\n,]{2,80})"),
                kind: "user",
                name: "User location",
                description: "User is based in $1",
                body: "- Location: $1\n\nWhen to apply: localise time-of-day phrasing, currency, and cultural references.",
            },
            Pattern {
                re: build(r"(?i)(?:^|(?-u:\b))i{S}+live{S}+in{S}+([^.\n,]{2,80})"),
                kind: "user",
                name: "User location",
                description: "User lives in $1",
                body: "- Location: $1\n\nWhen to apply: localise time-of-day phrasing, currency, and cultural references.",
            },
            Pattern {
                re: build(r"(?i)(?:^|(?-u:\b))i(?:'d{S}+like|{S}+would{S}+like|{S}+want|{S}+wanna|{S}+hope){S}+to{S}+([^.\n]{4,200})"),
                kind: "project",
                name: "User goal",
                description: "User wants to $1",
                body: "- Goal: $1\n\nWhen to apply: surface relevance to this goal whenever the conversation drifts close to it.",
            },
            // Chinese (8)
            Pattern {
                re: build(r"记住[:：{S}]+([^\n。]{2,200})"),
                kind: "feedback",
                name: "重要备忘",
                description: "用户要求记住：$1",
                body: "- 备忘：$1\n\n何时适用：在后续对话里始终保持这一前提。",
            },
            Pattern {
                re: build(r"我是{S}*([^\n。，]{2,80})"),
                kind: "user",
                name: "用户身份",
                description: "用户的身份/职业：$1",
                body: "- 身份 / 角色：$1\n\n何时适用：在所有对话里把用户的背景纳入考虑（举例、措辞、深度）。",
            },
            Pattern {
                re: build(r"我喜欢{S}*([^\n。，]{2,200})"),
                kind: "feedback",
                name: "用户偏好",
                description: "用户喜欢：$1",
                body: "- 偏好：$1\n\n何时适用：在涉及该选择时优先采用这一倾向。",
            },
            Pattern {
                re: build(r"我偏好{S}*([^\n。，]{2,200})"),
                kind: "feedback",
                name: "用户偏好",
                description: "用户偏好：$1",
                body: "- 偏好：$1\n\n何时适用：在涉及该选择时优先采用这一倾向。",
            },
            Pattern {
                re: build(r"我[在再]{S}*([^\n。，！？!?,]{2,80})"),
                kind: "user",
                name: "用户所在地",
                description: "用户所在地：$1",
                body: "- 所在地：$1\n\n何时适用：在时区、货币、文化语境相关的回答里把这一点纳入考虑。",
            },
            Pattern {
                re: build(r"我住在{S}*([^\n。，！？!?,]{2,80})"),
                kind: "user",
                name: "用户所在地",
                description: "用户居住在：$1",
                body: "- 所在地：$1\n\n何时适用：在时区、货币、文化语境相关的回答里把这一点纳入考虑。",
            },
            Pattern {
                re: build(r"我(?:想|希望|打算|计划){S}*([^\n。！？!?]{4,200})"),
                kind: "project",
                name: "用户目标",
                description: "用户希望：$1",
                body: "- 目标：$1\n\n何时适用：当对话靠近这一目标时主动呼应它，并把建议与目标对齐。",
            },
            Pattern {
                re: build(r"备忘[:：{S}]+([^\n]{2,200})"),
                kind: "reference",
                name: "速记备忘",
                description: "$1",
                body: "- $1",
            },
        ]
    })
}

/// `extractFromMessage(dataDir, userMessage)` (memory.ts 1083-1190).
/// Best-effort: writes matching profile/heuristic facts to `<data>/memory/` and returns the
/// written entry IDs.
pub(crate) fn extract_from_message(data: &Path, user_message: &str) -> Vec<String> {
    if js_trim(user_message).is_empty() {
        return Vec::new();
    }
    let cfg = memory::config(data);
    if !cfg.enabled || !cfg.chat_extraction {
        return Vec::new();
    }
    let mut seen: HashSet<String> = HashSet::new();
    let mut written: Vec<String> = Vec::new();

    if cfg.profile
        && let Some(parsed) = parse_form_answers(user_message)
        && is_profile_form_id(&parsed.id)
    {
        match capture_profile_from_form(data, &parsed) {
            Ok(Some(entry)) => written.push(entry.id),
            Ok(None) => {}
            Err(err) => eprintln!("[memory] profile capture failed: {err}"),
        }
    }

    for pattern in remember_patterns() {
        let Some(cap) = pattern.re.captures(user_message) else {
            continue;
        };
        let captured = js_trim(cap.get(1).map_or("", |m| m.as_str()));
        if utf16_len(captured) < 3 {
            continue;
        }
        let trimmed_captured = truncate(captured, 200);
        let dedupe_key = format!(
            "{}::{}::{}",
            pattern.kind,
            pattern.name,
            trimmed_captured.to_lowercase()
        );
        if !seen.insert(dedupe_key) {
            continue;
        }
        let description = truncate(&apply_template(pattern.description, &trimmed_captured), 200);
        let body = apply_template(pattern.body, &trimmed_captured);
        let id = memory::derive_memory_id(pattern.kind, &trimmed_captured);
        match memory::upsert_entry(
            data,
            Some(&id),
            pattern.kind,
            pattern.name,
            &description,
            &body,
            "heuristic",
        ) {
            Ok(entry) => written.push(entry.id),
            Err(err) => eprintln!("[memory] auto-extract write failed: {err}"),
        }
    }
    written
}

// ---------------------------------------------------------------------------------------------
// Post-run LLM extraction & annotation distillation (memory-llm.ts 677-1502)
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Candidate {
    pub kind: &'static str,
    pub name: String,
    pub description: String,
    pub body: String,
}

/// `renderUserPayload` (memory-llm.ts 677-696).
pub(crate) fn render_user_payload(
    user_message: &str,
    assistant_message: &str,
    current_memory: &str,
) -> String {
    let mut parts = Vec::new();
    parts.push("## Existing memory".to_owned());
    if !js_trim(current_memory).is_empty() {
        parts.push(current_memory.to_owned());
    } else {
        parts.push("(empty)".to_owned());
    }
    parts.push(String::new());
    parts.push("## User message".to_owned());
    parts.push(slice_utf16(user_message, 4000));
    if !js_trim(assistant_message).is_empty() {
        parts.push(String::new());
        parts.push("## Assistant reply".to_owned());
        parts.push(slice_utf16(assistant_message, 4000));
    }
    parts.push(String::new());
    parts.push(
        "Return ONLY the JSON object described in the system prompt — no prose, no fences."
            .to_owned(),
    );
    parts.join("\n")
}

/// `renderAnnotationPayload` (memory-llm.ts 1389-1416).
pub(crate) fn render_annotation_payload(annotations: &[&Js], user_message: &str) -> String {
    let mut parts = vec![
        "The user reviewed a generated design artifact and left these inline annotations:"
            .to_owned(),
    ];
    fn str_field<'a>(obj: &'a Js, key: &str) -> Option<&'a str> {
        obj.get(key).and_then(Js::as_str).filter(|s| !s.is_empty())
    }
    for (index, a) in annotations.iter().enumerate() {
        parts.push(String::new());
        parts.push(format!("Annotation {}:", index + 1));
        let comment = js_trim(a.get("comment").and_then(Js::as_str).unwrap_or(""));
        parts.push(format!("- comment: {comment}"));
        if let Some(label) = str_field(a, "label") {
            parts.push(format!("- target element: {}", js_trim(label)));
        }
        if let Some(current) = str_field(a, "currentText") {
            parts.push(format!(
                "- target current text: {}",
                slice_utf16(js_trim(current), 240)
            ));
        }
        if let Some(sk) = str_field(a, "selectionKind") {
            parts.push(format!("- selection kind: {sk}"));
        }
        if let Some(intent) = str_field(a, "intent") {
            parts.push(format!("- mark intent: {intent}"));
        }
        if let Some(mk) = str_field(a, "markKind") {
            parts.push(format!("- mark kind: {mk}"));
        }
    }
    let trimmed_message = js_trim(user_message);
    if !trimmed_message.is_empty() {
        parts.push(String::new());
        parts.push("The message the user sent alongside the annotations:".to_owned());
        parts.push(slice_utf16(trimmed_message, 2000));
    }
    parts.push(String::new());
    parts.push(
        "Return ONLY the JSON object described in the system prompt — no prose, no fences."
            .to_owned(),
    );
    parts.join("\n")
}

/// Combined stdin prompt passed to `claude -p --input-format text --output-format text`
/// (memory-llm.ts 991-997).
pub(crate) fn format_cli_prompt(system: &str, user: &str) -> String {
    format!(
        "{system}\n\nYou are running as a background memory extractor. Do not use tools. Return strict JSON only.\n\n{user}"
    )
}

/// `parseEntries` (memory-llm.ts 1118-1154).
pub(crate) fn parse_entries(raw: &str) -> Vec<Candidate> {
    let mut text = js_trim(raw).to_owned();
    if text.starts_with("```") {
        static OPEN_FENCE: OnceLock<Regex> = OnceLock::new();
        static CLOSE_FENCE: OnceLock<Regex> = OnceLock::new();
        let open = OPEN_FENCE.get_or_init(|| {
            let s = format!("[{JS_SPACE}]");
            Regex::new(&format!(r"(?i)^```(?:json)?{s}*")).expect("open fence")
        });
        let close = CLOSE_FENCE.get_or_init(|| {
            let s = format!("[{JS_SPACE}]");
            Regex::new(&format!(r"```{s}*$")).expect("close fence")
        });
        text = open.replace(&text, "").into_owned();
        text = close.replace(&text, "").into_owned();
        text = js_trim(&text).to_owned();
    }
    let parsed: serde_json::Value = match serde_json::from_str(&text) {
        Ok(v) => v,
        Err(_) => {
            let Some(start) = text.find('{') else {
                return Vec::new();
            };
            let Some(end) = text.rfind('}') else {
                return Vec::new();
            };
            if end < start {
                return Vec::new();
            }
            match serde_json::from_str(&text[start..=end]) {
                Ok(v) => v,
                Err(_) => return Vec::new(),
            }
        }
    };
    let Some(list) = parsed.get("entries").and_then(serde_json::Value::as_array) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for item in list {
        let Some(obj) = item.as_object() else {
            continue;
        };
        let Some(kind) = obj
            .get("type")
            .and_then(serde_json::Value::as_str)
            .and_then(memory::is_valid_type)
        else {
            continue;
        };
        let Some(name) = obj
            .get("name")
            .and_then(serde_json::Value::as_str)
            .filter(|s| !js_trim(s).is_empty())
        else {
            continue;
        };
        let Some(body) = obj
            .get("body")
            .and_then(serde_json::Value::as_str)
            .filter(|s| !js_trim(s).is_empty())
        else {
            continue;
        };
        let description = obj
            .get("description")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("")
            .to_owned();
        out.push(Candidate {
            kind,
            name: name.to_owned(),
            description,
            body: body.to_owned(),
        });
        if out.len() >= 6 {
            break;
        }
    }
    out
}

fn already_known(existing: &[Entry], cand: &Candidate) -> bool {
    let key = format!("{}::{}", cand.kind, js_trim(&cand.name.to_lowercase()));
    existing
        .iter()
        .any(|e| format!("{}::{}", e.kind, js_trim(&e.name.to_lowercase())) == key)
}

fn write_candidates(
    data: &Path,
    existing: &[Entry],
    proposed: &[Candidate],
    source: &str,
) -> Vec<String> {
    let mut written = Vec::new();
    for cand in proposed {
        if already_known(existing, cand) {
            continue;
        }
        let name = slice_utf16(js_trim(&cand.name), 80);
        let desc = slice_utf16(js_trim(&cand.description), 200);
        let body = js_trim(&cand.body);
        match memory::upsert_entry(data, None, cand.kind, &name, &desc, body, source) {
            Ok(entry) => written.push(entry.id),
            Err(err) => eprintln!("[memory-llm] write failed: {err}"),
        }
    }
    written
}

// ---------------------------------------------------------------------------------------------
// Process-lifetime FIFO duplicate-turn dedupe (`recentLlmTurnSignatures`, memory-llm.ts 1184-1211)
// ---------------------------------------------------------------------------------------------

#[derive(Default)]
struct TurnDedupe {
    order: VecDeque<String>,
    set: HashSet<String>,
}

impl TurnDedupe {
    fn contains(&self, sig: &str) -> bool {
        self.set.contains(sig)
    }

    fn remember(&mut self, sig: String) {
        if self.set.insert(sig.clone()) {
            self.order.push_back(sig);
            while self.set.len() > RECENT_LLM_TURN_LIMIT {
                if let Some(oldest) = self.order.pop_front() {
                    self.set.remove(&oldest);
                }
            }
        }
    }

    #[cfg(test)]
    fn clear(&mut self) {
        self.order.clear();
        self.set.clear();
    }
}

fn recent_turns() -> &'static Mutex<TurnDedupe> {
    static RECENT: OnceLock<Mutex<TurnDedupe>> = OnceLock::new();
    RECENT.get_or_init(Default::default)
}

#[cfg(test)]
pub(crate) fn reset_turn_dedupe_for_tests() {
    if let Ok(mut g) = recent_turns().lock() {
        g.clear();
    }
}

fn turn_signature(conversation_id: &str, user_message: &str, assistant_message: &str) -> String {
    let encoded = serde_json::to_string(&[conversation_id, user_message, assistant_message])
        .unwrap_or_default();
    format!("{:x}", Sha256::digest(encoded.as_bytes()))
}

// ---------------------------------------------------------------------------------------------
// Local Claude CLI transport (`callLocalCli`, memory-llm.ts 952-1114)
// ---------------------------------------------------------------------------------------------

fn push_rolling_tail(buf: &mut String, chunk: &str, max_chars: usize) {
    buf.push_str(chunk);
    let count = buf.chars().count();
    if count > max_chars {
        let drop_chars = count - max_chars;
        if let Some((byte_idx, _)) = buf.char_indices().nth(drop_chars) {
            buf.drain(..byte_idx);
        }
    }
}

fn configured_claude_env(data: &Path) -> Vec<(String, String)> {
    let Ok(bytes) = std::fs::read(data.join("app-config.json")) else {
        return Vec::new();
    };
    let Ok(parsed) = serde_json::from_slice::<serde_json::Value>(&bytes) else {
        return Vec::new();
    };
    let Some(map) = parsed
        .get("agentCliEnv")
        .and_then(|v| v.get("claude"))
        .and_then(serde_json::Value::as_object)
    else {
        return Vec::new();
    };
    map.iter()
        .filter_map(|(k, v)| v.as_str().map(|s| (k.clone(), s.to_owned())))
        .collect()
}

fn selected_model(chat_model: Option<&str>) -> Option<String> {
    if let Ok(env_model) = std::env::var("OD_MEMORY_MODEL") {
        let t = js_trim(&env_model);
        if !t.is_empty() {
            return (t != "default").then(|| t.to_owned());
        }
    }
    chat_model
        .map(js_trim)
        .filter(|m| !m.is_empty() && *m != "default")
        .map(str::to_owned)
}

async fn call_local_claude_cli(
    bin: &Path,
    data: &Path,
    od_root: Option<&Path>,
    chat_model: Option<&str>,
    system: &str,
    user: &str,
) -> Result<String, String> {
    let prompt = format_cli_prompt(system, user);
    let mut args = vec![
        "-p".to_owned(),
        "--input-format".to_owned(),
        "text".to_owned(),
        "--output-format".to_owned(),
        "text".to_owned(),
    ];
    if let Some(model) = selected_model(chat_model) {
        args.push("--model".to_owned());
        args.push(model);
    }
    let cwd = od_root
        .filter(|p| !p.as_os_str().is_empty())
        .map_or_else(std::env::temp_dir, Path::to_path_buf);

    let mut cmd = tokio::process::Command::new(bin);
    cmd.args(&args)
        .current_dir(&cwd)
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());
    for (k, v) in configured_claude_env(data) {
        cmd.env(k, v);
    }
    if std::env::var_os("CLAUDE_CODE_ENABLE_TODO_TOOLS").is_none() {
        cmd.env("CLAUDE_CODE_ENABLE_TODO_TOOLS", "1");
    }

    let mut child = cmd.spawn().map_err(|e| format!("spawn claude: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(prompt.as_bytes()).await;
        let _ = stdin.shutdown().await;
    }
    let mut stdout_pipe = child.stdout.take();
    let mut stderr_pipe = child.stderr.take();

    let out_task = tokio::spawn(async move {
        let mut out = String::new();
        if let Some(mut r) = stdout_pipe.take() {
            let mut buf = [0u8; 4096];
            while let Ok(n) = r.read(&mut buf).await {
                if n == 0 {
                    break;
                }
                push_rolling_tail(
                    &mut out,
                    &String::from_utf8_lossy(&buf[..n]),
                    STDOUT_TAIL_CAP,
                );
            }
        }
        out
    });
    let err_task = tokio::spawn(async move {
        let mut out = String::new();
        if let Some(mut r) = stderr_pipe.take() {
            let mut buf = [0u8; 4096];
            while let Ok(n) = r.read(&mut buf).await {
                if n == 0 {
                    break;
                }
                push_rolling_tail(
                    &mut out,
                    &String::from_utf8_lossy(&buf[..n]),
                    STDERR_TAIL_CAP,
                );
            }
        }
        out
    });

    let status = match tokio::time::timeout(LOCAL_CLI_TIMEOUT, child.wait()).await {
        Ok(Ok(status)) => status,
        Ok(Err(e)) => return Err(format!("wait claude: {e}")),
        Err(_) => {
            let _ = child.kill().await;
            return Err("Claude Code CLI timed out after 60s".into());
        }
    };
    let stdout = out_task.await.unwrap_or_default();
    let stderr = err_task.await.unwrap_or_default();
    if status.success() {
        let trimmed = js_trim(&stdout);
        if !trimmed.is_empty() {
            return Ok(trimmed.to_owned());
        }
    }
    let detail_src = if !js_trim(&stderr).is_empty() {
        js_trim(&stderr)
    } else if !js_trim(&stdout).is_empty() {
        js_trim(&stdout)
    } else {
        "no output"
    };
    let detail = slice_utf16(detail_src, 1000);
    Err(format!(
        "Claude Code CLI exit {:?}: {detail}",
        status.code()
    ))
}

// ---------------------------------------------------------------------------------------------
// Orchestrating post-run general + annotation passes (`server.ts` 15538-15617)
// ---------------------------------------------------------------------------------------------

pub(crate) struct PostRunInput {
    pub data: PathBuf,
    pub bin: PathBuf,
    pub od_root: Option<PathBuf>,
    pub chat_model: Option<String>,
    pub conversation_id: String,
    pub user_message: String,
    pub assistant_message: String,
    pub comments: Vec<Js>,
}

pub(crate) struct LlmPass<'a> {
    pub data: &'a Path,
    pub user_message: &'a str,
    pub assistant_message: &'a str,
    pub conversation_id: Option<&'a str>,
    pub system_prompt: &'a str,
    pub source: &'a str,
    pub kind: &'a str,
    pub filter_feedback_or_rule: bool,
}

struct PreparedPass {
    sig: Option<String>,
    existing: Vec<Entry>,
    user_payload: String,
}

fn prepare_llm_pass(pass: &LlmPass<'_>) -> Option<PreparedPass> {
    let cfg = memory::config(pass.data);
    if !cfg.enabled || !cfg.chat_extraction || cfg.has_extraction_override {
        return None;
    }
    let trimmed_user = js_trim(pass.user_message);
    if trimmed_user.is_empty() {
        return None;
    }
    let sig = if pass.kind == "llm" {
        pass.conversation_id
            .filter(|c| !c.is_empty())
            .map(|c| turn_signature(c, trimmed_user, pass.assistant_message))
    } else {
        None
    };
    if let Some(ref s) = sig
        && recent_turns().lock().is_ok_and(|g| g.contains(s))
    {
        return None;
    }
    let current_memory = memory::compose_body(pass.data).unwrap_or_default();
    let existing = memory::list_entries(pass.data).unwrap_or_default();
    let user_payload = render_user_payload(trimmed_user, pass.assistant_message, &current_memory);
    Some(PreparedPass {
        sig,
        existing,
        user_payload,
    })
}

fn finish_llm_pass(pass: &LlmPass<'_>, prepared: PreparedPass, raw: &str) -> Vec<String> {
    let mut proposed = parse_entries(raw);
    if pass.filter_feedback_or_rule {
        proposed.retain(|c| c.kind == "feedback" || c.kind == "rule");
    }
    if let Some(s) = prepared.sig
        && let Ok(mut g) = recent_turns().lock()
    {
        g.remember(s);
    }
    if proposed.is_empty() {
        return Vec::new();
    }
    write_candidates(pass.data, &prepared.existing, &proposed, pass.source)
}

/// Core LLM pass parameterized by a runner closure (used by unit & golden tests).
#[cfg(test)]
pub(crate) fn run_llm_pass_sync<F>(pass: &LlmPass<'_>, runner: F) -> Vec<String>
where
    F: FnOnce(&str, &str) -> Result<String, String>,
{
    let Some(prepared) = prepare_llm_pass(pass) else {
        return Vec::new();
    };
    let raw = match runner(pass.system_prompt, &prepared.user_payload) {
        Ok(r) => r,
        Err(err) => {
            eprintln!("[memory-llm] claude call failed: {err}");
            return Vec::new();
        }
    };
    finish_llm_pass(pass, prepared, &raw)
}

async fn run_llm_pass_async(
    bin: &Path,
    od_root: Option<&Path>,
    chat_model: Option<&str>,
    pass: &LlmPass<'_>,
) -> Vec<String> {
    let Some(prepared) = prepare_llm_pass(pass) else {
        return Vec::new();
    };
    let raw = match call_local_claude_cli(
        bin,
        pass.data,
        od_root,
        chat_model,
        pass.system_prompt,
        &prepared.user_payload,
    )
    .await
    {
        Ok(r) => r,
        Err(err) => {
            eprintln!("[memory-llm] claude call failed: {err}");
            return Vec::new();
        }
    };
    finish_llm_pass(pass, prepared, &raw)
}

/// Fire-and-forget post-run memory extraction (`child.on('close')`, server.ts 15538-15617):
/// runs general LLM pass and annotation distillation in parallel.
pub(crate) fn spawn_post_run(input: PostRunInput) {
    let cfg = memory::config(&input.data);
    if !cfg.enabled || !cfg.chat_extraction || cfg.has_extraction_override {
        return;
    }
    tokio::spawn(async move {
        let with_comment: Vec<&Js> = input
            .comments
            .iter()
            .filter(|a| {
                a.get("comment")
                    .and_then(Js::as_str)
                    .is_some_and(|c| !js_trim(c).is_empty())
            })
            .collect();
        let general_pass = LlmPass {
            data: &input.data,
            user_message: &input.user_message,
            assistant_message: &input.assistant_message,
            conversation_id: Some(&input.conversation_id),
            system_prompt: SYSTEM_PROMPT,
            source: "llm",
            kind: "llm",
            filter_feedback_or_rule: false,
        };
        let general = run_llm_pass_async(
            &input.bin,
            input.od_root.as_deref(),
            input.chat_model.as_deref(),
            &general_pass,
        );
        let annotation_payload = (!with_comment.is_empty())
            .then(|| render_annotation_payload(&with_comment, &input.user_message));
        let annotation = async {
            if let Some(payload) = annotation_payload.as_deref() {
                let pass = LlmPass {
                    data: &input.data,
                    user_message: payload,
                    assistant_message: &input.assistant_message,
                    conversation_id: Some(&input.conversation_id),
                    system_prompt: ANNOTATION_SYSTEM_PROMPT,
                    source: "annotation",
                    kind: "annotation",
                    filter_feedback_or_rule: true,
                };
                run_llm_pass_async(
                    &input.bin,
                    input.od_root.as_deref(),
                    input.chat_model.as_deref(),
                    &pass,
                )
                .await
            } else {
                Vec::new()
            }
        };
        let _ = tokio::join!(general, annotation);
    });
}

/// Append a streamed reply chunk to `buf` up to `MEMORY_REPLY_CAP` UTF-16 code units.
pub(crate) fn append_memory_reply(buf: &mut String, utf16_count: &mut usize, piece: &str) {
    if *utf16_count >= MEMORY_REPLY_CAP || piece.is_empty() {
        return;
    }
    for ch in piece.chars() {
        let len = ch.len_utf16();
        if *utf16_count + len > MEMORY_REPLY_CAP {
            break;
        }
        buf.push(ch);
        *utf16_count += len;
    }
}
