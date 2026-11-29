//! OD-A5: the design system of a real project (S30 and S14). A run writes DESIGN.md in the engine's
//! project folder as a draft; its tokens are Inferred. Only a person accepts: the whole draft, or
//! one token, and either makes the next revision of the design artifact. Pure rules, no IO.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::{ARTIFACT_MAX_BYTES, Revision};

/// The revision key of the accepted design system.
pub const DESIGN_ARTIFACT: &str = "design";
/// The draft file in the engine's project folder.
pub const DESIGN_FILE: &str = "DESIGN.md";
/// The most tokens read from one document.
const TOKENS_MAX: usize = 200;
const NAME_MAX: usize = 64;
const VALUE_MAX: usize = 120;
const TEXT_MAX: usize = 200;

/// One row of the token table.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct DesignToken {
    pub name: String,
    pub value: String,
    pub usage: String,
    /// Where it was learned from, as the document says it.
    pub source: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum TokenState {
    /// In the draft only: a model's reading, not confirmed.
    Inferred,
    /// The accepted design system holds this value.
    Accepted,
    /// The draft says another value than the accepted one.
    Conflict,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct DesignTokenView {
    /// The draft's row, or the accepted one when the draft has none.
    pub token: DesignToken,
    pub state: TokenState,
    /// The accepted value, when the draft differs from it.
    pub accepted_value: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AcceptedDesign {
    pub n: u32,
    pub content: String,
}

/// Body of `POST /api/projects/{id}/design-system`: the DESIGN.md the app sees in the engine.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct DesignRequest {
    pub draft: Option<String>,
}

/// Body of `POST /api/projects/{id}/design-system/accept`, sent by a person's Accept.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AcceptDesignRequest {
    /// The accepted revision the person was looking at; 0 when there was none.
    pub base: u32,
    /// The draft text exactly as shown.
    pub draft: String,
    /// One token to accept; the whole draft when absent.
    pub token: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct DesignView {
    pub accepted: Option<AcceptedDesign>,
    pub tokens: Vec<DesignTokenView>,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum DesignError {
    #[error("there is no text to accept")]
    Empty,
    #[error("DESIGN.md can hold at most {max} bytes")]
    TooLong { max: usize },
    #[error("the draft was reviewed against r{base} but the design system is at r{current}")]
    Stale { base: u32, current: u32 },
    #[error("this is already accepted as r{n}")]
    Unchanged { n: u32 },
    #[error("the draft has no token {name}")]
    UnknownToken { name: String },
}

impl DesignError {
    /// The stable machine code the API answers with.
    pub const fn code(&self) -> &'static str {
        match self {
            DesignError::Empty => "empty_artifact",
            DesignError::TooLong { .. } => "artifact_too_long",
            DesignError::Stale { .. } => "stale_revision",
            DesignError::Unchanged { .. } => "already_accepted",
            DesignError::UnknownToken { .. } => "unknown_token",
        }
    }
}

// The token table is read as OpenDesign reads one (parseDesignSystemTokens in
// apps/daemon/src/plugins/atoms/token-map.ts, Apache-2.0; see NOTICE): a table row whose first
// cell is a lower-case name and whose second cell looks like a value.

fn cells(line: &str) -> Option<Vec<String>> {
    let line = line.trim();
    let inner = line.strip_prefix('|')?;
    let inner = inner.strip_suffix('|').unwrap_or(inner);
    Some(
        inner
            .split('|')
            .map(|c| c.trim().trim_matches('`').trim().to_owned())
            .collect(),
    )
}

fn is_name(s: &str) -> bool {
    s.len() <= NAME_MAX
        && s.starts_with(|c: char| c.is_ascii_lowercase())
        && s.chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '.' | '-' | '_'))
}

fn is_value(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= VALUE_MAX
        && s.chars().any(|c| c.is_ascii_alphanumeric() || c == '#')
        && s.chars().all(|c| {
            c.is_ascii_alphanumeric()
                || matches!(
                    c,
                    '#' | ' ' | '.' | ',' | '(' | ')' | '%' | '/' | '\'' | '"' | '_' | '-'
                )
        })
}

fn short(s: Option<&String>) -> String {
    s.map(|s| s.chars().take(TEXT_MAX).collect())
        .unwrap_or_default()
}

fn token_of(line: &str) -> Option<DesignToken> {
    let cells = cells(line)?;
    let (name, value) = (cells.first()?, cells.get(1)?);
    (is_name(name) && is_value(value)).then(|| DesignToken {
        name: name.clone(),
        value: value.clone(),
        usage: short(cells.get(2)),
        source: short(cells.get(3)),
    })
}

fn heading(line: &str) -> Option<(usize, String)> {
    let level = line.chars().take_while(|&c| c == '#').count();
    let rest = line.get(level..)?;
    ((1..=6).contains(&level) && rest.starts_with(' '))
        .then(|| (level, rest.trim().to_ascii_lowercase()))
}

/// The line numbers that can hold tokens, with each line's token: the "Tokens" section when the
/// document has one, else every table. Code blocks are skipped.
fn token_rows(markdown: &str) -> Vec<(usize, DesignToken)> {
    let mut all = Vec::new();
    let mut in_section = Vec::new();
    let mut section: Option<usize> = None;
    let mut found_section = false;
    let mut fenced = false;
    for (i, line) in markdown.lines().enumerate() {
        let bare = line.trim_start();
        if bare.starts_with("```") || bare.starts_with("~~~") {
            fenced = !fenced;
            continue;
        }
        if fenced {
            continue;
        }
        if let Some((level, title)) = heading(line) {
            if title == "tokens" {
                section = Some(level);
                found_section = true;
            } else if section.is_some_and(|open| level <= open) {
                section = None;
            }
            continue;
        }
        if let Some(token) = token_of(line) {
            if section.is_some() {
                in_section.push((i, token.clone()));
            }
            all.push((i, token));
        }
    }
    if found_section { in_section } else { all }
}

/// The tokens of a DESIGN.md, in order; the first row of a name wins.
pub fn parse_tokens(markdown: &str) -> Vec<DesignToken> {
    let mut out: Vec<DesignToken> = Vec::new();
    for (_, token) in token_rows(markdown) {
        if out.len() < TOKENS_MAX && !out.iter().any(|t| t.name == token.name) {
            out.push(token);
        }
    }
    out
}

/// The tokens with their states: what the draft says against what is accepted.
pub fn design_view(accepted: Option<&Revision>, draft: Option<&str>) -> DesignView {
    let confirmed = accepted
        .map(|r| parse_tokens(&r.content))
        .unwrap_or_default();
    let proposed = draft.map(parse_tokens).unwrap_or_default();
    let mut tokens: Vec<DesignTokenView> = proposed
        .into_iter()
        .map(|token| {
            let had = confirmed.iter().find(|c| c.name == token.name);
            let state = match had {
                None => TokenState::Inferred,
                Some(c) if c.value == token.value => TokenState::Accepted,
                Some(_) => TokenState::Conflict,
            };
            DesignTokenView {
                accepted_value: (state == TokenState::Conflict)
                    .then(|| had.map(|c| c.value.clone()))
                    .flatten(),
                token,
                state,
            }
        })
        .collect();
    for token in confirmed {
        if !tokens.iter().any(|t| t.token.name == token.name) {
            tokens.push(DesignTokenView {
                token,
                state: TokenState::Accepted,
                accepted_value: None,
            });
        }
    }
    DesignView {
        accepted: accepted.map(|r| AcceptedDesign {
            n: r.n,
            content: r.content.clone(),
        }),
        tokens,
    }
}

fn row(t: &DesignToken) -> String {
    format!("| {} | {} | {} | {} |", t.name, t.value, t.usage, t.source)
}

const TABLE_HEAD: &str = "| Token | Value | Use | Source |\n|---|---|---|---|";

/// The accepted document with one token's row replaced or added; nothing else changes.
fn with_token(accepted: Option<&str>, token: &DesignToken) -> String {
    let Some(content) = accepted else {
        return format!(
            "# Design system\n\nTokens accepted one by one.\n\n## Tokens\n\n{TABLE_HEAD}\n{}\n",
            row(token)
        );
    };
    let rows = token_rows(content);
    let mut lines: Vec<String> = content.lines().map(str::to_owned).collect();
    match rows.iter().find(|(_, t)| t.name == token.name) {
        Some(&(i, _)) => lines[i] = row(token),
        None => match rows.last() {
            Some(&(i, _)) => lines.insert(i + 1, row(token)),
            None => {
                // A second "Tokens" heading would be read together with the first.
                lines.push(String::new());
                lines.push("## Tokens".to_owned());
                lines.push(String::new());
                lines.extend(TABLE_HEAD.lines().map(str::to_owned));
                lines.push(row(token));
            }
        },
    }
    let mut out = lines.join("\n");
    out.push('\n');
    out
}

/// A person accepts the draft, or one of its tokens: the next revision, r1 for the first.
pub fn accept_design(
    current: Option<&Revision>,
    request: &AcceptDesignRequest,
) -> Result<Revision, DesignError> {
    let n = current.map_or(0, |r| r.n);
    if request.base != n {
        return Err(DesignError::Stale {
            base: request.base,
            current: n,
        });
    }
    if request.draft.trim().is_empty() {
        return Err(DesignError::Empty);
    }
    let too_long = DesignError::TooLong {
        max: ARTIFACT_MAX_BYTES,
    };
    if request.draft.len() > ARTIFACT_MAX_BYTES {
        return Err(too_long);
    }
    let content = match &request.token {
        None => request.draft.clone(),
        Some(name) => {
            let token = parse_tokens(&request.draft)
                .into_iter()
                .find(|t| t.name == *name)
                .ok_or_else(|| DesignError::UnknownToken { name: name.clone() })?;
            let held = current
                .map(|r| parse_tokens(&r.content))
                .unwrap_or_default();
            if held
                .iter()
                .any(|t| t.name == token.name && t.value == token.value)
            {
                return Err(DesignError::Unchanged { n });
            }
            with_token(current.map(|r| r.content.as_str()), &token)
        }
    };
    if content.len() > ARTIFACT_MAX_BYTES {
        return Err(too_long);
    }
    match current {
        Some(r) if r.content == content => Err(DesignError::Unchanged { n }),
        Some(r) => Ok(r.next(content)),
        None => Ok(Revision::first(content)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const DRAFT: &str = "---
name: \"Yard\"
---
# Design system

## Tokens

| Token | Value | Use | Source |
|---|---|---|---|
| color.primary | #1f5fbf | Actions | a.png |
| `font.body` | Inter, sans-serif | Body text | a.png |
| space.md | 12px | Gaps | b.png |

## Layout

| Id | Source |
|----|--------|
| r-001 | d-001 |
";

    fn names(tokens: &[DesignToken]) -> Vec<&str> {
        tokens.iter().map(|t| t.name.as_str()).collect()
    }

    fn accept(
        current: Option<&Revision>,
        base: u32,
        draft: &str,
        token: Option<&str>,
    ) -> Result<Revision, DesignError> {
        accept_design(
            current,
            &AcceptDesignRequest {
                base,
                draft: draft.into(),
                token: token.map(Into::into),
            },
        )
    }

    fn states(view: &DesignView) -> Vec<(&str, TokenState, Option<&str>)> {
        view.tokens
            .iter()
            .map(|t| (t.token.name.as_str(), t.state, t.accepted_value.as_deref()))
            .collect()
    }

    #[test]
    fn tokens_are_read_from_the_tokens_section_only() {
        let tokens = parse_tokens(DRAFT);
        assert_eq!(names(&tokens), ["color.primary", "font.body", "space.md"]);
        assert_eq!(tokens[1].value, "Inter, sans-serif");
        assert_eq!(
            (tokens[0].usage.as_str(), tokens[0].source.as_str()),
            ("Actions", "a.png")
        );
    }

    #[test]
    fn without_a_tokens_heading_every_table_counts_but_not_headers_or_code() {
        let text = "| Name | Value |\n|--|--|\n| radius.md | 8px |\n\n```\n| space.x | 4px |\n```\n| radius.md | 9px |\n";
        let tokens = parse_tokens(text);
        assert_eq!(names(&tokens), ["radius.md"]);
        assert_eq!(tokens[0].value, "8px");
    }

    #[test]
    fn a_value_that_could_load_or_run_something_is_not_a_token() {
        let text = "| color.a | url(http://x.test/a.png) |\n| color.b | <script> |\n| color.c | red; background: x |\n| Color.d | #fff |\n| color e | #fff |\n";
        assert_eq!(names(&parse_tokens(text)), Vec::<&str>::new());
    }

    #[test]
    fn a_draft_is_inferred_until_a_person_accepts() {
        let view = design_view(None, Some(DRAFT));
        assert!(view.accepted.is_none());
        assert!(view.tokens.iter().all(|t| t.state == TokenState::Inferred));
        assert_eq!(view.tokens.len(), 3);
        assert_eq!(design_view(None, None).tokens, []);
    }

    #[test]
    fn accepting_the_whole_draft_keeps_its_text_exactly() {
        let r1 = accept(None, 0, DRAFT, None).unwrap();
        assert_eq!((r1.n, r1.content.as_str()), (1, DRAFT));
        let view = design_view(Some(&r1), Some(DRAFT));
        assert!(view.tokens.iter().all(|t| t.state == TokenState::Accepted));
        assert_eq!(view.accepted.unwrap().n, 1);
    }

    #[test]
    fn accepting_one_token_adds_only_that_token() {
        let r1 = accept(None, 0, DRAFT, Some("space.md")).unwrap();
        assert_eq!(names(&parse_tokens(&r1.content)), ["space.md"]);
        assert!(!r1.content.contains("color.primary"));
        let r2 = accept(Some(&r1), 1, DRAFT, Some("color.primary")).unwrap();
        assert_eq!(r2.n, 2);
        assert_eq!(
            names(&parse_tokens(&r2.content)),
            ["space.md", "color.primary"]
        );
        assert_eq!(
            states(&design_view(Some(&r2), Some(DRAFT))),
            [
                ("color.primary", TokenState::Accepted, None),
                ("font.body", TokenState::Inferred, None),
                ("space.md", TokenState::Accepted, None),
            ]
        );
    }

    #[test]
    fn a_changed_value_is_a_conflict_and_accepting_it_replaces_the_row_only() {
        let r1 = accept(None, 0, DRAFT, None).unwrap();
        let changed = DRAFT.replace("#1f5fbf", "#0a7d55");
        let view = design_view(Some(&r1), Some(&changed));
        assert_eq!(
            states(&view)[0],
            ("color.primary", TokenState::Conflict, Some("#1f5fbf"))
        );
        // The accepted value stays until a person takes the new one.
        assert!(view.accepted.unwrap().content.contains("#1f5fbf"));
        let r2 = accept(Some(&r1), 1, &changed, Some("color.primary")).unwrap();
        assert_eq!(
            r2.content,
            DRAFT.replace(
                "| color.primary | #1f5fbf | Actions | a.png |",
                "| color.primary | #0a7d55 | Actions | a.png |"
            )
        );
    }

    #[test]
    fn accepted_tokens_the_draft_dropped_stay_listed() {
        let r1 = accept(None, 0, DRAFT, None).unwrap();
        let view = design_view(Some(&r1), Some("# Design system\n"));
        assert_eq!(view.tokens.len(), 3);
        assert!(view.tokens.iter().all(|t| t.state == TokenState::Accepted));
        assert_eq!(design_view(Some(&r1), None).tokens.len(), 3);
    }

    #[test]
    fn a_token_is_added_to_an_accepted_text_without_a_table() {
        let r1 = accept(None, 0, "# Design system\n\nProse only.\n", None).unwrap();
        let r2 = accept(Some(&r1), 1, DRAFT, Some("space.md")).unwrap();
        assert!(r2.content.starts_with("# Design system\n\nProse only.\n"));
        assert_eq!(names(&parse_tokens(&r2.content)), ["space.md"]);
    }

    #[test]
    fn stale_empty_huge_unknown_and_unchanged_are_refused() {
        let r1 = accept(None, 0, DRAFT, None).unwrap();
        assert_eq!(
            accept(Some(&r1), 0, DRAFT, None),
            Err(DesignError::Stale {
                base: 0,
                current: 1
            })
        );
        assert_eq!(accept(None, 0, " \n", None), Err(DesignError::Empty));
        assert_eq!(
            accept(None, 0, &"x".repeat(ARTIFACT_MAX_BYTES + 1), None),
            Err(DesignError::TooLong {
                max: ARTIFACT_MAX_BYTES
            })
        );
        assert_eq!(
            accept(None, 0, DRAFT, Some("color.none")),
            Err(DesignError::UnknownToken {
                name: "color.none".into()
            })
        );
        assert_eq!(
            accept(Some(&r1), 1, DRAFT, None),
            Err(DesignError::Unchanged { n: 1 })
        );
        assert_eq!(
            accept(Some(&r1), 1, DRAFT, Some("space.md")),
            Err(DesignError::Unchanged { n: 1 })
        );
        assert_eq!(DesignError::Empty.code(), "empty_artifact");
    }
}
