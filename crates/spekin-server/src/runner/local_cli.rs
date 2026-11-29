//! The user's own `claude` CLI as a model source.
//!
//! `claude -p` runs in the project folder and prints one JSON object per line
//! (`--output-format stream-json`). It gets no tools, no MCP servers and no
//! customisations (`--tools ""`, `--strict-mcp-config`, `--safe-mode`), so a job
//! only produces text and nothing in the project folder can add hooks to it.
//! Permission checks are never skipped. The CLI uses its own sign-in.

use std::collections::HashSet;
use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::process::{ExitStatus, Stdio};
use std::time::Duration;

use async_trait::async_trait;
use serde_json::Value;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::task::JoinSet;
use tokio::time::timeout;

use super::{
    EventSink, Run, RunEvent, RunRequest, Runner, RunnerKind, input_tokens, send_all, stop_failure,
};

/// How long `claude --version` may take.
const VERSION_TIMEOUT: Duration = Duration::from_secs(10);
/// How long the child may take to exit once its output is over.
const EXIT_GRACE: Duration = Duration::from_secs(5);
/// How much of the child's error output an error message keeps.
const STDERR_TAIL: usize = 2000;

/// A `claude` found on PATH.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CliInfo {
    pub path: PathBuf,
    /// First line of `claude --version`.
    pub version: String,
}

/// Looks for `claude` on this process's PATH.
pub async fn detect() -> Option<CliInfo> {
    detect_in(std::env::var_os("PATH").as_deref()).await
}

/// Looks for `claude` in the given PATH value. Relative entries are skipped, so a
/// file in a project folder is never run as the CLI.
pub async fn detect_in(path_var: Option<&OsStr>) -> Option<CliInfo> {
    let names: &[&str] = if cfg!(windows) {
        &["claude.exe", "claude.cmd"]
    } else {
        &["claude"]
    };
    let path = std::env::split_paths(path_var?)
        .filter(|dir| dir.is_absolute())
        .flat_map(|dir| names.iter().map(move |name| dir.join(name)))
        .find(|candidate| is_program(candidate))?;
    let mut command = Command::new(&path);
    command
        .arg("--version")
        .stdin(Stdio::null())
        .kill_on_drop(true);
    let output = timeout(VERSION_TIMEOUT, command.output())
        .await
        .ok()?
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let version = String::from_utf8_lossy(&output.stdout)
        .lines()
        .next()?
        .trim()
        .to_string();
    (!version.is_empty()).then_some(CliInfo { path, version })
}

#[cfg(unix)]
fn is_program(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    path.metadata()
        .is_ok_and(|meta| meta.is_file() && meta.permissions().mode() & 0o111 != 0)
}

#[cfg(not(unix))]
fn is_program(path: &Path) -> bool {
    path.is_file()
}

/// Runs jobs through the `claude` CLI.
#[derive(Debug, Clone)]
pub struct LocalCli {
    info: CliInfo,
}

impl LocalCli {
    pub fn new(info: CliInfo) -> Self {
        Self { info }
    }

    pub fn info(&self) -> &CliInfo {
        &self.info
    }

    fn command(&self, request: &RunRequest) -> Command {
        let mut command = Command::new(&self.info.path);
        command.args([
            "-p",
            "--output-format",
            "stream-json",
            "--verbose",
            "--include-partial-messages",
            "--model",
            request.model_or_default(),
        ]);
        if !request.system.is_empty() {
            command.args(["--append-system-prompt", &request.system]);
        }
        command
            .args([
                "--safe-mode",
                "--tools",
                "",
                "--strict-mcp-config",
                "--disable-slash-commands",
                "--no-session-persistence",
            ])
            .current_dir(&request.project_dir)
            // Set when the server itself was started from inside a Claude session.
            .env_remove("CLAUDECODE")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        if request.max_tokens > 0 {
            command.env(
                "CLAUDE_CODE_MAX_OUTPUT_TOKENS",
                request.max_tokens.to_string(),
            );
        }
        command
    }
}

#[async_trait]
impl Runner for LocalCli {
    fn kind(&self) -> RunnerKind {
        RunnerKind::LocalCli
    }

    async fn run(&self, request: RunRequest) -> Run {
        let command = self.command(&request);
        Run::spawn(|sink| drive(command, request.prompt, sink))
    }
}

/// Runs the child to its end. The task owns the child, so aborting the task kills it.
async fn drive(mut command: Command, prompt: String, sink: EventSink) {
    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(error) => {
            let message = format!("could not start claude: {error}");
            send_all(&sink, vec![RunEvent::Error(message)]).await;
            return;
        }
    };
    let (Some(mut stdin), Some(stdout), Some(stderr)) =
        (child.stdin.take(), child.stdout.take(), child.stderr.take())
    else {
        let message = "could not talk to claude: a pipe is missing".to_string();
        send_all(&sink, vec![RunEvent::Error(message)]).await;
        return;
    };

    // The prompt goes on stdin, never in the arguments: it cannot be read as a flag
    // and has no length limit. Written alongside the reads so neither side blocks.
    let mut writer = JoinSet::new();
    writer.spawn(async move {
        // A child that exits early closes the pipe; its exit status tells why.
        let _ = stdin.write_all(prompt.as_bytes()).await;
        let _ = stdin.shutdown().await;
    });
    let mut errors = JoinSet::new();
    errors.spawn(tail(stderr));

    let mut parser = StreamJsonParser::default();
    let mut stdout = BufReader::new(stdout);
    let mut line = Vec::new();
    let mut read_failure = None;
    while !parser.is_finished() {
        line.clear();
        match stdout.read_until(b'\n', &mut line).await {
            Ok(0) => break,
            Ok(_) => {
                let events = parser.push_line(&String::from_utf8_lossy(&line));
                if !send_all(&sink, events).await {
                    return;
                }
            }
            Err(error) => {
                read_failure = Some(error.to_string());
                break;
            }
        }
    }

    if !parser.is_finished() {
        let reason = match read_failure {
            Some(error) => format!("its output could not be read: {error}"),
            None => {
                let status = timeout(EXIT_GRACE, child.wait()).await;
                let said = timeout(EXIT_GRACE, errors.join_next()).await;
                let said = match said {
                    Ok(Some(Ok(text))) => text,
                    _ => String::new(),
                };
                describe_exit(status.ok().and_then(Result::ok), said.trim())
            }
        };
        send_all(&sink, parser.finish(&reason)).await;
    }
    // Ends the stream now; the child then gets a moment to exit on its own.
    drop(sink);
    // After the grace period the drop of `child` kills it.
    let _ = timeout(EXIT_GRACE, child.wait()).await;
}

fn describe_exit(status: Option<ExitStatus>, said: &str) -> String {
    let status = match status {
        Some(status) => status.to_string(),
        None => "it did not exit".to_string(),
    };
    if said.is_empty() {
        status
    } else {
        format!("{status}: {said}")
    }
}

/// Drains a pipe and keeps its last [`STDERR_TAIL`] bytes.
async fn tail(mut pipe: impl AsyncRead + Unpin) -> String {
    let mut kept = Vec::new();
    let mut chunk = [0u8; 4096];
    while let Ok(read) = pipe.read(&mut chunk).await {
        if read == 0 {
            break;
        }
        kept.extend_from_slice(&chunk[..read]);
        let excess = kept.len().saturating_sub(STDERR_TAIL);
        kept.drain(..excess);
    }
    String::from_utf8_lossy(&kept).into_owned()
}

/// Turns `--output-format stream-json` lines into events.
///
/// With `--include-partial-messages` the text arrives as `stream_event` deltas and
/// then again as a whole `assistant` message, which is skipped for that message id.
#[derive(Debug, Default)]
pub struct StreamJsonParser {
    text: String,
    current_message: Option<String>,
    streamed: HashSet<String>,
    finished: bool,
}

impl StreamJsonParser {
    pub fn push_line(&mut self, line: &str) -> Vec<RunEvent> {
        let mut events = Vec::new();
        if self.finished {
            return events;
        }
        // Anything that is not a JSON object is CLI noise.
        let Ok(value) = serde_json::from_str::<Value>(line.trim()) else {
            return events;
        };
        // Lines from a subagent are not part of the reply.
        if !value["parent_tool_use_id"].is_null() {
            return events;
        }
        match value["type"].as_str() {
            Some("stream_event") => self.stream_event(&value["event"], &mut events),
            Some("assistant") => self.assistant(&value["message"], &mut events),
            Some("result") => self.result(&value, &mut events),
            _ => {}
        }
        events
    }

    /// True once `Done` or `Error` has been returned.
    pub fn is_finished(&self) -> bool {
        self.finished
    }

    /// The output ended. Returns an `Error` unless a result already arrived.
    pub fn finish(&mut self, reason: &str) -> Vec<RunEvent> {
        if std::mem::replace(&mut self.finished, true) {
            return Vec::new();
        }
        vec![RunEvent::Error(format!(
            "claude ended without a result ({reason})"
        ))]
    }

    fn stream_event(&mut self, event: &Value, events: &mut Vec<RunEvent>) {
        match event["type"].as_str() {
            Some("message_start") => {
                self.current_message = event["message"]["id"].as_str().map(String::from);
            }
            Some("content_block_delta") if event["delta"]["type"] == "text_delta" => {
                if let Some(id) = &self.current_message {
                    self.streamed.insert(id.clone());
                }
                self.emit(&event["delta"]["text"], events);
            }
            _ => {}
        }
    }

    fn assistant(&mut self, message: &Value, events: &mut Vec<RunEvent>) {
        // `<synthetic>` messages carry the CLI's own error text; the result has it too.
        if message["model"] == "<synthetic>" {
            return;
        }
        if message["id"]
            .as_str()
            .is_some_and(|id| self.streamed.contains(id))
        {
            return;
        }
        for block in message["content"].as_array().into_iter().flatten() {
            if block["type"] == "text" {
                self.emit(&block["text"], events);
            }
        }
    }

    fn result(&mut self, value: &Value, events: &mut Vec<RunEvent>) {
        let usage = &value["usage"];
        let usage_event = usage.is_object().then(|| RunEvent::Usage {
            input_tokens: input_tokens(usage),
            output_tokens: usage["output_tokens"].as_u64().unwrap_or(0),
        });
        let subtype = value["subtype"].as_str().unwrap_or("unknown");
        let failure = if value["is_error"] == true || subtype != "success" {
            let said = value["result"].as_str().filter(|said| !said.is_empty());
            Some(match said {
                Some(said) => said.to_string(),
                None => format!("claude reported an error ({subtype})"),
            })
        } else {
            value["stop_reason"].as_str().and_then(stop_failure)
        };
        if failure.is_none() && self.text.is_empty() {
            self.emit(&value["result"], events);
        }
        events.extend(usage_event);
        events.push(match failure {
            Some(message) => RunEvent::Error(message),
            None => RunEvent::Done {
                full_text: std::mem::take(&mut self.text),
            },
        });
        self.finished = true;
    }

    fn emit(&mut self, text: &Value, events: &mut Vec<RunEvent>) {
        if let Some(text) = text.as_str().filter(|text| !text.is_empty()) {
            self.text.push_str(text);
            events.push(RunEvent::Text(text.to_string()));
        }
    }
}
