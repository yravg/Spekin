//! OD-B19 (run card 3c): the external MCP servers a run starts with, as server.ts startChatRun reads
//! them (mcp-config.ts `readMcpConfig`/`sanitizeMcpConfig`, run-tool-bundle.ts
//! `resolveExternalMcpServersForRun`, mcp-tokens.ts `readAllTokens`/`isTokenExpired`); the per-turn
//! directive naming the ones already authenticated (prompts/system.ts
//! `renderConnectedExternalMcpDirective`); and the project `.mcp.json` claude loads them from
//! (mcp-config.ts `buildClaudeMcpJson`, `mergeAuthHeader`, `effectiveMcpAuthMode`,
//! `isManagedProjectCwd`).
//!
//! Reading has no side effect at a run start: the daemon writes `mcp-tokens.json` only when it
//! refreshes an expired token (`refreshAndPersistToken`), and [`servers`] refuses those turns.
//!
//! Ported from the OpenDesign daemon (Apache-2.0, copyright the OpenDesign authors; see NOTICE).

use std::collections::HashSet;
use std::path::Path;

use super::super::html_versions::stringify_pretty;
use super::super::js::Js;
use super::{is_js_space, js_trim, text};

/// An enabled server as `sanitizeMcpServer` keeps it, with the token the run would send it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Server {
    pub id: String,
    pub label: Option<String>,
    /// `stdio`, `sse` or `http`.
    pub transport: &'static str,
    /// A stdio server's command (trimmed).
    pub command: Option<String>,
    pub args: Vec<String>,
    /// `env` (stdio) in JavaScript's key order, blank values dropped.
    pub env: Vec<(String, String)>,
    /// A remote server's URL as `new URL(url).toString()` writes it.
    pub url: Option<String>,
    /// `effectiveMcpAuthMode(server) === 'oauth'`.
    pub oauth: bool,
    /// `headers` (remote) in JavaScript's key order, blank values dropped.
    pub headers: Vec<(String, String)>,
    /// The stored, unexpired OAuth access token (`oauthTokensForSpawn[id]`).
    pub token: Option<String>,
}

/// The run's external MCP servers.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct Servers {
    /// Every enabled server, in the config's order: what [`claude_mcp_json`] writes.
    pub enabled: Vec<Server>,
    /// The enabled servers with a stored, unexpired OAuth token: the ones the prompt names.
    pub connected: Vec<Server>,
}

/// `JSON.parse` of a daemon data file; `Err` when this parser may disagree with JavaScript's (a
/// `\u` escape it refuses, such as a lone surrogate, or a number past f64), `Ok(None)` for what the
/// daemon reads as corrupt (or a file it cannot read).
fn json(path: &Path) -> Result<Option<Js>, String> {
    let Ok(bytes) = std::fs::read(path) else {
        return Ok(None);
    };
    let text = String::from_utf8_lossy(&bytes);
    if let Some(v) = Js::parse(&text) {
        return Ok(Some(v));
    }
    let bytes = text.as_bytes();
    let big_number = bytes.iter().enumerate().any(|(i, b)| {
        let mut at = i + 1;
        if !matches!(b, b'e' | b'E') {
            return false;
        }
        if matches!(bytes.get(at), Some(b'+' | b'-')) {
            at += 1;
        }
        bytes[at.min(bytes.len())..]
            .iter()
            .take_while(|d| d.is_ascii_digit())
            .count()
            >= 3
    });
    if text.contains("\\u") || big_number {
        return Err(format!("{} as JSON", path.display()));
    }
    Ok(None)
}

fn id_ok(id: &str) -> bool {
    let b = id.as_bytes();
    !b.is_empty()
        && b.len() <= 64
        && b[0].is_ascii_alphanumeric()
        && b.iter()
            .all(|c| c.is_ascii_alphanumeric() || *c == b'_' || *c == b'-')
}

fn unsure<T>() -> Result<T, String> {
    Err("an MCP server URL this port does not parse".into())
}

/// Characters a URL path, query or fragment keeps as they are (no percent-encoding, no rewrite).
fn plain_url_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b"-._~!$&()*+,;=:@/%".contains(&b)
}

/// `new URL(url)` for a string the daemon has trimmed: `Ok(Some(href))` for an `http:`/`https:` URL,
/// `Ok(None)` for anything else (another scheme, not a URL). `Err` for a URL whose answer this
/// port does not know without a whole WHATWG parser (user info, IPv6, punycode, percent-encoding,
/// dot segments, ...).
pub(crate) fn http_url(url: &str) -> Result<Option<String>, String> {
    if url.bytes().any(|b| b < 0x20) {
        return unsure();
    }
    let Some(colon) = url.find(':') else {
        return Ok(None);
    };
    let scheme = url[..colon].to_ascii_lowercase();
    let scheme_ok = scheme
        .as_bytes()
        .first()
        .is_some_and(u8::is_ascii_alphabetic)
        && scheme
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"+-.".contains(&b));
    if !scheme_ok {
        return Ok(None);
    }
    let default_port = match scheme.as_str() {
        "http" => "80",
        "https" => "443",
        _ => return Ok(None),
    };
    let Some(rest) = url[colon + 1..].strip_prefix("//") else {
        return unsure();
    };
    if rest.contains('\\') {
        return unsure();
    }
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let (authority, tail) = rest.split_at(end);
    if authority.contains(['@', '[']) {
        return unsure();
    }
    let (host, port) = match authority.rsplit_once(':') {
        Some((h, p)) => (h.to_ascii_lowercase(), p),
        None => (authority.to_ascii_lowercase(), ""),
    };
    if !port.bytes().all(|b| b.is_ascii_digit()) || port.len() > 5 {
        return unsure();
    }
    let port = match port.parse::<u32>() {
        Ok(n) if n > 65535 => return unsure(),
        Ok(n) if n.to_string() != default_port => format!(":{n}"),
        _ => String::new(),
    };
    let labels: Vec<&str> = host.split('.').collect();
    let ipv4 = labels.len() == 4
        && labels.iter().all(|l| {
            !l.is_empty()
                && l.len() <= 3
                && (l.len() == 1 || !l.starts_with('0'))
                && l.bytes().all(|b| b.is_ascii_digit())
                && l.parse::<u32>().is_ok_and(|n| n <= 255)
        });
    let name = labels.iter().all(|l| {
        !l.is_empty()
            && !l.starts_with("xn--")
            && l.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
    }) && labels
        .last()
        .is_some_and(|l| l.as_bytes()[0].is_ascii_alphabetic());
    if !(ipv4 || name) {
        return unsure();
    }
    let path_end = tail.find(['?', '#']).unwrap_or(tail.len());
    let (path, after) = tail.split_at(path_end);
    let dot = |seg: &str| {
        let s = seg.to_ascii_lowercase().replace("%2e", ".");
        s == "." || s == ".."
    };
    if !path.bytes().all(plain_url_char) || path.split('/').any(dot) {
        return unsure();
    }
    let (query, fragment) = match after.find('#') {
        Some(at) => (&after[..at], &after[at..]),
        None => (after, ""),
    };
    let query_ok = query
        .bytes()
        .enumerate()
        .all(|(i, b)| (i == 0 && b == b'?') || (b != b'\'' && (plain_url_char(b) || b == b'?')));
    let fragment_ok = fragment
        .bytes()
        .all(|b| plain_url_char(b) || b"?#'".contains(&b));
    if !query_ok || !fragment_ok {
        return unsure();
    }
    let path = if path.is_empty() { "/" } else { path };
    Ok(Some(format!(
        "{scheme}://{host}{port}{path}{query}{fragment}"
    )))
}

/// mcp-config.ts `isLoopbackHost` of a URL [`http_url`] wrote.
fn loopback(href: &str) -> bool {
    let host = href.split("://").nth(1).unwrap_or_default();
    let host = host.split(['/', ':']).next().unwrap_or_default();
    host == "localhost"
        || (host.starts_with("127.")
            && host.split('.').count() == 4
            && host.bytes().all(|b| b.is_ascii_digit() || b == b'.'))
}

/// `sanitizeStringMap`: string values that are not blank, under keys that are not.
fn string_map(raw: Option<&Js>) -> Vec<(String, String)> {
    let Some(Js::Obj(entries)) = raw else {
        return Vec::new();
    };
    entries
        .iter()
        .filter(|(k, _)| k != "__proto__" && k != "constructor" && !js_trim(k).is_empty())
        .filter_map(|(k, v)| match v {
            Js::Str(s) if !js_trim(s).is_empty() => Some((k.clone(), s.clone())),
            _ => None,
        })
        .collect()
}

/// `sanitizeMcpServer`: `None` drops the entry; the flag is `enabled`.
fn server(raw: &Js) -> Result<Option<(Server, bool)>, String> {
    if !matches!(raw, Js::Obj(_)) {
        return Ok(None);
    }
    let s = |key: &str| raw.get(key).and_then(Js::as_str);
    let id = js_trim(s("id").unwrap_or_default());
    if !id_ok(id) {
        return Ok(None);
    }
    let transport = match raw.get("transport") {
        Some(Js::Str(t)) => match t.as_str() {
            "stdio" => "stdio",
            "sse" => "sse",
            "http" => "http",
            _ => return Ok(None),
        },
        _ => "stdio",
    };
    let enabled = raw.get("enabled") != Some(&Js::Bool(false));
    let mut out = Server {
        id: id.to_owned(),
        label: s("label")
            .map(js_trim)
            .filter(|l| !l.is_empty())
            .map(str::to_owned),
        transport,
        command: None,
        args: Vec::new(),
        env: Vec::new(),
        url: None,
        oauth: false,
        headers: Vec::new(),
        token: None,
    };
    if transport == "stdio" {
        let command = js_trim(s("command").unwrap_or_default());
        if command.is_empty() {
            return Ok(None);
        }
        out.command = Some(command.to_owned());
        out.args = raw
            .get("args")
            .and_then(Js::as_array)
            .into_iter()
            .flatten()
            .filter_map(|a| a.as_str().map(str::to_owned))
            .collect();
        out.env = string_map(raw.get("env"));
    } else {
        let url = js_trim(s("url").unwrap_or_default());
        if url.is_empty() {
            return Ok(None);
        }
        let Some(href) = http_url(url)? else {
            return Ok(None);
        };
        out.oauth = match s("authMode") {
            Some("oauth") => true,
            Some("none") => false,
            _ => !loopback(&href),
        };
        out.url = Some(href);
        out.headers = string_map(raw.get("headers"));
    }
    Ok(Some((out, enabled)))
}

/// The run's external MCP servers from `<data>/mcp-config.json` and `<data>/mcp-tokens.json` at
/// `now_ms` (no run-scoped tool bundle; in sandbox mode the daemon reads neither file). `Err` when
/// the daemon would refresh an expired token over the network first (and write `mcp-tokens.json`),
/// or a file is one this port may read differently: that turn is the daemon's.
pub(crate) fn servers(data: &Path, now_ms: f64, sandbox: bool) -> Result<Servers, String> {
    if sandbox {
        return Ok(Servers::default());
    }
    let config = json(&data.join("mcp-config.json"))?;
    let list = config
        .as_ref()
        .filter(|c| matches!(c, Js::Obj(_)))
        .and_then(|c| c.get("servers"))
        .and_then(Js::as_array);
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
    if let Some(Js::Obj(stored)) = tokens
        .as_ref()
        .filter(|t| matches!(t, Js::Obj(_)))
        .and_then(|t| t.get("servers"))
    {
        for (id, token) in stored {
            // `sanitizeTokensFile` drops these two names.
            if id == "__proto__" || id == "constructor" {
                continue;
            }
            let Some(server) = enabled.iter_mut().find(|s| &s.id == id) else {
                continue;
            };
            if !matches!(token, Js::Obj(_)) {
                continue;
            }
            let trimmed = |key: &str| {
                token
                    .get(key)
                    .and_then(Js::as_str)
                    .map(js_trim)
                    .filter(|v| !v.is_empty())
            };
            let Some(access) = trimmed("accessToken") else {
                continue;
            };
            let expired = match token.get("expiresAt") {
                Some(Js::Num(at)) if at.is_finite() => at - 30_000.0 <= now_ms,
                _ => false,
            };
            if !expired {
                server.token = Some(access.to_owned());
            } else if trimmed("refreshToken").is_some() {
                return Err("an expired MCP token the daemon would refresh".into());
            }
        }
    }
    let connected = enabled
        .iter()
        .filter(|s| s.token.is_some())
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

/// `mergeAuthHeader(headers, bearer)`: a blank `Authorization` is dropped, a set one wins.
fn merge_auth(headers: &[(String, String)], bearer: Option<&str>) -> Js {
    let mut merged = Js::obj();
    let mut pinned = false;
    for (key, value) in headers {
        if key.to_lowercase() == "authorization" {
            if !value.trim_matches(is_js_space).is_empty() {
                pinned = true;
                merged.set(key, Js::Str(value.clone()));
            }
            continue;
        }
        merged.set(key, Js::Str(value.clone()));
    }
    if let Some(bearer) = bearer.filter(|b| !b.is_empty())
        && !pinned
    {
        merged.set("Authorization", Js::Str(format!("Bearer {bearer}")));
    }
    merged
}

fn string_object(pairs: &[(String, String)]) -> Js {
    let mut out = Js::obj();
    for (k, v) in pairs {
        out.set(k, Js::Str(v.clone()));
    }
    out
}

/// The project `.mcp.json` claude loads (`JSON.stringify(buildClaudeMcpJson(enabled, tokens), null,
/// 2)`, written as UTF-8), or `None` when no server is enabled: then the daemon unlinks a stale
/// `.mcp.json` instead (a missing one is fine). Both only for a claude run whose cwd is a managed
/// project ([`managed_project_cwd`]); a failed write or unlink is only logged.
pub(crate) fn claude_mcp_json(servers: &Servers) -> Option<String> {
    if servers.enabled.is_empty() {
        return None;
    }
    let mut out = Js::obj();
    for s in &servers.enabled {
        let mut entry = Js::obj();
        if s.transport == "stdio" {
            entry.set("command", Js::Str(s.command.clone().unwrap_or_default()));
            if !s.args.is_empty() {
                entry.set(
                    "args",
                    Js::Arr(s.args.iter().cloned().map(Js::Str).collect()),
                );
            }
            if !s.env.is_empty() {
                entry.set("env", string_object(&s.env));
            }
        } else {
            entry.set("type", Js::Str(s.transport.to_owned()));
            entry.set("url", Js::Str(s.url.clone().unwrap_or_default()));
            let bearer = if s.oauth { s.token.as_deref() } else { None };
            let headers = merge_auth(&s.headers, bearer);
            if matches!(&headers, Js::Obj(h) if !h.is_empty()) {
                entry.set("headers", headers);
            }
        }
        out.set(&s.id, entry);
    }
    Some(stringify_pretty(&Js::obj().with("mcpServers", out)))
}

/// `isManagedProjectCwd(cwd, PROJECTS_DIR)`: a directory strictly under the projects root (the
/// only place the daemon writes or unlinks `.mcp.json`; the file is `path.join(cwd, '.mcp.json')`).
pub(crate) fn managed_project_cwd(cwd: &str, projects_dir: &str) -> bool {
    !cwd.is_empty()
        && !projects_dir.is_empty()
        && cwd != projects_dir
        && cwd.starts_with(&format!("{projects_dir}{}", std::path::MAIN_SEPARATOR))
}
