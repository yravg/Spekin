//! OD-B12: the OD Next create replayed against cases recorded from the compiled OpenDesign daemon
//! (`tools/parity/od-next-create-golden.mjs` writes `golden/od_next_create.json`).

use std::path::Path;

use serde_json::Value;

use super::js::Js;
use super::od_next_create::{
    self as create, Policy, RolloutTurn, canonical, empty_skill_package, evaluate, js_number,
    snapshot_json, strategy_binding, strategy_plugin, task_configuration, task_input_manifest,
};

fn golden() -> Value {
    serde_json::from_str(include_str!("golden/od_next_create.json")).expect("golden JSON")
}

/// The golden as JavaScript reads it (key order kept), for the values compared.
fn ordered() -> Js {
    Js::parse(include_str!("golden/od_next_create.json")).expect("golden JSON")
}

fn at<'a>(value: &'a Js, path: &[&str], index: usize) -> &'a Js {
    let list = path.iter().fold(value, |v, k| v.get(k).expect("key"));
    &list.as_array().expect("list")[index]
}

#[test]
fn rollout_policy_and_decisions_match_the_daemon() {
    let g = golden();
    let o = ordered();
    let mut decisions = 0;
    for (i, case) in g["rollout"].as_array().expect("cases").iter().enumerate() {
        let recorded = at(&o, &["rollout"], i);
        let env = case["env"].as_object().expect("env").clone();
        let policy =
            Policy::from_env(&|key| env.get(key).and_then(Value::as_str).map(str::to_owned));
        assert_eq!(
            policy.to_js().stringify(),
            recorded.get("policy").expect("policy").stringify(),
            "policy for {env:?}"
        );
        for (turn, want) in g["turns"].as_array().expect("turns").iter().zip(
            recorded
                .get("decisions")
                .and_then(Js::as_array)
                .expect("decisions"),
        ) {
            let got = evaluate(
                &policy,
                &RolloutTurn {
                    identity: turn["identity"].as_str().expect("identity"),
                    task_type: turn["taskType"].as_str(),
                    agent: turn["agentId"].as_str(),
                    source_kind: turn["sourceKind"].as_str(),
                    applicability: turn["routeApplicability"].as_str().expect("route"),
                },
            );
            assert_eq!(
                got.stringify(),
                want.stringify(),
                "decision for {env:?} and {turn}"
            );
            decisions += 1;
        }
    }
    assert!(decisions >= 200, "{decisions} decisions");
}

#[test]
fn js_number_reads_as_javascript_does() {
    for (text, want) in [
        ("", 0.0),
        (" 50 ", 50.0),
        ("1e1", 10.0),
        ("0x10", 16.0),
        ("0b11", 3.0),
        (".5", 0.5),
        ("5.", 5.0),
        ("+20", 20.0),
        ("-5", -5.0),
    ] {
        assert!((js_number(text) - want).abs() < f64::EPSILON, "{text:?}");
    }
    for text in ["abc", "inf", "1_0", "0x", "1e", "+-1", "."] {
        assert!(js_number(text).is_nan(), "{text:?}");
    }
    assert!(js_number("Infinity").is_infinite());
}

/// The made-up plugin of the golden, under `root` as the checkout.
fn fixture(root: &Path, files: &serde_json::Map<String, Value>) {
    let folder = root.join("plugins/_official/scenarios/od-next-strategy");
    for (rel, text) in files {
        let path = folder.join(rel);
        std::fs::create_dir_all(path.parent().expect("parent")).expect("mkdir");
        std::fs::write(path, text.as_str().expect("text")).expect("write");
    }
}

#[test]
fn strategy_binding_and_applied_snapshot_match_the_daemon() {
    let g = golden();
    let dir = tempfile::tempdir().expect("temp");
    fixture(dir.path(), g["plugin"]["files"].as_object().expect("files"));
    let plugin = strategy_plugin(dir.path()).expect("plugin");
    let o = ordered();
    let cases = g["plugin"]["cases"].as_array().expect("cases");
    assert_eq!(cases.len(), 6);
    for (i, case) in cases.iter().enumerate() {
        let recorded = at(&o, &["plugin", "cases"], i);
        let task_type = case["taskType"].as_str().expect("task type");
        let binding = strategy_binding(&plugin, task_type).expect("binding");
        assert_eq!(
            binding.stringify(),
            recorded.get("binding").expect("binding").stringify(),
            "{task_type}"
        );
        let applied = create::apply(&plugin, &binding).expect("apply");
        let want = Js::parse(case["snapshot"].as_str().expect("snapshot")).expect("JSON");
        let got = snapshot_json(
            &applied,
            "00000000-0000-4000-8000-000000000012",
            1_796_400_000_000.0,
        );
        // The daemon's apply orders the snapshot differently from the row read back; values here,
        // the order of the message copy in run-start-golden.mjs.
        assert_eq!(
            canonical(&got).stringify(),
            canonical(&want).stringify(),
            "{task_type}"
        );
        if let Some(paths) = case["resources"].as_array() {
            let resources = create::task_resources(&plugin, &binding).expect("resources");
            let got: Vec<&str> = resources.iter().map(|(p, _)| p.as_str()).collect();
            let want: Vec<&str> = paths.iter().filter_map(Value::as_str).collect();
            assert_eq!(got, want, "{task_type}");
        }
    }
}

#[test]
fn strategy_drift_and_links_are_refused() {
    let g = golden();
    let dir = tempfile::tempdir().expect("temp");
    fixture(dir.path(), g["plugin"]["files"].as_object().expect("files"));
    let plugin = strategy_plugin(dir.path()).expect("plugin");
    let binding = strategy_binding(&plugin, "discovery").expect("binding");
    let core = dir
        .path()
        .join("plugins/_official/scenarios/od-next-strategy/assets/core-system-prompt.md");
    std::fs::write(&core, "changed").expect("write");
    assert!(create::task_resources(&plugin, &binding).is_err());
    assert_ne!(
        strategy_binding(&plugin, "discovery")
            .expect("binding")
            .stringify(),
        binding.stringify()
    );
    #[cfg(unix)]
    {
        std::fs::remove_file(&core).expect("rm");
        std::os::unix::fs::symlink(dir.path().join("elsewhere.md"), &core).expect("link");
        assert!(strategy_binding(&plugin, "discovery").is_err());
    }
    assert!(strategy_binding(&plugin, "webgl").is_err());
}

#[test]
fn task_input_manifests_match_the_daemon() {
    let g = golden();
    let mut compared = 0;
    for case in g["manifests"].as_array().expect("manifests") {
        let configuration = match task_configuration(
            "discovery",
            case["locale"].as_str(),
            case["model"].as_str(),
        ) {
            Ok(c) => c,
            // Locales this port does not canonicalise exactly are left to the daemon (OD-B11).
            Err(reason) => {
                assert!(reason.contains("locale"), "{reason}");
                continue;
            }
        };
        let manifest = task_input_manifest(
            case["taskExecutionId"].as_str().expect("id"),
            &configuration,
        );
        assert_eq!(
            manifest,
            case["manifest"].as_str().expect("manifest"),
            "{case}"
        );
        let sha = format!(
            "{:x}",
            <sha2::Sha256 as sha2::Digest>::digest(manifest.as_bytes())
        );
        assert_eq!(sha, case["manifestSha256"].as_str().expect("sha"));
        compared += 1;
    }
    assert!(compared >= 30, "{compared} manifests compared");
}

#[test]
fn an_empty_skill_package_is_the_daemons() {
    let (identity, payload) = empty_skill_package();
    // Recorded from a daemon OD Next turn with nothing selected (strategy_task_frozen_skill_packages).
    assert_eq!(
        identity,
        "sha256:15f9e3efda315b5a959979e110daf95ab3fe45beaeed85d601613416e9052b11"
    );
    assert_eq!(
        payload,
        r#"{"identity":"sha256:15f9e3efda315b5a959979e110daf95ab3fe45beaeed85d601613416e9052b11","schema":"open-design.od-next-frozen-skill-package/v1","selections":[]}"#
    );
}

#[test]
fn shells_are_staged_without_replacing_what_is_not_ours() {
    let dir = tempfile::tempdir().expect("temp");
    let resources = vec![
        (
            "./assets/task-profiles/prototype.md".to_owned(),
            "not a shell".to_owned(),
        ),
        (
            "./assets/task-profiles/prototype/device-frames/iphone.html".to_owned(),
            "<!-- iphone -->".to_owned(),
        ),
        (
            "./assets/task-profiles/prototype/layout.css".to_owned(),
            "/* layout */".to_owned(),
        ),
    ];
    let fresh = create::fresh_shells(&resources);
    let first = create::stage_shells(dir.path(), &resources).expect("stage");
    assert_eq!(
        first.staged,
        [".od-frames/iphone.html", ".od-frames/layout.css"]
    );
    assert_eq!(first.files, fresh.files);
    let control =
        std::fs::read_to_string(dir.path().join(".od-frames/.od-next-device-frames.json"))
            .expect("control");
    assert!(control.starts_with("{\n  \"schema\": \"open-design.od-next-device-frames/v1\",\n  \"files\": {\n    \"iphone.html\": \""));
    assert!(control.ends_with("\"\n  }\n}\n"));
    // The user's edit makes the shell theirs: left alone, and it leaves the record.
    std::fs::write(dir.path().join(".od-frames/iphone.html"), "mine").expect("edit");
    let second = create::stage_shells(dir.path(), &resources).expect("stage");
    assert_eq!(second.skipped, [".od-frames/iphone.html"]);
    assert_eq!(
        std::fs::read_to_string(dir.path().join(".od-frames/iphone.html")).expect("read"),
        "mine"
    );
    // A control file that is not ours: nothing is written.
    std::fs::write(
        dir.path().join(".od-frames/.od-next-device-frames.json"),
        "{}",
    )
    .expect("foreign");
    let third = create::stage_shells(dir.path(), &resources).expect("stage");
    assert!(third.staged.is_empty());
    assert_eq!(third.skipped.len(), 3);
}
