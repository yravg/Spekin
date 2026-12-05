//! OD-B11: the OD Next request bundle against the compiled daemon: `golden/od_next.json` (glued from
//! the daemon's own functions, checked against real turns) and a real first turn the daemon composed
//! (`tests/fixtures/od-b11-daemon-bundle.json`), both written by `tools/parity/prompt-golden.mjs`.

use serde_json::Value;

use super::od_next::{Input, compose, compose_with_system_prompt};
use crate::runs::js::Js;

const GOLDEN: &str = include_str!("../golden/od_next.json");
const REAL: &str = include_str!("../../../tests/fixtures/od-b11-daemon-bundle.json");

/// Inputs the daemon composes a bundle for and this port leaves to it: locales whose canonical form
/// it does not derive (a script, a numeric region, a tag `Intl.Locale` rejects, a quote in it).
const LEFT_TO_THE_DAEMON: [&str; 4] = [
    "locale \"sr-Latn\"",
    "locale \"en-419\"",
    "locale \"x\"",
    "locale \"loc\\\"ale</od-next-context>\"",
];

/// OD-B20: what a case derives (its metadata, and when it has signals or data, the latched signals,
/// memory, craft and connected MCP servers, checked against the daemon's derivations).
struct Extra {
    metadata: Option<Js>,
    derived: Option<super::tests::Derived>,
    mcp: String,
}

fn extra(name: &str, i: &Value, record: &Value) -> Extra {
    let derived = (record.is_object()).then(|| super::tests::derive(name, i, record));
    let mcp = derived
        .as_ref()
        .map(|d| super::mcp::directive(&d.mcp.connected))
        .unwrap_or_default();
    Extra {
        metadata: (!i["metadata"].is_null())
            .then(|| Js::parse(&i["metadata"].to_string()))
            .flatten(),
        derived,
        mcp,
    }
}

fn input<'a>(i: &'a Value, x: &'a Extra) -> Input<'a> {
    let s = |key: &str| i[key].as_str();
    Input {
        od_root: s("odRoot").unwrap_or_default(),
        locale: s("locale"),
        model: s("model"),
        user_instructions: s("userInstructions").unwrap_or_default(),
        daemon_url: s("daemonUrl").unwrap_or_default(),
        snapshot_id: s("snapshotId").unwrap_or_default(),
        done_key: s("doneKey").unwrap_or_default(),
        current_prompt: s("currentPrompt").unwrap_or_default(),
        prior_transcript: s("priorTranscript").unwrap_or_default(),
        tool_token: i["toolToken"].as_bool().unwrap_or_default(),
        metadata: x.metadata.as_ref(),
        memory_body: x.derived.as_ref().map_or("", |d| d.memory.body.as_str()),
        craft: x.derived.as_ref().and_then(|d| d.craft.as_ref()),
        connected_mcp: &x.mcp,
        attachments: s("attachments").unwrap_or_default(),
        request_input_facts: s("requestInputFacts").unwrap_or_default(),
    }
}

/// The golden keeps the long kept text of the one section as its SHA-256.
fn with_content_hashed(telemetry: &Js) -> String {
    use sha2::{Digest, Sha256};
    let Js::Obj(entries) = telemetry else {
        panic!("telemetry is an object")
    };
    let entries = entries
        .iter()
        .map(|(key, value)| match (key.as_str(), value) {
            ("sections", Js::Arr(sections)) => (
                key.clone(),
                Js::Arr(
                    sections
                        .iter()
                        .map(|section| {
                            let Js::Obj(fields) = section else {
                                panic!("a section is an object")
                            };
                            let mut out: Vec<(String, Js)> = Vec::new();
                            let mut digest = None;
                            for (k, v) in fields {
                                match (k.as_str(), v) {
                                    ("redactedContent", Js::Str(text)) => {
                                        digest =
                                            Some(format!("{:x}", Sha256::digest(text.as_bytes())));
                                    }
                                    _ => out.push((k.clone(), v.clone())),
                                }
                            }
                            if let Some(d) = digest {
                                out.push(("redactedContentSha256".into(), Js::Str(d)));
                            }
                            Js::Obj(out)
                        })
                        .collect(),
                ),
            ),
            _ => (key.clone(), value.clone()),
        })
        .collect();
    Js::Obj(entries).stringify()
}

#[test]
fn every_od_next_case_is_the_daemons_bundle_telemetry_and_cache_or_left_to_it() {
    let golden: Value = serde_json::from_str(GOLDEN).expect("golden/od_next.json");
    let prefix = golden["prefix"].as_str().expect("prefix");
    let cases = golden["cases"].as_array().expect("cases");
    assert!(cases.len() >= 60, "{} cases", cases.len());
    let (mut equal, mut refused_by_both, mut left) = (0, 0, 0);
    for case in cases {
        let name = case["name"].as_str().unwrap_or_default();
        let x = extra(name, &case["input"], &case["derived"]);
        let composed = compose_with_system_prompt(
            &input(&case["input"], &x),
            case["input"]["systemPrompt"].as_str(),
        );
        if case["refused"].is_string() {
            assert!(
                composed.is_err(),
                "{name}: the daemon refuses it, so must this"
            );
            refused_by_both += 1;
            continue;
        }
        let composed = match composed {
            Ok(c) => c,
            Err(why) if LEFT_TO_THE_DAEMON.contains(&name) => {
                left += 1;
                assert!(why.contains("locale"), "{name}: {why}");
                continue;
            }
            Err(why) => panic!("{name}: refused here ({why}) but the daemon composes it"),
        };
        let want = format!(
            "{prefix}{}",
            case["bundleTail"].as_str().unwrap_or_default()
        );
        assert_eq!(composed.prompt, want, "{name}: bundle");
        assert_eq!(
            with_content_hashed(&composed.telemetry),
            case["promptTelemetry"].as_str().unwrap_or_default(),
            "{name}: promptTelemetry"
        );
        assert_eq!(
            composed.cache.stringify(),
            case["promptCache"].as_str().unwrap_or_default(),
            "{name}: promptCache"
        );
        assert_eq!(
            composed.stable_hash,
            case["stableHash"].as_str().unwrap_or_default(),
            "{name}"
        );
        assert_eq!(
            composed.stable_sections,
            case["stableSections"].as_str().unwrap_or_default(),
            "{name}: stable sections"
        );
        equal += 1;
    }
    assert_eq!(
        left,
        LEFT_TO_THE_DAEMON.len(),
        "every input left to the daemon is listed"
    );
    assert!(
        equal >= 45 && refused_by_both >= 10,
        "{equal} equal, {refused_by_both} refused by both"
    );
}

#[test]
fn real_daemon_turns_are_composed_byte_for_byte() {
    // Real first turns of the compiled daemon, the OpenDesign checkout written as a made-up root (the
    // bundle is then the daemon's for that install). Their promptTelemetry fingerprints the real
    // paths and is not kept; run-start-golden.mjs and the OD-B11 live proof compare it on real runs.
    let real: Value = serde_json::from_str(REAL).expect("od-b11-daemon-bundle.json");
    let turns = real["turns"].as_array().expect("turns");
    assert!(turns.len() >= 4);
    for turn in turns {
        let name = turn["name"].as_str().unwrap_or_default();
        let x = extra(name, &turn["input"], &turn["derived"]);
        let composed =
            compose(&input(&turn["input"], &x)).unwrap_or_else(|why| panic!("{name}: {why}"));
        assert_eq!(
            composed.prompt,
            turn["bundle"].as_str().unwrap_or_default(),
            "{name}: bundle"
        );
        assert_eq!(
            composed.cache.to_value(),
            turn["promptCache"],
            "{name}: promptCache"
        );
    }
}

#[test]
fn xml_text_is_split_around_cdata_ends_and_refused_with_forbidden_characters() {
    let base = |prompt: &'static str| Input {
        od_root: "/opt/meranti/open-design",
        locale: None,
        model: None,
        user_instructions: "",
        daemon_url: "http://127.0.0.1:9432",
        snapshot_id: "06984999-a1ea-40b1-b7fb-c4173a01fd59",
        done_key: "74078eab350aa69b",
        current_prompt: prompt,
        prior_transcript: "",
        tool_token: true,
        metadata: None,
        memory_body: "",
        craft: None,
        connected_mcp: "",
        attachments: "",
        request_input_facts: "",
    };
    let split = compose(&base("a ]]> b\r\nc")).expect("composed").prompt;
    assert!(split.contains("<![CDATA[a ]]]]><![CDATA[> b\nc]]>"));
    for bad in ["nul \u{0} char", "\u{FFFE}", "   ", "\u{FEFF}"] {
        assert!(compose(&base(bad)).is_err(), "{bad:?}");
    }
}
