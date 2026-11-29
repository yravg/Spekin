//! RA-1: creating a real project is a core rule (validation, name from the idea,
//! stable ids, the eight stages, newest first).

use std::collections::BTreeMap;

use spekin_core::{
    CreateProjectError, CreateProjectRequest, ProjectDomain, ProjectEntry, StageId, StageTone,
    live_projects, new_project, new_project_state, next_created_at,
};

const IDEA: &str = "A cost dashboard for our yard so planners see variance every week.";

fn request(idea: &str, name: Option<&str>) -> CreateProjectRequest {
    CreateProjectRequest {
        domain: ProjectDomain::Control,
        idea: idea.to_owned(),
        name: name.map(str::to_owned),
    }
}

#[test]
fn a_new_project_has_eight_stages_not_started_and_a_name_from_the_idea() {
    let record = new_project(&request(IDEA, None), 5_000, |_| false).expect("valid");
    assert_eq!(record.project.name, "A cost dashboard for our yard");
    assert_eq!(record.id, "a-cost-dashboard-for-our-yard");
    assert_eq!(record.project.product, "Project control");
    assert_eq!(record.project.increment, "Inc. 1");
    assert_eq!(record.project.spec, "none");
    assert_eq!(record.domain, Some(ProjectDomain::Control));
    assert_eq!(record.idea, IDEA);
    assert_eq!(record.created_at, 5_000);
    let ids: Vec<_> = record.stages.iter().map(|s| s.id).collect();
    assert_eq!(ids, StageId::ORDER);
    assert!(
        record
            .stages
            .iter()
            .all(|s| s.st == StageTone::Ring && s.text == "Not started")
    );
    assert_eq!(record.stages[0].n, "01");
    assert_eq!(record.stages[1].name, "Specification");
    assert_eq!(record.stages[7].name, "Deployment");
}

#[test]
fn a_given_name_wins_and_is_trimmed() {
    let record = new_project(&request(IDEA, Some("  Yard costs  ")), 1, |_| false).expect("valid");
    assert_eq!(record.project.name, "Yard costs");
    assert_eq!(record.id, "yard-costs");
    // A blank name means "no name".
    let record = new_project(&request(IDEA, Some("   ")), 1, |_| false).expect("valid");
    assert_eq!(record.project.name, "A cost dashboard for our yard");
}

#[test]
fn the_idea_must_be_20_to_4000_characters_after_trimming() {
    let short = new_project(&request("   too short   ", None), 1, |_| false);
    assert_eq!(
        short.unwrap_err(),
        CreateProjectError::IdeaTooShort { min: 20 }
    );
    assert!(new_project(&request(&"é".repeat(20), None), 1, |_| false).is_ok());
    assert!(new_project(&request(&"é".repeat(4000), None), 1, |_| false).is_ok());
    let long = new_project(&request(&"é".repeat(4001), None), 1, |_| false);
    assert_eq!(
        long.unwrap_err(),
        CreateProjectError::IdeaTooLong { max: 4000 }
    );
}

#[test]
fn a_name_over_80_characters_or_with_control_characters_is_refused() {
    let long = "n".repeat(81);
    let out = new_project(&request(IDEA, Some(&long)), 1, |_| false);
    assert_eq!(
        out.unwrap_err(),
        CreateProjectError::NameTooLong { max: 80 }
    );
    let out = new_project(&request(IDEA, Some("bad\u{7}name")), 1, |_| false);
    assert_eq!(out.unwrap_err(), CreateProjectError::NameInvalid);
}

#[test]
fn the_idea_keeps_its_line_breaks_but_the_name_uses_the_first_line() {
    let idea = "Permit renewals tracker.\n\nIt reminds the owner 30 days before expiry.";
    let record = new_project(&request(idea, None), 1, |_| false).expect("valid");
    assert_eq!(record.project.name, "Permit renewals tracker");
    assert_eq!(record.idea, idea);
}

#[test]
fn ids_are_unique_and_never_reserved_or_path_like() {
    let taken = |id: &str| id == "yard-costs" || id == "yard-costs-2";
    let record = new_project(&request(IDEA, Some("Yard costs")), 1, taken).expect("valid");
    assert_eq!(record.id, "yard-costs-3");
    // Reserved words of the routes and the sample id are never handed out.
    for (name, id) in [
        ("Deleted", "deleted-2"),
        ("Meranti Yard", "meranti-yard-2"),
        ("New", "new-2"),
    ] {
        let record = new_project(&request(IDEA, Some(name)), 1, |_| false).expect("valid");
        assert_eq!(record.id, id);
    }
    let record = new_project(&request(IDEA, Some("../../etc")), 1, |_| false).expect("valid");
    assert_eq!(record.id, "etc");
    // A name with nothing usable in it still gets an id.
    let record = new_project(&request(IDEA, Some("項目")), 1, |_| false).expect("valid");
    assert_eq!(record.id, "project");
    let long = "very long project name ".repeat(3);
    let record = new_project(&request(IDEA, Some(long.trim())), 1, |_| false).expect("valid");
    assert!(record.id.len() <= 48, "{}", record.id);
    assert!(!record.id.ends_with('-'));
}

#[test]
fn a_fresh_state_has_no_proposals_no_usage_and_the_drawn_caps() {
    let state = new_project_state();
    assert_eq!(state.version, 1);
    assert!(state.proposals.is_empty());
    assert!(state.audit.entries().is_empty());
    let usage = state.ledger.project_usage();
    assert_eq!(usage.used, 0);
    assert_eq!(usage.cap, 5000);
}

#[test]
fn live_projects_are_newest_first_without_deleted_ones() {
    let make = |name: &str, at: i64| {
        new_project(&request(IDEA, Some(name)), at, |_| false).expect("valid")
    };
    let records = vec![make("Alpha", 10), make("Bravo", 30), make("Charlie", 20)];
    let mut entries = BTreeMap::new();
    for r in &records {
        entries.insert(
            r.id.clone(),
            ProjectEntry::new(r.id.clone(), r.project.clone(), vec![], 0),
        );
    }
    entries.get_mut("charlie").unwrap().deleted_at = Some(1);
    let ids: Vec<_> = live_projects(records, &entries)
        .into_iter()
        .map(|r| r.id)
        .collect();
    assert_eq!(ids, ["bravo", "alpha"]);
}

#[test]
fn a_new_project_is_always_newer_than_the_ones_before_it() {
    let record = new_project(&request(IDEA, None), 100, |_| false).expect("valid");
    // Same clock tick (or a clock that went back): still one later than the newest.
    assert_eq!(next_created_at(100, std::slice::from_ref(&record)), 101);
    assert_eq!(next_created_at(50, std::slice::from_ref(&record)), 101);
    assert_eq!(next_created_at(500, &[record]), 500);
    assert_eq!(next_created_at(7, &[]), 7);
}
