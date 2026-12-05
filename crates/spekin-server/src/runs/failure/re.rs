//! JavaScript regular expressions on the `regex` crate. The daemon's literals run without the `u`
//! flag, so `\w`, `\d` and `\b` are ASCII, `\s` is JavaScript's white space and `.` stops at
//! `\n`, `\r`, U+2028 and U+2029; [`compile`] rewrites those to the same sets before the `regex` crate
//! reads the pattern. Look-around has no rewrite here (the crate has none): a pattern that uses it
//! panics in [`compile`], and the few the daemon has are matched by hand where they are used.
//!
//! One difference stays: with `/i` the `regex` crate folds case by Unicode, so U+017F (long s)
//! matches `s` and U+212A (Kelvin sign) matches `k`, which JavaScript's non-Unicode `/i` does not.

use std::sync::OnceLock;

use regex::Regex;

use crate::runs::prompt::JS_SPACE;

/// A daemon regular expression: its JavaScript source, whether it has `/i`, and its compiled form.
pub(crate) struct Pat {
    src: &'static str,
    ci: bool,
    re: OnceLock<Regex>,
}

impl Pat {
    pub(crate) const fn new(src: &'static str, ci: bool) -> Pat {
        Pat {
            src,
            ci,
            re: OnceLock::new(),
        }
    }

    pub(crate) fn re(&self) -> &Regex {
        self.re.get_or_init(|| compile(self.src, self.ci))
    }

    /// `RegExp.prototype.test`.
    pub(crate) fn test(&self, text: &str) -> bool {
        self.re().is_match(text)
    }
}

/// JavaScript's `.` without the `s` flag.
const JS_DOT: &str = r"[^\n\r\x{2028}\x{2029}]";
const WORD: &str = "0-9A-Za-z_";

/// Rewrites a JavaScript (non-Unicode) pattern into `regex` syntax and compiles it.
///
/// # Panics
/// On look-around, a back-reference or anything else the rewrite does not know; every pattern is
/// compiled by the tests, so a panic here is a porting mistake caught there.
pub(crate) fn compile(src: &str, ci: bool) -> Regex {
    let mut out = String::with_capacity(src.len() * 2);
    if ci {
        out.push_str("(?i)");
    }
    let chars: Vec<char> = src.chars().collect();
    let mut i = 0;
    let mut in_class = false;
    let mut class_start = false;
    while i < chars.len() {
        let c = chars[i];
        let at_class_start = class_start;
        class_start = false;
        if c == '\\' {
            let n = *chars.get(i + 1).expect("a trailing backslash");
            i += 2;
            if in_class {
                match n {
                    'w' => out.push_str(WORD),
                    'd' => out.push_str("0-9"),
                    's' => out.push_str(JS_SPACE),
                    'n' => out.push_str(r"\n"),
                    'r' => out.push_str(r"\r"),
                    't' => out.push_str(r"\t"),
                    // A negated set inside a class is a nested class (`[\s\S]` is any character).
                    'W' => {
                        out.push_str("[^");
                        out.push_str(WORD);
                        out.push(']');
                    }
                    'D' => out.push_str("[^0-9]"),
                    'S' => {
                        out.push_str("[^");
                        out.push_str(JS_SPACE);
                        out.push(']');
                    }
                    'b' => out.push_str(r"\x08"),
                    'B' => panic!("\\B inside a class: {src}"),
                    _ if n.is_ascii_alphanumeric() => panic!("unknown escape \\{n} in {src}"),
                    _ => push_class_literal(&mut out, n),
                }
            } else {
                match n {
                    'b' => out.push_str(r"(?-u:\b)"),
                    'B' => out.push_str(r"(?-u:\B)"),
                    'w' => {
                        out.push('[');
                        out.push_str(WORD);
                        out.push(']');
                    }
                    'W' => {
                        out.push_str("[^");
                        out.push_str(WORD);
                        out.push(']');
                    }
                    'd' => out.push_str("[0-9]"),
                    'D' => out.push_str("[^0-9]"),
                    's' => {
                        out.push('[');
                        out.push_str(JS_SPACE);
                        out.push(']');
                    }
                    'S' => {
                        out.push_str("[^");
                        out.push_str(JS_SPACE);
                        out.push(']');
                    }
                    'n' => out.push_str(r"\n"),
                    'r' => out.push_str(r"\r"),
                    't' => out.push_str(r"\t"),
                    _ if n.is_ascii_alphanumeric() => panic!("unknown escape \\{n} in {src}"),
                    _ => out.push_str(&regex::escape(&n.to_string())),
                }
            }
            continue;
        }
        i += 1;
        if in_class {
            match c {
                ']' if !at_class_start => {
                    in_class = false;
                    out.push(']');
                }
                '^' if at_class_start => {
                    out.push('^');
                    class_start = true;
                }
                '-' => out.push('-'),
                _ => push_class_literal(&mut out, c),
            }
            continue;
        }
        match c {
            '[' => {
                in_class = true;
                class_start = true;
                out.push('[');
            }
            '.' => out.push_str(JS_DOT),
            '(' if chars.get(i) == Some(&'?') => {
                let next = chars.get(i + 1).copied();
                assert!(next == Some(':'), "look-around or a named group in {src}");
                out.push('(');
            }
            _ => out.push(c),
        }
    }
    assert!(!in_class, "an open class in {src}");
    Regex::new(&out).unwrap_or_else(|e| panic!("{src}: {e}"))
}

/// One literal character inside a class, escaped where the `regex` crate gives it a meaning there
/// (`[` opens a nested class, `&&` `--` `~~` are set operations).
fn push_class_literal(out: &mut String, c: char) {
    if matches!(c, '[' | ']' | '\\' | '&' | '~' | '-' | '^') {
        out.push('\\');
    }
    out.push(c);
}

#[cfg(test)]
mod tests {
    use super::compile;

    #[test]
    fn javascript_classes_are_ascii_and_dot_stops_at_line_ends() {
        assert!(compile(r"\bab\b", false).is_match("x ab y"));
        assert!(!compile(r"\bab\b", false).is_match("éabé") == false);
        assert!(!compile(r"a.b", false).is_match("a\u{2028}b"));
        assert!(compile(r"a\sb", false).is_match("a\u{feff}b"));
        assert!(!compile(r"\w", false).is_match("é"));
        assert!(compile(r"[\w./-]+x", true).is_match("A./-X"));
        assert!(compile(r"[\\/]+o", false).is_match("\\/o"));
    }
}
