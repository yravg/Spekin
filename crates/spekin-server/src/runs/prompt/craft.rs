//! OD-B19 (run card 3c): the craft references a run's system prompt carries (craft.ts
//! `resolveCraftRequirements`, `loadCraftSections`; composeDaemonSystemPrompt reads them from
//! `CRAFT_DIR`, `<OD_RESOURCE_ROOT>/craft` or else `<OpenDesign checkout>/craft`). A plain project gets
//! the typography section on a turn whose conversation latched the deck signal.
//!
//! Ported from the OpenDesign daemon (Apache-2.0, copyright the OpenDesign authors; see NOTICE).

use std::path::Path;

use super::js_trim;

/// The loaded craft: `craftBody` and `craftSections`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct Craft {
    pub body: String,
    pub sections: Vec<String>,
}

/// `SLUG_RE`.
fn slug_ok(slug: &str) -> bool {
    let b = slug.as_bytes();
    !b.is_empty()
        && (b[0].is_ascii_lowercase() || b[0].is_ascii_digit())
        && b.iter()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'-')
}

/// `value.trim().toLowerCase()`, kept when it is a slug.
fn slug(value: &str) -> Option<String> {
    let s = js_trim(value).to_lowercase();
    slug_ok(&s).then_some(s)
}

/// `normalizeCraftSlugs`: slugs, first occurrence kept.
fn normalize<'a>(values: impl IntoIterator<Item = &'a str>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for s in values.into_iter().filter_map(slug) {
        if !out.contains(&s) {
            out.push(s);
        }
    }
    out
}

/// What `resolveCraftRequirements` reads.
#[derive(Debug, Clone, Default)]
pub(crate) struct Requirements<'a> {
    pub web_clone: bool,
    pub metadata_kind: Option<&'a str>,
    pub skill_modes: &'a [&'a str],
    pub freeform_deck_signal: bool,
    pub skill_requires: &'a [&'a str],
    pub design_system_applies: &'a [&'a str],
    pub design_system_exemptions: &'a [&'a str],
}

/// `resolveCraftRequirements`.
pub(crate) fn requirements(input: &Requirements<'_>) -> Vec<String> {
    if input.web_clone {
        return Vec::new();
    }
    let modes = normalize(input.skill_modes.iter().copied());
    let kind = input.metadata_kind.filter(|k| !k.is_empty());
    let deck_project = kind == Some("deck") || modes.iter().any(|m| m == "deck");
    let freeform_deck =
        modes.is_empty() && kind.is_none_or(|k| k == "other") && input.freeform_deck_signal;
    let typography = (deck_project || freeform_deck).then_some("typography");
    let requested = normalize(
        input
            .skill_requires
            .iter()
            .chain(input.design_system_applies)
            .copied()
            .chain(typography),
    );
    let excluded = normalize(input.design_system_exemptions.iter().copied());
    requested
        .into_iter()
        .filter(|s| !excluded.contains(s))
        .collect()
}

/// A plain project's craft (no skill, design system or metadata, not a web clone): the typography
/// section when the conversation latched the deck signal.
pub(crate) fn plain_requirements(deck_signal: bool) -> Vec<String> {
    requirements(&Requirements {
        freeform_deck_signal: deck_signal,
        ..Requirements::default()
    })
}

/// `loadCraftSections(craftDir, requested)`: each readable, non-blank `<slug>.md` as a `### slug`
/// section; `None` when nothing loads (the daemon then passes no craft at all).
pub(crate) fn load(craft_dir: &Path, requested: &[String]) -> Option<Craft> {
    let mut parts = Vec::new();
    let mut sections = Vec::new();
    for s in normalize(requested.iter().map(String::as_str)) {
        let Ok(bytes) = std::fs::read(craft_dir.join(format!("{s}.md"))) else {
            continue;
        };
        let text = String::from_utf8_lossy(&bytes);
        let trimmed = js_trim(&text);
        if trimmed.is_empty() {
            continue;
        }
        parts.push(format!("### {s}\n\n{trimmed}"));
        sections.push(s);
    }
    let body = parts.join("\n\n---\n\n");
    (!body.is_empty()).then_some(Craft { body, sections })
}
