//! OD-B21 (card A4): Spekin's references and comments on a turn, as the daemon reads them
//! (runtimes/chat-prompt-inputs.ts, routes/runs.ts): the comment attachments normalised
//! (`normalizeCommentAttachments`) and stated in the legacy prompt (`renderCommentAttachmentHint`),
//! the project references kept when inside the project (`resolveSafeProjectAttachments`) and listed
//! (`formatProjectAttachmentHint`), and both stored on the user's turn
//! (`seededUserMessageAttachmentFields`).
//!
//! A comment of a kind this port does not compose (a visual mark, a pod of elements, a comment with
//! images) is an `Err`: such a turn stays the daemon's.

use std::path::Path;

use crate::runs::js::Js;
use crate::runs::prompt::is_js_space;
use crate::runs::task_inputs::{relative, resolve, within};

/// `cleanString`: a string trimmed, anything else empty.
fn clean(value: Option<&Js>) -> String {
    value
        .and_then(Js::as_str)
        .map(|s| s.trim_matches(is_js_space).to_owned())
        .unwrap_or_default()
}

/// `compactString`: trimmed, each run of whitespace one space, cut to `max` UTF-16 units with
/// `...`. A cut through a surrogate pair (a lone surrogate JSON would escape) is an `Err`.
fn compact(value: Option<&Js>, max: usize) -> Result<String, String> {
    let text = clean(value);
    let mut out = String::new();
    let mut in_space = false;
    for c in text.chars() {
        if is_js_space(c) {
            if !in_space {
                out.push(' ');
            }
            in_space = true;
        } else {
            out.push(c);
            in_space = false;
        }
    }
    let units: Vec<u16> = out.encode_utf16().collect();
    if units.len() <= max {
        return Ok(out);
    }
    let cut = String::from_utf16(&units[..max - 3])
        .map_err(|_| "a comment field cut through a surrogate pair".to_owned())?;
    Ok(cut + "...")
}

fn finite(value: Option<&Js>) -> Option<f64> {
    value.and_then(Js::as_f64).filter(|n| n.is_finite())
}

/// `Math.round` (halves toward +Infinity), with -0 written as 0.
fn js_round(x: f64) -> f64 {
    let f = x.floor();
    let r = if x - f >= 0.5 { f + 1.0 } else { f };
    r + 0.0
}

fn position(value: Option<&Js>) -> Js {
    let v = value.filter(|v| matches!(v, Js::Obj(_)));
    let n = |k: &str| finite(v.and_then(|v| v.get(k))).map_or(0.0, js_round);
    Js::obj()
        .with("x", n("x"))
        .with("y", n("y"))
        .with("width", n("width"))
        .with("height", n("height"))
}

/// `ANNOTATION_STYLE_KEYS`.
const STYLE_KEYS: [&str; 12] = [
    "color",
    "backgroundColor",
    "fontSize",
    "fontWeight",
    "lineHeight",
    "textAlign",
    "fontFamily",
    "paddingTop",
    "paddingRight",
    "paddingBottom",
    "paddingLeft",
    "borderRadius",
];

/// `normalizeAnnotationStyle`: `None` when no key has text.
fn style(value: Option<&Js>) -> Result<Option<Js>, String> {
    let Some(record) = value.filter(|v| matches!(v, Js::Obj(_))) else {
        return Ok(None);
    };
    let mut out = Js::obj();
    let mut any = false;
    for key in STYLE_KEYS {
        let Some(text) = record.get(key).and_then(Js::as_str) else {
            continue;
        };
        let mut squeezed = String::new();
        let mut in_space = false;
        for c in text.chars() {
            if is_js_space(c) {
                if !in_space {
                    squeezed.push(' ');
                }
                in_space = true;
            } else {
                squeezed.push(c);
                in_space = false;
            }
        }
        let trimmed = squeezed.trim_matches(is_js_space);
        if trimmed.is_empty() {
            continue;
        }
        let units: Vec<u16> = trimmed.encode_utf16().collect();
        let kept = String::from_utf16(&units[..units.len().min(120)])
            .map_err(|_| "a comment style cut through a surrogate pair".to_owned())?;
        out.set(key, Js::Str(kept));
        any = true;
    }
    Ok(any.then_some(out))
}

/// `normalizeCommentAttachments` for the comments this port composes: element selections (a
/// comment, or a query with no comment), with or without a computed style. A visual mark, a pod
/// or a comment with images is an `Err` (the daemon's).
pub(crate) fn normalize_comments(input: &Js) -> Result<Vec<Js>, String> {
    let Some(list) = input.as_array() else {
        return Ok(Vec::new());
    };
    let mut out: Vec<(f64, Js)> = Vec::new();
    for (index, raw) in list.iter().enumerate() {
        if !matches!(raw, Js::Obj(_)) {
            if matches!(raw, Js::Arr(_)) {
                return Err("a comment attachment that is a list".into());
            }
            continue;
        }
        let get = |k: &str| raw.get(k);
        match get("selectionKind").and_then(Js::as_str) {
            Some("visual" | "pod") => {
                return Err("a visual or pod comment (not ported)".into());
            }
            _ => {}
        }
        if get("imageAttachments")
            .and_then(Js::as_array)
            .is_some_and(|a| !a.is_empty())
        {
            return Err("a comment with images (not ported)".into());
        }
        let file_path = clean(get("filePath"));
        let element_id = clean(get("elementId"));
        let selector = clean(get("selector"));
        let label = clean(get("label"));
        let intent = compact(get("intent"), 220)?;
        let query = get("commentContext").and_then(Js::as_str) == Some("query");
        let comment = if query {
            String::new()
        } else {
            let c = clean(get("comment"));
            if c.is_empty() { intent } else { c }
        };
        if file_path.is_empty() || element_id.is_empty() || selector.is_empty() {
            continue;
        }
        #[allow(clippy::cast_precision_loss)] // A list index.
        let fallback = (index + 1) as f64;
        let order = finite(get("order")).map_or(fallback, |o| js_round(o).max(1.0));
        let id = {
            let id = clean(get("id"));
            if id.is_empty() {
                format!("comment-{}", index + 1)
            } else {
                id
            }
        };
        let mut item = Js::obj()
            .with("id", id)
            .with("order", order)
            .with("filePath", file_path)
            .with("elementId", element_id)
            .with("selector", selector)
            .with("label", label)
            .with("comment", comment)
            .with("currentText", compact(get("currentText"), 160)?)
            .with("pagePosition", position(get("pagePosition")))
            .with("htmlHint", compact(get("htmlHint"), 180)?);
        if let Some(style) = style(get("style"))? {
            item.set("style", style);
        }
        let source = if get("source").and_then(Js::as_str) == Some("board-batch") {
            "board-batch"
        } else {
            "saved-comment"
        };
        item = item
            .with("selectionKind", "element")
            .with("memberCount", 0.0)
            .with("podMembers", Js::Arr(Vec::new()))
            .with("commentContext", if query { "query" } else { "context" })
            .with("source", source);
        out.push((order, item));
    }
    out.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    Ok(out.into_iter().map(|(_, item)| item).collect())
}

/// `withSeededSlideIndex`: the normalised comments with a deck's `slideIndex` from the raw
/// request (by id, else by position), as the user's turn stores them.
pub(crate) fn seeded_comments(normalized: &[Js], raw: &Js) -> Vec<Js> {
    let list = raw.as_array().cloned().unwrap_or_default();
    normalized
        .iter()
        .enumerate()
        .map(|(index, item)| {
            let id = item.get("id").and_then(Js::as_str);
            let by_id = list.iter().find(|e| {
                matches!(e, Js::Obj(_))
                    && e.get("id")
                        .and_then(Js::as_str)
                        .is_some_and(|i| Some(i) == id)
            });
            let source = by_id.or_else(|| list.get(index));
            let slide = source
                .filter(|s| matches!(s, Js::Obj(_)))
                .and_then(|s| finite(s.get("slideIndex")))
                .filter(|n| *n >= 0.0)
                .map(f64::floor);
            match slide {
                Some(n) => item.clone().with("slideIndex", n + 0.0),
                None => item.clone(),
            }
        })
        .collect()
}

fn number(n: f64) -> String {
    Js::Num(n).stringify()
}

/// `renderCommentAttachmentHint` for element selections.
pub(crate) fn comment_hint(comments: &[Js]) -> String {
    if comments.is_empty() {
        return String::new();
    }
    let s = |item: &Js, k: &str| {
        item.get(k)
            .and_then(Js::as_str)
            .unwrap_or_default()
            .to_owned()
    };
    let or = |v: String, d: &str| if v.is_empty() { d.to_owned() } else { v };
    let mut lines: Vec<String> = vec![
        String::new(),
        String::new(),
        "<attached-preview-comments>".into(),
        "Hard scope: change ONLY the elements identified below by selector / position / pod members. Do NOT modify sibling sub-pages, parent layout, global CSS, design tokens, or unrelated rules even if you notice issues there — surface those as a follow-up note in your reply instead of editing them. If the user's request cannot be satisfied without touching outside this scope, ask the user before proceeding. For visual marks, inspect the screenshot when one is provided (otherwise locate the region from the structured fields) and modify the marked region first.".into(),
    ];
    for item in comments {
        let pos = item.get("pagePosition");
        let p = |k: &str| {
            number(
                pos.and_then(|p| p.get(k))
                    .and_then(Js::as_f64)
                    .unwrap_or(0.0),
            )
        };
        let style = item
            .get("style")
            .map(|st| {
                STYLE_KEYS
                    .iter()
                    .filter_map(|k| {
                        st.get(k)
                            .and_then(Js::as_str)
                            .filter(|v| !v.is_empty())
                            .map(|v| format!("{k}: {v}"))
                    })
                    .collect::<Vec<_>>()
                    .join("; ")
            })
            .unwrap_or_default();
        lines.push(String::new());
        lines.push(format!(
            "{}. {}",
            number(item.get("order").and_then(Js::as_f64).unwrap_or(0.0)),
            s(item, "elementId")
        ));
        lines.push("targetKind: element".into());
        lines.push(format!("file: {}", s(item, "filePath")));
        lines.push(format!("label: {}", or(s(item, "label"), "(unlabeled)")));
        lines.push(format!(
            "position: x={}, y={}, width={}, height={}",
            p("x"),
            p("y"),
            p("width"),
            p("height")
        ));
        lines.push(format!(
            "currentText: {}",
            or(s(item, "currentText"), "(empty)")
        ));
        lines.push(format!("htmlHint: {}", or(s(item, "htmlHint"), "(none)")));
        lines.push(format!("computedStyle: {}", or(style, "(none)")));
        let comment = s(item, "comment");
        if !comment.is_empty() && s(item, "commentContext") != "query" {
            lines.push(format!("comment: {comment}"));
        }
        let at = lines.len() - 4;
        lines.insert(at, format!("selector: {}", s(item, "selector")));
    }
    lines.push("</attached-preview-comments>".into());
    lines.join("\n")
}

/// `resolveSafeProjectAttachments`: the references inside the project folder that exist.
pub(crate) fn safe_project_attachments(cwd: &Path, attachments: &[String]) -> Vec<String> {
    let root = resolve("/", &cwd.to_string_lossy());
    attachments
        .iter()
        .filter(|a| !a.is_empty())
        .filter(|a| {
            let abs = resolve(&root, a);
            within(&root, &abs) && Path::new(&abs).exists()
        })
        .cloned()
        .collect()
}

/// `formatProjectAttachmentHint`.
pub(crate) fn project_attachment_hint(attachments: &[String]) -> String {
    if attachments.is_empty() {
        return String::new();
    }
    let mut lines = vec![
        String::new(),
        String::new(),
        "Attached project files in user-visible order:".to_owned(),
    ];
    for (i, p) in attachments.iter().enumerate() {
        lines.push(format!("{}. `{p}`", i + 1));
    }
    lines.push(String::new());
    lines.push("When the user says \"first attachment\", \"second file\", or similar, map those references to the numbered list above.".into());
    lines.join("\n")
}

/// `SEEDED_USER_IMAGE_EXTS`.
const IMAGE_EXTS: [&str; 8] = [
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".svg", ".bmp",
];

/// `path.extname` of a base name.
fn extname(name: &str) -> &str {
    match name.rfind('.') {
        Some(i) if i > 0 && !name[..i].chars().all(|c| c == '.') => &name[i..],
        _ => "",
    }
}

/// `seededUserMessageAttachmentFields`'s `attachments`: `{path, name, kind, size?, order}`.
pub(crate) fn seeded_attachments(project_root: &Path, attachments: &[String]) -> Vec<Js> {
    let root = resolve("/", &project_root.to_string_lossy());
    attachments
        .iter()
        .filter(|a| !a.trim_matches(is_js_space).is_empty())
        .enumerate()
        .map(|(index, path)| {
            let trimmed = path.trim_end_matches('/');
            let base = trimmed.rsplit('/').next().unwrap_or_default();
            let name = if base.is_empty() {
                path.clone()
            } else {
                base.to_owned()
            };
            let ext = extname(&name).to_lowercase();
            let kind = if IMAGE_EXTS.contains(&ext.as_str()) {
                "image"
            } else {
                "file"
            };
            let abs = resolve(&root, path);
            let rel = relative(&root, &abs);
            let size = (!rel.starts_with("..") && !rel.starts_with('/'))
                .then(|| std::fs::metadata(&abs).ok())
                .flatten()
                .filter(std::fs::Metadata::is_file)
                .map(|m| {
                    #[allow(clippy::cast_precision_loss)] // A file size.
                    let n = m.len() as f64;
                    n
                });
            #[allow(clippy::cast_precision_loss)] // A list index.
            let order = index as f64;
            let mut entry = Js::obj()
                .with("path", path.as_str())
                .with("name", name)
                .with("kind", kind);
            if let Some(size) = size {
                entry.set("size", Js::Num(size));
            }
            entry.with("order", order)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extnames_as_node() {
        assert_eq!(extname("a.PNG"), ".PNG");
        assert_eq!(extname(".hidden"), "");
        assert_eq!(extname("..x"), "");
        assert_eq!(extname("a."), ".");
        assert_eq!(extname("noext"), "");
    }

    #[test]
    fn rounds_as_javascript() {
        assert!((js_round(2.5) - 3.0).abs() < f64::EPSILON);
        assert!((js_round(-2.5) + 2.0).abs() < f64::EPSILON);
        assert!(js_round(-0.2).is_sign_positive());
        assert!((js_round(0.499_999_999_999_999_94)).abs() < f64::EPSILON);
    }
}
