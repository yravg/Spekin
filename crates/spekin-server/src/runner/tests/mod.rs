//! Runner tests. No network leaves the machine and no real CLI runs, except in the
//! one `#[ignore]` test in `local_cli.rs`.

mod anthropic_api;
mod extract;
mod fake;
#[cfg(unix)]
mod local_cli;
mod select;
mod stream_json;

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Duration;

use super::{Run, RunEvent, RunRequest};

pub fn request(prompt: &str) -> RunRequest {
    RunRequest {
        project_dir: std::env::temp_dir(),
        system: "You are a test.".into(),
        prompt: prompt.into(),
        model: String::new(),
        max_tokens: 0,
    }
}

/// Reads a run to its end, failing the test instead of hanging.
pub async fn collect(mut run: Run) -> Vec<RunEvent> {
    tokio::time::timeout(Duration::from_secs(30), async {
        let mut events = Vec::new();
        while let Some(event) = run.next().await {
            events.push(event);
        }
        events
    })
    .await
    .expect("the run ends")
}

pub fn text(piece: &str) -> RunEvent {
    RunEvent::Text(piece.into())
}

pub fn error_of(events: &[RunEvent]) -> &str {
    match events.last() {
        Some(RunEvent::Error(message)) => message,
        other => panic!("expected a final Error, got {other:?}"),
    }
}

/// A scratch folder removed on drop.
pub struct Scratch(PathBuf);

impl Scratch {
    pub fn new() -> Self {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let dir = std::env::temp_dir().join(format!(
            "spekin-runner-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&dir).expect("create scratch dir");
        Self(dir.canonicalize().expect("canonical scratch dir"))
    }

    pub fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}
