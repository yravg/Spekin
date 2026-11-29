//! The model runner (RA-2a, RA-D3, ADR 0005): one trait, three sources.
//!
//! [`LocalCli`] runs the user's own `claude` CLI, [`AnthropicApi`] calls the
//! Messages API with the user's own key, and [`Fake`] is deterministic for tests
//! and CI. Every source answers with the same [`RunEvent`] stream:
//! `Text*`, then `Usage` (when the source reported it), then exactly one of
//! `Done` or `Error`. A cancelled run ends without `Done` or `Error`.
//!
//! Nothing here decides what to do with a reply: no routes, no store, no ledger.

pub mod anthropic_api;
pub mod extract;
pub mod fake;
pub mod local_cli;
#[cfg(test)]
mod tests;

use std::ffi::OsString;
use std::future::Future;
use std::path::PathBuf;
use std::pin::Pin;
use std::sync::Arc;
use std::task::{Context, Poll};

use async_trait::async_trait;
use futures_util::Stream;
use tokio::sync::mpsc;
use tokio::task::AbortHandle;

pub use anthropic_api::AnthropicApi;
pub use extract::{Extraction, RejectedBlock, extract_html, extract_html_blocks};
pub use fake::Fake;
pub use local_cli::{CliInfo, LocalCli};

/// Model used when a request names none.
pub const DEFAULT_MODEL: &str = "claude-sonnet-5-5";

/// One model job.
#[derive(Debug, Clone)]
pub struct RunRequest {
    /// Working directory of the job (the project folder).
    pub project_dir: PathBuf,
    /// Instructions added to the system prompt. May be empty.
    pub system: String,
    /// The user's request.
    pub prompt: String,
    /// Model id; empty means [`DEFAULT_MODEL`].
    pub model: String,
    /// Output token cap; 0 means the source's default.
    pub max_tokens: u32,
}

impl RunRequest {
    pub(crate) fn model_or_default(&self) -> &str {
        match self.model.trim() {
            "" => DEFAULT_MODEL,
            model => model,
        }
    }
}

/// What a running job reports.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RunEvent {
    /// The next piece of the reply.
    Text(String),
    /// Real token counts. `input_tokens` includes cache writes and cache reads.
    Usage {
        input_tokens: u64,
        output_tokens: u64,
    },
    /// The job finished; `full_text` is every `Text` joined.
    Done { full_text: String },
    /// The job failed. Nothing follows.
    Error(String),
}

/// Which source a runner is, so the UI can say it (never a silent switch).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RunnerKind {
    LocalCli,
    AnthropicApi,
    Fake,
}

/// A model source.
#[async_trait]
pub trait Runner: std::fmt::Debug + Send + Sync {
    fn kind(&self) -> RunnerKind;

    /// Starts a job. Failures, including failure to start, arrive as [`RunEvent::Error`].
    async fn run(&self, request: RunRequest) -> Run;
}

/// Stops a job. Clones stop the same job.
#[derive(Debug, Clone)]
pub struct CancelHandle(AbortHandle);

impl CancelHandle {
    /// Stops the job and kills its child process, if it has one.
    pub fn cancel(&self) {
        self.0.abort();
    }
}

/// Events held for a slow reader before the source waits.
const EVENT_BUFFER: usize = 64;

/// Sends `events` in order. False when nobody is reading any more.
pub(crate) async fn send_all(sink: &EventSink, events: Vec<RunEvent>) -> bool {
    for event in events {
        if sink.send(event).await.is_err() {
            return false;
        }
    }
    true
}

/// A reply cut short for one of these reasons is a failure, not a finished reply.
pub(crate) fn stop_failure(stop_reason: &str) -> Option<String> {
    let why = match stop_reason {
        "max_tokens" => "the reply was cut off at the output token limit",
        "model_context_window_exceeded" => "the conversation is too long for this model",
        "refusal" => "the model declined this request",
        _ => return None,
    };
    Some(format!("{why} (stop reason: {stop_reason})"))
}

/// Input tokens of a `usage` object: fresh input plus cache writes and cache reads.
pub(crate) fn input_tokens(usage: &serde_json::Value) -> u64 {
    [
        "input_tokens",
        "cache_creation_input_tokens",
        "cache_read_input_tokens",
    ]
    .iter()
    .filter_map(|field| usage[field].as_u64())
    .fold(0, u64::saturating_add)
}

/// The sending half a source writes its events to.
pub(crate) type EventSink = mpsc::Sender<RunEvent>;

/// A running job: a stream of events. Dropping it cancels the job.
#[derive(Debug)]
pub struct Run {
    events: mpsc::Receiver<RunEvent>,
    cancel: CancelHandle,
}

impl Run {
    /// Runs `job` as a task. Aborting the task drops everything it owns, which is
    /// how a child process or a connection is closed on cancel.
    pub(crate) fn spawn<F, Fut>(job: F) -> Self
    where
        F: FnOnce(EventSink) -> Fut,
        Fut: Future<Output = ()> + Send + 'static,
    {
        let (sink, events) = mpsc::channel(EVENT_BUFFER);
        let task = tokio::spawn(job(sink));
        Self {
            events,
            cancel: CancelHandle(task.abort_handle()),
        }
    }

    /// The next event; `None` once the job is over.
    pub async fn next(&mut self) -> Option<RunEvent> {
        self.events.recv().await
    }

    pub fn cancel_handle(&self) -> CancelHandle {
        self.cancel.clone()
    }
}

impl Stream for Run {
    type Item = RunEvent;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<RunEvent>> {
        self.events.poll_recv(cx)
    }
}

impl Drop for Run {
    fn drop(&mut self) {
        self.cancel.cancel();
    }
}

/// The environment that picks a source.
#[derive(Clone, Default)]
pub struct RunnerEnv {
    /// `SPEKIN_RUNNER`: `cli`, `api`, `fake` or `auto` (also when unset).
    pub mode: Option<String>,
    /// `ANTHROPIC_API_KEY`.
    pub api_key: Option<String>,
    /// `PATH`, searched for `claude`.
    pub path: Option<OsString>,
}

impl std::fmt::Debug for RunnerEnv {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RunnerEnv")
            .field("mode", &self.mode)
            .field("api_key", &self.api_key.as_ref().map(|_| "<redacted>"))
            .field("path", &self.path)
            .finish()
    }
}

impl RunnerEnv {
    pub fn from_env() -> Self {
        Self {
            mode: std::env::var("SPEKIN_RUNNER").ok(),
            api_key: std::env::var("ANTHROPIC_API_KEY").ok(),
            path: std::env::var_os("PATH"),
        }
    }
}

/// Why no source could be picked.
#[derive(Debug, thiserror::Error)]
pub enum SelectError {
    #[error("SPEKIN_RUNNER={0} is not known; use cli, api, fake or auto")]
    UnknownMode(String),
    #[error(
        "SPEKIN_RUNNER=cli, but no working `claude` was found on PATH. Install the claude CLI, or set SPEKIN_RUNNER=api or fake"
    )]
    CliNotFound,
    #[error("SPEKIN_RUNNER=api, but ANTHROPIC_API_KEY is not set")]
    ApiKeyMissing,
    #[error(
        "No model source: install the claude CLI, set ANTHROPIC_API_KEY, or set SPEKIN_RUNNER=fake"
    )]
    NoSource,
    #[error("the HTTP client could not start: {0}")]
    ApiClient(String),
}

/// Picks the source from the process environment.
pub async fn select_runner() -> Result<Arc<dyn Runner>, SelectError> {
    select_runner_with(RunnerEnv::from_env()).await
}

/// Picks the source from `env`. `auto` takes the CLI if found, else the API if a key is set.
pub async fn select_runner_with(env: RunnerEnv) -> Result<Arc<dyn Runner>, SelectError> {
    let mode = env.mode.as_deref().unwrap_or_default().trim();
    let key = env.api_key.as_deref().filter(|key| !key.trim().is_empty());
    match mode.to_ascii_lowercase().as_str() {
        "fake" => Ok(Arc::new(Fake)),
        "cli" => match local_cli::detect_in(env.path.as_deref()).await {
            Some(info) => Ok(Arc::new(LocalCli::new(info))),
            None => Err(SelectError::CliNotFound),
        },
        "api" => api_runner(key.ok_or(SelectError::ApiKeyMissing)?),
        "" | "auto" => match local_cli::detect_in(env.path.as_deref()).await {
            Some(info) => Ok(Arc::new(LocalCli::new(info))),
            None => api_runner(key.ok_or(SelectError::NoSource)?),
        },
        _ => Err(SelectError::UnknownMode(mode.to_string())),
    }
}

fn api_runner(key: &str) -> Result<Arc<dyn Runner>, SelectError> {
    let api = AnthropicApi::new(key).map_err(|error| SelectError::ApiClient(error.to_string()))?;
    Ok(Arc::new(api))
}
