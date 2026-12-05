//! OD-B16 (card 4c): the deliverable syntax check at the end of a succeeded run, ported from the
//! daemon: `finalizeDeliverableSyntax` (artifacts/deliverable-syntax-finalization.ts) with its check
//! (`web-syntax@1`, check.rs), repair decision (deliverable-syntax-repair.ts), metrics
//! (deliverable-syntax-metrics.ts) and safe fixer (`host-safe-fixer@2`, fix.rs); the
//! `deliverable_syntax_validation` diagnostic and the delivery window of server.ts. Pure but for the
//! project's files and the parsers it asks (oracle.rs); the clocks are passed in.

pub(crate) mod check;
pub(crate) mod fix;
pub(crate) mod oracle;
#[cfg(test)]
mod tests;
pub(crate) mod text;

use std::path::Path;

use check::{CheckInput, CheckResult};
use fix::{Patch, Proposal};
use oracle::Oracle;

use crate::runs::js::Js;

pub(crate) const TOOL_SCHEMA: &str = "open-design.deliverable-syntax-tool/v1";
pub(crate) const REPAIR_SCHEMA: &str = "open-design.deliverable-syntax-repair/v1";
pub(crate) const METRICS_SCHEMA: &str = "open-design.deliverable-syntax-metrics/v1";
const MAX_PATCHES: f64 = 8.0;
const MAX_EDITED_CHARACTERS: usize = 32;
const REPAIR_BUDGET_MS: f64 = 1000.0;

/// `deliverableSyntaxFinalizerEnabled(env)` from `OD_DELIVERABLE_SYNTAX_FINALIZER`.
pub(crate) fn finalizer_enabled(value: Option<&str>) -> bool {
    let value = value.map(|v| text::js_lower(&text::js_trim(v)));
    !matches!(value.as_deref(), Some("0" | "false" | "no" | "off"))
}

/// The clocks the finalizer reads: `Date.now()` and `performance.now()`.
pub(crate) trait Clock {
    fn wall(&mut self) -> f64;
    fn monotonic(&mut self) -> f64;
}

/// The system clocks.
pub(crate) struct SystemClock(pub std::time::Instant);

impl Clock for SystemClock {
    fn wall(&mut self) -> f64 {
        crate::runs::start::now()
    }
    fn monotonic(&mut self) -> f64 {
        self.0.elapsed().as_secs_f64() * 1000.0
    }
}

/// What the finalizer is asked about.
pub(crate) struct FinalizeInput<'a> {
    pub artifact_kind: Option<&'a str>,
    pub project_root: &'a Path,
    pub entry_file: Option<&'a str>,
    pub related_paths: &'a [String],
    pub process_tree_quiescent: bool,
    pub previous_metrics: Option<&'a Js>,
}

/// `DeliverableSyntaxFinalizationOutcome`: `None` for `skip`; else the validation (with its
/// `finalization`), the action, and for a warning its location, reason and refusal.
#[derive(Debug, Clone)]
#[cfg_attr(not(test), allow(dead_code))] // The run keeps the validation; the golden test reads all.
pub(crate) struct Outcome {
    pub action: &'static str,
    pub validation: Js,
    pub location: Option<String>,
    pub reason: Option<&'static str>,
    pub refusal: Option<&'static str>,
}

struct Summary {
    initial_status: &'static str,
    staged: f64,
    committed: f64,
    rules: Vec<&'static str>,
}

impl Summary {
    fn js(&self, action: &str, reason: Option<&str>, refusal: Option<&str>) -> Js {
        let mut out = Js::obj()
            .with("summaryVersion", 1.0)
            .with("initialStatus", self.initial_status)
            .with("repairEngine", "host-safe-fixer@2")
            .with("stagedPatchCount", self.staged)
            .with("committedPatchCount", self.committed)
            .with(
                "committedRepairRules",
                Js::Arr(self.rules.iter().map(|r| Js::from(*r)).collect()),
            )
            .with("action", action);
        if let Some(reason) = reason {
            out.set("reason", Js::from(reason));
        }
        if let Some(refusal) = refusal {
            out.set("refusal", Js::from(refusal));
        }
        out
    }
}

fn non_negative(value: Option<&Js>) -> f64 {
    value
        .and_then(Js::as_f64)
        .filter(|v| v.is_finite() && *v >= 0.0)
        .unwrap_or(0.0)
}

fn num(value: Option<&Js>) -> Option<f64> {
    value.and_then(Js::as_f64)
}

/// `recordDeliverableSyntaxCheck`.
fn record_check(previous: Option<&Js>, result: &CheckResult, duration: f64, checked_at: f64) -> Js {
    let count = result.diagnostics.len() as f64;
    let repairable = result.status == "repairable";
    let get = |k: &str| previous.and_then(|p| p.get(k));
    let at = if checked_at.is_finite() && checked_at >= 0.0 {
        checked_at
    } else {
        0.0
    };
    let first = num(get("firstRepairableAtMs")).or(repairable.then_some(at));
    let passed =
        num(get("repairPassedAtMs")).or((result.status == "pass" && first.is_some()).then_some(at));
    let previous_repairable = num(get("repairableCheckCount")).unwrap_or(0.0);
    let mut out = Js::obj()
        .with("schema", METRICS_SCHEMA)
        .with("checkCount", num(get("checkCount")).unwrap_or(0.0) + 1.0)
        .with(
            "checkerDurationMs",
            non_negative(get("checkerDurationMs"))
                + if duration.is_finite() && duration >= 0.0 {
                    duration
                } else {
                    0.0
                },
        )
        .with(
            "repairableCheckCount",
            previous_repairable + if repairable { 1.0 } else { 0.0 },
        )
        .with(
            "initialDiagnosticCount",
            if previous.is_some() && previous_repairable > 0.0 {
                get("initialDiagnosticCount").cloned().unwrap_or(Js::Null)
            } else if repairable {
                Js::Num(count)
            } else {
                Js::Num(0.0)
            },
        )
        .with("latestDiagnosticCount", count);
    if let Some(first) = first {
        out.set("firstRepairableAtMs", Js::Num(first));
    }
    if let Some(passed) = passed {
        out.set("repairPassedAtMs", Js::Num(passed));
    }
    if let (Some(first), Some(passed)) = (first, passed) {
        out.set("repairWindowDurationMs", Js::Num((passed - first).max(0.0)));
    }
    for key in [
        "repairToDeliveryDurationMs",
        "repairToTerminalDurationMs",
        "repairExecutor",
        "repairDurationMs",
        "appliedRepairRules",
        "safeFixProposalCount",
        "safeFixProposalDurationMs",
    ] {
        if let Some(value) = get(key).filter(|v| !matches!(v, Js::Null)) {
            if key == "repairExecutor" && !value.truthy() {
                continue;
            }
            out.set(key, value.clone());
        }
    }
    out
}

/// `recordDeliverableSyntaxSafeFix`.
fn record_safe_fix(previous: &Js, duration: f64, rule: &'static str) -> Js {
    let mut out = previous.clone();
    out.set("repairExecutor", Js::from("host_safe_fixer"));
    let d = if duration.is_finite() && duration >= 0.0 {
        duration
    } else {
        0.0
    };
    out.set(
        "repairDurationMs",
        Js::Num(non_negative(previous.get("repairDurationMs")) + d),
    );
    let mut rules: Vec<Js> = previous
        .get("appliedRepairRules")
        .and_then(Js::as_array)
        .cloned()
        .unwrap_or_default();
    if !rules.iter().any(|r| r.as_str() == Some(rule)) {
        rules.push(Js::from(rule));
    }
    out.set("appliedRepairRules", Js::Arr(rules));
    out
}

/// `recordDeliverableSyntaxDelivery`: the repair window frozen at the run's terminal time.
pub(crate) fn record_delivery(metrics: &Js, terminal_at: f64) -> Js {
    let Some(first) = metrics.get("firstRepairableAtMs").and_then(Js::as_f64) else {
        return metrics.clone();
    };
    let at = if terminal_at.is_finite() && terminal_at >= 0.0 {
        terminal_at
    } else {
        0.0
    };
    let window = (at - first).max(0.0);
    let mut out = metrics.clone();
    out.set("repairToDeliveryDurationMs", Js::Num(window));
    out.set("repairToTerminalDurationMs", Js::Num(window));
    out
}

/// `decideDeliverableSyntaxRepair` for a repairable result: `Ok(next state)` to retry, or the block.
fn decide(result: &CheckResult, previous: Option<&Js>) -> Result<Js, &'static str> {
    if let Some(previous) = previous
        && previous.get("checker").and_then(Js::as_str) == Some(check::CHECKER)
        && previous.get("candidateHash").and_then(Js::as_str) == result.candidate_hash.as_deref()
    {
        return Err("no_progress");
    }
    let done = previous.and_then(|p| num(p.get("attempt"))).unwrap_or(0.0);
    if done >= MAX_PATCHES {
        return Err("attempt_limit_reached");
    }
    Ok(Js::obj()
        .with("schema", REPAIR_SCHEMA)
        .with("attempt", done + 1.0)
        .with("maxAttempts", MAX_PATCHES)
        .with("checker", check::CHECKER)
        .with(
            "candidateHash",
            result.candidate_hash.clone().map_or(Js::Null, Js::Str),
        ))
}

enum Step {
    Skip,
    Allow(Js),
    Warn {
        validation: Js,
        location: String,
        reason: &'static str,
        refusal: Option<&'static str>,
    },
}

fn warn(validation: &Js, location: &str, reason: &'static str) -> Step {
    Step::Warn {
        validation: validation.clone(),
        location: location.to_owned(),
        reason,
        refusal: None,
    }
}

/// `finalizeCandidate`.
#[allow(clippy::too_many_lines)] // One loop, as the daemon's.
fn candidate(
    input: &FinalizeInput<'_>,
    oracle: &mut dyn Oracle,
    clock: &mut dyn Clock,
    summary: &mut Summary,
    progress: &mut Option<Js>,
) -> Result<Step, String> {
    let (Some("html"), Some(entry)) = (
        input.artifact_kind,
        input.entry_file.filter(|e| !e.is_empty()),
    ) else {
        return Ok(Step::Skip);
    };
    let checked_at = clock.wall();
    if !input.process_tree_quiescent {
        let mut validation = Js::obj()
            .with("schema", TOOL_SCHEMA)
            .with("status", "incomplete")
            .with("reason", "process_tree_not_quiescent")
            .with("source", "run_finalizer")
            .with("checkedAt", checked_at);
        if let Some(metrics) = input.previous_metrics {
            validation.set("metrics", metrics.clone());
        }
        return Ok(warn(&validation, entry, "check_incomplete"));
    }
    let mut metrics: Option<Js> = input.previous_metrics.cloned();
    let mut repair_state: Option<Js> = None;
    let mut staged: Option<Patch> = None;
    let mut staged_rules: Vec<&'static str> = Vec::new();
    let mut overrides: Vec<(String, String)> = Vec::new();
    let mut check_index = 0;
    let mut budget_started: Option<f64> = None;
    let mut edited = 0usize;
    loop {
        let current_checked_at = if check_index == 0 {
            checked_at
        } else {
            clock.wall()
        };
        check_index += 1;
        let started = clock.monotonic();
        let syntax = check::check(
            oracle,
            &CheckInput {
                project_root: input.project_root,
                entry_file: Some(entry),
                related_paths: input.related_paths,
                overrides: &overrides,
            },
        )?;
        let finished = clock.monotonic();
        if check_index == 1 {
            summary.initial_status = syntax.status;
        }
        let m = record_check(
            metrics.as_ref(),
            &syntax,
            (finished - started).max(0.0),
            current_checked_at,
        );
        let mut validation = Js::obj().with("schema", TOOL_SCHEMA);
        syntax.spread(&mut validation);
        validation.set("source", Js::from("run_finalizer"));
        validation.set("checkedAt", Js::Num(current_checked_at));
        if let Some(state) = &repair_state {
            validation.set("repairState", state.clone());
        }
        validation.set("metrics", m.clone());
        *progress = Some(validation.clone());

        if let Some(started) = budget_started
            && finished - started >= REPAIR_BUDGET_MS
        {
            return Ok(warn(&validation, entry, "repair_budget_exceeded"));
        }
        if syntax.status != "repairable" {
            if syntax.status == "incomplete" {
                return Ok(warn(&validation, entry, "check_incomplete"));
            }
            let Some(patch) = &staged else {
                return Ok(Step::Allow(validation));
            };
            if syntax.status != "pass" {
                return Ok(warn(&validation, &patch.file, "verification_failed"));
            }
            let commit_started = clock.monotonic();
            let committed = fix::commit(patch);
            let commit_ms = (clock.monotonic() - commit_started).max(0.0);
            let m = record_safe_fix(&m, commit_ms, patch.rule);
            validation.set("metrics", m);
            *progress = Some(validation.clone());
            return Ok(match committed {
                Ok(()) => {
                    summary.committed = summary.staged;
                    summary.rules.clone_from(&staged_rules);
                    Step::Allow(validation)
                }
                Err(reason) => warn(
                    &validation,
                    &patch.file,
                    if reason == "concurrent_modification" {
                        "commit_conflict"
                    } else {
                        "commit_failed"
                    },
                ),
            });
        }
        let location = syntax.diagnostics.first().map_or_else(
            || entry.to_owned(),
            |d| {
                let part = |v: Option<f64>| v.map_or("?".to_owned(), crate::runs::js::number);
                format!("{}:{}:{}", d.file, part(d.line), part(d.column))
            },
        );
        let budget = *budget_started.get_or_insert(finished);
        let next = match decide(&syntax, repair_state.as_ref()) {
            Ok(next) => next,
            Err(reason) => return Ok(warn(&validation, &location, reason)),
        };
        let repair_started = clock.monotonic();
        let proposal = fix::propose(
            oracle,
            input.project_root,
            &syntax.diagnostics,
            staged.as_ref(),
            &overrides,
        )?;
        let repair_ms = (clock.monotonic() - repair_started).max(0.0);
        let mut m = m;
        m.set(
            "safeFixProposalCount",
            Js::Num(num(m.get("safeFixProposalCount")).unwrap_or(0.0) + 1.0),
        );
        m.set(
            "safeFixProposalDurationMs",
            Js::Num(num(m.get("safeFixProposalDurationMs")).unwrap_or(0.0) + repair_ms),
        );
        validation.set("metrics", m.clone());
        *progress = Some(validation.clone());
        if clock.monotonic() - budget >= REPAIR_BUDGET_MS {
            return Ok(warn(&validation, &location, "repair_budget_exceeded"));
        }
        let patch = match proposal {
            Proposal::None(refusal) => {
                return Ok(Step::Warn {
                    validation,
                    location,
                    reason: "no_safe_fix",
                    refusal: Some(refusal),
                });
            }
            Proposal::Proposed(patch) => patch,
        };
        if staged.as_ref().is_some_and(|s| s.file != patch.file) {
            return Ok(Step::Warn {
                validation,
                location,
                reason: "no_safe_fix",
                refusal: Some("multiple_files"),
            });
        }
        edited += patch.edit_count;
        if edited > MAX_EDITED_CHARACTERS {
            return Ok(warn(&validation, &location, "repair_budget_exceeded"));
        }
        let expected = staged
            .as_ref()
            .map_or_else(|| patch.expected_disk.clone(), |s| s.expected_disk.clone());
        let patch = Patch {
            expected_disk: expected,
            ..patch
        };
        match overrides.iter_mut().find(|(f, _)| *f == patch.file) {
            Some(slot) => slot.1.clone_from(&patch.content),
            None => overrides.push((patch.file.clone(), patch.content.clone())),
        }
        summary.staged += 1.0;
        if !staged_rules.contains(&patch.rule) {
            staged_rules.push(patch.rule);
        }
        let mut next = next;
        next.set("mode", Js::from("host_safe_fixer"));
        repair_state = Some(next);
        metrics = Some(record_safe_fix(&m, repair_ms, patch.rule));
        staged = Some(patch);
    }
}

/// `finalizeDeliverableSyntax(input)`; `None` for `skip`. A failure to ask the parsers is the
/// daemon's `internal_error` outcome (its log line, never the cause).
pub(crate) fn finalize(
    input: &FinalizeInput<'_>,
    oracle: &mut dyn Oracle,
    clock: &mut dyn Clock,
) -> Option<Outcome> {
    let mut summary = Summary {
        initial_status: "incomplete",
        staged: 0.0,
        committed: 0.0,
        rules: Vec::new(),
    };
    let mut progress = None;
    match candidate(input, oracle, clock, &mut summary, &mut progress) {
        Ok(Step::Skip) => None,
        Ok(Step::Allow(validation)) => Some(Outcome {
            action: "allow",
            validation: validation.with("finalization", summary.js("allow", None, None)),
            location: None,
            reason: None,
            refusal: None,
        }),
        Ok(Step::Warn {
            validation,
            location,
            reason,
            refusal,
        }) => Some(Outcome {
            action: "warn",
            validation: validation.with("finalization", summary.js("warn", Some(reason), refusal)),
            location: Some(location),
            reason: Some(reason),
            refusal,
        }),
        Err(_) => {
            eprintln!("[deliverable-syntax] internal_error");
            let mut validation = Js::obj()
                .with("schema", TOOL_SCHEMA)
                .with("source", "run_finalizer")
                .with("status", "incomplete")
                .with("reason", "internal_error")
                .with("checkedAt", clock.wall());
            let metrics = progress
                .as_ref()
                .and_then(|p| p.get("metrics").cloned())
                .or_else(|| input.previous_metrics.cloned());
            if let Some(metrics) = metrics {
                validation.set("metrics", metrics);
            }
            Some(Outcome {
                action: "warn",
                validation: validation.with(
                    "finalization",
                    summary.js("warn", Some("internal_error"), None),
                ),
                location: Some(input.entry_file.unwrap_or_default().to_owned()),
                reason: Some("internal_error"),
                refusal: None,
            })
        }
    }
}

/// The `diagnostic` event server.ts sends for a finalized check (`deliverable_syntax_validation`).
pub(crate) fn diagnostic_event(validation: &Js) -> Js {
    let metric = |k: &str| {
        validation
            .get("metrics")
            .and_then(|m| m.get(k))
            .filter(|v| !matches!(v, Js::Null))
            .cloned()
            .unwrap_or(Js::Null)
    };
    let checked = validation
        .get("checkedFiles")
        .and_then(Js::as_array)
        .map_or(0.0, |f| f.len() as f64);
    let rules = validation
        .get("metrics")
        .and_then(|m| m.get("appliedRepairRules"))
        .filter(|v| !matches!(v, Js::Null))
        .cloned()
        .unwrap_or(Js::Arr(Vec::new()));
    let mut event = Js::obj()
        .with("type", "deliverable_syntax_validation")
        .with("source", "run_finalizer")
        .with(
            "status",
            validation.get("status").cloned().unwrap_or(Js::Null),
        )
        .with(
            "checker",
            validation.get("checker").cloned().unwrap_or(Js::Null),
        )
        .with(
            "candidateHash",
            validation.get("candidateHash").cloned().unwrap_or(Js::Null),
        )
        .with("checkedFileCount", checked)
        .with("checkCount", metric("checkCount"))
        .with("checkerDurationMs", metric("checkerDurationMs"))
        .with("repairableCheckCount", metric("repairableCheckCount"))
        .with("repairExecutor", metric("repairExecutor"))
        .with("repairDurationMs", metric("repairDurationMs"))
        .with("appliedRepairRules", rules);
    if let Some(finalization) = validation.get("finalization") {
        event.set("finalization", finalization.clone());
    }
    event
        .with("safeFixProposalCount", metric("safeFixProposalCount"))
        .with(
            "safeFixProposalDurationMs",
            metric("safeFixProposalDurationMs"),
        )
}
