//! OD-A2: the rules for a real project Spekin keeps beside the engine's.

use spekin_core::{
    CheckProjectRequest, InitProjectRequest, LiveProjectError, ProjectDomain, StageId, StageTone,
    check_project, is_project_id, new_project_record, new_project_state,
};

const IDEA: &str = "Track steel tonnage against budget for every package, weekly.";

fn init(name: &str) -> InitProjectRequest {
    InitProjectRequest {
        name: name.to_owned(),
        domain: Some(ProjectDomain::Control),
        idea: Some(IDEA.to_owned()),
    }
}

#[test]
fn the_idea_needs_20_to_4000_characters() {
    let ask = |idea: String| {
        check_project(&CheckProjectRequest {
            domain: ProjectDomain::Dashboard,
            idea,
        })
    };
    assert_eq!(
        ask("short idea".into()),
        Err(LiveProjectError::IdeaTooShort { min: 20 })
    );
    assert_eq!(
        ask(format!("   {}   ", "x".repeat(19))),
        Err(LiveProjectError::IdeaTooShort { min: 20 })
    );
    assert!(ask("é".repeat(20)).is_ok(), "characters, not bytes");
    assert!(ask("x".repeat(4000)).is_ok());
    assert_eq!(
        ask("x".repeat(4001)),
        Err(LiveProjectError::IdeaTooLong { max: 4000 })
    );
}

#[test]
fn the_name_comes_from_the_first_words_of_the_idea() {
    let name = |idea: &str| {
        check_project(&CheckProjectRequest {
            domain: ProjectDomain::Control,
            idea: idea.to_owned(),
        })
        .expect("valid idea")
        .name
    };
    assert_eq!(name(IDEA), "Track steel tonnage against budget for");
    assert_eq!(
        name("a weekly cost report. Then more words follow here"),
        "A weekly cost report"
    );
    assert_eq!(
        name("Dashboard for the yard\nsecond line is not part of it"),
        "Dashboard for the yard"
    );
    assert_eq!(name("!!! ??? ... --- !!! ???"), "Untitled project");
    let long = name(&"abcdefghij".repeat(10));
    assert_eq!(long.chars().count(), 40);
}

#[test]
fn a_new_project_has_eight_stages_not_started_with_planning_first() {
    let record = new_project_record("5b1c-od", &init("Steel tonnage"), 1_800_000_000).expect("ok");
    assert_eq!(record.id, "5b1c-od");
    assert_eq!(record.project.name, "Steel tonnage");
    assert_eq!(record.project.product, "Project control");
    // Nothing is invented: no increment, no accepted spec, no person before sign-in exists.
    assert_eq!(record.project.increment, "");
    assert_eq!(record.project.spec, "");
    assert_eq!(record.project.user, "");
    assert_eq!(record.idea, IDEA);
    assert_eq!(record.created_at, 1_800_000_000);
    let ids: Vec<StageId> = record.stages.iter().map(|s| s.id).collect();
    assert_eq!(ids, StageId::ALL);
    assert_eq!(record.stages[0].name, "Planning");
    assert_eq!(record.stages[7].name, "Deployment");
    assert_eq!(record.stages[0].n, "01");
    assert!(
        record
            .stages
            .iter()
            .all(|s| s.st == StageTone::Ring && s.text == "Not started")
    );
}

#[test]
fn a_project_the_engine_already_had_is_adopted_without_a_domain() {
    let record = new_project_record(
        "abc",
        &InitProjectRequest {
            name: format!("  Imported\u{7}{}  ", "n".repeat(300)),
            domain: None,
            idea: Some("x".repeat(9000)),
        },
        1,
    )
    .expect("adopted");
    assert_eq!(record.domain, None);
    assert_eq!(record.project.product, "");
    assert!(record.project.name.starts_with("Imported n"));
    assert_eq!(record.project.name.chars().count(), 80);
    assert_eq!(record.idea.chars().count(), 4000);
}

#[test]
fn init_refuses_an_empty_name_a_bad_idea_and_an_unsafe_id() {
    assert_eq!(
        new_project_record("abc", &init("  \n "), 1),
        Err(LiveProjectError::NameRequired)
    );
    let mut short = init("A");
    short.idea = Some("too short".into());
    assert_eq!(
        new_project_record("abc", &short, 1),
        Err(LiveProjectError::IdeaTooShort { min: 20 })
    );
    short.idea = None;
    assert_eq!(
        new_project_record("abc", &short, 1),
        Err(LiveProjectError::IdeaTooShort { min: 20 })
    );
    for bad in [
        "",
        ".",
        "..",
        ".hidden",
        "a/b",
        "a\\b",
        "a b",
        "é",
        &"a".repeat(129),
        "deleted",
        "check",
        "new",
    ] {
        assert!(!is_project_id(bad), "{bad:?} must be refused");
        assert_eq!(
            new_project_record(bad, &init("A"), 1),
            Err(LiveProjectError::InvalidId)
        );
    }
    for good in [
        "a",
        "0f8e6b1a-2c3d-4e5f-9a0b-1c2d3e4f5a6b",
        "Brand_kit.v2",
        &"a".repeat(128),
    ] {
        assert!(is_project_id(good), "{good:?} is an engine id");
    }
}

#[test]
fn a_new_state_has_an_empty_ledger_and_its_own_audit_chain() {
    let state = new_project_state();
    let usage = state.ledger.project_usage();
    assert_eq!((usage.used, usage.reserved, usage.cap), (0, 0, 5000));
    assert!(state.proposals.is_empty());
    assert!(state.audit.is_empty());
}
