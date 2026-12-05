//! The engine's run folders, `od/runs/<id>/` (`state.json` and `events.jsonl`), read as the daemon
//! reads them back (`hydrateDurableRun`, runtimes/runs.ts). Nothing here writes: the daemon is the
//! one writer, and while it holds a run in memory it knows more than the folder does.

use std::path::{Path, PathBuf};

use serde_json::{Map, Value};

use super::journal::{self, Record};
use crate::conversations::db::truthy;

/// How long the engine keeps a run that ended in memory (`ttlMs`).
const KEPT_MS: f64 = 30.0 * 60.0 * 1000.0;
/// Its clock starts when the end is committed, a little after the record's `terminalAt`.
const MARGIN_MS: f64 = 60.0 * 1000.0;

const RESTART_ERROR: &str = r#"{"error":{"code":"DAEMON_RESTARTED","message":"Run interrupted because the daemon restarted.","retryable":true}}"#;

/// One run's folder and its record.
pub(crate) struct Stored {
    pub state: Map<String, Value>,
    folder: PathBuf,
    /// OD-B18: a run of this server's that its restart cut off, after its record lost the mark
    /// (the engine keeps that fact in memory; this server keeps it in the run's mark).
    pub cut_by_restart: bool,
}

/// `readDurableRunState`, and the check that the record names its own folder.
pub(crate) fn read(runs: &Path, id: &str) -> Option<Stored> {
    if id.is_empty() || id == "." || id == ".." || id.contains(['/', '\\', '\0']) {
        return None;
    }
    let folder = runs.join(id);
    let bytes = std::fs::read(folder.join("state.json")).ok()?;
    let Ok(Value::Object(state)) = serde_json::from_str(&String::from_utf8_lossy(&bytes)) else {
        return None;
    };
    let version = state.get("schemaVersion").and_then(Value::as_f64);
    let named = state.get("id").and_then(Value::as_str);
    let status = state.get("status").is_some_and(Value::is_string);
    (version == Some(1.0) && named == Some(id) && status).then_some(Stored {
        state,
        folder,
        cut_by_restart: false,
    })
}

/// Every run folder with a record the engine can read.
pub(crate) fn all(runs: &Path) -> std::io::Result<Vec<Stored>> {
    let entries = match std::fs::read_dir(runs) {
        Ok(entries) => entries,
        // A fresh data folder has no runs yet.
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error),
    };
    let mut found = Vec::new();
    for entry in entries {
        if let Some(name) = entry?.file_name().to_str() {
            found.extend(read(runs, name));
        }
    }
    Ok(found)
}

impl Stored {
    pub fn text(&self, key: &str) -> Option<&str> {
        self.state.get(key).and_then(Value::as_str)
    }

    pub fn finished(&self) -> bool {
        matches!(
            self.text("status"),
            Some("succeeded" | "failed" | "canceled")
        )
    }

    /// Whether the engine, too, answers this run from its folder: it ended before the engine now
    /// running started, or longer ago than the engine keeps an ended run in memory.
    pub fn settled(&self, now: i64, engine_started: Option<i64>) -> bool {
        let figure = |key| self.state.get(key).and_then(Value::as_f64);
        let Some(ended) = figure("terminalAt").or_else(|| figure("updatedAt")) else {
            return false;
        };
        #[allow(clippy::cast_precision_loss)] // Milliseconds since 1970 fit a float exactly.
        let (now, started) = (now as f64, engine_started.map(|at| at as f64));
        self.finished()
            && (started.is_some_and(|at| ended < at) || now - ended > KEPT_MS + MARGIN_MS)
    }

    /// A run the engine cut off at a restart and has rewritten since: its mark is gone from the
    /// record, while the engine that made the cut still adds the closing frames from memory.
    pub fn cut_off_unmarked(&self) -> bool {
        self.text("errorCode") == Some("DAEMON_RESTARTED")
            && self.text("terminalRecoveryReason") != Some("daemon_restart")
            && !self.cut_by_restart
    }

    /// The run's folder.
    pub fn folder(&self) -> &Path {
        &self.folder
    }

    /// The journal's path, as the engine names it in a status.
    pub fn events_path(&self) -> PathBuf {
        self.folder.join("events.jsonl")
    }

    /// The journal, with the frames the engine adds for a run a restart of the daemon cut off.
    pub fn events(&self) -> Vec<Record> {
        let bytes = std::fs::read(self.events_path()).unwrap_or_default();
        let mut events = journal::parse(&String::from_utf8_lossy(&bytes));
        if self.text("terminalRecoveryReason") != Some("daemon_restart") && !self.cut_by_restart {
            return events;
        }
        let at = self
            .state
            .get("terminalAt")
            .filter(|v| !v.is_null())
            .or_else(|| self.state.get("updatedAt"));
        let mut next = events.iter().fold(0.0_f64, |max, r| max.max(r.id)) + 1.0;
        // A run the restart stopped ends `canceled`; an older record that was failed this way
        // keeps its failed replay, error and all.
        let stopped = self.text("status") == Some("canceled");
        let mut add = |event: &str, raw: String| {
            events.push(Record {
                id: next,
                event: event.to_owned(),
                data: serde_json::from_str(&raw).unwrap_or(Value::Null),
                raw: Some(raw),
                timestamp: at.and_then(Value::as_f64),
            });
            next += 1.0;
        };
        if !stopped {
            add("error", RESTART_ERROR.to_owned());
        }
        let (code, status) = if stopped {
            ("null", "canceled")
        } else {
            ("1", "failed")
        };
        let ended = at.map_or(String::new(), |at| format!(r#""terminalAt":{at},"#));
        let unfinished = truthy(self.state.get("endedWithUnfinishedWork"));
        add(
            "end",
            format!(
                r#"{{"code":{code},"signal":null,"status":"{status}",{ended}"resumable":false,"endedWithUnfinishedWork":{unfinished}}}"#
            ),
        );
        events
    }
}
