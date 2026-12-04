//! The pieces of JavaScript the parser leans on: `JSON.parse` (numbers read exactly, `1e400` as
//! Infinity), `String(value)`, `String.prototype.trim` and string lengths in UTF-16 units.

use crate::runs::js::Js;

/// Whitespace as JavaScript's `trim` and `\s` see it: the ECMAScript WhiteSpace and
/// LineTerminator characters (Rust's own list adds U+0085 and leaves out U+FEFF).
pub(crate) fn is_js_space(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200a}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202f}'
                | '\u{205f}'
                | '\u{3000}'
                | '\u{feff}'
    )
}

/// `String.prototype.trim`.
pub(crate) fn js_trim(s: &str) -> &str {
    s.trim_matches(is_js_space)
}

/// `string.length`: the number of UTF-16 code units.
pub(crate) fn utf16_len(s: &str) -> usize {
    s.chars().map(char::len_utf16).sum()
}

/// `String(value)` for a JSON value; `None` is `undefined`.
pub(crate) fn js_string(value: Option<&Js>) -> String {
    match value {
        None => "undefined".to_owned(),
        Some(Js::Null) => "null".to_owned(),
        Some(Js::Bool(b)) => b.to_string(),
        Some(Js::Num(n)) => number_string(*n),
        Some(Js::Str(s)) => s.clone(),
        Some(Js::Arr(items)) => items
            .iter()
            .map(|item| match item {
                Js::Null => String::new(),
                other => js_string(Some(other)),
            })
            .collect::<Vec<_>>()
            .join(","),
        Some(Js::Obj(_)) => "[object Object]".to_owned(),
    }
}

/// `String(number)`, including the values `JSON.stringify` writes as `null`.
fn number_string(n: f64) -> String {
    if n.is_nan() {
        "NaN".to_owned()
    } else if n.is_infinite() {
        if n > 0.0 { "Infinity" } else { "-Infinity" }.to_owned()
    } else {
        crate::runs::js::number(n)
    }
}

/// `JSON.parse`; `None` where it would throw. Unlike [`Js::parse`] it reads every number exactly
/// as JavaScript does (correctly rounded, `1e400` is Infinity). A lone surrogate escape, which a
/// Rust string cannot hold, becomes U+FFFD.
pub(crate) fn parse(text: &str) -> Option<Js> {
    let mut reader = Reader {
        bytes: text.as_bytes(),
        text,
        at: 0,
    };
    reader.space();
    let value = reader.value(0)?;
    reader.space();
    (reader.at == reader.bytes.len()).then_some(value)
}

/// A cursor over the JSON text.
struct Reader<'a> {
    bytes: &'a [u8],
    text: &'a str,
    at: usize,
}

impl Reader<'_> {
    /// JSON's own whitespace: space, tab, line feed and carriage return.
    fn space(&mut self) {
        while matches!(self.bytes.get(self.at), Some(b' ' | b'\t' | b'\n' | b'\r')) {
            self.at += 1;
        }
    }

    /// One value. Nesting past a generous depth is refused, where JavaScript would run out of stack.
    fn value(&mut self, depth: usize) -> Option<Js> {
        if depth > 5000 {
            return None;
        }
        match *self.bytes.get(self.at)? {
            b'{' => self.object(depth),
            b'[' => self.array(depth),
            b'"' => self.string().map(Js::Str),
            b't' => self.word("true", Js::Bool(true)),
            b'f' => self.word("false", Js::Bool(false)),
            b'n' => self.word("null", Js::Null),
            _ => self.number(),
        }
    }

    /// `true`, `false` or `null`.
    fn word(&mut self, word: &str, value: Js) -> Option<Js> {
        if self.text[self.at..].starts_with(word) {
            self.at += word.len();
            Some(value)
        } else {
            None
        }
    }

    /// An object; a repeated key keeps its first place and takes the last value.
    fn object(&mut self, depth: usize) -> Option<Js> {
        self.at += 1;
        let mut out = Js::obj();
        self.space();
        if self.bytes.get(self.at) == Some(&b'}') {
            self.at += 1;
            return Some(out);
        }
        loop {
            self.space();
            if self.bytes.get(self.at) != Some(&b'"') {
                return None;
            }
            let key = self.string()?;
            self.space();
            if self.bytes.get(self.at) != Some(&b':') {
                return None;
            }
            self.at += 1;
            self.space();
            let value = self.value(depth + 1)?;
            out.set(&key, value);
            self.space();
            match self.bytes.get(self.at)? {
                b',' => self.at += 1,
                b'}' => {
                    self.at += 1;
                    return Some(out);
                }
                _ => return None,
            }
        }
    }

    /// An array.
    fn array(&mut self, depth: usize) -> Option<Js> {
        self.at += 1;
        let mut out = Vec::new();
        self.space();
        if self.bytes.get(self.at) == Some(&b']') {
            self.at += 1;
            return Some(Js::Arr(out));
        }
        loop {
            self.space();
            out.push(self.value(depth + 1)?);
            self.space();
            match self.bytes.get(self.at)? {
                b',' => self.at += 1,
                b']' => {
                    self.at += 1;
                    return Some(Js::Arr(out));
                }
                _ => return None,
            }
        }
    }

    /// A number in JSON's grammar, read as JavaScript reads it (correctly rounded).
    fn number(&mut self) -> Option<Js> {
        let start = self.at;
        if self.bytes.get(self.at) == Some(&b'-') {
            self.at += 1;
        }
        match self.bytes.get(self.at)? {
            b'0' => self.at += 1,
            b'1'..=b'9' => self.digits(),
            _ => return None,
        }
        if self.bytes.get(self.at) == Some(&b'.') {
            self.at += 1;
            if !self.bytes.get(self.at).is_some_and(u8::is_ascii_digit) {
                return None;
            }
            self.digits();
        }
        if matches!(self.bytes.get(self.at), Some(b'e' | b'E')) {
            self.at += 1;
            if matches!(self.bytes.get(self.at), Some(b'+' | b'-')) {
                self.at += 1;
            }
            if !self.bytes.get(self.at).is_some_and(u8::is_ascii_digit) {
                return None;
            }
            self.digits();
        }
        self.text[start..self.at].parse::<f64>().ok().map(Js::Num)
    }

    /// A run of decimal digits.
    fn digits(&mut self) {
        while self.bytes.get(self.at).is_some_and(u8::is_ascii_digit) {
            self.at += 1;
        }
    }

    /// The four hex digits of a `\uXXXX` escape.
    fn hex4(&mut self) -> Option<u16> {
        let digits = self.text.get(self.at..self.at + 4)?;
        if !digits.bytes().all(|b| b.is_ascii_hexdigit()) {
            return None;
        }
        self.at += 4;
        u16::from_str_radix(digits, 16).ok()
    }

    /// A string; surrogate pairs given as escapes are joined.
    fn string(&mut self) -> Option<String> {
        self.at += 1;
        let mut out = String::new();
        let mut units: Vec<u16> = Vec::new();
        loop {
            let byte = *self.bytes.get(self.at)?;
            match byte {
                b'"' => {
                    self.at += 1;
                    out.push_str(&String::from_utf16_lossy(&units));
                    return Some(out);
                }
                b'\\' => {
                    self.at += 1;
                    let escape = *self.bytes.get(self.at)?;
                    self.at += 1;
                    let unit = match escape {
                        b'"' => u16::from(b'"'),
                        b'\\' => u16::from(b'\\'),
                        b'/' => u16::from(b'/'),
                        b'b' => 8,
                        b'f' => 12,
                        b'n' => 10,
                        b'r' => 13,
                        b't' => 9,
                        b'u' => self.hex4()?,
                        _ => return None,
                    };
                    units.push(unit);
                }
                0..=0x1f => return None,
                _ => {
                    out.push_str(&String::from_utf16_lossy(&units));
                    units.clear();
                    let rest = &self.text[self.at..];
                    let end = rest.find(['"', '\\']).unwrap_or(rest.len());
                    let plain = &rest[..end];
                    if plain.bytes().any(|b| b < 0x20) {
                        return None;
                    }
                    out.push_str(plain);
                    self.at += end;
                }
            }
        }
    }
}
