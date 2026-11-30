//! Running an agent CLI, behind [`Prober`] so detection can be tested with a fake.

use std::collections::BTreeMap;
use std::io::ErrorKind;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use async_trait::async_trait;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt};
use tokio::process::{ChildStdin, ChildStdout, Command};

/// The engine reads at most 1 MB from a version or sign-in probe.
pub(crate) const OUTPUT_LIMIT: usize = 1024 * 1024;
/// How long a CLI has to leave after its input closes.
const LEAVE_WITHIN: Duration = Duration::from_secs(2);

pub struct ProbeRequest {
    pub program: PathBuf,
    pub args: Vec<String>,
    /// The child's whole environment.
    pub env: BTreeMap<String, String>,
    pub timeout: Duration,
    /// The most it may write before it is cut off.
    pub output_limit: usize,
}

/// One side of a conversation over a process's input and output (an ACP handshake).
pub trait Dialogue: Send {
    /// What to write first.
    fn open(&mut self) -> Vec<u8>;
    /// The process wrote this to its output.
    fn hear(&mut self, chunk: &[u8]) -> Turn;
    /// Its output closed before the dialogue was over.
    fn end(&mut self);
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Turn {
    /// Write this (it may be empty) and keep listening.
    Say(Vec<u8>),
    /// Nothing more is needed: stop the process.
    Over,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SpawnFailure {
    /// The file, or the interpreter it names, is not there.
    NotFound,
    NotExecutable,
    Other,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ProbeResult {
    Exited {
        code: i32,
        stdout: String,
        stderr: String,
    },
    /// It did not end by itself: out of time, over the output limit, or ended by a signal.
    Killed {
        stdout: String,
        stderr: String,
    },
    Failed(SpawnFailure),
}

#[async_trait]
pub trait Prober: Send + Sync {
    async fn run(&self, request: ProbeRequest) -> ProbeResult;

    /// Start the process and hold the dialogue until it is over, the output closes, the time
    /// limit passes or the process writes more than it may.
    async fn converse(&self, request: ProbeRequest, dialogue: &mut dyn Dialogue);
}

/// Starts the real process: no shell, input only for a conversation, a neutral working folder
/// (some CLIs write into the folder they start in), killed when it runs too long.
pub struct ProcessProber;

type Output = Arc<Mutex<Vec<u8>>>;

/// Collect a pipe into `out`; `false` when it goes over the limit.
async fn drain(pipe: Option<impl AsyncRead + Unpin>, out: &Output, limit: usize) -> bool {
    let Some(mut pipe) = pipe else { return true };
    let mut chunk = [0_u8; 8192];
    loop {
        match pipe.read(&mut chunk).await {
            Ok(0) | Err(_) => return true,
            Ok(read) => {
                let mut out = out.lock().expect("output lock");
                if out.len() + read > limit {
                    return false;
                }
                out.extend_from_slice(&chunk[..read]);
            }
        }
    }
}

fn text(out: &Output) -> String {
    String::from_utf8_lossy(&out.lock().expect("output lock")).into_owned()
}

/// The program and its arguments as they are (no shell), with only the given environment, in a
/// neutral folder, killed when dropped.
fn command(request: &ProbeRequest) -> Command {
    let mut command = Command::new(&request.program);
    command
        .args(&request.args)
        .env_clear()
        .envs(&request.env)
        .current_dir(std::env::temp_dir())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    command
}

#[async_trait]
impl Prober for ProcessProber {
    async fn run(&self, request: ProbeRequest) -> ProbeResult {
        let mut child = match command(&request).stdin(Stdio::null()).spawn() {
            Ok(child) => child,
            Err(error) => {
                return ProbeResult::Failed(match error.kind() {
                    ErrorKind::NotFound | ErrorKind::NotADirectory => SpawnFailure::NotFound,
                    ErrorKind::PermissionDenied => SpawnFailure::NotExecutable,
                    _ => SpawnFailure::Other,
                });
            }
        };
        let (stdout, stderr) = (Output::default(), Output::default());
        let (out_pipe, err_pipe) = (child.stdout.take(), child.stderr.take());
        // Ends when the process has ended and both pipes are closed, or when either is flooded.
        let finished = async {
            let read = async |pipe_ok: bool| if pipe_ok { Ok(()) } else { Err(()) };
            tokio::try_join!(
                async { read(drain(out_pipe, &stdout, request.output_limit).await).await },
                async { read(drain(err_pipe, &stderr, request.output_limit).await).await },
                async { child.wait().await.map_err(drop) },
            )
        };
        let status = match tokio::time::timeout(request.timeout, finished).await {
            Ok(Ok((_, _, status))) => status.code(),
            // Flooded.
            Ok(Err(())) => None,
            // Out of time. A process that already ended well, with only something it left
            // behind holding its pipes, still answered (the engine reads it so).
            Err(_) => child
                .try_wait()
                .ok()
                .flatten()
                .and_then(|status| status.code())
                .filter(|code| *code == 0),
        };
        let (stdout, stderr) = (text(&stdout), text(&stderr));
        match status {
            Some(code) => ProbeResult::Exited {
                code,
                stdout,
                stderr,
            },
            None => {
                // Already gone when it ended by a signal; the error then says nothing new.
                let _ = child.kill().await;
                ProbeResult::Killed { stdout, stderr }
            }
        }
    }

    async fn converse(&self, request: ProbeRequest, dialogue: &mut dyn Dialogue) {
        let Ok(mut child) = command(&request).stdin(Stdio::piped()).spawn() else {
            return;
        };
        let (input, output) = (child.stdin.take(), child.stdout.take());
        // Read and drop what it says on the side, so it never waits on a full pipe.
        let errors = child.stderr.take();
        let drained = async {
            if let Some(mut errors) = errors {
                let _ = tokio::io::copy(&mut errors, &mut tokio::io::sink()).await;
            }
            std::future::pending::<()>().await;
        };
        let talk = talk(input, output, dialogue, request.output_limit);
        // Whichever way it ends, its input is closed here.
        let _ = tokio::time::timeout(request.timeout, async {
            tokio::select! {
                () = talk => {}
                () = drained => {}
            }
        })
        .await;
        // The answer does not wait for it to leave: it is given a moment, then killed.
        tokio::spawn(async move {
            if tokio::time::timeout(LEAVE_WITHIN, child.wait())
                .await
                .is_err()
            {
                let _ = child.kill().await;
            }
        });
    }
}

/// One conversation: until the dialogue is over, the output closes or is too much, or a write
/// fails.
async fn talk(
    input: Option<ChildStdin>,
    output: Option<ChildStdout>,
    dialogue: &mut dyn Dialogue,
    limit: usize,
) {
    let (Some(mut input), Some(mut output)) = (input, output) else {
        return;
    };
    let mut say = dialogue.open();
    let mut chunk = [0_u8; 8192];
    let mut heard = 0;
    loop {
        if !say.is_empty() && input.write_all(&say).await.is_err() {
            return;
        }
        let read = match output.read(&mut chunk).await {
            Ok(0) | Err(_) => return dialogue.end(),
            Ok(read) => read,
        };
        heard += read;
        if heard > limit {
            return;
        }
        match dialogue.hear(&chunk[..read]) {
            Turn::Say(next) => say = next,
            Turn::Over => return,
        }
    }
}
