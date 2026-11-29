//! OD-A8: the local files an HTML page links to, so a hand-off can hold them. Reads `img` and
//! `source` addresses, stylesheet links, script sources and CSS `url()` and `@import`, and says
//! where each address leads. A small reader, not a browser: addresses a script builds are not seen.
//! Every pass over the text moves forward only, so a hostile page is read in linear time. Pure, no IO.

/// The largest linked file a bundle takes.
pub const ASSET_MAX_BYTES: usize = 10 * 1024 * 1024;
/// The most bytes of linked files one bundle takes.
pub const ASSETS_MAX_BYTES: usize = 40 * 1024 * 1024;
/// The most linked files read for one bundle.
pub const ASSETS_MAX_FILES: usize = 200;
/// The longest project path a link may name.
const PATH_MAX: usize = 400;
/// An address longer than this is cut where it is listed.
const LISTED_MAX_CHARS: usize = 300;

/// What was found when a linked file was read.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AssetFile {
    Found(Vec<u8>),
    /// The project folder has no such file.
    Missing,
    TooLarge,
}

/// One address as written in a page or a stylesheet.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Link {
    pub url: String,
    /// Its own links count too.
    pub stylesheet: bool,
}

impl Link {
    fn file(url: String) -> Self {
        Link {
            url,
            stylesheet: false,
        }
    }
}

/// Where an address leads.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Target {
    /// A file of the project folder, by its path.
    File(String),
    /// A web address: listed, never fetched.
    Remote(String),
    /// Not inside the project folder.
    Outside(String),
    /// Nothing to bundle: empty, an anchor, `data:`, `mailto:` and the like.
    Ignored,
}

/// What relative addresses start from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Base {
    /// A folder of the project; empty for its root.
    Dir(String),
    /// A `<base href>` on the web.
    Remote(String),
    Outside,
}

/// The folder of a project path.
pub fn folder_of(path: &str) -> &str {
    path.rsplit_once('/').map_or("", |(folder, _)| folder)
}

/// An address safe to write into a list: no spaces or line breaks, and not endless.
fn listed(url: &str) -> String {
    let mut out = String::new();
    for (at, c) in url.chars().enumerate() {
        if at == LISTED_MAX_CHARS {
            out.push('…');
            break;
        }
        if c.is_whitespace() || c.is_control() {
            out.push_str("%20");
        } else {
            out.push(c);
        }
    }
    out
}

fn scheme(url: &str) -> Option<&str> {
    let (head, _) = url.split_once(':')?;
    let mut chars = head.chars();
    let named = chars.next()?.is_ascii_alphabetic()
        && chars.all(|c| c.is_ascii_alphanumeric() || "+.-".contains(c));
    named.then_some(head)
}

/// `%XX` decoded; a part that does not decode to text is kept as written.
fn decoded(part: &str) -> String {
    let bytes = part.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut at = 0;
    while at < bytes.len() {
        let hex = |i: usize| bytes.get(i).and_then(|&b| char::from(b).to_digit(16));
        if bytes[at] == b'%'
            && let (Some(high), Some(low)) = (hex(at + 1), hex(at + 2))
        {
            out.push((high * 16 + low) as u8);
            at += 3;
        } else {
            out.push(bytes[at]);
            at += 1;
        }
    }
    String::from_utf8(out).unwrap_or_else(|_| part.to_owned())
}

/// The project path of a relative address from `folder`, or `None` when it leaves the project or
/// names a hidden file.
fn join(folder: &str, relative: &str) -> Option<String> {
    let mut parts: Vec<String> = folder
        .split('/')
        .filter(|p| !p.is_empty())
        .map(str::to_owned)
        .collect();
    let mut length = folder.len();
    for part in relative.split('/') {
        let part = decoded(part);
        match part.as_str() {
            "" | "." => {}
            ".." => {
                length = length.saturating_sub(parts.pop()?.len() + 1);
            }
            _ => {
                length += part.len() + 1;
                let odd = part.starts_with('.')
                    || part.contains(['/', '\\'])
                    || part.chars().any(char::is_control);
                if odd || length > PATH_MAX {
                    return None;
                }
                parts.push(part);
            }
        }
    }
    Some(parts.join("/"))
}

impl Base {
    /// The base of a page in `folder` whose `<base href>` is `href`.
    pub fn of(folder: &str, href: Option<&str>) -> Base {
        let from = Base::Dir(folder.to_owned());
        let Some(href) = href.map(str::trim).filter(|h| !h.is_empty()) else {
            return from;
        };
        if href.starts_with("//") || scheme(href).is_some() {
            return Base::Remote(href.to_owned());
        }
        if href.starts_with('/') {
            return Base::Outside;
        }
        // The folder the base names: everything up to its last slash.
        match join(
            folder,
            folder_of(href.split(['?', '#']).next().unwrap_or("")),
        ) {
            Some(folder) => Base::Dir(folder),
            None => Base::Outside,
        }
    }

    pub fn resolve(&self, href: &str) -> Target {
        let url: String = href
            .trim_matches(|c: char| c.is_ascii_whitespace())
            .chars()
            .filter(|c| !matches!(c, '\t' | '\n' | '\r'))
            .map(|c| if c == '\\' { '/' } else { c })
            .collect();
        if url.is_empty() || url.starts_with(['#', '?']) {
            return Target::Ignored;
        }
        if url.starts_with("//") {
            return Target::Remote(listed(&url));
        }
        if let Some(scheme) = scheme(&url) {
            return if scheme.eq_ignore_ascii_case("http") || scheme.eq_ignore_ascii_case("https") {
                Target::Remote(listed(&url))
            } else {
                Target::Ignored
            };
        }
        let folder = match self {
            Base::Remote(base) => {
                let folder = base.rfind('/').map_or(base.as_str(), |at| &base[..=at]);
                return Target::Remote(listed(&format!("{folder}{url}")));
            }
            Base::Outside => return Target::Outside(listed(&url)),
            Base::Dir(folder) => folder,
        };
        let path = url.split(['?', '#']).next().unwrap_or("");
        if path.starts_with('/') {
            return Target::Outside(listed(&url));
        }
        // A folder is not a file.
        if path.ends_with('/') {
            return Target::Ignored;
        }
        match join(folder, path) {
            Some(file) if file.is_empty() => Target::Ignored,
            Some(file) => Target::File(file),
            None => Target::Outside(listed(&url)),
        }
    }
}

/// Where `find` next starts at or after `from`, ignoring ASCII case; the end when it does not.
fn seek(text: &[u8], from: usize, find: &[u8]) -> usize {
    let first = find[0];
    let mut at = from;
    while at + find.len() <= text.len() {
        if text[at] == first && text[at..at + find.len()].eq_ignore_ascii_case(find) {
            return at;
        }
        at += 1;
    }
    text.len()
}

/// The character references an address may be written with.
fn unescaped(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    let mut rest = value;
    while let Some(at) = rest.find('&') {
        out.push_str(&rest[..at]);
        rest = &rest[at..];
        let end = rest.bytes().take(12).position(|b| b == b';');
        let named = end.and_then(|end| {
            let name = &rest[1..end];
            let c = match name {
                "amp" => Some('&'),
                "lt" => Some('<'),
                "gt" => Some('>'),
                "quot" => Some('"'),
                "apos" => Some('\''),
                _ => name.strip_prefix('#').and_then(|number| {
                    let code = match number.strip_prefix(['x', 'X']) {
                        Some(hex) => u32::from_str_radix(hex, 16).ok(),
                        None => number.parse().ok(),
                    };
                    code.and_then(char::from_u32)
                }),
            };
            c.map(|c| (c, end))
        });
        match named {
            Some((c, end)) => {
                out.push(c);
                rest = &rest[end + 1..];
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

/// A start tag's attributes, from just after its name; returns where the tag ends.
fn attributes(html: &str, mut at: usize) -> (Vec<(String, String)>, usize) {
    let text = html.as_bytes();
    let space = |at: usize| text.get(at).is_some_and(u8::is_ascii_whitespace);
    let mut found: Vec<(String, String)> = Vec::new();
    loop {
        while space(at) || text.get(at) == Some(&b'/') {
            at += 1;
        }
        match text.get(at) {
            None => return (found, at),
            Some(b'>') => return (found, at + 1),
            Some(_) => {}
        }
        let start = at;
        // The first character belongs to the name even when it is an equals sign.
        at += 1;
        while at < text.len() && !space(at) && !matches!(text[at], b'=' | b'>' | b'/') {
            at += 1;
        }
        let name = String::from_utf8_lossy(&text[start..at]).to_ascii_lowercase();
        while space(at) {
            at += 1;
        }
        let mut value = String::new();
        if text.get(at) == Some(&b'=') {
            at += 1;
            while space(at) {
                at += 1;
            }
            let (from, to) = match text.get(at) {
                Some(&quote @ (b'"' | b'\'')) => {
                    let from = at + 1;
                    let to = seek(text, from, &[quote]);
                    at = (to + 1).min(text.len());
                    (from, to)
                }
                _ => {
                    let from = at;
                    while at < text.len() && !space(at) && text[at] != b'>' {
                        at += 1;
                    }
                    (from, at)
                }
            };
            value = unescaped(&html[from..to]);
        }
        // Only the names read below are kept, and the first of each wins.
        let wanted = matches!(name.as_str(), "src" | "srcset" | "href" | "rel" | "style");
        if wanted && !found.iter().any(|(n, _)| *n == name) {
            found.push((name, value));
        }
    }
}

/// The addresses of a page, and its first `<base href>`.
pub fn html_links(html: &str) -> (Vec<Link>, Option<String>) {
    let text = html.as_bytes();
    let mut links = Vec::new();
    let mut base = None;
    let mut at = 0;
    while at < text.len() {
        if text[at] != b'<' {
            at += 1;
            continue;
        }
        if text[at..].starts_with(b"<!--") {
            at = seek(text, at + 2, b"-->") + 3;
            continue;
        }
        if matches!(text.get(at + 1), Some(b'!' | b'?' | b'/')) {
            at = seek(text, at + 1, b">") + 1;
            continue;
        }
        if !text.get(at + 1).is_some_and(u8::is_ascii_alphabetic) {
            at += 1;
            continue;
        }
        let start = at + 1;
        at = start;
        while at < text.len() && !text[at].is_ascii_whitespace() && !matches!(text[at], b'>' | b'/')
        {
            at += 1;
        }
        let tag = String::from_utf8_lossy(&text[start..at]).to_ascii_lowercase();
        let (found, end) = attributes(html, at);
        at = end;
        let of = |name: &str| found.iter().find(|(n, _)| n == name).map(|(_, v)| v);
        match tag.as_str() {
            "base" if base.is_none() => base = of("href").cloned(),
            "img" | "source" => {
                links.extend(of("src").cloned().map(Link::file));
                if let Some(set) = of("srcset") {
                    // "a.png 1x, b.png 2x": the address is the first word of each part.
                    let each = set.split(", ").flat_map(|part| part.split(",\n"));
                    let words = each.filter_map(|part| part.split_whitespace().next());
                    links.extend(words.map(|w| Link::file(w.trim_end_matches(',').to_owned())));
                }
            }
            "script" => links.extend(of("src").cloned().map(Link::file)),
            "link" => {
                let sheet = of("rel").is_some_and(|rel| {
                    rel.split_ascii_whitespace()
                        .any(|r| r.eq_ignore_ascii_case("stylesheet"))
                });
                if sheet && let Some(href) = of("href") {
                    links.push(Link {
                        url: href.clone(),
                        stylesheet: true,
                    });
                }
            }
            _ => {}
        }
        if let Some(style) = of("style") {
            links.extend(css_links(style));
        }
        // What is inside these is text, not markup.
        if matches!(tag.as_str(), "script" | "style" | "textarea" | "title") {
            let close = format!("</{tag}");
            let to = seek(text, at, close.as_bytes());
            if tag == "style" {
                links.extend(css_links(&html[at..to]));
            }
            at = to;
        }
    }
    (links, base)
}

/// The addresses of a stylesheet: every `url()` and `@import`, not those inside comments or text.
pub fn css_links(css: &str) -> Vec<Link> {
    let text = css.as_bytes();
    let space = |at: usize| text.get(at).is_some_and(u8::is_ascii_whitespace);
    // Where the string opened at `at` ends: its quote, or the end of the line it was left open on.
    let closing = |at: usize| {
        let quote = text[at];
        let mut i = at + 1;
        while i < text.len() && text[i] != quote && text[i] != b'\n' {
            i += if text[i] == b'\\' { 2 } else { 1 };
        }
        i.min(text.len())
    };
    // A string's value: a backslash before a quote, space or bracket stands for that character.
    let value = |from: usize, to: usize| css[from..to].replace('\\', "");
    let mut links = Vec::new();
    let mut import = false;
    let mut at = 0;
    while at < text.len() {
        let c = text[at];
        if text[at..].starts_with(b"/*") {
            at = seek(text, at + 2, b"*/") + 2;
        } else if c == b'"' || c == b'\'' {
            let to = closing(at);
            if import {
                links.push(Link {
                    url: value(at + 1, to),
                    stylesheet: true,
                });
                import = false;
            }
            at = to + 1;
        } else if text[at..].len() >= 7 && text[at..at + 7].eq_ignore_ascii_case(b"@import") {
            import = true;
            at += 7;
        } else if text[at..].len() >= 4
            && text[at..at + 4].eq_ignore_ascii_case(b"url(")
            && !(at > 0 && (text[at - 1].is_ascii_alphanumeric() || b"-_".contains(&text[at - 1])))
        {
            let mut from = at + 4;
            while space(from) {
                from += 1;
            }
            let (url, end) = match text.get(from) {
                Some(b'"' | b'\'') => {
                    let to = closing(from);
                    (value(from + 1, to), to + 1)
                }
                _ => {
                    let mut to = from;
                    while to < text.len() && !matches!(text[to], b')' | b'"' | b'\'' | b'\n') {
                        to += 1;
                    }
                    (value(from, to).trim().to_owned(), to)
                }
            };
            links.push(Link {
                url,
                stylesheet: import,
            });
            import = false;
            at = end;
        } else {
            if c == b';' {
                import = false;
            }
            at += 1;
        }
    }
    links
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(folder: &str, href: &str) -> Target {
        Base::of(folder, None).resolve(href)
    }

    fn file(path: &str) -> Target {
        Target::File(path.to_owned())
    }

    #[test]
    fn a_relative_address_is_a_path_inside_the_project() {
        assert_eq!(at("", "img/a.png"), file("img/a.png"));
        assert_eq!(
            at("pages/sub", "../../img/./a.png?v=1#x"),
            file("img/a.png")
        );
        assert_eq!(at("pages", " my%20file.png "), file("pages/my file.png"));
        assert_eq!(at("", "a\\b.png"), file("a/b.png"));
        assert_eq!(at("", "%zz.png"), file("%zz.png"));
        for outside in [
            "../a.png",
            "%2e%2e/a.png",
            "a/%2F..%2Fb",
            ".od/x",
            "/a.png",
            "a%00.png",
        ] {
            assert!(matches!(at("", outside), Target::Outside(_)), "{outside}");
        }
        for ignored in [
            "",
            "#top",
            "?q=1",
            "data:image/png;base64,AA==",
            "mailto:a@example.com",
            "javascript:alert(1)",
            "file:///etc/passwd",
            "C:/x",
            "img/",
        ] {
            assert_eq!(at("", ignored), Target::Ignored, "{ignored}");
        }
    }

    #[test]
    fn a_web_address_is_remote_and_written_on_one_line() {
        let remote = |url: &str| Target::Remote(url.to_owned());
        assert_eq!(
            at("", "HTTPS://example.com/a b"),
            remote("HTTPS://example.com/a%20b")
        );
        assert_eq!(at("", "//example.com/a"), remote("//example.com/a"));
        let long = at("", &format!("http://example.com/{}", "a".repeat(900)));
        assert!(matches!(long, Target::Remote(url) if url.chars().count() == 301));
    }

    #[test]
    fn a_base_address_moves_every_relative_one() {
        let on = |base: &str| Base::of("pages", Some(base)).resolve("a.png");
        assert_eq!(on("../img/"), file("img/a.png"));
        assert_eq!(on("sub/page.html"), file("pages/sub/a.png"));
        assert_eq!(
            on("https://example.com/x/y"),
            Target::Remote("https://example.com/x/a.png".into())
        );
        assert!(matches!(on("/root/"), Target::Outside(_)));
        assert!(matches!(on("../../up/"), Target::Outside(_)));
        let (links, base) = html_links("<base href='img/'><base href=other/><img src=a.png>");
        assert_eq!(base.as_deref(), Some("img/"));
        assert_eq!(links, [Link::file("a.png".into())]);
    }

    #[test]
    fn a_reference_in_an_address_is_read_as_its_character() {
        let (links, _) = html_links(r#"<img src="a&amp;b&#32;c&#x2e;png&nope;&">"#);
        assert_eq!(links[0].url, "a&b c.png&nope;&");
    }

    #[test]
    fn stylesheet_imports_are_stylesheets_and_other_text_is_left_alone() {
        let links = css_links(
            "@import 'a.css'; @import url(b.css) screen; x { y: URL( c.png ) } myurl(d.png) \"url(e.png)\" /*url(f.png)*/",
        );
        let found: Vec<(&str, bool)> = links
            .iter()
            .map(|l| (l.url.as_str(), l.stylesheet))
            .collect();
        assert_eq!(found, [("a.css", true), ("b.css", true), ("c.png", false)]);
    }
}
