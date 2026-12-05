//! OD-B18 (run card 2): a run's committed side effects, folded as each event is emitted
//! (`createRunSideEffectLedger`, `foldEventIntoRunSideEffectLedger`,
//! `foldEventIntoRunAdmissionEvidence`, `sideEffectsFromLedger` in
//! vendor/open-design/apps/daemon/src/runtimes/run-lifecycle-analytics.ts). The retry gate, the close
//! verdict (`artifactProducedThisRun`) and the failure classifier read it. It spans every attempt
//! of a run, as the daemon's does; the admission evidence restarts with each attempt.
//!
//! Ported from the OpenDesign daemon (Apache-2.0, copyright the OpenDesign authors; see NOTICE).

use std::collections::{BTreeSet, HashMap};

use super::artifact_fs::{is_artifact_path, is_design_system_file, is_preview_module_path};
use super::js::Js;

/// `WRITE_OR_EDIT_TOOL_NAMES` (runtimes/run-artifacts.ts).
const WRITE_OR_EDIT: [&str; 6] = [
    "Write",
    "create_file",
    "Edit",
    "str_replace_edit",
    "MultiEdit",
    "multi_edit",
];

/// `RunAdmissionEvidence`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(crate) struct Admission {
    pub attempt_started: bool,
    pub acp: bool,
    pub prompt_sent: bool,
    pub execution_evidence_seen: bool,
    pub terminal_seen: bool,
}

impl Admission {
    /// The daemon's object, in its key order.
    pub(crate) fn to_js(self) -> Js {
        Js::obj()
            .with("attemptStarted", self.attempt_started)
            .with("acp", self.acp)
            .with("promptSent", self.prompt_sent)
            .with("executionEvidenceSeen", self.execution_evidence_seen)
            .with("terminalSeen", self.terminal_seen)
    }
}

/// `RunRetrySideEffects`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(crate) struct SideEffects {
    pub user_visible_output_seen: bool,
    pub tool_call_seen: bool,
    pub artifact_write_seen: bool,
    pub live_artifact_seen: bool,
}

impl SideEffects {
    pub(crate) fn to_js(self) -> Js {
        Js::obj()
            .with("userVisibleOutputSeen", self.user_visible_output_seen)
            .with("toolCallSeen", self.tool_call_seen)
            .with("artifactWriteSeen", self.artifact_write_seen)
            .with("liveArtifactSeen", self.live_artifact_seen)
    }
}

/// `RunSideEffectLedger`.
#[derive(Debug, Clone, Default)]
pub(crate) struct Ledger {
    user_visible_output_seen: bool,
    tool_call_seen: bool,
    direct_artifact_event_seen: bool,
    live_artifact_seen: bool,
    artifact_paths: BTreeSet<String>,
    design_system_file_written: bool,
    preview_module_paths: BTreeSet<String>,
    pending_write_path_by_id: HashMap<String, String>,
    pub admission: Admission,
}

fn text<'a>(data: Option<&'a Js>, key: &str) -> Option<&'a str> {
    data.and_then(|d| d.get(key)).and_then(Js::as_str)
}

impl Ledger {
    /// `foldEventIntoRunSideEffectLedger(ledger, {event, data})`.
    pub(crate) fn fold(&mut self, event: &str, data: &Js) {
        self.fold_admission(event, data);
        let data = data.is_record().then_some(data);
        if event == "stdout" {
            match data.and_then(|d| d.get("chunk")) {
                Some(Js::Str(s)) if !s.is_empty() => self.user_visible_output_seen = true,
                Some(Js::Str(_)) | None => {}
                Some(_) => self.user_visible_output_seen = true,
            }
        }
        if event == "live_artifact" {
            self.live_artifact_seen = true;
        }
        let Some(data) = data else { return };
        let ty = data.get("type").and_then(Js::as_str).unwrap_or_default();
        if (ty == "text_delta" || ty == "thinking_delta")
            && data
                .get("delta")
                .and_then(Js::as_str)
                .is_some_and(|d| !d.is_empty())
        {
            self.user_visible_output_seen = true;
        }
        if ty == "live_artifact" {
            self.live_artifact_seen = true;
        }
        if ty == "artifact" {
            self.direct_artifact_event_seen = true;
        }
        if ty == "tool_use" {
            self.tool_call_seen = true;
            if event != "agent" {
                return;
            }
            let Some(name) = data.get("name").and_then(Js::as_str) else {
                return;
            };
            if !WRITE_OR_EDIT.contains(&name) {
                return;
            }
            let input = data.get("input").filter(|i| i.is_record());
            let path = text(input, "file_path")
                .filter(|p| !p.is_empty())
                .or_else(|| text(input, "path").filter(|p| !p.is_empty()));
            let id = data
                .get("id")
                .and_then(Js::as_str)
                .filter(|i| !i.is_empty());
            if let (Some(path), Some(id)) = (path, id) {
                self.pending_write_path_by_id
                    .insert(id.to_owned(), path.to_owned());
            }
        } else if ty == "tool_result" && event == "agent" {
            let Some(id) = data
                .get("toolUseId")
                .and_then(Js::as_str)
                .filter(|i| !i.is_empty())
            else {
                return;
            };
            let Some(path) = self.pending_write_path_by_id.remove(id) else {
                return;
            };
            if matches!(data.get("isError"), Some(Js::Bool(true))) {
                return;
            }
            if is_artifact_path(&path) {
                self.artifact_paths.insert(path.clone());
            }
            if is_design_system_file(&path) {
                self.design_system_file_written = true;
            }
            if is_preview_module_path(&path) {
                self.preview_module_paths.insert(path);
            }
        }
    }

    /// `foldEventIntoRunAdmissionEvidence`.
    fn fold_admission(&mut self, event: &str, data: &Js) {
        let data = data.is_record().then_some(data);
        if event == "run_retry_attempted" || event == "run_resume_attempted" {
            self.admission = Admission::default();
            return;
        }
        if event == "start" {
            let acp = text(data, "agentId") == Some("amr")
                || text(data, "streamFormat") == Some("acp-json-rpc");
            self.admission = Admission {
                attempt_started: true,
                acp,
                prompt_sent: !acp,
                execution_evidence_seen: false,
                terminal_seen: false,
            };
            return;
        }
        let evidence = &mut self.admission;
        if !evidence.attempt_started || evidence.terminal_seen {
            return;
        }
        if event == "error" || event == "end" {
            evidence.terminal_seen = true;
            return;
        }
        if matches!(
            data.and_then(|d| d.get("hostSynthesized")),
            Some(Js::Bool(true))
        ) {
            return;
        }
        if event == "stdout" {
            if evidence.prompt_sent && text(data, "chunk").is_some_and(|c| !c.is_empty()) {
                evidence.execution_evidence_seen = true;
            }
            return;
        }
        if event == "live_artifact" {
            if evidence.prompt_sent {
                evidence.execution_evidence_seen = true;
            }
            return;
        }
        let Some(data) = data.filter(|_| event == "agent") else {
            return;
        };
        let ty = text(Some(data), "type").unwrap_or_default();
        let label = text(Some(data), "label").unwrap_or_default();
        if ty == "error" {
            evidence.terminal_seen = true;
            return;
        }
        if ty == "status" && label == "waiting_for_first_output" {
            evidence.prompt_sent = true;
            return;
        }
        if !evidence.prompt_sent {
            return;
        }
        if (ty == "text_delta" || ty == "thinking_delta")
            && text(Some(data), "delta").is_some_and(|d| !js_trim(d).is_empty())
        {
            evidence.execution_evidence_seen = true;
        }
        if ty == "status" && (label == "tool_call" || label == "tool_call_update") {
            evidence.execution_evidence_seen = true;
        }
        if ty == "artifact" || ty == "live_artifact" {
            evidence.execution_evidence_seen = true;
        }
        if !evidence.acp && ty == "tool_use" {
            evidence.execution_evidence_seen = true;
        }
    }

    /// `sideEffectsFromLedger`.
    pub(crate) fn side_effects(&self) -> SideEffects {
        SideEffects {
            user_visible_output_seen: self.user_visible_output_seen,
            tool_call_seen: self.tool_call_seen,
            artifact_write_seen: self.direct_artifact_event_seen
                || !self.artifact_paths.is_empty()
                || self.design_system_file_written
                || !self.preview_module_paths.is_empty(),
            live_artifact_seen: self.live_artifact_seen,
        }
    }
}

/// JavaScript's `String.prototype.trim` (its whitespace set, which Rust's `trim` nearly matches;
/// U+FEFF is JavaScript whitespace and not Rust's).
pub(crate) fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

#[cfg(test)]
mod tests {
    use super::*;

    fn agent(json: &str) -> Js {
        Js::parse(json).expect("json")
    }

    #[test]
    fn a_write_counts_once_its_result_succeeds() {
        let mut l = Ledger::default();
        l.fold(
            "start",
            &agent(r#"{"agentId":"claude","streamFormat":"claude-stream-json"}"#),
        );
        assert!(l.admission.prompt_sent);
        l.fold("agent", &agent(r#"{"type":"tool_use","id":"t1","name":"Write","input":{"file_path":"/p/index.html"}}"#));
        assert!(l.side_effects().tool_call_seen);
        assert!(!l.side_effects().artifact_write_seen);
        l.fold(
            "agent",
            &agent(r#"{"type":"tool_result","toolUseId":"t1","isError":false}"#),
        );
        assert!(l.side_effects().artifact_write_seen);
        assert!(l.admission.execution_evidence_seen);
        l.fold("error", &agent(r#"{"message":"x"}"#));
        assert!(l.admission.terminal_seen);
        l.fold("run_retry_attempted", &agent("{}"));
        assert_eq!(l.admission, Admission::default());
    }

    #[test]
    fn a_failed_write_and_whitespace_do_not_count() {
        let mut l = Ledger::default();
        l.fold("start", &agent(r#"{"agentId":"claude"}"#));
        l.fold(
            "agent",
            &agent(r#"{"type":"tool_use","id":"t1","name":"Edit","input":{"path":"a.png"}}"#),
        );
        l.fold(
            "agent",
            &agent(r#"{"type":"tool_result","toolUseId":"t1","isError":true}"#),
        );
        l.fold("agent", &agent(r#"{"type":"text_delta","delta":"  "}"#));
        let fx = l.side_effects();
        assert!(!fx.artifact_write_seen);
        assert!(fx.user_visible_output_seen);
        assert!(
            l.admission.execution_evidence_seen,
            "the tool_use is evidence"
        );
    }
}
