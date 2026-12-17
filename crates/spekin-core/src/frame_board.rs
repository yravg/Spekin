//! Item 103: a frame captured from the screen, groups of frames on the board, and a
//! read-only share. Pure rules. The server writes the page and this record.

use serde::{Deserialize, Serialize};

use crate::frames::{FRAME_MAX_BYTES, frame_key};

const NAME_MAX: usize = 80;

/// What the Design board remembers besides the pages themselves.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct DesignBoard {
    #[serde(default)]
    pub groups: Vec<FrameGroup>,
    #[serde(default)]
    pub shares: Vec<ShareGrant>,
    /// Frame paths the next design run must include. Cleared when that run is sent.
    #[serde(default)]
    pub pending: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FrameGroup {
    pub id: String,
    pub name: String,
    pub collapsed: bool,
    pub paths: Vec<String>,
    pub x: i32,
    pub y: i32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ShareScope {
    Project,
    Frame,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ShareGrant {
    pub token: String,
    pub scope: ShareScope,
    pub frame: Option<String>,
    /// A share never writes. Kept on the record so a reader can see it.
    pub read_only: bool,
    #[serde(default)]
    pub expires_at: Option<i64>,
    #[serde(default)]
    pub revoked: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Capture {
    pub path: String,
    pub html: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BoardError {
    Empty,
    Name,
    Path,
    Size,
    UnknownGroup,
    AlreadyGrouped,
    Token,
    UnknownShare,
    ShareRevoked,
    ShareExpired,
    InvalidCapture,
}

impl BoardError {
    pub fn status(&self) -> u16 {
        match self {
            BoardError::UnknownGroup | BoardError::UnknownShare => 404,
            BoardError::ShareRevoked | BoardError::ShareExpired => 410,
            _ => 422,
        }
    }
    pub fn code(&self) -> &'static str {
        match self {
            BoardError::Empty => "empty",
            BoardError::Name => "bad_name",
            BoardError::Path => "bad_path",
            BoardError::Size => "too_large",
            BoardError::UnknownGroup => "unknown_group",
            BoardError::AlreadyGrouped => "already_grouped",
            BoardError::Token => "bad_token",
            BoardError::UnknownShare => "unknown_share",
            BoardError::ShareRevoked => "share_revoked",
            BoardError::ShareExpired => "share_expired",
            BoardError::InvalidCapture => "invalid_capture",
        }
    }
}

impl std::fmt::Display for BoardError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            BoardError::Empty => "Choose at least one frame",
            BoardError::Name => "The group name is empty or too long",
            BoardError::Path => "That is not a frame path",
            BoardError::Size => "The captured page is too large",
            BoardError::UnknownGroup => "That group is not on this board",
            BoardError::AlreadyGrouped => "A frame is already in a group",
            BoardError::Token => "That share token is not valid",
            BoardError::UnknownShare => "That share link does not exist",
            BoardError::ShareRevoked => "That share link was revoked",
            BoardError::ShareExpired => "That share link has expired",
            BoardError::InvalidCapture => "Paste a valid <web-capture> JSON block",
        })
    }
}

fn check_path(path: &str) -> Result<(), BoardError> {
    frame_key(path).map(|_| ()).map_err(|_| BoardError::Path)
}

/// Group the given frames. They move together from `(0, 0)` until `move_group`.
pub fn group_frames(board: &mut DesignBoard, paths: &[String]) -> Result<FrameGroup, BoardError> {
    if paths.is_empty() {
        return Err(BoardError::Empty);
    }
    let mut seen = Vec::new();
    for path in paths {
        check_path(path)?;
        if seen.contains(path) {
            return Err(BoardError::Path);
        }
        if board
            .groups
            .iter()
            .any(|g| g.paths.iter().any(|p| p == path))
        {
            return Err(BoardError::AlreadyGrouped);
        }
        seen.push(path.clone());
    }
    let id = format!("g{}", board.groups.len() + 1);
    let group = FrameGroup {
        id,
        name: format!("Group {}", board.groups.len() + 1),
        collapsed: false,
        paths: seen,
        x: 0,
        y: 0,
    };
    board.groups.push(group.clone());
    Ok(group)
}

pub fn rename_group(board: &mut DesignBoard, id: &str, name: &str) -> Result<(), BoardError> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > NAME_MAX {
        return Err(BoardError::Name);
    }
    let group = board
        .groups
        .iter_mut()
        .find(|g| g.id == id)
        .ok_or(BoardError::UnknownGroup)?;
    group.name = name.to_owned();
    Ok(())
}

pub fn set_collapsed(board: &mut DesignBoard, id: &str, collapsed: bool) -> Result<(), BoardError> {
    let group = board
        .groups
        .iter_mut()
        .find(|g| g.id == id)
        .ok_or(BoardError::UnknownGroup)?;
    group.collapsed = collapsed;
    Ok(())
}

/// Shift every frame in the group by the same amount.
pub fn move_group(
    board: &mut DesignBoard,
    id: &str,
    dx: i32,
    dy: i32,
) -> Result<FrameGroup, BoardError> {
    if !(-4_000..=4_000).contains(&dx) || !(-4_000..=4_000).contains(&dy) {
        return Err(BoardError::Empty);
    }
    let group = board
        .groups
        .iter_mut()
        .find(|g| g.id == id)
        .ok_or(BoardError::UnknownGroup)?;
    group.x = group.x.saturating_add(dx).clamp(-8_000, 8_000);
    group.y = group.y.saturating_add(dy).clamp(-8_000, 8_000);
    Ok(group.clone())
}

/// Name and wrap a page captured from the live viewport. The caller stores `html` at `path`.
pub fn capture_page(
    board: &DesignBoard,
    title: &str,
    html: &str,
    width: u32,
    height: u32,
) -> Result<Capture, BoardError> {
    let title = title.trim();
    if title.is_empty() || title.chars().count() > NAME_MAX {
        return Err(BoardError::Name);
    }
    if html.len() > FRAME_MAX_BYTES || html.trim().is_empty() {
        return Err(BoardError::Size);
    }
    let n = board.pending.len() + 1;
    let mut path = format!("screen-{n}.html");
    while board.pending.iter().any(|p| p == &path) {
        path = format!("screen-{}-{n}.html", board.pending.len() + 1);
    }
    let safe_title = title.replace('<', "");
    let page = format!(
        "<!doctype html><html><head><meta charset=\"utf-8\"><title>{safe_title}</title>\
<meta name=\"spekin-capture\" content=\"{width}x{height}\"></head><body>\n\
<!-- captured from the live viewport {width}x{height} -->\n{html}\n</body></html>\n"
    );
    if page.len() > FRAME_MAX_BYTES {
        return Err(BoardError::Size);
    }
    check_path(&path)?;
    Ok(Capture { path, html: page })
}

/// One element captured by yravgCapture Robo mode (`<web-capture>[...]</web-capture>`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct WebCaptureRect {
    #[serde(default)]
    pub x: f64,
    #[serde(default)]
    pub y: f64,
    #[serde(default)]
    pub width: f64,
    #[serde(default)]
    pub height: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct WebCaptureItem {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub selector: String,
    #[serde(default)]
    pub label: String,
    #[serde(default)]
    pub tag: String,
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub inner_text: String,
    #[serde(default, alias = "outerHTML")]
    pub outer_html: String,
    #[serde(default)]
    pub rect: WebCaptureRect,
    #[serde(default)]
    pub computed_styles: std::collections::BTreeMap<String, String>,
    #[serde(default)]
    pub css_rules: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WebCaptureFrame {
    pub path: String,
    pub html: String,
    pub items_count: usize,
    pub labels: Vec<String>,
}

fn escape_attr(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('"', "&quot;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

/// Extract and parse a `<web-capture>[...]</web-capture>` JSON block (or raw JSON array).
pub fn parse_web_capture(raw: &str) -> Result<Vec<WebCaptureItem>, BoardError> {
    if raw.len() > FRAME_MAX_BYTES {
        return Err(BoardError::Size);
    }
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(BoardError::InvalidCapture);
    }
    let json_slice = if let Some(start) = trimmed.find("<web-capture>") {
        let rest = &trimmed[start + "<web-capture>".len()..];
        let end = rest
            .find("</web-capture>")
            .ok_or(BoardError::InvalidCapture)?;
        rest[..end].trim()
    } else {
        trimmed
    };
    let items: Vec<WebCaptureItem> =
        serde_json::from_str(json_slice).map_err(|_| BoardError::InvalidCapture)?;
    if items.is_empty() || items.len() > 64 {
        return Err(BoardError::InvalidCapture);
    }
    if items.iter().all(|it| {
        it.outer_html.trim().is_empty()
            && it.inner_text.trim().is_empty()
            && it.selector.trim().is_empty()
    }) {
        return Err(BoardError::InvalidCapture);
    }
    Ok(items)
}

/// Convert a yravgCapture `<web-capture>` payload into a renderable HTML frame (`capture-N.html`).
pub fn web_capture_to_frame(
    board: &DesignBoard,
    raw: &str,
    title: Option<&str>,
) -> Result<WebCaptureFrame, BoardError> {
    let items = parse_web_capture(raw)?;
    let n = board.pending.len() + 1;
    let mut path = format!("capture-{n}.html");
    let mut suffix = 1usize;
    while board.pending.iter().any(|p| p == &path) {
        suffix += 1;
        path = format!("capture-{n}-{suffix}.html");
    }
    let chosen_title = title
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| {
            items
                .first()
                .map(|i| i.title.trim())
                .filter(|s| !s.is_empty())
        })
        .or_else(|| {
            items
                .first()
                .map(|i| i.label.trim())
                .filter(|s| !s.is_empty())
        })
        .unwrap_or("Web capture");
    let safe_title = escape_attr(&chosen_title.chars().take(NAME_MAX).collect::<String>());

    let mut rules = Vec::new();
    for item in &items {
        for rule in &item.css_rules {
            if !rules.contains(rule) {
                rules.push(rule.clone());
            }
        }
    }
    let mut labels = Vec::with_capacity(items.len());
    let mut sections = String::new();
    for item in &items {
        let lbl = if !item.label.trim().is_empty() {
            item.label.trim().to_owned()
        } else if !item.selector.trim().is_empty() {
            item.selector.trim().to_owned()
        } else if !item.tag.trim().is_empty() {
            item.tag.trim().to_owned()
        } else {
            "element".to_owned()
        };
        labels.push(lbl.clone());
        let body_html = if !item.outer_html.trim().is_empty() {
            item.outer_html.clone()
        } else {
            format!(
                "<div data-captured-text>{}</div>",
                escape_attr(&item.inner_text)
            )
        };
        sections.push_str(&format!(
            "<section class=\"spk-web-capture-item\" data-capture-selector=\"{}\" data-capture-url=\"{}\" data-capture-rect=\"{}x{}\">\n{}\n</section>\n",
            escape_attr(&item.selector),
            escape_attr(&item.url),
            item.rect.width.round() as i64,
            item.rect.height.round() as i64,
            body_html
        ));
    }

    let style_block = if rules.is_empty() {
        String::new()
    } else {
        format!("<style>\n{}\n</style>\n", rules.join("\n"))
    };
    let page = format!(
        "<!doctype html><html><head><meta charset=\"utf-8\"><title>{safe_title}</title>\
<meta name=\"spekin-capture\" content=\"web-capture\">\n{style_block}</head><body>\n\
<!-- yravgCapture web-capture intake ({} item(s)) -->\n{sections}</body></html>\n",
        items.len()
    );
    if page.len() > FRAME_MAX_BYTES {
        return Err(BoardError::Size);
    }
    check_path(&path)?;
    Ok(WebCaptureFrame {
        path,
        html: page,
        items_count: items.len(),
        labels,
    })
}

/// After the page is stored, the next design run includes it.
pub fn remember_capture(board: &mut DesignBoard, path: &str) -> Result<(), BoardError> {
    check_path(path)?;
    if !board.pending.iter().any(|p| p == path) {
        board.pending.push(path.to_owned());
    }
    Ok(())
}

pub fn context_block(paths: &[String]) -> String {
    if paths.is_empty() {
        return String::new();
    }
    let mut text = String::from("Frames captured from the screen. Include them in this run:\n");
    for path in paths {
        text.push_str("- ");
        text.push_str(path);
        text.push('\n');
    }
    text
}

/// The text for the next run, and the pending list is cleared.
pub fn take_context(board: &mut DesignBoard) -> String {
    let text = context_block(&board.pending);
    board.pending.clear();
    text
}

pub fn issue_share(
    board: &mut DesignBoard,
    scope: ShareScope,
    frame: Option<String>,
    token: &str,
) -> Result<ShareGrant, BoardError> {
    issue_share_with_expiry(board, scope, frame, token, None)
}

pub fn issue_share_with_expiry(
    board: &mut DesignBoard,
    scope: ShareScope,
    frame: Option<String>,
    token: &str,
    expires_at: Option<i64>,
) -> Result<ShareGrant, BoardError> {
    if token.len() < 8
        || token.len() > 80
        || !token
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err(BoardError::Token);
    }
    let frame = match scope {
        ShareScope::Project => None,
        ShareScope::Frame => {
            let path = frame.ok_or(BoardError::Path)?;
            check_path(&path)?;
            Some(path)
        }
    };
    if board.shares.iter().any(|s| s.token == token) {
        return Err(BoardError::Token);
    }
    let grant = ShareGrant {
        token: token.to_owned(),
        scope,
        frame,
        read_only: true,
        expires_at,
        revoked: false,
    };
    board.shares.push(grant.clone());
    Ok(grant)
}

pub fn revoke_share(board: &mut DesignBoard, token: &str) -> Result<(), BoardError> {
    let grant = board
        .shares
        .iter_mut()
        .find(|s| s.token == token)
        .ok_or(BoardError::UnknownShare)?;
    grant.revoked = true;
    Ok(())
}

pub fn find_share(board: &DesignBoard, token: &str) -> Result<ShareGrant, BoardError> {
    find_active_share(board, token, None)
}

pub fn find_active_share(
    board: &DesignBoard,
    token: &str,
    now: Option<i64>,
) -> Result<ShareGrant, BoardError> {
    let grant = board
        .shares
        .iter()
        .find(|s| s.token == token)
        .ok_or(BoardError::UnknownShare)?;
    if grant.revoked {
        return Err(BoardError::ShareRevoked);
    }
    if let (Some(exp), Some(current)) = (grant.expires_at, now)
        && current >= exp
    {
        return Err(BoardError::ShareExpired);
    }
    Ok(grant.clone())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn groups_rename_collapse_and_move_together() {
        let mut board = DesignBoard::default();
        let g = group_frames(&mut board, &["a.html".into(), "b.html".into()]).unwrap();
        assert_eq!(g.paths.len(), 2);
        assert!(group_frames(&mut board, &["a.html".into()]).is_err());
        rename_group(&mut board, &g.id, "Planning").unwrap();
        set_collapsed(&mut board, &g.id, true).unwrap();
        let moved = move_group(&mut board, &g.id, 40, -16).unwrap();
        assert_eq!(
            (moved.name.as_str(), moved.collapsed, moved.x, moved.y),
            ("Planning", true, 40, -16)
        );
        let again = move_group(&mut board, &g.id, 10, 0).unwrap();
        assert_eq!((again.x, again.y), (50, -16));
    }

    #[test]
    fn a_capture_is_the_next_run_context_once() {
        let mut board = DesignBoard::default();
        let cap = capture_page(&board, "Viewport", "<h1>Board</h1>", 1440, 900).unwrap();
        assert!(cap.path.ends_with(".html"));
        assert!(cap.html.contains("1440x900"));
        assert!(cap.html.contains("<h1>Board</h1>"));
        remember_capture(&mut board, &cap.path).unwrap();
        let text = take_context(&mut board);
        assert!(text.contains(&cap.path));
        assert!(take_context(&mut board).is_empty());
    }

    #[test]
    fn a_share_is_read_only_for_a_project_or_a_frame() {
        let mut board = DesignBoard::default();
        let project = issue_share(&mut board, ShareScope::Project, None, "abcd1234").unwrap();
        let frame = issue_share(
            &mut board,
            ShareScope::Frame,
            Some("a.html".into()),
            "efgh5678",
        )
        .unwrap();
        assert!(project.read_only && project.frame.is_none());
        assert_eq!(frame.frame.as_deref(), Some("a.html"));
        assert!(find_share(&board, "nope").is_err());
        assert!(issue_share(&mut board, ShareScope::Frame, None, "ijklmnop").is_err());
    }

    #[test]
    fn web_capture_parses_robo_block_into_frame() {
        let board = DesignBoard::default();
        let raw = r#"<web-capture>[{"id":"cap_1","selector":"button.cta","label":"Submit","tag":"button","url":"https://example.com","title":"Checkout","outerHTML":"<button class=\"cta\">Submit</button>","rect":{"x":10,"y":20,"width":120,"height":40},"cssRules":[".cta { font-weight: 600; }"]}]</web-capture>"#;
        let made = web_capture_to_frame(&board, raw, None).unwrap();
        assert_eq!(made.path, "capture-1.html");
        assert_eq!(made.items_count, 1);
        assert_eq!(made.labels, vec!["Submit"]);
        assert!(made.html.contains("button.cta"));
        assert!(made.html.contains(".cta { font-weight: 600; }"));
        assert!(made.html.contains("<title>Checkout</title>"));
        assert!(parse_web_capture("not json").is_err());
        assert!(parse_web_capture("<web-capture>[]</web-capture>").is_err());
    }
}
