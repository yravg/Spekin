//! The Claude sub-agent evidence collector of OpenDesign's daemon
//! (`createClaudeChildEvidenceCollector`, runtimes/claude-child-evidence.ts, with
//! `buildSafeChildPromptTelemetry` of prompt-telemetry.ts), for the claude runs that carry a strategy
//! task (OD-B17, run card 4e-2). It reads the whole stream-json frames: the `Task` / `Agent` tool uses
//! that start a sub-agent, the frames with a `parent_tool_use_id` that belong to one, and the tool
//! results that end it; it answers with the facts the daemon sends as `claude_child_runtime_fact` and
//! `claude_child_tool_runtime_fact` diagnostics, and at the close with `child_evidence_coverage_v1`.
//! Pure: no I/O; the caller gives the clock (`Date.now()` in the daemon). The golden test replays
//! `tools/parity/child-evidence-golden.mjs` (the compiled daemon's own answers).
//!
//! Ported from the OpenDesign daemon (Apache-2.0, copyright the OpenDesign authors; see NOTICE).

use std::collections::{BTreeSet, HashMap};
use std::sync::LazyLock;

use regex::Regex;
use sha2::{Digest, Sha256};

use super::json::js_trim;
use crate::runs::js::Js;

/// `CLAUDE_CHILD_EVIDENCE_ADAPTER_VERSION`.
pub(crate) const ADAPTER_VERSION: &str = "od-claude-child-evidence/v1";
/// `PROMPT_STACK_REDACTION_VERSION`.
const REDACTION_VERSION: &str = "prompt-stack-redaction-v1";
const CHILD_PROMPT_MESSAGE_MAX_BYTES: usize = 16 * 1024;
const CHILD_PROMPT_TOTAL_MAX_BYTES: usize = 64 * 1024;
const CHILD_PROMPT_MAX_MESSAGES: usize = 16;

/// `safeToolName`'s pattern.
static SAFE_TOOL_NAME: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[A-Za-z][A-Za-z0-9_.:-]{0,127}$").expect("tool name pattern"));

/// A child's prompt as the fact carries it (`buildSafeChildPromptTelemetry([prompt])`).
#[derive(Debug, Clone)]
struct Prompt {
    hash: String,
    bytes: usize,
    safe_payload: Js,
    truncated: bool,
}

/// `NativeTaskRegistration`.
#[derive(Debug, Clone)]
struct Task {
    parent_child_id: Option<String>,
    runtime_session_id: Option<String>,
    runtime_reported_version: Option<String>,
    prompt: Option<Prompt>,
    native_agent_type: Option<String>,
    poisoned: bool,
    conflict_reasons: BTreeSet<&'static str>,
}

/// A terminal state and its reason.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Terminal {
    state: &'static str,
    reason: Option<&'static str>,
}

/// `ChildLifecycle`.
#[derive(Debug, Clone)]
struct Lifecycle {
    started_at_ms: f64,
    terminal: Option<Terminal>,
    conflict_emitted: bool,
}

/// `NativeChildToolRegistration`.
#[derive(Debug, Clone)]
struct Tool {
    child_id: String,
    raw_tool_call_id: String,
    tool_call_hash: String,
    tool_name: String,
    started_at_ms: f64,
    runtime_session_id: Option<String>,
    runtime_reported_version: Option<String>,
    terminal: Option<Terminal>,
    poisoned: bool,
    conflict_reasons: BTreeSet<&'static str>,
    conflict_emitted: bool,
}

/// A JavaScript `Map`: keys in insertion order.
#[derive(Debug, Clone)]
struct Ordered<T> {
    keys: Vec<String>,
    values: HashMap<String, T>,
}

impl<T> Default for Ordered<T> {
    fn default() -> Self {
        Ordered {
            keys: Vec::new(),
            values: HashMap::new(),
        }
    }
}

impl<T> Ordered<T> {
    fn get(&self, key: &str) -> Option<&T> {
        self.values.get(key)
    }
    fn get_mut(&mut self, key: &str) -> Option<&mut T> {
        self.values.get_mut(key)
    }
    fn has(&self, key: &str) -> bool {
        self.values.contains_key(key)
    }
    fn set(&mut self, key: &str, value: T) {
        if self.values.insert(key.to_owned(), value).is_none() {
            self.keys.push(key.to_owned());
        }
    }
    fn len(&self) -> usize {
        self.keys.len()
    }
}

/// How the run's process ended (`ClaudeOpenChildTerminationReason`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Termination {
    Complete,
    Canceled,
    /// The daemon's watchdogs (`first_output_deadline`, `inactivity_watchdog`); Rust runs have
    /// none yet (run card 2).
    #[cfg_attr(not(test), allow(dead_code))]
    Timeout,
    StreamIncomplete,
}

impl Termination {
    /// The daemon's name for it.
    pub(crate) fn name(self) -> &'static str {
        match self {
            Termination::Complete => "complete",
            Termination::Canceled => "canceled",
            Termination::Timeout => "timeout",
            Termination::StreamIncomplete => "stream_incomplete",
        }
    }
}

/// The collector for one run.
#[derive(Debug, Clone, Default)]
pub(crate) struct Collector {
    now: f64,
    tasks: Ordered<Task>,
    lifecycles: Ordered<Lifecycle>,
    agent_owners: HashMap<String, String>,
    tools: Ordered<Tool>,
    tool_owners: HashMap<String, String>,
    runtime_session_id: Option<String>,
    runtime_reported_version: Option<String>,
    runtime_session_conflicted: bool,
    termination: Option<Termination>,
    out: Vec<Js>,
}

fn non_empty(value: Option<&Js>) -> Option<String> {
    value
        .and_then(Js::as_str)
        .filter(|s| !js_trim(s).is_empty())
        .map(str::to_owned)
}

fn non_negative(value: Option<&Js>) -> Option<f64> {
    value
        .and_then(Js::as_f64)
        .filter(|n| n.is_finite() && *n >= 0.0)
}

fn safe_tool_name(value: Option<&Js>) -> Option<String> {
    value
        .and_then(Js::as_str)
        .filter(|s| SAFE_TOOL_NAME.is_match(s))
        .map(str::to_owned)
}

fn hex_sha256(value: &str) -> String {
    format!("{:x}", Sha256::digest(value.as_bytes()))
}

/// `truncateUtf8`: at most `max` bytes, cut on a character boundary.
fn truncate_utf8(value: &str, max: usize) -> &str {
    if value.len() <= max {
        return value;
    }
    let mut cut = max;
    while cut > 0 && !value.is_char_boundary(cut) {
        cut -= 1;
    }
    &value[..cut]
}

#[allow(clippy::cast_precision_loss)] // Byte counts stay far below 2^53.
fn num(n: usize) -> Js {
    Js::Num(n as f64)
}

/// `buildSafeChildPromptTelemetry(messages)`.
fn safe_child_prompt(messages: &[&str]) -> Prompt {
    let raw_bytes: usize = messages.iter().map(|m| m.len()).sum();
    let mut remaining = CHILD_PROMPT_TOTAL_MAX_BYTES;
    let mut truncated = messages.len() > CHILD_PROMPT_MAX_MESSAGES;
    let mut safe = Vec::new();
    let mut content_total = 0;
    for (ordinal, message) in messages.iter().take(CHILD_PROMPT_MAX_MESSAGES).enumerate() {
        let redacted = crate::runs::prompt::redact_prompt_text(message);
        let limit = CHILD_PROMPT_MESSAGE_MAX_BYTES.min(remaining);
        let content = truncate_utf8(&redacted, limit).to_owned();
        remaining -= content.len();
        let message_truncated = content.len() < redacted.len();
        truncated |= message_truncated;
        content_total += content.len();
        safe.push(
            Js::obj()
                .with("ordinal", num(ordinal))
                .with("rawBytes", num(message.len()))
                .with("redactedBytes", num(redacted.len()))
                .with("fingerprint", format!("sha256:{}", hex_sha256(&redacted)))
                .with("truncated", message_truncated)
                .with("redactedContent", content),
        );
    }
    let list = Js::Arr(messages.iter().map(|m| Js::from(*m)).collect()).stringify();
    Prompt {
        hash: format!("sha256:{}", hex_sha256(&list)),
        bytes: raw_bytes,
        safe_payload: Js::obj()
            .with("type", "open-design.child-injected-prompt")
            .with("redactionVersion", REDACTION_VERSION)
            .with("messageCount", num(messages.len()))
            .with("capturedMessageCount", num(safe.len()))
            .with("rawBytes", num(raw_bytes))
            .with("redactedContentBytes", num(content_total))
            .with(
                "redactedContentBudgetBytes",
                num(CHILD_PROMPT_TOTAL_MAX_BYTES),
            )
            .with("truncated", truncated)
            .with("messages", Js::Arr(safe)),
        truncated,
    }
}

/// One `Task` / `Agent` tool use of a message (`nativeTaskToolUses`).
struct TaskUse {
    id: String,
    prompt: Option<Prompt>,
    native_agent_type: Option<String>,
}

fn content_of(message: &Js) -> &[Js] {
    message
        .get("content")
        .and_then(Js::as_array)
        .map_or(&[], Vec::as_slice)
}

fn is_tool_use(block: &Js) -> bool {
    block.is_record() && block.get("type").and_then(Js::as_str) == Some("tool_use")
}

fn is_task_name(block: &Js) -> bool {
    matches!(
        block.get("name").and_then(Js::as_str),
        Some("Task" | "Agent")
    )
}

fn task_uses(message: &Js) -> Vec<TaskUse> {
    content_of(message)
        .iter()
        .filter(|b| is_tool_use(b) && is_task_name(b))
        .filter_map(|block| {
            let id = block
                .get("id")
                .and_then(Js::as_str)
                .filter(|s| !js_trim(s).is_empty())?;
            let input = block.get("input").filter(|i| i.is_record());
            let prompt = non_empty(input.and_then(|i| i.get("prompt")))
                .map(|text| safe_child_prompt(&[text.as_str()]));
            let native_agent_type = non_empty(input.and_then(|i| i.get("subagent_type")));
            Some(TaskUse {
                id: id.to_owned(),
                prompt,
                native_agent_type,
            })
        })
        .collect()
}

/// `nativeChildToolUses`.
fn child_tool_uses(message: &Js) -> Vec<(String, String)> {
    content_of(message)
        .iter()
        .filter(|b| is_tool_use(b) && !is_task_name(b))
        .filter_map(|block| {
            let id = non_empty(block.get("id"))?;
            let name = safe_tool_name(block.get("name"))?;
            Some((id, name))
        })
        .collect()
}

/// `usageFromToolResult`.
fn usage_of(result: &Js) -> Option<Js> {
    let usage = result.get("usage").filter(|u| u.is_record())?;
    let mut out = Js::obj();
    let mut put = |key: &str, value: Option<f64>| {
        if let Some(v) = value {
            out.set(key, Js::Num(v));
        }
    };
    put("inputTokens", non_negative(usage.get("input_tokens")));
    put("outputTokens", non_negative(usage.get("output_tokens")));
    put("totalTokens", non_negative(result.get("totalTokens")));
    put(
        "thoughtTokens",
        non_negative(
            usage
                .get("output_tokens_details")
                .filter(|d| d.is_record())
                .and_then(|d| d.get("thinking_tokens")),
        ),
    );
    put(
        "cacheReadTokens",
        non_negative(usage.get("cache_read_input_tokens")),
    );
    put(
        "cacheWriteTokens",
        non_negative(usage.get("cache_creation_input_tokens")),
    );
    match &out {
        Js::Obj(entries) if !entries.is_empty() => Some(out),
        _ => None,
    }
}

/// `{ type: 'diagnostic', name, ...fact }`.
fn diagnostic(name: &str, fact: Js) -> Js {
    let mut out = Js::obj().with("type", "diagnostic").with("name", name);
    if let Js::Obj(entries) = fact {
        for (key, value) in entries {
            out.set(&key, value);
        }
    }
    out
}

fn sorted(reasons: &BTreeSet<&'static str>) -> Js {
    Js::Arr(reasons.iter().map(|r| Js::from(*r)).collect())
}

fn opt(fact: Js, key: &str, value: Option<&String>) -> Js {
    match value {
        Some(v) => fact.with(key, v.as_str()),
        None => fact,
    }
}

impl Collector {
    /// A collector for one run.
    pub(crate) fn new() -> Self {
        Collector::default()
    }

    fn fact(&mut self, fact: Js) {
        self.out.push(diagnostic("claude_child_runtime_fact", fact));
    }

    fn tool_fact(&mut self, fact: Js) {
        self.out
            .push(diagnostic("claude_child_tool_runtime_fact", fact));
    }

    fn tool_head(tool: &Tool, state: &str, source_event: &str, observed: f64) -> Js {
        Js::obj()
            .with("adapterVersion", ADAPTER_VERSION)
            .with("childId", tool.child_id.as_str())
            .with("toolCallHash", tool.tool_call_hash.as_str())
            .with("toolName", tool.tool_name.as_str())
            .with("state", state)
            .with("source", "claude_stream_json")
            .with("sourceEventType", source_event)
            .with("observedAtMs", observed)
            .with("startedAtMs", tool.started_at_ms)
    }

    fn tool_runtime(fact: Js, tool: &Tool) -> Js {
        let fact = opt(fact, "runtimeSessionId", tool.runtime_session_id.as_ref());
        opt(
            fact,
            "runtimeReportedVersion",
            tool.runtime_reported_version.as_ref(),
        )
    }

    /// `emitToolConflict`.
    fn emit_tool_conflict(&mut self, key: &str) {
        let now = self.now;
        let Some(tool) = self.tools.get_mut(key) else {
            return;
        };
        if tool.conflict_emitted {
            return;
        }
        tool.conflict_emitted = true;
        let tool = tool.clone();
        let fact = Self::tool_head(&tool, "conflicted", "assistant.child_tool_use", now);
        let fact =
            Self::tool_runtime(fact, &tool).with("conflictReasons", sorted(&tool.conflict_reasons));
        self.tool_fact(fact);
    }

    /// `poisonTool`.
    fn poison_tool(&mut self, key: &str, reason: &'static str) {
        if let Some(tool) = self.tools.get_mut(key) {
            tool.poisoned = true;
            tool.conflict_reasons.insert(reason);
        }
        self.emit_tool_conflict(key);
    }

    /// `registerChildTool`.
    fn register_child_tool(&mut self, child_id: &str, raw: &str, name: &str) {
        let Some(child) = self.tasks.get(child_id).filter(|c| !c.poisoned).cloned() else {
            return;
        };
        let key = format!("{child_id}\u{0}{raw}");
        if let Some(existing) = self.tools.get(&key) {
            if existing.tool_name != name {
                self.poison_tool(&key, "tool_name_rebound");
            }
            return;
        }
        let owner = self.tool_owners.get(raw).cloned();
        let tool = Tool {
            child_id: child_id.to_owned(),
            raw_tool_call_id: raw.to_owned(),
            tool_call_hash: hex_sha256(raw),
            tool_name: name.to_owned(),
            started_at_ms: self.now,
            runtime_session_id: child.runtime_session_id.clone(),
            runtime_reported_version: child.runtime_reported_version.clone(),
            terminal: None,
            poisoned: false,
            conflict_reasons: BTreeSet::new(),
            conflict_emitted: false,
        };
        self.tools.set(&key, tool.clone());
        if let Some(owner) = owner.filter(|o| *o != key) {
            if self.tools.has(&owner) {
                self.poison_tool(&owner, "tool_call_reused");
            }
            self.poison_tool(&key, "tool_call_reused");
            return;
        }
        self.tool_owners.insert(raw.to_owned(), key);
        let fact = Self::tool_head(
            &tool,
            "started",
            "assistant.child_tool_use",
            tool.started_at_ms,
        );
        let fact = Self::tool_runtime(fact, &tool);
        self.tool_fact(fact);
    }

    /// `terminalChildTool`.
    fn terminal_child_tool(&mut self, key: &str, terminal: Terminal, source_event: &str) {
        let now = self.now;
        let Some(tool) = self.tools.get(key).filter(|t| !t.poisoned) else {
            return;
        };
        if let Some(existing) = &tool.terminal {
            if *existing != terminal {
                self.poison_tool(key, "terminal_state_conflict");
            }
            return;
        }
        let Some(tool) = self.tools.get_mut(key) else {
            return;
        };
        tool.terminal = Some(terminal.clone());
        let tool = tool.clone();
        let fact = Self::tool_head(&tool, terminal.state, source_event, now).with("endedAtMs", now);
        let mut fact = Self::tool_runtime(fact, &tool);
        if let Some(reason) = terminal.reason {
            fact = fact.with("terminationReason", reason);
        }
        self.tool_fact(fact);
    }

    fn child_head(child_id: &str, task: Option<&Task>, state: &str) -> Js {
        let fact = Js::obj()
            .with("adapterVersion", ADAPTER_VERSION)
            .with("childId", child_id);
        opt(
            fact,
            "parentChildId",
            task.and_then(|t| t.parent_child_id.as_ref()),
        )
        .with("state", state)
        .with("source", "claude_stream_json")
    }

    fn child_runtime(fact: Js, task: Option<&Task>) -> Js {
        let fact = opt(
            fact,
            "runtimeSessionId",
            task.and_then(|t| t.runtime_session_id.as_ref()),
        );
        opt(
            fact,
            "runtimeReportedVersion",
            task.and_then(|t| t.runtime_reported_version.as_ref()),
        )
    }

    fn child_prompt(fact: Js, task: Option<&Task>) -> Js {
        let mut fact = fact;
        if let Some(prompt) = task.and_then(|t| t.prompt.as_ref()) {
            fact = fact
                .with("promptHash", prompt.hash.as_str())
                .with("promptBytes", num(prompt.bytes))
                .with("promptSafePayload", prompt.safe_payload.clone())
                .with("promptTruncated", prompt.truncated);
        }
        opt(
            fact,
            "nativeAgentType",
            task.and_then(|t| t.native_agent_type.as_ref()),
        )
    }

    /// `started`.
    fn started(&mut self, child_id: &str, at: f64) {
        if self.lifecycles.has(child_id) {
            return;
        }
        self.lifecycles.set(
            child_id,
            Lifecycle {
                started_at_ms: at,
                terminal: None,
                conflict_emitted: false,
            },
        );
        let task = self.tasks.get(child_id).cloned();
        if task.as_ref().is_some_and(|t| t.poisoned) {
            self.emit_conflict(child_id);
            return;
        }
        let fact = Self::child_head(child_id, task.as_ref(), "started")
            .with("sourceEventType", "assistant.parent_tool_use_id")
            .with("observedAtMs", at)
            .with("startedAtMs", at);
        let fact = Self::child_prompt(Self::child_runtime(fact, task.as_ref()), task.as_ref());
        self.fact(fact);
    }

    /// `emitConflict`.
    fn emit_conflict(&mut self, child_id: &str) {
        let now = self.now;
        let Some(task) = self.tasks.get(child_id).cloned() else {
            return;
        };
        let Some(lifecycle) = self.lifecycles.get_mut(child_id) else {
            return;
        };
        if lifecycle.conflict_emitted {
            return;
        }
        lifecycle.conflict_emitted = true;
        let started_at = lifecycle.started_at_ms;
        let source = if task.conflict_reasons.contains("runtime_session_changed") {
            "system.init"
        } else {
            "assistant.parent_tool_use_id"
        };
        let fact = Self::child_head(child_id, Some(&task), "conflicted")
            .with("sourceEventType", source)
            .with("observedAtMs", now)
            .with("startedAtMs", started_at);
        let fact = Self::child_runtime(fact, Some(&task))
            .with("conflictReasons", sorted(&task.conflict_reasons));
        self.fact(fact);
    }

    /// `poison`.
    fn poison(&mut self, child_id: &str, reason: &'static str) {
        let Some(task) = self.tasks.get_mut(child_id) else {
            return;
        };
        task.poisoned = true;
        task.conflict_reasons.insert(reason);
        if !self.lifecycles.has(child_id) {
            self.lifecycles.set(
                child_id,
                Lifecycle {
                    started_at_ms: self.now,
                    terminal: None,
                    conflict_emitted: false,
                },
            );
        }
        self.emit_conflict(child_id);
    }

    /// `registerTask`.
    fn register_task(&mut self, use_: TaskUse, parent: Option<&str>) {
        let child_id = use_.id.as_str();
        if let Some(existing) = self.tasks.get(child_id) {
            let parent_changed = existing.parent_child_id.as_deref() != parent;
            if parent_changed || existing.runtime_session_id != self.runtime_session_id {
                self.poison(
                    child_id,
                    if parent_changed {
                        "task_parent_rebound"
                    } else {
                        "runtime_session_changed"
                    },
                );
            }
            return;
        }
        let conflicted = self.runtime_session_conflicted;
        let mut reasons = BTreeSet::new();
        if conflicted {
            reasons.insert("runtime_session_changed");
        }
        self.tasks.set(
            child_id,
            Task {
                parent_child_id: parent.map(str::to_owned),
                runtime_session_id: self.runtime_session_id.clone(),
                runtime_reported_version: self.runtime_reported_version.clone(),
                prompt: use_.prompt.clone(),
                native_agent_type: use_.native_agent_type.clone(),
                poisoned: conflicted,
                conflict_reasons: reasons,
            },
        );
        if conflicted {
            self.poison(child_id, "runtime_session_changed");
        }
        self.started(child_id, self.now);
    }

    /// `terminal`.
    fn terminal(
        &mut self,
        child_id: &str,
        terminal: Terminal,
        source_event: &str,
        result: Option<&Js>,
    ) {
        let at = self.now;
        self.started(child_id, at);
        let Some(task) = self.tasks.get(child_id).filter(|t| !t.poisoned).cloned() else {
            return;
        };
        let result = result.filter(|r| r.is_record());
        let agent_id = result.and_then(|r| non_empty(r.get("agentId")));
        let agent_type = result.and_then(|r| non_empty(r.get("agentType")));
        if let (Some(seen), Some(known)) = (&agent_type, &task.native_agent_type)
            && seen != known
        {
            self.poison(child_id, "native_agent_type_rebound");
            return;
        }
        if let Some(agent) = &agent_id {
            if let Some(owner) = self.agent_owners.get(agent).cloned()
                && owner != child_id
            {
                self.poison(&owner, "native_agent_id_reused");
                self.poison(child_id, "native_agent_id_reused");
                return;
            }
            self.agent_owners.insert(agent.clone(), child_id.to_owned());
        }
        let Some(lifecycle) = self.lifecycles.get(child_id) else {
            return;
        };
        if let Some(existing) = &lifecycle.terminal {
            if *existing != terminal {
                self.poison(child_id, "terminal_state_conflict");
            }
            return;
        }
        let Some(lifecycle) = self.lifecycles.get_mut(child_id) else {
            return;
        };
        lifecycle.terminal = Some(terminal.clone());
        let started_at = lifecycle.started_at_ms;
        let fact = Self::child_head(child_id, Some(&task), terminal.state)
            .with("sourceEventType", source_event)
            .with("observedAtMs", at)
            .with("startedAtMs", started_at)
            .with("endedAtMs", at);
        let mut fact = Self::child_prompt(Self::child_runtime(fact, Some(&task)), Some(&task));
        if let Some(result) = result {
            fact = opt(fact, "nativeAgentId", agent_id.as_ref());
            fact = opt(fact, "nativeAgentType", agent_type.as_ref());
            fact = opt(
                fact,
                "resolvedModel",
                non_empty(result.get("resolvedModel")).as_ref(),
            );
            if let Some(usage) = usage_of(result) {
                fact = fact.with("usage", usage);
            }
            if let Some(ms) = non_negative(result.get("totalDurationMs")) {
                fact = fact.with("nativeDurationMs", ms);
            }
        }
        if let Some(reason) = terminal.reason {
            fact = fact.with("terminationReason", reason);
        }
        self.fact(fact);
    }

    /// `observe(frame)` at `now`: the facts it gives, in order.
    pub(crate) fn observe(&mut self, value: &Js, now: f64) -> Vec<Js> {
        self.now = now;
        self.observe_frame(value);
        std::mem::take(&mut self.out)
    }

    fn observe_frame(&mut self, value: &Js) {
        if !value.is_record() {
            return;
        }
        let kind = value.get("type").and_then(Js::as_str);
        if kind == Some("system")
            && value.get("subtype").and_then(Js::as_str) == Some("init")
            && let Some(session) = non_empty(value.get("session_id"))
        {
            match &self.runtime_session_id {
                None => {
                    self.runtime_session_id = Some(session);
                    self.runtime_reported_version = non_empty(value.get("claude_code_version"));
                    if self.tasks.len() > 0 {
                        self.runtime_session_conflicted = true;
                        self.poison_all();
                    }
                }
                Some(known) if *known != session => {
                    self.runtime_session_conflicted = true;
                    self.poison_all();
                }
                Some(_) => {}
            }
            return;
        }
        let message = value.get("message").filter(|m| m.is_record());
        if kind == Some("user")
            && let Some(message) = message
            && let Some(content) = message.get("content").and_then(Js::as_array)
        {
            if let Some(parent) = non_empty(value.get("parent_tool_use_id"))
                && self.tasks.has(&parent)
            {
                for block in content {
                    if !block.is_record()
                        || block.get("type").and_then(Js::as_str) != Some("tool_result")
                    {
                        continue;
                    }
                    let Some(raw) = non_empty(block.get("tool_use_id")) else {
                        continue;
                    };
                    let failed = block.get("is_error") == Some(&Js::Bool(true));
                    let terminal = Terminal {
                        state: if failed { "failed" } else { "completed" },
                        reason: failed.then_some("tool_error"),
                    };
                    let key = format!("{parent}\u{0}{raw}");
                    self.terminal_child_tool(&key, terminal, "user.child_tool_result");
                }
                return;
            }
            for block in content {
                if !block.is_record()
                    || block.get("type").and_then(Js::as_str) != Some("tool_result")
                {
                    continue;
                }
                let Some(child_id) =
                    non_empty(block.get("tool_use_id")).filter(|id| self.tasks.has(id))
                else {
                    continue;
                };
                let result = value.get("tool_use_result");
                let status = result
                    .filter(|r| r.is_record())
                    .and_then(|r| r.get("status"))
                    .and_then(Js::as_str);
                let state = if block.get("is_error") == Some(&Js::Bool(true)) {
                    "failed"
                } else {
                    match status {
                        Some("completed") => "completed",
                        Some("canceled" | "cancelled") => "canceled",
                        Some("failed" | "error") => "failed",
                        _ => continue,
                    }
                };
                let terminal = Terminal {
                    state,
                    reason: (state == "failed").then_some("assistant_error"),
                };
                self.terminal(&child_id, terminal, "user.tool_result", result);
            }
            return;
        }
        if kind != Some("assistant") {
            return;
        }
        let Some(message) = message else { return };
        let parent = value
            .get("parent_tool_use_id")
            .and_then(Js::as_str)
            .filter(|s| !js_trim(s).is_empty())
            .map(str::to_owned);
        let known_child = parent.as_ref().is_none_or(|p| self.tasks.has(p));
        if known_child {
            for task in task_uses(message) {
                self.register_task(task, parent.as_deref());
            }
        }
        let Some(parent) = parent.filter(|p| self.tasks.has(p)) else {
            return;
        };
        for (id, name) in child_tool_uses(message) {
            self.register_child_tool(&parent, &id, &name);
        }
        self.started(&parent, self.now);
        if self.tasks.get(&parent).is_none_or(|t| t.poisoned) {
            return;
        }
        if value
            .get("error")
            .and_then(Js::as_str)
            .is_some_and(|e| !js_trim(e).is_empty())
        {
            let terminal = Terminal {
                state: "failed",
                reason: Some("assistant_error"),
            };
            self.terminal(&parent, terminal, "assistant.parent_tool_use_id", None);
            return;
        }
        if message.get("stop_reason").and_then(Js::as_str) == Some("end_turn") {
            let terminal = Terminal {
                state: "completed",
                reason: None,
            };
            self.terminal(&parent, terminal, "assistant.parent_tool_use_id", None);
        }
    }

    fn poison_all(&mut self) {
        for child_id in self.tasks.keys.clone() {
            self.poison(&child_id, "runtime_session_changed");
        }
    }

    /// `finishOpenChildren(reason)` at `now`: the facts of the children and child tools still open.
    pub(crate) fn finish(&mut self, reason: Termination, now: f64) -> Vec<Js> {
        self.now = now;
        self.termination = Some(reason);
        let open = if reason == Termination::Complete {
            Termination::StreamIncomplete
        } else {
            reason
        };
        let state = if open == Termination::Canceled {
            "canceled"
        } else {
            "failed"
        };
        let terminal = Terminal {
            state,
            reason: Some(open.name()),
        };
        for key in self.tools.keys.clone() {
            let Some(tool) = self.tools.get(&key) else {
                continue;
            };
            if tool.terminal.is_some() || tool.poisoned {
                continue;
            }
            debug_assert_eq!(
                key,
                format!("{}\u{0}{}", tool.child_id, tool.raw_tool_call_id)
            );
            self.terminal_child_tool(&key, terminal.clone(), "host_process_close");
        }
        for child_id in self.lifecycles.keys.clone() {
            let ended = self
                .lifecycles
                .get(&child_id)
                .is_some_and(|l| l.terminal.is_some());
            if ended || self.tasks.get(&child_id).is_some_and(|t| t.poisoned) {
                continue;
            }
            self.terminal(&child_id, terminal.clone(), "host_process_close", None);
        }
        std::mem::take(&mut self.out)
    }

    /// `coverage()`: the `child_evidence_coverage_v1` coverage.
    pub(crate) fn coverage(&self) -> Js {
        let mut ids: Vec<&String> = self.tasks.keys.iter().collect();
        for id in &self.lifecycles.keys {
            if !self.tasks.has(id) {
                ids.push(id);
            }
        }
        let mut counts: Vec<(String, usize)> = Vec::new();
        let mut add = |code: String| match counts.iter_mut().find(|(c, _)| *c == code) {
            Some(found) => found.1 += 1,
            None => counts.push((code, 1)),
        };
        match self.termination {
            None => add("child_collection_not_finalized".into()),
            Some(Termination::Complete) => {}
            Some(other) => add(format!("child_collection_{}", other.name())),
        }
        if self.runtime_session_conflicted {
            add("runtime_session_conflicted".into());
        }
        for id in &ids {
            if self.tasks.get(id).is_some_and(|t| t.poisoned) {
                add("child_lifecycle_conflicted".into());
            }
            match self.lifecycles.get(id) {
                None => add("child_start_unobserved".into()),
                Some(l) => match &l.terminal {
                    None => add("child_terminal_unobserved".into()),
                    Some(t) if t.reason == Some("stream_incomplete") => {
                        add("child_stream_incomplete".into());
                    }
                    Some(_) => {}
                },
            }
        }
        // `localeCompare` over these lower-case codes orders as their bytes do.
        counts.sort_by(|a, b| a.0.cmp(&b.0));
        let known = ids.len();
        let complete = counts.is_empty();
        let availability = if complete {
            "complete"
        } else if known > 0 {
            "partial"
        } else {
            "unavailable"
        };
        let limitations: Vec<Js> = if complete {
            Vec::new()
        } else {
            counts.iter().map(|(c, _)| Js::from(c.as_str())).collect()
        };
        Js::obj()
            .with("availability", availability)
            .with("source", "claude_stream_json")
            .with("knownChildCount", num(known))
            .with("explicitZero", complete && known == 0)
            .with("limitations", Js::Arr(limitations))
            .with(
                "diagnosticCounts",
                Js::Arr(
                    counts
                        .iter()
                        .map(|(c, n)| Js::obj().with("code", c.as_str()).with("count", num(*n)))
                        .collect(),
                ),
            )
    }
}

#[cfg(test)]
mod tests {
    use serde::Deserialize;

    use super::super::{ClaudeStream, Options};
    use super::Termination;
    use crate::runs::js::Js;

    /// `tools/parity/child-evidence-golden.mjs` writes it from the engine's own answers.
    const GOLDEN: &str = include_str!("../golden/child_evidence.json");
    /// The fake clock: line `i` is fed at `BASE + i`, the flush and the close at `BASE + lines`.
    const BASE: f64 = 1_700_000_000_000.0;

    #[derive(Deserialize)]
    struct Golden {
        cases: Vec<Case>,
    }

    #[derive(Deserialize)]
    struct Case {
        name: String,
        lines: Vec<String>,
        reason: String,
        events: Vec<String>,
    }

    #[test]
    fn child_evidence_matches_the_daemon() {
        let golden: Golden = serde_json::from_str(GOLDEN).expect("golden");
        assert!(golden.cases.len() >= 40, "the golden lost cases");
        let mut differ = Vec::new();
        for case in &golden.cases {
            let mut parser = ClaudeStream::new(Options {
                suppress_html_artifacts_after_file_write: true,
                observe_children: true,
            });
            let mut events = Vec::new();
            for (i, line) in case.lines.iter().enumerate() {
                #[allow(clippy::cast_precision_loss)]
                let now = BASE + i as f64;
                events.extend(parser.feed(format!("{line}\n").as_bytes(), now));
            }
            #[allow(clippy::cast_precision_loss)]
            let end = BASE + case.lines.len() as f64;
            events.extend(parser.flush(end));
            let reason = match case.reason.as_str() {
                "complete" => Termination::Complete,
                "canceled" => Termination::Canceled,
                "timeout" => Termination::Timeout,
                _ => Termination::StreamIncomplete,
            };
            let (facts, coverage) = parser.finish_children(reason, end);
            events.extend(facts);
            events.push(
                Js::obj()
                    .with("type", "diagnostic")
                    .with("name", "child_evidence_coverage_v1")
                    .with("coverage", coverage.expect("a collector")),
            );
            let got: Vec<String> = events.iter().map(Js::stringify).collect();
            if got != case.events {
                let at = got
                    .iter()
                    .zip(&case.events)
                    .position(|(a, b)| a != b)
                    .unwrap_or(got.len().min(case.events.len()));
                differ.push(format!(
                    "{}: event {at} of {}/{}\n  rust:   {}\n  daemon: {}",
                    case.name,
                    got.len(),
                    case.events.len(),
                    got.get(at).map_or("(none)", String::as_str),
                    case.events.get(at).map_or("(none)", String::as_str)
                ));
            }
        }
        assert!(
            differ.is_empty(),
            "{} of {} cases differ:\n{}",
            differ.len(),
            golden.cases.len(),
            differ.join("\n")
        );
    }
}
