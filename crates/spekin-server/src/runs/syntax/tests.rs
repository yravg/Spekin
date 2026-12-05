//! OD-B16: the syntax check against the daemon's answers (`runs/golden/syntax.json`, written by
//! `node tools/parity/syntax-golden.mjs --write`). The parsers' answers are replayed from
//! `runs/golden/syntax_tape.json`; `SPEKIN_SYNTAX_TAPE=write` asks the daemon's parsers instead
//! (node and OpenDesign's daemon build needed) and writes the tape again.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde_json::Value;

use super::oracle::{NodeOracle, Oracle, TapeOracle};
use super::{Clock, FinalizeInput, finalize};

struct Counters {
    wall: f64,
    mono: f64,
}

impl Clock for Counters {
    fn wall(&mut self) -> f64 {
        let now = self.wall;
        self.wall += 1.0;
        now
    }
    fn monotonic(&mut self) -> f64 {
        let now = self.mono;
        self.mono += 1.0;
        now
    }
}

fn golden_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("src/runs/golden")
}

fn build(dir: &Path, files: &serde_json::Map<String, Value>) {
    for (path, text) in files {
        let file = dir.join(path);
        std::fs::create_dir_all(file.parent().unwrap_or(dir)).unwrap_or_default();
        match text {
            Value::String(text) => std::fs::write(&file, text).unwrap_or_default(),
            Value::Object(link) => {
                #[cfg(unix)]
                if let Some(to) = link.get("link").and_then(Value::as_str) {
                    let _ = std::os::unix::fs::symlink(to, &file);
                }
                #[cfg(not(unix))]
                let _ = link;
            }
            _ => {}
        }
    }
}

#[test]
fn the_syntax_check_answers_as_the_daemon() {
    let golden: Vec<Value> = serde_json::from_str(
        &std::fs::read_to_string(golden_dir().join("syntax.json")).unwrap_or_default(),
    )
    .unwrap_or_default();
    assert!(golden.len() >= 40, "golden cases missing");
    let tape_path = golden_dir().join("syntax_tape.json");
    let tape: BTreeMap<String, Value> = std::fs::read_to_string(&tape_path)
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default();
    let record = std::env::var("SPEKIN_SYNTAX_TAPE").as_deref() == Ok("write");
    let od_root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../vendor/open-design");
    let mut live = NodeOracle::new(PathBuf::from("node"), &od_root);
    let mut oracle = TapeOracle {
        tape: if record { BTreeMap::new() } else { tape },
        live: if record {
            Some(&mut live as &mut dyn Oracle)
        } else {
            None
        },
        misses: 0,
    };
    let mut failures = Vec::new();
    for case in &golden {
        let name = case["name"].as_str().unwrap_or_default();
        let temp = tempfile::tempdir().unwrap_or_else(|_| unreachable!());
        let project = temp.path().join("meranti-yard");
        std::fs::create_dir_all(&project).unwrap_or_default();
        if let Some(files) = case["files"].as_object() {
            build(&project, files);
        }
        let related: Vec<String> = case["related"]
            .as_array()
            .map(|r| {
                r.iter()
                    .filter_map(|v| v.as_str().map(str::to_owned))
                    .collect()
            })
            .unwrap_or_default();
        let mut clock = Counters {
            wall: 1_700_000_000_000.0,
            mono: 0.0,
        };
        let outcome = finalize(
            &FinalizeInput {
                artifact_kind: case["kind"].as_str(),
                project_root: &project,
                entry_file: case["entry"].as_str(),
                related_paths: &related,
                process_tree_quiescent: case["quiescent"].as_bool().unwrap_or(true),
                previous_metrics: None,
            },
            &mut oracle,
            &mut clock,
        );
        let expect = &case["expect"];
        let (action, validation) = match &outcome {
            None => ("skip", None),
            Some(o) => (o.action, Some(o.validation.stringify())),
        };
        if action != expect["action"].as_str().unwrap_or_default() {
            failures.push(format!("{name}: action {action}"));
            continue;
        }
        if validation.as_deref() != expect["validation"].as_str() {
            failures.push(format!(
                "{name}: validation\n  rust   {}\n  daemon {}",
                validation.unwrap_or_default(),
                expect["validation"].as_str().unwrap_or_default()
            ));
        }
        if let Some(o) = &outcome
            && o.action == "warn"
        {
            let same = o.location.as_deref() == expect["location"].as_str()
                && o.reason == expect["reason"].as_str()
                && o.refusal == expect["refusal"].as_str();
            if !same {
                failures.push(format!(
                    "{name}: warning {:?} {:?} {:?}",
                    o.location, o.reason, o.refusal
                ));
            }
        }
        if let Some(files) = case["files"].as_object() {
            for (path, before) in files {
                let Some(before) = before.as_str() else {
                    continue;
                };
                let now = std::fs::read_to_string(project.join(path)).unwrap_or_default();
                let want = expect["changed"][path].as_str().unwrap_or(before);
                if now != want {
                    failures.push(format!(
                        "{name}: {path} after\n  rust   {now:?}\n  daemon {want:?}"
                    ));
                }
            }
        }
    }
    if record {
        let text = serde_json::to_string_pretty(&oracle.tape).unwrap_or_default();
        std::fs::write(&tape_path, text + "\n").unwrap_or_default();
    }
    assert!(
        failures.is_empty(),
        "{} of {} cases differ:\n{}",
        failures.len(),
        golden.len(),
        failures.join("\n")
    );
}

#[test]
fn the_delivery_window_is_frozen_at_the_terminal_time() {
    use crate::runs::js::Js;
    let metrics = Js::obj()
        .with("checkCount", 2.0)
        .with("firstRepairableAtMs", 100.0);
    let out = super::record_delivery(&metrics, 160.0);
    assert_eq!(
        out.stringify(),
        r#"{"checkCount":2,"firstRepairableAtMs":100,"repairToDeliveryDurationMs":60,"repairToTerminalDurationMs":60}"#
    );
    let none = Js::obj().with("checkCount", 1.0);
    assert_eq!(
        super::record_delivery(&none, 5.0).stringify(),
        r#"{"checkCount":1}"#
    );
    assert!(super::finalizer_enabled(None));
    assert!(super::finalizer_enabled(Some("yes")));
    assert!(!super::finalizer_enabled(Some(" Off ")));
}

#[test]
fn without_the_parsers_the_check_is_an_internal_error_not_a_failed_run() {
    let temp = tempfile::tempdir().unwrap_or_else(|_| unreachable!());
    std::fs::write(
        temp.path().join("index.html"),
        "<!doctype html><p>Meranti Yard</p>",
    )
    .unwrap_or_default();
    let mut oracle = NodeOracle::new(PathBuf::from("/nonexistent/node"), temp.path());
    let mut clock = Counters {
        wall: 1_700_000_000_000.0,
        mono: 0.0,
    };
    let outcome = finalize(
        &FinalizeInput {
            artifact_kind: Some("html"),
            project_root: temp.path(),
            entry_file: Some("index.html"),
            related_paths: &[],
            process_tree_quiescent: true,
            previous_metrics: None,
        },
        &mut oracle,
        &mut clock,
    )
    .unwrap_or_else(|| unreachable!());
    assert_eq!(outcome.action, "warn");
    assert_eq!(outcome.reason, Some("internal_error"));
    let event = super::diagnostic_event(&outcome.validation);
    assert_eq!(
        outcome.validation.stringify(),
        r#"{"schema":"open-design.deliverable-syntax-tool/v1","source":"run_finalizer","status":"incomplete","reason":"internal_error","checkedAt":1700000000001,"finalization":{"summaryVersion":1,"initialStatus":"incomplete","repairEngine":"host-safe-fixer@2","stagedPatchCount":0,"committedPatchCount":0,"committedRepairRules":[],"action":"warn","reason":"internal_error"}}"#
    );
    assert_eq!(
        event.stringify(),
        r#"{"type":"deliverable_syntax_validation","source":"run_finalizer","status":"incomplete","checker":null,"candidateHash":null,"checkedFileCount":0,"checkCount":null,"checkerDurationMs":null,"repairableCheckCount":null,"repairExecutor":null,"repairDurationMs":null,"appliedRepairRules":[],"finalization":{"summaryVersion":1,"initialStatus":"incomplete","repairEngine":"host-safe-fixer@2","stagedPatchCount":0,"committedPatchCount":0,"committedRepairRules":[],"action":"warn","reason":"internal_error"},"safeFixProposalCount":null,"safeFixProposalDurationMs":null}"#
    );
}
