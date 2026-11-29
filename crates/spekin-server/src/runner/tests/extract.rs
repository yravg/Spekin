//! Fenced `html` block extraction and the remote-resource rejection.

use super::super::extract::{extract_html, extract_html_blocks};

fn fenced(body: &str) -> String {
    format!("```html\n{body}\n```\n")
}

#[track_caller]
fn assert_rejected(body: &str) {
    let found = extract_html(&fenced(body));
    assert!(found.blocks.is_empty(), "accepted: {body}");
    assert_eq!(found.rejected.len(), 1, "{body}");
    assert_eq!(found.rejected[0].html, body);
    assert!(!found.rejected[0].reason.is_empty());
}

#[track_caller]
fn assert_accepted(body: &str) {
    let found = extract_html(&fenced(body));
    assert_eq!(found.blocks, vec![body.to_string()], "{:?}", found.rejected);
    assert!(found.rejected.is_empty());
}

#[test]
fn takes_each_html_block_in_order_without_the_fences() {
    let reply =
        "Two takes.\n\n```html\n<p>one</p>\n```\nand\n```HTML\n<p>two</p>\n<p>more</p>\n```\n";
    assert_eq!(
        extract_html_blocks(reply),
        vec!["<p>one</p>", "<p>two</p>\n<p>more</p>"]
    );
}

#[test]
fn ignores_other_languages_and_html_fences_nested_in_them() {
    let reply = "````markdown\n```html\n<p>quoted</p>\n```\n````\n```css\na{}\n```\n```\n<p>bare</p>\n```\n";
    assert_eq!(extract_html(reply), Default::default());
}

#[test]
fn handles_crlf_tildes_longer_fences_and_indented_fences() {
    assert_eq!(
        extract_html_blocks("~~~html\r\n<p>a</p>\r\n~~~\r\n"),
        vec!["<p>a</p>"]
    );
    assert_eq!(
        extract_html_blocks("````html\n<pre>\n```\n</pre>\n````\n"),
        vec!["<pre>\n```\n</pre>"]
    );
    assert_eq!(
        extract_html_blocks("1. Here:\n   ```html\n   <div>\n     x\n   </div>\n   ```\n"),
        vec!["<div>\n  x\n</div>"]
    );
}

#[test]
fn reports_an_unclosed_or_empty_block() {
    let open = extract_html("```html\n<p>cut");
    assert!(open.blocks.is_empty());
    assert!(open.rejected[0].reason.contains("not closed"));
    let empty = extract_html("```html\n\n```\n");
    assert!(empty.blocks.is_empty());
    assert!(empty.rejected[0].reason.contains("empty"));
}

#[test]
fn rejects_remote_src_and_href() {
    assert_rejected(r#"<img src="https://example.com/a.png">"#);
    assert_rejected(r#"<link rel="stylesheet" href='http://example.com/a.css'>"#);
    assert_rejected("<script src=https://example.com/a.js></script>");
    assert_rejected(r#"<IMG SRC = "HTTPS://example.com/a.png">"#);
    assert_rejected(r#"<a href="https://example.com">out</a>"#);
    assert_rejected(r#"<img src="//example.com/a.png">"#);
    assert_rejected(r#"<svg><use xlink:href="https://example.com/s.svg#i"/></svg>"#);
}

#[test]
fn rejects_disguised_and_less_common_remote_loads() {
    assert_rejected("<img src=\"  ht\ntps://example.com/a.png\">");
    assert_rejected(r#"<img src="&#104;ttps&colon;//example.com/a.png">"#);
    assert_rejected(r#"<img src="\\example.com\a.png">"#);
    assert_rejected(r#"<img srcset="a.png 1x, https://example.com/b.png 2x">"#);
    assert_rejected(r#"<video poster="https://example.com/p.jpg"></video>"#);
    assert_rejected(r#"<object data="https://example.com/o"></object>"#);
    assert_rejected(r#"<form action="https://example.com/send"></form>"#);
    assert_rejected(r#"<meta http-equiv="refresh" content="0; url=https://example.com">"#);
    assert_rejected(r#"<iframe srcdoc="<img src='https://example.com/a.png'>"></iframe>"#);
    assert_rejected(r#"<img alt="a > b" src="https://example.com/a.png">"#);
}

#[test]
fn rejects_remote_css() {
    assert_rejected("<style>@import url(https://example.com/f.css);</style>");
    assert_rejected("<style>@IMPORT \"http://example.com/f.css\";</style>");
    assert_rejected("<style>body{background:url( 'https://example.com/b.png' )}</style>");
    assert_rejected("<style>@import /* x */ url(//example.com/f.css);</style>");
    assert_rejected(
        r#"<div style="background:url(&quot;https://example.com/b.png&quot;)">x</div>"#,
    );
}

#[test]
fn accepts_self_contained_documents() {
    assert_accepted(r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"></svg>"#);
    assert_accepted("<p>Read https://example.com or write href=\"https://x\" in text.</p>");
    assert_accepted(r##"<a href="#top">top</a><img src="data:image/png;base64,iVBOR=">"##);
    assert_accepted("<!-- <img src=\"https://example.com/a.png\"> --><p>ok</p>");
    assert_accepted("<style>a{background:url(data:image/gif;base64,R0=)}</style>");
    assert_accepted("<script>const note = '<img src=\"https://example.com\">';</script>");
    assert_accepted("<div data-src=\"https://example.com\">é — ✓</div><p>1 < 2</p>");
}

#[test]
fn keeps_the_good_block_when_another_is_rejected() {
    let reply = format!(
        "{}{}",
        fenced("<img src=\"https://example.com/a.png\">"),
        fenced("<p>ok</p>")
    );
    let found = extract_html(&reply);
    assert_eq!(found.blocks, vec!["<p>ok</p>"]);
    assert_eq!(found.rejected.len(), 1);
    assert!(
        found.rejected[0]
            .reason
            .contains("https://example.com/a.png")
    );
}

#[test]
fn broken_markup_does_not_panic() {
    for body in [
        "<",
        "<a",
        "<a href",
        "<a href=",
        "<a href=\"x",
        "<!--",
        "<style>",
        "<é ",
        "&#",
        "<a x='é",
    ] {
        let _ = extract_html(&fenced(body));
    }
}

#[test]
fn markup_quirks_do_not_hide_a_remote_load() {
    // `<!-->` and `--!>` both end a comment in a browser.
    assert_rejected("<!--><img src=\"https://example.com/a.png\">-->");
    assert_rejected("<!-- a --!><img src=\"https://example.com/a.png\"><!-- b -->");
    // A self-closed SVG <script/> or an unclosed one must not swallow the rest.
    assert_rejected("<svg><script/></svg><img src=\"https://example.com/a.png\"><script></script>");
    assert_rejected("<script><img src=\"https://example.com/a.png\">");
    assert_rejected("<svg><title/></svg><img src=\"https://example.com/a.png\">");
    // A refresh needs no `url=`.
    assert_rejected(r#"<meta http-equiv="refresh" content="0; https://example.com">"#);
    assert_rejected(r#"<meta http-equiv="refresh" content="0,URL = 'https://example.com'">"#);
    assert_accepted(r#"<meta http-equiv="refresh" content="30">"#);
}
