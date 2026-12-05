//! OD-B19 (run card 3c): the external MCP servers a run starts with, as server.ts startChatRun reads
//! them (mcp-config.ts `readMcpConfig`/`sanitizeMcpConfig`, run-tool-bundle.ts
//! `resolveExternalMcpServersForRun`, mcp-tokens.ts `readAllTokens`/`isTokenExpired`), and the per-turn
//! directive naming the ones already authenticated (prompts/system.ts
//! `renderConnectedExternalMcpDirective`).
//!
//! Ported from the OpenDesign daemon (Apache-2.0, copyright the OpenDesign authors; see NOTICE).

use std::collections::HashSet;
use std::path::Path;

use serde_json::Value;

use super::{js_trim, text};

/// An enabled server: its id and label (`McpServerConfig`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Server {
    pub id: String,
    pub label: Option<String>,
}

/// The run's external MCP servers.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct Servers {
    /// Every enabled server, in the config's order. The daemon also writes these into the project's
    /// `.mcp.json` for claude (server.ts 14125-14190), which is not ported here.
    pub enabled: Vec<Server>,
    /// The enabled servers with a stored, unexpired OAuth token: the ones the prompt names.
    pub connected: Vec<Server>,
}

/// `JSON.parse` of a daemon data file; `Err` when this parser may disagree with JavaScript's (a
/// `\u` escape it refuses, such as a lone surrogate), `Ok(None)` for what the daemon reads as corrupt.
fn json(path: &Path) -> Result<Option<Value>, String> {
    let Ok(bytes) = std::fs::read(path) else {
        return Ok(None);
    };
    let text = String::from_utf8_lossy(&bytes);
    match serde_json::from_str::<Value>(&text) {
        Ok(v) => Ok(Some(v)),
        Err(_) if text.contains("\\u") => Err(format!("{} as JSON", path.display())),
        Err(_) => Ok(None),
    }
}

fn id_ok(id: &str) -> bool {
    let b = id.as_bytes();
    !b.is_empty()
        && b.len() <= 64
        && b[0].is_ascii_alphanumeric()
        && b.iter()
            .all(|c| c.is_ascii_alphanumeric() || *c == b'_' || *c == b'-')
}

/// `new URL(url)` succeeds with an `http:`/`https:` protocol. `Err` for a URL whose answer this port
/// does not know without a WHATWG parser.
fn http_url(url: &str) -> Result<bool, String> {
    let lower = url.to_ascii_lowercase();
    let rest = if let Some(r) = lower.strip_prefix("https://") {
        r
    } else if let Some(r) = lower.strip_prefix("http://") {
        r
    } else if lower.starts_with("http:") || lower.starts_with("https:") {
        return Err("an MCP server URL this port does not parse".into());
    } else {
        // No other scheme is `http:`/`https:`, and a URL without one does not parse.
        return Ok(false);
    };
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let (authority, tail) = rest.split_at(end);
    let (host, port) = match authority.rsplit_once(':') {
        Some((h, p)) => (h, Some(p)),
        None => (authority, None),
    };
    let port_ok = port.is_none_or(|p| {
        p.is_empty()
            || (p.len() <= 5
                && p.bytes().all(|b| b.is_ascii_digit())
                && p.parse::<u32>().is_ok_and(|n| n <= 65535))
    });
    let labels: Vec<&str> = host.split('.').collect();
    let label_ok = |l: &&str| {
        !l.is_empty()
            && !l.starts_with("xn--")
            && l.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
    };
    let ipv4 = labels.len() == 4
        && labels.iter().all(|l| {
            !l.is_empty()
                && l.len() <= 3
                && l.bytes().all(|b| b.is_ascii_digit())
                && l.parse::<u32>().is_ok_and(|n| n <= 255)
        });
    let name = labels.iter().all(label_ok)
        && labels
            .last()
            .is_some_and(|l| l.as_bytes()[0].is_ascii_alphabetic() && !l.starts_with("0x"));
    let tail_ok = tail.bytes().all(|b| (0x21..0x7f).contains(&b));
    if port_ok && (ipv4 || name) && tail_ok {
        Ok(true)
    } else {
        Err("an MCP server URL this port does not parse".into())
    }
}

/// `sanitizeMcpServer`, for what the prompt needs: `None` drops the entry.
fn server(raw: &Value) -> Result<Option<(Server, bool)>, String> {
    let Some(obj) = raw.as_object() else {
        return Ok(None);
    };
    let s = |key: &str| obj.get(key).and_then(Value::as_str);
    let id = js_trim(s("id").unwrap_or_default());
    if !id_ok(id) {
        return Ok(None);
    }
    let transport = match obj.get("transport") {
        Some(Value::String(t)) => t.as_str(),
        Some(_) => "stdio",
        None => "stdio",
    };
    if !matches!(transport, "stdio" | "sse" | "http") {
        return Ok(None);
    }
    let enabled = obj.get("enabled") != Some(&Value::Bool(false));
    let label = s("label")
        .map(js_trim)
        .filter(|l| !l.is_empty())
        .map(str::to_owned);
    if transport == "stdio" {
        if js_trim(s("command").unwrap_or_default()).is_empty() {
            return Ok(None);
        }
    } else {
        let url = js_trim(s("url").unwrap_or_default());
        if url.is_empty() || !http_url(url)? {
            return Ok(None);
        }
    }
    Ok(Some((
        Server {
            id: id.to_owned(),
            label,
        },
        enabled,
    )))
}

/// The run's external MCP servers from `<data>/mcp-config.json` and `<data>/mcp-tokens.json` at
/// `now_ms` (no run-scoped tool bundle; in sandbox mode the daemon reads neither file). `Err` when
/// the daemon would refresh an expired token over the network first, or a file is one this port may
/// read differently: that turn is the daemon's.
pub(crate) fn servers(data: &Path, now_ms: f64, sandbox: bool) -> Result<Servers, String> {
    if sandbox {
        return Ok(Servers::default());
    }
    let config = json(&data.join("mcp-config.json"))?;
    let list = config
        .as_ref()
        .and_then(|c| c.as_object())
        .and_then(|c| c.get("servers"))
        .and_then(Value::as_array);
    let mut seen = HashSet::new();
    let mut enabled = Vec::new();
    for raw in list.into_iter().flatten() {
        if let Some((s, on)) = server(raw)?
            && seen.insert(s.id.clone())
            && on
        {
            enabled.push(s);
        }
    }
    if enabled.is_empty() {
        return Ok(Servers::default());
    }
    let tokens = json(&data.join("mcp-tokens.json"))?;
    let stored = tokens
        .as_ref()
        .and_then(|t| t.as_object())
        .and_then(|t| t.get("servers"))
        .and_then(Value::as_object);
    let mut live = HashSet::new();
    for (id, token) in stored.into_iter().flatten() {
        // `sanitizeTokensFile` drops these two names.
        if id == "__proto__" || id == "constructor" || !enabled.iter().any(|s| &s.id == id) {
            continue;
        }
        let Some(token) = token.as_object() else {
            continue;
        };
        let trimmed = |key: &str| {
            token
                .get(key)
                .and_then(Value::as_str)
                .map(js_trim)
                .filter(|v| !v.is_empty())
        };
        if trimmed("accessToken").is_none() {
            continue;
        }
        let expired = token
            .get("expiresAt")
            .and_then(Value::as_f64)
            .is_some_and(|at| at - 30_000.0 <= now_ms);
        if !expired {
            live.insert(id.clone());
        } else if trimmed("refreshToken").is_some() {
            return Err("an expired MCP token the daemon would refresh".into());
        }
    }
    let connected = enabled
        .iter()
        .filter(|s| live.contains(&s.id))
        .cloned()
        .collect();
    Ok(Servers { enabled, connected })
}

/// `renderConnectedExternalMcpDirective(connected)`.
pub(crate) fn directive(connected: &[Server]) -> String {
    let lines: Vec<String> = connected
        .iter()
        .filter_map(|s| {
            let id = js_trim(&s.id);
            if id.is_empty() {
                return None;
            }
            let label = s
                .label
                .as_deref()
                .map(js_trim)
                .filter(|l| !l.is_empty())
                .unwrap_or(id);
            Some(if label == id {
                format!("- `{id}`")
            } else {
                format!("- `{id}` ({label})")
            })
        })
        .collect();
    if lines.is_empty() {
        return String::new();
    }
    let t = text();
    format!("{}{}{}", t.mcp_head, lines.join("\n"), t.mcp_tail)
}
