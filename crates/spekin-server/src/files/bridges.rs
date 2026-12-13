//! The engine's preview bridges (card OD-B4): what a page asked with `odPreviewBridge` or
//! `odMotionPreview=1` gets, the `<base>` on its preview scope, and the swap of a Vite entry page's
//! asset links. The scripts are the engine's own, copied as data into `bridges/`
//! (`tools/parity/preview-bridges.mjs`; Apache-2.0, see NOTICE). The rules around them are
//! `applyUrlPreviewBridgesToHtml`, `daemonSanitizeTitleInDoc`, `injectProjectPreviewBase` and the
//! motion player's, rewritten in Rust.

mod html;

use std::sync::LazyLock;

use regex::{Captures, Regex};

use super::encode_path;
use html::{JS_SPACE, Tag};

/// Each copied script, by its file's name.
#[cfg(test)]
const SCRIPTS: [(&str, &str); 11] = [
    ("buildfocus.html", BUILD_FOCUS),
    ("focus.html", FOCUS),
    ("motion-player.html", MOTION_PLAYER),
    ("observability.html", OBSERVABILITY),
    ("redirect.html", REDIRECT),
    ("redirect-blocking.html", REDIRECT_BLOCKING),
    ("sandbox.html", SANDBOX_SHIM),
    ("scroll.html", SCROLL),
    ("selection.html", SELECTION),
    ("snapshot.html", SNAPSHOT),
    ("visibility.html", VISIBILITY),
];
const BUILD_FOCUS: &str = include_str!("bridges/buildfocus.html");
const FOCUS: &str = include_str!("bridges/focus.html");
const MOTION_PLAYER: &str = include_str!("bridges/motion-player.html");
const OBSERVABILITY: &str = include_str!("bridges/observability.html");
const REDIRECT: &str = include_str!("bridges/redirect.html");
const REDIRECT_BLOCKING: &str = include_str!("bridges/redirect-blocking.html");
const SANDBOX_SHIM: &str = include_str!("bridges/sandbox.html");
const SCROLL: &str = include_str!("bridges/scroll.html");
const SELECTION: &str = include_str!("bridges/selection.html");
const SNAPSHOT: &str = include_str!("bridges/snapshot.html");
const VISIBILITY: &str = include_str!("bridges/visibility.html");
/// The script that tells the app which preview scope a page reads from; one slot for the scope.
const BASE_BRIDGE: &str = include_str!("bridges/base-bridge.html");
const SCOPE_SLOT: &str = "__OD_INITIAL_SCOPE__";

/// Larger pages are sent as stored, in the parts asked for: no bridge and no Vite swap.
pub(crate) const MAX_BRIDGED_BYTES: u64 = 2 * 1024 * 1024;

/// A fixed pattern; `{s}` stands for JavaScript's white space.
fn pattern(source: &str) -> Regex {
    Regex::new(&source.replace("{s}", &format!("[{JS_SPACE}]"))).expect("a fixed pattern")
}

macro_rules! patterns {
    ($($name:ident = $source:literal;)*) => {
        $(static $name: LazyLock<Regex> = LazyLock::new(|| pattern($source));)*
    };
}

// All of these read a lowercased copy of the page (ASCII only, so offsets match).
patterns! {
    NAVIGATES_CALL = r"(?-u:\b)location{s}*\.{s}*(?:reload|replace|assign){s}*\(";
    NAVIGATES_HREF = r"(?-u:\b)location{s}*\.{s}*href{s}*=[^=]";
    NAVIGATES_SET = r"(?-u:\b)(?:window|document|self|top|parent){s}*\.{s}*location{s}*=[^=]";
    MOTION_META = r#"^<meta(?-u:\b)[^>]*(?-u:\b)name{s}*={s}*["']od-motion-output["']"#;
    META_TAG = r"^<meta(?-u:\b)[^>]*>";
    VIDEO_CONTENT = r#"(?-u:\b)content{s}*={s}*(?:["']video["']|video(?:{s}|/?>))"#;
    COMPOSITION = r"^<[^/!][^>]*(?-u:\b)data-composition-id{s}*=";
    PLAYER_START = r"^<script(?-u:\b)[^>]*(?-u:\b)data-od-motion-source-player(?-u:\b)";
    PLAYER_WHOLE = r"^<script(?-u:\b)[^>]*>(?s:.)*?</script{s}*>";
    FOREIGN = r"<(?:svg|math)[\t\n\x0C\r />]";
    VITE_ENTRY = r#"<script(?-u:\b)[^>]*(?-u:\b)type{s}*={s}*["']module["'][^>]*(?-u:\b)src{s}*={s}*["']/src/[^"']+["'][^>]*>{s}*</script>"#;
    ROOT_ASSET = r#"(?-u:\b)(href|src){s}*={s}*(["'])/assets/"#;
}

/// JavaScript's white space, as `trim` and `\s` read it.
fn is_js_space(c: char) -> bool {
    matches!(c, '\t'..='\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}')
}

/// Put `script` just inside `<head>`, unless `marker` is already on the page.
fn after_head_open(page: String, marker: &str, script: &str) -> String {
    if page.contains(marker) {
        return page;
    }
    let inside = |tag| html::find_tag(&page, tag).and_then(|start| html::end_of_tag(&page, start));
    if let Some(end) = inside(Tag::HeadOpen) {
        return html::splice(&page, end + 1, script);
    }
    if let Some(end) = inside(Tag::HtmlOpen) {
        return html::splice(&page, end + 1, &format!("<head>{script}</head>"));
    }
    html::prepend_after_doctype(&page, script)
}

/// Put `script` just before `</body>`. A page with no such boundary often ends inside something
/// that would swallow appended text, so it goes near the top instead.
fn before_body_close(page: String, marker: &str, script: &str) -> String {
    if page.contains(marker) {
        return page;
    }
    if let Some(at) = html::find_tag(&page, Tag::BodyClose) {
        return html::splice(&page, at, script);
    }
    let head_end = html::find_tag(&page, Tag::HeadOpen).and_then(|s| html::end_of_tag(&page, s));
    if let Some(end) = head_end {
        return html::splice(&page, end + 1, script);
    }
    let html_end = html::find_tag(&page, Tag::HtmlOpen).and_then(|s| html::end_of_tag(&page, s));
    if let Some(end) = html_end {
        return html::splice(&page, end + 1, &format!("<head>{script}</head>"));
    }
    html::prepend_after_doctype(&page, script)
}

/// Whether a script of the page moves it somewhere else as it loads.
fn navigates_on_load(page: &str) -> bool {
    let lower = page.to_ascii_lowercase();
    [&NAVIGATES_CALL, &NAVIGATES_HREF, &NAVIGATES_SET]
        .iter()
        .any(|p| p.is_match(&lower))
}

fn is_motion_video(page: &str) -> bool {
    let Some(at) = html::find_pattern(page, &MOTION_META) else {
        return false;
    };
    let lower = page.to_ascii_lowercase();
    lower
        .get(at..)
        .and_then(|rest| META_TAG.find(rest))
        .is_some_and(|meta| VIDEO_CONTENT.is_match(meta.as_str()))
}

/// Add the motion player to a page that declares a video composition, replacing an older one.
fn with_motion_player(page: String) -> String {
    if !is_motion_video(&page) || html::find_pattern(&page, &COMPOSITION).is_none() {
        return page;
    }
    if let Some(at) = html::find_pattern(&page, &PLAYER_START) {
        let lower = page.to_ascii_lowercase();
        let whole = lower.get(at..).and_then(|rest| PLAYER_WHOLE.find(rest));
        let Some(end) = whole.map(|found| at + found.end()) else {
            return page;
        };
        return match (page.get(..at), page.get(at..end), page.get(end..)) {
            (Some(before), Some(old), Some(after))
                if !old.contains(r#"data-od-motion-source-player="11""#) =>
            {
                [before, MOTION_PLAYER, after].concat()
            }
            _ => page,
        };
    }
    match html::find_tag(&page, Tag::BodyClose) {
        Some(end) => html::splice(&page, end, MOTION_PLAYER),
        None => page + MOTION_PLAYER,
    }
}

/// The named references the engine resolves in a title.
const NAMED: &str = "agrave à aacute á acirc â atilde ã auml ä aring å aelig æ ccedil ç egrave è \
eacute é ecirc ê euml ë igrave ì iacute í icirc î iuml ï eth ð ntilde ñ ograve ò oacute ó ocirc ô \
otilde õ ouml ö oslash ø ugrave ù uacute ú ucirc û uuml ü yacute ý thorn þ yuml ÿ Agrave À Aacute Á \
Acirc Â Atilde Ã Auml Ä Aring Å AElig Æ Ccedil Ç Egrave È Eacute É Ecirc Ê Euml Ë Igrave Ì Iacute Í \
Icirc Î Iuml Ï ETH Ð Ntilde Ñ Ograve Ò Oacute Ó Ocirc Ô Otilde Õ Ouml Ö Oslash Ø Ugrave Ù Uacute Ú \
Ucirc Û Uuml Ü Yacute Ý THORN Þ ndash – mdash — lsquo ‘ rsquo ’ ldquo “ rdquo ” hellip … trade ™ \
reg ® copy © deg ° euro € pound £ yen ¥";

fn named_reference(name: &str) -> Option<&'static str> {
    let mut words = NAMED.split(' ');
    while let (Some(known), Some(text)) = (words.next(), words.next()) {
        if known == name {
            return Some(text);
        }
    }
    None
}

/// The references of a title, resolved in the engine's order, one kind after another.
fn decode_title(encoded: &str) -> String {
    static STEPS: LazyLock<[(Regex, &'static str); 5]> = LazyLock::new(|| {
        [
            ("&[aA][mM][pP];", "&"),
            ("&[lL][tT];", "<"),
            ("&[gG][tT];", ">"),
            ("&[qQ][uU][oO][tT];", "\""),
            ("&[aA][pP][oO][sS];", "'"),
        ]
        .map(|(source, text)| (pattern(source), text))
    });
    static NAME: LazyLock<Regex> = LazyLock::new(|| pattern("&([A-Za-z]+);"));
    static DECIMAL: LazyLock<Regex> = LazyLock::new(|| pattern("&#([0-9]+);"));
    static HEX: LazyLock<Regex> = LazyLock::new(|| pattern("&#[xX]([0-9a-fA-F]+);"));
    let mut text = NAME
        .replace_all(encoded, |found: &Captures<'_>| {
            named_reference(&found[1]).map_or_else(|| found[0].to_owned(), str::to_owned)
        })
        .into_owned();
    for (step, plain) in STEPS.iter() {
        text = step.replace_all(&text, regex::NoExpand(plain)).into_owned();
    }
    for (numbers, base) in [(&DECIMAL, 10), (&HEX, 16)] {
        text = numbers
            .replace_all(&text, |found: &Captures<'_>| {
                let code = found[1].chars().fold(0_u32, |n, d| {
                    n.saturating_mul(base)
                        .saturating_add(d.to_digit(base).unwrap_or(0))
                });
                // A lone surrogate has no UTF-8: it is sent as U+FFFD, as out of range is.
                char::from_u32(code).unwrap_or('\u{fffd}').to_string()
            })
            .into_owned();
    }
    text
}

/// A title a "Save as PDF" file name can take.
fn safe_title(text: &str) -> String {
    let mut result = text.trim_matches(is_js_space);
    while let Some(rest) = result.strip_prefix("~$") {
        result = rest.trim_matches(is_js_space);
    }
    let mut safe = String::with_capacity(result.len());
    let mut replaced = false;
    for c in result.chars() {
        let bad = ":#%&*{}\\<>?/+|\"".contains(c);
        if !bad {
            safe.push(c);
        } else if !replaced {
            safe.push('-');
        }
        replaced = bad;
    }
    safe.trim_matches(is_js_space).to_owned()
}

/// Spekin's own script (not the engine's): it tells the board how tall the page is, so a frame
/// thumbnail shows the whole page, not its first 900 px (finding 8, 13 Dec 2026). It only posts
/// one number to the parent; the page stays sandboxed with no origin.
const PAGE_SIZE: &str = include_str!("page-size.html");
const PAGE_SIZE_MARKER: &str = "data-spk-page-size";

/// The page with the page-size script at the top of its head.
pub(crate) fn with_page_size(page: String) -> String {
    after_head_open(page, PAGE_SIZE_MARKER, PAGE_SIZE)
}

/// Named references a page title often has that the engine's table does not.
const TITLE_MARKS: [(&str, &str); 7] = [
    ("&middot;", "\u{b7}"),
    ("&nbsp;", " "),
    ("&bull;", "\u{2022}"),
    ("&laquo;", "\u{ab}"),
    ("&raquo;", "\u{bb}"),
    ("&rarr;", "\u{2192}"),
    ("&larr;", "\u{2190}"),
];

/// The most characters of a page title a frame shows.
const MOST_TITLE_CHARS: usize = 120;

/// The text of a page's own `<title>` in its head, decoded and on one line, for the frame's
/// name on the Design board (finding 9, 13 Dec 2026). `None` when the page has none, or an
/// empty one: the board then shows the file name.
pub(crate) fn page_title(page: &str) -> Option<String> {
    let limit = html::find_tag(page, Tag::HeadClose)
        .or_else(|| html::find_tag(page, Tag::BodyOpen))
        .unwrap_or(page.len());
    let (start, content, content_end, _) = html::title_range(page)?;
    if start >= limit {
        return None;
    }
    let text = decode_title(page.get(content..content_end)?);
    // The engine's table leaves out a few marks titles often use; they are read here only.
    let text = TITLE_MARKS
        .iter()
        .fold(text, |text, (name, mark)| text.replace(name, mark));
    let line = text
        .split(|c: char| c.is_whitespace() || is_js_space(c))
        .filter(|word| !word.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    if line.is_empty() {
        return None;
    }
    Some(line.chars().take(MOST_TITLE_CHARS).collect())
}

/// Rewrite the head's own `<title>`.
fn sanitize_title(page: String) -> String {
    let limit = html::find_tag(&page, Tag::HeadClose)
        .or_else(|| html::find_tag(&page, Tag::BodyOpen))
        .unwrap_or(page.len());
    let Some((start, content, content_end, end)) = html::title_range(&page) else {
        return page;
    };
    if start >= limit {
        return page;
    }
    match (
        page.get(..content),
        page.get(content..content_end),
        page.get(content_end..end),
        page.get(end..),
    ) {
        (Some(before), Some(title), Some(close), Some(after)) => {
            [before, &safe_title(&decode_title(title)), close, after].concat()
        }
        _ => page,
    }
}

/// The page with the bridges asked for; `None` when nothing was asked, so it goes out as stored.
/// `asked` is every value of `odPreviewBridge`; `motion` is `odMotionPreview=1`.
pub(crate) fn apply(page: &str, asked: &[String], motion: bool) -> Option<String> {
    let tokens: Vec<&str> = asked
        .iter()
        .flat_map(|value| value.split(|c| c == ',' || is_js_space(c)))
        .filter(|token| !token.is_empty())
        .collect();
    let wants = |names: &[&str]| tokens.iter().any(|t| names.contains(t));
    let scroll = wants(&["scroll", "1", "true"]);
    let selection = wants(&["selection", "comment", "comments", "annotation"]);
    let snapshot = wants(&["snapshot", "image", "capture"]);
    let observability = wants(&["observability", "errors", "diagnostics"]);
    let build_focus = wants(&["buildfocus", "build-focus"]);
    let sandbox = wants(&["sandbox", "storage"]);
    let focus = wants(&["focus"]);
    let redirect = wants(&["redirect"]);
    let any = [
        scroll,
        selection,
        snapshot,
        observability,
        build_focus,
        sandbox,
        focus,
        redirect,
    ];
    if !motion && !any.contains(&true) {
        return None;
    }
    let mut page = after_head_open(page.to_owned(), "data-od-preview-hidden-guard", VISIBILITY);
    page = with_motion_player(sanitize_title(page));
    // Each of these goes in at the start of `<head>`, so the last one put in runs first:
    // sandbox, redirect, observability, focus.
    if focus {
        page = after_head_open(page, "data-od-preview-focus-guard", FOCUS);
    }
    if observability {
        page = after_head_open(page, "data-od-preview-observability", OBSERVABILITY);
    }
    if redirect {
        let guard = if navigates_on_load(&page) {
            REDIRECT_BLOCKING
        } else {
            REDIRECT
        };
        page = after_head_open(page, "data-od-preview-redirect-guard", guard);
    }
    if sandbox {
        page = after_head_open(page, "data-od-sandbox-shim", SANDBOX_SHIM);
    }
    if build_focus {
        // Only a marked video waits for the host before it plays.
        if is_motion_video(&page) {
            page = html::prepend_after_doctype(
                &page,
                "<script>window.__odMotionPreview=true;</script>",
            );
        }
        page = before_body_close(page, "data-od-preview-build-focus", BUILD_FOCUS);
    }
    if scroll {
        page = before_body_close(page, "data-od-url-scroll-bridge", SCROLL);
    }
    if selection {
        page = before_body_close(page, "data-od-url-selection-bridge", SELECTION);
    }
    if snapshot {
        page = before_body_close(page, "data-od-url-snapshot-bridge", SNAPSHOT);
    }
    Some(page)
}

/// What the response header `x-od-motion-output` says of a page.
pub(crate) fn motion_output(page: &str) -> &'static str {
    if is_motion_video(page) {
        "video"
    } else {
        "html"
    }
}

/// Whether a page loads its module straight from `/src/`, as a Vite dev entry does.
pub(crate) fn is_vite_entry(page: &str) -> bool {
    VITE_ENTRY.is_match(&page.to_ascii_lowercase())
}

/// A Vite build's root links (`/assets/…`), made relative to the entry page.
pub(crate) fn rewrite_vite_assets(page: &str) -> String {
    let lower = page.to_ascii_lowercase();
    let part = |range: std::ops::Range<usize>| page.get(range).unwrap_or_default();
    let mut out = String::with_capacity(page.len());
    let mut done = 0;
    for found in ROOT_ASSET.captures_iter(&lower) {
        let (Some(whole), Some(name), Some(quote)) = (found.get(0), found.get(1), found.get(2))
        else {
            continue;
        };
        out.push_str(part(done..whole.start()));
        out.push_str(part(name.range()));
        out.push('=');
        out.push_str(part(quote.range()));
        out.push_str("dist/assets/");
        done = whole.end();
    }
    out.push_str(part(done..page.len()));
    out
}

/// Node's `path.posix.dirname`.
fn dirname(path: &str) -> &str {
    let b = path.as_bytes();
    let mut matched_slash = true;
    for i in (1..b.len()).rev() {
        if b.get(i) != Some(&b'/') {
            matched_slash = false;
        } else if !matched_slash {
            return if i == 1 && path.starts_with('/') {
                "//"
            } else {
                path.get(..i).unwrap_or(".")
            };
        }
    }
    if path.starts_with('/') { "/" } else { "." }
}

/// The page with a `<base>` on its preview scope, so what it asks for by a relative address stays
/// under that scope; `None` when the page brings a base of its own. `owner` is the file's path.
pub(crate) fn with_preview_base(
    page: &str,
    project: &str,
    owner: &str,
    scope: &str,
    expires: i64,
) -> Option<String> {
    if html::find_tag(page, Tag::BaseOpen).is_some() {
        return None;
    }
    if FOREIGN.is_match(&page.to_ascii_lowercase()) && html::has_base_in_foreign_content(page) {
        return None;
    }
    let folder = match dirname(owner) {
        "." => String::new(),
        dir => format!("{}/", encode_path(dir)),
    };
    let href = format!(
        "/api/projects/{}/preview/{}/{folder}",
        encode_path(project),
        encode_path(scope)
    );
    let initial = format!(
        "{{\"href\":{},\"expiresAt\":{expires}}}",
        serde_json::Value::from(href.as_str())
    )
    .replace('<', "\\u003c");
    let script = format!(
        "<base href=\"{href}\" data-od-project-preview-base>{}",
        BASE_BRIDGE.replacen(SCOPE_SLOT, &initial, 1)
    );
    let head_end = html::find_tag(page, Tag::HeadOpen).and_then(|s| html::end_of_tag(page, s));
    Some(match head_end {
        Some(end) => html::splice(page, end + 1, &script),
        None => html::prepend_after_doctype(page, &script),
    })
}

#[cfg(test)]
mod tests {
    //! The golden answers are the engine's own functions on made-up pages
    //! (`tools/parity/preview-golden.mjs`). `SPEKIN_PREVIEW_GOLDEN` names a larger one-off run.
    use super::*;
    use serde_json::Value;

    fn cases() -> Vec<Value> {
        let text = match std::env::var("SPEKIN_PREVIEW_GOLDEN") {
            Ok(path) => std::fs::read_to_string(path).expect("the named golden file"),
            Err(_) => include_str!("../../tests/fixtures/preview_golden.json").to_owned(),
        };
        serde_json::from_str(&text).expect("golden JSON")
    }

    /// A recorded answer with the scripts put back where their names stand.
    fn full(short: &str) -> String {
        let mut text = short.to_owned();
        for (name, script) in SCRIPTS {
            text = text.replace(&format!("«{name}»"), script);
        }
        let (before, after) = BASE_BRIDGE.split_once(SCOPE_SLOT).expect("one slot");
        text.replace("«base:", before).replace(":base»", after)
    }

    #[test]
    fn golden_pages_get_the_engines_answers() {
        let tags = [
            ("baseOpen", Tag::BaseOpen),
            ("bodyClose", Tag::BodyClose),
            ("bodyOpen", Tag::BodyOpen),
            ("headClose", Tag::HeadClose),
            ("headOpen", Tag::HeadOpen),
            ("htmlOpen", Tag::HtmlOpen),
            ("titleOpen", Tag::TitleOpen),
        ];
        let mut wrong = Vec::new();
        let cases = cases();
        assert!(cases.len() > 300, "{} pages", cases.len());
        for case in &cases {
            let page = case["html"].as_str().expect("a page");
            let mut check = |what: String, same: bool| {
                if !same {
                    wrong.push(format!("{what} of {page:?}"));
                }
            };
            for (name, tag) in tags {
                let found = html::find_tag(page, tag).map_or(-1, |at| at as i64);
                check(
                    name.to_owned(),
                    Some(found) == case["offsets"][name].as_i64(),
                );
            }
            check(
                "prepend".into(),
                case["prepended"] == html::prepend_after_doctype(page, "«p»"),
            );
            check(
                "title".into(),
                case["title"] == sanitize_title(page.to_owned()),
            );
            let built = is_vite_entry(page).then(|| rewrite_vite_assets(page));
            check("vite".into(), case["vite"].as_str() == built.as_deref());
            for asked in case["apply"].as_array().expect("asks") {
                let bridges: Vec<String> =
                    serde_json::from_value(asked["bridge"].clone()).expect("names");
                let motion = asked["motion"] == true;
                let expected = asked["out"].as_str().map(full);
                let out = apply(page, &bridges, motion).filter(|out| out != page);
                check(format!("apply {bridges:?} {motion}"), out == expected);
            }
            if let Some(owner) = case["base"]["owner"].as_str() {
                let expected = case["base"]["out"].as_str().map(full);
                let out = with_preview_base(
                    page,
                    "meranti-yard",
                    owner,
                    "scope-123456",
                    1_795_000_000_000,
                );
                check("base".into(), out == expected);
            }
        }
        assert!(
            wrong.is_empty(),
            "{} differences, first:\n{}",
            wrong.len(),
            wrong.iter().take(8).cloned().collect::<Vec<_>>().join("\n")
        );
    }

    /// A `<base>` inside `<svg>` or `<math>` governs the page only where the parser is back in HTML.
    #[test]
    fn a_base_in_foreign_content_counts_only_where_the_parser_reads_html() {
        let none =
            |page: &str| with_preview_base(page, "p", "index.html", "scope-123456", 1).is_none();
        assert!(none(
            "<head></head><svg><foreignObject><base href=x></foreignObject></svg>"
        ));
        assert!(none("<svg><desc><div><base href=x></div></desc></svg>"));
        assert!(none(
            "<math><annotation-xml encoding='text/html'><base href=x></annotation-xml></math>"
        ));
        assert!(!none("<head></head><svg><base href=x></svg>"));
        assert!(!none(
            "<svg><foreignObject><template><base href=x></template></foreignObject></svg>"
        ));
        assert!(!none(
            "<svg><foreignObject><script>'<base href=x>'</script></foreignObject></svg>"
        ));
        assert!(!none(
            "<math><annotation-xml><base href=x></annotation-xml></math>"
        ));
    }
}
