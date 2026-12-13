//! OD-A7: planning artifacts of a real project. A run writes four Markdown drafts into the
//! engine's project folder; only a person accepts one, which makes its next revision. The stage bar
//! says what exists. Pure rules, no IO.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::{Revision, Stage, StageId, StageTone};

/// The largest artifact text Spekin stores as a revision.
pub const ARTIFACT_MAX_BYTES: usize = 200_000;

/// The four artifacts a planning run writes: S04 interview, S05 decision log, S06 pitch, S07 spec.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum PlanningArtifact {
    Interview,
    Decisions,
    Pitch,
    Spec,
}

impl PlanningArtifact {
    pub const ALL: [PlanningArtifact; 4] = [
        PlanningArtifact::Interview,
        PlanningArtifact::Decisions,
        PlanningArtifact::Pitch,
        PlanningArtifact::Spec,
    ];

    /// The revision key and URL segment.
    pub const fn id(self) -> &'static str {
        match self {
            PlanningArtifact::Interview => "interview",
            PlanningArtifact::Decisions => "decisions",
            PlanningArtifact::Pitch => "pitch",
            PlanningArtifact::Spec => "spec",
        }
    }

    /// The draft file in the engine's project folder.
    pub const fn file(self) -> &'static str {
        match self {
            PlanningArtifact::Interview => "interview.md",
            PlanningArtifact::Decisions => "decisions.md",
            PlanningArtifact::Pitch => "pitch.md",
            PlanningArtifact::Spec => "spec.md",
        }
    }

    pub fn from_id(id: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|a| a.id() == id)
    }
}

/// Body of `POST /api/projects/{id}/planning`: what the app sees in the engine.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PlanningReport {
    /// A planning run is going.
    pub running: bool,
    /// The artifacts whose draft file exists.
    pub drafts: Vec<PlanningArtifact>,
}

/// Body of `POST /api/projects/{id}/revisions/{artifact}/accept`, sent by a person's Accept.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AcceptArtifactRequest {
    /// The accepted revision the person was looking at; 0 when there was none.
    pub base: u32,
    /// The draft text exactly as shown.
    pub content: String,
}

/// The current accepted revision of one planning artifact.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AcceptedArtifact {
    pub artifact: PlanningArtifact,
    pub n: u32,
    pub content: String,
}

/// Answer of `GET` and `POST /api/projects/{id}/planning`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PlanningView {
    /// The eight stages in header order.
    pub stages: Vec<Stage>,
    pub accepted: Vec<AcceptedArtifact>,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum PlanningError {
    #[error("there is no text to accept")]
    Empty,
    #[error("the artifact can hold at most {max} bytes")]
    TooLong { max: usize },
    #[error("the draft was reviewed against r{base} but the artifact is at r{current}")]
    Stale { base: u32, current: u32 },
    #[error("this text is already accepted as r{n}")]
    Unchanged { n: u32 },
}

impl PlanningError {
    /// The stable machine code the API answers with.
    pub const fn code(&self) -> &'static str {
        match self {
            PlanningError::Empty => "empty_artifact",
            PlanningError::TooLong { .. } => "artifact_too_long",
            PlanningError::Stale { .. } => "stale_revision",
            PlanningError::Unchanged { .. } => "already_accepted",
        }
    }
}

/// A person accepts a draft: the next revision of that artifact, r1 for the first.
pub fn accept_artifact(
    current: Option<&Revision>,
    request: &AcceptArtifactRequest,
) -> Result<Revision, PlanningError> {
    let n = current.map_or(0, |r| r.n);
    if request.base != n {
        return Err(PlanningError::Stale {
            base: request.base,
            current: n,
        });
    }
    if request.content.trim().is_empty() {
        return Err(PlanningError::Empty);
    }
    if request.content.len() > ARTIFACT_MAX_BYTES {
        return Err(PlanningError::TooLong {
            max: ARTIFACT_MAX_BYTES,
        });
    }
    match current {
        Some(r) if r.content == request.content => Err(PlanningError::Unchanged { n }),
        Some(r) => Ok(r.next(request.content.clone())),
        None => Ok(Revision::first(request.content.clone())),
    }
}

/// The stages with Planning and Specification saying what exists. Other stages are untouched.
/// `accepted` is each accepted artifact with its revision number.
pub fn planning_stages(
    stages: &[Stage],
    report: &PlanningReport,
    accepted: &[(PlanningArtifact, u32)],
) -> Vec<Stage> {
    let revision = |a: PlanningArtifact| accepted.iter().find(|(k, _)| *k == a).map(|&(_, n)| n);
    let exists = |a: PlanningArtifact| report.drafts.contains(&a) || revision(a).is_some();
    let words = |tone: StageTone, text: &str| (tone, text.to_owned());
    let planning = if report.running {
        words(StageTone::Half, "In progress")
    } else if PlanningArtifact::ALL.iter().all(|&a| revision(a).is_some()) {
        words(StageTone::Ok, "Ready")
    } else if PlanningArtifact::ALL.iter().all(|&a| exists(a)) {
        words(StageTone::Warn, "Ready for review")
    } else if PlanningArtifact::ALL.iter().any(|&a| exists(a)) {
        words(StageTone::Half, "In progress")
    } else {
        words(StageTone::Ring, "Not started")
    };
    let spec = match revision(PlanningArtifact::Spec) {
        Some(n) => (StageTone::Ok, format!("Accepted r{n}")),
        None if exists(PlanningArtifact::Spec) => words(StageTone::Warn, "Draft to review"),
        None => words(StageTone::Ring, "Not started"),
    };
    stages
        .iter()
        .cloned()
        .map(|mut stage| {
            let next = match stage.id {
                StageId::Planning => Some(&planning),
                StageId::Spec => Some(&spec),
                _ => None,
            };
            if let Some((tone, text)) = next {
                stage.st = *tone;
                stage.text.clone_from(text);
            }
            stage
        })
        .collect()
}

/// What exists in Design, from the pages the agent drew and the frames a person accepted (audit F-02).
/// `drafted` counts the frame pages in the project folder (takes and hidden files are not frames);
/// `accepted` counts the frames with at least one accepted revision. Other stages are untouched.
pub fn design_stage(stages: &[Stage], drafted: usize, accepted: usize) -> Vec<Stage> {
    let (tone, text) = match (drafted, accepted) {
        (0, 0) => (StageTone::Ring, "Not started".to_owned()),
        (n, 0) => (StageTone::Warn, format!("{n} to review")),
        (n, a) if a < n => (StageTone::Half, format!("{a} of {n} accepted")),
        (_, a) => (StageTone::Ok, format!("{a} accepted")),
    };
    stages
        .iter()
        .cloned()
        .map(|mut stage| {
            if stage.id == StageId::Design {
                stage.st = tone;
                stage.text.clone_from(&text);
            }
            stage
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{StageId, StageTone, new_project_record};
    use PlanningArtifact::{Decisions, Interview, Pitch, Spec};

    fn stages() -> Vec<crate::Stage> {
        let request = crate::InitProjectRequest {
            name: "Steel".into(),
            domain: None,
            idea: None,
        };
        new_project_record("p-1", &request, 1).unwrap().stages
    }

    fn words(stages: &[crate::Stage], id: StageId) -> (StageTone, String) {
        let s = stages.iter().find(|s| s.id == id).unwrap();
        (s.st, s.text.clone())
    }

    fn after(
        running: bool,
        drafts: &[PlanningArtifact],
        accepted: &[(PlanningArtifact, u32)],
    ) -> Vec<crate::Stage> {
        let report = PlanningReport {
            running,
            drafts: drafts.to_vec(),
        };
        planning_stages(&stages(), &report, accepted)
    }

    #[test]
    fn the_four_artifacts_are_named_as_their_files() {
        let files: Vec<&str> = PlanningArtifact::ALL.iter().map(|a| a.file()).collect();
        assert_eq!(
            files,
            ["interview.md", "decisions.md", "pitch.md", "spec.md"]
        );
        assert_eq!(PlanningArtifact::from_id("pitch"), Some(Pitch));
        assert_eq!(PlanningArtifact::from_id("tickets"), None);
        assert_eq!(serde_json::to_value(Decisions).unwrap(), "decisions");
    }

    #[test]
    fn planning_says_where_it_stands() {
        let planning = |s: &[crate::Stage]| words(s, StageId::Planning);
        assert_eq!(
            planning(&after(false, &[], &[])),
            (StageTone::Ring, "Not started".into())
        );
        assert_eq!(
            planning(&after(true, &[], &[])),
            (StageTone::Half, "In progress".into())
        );
        assert_eq!(
            planning(&after(false, &[Interview], &[])),
            (StageTone::Half, "In progress".into())
        );
        assert_eq!(
            planning(&after(false, &PlanningArtifact::ALL, &[])),
            (StageTone::Warn, "Ready for review".into())
        );
        // A run that is rewriting them is in progress again.
        assert_eq!(
            planning(&after(true, &PlanningArtifact::ALL, &[])),
            (StageTone::Half, "In progress".into())
        );
        let all = [(Interview, 1), (Decisions, 1), (Pitch, 2), (Spec, 1)];
        assert_eq!(
            planning(&after(false, &PlanningArtifact::ALL, &all)),
            (StageTone::Ok, "Ready".into())
        );
        // An accepted artifact counts even when its file is gone.
        assert_eq!(
            planning(&after(false, &[], &[(Pitch, 1)])),
            (StageTone::Half, "In progress".into())
        );
    }

    #[test]
    fn specification_follows_the_spec_artifact_only() {
        let spec = |s: &[crate::Stage]| words(s, StageId::Spec);
        assert_eq!(
            spec(&after(true, &[Interview], &[])),
            (StageTone::Ring, "Not started".into())
        );
        assert_eq!(
            spec(&after(false, &[Spec], &[])),
            (StageTone::Warn, "Draft to review".into())
        );
        assert_eq!(
            spec(&after(false, &[Spec], &[(Spec, 3)])),
            (StageTone::Ok, "Accepted r3".into())
        );
    }

    #[test]
    fn the_other_stages_are_left_alone() {
        let before = stages();
        let next = after(true, &PlanningArtifact::ALL, &[(Spec, 1)]);
        assert_eq!(next.len(), before.len());
        assert_eq!(&next[2..], &before[2..]);
    }

    fn request(base: u32, content: &str) -> AcceptArtifactRequest {
        AcceptArtifactRequest {
            base,
            content: content.into(),
        }
    }

    #[test]
    fn accepting_makes_r1_and_then_the_next_revision() {
        let r1 = accept_artifact(None, &request(0, "# Pitch")).unwrap();
        assert_eq!((r1.n, r1.content.as_str()), (1, "# Pitch"));
        let r2 = accept_artifact(Some(&r1), &request(1, "# Pitch v2")).unwrap();
        assert_eq!((r2.n, r2.content.as_str()), (2, "# Pitch v2"));
    }

    #[test]
    fn a_stale_base_an_empty_text_a_huge_one_and_no_change_are_refused() {
        let r1 = Revision::first("a");
        assert_eq!(
            accept_artifact(Some(&r1), &request(0, "b")),
            Err(PlanningError::Stale {
                base: 0,
                current: 1
            })
        );
        assert_eq!(
            accept_artifact(None, &request(1, "b")),
            Err(PlanningError::Stale {
                base: 1,
                current: 0
            })
        );
        assert_eq!(
            accept_artifact(None, &request(0, "  \n ")),
            Err(PlanningError::Empty)
        );
        assert_eq!(
            accept_artifact(None, &request(0, &"x".repeat(ARTIFACT_MAX_BYTES + 1))),
            Err(PlanningError::TooLong {
                max: ARTIFACT_MAX_BYTES
            })
        );
        assert_eq!(
            accept_artifact(Some(&r1), &request(1, "a")),
            Err(PlanningError::Unchanged { n: 1 })
        );
        assert_eq!(PlanningError::Empty.code(), "empty_artifact");
    }

    #[test]
    fn design_says_what_was_drawn_and_accepted() {
        let at = |d: usize, a: usize| {
            design_stage(&stages(), d, a)
                .into_iter()
                .find(|s| s.id == StageId::Design)
                .map(|s| (s.st, s.text))
                .unwrap()
        };
        assert_eq!(at(0, 0), (StageTone::Ring, "Not started".into()));
        assert_eq!(at(1, 0), (StageTone::Warn, "1 to review".into()));
        assert_eq!(at(3, 1), (StageTone::Half, "1 of 3 accepted".into()));
        assert_eq!(at(2, 2), (StageTone::Ok, "2 accepted".into()));
        // A frame accepted and then deleted from the folder still counts as accepted work.
        assert_eq!(at(0, 1), (StageTone::Ok, "1 accepted".into()));
        let before = stages();
        let after = design_stage(&before, 4, 1);
        for (a, b) in after.iter().zip(before.iter()) {
            if a.id != StageId::Design {
                assert_eq!(a, b);
            }
        }
    }
}
