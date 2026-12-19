//! OD-A2: real projects (ADR 0009). The engine (OpenDesign's daemon) owns a project;
//! Spekin keeps the eight stages, the state and the ledger for it, keyed on the
//! engine's project id. Pure rules, no IO: the caller passes the clock.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::{
    AuditLog, BoardSnapshot, GENESIS_HASH, Ledger, LedgerCaps, Project, ProjectEntry, ProjectState,
    Stage, StageId, StageTone, Timestamp,
};

/// The idea box limits S27 states ("20 to 4,000 characters"), counted in characters.
pub const IDEA_MIN_CHARS: usize = 20;
pub const IDEA_MAX_CHARS: usize = 4000;
/// The longest project name Spekin keeps. A longer engine name is cut.
pub const NAME_MAX_CHARS: usize = 80;
/// The longest engine project id (the engine's own rule).
const ID_MAX_BYTES: usize = 128;
/// A name taken from the idea stays short: at most this many words and characters.
const DERIVED_NAME_WORDS: usize = 6;
const DERIVED_NAME_CHARS: usize = 40;
/// Words the API routes already use under `/api/projects/`.
const RESERVED_IDS: [&str; 3] = ["check", "deleted", "new"];

/// The domain choices of the create flow (F130), including consumer booking apps.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum ProjectDomain {
    Dashboard,
    Engineering,
    Control,
    Finance,
    Booking,
}

impl ProjectDomain {
    /// The words the choice cards use.
    pub const fn label(self) -> &'static str {
        match self {
            ProjectDomain::Dashboard => "Dashboard",
            ProjectDomain::Engineering => "Engineering",
            ProjectDomain::Control => "Project control",
            ProjectDomain::Finance => "Finance and stock",
            ProjectDomain::Booking => "Consumer booking",
        }
    }
}

/// Body of `POST /api/projects/check`: what the create dialog holds.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CheckProjectRequest {
    pub domain: ProjectDomain,
    pub idea: String,
}

/// A create request that passed the rules, with the name taken from the idea.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ProjectDraft {
    pub name: String,
    pub idea: String,
}

/// Body of `POST /api/projects/{id}/init`, sent after the engine has the project.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct InitProjectRequest {
    pub name: String,
    /// Left out for a project the engine already had: nobody chose a domain.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub domain: Option<ProjectDomain>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub idea: Option<String>,
}

/// One real project as Spekin keeps it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ProjectRecord {
    /// The engine's project id: the URL segment (`/p/<id>/...`).
    pub id: String,
    pub project: Project,
    /// The eight stages in header order.
    pub stages: Vec<Stage>,
    /// `None` for a project the engine already had before Spekin saw it.
    pub domain: Option<ProjectDomain>,
    pub idea: String,
    /// UTC Unix seconds.
    #[ts(type = "number")]
    pub created_at: Timestamp,
    /// Optional linked folder id (`/api/links/{link_id}`) attached to this own project (S60).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub link_id: Option<String>,
}

/// Body of `PUT /api/projects/{id}/link`: attach or detach a linked folder on an own project (S60).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LinkProjectFolderRequest {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub link_id: Option<String>,
}

impl ProjectRecord {
    /// The live deletion entry a new project starts with (F134).
    pub fn new_entry(&self) -> ProjectEntry {
        ProjectEntry::new(
            self.id.clone(),
            self.project.clone(),
            Vec::new(),
            self.created_at,
        )
    }
}

/// One row of `GET /api/projects`: the record plus where it stands with deletion.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LiveProjectView {
    pub record: ProjectRecord,
    pub deleted: bool,
    /// Whole days left to restore a deleted project; 0 for a live one.
    #[ts(type = "number")]
    pub days_left: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum LiveProjectError {
    #[error("the idea needs at least {min} characters")]
    IdeaTooShort { min: usize },
    #[error("the idea can hold at most {max} characters")]
    IdeaTooLong { max: usize },
    #[error("a project needs a name")]
    NameRequired,
    #[error("that is not a project id")]
    InvalidId,
}

impl LiveProjectError {
    /// The stable machine code the API answers with.
    pub const fn code(&self) -> &'static str {
        match self {
            LiveProjectError::IdeaTooShort { .. } => "idea_too_short",
            LiveProjectError::IdeaTooLong { .. } => "idea_too_long",
            LiveProjectError::NameRequired => "name_required",
            LiveProjectError::InvalidId => "invalid_project_id",
        }
    }
}

/// Whether a string can be an engine project id Spekin stores: the engine's own
/// alphabet, never a leading dot (so it is never a hidden or parent folder), and
/// not a word the API routes use.
pub fn is_project_id(id: &str) -> bool {
    (1..=ID_MAX_BYTES).contains(&id.len())
        && !id.starts_with('.')
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
        && !RESERVED_IDS.contains(&id)
}

/// The idea, trimmed, if it is long enough and not too long.
fn checked_idea(idea: &str) -> Result<&str, LiveProjectError> {
    let idea = idea.trim();
    match idea.chars().count() {
        n if n < IDEA_MIN_CHARS => Err(LiveProjectError::IdeaTooShort {
            min: IDEA_MIN_CHARS,
        }),
        n if n > IDEA_MAX_CHARS => Err(LiveProjectError::IdeaTooLong {
            max: IDEA_MAX_CHARS,
        }),
        _ => Ok(idea),
    }
}

/// Validate the create dialog's input and name the project, before the engine is asked
/// to create anything.
pub fn check_project(request: &CheckProjectRequest) -> Result<ProjectDraft, LiveProjectError> {
    let idea = checked_idea(&request.idea)?;
    Ok(ProjectDraft {
        name: name_from_idea(idea),
        idea: idea.to_owned(),
    })
}

/// Spekin's record for an engine project. With a domain this is a project made in
/// Spekin, so its idea must pass the rules; without one it is adopted as it is.
pub fn new_project_record(
    id: &str,
    request: &InitProjectRequest,
    now: Timestamp,
) -> Result<ProjectRecord, LiveProjectError> {
    if !is_project_id(id) {
        return Err(LiveProjectError::InvalidId);
    }
    let one_line: String = request
        .name
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    let name: String = one_line.trim().chars().take(NAME_MAX_CHARS).collect();
    if name.is_empty() {
        return Err(LiveProjectError::NameRequired);
    }
    let given = request.idea.as_deref().unwrap_or_default();
    let idea = match request.domain {
        Some(_) => checked_idea(given)?.to_owned(),
        None => given.trim().chars().take(IDEA_MAX_CHARS).collect(),
    };
    Ok(ProjectRecord {
        id: id.to_owned(),
        project: Project {
            name,
            product: request
                .domain
                .map_or_else(String::new, |d| d.label().to_owned()),
            // Nothing is invented: there is no increment, accepted spec or signed-in
            // person yet.
            increment: String::new(),
            spec: String::new(),
            user: String::new(),
            initials: String::new(),
        },
        stages: new_stages(),
        domain: request.domain,
        idea,
        created_at: now,
        link_id: None,
    })
}

/// The first words of the idea's first line, without trailing punctuation.
fn name_from_idea(idea: &str) -> String {
    let line = idea.lines().next().unwrap_or_default();
    let mut name = String::new();
    for word in line
        .split(|c: char| c.is_whitespace() || c.is_control())
        .filter(|w| !w.is_empty())
        .take(DERIVED_NAME_WORDS)
    {
        let next = name.chars().count() + word.chars().count() + usize::from(!name.is_empty());
        if next > DERIVED_NAME_CHARS && !name.is_empty() {
            break;
        }
        if !name.is_empty() {
            name.push(' ');
        }
        name.extend(word.chars().take(DERIVED_NAME_CHARS));
        // A sentence end closes the name.
        if word.ends_with(['.', '!', '?', ':', ';']) {
            break;
        }
    }
    let name = name.trim_end_matches(|c: char| c.is_ascii_punctuation() || c == ' ');
    let mut chars = name.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().chain(chars).collect(),
        None => "Untitled project".to_owned(),
    }
}

/// The eight stages of a project nobody has worked on yet.
fn new_stages() -> Vec<Stage> {
    StageId::ALL
        .iter()
        .enumerate()
        .map(|(i, &id)| Stage {
            id,
            n: format!("{:02}", i + 1),
            name: match id {
                StageId::Planning => "Planning",
                StageId::Spec => "Specification",
                StageId::Design => "Design",
                StageId::Frontend => "Frontend",
                StageId::Backend => "Backend",
                StageId::Integration => "Integration",
                StageId::Testing => "Testing",
                StageId::Deploy => "Deployment",
            }
            .to_owned(),
            st: StageTone::Ring,
            text: "Not started".to_owned(),
        })
        .collect()
}

/// The state of a project nobody has worked on yet: nothing proposed, nothing spent.
/// The caps are the ones S36 draws.
pub fn new_project_state() -> ProjectState {
    ProjectState {
        version: 1,
        proposals: BTreeMap::new(),
        rejections: Vec::new(),
        ledger: Ledger::new(LedgerCaps {
            per_run: 60,
            project: 5000,
            person: 5000,
            concurrency: 2,
        }),
        board: BoardSnapshot {
            board_id: "design".to_owned(),
            items: Vec::new(),
        },
        handoff_revisions: Vec::new(),
        required_inputs: Vec::new(),
        audit: AuditLog::new(),
        audit_head: GENESIS_HASH.to_owned(),
    }
}
