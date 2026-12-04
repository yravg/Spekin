//! `redactSecrets` (redact.ts) and `redactLocalPaths` (prompt-telemetry.ts) of OpenDesign's daemon,
//! with JavaScript's regular-expression semantics: `\w`, `\d` and `\b` are ASCII, `\s` is
//! JavaScript's white space, `/i` folds ASCII letters only. The two patterns JavaScript writes with
//! look-around (the bearer token, the phone number) are matched by hand in the order a backtracking
//! engine tries them. The compiled daemon is the oracle (`tools/parity/prompt-golden.mjs`).
//!
//! Ported from the OpenDesign daemon (Apache-2.0, copyright the OpenDesign authors; see NOTICE).

use std::sync::OnceLock;

use regex::{NoExpand, Regex};

/// JavaScript's `\s`, as the body of a character class.
pub(crate) const JS_SPACE: &str = r"\t\n\x0B\x0C\r \x{A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}";

/// Whether JavaScript's `\s` matches this character.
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

/// The pattern with `\b` as ASCII word boundaries and `\s` as JavaScript's white space.
fn js(pattern: &str) -> Regex {
    let pattern = pattern
        .replace(r"\b", r"(?-u:\b)")
        .replace(r"\s", &format!("[{JS_SPACE}]"));
    Regex::new(&pattern).expect("a redaction pattern")
}

/// An ASCII-only case-insensitive spelling of a word, as JavaScript's `/i` without `/u` folds it.
fn fold(word: &str) -> String {
    word.chars()
        .map(|c| {
            if c.is_ascii_alphabetic() {
                format!("[{}{}]", c.to_ascii_lowercase(), c.to_ascii_uppercase())
            } else {
                regex::escape(&c.to_string())
            }
        })
        .collect()
}

struct Patterns {
    plain: Vec<(&'static str, Regex)>,
    bearer_lead: Regex,
    bearer_token: Regex,
    email: Regex,
    ipv4: Regex,
    api_key_header: Regex,
    api_key_query: Regex,
    card: Regex,
    file_path: Regex,
    posix_path: Regex,
    windows_path: Regex,
}

fn patterns() -> &'static Patterns {
    static PATTERNS: OnceLock<Patterns> = OnceLock::new();
    PATTERNS.get_or_init(|| {
        let names = ["x-api-key", "api-key", "x-goog-api-key"]
            .map(fold)
            .join("|");
        let query = ["key", "api_key", "api-key"].map(fold).join("|");
        let edge = r#"(^|[\s(\[{"'`@])"#;
        let tail = r#"[^\s)\]}"'`,;<>]+"#;
        Patterns {
            plain: vec![
                ("langfuse_key", js(r"\b(?:pk|sk)-lf-[A-Za-z0-9-]{16,}\b")),
                ("sk_key", js(r"\bsk-(?:proj-|live-|test-|ant-)?[A-Za-z0-9_-]{20,}\b")),
                ("github_token", js(r"\bgh[opsur]_[A-Za-z0-9]{36,251}\b")),
                ("aws_access_key", js(r"\bAKIA[0-9A-Z]{16}\b")),
                ("google_api_key", js(r"\bAQ\.[A-Za-z0-9_-]{20,}\b")),
                ("google_api_key", js(r"\bAIza[0-9A-Za-z_-]{35}\b")),
                ("nvidia_api_key", js(r"\bnvapi-[A-Za-z0-9_-]{20,}\b")),
                ("slack_token", js(r"\bxox[abprs]-[0-9A-Za-z-]{10,}\b")),
                ("stripe_key", js(r"\b(?:sk|pk|rk)_(?:live|test)_[0-9a-zA-Z]{16,}\b")),
                ("jwt", js(r"\beyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b")),
            ],
            bearer_lead: js(r"\bBearer\s+"),
            bearer_token: Regex::new(r"^[A-Za-z0-9._~+/-]{16,}={0,2}").expect("bearer"),
            email: js(r"\b[0-9A-Za-z_.+-]+@[0-9A-Za-z_-]+\.[0-9A-Za-z_.-]+\b"),
            ipv4: js(r"\b(?:(?:25[0-5]|2[0-4][0-9]|[01]?[0-9]?[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|[01]?[0-9]?[0-9])\b"),
            api_key_header: js(&format!(
                r#"(^|[^?&0-9A-Za-z_-])(?:"({names})"|({names}))(\s*[:=]\s*)("[^"]*"|[^\s,;"'#}}]+)"#
            )),
            api_key_query: js(&format!(r#"([?&](?:{query})=)[^&#\s,;"']+"#)),
            card: js(r"\b(?:[0-9][ -]?){12,18}[0-9]\b"),
            file_path: js(&format!("{edge}{}:{}{}(?:{})?/{tail}", fold("file"), "//", "", fold("localhost"))),
            posix_path: js(&format!(
                "{edge}/(?:Users|home|root|tmp|private/tmp|private/var/folders|private/var/tmp|var/folders|var/tmp|usr/local|opt|Volumes|mnt|media|srv|workspace|workspaces|app)/{tail}"
            )),
            windows_path: js(&format!(r"{edge}(?:[A-Za-z]:\\|\\\\){tail}")),
        }
    })
}

/// `(?<=\bBearer\s+)[A-Za-z0-9._~+/-]{16,}={0,2}` with the global flag.
fn redact_bearer(input: &str) -> String {
    let p = patterns();
    let mut out = String::with_capacity(input.len());
    let mut done = 0;
    for lead in p.bearer_lead.find_iter(input) {
        let at = lead.end();
        if at < done {
            continue;
        }
        if let Some(token) = p.bearer_token.find(&input[at..]) {
            out.push_str(&input[done..at]);
            out.push_str("[REDACTED:bearer_token]");
            done = at + token.end();
        }
    }
    out.push_str(&input[done..]);
    out
}

/// `(?<!\d)(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}(?!\d)` with the global
/// flag, trying the alternatives in the order JavaScript's backtracking engine tries them.
fn redact_phone(input: &str) -> String {
    let chars: Vec<(usize, char)> = input.char_indices().collect();
    let at = |i: usize| chars.get(i).map(|&(_, c)| c);
    let digit = |i: usize| at(i).is_some_and(|c| c.is_ascii_digit());
    let digits = |i: usize, n: usize| (i..i + n).all(digit);
    let sep = |i: usize| at(i).is_some_and(|c| c == '.' || c == '-' || is_js_space(c));
    // The optional separator, greedy: with it first, then without.
    let seps = |i: usize| -> Vec<usize> { if sep(i) { vec![i + 1, i] } else { vec![i] } };
    let rest = |g: usize| -> Option<usize> {
        let mut areas = Vec::new();
        if at(g) == Some('(') && digits(g + 1, 3) && at(g + 4) == Some(')') {
            areas.push(g + 5);
        }
        if digits(g, 3) {
            areas.push(g + 3);
        }
        for a in areas {
            for b in seps(a) {
                if !digits(b, 3) {
                    continue;
                }
                for d in seps(b + 3) {
                    if digits(d, 4) && !digit(d + 4) {
                        return Some(d + 4);
                    }
                }
            }
        }
        None
    };
    let try_at = |i: usize| -> Option<usize> {
        let mut starts = Vec::new();
        for j in if at(i) == Some('+') {
            vec![i + 1, i]
        } else {
            vec![i]
        } {
            for n in (1..=3).rev() {
                if digits(j, n) {
                    starts.extend(seps(j + n));
                }
            }
        }
        starts.push(i);
        starts.into_iter().find_map(rest)
    };
    let offset = |i: usize| chars.get(i).map_or(input.len(), |&(o, _)| o);
    let mut out = String::with_capacity(input.len());
    let mut done = 0;
    let mut i = 0;
    while i < chars.len() {
        if i > 0 && digit(i - 1) {
            i += 1;
            continue;
        }
        if let Some(end) = try_at(i) {
            out.push_str(&input[offset(done)..offset(i)]);
            out.push_str("[REDACTED:phone]");
            done = end;
            i = end;
        } else {
            i += 1;
        }
    }
    out.push_str(&input[offset(done)..]);
    out
}

fn luhn(digits: &str) -> bool {
    if digits.len() < 13 || digits.len() > 19 {
        return false;
    }
    let mut sum = 0;
    for (k, b) in digits.bytes().rev().enumerate() {
        let mut d = u32::from(b - b'0');
        if k % 2 == 1 {
            d *= 2;
            if d > 9 {
                d -= 9;
            }
        }
        sum += d;
    }
    sum % 10 == 0
}

/// `redactSecrets(input)`.
pub(crate) fn redact_secrets(input: &str) -> String {
    if input.is_empty() {
        return String::new();
    }
    let p = patterns();
    let mut out = input.to_owned();
    for (name, regex) in &p.plain {
        out = regex
            .replace_all(&out, NoExpand(&format!("[REDACTED:{name}]")))
            .into_owned();
    }
    out = redact_bearer(&out);
    out = p
        .email
        .replace_all(&out, NoExpand("[REDACTED:email]"))
        .into_owned();
    out = p
        .ipv4
        .replace_all(&out, NoExpand("[REDACTED:ipv4]"))
        .into_owned();
    out = redact_phone(&out);
    out = p
        .api_key_header
        .replace_all(&out, |c: &regex::Captures<'_>| {
            let (quote, name) = match (c.get(2), c.get(3)) {
                (Some(name), _) => ("\"", name.as_str()),
                (None, Some(name)) => ("", name.as_str()),
                (None, None) => ("", ""),
            };
            let value = if c[5].starts_with('"') {
                "\"[REDACTED:api_key_header]\""
            } else {
                "[REDACTED:api_key_header]"
            };
            format!("{}{quote}{name}{quote}{}{value}", &c[1], &c[4])
        })
        .into_owned();
    out = p
        .api_key_query
        .replace_all(&out, |c: &regex::Captures<'_>| {
            format!("{}[REDACTED:api_key_query]", &c[1])
        })
        .into_owned();
    p.card
        .replace_all(&out, |c: &regex::Captures<'_>| {
            let digits: String = c[0].chars().filter(char::is_ascii_digit).collect();
            if luhn(&digits) {
                "[REDACTED:credit_card]".to_owned()
            } else {
                c[0].to_owned()
            }
        })
        .into_owned()
}

/// `redactLocalPaths(input)`.
pub(crate) fn redact_local_paths(input: &str) -> String {
    if input.is_empty() {
        return String::new();
    }
    let p = patterns();
    let mark = |c: &regex::Captures<'_>| format!("{}[REDACTED:path]", &c[1]);
    let out = p.file_path.replace_all(input, mark).into_owned();
    let out = p.posix_path.replace_all(&out, mark).into_owned();
    p.windows_path.replace_all(&out, mark).into_owned()
}

/// `redactPromptText(input)`.
pub(crate) fn redact_prompt_text(input: &str) -> String {
    redact_local_paths(&redact_secrets(input))
}
