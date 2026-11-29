//! Takes the designs out of a model reply (RA-D4: one fenced `html` block per frame).
//!
//! A block that loads anything over the network is rejected with a reason. This
//! check is hygiene, not the security boundary: it reads markup and CSS, not what
//! a script does at run time. The sandboxed iframe and the frame route's Content
//! Security Policy (RA-3) are what enforce "no network".

/// A block that was not accepted, and why.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RejectedBlock {
    pub html: String,
    pub reason: String,
}

/// Every fenced `html` block of a reply, in order, split by verdict.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Extraction {
    pub blocks: Vec<String>,
    pub rejected: Vec<RejectedBlock>,
}

/// The accepted blocks only; use [`extract_html`] to also get the reasons.
pub fn extract_html_blocks(text: &str) -> Vec<String> {
    extract_html(text).blocks
}

pub fn extract_html(text: &str) -> Extraction {
    let mut found = Extraction::default();
    let mut open: Option<Fence> = None;
    for line in text.split('\n') {
        let line = line.strip_suffix('\r').unwrap_or(line);
        match &mut open {
            None => open = Fence::opening(line),
            Some(fence) if fence.is_closed_by(line) => {
                if let Some(fence) = open.take().filter(|fence| fence.is_html) {
                    found.judge(fence.lines.join("\n"));
                }
            }
            Some(fence) => {
                if fence.is_html {
                    fence.lines.push(dedent(line, fence.indent));
                }
            }
        }
    }
    if let Some(fence) = open.filter(|fence| fence.is_html) {
        found.reject(
            fence.lines.join("\n"),
            "the html block is not closed".into(),
        );
    }
    found
}

impl Extraction {
    fn judge(&mut self, html: String) {
        if html.trim().is_empty() {
            self.reject(html, "the html block is empty".into());
        } else if let Some(reason) = remote_load(&html, 0) {
            self.reject(html, reason);
        } else {
            self.blocks.push(html);
        }
    }

    fn reject(&mut self, html: String, reason: String) {
        self.rejected.push(RejectedBlock { html, reason });
    }
}

/// An open Markdown code fence.
struct Fence<'a> {
    mark: char,
    length: usize,
    indent: usize,
    is_html: bool,
    lines: Vec<&'a str>,
}

/// A line's leading run of backticks or tildes (three or more), and what follows.
fn fence_run(line: &str) -> Option<(char, usize, &str)> {
    let line = line.trim_start();
    let mark = line.chars().next().filter(|c| matches!(c, '`' | '~'))?;
    let length = line.chars().take_while(|c| *c == mark).count();
    (length >= 3).then(|| (mark, length, &line[length..]))
}

impl<'a> Fence<'a> {
    fn opening(line: &str) -> Option<Self> {
        let (mark, length, info) = fence_run(line)?;
        // ```` ```a``` ```` is inline code, not a fence.
        if mark == '`' && info.contains('`') {
            return None;
        }
        let language = info.split_whitespace().next().unwrap_or_default();
        Some(Self {
            mark,
            length,
            indent: line.len() - line.trim_start().len(),
            is_html: language.eq_ignore_ascii_case("html"),
            lines: Vec::new(),
        })
    }

    fn is_closed_by(&self, line: &str) -> bool {
        fence_run(line).is_some_and(|(mark, length, rest)| {
            mark == self.mark && length >= self.length && rest.trim().is_empty()
        })
    }
}

/// Removes up to `indent` leading white-space bytes.
fn dedent(line: &str, indent: usize) -> &str {
    let spaces = line
        .bytes()
        .take(indent)
        .take_while(|b| matches!(b, b' ' | b'\t'))
        .count();
    &line[spaces..]
}

/// How deep `srcdoc` documents are followed.
const MAX_DEPTH: u8 = 3;

/// Why this document would load something remote, if it would.
fn remote_load(html: &str, depth: u8) -> Option<String> {
    // Same byte positions as `html`, for case-blind searches.
    let lower = html.to_ascii_lowercase();
    let mut at = 0;
    while let Some(found) = html[at..].find('<') {
        let start = at + found;
        if html[start..].starts_with("<!--") {
            at = match html[start + 4..].find("-->") {
                Some(end) => start + 4 + end + 3,
                None => html.len(),
            };
            continue;
        }
        if !html[start + 1..].starts_with(|c: char| c.is_ascii_alphabetic()) {
            at = start + 1;
            continue;
        }
        let tag = Tag::read(html, start + 1);
        if let Some(reason) = tag.remote_load(depth) {
            return Some(reason);
        }
        at = tag.end;
        // Inside these, `<` does not start a tag.
        if matches!(tag.name.as_str(), "script" | "style" | "textarea" | "title") {
            let close = format!("</{}", tag.name);
            let end = lower[at..]
                .find(&close)
                .map_or(html.len(), |found| at + found);
            if tag.name == "style"
                && let Some(url) = remote_css(&html[at..end])
            {
                return Some(format!("a <style> block loads {url}"));
            }
            at = end;
        }
    }
    None
}

/// A start tag: lower-case names, decoded values.
struct Tag {
    name: String,
    attributes: Vec<(String, String)>,
    /// Byte position after the tag.
    end: usize,
}

impl Tag {
    /// Reads the tag whose name starts at `from`. All the delimiters are ASCII, so
    /// every slice falls on a character boundary.
    fn read(html: &str, from: usize) -> Self {
        let bytes = html.as_bytes();
        let skip = |mut at: usize, wanted: fn(u8) -> bool| {
            while at < bytes.len() && wanted(bytes[at]) {
                at += 1;
            }
            at
        };
        let space = |b: u8| b.is_ascii_whitespace();
        let in_name = |b: u8| !b.is_ascii_whitespace() && !matches!(b, b'/' | b'>');
        let mut at = skip(from, in_name);
        let name = html[from..at].to_ascii_lowercase();
        let mut attributes = Vec::new();
        loop {
            at = skip(at, |b| b.is_ascii_whitespace() || b == b'/');
            if at >= bytes.len() {
                break;
            }
            if bytes[at] == b'>' {
                at += 1;
                break;
            }
            let start = at;
            // The first byte belongs to the name even if it is `=`.
            at = skip(at + 1, |b| {
                !b.is_ascii_whitespace() && !matches!(b, b'/' | b'>' | b'=')
            });
            // `at` may sit inside a multi-byte character only if that byte matched
            // no delimiter, and then `skip` has already moved past it.
            let key = html[start..at].to_ascii_lowercase();
            at = skip(at, space);
            let mut value = String::new();
            if bytes.get(at) == Some(&b'=') {
                at = skip(at + 1, space);
                match bytes.get(at) {
                    Some(&quote @ (b'"' | b'\'')) => {
                        let from = at + 1;
                        let end = html[from..]
                            .find(quote as char)
                            .map_or(html.len(), |found| from + found);
                        value = decode_entities(&html[from..end]);
                        at = (end + 1).min(html.len());
                    }
                    _ => {
                        let from = at;
                        at = skip(at, |b| !b.is_ascii_whitespace() && b != b'>');
                        value = decode_entities(&html[from..at]);
                    }
                }
            }
            attributes.push((key, value));
        }
        Self {
            name,
            attributes,
            end: at,
        }
    }

    fn value(&self, key: &str) -> Option<&str> {
        self.attributes
            .iter()
            .find(|(name, _)| name == key)
            .map(|(_, value)| value.as_str())
    }

    fn remote_load(&self, depth: u8) -> Option<String> {
        let tag = &self.name;
        for (key, value) in &self.attributes {
            let url = match key.as_str() {
                "src" | "href" | "xlink:href" | "poster" | "data" | "background" | "action"
                | "formaction" | "manifest" => is_remote(value).then(|| value.trim().to_string()),
                "srcset" | "imagesrcset" => value
                    .split(',')
                    .filter_map(|entry| entry.split_whitespace().next())
                    .find(|url| is_remote(url))
                    .map(String::from),
                "style" => remote_css(value),
                "srcdoc" if depth < MAX_DEPTH => {
                    if let Some(reason) = remote_load(value, depth + 1) {
                        return Some(format!("inside <{tag} srcdoc>: {reason}"));
                    }
                    None
                }
                "srcdoc" => return Some("srcdoc documents are nested too deeply".into()),
                _ => None,
            };
            if let Some(url) = url {
                return Some(format!("<{tag} {key}> loads {url}"));
            }
        }
        let refreshes = tag == "meta"
            && self
                .value("http-equiv")
                .is_some_and(|v| v.trim().eq_ignore_ascii_case("refresh"));
        if refreshes {
            let content = self.value("content")?;
            let at = content.to_ascii_lowercase().find("url=")? + 4;
            let url = content[at..].trim().trim_matches(['"', '\'']);
            return is_remote(url).then(|| format!("<meta refresh> loads {url}"));
        }
        None
    }
}

/// Reads a URL the way a browser does: tabs and newlines vanish, leading space is
/// dropped and `\` counts as `/`.
fn is_remote(url: &str) -> bool {
    let url: String = url
        .chars()
        .filter(|c| !matches!(c, '\t' | '\n' | '\r'))
        .map(|c| {
            if c == '\\' {
                '/'
            } else {
                c.to_ascii_lowercase()
            }
        })
        .collect();
    let url = url.trim_start_matches(|c: char| c <= ' ');
    ["http:", "https:", "//"]
        .iter()
        .any(|start| url.starts_with(start))
}

/// The first remote `url(...)` or `@import "..."` in a stylesheet.
fn remote_css(css: &str) -> Option<String> {
    let mut clean = String::with_capacity(css.len());
    let mut rest = css;
    while let Some(start) = rest.find("/*") {
        clean.push_str(&rest[..start]);
        clean.push(' ');
        rest = match rest[start + 2..].find("*/") {
            Some(end) => &rest[start + 2 + end + 2..],
            None => "",
        };
    }
    clean.push_str(rest);
    let lower = clean.to_ascii_lowercase();
    for (opener, closers) in [("url(", &[')'][..]), ("@import", &[';', '\n'][..])] {
        for (at, _) in lower.match_indices(opener) {
            let after = clean[at + opener.len()..].trim_start();
            let value = match after.chars().next() {
                Some(quote @ ('"' | '\'')) => after[1..].split(quote).next(),
                _ => after.split(closers).next(),
            };
            if let Some(url) = value.filter(|url| is_remote(url)) {
                return Some(url.trim().to_string());
            }
        }
    }
    None
}

/// Decodes the character references that can disguise a URL.
fn decode_entities(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    let mut rest = value;
    while let Some(start) = rest.find('&') {
        out.push_str(&rest[..start]);
        rest = &rest[start..];
        match reference(rest) {
            Some((c, used)) => {
                out.push(c);
                rest = &rest[used..];
            }
            None => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

/// The reference at the start of `text`: its character and its length in bytes.
fn reference(text: &str) -> Option<(char, usize)> {
    if let Some(number) = text.strip_prefix("&#") {
        let (digits, radix, prefix) = match number.strip_prefix(['x', 'X']) {
            Some(hex) => (hex, 16, 3),
            None => (number, 10, 2),
        };
        let length = digits.chars().take_while(|c| c.is_digit(radix)).count();
        let code = u32::from_str_radix(&digits[..length], radix).ok()?;
        let semicolon = usize::from(digits[length..].starts_with(';'));
        return Some((char::from_u32(code)?, prefix + length + semicolon));
    }
    [
        ("&amp;", '&'),
        ("&quot;", '"'),
        ("&apos;", '\''),
        ("&colon;", ':'),
        ("&sol;", '/'),
        ("&bsol;", '\\'),
        ("&Tab;", '\t'),
        ("&NewLine;", '\n'),
    ]
    .iter()
    .find(|(name, _)| text.starts_with(name))
    .map(|(name, c)| (*c, name.len()))
}
