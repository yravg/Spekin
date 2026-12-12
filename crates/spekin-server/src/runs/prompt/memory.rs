//! OD-B19 (run card 3c) & OD-B22 (chat memory extraction): the user's personal memory, as the
//! daemon reads and writes `<data>/memory` (memory.ts `readMemoryConfig`, `composeMemoryBody`,
//! `deriveMemoryId`, `upsertMemoryEntry`; design-systems/frontmatter.ts `parseFrontmatter`).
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
    /// OD-B22: chat auto-extraction (`extractFromMessage` before the prompt, LLM + annotation
    /// extraction after child close).
    pub chat_extraction: bool,
    /// True when `.config.json` specifies a valid custom `extraction.provider` override
    /// (`anthropic`, `openai`, `azure`, `google`, `ollama`). Those custom HTTP providers stay the
    /// daemon's; default ("Same as chat" Claude CLI) is Rust's.
    pub has_extraction_override: bool,
    pub profile: bool,
    pub rewrite: bool,
    pub verify: bool,
}

const VALID_EXTRACTION_PROVIDERS: [&str; 5] = ["anthropic", "openai", "azure", "google", "ollama"];

/// `<data>/memory/.config.json`, read as the daemon reads it.
pub(crate) fn config(data: &Path) -> Config {
    let parsed = std::fs::read(data.join("memory").join(".config.json"))
        .ok()
        .and_then(|b| serde_json::from_str::<serde_json::Value>(&String::from_utf8_lossy(&b)).ok());
    let Some(parsed) = parsed else {
        return Config {
            enabled: true,
            chat_extraction: false,
            has_extraction_override: false,
            profile: true,
            rewrite: true,
            verify: true,
        };
    };
    let on = |key: &str| parsed.get(key) != Some(&serde_json::Value::Bool(false));
    let has_extraction_override = parsed
        .get("extraction")
        .and_then(serde_json::Value::as_object)
        .and_then(|o| o.get("provider"))
        .and_then(serde_json::Value::as_str)
        .is_some_and(|p| VALID_EXTRACTION_PROVIDERS.contains(&p));
    Config {
        enabled: on("enabled"),
        chat_extraction: parsed.get("chatExtractionEnabled")
            == Some(&serde_json::Value::Bool(true)),
        has_extraction_override,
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
pub(crate) const TYPES: [&str; 6] = [
    "profile",
    "user",
    "feedback",
    "project",
    "reference",
    "rule",
];

const VALID_SOURCES: [&str; 6] = [
    "manual",
    "heuristic",
    "llm",
    "connector",
    "brand",
    "annotation",
];

const DEFAULT_INDEX: &str = "# Memory\n\nThis is your auto-memory index. Each line points to a per-fact `.md`\nfile in the same folder. Lines you delete here stop being injected into\nnew chats; the underlying fact file stays on disk so you can paste it\nback if you change your mind.\n\n";

#[derive(Debug, Clone)]
pub(crate) struct Entry {
    pub id: String,
    pub name: String,
    pub description: String,
    pub kind: &'static str,
    updated: f64,
    pub body: String,
}

pub(crate) fn is_valid_type(t: &str) -> Option<&'static str> {
    TYPES.iter().find(|k| **k == t).copied()
}

fn id_ok(id: &str) -> bool {
    !id.is_empty()
        && id
            .bytes()
            .all(|b| matches!(b, b'a'..=b'z' | b'0'..=b'9' | b'_'))
}

fn to_radix_36(mut n: u32) -> String {
    if n == 0 {
        return "0".to_owned();
    }
    const DIGITS: &[u8; 36] = b"0123456789abcdefghijklmnopqrstuvwxyz";
    let mut out = Vec::new();
    while n > 0 {
        out.push(DIGITS[(n % 36) as usize]);
        n /= 36;
    }
    out.reverse();
    String::from_utf8(out).expect("ascii")
}

/// `deriveMemoryId(type, name)` (memory.ts 129-148): ASCII slug (up to 48 chars), or FNV-1a
/// 32-bit over UTF-16 code units in base-36 for purely non-ASCII names.
pub(crate) fn derive_memory_id(kind: &str, name: &str) -> String {
    let safe_type = is_valid_type(kind).unwrap_or("user");
    let lower = name.to_lowercase();
    let mut cleaned = String::new();
    let mut in_sep = false;
    for ch in lower.chars() {
        if ch.is_ascii_lowercase() || ch.is_ascii_digit() {
            if in_sep && !cleaned.is_empty() {
                cleaned.push('_');
            }
            cleaned.push(ch);
            in_sep = false;
        } else {
            in_sep = true;
        }
    }
    if !cleaned.is_empty() {
        cleaned.truncate(48);
        return format!("{safe_type}_{cleaned}");
    }
    let mut h: u32 = 0x811c_9dc5;
    for unit in name.encode_utf16() {
        h ^= u32::from(unit);
        h = h.wrapping_mul(0x0100_0193);
    }
    format!("{safe_type}_n{}", to_radix_36(h))
}

fn replace_newlines_with_space(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\r' {
            if chars.peek() == Some(&'\n') {
                chars.next();
            }
            out.push(' ');
        } else if c == '\n' {
            out.push(' ');
        } else {
            out.push(c);
        }
    }
    out
}

/// `renderEntryFile` (memory.ts 477-484).
pub(crate) fn render_entry_file(
    name: &str,
    description: &str,
    kind: &str,
    body: &str,
    source: &str,
) -> String {
    let raw_name = if name.is_empty() { "Untitled" } else { name };
    let safe_name = js_trim(&replace_newlines_with_space(raw_name)).to_owned();
    let safe_desc = js_trim(&replace_newlines_with_space(description)).to_owned();
    let safe_type = is_valid_type(kind).unwrap_or("user");
    let safe_source = if VALID_SOURCES.contains(&source) {
        source
    } else {
        "manual"
    };
    let trimmed_body = body.trim_start_matches(is_js_space);
    format!(
        "---\nname: {safe_name}\ndescription: {safe_desc}\ntype: {safe_type}\nsource: {safe_source}\n---\n\n{trimmed_body}\n"
    )
}

/// `readMemoryEntry(dataDir, id)`.
pub(crate) fn read_entry(data: &Path, id: &str) -> Option<Entry> {
    if !id_ok(id) || id.len() > 96 {
        return None;
    }
    let path = data.join("memory").join(format!("{id}.md"));
    let (Ok(bytes), Ok(meta)) = (std::fs::read(&path), std::fs::metadata(&path)) else {
        return None;
    };
    let (data_map, body) = front_matter(&String::from_utf8_lossy(&bytes)).ok()?;
    let text = |key: &str| match data_map.get(key) {
        Some(Value::Str(s)) => Some(s.clone()),
        _ => None,
    };
    let kind = text("type")
        .and_then(|t| is_valid_type(&t))
        .unwrap_or("user");
    Some(Entry {
        id: id.to_owned(),
        name: text("name")
            .filter(|n| !n.is_empty())
            .unwrap_or_else(|| id.to_owned()),
        description: text("description").unwrap_or_default(),
        kind,
        updated: mtime_ms(&meta),
        body: body.trim_start_matches(is_js_space).to_owned(),
    })
}

/// `listMemoryEntries(dataDir)`.
pub(crate) fn list_entries(data: &Path) -> Result<Vec<Entry>, String> {
    entries(&data.join("memory"))
}

/// `composeMemoryBody(dataDir)`.
pub(crate) fn compose_body(data: &Path) -> Result<String, String> {
    let cfg = config(data);
    body(data, &cfg)
}

fn index_link_re() -> &'static Regex {
    static LINK: OnceLock<Regex> = OnceLock::new();
    LINK.get_or_init(|| {
        let s = format!("[{JS_SPACE}]");
        Regex::new(&format!(
            r"^{s}*-{s}+\[([^\]]+)\]\(([^)]+)\)({s}+—{s}+([^\n\r\x{{2028}}\x{{2029}}]*))?$"
        ))
        .expect("the index link pattern")
    })
}

fn ensure_index_has_entry(
    data: &Path,
    id: &str,
    name: &str,
    description: &str,
) -> Result<(), String> {
    let dir = data.join("memory");
    let index_path = dir.join("MEMORY.md");
    let current = std::fs::read(&index_path)
        .map(|b| String::from_utf8_lossy(&b).into_owned())
        .unwrap_or_else(|_| DEFAULT_INDEX.to_owned());
    let mut lines_vec: Vec<String> = current
        .split('\n')
        .map(|l| l.strip_suffix('\r').unwrap_or(l).to_owned())
        .collect();
    let link = format!("{id}.md");
    let desc = js_trim(&replace_newlines_with_space(description)).to_owned();
    let new_line = if desc.is_empty() {
        format!("- [{name}]({link})")
    } else {
        format!("- [{name}]({link}) — {desc}")
    };
    let re = index_link_re();
    let mut replaced = false;
    for line in &mut lines_vec {
        if let Some(cap) = re.captures(line)
            && cap.get(2).map(|m| m.as_str()) == Some(link.as_str())
        {
            line.clone_from(&new_line);
            replaced = true;
            break;
        }
    }
    if !replaced {
        if lines_vec.last().is_some_and(|l| !l.is_empty()) {
            lines_vec.push(String::new());
        }
        lines_vec.push(new_line);
    }
    std::fs::create_dir_all(&dir).map_err(|e| format!("memory dir: {e}"))?;
    std::fs::write(&index_path, lines_vec.join("\n")).map_err(|e| format!("write MEMORY.md: {e}"))
}

/// `upsertMemoryEntry(dataDir, input, { source })` (memory.ts 508-535).
pub(crate) fn upsert_entry(
    data: &Path,
    explicit_id: Option<&str>,
    kind: &str,
    name: &str,
    description: &str,
    body_text: &str,
    source: &str,
) -> Result<Entry, String> {
    let Some(safe_type) = is_valid_type(kind) else {
        return Err("memory entry requires `name` and a valid `type`".into());
    };
    if name.is_empty() {
        return Err("memory entry requires `name` and a valid `type`".into());
    }
    let id = match explicit_id {
        Some(id) if id_ok(id) => id.to_owned(),
        _ => derive_memory_id(safe_type, name),
    };
    if !id_ok(&id) || id.len() > 96 {
        return Err("invalid memory id".into());
    }
    let dir = data.join("memory");
    std::fs::create_dir_all(&dir).map_err(|e| format!("memory dir: {e}"))?;
    let content = render_entry_file(name, description, safe_type, body_text, source);
    std::fs::write(dir.join(format!("{id}.md")), content)
        .map_err(|e| format!("write memory entry: {e}"))?;
    ensure_index_has_entry(data, &id, name, description)?;
    read_entry(data, &id).ok_or_else(|| "failed to read memory entry after write".into())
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
    let link = index_link_re();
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
