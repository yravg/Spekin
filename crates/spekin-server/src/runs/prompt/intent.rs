//! OD-B19 (run card 3c): the conversation's intent signals, as the daemon reads and latches them
//! (prompts/system.ts `extractUserAuthoredSignalText`, `detectDeckIntentSignal`,
//! `detectMediaIntentSignal`, `detectPlatformIntentSignal`; contracts od-next-device-frame.ts
//! `detectOdNextDevicePlatformFromText`; db.ts `latchConversationIntentSignals`). The deck, media and
//! platform signals gate blocks of the legacy system prompt; the device platform only feeds OD Next and
//! the run's analytics, but it is latched with the others.
//!
//! Ported from the OpenDesign daemon (Apache-2.0, copyright the OpenDesign authors; see NOTICE).

use std::sync::OnceLock;

use regex::Regex;
use rusqlite::{Connection, OptionalExtension, types::ValueRef};

use super::{JS_SPACE, js_trim};

/// What a turn's words (or the conversation, latched) say.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(crate) struct Signals {
    pub deck: bool,
    pub media: bool,
    pub platform: bool,
    /// `ios`, `android` or `mobile-neutral`.
    pub device_platform: Option<&'static str>,
}

impl Signals {
    /// `JSON.stringify` of the daemon's record, as `conversations.intent_signals_json` keeps it.
    pub(crate) fn json(&self) -> String {
        let device = match self.device_platform {
            Some(p) => format!("\"{p}\""),
            None => "null".to_owned(),
        };
        format!(
            "{{\"deck\":{},\"media\":{},\"platform\":{},\"devicePlatform\":{device}}}",
            self.deck, self.media, self.platform
        )
    }
}

/// A JavaScript regular expression (no `u` flag) as this crate's engine reads it: `\s` is JavaScript's
/// white space, `\d` ASCII digits, `\b` the ASCII word boundary, and with `ignore_case` every ASCII
/// letter matches both cases and nothing else (JavaScript never folds a non-ASCII character onto an
/// ASCII one: `ſ` is not `s`).
pub(crate) fn js_regex(pattern: &str, ignore_case: bool) -> Regex {
    let mut out = String::with_capacity(pattern.len() * 2);
    let mut class = false;
    let mut chars = pattern.chars();
    while let Some(c) = chars.next() {
        match c {
            '\\' => match chars.next() {
                Some('s') if class => out.push_str(JS_SPACE),
                Some('s') => out.push_str(&format!("[{JS_SPACE}]")),
                Some('d') if class => out.push_str("0-9"),
                Some('d') => out.push_str("[0-9]"),
                Some('b') => out.push_str(r"(?-u:\b)"),
                Some(other) => {
                    out.push('\\');
                    out.push(other);
                }
                None => out.push('\\'),
            },
            '[' if !class => {
                class = true;
                out.push(c);
            }
            ']' if class => {
                class = false;
                out.push(c);
            }
            c if ignore_case && c.is_ascii_alphabetic() => {
                let (lower, upper) = (c.to_ascii_lowercase(), c.to_ascii_uppercase());
                if class {
                    out.push(lower);
                    out.push(upper);
                } else {
                    out.push('[');
                    out.push(lower);
                    out.push(upper);
                    out.push(']');
                }
            }
            c => out.push(c),
        }
    }
    Regex::new(&out).expect("a JavaScript pattern")
}

struct Patterns {
    deck: Regex,
    media: Regex,
    platform: Regex,
    ios: Regex,
    android: Regex,
    mobile_app: Regex,
    non_phone: Regex,
    form_header: Regex,
    form_answer: Regex,
}

fn patterns() -> &'static Patterns {
    static PATTERNS: OnceLock<Patterns> = OnceLock::new();
    PATTERNS.get_or_init(|| Patterns {
        deck: js_regex(
            r"\b(slides?|deck|keynote|presentation|power\s?point|pitch\s?deck|(?:seed|pre[-\s]?seed|investor|fundraising|startup)\s+pitch|ppt(x)?|slideshow|carousel)\b|幻灯|简报|讲稿|演示|路演|汇报|宣讲|课件|讲解|演讲|提案",
            true,
        ),
        media: js_regex(
            r"\b(image|images|photo|picture|video|audio|music|voice(over)?|sound|illustration|logo|banner|poster|icon set|wallpaper|avatar|imagen|midjourney|flux|veo|sora|suno)\b|图片|图像|生成图|配图|插画|海报|壁纸|头像|视频|短片|音频|音乐|配音|音效|表情包",
            true,
        ),
        platform: js_regex(
            r"\b(ios|iphone|ipad|android|tablet|responsive|mobile app|native app|desktop app|cross[- ]platform|multi[- ]platform)\b|移动端|手机端|安卓|苹果|平板|响应式|跨端|多端|双端",
            true,
        ),
        ios: js_regex(r"\b(?:ios|swiftui|uikit|app store)\b|iphone|苹果\s*(?:手机|app|应用)", true),
        android: js_regex(
            r"\b(?:android|jetpack compose|apk|harmonyos|harmony os|material (?:design|you|3)|google pixel|pixel\s?\d+|samsung galaxy|galaxy s\d+)\b|安卓|鸿蒙",
            true,
        ),
        mobile_app: js_regex(
            r"\b(?:mobile|phone|smartphone|handheld)[- ]?(?:app|application)s?\b|\bmobile[- ]first app\b|\bnative app\b|手机\s*(?:app|应用|端|软件)|移动(?:端|应用|\s*app)",
            true,
        ),
        non_phone: js_regex(r"\bresponsive\b|响应式|自适应|\bdesktop\b|桌面", true),
        form_header: js_regex(r"^\s*\[form answers(?:\s*[—\-:]\s*[^\]]+)?\]\s*$", true),
        form_answer: js_regex(r"^\s*-\s+[^:]*:\s*([^\n\r\x{2028}\x{2029}]*)$", false),
    })
}

const USER: &str = "## user";
const ASSISTANT: &str = "## assistant";
const CONTEXT_WARNING: &str = "## context warning";

/// `narrowFormAnswerSignalText`: a submitted form's answers count by their values only.
fn narrow_form_answers(body: &str) -> String {
    let p = patterns();
    let first = body.split('\n').find(|l| !js_trim(l).is_empty());
    if !first.is_some_and(|l| p.form_header.is_match(l)) {
        return body.to_owned();
    }
    body.split('\n')
        .map(|line| {
            if p.form_header.is_match(line) {
                return "";
            }
            match p.form_answer.captures(line) {
                Some(answer) => answer.get(1).map_or("", |m| m.as_str()),
                None => line,
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// `extractUserAuthoredSignalText`: the text of a request the user wrote themselves (the `## user`
/// sections of a packed transcript, a form's answer values).
pub(crate) fn user_authored(message: &str) -> String {
    if message.is_empty() {
        return String::new();
    }
    let lines: Vec<&str> = message
        .split('\n')
        .map(|l| l.strip_suffix('\r').unwrap_or(l))
        .collect();
    let packed = lines.contains(&USER)
        && lines
            .iter()
            .find(|l| !js_trim(l).is_empty())
            .is_some_and(|l| [USER, ASSISTANT, CONTEXT_WARNING].contains(l));
    if !packed {
        return narrow_form_answers(message);
    }
    let mut sections: Vec<Vec<&str>> = Vec::new();
    let mut in_user = false;
    for line in lines {
        if line == USER {
            sections.push(Vec::new());
            in_user = true;
        } else if line == ASSISTANT {
            in_user = false;
        } else if in_user && let Some(section) = sections.last_mut() {
            section.push(line);
        }
    }
    sections
        .iter()
        .map(|s| narrow_form_answers(&s.join("\n")))
        .collect::<Vec<_>>()
        .join("\n\n")
}

/// The detectors on texts already reduced to the user's own words (the daemon's
/// `OD_INTENT_SIGNAL_MODE=legacy` passes the whole texts instead).
pub(crate) fn detect(texts: &[&str]) -> Signals {
    let p = patterns();
    let any = |re: &Regex| texts.iter().any(|t| re.is_match(t));
    let joined = texts
        .iter()
        .filter(|t| !t.is_empty())
        .copied()
        .collect::<Vec<_>>()
        .join("\n");
    let device_platform = if joined.is_empty() {
        None
    } else if p.ios.is_match(&joined) {
        Some("ios")
    } else if p.android.is_match(&joined) {
        Some("android")
    } else if p.mobile_app.is_match(&joined) && !p.non_phone.is_match(&joined) {
        Some("mobile-neutral")
    } else {
        None
    };
    Signals {
        deck: any(&p.deck),
        media: any(&p.media),
        platform: any(&p.platform),
        device_platform,
    }
}

/// This turn's fresh signals (server.ts startChatRun): the user's own words of `message` and
/// `currentPrompt`.
pub(crate) fn fresh(message: &str, current_prompt: &str) -> Signals {
    detect(&[&user_authored(message), &user_authored(current_prompt)])
}

/// `normalizeIntentSignals`: a stored record (anything unreadable reads as none).
pub(crate) fn parse(stored: Option<&str>) -> Signals {
    let Some(value) = stored
        .filter(|s| !s.is_empty())
        .and_then(|s| serde_json::from_str::<serde_json::Value>(s).ok())
    else {
        return Signals::default();
    };
    let yes = |key: &str| value.get(key) == Some(&serde_json::Value::Bool(true));
    let device_platform = match value.get("devicePlatform").and_then(|v| v.as_str()) {
        Some("ios") => Some("ios"),
        Some("android") => Some("android"),
        Some("mobile-neutral") => Some("mobile-neutral"),
        _ => None,
    };
    Signals {
        deck: yes("deck"),
        media: yes("media"),
        platform: yes("platform"),
        device_platform,
    }
}

/// `readConversationIntentSignals`.
pub(crate) fn read(db: &Connection, conversation: &str) -> rusqlite::Result<Signals> {
    let stored: Option<Option<String>> = db
        .query_row(
            "SELECT intent_signals_json FROM conversations WHERE id = ?1",
            [conversation],
            |r| {
                Ok(match r.get_ref(0)? {
                    ValueRef::Text(t) => Some(String::from_utf8_lossy(t).into_owned()),
                    _ => None,
                })
            },
        )
        .optional()?;
    Ok(parse(stored.flatten().as_deref()))
}

/// The stored signals OR this turn's: booleans latch on, the first device platform stays.
pub(crate) fn merge(stored: Signals, fresh: Signals) -> Signals {
    Signals {
        deck: stored.deck || fresh.deck,
        media: stored.media || fresh.media,
        platform: stored.platform || fresh.platform,
        device_platform: stored.device_platform.or(fresh.device_platform),
    }
}

/// `latchConversationIntentSignals`: the stored signals OR this turn's (monotonic), written back
/// when they change, in one `BEGIN IMMEDIATE` transaction. A conversation with no row gets the fresh
/// signals and nothing is written.
pub(crate) fn latch(
    db: &Connection,
    conversation: &str,
    fresh: Signals,
) -> rusqlite::Result<Signals> {
    db.execute_batch("BEGIN IMMEDIATE")?;
    let result = (|| {
        let stored = read(db, conversation)?;
        let effective = merge(stored, fresh);
        if effective != stored {
            db.execute(
                "UPDATE conversations SET intent_signals_json = ?1 WHERE id = ?2",
                rusqlite::params![effective.json(), conversation],
            )?;
        }
        Ok(effective)
    })();
    match result {
        Ok(signals) => {
            db.execute_batch("COMMIT")?;
            Ok(signals)
        }
        Err(e) => {
            let _ = db.execute_batch("ROLLBACK");
            Err(e)
        }
    }
}
