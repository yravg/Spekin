//! The Anthropic Messages API with the user's own key (BYOK, ADR 0005).
//!
//! The key stays in this process: it is sent only as the `x-api-key` header, never
//! follows a redirect, and is removed from any message this module returns.

use std::time::Duration;

use async_trait::async_trait;
use futures_util::StreamExt;
use reqwest::header::{CONTENT_TYPE, HeaderValue};
use serde_json::{Value, json};

use super::{
    EventSink, Run, RunEvent, RunRequest, Runner, RunnerKind, input_tokens, send_all, stop_failure,
};

const BASE_URL: &str = "https://api.anthropic.com";
const API_VERSION: &str = "2026-10-21";
/// Output cap when the request names none; room for a whole design.
const MAX_TOKENS: u32 = 64_000;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(30);
/// Longest silence on an open stream (the API sends pings while it works).
const READ_TIMEOUT: Duration = Duration::from_secs(300);
/// How much of an error body is read into a message.
const ERROR_BODY: usize = 2000;

/// Calls `POST /v1/messages` with streaming.
pub struct AnthropicApi {
    api_key: String,
    url: String,
    client: reqwest::Client,
}

impl AnthropicApi {
    pub fn new(api_key: &str) -> Result<Self, reqwest::Error> {
        Self::with_base_url(api_key, BASE_URL)
    }

    /// Same, against another base URL (tests use a local server).
    pub fn with_base_url(api_key: &str, base_url: &str) -> Result<Self, reqwest::Error> {
        let client = reqwest::Client::builder()
            // reqwest would carry `x-api-key` to wherever a redirect points.
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(CONNECT_TIMEOUT)
            .read_timeout(READ_TIMEOUT)
            .build()?;
        Ok(Self {
            api_key: api_key.trim().to_string(),
            url: format!("{}/v1/messages", base_url.trim_end_matches('/')),
            client,
        })
    }
}

impl std::fmt::Debug for AnthropicApi {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AnthropicApi")
            .field("url", &self.url)
            .field("api_key", &"<redacted>")
            .finish_non_exhaustive()
    }
}

#[async_trait]
impl Runner for AnthropicApi {
    fn kind(&self) -> RunnerKind {
        RunnerKind::AnthropicApi
    }

    async fn run(&self, request: RunRequest) -> Run {
        let mut body = json!({
            "model": request.model_or_default(),
            "max_tokens": match request.max_tokens {
                0 => MAX_TOKENS,
                cap => cap,
            },
            "stream": true,
            "messages": [{"role": "user", "content": request.prompt}],
        });
        if !request.system.is_empty() {
            body["system"] = Value::String(request.system);
        }
        let call = Call {
            client: self.client.clone(),
            url: self.url.clone(),
            api_key: self.api_key.clone(),
            body: body.to_string(),
        };
        Run::spawn(|sink| call.drive(sink))
    }
}

/// One request. The task owns the response, so aborting it closes the connection.
struct Call {
    client: reqwest::Client,
    url: String,
    api_key: String,
    body: String,
}

impl Call {
    async fn drive(self, sink: EventSink) {
        let Ok(mut key) = HeaderValue::from_str(&self.api_key) else {
            return fail(
                &sink,
                "ANTHROPIC_API_KEY holds characters that cannot be sent".into(),
            )
            .await;
        };
        key.set_sensitive(true);
        let sent = self
            .client
            .post(&self.url)
            .header("x-api-key", key)
            .header("anthropic-version", API_VERSION)
            .header(CONTENT_TYPE, "application/json")
            .body(self.body.clone())
            .send()
            .await;
        let response = match sent {
            Ok(response) => response,
            Err(error) => {
                let message = format!("could not reach the Anthropic API: {error}");
                return fail(&sink, self.redact(message)).await;
            }
        };
        let status = response.status();
        if !status.is_success() {
            let message = format!(
                "the Anthropic API answered {status}: {}",
                self.explain(response).await
            );
            return fail(&sink, message).await;
        }

        let mut parser = SseParser::default();
        let mut stream = response.bytes_stream();
        let mut reason = "the connection closed".to_string();
        while !parser.is_finished() {
            match stream.next().await {
                Some(Ok(chunk)) => {
                    let events = self.redact_events(parser.push(&chunk));
                    if !send_all(&sink, events).await {
                        return;
                    }
                }
                Some(Err(error)) => {
                    reason = self.redact(error.to_string());
                    break;
                }
                None => break,
            }
        }
        send_all(&sink, parser.finish(&reason)).await;
    }

    /// The API's error type and message, or the start of whatever it sent.
    async fn explain(&self, response: reqwest::Response) -> String {
        let mut body = Vec::new();
        let mut stream = response.bytes_stream();
        while body.len() < ERROR_BODY * 4 {
            match stream.next().await {
                Some(Ok(chunk)) => body.extend_from_slice(&chunk),
                _ => break,
            }
        }
        let said = match serde_json::from_slice::<Value>(&body) {
            Ok(value) if value["error"].is_object() => api_error(&value["error"]),
            _ => String::from_utf8_lossy(&body).into_owned(),
        };
        // Redact before cutting, so a cut can never leave part of the key.
        self.redact(said).chars().take(ERROR_BODY).collect()
    }

    fn redact(&self, message: String) -> String {
        if self.api_key.is_empty() {
            return message;
        }
        message.replace(&self.api_key, "<redacted>")
    }

    fn redact_events(&self, events: Vec<RunEvent>) -> Vec<RunEvent> {
        events
            .into_iter()
            .map(|event| match event {
                RunEvent::Error(message) => RunEvent::Error(self.redact(message)),
                other => other,
            })
            .collect()
    }
}

async fn fail(sink: &EventSink, message: String) {
    send_all(sink, vec![RunEvent::Error(message)]).await;
}

fn api_error(error: &Value) -> String {
    format!(
        "{}: {}",
        error["type"].as_str().unwrap_or("error"),
        error["message"].as_str().unwrap_or("no message")
    )
}

/// Turns the server-sent events of a streaming response into events.
#[derive(Debug, Default)]
pub struct SseParser {
    /// Bytes of the line still arriving.
    line: Vec<u8>,
    /// `data:` lines of the event still arriving.
    data: String,
    text: String,
    usage: Option<(u64, u64)>,
    stop_reason: Option<String>,
    finished: bool,
}

impl SseParser {
    /// Takes the next bytes off the wire; chunks may split lines and characters.
    pub fn push(&mut self, chunk: &[u8]) -> Vec<RunEvent> {
        let mut events = Vec::new();
        for &byte in chunk {
            if self.finished {
                break;
            }
            if byte != b'\n' {
                self.line.push(byte);
                continue;
            }
            let line = std::mem::take(&mut self.line);
            let line = String::from_utf8_lossy(&line);
            let line = line.strip_suffix('\r').unwrap_or(&line);
            if line.is_empty() {
                let data = std::mem::take(&mut self.data);
                if !data.is_empty() {
                    self.event(&data, &mut events);
                }
            } else if let Some(data) = line.strip_prefix("data:") {
                if !self.data.is_empty() {
                    self.data.push('\n');
                }
                self.data.push_str(data.strip_prefix(' ').unwrap_or(data));
            }
            // `event:` lines repeat the type inside the data; comments say nothing.
        }
        events
    }

    pub fn is_finished(&self) -> bool {
        self.finished
    }

    /// The body ended. Returns an `Error` unless the message already finished.
    pub fn finish(&mut self, reason: &str) -> Vec<RunEvent> {
        let mut events = Vec::new();
        if !self.finished {
            let message = format!("the reply ended before it was complete ({reason})");
            self.end(Some(message), &mut events);
        }
        events
    }

    fn event(&mut self, data: &str, events: &mut Vec<RunEvent>) {
        let Ok(value) = serde_json::from_str::<Value>(data) else {
            let message = "the API sent an event that could not be read".to_string();
            return self.end(Some(message), events);
        };
        match value["type"].as_str() {
            Some("message_start") => self.count(&value["message"]["usage"]),
            Some("content_block_delta") if value["delta"]["type"] == "text_delta" => {
                if let Some(text) = value["delta"]["text"].as_str().filter(|t| !t.is_empty()) {
                    self.text.push_str(text);
                    events.push(RunEvent::Text(text.to_string()));
                }
            }
            Some("message_delta") => {
                self.count(&value["usage"]);
                if let Some(reason) = value["delta"]["stop_reason"].as_str() {
                    self.stop_reason = Some(reason.to_string());
                }
            }
            Some("message_stop") => {
                let failure = self.stop_reason.as_deref().and_then(stop_failure);
                self.end(failure, events);
            }
            Some("error") => self.end(Some(api_error(&value["error"])), events),
            // Pings, thinking blocks and event types added later.
            _ => {}
        }
    }

    /// Counts are running totals: a later one replaces an earlier one.
    fn count(&mut self, usage: &Value) {
        if !usage.is_object() {
            return;
        }
        let (mut input, mut output) = self.usage.unwrap_or_default();
        if usage["input_tokens"].is_u64() {
            input = input_tokens(usage);
        }
        if let Some(count) = usage["output_tokens"].as_u64() {
            output = count;
        }
        self.usage = Some((input, output));
    }

    fn end(&mut self, failure: Option<String>, events: &mut Vec<RunEvent>) {
        if let Some((input_tokens, output_tokens)) = self.usage {
            events.push(RunEvent::Usage {
                input_tokens,
                output_tokens,
            });
        }
        events.push(match failure {
            Some(message) => RunEvent::Error(message),
            None => RunEvent::Done {
                full_text: std::mem::take(&mut self.text),
            },
        });
        self.finished = true;
    }
}
