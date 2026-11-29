//! Running an agent CLI, behind [`Prober`] so detection can be tested with a fake.

use std::collections::BTreeMap;
use std::io::ErrorKind;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use async_trait::async_trait;
use tokio::io::{AsyncRead, AsyncReadExt};
use tokio::process::Command;

/// The engine reads at most 1 MB from a version or sign-in probe.
const OUTPUT_LIMIT: usize = 1024 * 1024;

pub struct ProbeRequest {
    pub program: PathBuf,
    pub args: Vec<String>,
    /// The child's whole environment.
    pub env: BTreeMap<String, String>,
    pub timeout: Duration,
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
}

/// Starts the real process: no shell, no input, a neutral working folder (some CLIs write
/// into the folder they start in), killed when it runs too long.
pub struct ProcessProber;

type Output = Arc<Mutex<Vec<u8>>>;

/// Collect a pipe into `out`; `false` when it goes over the limit.
async fn drain(pipe: Option<impl AsyncRead + Unpin>, out: &Output) -> bool {
    let Some(mut pipe) = pipe else { return true };
    let mut chunk = [0_u8; 8192];
    loop {
        match pipe.read(&mut chunk).await {
            Ok(0) | Err(_) => return true,
            Ok(read) => {
                let mut out = out.lock().expect("output lock");
                if out.len() + read > OUTPUT_LIMIT {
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

#[async_trait]
impl Prober for ProcessProber {
    async fn run(&self, request: ProbeRequest) -> ProbeResult {
        let spawned = Command::new(&request.program)
            .args(&request.args)
            .env_clear()
            .envs(&request.env)
            .current_dir(std::env::temp_dir())
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true)
            .spawn();
        let mut child = match spawned {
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
                async { read(drain(out_pipe, &stdout).await).await },
                async { read(drain(err_pipe, &stderr).await).await },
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
}
