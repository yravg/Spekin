//! OD-A4: accepted revisions of a design frame of a real project. A frame is one HTML page in the
//! engine's project folder; its drafts are the engine's versions. Only a person accepts one, which
//! makes the next Rust revision; rejecting records an audit entry and no revision; reverting makes
//! a new revision that holds an older one again. Pure rules, no IO.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::{AuditEntry, Revision, revert};

/// The largest page Spekin stores as a frame revision. Below the server's 1 MB request limit.
pub const FRAME_MAX_BYTES: usize = 700_000;

/// The longest file path a frame may have.
pub const FRAME_PATH_MAX: usize = 200;

/// The prefix of a frame's revision key, beside the planning artifact ids.
const KEY: &str = "frame:";

/// Body of `POST /api/projects/{id}/frames/accept`, sent by a person's Accept.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AcceptFrameRequest {
    /// The page's path inside the project, such as `index.html`.
    pub path: String,
    /// The accepted revision the person was looking at; 0 when there was none.
    pub base: u32,
    /// The page exactly as shown.
    pub content: String,
}

/// Body of `POST /api/projects/{id}/frames/reject`, sent by a person's Reject.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RejectFrameRequest {
    pub path: String,
    /// The accepted revision the person was looking at; 0 when there was none.
    pub base: u32,
    /// The engine's version number of the draft being rejected.
    pub draft: u32,
}

/// Body of `POST /api/projects/{id}/frames/revert`, sent by a person's Revert.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RevertFrameRequest {
    pub path: String,
    /// The accepted revision the person was looking at.
    pub base: u32,
    /// The older accepted revision to restore.
    pub to: u32,
}

/// Every accepted revision of one frame, oldest first; the last one is current.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct FrameRevisions {
    pub path: String,
    pub revisions: Vec<Revision>,
}

/// Answer of `GET /api/projects/{id}/frames`: accepted revisions and the review decisions.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct FramesView {
    pub frames: Vec<FrameRevisions>,
    /// The audit entries of frame decisions (accept, reject, revert), oldest first.
    pub log: Vec<AuditEntry>,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum FrameError {
    #[error("a frame is an HTML page inside the project")]
    BadPath,
    #[error("a take is not a frame: pick it first")]
    Take,
    #[error("there is no page to accept")]
    Empty,
    #[error("a frame can hold at most {max} bytes")]
    TooLong { max: usize },
    #[error("the page was reviewed against r{base} but the frame is at r{current}")]
    Stale { base: u32, current: u32 },
    #[error("this page is already accepted as r{n}")]
    Unchanged { n: u32 },
    #[error("there is no revision {n}")]
    UnknownRevision { n: u32 },
    #[error("r{to} is not earlier than r{from}")]
    NotEarlier { from: u32, to: u32 },
}

impl FrameError {
    /// The stable machine code the API answers with.
    pub const fn code(&self) -> &'static str {
        match self {
            FrameError::BadPath => "invalid_frame_path",
            FrameError::Take => "take_not_accepted",
            FrameError::Empty => "empty_frame",
            FrameError::TooLong { .. } => "frame_too_long",
            FrameError::Stale { .. } => "stale_revision",
            FrameError::Unchanged { .. } => "already_accepted",
            FrameError::UnknownRevision { .. } => "revision_not_found",
            FrameError::NotEarlier { .. } => "not_earlier",
        }
    }
}

/// A take file: `<name>.take-<batch>-<number>.html`, beside the page it is a take of (S31).
pub fn is_take_path(path: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    let Some(stem) = lower
        .strip_suffix(".html")
        .or_else(|| lower.strip_suffix(".htm"))
    else {
        return false;
    };
    let Some((_, tail)) = stem.rsplit_once(".take-") else {
        return false;
    };
    let word = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_alphanumeric());
    tail.split_once('-').is_some_and(|(batch, n)| {
        word(batch) && !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit())
    })
}

/// The revision key of a frame, or why the path cannot be one.
pub fn frame_key(path: &str) -> Result<String, FrameError> {
    let lower = path.to_ascii_lowercase();
    let page = lower.ends_with(".html") || lower.ends_with(".htm");
    let inside = !path.contains('\\')
        && !path.chars().any(char::is_control)
        && path
            .split('/')
            .all(|part| !part.is_empty() && !part.starts_with('.'));
    if !page || !inside || path.len() > FRAME_PATH_MAX {
        return Err(FrameError::BadPath);
    }
    if is_take_path(path) {
        return Err(FrameError::Take);
    }
    Ok(format!("{KEY}{path}"))
}

/// The page a revision key stands for; `None` for a key that is not a frame's.
pub fn frame_path(key: &str) -> Option<&str> {
    key.strip_prefix(KEY)
}

fn guard(current: Option<&Revision>, base: u32) -> Result<(), FrameError> {
    let n = current.map_or(0, |r| r.n);
    if base != n {
        return Err(FrameError::Stale { base, current: n });
    }
    Ok(())
}

/// A person accepts a draft page: the next revision of that frame, r1 for the first.
pub fn accept_frame(
    current: Option<&Revision>,
    request: &AcceptFrameRequest,
) -> Result<Revision, FrameError> {
    frame_key(&request.path)?;
    guard(current, request.base)?;
    if request.content.trim().is_empty() {
        return Err(FrameError::Empty);
    }
    if request.content.len() > FRAME_MAX_BYTES {
        return Err(FrameError::TooLong {
            max: FRAME_MAX_BYTES,
        });
    }
    match current {
        Some(r) if r.content == request.content => Err(FrameError::Unchanged { n: r.n }),
        Some(r) => Ok(r.next(request.content.clone())),
        None => Ok(Revision::first(request.content.clone())),
    }
}

/// A person rejects a draft page: no revision. Returns the audit entry's words.
pub fn reject_frame(
    current: Option<&Revision>,
    request: &RejectFrameRequest,
) -> Result<String, FrameError> {
    frame_key(&request.path)?;
    guard(current, request.base)?;
    if request.draft == 0 {
        return Err(FrameError::UnknownRevision { n: 0 });
    }
    Ok(format!(
        "rejected draft r{} of {}; no revision made",
        request.draft, request.path
    ))
}

/// A person reverts a frame: a new revision holding an older accepted one again, so history is
/// never rewritten. `history` is oldest first.
pub fn revert_frame(
    history: &[Revision],
    request: &RevertFrameRequest,
) -> Result<Revision, FrameError> {
    frame_key(&request.path)?;
    let current = history
        .last()
        .ok_or(FrameError::UnknownRevision { n: request.to })?;
    guard(Some(current), request.base)?;
    if request.to >= current.n {
        return Err(FrameError::NotEarlier {
            from: current.n,
            to: request.to,
        });
    }
    let older = history
        .iter()
        .find(|r| r.n == request.to)
        .ok_or(FrameError::UnknownRevision { n: request.to })?;
    if older.content == current.content {
        return Err(FrameError::Unchanged { n: current.n });
    }
    revert(current, older).map_err(|_| FrameError::NotEarlier {
        from: current.n,
        to: request.to,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn accepting(path: &str, base: u32, content: &str) -> AcceptFrameRequest {
        AcceptFrameRequest {
            path: path.into(),
            base,
            content: content.into(),
        }
    }

    #[test]
    fn a_frame_has_its_own_revision_key() {
        assert_eq!(frame_key("index.html").unwrap(), "frame:index.html");
        assert_eq!(
            frame_key("screens/Home v2.HTM").unwrap(),
            "frame:screens/Home v2.HTM"
        );
    }

    #[test]
    fn only_a_page_inside_the_project_is_a_frame() {
        for path in [
            "",
            "notes.md",
            "/etc/passwd.html",
            "../out.html",
            "a/../b.html",
            "a//b.html",
            ".hidden.html",
            "a/.od/b.html",
            "a\\b.html",
            "bad\n.html",
            &format!("{}.html", "x".repeat(FRAME_PATH_MAX)),
        ] {
            assert_eq!(
                frame_key(path).map_err(|e| e.code()),
                Err("invalid_frame_path"),
                "{path:?}"
            );
        }
    }

    #[test]
    fn a_take_is_never_a_frame() {
        assert!(is_take_path("index.take-9f3a1c-2.html"));
        assert!(is_take_path("screens/home.take-ab12-10.HTML"));
        assert!(!is_take_path("index.html"));
        assert!(!is_take_path("take-1.html"));
        assert!(!is_take_path("a.take-x.html"));
        assert_eq!(
            frame_key("index.take-9f3a1c-2.html").map_err(|e| e.code()),
            Err("take_not_accepted")
        );
    }

    #[test]
    fn accepting_makes_r1_then_the_next_revision() {
        let r1 = accept_frame(None, &accepting("index.html", 0, "<h1>one</h1>")).unwrap();
        assert_eq!((r1.n, r1.content.as_str()), (1, "<h1>one</h1>"));
        let r2 = accept_frame(Some(&r1), &accepting("index.html", 1, "<h1>two</h1>")).unwrap();
        assert_eq!(r2.n, 2);
    }

    #[test]
    fn accepting_is_refused_when_stale_unchanged_empty_or_too_long() {
        let r1 = Revision::first("<p>a</p>");
        let code = |base, content: &str| {
            accept_frame(Some(&r1), &accepting("index.html", base, content)).map_err(|e| e.code())
        };
        assert_eq!(code(0, "<p>b</p>"), Err("stale_revision"));
        assert_eq!(code(1, "<p>a</p>"), Err("already_accepted"));
        assert_eq!(code(1, "  \n"), Err("empty_frame"));
        assert_eq!(
            code(1, &"x".repeat(FRAME_MAX_BYTES + 1)),
            Err("frame_too_long")
        );
    }

    #[test]
    fn rejecting_names_the_draft_and_makes_no_revision() {
        let r1 = Revision::first("<p>a</p>");
        let request = RejectFrameRequest {
            path: "index.html".into(),
            base: 1,
            draft: 3,
        };
        assert_eq!(
            reject_frame(Some(&r1), &request).unwrap(),
            "rejected draft r3 of index.html; no revision made"
        );
        let stale = RejectFrameRequest {
            base: 0,
            ..request.clone()
        };
        assert_eq!(
            reject_frame(Some(&r1), &stale).map_err(|e| e.code()),
            Err("stale_revision")
        );
        let none = RejectFrameRequest {
            draft: 0,
            ..request
        };
        assert_eq!(
            reject_frame(Some(&r1), &none).map_err(|e| e.code()),
            Err("revision_not_found")
        );
    }

    #[test]
    fn reverting_makes_a_new_revision_holding_an_older_one() {
        let history = [
            Revision::first("one"),
            Revision {
                n: 2,
                content: "two".into(),
            },
            Revision {
                n: 3,
                content: "three".into(),
            },
        ];
        let request = |base, to| RevertFrameRequest {
            path: "index.html".into(),
            base,
            to,
        };
        let r4 = revert_frame(&history, &request(3, 1)).unwrap();
        assert_eq!((r4.n, r4.content.as_str()), (4, "one"));
        let code = |base, to| revert_frame(&history, &request(base, to)).map_err(|e| e.code());
        assert_eq!(code(2, 1), Err("stale_revision"));
        assert_eq!(code(3, 3), Err("not_earlier"));
        assert_eq!(code(3, 9), Err("not_earlier"));
        assert_eq!(code(3, 0), Err("revision_not_found"));
        assert_eq!(
            revert_frame(&[], &request(0, 1)).map_err(|e| e.code()),
            Err("revision_not_found")
        );
    }

    #[test]
    fn reverting_to_the_text_already_current_changes_nothing() {
        let history = [
            Revision::first("one"),
            Revision {
                n: 2,
                content: "two".into(),
            },
            Revision {
                n: 3,
                content: "one".into(),
            },
        ];
        let request = RevertFrameRequest {
            path: "index.html".into(),
            base: 3,
            to: 1,
        };
        assert_eq!(
            revert_frame(&history, &request).map_err(|e| e.code()),
            Err("already_accepted")
        );
    }
}
