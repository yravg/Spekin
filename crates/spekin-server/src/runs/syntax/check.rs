//! OD-B16: `checkDeliverableSyntax` (artifacts/deliverable-syntax.ts, `web-syntax@1`): which files
//! of a Web deliverable are read, within which limits, how a page's scripts are parsed, the
//! candidate hash and the result.

use std::path::{Component, Path, PathBuf};

use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use super::oracle::{Babel, HtmlScan, Oracle};
use super::text::{js_lower, js_trim, units, utf16_cmp};
use crate::runs::js::Js;

pub(crate) const CHECKER: &str = "web-syntax@1";
const MAX_FILES: usize = 100;
const MAX_BYTES_PER_FILE: u64 = 2 * 1024 * 1024;
const MAX_TOTAL_BYTES: u64 = 8 * 1024 * 1024;
const HTML: [&str; 2] = [".htm", ".html"];
const CODE: [&str; 6] = [".cjs", ".js", ".jsx", ".mjs", ".ts", ".tsx"];
const FATAL_HTML: [&str; 7] = [
    "eof-before-tag-name",
    "eof-in-cdata",
    "eof-in-comment",
    "eof-in-doctype",
    "eof-in-element-that-can-contain-only-text",
    "eof-in-script-html-comment-like-text",
    "eof-in-tag",
];

/// One diagnostic, in the contract's key order.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Diagnostic {
    pub code: String,
    pub file: String,
    pub line: Option<f64>,
    pub column: Option<f64>,
    pub message: String,
    pub source: &'static str,
}

impl Diagnostic {
    pub fn js(&self) -> Js {
        Js::obj()
            .with("code", self.code.as_str())
            .with("file", self.file.as_str())
            .with("line", self.line.map_or(Js::Null, Js::Num))
            .with("column", self.column.map_or(Js::Null, Js::Num))
            .with("message", self.message.as_str())
            .with("source", self.source)
    }

    fn file(code: &str, file: &str, message: &str) -> Diagnostic {
        Diagnostic {
            code: code.to_owned(),
            file: file.to_owned(),
            line: None,
            column: None,
            message: message.to_owned(),
            source: "file",
        }
    }
}

/// `DeliverableSyntaxCheckResult`.
#[derive(Debug, Clone)]
pub(crate) struct CheckResult {
    /// `pass`, `repairable`, `incomplete` or `skipped`.
    pub status: &'static str,
    pub reason: Option<&'static str>,
    pub candidate_hash: Option<String>,
    pub checked_files: Vec<String>,
    pub diagnostics: Vec<Diagnostic>,
}

impl CheckResult {
    /// The result's fields, in the daemon's order, onto `into`.
    pub fn spread(&self, into: &mut Js) {
        into.set("checker", Js::from(CHECKER));
        into.set("status", Js::from(self.status));
        if let Some(reason) = self.reason {
            into.set("reason", Js::from(reason));
        }
        into.set(
            "candidateHash",
            self.candidate_hash.clone().map_or(Js::Null, Js::Str),
        );
        into.set(
            "checkedFiles",
            Js::Arr(
                self.checked_files
                    .iter()
                    .map(|f| Js::from(f.as_str()))
                    .collect(),
            ),
        );
        into.set(
            "diagnostics",
            Js::Arr(self.diagnostics.iter().map(Diagnostic::js).collect()),
        );
    }
}

/// `path.extname(path.split(/[?#]/u, 1)[0]).toLowerCase()`.
pub(crate) fn extension_of(file: &str) -> String {
    let file = file.split(['?', '#']).next().unwrap_or_default();
    let trimmed = file.trim_end_matches('/');
    let base = trimmed.rsplit('/').next().unwrap_or_default();
    match base.rfind('.') {
        Some(0) | None => String::new(),
        Some(_) if base == ".." => String::new(),
        Some(i) => js_lower(&base[i..]),
    }
}

/// `path.resolve`: an absolute path with `.` and `..` folded, no trailing slash.
pub(crate) fn resolve(base: &Path, path: &str) -> PathBuf {
    let joined = if Path::new(path).is_absolute() {
        PathBuf::from(path)
    } else {
        base.join(path)
    };
    let mut out = PathBuf::from("/");
    for part in joined.components() {
        match part {
            Component::ParentDir => {
                out.pop();
            }
            Component::Normal(name) => out.push(name),
            Component::RootDir | Component::CurDir | Component::Prefix(_) => {}
        }
    }
    out
}

/// `isInside(root, candidate)` for two resolved paths.
pub(crate) fn is_inside(root: &Path, candidate: &Path) -> bool {
    candidate.starts_with(root)
}

/// `path.relative(root, inside)` with `/` separators, for a path inside the root.
pub(crate) fn relative(root: &Path, inside: &Path) -> String {
    inside
        .strip_prefix(root)
        .map(|rest| {
            rest.components()
                .map(|c| c.as_os_str().to_string_lossy().into_owned())
                .collect::<Vec<_>>()
                .join("/")
        })
        .unwrap_or_default()
}

struct Candidate {
    absolute: Option<PathBuf>,
    display: String,
    extension: String,
}

fn candidate_for(root: &Path, file: &str) -> Candidate {
    let absolute = resolve(root, file);
    if !is_inside(root, &absolute) {
        let base = Path::new(file.trim_end_matches('/'))
            .file_name()
            .map(|b| b.to_string_lossy().into_owned())
            .unwrap_or_default();
        return Candidate {
            absolute: None,
            display: if base.is_empty() {
                "<outside-project>".to_owned()
            } else {
                format!("<outside-project>/{base}")
            },
            extension: extension_of(file),
        };
    }
    Candidate {
        display: relative(root, &absolute),
        extension: extension_of(&absolute.to_string_lossy()),
        absolute: Some(absolute),
    }
}

/// `stableCode(prefix, value)`.
pub(crate) fn stable_code(prefix: &str, value: Option<&str>) -> String {
    let value = value.filter(|v| !v.is_empty()).unwrap_or("parse_error");
    let chars: Vec<char> = value.chars().collect();
    let mut split = String::new();
    for (i, c) in chars.iter().enumerate() {
        split.push(*c);
        if (c.is_ascii_lowercase() || c.is_ascii_digit())
            && chars.get(i + 1).is_some_and(char::is_ascii_uppercase)
        {
            split.push('_');
        }
    }
    let mut joined = String::new();
    let mut gap = false;
    for c in split.chars() {
        if c.is_ascii_alphanumeric() {
            if gap {
                joined.push('_');
                gap = false;
            }
            joined.push(c);
        } else {
            gap = true;
        }
    }
    if gap {
        joined.push('_');
    }
    let suffix = joined.trim_matches('_').to_ascii_uppercase();
    if suffix.is_empty() {
        format!("{prefix}_PARSE_ERROR")
    } else {
        format!("{prefix}_{suffix}")
    }
}

fn plugins(jsx: bool, typescript: bool) -> Value {
    let mut list = vec![
        "dynamicImport",
        "importAttributes",
        "importMeta",
        "topLevelAwait",
    ];
    if jsx {
        list.push("jsx");
    }
    if typescript {
        list.push("typescript");
    }
    json!(list)
}

fn file_options(display: &str, extension: &str) -> Value {
    let source_type = match extension {
        ".mjs" => "module",
        ".cjs" => "commonjs",
        _ => "unambiguous",
    };
    json!({
        "attachComment": false,
        "sourceFilename": display,
        "sourceType": source_type,
        "plugins": plugins(extension == ".jsx" || extension == ".tsx", extension == ".ts" || extension == ".tsx"),
    })
}

/// `/^(?:(?:application|text)\/(?:x-)?(?:java|ecma)script|text\/(?:javascript1\.[0-5]|jscript|livescript))$/u`.
fn native_javascript(kind: &str) -> bool {
    if kind.is_empty() {
        return true;
    }
    let rest = kind
        .strip_prefix("application/")
        .or_else(|| kind.strip_prefix("text/"));
    if let Some(rest) = rest {
        let rest = rest.strip_prefix("x-").unwrap_or(rest);
        if rest == "javascript" || rest == "ecmascript" {
            return true;
        }
    }
    if let Some(rest) = kind.strip_prefix("text/") {
        if rest == "jscript" || rest == "livescript" {
            return true;
        }
        if let Some(v) = rest.strip_prefix("javascript1.") {
            return v.len() == 1 && ('0'..='5').contains(&v.chars().next().unwrap_or('x'));
        }
    }
    false
}

/// `scriptParserOptions(type, location)`; `None` for a script type that is not parsed.
fn script_options(kind: &str, start: Option<(usize, f64, f64)>) -> Option<Value> {
    let kind = js_lower(&js_trim(kind.split(';').next().unwrap_or_default()));
    let native = native_javascript(&kind);
    let babel = kind == "text/babel";
    let jsx = kind == "text/jsx" || kind == "application/jsx";
    let typescript = kind == "text/typescript" || kind == "application/typescript";
    if kind != "module" && !native && !babel && !jsx && !typescript {
        return None;
    }
    let source_type = if kind == "module" {
        "module"
    } else if native {
        "script"
    } else {
        "unambiguous"
    };
    let mut options = json!({
        "attachComment": false,
        "sourceType": source_type,
        "sourceFilename": "inline-script",
        "plugins": plugins(babel || jsx, babel || typescript),
    });
    if let (Some((offset, line, col)), Some(map)) = (start, options.as_object_mut()) {
        map.insert("startIndex".into(), json!(offset));
        map.insert("startLine".into(), json!(line));
        map.insert("startColumn".into(), json!((col - 1.0).max(0.0)));
    }
    Some(options)
}

enum Parsed {
    Ok,
    Syntax(Diagnostic),
    Incomplete(Diagnostic),
}

fn parse_javascript(
    oracle: &mut dyn Oracle,
    text: &str,
    file: &str,
    source: &'static str,
    options: &Value,
) -> Result<Parsed, String> {
    Ok(match oracle.babel(text, options)? {
        Babel::Ok => Parsed::Ok,
        Babel::Error {
            loc: Some((line, column)),
            reason_code,
            message,
        } => Parsed::Syntax(Diagnostic {
            code: stable_code("JS", reason_code.as_deref()),
            file: file.to_owned(),
            line: Some(line),
            column: Some(column + 1.0),
            message,
            source,
        }),
        Babel::Error { loc: None, .. } | Babel::Other => Parsed::Incomplete(Diagnostic::file(
            "CHECKER_ERROR",
            file,
            "JavaScript parser could not inspect this source.",
        )),
    })
}

/// `inspectHtml(html, file)`: the fatal parse errors, then each inline script's first error.
fn inspect_html(
    oracle: &mut dyn Oracle,
    html: &str,
    file: &str,
) -> Result<(Vec<Diagnostic>, Vec<Diagnostic>), String> {
    let mut syntax = Vec::new();
    let mut incomplete = Vec::new();
    let HtmlScan::Read { errors, scripts } = oracle.html(html)? else {
        incomplete.push(Diagnostic::file(
            "CHECKER_ERROR",
            file,
            "HTML parser could not inspect this source.",
        ));
        return Ok((syntax, incomplete));
    };
    for error in errors {
        if !FATAL_HTML.contains(&error.code.as_str()) {
            continue;
        }
        syntax.push(Diagnostic {
            code: stable_code("HTML", Some(&error.code)),
            file: file.to_owned(),
            line: error.line.filter(|v| v.is_finite()),
            column: error.col.filter(|v| v.is_finite()),
            message: format!("HTML parser reported {}.", error.code),
            source: "html",
        });
    }
    let text = units(html);
    for script in scripts {
        if script.src {
            continue;
        }
        let (Some(start), Some(end)) = (script.start_tag, script.end_tag) else {
            continue;
        };
        let Some(mut options) =
            script_options(script.kind.as_deref().unwrap_or_default(), Some(start))
        else {
            continue;
        };
        let body = String::from_utf16_lossy(text.get(start.0..end).unwrap_or_default());
        if js_trim(&body).is_empty() {
            continue;
        }
        if let Some(map) = options.as_object_mut() {
            map.insert("sourceFilename".into(), json!(file));
        }
        match parse_javascript(oracle, &body, file, "inline_script", &options)? {
            Parsed::Ok => {}
            Parsed::Syntax(d) => syntax.push(d),
            Parsed::Incomplete(d) => incomplete.push(d),
        }
    }
    Ok((syntax, incomplete))
}

fn hash_marker(hash: &mut Sha256, file: &str, marker: &str) {
    hash.update(format!("file\0{file}\0{marker}\0").as_bytes());
}

fn digest(hash: Sha256) -> String {
    let bytes = hash.finalize();
    let mut out = String::from("sha256:");
    for b in bytes {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

/// What the check reads: the project, the entry, the related code files, and staged contents.
pub(crate) struct CheckInput<'a> {
    pub project_root: &'a Path,
    pub entry_file: Option<&'a str>,
    pub related_paths: &'a [String],
    pub overrides: &'a [(String, String)],
}

/// `checkDeliverableSyntax(input)`.
pub(crate) fn check(
    oracle: &mut dyn Oracle,
    input: &CheckInput<'_>,
) -> Result<CheckResult, String> {
    let entry = js_trim(input.entry_file.unwrap_or_default());
    let web = |ext: &str| HTML.contains(&ext) || CODE.contains(&ext);
    if entry.is_empty() || !web(extension_of(&entry).as_str()) {
        return Ok(CheckResult {
            status: "skipped",
            reason: Some("non_web_deliverable"),
            candidate_hash: None,
            checked_files: Vec::new(),
            diagnostics: Vec::new(),
        });
    }
    let root = resolve(Path::new("/"), &input.project_root.to_string_lossy());
    // selectCandidates: a Map keyed by display path (outside paths apart), then sorted.
    let mut selected: Vec<(String, Candidate)> = Vec::new();
    let mut add = |file: &str| {
        let candidate = candidate_for(&root, file);
        let key = if candidate.absolute.is_none() {
            format!("outside:{}", candidate.display)
        } else {
            candidate.display.clone()
        };
        match selected.iter_mut().find(|(k, _)| *k == key) {
            Some(slot) => slot.1 = candidate,
            None => selected.push((key, candidate)),
        }
    };
    add(&entry);
    for related in input.related_paths {
        if CODE.contains(&extension_of(related).as_str()) {
            add(related);
        }
    }
    let mut candidates: Vec<Candidate> = selected.into_iter().map(|(_, c)| c).collect();
    candidates.sort_by(|a, b| utf16_cmp(&a.display, &b.display));

    let mut hash = Sha256::new();
    hash.update(format!("{CHECKER}\0").as_bytes());
    let mut checked = Vec::new();
    let mut syntax = Vec::new();
    let mut incomplete: Vec<(&'static str, Diagnostic)> = Vec::new();
    let entry_display = candidate_for(&root, &entry).display;
    if candidates.len() > MAX_FILES {
        for c in &candidates {
            hash_marker(&mut hash, &c.display, "file-limit-exceeded");
        }
        return Ok(CheckResult {
            status: "incomplete",
            reason: Some("limit_exceeded"),
            candidate_hash: Some(digest(hash)),
            checked_files: checked,
            diagnostics: vec![Diagnostic::file(
                "FILE_LIMIT_EXCEEDED",
                &entry_display,
                &format!("Candidate contains more than {MAX_FILES} syntax-checkable files."),
            )],
        });
    }
    let Ok(root_real) = std::fs::canonicalize(&root) else {
        for c in &candidates {
            hash_marker(&mut hash, &c.display, "project-root-unreadable");
        }
        return Ok(CheckResult {
            status: "incomplete",
            reason: Some("file_unreadable"),
            candidate_hash: Some(digest(hash)),
            checked_files: checked,
            diagnostics: vec![Diagnostic::file(
                "PROJECT_ROOT_UNREADABLE",
                &entry_display,
                "Project root could not be read.",
            )],
        });
    };
    let mut total: u64 = 0;
    let unreadable = |hash: &mut Sha256, display: &str| {
        hash_marker(hash, display, "unreadable");
        (
            "file_unreadable",
            Diagnostic::file("FILE_UNREADABLE", display, "Source file could not be read."),
        )
    };
    let too_large = |hash: &mut Sha256, display: &str, size: u64, total: u64| {
        hash_marker(hash, display, &format!("too-large:{size}"));
        let message = if size > MAX_BYTES_PER_FILE {
            format!("Source file exceeds the {MAX_BYTES_PER_FILE}-byte per-file limit.")
        } else {
            let _ = total;
            format!("Candidate exceeds the {MAX_TOTAL_BYTES}-byte total limit.")
        };
        (
            "limit_exceeded",
            Diagnostic::file("FILE_TOO_LARGE", display, &message),
        )
    };
    for c in &candidates {
        let Some(absolute) = &c.absolute else {
            hash_marker(&mut hash, &c.display, "outside-project");
            incomplete.push((
                "path_outside_project",
                Diagnostic::file(
                    "PATH_OUTSIDE_PROJECT",
                    &c.display,
                    "Source path is outside the project root.",
                ),
            ));
            continue;
        };
        let Ok(real) = std::fs::canonicalize(absolute) else {
            incomplete.push(unreadable(&mut hash, &c.display));
            continue;
        };
        if !is_inside(&root_real, &real) {
            hash_marker(&mut hash, &c.display, "outside-project-symlink");
            incomplete.push((
                "path_outside_project",
                Diagnostic::file(
                    "PATH_OUTSIDE_PROJECT",
                    &c.display,
                    "Source path resolves outside the project root.",
                ),
            ));
            continue;
        }
        let size = match std::fs::metadata(&real) {
            Ok(meta) if meta.is_file() => meta.len(),
            _ => {
                incomplete.push(unreadable(&mut hash, &c.display));
                continue;
            }
        };
        if size > MAX_BYTES_PER_FILE || total + size > MAX_TOTAL_BYTES {
            incomplete.push(too_large(&mut hash, &c.display, size, total));
            continue;
        }
        let content: Vec<u8> = match input.overrides.iter().find(|(f, _)| *f == c.display) {
            Some((_, text)) => text.as_bytes().to_vec(),
            None => match std::fs::read(&real) {
                Ok(bytes) => bytes,
                Err(_) => {
                    incomplete.push(unreadable(&mut hash, &c.display));
                    continue;
                }
            },
        };
        let length = content.len() as u64;
        if length > MAX_BYTES_PER_FILE || total + length > MAX_TOTAL_BYTES {
            incomplete.push(too_large(&mut hash, &c.display, length, total));
            continue;
        }
        total += length;
        hash.update(format!("file\0{}\0bytes\0{length}\0", c.display).as_bytes());
        hash.update(&content);
        hash.update(b"\0");
        checked.push(c.display.clone());
        let text = String::from_utf8_lossy(&content).into_owned();
        if HTML.contains(&c.extension.as_str()) {
            let (found, failed) = inspect_html(oracle, &text, &c.display)?;
            syntax.extend(found);
            incomplete.extend(failed.into_iter().map(|d| ("checker_error", d)));
        } else {
            match parse_javascript(
                oracle,
                &text,
                &c.display,
                "file",
                &file_options(&c.display, &c.extension),
            )? {
                Parsed::Ok => {}
                Parsed::Syntax(d) => syntax.push(d),
                Parsed::Incomplete(d) => incomplete.push(("checker_error", d)),
            }
        }
    }
    let candidate_hash = Some(digest(hash));
    if !syntax.is_empty() {
        syntax.extend(incomplete.into_iter().map(|(_, d)| d));
        return Ok(CheckResult {
            status: "repairable",
            reason: None,
            candidate_hash,
            checked_files: checked,
            diagnostics: syntax,
        });
    }
    if let Some((reason, _)) = incomplete.first() {
        return Ok(CheckResult {
            status: "incomplete",
            reason: Some(reason),
            candidate_hash,
            checked_files: checked,
            diagnostics: incomplete.into_iter().map(|(_, d)| d).collect(),
        });
    }
    Ok(CheckResult {
        status: "pass",
        reason: None,
        candidate_hash,
        checked_files: checked,
        diagnostics: Vec::new(),
    })
}

/// The scripts of a page (`inlineScriptSegment`): the body that holds `offset`.
pub(crate) fn script_segment(
    oracle: &mut dyn Oracle,
    source: &str,
    offset: Option<usize>,
) -> Result<Option<(usize, usize)>, String> {
    let Some(offset) = offset else {
        return Ok(None);
    };
    let HtmlScan::Read { scripts, .. } = oracle.html(source)? else {
        return Err("cheerio threw while locating a script".to_owned());
    };
    for script in scripts {
        let (Some((start, _, _)), Some(end)) = (script.start_tag, script.end_tag) else {
            continue;
        };
        if offset >= start && offset <= end {
            return Ok(Some((start, end)));
        }
    }
    Ok(None)
}
