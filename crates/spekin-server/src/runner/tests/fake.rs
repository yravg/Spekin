//! The deterministic runner, end to end.

use super::super::extract::extract_html;
use super::super::fake::{
    FAKE_DESIGN_HTML, FAKE_INPUT_TOKENS, FAKE_OUTPUT_TOKENS, FAKE_REPLY, Fake,
};
use super::super::{RunEvent, Runner, RunnerKind};
use super::{collect, request};

async fn reply(prompt: &str) -> (Vec<String>, Vec<RunEvent>) {
    let mut events = collect(Fake.run(request(prompt)).await).await;
    let tail = events.split_off(events.len() - 2);
    let pieces = events
        .into_iter()
        .map(|event| match event {
            RunEvent::Text(piece) => piece,
            other => panic!("only Text before the end, got {other:?}"),
        })
        .collect();
    (pieces, tail)
}

#[tokio::test]
async fn chat_gets_the_fixed_reply_in_pieces_then_fixed_usage() {
    let (pieces, tail) = reply("Hello there").await;
    assert!(pieces.len() > 1, "streams in pieces");
    assert_eq!(pieces.concat(), FAKE_REPLY);
    assert_eq!(
        tail,
        vec![
            RunEvent::Usage {
                input_tokens: FAKE_INPUT_TOKENS,
                output_tokens: FAKE_OUTPUT_TOKENS
            },
            RunEvent::Done {
                full_text: FAKE_REPLY.into()
            },
        ]
    );
}

#[tokio::test]
async fn a_design_request_gets_one_valid_html_block() {
    for prompt in ["Design a sign-in screen", "answer in HTML"] {
        let (pieces, tail) = reply(prompt).await;
        let full = pieces.concat();
        assert_eq!(
            tail[1],
            RunEvent::Done {
                full_text: full.clone()
            }
        );
        let found = extract_html(&full);
        assert_eq!(found.blocks, vec![FAKE_DESIGN_HTML.to_string()]);
        assert!(found.rejected.is_empty(), "{:?}", found.rejected);
    }
}

#[tokio::test]
async fn the_same_prompt_gives_the_same_events() {
    let first = collect(Fake.run(request("design it")).await).await;
    let second = collect(Fake.run(request("design it")).await).await;
    assert_eq!(first, second);
    assert_eq!(Fake.kind(), RunnerKind::Fake);
}

#[tokio::test]
async fn a_cancelled_run_never_reports_done() {
    // current_thread runtime: the job has not been polled when it is cancelled.
    let run = Fake.run(request("Hello")).await;
    run.cancel_handle().cancel();
    assert_eq!(collect(run).await, vec![]);
}

#[tokio::test]
async fn a_run_is_a_stream() {
    use futures_util::StreamExt;
    let events: Vec<_> = Fake.run(request("Hello")).await.collect().await;
    assert!(matches!(events.last(), Some(RunEvent::Done { .. })));
}
