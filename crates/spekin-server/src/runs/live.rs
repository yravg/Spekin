//! OD-B9: the runs this server started (behind `SPEKIN_ENGINE_RUNS=rust`), held in memory as the
//! daemon holds its own (`createChatRunService`, vendor/open-design/apps/daemon/src/runtimes/runs.ts):
//! every event is numbered from 1, appended to `od/runs/<id>/events.jsonl` and sent to the open
//! event streams; `state.json` is rewritten whole (by rename, mode 0600) when the run starts, fails
//! and ends. A run that ended stays here for 30 minutes, then its folder answers for it (OD-B8).
//!
//! Ported from the OpenDesign daemon (Apache-2.0, copyright the OpenDesign authors; see NOTICE).

use std::collections::HashMap;
use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use tokio::sync::broadcast;

use super::js::Js;

/// How long an ended run stays in memory (`ttlMs` in the daemon).
const KEPT_AFTER_END: Duration = Duration::from_secs(30 * 60);

/// One event as it is sent and journalled.
#[derive(Debug, Clone)]
pub(crate) struct Frame {
    pub id: u64,
    pub event: String,
    /// `JSON.stringify(data)`.
    pub data: String,
    pub timestamp: f64,
}

impl Frame {
    /// The journal line, `JSON.stringify({id, event, data, timestamp})`.
    fn line(&self) -> String {
        let mut event = String::new();
        let quoted = Js::Str(self.event.clone()).stringify();
        event.push_str(&quoted);
        format!(
            "{{\"id\":{},\"event\":{event},\"data\":{},\"timestamp\":{}}}\n",
            self.id,
            self.data,
            super::js::number(self.timestamp)
        )
    }
}

/// The fields of a run's record (`durableRunState`), in the daemon's order.
#[derive(Debug, Clone)]
pub(crate) struct Record {
    pub id: String,
    pub project_id: String,
    pub conversation_id: String,
    pub assistant_message_id: String,
    pub client_request_id: Js,
    pub request_fingerprint: String,
    pub strategy_rollout_decision: Js,
    pub app_version_info: Js,
    pub status: String,
    pub created_at: f64,
    pub updated_at: f64,
    pub started_at: Option<f64>,
    pub terminal_at: Option<f64>,
    pub exit_code: Option<f64>,
    pub signal: Option<String>,
    pub error: Option<String>,
    pub error_code: Option<String>,
    pub cancel_origin: Option<String>,
    /// OD-B18: the failure classification of a failed run (`failureCategory`, `failureDetail`,
    /// `failureAction`, `retryable`), the watchdog that ended it (`terminalTrigger`), whether the
    /// next turn can resume its session (`resumable`), and the same-run retries (`retryAttemptCount`).
    pub failure_category: Option<String>,
    pub failure_detail: Option<String>,
    pub failure_action: Option<String>,
    pub retryable: Option<bool>,
    pub terminal_trigger: Option<String>,
    pub resumable: bool,
    pub retry_attempt_count: Option<f64>,
    pub ended_with_unfinished_work: bool,
    pub user_prompt: String,
    pub client_type: String,
    /// The model asked for (`run.model`), when one was.
    pub model: Option<String>,
    /// OD-B10: the composed prompt's telemetry and stable-prompt cache record.
    pub prompt_telemetry: Option<Js>,
    pub prompt_cache: Option<Js>,
    /// OD-B13: the project files the run touched (`artifactCount`, `artifactPaths`); the paths are
    /// set once the end of the run has diffed the project.
    pub artifact_count: f64,
    pub artifact_paths: Option<Vec<String>>,
    /// OD-B13: `deliverableValid`, `deliverableValidation`, `deliverableEntryFile`,
    /// `deliverableArtifactKind`, in that order, once a status read has computed them.
    pub deliverable: Vec<(String, Js)>,
    /// OD-B16 (card 4c): the syntax check of a succeeded run's Web deliverable
    /// (`deliverableSyntaxRepair`, `deliverableSyntaxValidation`), once it ran.
    pub deliverable_syntax_repair: Option<Js>,
    pub deliverable_syntax_validation: Option<Js>,
    /// OD-B13: the diff's touched paths, absolute (`artifactOutcome.diff.touchedPaths`), kept in
    /// memory for the status read's deliverable check; not written to state.json.
    pub touched_paths: Option<Vec<String>>,
    /// OD-B14: the OD Next fields of a run on the OD Next path.
    pub od_next: Option<OdNextFields>,
}

/// OD-B14: what `state.json` keeps of an OD Next run: its applied strategy snapshot, the task as the
/// run last saw it (`run.strategyTask`) and the frozen task inputs it owns.
#[derive(Debug, Clone)]
pub(crate) struct OdNextFields {
    pub snapshot_id: String,
    pub strategy_task: Js,
    pub task_input_snapshot: Js,
}

impl Record {
    /// `durableRunState(run)` for the fields a run started here has.
    pub fn state(&self) -> Js {
        let opt = |v: &Option<String>| v.clone().map_or(Js::Null, Js::Str);
        let mut state = Js::obj()
            .with("schemaVersion", 1.0)
            .with("id", self.id.as_str())
            .with("projectId", self.project_id.as_str())
            .with("conversationId", self.conversation_id.as_str())
            .with("assistantMessageId", self.assistant_message_id.as_str())
            .with("clientRequestId", self.client_request_id.clone())
            .with("requestFingerprint", self.request_fingerprint.as_str())
            .with(
                "appliedPluginSnapshotId",
                self.od_next
                    .as_ref()
                    .map_or(Js::Null, |od| Js::from(od.snapshot_id.as_str())),
            )
            .with(
                "strategyRolloutDecision",
                self.strategy_rollout_decision.clone(),
            )
            .with("agentId", "claude")
            .with("appVersionInfo", self.app_version_info.clone())
            .with("status", self.status.as_str())
            .with("createdAt", self.created_at)
            .with("updatedAt", self.updated_at);
        state.set("startedAt", self.started_at.map_or(Js::Null, Js::Num));
        let mut state = state
            .with("terminalAt", self.terminal_at.map_or(Js::Null, Js::Num))
            .with("exitCode", self.exit_code.map_or(Js::Null, Js::Num))
            .with("signal", opt(&self.signal))
            .with("error", opt(&self.error))
            .with("errorCode", opt(&self.error_code))
            .with("failureCategory", opt(&self.failure_category))
            .with("failureDetail", opt(&self.failure_detail))
            .with("failureAction", opt(&self.failure_action))
            .with("retryable", self.retryable.map_or(Js::Null, Js::Bool))
            .with("cancelOrigin", opt(&self.cancel_origin))
            .with("terminalTrigger", opt(&self.terminal_trigger))
            .with("resumable", self.resumable)
            .with("artifactCount", self.artifact_count);
        if let Some(paths) = &self.artifact_paths {
            state.set(
                "artifactPaths",
                Js::Arr(paths.iter().map(|p| Js::from(p.as_str())).collect()),
            );
        }
        let mut state = state
            .with("endedWithUnfinishedWork", self.ended_with_unfinished_work)
            .with("userPrompt", self.user_prompt.as_str());
        if let Some(model) = &self.model {
            state.set("model", Js::Str(model.clone()));
        }
        state = state.with("designSystemSelectionSource", "none");
        // OD-B15: a production run the daemon starts itself has no client type.
        if !self.client_type.is_empty() {
            state.set("clientType", Js::from(self.client_type.as_str()));
        }
        state.set("workspaceScope", Js::Null);
        for (key, value) in [
            ("promptTelemetry", &self.prompt_telemetry),
            ("promptCache", &self.prompt_cache),
        ] {
            if let Some(value) = value {
                state.set(key, value.clone());
            }
        }
        let mut state = state.with("cumulativeRetryAttemptCount", 0.0);
        // OD-B18: set once a same-run retry or a reseed was decided (`retryAttemptCount`).
        if let Some(count) = self.retry_attempt_count {
            state.set("retryAttemptCount", Js::Num(count));
        }
        let mut state = state
            .with("manualResumeAttemptCount", 0.0)
            .with("rechargeWaitDurationMs", 0.0);
        for (key, value) in &self.deliverable {
            state.set(key, value.clone());
        }
        if let Some(repair) = &self.deliverable_syntax_repair {
            state.set("deliverableSyntaxRepair", repair.clone());
        }
        if let Some(validation) = &self.deliverable_syntax_validation {
            state.set("deliverableSyntaxValidation", validation.clone());
        }
        if let Some(od) = &self.od_next {
            state.set("strategyTask", od.strategy_task.clone());
            state.set("odNextTaskInputSnapshot", od.task_input_snapshot.clone());
        }
        state
    }
}

/// What a run holds while it lives.
pub(crate) struct Inner {
    pub record: Record,
    pub frames: Vec<Frame>,
    next_id: u64,
    journal: Option<std::fs::File>,
    journal_closed: bool,
    /// The agent's process group, for a stop.
    pub child_group: Option<i32>,
    pub cancel_requested: bool,
    /// OD-B18: when a stop saw the agent gone (`recordChildExitObserved`), for the status answer.
    pub child_exit_observed_at: Option<f64>,
    /// OD-B18: the run's committed side effects, over every attempt (`sideEffectLedger`).
    pub ledger: super::ledger::Ledger,
    /// OD-B18: the same-run retries and the resume reseed (`retryAttemptCount`, `retryOriginFailure`,
    /// `resumeAutoReseeded`, ...), and this attempt's stderr (`failureStderrWindow`, 32 KiB).
    pub attempts: Attempts,
    pub stderr_window: String,
    /// OD-B22: streamed visible reply text captured for post-run memory extraction (32 KiB cap).
    pub memory_reply: String,
    pub memory_reply_utf16: usize,
}

/// OD-B18: what a run keeps across its attempts.
#[derive(Debug, Default)]
pub(crate) struct Attempts {
    /// Attempts started (the first is 1).
    pub started: u32,
    /// `retryAttemptCount`, `retryMaxAttempts`, `retryStrategy`.
    pub count: f64,
    pub max_attempts: Option<Js>,
    pub strategy: Option<Js>,
    /// `retryOriginFailure`, `retryOriginErrorCode`: what made attempt 0 retry.
    pub origin_failure: Option<Js>,
    pub origin_error_code: Option<String>,
    /// `resumeAutoReseeded`.
    pub reseeded: bool,
    /// OD-B19 (card 2b): `nativeSessionContinueAttemptCount`, and the session the next attempt
    /// continues (`nativeSessionContinuePending`).
    pub native_continues: f64,
    pub continue_pending: Option<ContinuePending>,
}

/// OD-B19 (card 2b): a post-tool native-session continue the next attempt makes (server.ts
/// `run.nativeSessionContinuePending`): the session, its stable prompt hash and sections, and the
/// input tokens it last saw.
#[derive(Debug, Clone)]
pub(crate) struct ContinuePending {
    pub session: String,
    pub stable_hash: String,
    pub sections: String,
    pub input_tokens: Option<f64>,
}

impl Inner {
    pub fn finished(&self) -> bool {
        matches!(
            self.record.status.as_str(),
            "succeeded" | "failed" | "canceled"
        )
    }

    /// OD-B18: whether the `end` frame went out. The record turns terminal a little before it
    /// (the message, the task's end), and a reader that stops at the status would miss it.
    pub fn ended(&self) -> bool {
        self.finished() && self.frames.last().is_some_and(|f| f.event == "end")
    }
}

/// One run this server started.
pub(crate) struct LiveRun {
    pub folder: PathBuf,
    inner: Mutex<Inner>,
    tx: broadcast::Sender<Frame>,
    /// OD-B13: the agent's stream-json stdin while it is open (`run.stdinOpen`), shared by the
    /// run (opening prompt, clean turn end) and steering (`POST /od/api/runs/{id}/steer`).
    pub stdin: tokio::sync::Mutex<Option<tokio::process::ChildStdin>>,
}

impl LiveRun {
    pub fn new(folder: PathBuf, record: Record) -> Arc<LiveRun> {
        let (tx, _) = broadcast::channel(4096);
        Arc::new(LiveRun {
            folder,
            inner: Mutex::new(Inner {
                record,
                frames: Vec::new(),
                next_id: 1,
                journal: None,
                journal_closed: false,
                child_group: None,
                cancel_requested: false,
                child_exit_observed_at: None,
                ledger: super::ledger::Ledger::default(),
                attempts: Attempts::default(),
                stderr_window: String::new(),
                memory_reply: String::new(),
                memory_reply_utf16: 0,
            }),
            tx,
            stdin: tokio::sync::Mutex::new(None),
        })
    }

    pub fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The live events after `cursor`, and a receiver for the rest; `None` once the run ended.
    pub fn follow(&self, cursor: f64) -> (Vec<Frame>, Option<broadcast::Receiver<Frame>>) {
        let inner = self.lock();
        #[allow(clippy::cast_precision_loss)] // Event numbers stay far below 2^53.
        let after: Vec<Frame> = inner
            .frames
            .iter()
            .filter(|f| f.id as f64 > cursor)
            .cloned()
            .collect();
        let rx = (!inner.ended()).then(|| self.tx.subscribe());
        (after, rx)
    }

    /// `emit(run, event, data, timestamp)`: number the event, keep it, write it to the journal and
    /// send it. `start`, `error` and `end` also save the record. Returns the frame.
    pub fn emit(&self, event: &str, data: &Js, timestamp: f64, save: bool) -> Frame {
        let mut inner = self.lock();
        if event == "error" {
            let read = |v: Option<&Js>| {
                v.and_then(Js::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_owned)
            };
            let nested = data.get("error");
            if let Some(message) =
                read(nested.and_then(|e| e.get("message"))).or_else(|| read(data.get("message")))
            {
                inner.record.error = Some(message);
            }
            if let Some(code) =
                read(nested.and_then(|e| e.get("code"))).or_else(|| read(data.get("code")))
            {
                inner.record.error_code = Some(code);
            }
        }
        let frame = Frame {
            id: inner.next_id,
            event: event.to_owned(),
            data: data.stringify(),
            timestamp,
        };
        inner.next_id += 1;
        // OD-B18: `onEventEmitted` folds the side effects before the ring can drop the event.
        inner.ledger.fold(event, data);
        inner.frames.push(frame.clone());
        if inner.frames.len() > 2000 {
            let extra = inner.frames.len() - 2000;
            inner.frames.drain(..extra);
        }
        inner.record.updated_at = timestamp;
        if event == "start" && inner.record.started_at.is_none() {
            inner.record.started_at = Some(timestamp);
        }
        if save && matches!(event, "start" | "error" | "end") {
            save_state(&self.folder, &inner.record);
        }
        if !inner.journal_closed {
            if inner.journal.is_none() {
                let _ = std::fs::create_dir_all(&self.folder);
                inner.journal = std::fs::OpenOptions::new()
                    .create(true)
                    .append(true)
                    .open(self.folder.join("events.jsonl"))
                    .ok();
            }
            if let Some(journal) = inner.journal.as_mut() {
                let _ = journal.write_all(frame.line().as_bytes());
            }
        }
        if event == "end" {
            inner.journal = None;
            inner.journal_closed = true;
        }
        let _ = self.tx.send(frame.clone());
        frame
    }

    pub fn save(&self) {
        let inner = self.lock();
        save_state(&self.folder, &inner.record);
    }
}

/// `atomicWriteJson`: `state.json` written whole beside it and renamed over it, mode 0600.
pub(crate) fn save_state(folder: &Path, record: &Record) {
    write_state(folder, &record.state());
}

/// OD-B18: a run's whole `state.json` (the restart reconcile rewrites one it read).
pub(crate) fn write_state(folder: &Path, state: &Js) {
    let _ = std::fs::create_dir_all(folder);
    let path = folder.join("state.json");
    let temp = folder.join(format!(
        "state.json.{}.{}.tmp",
        std::process::id(),
        crate::projects::new_id()
    ));
    let text = state.stringify() + "\n";
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt as _;
        options.mode(0o600);
    }
    let written = options
        .open(&temp)
        .and_then(|mut file| file.write_all(text.as_bytes()))
        .and_then(|()| std::fs::rename(&temp, &path));
    if written.is_err() {
        let _ = std::fs::remove_file(&temp);
    }
}

/// The runs this server started, by id.
#[derive(Default)]
pub(crate) struct LiveRuns {
    runs: Mutex<HashMap<String, Arc<LiveRun>>>,
    /// OD-B13: `clientRequestId` to run id for every run this server started (`runIdsByClientRequestId`);
    /// kept after a run is forgotten, as the daemon keeps it while it runs.
    requests: Mutex<HashMap<String, String>>,
}

impl LiveRuns {
    fn map(&self) -> MutexGuard<'_, HashMap<String, Arc<LiveRun>>> {
        self.runs.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn get(&self, id: &str) -> Option<Arc<LiveRun>> {
        self.map().get(id).cloned()
    }

    pub fn insert(&self, run: Arc<LiveRun>) {
        let (id, request) = {
            let inner = run.lock();
            (
                inner.record.id.clone(),
                inner.record.client_request_id.as_str().map(str::to_owned),
            )
        };
        if let Some(request) = request.filter(|r| !r.is_empty()) {
            self.requests
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .insert(request, id.clone());
        }
        self.map().insert(id, run);
    }

    /// The run this server started for a `clientRequestId`, if any.
    pub fn for_request(&self, request: &str) -> Option<String> {
        self.requests
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .get(request)
            .cloned()
    }

    /// Whether a run in this conversation is still working.
    pub fn working_in(&self, conversation: &str) -> bool {
        self.map().values().any(|run| {
            let inner = run.lock();
            inner.record.conversation_id == conversation && !inner.finished()
        })
    }

    /// Forget a run 30 minutes after it ended; its folder answers for it after that.
    pub fn forget_later(self: &Arc<Self>, id: String) {
        let runs = Arc::clone(self);
        tokio::spawn(async move {
            tokio::time::sleep(KEPT_AFTER_END).await;
            runs.map().remove(&id);
        });
    }
}
