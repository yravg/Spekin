//! Deterministic ticket breakdown proposal from an accepted specification.
//!
//! Pure engine rules, no IO and no model calls: given an accepted specification's
//! Markdown and the project name, [`propose_breakdown`] extracts each requirement
//! heading using the same heading and ID rules as [`crate::contracts_from_spec`],
//! builds one [`Ticket`] per requirement with acceptance criteria from its body,
//! assigns a lane from a documented keyword rule, orders priorities by requirement
//! order, and records dependencies when a requirement references another requirement
//! ID. Accepting a breakdown derives one [`Contract`] per ticket whose checks are
//! that ticket's acceptance criteria via [`contracts_from_tickets`].

use std::collections::{BTreeMap, HashSet};

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::{Check, CheckKind, Contract, OwnerLane, StageId};

/// Maximum number of tickets generated from one specification.
///
/// Every requirement of the accepted specification becomes a ticket: a spec must never lose
/// requirements silently. The cap is only a safety valve against a pathological document.
const MAX_TICKETS: usize = 200;
/// Maximum number of acceptance criteria per ticket.
const MAX_ACCEPTANCE: usize = 8;

/// Delivery lane for a ticket.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum TicketLane {
    Design,
    Frontend,
    Backend,
    Integration,
    Testing,
}

impl TicketLane {
    /// Machine string form of the lane.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Design => "design",
            Self::Frontend => "frontend",
            Self::Backend => "backend",
            Self::Integration => "integration",
            Self::Testing => "testing",
        }
    }

    /// Build stage that owns contracts produced by tickets in this lane.
    /// Design and Frontend tickets surface in `04 Frontend`; Backend in `05 Backend`;
    /// Integration in `06 Integration`; Testing in `07 Testing` (which also aggregates all contracts).
    pub const fn contract_stage(self) -> StageId {
        match self {
            Self::Design | Self::Frontend => StageId::Frontend,
            Self::Backend => StageId::Backend,
            Self::Integration => StageId::Integration,
            Self::Testing => StageId::Testing,
        }
    }

    /// Default check kind for contracts derived from this lane.
    pub const fn check_kind(self) -> CheckKind {
        match self {
            Self::Design | Self::Frontend => CheckKind::Harness,
            Self::Backend => CheckKind::Property,
            Self::Integration | Self::Testing => CheckKind::E2e,
        }
    }

    /// Default check owner for contracts derived from this lane.
    pub const fn check_owner(self) -> OwnerLane {
        match self {
            Self::Design | Self::Frontend => OwnerLane::Ui,
            Self::Backend | Self::Integration => OwnerLane::Core,
            Self::Testing => OwnerLane::Lead,
        }
    }
}

/// One ticket derived from an accepted specification requirement.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Ticket {
    /// Ticket identifier, e.g. `T-01`.
    pub id: String,
    /// Requirement identifier from the specification, e.g. `R-03`.
    pub requirement: String,
    /// Human-readable ticket title.
    pub title: String,
    pub lane: TicketLane,
    /// 1-based priority following requirement order in the specification.
    pub priority: u32,
    /// Ticket IDs this ticket depends on, populated when the requirement text names another requirement ID.
    #[serde(default)]
    pub depends_on: Vec<String>,
    /// Acceptance criteria derived from the requirement body.
    #[serde(default)]
    pub acceptance: Vec<String>,
}

/// A proposed set of tickets derived from one accepted specification revision.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct BreakdownProposal {
    /// Proposal revision number (r1, r2, ...).
    pub revision: u32,
    /// Accepted specification revision this proposal was built from.
    pub spec_revision: u32,
    pub tickets: Vec<Ticket>,
}

/// Metadata recorded when a person accepts a breakdown proposal.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AcceptedBreakdown {
    pub revision: u32,
    pub spec_revision: u32,
    /// UTC Unix seconds when the breakdown was accepted.
    pub accepted_at: i64,
}

/// Persisted breakdown state for a real project (`projects/<id>/breakdown.json`).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct StoredBreakdown {
    #[serde(default)]
    pub proposal: Option<BreakdownProposal>,
    #[serde(default)]
    pub accepted: Option<AcceptedBreakdown>,
    #[serde(default)]
    pub tickets: Vec<Ticket>,
}

/// API response for `GET /api/projects/{id}/breakdown`, `POST .../propose`, and `POST .../accept`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct BreakdownView {
    pub proposal: Option<BreakdownProposal>,
    pub accepted: Option<AcceptedBreakdown>,
    pub tickets: Vec<Ticket>,
}

impl From<StoredBreakdown> for BreakdownView {
    fn from(s: StoredBreakdown) -> Self {
        Self {
            proposal: s.proposal,
            accepted: s.accepted,
            tickets: s.tickets,
        }
    }
}

/// Optional request body for `POST /api/projects/{id}/breakdown/accept`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AcceptBreakdownRequest {
    /// Proposal revision the caller reviewed. When omitted, accepts the current proposal.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub revision: Option<u32>,
}

/// Errors returned by breakdown operations.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum BreakdownError {
    #[error("accept a specification before proposing a ticket breakdown")]
    NoAcceptedSpec,
    #[error("propose a ticket breakdown before accepting it")]
    NoProposal,
    #[error("breakdown revision r{revision} is already accepted")]
    AlreadyAccepted { revision: u32 },
    #[error("proposal revision r{expected} is stale; current proposal is r{current}")]
    StaleProposal { expected: u32, current: u32 },
}

impl BreakdownError {
    pub const fn code(&self) -> &'static str {
        match self {
            Self::NoAcceptedSpec => "no_accepted_spec",
            Self::NoProposal => "no_proposal",
            Self::AlreadyAccepted { .. } => "already_accepted",
            Self::StaleProposal { .. } => "stale_proposal",
        }
    }
}

/// Whether `word` matches the explicit requirement ID rule used by `contracts_from_spec`
/// (`R-…`, `AC-…`, `T-…`, `C-…` with at least one digit after the prefix).
fn extract_explicit_id(body: &str) -> Option<(String, String)> {
    let first_word = body.split_whitespace().next().unwrap_or_default();
    let clean_id = first_word.trim_end_matches([':', '.', '—', '-']);
    let looks_like_id = (clean_id.starts_with("R-")
        || clean_id.starts_with("AC-")
        || clean_id.starts_with("T-")
        || clean_id.starts_with("C-"))
        && clean_id.len() >= 3
        && clean_id.chars().skip(2).any(|c| c.is_ascii_digit());
    if !looks_like_id {
        return None;
    }
    let rest = body[first_word.len()..]
        .trim_start_matches([':', '—', '-', ' '])
        .trim();
    let title = if rest.is_empty() { clean_id } else { rest };
    Some((clean_id.to_owned(), title.chars().take(90).collect()))
}

/// Meta sections skipped when parsing unnumbered `##` / `###` headings.
fn is_meta_section(body: &str) -> bool {
    let low = body.to_ascii_lowercase();
    low.starts_with("open question")
        || low.starts_with("non-goal")
        || low.starts_with("problem")
        || low.starts_with("user")
        || low.starts_with("overview")
        || low.starts_with("background")
}

/// Keyword-based lane classification rule (deterministic).
fn classify_lane_in(text: &str) -> Option<TicketLane> {
    let low = text.to_ascii_lowercase();
    if low.contains("test")
        || low.contains("check")
        || low.contains("verif")
        || low.contains("audit")
        || low.contains("e2e")
        || low.contains("playwright")
        || low.contains("regression")
        || low.contains("coverage")
        || low.contains("assert")
    {
        return Some(TicketLane::Testing);
    }
    if low.contains("integrat")
        || low.contains("wiring")
        || low.contains("wire ")
        || low.contains("webhook")
        || low.contains("sync")
        || low.contains("third-party")
        || low.contains("connector")
        || low.contains("bridge")
        || low.contains("handoff")
        || low.contains("payment provider")
        || low.contains("notification provider")
        || low.contains("local-first provider")
        || low.contains("whatsapp")
        || low.contains("qris")
        || low.contains("callback")
        || low.contains("gateway")
        || low.contains("import")
        || low.contains("export")
        || low.contains("xlsx")
    {
        return Some(TicketLane::Integration);
    }
    if low.contains("api")
        || low.contains("backend")
        || low.contains("server")
        || low.contains("database")
        || low.contains("schema")
        || low.contains("migration")
        || low.contains("auth")
        || low.contains("storage")
        || low.contains("endpoint")
        || low.contains("persist")
        || low.contains("rule")
        || low.contains("data")
        || low.contains("store")
        || low.contains("ledger")
        || low.contains("refund")
        || low.contains("no-show")
        || low.contains("opening hours")
        || low.contains("price change")
        || low.contains("change history")
        || low.contains("cannot be edited or deleted")
    {
        return Some(TicketLane::Backend);
    }
    let has_design_token = low.contains("design token")
        || low.contains("color token")
        || low.contains("token palette")
        || (low.contains("token")
            && !low.contains("secret")
            && !low.contains("key, token")
            && !low.contains("auth")
            && !low.contains("session"));
    if low.contains("design")
        || has_design_token
        || low.contains("mockup")
        || low.contains("wireframe")
        || low.contains("typography")
        || low.contains("palette")
        || low.contains("theme")
        || low.contains("style")
    {
        return Some(TicketLane::Design);
    }
    if low.contains("screen")
        || low.contains("ui")
        || low.contains("view")
        || low.contains("page")
        || low.contains("button")
        || low.contains("form")
        || low.contains("modal")
        || low.contains("tab")
        || low.contains("phone")
        || low.contains("mobile")
        || low.contains("desktop")
        || low.contains("panel")
        || low.contains("dialog")
        || low.contains("component")
        || low.contains("dashboard")
        || low.contains("catalogue")
        || low.contains("slot grid")
    {
        return Some(TicketLane::Frontend);
    }
    None
}

/// Classify a ticket's lane: check the title first so a UI screen title isn't pulled
/// into backend by a body mention, then fall back to the body, then default to `Frontend`.
fn infer_lane(title: &str, body: &str) -> TicketLane {
    classify_lane_in(title)
        .or_else(|| classify_lane_in(body))
        .unwrap_or(TicketLane::Frontend)
}

/// Strip leading bullet or list-numbering markers from a body line.
fn strip_list_marker(line: &str) -> (&str, bool) {
    let trimmed = line.trim();
    for prefix in ["- [ ] ", "- [x] ", "- [X] ", "- ", "* ", "• "] {
        if let Some(rest) = trimmed.strip_prefix(prefix) {
            return (rest.trim(), true);
        }
    }
    let digit_len = trimmed.bytes().take_while(|b| b.is_ascii_digit()).count();
    if digit_len > 0 {
        let after = &trimmed[digit_len..];
        if let Some(rest) = after
            .strip_prefix(". ")
            .or_else(|| after.strip_prefix(") "))
        {
            return (rest.trim(), true);
        }
    }
    (trimmed, false)
}

/// Split a paragraph line into trimmed sentences.
fn split_sentences(line: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let chars: Vec<char> = line.chars().collect();
    for i in 0..chars.len() {
        let ch = chars[i];
        cur.push(ch);
        let at_end = i + 1 == chars.len();
        let next_space = !at_end && chars[i + 1].is_whitespace();
        if (ch == '.' || ch == '!' || ch == '?') && (at_end || next_space) {
            let trimmed = cur.trim().trim_end_matches('.').trim();
            if trimmed.len() >= 3 {
                out.push(trimmed.to_owned());
            }
            cur.clear();
        }
    }
    let rem = cur.trim().trim_end_matches('.').trim();
    if rem.len() >= 3 {
        out.push(rem.to_owned());
    }
    out
}

/// Extract deterministic acceptance criteria from the body lines of a requirement.
fn extract_acceptance(requirement: &str, title: &str, body_lines: &[String]) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut criteria = Vec::new();

    for raw_line in body_lines {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() || trimmed.starts_with("```") {
            continue;
        }
        let (clean, is_list) = strip_list_marker(trimmed);
        if clean.is_empty() {
            continue;
        }
        let pieces: Vec<String> = if is_list {
            vec![clean.trim_end_matches('.').trim().to_owned()]
        } else {
            split_sentences(clean)
        };
        for piece in pieces {
            if piece.len() < 3 {
                continue;
            }
            let key = piece.to_ascii_lowercase();
            if seen.insert(key) {
                criteria.push(piece);
                if criteria.len() >= MAX_ACCEPTANCE {
                    return criteria;
                }
            }
        }
    }

    if criteria.is_empty() {
        criteria.push(format!(
            "{requirement}: {title} is implemented and verified"
        ));
    }
    criteria
}

/// Find other requirement IDs mentioned in `text` and map them to their ticket IDs.
fn extract_depends_on(
    self_req: &str,
    text: &str,
    req_to_ticket: &BTreeMap<String, String>,
) -> Vec<String> {
    let mut deps = Vec::new();
    let mut seen = HashSet::new();
    for raw_word in text.split(|c: char| !(c.is_ascii_alphanumeric() || c == '-')) {
        if raw_word.is_empty() || raw_word == self_req {
            continue;
        }
        if let Some(ticket_id) = req_to_ticket.get(raw_word)
            && seen.insert(ticket_id.clone())
        {
            deps.push(ticket_id.clone());
        }
    }
    deps
}

struct ParsedRequirement {
    requirement: String,
    title: String,
    body_lines: Vec<String>,
}

/// Deterministically propose a ticket breakdown from an accepted specification's Markdown.
/// Equivalent to `propose_breakdown_for(spec_markdown, project_name, 1, 1)`.
pub fn propose_breakdown(spec_markdown: &str, project_name: &str) -> BreakdownProposal {
    propose_breakdown_for(spec_markdown, project_name, 1, 1)
}

/// Deterministically propose a ticket breakdown for a given proposal revision and spec revision.
pub fn propose_breakdown_for(
    spec_markdown: &str,
    project_name: &str,
    revision: u32,
    spec_revision: u32,
) -> BreakdownProposal {
    let mut parsed: Vec<ParsedRequirement> = Vec::new();
    let mut seq = 1usize;
    let mut active_idx: Option<usize> = None;
    // A Markdown paragraph is one body: its wrapped lines belong to the same sentence, so they are
    // joined here instead of being read as separate acceptance criteria.
    let mut paragraph = String::new();

    /// Put the paragraph collected so far into the active requirement as one body line.
    fn flush_paragraph(
        parsed: &mut [ParsedRequirement],
        active_idx: Option<usize>,
        paragraph: &mut String,
    ) {
        let text = paragraph.trim().to_owned();
        paragraph.clear();
        if text.is_empty() {
            return;
        }
        if let Some(idx) = active_idx {
            parsed[idx].body_lines.push(text);
        }
    }

    for line in spec_markdown.lines() {
        let trimmed = line.trim();

        // Top-level document title (`# ...`) ends any active requirement section.
        if trimmed.starts_with("# ") {
            flush_paragraph(&mut parsed, active_idx, &mut paragraph);
            active_idx = None;
            continue;
        }

        let is_h3 = trimmed.starts_with("### ");
        let is_h2 = trimmed.starts_with("## ");
        let is_bullet = trimmed.starts_with("- ");

        if is_h3 || is_h2 {
            flush_paragraph(&mut parsed, active_idx, &mut paragraph);
            let body = trimmed
                .strip_prefix("### ")
                .or_else(|| trimmed.strip_prefix("## "))
                .unwrap_or_default()
                .trim();
            if body.is_empty() {
                active_idx = None;
                continue;
            }
            if let Some((req_id, title)) = extract_explicit_id(body) {
                if parsed.len() < MAX_TICKETS {
                    parsed.push(ParsedRequirement {
                        requirement: req_id,
                        title,
                        body_lines: Vec::new(),
                    });
                    seq += 1;
                    active_idx = Some(parsed.len() - 1);
                } else {
                    active_idx = None;
                }
            } else if is_meta_section(body) {
                // Skip meta section and its body lines.
                active_idx = None;
            } else {
                let title = body
                    .trim_start_matches(|c: char| c.is_ascii_digit() || c == '.' || c == ' ')
                    .trim();
                if title.len() >= 4 && parsed.len() < MAX_TICKETS {
                    let req_id = format!("R-{seq:02}");
                    seq += 1;
                    parsed.push(ParsedRequirement {
                        requirement: req_id,
                        title: title.chars().take(90).collect(),
                        body_lines: Vec::new(),
                    });
                    active_idx = Some(parsed.len() - 1);
                } else {
                    active_idx = None;
                }
            }
            continue;
        }

        if is_bullet {
            let body = trimmed.strip_prefix("- ").unwrap_or_default().trim();
            if let Some((req_id, title)) = extract_explicit_id(body) {
                if parsed.len() < MAX_TICKETS {
                    parsed.push(ParsedRequirement {
                        requirement: req_id,
                        title,
                        body_lines: Vec::new(),
                    });
                    seq += 1;
                    active_idx = Some(parsed.len() - 1);
                } else {
                    active_idx = None;
                }
                continue;
            }
        }

        // Non-heading line: append to the active requirement's body if we are inside one.
        if let Some(idx) = active_idx {
            if trimmed.is_empty() {
                // A blank line ends the paragraph.
                flush_paragraph(&mut parsed, active_idx, &mut paragraph);
            } else if trimmed.starts_with("- ")
                || trimmed.starts_with("* ")
                || trimmed.starts_with("+ ")
            {
                // A list item is its own acceptance criterion.
                flush_paragraph(&mut parsed, active_idx, &mut paragraph);
                parsed[idx].body_lines.push(trimmed.to_owned());
            } else {
                // A wrapped line continues the paragraph.
                if !paragraph.is_empty() {
                    paragraph.push(' ');
                }
                paragraph.push_str(trimmed);
            }
        }
    }
    flush_paragraph(&mut parsed, active_idx, &mut paragraph);

    if parsed.is_empty() && !spec_markdown.trim().is_empty() {
        let label = if project_name.trim().is_empty() {
            "project"
        } else {
            project_name.trim()
        };
        parsed.push(ParsedRequirement {
            requirement: "R-01".into(),
            title: format!("Primary screen for {label}"),
            body_lines: vec![format!(
                "Primary screen renders and matches accepted spec for {label}"
            )],
        });
        parsed.push(ParsedRequirement {
            requirement: "R-02".into(),
            title: format!("Persist and validate {label} state"),
            body_lines: vec![format!("API persists and validates state for {label}")],
        });
    }

    // Build requirement -> ticket ID lookup for deterministic `depends_on` resolution.
    let mut req_to_ticket = BTreeMap::new();
    for (i, item) in parsed.iter().enumerate() {
        req_to_ticket.insert(item.requirement.clone(), format!("T-{:02}", i + 1));
    }

    let tickets = parsed
        .into_iter()
        .enumerate()
        .map(|(i, item)| {
            let id = format!("T-{:02}", i + 1);
            let body_joined = item.body_lines.join("\n");
            let lane = infer_lane(&item.title, &body_joined);
            let acceptance = extract_acceptance(&item.requirement, &item.title, &item.body_lines);
            let combined_for_deps = format!("{} {}", item.title, body_joined);
            let depends_on =
                extract_depends_on(&item.requirement, &combined_for_deps, &req_to_ticket);
            Ticket {
                id,
                requirement: item.requirement,
                title: item.title,
                lane,
                priority: u32::try_from(i + 1).unwrap_or(u32::MAX),
                depends_on,
                acceptance,
            }
        })
        .collect();

    BreakdownProposal {
        revision,
        spec_revision,
        tickets,
    }
}

/// Derive one [`Contract`] per accepted [`Ticket`], where the contract's checks are that
/// ticket's acceptance criteria. Preserves `changed_at` when an existing contract has the
/// same id, title, and check names so existing fresh evidence stays valid.
pub fn contracts_from_tickets(
    tickets: &[Ticket],
    existing: &[Contract],
    now: i64,
) -> Vec<Contract> {
    tickets
        .iter()
        .enumerate()
        .map(|(i, ticket)| {
            let id = format!("C-{:02}", i + 1);
            let stage = ticket.lane.contract_stage();
            let kind = ticket.lane.check_kind();
            let owner = ticket.lane.check_owner();
            let checks: Vec<Check> = if ticket.acceptance.is_empty() {
                vec![Check {
                    name: format!("{}: {} is verified", ticket.requirement, ticket.title),
                    kind,
                    owner,
                }]
            } else {
                ticket
                    .acceptance
                    .iter()
                    .map(|criterion| Check {
                        name: criterion.clone(),
                        kind,
                        owner,
                    })
                    .collect()
            };
            let changed_at = existing
                .iter()
                .find(|c| {
                    c.id == id
                        && c.title == ticket.title
                        && c.checks.len() == checks.len()
                        && c.checks
                            .iter()
                            .zip(checks.iter())
                            .all(|(a, b)| a.name == b.name)
                })
                .map_or(now, |c| c.changed_at);
            Contract {
                id,
                title: ticket.title.clone(),
                changed_at,
                checks,
                stage: Some(stage),
                ticket_id: Some(ticket.id.clone()),
            }
        })
        .collect()
}

/// Accept the current breakdown proposal in `stored`, refusing a second accept of the
/// same revision or a stale revision request.
pub fn accept_breakdown(
    stored: &mut StoredBreakdown,
    req: &AcceptBreakdownRequest,
    now: i64,
) -> Result<AcceptedBreakdown, BreakdownError> {
    let proposal = stored.proposal.as_ref().ok_or(BreakdownError::NoProposal)?;
    if let Some(expected) = req.revision
        && expected != proposal.revision
    {
        return Err(BreakdownError::StaleProposal {
            expected,
            current: proposal.revision,
        });
    }
    if let Some(acc) = &stored.accepted
        && acc.revision == proposal.revision
    {
        return Err(BreakdownError::AlreadyAccepted {
            revision: proposal.revision,
        });
    }
    let accepted = AcceptedBreakdown {
        revision: proposal.revision,
        spec_revision: proposal.spec_revision,
        accepted_at: now,
    };
    stored.tickets = proposal.tickets.clone();
    stored.accepted = Some(accepted.clone());
    Ok(accepted)
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE_SPEC: &str = "\
# Specification — Harbour Planner

## Overview
High-level context that should be skipped as a meta section.

## Problem
This meta section without an explicit ID must be skipped.

## Users
Skip this meta section too.

## R-01: Daily schedule view
Shows the operator's daily queue on desktop and phone.
- Renders today's items sorted by priority
- Supports empty state when no items exist

## R-02: Persist schedule API
Stores and validates schedule items in the backend database.
Depends on R-01 for display ordering.

## AC-3: Webhook integration sync
- Sends signed webhook payload when an item closes
- Retries failed deliveries up to 3 times

## R-04: End-to-end verification checks
Runs Playwright regression checks against R-01 and R-02.

## R-05: Design token palette

## Non-goals
No billing integration in v1.

## Open questions
- What timezone is default?
";

    #[test]
    fn parses_requirements_skips_meta_and_assigns_ids_and_priorities() {
        let prop = propose_breakdown(SAMPLE_SPEC, "Harbour Planner");
        assert_eq!(prop.revision, 1);
        assert_eq!(prop.spec_revision, 1);
        let ids: Vec<(&str, &str, u32)> = prop
            .tickets
            .iter()
            .map(|t| (t.id.as_str(), t.requirement.as_str(), t.priority))
            .collect();
        assert_eq!(
            ids,
            vec![
                ("T-01", "R-01", 1),
                ("T-02", "R-02", 2),
                ("T-03", "AC-3", 3),
                ("T-04", "R-04", 4),
                ("T-05", "R-05", 5),
            ]
        );
    }

    #[test]
    fn assigns_lanes_by_documented_keyword_rules() {
        let prop = propose_breakdown(SAMPLE_SPEC, "Harbour Planner");
        let lanes: Vec<(&str, TicketLane)> = prop
            .tickets
            .iter()
            .map(|t| (t.id.as_str(), t.lane))
            .collect();
        assert_eq!(
            lanes,
            vec![
                ("T-01", TicketLane::Frontend),
                ("T-02", TicketLane::Backend),
                ("T-03", TicketLane::Integration),
                ("T-04", TicketLane::Testing),
                ("T-05", TicketLane::Design),
            ]
        );
    }

    #[test]
    fn extracts_acceptance_criteria_from_bullets_sentences_and_empty_body() {
        let prop = propose_breakdown(SAMPLE_SPEC, "Harbour Planner");
        assert_eq!(
            prop.tickets[0].acceptance,
            vec![
                "Shows the operator's daily queue on desktop and phone",
                "Renders today's items sorted by priority",
                "Supports empty state when no items exist",
            ]
        );
        assert_eq!(
            prop.tickets[2].acceptance,
            vec![
                "Sends signed webhook payload when an item closes",
                "Retries failed deliveries up to 3 times",
            ]
        );
        // R-05 has no body, so it gets one criterion naming the requirement.
        assert_eq!(prop.tickets[4].acceptance.len(), 1);
        assert!(prop.tickets[4].acceptance[0].contains("R-05"));
    }

    #[test]
    fn extracts_depends_on_only_when_other_requirement_ids_are_named() {
        let prop = propose_breakdown(SAMPLE_SPEC, "Harbour Planner");
        assert!(prop.tickets[0].depends_on.is_empty());
        assert_eq!(prop.tickets[1].depends_on, vec!["T-01"]);
        assert!(prop.tickets[2].depends_on.is_empty());
        assert_eq!(prop.tickets[3].depends_on, vec!["T-01", "T-02"]);
        assert!(prop.tickets[4].depends_on.is_empty());
    }

    #[test]
    fn supports_bullet_requirement_lines_and_is_deterministic() {
        let spec = "\
# Spec
- R-01: Invoice list screen
- R-02: Tax calculation rules
";
        let a = propose_breakdown(spec, "Ledger");
        let b = propose_breakdown(spec, "Ledger");
        assert_eq!(a, b, "same spec must always produce identical proposal");
        assert_eq!(a.tickets.len(), 2);
        assert_eq!(a.tickets[0].lane, TicketLane::Frontend);
        assert_eq!(a.tickets[1].lane, TicketLane::Backend);
    }

    #[test]
    fn wrapped_paragraph_lines_stay_one_sentence() {
        // A spec writer wraps long lines: the criteria must not break in the middle of a sentence.
        let spec = "\
# Spec

## R-01: Club and court catalogue
A club owner can add and edit a club with its name, area in the city,
address, opening hours and its courts.
Each court has a name, surface type and an hourly price in IDR. A player can
list clubs, search them by name or area, and open one club to see its courts.

## R-02: Booking a court
- The player picks a court and the slots
- The app shows the total in IDR
";
        let prop = propose_breakdown(spec, "PadelKita");
        let first: Vec<&str> = prop.tickets[0]
            .acceptance
            .iter()
            .map(String::as_str)
            .collect();
        assert_eq!(
            first,
            vec![
                "A club owner can add and edit a club with its name, area in the city, address, opening hours and its courts",
                "Each court has a name, surface type and an hourly price in IDR",
                "A player can list clubs, search them by name or area, and open one club to see its courts",
            ]
        );
        let second: Vec<&str> = prop.tickets[1]
            .acceptance
            .iter()
            .map(String::as_str)
            .collect();
        assert_eq!(
            second,
            vec![
                "The player picks a court and the slots",
                "The app shows the total in IDR",
            ]
        );
    }

    #[test]
    fn every_requirement_becomes_a_ticket_and_a_contract() {
        // A real project spec (PadelKita) has 20 requirements: none may be dropped.
        let mut spec = String::from("# PadelKita specification\n");
        for n in 1..=20 {
            spec.push_str(&format!(
                "## R-{n:02}: Requirement number {n}\nThe app does the thing number {n} for a user.\n"
            ));
        }
        let prop = propose_breakdown(&spec, "PadelKita");
        assert_eq!(prop.tickets.len(), 20, "every requirement becomes a ticket");
        assert_eq!(prop.tickets[0].id, "T-01");
        assert_eq!(prop.tickets[19].id, "T-20");
        assert_eq!(prop.tickets[19].requirement, "R-20");
        let contracts = contracts_from_tickets(&prop.tickets, &[], 1_700_000_000);
        assert_eq!(contracts.len(), 20, "every ticket becomes a contract");
    }

    #[test]
    fn derives_one_contract_per_ticket_with_acceptance_as_checks() {
        let prop = propose_breakdown(SAMPLE_SPEC, "Harbour Planner");
        let contracts = contracts_from_tickets(&prop.tickets, &[], 1_700_000_000);
        assert_eq!(contracts.len(), prop.tickets.len());
        for (ticket, contract) in prop.tickets.iter().zip(contracts.iter()) {
            assert_eq!(contract.ticket_id.as_deref(), Some(ticket.id.as_str()));
            assert_eq!(contract.title, ticket.title);
            let check_names: Vec<&str> = contract.checks.iter().map(|c| c.name.as_str()).collect();
            let acc: Vec<&str> = ticket.acceptance.iter().map(String::as_str).collect();
            assert_eq!(check_names, acc);
        }
        assert_eq!(contracts[0].stage, Some(StageId::Frontend));
        assert_eq!(contracts[1].stage, Some(StageId::Backend));
        assert_eq!(contracts[2].stage, Some(StageId::Integration));
        assert_eq!(contracts[3].stage, Some(StageId::Testing));
        assert_eq!(contracts[4].stage, Some(StageId::Frontend));
    }

    #[test]
    fn accept_refuses_second_accept_of_same_revision() {
        let mut stored = StoredBreakdown {
            proposal: Some(propose_breakdown(SAMPLE_SPEC, "Harbour Planner")),
            accepted: None,
            tickets: Vec::new(),
        };
        let acc = accept_breakdown(&mut stored, &AcceptBreakdownRequest::default(), 500)
            .expect("first accept succeeds");
        assert_eq!(acc.revision, 1);
        assert_eq!(stored.tickets.len(), 5);
        let second = accept_breakdown(&mut stored, &AcceptBreakdownRequest::default(), 600);
        assert_eq!(second, Err(BreakdownError::AlreadyAccepted { revision: 1 }));
    }

    #[test]
    fn realistic_booking_spec_distributes_across_all_four_build_stages_and_refuses_stale_proposal()
    {
        let booking_spec = "\
# Booking specification

## R-01: Club and court catalogue
A player lists clubs and courts with hourly pricing.

## R-02: Refund and cancellation rules
A refund up to threshold is automatic while larger refunds wait for owner sign-off.

## R-03: WhatsApp OTP and QRIS payment provider
Sends OTP via notification provider and confirms payment via QRIS callback.

## R-04: Single-slot lock verification
No check is done only in the browser; concurrent bookings leave one winner.
";
        let p2 = propose_breakdown_for(booking_spec, "PadelKita", 2, 2);
        assert_eq!(p2.tickets.len(), 4);
        let lanes: Vec<TicketLane> = p2.tickets.iter().map(|t| t.lane).collect();
        assert_eq!(
            lanes,
            vec![
                TicketLane::Frontend,
                TicketLane::Backend,
                TicketLane::Integration,
                TicketLane::Testing,
            ]
        );
        let mut stored = StoredBreakdown {
            proposal: Some(p2),
            accepted: Some(AcceptedBreakdown {
                revision: 1,
                spec_revision: 1,
                accepted_at: 100,
            }),
            tickets: Vec::new(),
        };
        let stale = accept_breakdown(
            &mut stored,
            &AcceptBreakdownRequest { revision: Some(1) },
            200,
        );
        assert_eq!(
            stale,
            Err(BreakdownError::StaleProposal {
                expected: 1,
                current: 2
            })
        );
        let accepted = accept_breakdown(
            &mut stored,
            &AcceptBreakdownRequest { revision: Some(2) },
            205,
        )
        .expect("current proposal accepts");
        assert_eq!(accepted.revision, 2);
    }
}
