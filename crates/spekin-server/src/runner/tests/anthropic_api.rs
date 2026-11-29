//! SSE parsing, and `AnthropicApi` against a local stand-in server.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::{
    Router, body::Body, extract::State, http::HeaderMap, response::Response, routing::post,
};
use futures_util::StreamExt;
use serde_json::{Value, json};

use super::super::anthropic_api::{AnthropicApi, SseParser};
use super::super::{RunEvent, Runner, RunnerKind};
use super::{collect, error_of, request, text};

/// A streaming reply in the documented event shapes.
const SSE: &str = concat!(
    "event: message_start\n",
    r#"data: {"type":"message_start","message":{"id":"msg_1","type":"message","role":"assistant","content":[],"model":"claude-sonnet-5-5","stop_reason":null,"usage":{"input_tokens":12,"cache_creation_input_tokens":3,"cache_read_input_tokens":5,"output_tokens":1}}}"#,
    "\n\n",
    "event: content_block_start\n",
    r#"data: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}"#,
    "\n\n",
    "event: content_block_delta\n",
    r#"data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"hidden"}}"#,
    "\n\n",
    "event: ping\n",
    r#"data: {"type": "ping"}"#,
    "\n\n",
    "event: content_block_delta\n",
    r#"data: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"Hé "}}"#,
    "\n\n",
    "event: content_block_delta\n",
    r#"data: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"✓ ok"}}"#,
    "\n\n",
    "event: message_delta\n",
    r#"data: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":42}}"#,
    "\n\n",
    "event: message_stop\n",
    r#"data: {"type":"message_stop"}"#,
    "\n\n",
);

fn expected() -> Vec<RunEvent> {
    vec![
        text("Hé "),
        text("✓ ok"),
        RunEvent::Usage {
            input_tokens: 20,
            output_tokens: 42,
        },
        RunEvent::Done {
            full_text: "Hé ✓ ok".into(),
        },
    ]
}

fn parse(chunks: &[&[u8]]) -> Vec<RunEvent> {
    let mut parser = SseParser::default();
    let mut events: Vec<RunEvent> = chunks.iter().flat_map(|c| parser.push(c)).collect();
    events.extend(parser.finish("end of body"));
    events
}

#[test]
fn parses_a_whole_stream() {
    assert_eq!(parse(&[SSE.as_bytes()]), expected());
}

#[test]
fn chunks_may_split_lines_and_characters_anywhere() {
    let bytes = SSE.as_bytes();
    let singles: Vec<&[u8]> = bytes.chunks(1).collect();
    assert_eq!(parse(&singles), expected());
    for size in [2, 7, 64] {
        let chunks: Vec<&[u8]> = bytes.chunks(size).collect();
        assert_eq!(parse(&chunks), expected(), "chunk size {size}");
    }
}

#[test]
fn accepts_crlf_line_ends() {
    assert_eq!(parse(&[SSE.replace('\n', "\r\n").as_bytes()]), expected());
}

#[test]
fn an_error_event_reports_usage_so_far_then_the_error() {
    let start = SSE.split("event: content_block_start").next().unwrap();
    let error = "event: error\ndata: {\"type\":\"error\",\"error\":{\"type\":\"overloaded_error\",\"message\":\"Overloaded\"}}\n\n";
    let events = parse(&[start.as_bytes(), error.as_bytes()]);
    assert_eq!(
        events[0],
        RunEvent::Usage {
            input_tokens: 20,
            output_tokens: 1
        }
    );
    assert!(error_of(&events).contains("overloaded_error: Overloaded"));
    assert_eq!(events.len(), 2);
}

#[test]
fn a_cut_off_or_refused_reply_is_an_error_not_done() {
    for reason in ["max_tokens", "refusal", "model_context_window_exceeded"] {
        let body = SSE.replace("end_turn", reason);
        let events = parse(&[body.as_bytes()]);
        assert!(error_of(&events).contains(reason), "{events:?}");
        assert!(events.contains(&RunEvent::Usage {
            input_tokens: 20,
            output_tokens: 42
        }));
        assert!(!events.iter().any(|e| matches!(e, RunEvent::Done { .. })));
    }
}

#[test]
fn a_stream_that_stops_early_is_an_error() {
    let cut = SSE.split("event: message_stop").next().unwrap();
    let events = parse(&[cut.as_bytes()]);
    assert!(error_of(&events).contains("end of body"));
}

#[test]
fn an_unreadable_event_is_an_error() {
    let events = parse(&[b"data: {not json\n\n"]);
    assert_eq!(events.len(), 1);
    assert!(error_of(&events).contains("could not be read"));
}

type Seen = Arc<Mutex<Vec<(HeaderMap, Value)>>>;

async fn serve(app: Router) -> String {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    base
}

fn replying(status: u16, content_type: &'static str, body: String, seen: Seen) -> Router {
    Router::new()
        .route(
            "/v1/messages",
            post(
                move |State(seen): State<Seen>, headers: HeaderMap, sent: String| async move {
                    let sent = serde_json::from_str(&sent).unwrap();
                    seen.lock().unwrap().push((headers, sent));
                    // Several small chunks, as a real stream arrives.
                    let chunks: Vec<Result<Vec<u8>, std::io::Error>> =
                        body.as_bytes().chunks(11).map(|c| Ok(c.to_vec())).collect();
                    Response::builder()
                        .status(status)
                        .header("content-type", content_type)
                        .body(Body::from_stream(futures_util::stream::iter(chunks)))
                        .unwrap()
                },
            ),
        )
        .with_state(seen)
}

// Not shaped like a real key, so the repo's secret rule stays strict.
const KEY: &str = "test-key-not-real-0001";

#[tokio::test]
async fn sends_the_documented_request_and_streams_the_reply() {
    let seen: Seen = Default::default();
    let base = serve(replying(200, "text/event-stream", SSE.into(), seen.clone())).await;
    let api = AnthropicApi::with_base_url(&format!(" {KEY}\n"), &base).unwrap();
    assert_eq!(api.kind(), RunnerKind::AnthropicApi);

    assert_eq!(collect(api.run(request("Say ok")).await).await, expected());

    let seen = seen.lock().unwrap();
    let (headers, body) = &seen[0];
    assert_eq!(headers["x-api-key"], KEY);
    assert_eq!(headers["anthropic-version"], "2026-10-21");
    assert_eq!(headers["content-type"], "application/json");
    assert_eq!(
        *body,
        json!({
            "model": "claude-sonnet-5-5",
            "max_tokens": 64000,
            "stream": true,
            "system": "You are a test.",
            "messages": [{"role": "user", "content": "Say ok"}],
        })
    );
}

#[tokio::test]
async fn passes_model_and_cap_and_leaves_out_an_empty_system_prompt() {
    let seen: Seen = Default::default();
    let base = serve(replying(200, "text/event-stream", SSE.into(), seen.clone())).await;
    let api = AnthropicApi::with_base_url(KEY, &base).unwrap();
    let mut job = request("hi");
    job.system = String::new();
    job.model = "claude-opus-5-5".into();
    job.max_tokens = 500;
    collect(api.run(job).await).await;
    let seen = seen.lock().unwrap();
    let body = &seen[0].1;
    assert_eq!(body["model"], "claude-opus-5-5");
    assert_eq!(body["max_tokens"], 500);
    assert!(body.get("system").is_none());
}

#[tokio::test]
async fn an_http_error_is_reported_without_the_key() {
    let body = json!({"type":"error","error":{"type":"authentication_error","message":format!("bad key {KEY}")}});
    let base = serve(replying(
        401,
        "application/json",
        body.to_string(),
        Default::default(),
    ))
    .await;
    let api = AnthropicApi::with_base_url(KEY, &base).unwrap();
    let events = collect(api.run(request("hi")).await).await;
    assert_eq!(events.len(), 1);
    let message = error_of(&events);
    assert!(message.contains("401"), "{message}");
    assert!(message.contains("authentication_error"), "{message}");
    assert!(!message.contains(KEY), "{message}");
}

#[tokio::test]
async fn a_redirect_is_not_followed_so_the_key_stays_put() {
    let elsewhere: Seen = Default::default();
    let target = serve(replying(
        200,
        "text/event-stream",
        SSE.into(),
        elsewhere.clone(),
    ))
    .await;
    let location = format!("{target}/v1/messages");
    let app = Router::new().route(
        "/v1/messages",
        post(move || async move {
            Response::builder()
                .status(307)
                .header("location", location)
                .body(Body::empty())
                .unwrap()
        }),
    );
    let api = AnthropicApi::with_base_url(KEY, &serve(app).await).unwrap();
    let events = collect(api.run(request("hi")).await).await;
    assert!(error_of(&events).contains("307"));
    assert!(elsewhere.lock().unwrap().is_empty());
}

#[tokio::test]
async fn an_unreachable_api_or_unusable_key_is_an_error_without_the_key() {
    let dead = AnthropicApi::with_base_url(KEY, "http://127.0.0.1:1").unwrap();
    let events = collect(dead.run(request("hi")).await).await;
    assert!(error_of(&events).contains("could not reach"));
    assert!(!error_of(&events).contains(KEY));

    let broken = AnthropicApi::with_base_url("two\nlines", "http://127.0.0.1:1").unwrap();
    let events = collect(broken.run(request("hi")).await).await;
    assert!(error_of(&events).contains("ANTHROPIC_API_KEY"));
    assert!(!error_of(&events).contains("lines\n"));
}

#[tokio::test]
async fn cancel_closes_the_connection() {
    // A stream that sends one piece and then stays open until the client leaves.
    let closed = Arc::new(Mutex::new(false));
    struct Flag(Arc<Mutex<bool>>);
    impl Drop for Flag {
        fn drop(&mut self) {
            *self.0.lock().unwrap() = true;
        }
    }
    let first = "data: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"a\"}}\n\n";
    let app = Router::new().route(
        "/v1/messages",
        post({
            let closed = closed.clone();
            move || async move {
                let flag = Flag(closed);
                let open = futures_util::stream::once(async move {
                    Ok::<_, std::io::Error>(first.as_bytes().to_vec())
                })
                .chain(futures_util::stream::once(async move {
                    let _flag = flag;
                    std::future::pending().await
                }));
                Response::new(Body::from_stream(open))
            }
        }),
    );
    let api = AnthropicApi::with_base_url(KEY, &serve(app).await).unwrap();
    let mut run = api.run(request("hi")).await;
    assert_eq!(run.next().await, Some(text("a")));
    run.cancel_handle().cancel();
    assert_eq!(collect(run).await, vec![]);
    for _ in 0..500 {
        if *closed.lock().unwrap() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("the server never saw the client leave");
}

#[test]
fn debug_output_never_shows_the_key() {
    let api = AnthropicApi::new(KEY).unwrap();
    let shown = format!("{api:?}");
    assert!(shown.contains("redacted"), "{shown}");
    assert!(!shown.contains(KEY), "{shown}");
}
