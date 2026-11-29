//! A deterministic source for tests and CI (`SPEKIN_RUNNER=fake`).

use async_trait::async_trait;

use super::{Run, RunEvent, RunRequest, Runner, RunnerKind, send_all};

pub const FAKE_INPUT_TOKENS: u64 = 120;
pub const FAKE_OUTPUT_TOKENS: u64 = 80;
pub const FAKE_REPLY: &str = "This is the fake runner. It always sends this reply.";

/// The one design the fake runner makes: self-contained, no network.
pub const FAKE_DESIGN_HTML: &str = r#"<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Fake design</title>
<style>
body { margin: 0; font-family: system-ui, sans-serif; }
main { max-width: 32rem; margin: 4rem auto; padding: 0 1rem; }
</style>
</head>
<body>
<main>
<h1>Fake design</h1>
<p>Made by the fake runner. It is always the same.</p>
<button type="button">Continue</button>
</main>
</body>
</html>"#;

#[derive(Debug, Clone, Copy, Default)]
pub struct Fake;

#[async_trait]
impl Runner for Fake {
    fn kind(&self) -> RunnerKind {
        RunnerKind::Fake
    }

    async fn run(&self, request: RunRequest) -> Run {
        let reply = if wants_design(&request.prompt) {
            format!("{FAKE_REPLY}\n\n```html\n{FAKE_DESIGN_HTML}\n```\n")
        } else {
            FAKE_REPLY.to_string()
        };
        Run::spawn(|sink| async move {
            let mut events: Vec<RunEvent> = reply
                .split_inclusive(' ')
                .map(|piece| RunEvent::Text(piece.to_string()))
                .collect();
            events.push(RunEvent::Usage {
                input_tokens: FAKE_INPUT_TOKENS,
                output_tokens: FAKE_OUTPUT_TOKENS,
            });
            events.push(RunEvent::Done { full_text: reply });
            send_all(&sink, events).await;
        })
    }
}

/// A prompt asks for a design when it says "design" or "HTML" as a word.
fn wants_design(prompt: &str) -> bool {
    prompt
        .split(|c: char| !c.is_alphanumeric())
        .any(|word| word.eq_ignore_ascii_case("design") || word.eq_ignore_ascii_case("html"))
}
