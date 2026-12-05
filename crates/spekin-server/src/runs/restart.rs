//! OD-B18 (run card 2): a run this server started that was in flight when the server stopped is
//! settled on the next start, the way the daemon settles its own (`run-restart-recovery.ts`
//! `interruptDurableRunAfterDaemonRestart`, `run-terminal-reconciliation.ts`
//! `reconcileDurableRunTerminals`): the run is `canceled` by `daemon_shutdown` with
//! `DAEMON_RESTARTED` and the `daemon_restart` trigger at its last recorded activity, its message
//! is settled, and an OD Next task it ran is ended.
//!
//! Which runs are this server's: each start leaves a mark (an empty file named by the run id) in
//! `engine/runs-in-flight/` under the data folder, beside the engine's folders and outside them, and
//! the end of the run takes it away. The daemon settles every run folder at its own start, so a
//! run left by both is settled once whichever starts first; this server never touches a run the
//! daemon is still running.

use std::path::Path;

use rusqlite::{Connection, params};

use super::js::Js;
use super::live;
use super::od_next_run::{self, Phase};
use crate::projects::EngineProjects;

const TERMINAL: [&str; 3] = ["succeeded", "failed", "canceled"];
const RESTART_ERROR_CODE: &str = "DAEMON_RESTARTED";
const RESTART_ERROR_MESSAGE: &str = "Run interrupted because the daemon restarted.";
const RECONCILED_STATUS_MESSAGE: &str = "Run terminal state reconciled after daemon restart.";

/// A run this server starts: in flight until it ends, and this server's for good.
pub(crate) fn mark(projects: &EngineProjects, run: &str) {
    for dir in [projects.in_flight(), projects.owned_runs()] {
        if std::fs::create_dir_all(&dir).is_ok() {
            let _ = std::fs::write(dir.join(run), b"");
        }
    }
}

const CUT: &[u8] = b"daemon_restart";

/// Whether this server's restart cut the run off (`terminalRecoveryReason`, kept in the mark).
pub(crate) fn cut_by_restart(projects: &EngineProjects, run: &str) -> bool {
    owned(projects, run) && std::fs::read(projects.owned_runs().join(run)).is_ok_and(|b| b == CUT)
}

/// The first status read of an ended run of this server's whose deliverable was never checked
/// (a restart cut it off): `setDeliverableValidation` with the answer for a run that did not
/// succeed, and the record written again as `durableRunState` writes it, which keeps no
/// `terminalRecoveryReason`. None when the run is not such a run.
pub(crate) fn settle_unchecked(projects: &EngineProjects, folder: &Path, run: &str) -> Option<Js> {
    if !owned(projects, run) {
        return None;
    }
    let mut state = read_state(folder, run)?;
    let status = state.get("status").and_then(Js::as_str).unwrap_or_default();
    if !TERMINAL.contains(&status)
        || status == "succeeded"
        || state.get("deliverableValid").is_some()
    {
        return None;
    }
    if let Js::Obj(entries) = &mut state {
        entries.retain(|(key, _)| key != "terminalRecoveryReason");
    }
    state.set("deliverableValid", Js::Bool(false));
    state.set("deliverableValidation", Js::from("not_succeeded"));
    live::write_state(folder, &state);
    Some(state)
}

/// Whether this server started the run (so the engine never held it).
pub(crate) fn owned(projects: &EngineProjects, run: &str) -> bool {
    !run.is_empty() && !run.contains(['/', '\\']) && projects.owned_runs().join(run).is_file()
}

/// A run this server ended.
pub(crate) fn unmark(projects: &EngineProjects, run: &str) {
    let _ = std::fs::remove_file(projects.in_flight().join(run));
}

/// What the start's reconcile did.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Reconciled {
    /// Marks read.
    pub scanned: usize,
    /// Runs settled as interrupted.
    pub interrupted: usize,
    /// Messages settled.
    pub messages: usize,
}

/// Settles the marked runs (each mark is read once and taken away).
pub(crate) fn reconcile(projects: &EngineProjects, now: f64) -> Reconciled {
    let mut done = Reconciled::default();
    let Ok(entries) = std::fs::read_dir(projects.in_flight()) else {
        return done;
    };
    let ids: Vec<String> = entries
        .filter_map(Result::ok)
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|id| !id.starts_with('.'))
        .collect();
    let mut db = projects.chat().ok();
    for id in ids {
        done.scanned += 1;
        let folder = projects.runs().join(&id);
        if let Some(mut state) = read_state(&folder, &id) {
            if interrupt(&mut state, now, |s| last_activity(s, &folder)) {
                live::write_state(&folder, &state);
                // The cut is kept with the mark too: the record loses it at its next rewrite.
                let _ = std::fs::write(projects.owned_runs().join(&id), CUT);
                done.interrupted += 1;
            }
            if let Some(db) = db.as_mut() {
                done.messages += settle_messages(db, &id, &state, now).unwrap_or(0);
                settle_task(db, &id, &state);
            }
        }
        unmark(projects, &id);
    }
    done
}

/// `readState`: a run's `state.json` when it is one (schema 1, an id, a status, its times).
fn read_state(folder: &Path, id: &str) -> Option<Js> {
    let text = std::fs::read_to_string(folder.join("state.json")).ok()?;
    let state = Js::parse(&text)?;
    let ok = state.is_record()
        && state.get("schemaVersion").and_then(Js::as_f64) == Some(1.0)
        && state.get("id").and_then(Js::as_str) == Some(id)
        && state.get("status").and_then(Js::as_str).is_some()
        && state.get("createdAt").and_then(Js::as_f64).is_some()
        && state.get("updatedAt").and_then(Js::as_f64).is_some();
    ok.then_some(state)
}

/// `lastRecordedRunActivityAt`: the newest event time in the run's log, or its last update.
fn last_activity(state: &Js, folder: &Path) -> f64 {
    let mut last = state
        .get("updatedAt")
        .and_then(Js::as_f64)
        .filter(|v| v.is_finite())
        .unwrap_or(0.0);
    if let Ok(text) = std::fs::read_to_string(folder.join("events.jsonl")) {
        for line in text.lines().filter(|l| !l.trim().is_empty()) {
            if let Some(t) = Js::parse(line)
                .and_then(|r| r.get("timestamp").and_then(Js::as_f64))
                .filter(|t| t.is_finite())
            {
                last = last.max(t);
            }
        }
    }
    last
}

/// `interruptDurableRunAfterDaemonRestart`: a run not yet ended is stopped at its last activity.
fn interrupt(state: &mut Js, now: f64, last: impl FnOnce(&Js) -> f64) -> bool {
    let status = state.get("status").and_then(Js::as_str).unwrap_or_default();
    if TERMINAL.contains(&status) {
        return false;
    }
    let last = last(state);
    let ended = if last > 0.0 && last <= now { last } else { now };
    state.set("status", Js::from("canceled"));
    state.set("cancelOrigin", Js::from("daemon_shutdown"));
    state.set("updatedAt", Js::from(ended));
    state.set("terminalAt", Js::from(ended));
    state.set("exitCode", Js::Null);
    state.set("signal", Js::Null);
    state.set("error", Js::Null);
    state.set("errorCode", Js::from(RESTART_ERROR_CODE));
    state.set("terminalTrigger", Js::from("daemon_restart"));
    state.set("terminalRecoveryReason", Js::from("daemon_restart"));
    true
}

/// `reconcileMessages` for the run's own messages: a message still `queued` or `running` takes
/// the run's end (`failed` when the run has none); a stop by the restart adds no status row.
fn settle_messages(
    db: &mut Connection,
    run: &str,
    state: &Js,
    now: f64,
) -> rusqlite::Result<usize> {
    let ids: Vec<String> = {
        let mut stmt = db.prepare(
            "SELECT id FROM messages WHERE run_id = ?1 AND run_status IN ('queued', 'running')",
        )?;
        stmt.query_map([run], |r| r.get(0))?
            .collect::<Result<_, _>>()?
    };
    let text = |key: &str| state.get(key).and_then(Js::as_str).map(str::to_owned);
    let run_status = text("status").unwrap_or_default();
    let status = if TERMINAL.contains(&run_status.as_str()) {
        run_status
    } else {
        "failed".to_owned()
    };
    let restart = text("terminalRecoveryReason").as_deref() == Some("daemon_restart")
        || text("errorCode").as_deref() == Some(RESTART_ERROR_CODE);
    let updated = state.get("updatedAt").and_then(Js::as_f64).unwrap_or(now);
    let origin = if status == "canceled" {
        text("cancelOrigin")
    } else {
        None
    };
    for id in &ids {
        db.execute(
            "UPDATE messages SET run_status = ?1, ended_at = COALESCE(ended_at, ?2), \
             cancel_origin = COALESCE(cancel_origin, ?3) \
             WHERE id = ?4 AND run_status IN ('queued', 'running')",
            params![status, updated, origin, id],
        )?;
        if status == "canceled" && restart {
            continue;
        }
        let (label, detail) = if status == "failed" {
            let detail = if restart {
                RESTART_ERROR_MESSAGE.to_owned()
            } else {
                text("error").unwrap_or_else(|| RECONCILED_STATUS_MESSAGE.to_owned())
            };
            ("error".to_owned(), detail)
        } else {
            (status.clone(), RECONCILED_STATUS_MESSAGE.to_owned())
        };
        super::persist::append_status(db, id, &label, &detail)?;
    }
    Ok(ids.len())
}

/// The OD Next task the run worked on: its display span ended (`recordStrategyTaskRunLifecycle`)
/// and, for a failed or stopped run, the task ended (`reconcileStrategyTaskRunTerminal`).
fn settle_task(db: &mut Connection, run: &str, state: &Js) {
    let status = state
        .get("status")
        .and_then(Js::as_str)
        .unwrap_or_default()
        .to_owned();
    if !TERMINAL.contains(&status.as_str()) {
        return;
    }
    let updated = state.get("updatedAt").and_then(Js::as_f64).unwrap_or(0.0);
    let at = state
        .get("terminalAt")
        .and_then(Js::as_f64)
        .unwrap_or(updated);
    let _ = od_next_run::lifecycle(db, run, Phase::End, at, &status, None);
    if status == "failed" || status == "canceled" {
        let _ = od_next_run::reconcile_terminal(db, run, &status, updated);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn state(status: &str) -> Js {
        Js::obj()
            .with("schemaVersion", 1.0)
            .with("id", "run-1")
            .with("status", status)
            .with("createdAt", 1_000.0)
            .with("updatedAt", 2_000.0)
            .with("exitCode", Js::Null)
            .with("signal", Js::Null)
            .with("error", Js::Null)
            .with("errorCode", Js::Null)
    }

    #[test]
    fn a_running_run_stops_at_its_last_activity() {
        let mut s = state("running");
        assert!(interrupt(&mut s, 9_000.0, |_| 5_000.0));
        assert_eq!(
            s.stringify(),
            r#"{"schemaVersion":1,"id":"run-1","status":"canceled","createdAt":1000,"updatedAt":5000,"exitCode":null,"signal":null,"error":null,"errorCode":"DAEMON_RESTARTED","cancelOrigin":"daemon_shutdown","terminalAt":5000,"terminalTrigger":"daemon_restart","terminalRecoveryReason":"daemon_restart"}"#
        );
    }

    #[test]
    fn an_ended_run_is_left_and_a_future_time_is_now() {
        let mut ended = state("succeeded");
        assert!(!interrupt(&mut ended, 9_000.0, |_| unreachable!(
            "an ended run's log is not read"
        )));
        let mut queued = state("queued");
        assert!(interrupt(&mut queued, 9_000.0, |_| 12_000.0));
        assert_eq!(queued.get("terminalAt").and_then(Js::as_f64), Some(9_000.0));
    }
}
