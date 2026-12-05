//! OD-B16: JavaScript's string rules the syntax check relies on: UTF-16 offsets, `trim`,
//! `toLowerCase` and `<` between strings.

use std::cmp::Ordering;

/// A string as UTF-16 code units, the unit of every offset the parsers give.
pub(crate) fn units(text: &str) -> Vec<u16> {
    text.encode_utf16().collect()
}

/// Back from UTF-16 units (a lone surrogate becomes U+FFFD).
pub(crate) fn string(units: &[u16]) -> String {
    String::from_utf16_lossy(units)
}

/// JavaScript's white space and line terminators (`String.prototype.trim`).
pub(crate) fn js_space(c: char) -> bool {
    matches!(
        c,
        '\u{9}' | '\u{A}' | '\u{B}' | '\u{C}' | '\u{D}' | ' ' | '\u{A0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200A}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202F}'
                | '\u{205F}'
                | '\u{3000}'
                | '\u{FEFF}'
    )
}

/// `text.trim()`.
pub(crate) fn js_trim(text: &str) -> String {
    text.trim_matches(js_space).to_owned()
}

/// `text.toLowerCase()`.
pub(crate) fn js_lower(text: &str) -> String {
    text.to_lowercase()
}

/// `a < b` for JavaScript strings: by UTF-16 code units.
pub(crate) fn utf16_cmp(a: &str, b: &str) -> Ordering {
    a.encode_utf16().cmp(b.encode_utf16())
}

/// `source.indexOf(needle, from)` over units.
pub(crate) fn index_of(source: &[u16], needle: u16, from: usize) -> Option<usize> {
    source
        .get(from..)?
        .iter()
        .position(|u| *u == needle)
        .map(|i| i + from)
}
