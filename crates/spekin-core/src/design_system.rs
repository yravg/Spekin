//! OD-A5, OD-A10: the design system of a real project (S30 and S14). A run writes DESIGN.md in the
//! engine's project folder as a draft; its tokens are Inferred. A person's choice about one token
//! (accept or dismiss) stays in that draft and makes no revision. Only accepting the whole draft
//! makes the next revision of the design artifact (D-S30-1). Pure rules, no IO.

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
/// The most choices kept for one project; the oldest go first.
const MARKS_MAX: usize = 1000;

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
    /// The accepted design system holds this value, or a person accepted it into the draft.
    Accepted,
    /// The draft says another value than the accepted one, and nobody has decided.
    Conflict,
}

/// A person's choice about one token of the draft.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum DraftChoice {
    /// Take the draft's value: accept an Inferred token, or propose the inferred one of a
    /// conflict.
    Accept,
    /// Leave the draft's value out: dismiss an Inferred token, or keep the confirmed one of a
    /// conflict.
    Dismiss,
}

/// One kept choice. It is the person's, so it is stored apart from DESIGN.md, which a model writes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DraftMark {
    pub name: String,
    /// The value the person saw; the choice holds only for it.
    pub value: String,
    /// The source the person saw: a dismissed token read from another reference is asked again.
    pub source: String,
    pub choice: DraftChoice,
    /// The accepted revision then: an Accept is spent once a later revision exists.
    pub base: u32,
}

impl DraftMark {
    fn holds_for(&self, token: &DesignToken, n: u32) -> bool {
        self.name == token.name
            && self.value == token.value
            && match self.choice {
                DraftChoice::Accept => self.base == n,
                DraftChoice::Dismiss => self.source == token.source,
            }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct DesignTokenView {
    /// The draft's row, or the accepted one when the draft has none or the person kept it.
    pub token: DesignToken,
    pub state: TokenState,
    /// The accepted value, when the shown one differs from it.
    pub accepted_value: Option<String>,
    /// The person's choice in the draft; none once the revision holds the shown value.
    pub choice: Option<DraftChoice>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AcceptedDesign {
    pub n: u32,
    pub content: String,
    /// The tokens this revision holds.
    pub tokens: Vec<DesignToken>,
}

/// Body of `POST /api/projects/{id}/design-system`: the DESIGN.md the app sees in the engine.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct DesignRequest {
    pub draft: Option<String>,
}

/// Body of `POST /api/projects/{id}/design-system/accept`, sent by a person's Accept whole draft.
/// An unknown field is refused, so an old request for one token can never accept the whole draft.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export)]
pub struct AcceptDesignRequest {
    /// The accepted revision the person was looking at; 0 when there was none.
    pub base: u32,
    /// The draft text exactly as shown.
    pub draft: String,
}

/// Body of `POST /api/projects/{id}/design-system/draft`: a person's choice about one token. It
/// stays in the draft.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ChooseTokenRequest {
    /// The draft text exactly as shown.
    pub draft: String,
    pub token: String,
    pub choice: DraftChoice,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct DesignView {
    pub accepted: Option<AcceptedDesign>,
    pub tokens: Vec<DesignTokenView>,
    /// The draft as Accept whole draft would record it now; none without a draft.
    pub proposed: Option<String>,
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
    #[error("that choice is already made for {name}")]
    AlreadyChosen { name: String },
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
            DesignError::AlreadyChosen { .. } => "already_chosen",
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

/// The choice that holds for one draft token while revision `n` is the accepted one.
fn chosen(marks: &[DraftMark], token: &DesignToken, n: u32) -> Option<DraftChoice> {
    marks
        .iter()
        .rev()
        .find(|m| m.holds_for(token, n))
        .map(|m| m.choice)
}

/// What the accepted revision holds.
fn confirmed_tokens(current: Option<&Revision>) -> Vec<DesignToken> {
    current
        .map(|r| parse_tokens(&r.content))
        .unwrap_or_default()
}

/// One draft token as the screen shows it; none when a person dismissed an Inferred one.
fn token_view(
    token: DesignToken,
    confirmed: Option<&DesignToken>,
    choice: Option<DraftChoice>,
) -> Option<DesignTokenView> {
    let plain = |token, state, choice| DesignTokenView {
        token,
        state,
        accepted_value: None,
        choice,
    };
    Some(match (confirmed, choice) {
        (Some(held), _) if held.value == token.value => plain(token, TokenState::Accepted, None),
        (None, Some(DraftChoice::Dismiss)) => return None,
        (None, Some(DraftChoice::Accept)) => plain(token, TokenState::Accepted, choice),
        (None, None) => plain(token, TokenState::Inferred, None),
        (Some(held), Some(DraftChoice::Dismiss)) => {
            plain(held.clone(), TokenState::Accepted, choice)
        }
        (Some(held), choice) => DesignTokenView {
            accepted_value: Some(held.value.clone()),
            state: if choice.is_some() {
                TokenState::Accepted
            } else {
                TokenState::Conflict
            },
            token,
            choice,
        },
    })
}

/// The tokens with their states: what the draft says, what the person chose in it and what is
/// accepted.
pub fn design_view(
    current: Option<&Revision>,
    draft: Option<&str>,
    marks: &[DraftMark],
) -> DesignView {
    let n = current.map_or(0, |r| r.n);
    let confirmed = confirmed_tokens(current);
    let drafted = draft.map(parse_tokens).unwrap_or_default();
    let names: Vec<String> = drafted.iter().map(|t| t.name.clone()).collect();
    let mut tokens: Vec<DesignTokenView> = drafted
        .into_iter()
        .filter_map(|token| {
            let held = confirmed.iter().find(|c| c.name == token.name);
            let choice = chosen(marks, &token, n);
            token_view(token, held, choice)
        })
        .collect();
    for token in &confirmed {
        if !names.contains(&token.name) {
            tokens.push(DesignTokenView {
                token: token.clone(),
                state: TokenState::Accepted,
                accepted_value: None,
                choice: None,
            });
        }
    }
    DesignView {
        proposed: draft.map(|d| proposed_text(current, d, marks)),
        accepted: current.map(|r| AcceptedDesign {
            n: r.n,
            content: r.content.clone(),
            tokens: confirmed,
        }),
        tokens,
    }
}

fn row(t: &DesignToken) -> String {
    format!("| {} | {} | {} | {} |", t.name, t.value, t.usage, t.source)
}

/// The draft as a whole accept records it. Every Inferred token goes in except a dismissed one. A
/// confirmed value stays unless the person proposed the draft's: an Inferred token never replaces
/// a confirmed one by itself. Rows nothing was decided against keep their text exactly.
fn proposed_text(current: Option<&Revision>, draft: &str, marks: &[DraftMark]) -> String {
    let n = current.map_or(0, |r| r.n);
    let confirmed = confirmed_tokens(current);
    // The line each changed row becomes: a confirmed row, or nothing.
    let mut changes: Vec<(usize, Option<String>)> = Vec::new();
    let rows = token_rows(draft);
    let mut seen: Vec<&str> = Vec::new();
    let mut replaced: Vec<&str> = Vec::new();
    for (i, token) in &rows {
        // The first row of a name is the token; what is decided for it goes for its other rows.
        if seen.contains(&token.name.as_str()) {
            if replaced.contains(&token.name.as_str()) {
                changes.push((*i, None));
            }
            continue;
        }
        seen.push(&token.name);
        let choice = chosen(marks, token, n);
        let line = match confirmed.iter().find(|c| c.name == token.name) {
            Some(held) if held.value == token.value => continue,
            Some(_) if choice == Some(DraftChoice::Accept) => continue,
            Some(held) => Some(row(held)),
            None if choice == Some(DraftChoice::Dismiss) => None,
            None => continue,
        };
        replaced.push(&token.name);
        changes.push((*i, line));
    }
    if changes.is_empty() {
        return draft.to_owned();
    }
    draft
        .split_inclusive('\n')
        .enumerate()
        .filter_map(|(i, line)| match changes.iter().find(|(at, _)| *at == i) {
            None => Some(line.to_owned()),
            Some((_, None)) => None,
            Some((_, Some(new))) => {
                let end = &line[line.trim_end_matches(['\r', '\n']).len()..];
                Some(format!("{new}{end}"))
            }
        })
        .collect()
}

fn check_draft(draft: &str) -> Result<(), DesignError> {
    if draft.trim().is_empty() {
        return Err(DesignError::Empty);
    }
    if draft.len() > ARTIFACT_MAX_BYTES {
        return Err(DesignError::TooLong {
            max: ARTIFACT_MAX_BYTES,
        });
    }
    Ok(())
}

/// A person accepts or dismisses one token of the draft: the choices to keep. No revision.
pub fn choose_token(
    current: Option<&Revision>,
    marks: &[DraftMark],
    request: &ChooseTokenRequest,
) -> Result<Vec<DraftMark>, DesignError> {
    check_draft(&request.draft)?;
    let name = &request.token;
    let token = parse_tokens(&request.draft)
        .into_iter()
        .find(|t| t.name == *name)
        .ok_or_else(|| DesignError::UnknownToken { name: name.clone() })?;
    let n = current.map_or(0, |r| r.n);
    if confirmed_tokens(current)
        .iter()
        .any(|t| t.name == token.name && t.value == token.value)
    {
        return Err(DesignError::Unchanged { n });
    }
    if chosen(marks, &token, n) == Some(request.choice) {
        return Err(DesignError::AlreadyChosen { name: name.clone() });
    }
    let mut kept: Vec<DraftMark> = marks
        .iter()
        .filter(|m| !(m.name == token.name && m.value == token.value))
        .cloned()
        .collect();
    kept.push(DraftMark {
        name: token.name,
        value: token.value,
        source: token.source,
        choice: request.choice,
        base: n,
    });
    let over = kept.len().saturating_sub(MARKS_MAX);
    kept.drain(..over);
    Ok(kept)
}

/// A person accepts the whole draft as it is then, with the choices made in it: the next revision,
/// r1 for the first.
pub fn accept_design(
    current: Option<&Revision>,
    marks: &[DraftMark],
    request: &AcceptDesignRequest,
) -> Result<Revision, DesignError> {
    let n = current.map_or(0, |r| r.n);
    if request.base != n {
        return Err(DesignError::Stale {
            base: request.base,
            current: n,
        });
    }
    check_draft(&request.draft)?;
    let content = proposed_text(current, &request.draft, marks);
    // A kept confirmed row can be longer than the one it replaces.
    check_draft(&content)?;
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
    const PRIMARY_ROW: &str = "| color.primary | #1f5fbf | Actions | a.png |";
    const SPACE_ROW: &str = "| space.md | 12px | Gaps | b.png |\n";

    fn names(tokens: &[DesignToken]) -> Vec<&str> {
        tokens.iter().map(|t| t.name.as_str()).collect()
    }

    fn accept(
        current: Option<&Revision>,
        marks: &[DraftMark],
        base: u32,
        draft: &str,
    ) -> Result<Revision, DesignError> {
        accept_design(
            current,
            marks,
            &AcceptDesignRequest {
                base,
                draft: draft.into(),
            },
        )
    }

    fn choose(
        current: Option<&Revision>,
        marks: &[DraftMark],
        draft: &str,
        token: &str,
        choice: DraftChoice,
    ) -> Result<Vec<DraftMark>, DesignError> {
        choose_token(
            current,
            marks,
            &ChooseTokenRequest {
                draft: draft.into(),
                token: token.into(),
                choice,
            },
        )
    }

    type Row<'a> = (&'a str, &'a str, TokenState, Option<DraftChoice>);

    fn rows(view: &DesignView) -> Vec<Row<'_>> {
        view.tokens
            .iter()
            .map(|t| {
                (
                    t.token.name.as_str(),
                    t.token.value.as_str(),
                    t.state,
                    t.choice,
                )
            })
            .collect()
    }

    use DraftChoice::{Accept, Dismiss};
    use TokenState::{Accepted, Conflict, Inferred};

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
    fn a_draft_is_inferred_until_a_person_decides() {
        let view = design_view(None, Some(DRAFT), &[]);
        assert!(view.accepted.is_none());
        assert!(
            view.tokens
                .iter()
                .all(|t| t.state == Inferred && t.choice.is_none())
        );
        assert_eq!(view.tokens.len(), 3);
        assert_eq!(view.proposed.as_deref(), Some(DRAFT));
        let none = design_view(None, None, &[]);
        assert_eq!((none.tokens.len(), none.proposed), (0, None));
    }

    #[test]
    fn accepting_one_token_marks_it_in_the_draft_and_makes_no_revision() {
        let marks = choose(None, &[], DRAFT, "space.md", Accept).unwrap();
        let view = design_view(None, Some(DRAFT), &marks);
        // Nothing is accepted: there is no revision, only the draft's own choice.
        assert!(view.accepted.is_none());
        assert_eq!(
            rows(&view),
            [
                ("color.primary", "#1f5fbf", Inferred, None),
                ("font.body", "Inter, sans-serif", Inferred, None),
                ("space.md", "12px", Accepted, Some(Accept)),
            ]
        );
    }

    #[test]
    fn dismissing_an_inferred_token_leaves_it_out_of_the_draft() {
        let marks = choose(None, &[], DRAFT, "space.md", Dismiss).unwrap();
        let view = design_view(None, Some(DRAFT), &marks);
        assert!(view.accepted.is_none());
        assert_eq!(
            view.tokens
                .iter()
                .map(|t| t.token.name.as_str())
                .collect::<Vec<_>>(),
            ["color.primary", "font.body"]
        );
        assert_eq!(view.proposed, Some(DRAFT.replace(SPACE_ROW, "")));
    }

    #[test]
    fn a_dismissed_token_comes_back_when_another_reference_infers_it_again() {
        let marks = choose(None, &[], DRAFT, "space.md", Dismiss).unwrap();
        let again = DRAFT.replace("b.png", "c.png");
        let view = design_view(None, Some(&again), &marks);
        assert_eq!(rows(&view)[2], ("space.md", "12px", Inferred, None));
        // The same row stays dismissed however often it is read.
        assert_eq!(design_view(None, Some(DRAFT), &marks).tokens.len(), 2);
    }

    #[test]
    fn a_choice_holds_only_for_the_value_the_person_saw() {
        let marks = choose(None, &[], DRAFT, "space.md", Accept).unwrap();
        let edited = DRAFT.replace("12px", "16px");
        let view = design_view(None, Some(&edited), &marks);
        assert_eq!(rows(&view)[2], ("space.md", "16px", Inferred, None));
        // A second choice for the same value replaces the first.
        let marks = choose(None, &marks, DRAFT, "space.md", Dismiss).unwrap();
        assert_eq!(marks.len(), 1);
        assert_eq!(design_view(None, Some(DRAFT), &marks).tokens.len(), 2);
    }

    #[test]
    fn accepting_the_whole_draft_takes_inferred_and_chosen_tokens_and_keeps_the_text_exactly() {
        let marks = choose(None, &[], DRAFT, "space.md", Accept).unwrap();
        let r1 = accept(None, &marks, 0, DRAFT).unwrap();
        assert_eq!((r1.n, r1.content.as_str()), (1, DRAFT));
        let view = design_view(Some(&r1), Some(DRAFT), &marks);
        assert!(
            view.tokens
                .iter()
                .all(|t| t.state == Accepted && t.choice.is_none())
        );
        assert_eq!(view.accepted.as_ref().map(|a| a.n), Some(1));
        assert_eq!(
            names(&view.accepted.unwrap().tokens),
            ["color.primary", "font.body", "space.md"]
        );
    }

    #[test]
    fn the_whole_draft_leaves_out_what_was_dismissed_even_a_second_row_of_it() {
        let twice = format!("{DRAFT}\n## Tokens\n\n| space.md | 99px | Again | z.png |\n");
        let marks = choose(None, &[], &twice, "space.md", Dismiss).unwrap();
        let r1 = accept(None, &marks, 0, &twice).unwrap();
        assert_eq!(
            names(&parse_tokens(&r1.content)),
            ["color.primary", "font.body"]
        );
        assert!(!r1.content.contains("99px"));
        assert!(r1.content.contains("## Layout"));
    }

    #[test]
    fn a_conflict_left_open_keeps_the_confirmed_value_when_the_draft_is_accepted() {
        let r1 = accept(None, &[], 0, DRAFT).unwrap();
        let changed = DRAFT.replace("#1f5fbf", "#0a7d55").replace("12px", "16px");
        let view = design_view(Some(&r1), Some(&changed), &[]);
        assert_eq!(rows(&view)[0], ("color.primary", "#0a7d55", Conflict, None));
        assert_eq!(view.tokens[0].accepted_value.as_deref(), Some("#1f5fbf"));
        // Both changes are conflicts nobody decided: the accepted text is all that is proposed.
        assert_eq!(view.proposed.as_deref(), Some(DRAFT));
        assert_eq!(
            accept(Some(&r1), &[], 1, &changed),
            Err(DesignError::Unchanged { n: 1 })
        );

        // A new token beside the open conflicts goes in; the confirmed values stay.
        let more = changed.replace(
            PRIMARY_ROW.replace("#1f5fbf", "#0a7d55").as_str(),
            "| color.primary | #0a7d55 | Actions | a.png |\n| radius.md | 8px | Cards | a.png |",
        );
        let r2 = accept(Some(&r1), &[], 1, &more).unwrap();
        assert_eq!(r2.n, 2);
        let held: Vec<(String, String)> = parse_tokens(&r2.content)
            .into_iter()
            .map(|t| (t.name, t.value))
            .collect();
        assert_eq!(
            held,
            [
                ("color.primary".into(), "#1f5fbf".into()),
                ("radius.md".into(), "8px".into()),
                ("font.body".into(), "Inter, sans-serif".into()),
                ("space.md".into(), "12px".into()),
            ]
        );
        // The conflicts stay open: the draft still says the other value.
        let view = design_view(Some(&r2), Some(&more), &[]);
        assert_eq!(
            view.tokens.iter().filter(|t| t.state == Conflict).count(),
            2
        );
    }

    #[test]
    fn proposing_a_conflict_replaces_the_confirmed_value_only_in_the_next_accept() {
        let r1 = accept(None, &[], 0, DRAFT).unwrap();
        let changed = DRAFT.replace("#1f5fbf", "#0a7d55");
        let marks = choose(Some(&r1), &[], &changed, "color.primary", Accept).unwrap();
        let view = design_view(Some(&r1), Some(&changed), &marks);
        assert_eq!(
            rows(&view)[0],
            ("color.primary", "#0a7d55", Accepted, Some(Accept))
        );
        assert_eq!(view.tokens[0].accepted_value.as_deref(), Some("#1f5fbf"));
        assert!(view.accepted.unwrap().content.contains("#1f5fbf"));
        let r2 = accept(Some(&r1), &marks, 1, &changed).unwrap();
        assert_eq!((r2.n, r2.content.as_str()), (2, changed.as_str()));
        // Going back to the old value is a new conflict to decide.
        let later = choose(Some(&r2), &marks, DRAFT, "color.primary", Accept).unwrap();
        let r3 = accept(Some(&r2), &later, 2, DRAFT).unwrap();
        // The Accept made at r1 is spent: it never decides a later conflict for the person.
        let view = design_view(Some(&r3), Some(&changed), &later);
        assert_eq!(rows(&view)[0], ("color.primary", "#0a7d55", Conflict, None));
        assert_eq!(view.proposed.as_deref(), Some(DRAFT));
    }

    #[test]
    fn keeping_a_confirmed_value_shows_it_and_records_nothing() {
        let r1 = accept(None, &[], 0, DRAFT).unwrap();
        let changed = DRAFT.replace("#1f5fbf", "#0a7d55");
        let marks = choose(Some(&r1), &[], &changed, "color.primary", Dismiss).unwrap();
        let view = design_view(Some(&r1), Some(&changed), &marks);
        assert_eq!(
            rows(&view)[0],
            ("color.primary", "#1f5fbf", Accepted, Some(Dismiss))
        );
        assert_eq!(view.proposed.as_deref(), Some(DRAFT));
    }

    #[test]
    fn a_kept_row_keeps_the_line_endings_of_the_draft() {
        let r1 = accept(None, &[], 0, DRAFT).unwrap();
        let changed = DRAFT.replace("#1f5fbf", "#0a7d55").replace('\n', "\r\n");
        let view = design_view(Some(&r1), Some(&changed), &[]);
        assert_eq!(view.proposed, Some(DRAFT.replace('\n', "\r\n")));
    }

    #[test]
    fn accepted_tokens_the_draft_dropped_stay_listed() {
        let r1 = accept(None, &[], 0, DRAFT).unwrap();
        let view = design_view(Some(&r1), Some("# Design system\n"), &[]);
        assert_eq!(view.tokens.len(), 3);
        assert!(view.tokens.iter().all(|t| t.state == Accepted));
        assert_eq!(design_view(Some(&r1), None, &[]).tokens.len(), 3);
    }

    #[test]
    fn a_choice_is_refused_when_it_changes_nothing() {
        let r1 = accept(None, &[], 0, DRAFT).unwrap();
        assert_eq!(
            choose(Some(&r1), &[], DRAFT, "space.md", Accept),
            Err(DesignError::Unchanged { n: 1 })
        );
        let once = choose(None, &[], DRAFT, "space.md", Dismiss).unwrap();
        assert_eq!(
            choose(None, &once, DRAFT, "space.md", Dismiss),
            Err(DesignError::AlreadyChosen {
                name: "space.md".into()
            })
        );
        assert_eq!(
            choose(None, &[], DRAFT, "color.none", Accept),
            Err(DesignError::UnknownToken {
                name: "color.none".into()
            })
        );
        assert_eq!(
            choose(None, &[], " \n", "space.md", Accept),
            Err(DesignError::Empty)
        );
        assert_eq!(
            DesignError::AlreadyChosen { name: "a".into() }.code(),
            "already_chosen"
        );
    }

    #[test]
    fn stale_empty_huge_and_unchanged_are_refused() {
        let r1 = accept(None, &[], 0, DRAFT).unwrap();
        assert_eq!(
            accept(Some(&r1), &[], 0, DRAFT),
            Err(DesignError::Stale {
                base: 0,
                current: 1
            })
        );
        assert_eq!(accept(None, &[], 0, " \n"), Err(DesignError::Empty));
        assert_eq!(
            accept(None, &[], 0, &"x".repeat(ARTIFACT_MAX_BYTES + 1)),
            Err(DesignError::TooLong {
                max: ARTIFACT_MAX_BYTES
            })
        );
        assert_eq!(
            accept(Some(&r1), &[], 1, DRAFT),
            Err(DesignError::Unchanged { n: 1 })
        );
        assert_eq!(DesignError::Empty.code(), "empty_artifact");
    }
}
