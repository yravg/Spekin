//! Whether a reply holds a question form the chat can show (`emittedRenderableQuestionForm`,
//! packages/contracts/src/api/question-form-markup.ts), with what that function imports: the walker
//! that skips code and other protocol payloads (artifacts/chat-protocol-context.ts) and the check
//! for a card it recognises (artifacts/od-card.ts). Card OD-B8.
//!
//! Offsets here count bytes where the engine counts UTF-16 units; every one of them lies on a
//! character boundary, so both name the same place. Patterns spell out JavaScript's `\s`, ASCII
//! `\b` and ASCII-only `i` flag, which differ from this regex crate's defaults.

use std::sync::LazyLock;

use regex::Regex;

/// The characters JavaScript's `\s` matches and `trim` removes, as a pattern.
const SPACE: &str = r"[\t\n\x0B\x0C\r\x20\x{A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}]";

/// A pattern in which `{s}` stands for [`SPACE`].
fn pattern(source: &str) -> Regex {
    Regex::new(&source.replace("{s}", SPACE)).expect("a pattern written here is valid")
}

/// The opening marker of a form; `<ask-question>` is an accepted alias.
static FORM_OPEN: LazyLock<Regex> =
    LazyLock::new(|| pattern(r"(?i-u:<(question-form|ask-question)\b)[^>]*>"));
static CHILD_OPEN: LazyLock<Regex> =
    LazyLock::new(|| pattern(r"(?i-u:<(question-select|question-text)\b)[^>]*>"));
static OPTION: LazyLock<Regex> =
    LazyLock::new(|| pattern(r"(?i-u:<option\b)[^>]*>(?s:(.*?))(?i-u:</option){s}*>"));
static ANY_TAG: LazyLock<Regex> = LazyLock::new(|| pattern(r"<[^>]+>"));
/// A card marker as the walker finds it: a space or `>` follows the name.
static CARD_MARK: LazyLock<Regex> = LazyLock::new(|| pattern(r"(?i-u:<od-card)(?:>|{s}[^>]*>)"));
static CARD_CLOSE: LazyLock<Regex> = LazyLock::new(|| pattern(r"(?i-u:</od-card>)"));
/// A card marker as the card reader finds it: any word boundary follows the name.
static CARD_OPEN: LazyLock<Regex> = LazyLock::new(|| pattern(r"(?i-u:<od-card\b)([^>]*)>"));
static ATTRIBUTE: LazyLock<Regex> =
    LazyLock::new(|| pattern(r#"([0-9A-Za-z_]+){s}*={s}*(?:"([^"]*)"|'([^']*)')"#));
static FENCE_OPEN: LazyLock<Regex> =
    LazyLock::new(|| pattern(r"^```(?:[0-9A-Za-z_][0-9A-Za-z_+-]*)?{s}*$"));
static FENCE_CLOSE: LazyLock<Regex> = LazyLock::new(|| pattern(r"^```{s}*$"));
/// A heading or a list row.
static STANDALONE: LazyLock<Regex> =
    LazyLock::new(|| pattern(r"^(?:#{1,4}{s}+|{s}*[-*+]{s}+|{s}*[0-9]+\.{s}+)"));

fn is_space(c: char) -> bool {
    matches!(
        c,
        '\t'..='\r'
            | ' '
            | '\u{a0}'
            | '\u{1680}'
            | '\u{2000}'..='\u{200a}'
            | '\u{2028}'
            | '\u{2029}'
            | '\u{202f}'
            | '\u{205f}'
            | '\u{3000}'
            | '\u{feff}'
    )
}

fn trim(text: &str) -> &str {
    text.trim_matches(is_space)
}

/// Whether the text holds a closed form whose body the chat can render.
pub(crate) fn emitted_renderable_question_form(text: &str) -> bool {
    // Without a marker there is nothing to protect or to read.
    if !FORM_OPEN.is_match(text) {
        return false;
    }
    let protected = skip_ranges(text);
    let mut protected_index = 0;
    let mut cursor = 0;
    while cursor < text.len() {
        let Some(found) = FORM_OPEN.captures_at(text, cursor) else {
            return false;
        };
        let open = found.get_match();
        // Code and outer protocol payloads cannot ask independent questions.
        while protected
            .get(protected_index)
            .is_some_and(|&(_, end)| end <= open.start())
        {
            protected_index += 1;
        }
        if protected
            .get(protected_index)
            .is_some_and(|&(start, end)| open.start() >= start && open.start() < end)
        {
            cursor = open.end();
            continue;
        }
        let close_tag = format!("</{}>", found[1].to_ascii_lowercase());
        let Some((close_start, close_end)) = find_close_tag(text, open.end(), &close_tag) else {
            // No close tag: retry from a later marker, if there is one.
            match find_nested_open(text, open.end(), text.len()) {
                Some(resume) => cursor = resume,
                None => return false,
            }
            continue;
        };
        if body_is_renderable(&text[open.end()..close_start]) {
            return true;
        }
        // A marker inside a body that does not render may be the real form.
        cursor = find_nested_open(text, open.end(), close_start).unwrap_or(close_end);
    }
    false
}

/// Where `close_tag` (lowercase ASCII) first stands at or after `from`, in any case: its start
/// and end. The Kelvin sign is the one other character that lowercases to a single ASCII letter.
fn find_close_tag(text: &str, from: usize, close_tag: &str) -> Option<(usize, usize)> {
    text[from..].match_indices('<').find_map(|(offset, _)| {
        let start = from + offset;
        let mut rest = text[start..].chars();
        let same = close_tag.chars().all(|wanted| {
            rest.next().is_some_and(|got| match got {
                '\u{212a}' => wanted == 'k',
                _ => got.to_ascii_lowercase() == wanted,
            })
        });
        same.then(|| (start, text.len() - rest.as_str().len()))
    })
}

/// Where the next opening marker starts that lies wholly inside `from..until`.
fn find_nested_open(text: &str, from: usize, until: usize) -> Option<usize> {
    if until <= from {
        return None;
    }
    FORM_OPEN
        .find(&text[from..until])
        .map(|nested| from + nested.start())
}

/// The body and close tag of a renderable form that opens exactly at `open_start`.
fn read_form_payload(text: &str, open_start: usize) -> Option<(usize, usize)> {
    let found = FORM_OPEN.captures_at(text, open_start)?;
    let open = found.get_match();
    if open.start() != open_start {
        return None;
    }
    let close_tag = format!("</{}>", found[1].to_ascii_lowercase());
    let (close_start, close_end) = find_close_tag(text, open.end(), &close_tag)?;
    body_is_renderable(&text[open.end()..close_start]).then_some((open.end(), close_end))
}

/// A trimmed body without the code fence that may wrap it.
fn unfence(trimmed: &str) -> &str {
    let mut rest = trimmed;
    if let Some(after) = rest.strip_prefix("```") {
        let after = match after.get(..4) {
            Some(word) if word.eq_ignore_ascii_case("json") => &after[4..],
            _ => after,
        };
        rest = after.trim_start_matches(is_space);
    }
    if let Some(before) = rest.trim_end_matches(is_space).strip_suffix("```") {
        rest = before;
    }
    trim(rest)
}

/// JSON (an object with `questions`, or a bare array) holding at least one question, or else
/// the older child tags.
fn body_is_renderable(body: &str) -> bool {
    let trimmed = trim(body);
    if trimmed.is_empty() {
        return false;
    }
    let Some(data) = parse_json(unfence(trimmed)) else {
        return legacy_body_is_renderable(body);
    };
    let questions = match &data {
        Json::List(_) => Some(&data),
        _ => data.get("questions"),
    };
    matches!(questions, Some(Json::List(items)) if items.iter().any(Json::is_object))
}

/// The older grammar: only `question-select` and `question-text` children, with space between.
fn legacy_body_is_renderable(body: &str) -> bool {
    let mut cursor = 0;
    let mut questions = 0;
    while let Some(found) = CHILD_OPEN.captures_at(body, cursor) {
        let open = found.get_match();
        if !trim(&body[cursor..open.start()]).is_empty() {
            return false;
        }
        let name = found[1].to_ascii_lowercase();
        let (inner, next) = if open.as_str().ends_with("/>") {
            ("", open.end())
        } else {
            let close_tag = format!("</{name}>");
            let Some((start, end)) = find_close_tag(body, open.end(), &close_tag) else {
                return false;
            };
            (&body[open.end()..start], end)
        };
        let renders = if name == "question-select" {
            select_options_are_renderable(inner)
        } else {
            !ANY_TAG.is_match(inner)
        };
        if !renders {
            return false;
        }
        questions += 1;
        cursor = next;
    }
    questions > 0 && trim(&body[cursor..]).is_empty()
}

/// At least one plain `<option>`, with at most one run of text, ahead of the first.
fn select_options_are_renderable(inner: &str) -> bool {
    let mut cursor = 0;
    let mut options = 0;
    let mut leading_text = false;
    for found in OPTION.captures_iter(inner) {
        let option = found.get_match();
        let raw_between = &inner[cursor..option.start()];
        if ANY_TAG.is_match(raw_between) {
            return false;
        }
        if !trim(raw_between).is_empty() {
            if options > 0 || leading_text {
                return false;
            }
            leading_text = true;
        }
        let label = trim(&found[1]);
        if label.is_empty() || ANY_TAG.is_match(label) {
            return false;
        }
        options += 1;
        cursor = option.end();
    }
    options > 0 && trim(&inner[cursor..]).is_empty()
}

#[derive(Clone, Copy, PartialEq)]
enum LineKind {
    Blank,
    Fence,
    Standalone,
    Paragraph,
}

struct Line {
    start: usize,
    end: usize,
    next: usize,
    kind: LineKind,
    closes_fence: bool,
    next_boundary: usize,
    next_fence_close: usize,
}

fn line_kind(line: &str, has_newline: bool) -> LineKind {
    if has_newline && FENCE_OPEN.is_match(line) {
        LineKind::Fence
    } else if line.chars().all(is_space) {
        LineKind::Blank
    } else if STANDALONE.is_match(line) {
        LineKind::Standalone
    } else {
        LineKind::Paragraph
    }
}

fn markdown_lines(text: &str) -> Vec<Line> {
    let mut lines = Vec::new();
    let mut start = 0;
    while start < text.len() {
        let newline = text[start..].find('\n').map(|offset| start + offset);
        let end = newline.unwrap_or(text.len());
        let line = &text[start..end];
        let next = newline.map_or(end, |at| at + 1);
        lines.push(Line {
            start,
            end,
            next,
            kind: line_kind(line, newline.is_some()),
            closes_fence: newline.is_some() && FENCE_CLOSE.is_match(line),
            next_boundary: text.len(),
            next_fence_close: text.len(),
        });
        start = next;
    }
    let mut boundary = text.len();
    let mut fence_close = text.len();
    for line in lines.iter_mut().rev() {
        line.next_boundary = boundary;
        line.next_fence_close = fence_close;
        if line.kind != LineKind::Paragraph {
            boundary = line.start;
        }
        if line.closes_fence {
            fence_close = line.next;
        }
    }
    lines
}

/// Moves `index` past the places before `cursor` and gives the first one left.
fn first_from<T: Copy>(
    places: &[T],
    index: &mut usize,
    cursor: usize,
    start: impl Fn(T) -> usize,
) -> Option<T> {
    while places.get(*index).is_some_and(|&one| start(one) < cursor) {
        *index += 1;
    }
    places.get(*index).copied()
}

fn spans(found: &Regex, text: &str) -> Vec<(usize, usize)> {
    found
        .find_iter(text)
        .map(|one| (one.start(), one.end()))
        .collect()
}

/// The stretches of a reply that are data (fenced and inline code, cards, form bodies) and so hold
/// no marker of their own, in order.
fn skip_ranges(text: &str) -> Vec<(usize, usize)> {
    let lines = markdown_lines(text);
    let ticks: Vec<usize> = text.match_indices('`').map(|(at, _)| at).collect();
    let opens = spans(&CARD_MARK, text);
    let closes = spans(&CARD_CLOSE, text);
    let forms: Vec<usize> = FORM_OPEN.find_iter(text).map(|one| one.start()).collect();
    let mut result = Vec::new();
    let mut cursor = 0;
    let (mut line_index, mut tick_index, mut open_index) = (0, 0, 0);
    let (mut close_index, mut form_index) = (0, 0);
    while cursor < text.len() {
        while lines.get(line_index).is_some_and(|one| one.next <= cursor) {
            line_index += 1;
        }
        let Some(line) = lines.get(line_index) else {
            break;
        };
        // A protocol block may end mid-line; what follows starts afresh.
        let kind = if cursor == line.start {
            line.kind
        } else {
            line_kind(&text[cursor..line.end], line.next > line.end)
        };
        let block_end = match kind {
            LineKind::Blank => {
                cursor = line.next;
                continue;
            }
            LineKind::Fence => {
                result.push((cursor, line.next_fence_close));
                cursor = line.next_fence_close;
                continue;
            }
            LineKind::Standalone => line.end,
            LineKind::Paragraph => line.next_boundary,
        };
        let mut protocol_ended = false;
        while cursor < block_end {
            let tick = first_from(&ticks, &mut tick_index, cursor, |at| at);
            let open = first_from(&opens, &mut open_index, cursor, |(start, _)| start);
            let form = first_from(&forms, &mut form_index, cursor, |at| at);
            let tick = tick.unwrap_or(text.len());
            let open_start = open.map_or(text.len(), |(start, _)| start);
            let form_start = form.unwrap_or(text.len());
            if tick.min(open_start).min(form_start) >= block_end {
                break;
            }
            if tick < open_start && tick < form_start {
                let next_tick = ticks.get(tick_index + 1).copied().unwrap_or(text.len());
                // Two adjacent backticks make no empty span; the second may start one.
                if next_tick > tick + 1 && next_tick < block_end {
                    result.push((tick, next_tick + 1));
                    cursor = next_tick + 1;
                } else {
                    cursor = tick + 1;
                }
                continue;
            }
            if form_start < open_start {
                form_index += 1;
                if let Some(payload) = read_form_payload(text, form_start) {
                    // The opener stays visible; its body and close tag are skipped.
                    result.push(payload);
                    cursor = payload.1;
                    protocol_ended = true;
                    break;
                }
                cursor = form_start + 1;
                continue;
            }
            let Some((start, open_end)) = open else {
                break;
            };
            open_index += 1;
            let close = first_from(&closes, &mut close_index, open_end, |(start, _)| start);
            let end = close.map_or(text.len(), |(_, end)| end);
            // An unfinished card owns the rest; a closed one only if it reads as a card.
            if close.is_none() || holds_card(&text[start..end]) {
                result.push((start, end));
                cursor = end;
                protocol_ended = true;
                break;
            }
            cursor = start + 1;
        }
        if !protocol_ended {
            cursor = block_end;
        }
    }
    result
}

/// Whether the engine's card reader finds at least one valid card in the text.
fn holds_card(input: &str) -> bool {
    let mut cursor = 0;
    while let Some(found) = CARD_OPEN.captures_at(input, cursor) {
        let open_end = found.get_match().end();
        let Some((close_start, close_end)) = find_close_tag(input, open_end, "</od-card>") else {
            return false;
        };
        // The last `type` attribute wins.
        let kind = ATTRIBUTE
            .captures_iter(&found[1])
            .filter(|attribute| &attribute[1] == "type")
            .last()
            .and_then(|attribute| attribute.get(2).or_else(|| attribute.get(3)))
            .map(|value| value.as_str());
        if is_card(&input[open_end..close_start], kind) {
            return true;
        }
        cursor = close_end;
    }
    false
}

/// Whether a card's body has what its kind requires. The kind comes from the `type` attribute
/// when that names one, else from the body's `kind`.
fn is_card(body: &str, type_attribute: Option<&str>) -> bool {
    let trimmed = trim(body);
    if trimmed.is_empty() {
        return false;
    }
    let Some(data @ Json::Map(_)) = parse_json(unfence(trimmed)) else {
        return false;
    };
    let kind = type_attribute
        .and_then(card_kind)
        .or_else(|| data.get("kind").and_then(Json::as_str).and_then(card_kind));
    let filled = |name: &str| has_text(&data, name);
    match kind {
        Some(CardKind::TaskBrief) => filled("summary") || filled("title"),
        Some(CardKind::MemoryApplied) => filled("summary"),
        Some(CardKind::VerifyScorecard) => matches!(
            data.get("rows"),
            Some(Json::List(rows)) if rows.iter().any(|row| has_text(row, "rule"))
        ),
        Some(CardKind::RuleProposal) => filled("name") && filled("assertion"),
        Some(CardKind::BrandBrowserAssist) => filled("brandId"),
        None => false,
    }
}

#[derive(Clone, Copy)]
enum CardKind {
    TaskBrief,
    MemoryApplied,
    VerifyScorecard,
    RuleProposal,
    BrandBrowserAssist,
}

fn card_kind(raw: &str) -> Option<CardKind> {
    match trim(&raw.to_lowercase()) {
        "task-brief" => Some(CardKind::TaskBrief),
        "memory-applied" => Some(CardKind::MemoryApplied),
        "verify-scorecard" => Some(CardKind::VerifyScorecard),
        "rule-proposal" => Some(CardKind::RuleProposal),
        "brand-browser-assist" => Some(CardKind::BrandBrowserAssist),
        _ => None,
    }
}

/// Whether the value is an object whose `name` is a string with more than space in it.
fn has_text(value: &Json, name: &str) -> bool {
    value
        .get(name)
        .and_then(Json::as_str)
        .is_some_and(|text| !trim(text).is_empty())
}

/// As much of a parsed JSON value as the checks above read.
enum Json {
    /// `null`, a boolean or a number.
    Scalar,
    Text(String),
    List(Vec<Json>),
    Map(Vec<(String, Json)>),
}

impl Json {
    /// An object's value for a key; of repeated keys the last wins.
    fn get(&self, name: &str) -> Option<&Json> {
        match self {
            Json::Map(entries) => entries
                .iter()
                .rev()
                .find(|(key, _)| key == name)
                .map(|(_, value)| value),
            _ => None,
        }
    }

    fn as_str(&self) -> Option<&str> {
        match self {
            Json::Text(text) => Some(text),
            _ => None,
        }
    }

    /// `value && typeof value === 'object'`.
    fn is_object(&self) -> bool {
        matches!(self, Json::List(_) | Json::Map(_))
    }
}

/// Containers nested deeper than this are checked for syntax and kept empty: nothing reads them.
const KEPT_DEPTH: usize = 3;

/// A container still being read; a map also holds the key that waits for its value.
enum Open {
    List(Vec<Json>),
    Map(Vec<(String, Json)>, String),
}

/// Accepts exactly what `JSON.parse` accepts, at any depth (serde_json stops at 128 levels and
/// refuses huge numbers and lone surrogates). A lone surrogate is kept as U+FFFD.
fn parse_json(text: &str) -> Option<Json> {
    let mut reader = Reader { text, at: 0 };
    let mut open: Vec<Open> = Vec::new();
    loop {
        reader.space();
        let mut value = match reader.peek()? {
            b'[' => {
                reader.at += 1;
                reader.space();
                if !reader.eat(b']') {
                    open.push(Open::List(Vec::new()));
                    continue;
                }
                Json::List(Vec::new())
            }
            b'{' => {
                reader.at += 1;
                reader.space();
                if !reader.eat(b'}') {
                    open.push(Open::Map(Vec::new(), reader.key()?));
                    continue;
                }
                Json::Map(Vec::new())
            }
            b'"' => Json::Text(reader.string()?),
            b't' => reader.word("true")?,
            b'f' => reader.word("false")?,
            b'n' => reader.word("null")?,
            _ => reader.number()?,
        };
        // Hand the value to its container, closing every container that ends here.
        loop {
            let kept = open.len() <= KEPT_DEPTH;
            reader.space();
            let Some(parent) = open.last_mut() else {
                return (reader.at == text.len()).then_some(value);
            };
            let closer = match parent {
                Open::List(items) => {
                    if kept {
                        items.push(value);
                    }
                    b']'
                }
                Open::Map(entries, key) => {
                    if kept {
                        entries.push((std::mem::take(key), value));
                    }
                    b'}'
                }
            };
            if reader.eat(b',') {
                if let Open::Map(_, key) = parent {
                    *key = reader.key()?;
                }
                break;
            }
            if !reader.eat(closer) {
                return None;
            }
            value = match open.pop()? {
                Open::List(items) => Json::List(items),
                Open::Map(entries, _) => Json::Map(entries),
            };
        }
    }
}

struct Reader<'a> {
    text: &'a str,
    /// Always on a character boundary.
    at: usize,
}

impl Reader<'_> {
    fn peek(&self) -> Option<u8> {
        self.text.as_bytes().get(self.at).copied()
    }

    fn eat(&mut self, wanted: u8) -> bool {
        let found = self.peek() == Some(wanted);
        if found {
            self.at += 1;
        }
        found
    }

    fn space(&mut self) {
        while matches!(self.peek(), Some(b' ' | b'\t' | b'\n' | b'\r')) {
            self.at += 1;
        }
    }

    /// A key and the colon after it.
    fn key(&mut self) -> Option<String> {
        self.space();
        let key = self.string()?;
        self.space();
        self.eat(b':').then_some(key)
    }

    fn word(&mut self, word: &str) -> Option<Json> {
        if !self.text[self.at..].starts_with(word) {
            return None;
        }
        self.at += word.len();
        Some(Json::Scalar)
    }

    /// At least one digit.
    fn digits(&mut self) -> Option<()> {
        let from = self.at;
        while self.peek().is_some_and(|byte| byte.is_ascii_digit()) {
            self.at += 1;
        }
        (self.at > from).then_some(())
    }

    fn number(&mut self) -> Option<Json> {
        self.eat(b'-');
        if !self.eat(b'0') {
            self.digits()?;
        }
        if self.eat(b'.') {
            self.digits()?;
        }
        if self.eat(b'e') || self.eat(b'E') {
            if !self.eat(b'+') {
                self.eat(b'-');
            }
            self.digits()?;
        }
        Some(Json::Scalar)
    }

    fn string(&mut self) -> Option<String> {
        if !self.eat(b'"') {
            return None;
        }
        let mut out = String::new();
        loop {
            let c = self.text[self.at..].chars().next()?;
            self.at += c.len_utf8();
            match c {
                '"' => return Some(out),
                '\\' => out.push(self.escape()?),
                '\0'..='\u{1f}' => return None,
                _ => out.push(c),
            }
        }
    }

    /// What follows a backslash.
    fn escape(&mut self) -> Option<char> {
        let byte = self.peek()?;
        self.at += 1;
        Some(match byte {
            b'"' => '"',
            b'\\' => '\\',
            b'/' => '/',
            b'b' => '\u{8}',
            b'f' => '\u{c}',
            b'n' => '\n',
            b'r' => '\r',
            b't' => '\t',
            b'u' => {
                let unit = self.hex()?;
                self.low_surrogate(unit)
                    .or_else(|| char::from_u32(unit))
                    .unwrap_or(char::REPLACEMENT_CHARACTER)
            }
            _ => return None,
        })
    }

    /// The character a high surrogate makes with the escape that follows, which is then read.
    fn low_surrogate(&mut self, high: u32) -> Option<char> {
        if !(0xd800..0xdc00).contains(&high) || !self.text[self.at..].starts_with("\\u") {
            return None;
        }
        let from = self.at;
        self.at += 2;
        match self.hex() {
            Some(low @ 0xdc00..0xe000) => {
                char::from_u32(0x10000 + ((high - 0xd800) << 10) + (low - 0xdc00))
            }
            _ => {
                self.at = from;
                None
            }
        }
    }

    fn hex(&mut self) -> Option<u32> {
        let digits = self.text.get(self.at..self.at + 4)?;
        if !digits.bytes().all(|byte| byte.is_ascii_hexdigit()) {
            return None;
        }
        self.at += 4;
        u32::from_str_radix(digits, 16).ok()
    }
}

#[cfg(test)]
mod tests {
    use serde::Deserialize;

    use super::*;

    /// `tools/parity/question-form-golden.mjs` writes it from the engine's own answers.
    const GOLDEN: &str = include_str!("golden/question_form.json");

    #[derive(Deserialize)]
    struct Golden {
        cases: Vec<Case>,
    }

    #[derive(Deserialize)]
    struct Case {
        input: String,
        expected: bool,
    }

    #[test]
    fn answers_as_the_engine_does() {
        let golden: Golden = serde_json::from_str(GOLDEN).expect("golden file");
        assert!(golden.cases.len() >= 300, "too few cases");
        let wrong: Vec<String> = golden
            .cases
            .iter()
            .filter(|case| emitted_renderable_question_form(&case.input) != case.expected)
            .map(|case| format!("expected {} for {:?}", case.expected, case.input))
            .collect();
        assert!(
            wrong.is_empty(),
            "{} of {} cases differ:\n{}",
            wrong.len(),
            golden.cases.len(),
            wrong
                .iter()
                .take(12)
                .cloned()
                .collect::<Vec<_>>()
                .join("\n")
        );
    }

    #[test]
    fn reads_a_very_deep_body_without_running_out_of_stack() {
        let depth = 200_000;
        let body = format!("{}{}", "[".repeat(depth), "]".repeat(depth));
        let reply = format!("<question-form>{body}</question-form>");
        assert!(emitted_renderable_question_form(&reply));
    }
}
