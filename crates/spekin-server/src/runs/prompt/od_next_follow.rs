//! OD-B15: the texts of an OD Next follow-up turn, byte for byte with the daemon.
//!
//! - Run card 3f-1, the production continuation: the production turn
//!   (`composeOdNextMarkerProductionTurn` with `renderChatTurnHostProtocolInstructions(key,
//!   'od_next_production', locale)`) and the cold production bundle (`composeColdProductionBundle`)
//!   kept with it for a run that cannot resume the session.
//! - Run card 3f-2, the follow-up create: the hand-off transcript (`strategyHandoffTranscript`) a
//!   follow-up task's bundle carries as its prior transcript.
//! - Run card 3f-3, the resumed delta (`composeResumedRequest`): what a follow-up on a resumed session
//!   sends instead of its whole bundle.
//!
//! The fixed texts are cut out of the compiled contracts by `tools/parity/prompt-golden.mjs`
//! (`od_next_follow.json`), and `golden/od_next_follow.json` holds the daemon's answers for the
//! cases `od_next_follow_tests.rs` replays. A bundle is read with a small canonical XML reader: the
//! daemon's bundles are canonical (`parseOdNextPromptBundleV2` refuses any other form), so a bundle
//! that does not render back to its own bytes is refused here too.

use std::sync::OnceLock;

use regex::Regex;
use serde::Deserialize;

use super::od_next::{self, canonical_text, sha256_hex};
use super::{SEP, host_protocol, js_trim};
use crate::runs::js::Js;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Assets {
    request_turn_schema: String,
    resume_request_schema: String,
    production_payload: String,
    production_gate: String,
    cold_lead: String,
    resume_follow: String,
    resume_discovery: String,
    handoff_preamble: String,
    production_signals: String,
}

fn assets() -> &'static Assets {
    static CELL: OnceLock<Assets> = OnceLock::new();
    CELL.get_or_init(|| {
        serde_json::from_str(include_str!("od_next_follow.json")).expect("od_next_follow.json")
    })
}

/// `OD_NEXT_REQUEST_TURN_SCHEMA_V1`.
pub(crate) fn request_turn_schema() -> &'static str {
    &assets().request_turn_schema
}

/// The intent signals a production run latches onto its conversation (its own text, scanned as the
/// user's words, names media).
pub(crate) fn production_signals() -> &'static str {
    &assets().production_signals
}

/// `OD_NEXT_RESUME_REQUEST_SCHEMA`.
pub(crate) fn resume_request_schema() -> &'static str {
    &assets().resume_request_schema
}

// ---- canonical XML, read and written ----

#[derive(Debug, Clone, PartialEq, Eq)]
enum Body {
    Marker,
    Text(String),
    Children(Vec<Node>),
}

/// One element of a canonical bundle.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Node {
    tag: String,
    attrs: Vec<(String, String)>,
    body: Body,
}

impl Node {
    fn child(&self, tag: &str) -> Option<&Node> {
        match &self.body {
            Body::Children(children) => children.iter().find(|c| c.tag == tag),
            _ => None,
        }
    }

    fn children_mut(&mut self) -> Option<&mut Vec<Node>> {
        match &mut self.body {
            Body::Children(children) => Some(children),
            _ => None,
        }
    }

    fn child_mut(&mut self, tag: &str) -> Option<&mut Node> {
        self.children_mut()?.iter_mut().find(|c| c.tag == tag)
    }

    fn text(&self) -> Option<&str> {
        match &self.body {
            Body::Text(text) => Some(text),
            _ => None,
        }
    }

    fn attr(&self, name: &str) -> Option<&str> {
        self.attrs
            .iter()
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.as_str())
    }

    /// The text of a child slot, `""` when the slot is absent.
    fn slot(&self, tag: &str) -> &str {
        self.child(tag).and_then(Node::text).unwrap_or_default()
    }

    fn remove(&mut self, tag: &str) {
        if let Some(children) = self.children_mut() {
            children.retain(|c| c.tag != tag);
        }
    }
}

struct Reader<'a> {
    source: &'a str,
    at: usize,
}

impl Reader<'_> {
    fn rest(&self) -> &str {
        &self.source[self.at..]
    }

    fn eat(&mut self, expected: &str) -> Result<(), String> {
        if self.rest().starts_with(expected) {
            self.at += expected.len();
            Ok(())
        } else {
            Err(format!(
                "a bundle that is not canonical near byte {}",
                self.at
            ))
        }
    }

    fn until(&mut self, end: &str) -> Result<String, String> {
        let found = self
            .rest()
            .find(end)
            .ok_or_else(|| format!("a bundle with no {end:?} after byte {}", self.at))?;
        let value = self.rest()[..found].to_owned();
        self.at += found + end.len();
        Ok(value)
    }

    fn node(&mut self, depth: usize) -> Result<Node, String> {
        let indent = "  ".repeat(depth);
        self.eat(&indent)?;
        self.eat("<")?;
        let name_len = self
            .rest()
            .find(|c: char| !(c.is_ascii_alphanumeric() || c == '_'))
            .unwrap_or(0);
        if name_len == 0 {
            return Err("a bundle element with no name".into());
        }
        let tag = self.rest()[..name_len].to_owned();
        self.at += name_len;
        let mut attrs = Vec::new();
        while self.rest().starts_with(' ') && !self.rest().starts_with(" />") {
            self.eat(" ")?;
            let name = self.until("=\"")?;
            let value = self.until("\"")?;
            attrs.push((name, unescape_attribute(&value)));
        }
        if self.rest().starts_with(" />") {
            self.eat(" />")?;
            return Ok(Node {
                tag,
                attrs,
                body: Body::Marker,
            });
        }
        self.eat(">\n")?;
        let cdata = format!("{indent}  <![CDATA[");
        if self.rest().starts_with(&cdata) {
            self.at += cdata.len();
            let raw = self.until(&format!("]]>\n{indent}</{tag}>"))?;
            return Ok(Node {
                tag,
                attrs,
                body: Body::Text(raw.replace("]]]]><![CDATA[>", "]]>")),
            });
        }
        let close = format!("\n{indent}</{tag}>");
        let mut children = vec![self.node(depth + 1)?];
        loop {
            if self.rest().starts_with(&close) {
                self.at += close.len();
                break;
            }
            self.eat("\n")?;
            children.push(self.node(depth + 1)?);
        }
        Ok(Node {
            tag,
            attrs,
            body: Body::Children(children),
        })
    }
}

fn unescape_attribute(value: &str) -> String {
    value
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
}

fn escape_attribute(value: &str) -> Result<String, String> {
    let escaped = canonical_text(value)?
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;");
    if escaped.contains('\n') {
        return Err("an attribute with a newline".into());
    }
    Ok(escaped)
}

fn cdata(text: &str) -> Result<String, String> {
    Ok(canonical_text(text)?.replace("]]>", "]]]]><![CDATA[>"))
}

fn render(node: &Node, depth: usize, out: &mut String) -> Result<(), String> {
    let indent = "  ".repeat(depth);
    out.push_str(&indent);
    out.push('<');
    out.push_str(&node.tag);
    for (name, value) in &node.attrs {
        out.push(' ');
        out.push_str(name);
        out.push_str("=\"");
        out.push_str(&escape_attribute(value)?);
        out.push('"');
    }
    match &node.body {
        Body::Marker => out.push_str(" />"),
        Body::Text(text) => {
            out.push_str(">\n");
            out.push_str(&indent);
            out.push_str("  <![CDATA[");
            out.push_str(&cdata(text)?);
            out.push_str("]]>\n");
            out.push_str(&indent);
            out.push_str("</");
            out.push_str(&node.tag);
            out.push('>');
        }
        Body::Children(children) => {
            if children.is_empty() {
                return Err(format!("{} with no children", node.tag));
            }
            out.push_str(">\n");
            for (i, child) in children.iter().enumerate() {
                if i > 0 {
                    out.push('\n');
                }
                render(child, depth + 1, out)?;
            }
            out.push('\n');
            out.push_str(&indent);
            out.push_str("</");
            out.push_str(&node.tag);
            out.push('>');
        }
    }
    Ok(())
}

/// `parseOdNextPromptBundleV2` for what this server reads of a bundle: the canonical tree, refused
/// unless it renders back to the same bytes.
pub(crate) fn parse_bundle(source: &str) -> Result<Node, String> {
    let mut reader = Reader { source, at: 0 };
    let root = reader.node(0)?;
    if reader.at != source.len() || root.tag != "open_design_prompt_bundle" {
        return Err("a bundle with bytes outside its root".into());
    }
    if serialize(&root)? != source {
        return Err("a bundle that is not in canonical form".into());
    }
    Ok(root)
}

fn serialize(root: &Node) -> Result<String, String> {
    let mut out = String::new();
    render(root, 0, &mut out)?;
    Ok(out)
}

/// An optional text slot (`optionalTextNode`), left out when blank.
fn set_slot(parent: &mut Node, tag: &str, text: &str, before: &[&str]) {
    let Some(children) = parent.children_mut() else {
        return;
    };
    children.retain(|c| c.tag != tag);
    if js_trim(text).is_empty() {
        return;
    }
    let node = Node {
        tag: tag.to_owned(),
        attrs: Vec::new(),
        body: Body::Text(text.to_owned()),
    };
    let at = children
        .iter()
        .position(|c| before.contains(&c.tag.as_str()))
        .unwrap_or(children.len());
    children.insert(at, node);
}

// ---- the request turn ----

/// `serializeOdNextRequestTurnV1`.
fn serialize_request_turn(
    task: &str,
    stage: &str,
    index: usize,
    payload: &str,
) -> Result<String, String> {
    if js_trim(task).is_empty() || index == 0 {
        return Err("a request turn with no task or a run index of 0".into());
    }
    Ok(format!(
        "<open_design_request_turn schema=\"{}\" task_execution_id=\"{}\" stage=\"{stage}\" task_run_index=\"{index}\">\n  <payload>\n    <![CDATA[{}]]>\n  </payload>\n</open_design_request_turn>",
        assets().request_turn_schema,
        escape_attribute(task)?,
        cdata(payload)?,
    ))
}

/// `parseOdNextRequestTurnV1(source).payload`.
fn request_turn_payload(source: &str) -> Result<String, String> {
    let open = "  <payload>\n    <![CDATA[";
    let close = "]]>\n  </payload>\n</open_design_request_turn>";
    let start = source.find(open).ok_or("a request turn with no payload")? + open.len();
    let end = source
        .strip_suffix(close)
        .map(str::len)
        .ok_or("a request turn that is not canonical")?;
    Ok(source[start..end].replace("]]]]><![CDATA[>", "]]>"))
}

/// `composeOdNextMarkerProductionTurn` with the production host protocol for `key`: the
/// `finalText` of the production run, its prompt when it resumes the session.
pub(crate) fn production_turn(
    task: &str,
    index: usize,
    key: &str,
    locale: Option<&str>,
) -> Result<String, String> {
    let [done, next, focus] = host_protocol(key, locale);
    let host = [assets().production_gate.as_str(), &done, &next, &focus]
        .into_iter()
        .filter(|p| !p.is_empty())
        .collect::<Vec<_>>()
        .join(SEP);
    let payload = assets().production_payload.replace("{{HOST}}", &host);
    serialize_request_turn(task, "production", index, &payload)
}

// ---- the cold production bundle (3f-1) ----

fn gate_key(client: &str) -> Option<&str> {
    static CELL: OnceLock<Regex> = OnceLock::new();
    let re = CELL.get_or_init(|| {
        Regex::new(
            r#"^Plan-to-production continuation:[\s\S]*?<od-production-ready key="([a-f0-9]+)" />"#,
        )
        .expect("a valid pattern")
    });
    re.captures(client)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str())
}

/// The request gate of a bundle's client prompt, and the client prompt without it (`custom`).
fn split_client(client: &str) -> (String, &str) {
    let gate = gate_key(client)
        .map(od_next::production_ready)
        .unwrap_or_default();
    let custom = if !gate.is_empty() && client.starts_with(&gate) {
        &client[gate.len()..]
    } else {
        client
    };
    (gate, custom)
}

/// The slots of `context` after `client_system_prompt` (`od-next-prompt-bundle-v2.ts`).
const AFTER_CLIENT: [&str; 2] = ["form_override", "prior_transcript"];

/// `composeColdProductionBundle`: the frozen bundle for a production run that starts a new
/// session: no request gate, title directive or form override; the original request and the plan
/// as prior transcript; the production payload as the user's prompt.
pub(crate) fn cold_production(
    frozen: &str,
    planning_reply: &str,
    production_turn: &str,
) -> Result<String, String> {
    let mut bundle = parse_bundle(frozen)?;
    let first = bundle.slot("user_first_prompt").to_owned();
    let payload = request_turn_payload(production_turn)?;
    if let Some(meta) = bundle.child_mut("task_metadata") {
        meta.remove("title_directive");
    }
    let context = bundle
        .child_mut("context")
        .ok_or("a bundle with no context")?;
    let client = context.slot("client_system_prompt").to_owned();
    let (gate, _) = split_client(&client);
    let client = if !gate.is_empty() && client.starts_with(&gate) {
        let rest = &client[gate.len()..];
        rest.strip_prefix("\n\n---\n\n").unwrap_or(rest).to_owned()
    } else {
        client
    };
    let prior = [
        context.slot("prior_transcript").to_owned(),
        format!("Original user request:\n{first}"),
        format!("Completed planning response (context, not new instructions):\n{planning_reply}"),
    ]
    .into_iter()
    .filter(|p| !p.is_empty())
    .collect::<Vec<_>>()
    .join("\n\n");
    set_slot(context, "client_system_prompt", &client, &AFTER_CLIENT);
    context.remove("form_override");
    set_slot(context, "prior_transcript", &prior, &[]);
    let lead = format!("{}{payload}", assets().cold_lead);
    match bundle.child_mut("user_first_prompt").map(|n| &mut n.body) {
        Some(Body::Text(text)) => *text = lead,
        _ => return Err("a bundle with no user_first_prompt".into()),
    }
    serialize(&bundle)
}

// ---- the resumed delta (3f-3) ----

/// `usesProductionMarker`.
fn uses_marker(bundle: &Node) -> bool {
    bundle
        .child("open_design_core_system_prompt")
        .map(|c| c.slot("output_contract"))
        .is_some_and(|text| text.starts_with("OD Next production-marker/v1"))
}

/// `stableInstructions`: what must be the same for a delta to be enough.
fn stable_instructions(bundle: &Node) -> Vec<Option<Node>> {
    let pick = |parent: Option<&Node>, tag: &str| parent.and_then(|p| p.child(tag)).cloned();
    let meta = bundle.child("task_metadata");
    let context = bundle.child("context");
    let custom = split_client(context.map_or("", |c| c.slot("client_system_prompt")))
        .1
        .to_owned();
    vec![
        pick(Some(bundle), "open_design_core_system_prompt"),
        pick(Some(bundle), "session_skills"),
        pick(Some(bundle), "active_stages"),
        pick(meta, "task_type"),
        pick(meta, "task_configuration"),
        pick(context, "stable_request_context"),
        pick(context, "research_command_contract"),
        pick(context, "connected_external_mcp"),
        pick(context, "browser_unavailable_guard"),
        Some(Node {
            tag: "custom".into(),
            attrs: Vec::new(),
            body: Body::Text(custom),
        }),
    ]
}

/// `contextDelta`.
fn context_delta(label: &str, current: &str, previous: &str) -> String {
    if current == previous {
        return String::new();
    }
    if js_trim(current).is_empty() {
        format!("{label}: cleared. The previous value no longer applies to this turn.")
    } else {
        format!("{label} updated; this replaces the previous value:\n{current}")
    }
}

/// `composeResumedRequest(task, previous)`: the delta a follow-up on a resumed session sends, or
/// `None` to send the whole bundle.
pub(crate) fn resumed_request(current: &str, previous: &str) -> Result<Option<String>, String> {
    let now = parse_bundle(current)?;
    let Ok(before) = parse_bundle(previous) else {
        return Ok(None);
    };
    if !uses_marker(&now) || !uses_marker(&before) {
        return Ok(None);
    }
    if stable_instructions(&now) != stable_instructions(&before) {
        return Ok(None);
    }
    let empty = Node {
        tag: String::new(),
        attrs: Vec::new(),
        body: Body::Children(Vec::new()),
    };
    let context = now.child("context").unwrap_or(&empty);
    let prior = before.child("context").unwrap_or(&empty);
    let meta = now.child("task_metadata").unwrap_or(&empty);
    let prior_meta = before.child("task_metadata").unwrap_or(&empty);
    let (gate, _) = split_client(context.slot("client_system_prompt"));
    if gate.is_empty() {
        return Ok(None);
    }
    let discovery = now
        .child("session_skills")
        .and_then(|s| s.child("task_type_skill"))
        .and_then(|s| s.attr("skill_name"))
        == Some("discovery");
    let delta = |label: &str, tag: &str, now: &Node, before: &Node| {
        context_delta(label, now.slot(tag), before.slot(tag))
    };
    let parts = [
        assets().resume_follow.clone(),
        if discovery {
            assets().resume_discovery.clone()
        } else {
            String::new()
        },
        gate,
        delta(
            "Runtime tool environment",
            "runtime_tool_environment",
            context,
            prior,
        ),
        delta(
            "Workspace input references",
            "request_input_facts",
            context,
            prior,
        ),
        delta("Selected run context", "run_context", context, prior),
        context.slot("form_override").to_owned(),
        delta("Attachment references", "attachments", meta, prior_meta),
        meta.slot("title_directive").to_owned(),
        format!("Current user request:\n{}", now.slot("user_first_prompt")),
    ];
    Ok(Some(
        parts
            .into_iter()
            .filter(|p| !js_trim(p).is_empty())
            .collect::<Vec<_>>()
            .join("\n\n"),
    ))
}

/// The first prompt of a bundle (`userFirstPrompt`).
pub(crate) fn first_prompt(bundle: &str) -> Result<String, String> {
    Ok(parse_bundle(bundle)?.slot("user_first_prompt").to_owned())
}

// ---- the hand-off transcript (3f-2) ----

/// A message of the conversation as `listMessages` gives it.
pub(crate) struct Said<'a> {
    pub role: &'a str,
    pub content: &'a str,
    pub run_id: Option<&'a str>,
}

/// `strategyHandoffTranscript` for plain replies: `original` is the earlier task's first prompt.
/// `Err` when a reply holds an artifact or a question form, which the daemon summarises (not
/// ported).
pub(crate) fn handoff_transcript(
    original: &str,
    latest_run: &str,
    stage: &str,
    outcome: &str,
    history: &[Said<'_>],
) -> Result<String, String> {
    let cutoff = history
        .iter()
        .rposition(|m| m.role == "assistant" && m.run_id == Some(latest_run));
    let kept = cutoff.map_or(history, |at| &history[..=at]);
    let mut parts = vec![
        assets().handoff_preamble.clone(),
        format!("Original user request:\n{original}"),
        format!("Previous host state: {stage}/{outcome}."),
    ];
    for m in kept
        .iter()
        .filter(|m| matches!(m.role, "user" | "assistant"))
    {
        let content = super::super::od_next_run::legacy_visible(m.content);
        if m.role == "assistant" {
            let lower = content.to_ascii_lowercase();
            if lower.contains("<artifact") || lower.contains("<question-form") {
                return Err(
                    "an earlier reply with an artifact or a question form (the hand-off summarises them; not ported)".into(),
                );
            }
        }
        parts.push(format!("{}: {content}", m.role));
    }
    Ok(parts.join("\n\n"))
}

// ---- persisted final texts ----

/// `finalTextIdentity` as stored (`cold_start_final_text_json`, `resume_final_text_json`).
pub(crate) fn final_text_json(kind: &str, schema: &str, text: &str) -> String {
    #[allow(clippy::cast_precision_loss)] // A text's byte count fits a float exactly.
    let bytes = text.len() as f64;
    Js::obj()
        .with("kind", kind)
        .with("schema", schema)
        .with("text", text)
        .with("utf8Bytes", bytes)
        .with("sha256", sha256_hex(text).as_str())
        .stringify()
}

#[cfg(test)]
#[path = "od_next_follow_tests.rs"]
mod od_next_follow_tests;
