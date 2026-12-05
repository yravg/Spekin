//! OD-B19 (run card 3c): the user's personal memory, as the daemon folds it into the system prompt
//! (memory.ts `readMemoryConfig`, `composeMemoryBody`; design-systems/frontmatter.ts
//! `parseFrontmatter` for the entry files). Reads `<data>/memory` only; the chat auto-extraction that
//! writes there (`extractFromMessage`, on only when `chatExtractionEnabled` is `true`) is not ported.
//!
//! Ported from the OpenDesign daemon (Apache-2.0, copyright the OpenDesign authors; see NOTICE).

use std::collections::HashMap;
use std::path::Path;
use std::sync::OnceLock;
use std::time::UNIX_EPOCH;

use regex::Regex;

use super::{JS_SPACE, is_js_space, js_trim};

/// `readMemoryConfig` (every flag as the daemon defaults it).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Config {
    pub enabled: bool,
    /// The chat auto-extraction (`extractFromMessage` before the prompt, the LLM pass after the run):
    /// it writes memory, which this server does not do.
    pub chat_extraction: bool,
    pub profile: bool,
    pub rewrite: bool,
    pub verify: bool,
}

/// `<data>/memory/.config.json`, read as the daemon reads it.
pub(crate) fn config(data: &Path) -> Config {
    let parsed = std::fs::read(data.join("memory").join(".config.json"))
        .ok()
        .and_then(|b| serde_json::from_str::<serde_json::Value>(&String::from_utf8_lossy(&b)).ok());
    let Some(parsed) = parsed else {
        return Config {
            enabled: true,
            chat_extraction: false,
            profile: true,
            rewrite: true,
            verify: true,
        };
    };
    let on = |key: &str| parsed.get(key) != Some(&serde_json::Value::Bool(false));
    Config {
        enabled: on("enabled"),
        chat_extraction: parsed.get("chatExtractionEnabled")
            == Some(&serde_json::Value::Bool(true)),
        profile: on("profileEnabled"),
        rewrite: on("rewriteEnabled"),
        verify: on("verifyEnabled"),
    }
}

/// What the system prompt gets of the memory: `composeMemoryBody` and the two hooks it reads.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Memory {
    pub body: String,
    pub rewrite: bool,
    pub verify: bool,
}

impl Default for Memory {
    fn default() -> Self {
        Memory {
            body: String::new(),
            rewrite: true,
            verify: true,
        }
    }
}

/// The memory a turn's prompt carries. `Err` names an entry file this port does not read the way the
/// daemon would (front matter beyond flat `key: value` lines); such a turn is the daemon's.
pub(crate) fn read(data: &Path) -> Result<Memory, String> {
    let cfg = config(data);
    Ok(Memory {
        body: body(data, &cfg)?,
        rewrite: cfg.rewrite,
        verify: cfg.verify,
    })
}

/// `MEMORY_TYPES`, the prompt's section order.
const TYPES: [&str; 6] = [
    "profile",
    "user",
    "feedback",
    "project",
    "reference",
    "rule",
];

struct Entry {
    id: String,
    name: String,
    description: String,
    kind: &'static str,
    updated: f64,
    body: String,
}

fn id_ok(id: &str) -> bool {
    !id.is_empty()
        && id
            .bytes()
            .all(|b| matches!(b, b'a'..=b'z' | b'0'..=b'9' | b'_'))
}

/// A front-matter value: only strings matter here.
enum Value {
    Str(String),
    Other,
}

/// `coerce`.
fn coerce(raw: &str) -> Value {
    let v = js_trim(raw);
    let quoted = v.chars().count() >= 2
        && ((v.starts_with('"') && v.ends_with('"')) || (v.starts_with('\'') && v.ends_with('\'')));
    if quoted {
        return Value::Str(v[1..v.len() - 1].to_owned());
    }
    if matches!(v, "true" | "false" | "null" | "~") {
        return Value::Other;
    }
    static NUMBER: OnceLock<Regex> = OnceLock::new();
    let number =
        NUMBER.get_or_init(|| Regex::new(r"^-?(?:[0-9]+|[0-9]*\.[0-9]+)$").expect("number"));
    if number.is_match(v) {
        return Value::Other;
    }
    Value::Str(v.to_owned())
}

/// `parseFrontmatter` for flat `key: value` front matter (what the daemon writes); anything nested,
/// indented or a list is refused rather than guessed.
fn front_matter(src: &str) -> Result<(HashMap<String, Value>, String), String> {
    let text = src.strip_prefix('\u{feff}').unwrap_or(src);
    let mut data = HashMap::new();
    let open = if let Some(rest) = text.strip_prefix("---\n") {
        rest
    } else if let Some(rest) = text.strip_prefix("---\r\n") {
        rest
    } else {
        return Ok((data, text.to_owned()));
    };
    let Some(at) = open.find("\n---") else {
        return Ok((data, text.to_owned()));
    };
    let yaml = if at > 0 && open.as_bytes()[at - 1] == b'\r' {
        &open[..at - 1]
    } else {
        &open[..at]
    };
    let mut body = &open[at + 4..];
    body = body.strip_prefix('\r').unwrap_or(body);
    body = body.strip_prefix('\n').unwrap_or(body);
    let unsure = || Err("a memory entry with front matter this port does not read".to_owned());
    for line in yaml.split('\n') {
        let line = line.strip_suffix('\r').unwrap_or(line);
        if line.contains(['\r', '\u{2028}', '\u{2029}']) {
            return unsure();
        }
        let content = line.trim_start_matches(is_js_space);
        if content.is_empty() {
            continue;
        }
        // Indented lines belong to a nested value or a block scalar; a `- ` line to a list.
        if content.len() != line.len() || line.starts_with("- ") {
            return unsure();
        }
        if content.starts_with('#') {
            continue;
        }
        let Some(colon) = line.find(':') else {
            continue;
        };
        if colon == 0 {
            continue;
        }
        let key = js_trim(&line[..colon]);
        if key == "__proto__" {
            return unsure();
        }
        let val = line[colon + 1..].trim_start_matches(is_js_space);
        let value = match val {
            "" => Value::Other,
            "|" | "|-" | ">" | ">-" => Value::Str(String::new()),
            v if v.starts_with('[') && v.ends_with(']') => Value::Other,
            v => coerce(v),
        };
        data.insert(key.to_owned(), value);
    }
    Ok((data, body.to_owned()))
}

/// `fs.stat(...).mtimeMs`.
fn mtime_ms(meta: &std::fs::Metadata) -> f64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0.0, |d| {
            d.as_secs() as f64 * 1000.0 + f64::from(d.subsec_nanos()) / 1e6
        })
}

/// `listMemoryEntries` (newest first; equal times keep the directory's name order) with each body.
fn entries(dir: &Path) -> Result<Vec<Entry>, String> {
    let Ok(read) = std::fs::read_dir(dir) else {
        return Ok(Vec::new());
    };
    let mut names: Vec<String> = read
        .filter_map(|e| e.ok()?.file_name().into_string().ok())
        .collect();
    names.sort();
    let mut out = Vec::new();
    for name in names {
        let Some(id) = name.strip_suffix(".md") else {
            continue;
        };
        if name == "MEMORY.md" || !id_ok(id) {
            continue;
        }
        let path = dir.join(&name);
        let (Ok(bytes), Ok(meta)) = (std::fs::read(&path), std::fs::metadata(&path)) else {
            continue;
        };
        let (data, body) = front_matter(&String::from_utf8_lossy(&bytes))?;
        let text = |key: &str| match data.get(key) {
            Some(Value::Str(s)) => Some(s.clone()),
            _ => None,
        };
        let kind = text("type")
            .and_then(|t| TYPES.iter().find(|k| **k == t).copied())
            .unwrap_or("user");
        out.push(Entry {
            id: id.to_owned(),
            name: text("name")
                .filter(|n| !n.is_empty())
                .unwrap_or_else(|| id.to_owned()),
            description: text("description").unwrap_or_default(),
            kind,
            updated: mtime_ms(&meta),
            // `readMemoryEntry` rejects an id over 96 characters: no body.
            body: if id.len() > 96 {
                String::new()
            } else {
                body.trim_start_matches(is_js_space).to_owned()
            },
        });
    }
    out.sort_by(|a, b| {
        b.updated
            .partial_cmp(&a.updated)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    Ok(out)
}

/// `parseIndexLinkIds`: the entries `MEMORY.md` links (the ones the user keeps on).
fn linked(index: &str) -> Vec<String> {
    static LINK: OnceLock<Regex> = OnceLock::new();
    let link = LINK.get_or_init(|| {
        let s = format!("[{JS_SPACE}]");
        Regex::new(&format!(
            r"^{s}*-{s}+\[([^\]]+)\]\(([^)]+)\)({s}+—{s}+([^\n\r\x{{2028}}\x{{2029}}]*))?$"
        ))
        .expect("the index link pattern")
    });
    index
        .split('\n')
        .map(|l| l.strip_suffix('\r').unwrap_or(l))
        .filter_map(|line| {
            let target = link.captures(line)?.get(2)?.as_str();
            let id = target.strip_suffix(".md")?;
            (target != "MEMORY.md" && id_ok(id)).then(|| id.to_owned())
        })
        .collect()
}

fn lines(text: &str) -> impl Iterator<Item = &str> {
    text.split('\n').map(|l| l.strip_suffix('\r').unwrap_or(l))
}

/// `composeMemoryBody`.
fn body(data: &Path, cfg: &Config) -> Result<String, String> {
    if !cfg.enabled {
        return Ok(String::new());
    }
    let dir = data.join("memory");
    let all = entries(&dir)?;
    if all.is_empty() {
        return Ok(String::new());
    }
    let index = std::fs::read(dir.join("MEMORY.md"))
        .map(|b| String::from_utf8_lossy(&b).into_owned())
        .unwrap_or_default();
    let ids = linked(&index);
    let active: Vec<&Entry> = all.iter().filter(|e| ids.contains(&e.id)).collect();
    if active.is_empty() {
        return Ok(String::new());
    }
    let mut parts: Vec<String> = Vec::new();
    for kind in TYPES {
        if kind == "profile" && !cfg.profile {
            continue;
        }
        let group: Vec<&&Entry> = active.iter().filter(|e| e.kind == kind).collect();
        if group.is_empty() {
            continue;
        }
        parts.push(match kind {
            "profile" => "### Profile".to_owned(),
            "rule" => "### Verified rules".to_owned(),
            other => format!("### {}{}", other[..1].to_ascii_uppercase(), &other[1..]),
        });
        for e in group {
            if e.body.is_empty() {
                continue;
            }
            let body = js_trim(&e.body);
            if kind == "profile" {
                for line in lines(body) {
                    if !js_trim(line).is_empty() {
                        parts.push(line.trim_end_matches(is_js_space).to_owned());
                    }
                }
                continue;
            }
            let description = if e.description.is_empty() {
                "(no description)"
            } else {
                &e.description
            };
            parts.push(format!("- **{}** — {description}", e.name));
            parts.push(
                lines(body)
                    .map(|l| format!("  {l}"))
                    .collect::<Vec<_>>()
                    .join("\n"),
            );
        }
        parts.push(String::new());
    }
    Ok(js_trim(&parts.join("\n")).to_owned())
}
