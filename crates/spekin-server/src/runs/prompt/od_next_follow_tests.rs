//! OD-B15: the follow-up texts replayed against the daemon's answers (`golden/od_next_follow.json`,
//! written by `tools/parity/prompt-golden.mjs`).

use serde_json::Value;

use super::super::od_next::{Input, compose};
use super::*;

fn golden() -> Value {
    serde_json::from_str(include_str!("../golden/od_next_follow.json")).expect("golden")
}

fn prefix() -> String {
    let v: Value =
        serde_json::from_str(include_str!("../golden/od_next.json")).expect("od_next golden");
    v["prefix"].as_str().expect("prefix").to_owned()
}

fn input(i: &Value) -> Input<'_> {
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
        metadata: None,
        memory_body: "",
        craft: None,
        connected_mcp: "",
        attachments: "",
        request_input_facts: "",
    }
}

fn bundle(i: &Value) -> String {
    compose(&input(i)).expect("composed").prompt
}

#[test]
fn production_turns_are_the_daemons() {
    let g = golden();
    let turns = g["turns"].as_array().expect("turns");
    assert!(turns.len() >= 8);
    for case in turns {
        let i = &case["input"];
        let index = usize::try_from(i["taskRunIndex"].as_u64().expect("index")).expect("index");
        let text = production_turn(
            i["taskExecutionId"].as_str().expect("task"),
            index,
            i["key"].as_str().expect("key"),
            i["locale"].as_str(),
        )
        .expect("turn");
        assert_eq!(text, case["text"].as_str().expect("text"), "{i}");
        let payload = request_turn_payload(&text).expect("payload");
        assert!(
            payload.ends_with(
                &host_protocol(i["key"].as_str().expect("key"), i["locale"].as_str())[2]
            )
        );
    }
}

#[test]
fn cold_production_bundles_are_the_daemons() {
    let g = golden();
    let prefix = prefix();
    for case in g["cold"].as_array().expect("cold") {
        let frozen = bundle(&case["first"]);
        let out = cold_production(
            &frozen,
            case["planningReply"].as_str().expect("plan"),
            case["productionTurn"].as_str().expect("turn"),
        )
        .expect("cold");
        assert_eq!(
            out,
            format!("{prefix}{}", case["bundleTail"].as_str().expect("tail"))
        );
        assert_eq!(sha256_hex(&out), case["sha256"].as_str().expect("sha"));
        assert_eq!(parse_bundle(&out).map(|_| ()), Ok(()));
    }
}

#[test]
fn follow_up_bundles_carry_the_prior_transcript() {
    let g = golden();
    let prefix = prefix();
    for case in g["followUps"].as_array().expect("follow-ups") {
        let out = bundle(&case["input"]);
        assert_eq!(
            out,
            format!("{prefix}{}", case["bundleTail"].as_str().expect("tail"))
        );
        assert_eq!(sha256_hex(&out), case["sha256"].as_str().expect("sha"));
    }
}

#[test]
fn resumed_deltas_are_the_daemons() {
    let g = golden();
    let cases = g["resumed"].as_array().expect("resumed");
    let mut full = 0;
    for case in cases {
        let got =
            resumed_request(&bundle(&case["current"]), &bundle(&case["previous"])).expect("parsed");
        let want = case["text"].as_str().map(str::to_owned);
        full += usize::from(want.is_none());
        assert_eq!(got, want, "{}", case["name"]);
    }
    assert!(full >= 2 && full < cases.len());
}

#[test]
fn hand_off_transcripts_are_the_daemons() {
    let g = golden();
    for case in g["transcripts"].as_array().expect("transcripts") {
        let messages = case["messages"].as_array().expect("messages");
        let said: Vec<Said<'_>> = messages
            .iter()
            .map(|m| Said {
                role: m["role"].as_str().unwrap_or_default(),
                content: m["content"].as_str().unwrap_or_default(),
                run_id: m["runId"].as_str(),
            })
            .collect();
        let task = &case["task"];
        let out = handoff_transcript(
            task["firstPrompt"].as_str().expect("first"),
            task["latestRunId"].as_str().expect("run"),
            task["inputStage"].as_str().expect("stage"),
            task["outcome"].as_str().expect("outcome"),
            &said,
        )
        .expect("transcript");
        assert_eq!(
            out,
            case["transcript"].as_str().expect("transcript"),
            "{}",
            case["name"]
        );
    }
    let refused = handoff_transcript(
        "x",
        "r",
        "request",
        "completed",
        &[Said {
            role: "assistant",
            content: "<artifact identifier=\"a\">x</artifact>",
            run_id: Some("r"),
        }],
    );
    assert!(refused.is_err());
}

#[test]
fn a_bundle_reads_back_to_its_own_bytes() {
    let g = golden();
    let first = bundle(&g["cold"][1]["first"]);
    let parsed = parse_bundle(&first).expect("parsed");
    assert_eq!(serialize(&parsed).expect("rendered"), first);
    assert!(parse_bundle(&first.replace("  <context>", " <context>")).is_err());
    assert!(parse_bundle(&format!("{first}\n")).is_err());
    assert_eq!(
        first_prompt(&first).expect("first"),
        "Make a gate log page [mock:ready]"
    );
}

#[test]
fn final_texts_are_kept_as_the_daemon_keeps_them() {
    assert_eq!(
        final_text_json("turn", "s/v1", "a\u{e9}"),
        "{\"kind\":\"turn\",\"schema\":\"s/v1\",\"text\":\"a\u{e9}\",\"utf8Bytes\":3,\"sha256\":\""
            .to_owned()
            + &sha256_hex("a\u{e9}")
            + "\"}"
    );
}
