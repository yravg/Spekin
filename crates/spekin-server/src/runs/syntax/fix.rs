//! OD-B16: the host safe fixer (`host-safe-fixer@2`, artifacts/deliverable-syntax-safe-fix.ts and
//! deliverable-syntax-quotes.ts): one local, syntax-only patch proposed in memory, and its guarded
//! commit. All offsets are UTF-16 code units, as the daemon's.

use std::path::{Path, PathBuf};

use regex::Regex;

use super::check::{Diagnostic, is_inside, resolve, script_segment};
use super::oracle::{Oracle, Token};
use super::text::{index_of, string, units};

const MAX_LITERAL_LENGTH: usize = 4096;
const MAX_BOUNDARIES: usize = 16;
const MAX_LITERAL_EDITS: usize = 16;

/// `DeliverableSyntaxSafeFixPatch`.
#[derive(Debug, Clone)]
pub(crate) struct Patch {
    pub content: String,
    pub expected_disk: String,
    pub file: String,
    pub mode: u32,
    pub rule: &'static str,
    pub target: PathBuf,
    pub edit_count: usize,
    pub segment: (usize, usize),
}

/// A proposal, or the refusal's reason.
pub(crate) enum Proposal {
    Proposed(Patch),
    None(&'static str),
}

const SQ: u16 = b'\'' as u16;
const DQ: u16 = b'"' as u16;
const BT: u16 = b'`' as u16;
const BS: u16 = b'\\' as u16;
const NL: u16 = b'\n' as u16;
const CR: u16 = b'\r' as u16;

fn u(c: char) -> u16 {
    u16::try_from(u32::from(c)).unwrap_or(0)
}

/// `offsetAt(source, line, column)`.
pub(crate) fn offset_at(source: &[u16], line: Option<f64>, column: Option<f64>) -> Option<usize> {
    let (line, column) = (line?, column?);
    if line.fract() != 0.0 || line < 1.0 || column.fract() != 0.0 || column < 1.0 {
        return None;
    }
    let mut offset = 0usize;
    let mut current = 1.0;
    while current < line {
        let newline = index_of(source, NL, offset)?;
        offset = newline + 1;
        current += 1.0;
    }
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)] // A whole column >= 1.
    let candidate = offset + column as usize - 1;
    (candidate <= source.len()).then_some(candidate)
}

#[derive(PartialEq, Eq, Clone, Copy)]
enum State {
    Base,
    BlockComment,
    Double,
    LineComment,
    Single,
    Template,
}

struct Scan {
    state: State,
    string_opened_at: Option<usize>,
    template_has_expression: bool,
}

/// `scanJavaScript(source, end)`; `None` where it declines.
fn scan(source: &[u16], end: usize) -> Option<Scan> {
    let mut stack: Vec<u16> = Vec::new();
    let mut state = State::Base;
    let mut escaped = false;
    let mut opened = None;
    let mut template_expr = false;
    let mut i = 0;
    while i < end {
        let current = source[i];
        let next = source.get(i + 1).copied();
        match state {
            State::LineComment => {
                if current == NL || current == CR {
                    state = State::Base;
                }
            }
            State::BlockComment => {
                if current == u('*') && next == Some(u('/')) {
                    state = State::Base;
                    i += 1;
                }
            }
            State::Single | State::Double => {
                if escaped {
                    escaped = false;
                } else if current == BS {
                    escaped = true;
                } else if (state == State::Single && current == SQ)
                    || (state == State::Double && current == DQ)
                {
                    state = State::Base;
                    opened = None;
                }
            }
            State::Template => {
                if escaped {
                    escaped = false;
                } else if current == BS {
                    escaped = true;
                } else {
                    if current == u('$') && next == Some(u('{')) {
                        template_expr = true;
                    }
                    if current == BT {
                        state = State::Base;
                    }
                }
            }
            State::Base => {
                if current == u('/') && next == Some(u('/')) {
                    state = State::LineComment;
                    i += 1;
                } else if current == u('/') && next == Some(u('*')) {
                    state = State::BlockComment;
                    i += 1;
                } else if current == u('/') {
                    return None;
                } else if current == SQ {
                    state = State::Single;
                    opened = Some(i);
                } else if current == DQ {
                    state = State::Double;
                    opened = Some(i);
                } else if current == BT {
                    state = State::Template;
                    template_expr = false;
                } else if current == u('(') || current == u('[') || current == u('{') {
                    stack.push(current);
                } else if current == u(')') || current == u(']') || current == u('}') {
                    let open = stack.pop()?;
                    if closing(open) != Some(current) {
                        return None;
                    }
                }
            }
        }
        i += 1;
    }
    Some(Scan {
        state,
        string_opened_at: opened,
        template_has_expression: template_expr,
    })
}

fn closing(open: u16) -> Option<u16> {
    match char::from_u32(u32::from(open)) {
        Some('(') => Some(u(')')),
        Some('[') => Some(u(']')),
        Some('{') => Some(u('}')),
        _ => None,
    }
}

fn insert_at(source: &[u16], offset: usize, value: &str) -> Vec<u16> {
    let mut out = source[..offset].to_vec();
    out.extend(value.encode_utf16());
    out.extend_from_slice(&source[offset..]);
    out
}

/// `delimiterAtError(source, offset)`: the open delimiter acorn's tokens leave at its failure.
fn delimiter_at_error(
    oracle: &mut dyn Oracle,
    source: &[u16],
    offset: usize,
) -> Result<Option<u16>, String> {
    let parsed = oracle.acorn(&string(source))?;
    match parsed.error_pos {
        None => return Ok(None),
        Some(pos) if usize::try_from(pos).ok() != Some(offset) => return Ok(None),
        Some(_) => {}
    }
    let mut stack: Vec<&str> = Vec::new();
    for token in &parsed.tokens {
        if token.start >= offset {
            break;
        }
        if token.end > offset {
            return Ok(None);
        }
        match token.label.as_str() {
            l @ ("(" | "[" | "{" | "${") => stack.push(l),
            l @ (")" | "]" | "}") => {
                let Some(open) = stack.pop() else {
                    return Ok(None);
                };
                let want = match open {
                    "(" => ")",
                    "[" => "]",
                    _ => "}",
                };
                if want != l {
                    return Ok(None);
                }
            }
            _ => {}
        }
    }
    Ok(match stack.last() {
        Some(&"(") => Some(u('(')),
        Some(&"[") => Some(u('[')),
        Some(&"{") => Some(u('{')),
        _ => None,
    })
}

struct Proposed {
    content: Vec<u16>,
    rule: &'static str,
    edit_count: Option<usize>,
}

/// `proposePatch`.
fn propose_patch(
    oracle: &mut dyn Oracle,
    diagnostic: &Diagnostic,
    segment: (usize, usize),
    source: &[u16],
) -> Result<Option<Proposed>, String> {
    let text = &source[segment.0..segment.1];
    let quote_offset = offset_at(source, diagnostic.line, diagnostic.column);
    if let Some(offset) = quote_offset.filter(|o| *o >= segment.0 && *o <= segment.1)
        && let Some(quoted) =
            local_string_quote_patch(oracle, text, offset - segment.0, &diagnostic.code)?
    {
        let mut content = source[..segment.0].to_vec();
        content.extend(quoted.content);
        content.extend_from_slice(&source[segment.1..]);
        return Ok(Some(Proposed {
            content,
            rule: quoted.rule,
            edit_count: Some(quoted.edit_count),
        }));
    }
    let tail = |value: &str, rule| Proposed {
        content: insert_at(source, segment.1, value),
        rule,
        edit_count: None,
    };
    match diagnostic.code.as_str() {
        "JS_UNTERMINATED_COMMENT" => {
            let found = scan(text, text.len());
            return Ok(found
                .filter(|s| s.state == State::BlockComment)
                .map(|_| tail("*/", "close_unterminated_block_comment")));
        }
        "JS_UNTERMINATED_TEMPLATE" => {
            let found = scan(text, text.len());
            return Ok(found
                .filter(|s| s.state == State::Template && !s.template_has_expression)
                .map(|_| tail("`", "close_unterminated_template")));
        }
        "JS_UNTERMINATED_STRING" => {
            let Some(found) = scan(text, text.len()) else {
                return Ok(None);
            };
            let Some(opened) = found.string_opened_at else {
                return Ok(None);
            };
            if found.state != State::Single && found.state != State::Double {
                return Ok(None);
            }
            let rest = &text[opened..];
            if rest.iter().any(|c| *c == NL || *c == CR) {
                return Ok(None);
            }
            let after = &text[opened + 1..];
            if after.iter().any(|c| {
                [
                    SQ,
                    DQ,
                    BT,
                    BS,
                    u('+'),
                    u(';'),
                    u('('),
                    u(')'),
                    u('{'),
                    u('}'),
                    u('='),
                ]
                .contains(c)
            }) {
                return Ok(None);
            }
            let quote = if found.state == State::Single {
                "'"
            } else {
                "\""
            };
            return Ok(Some(tail(quote, "close_unterminated_string")));
        }
        "JS_UNEXPECTED_TOKEN" => {}
        _ => return Ok(None),
    }
    let Some(absolute) = offset_at(source, diagnostic.line, diagnostic.column) else {
        return Ok(None);
    };
    if absolute < segment.0 || absolute > segment.1 {
        return Ok(None);
    }
    let local = absolute - segment.0;
    let Some(open) = delimiter_at_error(oracle, text, local)? else {
        return Ok(None);
    };
    if let Some(current) = text.get(local)
        && ![u(','), u(';'), u(')'), u(']'), u('}')].contains(current)
    {
        return Ok(None);
    }
    let close = string(&[closing(open).unwrap_or(0)]);
    Ok(Some(Proposed {
        content: insert_at(source, absolute, &close),
        rule: "insert_missing_closing_delimiter",
        edit_count: None,
    }))
}

/// `proposeDeliverableSyntaxSafeFix` for a repairable result's diagnostics.
pub(crate) fn propose(
    oracle: &mut dyn Oracle,
    project_root: &Path,
    diagnostics: &[Diagnostic],
    previous: Option<&Patch>,
    overrides: &[(String, String)],
) -> Result<Proposal, String> {
    let [diagnostic] = diagnostics else {
        return Ok(Proposal::None("ambiguous_diagnostic"));
    };
    if !diagnostic.code.starts_with("JS_") {
        return Ok(Proposal::None("ambiguous_diagnostic"));
    }
    let root = resolve(Path::new("/"), &project_root.to_string_lossy());
    let target = resolve(&root, &diagnostic.file);
    if !is_inside(&root, &target) {
        return Ok(Proposal::None("path_outside_project"));
    }
    let read = (|| {
        let root_real = std::fs::canonicalize(&root).ok()?;
        let target_real = std::fs::canonicalize(&target).ok()?;
        let bytes = std::fs::read(&target).ok()?;
        let meta = std::fs::metadata(&target).ok()?;
        Some((
            root_real,
            target_real,
            String::from_utf8_lossy(&bytes).into_owned(),
            mode_of(&meta),
        ))
    })();
    let Some((root_real, target_real, disk, mode)) = read else {
        return Ok(Proposal::None("file_unreadable"));
    };
    if !is_inside(&root_real, &target_real) {
        return Ok(Proposal::None("path_outside_project"));
    }
    let source_text = overrides
        .iter()
        .find(|(f, _)| *f == diagnostic.file)
        .map_or_else(|| disk.clone(), |(_, t)| t.clone());
    let source = units(&source_text);
    let offset = offset_at(&source, diagnostic.line, diagnostic.column);
    let reuse = previous.filter(|p| {
        p.file == diagnostic.file
            && p.content == source_text
            && offset.is_some_and(|o| o >= p.segment.0 && o <= p.segment.1)
    });
    let segment = match reuse {
        Some(p) => Some(p.segment),
        None => match diagnostic.source {
            "file" => Some((0, source.len())),
            "inline_script" => script_segment(oracle, &source_text, offset)?,
            _ => None,
        },
    };
    let Some(segment) = segment else {
        return Ok(Proposal::None("unsupported_syntax_error"));
    };
    let Some(proposed) = propose_patch(oracle, diagnostic, segment, &source)? else {
        return Ok(Proposal::None("unsupported_syntax_error"));
    };
    if proposed.content == source {
        return Ok(Proposal::None("unsupported_syntax_error"));
    }
    let grown = proposed.content.len().abs_diff(source.len());
    let end = (segment.1 + proposed.content.len()).saturating_sub(source.len());
    Ok(Proposal::Proposed(Patch {
        content: string(&proposed.content),
        expected_disk: disk,
        file: diagnostic.file.clone(),
        mode,
        rule: proposed.rule,
        target: target_real,
        edit_count: proposed.edit_count.unwrap_or(grown),
        segment: (segment.0, end),
    }))
}

#[cfg(unix)]
fn mode_of(meta: &std::fs::Metadata) -> u32 {
    use std::os::unix::fs::PermissionsExt;
    meta.permissions().mode()
}

#[cfg(not(unix))]
fn mode_of(_: &std::fs::Metadata) -> u32 {
    0o666
}

/// `commitDeliverableSyntaxSafeFix`: `Ok` when written, else the reason.
pub(crate) fn commit(patch: &Patch) -> Result<(), &'static str> {
    let read = || std::fs::read(&patch.target).map(|b| String::from_utf8_lossy(&b).into_owned());
    let Ok(current) = read() else {
        return Err("write_failed");
    };
    if current != patch.expected_disk {
        return Err("concurrent_modification");
    }
    let directory = patch
        .target
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_default();
    let base = patch
        .target
        .file_name()
        .map(|b| b.to_string_lossy().into_owned())
        .unwrap_or_default();
    let mut random = [0u8; 6];
    let _ = getrandom::fill(&mut random);
    let hex: String = random.iter().map(|b| format!("{b:02x}")).collect();
    let temporary = directory.join(format!(".{base}.od-syntax-{hex}.tmp"));
    let written = (|| -> std::io::Result<bool> {
        use std::io::Write as _;
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(patch.mode & 0o7777);
        }
        {
            let mut handle = options.open(&temporary)?;
            handle.write_all(patch.content.as_bytes())?;
            handle.sync_all()?;
        }
        if read()? != patch.expected_disk {
            let _ = std::fs::remove_file(&temporary);
            return Ok(false);
        }
        std::fs::rename(&temporary, &patch.target)?;
        Ok(true)
    })();
    match written {
        Ok(true) => Ok(()),
        Ok(false) => Err("concurrent_modification"),
        Err(_) => {
            let _ = std::fs::remove_file(&temporary);
            Err("write_failed")
        }
    }
}

// --- deliverable-syntax-quotes.ts ---

struct QuotePatch {
    content: Vec<u16>,
    rule: &'static str,
    edit_count: usize,
}

fn in_template(tokens: &[&Token]) -> bool {
    let mut stack: Vec<&str> = Vec::new();
    for token in tokens {
        let label = token.label.as_str();
        if label == "`" {
            if stack.last() == Some(&"`") {
                stack.pop();
            } else {
                stack.push(label);
            }
        } else if ["${", "(", "[", "{"].contains(&label) {
            stack.push(label);
        } else if [")", "]", "}"].contains(&label) {
            stack.pop();
        }
    }
    stack.contains(&"`") || stack.contains(&"${")
}

fn re(pattern: &str) -> Regex {
    Regex::new(pattern).unwrap_or_else(|_| Regex::new("$^").unwrap_or_else(|_| unreachable!()))
}

/// `staticHtmlFragment(text)`.
fn static_html_fragment(text: &[u16]) -> bool {
    let line_breaks = [BS, BT, CR, NL, 0x2028, 0x2029];
    if !text.contains(&u('<')) || text.iter().any(|c| line_breaks.contains(c)) {
        return false;
    }
    let tag_re = re(r"(?i)^<(/?)([a-z][a-z0-9-]*)");
    let raw_re = re(r"(?i)^(?:script|style|iframe|object|embed|template)$");
    let attr_re = re(r"(?i)^[a-z_:][a-z0-9_:.-]*");
    let on_re = re(r"(?i)^on");
    let bad_value = re(r"[<>`\\'\x22+{}]");
    let js_re = re(r"(?i)javascript:");
    let mut cursor = 0;
    let spaces = |cursor: usize| {
        text[cursor..]
            .iter()
            .take_while(|c| **c == u(' ') || **c == u('\t'))
            .count()
    };
    while cursor < text.len() {
        if text[cursor] != u('<') {
            if [SQ, DQ, u('+'), u('{'), u('}'), u('('), u(')'), u(';')].contains(&text[cursor]) {
                return false;
            }
            cursor += 1;
            continue;
        }
        let rest = string(&text[cursor..]);
        let Some(tag) = tag_re.captures(&rest) else {
            return false;
        };
        if raw_re.is_match(&tag[2]) {
            return false;
        }
        cursor += units(&tag[0]).len();
        let closing_tag = &tag[1] == "/";
        let mut names: Vec<String> = Vec::new();
        loop {
            let ws = spaces(cursor);
            cursor += ws;
            if text.get(cursor) == Some(&u('>')) {
                cursor += 1;
                break;
            }
            if !closing_tag
                && text.get(cursor) == Some(&u('/'))
                && text.get(cursor + 1) == Some(&u('>'))
            {
                cursor += 2;
                break;
            }
            if closing_tag || ws == 0 {
                return false;
            }
            let rest = string(&text[cursor..]);
            let Some(attribute) = attr_re.find(&rest) else {
                return false;
            };
            let name = attribute.as_str().to_lowercase();
            if on_re.is_match(&name) || name == "srcdoc" || names.contains(&name) {
                return false;
            }
            names.push(name);
            cursor += units(attribute.as_str()).len();
            let after_name = cursor;
            cursor += spaces(cursor);
            if text.get(cursor) != Some(&u('=')) {
                cursor = after_name;
                continue;
            }
            cursor += 1;
            cursor += spaces(cursor);
            let Some(&quote) = text.get(cursor) else {
                return false;
            };
            if quote != SQ && quote != DQ {
                return false;
            }
            let Some(end) = index_of(text, quote, cursor + 1) else {
                return false;
            };
            let value = string(&text[cursor + 1..end]);
            if bad_value.is_match(&value) || js_re.is_match(&value) {
                return false;
            }
            cursor = end + 1;
        }
    }
    true
}

/// `plainStaticText(text)`.
fn plain_static_text(text: &[u16]) -> bool {
    !text.is_empty()
        && re(r"^[\p{L}\p{N}\p{M}\p{Zs}.,!?，。！？:：%¥€£\-_/]*$").is_match(&string(text))
}

struct Prefix {
    tokens: Vec<Token>,
    error: Option<i64>,
}

fn parsed_prefix(oracle: &mut dyn Oracle, source: &[u16]) -> Result<Prefix, String> {
    let parsed = oracle.acorn(&string(source))?;
    Ok(Prefix {
        tokens: parsed.tokens,
        error: parsed.error_pos,
    })
}

/// `proposeLocalStringQuotePatch(source, offset, code)`.
fn local_string_quote_patch(
    oracle: &mut dyn Oracle,
    source: &[u16],
    offset: usize,
    code: &str,
) -> Result<Option<QuotePatch>, String> {
    if ![
        "JS_UNTERMINATED_STRING",
        "JS_MISSING_SEMICOLON",
        "JS_UNEXPECTED_TOKEN",
    ]
    .contains(&code)
    {
        return Ok(None);
    }
    let original = parsed_prefix(oracle, source)?;
    if original.error.and_then(|e| usize::try_from(e).ok()) != Some(offset) {
        return Ok(None);
    }
    let last = original.tokens.last();
    let start = if code == "JS_UNTERMINATED_STRING" {
        Some(offset)
    } else {
        last.filter(|t| t.label == "string" && t.end == offset)
            .map(|t| t.start)
    };
    let Some(start) = start else {
        return Ok(None);
    };
    let Some(&opening) = source.get(start) else {
        return Ok(None);
    };
    if opening != SQ && opening != DQ {
        return Ok(None);
    }
    let before: Vec<&Token> = original.tokens.iter().filter(|t| t.end <= start).collect();
    if in_template(&before) {
        return Ok(None);
    }
    let line_end = source[start..]
        .iter()
        .position(|c| [CR, NL, 0x2028, 0x2029].contains(c))
        .map_or(source.len(), |i| start + i);
    let limit = line_end.min(start + MAX_LITERAL_LENGTH + 2);
    let boundary_re = re(r"^[\t ]*(?:[+,:;?)\]}]|$)");
    let mut candidates: Vec<QuotePatch> = Vec::new();
    let mut parseable = 0usize;
    let mut boundaries = 0usize;
    let mut end = start + 1;
    while end < limit {
        let closing_quote = source[end];
        if closing_quote != SQ && closing_quote != DQ {
            end += 1;
            continue;
        }
        let after = string(&source[(end + 1).min(line_end)..line_end]);
        if !boundary_re.is_match(&after) {
            end += 1;
            continue;
        }
        boundaries += 1;
        if boundaries > MAX_BOUNDARIES {
            return Ok(None);
        }
        let payload = &source[start + 1..end];
        if payload
            .iter()
            .any(|c| [BS, BT, CR, NL, 0x2028, 0x2029].contains(c))
        {
            end += 1;
            continue;
        }
        let (replacement, rule, edit_count, supported) =
            if closing_quote != opening && code == "JS_UNTERMINATED_STRING" {
                if payload.contains(&opening) {
                    end += 1;
                    continue;
                }
                let supported = plain_static_text(payload) || static_html_fragment(payload);
                let mut r = vec![opening];
                r.extend_from_slice(payload);
                r.push(opening);
                (r, "normalize_mismatched_string_quote", 1, supported)
            } else if closing_quote == opening
                && payload.contains(&opening)
                && static_html_fragment(payload)
            {
                let edits = payload.iter().filter(|c| **c == opening).count();
                if edits > MAX_LITERAL_EDITS {
                    end += 1;
                    continue;
                }
                let mut r = vec![opening];
                for c in payload {
                    if *c == opening {
                        r.push(BS);
                    }
                    r.push(*c);
                }
                r.push(opening);
                (r, "normalize_html_attribute_quotes", edits, true)
            } else {
                end += 1;
                continue;
            };
        let mut content = source[..start].to_vec();
        content.extend_from_slice(&replacement);
        content.extend_from_slice(&source[end + 1..]);
        let parsed = parsed_prefix(oracle, &content)?;
        let new_end = start + replacement.len();
        if let Some(e) = parsed.error
            && e <= i64::try_from(new_end).unwrap_or(i64::MAX)
        {
            end += 1;
            continue;
        }
        let literal = parsed.tokens.iter().find(|t| t.start == start);
        let literal_ok = literal.is_some_and(|t| {
            t.label == "string" && t.end == new_end && t.value.as_deref() == Some(payload)
        });
        if !literal_ok {
            end += 1;
            continue;
        }
        let prefix: Vec<&Token> = parsed.tokens.iter().filter(|t| t.end <= start).collect();
        let same = prefix.len() == before.len()
            && prefix
                .iter()
                .zip(&before)
                .all(|(a, b)| a.start == b.start && a.end == b.end && a.label == b.label);
        if !same {
            end += 1;
            continue;
        }
        parseable += 1;
        if supported {
            candidates.push(QuotePatch {
                content,
                rule,
                edit_count,
            });
        }
        end += 1;
    }
    Ok(if parseable == 1 && candidates.len() == 1 {
        candidates.pop()
    } else {
        None
    })
}
