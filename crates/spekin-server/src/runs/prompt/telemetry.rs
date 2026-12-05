//! `buildPromptStackTelemetry` (prompt-telemetry.ts) of OpenDesign's daemon: the `promptTelemetry` a
//! run's `state.json` keeps, with each section's redacted text, sizes and SHA-256 fingerprints.
//!
//! Ported from the OpenDesign daemon (Apache-2.0, copyright the OpenDesign authors; see NOTICE).

use sha2::{Digest, Sha256};

use super::redact::redact_prompt_text;
use crate::runs::js::Js;

const KIB: usize = 1024;
const DAEMON_SYSTEM_PROMPT_MAX_BYTES: usize = 128 * KIB;
const SECTION_MAX_BYTES: usize = 64 * KIB;
const TOTAL_REDACTED_CONTENT_MAX_BYTES: usize = 512 * KIB;

/// Kinds whose redacted text is kept (`REDACTED_CONTENT_KINDS`).
const CONTENT_KINDS: [&str; 12] = [
    "formOverride",
    "daemonSystemPrompt",
    "runtimeToolPrompt",
    "researchCommandContract",
    "runContextPrompt",
    "clientSystemPrompt",
    "echoGuard",
    "userRequest",
    "skillPrompt",
    "designSystemPrompt",
    "pluginStagePrompt",
    "odNextExactFinalText",
];

/// `SECTION_PRIORITY`: which kept text gets the budget first.
fn priority(kind: &str) -> u32 {
    match kind {
        "formOverride" | "odNextExactFinalText" => 1,
        "daemonSystemPrompt" => 2,
        "runtimeToolPrompt" => 3,
        "clientSystemPrompt" => 4,
        "skillPrompt" | "designSystemPrompt" | "pluginStagePrompt" => 5,
        "researchCommandContract" => 6,
        "runContextPrompt" => 7,
        "echoGuard" => 8,
        "userRequest" => 9,
        _ => 99,
    }
}

/// One input section: its text and, for path-like kinds, the paths it names.
pub(crate) struct Section<'a> {
    pub kind: &'static str,
    pub content: &'a str,
    pub metadata: Option<Vec<String>>,
}

pub(crate) fn sha256(value: &str) -> String {
    format!("sha256:{:x}", Sha256::digest(value.as_bytes()))
}

/// `truncateUtf8`: at most `max` bytes, cut on a character boundary.
fn truncate_utf8(value: &str, max: usize) -> &str {
    if value.len() <= max {
        return value;
    }
    let mut cut = max;
    while cut > 0 && !value.is_char_boundary(cut) {
        cut -= 1;
    }
    &value[..cut]
}

/// `path.extname(value)` without the dot, lower case; `None` when there is none.
fn extension(value: &str) -> Option<String> {
    let trimmed = value.trim_end_matches('/');
    let base = trimmed.rsplit('/').next().unwrap_or_default();
    match base.rfind('.') {
        Some(at) if at > 0 && at + 1 < base.len() => Some(base[at + 1..].to_lowercase()),
        _ => None,
    }
}

/// JavaScript's default `Array.prototype.sort`: by UTF-16 code units.
fn js_sort(values: &mut [String]) {
    values.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
}

/// `summarizeMetadataValue` for a list of paths, or (no list) for the section's own text.
fn summary(metadata: Option<&Vec<String>>, content: &str) -> Js {
    match metadata {
        Some(paths) => {
            let mut extensions: Vec<String> = paths.iter().filter_map(|p| extension(p)).collect();
            js_sort(&mut extensions);
            extensions.dedup();
            #[allow(clippy::cast_precision_loss)] // A count of paths.
            let count = paths.len() as f64;
            Js::obj()
                .with("count", count)
                .with(
                    "extensions",
                    Js::Arr(extensions.into_iter().map(Js::Str).collect()),
                )
                .with("sizeBuckets", Js::obj())
                .with("knownSizeCount", 0.0)
                .with("selectionKinds", Js::obj())
        }
        None => Js::obj()
            .with("count", if content.is_empty() { 0.0 } else { 1.0 })
            .with(
                "extensions",
                Js::Arr(extension(content).into_iter().map(Js::Str).collect()),
            ),
    }
}

/// `sanitizeSectionContent`: the runtime tool section loses its `OD_TOOL_TOKEN` lines first.
fn sanitize(kind: &str, content: &str) -> String {
    if kind == "runtimeToolPrompt" {
        let kept: Vec<&str> = content
            .split('\n')
            .map(|line| line.strip_suffix('\r').unwrap_or(line))
            .filter(|line| !line.contains("OD_TOOL_TOKEN"))
            .collect();
        return redact_prompt_text(&kept.join("\n"));
    }
    redact_prompt_text(content)
}

#[allow(clippy::cast_precision_loss)] // Byte counts and ordinals far below 2^53.
fn num(n: usize) -> f64 {
    n as f64
}

struct Built {
    kind: &'static str,
    ordinal: usize,
    content_mode: bool,
    raw_bytes: usize,
    redacted: String,
    metadata: Option<Js>,
    truncated: bool,
    reason: Option<&'static str>,
    kept: Option<usize>,
}

/// `buildPromptStackTelemetry({ composedPrompt, sections })`.
pub(crate) fn build(composed: &str, sections: &[Section<'_>]) -> Js {
    let normalized = redact_prompt_text(composed);
    let mut built: Vec<Built> = Vec::new();
    for (ordinal, section) in sections.iter().enumerate() {
        let present =
            !section.content.is_empty() || section.metadata.as_ref().is_some_and(|m| !m.is_empty());
        if !present {
            continue;
        }
        let is_content = CONTENT_KINDS.contains(&section.kind);
        let (redacted, metadata) = if is_content {
            (sanitize(section.kind, section.content), None)
        } else {
            let mut s = summary(section.metadata.as_ref(), section.content);
            // OD-B21 (card A4): every comment this server composes is an element selection.
            if section.kind == "commentAttachments" {
                if let Some(paths) = section.metadata.as_ref().filter(|m| !m.is_empty()) {
                    s.set(
                        "selectionKinds",
                        Js::obj().with("element", num(paths.len())),
                    );
                }
            }
            (s.stringify(), Some(s))
        };
        built.push(Built {
            kind: section.kind,
            ordinal,
            content_mode: is_content,
            raw_bytes: section.content.len(),
            redacted,
            metadata,
            truncated: false,
            reason: None,
            kept: None,
        });
    }
    let mut order: Vec<usize> = (0..built.len())
        .filter(|&i| built[i].content_mode)
        .collect();
    order.sort_by_key(|&i| (priority(built[i].kind), built[i].ordinal));
    let mut remaining = TOTAL_REDACTED_CONTENT_MAX_BYTES as i64;
    for i in order {
        let section = &mut built[i];
        let own = if section.kind == "daemonSystemPrompt" {
            DAEMON_SYSTEM_PROMPT_MAX_BYTES
        } else {
            SECTION_MAX_BYTES
        };
        if remaining <= 0 {
            section.truncated = true;
            section.reason = Some("total_budget_exceeded");
            continue;
        }
        let limit = own.min(usize::try_from(remaining).unwrap_or(own));
        let kept = truncate_utf8(&section.redacted, limit).len();
        if kept > 0 {
            section.kept = Some(kept);
        }
        remaining -= kept as i64;
        if kept < section.redacted.len() {
            section.truncated = true;
            section.reason = Some(if limit < own {
                "total_budget_exceeded"
            } else {
                "section_byte_limit"
            });
        }
    }
    let mut out = Vec::new();
    let mut stack = Vec::new();
    let mut content_bytes = 0;
    for section in &built {
        let fingerprint = sha256(&section.redacted);
        stack.push(
            Js::obj()
                .with("kind", section.kind)
                .with("ordinal", num(section.ordinal))
                .with("fingerprint", fingerprint.as_str()),
        );
        let mut entry = Js::obj()
            .with("kind", section.kind)
            .with("ordinal", num(section.ordinal))
            .with("present", true)
            .with(
                "contentMode",
                if section.content_mode {
                    "redacted-section-content"
                } else {
                    "metadata-only"
                },
            )
            .with("rawBytes", num(section.raw_bytes))
            .with("redactedBytes", num(section.redacted.len()))
            .with("fingerprint", fingerprint.as_str())
            .with("truncated", section.truncated);
        if let Some(metadata) = &section.metadata {
            entry.set("metadata", metadata.clone());
        }
        if let Some(kept) = section.kept {
            content_bytes += kept;
            entry.set(
                "redactedContent",
                Js::Str(section.redacted[..kept].to_owned()),
            );
        }
        if let Some(reason) = section.reason {
            entry.set("truncationReason", Js::Str(reason.to_owned()));
        }
        out.push(entry);
    }
    Js::obj()
        .with("redactionVersion", "prompt-stack-redaction-v1")
        .with("promptFingerprint", sha256(&normalized).as_str())
        .with(
            "stackFingerprint",
            sha256(&Js::Arr(stack).stringify()).as_str(),
        )
        .with("rawBytes", num(composed.len()))
        .with("redactedBytes", num(normalized.len()))
        .with("sectionCount", num(out.len()))
        .with("redactedContentBytes", num(content_bytes))
        .with(
            "redactedContentBudgetBytes",
            num(TOTAL_REDACTED_CONTENT_MAX_BYTES),
        )
        .with("sections", Js::Arr(out))
}
