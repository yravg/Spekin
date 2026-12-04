//! The compiled daemon as oracle: `golden/prompt.json` (tools/parity/prompt-golden.mjs).

use serde_json::Value;

use super::*;

const GOLDEN: &str = include_str!("../golden/prompt.json");

fn golden() -> Value {
    serde_json::from_str(GOLDEN).expect("golden/prompt.json")
}

fn entries(value: &Value) -> Vec<Entry> {
    value
        .as_array()
        .expect("entries")
        .iter()
        .map(Entry::from_value)
        .collect()
}

#[test]
fn every_recorded_turn_composes_to_the_daemons_bytes_telemetry_and_cache() {
    let golden = golden();
    let cases = golden["cases"].as_array().expect("cases");
    assert!(cases.len() >= 30, "{} cases", cases.len());
    let mut resumed = 0;
    for case in cases {
        let name = case["name"].as_str().unwrap_or_default();
        let i = &case["input"];
        let s = |key: &str| i[key].as_str().unwrap_or_default();
        let (files, folders) = (entries(&i["files"]), entries(&i["folders"]));
        let resume = match i["resume"]["stored"].as_str() {
            None => None,
            Some(stored) => {
                resumed += 1;
                let current = compose(&Input {
                    locale: i["locale"].as_str(),
                    user_instructions: s("userInstructions"),
                    daemon_url: s("daemonUrl"),
                    tool_token: i["toolToken"].as_bool().unwrap_or_default(),
                    done_key: s("doneKey"),
                    cwd: i["cwd"].as_str(),
                    files: &files,
                    folders: &folders,
                    message: s("message"),
                    current_prompt: s("currentPrompt"),
                    resume: None,
                })
                .stable_hash;
                Some(Resume {
                    stored_hash: (stored == "same").then_some(current),
                })
            }
        };
        let composed = compose(&Input {
            locale: i["locale"].as_str(),
            user_instructions: s("userInstructions"),
            daemon_url: s("daemonUrl"),
            tool_token: i["toolToken"].as_bool().unwrap_or_default(),
            done_key: s("doneKey"),
            cwd: i["cwd"].as_str(),
            files: &files,
            folders: &folders,
            message: s("message"),
            current_prompt: s("currentPrompt"),
            resume,
        });
        assert_eq!(
            composed.prompt,
            case["composedPrompt"].as_str().unwrap_or_default(),
            "{name}: prompt"
        );
        assert_eq!(
            composed.telemetry.stringify(),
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
            "{name}: stable hash"
        );
    }
    assert!(resumed >= 3, "{resumed} resumed turns");
}

#[test]
fn redaction_is_the_daemons_on_every_recorded_text() {
    let golden = golden();
    let redactions = golden["redactions"].as_array().expect("redactions");
    assert!(redactions.len() >= 50);
    for pair in redactions {
        let (text, want) = (
            pair[0].as_str().unwrap_or_default(),
            pair[1].as_str().unwrap_or_default(),
        );
        assert_eq!(redact::redact_prompt_text(text), want, "redacting {text:?}");
    }
}

#[test]
fn a_text_the_daemon_reads_a_signal_in_is_always_one_left_to_it() {
    let golden = golden();
    let signals = golden["signals"].as_array().expect("signals");
    let mut daemon = 0;
    for s in signals {
        let text = s["text"].as_str().unwrap_or_default();
        let any = ["deck", "media", "platform"]
            .iter()
            .any(|k| s[*k].as_bool() == Some(true))
            || !s["devicePlatform"].is_null();
        if any {
            daemon += 1;
            assert!(may_signal(text), "the daemon reads a signal in {text:?}");
        }
    }
    assert!(daemon >= 20, "{daemon} texts with a signal");
    assert!(!may_signal("Make a gate log page"));
}

#[test]
fn the_tool_token_changes_one_line_only() {
    let with = runtime_tool_prompt("http://127.0.0.1:9422", true);
    let without = runtime_tool_prompt("http://127.0.0.1:9422", false);
    let differ = with
        .lines()
        .zip(without.lines())
        .filter(|(a, b)| a != b)
        .count();
    assert_eq!((with.lines().count(), differ), (without.lines().count(), 1));
    assert!(without.contains("`OD_TOOL_TOKEN` is not available"));
}

#[test]
fn form_answers_are_recognised_as_the_daemon_writes_them() {
    assert!(may_be_form_answers("[form answers — discovery]\n- a: b"));
    assert!(may_be_form_answers("  [Form Answers]"));
    assert!(!may_be_form_answers("Make a gate log page"));
}
