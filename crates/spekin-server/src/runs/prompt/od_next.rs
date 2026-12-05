//! OD-B11 (run card 3b): the OD Next request bundle, the prompt OpenDesign's daemon sends the agent on
//! the first turn of a plain project when its OD Next rollout is on (its default). The daemon builds
//! it when the run is created (strategies/od-next/initial-prompt-bundle-service.ts), stores it as the
//! task's final text, and the run start sends exactly those bytes (server.ts `startChatRun`); its
//! `promptTelemetry` has one `odNextExactFinalText` section plus the exact-send evidence, and its
//! `promptCache` hashes the run's own tool prompt (no system prompt is composed for a task run).
//!
//! The bundle is one canonical XML tree (packages/contracts prompts/canonical-xml.ts,
//! od-next-prompt-bundle-v2.ts): the head (core system prompt, session skills, active stages) is the
//! bundled od-next-strategy plugin's and the same for every such turn; task metadata (task type,
//! task configuration), context (recipe identity with the applied snapshot, runtime tool
//! environment, stable request context, the production-ready gate keyed by the run's done key) and
//! the user's first prompt are the turn's. The daemon's text is in `od_next.json`, written by
//! `tools/parity/prompt-golden.mjs` from the compiled daemon and the bundles it composed; the tree,
//! the order, the conditions and the variable parts are composed here.
//!
//! What this does not do: create the run. A start the rollout would take still goes to the daemon,
//! which applies the plugin snapshot, writes the strategy task, its input snapshot and frozen skill
//! package, and settles the task at the end (docs/handoff/real-app.md, OD-B11). A turn whose inputs
//! the daemon would refuse to put in a bundle (it then falls back to the legacy composer) is refused
//! here too, as are inputs this port does not reproduce exactly (see [`compose`]).
//!
//! Ported from the OpenDesign daemon (Apache-2.0, copyright the OpenDesign authors; see NOTICE).

use std::collections::BTreeMap;
use std::sync::OnceLock;

use regex::Regex;
use serde::Deserialize;
use sha2::{Digest, Sha256};

use super::redact::{JS_SPACE, redact_secrets};
use super::telemetry::{self, Section};
use super::{SEP, fill, js_trim, runtime_tool_prompt};
use crate::runs::js::Js;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Assets {
    bundle_schema: String,
    head: Head,
    task_type: String,
    recipe_identity: Recipe,
    stable_preamble: String,
    stable_selection_open: String,
    stable_close: String,
    stable_fixed_blocks: String,
    stable_user_block: String,
    production_ready: String,
    task_configuration: String,
    task_configuration_with_model: String,
    language_exceptions: BTreeMap<String, String>,
    region_exceptions: BTreeMap<String, String>,
    pair_exceptions: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Head {
    core_system_prompt: Core,
    session_skills: Skills,
    active_stages: Vec<Stage>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Core {
    execution_boundary: String,
    native_execution: Native,
    discovery_and_planning_surface: String,
    core_strategy: String,
    output_contract: String,
    echo_guard: String,
}

#[derive(Deserialize)]
struct Native {
    profile: String,
    body: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Skills {
    general_orchestration_skill: Skill,
    task_type_skill: Skill,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Skill {
    skill_name: String,
    body: String,
}

#[derive(Deserialize)]
struct Stage {
    name: String,
    atoms: Vec<Atom>,
}

#[derive(Deserialize)]
struct Atom {
    name: String,
    body: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Recipe {
    recipe: String,
    strategy_id: String,
    strategy_version: String,
    task_profile_version: String,
}

fn assets() -> &'static Assets {
    static ASSETS: OnceLock<Assets> = OnceLock::new();
    ASSETS.get_or_init(|| serde_json::from_str(include_str!("od_next.json")).expect("od_next.json"))
}

/// One first turn's inputs, as the run body, the app's settings and the run give them.
pub(crate) struct Input<'a> {
    /// The OpenDesign checkout the engine runs from (`SPEKIN_OD_ROOT`): the head names the bundled
    /// plugin's files under it by absolute path (`{{OD_ROOT}}` in `od_next.json`).
    pub od_root: &'a str,
    /// The body's `locale`, `None` when absent or `null`.
    pub locale: Option<&'a str>,
    /// The body's `model` as sent (`"default"` included), `None` when `null`.
    pub model: Option<&'a str>,
    /// The app's user-level custom instructions.
    pub user_instructions: &'a str,
    pub daemon_url: &'a str,
    /// The applied od-next-strategy plugin snapshot the bundle names.
    pub snapshot_id: &'a str,
    pub done_key: &'a str,
    /// The body's `currentPrompt`, which a turn here always has (`resolveOdNextRequestUserPrompt`).
    pub current_prompt: &'a str,
    /// OD-B15 (run card 3f-2): a follow-up task's hand-off transcript (`strategyHandoffTranscript`),
    /// empty for a first turn.
    pub prior_transcript: &'a str,
    /// Whether the run that sends the bundle holds a tool token (the stable hash covers its tool
    /// prompt); the bundle itself always says one is available.
    pub tool_token: bool,
    /// OD-B19: the project's metadata (a Spekin project's), stated as the `project-metadata` fact.
    pub metadata: Option<&'a Js>,
    /// OD-B20 (card 3i): the personal memory body (`composeMemoryBody`), the `personal-memory`
    /// instruction; empty when there is none.
    pub memory_body: &'a str,
    /// OD-B20 (card 3h): the craft references a deck turn of a project with no kind gets
    /// (`resolveCraftRequirements`, `loadCraftSections`), the `active-craft-*` instructions.
    pub craft: Option<&'a super::craft::Craft>,
    /// OD-B20 (card 3i): `renderConnectedExternalMcpDirective` of the enabled external MCP servers
    /// holding a live token, the `connected_external_mcp` slot; empty when none.
    pub connected_mcp: &'a str,
    /// OD-B21 (card A4): `serializeOdNextAttachmentFactsV1` of the task's frozen attachments, the
    /// `task_metadata/attachments` slot; empty when none.
    pub attachments: &'a str,
    /// OD-B21: `serializeOdNextWorkspaceInputFactsV1` (comments, MCP servers, linked folders), the
    /// `context/request_input_facts` slot; empty when the request carried none of them.
    pub request_input_facts: &'a str,
}

/// The bundle and the records a start that sends it keeps.
pub(crate) struct Composed {
    pub prompt: String,
    pub telemetry: Js,
    pub cache: Js,
    pub stable_hash: String,
    /// `agent_sessions.stable_prompt_sections` as the daemon serialises it.
    pub stable_sections: String,
}

// ---- canonical XML (canonical-xml.ts) ----

type Attrs = Vec<(&'static str, String)>;

enum Node {
    Text {
        tag: &'static str,
        attrs: Attrs,
        text: String,
    },
    Marker {
        tag: &'static str,
        attrs: Attrs,
    },
    Element {
        tag: &'static str,
        attrs: Attrs,
        children: Vec<Node>,
    },
}

/// `assertCanonicalXmlText`: newlines normalised, every code point XML 1.0 forbids refused.
pub(super) fn canonical_text(value: &str) -> Result<String, String> {
    let normalized = value.replace("\r\n", "\n").replace('\r', "\n");
    let allowed = |c: char| {
        matches!(c, '\t' | '\n')
            || ('\u{20}'..='\u{D7FF}').contains(&c)
            || ('\u{E000}'..='\u{FFFD}').contains(&c)
            || c >= '\u{10000}'
    };
    if normalized.chars().all(allowed) {
        Ok(normalized)
    } else {
        Err("a character XML 1.0 forbids (the daemon falls back to its legacy composer)".into())
    }
}

fn render_attributes(attrs: &[(&'static str, String)]) -> Result<String, String> {
    let mut out = String::new();
    for (name, value) in attrs {
        let escaped = canonical_text(value)?
            .replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;")
            .replace('"', "&quot;")
            .replace('\'', "&apos;");
        if escaped.contains('\n') {
            return Err("an attribute with a newline".into());
        }
        out.push(' ');
        out.push_str(name);
        out.push_str("=\"");
        out.push_str(&escaped);
        out.push('"');
    }
    Ok(out)
}

fn open(
    out: &mut String,
    indent: &str,
    tag: &str,
    attrs: &[(&'static str, String)],
) -> Result<(), String> {
    out.push_str(indent);
    out.push('<');
    out.push_str(tag);
    out.push_str(&render_attributes(attrs)?);
    Ok(())
}

fn close(out: &mut String, indent: &str, tag: &str) {
    out.push_str(indent);
    out.push_str("</");
    out.push_str(tag);
    out.push('>');
}

/// `renderNode`: two spaces per level, text in CDATA with `]]>` split across two sections.
fn render(node: &Node, depth: usize, out: &mut String) -> Result<(), String> {
    let indent = "  ".repeat(depth);
    match node {
        Node::Marker { tag, attrs } => {
            open(out, &indent, tag, attrs)?;
            out.push_str(" />");
        }
        Node::Text { tag, attrs, text } => {
            let text = canonical_text(text)?;
            open(out, &indent, tag, attrs)?;
            out.push_str(">\n");
            out.push_str(&indent);
            out.push_str("  <![CDATA[");
            out.push_str(&text.replace("]]>", "]]]]><![CDATA[>"));
            out.push_str("]]>\n");
            close(out, &indent, tag);
        }
        Node::Element {
            tag,
            attrs,
            children,
        } => {
            if children.is_empty() {
                return Err(format!("{tag} with no children"));
            }
            open(out, &indent, tag, attrs)?;
            out.push_str(">\n");
            for (i, child) in children.iter().enumerate() {
                if i > 0 {
                    out.push('\n');
                }
                render(child, depth + 1, out)?;
            }
            out.push('\n');
            close(out, &indent, tag);
        }
    }
    Ok(())
}

/// A required slot (`requireBody`): JavaScript-trimmed, it must not be empty.
fn required(tag: &'static str, attrs: Attrs, text: &str) -> Result<Node, String> {
    if js_trim(text).is_empty() {
        return Err(format!(
            "an empty {tag} (the daemon falls back to its legacy composer)"
        ));
    }
    Ok(Node::Text {
        tag,
        attrs,
        text: text.to_owned(),
    })
}

/// An optional slot (`optionalTextNode`): left out when blank.
fn optional(tag: &'static str, text: &str) -> Option<Node> {
    (!js_trim(text).is_empty()).then(|| Node::Text {
        tag,
        attrs: Vec::new(),
        text: text.to_owned(),
    })
}

// ---- the turn's parts ----

/// `escaped` in `composeOdNextStrategyStableRequestContextV2`: `/<\/od-next-context>/gi`.
fn escape_context(value: &str) -> String {
    const CLOSE: &str = "</od-next-context>";
    let lower = value.to_ascii_lowercase();
    let mut out = String::with_capacity(value.len());
    let mut at = 0;
    while let Some(found) = lower[at..].find(CLOSE) {
        out.push_str(&value[at..at + found]);
        out.push_str("&lt;/od-next-context>");
        at += found + CLOSE.len();
    }
    out.push_str(&value[at..]);
    out
}

/// `FORBIDDEN_POST_BUILD_SEMANTICS` (od-next-strategy.ts). JavaScript reads these with ASCII `\b`
/// and ASCII-only `/i`, and counts `{0,n}` in UTF-16 units; here `\b` is ASCII and `\s` is
/// JavaScript's, while the case folding is Unicode's and the counts are in characters, both wider,
/// so a text the daemon refuses is always refused here (a few more may be).
fn forbidden() -> &'static [Regex] {
    static PATTERNS: OnceLock<Vec<Regex>> = OnceLock::new();
    PATTERNS.get_or_init(|| {
        let s = format!("[{JS_SPACE}]");
        [
            r"\b(?:verification|checklist)\b".to_owned(),
            r"(?:post[- ]build|after (?:completing|finishing) (?:the )?(?:build|design|artifact)|finished artifact)[^\n.]{0,100}(?:verify|verification|check|checklist|review)".to_owned(),
            r"\b(?:critique|judge)\b".to_owned(),
            format!(r"(?:^|\n)#{{1,6}}{s}+(?:judge|evidence)(?:{s}|$)|\b(?:evidence plan|evidence bundle|artifact judge|judge score)\b"),
            r"\b(?:artifact repair|repair (?:the )?(?:finished|generated) artifact|artifact revalidation|revalidate (?:the )?(?:finished|generated) artifact)\b".to_owned(),
            r"acceptanceChecklist|\b(?:quality score|completion gate|repair required)\b".to_owned(),
            format!(r"(?:^|\n)#{{1,6}}{s}+(?:verification|post[- ]build checklist|checklist|critique|critique theater|judge|evidence|artifact repair|artifact revalidation)(?:{s}|$)"),
            r"\b(?:render(?:ed|ing)?[- ]and[- ]inspect|inspect[- ]after[- ]render(?:ing)?|after[- ]render(?:ing)?[- ]inspect)\b".to_owned(),
            r"\b(?:fix|repair|revise|correct)\b[^\n.]{0,80}\bafter\b[^\n.]{0,40}\b(?:inspection|inspect(?:ing|ion)?|review)\b|\bafter\b[^\n.]{0,40}\b(?:inspection|inspect(?:ing|ion)?|review)\b[^\n.]{0,80}\b(?:fix|repair|revise|correct)\b".to_owned(),
            r"\b(?:screenshot|browser|DOM)\b[^\n.]{0,100}\b(?:inspect|review|evaluate|compare|fix|repair|revise)\b|\b(?:inspect|review|evaluate|compare|fix|repair|revise)\b[^\n.]{0,100}\b(?:screenshot|browser|DOM)\b".to_owned(),
            r"\b(?:after (?:the )?(?:build|render|generation)|finished (?:artifact|output)|generated artifact)\b[^\n.]{0,100}\b(?:screenshot|browser|DOM)\b".to_owned(),
            r"\b(?:render|open)\b[\s\S]{0,80}\b(?:finished|generated)\b[\s\S]{0,80}\b(?:artifact|output)\b[\s\S]{0,120}\b(?:inspect|review)\b[\s\S]{0,120}\b(?:fix|repair|revise|correct)\b[\s\S]{0,80}\bdefects?\b".to_owned(),
            r"\bafter (?:completing|finishing) (?:the )?build\b[\s\S]{0,120}\b(?:render|open)\b[\s\S]{0,120}\b(?:inspect|review)\b".to_owned(),
            r"\b(?:create|capture|take|generate)\b[\s\S]{0,40}\bscreenshots?\b[\s\S]{0,100}\b(?:finished|generated|every)\b[\s\S]{0,80}\b(?:screens?|artifacts?|outputs?)\b[\s\S]{0,100}\bvisual (?:pass|review|inspection)\b".to_owned(),
            format!(r"\brender[- ]and[- ]screenshot(?:s)?(?:{s}+test)?\b"),
        ]
        .iter()
        .map(|p| {
            Regex::new(&format!("(?i){}", p.replace(r"\b", r"(?-u:\b)")))
                .expect("forbidden semantics")
        })
        .collect()
    })
}

/// `OMITTED_PROJECT_METADATA_KEYS` (od-next-strategy.ts): machine fields the bundle leaves out.
const OMITTED_PROJECT_METADATA_KEYS: [&str; 10] = [
    "baseDir",
    "userWorkingDir",
    "linkedDirs",
    "orchestratorWorkspace",
    "localCatalogScopes",
    "designSystemReview",
    "sharedProjectPlaceholderAt",
    "contextMcpServers",
    "contextConnectors",
    "exampleBinding",
];

/// `stableJson` (od-next-strategy.ts): `JSON.stringify` with every object's keys sorted by UTF-16
/// code units and a two-space indent.
fn stable_json(value: &Js, depth: usize) -> String {
    let pad = |d: usize| "  ".repeat(d);
    match value {
        Js::Obj(entries) if entries.is_empty() => "{}".to_owned(),
        Js::Obj(entries) => {
            let mut sorted: Vec<&(String, Js)> = entries.iter().collect();
            sorted.sort_by(|a, b| a.0.encode_utf16().cmp(b.0.encode_utf16()));
            let inner: Vec<String> = sorted
                .iter()
                .map(|(k, v)| {
                    format!(
                        "{}{}: {}",
                        pad(depth + 1),
                        Js::Str(k.clone()).stringify(),
                        stable_json(v, depth + 1)
                    )
                })
                .collect();
            format!("{{\n{}\n{}}}", inner.join(",\n"), pad(depth))
        }
        Js::Arr(items) if items.is_empty() => "[]".to_owned(),
        Js::Arr(items) => {
            let inner: Vec<String> = items
                .iter()
                .map(|v| format!("{}{}", pad(depth + 1), stable_json(v, depth + 1)))
                .collect();
            format!("[\n{}\n{}]", inner.join(",\n"), pad(depth))
        }
        other => other.stringify(),
    }
}

/// `stableJson` of the runtime selection: keys sorted, two-space indent.
fn runtime_selection(locale: Option<&str>) -> String {
    let mut lines = Vec::new();
    if let Some(locale) = locale {
        lines.push(format!(
            "  \"locale\": {}",
            Js::Str(locale.to_owned()).stringify()
        ));
    }
    lines.push("  \"selectedAgentId\": \"claude\"".to_owned());
    lines.push("  \"sessionMode\": \"design\"".to_owned());
    format!("{{\n{}\n}}", lines.join(",\n"))
}

/// `instructionText(name, value)` in `composeOdNextStrategyStableRequestContextV2`: the trimmed text as
/// an instruction block, refused (`assertOdNextPlanningBuildOnlyV2` throws, and the daemon's create
/// fails) when it carries post-Build semantics.
fn instruction(out: &mut String, name: &str, value: &str) -> Result<(), String> {
    let body = js_trim(value);
    if body.is_empty() {
        return Ok(());
    }
    if forbidden().iter().any(|p| p.is_match(body)) {
        return Err(format!(
            "the OD Next stable context {name} with post-Build semantics (the daemon refuses the bundle)"
        ));
    }
    out.push_str("\n\n<od-next-context kind=\"instruction\" name=\"");
    out.push_str(name);
    out.push_str("\">\n");
    out.push_str(&escape_context(body));
    out.push_str("\n</od-next-context>");
    Ok(())
}

/// `composeOdNextStrategyStableRequestContextV2` for claude, design mode, a discovery task (never the
/// deck framework, a device frame or layout primitives): the runtime selection, the plan-tool and
/// comment-identity instructions, the project metadata, the personal memory, the user-level custom
/// instructions and the craft references, each when there is one.
fn stable_context(input: &Input<'_>) -> Result<String, String> {
    let (locale, user_instructions, metadata) =
        (input.locale, input.user_instructions, input.metadata);
    let a = assets();
    let locale = locale.map(js_trim).filter(|l| !l.is_empty());
    let mut out = a.stable_preamble.clone();
    out.push_str(&a.stable_selection_open);
    out.push_str(&escape_context(&runtime_selection(locale)));
    out.push_str(&a.stable_close);
    out.push_str(&a.stable_fixed_blocks);
    // OD-B19: `factualStructured('project-metadata', planningMetadata(metadata))`.
    if let Some(Js::Obj(entries)) = metadata {
        let kept: Vec<(String, Js)> = entries
            .iter()
            .filter(|(k, _)| !OMITTED_PROJECT_METADATA_KEYS.contains(&k.as_str()))
            .cloned()
            .collect();
        out.push_str("\n\n<od-next-context kind=\"fact\" name=\"project-metadata\">\n");
        out.push_str(&escape_context(&stable_json(&Js::Obj(kept), 0)));
        out.push_str("\n</od-next-context>");
    }
    // OD-B20 (card 3i): `instructionText('personal-memory', memoryBody)`.
    instruction(&mut out, "personal-memory", input.memory_body)?;
    let user = js_trim(user_instructions);
    if !user.is_empty() {
        if forbidden().iter().any(|p| p.is_match(user)) {
            return Err("user custom instructions with post-Build semantics (the daemon falls back to its legacy composer)".into());
        }
        out.push_str(&fill(
            &a.stable_user_block,
            &[("BODY", &escape_context(user))],
        ));
    }
    // OD-B20 (card 3h): `instructionStructured('active-craft-sections', craftSections)` and
    // `instructionText('active-craft-guidance', craftBody)`.
    if let Some(craft) = input.craft {
        let sections = Js::Arr(craft.sections.iter().map(|s| Js::Str(s.clone())).collect());
        let json = stable_json(&sections, 0);
        if forbidden().iter().any(|p| p.is_match(&json)) {
            return Err("the OD Next craft sections with post-Build semantics".into());
        }
        out.push_str("\n\n<od-next-context kind=\"instruction\" name=\"active-craft-sections\">\n");
        out.push_str(&escape_context(&json));
        out.push_str("\n</od-next-context>");
        instruction(&mut out, "active-craft-guidance", &craft.body)?;
    }
    Ok(out)
}

/// OD-B20 (card 3h): the OD Next `formOverride` (initial-prompt-bundle-service.ts) for a current prompt
/// that submits a form's answers: its id lowercased, the discovery and task-type forms applied to the
/// plan, any other treated as the user turn.
pub(crate) fn form_override(current_prompt: &str) -> String {
    match super::form_id(current_prompt).map(|id| id.to_lowercase()) {
        Some(id) if id == "discovery" || id == "task-type" => format!(
            "The <user_first_prompt> contains submitted answers for the {id} form. Apply them to the active OD Next plan. Do not re-emit that answered form or repeat fields it already answered."
        ),
        Some(id) => format!(
            "The <user_first_prompt> contains submitted answers for the {id} form. Treat them as the active user turn and do not replay the answered form."
        ),
        None => String::new(),
    }
}

/// `normalizeLocale` (`new Intl.Locale(tag.replaceAll('_', '-')).toString()`, else `und`) for the
/// tags this port is sure of: none, a two-letter language, or one with a two-letter region.
/// Anything else (scripts, numeric regions, invalid tags) is refused rather than guessed.
pub(crate) fn task_locale(locale: Option<&str>) -> Result<String, String> {
    let a = assets();
    let Some(tag) = locale.map(js_trim).filter(|t| !t.is_empty()) else {
        return Ok("und".into());
    };
    let refuse = || {
        Err(format!(
            "the locale {tag:?} (its canonical form is not ported)"
        ))
    };
    let tag = tag.replace('_', "-");
    let two = |s: &str| s.len() == 2 && s.bytes().all(|b| b.is_ascii_alphabetic());
    match tag.split('-').collect::<Vec<_>>().as_slice() {
        [language] if two(language) => {
            let language = language.to_ascii_lowercase();
            Ok(a.language_exceptions
                .get(&language)
                .cloned()
                .unwrap_or(language))
        }
        [language, region] if two(language) && two(region) => {
            let (language, region) = (language.to_ascii_lowercase(), region.to_ascii_uppercase());
            // Pairs that do not follow the two tables are listed (prompt-golden.mjs checks all).
            if a.pair_exceptions.contains(&format!("{language}-{region}")) {
                return refuse();
            }
            let language = a
                .language_exceptions
                .get(&language)
                .cloned()
                .unwrap_or(language);
            let region = a
                .region_exceptions
                .get(&region)
                .map_or(region, |r| r.trim_start_matches("en-").to_owned());
            Ok(format!("{language}-{region}"))
        }
        _ => refuse(),
    }
}

/// `safeOptionalConfig` of the model selection: what the task configuration names, or a refusal
/// when the daemon would throw (a secret-shaped value).
pub(crate) fn task_model(model: Option<&str>) -> Result<Option<String>, String> {
    let Some(model) = model.map(js_trim).filter(|m| !m.is_empty()) else {
        return Ok(None);
    };
    if model.encode_utf16().count() > 256 || model.chars().any(|c| c <= '\u{1f}' || c == '\u{7f}') {
        return Ok(None);
    }
    if redact_secrets(model) != model {
        return Err(
            "a secret-shaped model name (the daemon falls back to its legacy composer)".into(),
        );
    }
    Ok(Some(model.to_owned()))
}

/// `serializeOdNextTaskConfigurationV1(buildOdNextTaskConfigurationV1(...))`.
fn task_configuration(locale: Option<&str>, model: Option<&str>) -> Result<String, String> {
    let a = assets();
    let locale = Js::Str(task_locale(locale)?).stringify();
    Ok(match task_model(model)? {
        Some(model) => fill(
            &a.task_configuration_with_model,
            &[("LOCALE", &locale), ("MODEL", &Js::Str(model).stringify())],
        ),
        None => fill(&a.task_configuration, &[("LOCALE", &locale)]),
    })
}

pub(crate) fn sha256_hex(value: &str) -> String {
    format!("{:x}", Sha256::digest(value.as_bytes()))
}

fn stages(od_root: &str) -> Vec<Node> {
    let h = |s: &str| fill(s, &[("OD_ROOT", od_root)]);
    assets()
        .head
        .active_stages
        .iter()
        .map(|stage| Node::Element {
            tag: "stage",
            attrs: vec![("name", stage.name.clone())],
            children: stage
                .atoms
                .iter()
                .map(|atom| {
                    let attrs = vec![("name", atom.name.clone())];
                    match atom.body.as_deref().filter(|b| !js_trim(b).is_empty()) {
                        Some(body) => Node::Text {
                            tag: "atom",
                            attrs,
                            text: h(body),
                        },
                        None => Node::Marker { tag: "atom", attrs },
                    }
                })
                .collect(),
        })
        .collect()
}

/// `buildTree` (od-next-prompt-bundle-v2.ts) for a first turn of a plain project.
fn tree(input: &Input<'_>, system_prompt: Option<&str>) -> Result<Node, String> {
    let a = assets();
    let core = &a.head.core_system_prompt;
    let skills = &a.head.session_skills;
    let text = |tag: &'static str, value: &str| required(tag, Vec::new(), value);
    // The head's texts with the checkout's root in place.
    let h = |s: &str| fill(s, &[("OD_ROOT", input.od_root)]);
    if input.snapshot_id.is_empty() || input.od_root.is_empty() {
        return Err("no applied snapshot or OpenDesign checkout".into());
    }
    let mut task_metadata = vec![text("task_type", &a.task_type)?];
    // OD-B21 (card A4): the frozen attachments' identities.
    task_metadata.extend(optional("attachments", input.attachments));
    task_metadata.extend(optional(
        "task_configuration",
        &task_configuration(input.locale, input.model)?,
    ));
    let mut context = vec![Node::Marker {
        tag: "recipe_identity",
        attrs: vec![
            ("recipe", a.recipe_identity.recipe.clone()),
            ("strategy_id", a.recipe_identity.strategy_id.clone()),
            (
                "strategy_version",
                a.recipe_identity.strategy_version.clone(),
            ),
            ("applied_snapshot", input.snapshot_id.to_owned()),
            (
                "task_profile_version",
                a.recipe_identity.task_profile_version.clone(),
            ),
        ],
    }];
    // The bundle's tool prompt says a token is available whatever the run holds.
    context.extend(optional(
        "runtime_tool_environment",
        &runtime_tool_prompt(input.daemon_url, true),
    ));
    context.extend(optional("stable_request_context", &stable_context(input)?));
    // OD-B21 (card A4): the comment count and the workspace facts.
    context.extend(optional("request_input_facts", input.request_input_facts));
    // OD-B20 (card 3i): the connected external MCP servers.
    context.extend(optional("connected_external_mcp", input.connected_mcp));
    // OD-B19 (A3): the body's `systemPrompt` (a project's design-system instructions) after the
    // production-ready gate (`[host, systemPrompt].filter(Boolean).join(SEP)`).
    let mut client = fill(&a.production_ready, &[("KEY", input.done_key)]);
    if let Some(sp) = system_prompt.filter(|s| !s.is_empty()) {
        if !client.is_empty() {
            client.push_str(SEP);
        }
        client.push_str(sp);
    }
    context.extend(optional("client_system_prompt", &client));
    // OD-B20 (card 3h): a form's answers.
    context.extend(optional(
        "form_override",
        &form_override(input.current_prompt),
    ));
    context.extend(optional("prior_transcript", input.prior_transcript));
    let element = |tag: &'static str, children: Vec<Node>| Node::Element {
        tag,
        attrs: Vec::new(),
        children,
    };
    Ok(Node::Element {
        tag: "open_design_prompt_bundle",
        attrs: vec![("schema", a.bundle_schema.clone())],
        children: vec![
            element(
                "open_design_core_system_prompt",
                vec![
                    text("execution_boundary", &h(&core.execution_boundary))?,
                    required(
                        "native_execution",
                        vec![("profile", core.native_execution.profile.clone())],
                        &h(&core.native_execution.body),
                    )?,
                    text(
                        "discovery_and_planning_surface",
                        &h(&core.discovery_and_planning_surface),
                    )?,
                    text("core_strategy", &h(&core.core_strategy))?,
                    text("output_contract", &h(&core.output_contract))?,
                    text("echo_guard", &h(&core.echo_guard))?,
                ],
            ),
            element(
                "session_skills",
                vec![
                    required(
                        "general_orchestration_skill",
                        vec![(
                            "skill_name",
                            skills.general_orchestration_skill.skill_name.clone(),
                        )],
                        &h(&skills.general_orchestration_skill.body),
                    )?,
                    required(
                        "task_type_skill",
                        vec![("skill_name", skills.task_type_skill.skill_name.clone())],
                        &h(&skills.task_type_skill.body),
                    )?,
                ],
            ),
            element("active_stages", stages(input.od_root)),
            element("task_metadata", task_metadata),
            element("context", context),
            text("user_first_prompt", input.current_prompt)?,
        ],
    })
}

/// The request-stage bundle of a first turn, with the start's `promptTelemetry` and `promptCache`;
/// `Err` names why the turn is not composed here (the daemon's, then).
#[cfg(test)]
pub(crate) fn compose(input: &Input<'_>) -> Result<Composed, String> {
    compose_with_system_prompt(input, None)
}

/// [`compose`] for a turn whose body carries `systemPrompt` (OD-B19 A3: a project with a design
/// system sends its accepted instructions on every turn); `None` when the body has none.
pub(crate) fn compose_with_system_prompt(
    input: &Input<'_>,
    system_prompt: Option<&str>,
) -> Result<Composed, String> {
    let mut prompt = String::new();
    render(&tree(input, system_prompt)?, 0, &mut prompt)?;
    // promptTelemetry: `buildPromptStackTelemetry` with the exact final text, then
    // `bindOdNextExactSendPromptEvidence`.
    let telemetry = exact_send(&prompt, "bundle", &assets().bundle_schema, "request");
    // promptCache: a task run's stable instructions at the start are no composed system prompt, no
    // stable context, the run's own tool prompt and no body `systemPrompt`.
    let (stable_hash, stable_sections) =
        stable_with(input.daemon_url, input.tool_token, system_prompt);
    let cache = Js::obj()
        .with("stablePromptHash", stable_hash.as_str())
        .with("hit", false)
        .with("missReason", "new-session")
        .with("changedSections", Js::Null);
    Ok(Composed {
        prompt,
        telemetry,
        cache,
        stable_hash,
        stable_sections,
    })
}

/// `promptTelemetry` of a task run that sends one exact final text (`buildPromptStackTelemetry`, then
/// `bindOdNextExactSendPromptEvidence`): the bundle, a production turn or a resumed delta.
pub(crate) fn exact_send(prompt: &str, kind: &str, schema: &str, stage: &str) -> Js {
    let mut telemetry = telemetry::build(
        prompt,
        &[Section {
            kind: "odNextExactFinalText",
            content: prompt,
            metadata: None,
        }],
    );
    #[allow(clippy::cast_precision_loss)] // A prompt's byte count fits a float exactly.
    let bytes = prompt.len() as f64;
    telemetry.set(
        "odNextExactSend",
        Js::obj()
            .with("schema", "open-design.od-next-exact-send-prompt/v1")
            .with("boundary", "hostComposed")
            .with("kind", kind)
            .with("promptSchema", schema)
            .with("stage", stage)
            .with("sha256", sha256_hex(prompt).as_str())
            .with("utf8Bytes", bytes),
    );
    telemetry
}

/// A task run's stable instructions at the start (no composed system prompt, no stable context, the
/// run's own tool prompt) with the body's `systemPrompt` (OD-B19 A3): the fourth stable part, and the
/// `client-system` section (`[["clientSystemPrompt", systemPrompt]]`) when the body has one.
pub(crate) fn stable_with(
    daemon_url: &str,
    tool_token: bool,
    system_prompt: Option<&str>,
) -> (String, String) {
    let start_tool = runtime_tool_prompt(daemon_url, tool_token);
    let stable_hash = sha256_hex(
        &[
            "",
            "",
            js_trim(&start_tool),
            js_trim(system_prompt.unwrap_or_default()),
        ]
        .join(SEP),
    );
    let digest = |key: &str, value: &str| {
        sha256_hex(
            &Js::Arr(vec![Js::Arr(vec![
                Js::Str(key.into()),
                Js::Str(value.into()),
            ])])
            .stringify(),
        )[..16]
            .to_owned()
    };
    let mut sections = Js::obj().with("runtime", digest("runtimeToolPrompt", &start_tool).as_str());
    if let Some(sp) = system_prompt {
        sections.set("client-system", Js::Str(digest("clientSystemPrompt", sp)));
    }
    (stable_hash, sections.stringify())
}

/// `renderOdNextProductionReadyInstructions(key)`: the request turn's production-ready gate.
pub(crate) fn production_ready(key: &str) -> String {
    if key.is_empty() || !key.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) {
        return String::new();
    }
    fill(&assets().production_ready, &[("KEY", key)])
}

/// The bundle schema (`OD_NEXT_PROMPT_BUNDLE_SCHEMA_V2`).
pub(crate) fn bundle_schema() -> &'static str {
    &assets().bundle_schema
}

/// For the parity tools (`spekin-od-next-prompt`): one turn given as JSON (`odRoot`, `locale`, `model`,
/// `userInstructions`, `daemonUrl`, `snapshotId`, `doneKey`, `currentPrompt`, `toolToken`, OD-B19
/// `systemPrompt`), composed,
/// as JSON: `prompt`, `promptTelemetry`, `promptCache`, `stableHash`, `stableSections`, or `refused`
/// with the reason.
pub(crate) fn compose_json(input: &str) -> Result<String, String> {
    let v: serde_json::Value = serde_json::from_str(input).map_err(|e| format!("input: {e}"))?;
    let s = |key: &str| v[key].as_str();
    let metadata = (!v["metadata"].is_null())
        .then(|| Js::parse(&v["metadata"].to_string()))
        .flatten();
    // OD-B20: the derived craft (`craftBody`, `craftSections`), memory and MCP servers, given, or
    // (`odData` the engine's data folder, `message`, `conversationId`) derived from that folder as a
    // run start here derives them.
    let mut craft = s("craftBody").map(|body| super::craft::Craft {
        body: body.to_owned(),
        sections: v["craftSections"]
            .as_array()
            .map(|a| {
                a.iter()
                    .filter_map(|x| x.as_str().map(str::to_owned))
                    .collect()
            })
            .unwrap_or_default(),
    });
    let mut memory_body = s("memoryBody").unwrap_or_default().to_owned();
    let mut connected_mcp = s("connectedMcp").unwrap_or_default().to_owned();
    if let Some(data) = s("odData") {
        let data = std::path::Path::new(data);
        let db = rusqlite::Connection::open(data.join("app.sqlite"))
            .map_err(|e| format!("the engine database: {e}"))?;
        let current = s("currentPrompt").unwrap_or_default();
        let extras = crate::runs::start::od_next_extras_for(
            &db,
            data,
            s("odRoot").map(std::path::Path::new),
            (s("message").unwrap_or(current), current),
            s("conversationId").unwrap_or_default(),
            metadata.as_ref(),
        );
        match extras {
            Ok(x) => (craft, memory_body, connected_mcp) = (x.craft, x.memory, x.mcp),
            Err(reason) => {
                return Ok(format!("{{\"refused\":{}}}", Js::Str(reason).stringify()));
            }
        }
    }
    let composed = compose_with_system_prompt(
        &Input {
            od_root: s("odRoot").ok_or("no odRoot")?,
            locale: s("locale"),
            model: s("model"),
            user_instructions: s("userInstructions").unwrap_or_default(),
            daemon_url: s("daemonUrl").ok_or("no daemonUrl")?,
            snapshot_id: s("snapshotId").ok_or("no snapshotId")?,
            done_key: s("doneKey").ok_or("no doneKey")?,
            current_prompt: s("currentPrompt").ok_or("no currentPrompt")?,
            prior_transcript: s("priorTranscript").unwrap_or_default(),
            tool_token: v["toolToken"].as_bool().unwrap_or(false),
            metadata: metadata.as_ref(),
            memory_body: &memory_body,
            craft: craft.as_ref(),
            connected_mcp: &connected_mcp,
            attachments: s("attachments").unwrap_or_default(),
            request_input_facts: s("requestInputFacts").unwrap_or_default(),
        },
        s("systemPrompt"),
    );
    Ok(match composed {
        Ok(c) => format!(
            "{{\"prompt\":{},\"promptTelemetry\":{},\"promptCache\":{},\"stableHash\":{},\"stableSections\":{}}}",
            Js::Str(c.prompt).stringify(),
            c.telemetry.stringify(),
            c.cache.stringify(),
            Js::Str(c.stable_hash).stringify(),
            Js::Str(c.stable_sections).stringify(),
        ),
        Err(reason) => format!("{{\"refused\":{}}}", Js::Str(reason).stringify()),
    })
}
