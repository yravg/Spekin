//! Item 94 (S73-S75, owner approved 14 Dec 2026): what people leave on a project's design frames
//! besides accepting them. Comment threads (S75), NEW / PARTIAL marks and notes (S74) and
//! Before / After pairs (S73). Pure rules, no IO: the server reads the lists, calls these and
//! writes the result back with one audit entry.
//!
//! Approved rules kept here:
//! - a thread keeps the revision it was made on and follows the frame (rule 3);
//! - marks anchor to an element and are carried to each new revision; a mark that loses its
//!   element is listed as lost, never dropped (rule 2);
//! - a pair is metadata, and a `before/<name>.png` that matches a frame is suggested (rule 1);
//! - the agent writes only an answer to an "Ask the agent" request and never resolves (rule 6).

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::frames::{FrameError, frame_key};

/// Longest comment body, mark note or thread request, in characters.
pub const REVIEW_TEXT_MAX: usize = 4000;
/// Longest mark label or pair label, in characters.
pub const REVIEW_LABEL_MAX: usize = 120;
/// Most threads or marks one frame keeps (S74 draws 26 marks, S75 40 threads).
pub const REVIEW_ITEMS_MAX: usize = 500;
/// Who answers an "Ask the agent" request.
pub const AGENT: &str = "agent";

/// Where a pin sits: the element it was put on (a CSS selector on the pickable copy of the page,
/// with an offset inside it) and, always, its place as a share of the page.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Anchor {
    /// The element, when the pin was put on one; `None` for a free point.
    pub selector: Option<String>,
    pub dx: i32,
    pub dy: i32,
    /// Share of the page width, 0 to 100.
    pub x_pct: f64,
    /// Share of the page height, 0 to 100.
    pub y_pct: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum CommentKind {
    /// A person's comment or reply.
    Person,
    /// A person sent the thread to the Design chat as a change request (F712).
    Ask,
    /// The agent's answer to an ask, linked back to the thread.
    Agent,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Comment {
    pub id: String,
    pub by: String,
    pub body: String,
    /// Milliseconds since 1970.
    #[ts(type = "number")]
    pub at: i64,
    pub kind: CommentKind,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum ThreadStatus {
    Open,
    Resolved,
}

/// A comment thread pinned to a point of one frame, on the revision it was made on (F708-F711).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Thread {
    pub id: String,
    pub path: String,
    /// The accepted revision the thread was made on; 0 for a draft that was never accepted.
    pub revision: u32,
    pub anchor: Anchor,
    pub status: ThreadStatus,
    pub comments: Vec<Comment>,
    pub resolved_by: Option<String>,
    #[ts(type = "number | null")]
    pub resolved_at: Option<i64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum MarkKind {
    New,
    Partial,
    Note,
}

/// A NEW / PARTIAL mark or a note on one frame (F704, F705). It never changes the page.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Mark {
    pub id: String,
    pub path: String,
    /// The revision the mark was last placed or found on.
    pub revision: u32,
    pub kind: MarkKind,
    /// A feature ID such as `F686`; `None` for a note.
    pub feature: Option<String>,
    pub label: String,
    pub note: String,
    pub anchor: Anchor,
    pub by: String,
    #[ts(type = "number")]
    pub at: i64,
    /// The revision on which its element was not found (F707); `None` while it is found.
    pub lost_on: Option<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum PairSideKind {
    Frame,
    Image,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PairSide {
    pub kind: PairSideKind,
    pub path: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PairLabels {
    pub before: String,
    pub after: String,
}

/// A Before / After pair: one frame (the After side) and a frame or an image as its Before (S73).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct FramePair {
    pub id: String,
    pub after: String,
    pub before: PairSide,
    pub labels: PairLabels,
    /// The accepted revision of each side when they were paired (F702); 0 for a draft.
    pub after_rev_at_pair: u32,
    pub before_rev_at_pair: Option<u32>,
    pub made_by: String,
    #[ts(type = "number")]
    pub made_at: i64,
}

/// A pair the board offers because `before/<name>.<image>` matches the frame `<name>.html`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PairSuggestion {
    pub after: String,
    pub before: String,
}

/// Answer of `GET /api/projects/{id}/frames/review`: everything people left on the frames.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ReviewView {
    pub pairs: Vec<FramePair>,
    pub suggested: Vec<PairSuggestion>,
    pub marks: Vec<Mark>,
    pub threads: Vec<Thread>,
}

/// Body of `POST /api/projects/{id}/frames/threads`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NewThreadRequest {
    pub path: String,
    /// The accepted revision the person is looking at; 0 when there is none.
    pub revision: u32,
    pub anchor: Anchor,
    pub body: String,
}

/// Body of `POST …/threads/{t}/replies` and of the agent's `…/threads/{t}/answer`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ReplyRequest {
    pub body: String,
}

/// Body of `POST …/threads/{t}/place`: the pin's element is gone, a person puts it on the page again.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PlaceRequest {
    /// The frame's current accepted revision.
    pub revision: u32,
    pub anchor: Anchor,
}

/// Body of `POST /api/projects/{id}/frames/marks`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NewMarkRequest {
    pub path: String,
    pub revision: u32,
    pub kind: MarkKind,
    pub feature: Option<String>,
    pub label: String,
    pub note: String,
    pub anchor: Anchor,
}

/// Body of `PATCH …/marks/{mark}`: any field given changes; a new anchor places it again.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct MarkPatch {
    pub kind: Option<MarkKind>,
    pub feature: Option<String>,
    pub label: Option<String>,
    pub note: Option<String>,
    pub anchor: Option<Anchor>,
    /// With an anchor: the revision it is placed on now.
    pub revision: Option<u32>,
}

/// Body of `POST …/marks/carry`: after a new revision, which marks found their element (F707).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CarryMarksRequest {
    pub path: String,
    /// The frame's current accepted revision.
    pub revision: u32,
    pub found: Vec<String>,
    pub lost: Vec<String>,
}

/// Body of `POST /api/projects/{id}/frames/pairs`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NewPairRequest {
    pub after: String,
    pub before: PairSide,
    pub labels: PairLabels,
}

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum ReviewError {
    #[error(transparent)]
    Frame(#[from] FrameError),
    #[error("an image side must be a .png, .jpg, .jpeg or .webp file of the project")]
    BadImage,
    #[error("{field} is empty")]
    Empty { field: &'static str },
    #[error("{field} is longer than {max} characters")]
    TooLong { field: &'static str, max: usize },
    #[error("a feature ID is F and digits, such as F686")]
    BadFeature,
    #[error("a pin's place is a share of the page between 0 and 100")]
    BadAnchor,
    #[error("a frame keeps at most {max} of these")]
    Full { max: usize },
    #[error("a frame cannot be paired with itself")]
    SamePage,
    #[error("no frame {0} in this project")]
    UnknownFrame(String),
    #[error("no {what} {id} on this project")]
    Unknown { what: &'static str, id: String },
    #[error("the frame is at r{current}, not r{given}: reload and try again")]
    Stale { given: u32, current: u32 },
    #[error("{0} is already paired; unpair it first")]
    AlreadyPaired(String),
    #[error("the thread is already {0}")]
    Already(&'static str),
    #[error("the thread has no request to the agent waiting for an answer")]
    NoAsk,
    #[error("mark {0} is listed twice")]
    Twice(String),
}

impl ReviewError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::Frame(err) => err.code(),
            Self::BadImage => "invalid_image_path",
            Self::Empty { .. } => "empty_text",
            Self::TooLong { .. } => "text_too_long",
            Self::BadFeature => "invalid_feature_id",
            Self::BadAnchor => "invalid_anchor",
            Self::Full { .. } => "too_many",
            Self::SamePage => "same_page",
            Self::UnknownFrame(_) => "frame_not_found",
            Self::Unknown { .. } => "not_found",
            Self::Stale { .. } => "stale_revision",
            Self::AlreadyPaired(_) => "already_paired",
            Self::Already(_) => "already_done",
            Self::NoAsk => "no_ask",
            Self::Twice(_) => "listed_twice",
        }
    }

    /// The HTTP status the server answers with: 422, 404 or 409.
    pub fn status(&self) -> u16 {
        match self {
            Self::Frame(FrameError::Stale { .. } | FrameError::Unchanged { .. }) => 409,
            Self::Frame(FrameError::UnknownRevision { .. }) => 404,
            Self::Frame(_)
            | Self::BadImage
            | Self::Empty { .. }
            | Self::TooLong { .. }
            | Self::BadFeature
            | Self::BadAnchor
            | Self::Full { .. }
            | Self::SamePage
            | Self::Twice(_) => 422,
            Self::UnknownFrame(_) | Self::Unknown { .. } => 404,
            Self::Stale { .. } | Self::AlreadyPaired(_) | Self::Already(_) | Self::NoAsk => 409,
        }
    }
}

/// What the rules need to know about the project's frames.
pub trait FrameFacts {
    /// The current accepted revision of a frame, 0 for a draft; `None` when there is no such frame.
    fn current(&self, path: &str) -> Option<u32>;
    /// True when the project has this image file.
    fn has_image(&self, path: &str) -> bool;
}

const IMAGE_EXT: [&str; 4] = [".png", ".jpg", ".jpeg", ".webp"];

fn text(
    field: &'static str,
    value: &str,
    max: usize,
    may_be_empty: bool,
) -> Result<String, ReviewError> {
    let value = value.trim();
    if value.is_empty() && !may_be_empty {
        return Err(ReviewError::Empty { field });
    }
    if value.chars().count() > max {
        return Err(ReviewError::TooLong { field, max });
    }
    Ok(value.to_owned())
}

fn feature(value: Option<&str>) -> Result<Option<String>, ReviewError> {
    match value.map(str::trim) {
        None | Some("") => Ok(None),
        Some(f) => {
            let digits = f.strip_prefix('F').unwrap_or("");
            if digits.is_empty() || digits.len() > 5 || !digits.bytes().all(|b| b.is_ascii_digit())
            {
                Err(ReviewError::BadFeature)
            } else {
                Ok(Some(f.to_owned()))
            }
        }
    }
}

fn anchor(a: &Anchor) -> Result<Anchor, ReviewError> {
    let share = |v: f64| v.is_finite() && (0.0..=100.0).contains(&v);
    if !share(a.x_pct) || !share(a.y_pct) {
        return Err(ReviewError::BadAnchor);
    }
    let selector = match a.selector.as_deref().map(str::trim) {
        None | Some("") => None,
        Some(s) if s.chars().count() > 300 || s.chars().any(char::is_control) => {
            return Err(ReviewError::BadAnchor);
        }
        Some(s) => Some(s.to_owned()),
    };
    Ok(Anchor {
        selector,
        ..a.clone()
    })
}

/// The current revision of a known frame at `path`; a bad path is 422, an unknown frame 404.
fn known(facts: &dyn FrameFacts, path: &str) -> Result<u32, ReviewError> {
    frame_key(path)?;
    facts
        .current(path)
        .ok_or_else(|| ReviewError::UnknownFrame(path.to_owned()))
}

/// A request made on revision `given` of a frame now at `current`.
fn guard(given: u32, current: u32) -> Result<(), ReviewError> {
    if given == current {
        Ok(())
    } else {
        Err(ReviewError::Stale { given, current })
    }
}

/// The next id with this prefix: one past the highest number used.
pub fn next_id<'a>(prefix: char, used: impl Iterator<Item = &'a str>) -> String {
    let top = used
        .filter_map(|id| id.strip_prefix(prefix).and_then(|n| n.parse::<u64>().ok()))
        .max()
        .unwrap_or(0);
    format!("{prefix}{}", top + 1)
}

fn on_frame<T>(items: &[T], path: &str, path_of: impl Fn(&T) -> &str) -> usize {
    items.iter().filter(|item| path_of(item) == path).count()
}

// ---------- S75 · comment threads ----------

/// A person starts a thread at a point of a frame, on the revision they are looking at (F708).
pub fn new_thread(
    threads: &[Thread],
    facts: &dyn FrameFacts,
    req: &NewThreadRequest,
    by: &str,
    at: i64,
) -> Result<Thread, ReviewError> {
    let current = known(facts, &req.path)?;
    guard(req.revision, current)?;
    if on_frame(threads, &req.path, |t| &t.path) >= REVIEW_ITEMS_MAX {
        return Err(ReviewError::Full {
            max: REVIEW_ITEMS_MAX,
        });
    }
    let body = text("comment", &req.body, REVIEW_TEXT_MAX, false)?;
    Ok(Thread {
        id: next_id('t', threads.iter().map(|t| t.id.as_str())),
        path: req.path.clone(),
        revision: req.revision,
        anchor: anchor(&req.anchor)?,
        status: ThreadStatus::Open,
        comments: vec![Comment {
            id: "c1".into(),
            by: by.to_owned(),
            body,
            at,
            kind: CommentKind::Person,
        }],
        resolved_by: None,
        resolved_at: None,
    })
}

fn find<'a, T>(
    items: &'a mut [T],
    what: &'static str,
    id: &str,
    id_of: impl Fn(&T) -> &str,
) -> Result<&'a mut T, ReviewError> {
    items
        .iter_mut()
        .find(|item| id_of(item) == id)
        .ok_or_else(|| ReviewError::Unknown {
            what,
            id: id.to_owned(),
        })
}

fn push(thread: &mut Thread, by: &str, body: String, at: i64, kind: CommentKind) {
    let id = next_id('c', thread.comments.iter().map(|c| c.id.as_str()));
    thread.comments.push(Comment {
        id,
        by: by.to_owned(),
        body,
        at,
        kind,
    });
}

/// A person replies; a reply on a resolved thread is refused (reopen it first).
pub fn reply(
    threads: &mut [Thread],
    id: &str,
    req: &ReplyRequest,
    by: &str,
    at: i64,
) -> Result<Thread, ReviewError> {
    let thread = find(threads, "thread", id, |t| &t.id)?;
    if thread.status == ThreadStatus::Resolved {
        return Err(ReviewError::Already("resolved"));
    }
    if thread.comments.len() >= REVIEW_ITEMS_MAX {
        return Err(ReviewError::Full {
            max: REVIEW_ITEMS_MAX,
        });
    }
    let body = text("reply", &req.body, REVIEW_TEXT_MAX, false)?;
    push(thread, by, body, at, CommentKind::Person);
    Ok(thread.clone())
}

/// A person resolves a thread. The agent never does (rule 6): its route does not exist.
pub fn resolve(threads: &mut [Thread], id: &str, by: &str, at: i64) -> Result<Thread, ReviewError> {
    let thread = find(threads, "thread", id, |t| &t.id)?;
    if thread.status == ThreadStatus::Resolved {
        return Err(ReviewError::Already("resolved"));
    }
    thread.status = ThreadStatus::Resolved;
    thread.resolved_by = Some(by.to_owned());
    thread.resolved_at = Some(at);
    Ok(thread.clone())
}

pub fn reopen(threads: &mut [Thread], id: &str) -> Result<Thread, ReviewError> {
    let thread = find(threads, "thread", id, |t| &t.id)?;
    if thread.status == ThreadStatus::Open {
        return Err(ReviewError::Already("open"));
    }
    thread.status = ThreadStatus::Open;
    thread.resolved_by = None;
    thread.resolved_at = None;
    Ok(thread.clone())
}

/// "Place again" (S75, element gone): a person puts the pin on the current revision. Only this
/// moves a thread to a newer revision; otherwise it keeps the one it was made on (rule 3).
pub fn place_thread(
    threads: &mut [Thread],
    facts: &dyn FrameFacts,
    id: &str,
    req: &PlaceRequest,
) -> Result<Thread, ReviewError> {
    let thread = find(threads, "thread", id, |t| &t.id)?;
    let current = known(facts, &thread.path)?;
    guard(req.revision, current)?;
    thread.anchor = anchor(&req.anchor)?;
    thread.revision = current;
    Ok(thread.clone())
}

/// The change request a thread becomes in the Design chat (F712): the frame, its revision, the
/// element and every person's comment, oldest first.
pub fn ask_text(thread: &Thread) -> String {
    let mut out = format!(
        "Change request from comment thread {} on {} (made on r{}).",
        thread.id, thread.path, thread.revision
    );
    if let Some(selector) = &thread.anchor.selector {
        out.push_str(&format!(" Element: {selector}."));
    }
    for c in thread
        .comments
        .iter()
        .filter(|c| c.kind == CommentKind::Person)
    {
        out.push_str(&format!("\n- {}: {}", c.by, c.body));
    }
    out
}

/// A person sends an open thread to the agent; the thread records it and the text to send.
pub fn ask(
    threads: &mut [Thread],
    id: &str,
    by: &str,
    at: i64,
) -> Result<(Thread, String), ReviewError> {
    let thread = find(threads, "thread", id, |t| &t.id)?;
    if thread.status == ThreadStatus::Resolved {
        return Err(ReviewError::Already("resolved"));
    }
    let request = ask_text(thread);
    push(
        thread,
        by,
        "Sent this thread to the agent as a change request.".into(),
        at,
        CommentKind::Ask,
    );
    Ok((thread.clone(), request))
}

/// The agent's answer, only after an ask that has no answer yet (rule 6). It never resolves.
pub fn answer(
    threads: &mut [Thread],
    id: &str,
    req: &ReplyRequest,
    at: i64,
) -> Result<Thread, ReviewError> {
    let thread = find(threads, "thread", id, |t| &t.id)?;
    let waiting = thread
        .comments
        .iter()
        .rev()
        .find(|c| c.kind != CommentKind::Person)
        .is_some_and(|c| c.kind == CommentKind::Ask);
    if !waiting {
        return Err(ReviewError::NoAsk);
    }
    let body = text("answer", &req.body, REVIEW_TEXT_MAX, false)?;
    push(thread, AGENT, body, at, CommentKind::Agent);
    Ok(thread.clone())
}

// ---------- S74 · marks and notes ----------

fn mark_fields(
    kind: MarkKind,
    feature_id: Option<&str>,
    label: &str,
    note: &str,
) -> Result<(Option<String>, String, String), ReviewError> {
    let feature_id = feature(feature_id)?;
    let label = text("label", label, REVIEW_LABEL_MAX, kind == MarkKind::Note)?;
    let note = text("note", note, REVIEW_TEXT_MAX, kind != MarkKind::Note)?;
    if kind != MarkKind::Note && feature_id.is_none() && label.is_empty() {
        return Err(ReviewError::Empty { field: "label" });
    }
    Ok((feature_id, label, note))
}

pub fn new_mark(
    marks: &[Mark],
    facts: &dyn FrameFacts,
    req: &NewMarkRequest,
    by: &str,
    at: i64,
) -> Result<Mark, ReviewError> {
    let current = known(facts, &req.path)?;
    guard(req.revision, current)?;
    if on_frame(marks, &req.path, |m| &m.path) >= REVIEW_ITEMS_MAX {
        return Err(ReviewError::Full {
            max: REVIEW_ITEMS_MAX,
        });
    }
    let (feature_id, label, note) =
        mark_fields(req.kind, req.feature.as_deref(), &req.label, &req.note)?;
    Ok(Mark {
        id: next_id('m', marks.iter().map(|m| m.id.as_str())),
        path: req.path.clone(),
        revision: req.revision,
        kind: req.kind,
        feature: feature_id,
        label,
        note,
        anchor: anchor(&req.anchor)?,
        by: by.to_owned(),
        at,
        lost_on: None,
    })
}

/// Change a mark; a new anchor places it again on the frame's current revision.
pub fn patch_mark(
    marks: &mut [Mark],
    facts: &dyn FrameFacts,
    id: &str,
    patch: &MarkPatch,
) -> Result<Mark, ReviewError> {
    let mark = find(marks, "mark", id, |m| &m.id)?;
    let kind = patch.kind.unwrap_or(mark.kind);
    let feature_id = match &patch.feature {
        Some(f) => Some(f.as_str()),
        None => mark.feature.as_deref(),
    };
    let label = patch.label.as_deref().unwrap_or(&mark.label);
    let note = patch.note.as_deref().unwrap_or(&mark.note);
    let (feature_id, label, note) = mark_fields(kind, feature_id, label, note)?;
    let placed = match &patch.anchor {
        Some(a) => {
            let current = known(facts, &mark.path)?;
            guard(patch.revision.unwrap_or(current), current)?;
            Some((anchor(a)?, current))
        }
        None => None,
    };
    mark.kind = kind;
    mark.feature = feature_id;
    mark.label = label;
    mark.note = note;
    if let Some((a, current)) = placed {
        mark.anchor = a;
        mark.revision = current;
        mark.lost_on = None;
    }
    Ok(mark.clone())
}

/// After a new revision the browser looks for each mark's element (rule 2). Every mark of the
/// frame must be named once, as found or lost: none is dropped silently.
pub fn carry_marks(
    marks: &mut [Mark],
    facts: &dyn FrameFacts,
    req: &CarryMarksRequest,
) -> Result<(usize, usize), ReviewError> {
    let current = known(facts, &req.path)?;
    guard(req.revision, current)?;
    let mut seen = std::collections::BTreeSet::new();
    for id in req.found.iter().chain(&req.lost) {
        if !seen.insert(id.as_str()) {
            return Err(ReviewError::Twice(id.clone()));
        }
        if !marks.iter().any(|m| &m.id == id && m.path == req.path) {
            return Err(ReviewError::Unknown {
                what: "mark",
                id: id.clone(),
            });
        }
    }
    if let Some(missing) = marks
        .iter()
        .find(|m| m.path == req.path && !seen.contains(m.id.as_str()))
    {
        return Err(ReviewError::Unknown {
            what: "answer for mark",
            id: missing.id.clone(),
        });
    }
    for mark in marks.iter_mut().filter(|m| m.path == req.path) {
        if req.found.contains(&mark.id) {
            mark.revision = current;
            mark.lost_on = None;
        } else if mark.lost_on.is_none() {
            mark.lost_on = Some(current);
        }
    }
    Ok((req.found.len(), req.lost.len()))
}

// ---------- S73 · Before / After pairs ----------

fn is_image(path: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    IMAGE_EXT.iter().any(|ext| lower.ends_with(ext))
        && !path.is_empty()
        && path.len() <= crate::frames::FRAME_PATH_MAX
        && !path.contains('\\')
        && !path.chars().any(char::is_control)
        && path
            .split('/')
            .all(|seg| !seg.is_empty() && !seg.starts_with('.'))
}

pub fn new_pair(
    pairs: &[FramePair],
    facts: &dyn FrameFacts,
    req: &NewPairRequest,
    by: &str,
    at: i64,
) -> Result<FramePair, ReviewError> {
    let after_rev = known(facts, &req.after)?;
    let before_rev = match req.before.kind {
        PairSideKind::Frame => {
            if req.before.path == req.after {
                return Err(ReviewError::SamePage);
            }
            Some(known(facts, &req.before.path)?)
        }
        PairSideKind::Image => {
            if !is_image(&req.before.path) {
                return Err(ReviewError::BadImage);
            }
            if !facts.has_image(&req.before.path) {
                return Err(ReviewError::UnknownFrame(req.before.path.clone()));
            }
            None
        }
    };
    if pairs.iter().any(|p| p.after == req.after) {
        return Err(ReviewError::AlreadyPaired(req.after.clone()));
    }
    let before_label = text("Before label", &req.labels.before, REVIEW_LABEL_MAX, true)?;
    let after_label = text("After label", &req.labels.after, REVIEW_LABEL_MAX, true)?;
    Ok(FramePair {
        id: next_id('p', pairs.iter().map(|p| p.id.as_str())),
        after: req.after.clone(),
        before: req.before.clone(),
        labels: PairLabels {
            before: if before_label.is_empty() {
                "Before".into()
            } else {
                before_label
            },
            after: if after_label.is_empty() {
                "After".into()
            } else {
                after_label
            },
        },
        after_rev_at_pair: after_rev,
        before_rev_at_pair: before_rev,
        made_by: by.to_owned(),
        made_at: at,
    })
}

/// File name without folder and extension, lower case.
fn stem(path: &str) -> String {
    let name = path.rsplit('/').next().unwrap_or(path);
    name.rsplit_once('.')
        .map_or(name, |(s, _)| s)
        .to_ascii_lowercase()
}

/// Rule 1: `before/<name>.<image>` beside a frame `<name>.html` that is not paired yet.
pub fn suggest_pairs(
    frames: &[String],
    images: &[String],
    pairs: &[FramePair],
) -> Vec<PairSuggestion> {
    let mut out = Vec::new();
    for frame in frames {
        if pairs.iter().any(|p| &p.after == frame) {
            continue;
        }
        let want = stem(frame);
        if let Some(image) = images
            .iter()
            .filter(|i| {
                i.to_ascii_lowercase().starts_with("before/")
                    && !i[7..].contains('/')
                    && is_image(i)
            })
            .find(|i| stem(i) == want)
        {
            out.push(PairSuggestion {
                after: frame.clone(),
                before: image.clone(),
            });
        }
    }
    out
}

/// The hand-off text of what people left on the frames (rule 4): the marks as JSON and the open
/// threads as text. Neither is ever written into a page.
pub fn handoff_marks_json(marks: &[Mark]) -> String {
    serde_json::to_string_pretty(marks).unwrap_or_else(|_| "[]".into()) + "\n"
}

pub fn handoff_threads_text(threads: &[Thread]) -> String {
    let open: Vec<&Thread> = threads
        .iter()
        .filter(|t| t.status == ThreadStatus::Open)
        .collect();
    if open.is_empty() {
        return "No open comment threads.\n".into();
    }
    let mut out = format!("Open comment threads ({})\n", open.len());
    for t in open {
        out.push_str(&format!(
            "\n## {} · {} · on r{}\n",
            t.id, t.path, t.revision
        ));
        if let Some(selector) = &t.anchor.selector {
            out.push_str(&format!("Element: {selector}\n"));
        } else {
            out.push_str(&format!(
                "Point: {:.0}% across, {:.0}% down\n",
                t.anchor.x_pct, t.anchor.y_pct
            ));
        }
        for c in &t.comments {
            let who = match c.kind {
                CommentKind::Ask => format!("{} (asked the agent)", c.by),
                _ => c.by.clone(),
            };
            out.push_str(&format!("- {who}: {}\n", c.body));
        }
    }
    out
}

/// Where the notes go in a hand-off zip, beside the pages.
pub const HANDOFF_MARKS: &str = "review/marks.json";
pub const HANDOFF_THREADS: &str = "review/open-threads.md";

/// Rule 4: a hand-off with pages also carries the marks and the open threads, as two text files
/// beside the pages and at the end of the agent prompt. The page files stay byte-equal.
pub fn add_review_notes(bundle: &mut crate::bundle::Bundle, marks: &[Mark], threads: &[Thread]) {
    let open = threads.iter().any(|t| t.status == ThreadStatus::Open);
    if bundle.view.manifest.is_none() || (marks.is_empty() && !open) {
        return;
    }
    for (name, text) in [
        (HANDOFF_MARKS, handoff_marks_json(marks)),
        (HANDOFF_THREADS, handoff_threads_text(threads)),
    ] {
        let data = text.into_bytes();
        bundle.view.files.push(crate::bundle::BundleEntry {
            path: name.to_owned(),
            bytes: u32::try_from(data.len()).unwrap_or(u32::MAX),
            sha256: crate::handoff::sha256_hex(&data),
        });
        if let Some(prompt) = bundle.view.prompt.as_mut() {
            prompt.push_str(&format!(
                "\n\n--- {name} (notes people left on the frames; not part of any page) ---\n{}",
                String::from_utf8_lossy(&data)
            ));
        }
        bundle.files.push((name.to_owned(), data));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;

    struct Facts(BTreeMap<String, u32>, Vec<String>);
    impl FrameFacts for Facts {
        fn current(&self, path: &str) -> Option<u32> {
            self.0.get(path).copied()
        }
        fn has_image(&self, path: &str) -> bool {
            self.1.iter().any(|i| i == path)
        }
    }
    fn facts() -> Facts {
        Facts(
            BTreeMap::from([
                ("03-design.html".to_owned(), 2),
                ("04-frontend.html".to_owned(), 0),
            ]),
            vec!["before/03-design.png".into()],
        )
    }
    fn at(x: f64, y: f64) -> Anchor {
        Anchor {
            selector: Some("button.refresh".into()),
            dx: 4,
            dy: 2,
            x_pct: x,
            y_pct: y,
        }
    }
    fn thread_req(rev: u32, body: &str) -> NewThreadRequest {
        NewThreadRequest {
            path: "03-design.html".into(),
            revision: rev,
            anchor: at(10.0, 20.0),
            body: body.into(),
        }
    }

    #[test]
    fn a_thread_keeps_its_revision_and_refuses_stale_unknown_and_bad_input() {
        let f = facts();
        let t = new_thread(
            &[],
            &f,
            &thread_req(2, "  Files tab should open on the stage folder. "),
            "enrico",
            5,
        )
        .unwrap();
        assert_eq!(
            (t.id.as_str(), t.revision, t.status),
            ("t1", 2, ThreadStatus::Open)
        );
        assert_eq!(
            t.comments[0].body,
            "Files tab should open on the stage folder."
        );
        assert_eq!(
            new_thread(&[], &f, &thread_req(1, "x"), "e", 5)
                .unwrap_err()
                .status(),
            409
        );
        let unknown = NewThreadRequest {
            path: "nope.html".into(),
            ..thread_req(0, "x")
        };
        assert_eq!(
            new_thread(&[], &f, &unknown, "e", 5).unwrap_err().code(),
            "frame_not_found"
        );
        let bad = NewThreadRequest {
            path: "../x.html".into(),
            ..thread_req(0, "x")
        };
        assert_eq!(new_thread(&[], &f, &bad, "e", 5).unwrap_err().status(), 422);
        assert_eq!(
            new_thread(&[], &f, &thread_req(2, "   "), "e", 5)
                .unwrap_err()
                .code(),
            "empty_text"
        );
        let off = NewThreadRequest {
            anchor: at(101.0, 5.0),
            ..thread_req(2, "x")
        };
        assert_eq!(
            new_thread(&[], &f, &off, "e", 5).unwrap_err().code(),
            "invalid_anchor"
        );
        let two = new_thread(
            std::slice::from_ref(&t),
            &f,
            &thread_req(2, "again"),
            "e",
            6,
        )
        .unwrap();
        assert_eq!(two.id, "t2");
    }

    #[test]
    fn reply_resolve_reopen_and_ask_follow_the_rules() {
        let f = facts();
        let mut all = vec![new_thread(&[], &f, &thread_req(2, "one"), "enrico", 1).unwrap()];
        let r = reply(
            &mut all,
            "t1",
            &ReplyRequest {
                body: "Agreed".into(),
            },
            "lead",
            2,
        )
        .unwrap();
        assert_eq!(r.comments.len(), 2);
        assert_eq!(r.comments[1].id, "c2");
        // The agent answers only an ask.
        assert_eq!(
            answer(
                &mut all,
                "t1",
                &ReplyRequest {
                    body: "done".into()
                },
                3
            )
            .unwrap_err(),
            ReviewError::NoAsk
        );
        let (asked, request) = ask(&mut all, "t1", "enrico", 3).unwrap();
        assert_eq!(asked.comments.last().unwrap().kind, CommentKind::Ask);
        assert!(
            request.contains("on 03-design.html (made on r2)")
                && request.contains("Element: button.refresh")
        );
        assert!(request.contains("- enrico: one") && request.contains("- lead: Agreed"));
        let answered = answer(
            &mut all,
            "t1",
            &ReplyRequest {
                body: "Changed it.".into(),
            },
            4,
        )
        .unwrap();
        assert_eq!(
            (
                answered.comments.last().unwrap().by.as_str(),
                answered.status
            ),
            (AGENT, ThreadStatus::Open)
        );
        assert_eq!(
            answer(
                &mut all,
                "t1",
                &ReplyRequest {
                    body: "again".into()
                },
                5
            )
            .unwrap_err(),
            ReviewError::NoAsk
        );
        let done = resolve(&mut all, "t1", "enrico", 6).unwrap();
        assert_eq!(
            (done.resolved_by.as_deref(), done.resolved_at),
            (Some("enrico"), Some(6))
        );
        assert_eq!(
            resolve(&mut all, "t1", "enrico", 7).unwrap_err().status(),
            409
        );
        assert_eq!(
            reply(&mut all, "t1", &ReplyRequest { body: "x".into() }, "e", 7)
                .unwrap_err()
                .status(),
            409
        );
        let place = PlaceRequest {
            revision: 2,
            anchor: at(50.0, 50.0),
        };
        assert_eq!(
            place_thread(&mut all, &f, "t1", &place)
                .unwrap()
                .anchor
                .x_pct,
            50.0
        );
        let stale = PlaceRequest {
            revision: 1,
            ..place
        };
        assert_eq!(
            place_thread(&mut all, &f, "t1", &stale)
                .unwrap_err()
                .status(),
            409
        );
        let open = reopen(&mut all, "t1").unwrap();
        assert_eq!((open.status, open.resolved_by), (ThreadStatus::Open, None));
        assert_eq!(reopen(&mut all, "t9").unwrap_err().status(), 404);
    }

    fn mark_req(kind: MarkKind, feature: Option<&str>, label: &str) -> NewMarkRequest {
        NewMarkRequest {
            path: "03-design.html".into(),
            revision: 2,
            kind,
            feature: feature.map(Into::into),
            label: label.into(),
            note: String::new(),
            anchor: at(30.0, 40.0),
        }
    }

    #[test]
    fn marks_need_a_label_or_feature_and_notes_need_text() {
        let f = facts();
        let m = new_mark(
            &[],
            &f,
            &mark_req(MarkKind::New, Some("F686"), "Files Explorer"),
            "e",
            1,
        )
        .unwrap();
        assert_eq!(
            (m.id.as_str(), m.feature.as_deref(), m.lost_on),
            ("m1", Some("F686"), None)
        );
        assert_eq!(
            new_mark(&[], &f, &mark_req(MarkKind::New, Some("686"), "x"), "e", 1)
                .unwrap_err()
                .code(),
            "invalid_feature_id"
        );
        assert_eq!(
            new_mark(&[], &f, &mark_req(MarkKind::Partial, None, " "), "e", 1)
                .unwrap_err()
                .code(),
            "empty_text"
        );
        assert_eq!(
            new_mark(&[], &f, &mark_req(MarkKind::Note, None, ""), "e", 1)
                .unwrap_err()
                .code(),
            "empty_text"
        );
        let note = NewMarkRequest {
            note: "Same rows as the inspector".into(),
            ..mark_req(MarkKind::Note, None, "")
        };
        assert!(new_mark(&[], &f, &note, "e", 1).is_ok());
        let stale = NewMarkRequest {
            revision: 1,
            ..mark_req(MarkKind::New, Some("F1"), "x")
        };
        assert_eq!(new_mark(&[], &f, &stale, "e", 1).unwrap_err().status(), 409);
    }

    #[test]
    fn carrying_marks_names_each_one_and_never_drops_one() {
        let mut f = facts();
        let mut marks =
            vec![new_mark(&[], &f, &mark_req(MarkKind::New, Some("F686"), "a"), "e", 1).unwrap()];
        let second = new_mark(
            &marks,
            &f,
            &mark_req(MarkKind::Partial, Some("F690"), "b"),
            "e",
            1,
        )
        .unwrap();
        marks.push(second);
        f.0.insert("03-design.html".into(), 3);
        let carry = |found: &[&str], lost: &[&str], rev: u32| CarryMarksRequest {
            path: "03-design.html".into(),
            revision: rev,
            found: found.iter().map(|s| s.to_string()).collect(),
            lost: lost.iter().map(|s| s.to_string()).collect(),
        };
        // Every mark must be named.
        assert_eq!(
            carry_marks(&mut marks, &f, &carry(&["m1"], &[], 3))
                .unwrap_err()
                .code(),
            "not_found"
        );
        assert_eq!(
            carry_marks(&mut marks, &f, &carry(&["m1"], &["m1", "m2"], 3))
                .unwrap_err()
                .code(),
            "listed_twice"
        );
        assert_eq!(
            carry_marks(&mut marks, &f, &carry(&["m1"], &["m2"], 2))
                .unwrap_err()
                .status(),
            409
        );
        assert_eq!(
            carry_marks(&mut marks, &f, &carry(&["m1"], &["m2"], 3)).unwrap(),
            (1, 1)
        );
        assert_eq!(marks.len(), 2);
        assert_eq!((marks[0].revision, marks[0].lost_on), (3, None));
        assert_eq!((marks[1].revision, marks[1].lost_on), (2, Some(3)));
        // Placing it again finds it on the current revision.
        let patch = MarkPatch {
            kind: None,
            feature: None,
            label: None,
            note: None,
            anchor: Some(at(5.0, 5.0)),
            revision: Some(3),
        };
        let placed = patch_mark(&mut marks, &f, "m2", &patch).unwrap();
        assert_eq!((placed.revision, placed.lost_on), (3, None));
    }

    #[test]
    fn pairs_are_checked_and_suggested_from_before_images() {
        let f = facts();
        let req = NewPairRequest {
            after: "03-design.html".into(),
            before: PairSide {
                kind: PairSideKind::Image,
                path: "before/03-design.png".into(),
            },
            labels: PairLabels {
                before: "Today (live app)".into(),
                after: "".into(),
            },
        };
        let p = new_pair(&[], &f, &req, "enrico", 9).unwrap();
        assert_eq!(
            (
                p.id.as_str(),
                p.after_rev_at_pair,
                p.before_rev_at_pair,
                p.labels.after.as_str()
            ),
            ("p1", 2, None, "After")
        );
        assert_eq!(
            new_pair(std::slice::from_ref(&p), &f, &req, "e", 9)
                .unwrap_err()
                .status(),
            409
        );
        let missing = NewPairRequest {
            before: PairSide {
                kind: PairSideKind::Image,
                path: "before/gone.png".into(),
            },
            ..req.clone()
        };
        assert_eq!(
            new_pair(&[], &f, &missing, "e", 9).unwrap_err().status(),
            404
        );
        let script = NewPairRequest {
            before: PairSide {
                kind: PairSideKind::Image,
                path: "before/x.svg".into(),
            },
            ..req.clone()
        };
        assert_eq!(
            new_pair(&[], &f, &script, "e", 9).unwrap_err().status(),
            422
        );
        let me = NewPairRequest {
            before: PairSide {
                kind: PairSideKind::Frame,
                path: "03-design.html".into(),
            },
            ..req.clone()
        };
        assert_eq!(
            new_pair(&[], &f, &me, "e", 9).unwrap_err().code(),
            "same_page"
        );
        let frame = NewPairRequest {
            before: PairSide {
                kind: PairSideKind::Frame,
                path: "04-frontend.html".into(),
            },
            ..req
        };
        assert_eq!(
            new_pair(&[], &f, &frame, "e", 9)
                .unwrap()
                .before_rev_at_pair,
            Some(0)
        );

        let frames = vec!["03-design.html".to_owned(), "04-frontend.html".to_owned()];
        let images = vec![
            "before/03-Design.PNG".to_owned(),
            "before/deep/04-frontend.png".to_owned(),
            "04-frontend.png".to_owned(),
        ];
        assert_eq!(
            suggest_pairs(&frames, &images, &[]),
            vec![PairSuggestion {
                after: "03-design.html".into(),
                before: "before/03-Design.PNG".into()
            }]
        );
        assert!(suggest_pairs(&frames, &images, &[p]).is_empty());
    }

    #[test]
    fn the_handoff_lists_open_threads_and_marks_as_text() {
        let f = facts();
        let mut all =
            vec![new_thread(&[], &f, &thread_req(2, "Move the badge."), "enrico", 1).unwrap()];
        let second = new_thread(&all, &f, &thread_req(2, "Old"), "enrico", 1).unwrap();
        all.push(second);
        resolve(&mut all, "t2", "enrico", 2).unwrap();
        let text = handoff_threads_text(&all);
        assert!(text.starts_with("Open comment threads (1)"));
        assert!(
            text.contains("t1 · 03-design.html · on r2")
                && text.contains("- enrico: Move the badge.")
        );
        assert!(!text.contains("Old"));
        assert_eq!(handoff_threads_text(&[]), "No open comment threads.\n");
        assert_eq!(handoff_marks_json(&[]), "[]\n");
    }
}
