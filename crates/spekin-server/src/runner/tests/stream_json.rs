//! `claude --output-format stream-json` parsing. The `REC_*` lines were recorded
//! from claude 2.1.332 on 29 Nov 2026, trimmed to the fields that matter, with
//! session ids and local paths removed.

use super::super::RunEvent;
use super::super::local_cli::StreamJsonParser;
use super::{error_of, text};

pub const REC_INIT: &str = r#"{"type":"system","subtype":"init","tools":[],"mcp_servers":[],"model":"claude-sonnet-5-5","claude_code_version":"2.1.332"}"#;
pub const REC_STATUS: &str = r#"{"type":"system","subtype":"status","status":"requesting"}"#;
pub const REC_MESSAGE_START: &str = r#"{"type":"stream_event","event":{"type":"message_start","message":{"model":"claude-sonnet-5-5","id":"msg_01Rec","type":"message","role":"assistant","content":[],"stop_reason":null,"usage":{"input_tokens":2,"cache_creation_input_tokens":1560,"cache_read_input_tokens":657,"output_tokens":2}}},"parent_tool_use_id":null}"#;
pub const REC_BLOCK_START: &str = r#"{"type":"stream_event","event":{"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}},"parent_tool_use_id":null}"#;
pub const REC_DELTA_1: &str = r#"{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Sp"}},"parent_tool_use_id":null}"#;
pub const REC_DELTA_2: &str = r#"{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"ekin ready."}},"parent_tool_use_id":null}"#;
pub const REC_ASSISTANT: &str = r#"{"type":"assistant","message":{"model":"claude-sonnet-5-5","id":"msg_01Rec","type":"message","role":"assistant","content":[{"type":"text","text":"Spekin ready."}],"stop_reason":null,"usage":{"input_tokens":2,"output_tokens":2}},"parent_tool_use_id":null}"#;
pub const REC_BLOCK_STOP: &str = r#"{"type":"stream_event","event":{"type":"content_block_stop","index":0},"parent_tool_use_id":null}"#;
pub const REC_MESSAGE_DELTA: &str = r#"{"type":"stream_event","event":{"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"input_tokens":2,"cache_creation_input_tokens":1560,"cache_read_input_tokens":657,"output_tokens":9}},"parent_tool_use_id":null}"#;
pub const REC_MESSAGE_STOP: &str =
    r#"{"type":"stream_event","event":{"type":"message_stop"},"parent_tool_use_id":null}"#;
pub const REC_RATE_LIMIT: &str =
    r#"{"type":"rate_limit_event","rate_limit_info":{"status":"allowed"}}"#;
pub const REC_RESULT: &str = r#"{"type":"result","subtype":"success","is_error":false,"num_turns":1,"stop_reason":"end_turn","result":"Spekin ready.","usage":{"input_tokens":2,"cache_creation_input_tokens":1560,"cache_read_input_tokens":657,"output_tokens":9}}"#;

pub const RECORDING: [&str; 12] = [
    REC_INIT,
    REC_STATUS,
    REC_MESSAGE_START,
    REC_BLOCK_START,
    REC_DELTA_1,
    REC_DELTA_2,
    REC_ASSISTANT,
    REC_BLOCK_STOP,
    REC_MESSAGE_DELTA,
    REC_MESSAGE_STOP,
    REC_RATE_LIMIT,
    REC_RESULT,
];

pub fn recorded_events() -> Vec<RunEvent> {
    vec![
        text("Sp"),
        text("ekin ready."),
        RunEvent::Usage {
            input_tokens: 2 + 1560 + 657,
            output_tokens: 9,
        },
        RunEvent::Done {
            full_text: "Spekin ready.".into(),
        },
    ]
}

fn parse(lines: &[&str]) -> Vec<RunEvent> {
    let mut parser = StreamJsonParser::default();
    lines
        .iter()
        .flat_map(|line| parser.push_line(line))
        .collect()
}

#[test]
fn recorded_run_streams_the_deltas_once_then_usage_and_done() {
    assert_eq!(parse(&RECORDING), recorded_events());
}

#[test]
fn without_partial_messages_the_assistant_message_is_the_text() {
    let events = parse(&[REC_INIT, REC_ASSISTANT, REC_RESULT]);
    assert_eq!(events[0], text("Spekin ready."));
    assert_eq!(
        events[2],
        RunEvent::Done {
            full_text: "Spekin ready.".into()
        }
    );
    assert_eq!(events.len(), 3);
}

#[test]
fn a_result_with_no_earlier_text_still_delivers_the_text() {
    let events = parse(&[REC_RESULT]);
    assert_eq!(events[0], text("Spekin ready."));
    assert_eq!(events.len(), 3);
}

#[test]
fn an_error_result_reports_usage_then_the_error_and_not_the_synthetic_text() {
    let synthetic = r#"{"type":"assistant","message":{"model":"<synthetic>","id":"msg_x","content":[{"type":"text","text":"API Error: 529 Overloaded"}]},"parent_tool_use_id":null}"#;
    let result = r#"{"type":"result","subtype":"success","is_error":true,"result":"API Error: 529 Overloaded","usage":{"input_tokens":10,"output_tokens":0}}"#;
    let events = parse(&[synthetic, result]);
    assert_eq!(
        events,
        vec![
            RunEvent::Usage {
                input_tokens: 10,
                output_tokens: 0
            },
            RunEvent::Error("API Error: 529 Overloaded".into()),
        ]
    );
}

#[test]
fn an_error_result_without_text_names_its_subtype() {
    let events = parse(&[r#"{"type":"result","subtype":"error_max_turns","is_error":true}"#]);
    assert!(error_of(&events).contains("error_max_turns"));
    assert_eq!(events.len(), 1);
}

#[test]
fn a_cut_off_or_refused_reply_is_an_error_not_done() {
    for reason in ["max_tokens", "refusal"] {
        let line = format!(
            r#"{{"type":"result","subtype":"success","is_error":false,"stop_reason":"{reason}","result":"half"}}"#
        );
        let events = parse(&[&line]);
        assert!(error_of(&events).contains(reason), "{events:?}");
    }
}

#[test]
fn noise_subagent_lines_and_thinking_are_ignored() {
    let thinking = r#"{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"hmm"}},"parent_tool_use_id":null}"#;
    let subagent = r#"{"type":"assistant","message":{"id":"msg_sub","content":[{"type":"text","text":"inner"}]},"parent_tool_use_id":"toolu_1"}"#;
    let events = parse(&["", "not json", "[1]", thinking, subagent]);
    assert_eq!(events, vec![]);
}

#[test]
fn output_that_ends_without_a_result_is_an_error() {
    let mut parser = StreamJsonParser::default();
    parser.push_line(REC_DELTA_1);
    assert!(!parser.is_finished());
    let events = parser.finish("exit status 1");
    assert!(error_of(&events).contains("exit status 1"));
    assert!(parser.is_finished());
    assert_eq!(parser.finish("again"), vec![]);
}

#[test]
fn nothing_follows_the_result() {
    let mut parser = StreamJsonParser::default();
    parser.push_line(REC_RESULT);
    assert!(parser.is_finished());
    assert_eq!(parser.push_line(REC_DELTA_1), vec![]);
    assert_eq!(parser.finish("late"), vec![]);
}
