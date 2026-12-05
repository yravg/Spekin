//! OD-B16: the parsers behind the deliverable syntax check. The daemon's check (`web-syntax@1`)
//! reads a page with cheerio (parse5) and its scripts with `@babel/parser`, and its safe fixer reads
//! tokens with `acorn`. Their error messages and positions are the check's output, so the port asks
//! the daemon's own pinned copies of those three libraries (`oracle.mjs`, run with `node` from the
//! daemon's `node_modules`) and keeps every rule around them in Rust. A test replays recorded answers
//! (`TapeOracle`) so it needs neither node nor the daemon's build.

#[cfg(test)]
use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::time::Duration;

use serde_json::{Value, json};

/// One script element cheerio found (`$('script')`), with parse5's source locations.
#[derive(Debug, Clone)]
pub(crate) struct Script {
    pub src: bool,
    pub kind: Option<String>,
    /// `startTag`: `endOffset`, `endLine`, `endCol` (UTF-16 units, 1-based line and column).
    pub start_tag: Option<(usize, f64, f64)>,
    /// `endTag.startOffset`.
    pub end_tag: Option<usize>,
}

/// A parse error parse5 reported (`onParseError`).
#[derive(Debug, Clone)]
pub(crate) struct HtmlError {
    pub code: String,
    pub line: Option<f64>,
    pub col: Option<f64>,
}

/// What cheerio's `load` gave: its parse errors and scripts, or a throw.
#[derive(Debug, Clone)]
pub(crate) enum HtmlScan {
    Read {
        errors: Vec<HtmlError>,
        scripts: Vec<Script>,
    },
    Threw,
}

/// What `@babel/parser`'s `parse` did.
#[derive(Debug, Clone)]
pub(crate) enum Babel {
    Ok,
    /// An `Error`: `loc.line`, `loc.column` (when both are finite), `reasonCode`, `message`.
    Error {
        loc: Option<(f64, f64)>,
        reason_code: Option<String>,
        message: String,
    },
    /// A throw that is not an `Error`.
    Other,
}

/// One acorn token (`onToken`); a string token's cooked value in UTF-16 units.
#[derive(Debug, Clone)]
pub(crate) struct Token {
    pub start: usize,
    pub end: usize,
    pub label: String,
    pub value: Option<Vec<u16>>,
}

/// acorn's tokens up to where it stopped, and where (`None`: it parsed; `Some(-1)`: a throw with
/// no position or not a `SyntaxError`).
#[derive(Debug, Clone)]
pub(crate) struct Tokens {
    pub tokens: Vec<Token>,
    pub error_pos: Option<i64>,
}

/// The three questions the check and the fixer ask. `Err` means the parsers could not be asked at
/// all (no node, no daemon build): the finalizer reports an internal error, as the daemon does for a
/// defect in its own finalizer.
pub(crate) trait Oracle {
    fn ask(&mut self, request: &Value) -> Result<Value, String>;

    fn html(&mut self, text: &str) -> Result<HtmlScan, String> {
        let answer = self.ask(&json!({ "op": "html", "text": text }))?;
        if answer.get("throws").is_some() {
            return Ok(HtmlScan::Threw);
        }
        let errors = list(&answer, "errors")?
            .iter()
            .map(|e| HtmlError {
                code: e
                    .get("code")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_owned(),
                line: e.get("startLine").and_then(Value::as_f64),
                col: e.get("startCol").and_then(Value::as_f64),
            })
            .collect();
        let scripts = list(&answer, "scripts")?
            .iter()
            .map(|s| Script {
                src: s.get("src").and_then(Value::as_bool).unwrap_or(false),
                kind: s.get("type").and_then(Value::as_str).map(str::to_owned),
                start_tag: s.get("startTag").filter(|t| t.is_object()).map(|t| {
                    (
                        offset(t.get("endOffset")),
                        t.get("endLine").and_then(Value::as_f64).unwrap_or(f64::NAN),
                        t.get("endCol").and_then(Value::as_f64).unwrap_or(f64::NAN),
                    )
                }),
                end_tag: s
                    .get("endTag")
                    .filter(|t| t.is_object())
                    .map(|t| offset(t.get("startOffset"))),
            })
            .collect();
        Ok(HtmlScan::Read { errors, scripts })
    }

    fn babel(&mut self, text: &str, options: &Value) -> Result<Babel, String> {
        let answer = self.ask(&json!({ "op": "babel", "text": text, "options": options }))?;
        if answer.get("ok").is_some() {
            return Ok(Babel::Ok);
        }
        let Some(error) = answer.get("error") else {
            return Ok(Babel::Other);
        };
        let finite = error
            .get("finite")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let loc = match (
            error.get("line").and_then(Value::as_f64),
            error.get("column").and_then(Value::as_f64),
        ) {
            (Some(line), Some(column)) if finite => Some((line, column)),
            _ => None,
        };
        Ok(Babel::Error {
            loc,
            reason_code: error
                .get("reasonCode")
                .and_then(Value::as_str)
                .map(str::to_owned),
            message: error
                .get("message")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_owned(),
        })
    }

    fn acorn(&mut self, text: &str) -> Result<Tokens, String> {
        let answer = self.ask(&json!({ "op": "acorn", "text": text }))?;
        let tokens = list(&answer, "tokens")?
            .iter()
            .map(|t| Token {
                start: offset(t.get("start")),
                end: offset(t.get("end")),
                label: t
                    .get("label")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_owned(),
                value: t.get("value").and_then(Value::as_array).map(|units| {
                    units
                        .iter()
                        .map(|u| u16::try_from(u.as_u64().unwrap_or(0)).unwrap_or(0))
                        .collect()
                }),
            })
            .collect();
        let error_pos = answer.get("errorPos").and_then(Value::as_i64);
        Ok(Tokens { tokens, error_pos })
    }
}

fn list<'a>(answer: &'a Value, key: &str) -> Result<&'a Vec<Value>, String> {
    if let Some(failed) = answer.get("failed") {
        return Err(format!("parser helper failed: {failed}"));
    }
    answer
        .get(key)
        .and_then(Value::as_array)
        .ok_or_else(|| format!("parser helper answered without {key}"))
}

fn offset(value: Option<&Value>) -> usize {
    value
        .and_then(Value::as_u64)
        .and_then(|v| usize::try_from(v).ok())
        .unwrap_or(0)
}

/// The helper the node oracle runs.
pub(crate) const HELPER: &str = include_str!("oracle.mjs");

/// OD-B18: how long one parser answer may take before the helper is stopped
/// (`SPEKIN_SYNTAX_HELPER_TIMEOUT_MS`, a positive whole number; 30 s otherwise). The daemon parses
/// in its own process and has no such bound; a helper that hangs here would hold the run's close.
const DEFAULT_ANSWER_TIMEOUT: Duration = Duration::from_secs(30);

fn answer_timeout() -> Duration {
    std::env::var("SPEKIN_SYNTAX_HELPER_TIMEOUT_MS")
        .ok()
        .and_then(|v| v.trim().parse::<u64>().ok())
        .filter(|ms| *ms > 0)
        .map_or(DEFAULT_ANSWER_TIMEOUT, Duration::from_millis)
}

/// The running helper: its process, its input, and its answer lines read on their own thread so a
/// read can be bounded.
struct Helper {
    child: Child,
    stdin: ChildStdin,
    answers: Receiver<std::io::Result<String>>,
}

/// The daemon's parsers, asked through one `node` process per finalizer call.
pub(crate) struct NodeOracle {
    node: PathBuf,
    package: PathBuf,
    child: Option<Helper>,
    timeout: Duration,
}

impl NodeOracle {
    /// `node` on `PATH` and the daemon under OpenDesign's checkout (`SPEKIN_OD_ROOT`), whose
    /// `node_modules` hold the pinned parsers.
    pub(crate) fn new(node: PathBuf, od_root: &Path) -> NodeOracle {
        NodeOracle {
            node,
            package: od_root.join("apps").join("daemon").join("package.json"),
            child: None,
            timeout: answer_timeout(),
        }
    }

    #[cfg(all(test, unix))]
    fn with_timeout(mut self, timeout: Duration) -> NodeOracle {
        self.timeout = timeout;
        self
    }

    fn start(&mut self) -> Result<&mut Helper, String> {
        if self.child.is_none() {
            let mut child = Command::new(&self.node)
                .arg("--input-type=module")
                .arg("-e")
                .arg(HELPER)
                .arg(&self.package)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
                .map_err(|e| format!("node could not start: {e}"))?;
            let stdin = child.stdin.take().ok_or("node has no stdin")?;
            let stdout = child.stdout.take().ok_or("node has no stdout")?;
            let (tx, answers) = mpsc::channel();
            std::thread::spawn(move || read_answers(BufReader::new(stdout), &tx));
            self.child = Some(Helper {
                child,
                stdin,
                answers,
            });
        }
        self.child
            .as_mut()
            .ok_or_else(|| "node did not start".to_owned())
    }

    /// Stops the helper (a hung or broken one); the next question starts a new one.
    fn stop(&mut self) {
        if let Some(mut helper) = self.child.take() {
            let _ = helper.child.kill();
            let _ = helper.child.wait();
        }
    }
}

/// Sends each answer line on; an empty string is the helper's end.
fn read_answers(mut stdout: BufReader<ChildStdout>, tx: &Sender<std::io::Result<String>>) {
    loop {
        let mut line = String::new();
        let read = stdout.read_line(&mut line);
        let done = !matches!(read, Ok(n) if n > 0);
        if tx.send(read.map(|_| line)).is_err() || done {
            return;
        }
    }
}

impl Oracle for NodeOracle {
    fn ask(&mut self, request: &Value) -> Result<Value, String> {
        let timeout = self.timeout;
        let helper = self.start()?;
        let mut line = request.to_string();
        line.push('\n');
        let written = helper
            .stdin
            .write_all(line.as_bytes())
            .and_then(|()| helper.stdin.flush());
        if let Err(e) = written {
            self.stop();
            return Err(format!("parser helper write: {e}"));
        }
        let answer = match helper.answers.recv_timeout(timeout) {
            Ok(Ok(answer)) if !answer.is_empty() => answer,
            Ok(Ok(_)) | Err(RecvTimeoutError::Disconnected) => {
                self.stop();
                return Err("parser helper ended".to_owned());
            }
            Ok(Err(e)) => {
                self.stop();
                return Err(format!("parser helper read: {e}"));
            }
            Err(RecvTimeoutError::Timeout) => {
                self.stop();
                return Err(format!(
                    "parser helper gave no answer in {} ms",
                    timeout.as_millis()
                ));
            }
        };
        serde_json::from_str(&answer).map_err(|e| format!("parser helper answer: {e}"))
    }
}

impl Drop for NodeOracle {
    fn drop(&mut self) {
        if let Some(Helper {
            mut child, stdin, ..
        }) = self.child.take()
        {
            drop(stdin);
            let _ = child.wait();
        }
    }
}

#[cfg(test)]
/// Recorded answers, keyed by the request's JSON text; with `live`, a miss is asked and recorded.
pub(crate) struct TapeOracle<'a> {
    pub tape: BTreeMap<String, Value>,
    pub live: Option<&'a mut dyn Oracle>,
    pub misses: usize,
}

#[cfg(test)]
impl Oracle for TapeOracle<'_> {
    fn ask(&mut self, request: &Value) -> Result<Value, String> {
        let key = request.to_string();
        if let Some(answer) = self.tape.get(&key) {
            return Ok(answer.clone());
        }
        self.misses += 1;
        let Some(live) = self.live.as_mut() else {
            return Err(format!("no recorded answer for {}", preview(&key)));
        };
        let answer = live.ask(request)?;
        self.tape.insert(key, answer.clone());
        Ok(answer)
    }
}

#[cfg(test)]
fn preview(text: &str) -> String {
    text.chars().take(120).collect()
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;
    use std::time::Instant;

    /// OD-B18: a helper that never answers is stopped after the bound, and the error is what the
    /// check turns into its `internal_error` outcome; the next question starts a new helper.
    #[test]
    fn a_hung_helper_is_stopped_after_the_bound() {
        let dir = tempfile::tempdir().unwrap();
        let fake = dir.path().join("node");
        std::fs::write(&fake, "#!/bin/sh\nexec sleep 30\n").unwrap();
        std::fs::set_permissions(&fake, std::fs::Permissions::from_mode(0o755)).unwrap();
        let mut oracle = NodeOracle::new(fake, dir.path()).with_timeout(Duration::from_millis(200));
        let started = Instant::now();
        let err = oracle.ask(&json!({"op": "html", "text": ""})).unwrap_err();
        assert_eq!(err, "parser helper gave no answer in 200 ms");
        assert!(
            started.elapsed() < Duration::from_secs(5),
            "{:?}",
            started.elapsed()
        );
        assert!(oracle.child.is_none(), "the hung helper is stopped");
        let again = oracle.ask(&json!({"op": "html", "text": ""})).unwrap_err();
        assert_eq!(again, "parser helper gave no answer in 200 ms");
    }

    /// A helper that ends without answering is an error at once, not a wait.
    #[test]
    fn a_helper_that_ends_is_an_error() {
        let dir = tempfile::tempdir().unwrap();
        let fake = dir.path().join("node");
        std::fs::write(&fake, "#!/bin/sh\nexit 0\n").unwrap();
        std::fs::set_permissions(&fake, std::fs::Permissions::from_mode(0o755)).unwrap();
        let mut oracle = NodeOracle::new(fake, dir.path()).with_timeout(Duration::from_secs(20));
        let started = Instant::now();
        let err = oracle.ask(&json!({"op": "html", "text": ""})).unwrap_err();
        assert!(
            err == "parser helper ended" || err.starts_with("parser helper write"),
            "{err}"
        );
        assert!(started.elapsed() < Duration::from_secs(10));
    }
}
