//! S63 Planning for real projects: the PRD interview (plan line 16; F661 to F670).
//!
//! Pure domain rules, no IO: one question at a time, at most 12 questions, each answer
//! saved immediately as a decision (`D-001`) or open question (`OQ-01`), compiling a
//! versioned `prd.md` and a Specification draft on accept.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::{ProjectDomain, Stage, StageId, StageTone};

/// Maximum number of questions in a PRD interview (owner rule, 13 Dec 2026).
pub const MAX_INTERVIEW_QUESTIONS: usize = 12;

/// Current phase of a real project's Planning interview.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum InterviewPhase {
    Start,
    Asking,
    PrdDraft,
    Accepted,
}

/// One interview question with a recommended answer and two alternatives.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct InterviewQuestion {
    pub id: String,
    pub index: u32,
    pub topic: String,
    pub question: String,
    pub recommended: String,
    pub alternatives: Vec<String>,
}

/// One recorded answer (a decision `D-00n`) or skipped question (an open question `OQ-0n`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct InterviewAnswer {
    pub q_id: String,
    pub topic: String,
    pub question: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub answer: Option<String>,
    pub skipped: bool,
    pub decision_id: String,
    #[ts(type = "number")]
    pub at: i64,
}

/// One numbered section of the generated PRD.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PrdSection {
    pub n: String,
    pub heading: String,
    pub body: String,
}

/// A compiled PRD revision (`prd.md` r1, r2, ...).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PrdDraft {
    pub revision: u32,
    pub markdown: String,
    pub sections: Vec<PrdSection>,
    pub decided_count: u32,
    pub open_count: u32,
    #[ts(type = "number")]
    pub created_at: i64,
}

/// Persisted state of a real project's Planning PRD interview (`projects/<id>/interview.json`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct InterviewState {
    pub phase: InterviewPhase,
    pub idea: String,
    #[serde(default)]
    pub answers: Vec<InterviewAnswer>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub current_question: Option<InterviewQuestion>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub prd: Option<PrdDraft>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub accepted_revision: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub spec_draft_markdown: Option<String>,
    #[serde(default)]
    pub committed_in_folder: bool,
}

impl InterviewState {
    pub fn start(idea: impl Into<String>) -> Self {
        Self {
            phase: InterviewPhase::Start,
            idea: idea.into(),
            answers: Vec::new(),
            current_question: None,
            prd: None,
            accepted_revision: None,
            spec_draft_markdown: None,
            committed_in_folder: false,
        }
    }
}

/// Body of `POST /api/projects/{id}/planning/start`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct StartInterviewRequest {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub idea: Option<String>,
}

/// Body of `POST /api/projects/{id}/planning/answer`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AnswerInterviewRequest {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub q_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub answer: Option<String>,
    #[serde(default)]
    pub skip: bool,
}

/// Body of `POST /api/projects/{id}/planning/prd`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct GeneratePrdRequest {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub note: Option<String>,
}

/// Body of `POST /api/projects/{id}/planning/prd/accept`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AcceptPrdRequest {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub revision: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum InterviewError {
    #[error("no active question to answer")]
    NoActiveQuestion,
    #[error("an answer cannot be empty unless skipped")]
    EmptyAnswer,
    #[error("no PRD draft to accept")]
    NoPrdDraft,
    #[error("PRD revision mismatch: expected r{expected}, got r{actual}")]
    StalePrdRevision { expected: u32, actual: u32 },
}

impl InterviewError {
    pub const fn code(&self) -> &'static str {
        match self {
            InterviewError::NoActiveQuestion => "no_active_question",
            InterviewError::EmptyAnswer => "empty_answer",
            InterviewError::NoPrdDraft => "no_prd_draft",
            InterviewError::StalePrdRevision { .. } => "stale_prd_revision",
        }
    }
}

const QUESTION_BANK: [(&str, &str, &str, [&str; 2]); 12] = [
    (
        "Users",
        "Who reads and acts on this first?",
        "The team lead reads the summary first; contributors update records weekly.",
        ["Solo owner only", "Whole organisation with read-only links"],
    ),
    (
        "Cadence",
        "How often is the underlying data updated?",
        "Weekly, on Monday morning, with manual refresh available on demand.",
        ["Daily automatic sync", "Ad-hoc whenever a file is uploaded"],
    ),
    (
        "Alerts",
        "When should an item be flagged for attention?",
        "Whenever actuals exceed 3% of the baseline budget or miss a due date.",
        ["Over 5% variance only", "Manual flagging only"],
    ),
    (
        "Sign-off",
        "Who signs off an exception or change?",
        "The project manager approves exceptions above threshold with a short note.",
        [
            "No sign-off needed",
            "Two-step approval (lead then director)",
        ],
    ),
    (
        "Export",
        "Which formats must Export give?",
        "CSV and XLSX, only the filtered rows, with the spec revision in the file name.",
        ["CSV only", "CSV, XLSX and PDF"],
    ),
    (
        "Access",
        "How should team members sign in?",
        "Owner-managed e-mail and personal access code, with local owner access on this computer.",
        ["Single shared link", "SSO / OAuth only"],
    ),
    (
        "Data source",
        "Where does the initial data come from?",
        "Imported from existing spreadsheets and kept in the project database.",
        ["Entered by hand only", "Live API sync from ERP"],
    ),
    (
        "History",
        "What audit trail is required?",
        "Keep every accepted revision and who approved it, with one-click revert.",
        ["Latest state only", "Full field-level diff log"],
    ),
    (
        "Mobile",
        "What must work on a phone screen?",
        "Reading the status summary, inspecting alerts, and approving items cleanly at 390 px.",
        ["Desktop only for v1", "Full editing on phone"],
    ),
    (
        "Integrations",
        "Does v1 need to push updates to any external tool?",
        "No automatic external pushes in v1; manual export and explicit git push confirm only.",
        ["Slack alerts on threshold breach", "Webhook on every save"],
    ),
    (
        "Non-goals",
        "What should be explicitly left out of v1?",
        "Multi-currency accounting, automated invoicing, and custom formula editors.",
        ["Offline sync", "Role hierarchy beyond owner/member"],
    ),
    (
        "Release",
        "How will you know v1 is ready to ship?",
        "All acceptance contracts pass on the current commit and a v1.0 version tag is live.",
        ["Internal pilot with 3 users", "Manual checklist sign-off"],
    ),
];

const BOOKING_RECOMMENDED: [&str; 12] = [
    "Customers booking time slots on mobile first; venue owners and staff managing schedules and revenue.",
    "Real time: slot availability, holds, bookings and payments update immediately across customers and staff.",
    "Flag expired payment holds (15 min), slot clashes, maintenance blocks, repeated no-shows and pending refunds.",
    "Automatic refunds below threshold; the venue owner signs off larger refunds, price changes and manual blocks.",
    "CSV and XLSX for filtered booking, member and revenue reports, plus PDF receipts for customers.",
    "Customers sign in with mobile number and WhatsApp/SMS OTP; owners and staff sign in with e-mail and password.",
    "Owners configure venues, courts/rooms, opening hours and prices in the app, with optional CSV member import.",
    "Append-only history on every booking recording bookings, payments, cancellations, refunds and who made them.",
    "Full customer booking, payment and cancellation flow at 390 px mobile width; owner schedule view on phone.",
    "Booking confirmations via WhatsApp/SMS and payment gateway webhooks for QRIS/e-wallet/card callbacks.",
    "Multi-branch franchise accounting, native iOS/Android store builds (mobile web first), and loyalty points.",
    "One real pilot venue live: a customer books and pays on a phone, owner sees it on the dashboard, all checks pass.",
];

/// Pick the next interview question (1..=12), or `None` once all 12 have been answered/skipped.
pub fn next_question_for(
    _idea: &str,
    domain: Option<ProjectDomain>,
    answers: &[InterviewAnswer],
) -> Option<InterviewQuestion> {
    let idx = answers.len();
    if idx >= MAX_INTERVIEW_QUESTIONS {
        return None;
    }
    let (topic, question, default_rec, alts) = QUESTION_BANK[idx];
    let recommended = if domain == Some(ProjectDomain::Booking) {
        BOOKING_RECOMMENDED[idx]
    } else {
        default_rec
    };
    let n = (idx + 1) as u32;
    Some(InterviewQuestion {
        id: format!("Q-{n:02}"),
        index: n,
        topic: topic.to_owned(),
        question: question.to_owned(),
        recommended: recommended.to_owned(),
        alternatives: alts.iter().map(|s| (*s).to_owned()).collect(),
    })
}

/// Start (or resume) the interview at question 1 (or the next unanswered question).
pub fn start_interview(
    state: &mut InterviewState,
    idea_override: Option<String>,
    domain: Option<ProjectDomain>,
) {
    if let Some(idea) = idea_override {
        let trimmed = idea.trim();
        if !trimmed.is_empty() {
            state.idea = trimmed.to_owned();
        }
    }
    state.current_question = next_question_for(&state.idea, domain, &state.answers);
    state.phase = if state.current_question.is_some() {
        InterviewPhase::Asking
    } else {
        InterviewPhase::PrdDraft
    };
}

/// Record one answer (or skip) and advance to the next question or PRD draft at 12.
pub fn record_answer(
    state: &mut InterviewState,
    req: &AnswerInterviewRequest,
    domain: Option<ProjectDomain>,
    now: i64,
) -> Result<(), InterviewError> {
    let q = state
        .current_question
        .clone()
        .or_else(|| next_question_for(&state.idea, domain, &state.answers))
        .ok_or(InterviewError::NoActiveQuestion)?;

    let decided_so_far = state.answers.iter().filter(|a| !a.skipped).count();
    let open_so_far = state.answers.iter().filter(|a| a.skipped).count();

    let recorded = if req.skip {
        InterviewAnswer {
            q_id: q.id,
            topic: q.topic,
            question: q.question,
            answer: None,
            skipped: true,
            decision_id: format!("OQ-{:02}", open_so_far + 1),
            at: now,
        }
    } else {
        let text = req
            .answer
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(q.recommended.as_str());
        if text.is_empty() {
            return Err(InterviewError::EmptyAnswer);
        }
        InterviewAnswer {
            q_id: q.id,
            topic: q.topic,
            question: q.question,
            answer: Some(text.to_owned()),
            skipped: false,
            decision_id: format!("D-{:03}", decided_so_far + 1),
            at: now,
        }
    };

    state.answers.push(recorded);
    state.current_question = next_question_for(&state.idea, domain, &state.answers);
    if state.current_question.is_none() {
        build_prd(state, None, now);
    } else {
        state.phase = InterviewPhase::Asking;
    }
    Ok(())
}

/// Compile `prd.md` from the idea and recorded decisions/open questions ("Enough, write the PRD").
pub fn build_prd(state: &mut InterviewState, note: Option<&str>, now: i64) -> PrdDraft {
    let next_rev = state.prd.as_ref().map_or(1, |p| p.revision + 1);
    let decided: Vec<&InterviewAnswer> = state.answers.iter().filter(|a| !a.skipped).collect();
    let open: Vec<&InterviewAnswer> = state.answers.iter().filter(|a| a.skipped).collect();

    let find_topic = |topic: &str| -> Option<String> {
        decided
            .iter()
            .find(|a| a.topic.eq_ignore_ascii_case(topic))
            .and_then(|a| {
                a.answer
                    .as_ref()
                    .map(|ans| format!("{ans} ({})", a.decision_id))
            })
    };

    let problem = if state.idea.trim().is_empty() {
        "Deliver a focused, verifiable workflow for the project team.".to_owned()
    } else {
        format!("Build: {}.", state.idea.trim().trim_end_matches('.'))
    };
    let users = find_topic("Users")
        .unwrap_or_else(|| "Primary project lead and weekly contributors.".to_owned());
    let goals = [find_topic("Cadence"), find_topic("Alerts")]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>()
        .join(" ");
    let goals = if goals.is_empty() {
        "Give clear visibility into exceptions before they become late surprises.".to_owned()
    } else {
        goals
    };

    let mut scope_parts: Vec<String> = decided
        .iter()
        .filter(|a| !matches!(a.topic.as_str(), "Users" | "Cadence" | "Alerts"))
        .filter_map(|a| {
            a.answer
                .as_ref()
                .map(|ans| format!("{}: {ans} ({})", a.topic, a.decision_id))
        })
        .collect();
    if let Some(extra) = note.map(str::trim).filter(|s| !s.is_empty()) {
        scope_parts.push(extra.to_owned());
    }
    let scope = if scope_parts.is_empty() {
        "Core views, status checks, and export of filtered records.".to_owned()
    } else {
        scope_parts.join("; ")
    };

    let open_body = if open.is_empty() {
        "None — all asked questions were decided.".to_owned()
    } else {
        open.iter()
            .map(|a| format!("{}: {}", a.decision_id, a.question))
            .collect::<Vec<_>>()
            .join(" ")
    };

    let sections = vec![
        PrdSection {
            n: "1".into(),
            heading: "Problem".into(),
            body: problem,
        },
        PrdSection {
            n: "2".into(),
            heading: "Users".into(),
            body: users,
        },
        PrdSection {
            n: "3".into(),
            heading: "Goals and success".into(),
            body: goals,
        },
        PrdSection {
            n: "4".into(),
            heading: "Scope".into(),
            body: scope,
        },
        PrdSection {
            n: "5".into(),
            heading: "Open questions".into(),
            body: open_body,
        },
    ];

    let mut md = format!("# PRD r{next_rev}\n\n");
    for s in &sections {
        md.push_str(&format!("## {}. {}\n\n{}\n\n", s.n, s.heading, s.body));
    }

    let draft = PrdDraft {
        revision: next_rev,
        markdown: md,
        sections,
        decided_count: decided.len() as u32,
        open_count: open.len() as u32,
        created_at: now,
    };
    state.prd = Some(draft.clone());
    state.phase = InterviewPhase::PrdDraft;
    draft
}

/// Generate a structured Specification draft from an accepted PRD.
pub fn build_spec_draft_from_prd(prd: &PrdDraft, project_name: &str) -> String {
    let mut md = format!(
        "# Specification draft — {project_name}\n\nDerived from accepted PRD r{}.\n\n",
        prd.revision
    );
    let mut r_num = 1usize;
    for sec in &prd.sections {
        if sec.heading.eq_ignore_ascii_case("Open questions") {
            md.push_str(&format!("## Open questions\n\n{}\n\n", sec.body));
        } else {
            md.push_str(&format!(
                "## R-{r_num:02}: {}\n\n{}\n\n",
                sec.heading, sec.body
            ));
            r_num += 1;
        }
    }
    md
}

/// Accept the current PRD draft revision, generating a spec draft and moving Planning to Ready.
pub fn accept_prd(
    state: &mut InterviewState,
    req: &AcceptPrdRequest,
    project_name: &str,
) -> Result<PrdDraft, InterviewError> {
    let prd = state.prd.clone().ok_or(InterviewError::NoPrdDraft)?;
    if let Some(expected) = req.revision
        && expected != prd.revision
    {
        return Err(InterviewError::StalePrdRevision {
            expected,
            actual: prd.revision,
        });
    }
    state.accepted_revision = Some(prd.revision);
    state.spec_draft_markdown = Some(build_spec_draft_from_prd(&prd, project_name));
    state.phase = InterviewPhase::Accepted;
    Ok(prd)
}

/// Reopen the interview from `PrdDraft` so the user can answer more questions.
pub fn back_to_interview(state: &mut InterviewState, domain: Option<ProjectDomain>) {
    state.current_question = next_question_for(&state.idea, domain, &state.answers);
    if state.current_question.is_some() {
        state.phase = InterviewPhase::Asking;
    }
}

/// Compute honest Planning and Specification stage statuses from the interview state (S63).
pub fn interview_stages(
    stages: &[Stage],
    state: &InterviewState,
    spec_accepted_rev: Option<u32>,
) -> Vec<Stage> {
    let (plan_tone, plan_text) = match state.phase {
        InterviewPhase::Start => (
            StageTone::Half,
            format!("Interview · 0 of {MAX_INTERVIEW_QUESTIONS}"),
        ),
        InterviewPhase::Asking => {
            let n = state
                .current_question
                .as_ref()
                .map_or(state.answers.len(), |q| q.index as usize);
            (
                StageTone::Half,
                format!("Interview · {n} of {MAX_INTERVIEW_QUESTIONS}"),
            )
        }
        InterviewPhase::PrdDraft => {
            let rev = state.prd.as_ref().map_or(1, |p| p.revision);
            (StageTone::Half, format!("PRD r{rev} to accept"))
        }
        InterviewPhase::Accepted => {
            let rev = state.accepted_revision.unwrap_or(1);
            (StageTone::Ok, format!("Ready · PRD r{rev}"))
        }
    };

    let (spec_tone, spec_text) = if let Some(rev) = spec_accepted_rev {
        (StageTone::Ok, format!("Accepted r{rev}"))
    } else if state.phase == InterviewPhase::Accepted {
        let rev = state.accepted_revision.unwrap_or(1);
        (StageTone::Half, format!("Draft from PRD r{rev}"))
    } else {
        (StageTone::Ring, "Waits on the PRD".to_owned())
    };

    stages
        .iter()
        .cloned()
        .map(|mut s| {
            match s.id {
                StageId::Planning => {
                    s.st = plan_tone;
                    s.text.clone_from(&plan_text);
                }
                StageId::Spec => {
                    s.st = spec_tone;
                    s.text.clone_from(&spec_text);
                }
                _ => {}
            }
            s
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn interview_records_decisions_skips_and_caps_at_12() {
        let mut st = InterviewState::start("A cost variance dashboard for the yard");
        start_interview(&mut st, None, Some(ProjectDomain::Control));
        assert_eq!(st.phase, InterviewPhase::Asking);
        assert_eq!(st.current_question.as_ref().unwrap().id, "Q-01");

        // Answer 1, skip 1
        record_answer(
            &mut st,
            &AnswerInterviewRequest {
                answer: Some("Project controls lead".into()),
                ..Default::default()
            },
            Some(ProjectDomain::Control),
            100,
        )
        .unwrap();
        assert_eq!(st.answers[0].decision_id, "D-001");

        record_answer(
            &mut st,
            &AnswerInterviewRequest {
                skip: true,
                ..Default::default()
            },
            Some(ProjectDomain::Control),
            101,
        )
        .unwrap();
        assert_eq!(st.answers[1].decision_id, "OQ-01");

        // Answer remaining 10 -> reaches 12 and auto-writes PRD r1
        for i in 0..10 {
            record_answer(
                &mut st,
                &AnswerInterviewRequest::default(),
                Some(ProjectDomain::Control),
                102 + i,
            )
            .unwrap();
        }
        assert_eq!(st.answers.len(), 12);
        assert_eq!(st.phase, InterviewPhase::PrdDraft);
        assert_eq!(st.prd.as_ref().unwrap().revision, 1);
        assert_eq!(st.prd.as_ref().unwrap().decided_count, 11);
        assert_eq!(st.prd.as_ref().unwrap().open_count, 1);

        let accepted = accept_prd(
            &mut st,
            &AcceptPrdRequest { revision: Some(1) },
            "Meranti Yard",
        )
        .unwrap();
        assert_eq!(accepted.revision, 1);
        assert_eq!(st.phase, InterviewPhase::Accepted);
        assert!(st.spec_draft_markdown.as_deref().unwrap().contains("R-01:"));
    }
}
