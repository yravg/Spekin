//! Item 94 (S73-S75): comment threads, NEW / PARTIAL marks and Before / After pairs on a real
//! project's design frames. The rules are in `spekin_core::frames_review`; this file reads the
//! lists, calls them and writes the result with one audit entry. Only a person's request writes:
//! the tailnet gate refuses every write of a "samples" person (403) before it gets here, and names
//! the signed-in person in `x-spekin-person`. The agent's only write is the answer to an ask.

use std::collections::BTreeMap;

use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode};
use serde::{Deserialize, Serialize};
use spekin_core::frames_review::{self, add_review_notes};
use spekin_core::{
    AGENT, AuditAction, AuditEvent, CarryMarksRequest, FrameFacts, FramePair, Mark, MarkPatch,
    NewMarkRequest, NewPairRequest, NewThreadRequest, PlaceRequest, ReplyRequest, ReviewError,
    ReviewView, Store, Thread, ThreadStatus, frame_key, frame_path,
};
use spekin_store_fs::{FsStore, ReviewList};

use crate::live::{projects, real_project};
use crate::{AppState, ServerError, map_store_error};

/// The header the tailnet gate sets to the signed-in person's e-mail; a client's own copy never
/// passes the gate. Absent on this computer, where the owner is.
pub(crate) const PERSON_HEADER: &str = "x-spekin-person";
/// Who wrote, when the request came from this computer.
pub(crate) const OWNER: &str = "owner";

fn person(headers: &HeaderMap) -> String {
    headers
        .get(PERSON_HEADER)
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|v| {
            !v.is_empty() && v.len() <= 200 && !v.chars().any(char::is_control) && *v != AGENT
        })
        .map_or_else(|| OWNER.to_owned(), str::to_owned)
}

fn refused(err: ReviewError) -> ServerError {
    let status = StatusCode::from_u16(err.status()).unwrap_or(StatusCode::UNPROCESSABLE_ENTITY);
    ServerError::new(status, err.code(), err.to_string())
}

/// The frames a project has: accepted revisions, and the pages and images in its engine folder.
struct Facts {
    accepted: BTreeMap<String, u32>,
    files: Vec<String>,
}

impl FrameFacts for Facts {
    fn current(&self, path: &str) -> Option<u32> {
        self.accepted
            .get(path)
            .copied()
            .or_else(|| self.files.iter().any(|f| f == path).then_some(0))
    }
    fn has_image(&self, path: &str) -> bool {
        self.files.iter().any(|f| f == path)
    }
}

fn facts(s: &AppState, store: &FsStore, id: &str) -> Result<Facts, ServerError> {
    let accepted = store
        .revision_histories(id)
        .map_err(map_store_error)?
        .into_iter()
        .filter_map(|(key, revisions)| {
            let path = frame_path(&key)?.to_owned();
            Some((path, revisions.last()?.n))
        })
        .collect();
    Ok(Facts {
        accepted,
        files: crate::files::project_file_names(s, id),
    })
}

/// One audit entry for a person's (or the agent's) note on a frame.
async fn audit(
    s: &AppState,
    store: &FsStore,
    id: &str,
    by: &str,
    path: &str,
    reason: String,
) -> Result<(), ServerError> {
    let target = s.target(id);
    let mut state = crate::load_state(&target.store, id).await?;
    let now = s.target(id).stamp.now;
    let entry = state.audit.append(
        AuditEvent {
            actor: by.to_owned(),
            action: AuditAction::Review,
            target_id: frame_key(path).unwrap_or_else(|_| format!("frame:{path}")),
            revision: None,
            reason,
        },
        now.max(0) as u64,
    );
    state.audit_head = entry.hash.clone();
    store.save_state(id, &state).await.map_err(map_store_error)
}

/// Read one list, change it with a rule, write it back; a refusal writes nothing.
fn change<T, R>(
    store: &FsStore,
    id: &str,
    list: ReviewList,
    rule: impl FnOnce(&mut Vec<T>) -> Result<R, ReviewError>,
) -> Result<R, ServerError>
where
    T: serde::de::DeserializeOwned + Serialize,
{
    store
        .update_review_list(id, list, rule)
        .map_err(map_store_error)?
        .map_err(refused)
}

fn open(s: &AppState, id: &str) -> Result<FsStore, ServerError> {
    let store = projects(s)?;
    real_project(store, id)?;
    Ok(store.clone())
}

fn now(s: &AppState, id: &str) -> i64 {
    s.target(id).stamp.now
}

// ---------- everything at once (the board's counts, pairs and suggestions) ----------

pub(crate) fn review_of(
    s: &AppState,
    store: &FsStore,
    id: &str,
) -> Result<ReviewView, ServerError> {
    let pairs: Vec<FramePair> = store
        .review_list(id, ReviewList::Pairs)
        .map_err(map_store_error)?;
    let marks: Vec<Mark> = store
        .review_list(id, ReviewList::Marks)
        .map_err(map_store_error)?;
    let threads: Vec<Thread> = store
        .review_list(id, ReviewList::Threads)
        .map_err(map_store_error)?;
    let files = crate::files::project_file_names(s, id);
    let frames: Vec<String> = files
        .iter()
        .filter(|f| frame_key(f).is_ok())
        .cloned()
        .collect();
    let suggested = frames_review::suggest_pairs(&frames, &files, &pairs);
    Ok(ReviewView {
        pairs,
        suggested,
        marks,
        threads,
    })
}

pub(crate) async fn review(
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<ReviewView>, ServerError> {
    let store = open(&s, &id)?;
    Ok(Json(review_of(&s, &store, &id)?))
}

/// Rule 4: the hand-off carries the marks and open threads as text beside the pages.
pub(crate) fn with_notes(
    s: &AppState,
    store: &FsStore,
    id: &str,
    bundle: &mut spekin_core::Bundle,
) -> Result<(), ServerError> {
    let view = review_of(s, store, id)?;
    add_review_notes(bundle, &view.marks, &view.threads);
    Ok(())
}

#[derive(Debug, Deserialize)]
pub(crate) struct OfFrame {
    path: String,
    status: Option<String>,
}

fn checked_path(path: &str) -> Result<(), ServerError> {
    frame_key(path).map(|_| ()).map_err(|e| refused(e.into()))
}

// ---------- S75 · threads ----------

pub(crate) async fn threads(
    State(s): State<AppState>,
    Path(id): Path<String>,
    Query(q): Query<OfFrame>,
) -> Result<Json<Vec<Thread>>, ServerError> {
    let store = open(&s, &id)?;
    checked_path(&q.path)?;
    let want = match q.status.as_deref() {
        None | Some("") | Some("all") => None,
        Some("open") => Some(ThreadStatus::Open),
        Some("resolved") => Some(ThreadStatus::Resolved),
        Some(_) => {
            return Err(ServerError::unprocessable(
                "invalid_status",
                "status is open, resolved or all",
            ));
        }
    };
    let all: Vec<Thread> = store
        .review_list(&id, ReviewList::Threads)
        .map_err(map_store_error)?;
    Ok(Json(
        all.into_iter()
            .filter(|t| t.path == q.path && want.is_none_or(|w| t.status == w))
            .collect(),
    ))
}

pub(crate) async fn new_thread(
    State(s): State<AppState>,
    Path(id): Path<String>,
    headers: HeaderMap,
    Json(req): Json<NewThreadRequest>,
) -> Result<Json<Thread>, ServerError> {
    let store = open(&s, &id)?;
    let by = person(&headers);
    let f = facts(&s, &store, &id)?;
    let at = now(&s, &id);
    let made = change(&store, &id, ReviewList::Threads, |all: &mut Vec<Thread>| {
        let t = frames_review::new_thread(all, &f, &req, &by, at)?;
        all.push(t.clone());
        Ok(t)
    })?;
    let reason = format!(
        "started comment thread {} on {} r{}",
        made.id, made.path, made.revision
    );
    audit(&s, &store, &id, &by, &made.path, reason).await?;
    Ok(Json(made))
}

#[derive(Debug, Serialize)]
pub(crate) struct Asked {
    thread: Thread,
    /// The change request to send to the Design chat.
    request: String,
}

async fn thread_step(
    s: &AppState,
    id: &str,
    by: &str,
    verb: &str,
    rule: impl FnOnce(&mut Vec<Thread>, i64) -> Result<Thread, ReviewError>,
) -> Result<Thread, ServerError> {
    let store = open(s, id)?;
    let at = now(s, id);
    let done = change(&store, id, ReviewList::Threads, |all: &mut Vec<Thread>| {
        rule(all, at)
    })?;
    let reason = format!("{verb} comment thread {} on {}", done.id, done.path);
    audit(s, &store, id, by, &done.path, reason).await?;
    Ok(done)
}

pub(crate) async fn reply(
    State(s): State<AppState>,
    Path((id, t)): Path<(String, String)>,
    headers: HeaderMap,
    Json(req): Json<ReplyRequest>,
) -> Result<Json<Thread>, ServerError> {
    let by = person(&headers);
    let step = |all: &mut Vec<Thread>, at| frames_review::reply(all, &t, &req, &by, at);
    Ok(Json(thread_step(&s, &id, &by, "replied on", step).await?))
}

pub(crate) async fn resolve(
    State(s): State<AppState>,
    Path((id, t)): Path<(String, String)>,
    headers: HeaderMap,
) -> Result<Json<Thread>, ServerError> {
    let by = person(&headers);
    let step = |all: &mut Vec<Thread>, at| frames_review::resolve(all, &t, &by, at);
    Ok(Json(thread_step(&s, &id, &by, "resolved", step).await?))
}

pub(crate) async fn reopen(
    State(s): State<AppState>,
    Path((id, t)): Path<(String, String)>,
    headers: HeaderMap,
) -> Result<Json<Thread>, ServerError> {
    let by = person(&headers);
    let step = |all: &mut Vec<Thread>, _| frames_review::reopen(all, &t);
    Ok(Json(thread_step(&s, &id, &by, "reopened", step).await?))
}

/// "Place again": the pin's element is gone; a person puts it on the current revision.
pub(crate) async fn place(
    State(s): State<AppState>,
    Path((id, t)): Path<(String, String)>,
    headers: HeaderMap,
    Json(req): Json<PlaceRequest>,
) -> Result<Json<Thread>, ServerError> {
    let by = person(&headers);
    let store = open(&s, &id)?;
    let f = facts(&s, &store, &id)?;
    let step = |all: &mut Vec<Thread>, _| frames_review::place_thread(all, &f, &t, &req);
    Ok(Json(thread_step(&s, &id, &by, "placed again", step).await?))
}

/// F712: a person sends the thread to the Design chat; the answer tells the app what to send.
pub(crate) async fn ask(
    State(s): State<AppState>,
    Path((id, t)): Path<(String, String)>,
    headers: HeaderMap,
) -> Result<Json<Asked>, ServerError> {
    let by = person(&headers);
    let mut request = String::new();
    let step = |all: &mut Vec<Thread>, at| {
        let (thread, text) = frames_review::ask(all, &t, &by, at)?;
        request = text;
        Ok(thread)
    };
    let thread = thread_step(&s, &id, &by, "sent to the agent", step).await?;
    Ok(Json(Asked { thread, request }))
}

/// The agent's answer to an ask, linked back to the thread. It never resolves (rule 6).
pub(crate) async fn answer(
    State(s): State<AppState>,
    Path((id, t)): Path<(String, String)>,
    Json(req): Json<ReplyRequest>,
) -> Result<Json<Thread>, ServerError> {
    let step = |all: &mut Vec<Thread>, at| frames_review::answer(all, &t, &req, at);
    Ok(Json(
        thread_step(&s, &id, AGENT, "the agent answered", step).await?,
    ))
}

// ---------- S74 · marks ----------

pub(crate) async fn marks(
    State(s): State<AppState>,
    Path(id): Path<String>,
    Query(q): Query<OfFrame>,
) -> Result<Json<Vec<Mark>>, ServerError> {
    let store = open(&s, &id)?;
    checked_path(&q.path)?;
    let all: Vec<Mark> = store
        .review_list(&id, ReviewList::Marks)
        .map_err(map_store_error)?;
    Ok(Json(all.into_iter().filter(|m| m.path == q.path).collect()))
}

pub(crate) async fn new_mark(
    State(s): State<AppState>,
    Path(id): Path<String>,
    headers: HeaderMap,
    Json(req): Json<NewMarkRequest>,
) -> Result<Json<Mark>, ServerError> {
    let store = open(&s, &id)?;
    let by = person(&headers);
    let f = facts(&s, &store, &id)?;
    let at = now(&s, &id);
    let made = change(&store, &id, ReviewList::Marks, |all: &mut Vec<Mark>| {
        let m = frames_review::new_mark(all, &f, &req, &by, at)?;
        all.push(m.clone());
        Ok(m)
    })?;
    let reason = format!("added mark {} on {} r{}", made.id, made.path, made.revision);
    audit(&s, &store, &id, &by, &made.path, reason).await?;
    Ok(Json(made))
}

pub(crate) async fn patch_mark(
    State(s): State<AppState>,
    Path((id, m)): Path<(String, String)>,
    headers: HeaderMap,
    Json(patch): Json<MarkPatch>,
) -> Result<Json<Mark>, ServerError> {
    let store = open(&s, &id)?;
    let by = person(&headers);
    let f = facts(&s, &store, &id)?;
    let done = change(&store, &id, ReviewList::Marks, |all: &mut Vec<Mark>| {
        frames_review::patch_mark(all, &f, &m, &patch)
    })?;
    audit(
        &s,
        &store,
        &id,
        &by,
        &done.path,
        format!("changed mark {} on {}", done.id, done.path),
    )
    .await?;
    Ok(Json(done))
}

pub(crate) async fn delete_mark(
    State(s): State<AppState>,
    Path((id, m)): Path<(String, String)>,
    headers: HeaderMap,
) -> Result<Json<Mark>, ServerError> {
    let store = open(&s, &id)?;
    let by = person(&headers);
    let gone = change(&store, &id, ReviewList::Marks, |all: &mut Vec<Mark>| {
        let at = all
            .iter()
            .position(|x| x.id == m)
            .ok_or_else(|| ReviewError::Unknown {
                what: "mark",
                id: m.clone(),
            })?;
        Ok(all.remove(at))
    })?;
    audit(
        &s,
        &store,
        &id,
        &by,
        &gone.path,
        format!("deleted mark {} on {}", gone.id, gone.path),
    )
    .await?;
    Ok(Json(gone))
}

#[derive(Debug, Serialize)]
pub(crate) struct Carried {
    found: usize,
    lost: usize,
    marks: Vec<Mark>,
}

/// F707: after a new revision, which marks found their element. None is dropped.
pub(crate) async fn carry(
    State(s): State<AppState>,
    Path(id): Path<String>,
    headers: HeaderMap,
    Json(req): Json<CarryMarksRequest>,
) -> Result<Json<Carried>, ServerError> {
    let store = open(&s, &id)?;
    let by = person(&headers);
    let f = facts(&s, &store, &id)?;
    let (found, lost, marks) = change(&store, &id, ReviewList::Marks, |all: &mut Vec<Mark>| {
        let (found, lost) = frames_review::carry_marks(all, &f, &req)?;
        let marks = all
            .iter()
            .filter(|m| m.path == req.path)
            .cloned()
            .collect::<Vec<_>>();
        Ok((found, lost, marks))
    })?;
    let reason = format!(
        "carried marks of {} to r{}: {found} found, {lost} lost",
        req.path, req.revision
    );
    audit(&s, &store, &id, &by, &req.path, reason).await?;
    Ok(Json(Carried { found, lost, marks }))
}

// ---------- S73 · pairs ----------

pub(crate) async fn new_pair(
    State(s): State<AppState>,
    Path(id): Path<String>,
    headers: HeaderMap,
    Json(req): Json<NewPairRequest>,
) -> Result<Json<FramePair>, ServerError> {
    let store = open(&s, &id)?;
    let by = person(&headers);
    let f = facts(&s, &store, &id)?;
    let at = now(&s, &id);
    let made = change(
        &store,
        &id,
        ReviewList::Pairs,
        |all: &mut Vec<FramePair>| {
            let p = frames_review::new_pair(all, &f, &req, &by, at)?;
            all.push(p.clone());
            Ok(p)
        },
    )?;
    let reason = format!(
        "paired {} with {} as its Before",
        made.after, made.before.path
    );
    audit(&s, &store, &id, &by, &made.after, reason).await?;
    Ok(Json(made))
}

pub(crate) async fn delete_pair(
    State(s): State<AppState>,
    Path((id, p)): Path<(String, String)>,
    headers: HeaderMap,
) -> Result<Json<FramePair>, ServerError> {
    let store = open(&s, &id)?;
    let by = person(&headers);
    let gone = change(
        &store,
        &id,
        ReviewList::Pairs,
        |all: &mut Vec<FramePair>| {
            let at = all
                .iter()
                .position(|x| x.id == p)
                .ok_or_else(|| ReviewError::Unknown {
                    what: "pair",
                    id: p.clone(),
                })?;
            Ok(all.remove(at))
        },
    )?;
    audit(
        &s,
        &store,
        &id,
        &by,
        &gone.after,
        format!("unpaired {} from {}", gone.after, gone.before.path),
    )
    .await?;
    Ok(Json(gone))
}
