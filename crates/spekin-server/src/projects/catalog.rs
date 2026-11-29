//! What a new project is checked against, copied from the engine as data (`catalog.json`,
//! written by `tools/parity/project-catalog.mjs`; do not edit by hand).

use std::collections::{BTreeMap, BTreeSet};
use std::sync::OnceLock;

use serde::Deserialize;

/// A scenario plugin a project can be bound to by default.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Scenario {
    /// Inputs it cannot run without (required, with no default).
    pub required_inputs: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Catalog {
    pub scenarios: BTreeMap<String, Scenario>,
    pub skill_aliases: BTreeMap<String, String>,
    pub skills: BTreeSet<String>,
    pub design_systems: BTreeSet<String>,
}

pub(crate) fn catalog() -> &'static Catalog {
    static CATALOG: OnceLock<Catalog> = OnceLock::new();
    CATALOG.get_or_init(|| {
        serde_json::from_str(include_str!("catalog.json")).expect("catalog.json is valid")
    })
}
