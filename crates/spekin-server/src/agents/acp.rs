//! The ACP model probe: `initialize`, then `session/new`, and the models its answer names.
//! Nothing else is sent, and the process is stopped once the answer is in.
//!
//! Ported from the OpenDesign daemon (Apache-2.0; see NOTICE): agent-protocol/acp/{models,rpc}.ts
//! and agent-protocol/core/json-line-stream.ts.

use std::collections::BTreeSet;
use std::path::PathBuf;

use serde_json::{Value, json};

use super::defs::table;
use super::lists::{trim, trimmed};
use super::probe::{Dialogue, Turn};

/// A response printed over several lines is put together up to these bounds.
const PENDING_LINES: usize = 256;
const PENDING_BYTES: usize = 128_000;

/// Reads JSON values from a stream of lines, some of them printed over several.
#[derive(Default)]
struct JsonLines {
    partial: Vec<u8>,
    pending: Vec<String>,
    found: Vec<Value>,
}

/// Not JSON yet, but more text could make it so.
fn incomplete(text: &str) -> bool {
    serde_json::from_str::<Value>(text).is_err_and(|e| e.is_eof())
}

impl JsonLines {
    fn emit(&mut self, text: &str) -> bool {
        match serde_json::from_str(text) {
            Ok(value) => {
                self.found.push(value);
                true
            }
            Err(_) => false,
        }
    }

    /// A lost bet: each line it held is settled on its own.
    fn replay(&mut self) {
        for line in std::mem::take(&mut self.pending) {
            self.emit(&line);
        }
    }

    fn line(&mut self, line: &str) {
        let line = trim(line);
        if line.is_empty() {
            return;
        }
        if !self.pending.is_empty() {
            let candidate = format!("{}\n{line}", self.pending.join("\n"));
            if self.emit(&candidate) {
                self.pending.clear();
                return;
            }
            if incomplete(&candidate)
                && candidate.len() <= PENDING_BYTES
                && self.pending.len() < PENDING_LINES
            {
                self.pending.push(line.to_owned());
                return;
            }
            self.replay();
        }
        if !self.emit(line) && line.starts_with(['{', '[']) && incomplete(line) {
            self.pending = vec![line.to_owned()];
        }
    }

    fn feed(&mut self, chunk: &[u8]) -> Vec<Value> {
        self.partial.extend_from_slice(chunk);
        while let Some(end) = self.partial.iter().position(|b| *b == b'\n') {
            let line: Vec<u8> = self.partial.drain(..=end).collect();
            self.line(&String::from_utf8_lossy(&line));
        }
        std::mem::take(&mut self.found)
    }

    /// What is left when the stream ends.
    fn flush(&mut self) -> Vec<Value> {
        let rest = std::mem::take(&mut self.partial);
        self.line(&String::from_utf8_lossy(&rest));
        if !self.pending.is_empty() {
            let candidate = self.pending.join("\n");
            if self.emit(&candidate) {
                self.pending.clear();
            } else {
                self.replay();
            }
        }
        std::mem::take(&mut self.found)
    }
}

/// An object or a list: what JavaScript reads properties of.
fn holder(value: &Value) -> Option<&Value> {
    (value.is_object() || value.is_array()).then_some(value)
}

fn request(id: u8, method: &str, params: Value) -> Vec<u8> {
    let frame = json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params});
    format!("{frame}\n").into_bytes()
}

/// The handshake as a [`Dialogue`]: ends with the models, or with none.
pub(crate) struct Handshake {
    /// The folder the session is asked for.
    cwd: PathBuf,
    lines: JsonLines,
    /// The request whose answer comes next.
    expected: u8,
    over: bool,
    models: Option<Vec<Value>>,
}

impl Handshake {
    pub(crate) fn new(cwd: PathBuf) -> Self {
        Self {
            cwd: cwd.components().collect(),
            lines: JsonLines::default(),
            expected: 1,
            over: false,
            models: None,
        }
    }

    /// `None` when the agent never answered the session request, or refused.
    pub(crate) fn models(self) -> Option<Vec<Value>> {
        self.models
    }

    /// What to write in answer to one frame.
    fn read(&mut self, frame: &Value) -> Vec<u8> {
        if self.over {
            return Vec::new();
        }
        let expected = frame["id"].as_f64() == Some(f64::from(self.expected));
        if let Some(error) = holder(&frame["error"]) {
            let says_something = frame["id"].is_number() || error["message"] != "";
            // An internal error about some other request is noise.
            let noise = error["code"] == -32603 && !expected;
            if says_something {
                self.over = !noise;
                return Vec::new();
            }
        }
        let Some(result) = holder(&frame["result"]).filter(|_| expected) else {
            return Vec::new();
        };
        if self.expected == 1 {
            self.expected = 2;
            let params = json!({"cwd": self.cwd, "mcpServers": []});
            return request(2, "session/new", params);
        }
        self.models = Some(session_models(result));
        self.over = true;
        Vec::new()
    }

    fn take(&mut self, frames: Vec<Value>) -> Turn {
        let say: Vec<u8> = frames.iter().flat_map(|f| self.read(f)).collect();
        if self.over {
            Turn::Over
        } else {
            Turn::Say(say)
        }
    }
}

impl Dialogue for Handshake {
    fn open(&mut self) -> Vec<u8> {
        let params = json!({
            "protocolVersion": 1,
            "clientCapabilities": {"terminal": false},
            "clientInfo": {"name": "open-design-detect", "version": "runtime-adapter"},
        });
        request(1, "initialize", params)
    }

    fn hear(&mut self, chunk: &[u8]) -> Turn {
        let frames = self.lines.feed(chunk);
        self.take(frames)
    }

    fn end(&mut self) {
        let frames = self.lines.flush();
        self.take(frames);
    }
}

// ---- The models a `session/new` result names ----

/// Lower case without spaces, underscores or dashes.
fn token(value: &Value) -> String {
    trimmed(value)
        .to_lowercase()
        .chars()
        .filter(|c| !c.is_whitespace() && !matches!(c, '_' | '-'))
        .collect()
}

/// The default model, then each named one once; the current one marked.
fn named(entries: impl Iterator<Item = (String, String)>, current: Option<&str>) -> Vec<Value> {
    let default = table().default_model.clone();
    let mut seen = BTreeSet::from([trimmed(&default["id"]).to_owned()]);
    let mut out = vec![default];
    for (id, name) in entries {
        if id.is_empty() || !seen.insert(id.clone()) {
            continue;
        }
        let base = if name.is_empty() || name == id {
            id.clone()
        } else {
            format!("{name} ({id})")
        };
        let label = if current == Some(id.as_str()) {
            format!("{base} • current")
        } else {
            base
        };
        out.push(json!({"id": id, "label": label}));
    }
    out
}

/// The list of the `select` option that picks the model, when the session has one.
fn config_option_models(options: &Value) -> Option<Vec<Value>> {
    let option = options.as_array()?.iter().find(|option| {
        let id = trimmed(&option["id"]);
        let kind = trimmed(&option["type"]);
        if id.is_empty() || !(kind.is_empty() || kind == "select") {
            return false;
        }
        let category = token(&option["category"]);
        let id = token(&option["id"]);
        category == "model"
            || id == "model"
            || (category.is_empty()
                && (["model", "models", "modelid", "modelids"].contains(&id.as_str())
                    || token(&option["name"]) == "model"))
    })?;
    let current = Some(trimmed(&option["currentValue"])).filter(|v| !v.is_empty());
    let values = option["options"].as_array().into_iter().flatten();
    let entries = values.map(|value| {
        let id = Some(trimmed(&value["value"]))
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| trimmed(&value["id"]));
        (id.to_owned(), trimmed(&value["name"]).to_owned())
    });
    Some(named(entries, current))
}

/// The config option's list when it offers a choice, else `models.availableModels`.
fn session_models(result: &Value) -> Vec<Value> {
    let configured = config_option_models(&result["configOptions"]);
    if let Some(configured) = configured.as_ref().filter(|m| m.len() > 1) {
        return configured.clone();
    }
    let models = &result["models"];
    let available = models["availableModels"].as_array().into_iter().flatten();
    let entries = available.map(|model| {
        let id = trimmed(&model["modelId"]).to_owned();
        (id, trimmed(&model["name"]).to_owned())
    });
    let listed = named(entries, models["currentModelId"].as_str());
    match configured {
        Some(configured) if listed.len() <= 1 => configured,
        _ => listed,
    }
}
