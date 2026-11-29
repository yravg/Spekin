//! RA-1: creating a real project (S27 create flow). Pure rules, no IO: the caller
//! passes the clock and says which ids are taken.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::{
    AuditLog, BoardSnapshot, GENESIS_HASH, Ledger, LedgerCaps, Project, ProjectEntry, ProjectState,
    Stage, StageId, StageTone,
};

/// The idea box limits S27 states ("20 to 4,000 characters"), counted in characters.
pub const IDEA_MIN_CHARS: usize = 20;
pub const IDEA_MAX_CHARS: usize = 4000;
/// The longest project name a person can type.
pub const NAME_MAX_CHARS: usize = 80;
/// The longest id (URL segment and folder name).
const ID_MAX_BYTES: usize = 48;
/// A name taken from the idea stays short: at most this many words and characters.
const DERIVED_NAME_WORDS: usize = 6;
const DERIVED_NAME_CHARS: usize = 40;
/// Words the routes already use (`/api/projects/deleted`, `/new/interview`) and the
/// sample project's id. No real project may take them.
const RESERVED_IDS: [&str; 3] = ["deleted", "new", "meranti-yard"];

/// The four domain choices of the S27 create flow (F130).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum ProjectDomain {
    Dashboard,
    Engineering,
    Control,
    Finance,
}

impl ProjectDomain {
    /// The words the S27 choice cards use.
    pub const fn label(self) -> &'static str {
        match self {
            ProjectDomain::Dashboard => "Dashboard",
            ProjectDomain::Engineering => "Engineering",
            ProjectDomain::Control => "Project control",
            ProjectDomain::Finance => "Finance and stock",
        }
    }
}

/// Request body for `POST /api/projects`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CreateProjectRequest {
    pub domain: ProjectDomain,
    pub idea: String,
    /// Left out or blank: the name comes from the idea until a pitch exists.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub name: Option<String>,
}

/// One real project as the store keeps it and `GET`/`POST /api/projects` return it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ProjectRecord {
    /// Stable id: the URL segment (`/p/<id>/...`) and the folder name on disk.
    pub id: String,
    pub project: Project,
    /// The eight stages in header order.
    pub stages: Vec<Stage>,
    /// `None` only for a project that was seeded rather than created (the sample).
    pub domain: Option<ProjectDomain>,
    pub idea: String,
    /// UTC milliseconds, strictly increasing across projects, so "newest first" is stable.
    #[ts(type = "number")]
    pub created_at: i64,
}

impl ProjectRecord {
    /// The live deletion entry a new project starts with (F134), changed at its
    /// creation second.
    pub fn new_entry(&self) -> ProjectEntry {
        ProjectEntry::new(
            self.id.clone(),
            self.project.clone(),
            Vec::new(),
            self.created_at / 1000,
        )
    }
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum CreateProjectError {
    #[error("the idea needs at least {min} characters")]
    IdeaTooShort { min: usize },
    #[error("the idea can hold at most {max} characters")]
    IdeaTooLong { max: usize },
    #[error("the name can hold at most {max} characters")]
    NameTooLong { max: usize },
    #[error("the name must be one line of text")]
    NameInvalid,
}

impl CreateProjectError {
    /// The stable machine code the API answers with.
    pub const fn code(&self) -> &'static str {
        match self {
            CreateProjectError::IdeaTooShort { .. } => "idea_too_short",
            CreateProjectError::IdeaTooLong { .. } => "idea_too_long",
            CreateProjectError::NameTooLong { .. } => "name_too_long",
            CreateProjectError::NameInvalid => "name_invalid",
        }
    }
}

/// Validate a create request and build the project. `now_ms` is the caller's clock
/// (see [`next_created_at`]); `taken` says whether an id is already in use.
pub fn new_project(
    request: &CreateProjectRequest,
    now_ms: i64,
    taken: impl Fn(&str) -> bool,
) -> Result<ProjectRecord, CreateProjectError> {
    let idea = request.idea.trim();
    let length = idea.chars().count();
    if length < IDEA_MIN_CHARS {
        return Err(CreateProjectError::IdeaTooShort {
            min: IDEA_MIN_CHARS,
        });
    }
    if length > IDEA_MAX_CHARS {
        return Err(CreateProjectError::IdeaTooLong {
            max: IDEA_MAX_CHARS,
        });
    }
    let given = request.name.as_deref().map(str::trim).unwrap_or_default();
    let name = if given.is_empty() {
        name_from_idea(idea)
    } else {
        if given.chars().any(char::is_control) {
            return Err(CreateProjectError::NameInvalid);
        }
        if given.chars().count() > NAME_MAX_CHARS {
            return Err(CreateProjectError::NameTooLong {
                max: NAME_MAX_CHARS,
            });
        }
        given.to_owned()
    };
    let id = free_id(&name, taken);
    Ok(ProjectRecord {
        id,
        project: Project {
            name,
            product: request.domain.label().to_owned(),
            increment: "Inc. 1".to_owned(),
            spec: "none".to_owned(),
            // Live mode is single-user on the owner's machine until sign-in is real.
            user: "You".to_owned(),
            initials: "Y".to_owned(),
        },
        stages: new_stages(),
        domain: Some(request.domain),
        idea: idea.to_owned(),
        created_at: now_ms,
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
    let name = name.trim_end_matches(|c: char| c.is_ascii_punctuation());
    let mut chars = name.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().chain(chars).collect(),
        None => "Untitled project".to_owned(),
    }
}

/// A lowercase `[a-z0-9-]` slug of the name, numbered until it is free.
fn free_id(name: &str, taken: impl Fn(&str) -> bool) -> String {
    let mut slug = String::new();
    for c in name.chars() {
        if c.is_ascii_alphanumeric() {
            slug.push(c.to_ascii_lowercase());
        } else if !slug.is_empty() && !slug.ends_with('-') {
            slug.push('-');
        }
        if slug.len() >= ID_MAX_BYTES {
            break;
        }
    }
    let slug = slug.trim_end_matches('-');
    let base = if slug.is_empty() { "project" } else { slug };
    let used = |id: &str| RESERVED_IDS.contains(&id) || taken(id);
    if !used(base) {
        return base.to_owned();
    }
    let mut n = 2u32;
    loop {
        let id = format!("{base}-{n}");
        if !used(&id) {
            return id;
        }
        n += 1;
    }
}

/// Whether a string is safe as a project id: the only shape [`new_project`] and the
/// sample ever use. A file store refuses anything else before it touches a path.
pub fn is_project_id(id: &str) -> bool {
    // Room for the number [`free_id`] appends to a full-length slug.
    (1..=ID_MAX_BYTES + 16).contains(&id.len())
        && !id.starts_with('-')
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// The eight stages of a project nobody has worked on yet.
fn new_stages() -> Vec<Stage> {
    StageId::ORDER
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

/// The creation time for the next project: the clock, but always later than every
/// project that already exists.
pub fn next_created_at(now_ms: i64, existing: &[ProjectRecord]) -> i64 {
    existing
        .iter()
        .map(|r| r.created_at.saturating_add(1))
        .fold(now_ms, i64::max)
}

/// The projects Projects home lists: not deleted, newest first.
pub fn live_projects(
    mut records: Vec<ProjectRecord>,
    entries: &BTreeMap<String, ProjectEntry>,
) -> Vec<ProjectRecord> {
    records.retain(|r| !entries.get(&r.id).is_some_and(ProjectEntry::is_deleted));
    records.sort_by(|a, b| b.created_at.cmp(&a.created_at).then(a.id.cmp(&b.id)));
    records
}
