//! Where a real tag starts in a page, by byte offset: the engine's own scan
//! (`packages/contracts/src/runtime/html-injection-points.ts`), rewritten in Rust. A tag written
//! inside a comment, a script string, an attribute, a template or foreign content is not a boundary
//! of the document. Every byte compared is ASCII, so offsets always fall on character boundaries.

use std::sync::LazyLock;

use regex::Regex;

/// JavaScript's `\s`, for use inside a character class.
pub(super) const JS_SPACE: &str = r"\t\n\x0B\x0C\r \x{a0}\x{1680}\x{2000}-\x{200a}\x{2028}\x{2029}\x{202f}\x{205f}\x{3000}\x{feff}";

/// A tag the injectors look for: its name, bounded.
#[derive(Clone, Copy)]
pub(super) enum Tag {
    HtmlOpen,
    HeadOpen,
    HeadClose,
    BodyOpen,
    BodyClose,
    BaseOpen,
    TitleOpen,
}

impl Tag {
    /// Whether the lowercased page, from a `<`, starts with this tag.
    fn starts(self, lower: &[u8]) -> bool {
        let (name, solidus): (&[u8], bool) = match self {
            Tag::HtmlOpen => (b"<html", true),
            Tag::HeadOpen => (b"<head", true),
            Tag::HeadClose => (b"</head", false),
            Tag::BodyOpen => (b"<body", true),
            Tag::BodyClose => (b"</body", false),
            Tag::BaseOpen => (b"<base", true),
            Tag::TitleOpen => (b"<title", false),
        };
        lower.starts_with(name)
            && lower
                .get(name.len())
                .is_some_and(|&c| is_space(c) || c == b'>' || (solidus && c == b'/'))
    }
}

/// Elements whose content the parser reads as text.
const RAW_TEXT: [&[u8]; 10] = [
    b"script",
    b"style",
    b"textarea",
    b"title",
    b"iframe",
    b"noembed",
    b"noframes",
    b"noscript",
    b"plaintext",
    b"xmp",
];
const VOID: [&str; 13] = [
    "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track",
    "wbr",
];
/// Start tags that close an open `<select>` everywhere.
const SELECT_CLOSING: [&str; 3] = ["input", "keygen", "textarea"];
/// Start tags that close it only inside a table, which a linear scan cannot settle.
const SELECT_IN_TABLE_CLOSING: [&str; 8] = [
    "caption", "table", "tbody", "tfoot", "thead", "tr", "td", "th",
];
/// SVG elements whose children are HTML again.
const HTML_INTEGRATION: [&str; 3] = ["foreignobject", "desc", "title"];
const MATHML_TEXT_INTEGRATION: [&str; 5] = ["mi", "mo", "mn", "ms", "mtext"];
const MATHML_TEXT_EXCEPTIONS: [&str; 2] = ["mglyph", "malignmark"];
/// Start tags that end foreign content.
const BREAKOUT: [&str; 44] = [
    "b",
    "big",
    "blockquote",
    "body",
    "br",
    "center",
    "code",
    "dd",
    "div",
    "dl",
    "dt",
    "em",
    "embed",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "head",
    "hr",
    "i",
    "img",
    "li",
    "listing",
    "menu",
    "meta",
    "nobr",
    "ol",
    "p",
    "pre",
    "ruby",
    "s",
    "small",
    "span",
    "strong",
    "strike",
    "sub",
    "sup",
    "table",
    "tt",
    "u",
    "ul",
    "var",
];

/// HTML's own white space: tab, line feed, form feed, carriage return, space.
fn is_space(c: u8) -> bool {
    matches!(c, 9 | 10 | 12 | 13 | 32)
}

/// What ends an end-tag name.
fn ends_name(c: Option<&u8>) -> bool {
    c.is_some_and(|&c| is_space(c) || c == b'/' || c == b'>')
}

fn from(bytes: &[u8], at: usize) -> &[u8] {
    bytes.get(at..).unwrap_or_default()
}

fn find(bytes: &[u8], needle: &[u8], at: usize) -> Option<usize> {
    from(bytes, at)
        .windows(needle.len())
        .position(|w| w == needle)
        .map(|found| found + at)
}

/// Just past the comment whose `<!--` is at `start`.
fn end_of_comment(page: &[u8], start: usize) -> Option<usize> {
    let mut i = start + 4;
    if from(page, i).starts_with(b">") {
        return Some(i + 1);
    }
    if from(page, i).starts_with(b"->") {
        return Some(i + 2);
    }
    while i < page.len() {
        let dash = find(page, b"--", i)?;
        let mut j = dash;
        while page.get(j) == Some(&b'-') {
            j += 1;
        }
        if from(page, j).starts_with(b">") {
            return Some(j + 1);
        }
        if from(page, j).starts_with(b"!>") {
            return Some(j + 2);
        }
        i = if j > dash { j } else { dash + 2 };
    }
    None
}

/// One walk of a tag in the tokenizer's states: where its `>` is, and what it carries.
struct Scanned<'a> {
    end: usize,
    self_closing: bool,
    attrs: Vec<(String, &'a str)>,
}

fn scan_tag(page: &str, start: usize) -> Option<Scanned<'_>> {
    let b = page.as_bytes();
    let at = |i: usize| b.get(i).copied();
    let text = |a: usize, z: usize| page.get(a..z).unwrap_or_default();
    let mut attrs: Vec<(String, &str)> = Vec::new();
    let mut i = start;
    let mut self_closing = false;
    while let Some(c) = at(i) {
        if is_space(c) {
            self_closing = false;
            i += 1;
            continue;
        }
        if c == b'/' {
            self_closing = true;
            i += 1;
            continue;
        }
        if c == b'>' {
            return Some(Scanned {
                end: i,
                self_closing,
                attrs,
            });
        }
        self_closing = false;
        let name_start = i;
        // An `=` where a name should start is the name's first character.
        if c == b'=' {
            i += 1;
        }
        while at(i).is_some_and(|c| !(is_space(c) || matches!(c, b'/' | b'=' | b'>'))) {
            i += 1;
        }
        let name = text(name_start, i)
            .to_ascii_lowercase()
            .replace('\0', "\u{fffd}");
        while at(i).is_some_and(is_space) {
            i += 1;
        }
        at(i)?;
        let mut value = "";
        if at(i) == Some(b'=') {
            i += 1;
            while at(i).is_some_and(is_space) {
                i += 1;
            }
            match at(i)? {
                quote @ (b'"' | b'\'') => {
                    let close = find(b, &[quote], i + 1)?;
                    value = text(i + 1, close);
                    i = close + 1;
                }
                b'>' => {
                    keep(&mut attrs, name, "");
                    return Some(Scanned {
                        end: i,
                        self_closing: false,
                        attrs,
                    });
                }
                _ => {
                    let value_start = i;
                    while at(i).is_some_and(|c| !(is_space(c) || c == b'>')) {
                        i += 1;
                    }
                    value = text(value_start, i);
                }
            }
        }
        keep(&mut attrs, name, value);
    }
    None
}

/// Every attribute is kept in order; the first of a name wins, so a reader takes that one.
fn keep<'a>(attrs: &mut Vec<(String, &'a str)>, name: String, value: &'a str) {
    if !name.is_empty() {
        attrs.push((name, value));
    }
}

/// The offset of the `>` that closes the tag starting at `start`.
pub(super) fn end_of_tag(page: &str, start: usize) -> Option<usize> {
    scan_tag(page, start).map(|tag| tag.end)
}

/// The end tag that closes a raw-text element.
fn raw_text_close(lower: &[u8], name: &[u8], start: usize) -> Option<usize> {
    if name == b"plaintext" {
        return None;
    }
    if name == b"script" {
        return script_close(lower, start);
    }
    let needle = [b"</", name].concat();
    let mut at = find(lower, &needle, start);
    while let Some(i) = at {
        if ends_name(lower.get(i + needle.len())) {
            return Some(i);
        }
        at = find(lower, &needle, i + needle.len());
    }
    None
}

/// `</script` with the escape states of script data.
fn script_close(lower: &[u8], start: usize) -> Option<usize> {
    let mut i = start;
    let (mut escaped, mut double) = (false, false);
    while i < lower.len() {
        let rest = from(lower, i);
        if !escaped && rest.starts_with(b"<!--") {
            escaped = true;
            i += 4;
            continue;
        }
        if escaped && rest.starts_with(b"-->") {
            (escaped, double) = (false, false);
            i += 3;
            continue;
        }
        if escaped && !double && rest.starts_with(b"<script") && ends_name(rest.get(7)) {
            double = true;
            i += 7;
            continue;
        }
        if rest.starts_with(b"</script") && ends_name(rest.get(8)) {
            if !double {
                return Some(i);
            }
            double = false;
            i += 8;
            continue;
        }
        i += 1;
    }
    None
}

/// The in-select insertion mode.
#[derive(Default)]
struct SelectMode {
    in_select: bool,
    tables: usize,
}

impl SelectMode {
    /// Take in one tag; false when only table scope could settle what it does.
    fn observe(&mut self, name: &str, end_tag: bool, self_closing: bool) -> bool {
        let was = self.in_select;
        let tables_before = self.tables;
        let mut settled = true;
        if name == "select" {
            self.in_select = !end_tag && !self.in_select;
        } else if self.in_select && !end_tag && SELECT_CLOSING.contains(&name) {
            self.in_select = false;
        } else if self.in_select && tables_before > 0 && SELECT_IN_TABLE_CLOSING.contains(&name) {
            settled = false;
        }
        if !(was && tables_before == 0) && name == "table" {
            if !end_tag && !self_closing {
                self.tables += 1;
            } else if end_tag {
                self.tables = self.tables.saturating_sub(1);
            }
        }
        settled
    }
}

/// A tag that starts at a `<`.
struct Open<'a> {
    end_tag: bool,
    name: String,
    tag: Scanned<'a>,
}

/// What a `<` that is no comment or declaration begins.
enum Token<'a> {
    /// A `<` that is ordinary text.
    Text,
    Tag(Open<'a>),
    /// Something that never ends and swallows the rest of the page.
    Unended,
}

/// The name of the start or end tag at `i`: `</?[a-z][^space/>]*`.
fn tag_name(b: &[u8], i: usize) -> Option<(bool, usize, usize)> {
    let end_tag = b.get(i + 1) == Some(&b'/');
    let start = i + 1 + usize::from(end_tag);
    if !b.get(start)?.is_ascii_alphabetic() {
        return None;
    }
    let mut end = start;
    while b
        .get(end)
        .is_some_and(|&c| !(is_space(c) || c == b'/' || c == b'>'))
    {
        end += 1;
    }
    Some((end_tag, start, end))
}

/// Comments and declarations at `i`.
fn declaration(b: &[u8], i: usize) -> Option<Option<usize>> {
    let rest = from(b, i);
    if rest.starts_with(b"<!--") {
        return Some(end_of_comment(b, i));
    }
    let bogus_end = rest.starts_with(b"</") && !rest.get(2).is_some_and(u8::is_ascii_alphabetic);
    if bogus_end || rest.starts_with(b"<!") || rest.starts_with(b"<?") {
        return Some(find(b, b">", i + 2).map(|end| end + 1));
    }
    None
}

fn open_tag(page: &str, i: usize) -> Token<'_> {
    let Some((end_tag, start, end)) = tag_name(page.as_bytes(), i) else {
        return Token::Text;
    };
    let Some(tag) = scan_tag(page, end) else {
        return Token::Unended;
    };
    Token::Tag(Open {
        end_tag,
        name: page.get(start..end).unwrap_or_default().to_lowercase(),
        tag,
    })
}

/// Just past the `</template>` that closes the template opened before `start`.
fn skip_template(page: &str, lower: &[u8], start: usize) -> Option<usize> {
    let b = page.as_bytes();
    // One select mode per open template.
    let mut modes = vec![SelectMode::default()];
    let mut i = start;
    while i < b.len() && !modes.is_empty() {
        if b.get(i) != Some(&b'<') {
            i += 1;
            continue;
        }
        if let Some(end) = declaration(b, i) {
            i = end?;
            continue;
        }
        let open = match open_tag(page, i) {
            Token::Tag(open) => open,
            Token::Text => {
                i += 1;
                continue;
            }
            Token::Unended => return None,
        };
        let (name, end) = (open.name.as_str(), open.tag.end);
        let mode = modes.last_mut()?;
        if !mode.observe(name, open.end_tag, open.tag.self_closing) {
            return None;
        }
        let in_select = mode.in_select;
        if !open.end_tag && RAW_TEXT.contains(&name.as_bytes()) {
            i = raw_text_close(lower, name.as_bytes(), end + 1)?;
            continue;
        }
        if !open.end_tag && !in_select && matches!(name, "svg" | "math") && !open.tag.self_closing {
            i = skip_foreign(page, lower, name, end + 1, &mut false)?;
            continue;
        }
        if name == "template" {
            if open.end_tag {
                modes.pop();
                if modes.is_empty() {
                    return Some(end + 1);
                }
            } else if !open.tag.self_closing {
                modes.push(SelectMode::default());
            }
        }
        i = end + 1;
    }
    None
}

#[derive(Clone, Copy, PartialEq)]
enum Space {
    Html,
    Svg,
    Math,
}

/// An open element inside foreign content.
struct Frame {
    name: String,
    /// The namespace its children are read in.
    children: Space,
    math_text: bool,
    html_template: bool,
}

/// A value with its character references resolved, as far as an encoding name needs.
fn decode_attribute(value: &str) -> String {
    static REFERENCE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"&(?:#([0-9]+);?|#[xX]([0-9a-fA-F]+);?|([a-zA-Z][a-zA-Z0-9]*);)")
            .expect("a fixed pattern")
    });
    REFERENCE
        .replace_all(value, |found: &regex::Captures<'_>| {
            let number = |digits: &str, base: u32| {
                digits.chars().fold(0_u32, |n, d| {
                    n.saturating_mul(base)
                        .saturating_add(d.to_digit(base).unwrap_or(0))
                })
            };
            let code = found
                .get(1)
                .map(|d| number(d.as_str(), 10))
                .or_else(|| found.get(2).map(|d| number(d.as_str(), 16)));
            match code {
                Some(code) => char::from_u32(code)
                    .filter(|&c| c != '\0')
                    .unwrap_or('\u{fffd}')
                    .to_string(),
                None => match found.get(3).map(|n| n.as_str()) {
                    Some("sol") => "/".to_owned(),
                    Some("plus") => "+".to_owned(),
                    Some("period") => ".".to_owned(),
                    _ => found.get(0).map_or("", |w| w.as_str()).to_owned(),
                },
            }
        })
        .into_owned()
}

fn child_space(name: &str, own: Space, attrs: &[(String, &str)]) -> Space {
    if own == Space::Svg && HTML_INTEGRATION.contains(&name) {
        return Space::Html;
    }
    if own == Space::Math {
        if MATHML_TEXT_INTEGRATION.contains(&name) {
            return Space::Html;
        }
        let encoding = attrs.iter().find(|(n, _)| n == "encoding");
        let html_encoding = encoding.is_some_and(|(_, value)| {
            matches!(
                decode_attribute(value).to_ascii_lowercase().as_str(),
                "text/html" | "application/xhtml+xml"
            )
        });
        if name == "annotation-xml" && html_encoding {
            return Space::Html;
        }
    }
    own
}

/// Just past the end of the `<svg>` or `<math>` opened before `start`. `base` is set when an HTML
/// `<base>` stands inside it, where the parser is back in HTML and outside any template.
fn skip_foreign(
    page: &str,
    lower: &[u8],
    root: &str,
    start: usize,
    base: &mut bool,
) -> Option<usize> {
    let b = page.as_bytes();
    let root_space = if root == "svg" {
        Space::Svg
    } else {
        Space::Math
    };
    let mut stack = vec![Frame {
        name: root.to_owned(),
        children: root_space,
        math_text: false,
        html_template: false,
    }];
    let mut i = start;
    while i < b.len() && !stack.is_empty() {
        if b.get(i) != Some(&b'<') {
            i += 1;
            continue;
        }
        let current = stack.last().map_or(root_space, |f| f.children);
        // A CDATA section is text in foreign content and a bogus comment in HTML.
        let comment = from(b, i).starts_with(b"<!--");
        if !comment && current != Space::Html && from(lower, i).starts_with(b"<![cdata[") {
            i = find(b, b"]]>", i + 9)? + 3;
            continue;
        }
        if let Some(end) = declaration(b, i) {
            i = end?;
            continue;
        }
        let open = match open_tag(page, i) {
            Token::Tag(open) => open,
            Token::Text => {
                i += 1;
                continue;
            }
            Token::Unended => return None,
        };
        let (name, end) = (open.name.as_str(), open.tag.end);
        if open.end_tag {
            match stack.iter().rposition(|f| f.name == name) {
                Some(frame) => stack.truncate(frame),
                // `</p>` and `</br>` would pop foreign elements in ways this scan cannot follow.
                None if matches!(name, "p" | "br") => return None,
                None => {}
            }
            i = end + 1;
            if stack.is_empty() {
                return Some(i);
            }
            continue;
        }
        let breaks_out = if name == "font" {
            open.tag
                .attrs
                .iter()
                .any(|(n, _)| matches!(n.as_str(), "color" | "face" | "size"))
        } else {
            BREAKOUT.contains(&name)
        };
        if current != Space::Html && breaks_out {
            // The tag is read again as HTML once the foreign elements are popped.
            while stack.last().is_some_and(|f| f.children != Space::Html) {
                stack.pop();
            }
            if stack.is_empty() {
                return Some(i);
            }
            continue;
        }
        if current == Space::Html && name == "base" && !stack.iter().any(|f| f.html_template) {
            *base = true;
        }
        let void = VOID.contains(&name);
        let self_closing = open.tag.self_closing && (current != Space::Html || void);
        if !self_closing && current == Space::Html && RAW_TEXT.contains(&name.as_bytes()) {
            i = raw_text_close(lower, name.as_bytes(), end + 1)?;
            continue;
        }
        if !self_closing && !void {
            let parent = stack.last();
            let under_math_text = parent.is_some_and(|f| f.math_text);
            let own = if current == Space::Html {
                if under_math_text && MATHML_TEXT_EXCEPTIONS.contains(&name) {
                    Space::Math
                } else {
                    match name {
                        "svg" => Space::Svg,
                        "math" => Space::Math,
                        _ => Space::Html,
                    }
                }
            } else if current == Space::Math
                && name == "svg"
                && parent.is_some_and(|f| f.name == "annotation-xml")
            {
                Space::Svg
            } else {
                current
            };
            stack.push(Frame {
                name: name.to_owned(),
                children: child_space(name, own, &open.tag.attrs),
                math_text: own == Space::Math && MATHML_TEXT_INTEGRATION.contains(&name),
                html_template: own == Space::Html && name == "template",
            });
        }
        i = end + 1;
    }
    None
}

/// Walk the page tag by tag until `wanted` takes the lowercased text at a `<`.
fn walk(page: &str, wanted: impl Fn(&str) -> bool, base: &mut bool) -> Option<usize> {
    let b = page.as_bytes();
    // ASCII only, so offsets in the copy are offsets in the page.
    let lower = page.to_ascii_lowercase();
    let mut mode = SelectMode::default();
    let mut i = 0;
    while i < b.len() {
        if b.get(i) != Some(&b'<') {
            i += 1;
            continue;
        }
        if let Some(end) = declaration(b, i) {
            i = end?;
            continue;
        }
        if lower.get(i..).is_some_and(&wanted) {
            return Some(i);
        }
        let open = match open_tag(page, i) {
            Token::Tag(open) => open,
            Token::Text => {
                i += 1;
                continue;
            }
            Token::Unended => return None,
        };
        let (name, end) = (open.name.as_str(), open.tag.end);
        if !mode.observe(name, open.end_tag, open.tag.self_closing) {
            return None;
        }
        let low = lower.as_bytes();
        if !open.end_tag && RAW_TEXT.contains(&name.as_bytes()) {
            i = raw_text_close(low, name.as_bytes(), end + 1)?;
            continue;
        }
        if !open.end_tag
            && !mode.in_select
            && matches!(name, "svg" | "math")
            && !open.tag.self_closing
        {
            i = skip_foreign(page, low, name, end + 1, base)?;
            continue;
        }
        if !open.end_tag && name == "template" {
            i = skip_template(page, low, end + 1)?;
            continue;
        }
        i = end + 1;
    }
    None
}

/// The first real `tag` of the page.
pub(super) fn find_tag(page: &str, tag: Tag) -> Option<usize> {
    walk(page, |rest| tag.starts(rest.as_bytes()), &mut false)
}

/// The first real tag whose lowercased text `pattern` (anchored with `^`) matches.
pub(super) fn find_pattern(page: &str, pattern: &Regex) -> Option<usize> {
    walk(page, |rest| pattern.is_match(rest), &mut false)
}

/// Whether an HTML `<base>` stands inside some `<svg>` or `<math>` of the page.
pub(super) fn has_base_in_foreign_content(page: &str) -> bool {
    let mut base = false;
    walk(page, |_| false, &mut base);
    base
}

/// `(start, content start, content end, end)` of the first real `<title>…</title>`.
pub(super) fn title_range(page: &str) -> Option<(usize, usize, usize, usize)> {
    let start = find_tag(page, Tag::TitleOpen)?;
    let open_end = end_of_tag(page, start)?;
    let lower = page.to_ascii_lowercase();
    let content_end = raw_text_close(lower.as_bytes(), b"title", open_end + 1)?;
    let end = end_of_tag(page, content_end)?;
    Some((start, open_end + 1, content_end, end + 1))
}

/// `text` with `payload` put in at `at`.
pub(super) fn splice(text: &str, at: usize, payload: &str) -> String {
    let (before, after) = text.split_at_checked(at).unwrap_or((text, ""));
    [before, payload, after].concat()
}

/// Put `payload` at the top of the page, but behind a byte-order mark, white space, comments
/// and the doctype: anything before the doctype would turn on quirks mode.
pub(super) fn prepend_after_doctype(page: &str, payload: &str) -> String {
    let b = page.as_bytes();
    let bom = if page.starts_with('\u{feff}') { 3 } else { 0 };
    let at_top = || splice(page, bom, payload);
    let mut i = bom;
    loop {
        while b.get(i).copied().is_some_and(is_space) {
            i += 1;
        }
        let rest = from(b, i);
        let doctype = |r: &[u8]| {
            r.get(..9)
                .is_some_and(|s| s.eq_ignore_ascii_case(b"<!doctype"))
        };
        if rest.starts_with(b"<!--") {
            let Some(end) = end_of_comment(b, i) else {
                return at_top();
            };
            i = end;
            continue;
        }
        let bogus = rest.starts_with(b"<?")
            || (rest.starts_with(b"</") && !rest.get(2).is_some_and(u8::is_ascii_alphabetic))
            || (rest.starts_with(b"<!") && !doctype(rest));
        if bogus {
            let Some(end) = find(b, b">", i + 2) else {
                return at_top();
            };
            i = end + 1;
            continue;
        }
        if !doctype(rest) {
            return at_top();
        }
        return match find(b, b">", i) {
            Some(end) => splice(page, end + 1, payload),
            None => at_top(),
        };
    }
}
