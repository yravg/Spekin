//! OD-B14 (run cards 3d and 3e): an OD Next first turn this server starts and ends, as the daemon's
//! `startChatRun` runs one: the reply filter every OD Next run streams its text through
//! (`strategies/od-next/protocol.ts`, `production-marker.ts`), the task's display timing
//! (`strategies/task-display.ts` `recordStrategyTaskRunLifecycle`), the settlement of the turn
//! (`marker-settlement.ts` `settleMarkerTurn` through `task-store.ts`
//! `compareAndTransitionStrategyTaskExecution`), the write evidence
//! (`run-write-evidence.ts`, `intent-resolution-store.ts`), the terminal reconcile of a failed or
//! stopped run (`reconcileStrategyTaskRunTerminal`), a stop's `cancelStrategyTaskExecution`, the
//! child evidence coverage of a claude run (`claude-child-evidence.ts`) and the file names of the
//! empty-answer fallback (`server.ts` `filesystemWriteFileNamesFromRunEvents`).

use std::sync::OnceLock;

use regex::Regex;
use rusqlite::{Connection, OptionalExtension, params};

use super::js::Js;

fn utf16_len(text: &str) -> usize {
    text.encode_utf16().count()
}

/// `text.slice(-n)` for a tail of whole characters.
fn tail_units(text: &str, n: usize) -> String {
    let mut units = 0;
    let mut start = text.len();
    for (index, ch) in text.char_indices().rev() {
        units += ch.len_utf16();
        if units > n {
            break;
        }
        start = index;
    }
    text[start..].to_owned()
}

/// JavaScript's `String.prototype.trim`.
pub(crate) fn js_trim(text: &str) -> &str {
    text.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

fn regex(cell: &'static OnceLock<Regex>, pattern: &str) -> &'static Regex {
    cell.get_or_init(|| Regex::new(pattern).expect("a valid pattern"))
}

const LEGACY_TAGS: [&str; 2] = ["open-design-plan-contract", "open-design-runtime-state"];

/// `new LegacyBlockFilter().push(text, true)`: a whole stored reply without its legacy blocks.
pub(crate) fn legacy_visible(text: &str) -> String {
    LegacyFilter::default().push(text, true)
}

/// `LegacyBlockFilter`: display-only removal of historical machine blocks.
#[derive(Default)]
struct LegacyFilter {
    pending: String,
    closing: Option<String>,
}

impl LegacyFilter {
    fn buffered(&self) -> bool {
        !self.pending.is_empty() || self.closing.is_some()
    }

    fn push(&mut self, chunk: &str, finish: bool) -> String {
        self.pending.push_str(chunk);
        let mut out = String::new();
        while !self.pending.is_empty() {
            if let Some(closing) = self.closing.clone() {
                match self.pending.to_ascii_lowercase().find(&closing) {
                    None => {
                        self.pending = if finish {
                            String::new()
                        } else {
                            tail_units(&self.pending, closing.len())
                        };
                        break;
                    }
                    Some(end) => {
                        self.pending = self.pending[end + closing.len()..].to_owned();
                        self.closing = None;
                        continue;
                    }
                }
            }
            let lower = self.pending.to_ascii_lowercase();
            let found = LEGACY_TAGS
                .iter()
                .filter_map(|tag| lower.find(&format!("<{tag}")).map(|at| (at, *tag)))
                .min_by_key(|(at, _)| *at);
            if let Some((at, tag)) = found {
                out.push_str(&self.pending[..at]);
                out.push('\n');
                self.pending = self.pending[at..].to_owned();
                match self.pending.find('>') {
                    None => {
                        if finish || utf16_len(&self.pending) > 4096 {
                            self.closing = Some(format!("</{tag}>"));
                            self.pending.clear();
                        }
                        break;
                    }
                    Some(end) => {
                        self.pending = self.pending[end + 1..].to_owned();
                        self.closing = Some(format!("</{tag}>"));
                        continue;
                    }
                }
            }
            let mut hold = 0;
            if !finish {
                for tag in LEGACY_TAGS {
                    let prefix = format!("<{tag}");
                    for n in 1..prefix.len() {
                        if lower.ends_with(&prefix[..n]) {
                            hold = hold.max(n);
                        }
                    }
                }
            }
            let cut = self.pending.len() - hold;
            out.push_str(&self.pending[..cut]);
            self.pending = self.pending[cut..].to_owned();
            break;
        }
        out
    }
}

static FENCE: OnceLock<Regex> = OnceLock::new();
static FENCE_CLOSE: OnceLock<Regex> = OnceLock::new();
static RESERVED: OnceLock<Regex> = OnceLock::new();
static INDENTED: OnceLock<Regex> = OnceLock::new();
static TAG: OnceLock<Regex> = OnceLock::new();
static BARE: OnceLock<Regex> = OnceLock::new();
static ESCAPES: OnceLock<Regex> = OnceLock::new();
static BACKTICKS: OnceLock<Regex> = OnceLock::new();
static NEWLINE: OnceLock<Regex> = OnceLock::new();

fn fence() -> &'static Regex {
    regex(&FENCE, r"^ {0,3}(`{3,}|~{3,})")
}

fn reserved() -> &'static Regex {
    regex(&RESERVED, r"(?i)^ {0,3}<?od-production-ready(?-u:\b)")
}

/// `ProductionMarkerStream`: the terminal `<od-production-ready key="..." />` line, kept out of
/// the visible reply, and whether it ended the reply with the run's key.
struct Marker {
    key: String,
    pending: String,
    fence: Option<String>,
    passthrough_line: bool,
    discarding_line: bool,
    matches: u32,
    last_was_marker: bool,
    line_trusted: bool,
}

impl Marker {
    fn new(key: &str) -> Marker {
        Marker {
            key: key.to_owned(),
            pending: String::new(),
            fence: None,
            passthrough_line: false,
            discarding_line: false,
            matches: 0,
            last_was_marker: false,
            line_trusted: true,
        }
    }

    fn push(&mut self, chunk: &str, finishing: bool, assistant_text: bool) -> String {
        self.line_trusted &= assistant_text;
        self.pending.push_str(chunk);
        let mut output = String::new();
        while let Some(end) = self.pending.find('\n') {
            let line = self.pending[..=end].to_owned();
            self.pending = self.pending[end + 1..].to_owned();
            output.push_str(&self.line(&line));
            self.line_trusted = assistant_text;
        }
        if finishing {
            let rest = std::mem::take(&mut self.pending);
            output.push_str(&self.line(&rest));
        } else if utf16_len(&self.pending) > 4096 {
            // Bound buffering even for a malformed, unterminated control line.
            let held = reserved().is_match(&self.pending);
            if self.fence.is_none() {
                self.fence = fence().captures(&self.pending).map(|c| c[1].to_owned());
            }
            self.discarding_line |= held;
            self.passthrough_line = true;
            self.last_was_marker = false;
            if !self.discarding_line {
                output.push_str(&self.pending);
            }
            self.pending.clear();
        }
        output
    }

    fn ready(&self) -> bool {
        self.matches >= 1 && self.last_was_marker
    }

    fn line(&mut self, line: &str) -> String {
        if self.passthrough_line {
            self.passthrough_line = false;
            let discard = self.discarding_line;
            self.discarding_line = false;
            return if discard {
                String::new()
            } else {
                line.to_owned()
            };
        }
        let trimmed = js_trim(line);
        let opened = fence().captures(line).map(|c| c[1].to_owned());
        let in_fence = self.fence.is_some();
        if let Some(found) = &opened {
            match &self.fence {
                None => self.fence = Some(found.clone()),
                Some(open) => {
                    if found.chars().next() == open.chars().next()
                        && found.len() >= open.len()
                        && regex(&FENCE_CLOSE, r"^ {0,3}(?:`+|~+)\s*$").is_match(line)
                    {
                        self.fence = None;
                    }
                }
            }
        }
        if !trimmed.is_empty() {
            self.last_was_marker = false;
        }
        if !in_fence
            && opened.is_none()
            && !regex(&INDENTED, r"^(?: {4}|\t| {0,3}>)").is_match(line)
        {
            let found = regex(&TAG, r#"<od-production-ready key="([a-f0-9]+)"?\s*/?>\s*$"#)
                .captures(line)
                .or_else(|| {
                    regex(&BARE, r#"^ {0,3}od-production-ready key="([a-f0-9]+)"\s*$"#)
                        .captures(line)
                });
            if let Some(found) = found {
                let start = found.get(0).map_or(0, |m| m.start());
                let prefix = &line[..start];
                let escapes = regex(&ESCAPES, r"\\+$")
                    .find(prefix)
                    .map_or(0, |m| m.as_str().len());
                if escapes % 2 == 1 || inside_inline_code(prefix) {
                    return line.to_owned();
                }
                if self.line_trusted && !self.key.is_empty() && &found[1] == self.key.as_str() {
                    self.matches += 1;
                    self.last_was_marker = true;
                }
                return if js_trim(prefix).is_empty() {
                    String::new()
                } else {
                    let newline = regex(&NEWLINE, r"\r?\n$")
                        .find(line)
                        .map_or("", |m| m.as_str());
                    format!("{prefix}{newline}")
                };
            }
            // Display-only cleanup of malformed control lines; they do not authorize production.
            if reserved().is_match(line) {
                return String::new();
            }
        }
        line.to_owned()
    }
}

/// Backtick runs of the same length delimit Markdown code spans.
fn inside_inline_code(text: &str) -> bool {
    let mut delimiter = 0;
    for run in regex(&BACKTICKS, "`+").find_iter(text) {
        let escapes = text[..run.start()]
            .chars()
            .rev()
            .take_while(|c| *c == '\\')
            .count();
        if delimiter == 0 && escapes % 2 == 1 {
            continue;
        }
        if delimiter == 0 {
            delimiter = run.len();
        } else if delimiter == run.len() {
            delimiter = 0;
        }
    }
    delimiter != 0
}

/// `createOdNextRunProtocol`: every text delta of an OD Next run goes through it.
pub(crate) struct Protocol {
    marker: Marker,
    filter: LegacyFilter,
    visible: String,
    buffered_trusted: bool,
}

/// The parsed reply (`OdNextReply`) and the tail `finish` released.
pub(crate) struct Reply {
    pub visible_text: String,
    pub production_ready: bool,
    pub tail: String,
}

impl Protocol {
    pub(crate) fn new(key: &str) -> Protocol {
        Protocol {
            marker: Marker::new(key),
            filter: LegacyFilter::default(),
            visible: String::new(),
            buffered_trusted: true,
        }
    }

    /// The visible part of a text delta (empty: held or dropped).
    pub(crate) fn push(&mut self, delta: &str) -> String {
        let filtered = self.filter.push(delta, false);
        let visible = self.marker.push(&filtered, false, self.buffered_trusted);
        if !self.filter.buffered() {
            self.buffered_trusted = true;
        }
        self.visible.push_str(&visible);
        visible
    }

    pub(crate) fn finish(&mut self) -> Reply {
        let filtered = self.filter.push("", true);
        let tail = self.marker.push(&filtered, true, self.buffered_trusted);
        self.visible.push_str(&tail);
        let ready = self.marker.ready() && !js_trim(&self.visible).is_empty();
        Reply {
            visible_text: self.visible.clone(),
            production_ready: ready,
            tail,
        }
    }
}

// ---- the task's rows ----

fn missing_table(error: &rusqlite::Error) -> bool {
    error.to_string().contains("no such table")
}

/// `readTiming`: the stored display timing, or `None` when it is not one the daemon trusts.
fn read_timing(text: Option<&str>) -> Option<Js> {
    let timing = Js::parse(text?)?;
    let spans = timing.get("spans")?.as_array()?;
    timing.get("status")?.as_str()?;
    let finite_at = |key: &str| match timing.get(key) {
        None => true,
        Some(v) => v.as_f64().is_some_and(|n| n.is_finite() && n >= 0.0),
    };
    if !finite_at("settledAt") || !finite_at("handoffEndedAt") {
        return None;
    }
    for span in spans {
        let start = span.get("start").and_then(Js::as_f64)?;
        let attempt = span.get("attempt").and_then(Js::as_f64)?;
        if !start.is_finite() || start < 0.0 || attempt < 0.0 || attempt.fract() != 0.0 {
            return None;
        }
        if let Some(end) = span.get("end") {
            let end = end.as_f64()?;
            if !end.is_finite() || end < start {
                return None;
            }
        }
    }
    Some(timing)
}

/// A phase of a physical run's life the task display records.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Phase {
    Start,
    End,
}

/// `recordStrategyTaskRunLifecycle` for attempt 0: the span the run worked in, its status, and at
/// the end the settled instant; each change moves the task's revision on.
pub(crate) fn lifecycle(
    db: &Connection,
    run: &str,
    phase: Phase,
    at: f64,
    status: &str,
    done: Option<bool>,
) -> rusqlite::Result<()> {
    let row: Option<(String, Option<String>)> = match db
        .query_row(
            "SELECT task_execution_id, display_timing_json FROM strategy_task_runs WHERE run_id = ?1",
            [run],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
    {
        Ok(row) => row,
        Err(error) if missing_table(&error) => return Ok(()),
        Err(error) => return Err(error),
    };
    let Some((task, stored)) = row else {
        return Ok(());
    };
    let mut timing = read_timing(stored.as_deref()).unwrap_or_else(|| {
        Js::obj()
            .with("spans", Js::Arr(Vec::new()))
            .with("status", status)
    });
    let mut spans = timing
        .get("spans")
        .and_then(Js::as_array)
        .cloned()
        .unwrap_or_default();
    let span = spans
        .iter()
        .position(|s| s.get("attempt").and_then(Js::as_f64) == Some(0.0));
    match phase {
        Phase::Start => {
            if span.is_none() {
                spans.push(Js::obj().with("start", at).with("attempt", 0.0));
            }
        }
        Phase::End => {
            if let Some(index) = span
                && spans[index]
                    .get("start")
                    .and_then(Js::as_f64)
                    .is_some_and(|start| at >= start)
            {
                spans[index].set("end", Js::Num(at));
            }
        }
    }
    timing.set("spans", Js::Arr(spans));
    timing.set("status", Js::from(status));
    match phase {
        Phase::End => {
            timing.set("settledAt", Js::Num(at));
            if span.is_none() {
                timing.set("handoffEndedAt", Js::Num(at));
            }
            if let Some(done) = done {
                timing.set("done", Js::Bool(done));
            }
        }
        Phase::Start => {
            if let Js::Obj(entries) = &mut timing {
                entries.retain(|(k, _)| k != "settledAt");
            }
            timing.set("done", Js::Bool(false));
        }
    }
    let encoded = timing.stringify();
    if stored.as_deref() == Some(encoded.as_str()) {
        return Ok(());
    }
    let tx = db.unchecked_transaction()?;
    tx.execute(
        "UPDATE strategy_task_runs SET display_timing_json = ?1 WHERE run_id = ?2",
        params![encoded, run],
    )?;
    tx.execute(
        "UPDATE strategy_task_executions SET revision = revision + 1 WHERE task_execution_id = ?1",
        [&task],
    )?;
    tx.commit()
}

/// The task a run is the latest run of, while that task still runs.
struct Running {
    task: String,
    revision: i64,
    route: Option<String>,
    stage: String,
    mode: Option<String>,
    intent: Option<String>,
    updated_at: f64,
    has_production_run: bool,
}

fn running(db: &Connection, run: &str) -> rusqlite::Result<Option<Running>> {
    let found = db
        .query_row(
            "SELECT e.task_execution_id, e.revision, e.route, e.input_stage, e.execution_mode, e.execution_intent, e.updated_at
               FROM strategy_task_runs m JOIN strategy_task_executions e ON e.task_execution_id = m.task_execution_id
              WHERE m.run_id = ?1 AND e.latest_run_id = ?1 AND e.outcome = 'running'",
            [run],
            |r| {
                Ok(Running {
                    task: r.get(0)?,
                    revision: r.get(1)?,
                    route: r.get(2)?,
                    stage: r.get(3)?,
                    mode: r.get(4)?,
                    intent: r.get(5)?,
                    updated_at: r.get(6)?,
                    has_production_run: false,
                })
            },
        )
        .optional();
    let mut found = match found {
        Ok(found) => found,
        Err(error) if missing_table(&error) => return Ok(None),
        Err(error) => return Err(error),
    };
    if let Some(task) = found.as_mut() {
        task.has_production_run = db.query_row(
            "SELECT COUNT(*) > 0 FROM strategy_task_runs WHERE task_execution_id = ?1 AND input_stage = 'production'",
            [&task.task],
            |r| r.get(0),
        )?;
    }
    Ok(found)
}

/// `failIntentResolutionRecord`.
fn fail_intent(db: &Connection, task: &str) -> rusqlite::Result<()> {
    match db.execute(
        "UPDATE strategy_task_intent_resolution SET state = 'failed' WHERE task_execution_id = ?1 AND state IN ('claimed', 'started')",
        [task],
    ) {
        Err(error) if !missing_table(&error) => Err(error),
        _ => Ok(()),
    }
}

/// `MarkerCompletionEvidence`.
pub(crate) struct Evidence<'a> {
    pub physical: &'a str,
    pub deliverable_valid: bool,
    pub truncated: bool,
    pub todo_unfinished: bool,
}

/// What a settled turn asks for next.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Settled {
    /// The task ended (or waits for the user's answer).
    Ended,
    /// The reply carried the production-ready marker: the daemon starts the production run
    /// (`prepareMarkerContinuation`).
    ProductionReady,
    /// No running task of this run.
    Nothing,
}

/// `markerMayContinue` for a running task.
fn may_continue(task: &Running, reply: &Reply) -> bool {
    reply.production_ready
        && !js_trim(&reply.visible_text).is_empty()
        && matches!(task.stage.as_str(), "request" | "clarification")
        && task.intent.as_deref() != Some("plan_only")
        && task.route.as_deref() != Some("direct_edit")
        && !task.has_production_run
        && !super::question_form::emitted_renderable_question_form(&reply.visible_text)
}

/// `settleMarkerTurn` for a turn whose reply does not continue: the verdict, the facts and the
/// task's next state, in one `IMMEDIATE` transaction.
///
/// `may_continue`: whether the caller can start the production run; when it cannot, a reply with
/// the production-ready marker is settled as one that does not continue.
pub(crate) fn settle(
    db: &mut Connection,
    run: &str,
    reply: &Reply,
    evidence: &Evidence<'_>,
    at: f64,
    may_continue_here: bool,
) -> rusqlite::Result<Settled> {
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let Some(task) = running(&tx, run)? else {
        return Ok(Settled::Nothing);
    };
    let ready = may_continue_here && evidence.physical == "succeeded" && may_continue(&task, reply);
    if ready {
        return Ok(Settled::ProductionReady);
    }
    let outcome = if evidence.physical == "canceled" {
        "canceled"
    } else {
        "completed"
    };
    let asked = super::question_form::emitted_renderable_question_form(&reply.visible_text);
    let reason = if evidence.physical == "succeeded" && asked {
        "question"
    } else {
        "ended"
    };
    let facts = settlement_facts(&task, reply, evidence);
    let changed = tx.execute(
        "UPDATE strategy_task_executions
            SET revision = revision + 1,
                route = ?1, input_stage = ?2, outcome = ?3, execution_mode = ?4, execution_intent = ?5,
                deliverable_valid = COALESCE(?6, deliverable_valid),
                blocked_reason_codes_json = NULL, blocked_visible_text = NULL,
                latest_run_id = ?7, updated_at = ?8
          WHERE task_execution_id = ?9 AND revision = ?10",
        params![
            task.route.as_deref().unwrap_or("full_plan"),
            task.stage,
            outcome,
            task.mode,
            task.intent.as_deref().unwrap_or("produce"),
            i64::from(evidence.deliverable_valid),
            run,
            at.max(task.updated_at),
            task.task,
            task.revision,
        ],
    )?;
    if changed != 1 {
        return Ok(Settled::Nothing);
    }
    tx.execute(
        "UPDATE strategy_task_runs SET settlement_reason = ?1, settlement_facts_json = ?2 WHERE run_id = ?3",
        params![reason, facts.stringify(), run],
    )?;
    fail_intent(&tx, &task.task)?;
    tx.commit()?;
    Ok(Settled::Ended)
}

/// `StrategySettlementFactsV2` of a settled turn, in the schema's key order.
fn settlement_facts(task: &Running, reply: &Reply, evidence: &Evidence<'_>) -> Js {
    let mut facts = Js::obj()
        .with("physicalStatus", evidence.physical)
        .with("deliverableValid", evidence.deliverable_valid)
        .with("truncated", evidence.truncated)
        .with("todoUnfinished", evidence.todo_unfinished)
        .with(
            "askedUserQuestion",
            super::question_form::emitted_renderable_question_form(&reply.visible_text),
        )
        .with("productionReady", reply.production_ready)
        .with("emptyReply", js_trim(&reply.visible_text).is_empty());
    if let Some(intent) = &task.intent {
        facts.set("executionIntent", Js::from(intent.as_str()));
    }
    facts
}

/// OD-B15: the task a run is the latest run of, while it runs: its id, how many runs it has and its
/// frozen bundle (what `prepareMarkerContinuation` reads).
pub(crate) struct TaskOfRun {
    pub task: String,
    pub runs: usize,
    pub bundle: String,
}

pub(crate) fn task_of_run(db: &Connection, run: &str) -> rusqlite::Result<Option<TaskOfRun>> {
    let found = db
        .query_row(
            "SELECT e.task_execution_id, e.prompt_bundle_text,
                    (SELECT COUNT(*) FROM strategy_task_runs r WHERE r.task_execution_id = e.task_execution_id)
               FROM strategy_task_runs m JOIN strategy_task_executions e ON e.task_execution_id = m.task_execution_id
              WHERE m.run_id = ?1 AND e.latest_run_id = ?1 AND e.outcome = 'running'",
            [run],
            |r| {
                Ok(TaskOfRun {
                    task: r.get(0)?,
                    bundle: r.get(1)?,
                    runs: usize::try_from(r.get::<_, i64>(2)?).unwrap_or_default(),
                })
            },
        )
        .optional();
    match found {
        Err(error) if missing_table(&error) => Ok(None),
        other => other,
    }
}

/// OD-B15: the production run that follows a production-ready marker, as the task records it.
pub(crate) struct NextRun<'a> {
    pub run_id: &'a str,
    /// The production turn (`finalText`, a request turn).
    pub final_text: &'a str,
    /// `cold_start_final_text_json`: the cold production bundle's identity.
    pub cold_json: &'a str,
}

/// OD-B15 (run card 3f-1), `prepareMarkerContinuation`'s claim: in one `IMMEDIATE` transaction the
/// source turn is settled `plan_ready` (`continued`), the task moves to the production stage with
/// the next run as its latest, and the next run's mapping is written with its production turn and
/// cold bundle. `false` when the turn may not continue (nothing written; settle it as ended).
pub(crate) fn continue_production(
    db: &mut Connection,
    run: &str,
    reply: &Reply,
    evidence: &Evidence<'_>,
    next: &NextRun<'_>,
    at: f64,
) -> rusqlite::Result<bool> {
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let Some(task) = running(&tx, run)? else {
        return Ok(false);
    };
    if evidence.physical != "succeeded" || !may_continue(&task, reply) {
        return Ok(false);
    }
    let facts = settlement_facts(&task, reply, evidence);
    let at = at.max(task.updated_at);
    let mode = task.mode.clone().unwrap_or_else(|| "simple".to_owned());
    let intent = task.intent.clone().unwrap_or_else(|| "produce".to_owned());
    let settled = tx.execute(
        "UPDATE strategy_task_executions
            SET revision = revision + 1,
                route = ?1, input_stage = ?2, outcome = 'plan_ready', execution_mode = ?3, execution_intent = ?4,
                deliverable_valid = ?5,
                blocked_reason_codes_json = NULL, blocked_visible_text = NULL,
                latest_run_id = ?6, updated_at = ?7
          WHERE task_execution_id = ?8 AND revision = ?9",
        params![
            task.route.as_deref().unwrap_or("full_plan"),
            task.stage,
            mode,
            intent,
            i64::from(evidence.deliverable_valid),
            run,
            at,
            task.task,
            task.revision,
        ],
    )?;
    if settled != 1 {
        return Ok(false);
    }
    tx.execute(
        "UPDATE strategy_task_runs SET settlement_reason = 'continued', settlement_facts_json = ?1 WHERE run_id = ?2",
        params![facts.stringify(), run],
    )?;
    let index: i64 = tx.query_row(
        "SELECT COUNT(*) FROM strategy_task_runs WHERE task_execution_id = ?1",
        [&task.task],
        |r| r.get(0),
    )?;
    tx.execute(
        "UPDATE strategy_task_executions
            SET revision = revision + 1,
                route = 'full_plan', input_stage = 'production', outcome = 'running', execution_mode = ?1,
                execution_intent = ?2, deliverable_valid = 0,
                blocked_reason_codes_json = NULL, blocked_visible_text = NULL,
                latest_run_id = ?3, updated_at = ?4
          WHERE task_execution_id = ?5 AND revision = ?6",
        params![mode, intent, next.run_id, at, task.task, task.revision + 1],
    )?;
    #[allow(clippy::cast_precision_loss)] // A prompt's byte count fits a float exactly.
    let bytes = next.final_text.len() as f64;
    tx.execute(
        "INSERT INTO strategy_task_runs (
            task_execution_id, run_id, input_stage, task_run_index, source_run_id,
            final_text_kind, final_text_schema, final_text, final_text_utf8_bytes, final_text_sha256, created_at
          ) VALUES (?1, ?2, 'production', ?3, ?4, 'turn', ?5, ?6, ?7, ?8, ?9)",
        params![
            task.task,
            next.run_id,
            index,
            run,
            super::prompt::od_next_follow::request_turn_schema(),
            next.final_text,
            bytes,
            super::prompt::od_next::sha256_hex(next.final_text),
            at,
        ],
    )?;
    tx.execute(
        "UPDATE strategy_task_runs SET cold_start_final_text_json = ?1 WHERE run_id = ?2",
        params![next.cold_json, next.run_id],
    )?;
    tx.commit()?;
    Ok(true)
}

/// OD-B15 (run card 3f-3), `persistStrategyResumeText`: the delta a follow-up's first run sent, kept
/// next to its whole bundle.
pub(crate) fn keep_resume_text(db: &Connection, run: &str, identity: &str) -> rusqlite::Result<()> {
    db.execute(
        "UPDATE strategy_task_runs SET resume_final_text_json = ?1
          WHERE run_id = ?2 AND task_run_index = 0 AND resume_final_text_json IS NULL",
        params![identity, run],
    )
    .map(|_| ())
}

/// `reconcileStrategyTaskRunTerminal`: a failed or stopped run ends its running task.
pub(crate) fn reconcile_terminal(
    db: &mut Connection,
    run: &str,
    status: &str,
    at: f64,
) -> rusqlite::Result<bool> {
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let Some(task) = running(&tx, run)? else {
        return Ok(false);
    };
    let changed = tx.execute(
        "UPDATE strategy_task_executions
            SET revision = revision + 1, outcome = ?1, updated_at = ?2, deliverable_valid = 0,
                blocked_reason_codes_json = NULL, blocked_visible_text = NULL
          WHERE task_execution_id = ?3 AND revision = ?4 AND latest_run_id = ?5 AND outcome = 'running'",
        params![
            if status == "canceled" { "canceled" } else { "completed" },
            at.max(task.updated_at),
            task.task,
            task.revision,
            run,
        ],
    )?;
    if changed == 1 {
        tx.execute(
            "UPDATE strategy_task_runs SET settlement_reason = 'ended', settlement_facts_json = ?1 WHERE run_id = ?2",
            params![Js::obj().with("physicalStatus", status).stringify(), run],
        )?;
        fail_intent(&tx, &task.task)?;
    }
    tx.commit()?;
    Ok(changed == 1)
}

/// `cancelStrategyTaskExecution` for a stop of the task's running run.
pub(crate) fn cancel(db: &mut Connection, run: &str, at: f64) -> rusqlite::Result<bool> {
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let Some(task) = running(&tx, run)? else {
        return Ok(false);
    };
    let changed = tx.execute(
        "UPDATE strategy_task_executions SET revision = revision + 1, outcome = 'canceled', updated_at = ?1
          WHERE task_execution_id = ?2 AND revision = ?3 AND outcome NOT IN ('completed', 'blocked', 'canceled')",
        params![at.max(task.updated_at), task.task, task.revision],
    )?;
    if changed == 1 {
        tx.execute(
            "UPDATE strategy_task_runs SET settlement_reason = 'canceled' WHERE run_id = ?1",
            [run],
        )?;
        fail_intent(&tx, &task.task)?;
    }
    tx.commit()?;
    Ok(changed == 1)
}

/// Where write evidence came from (`WRITE_EVIDENCE_SOURCES`).
#[derive(Clone, Copy)]
pub(crate) enum Source {
    Filesystem = 1,
    ToolStream = 2,
}

/// `recordStrategyRunWriteEvidence`: positive and unknown evidence is sticky.
pub(crate) fn write_evidence(
    db: &Connection,
    run: &str,
    files_written: u64,
    unknown: bool,
    source: Source,
) -> rusqlite::Result<()> {
    let task: Option<String> = match db
        .query_row(
            "SELECT task_execution_id FROM strategy_task_runs WHERE run_id = ?1",
            [run],
            |r| r.get(0),
        )
        .optional()
    {
        Ok(task) => task,
        Err(error) if missing_table(&error) => return Ok(()),
        Err(error) => return Err(error),
    };
    let Some(task) = task else {
        return Ok(());
    };
    let files = i64::try_from(files_written).unwrap_or(i64::MAX);
    db.execute(
        "INSERT INTO strategy_task_run_write_evidence(task_execution_id, run_id, files_written, unknown, source_mask)
         VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT(task_execution_id, run_id) DO UPDATE SET
         files_written = MAX(files_written, excluded.files_written), unknown = MAX(unknown, excluded.unknown),
         source_mask = source_mask | excluded.source_mask",
        params![task, run, files, i64::from(unknown), source as i64],
    )?;
    Ok(())
}

/// `UPDATE run_devloop_iterations SET tokens_used` once the run is over.
pub(crate) fn devloop_tokens(db: &Connection, run: &str, tokens: f64) -> rusqlite::Result<()> {
    db.execute(
        "UPDATE run_devloop_iterations SET tokens_used = ?1 WHERE run_id = ?2",
        params![tokens, run],
    )
    .map(|_| ())
}

/// `WRITE_OR_EDIT_TOOL_NAMES` (run-artifacts.ts).
pub(crate) fn is_write_tool(name: &str) -> bool {
    matches!(
        name,
        "Write" | "create_file" | "Edit" | "str_replace_edit" | "MultiEdit" | "multi_edit"
    )
}

/// `extractToolFilePath`.
pub(crate) fn tool_file_path(input: Option<&Js>) -> Option<String> {
    let input = input.filter(|i| i.is_record())?;
    ["file_path", "path"]
        .iter()
        .find_map(|key| {
            input
                .get(key)
                .and_then(Js::as_str)
                .filter(|p| !p.is_empty())
        })
        .map(str::to_owned)
}

/// `fileNameFromToolInputPath`.
fn file_name(value: Option<&Js>) -> Option<String> {
    let trimmed = js_trim(value?.as_str()?);
    if trimmed.is_empty() {
        return None;
    }
    let normalized = trimmed.replace('\\', "/");
    Some(
        normalized
            .split('/')
            .rfind(|s| !s.is_empty())
            .unwrap_or(trimmed)
            .to_owned(),
    )
}

/// `filesystemWriteFileNamesFromRunEvents` over the agent events of the run.
pub(crate) fn written_file_names<'a>(events: impl Iterator<Item = &'a Js>) -> Vec<String> {
    static FILE_TOOL: OnceLock<Regex> = OnceLock::new();
    let file_tool = regex(
        &FILE_TOOL,
        "(?i)^(Write|Edit|MultiEdit|write_file|edit_file|replace_file)$",
    );
    let mut names: Vec<String> = Vec::new();
    for data in events {
        let ty = data.get("type").and_then(Js::as_str);
        if ty != Some("tool_use") && ty != Some("artifact") {
            continue;
        }
        let tool = data.get("name").and_then(Js::as_str).unwrap_or_default();
        if ty != Some("artifact") && !file_tool.is_match(tool) {
            continue;
        }
        let input = data.get("input").filter(|i| i.is_record());
        let from_input = |key: &str| file_name(input.and_then(|i| i.get(key)));
        let candidate = from_input("file_path")
            .or_else(|| from_input("filePath"))
            .or_else(|| from_input("path"))
            .or_else(|| from_input("filename"))
            .or_else(|| file_name(data.get("path")))
            .or_else(|| file_name(data.get("filePath")))
            .or_else(|| file_name(data.get("name")));
        if let Some(candidate) = candidate
            && !names.contains(&candidate)
        {
            names.push(candidate);
        }
    }
    names
}

/// The `child_evidence_coverage_v1` of a claude run that started no sub-agents.
pub(crate) fn child_coverage(termination: &str) -> Js {
    let complete = termination == "complete";
    let code = format!("child_collection_{termination}");
    let (limitations, counts) = if complete {
        (Vec::new(), Vec::new())
    } else {
        (
            vec![Js::from(code.as_str())],
            vec![Js::obj().with("code", code.as_str()).with("count", 1.0)],
        )
    };
    Js::obj()
        .with(
            "availability",
            if complete { "complete" } else { "unavailable" },
        )
        .with("source", "claude_stream_json")
        .with("knownChildCount", 0.0)
        .with("explicitZero", complete)
        .with("limitations", Js::Arr(limitations))
        .with("diagnosticCounts", Js::Arr(counts))
}

/// The key order of `projectStrategyTask` and its parts (the read side builds them unordered).
const TASK_KEYS: [&str; 16] = [
    "taskExecutionId",
    "display",
    "strategy",
    "inputStage",
    "settlementReason",
    "settlementFacts",
    "deliverableValid",
    "outcome",
    "route",
    "executionMode",
    "executionIntent",
    "activeRunId",
    "runMappings",
    "nextRunId",
    "terminal",
    "blockedContext",
];
const DISPLAY_KEYS: [&str; 8] = [
    "id",
    "currentRunId",
    "runIds",
    "revision",
    "state",
    "elapsedMs",
    "observedAt",
    "ticking",
];
const STRATEGY_KEYS: [&str; 4] = ["id", "version", "packageHash", "snapshotId"];
/// `StrategySettlementFactsV2Schema`'s order.
const FACT_KEYS: [&str; 12] = [
    "physicalStatus",
    "deliverableValid",
    "truncated",
    "todoUnfinished",
    "askedUserQuestion",
    "productionReady",
    "emptyReply",
    "executionIntent",
    "outputGoal",
    "deliveryState",
    "productionSignal",
    "hostDeliveryFailure",
];
const MAPPING_KEYS: [&str; 2] = ["runId", "taskRunIndex"];

fn ordered(
    value: &serde_json::Value,
    keys: &[&str],
    inner: &dyn Fn(&str, &serde_json::Value) -> Js,
) -> Js {
    let Some(map) = value.as_object() else {
        return Js::parse(&value.to_string()).unwrap_or(Js::Null);
    };
    let mut out = Js::obj();
    for key in keys {
        if let Some(v) = map.get(*key) {
            out.set(key, inner(key, v));
        }
    }
    for (key, v) in map {
        if !keys.contains(&key.as_str()) {
            out.set(key, inner(key, v));
        }
    }
    out
}

fn plain(value: &serde_json::Value) -> Js {
    Js::parse(&value.to_string()).unwrap_or(Js::Null)
}

/// A task projection as JSON in the daemon's key order (SSE frames and `state.json` keep it).
pub(crate) fn task_in_order(task: &serde_json::Value) -> Js {
    ordered(task, &TASK_KEYS, &|key, v| match key {
        "display" => ordered(v, &DISPLAY_KEYS, &|_, v| plain(v)),
        "strategy" => ordered(v, &STRATEGY_KEYS, &|_, v| plain(v)),
        "settlementFacts" => ordered(v, &FACT_KEYS, &|_, v| plain(v)),
        "runMappings" => Js::Arr(
            v.as_array()
                .map(|list| {
                    list.iter()
                        .map(|m| ordered(m, &MAPPING_KEYS, &|_, v| plain(v)))
                        .collect()
                })
                .unwrap_or_default(),
        ),
        _ => plain(v),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(key: &str, deltas: &[&str]) -> (String, Reply) {
        let mut p = Protocol::new(key);
        let shown: String = deltas.iter().map(|d| p.push(d)).collect();
        (shown, p.finish())
    }

    #[test]
    fn text_without_a_newline_is_held_to_the_end() {
        let (shown, reply) = run("abc123", &["Drew the ", "page."]);
        assert_eq!(shown, "");
        assert_eq!(reply.tail, "Drew the page.");
        assert_eq!(reply.visible_text, "Drew the page.");
        assert!(!reply.production_ready);
    }

    #[test]
    fn the_marker_with_the_key_is_kept_out_and_read() {
        let (shown, reply) = run(
            "abc123",
            &["Plan ready.\n", "<od-production-ready key=\"abc123\" />\n"],
        );
        assert_eq!(shown, "Plan ready.\n");
        assert_eq!(reply.visible_text, "Plan ready.\n");
        assert!(reply.production_ready);
    }

    #[test]
    fn a_marker_with_another_key_or_in_code_does_not_count() {
        let (_, reply) = run("abc123", &["Plan.\n<od-production-ready key=\"fff\" />\n"]);
        assert!(!reply.production_ready);
        assert_eq!(reply.visible_text, "Plan.\n");
        let (_, reply) = run(
            "abc123",
            &["```\n<od-production-ready key=\"abc123\" />\n```\n"],
        );
        assert!(!reply.production_ready);
        let (_, reply) = run(
            "abc123",
            &["See `<od-production-ready key=\"abc123\" />`\n"],
        );
        assert!(!reply.production_ready);
    }

    #[test]
    fn a_glued_marker_keeps_its_sentence() {
        let (_, reply) = run(
            "abc123",
            &["Ready to build.<od-production-ready key=\"abc123\">\n"],
        );
        assert!(reply.production_ready);
        assert_eq!(reply.visible_text, "Ready to build.\n");
    }

    #[test]
    fn legacy_blocks_are_dropped_from_the_display() {
        let (shown, reply) = run(
            "k",
            &[
                "Hello\n<open-design-runtime-state a=\"1\">x</open-design",
                "-runtime-state>\nBye\n",
            ],
        );
        assert_eq!(format!("{shown}{}", reply.tail), "Hello\n\n\nBye\n");
    }

    #[test]
    fn file_names_of_the_fallback() {
        let events = [
            Js::obj()
                .with("type", "tool_use")
                .with("name", "Write")
                .with("input", Js::obj().with("file_path", "/tmp/p/index.html")),
            Js::obj()
                .with("type", "tool_use")
                .with("name", "Edit")
                .with("input", Js::obj().with("file_path", "C:\\p\\index.html")),
            Js::obj().with("type", "tool_use").with("name", "Read"),
        ];
        assert_eq!(
            written_file_names(events.iter()),
            vec!["index.html".to_owned()]
        );
    }

    /// The rows a succeeded OD Next first turn leaves, as the daemon wrote them for the
    /// `od-next write` run-start scenario (times made up).
    #[test]
    fn a_turn_settles_as_the_daemon_settles_it() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE strategy_task_executions (task_execution_id TEXT PRIMARY KEY, revision INTEGER,
               route TEXT, input_stage TEXT, outcome TEXT, execution_mode TEXT, execution_intent TEXT,
               deliverable_valid INTEGER, blocked_reason_codes_json TEXT, blocked_visible_text TEXT,
               latest_run_id TEXT, updated_at INTEGER);
             CREATE TABLE strategy_task_runs (task_execution_id TEXT, run_id TEXT PRIMARY KEY,
               input_stage TEXT, display_timing_json TEXT, settlement_reason TEXT, settlement_facts_json TEXT);
             CREATE TABLE strategy_task_run_write_evidence (task_execution_id TEXT NOT NULL, run_id TEXT NOT NULL,
               files_written INTEGER NOT NULL, unknown INTEGER NOT NULL, source_mask INTEGER NOT NULL,
               PRIMARY KEY(task_execution_id, run_id));
             INSERT INTO strategy_task_executions VALUES ('t', 0, NULL, 'request', 'running', NULL, 'produce',
               NULL, NULL, NULL, 'r', 1000);
             INSERT INTO strategy_task_runs VALUES ('t', 'r', 'request', NULL, NULL, NULL);",
        )
        .unwrap();
        lifecycle(&db, "r", Phase::Start, 2000.0, "running", None).unwrap();
        write_evidence(&db, "r", 1, false, Source::ToolStream).unwrap();
        write_evidence(&db, "r", 1, false, Source::Filesystem).unwrap();
        let mut protocol = Protocol::new("abc");
        protocol.push("Drew the page.");
        let reply = protocol.finish();
        let evidence = Evidence {
            physical: "succeeded",
            deliverable_valid: true,
            truncated: false,
            todo_unfinished: false,
        };
        assert_eq!(
            settle(&mut db, "r", &reply, &evidence, 3000.0, false).unwrap(),
            Settled::Ended
        );
        lifecycle(&db, "r", Phase::End, 3001.0, "succeeded", None).unwrap();
        let task: (i64, String, String, String, i64, i64) = db
            .query_row(
                "SELECT revision, route, outcome, execution_intent, deliverable_valid, updated_at FROM strategy_task_executions",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
            )
            .unwrap();
        assert_eq!(
            task,
            (
                3,
                "full_plan".into(),
                "completed".into(),
                "produce".into(),
                1,
                3000
            )
        );
        let run: (String, String, String) = db
            .query_row(
                "SELECT display_timing_json, settlement_reason, settlement_facts_json FROM strategy_task_runs",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!(
            run.0,
            r#"{"spans":[{"start":2000,"attempt":0,"end":3001}],"status":"succeeded","done":false,"settledAt":3001}"#
        );
        assert_eq!(run.1, "ended");
        assert_eq!(
            run.2,
            r#"{"physicalStatus":"succeeded","deliverableValid":true,"truncated":false,"todoUnfinished":false,"askedUserQuestion":false,"productionReady":false,"emptyReply":false,"executionIntent":"produce"}"#
        );
        let evidence: (i64, i64, i64) = db
            .query_row(
                "SELECT files_written, unknown, source_mask FROM strategy_task_run_write_evidence",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!(evidence, (1, 0, 3));
        // A settled task is not settled again, and a later failure does not reopen it.
        assert_eq!(
            settle(&mut db, "r", &reply, &evidence_failed(), 4000.0, false).unwrap(),
            Settled::Nothing
        );
        assert!(!reconcile_terminal(&mut db, "r", "failed", 4000.0).unwrap());
    }

    fn evidence_failed() -> Evidence<'static> {
        Evidence {
            physical: "failed",
            deliverable_valid: false,
            truncated: false,
            todo_unfinished: false,
        }
    }

    #[test]
    fn a_marker_reply_hands_the_task_to_its_production_run() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE strategy_task_executions (task_execution_id TEXT PRIMARY KEY, revision INTEGER,
               route TEXT, input_stage TEXT, outcome TEXT, execution_mode TEXT, execution_intent TEXT,
               deliverable_valid INTEGER, blocked_reason_codes_json TEXT, blocked_visible_text TEXT,
               latest_run_id TEXT, updated_at INTEGER, prompt_bundle_text TEXT);
             CREATE TABLE strategy_task_runs (task_execution_id TEXT, run_id TEXT PRIMARY KEY,
               input_stage TEXT, task_run_index INTEGER, source_run_id TEXT, final_text_kind TEXT,
               final_text_schema TEXT, final_text TEXT, final_text_utf8_bytes INTEGER, final_text_sha256 TEXT,
               created_at INTEGER, display_timing_json TEXT, settlement_reason TEXT, settlement_facts_json TEXT,
               cold_start_final_text_json TEXT, resume_final_text_json TEXT);
             INSERT INTO strategy_task_executions VALUES ('t', 1, NULL, 'request', 'running', NULL, 'produce',
               NULL, NULL, NULL, 'r', 1000, 'the bundle');
             INSERT INTO strategy_task_runs (task_execution_id, run_id, input_stage, task_run_index)
               VALUES ('t', 'r', 'request', 0);",
        )
        .unwrap();
        let mut protocol = Protocol::new("abc");
        protocol.push("Plan: one page.\n<od-production-ready key=\"abc\" />\n");
        let reply = protocol.finish();
        assert!(reply.production_ready);
        let evidence = Evidence {
            physical: "succeeded",
            deliverable_valid: false,
            truncated: false,
            todo_unfinished: false,
        };
        // The marker asks for a production run: settle leaves the task to the hand-off.
        assert_eq!(
            settle(&mut db, "r", &reply, &evidence, 2000.0, true).unwrap(),
            Settled::ProductionReady
        );
        let found = task_of_run(&db, "r").unwrap().expect("the running task");
        assert_eq!(
            (found.task.as_str(), found.runs, found.bundle.as_str()),
            ("t", 1, "the bundle")
        );
        let next = NextRun {
            run_id: "r2",
            final_text: "the production turn",
            cold_json: "{\"kind\":\"bundle\"}",
        };
        assert!(continue_production(&mut db, "r", &reply, &evidence, &next, 2000.0).unwrap());
        let task: (i64, String, String, String, String, i64) = db
            .query_row(
                "SELECT revision, input_stage, outcome, execution_mode, latest_run_id, deliverable_valid FROM strategy_task_executions",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
            )
            .unwrap();
        assert_eq!(
            task,
            (
                3,
                "production".into(),
                "running".into(),
                "simple".into(),
                "r2".into(),
                0
            )
        );
        let (reason, facts): (String, String) = db
            .query_row(
                "SELECT settlement_reason, settlement_facts_json FROM strategy_task_runs WHERE run_id = 'r'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(reason, "continued");
        assert!(facts.contains("\"productionReady\":true"));
        let mapping: (i64, String, String, String, i64, String) = db
            .query_row(
                "SELECT task_run_index, source_run_id, final_text_kind, final_text, final_text_utf8_bytes, cold_start_final_text_json
                   FROM strategy_task_runs WHERE run_id = 'r2'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
            )
            .unwrap();
        assert_eq!(
            mapping,
            (
                1,
                "r".into(),
                "turn".into(),
                "the production turn".into(),
                19,
                "{\"kind\":\"bundle\"}".into()
            )
        );
        // The source is no longer the task's latest run: a second hand-off writes nothing.
        assert!(!continue_production(&mut db, "r", &reply, &evidence, &next, 2000.0).unwrap());
        // The production run itself never continues: it settles as ended.
        let done = Protocol::new("def").finish();
        assert_eq!(
            settle(&mut db, "r2", &done, &evidence, 3000.0, true).unwrap(),
            Settled::Ended
        );
        keep_resume_text(&db, "r", "{\"kind\":\"turn\"}").unwrap();
        keep_resume_text(&db, "r", "{\"kind\":\"other\"}").unwrap();
        let kept: String = db
            .query_row(
                "SELECT resume_final_text_json FROM strategy_task_runs WHERE run_id = 'r'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(kept, "{\"kind\":\"turn\"}");
    }

    #[test]
    fn a_failed_or_stopped_run_ends_its_task() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE strategy_task_executions (task_execution_id TEXT PRIMARY KEY, revision INTEGER,
               route TEXT, input_stage TEXT, outcome TEXT, execution_mode TEXT, execution_intent TEXT,
               deliverable_valid INTEGER, blocked_reason_codes_json TEXT, blocked_visible_text TEXT,
               latest_run_id TEXT, updated_at INTEGER);
             CREATE TABLE strategy_task_runs (task_execution_id TEXT, run_id TEXT PRIMARY KEY,
               input_stage TEXT, display_timing_json TEXT, settlement_reason TEXT, settlement_facts_json TEXT);
             INSERT INTO strategy_task_executions VALUES ('t', 1, NULL, 'request', 'running', NULL, 'produce',
               NULL, NULL, NULL, 'r', 1000);
             INSERT INTO strategy_task_runs VALUES ('t', 'r', 'request', NULL, NULL, NULL);
             INSERT INTO strategy_task_executions VALUES ('u', 1, NULL, 'request', 'running', NULL, 'produce',
               NULL, NULL, NULL, 's', 1000);
             INSERT INTO strategy_task_runs VALUES ('u', 's', 'request', NULL, NULL, NULL);",
        )
        .unwrap();
        assert!(reconcile_terminal(&mut db, "r", "failed", 2000.0).unwrap());
        assert!(cancel(&mut db, "s", 2000.0).unwrap());
        let rows: Vec<(String, i64, Option<String>, Option<String>)> = db
            .prepare(
                "SELECT e.outcome, e.revision, r.settlement_reason, r.settlement_facts_json
                   FROM strategy_task_executions e JOIN strategy_task_runs r ON r.task_execution_id = e.task_execution_id
                  ORDER BY e.task_execution_id",
            )
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        assert_eq!(
            rows,
            vec![
                (
                    "completed".into(),
                    2,
                    Some("ended".into()),
                    Some(r#"{"physicalStatus":"failed"}"#.into())
                ),
                ("canceled".into(), 2, Some("canceled".into()), None),
            ]
        );
    }
}
