//! The `runs` group (card OD-B8): the engine's finished runs, read from its own run folders and
//! database. Read only: OpenDesign's daemon starts, streams while a run works, stops, steers and
//! writes every run.
//!
//! The engine keeps a run it has just ended in memory for thirty minutes, and answers its status
//! with facts the folder does not hold (the process, the cancel request). This server answers a run
//! only once the engine, too, reads it back from the folder ([`store::Stored::settled`]); asked
//! before, it says so (`/od/api/spekin/served-run`) and refuses.
//!
//! The run list is in the order the engine happened to load the runs, which no file records, so a
//! list is answered only when it holds at most one run (`/od/api/spekin/served-runs`).

mod artifact_fs;
mod awaiting;
pub(crate) mod claude_stream;
mod deliverable;
mod diagnostics;
mod failure;
mod html_versions;
mod journal;
pub(crate) mod js;
mod ledger;
pub(crate) mod live;
pub(crate) mod memory_extract;
#[cfg(test)]
mod memory_extract_tests;
pub(crate) mod od_next_create;
#[cfg(test)]
mod od_next_create_tests;
mod od_next_run;
mod persist;
mod produced;
pub(crate) mod prompt;
mod question_form;
pub(crate) mod references;
pub(crate) mod restart;
mod session;
mod start;
mod status;
mod store;
mod strategy;
mod stream;
mod syntax;
pub(crate) mod task_inputs;
#[cfg(test)]
mod task_inputs_tests;
mod timing;
mod usage;

use std::path::PathBuf;

use axum::{
    Json, Router,
    extract::{Path, RawQuery, State},
    http::{HeaderMap, StatusCode, header},
    middleware,
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde_json::{Map, Value, json};

use crate::AppState;
use crate::conversations::db::failed;
use crate::local::local_only;
use crate::projects::{self, EngineProjects, Refusal};
use store::Stored;

/// What a request needs to read runs.
struct Reading<'a> {
    projects: &'a EngineProjects,
    runs: PathBuf,
    now: i64,
    engine_started: Option<i64>,
    /// OD-B9: the runs this server started, which it answers for whether working or not.
    own: &'a live::LiveRuns,
}

fn reading(state: &AppState) -> Result<Reading<'_>, Refusal> {
    let projects = projects::engine_projects(state)?;
    Ok(Reading {
        projects,
        runs: projects.runs(),
        now: projects::now(),
        engine_started: state.engine_started,
        own: &state.live_runs,
    })
}

impl Reading<'_> {
    /// A run this server can answer: ended, read back from disk by the engine too, and of a
    /// project this server may show. `None` for no such run.
    fn settled(&self, id: &str) -> Result<Option<Stored>, Refusal> {
        let Some(mut run) = store::read(&self.runs, id) else {
            return Ok(None);
        };
        run.cut_by_restart = restart::cut_by_restart(self.projects, id);
        self.check(&run)?;
        Ok(Some(run))
    }

    fn check(&self, run: &Stored) -> Result<(), Refusal> {
        // OD-B18: an ended run this server started was never the engine's to hold.
        let ours = run.finished()
            && run
                .text("id")
                .is_some_and(|id| restart::owned(self.projects, id));
        if !ours && !run.settled(self.now, self.engine_started) {
            return Err(Refusal::not_ported(
                "a run the engine may still hold in memory",
            ));
        }
        if run.cut_off_unmarked() {
            return Err(Refusal::not_ported(
                "a run a restart cut off, whose closing frames only the engine knows",
            ));
        }
        match run.text("projectId") {
            Some(project) => self.project(project),
            None => Ok(()),
        }
    }

    /// A project the engine keeps to a workspace, or one this server cannot see, is the engine's.
    fn project(&self, id: &str) -> Result<(), Refusal> {
        match self.projects.get(id)? {
            Some(_) => Ok(()),
            None => Err(Refusal::not_ported(
                "a run of a project this server does not know",
            )),
        }
    }

    /// The status the engine answers for a settled run.
    fn status(&self, run: &Stored) -> Result<Value, Refusal> {
        // OD-B18: a run of this server's a restart cut off is checked at its first read, as the
        // engine checks one it read back.
        let settled;
        let run = match restart::settle_unchecked(
            self.projects,
            run.folder(),
            run.text("id").unwrap_or_default(),
        ) {
            Some(_) => {
                // Read back as written, so the answer and the record agree.
                let mut again = store::read(&self.runs, run.text("id").unwrap_or_default())
                    .ok_or_else(not_found)?;
                again.cut_by_restart = run.cut_by_restart;
                settled = again;
                &settled
            }
            None => run,
        };
        let kept = |key: &str| run.state.get(key);
        if !(kept("deliverableValid").is_some_and(Value::is_boolean)
            && kept("deliverableValidation").is_some_and(Value::is_string))
        {
            return Err(Refusal::not_ported(
                "a run whose deliverable the engine has yet to check",
            ));
        }
        let path = run.events_path();
        let mut body = status::body(&run.state, &run.events(), &path.to_string_lossy());
        let id = run.text("id").unwrap_or_default();
        let db = self.projects.chat()?;
        // One view of the database for the whole answer.
        let view = db.unchecked_transaction().map_err(failed)?;
        if let Some(task) = strategy::projection(&view, id, &run.state, self.now)? {
            if !run.state.contains_key("appliedPluginSnapshotId") {
                let snapshot = task["strategy"]["snapshotId"].clone();
                body.insert("appliedPluginSnapshotId".into(), snapshot);
            }
            body.insert("strategyTask".into(), Value::Object(task));
        }
        if let Some(task) = body.get("strategyTask") {
            // For a blocked task the engine also looks through the project's files.
            if task["outcome"] == "blocked" {
                return Err(Refusal::not_ported("the status of a blocked task"));
            }
            let od = self.runs.parent().unwrap_or(&self.runs);
            let id = run.text("id").unwrap_or_default();
            let telemetry = telemetry_of(&view, od, id, self.now)?;
            if let Some(telemetry) = telemetry {
                body.insert("taskTelemetry".into(), telemetry);
            }
        }
        Ok(Value::Object(body))
    }

    /// The runs a list names, newest facts first checked: at most one, or the engine's to order.
    fn list(&self, filter: &Filter) -> Result<Value, Refusal> {
        self.project_may_list(&filter.project)?;
        let all = store::all(&self.runs).map_err(|e| {
            Refusal::new(
                StatusCode::INTERNAL_SERVER_ERROR,
                "INTERNAL_ERROR",
                format!("cannot read the engine's runs: {}", e.kind()),
            )
        })?;
        let mut found = Vec::new();
        for run in all {
            let of = |key: &str| run.text(key);
            if of("projectId") != Some(filter.project.as_str())
                || filter
                    .conversation
                    .as_deref()
                    .is_some_and(|c| of("conversationId") != Some(c))
            {
                continue;
            }
            // A working run changes in the engine's memory before it changes on disk; one this
            // server started is held here instead.
            let ours = run.text("id").and_then(|id| self.own.get(id)).is_some();
            if !run.finished() && !ours {
                return Err(Refusal::not_ported("a list with a run still working"));
            }
            let wanted = match filter.status.as_deref() {
                None => true,
                Some("active") => false,
                Some(status) => of("status") == Some(status),
            };
            if wanted {
                found.push(run);
            }
        }
        if found.len() > 1 {
            return Err(Refusal::not_ported(
                "the order of more than one run, which the engine's memory decides",
            ));
        }
        let mut runs = Vec::new();
        let (mut projects, mut conversations) = (Vec::new(), Vec::new());
        for run in &found {
            if let Some(own) = run.text("id").and_then(|id| self.own.get(id)) {
                runs.push(start::status_of(&own));
            } else {
                self.check(run)?;
                runs.push(self.status(run)?);
            }
            let db = self.projects.chat()?;
            let waits = |part, id: &str| awaiting::waiting(&db, part, id).map_err(failed);
            if waits(awaiting::Part::Project, &filter.project)? {
                projects.push(filter.project.clone());
            }
            if let Some(id) = run.text("conversationId").filter(|id| !id.is_empty())
                && waits(awaiting::Part::Conversation, id)?
            {
                conversations.push(id.to_owned());
            }
        }
        Ok(json!({
            "runs": runs,
            "awaitingInputProjectIds": projects,
            "awaitingInputConversationIds": conversations,
        }))
    }

    /// A list may name a project with no runs and no record; one bound to a workspace refuses.
    fn project_may_list(&self, id: &str) -> Result<(), Refusal> {
        self.projects.get(id).map(|_| ())
    }
}

/// OD-B14: what the status of an OD Next run this server holds adds from the engine's database:
/// the plugin, the task as this run sees it (`projectStrategyTask`) and its telemetry.
fn live_task(state: &AppState, run: &live::LiveRun, body: &mut Value) -> Result<(), Refusal> {
    let projects = crate::projects::engine_projects(state)?;
    let db = projects.chat()?;
    let (id, record) = {
        let inner = run.lock();
        (inner.record.id.clone(), inner.record.state().to_value())
    };
    let now = crate::projects::now();
    let (Some(map), Some(out)) = (record.as_object(), body.as_object_mut()) else {
        return Ok(());
    };
    out.insert("pluginId".into(), Value::from(od_next_create::PLUGIN_ID));
    if let Some(task) = strategy::projection(&db, &id, map, now)? {
        out.insert("strategyTask".into(), Value::Object(task));
    }
    let runs = projects.runs();
    let od = runs.parent().unwrap_or(&runs);
    if let Some(telemetry) = telemetry_of(&db, od, &id, now)? {
        out.insert("taskTelemetry".into(), telemetry);
    }
    Ok(())
}

fn telemetry_of(
    db: &rusqlite::Connection,
    od: &std::path::Path,
    run: &str,
    now: i64,
) -> Result<Option<Value>, Refusal> {
    use rusqlite::OptionalExtension;
    let task: Option<String> = match db
        .query_row(
            "SELECT task_execution_id FROM strategy_task_runs WHERE run_id = ?1",
            [run],
            |row| row.get(0),
        )
        .optional()
    {
        Ok(task) => task,
        Err(error) if error.to_string().contains("no such table") => None,
        Err(error) => return Err(failed(error)),
    };
    Ok(task.and_then(|task| strategy::telemetry(db, od, &task, now)))
}

/// The run list's filters.
struct Filter {
    project: String,
    conversation: Option<String>,
    status: Option<String>,
}

/// `None` for a query only the engine answers: no project, a repeated filter, or any other word.
fn filter(query: Option<&str>) -> Option<Filter> {
    let url = reqwest::Url::parse(&format!("http://run/?{}", query.unwrap_or_default())).ok()?;
    let mut found: Map<String, Value> = Map::new();
    for (key, value) in url.query_pairs() {
        if !["projectId", "conversationId", "status"].contains(&key.as_ref())
            || found
                .insert(key.into_owned(), value.into_owned().into())
                .is_some()
        {
            return None;
        }
    }
    // An empty filter is no filter.
    let given = |key: &str| {
        found
            .get(key)
            .and_then(Value::as_str)
            .filter(|v| !v.is_empty())
            .map(str::to_owned)
    };
    Some(Filter {
        project: given("projectId")?,
        conversation: given("conversationId"),
        status: given("status"),
    })
}

/// The engine judges a request that speaks for a cloud workspace.
fn ours(headers: &HeaderMap) -> Result<(), Refusal> {
    if projects::in_a_workspace(headers) {
        return Err(Refusal::not_ported("reading a run for a cloud workspace"));
    }
    Ok(())
}

fn not_found() -> Refusal {
    Refusal::new(StatusCode::NOT_FOUND, "NOT_FOUND", "run not found")
}

async fn read_status(
    State(state): State<AppState>,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> Result<Json<Value>, Refusal> {
    ours(&headers)?;
    if let Some(run) = state.live_runs.get(&id) {
        start::settle_deliverable(&state, &run);
        let mut body = start::status_of(&run);
        if run.lock().record.od_next.is_some() {
            live_task(&state, &run, &mut body)?;
        }
        return Ok(Json(body));
    }
    let reading = reading(&state)?;
    let run = reading.settled(&id)?.ok_or_else(not_found)?;
    Ok(Json(reading.status(&run)?))
}

async fn replay(
    State(state): State<AppState>,
    Path(id): Path<String>,
    RawQuery(query): RawQuery,
    headers: HeaderMap,
) -> Result<Response, Refusal> {
    ours(&headers)?;
    if let Some(run) = state.live_runs.get(&id) {
        return Ok(start::events(&run, &headers, &RawQuery(query)));
    }
    let run = reading(&state)?.settled(&id)?.ok_or_else(not_found)?;
    let last = headers.get("last-event-id").and_then(|v| v.to_str().ok());
    let cursor = stream::cursor(last, query.as_deref().unwrap_or_default());
    let answer = (
        [
            (header::CONTENT_TYPE, "text/event-stream"),
            (header::CACHE_CONTROL, "no-cache, no-transform"),
            (header::HeaderName::from_static("x-accel-buffering"), "no"),
        ],
        stream::replay(&run.events(), cursor),
    );
    Ok(answer.into_response())
}

async fn list(
    State(state): State<AppState>,
    RawQuery(query): RawQuery,
    headers: HeaderMap,
) -> Result<Json<Value>, Refusal> {
    ours(&headers)?;
    let filter = filter(query.as_deref())
        .ok_or_else(|| Refusal::not_ported("this list of the runs in the engine's memory"))?;
    Ok(Json(reading(&state)?.list(&filter)?))
}

/// `served: true` when the answer is one this server gives; `false` for one left to the engine.
fn served<T>(answer: Result<Option<T>, Refusal>) -> Result<Json<Value>, Refusal> {
    let served = match answer {
        Ok(found) => found.is_some(),
        Err(refusal) if refusal.status == StatusCode::NOT_IMPLEMENTED => false,
        Err(refusal) => return Err(refusal),
    };
    Ok(Json(json!({"served": served})))
}

/// OD-B8: whether this server can answer for a run, as its status or its replay. An unknown run is
/// the engine's: it may know one that has no folder.
async fn served_run(
    State(state): State<AppState>,
    RawQuery(query): RawQuery,
) -> Result<Json<Value>, Refusal> {
    let reading = reading(&state)?;
    let url = reqwest::Url::parse(&format!("http://run/?{}", query.unwrap_or_default()));
    let asked = |name: &str| {
        url.as_ref().ok().and_then(|url| {
            url.query_pairs()
                .find(|(key, _)| key == name)
                .map(|(_, value)| value.into_owned())
        })
    };
    let (Some(id), Some(view)) = (asked("id"), asked("view")) else {
        return served::<()>(Ok(None));
    };
    // OD-B9: a run this server started is its own, working or not.
    if state.live_runs.get(&id).is_some() {
        return Ok(Json(
            json!({"served": matches!(view.as_str(), "status" | "events" | "cancel" | "steer")}),
        ));
    }
    if !reading.projects.shares_the_engine() {
        return served::<()>(Ok(None));
    }
    served(reading.settled(&id).and_then(|run| match run {
        Some(run) if view == "status" => reading.status(&run).map(Some),
        Some(_) if view == "events" => Ok(Some(Value::Null)),
        _ => Ok(None),
    }))
}

/// OD-B8: the same question for a run list.
async fn served_runs(
    State(state): State<AppState>,
    RawQuery(query): RawQuery,
) -> Result<Json<Value>, Refusal> {
    let reading = reading(&state)?;
    let Some(filter) = filter(query.as_deref()).filter(|_| reading.projects.shares_the_engine())
    else {
        return served::<()>(Ok(None));
    };
    served(reading.list(&filter).map(Some))
}

pub(crate) fn routes(state: &AppState) -> Router<AppState> {
    Router::new()
        .route("/od/api/spekin/served-run", get(served_run))
        .route("/od/api/spekin/served-runs", get(served_runs))
        .route("/od/api/spekin/served-run-start", post(start::served_start))
        .route("/od/api/runs", get(list).post(start::start))
        .route("/od/api/runs/{id}", get(read_status))
        .route("/od/api/runs/{id}/events", get(replay))
        .route("/od/api/runs/{id}/cancel", post(start::cancel))
        .route("/od/api/runs/{id}/steer", post(start::steer))
        .route_layer(middleware::from_fn_with_state(state.clone(), local_only))
}
