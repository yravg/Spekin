//! Link an existing folder or repo on this Mac, in place: Spekin points at the folder's own
//! files and never copies, clones or moves them. Everything below is pure: shapes, the rules the
//! linker applies to a folder's paths, and the hosting and task facts a repository confirms for
//! itself. The walk, the reads and the git commands are the server's (owner rule, 11 Dec 2026:
//! hosting and URL stay blank where the repo does not confirm them).

use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::audit::{AuditAction, AuditEvent, AuditLog};

/// The eight canonical stage ids, in header order (the same list [`crate::StageId`] carries). A
/// linked folder gets the same eight stages an imported project would; the detector only decides
/// which of the folder's files each stage shows.
pub const LINKED_STAGE_ORDER: [&str; 8] = [
    "planning",
    "spec",
    "design",
    "frontend",
    "backend",
    "integration",
    "testing",
    "deploy",
];

/// Keywords that place a path under a stage, per stage, in match order. Matching is on whole path
/// segments (case-insensitive), so `docs/planning/x.md` lands in planning while `my_spec_notes`
/// does not sneak into spec unless a segment says `spec`.
const STAGE_KEYWORDS: [(&str, &[&str]); 8] = [
    (
        "planning",
        &[
            "plan",
            "plans",
            "roadmap",
            "rfc",
            "rfcs",
            "proposal",
            "proposals",
        ],
    ),
    (
        "spec",
        &[
            "spec",
            "specs",
            "requirement",
            "requirements",
            "prd",
            "prds",
        ],
    ),
    (
        "design",
        &[
            "design",
            "mockup",
            "mockups",
            "wireframe",
            "wireframes",
            "brand",
        ],
    ),
    (
        "frontend",
        &[
            "frontend",
            "web",
            "ui",
            "client",
            "components",
            "pages",
            "screens",
            "styles",
        ],
    ),
    (
        "backend",
        &[
            "backend", "server", "api", "services", "service", "engine", "crates",
        ],
    ),
    (
        "integration",
        &["integration", "integrations", "workflows", "ci", "actions"],
    ),
    (
        "testing",
        &["test", "tests", "e2e", "fixtures", "harness", "proofs"],
    ),
    (
        "deploy",
        &[
            "deploy",
            "deployment",
            "deploys",
            "docker",
            "infra",
            "infrastructure",
            "k8s",
            "helm",
            "ops",
            "operations",
        ],
    ),
];

/// File names whose content confirms a hosting platform, and the provider name they confirm. A
/// platform file only ever names the provider; a URL comes from `package.json`'s `homepage` or a
/// `CNAME`, both of which the repository itself wrote down.
const HOSTING_FILES: [(&str, &str); 4] = [
    ("vercel.json", "Vercel"),
    ("netlify.toml", "Netlify"),
    ("fly.toml", "Fly"),
    ("railway.json", "Railway"),
];

/// File names treated as task lists when the structured view looks for them, matched on the lower
/// cased base name.
pub const TASK_FILE_NAMES: [&str; 4] = ["tasks.json", "todo.md", "tasks.md", "todo.yaml"];

/// One stage's view of a linked folder: the files that belong to it, and what a person made of
/// them. Paths are relative to the folder and point at its own files; nothing is copied.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LinkedStage {
    /// Stage id, one of [`LINKED_STAGE_ORDER`].
    pub stage: String,
    /// What the stage holds in this folder, in words. Blank until someone fills it in.
    pub summary: String,
    /// Relative paths inside the linked folder, deduplicated and sorted.
    pub files: Vec<String>,
}

/// Hosting facts confirmed by the repository itself, plus the one live site address and its last
/// check. Every detected field stays blank where the repo does not confirm it; the linker never
/// guesses a provider or invents a URL.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LinkedHosting {
    pub provider: String,
    /// The live site address: the owner's, or (only while the owner has set none) the one the
    /// repository wrote down (`package.json` `homepage`, `CNAME`).
    pub url: String,
    /// The last measured status: [`SITE_UP`], [`SITE_SLOW`], [`SITE_DOWN`] or
    /// [`SITE_NOT_SET`]; blank until the first check.
    pub status: String,
    /// When the last check ran, as an HTTP date (`Sat, 12 Dec 2026 05:00:00 GMT`); blank until then.
    pub last_checked: String,
    /// True when the owner set `url`; a detected address never replaces it.
    #[serde(default)]
    pub url_by_owner: bool,
    /// How long the last check took to answer, in milliseconds; 0 when it got no answer.
    #[serde(default)]
    pub response_ms: i64,
    /// The status the owner chose by hand ([`SITE_UP`], [`SITE_SLOW`] or [`SITE_DOWN`]); blank
    /// when there is none. While set it is what shows, marked as an override; checks never change
    /// it, and it stays until the owner clears it.
    #[serde(default)]
    pub override_status: String,
}

/// A check status: the site answered 2xx or 3xx within [`SLOW_AFTER_MS`].
pub const SITE_UP: &str = "up";
/// A check status: the site answered 2xx or 3xx, but after more than [`SLOW_AFTER_MS`].
pub const SITE_SLOW: &str = "slow";
/// A check status: an error, no answer in time, or a 4xx/5xx (or any other) answer.
pub const SITE_DOWN: &str = "down";
/// A check status: there is no site address, which is never read as down.
pub const SITE_NOT_SET: &str = "not_set";
/// Slower than this is slow (owner, 11 Dec 2026: "slow means over 3 seconds").
pub const SLOW_AFTER_MS: u64 = 3_000;

/// What one check means: `code` is the HTTP status the address answered with (no redirect is
/// followed), or `None` when it gave no answer; `elapsed_ms` is how long the answer took.
pub fn classify_site(code: Option<u16>, elapsed_ms: u64) -> &'static str {
    match code {
        Some(200..=399) if elapsed_ms <= SLOW_AFTER_MS => SITE_UP,
        Some(200..=399) => SITE_SLOW,
        _ => SITE_DOWN,
    }
}

/// The status a check gives without any request: `not_set` for a blank address, so an unset
/// address never reads as an outage. `None` means there is an address to check.
pub fn site_status_without_check(url: &str) -> Option<&'static str> {
    url.trim().is_empty().then_some(SITE_NOT_SET)
}

/// The site status as the summary and the Live tab show it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SiteStatusView {
    /// What shows: the owner's override when there is one, else the last measured status, else
    /// [`SITE_NOT_SET`] when there is no address; blank when there is an address not yet checked.
    pub status: String,
    /// True when `status` is the owner's override, not a measurement (the view shows a badge).
    pub overridden: bool,
    /// The last measured status, kept while an override shows; blank until the first check.
    pub measured: String,
}

/// Body of `PUT /api/links/{id}/live/override`: the status the owner chose.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SiteOverrideRequest {
    pub status: String,
}

/// Which status shows, and whether it is the owner's override.
pub fn effective_site_status(hosting: &LinkedHosting) -> SiteStatusView {
    let measured = hosting.status.clone();
    if !hosting.override_status.is_empty() {
        return SiteStatusView {
            status: hosting.override_status.clone(),
            overridden: true,
            measured,
        };
    }
    let status = site_status_without_check(&hosting.url)
        .map(str::to_string)
        .unwrap_or_else(|| measured.clone());
    SiteStatusView {
        status,
        overridden: false,
        measured,
    }
}

/// Set the owner's override. Only up, slow or down can be chosen; anything else is refused and
/// changes nothing.
pub fn set_site_override(hosting: &mut LinkedHosting, status: &str) -> Result<(), String> {
    if ![SITE_UP, SITE_SLOW, SITE_DOWN].contains(&status) {
        return Err(format!(
            "`{status}` is not a status the owner can choose: up, slow or down"
        ));
    }
    hosting.override_status = status.to_string();
    Ok(())
}

/// Clear the owner's override: the last measured status shows again.
pub fn clear_site_override(hosting: &mut LinkedHosting) {
    hosting.override_status.clear();
}

/// Body of `POST /api/links/{id}/git/push`: what the owner saw and confirmed in the push prompt,
/// taken from `GitStatus` (ADR 0011). If either no longer matches, the push asks again.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct GitPushRequest {
    /// The current branch the prompt named.
    pub branch: String,
    /// How many commits the prompt said would go (`GitStatus.ahead`).
    pub ahead: i64,
}

/// A refused push: why, and what the folder shows now, so the prompt can ask again with the
/// current branch and count.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PushRefusal {
    /// `not_a_repository`, `detached_head`, `no_upstream`, `unsafe_upstream`,
    /// `push_confirm_stale` or `nothing_to_push`.
    pub code: String,
    pub reason: String,
    /// The current branch, now.
    pub branch: String,
    /// The current number of commits ahead of the upstream, now.
    pub ahead: i64,
}

/// The current branch's configured upstream, as git's own config names it:
/// `branch.<name>.remote` and `branch.<name>.merge`. Blank when there is none.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct PushUpstream {
    pub remote: String,
    pub merge: String,
}

/// The push guard (owner, 11 Dec 2026; ADR 0011): the git arguments that push the current branch
/// to its own configured upstream and nothing else, never forced, never with tags or submodules,
/// and only when the branch and count the owner confirmed still match. Anything else is refused
/// with a reason and the current branch and count.
pub fn plan_push(
    status: &GitStatus,
    upstream: &PushUpstream,
    confirmed: &GitPushRequest,
) -> Result<Vec<String>, PushRefusal> {
    let refuse = |code: &str, reason: String| PushRefusal {
        code: code.to_string(),
        reason,
        branch: status.branch.clone(),
        ahead: status.ahead,
    };
    if !status.is_repo {
        return Err(refuse(
            "not_a_repository",
            "this folder is not a git repository".into(),
        ));
    }
    if status.branch.is_empty() {
        return Err(refuse(
            "detached_head",
            "HEAD is not on a branch, so there is no current branch to push".into(),
        ));
    }
    if status.upstream.is_empty()
        || upstream.remote.is_empty()
        || upstream.remote == "."
        || upstream.merge.is_empty()
    {
        return Err(refuse(
            "no_upstream",
            format!(
                "`{}` has no upstream branch on a remote; Spekin never creates one",
                status.branch
            ),
        ));
    }
    if upstream.remote.starts_with('-')
        || upstream.remote.contains(char::is_whitespace)
        || !upstream.merge.starts_with("refs/heads/")
        || status.branch.starts_with('-')
    {
        return Err(refuse(
            "unsafe_upstream",
            format!(
                "the upstream `{}` `{}` is not a plain remote branch",
                upstream.remote, upstream.merge
            ),
        ));
    }
    if confirmed.branch != status.branch || confirmed.ahead != status.ahead {
        return Err(refuse(
            "push_confirm_stale",
            format!(
                "the prompt said {} commit(s) on `{}`; the folder now has {} on `{}`: confirm again",
                confirmed.ahead, confirmed.branch, status.ahead, status.branch
            ),
        ));
    }
    if status.ahead <= 0 {
        return Err(refuse(
            "nothing_to_push",
            format!("`{}` has no commits that its upstream lacks", status.branch),
        ));
    }
    Ok(vec![
        "-c".into(),
        "push.followTags=false".into(),
        "push".into(),
        "--recurse-submodules=no".into(),
        upstream.remote.clone(),
        format!("refs/heads/{}:{}", status.branch, upstream.merge),
    ])
}

/// Body of `POST /api/links/{id}/relink`: the folder's new location, chosen by the owner. Spekin
/// never searches the disk for a missing folder (D-3).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RelinkRequest {
    pub path: String,
}

/// Whether a link may move to a folder whose repository has the root commits `found`, given the
/// repository the link recorded (`stored`). The only refusal is two known repositories with no
/// root commit in common: a moved folder or a fresh clone shares one and is accepted. Owner,
/// 12 Dec 2026: a plain folder (not a git repository, `found` empty) may be relinked, and an old
/// link that never recorded its repository (`stored` empty) accepts the new folder.
pub fn same_repository(stored: &[String], found: &[String]) -> Result<(), (&'static str, String)> {
    if stored.is_empty() || found.is_empty() || stored.iter().any(|root| found.contains(root)) {
        Ok(())
    } else {
        Err((
            "not_same_repo",
            "the new folder holds a different repository (no root commit in common)".into(),
        ))
    }
}

/// The repository a link records after a Relink: the new folder's, when it is a repository;
/// otherwise the one already known, so relinking to a plain folder never forgets it.
pub fn roots_after_relink(stored: &[String], found: &[String]) -> Vec<String> {
    if found.is_empty() {
        stored.to_vec()
    } else {
        found.to_vec()
    }
}

/// Body of `GET /api/links/{id}/summary`: the status summary on top of the Deployed view. Every
/// field is always sent; one that is not known is `null` (or blank), never left out.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LinkSummary {
    /// False when the linked folder is gone; the git fields are then `null`.
    pub present: bool,
    /// The project's stage, one of [`LINKED_STAGE_ORDER`].
    pub current_stage: String,
    /// The site status that shows, with the override flag and the last measurement.
    pub site: SiteStatusView,
    /// The live site address; blank when none is set.
    pub site_url: String,
    /// The newest release; `null` when the folder has none (or is gone).
    pub latest_release: Option<LinkedRelease>,
    /// UTC Unix seconds of the newest commit on the upstream (remote-tracking) branch (owner,
    /// 12 Dec 2026); `null` when there is no upstream, no repository or no folder.
    pub last_push: Option<i64>,
    /// How many files `git status` reports changed or new; `null` when there is no repository
    /// or no folder.
    pub uncommitted: Option<i64>,
}

/// Put the summary together from the record and what the folder's git reported.
pub fn link_summary(
    link: &LinkedProject,
    present: bool,
    latest_release: Option<LinkedRelease>,
    last_push: Option<i64>,
    uncommitted: Option<i64>,
) -> LinkSummary {
    LinkSummary {
        present,
        current_stage: link.current_stage.clone(),
        site: effective_site_status(&link.hosting),
        site_url: link.hosting.url.clone(),
        latest_release,
        last_push,
        uncommitted,
    }
}

/// Hosting after a refresh (linking the same folder again): the repository's facts are read
/// fresh, but the owner's address always wins over a detected one (owner, 12 Dec 2026), and the
/// last check (and anything else Spekin measured or the owner chose) is kept.
pub fn refresh_hosting(detected: LinkedHosting, existing: &LinkedHosting) -> LinkedHosting {
    let mut next = existing.clone();
    next.provider = detected.provider;
    if !existing.url_by_owner {
        if next.url != detected.url {
            // A different detected address: the old measurement was of another site.
            next.status.clear();
            next.last_checked.clear();
            next.response_ms = 0;
        }
        next.url = detected.url;
    }
    next
}

/// Hosting after the owner sends it through `PATCH /api/links/{id}`: the provider and the address
/// are the owner's; a non-blank address is marked as the owner's, a blank one hands the field back
/// to detection. Measured facts are never taken from a request: they are kept when the address
/// is unchanged and cleared when it changed.
pub fn owner_sets_hosting(current: &LinkedHosting, incoming: LinkedHosting) -> LinkedHosting {
    let url = incoming.url.trim().to_string();
    let mut next = current.clone();
    next.provider = incoming.provider.trim().to_string();
    if url != current.url {
        next.status.clear();
        next.last_checked.clear();
        next.response_ms = 0;
    }
    next.url_by_owner = !url.is_empty();
    next.url = url;
    next
}

/// One linked folder: the path plus the small metadata recorded beside it. The record is the only
/// thing Spekin writes; the folder's own files are only ever read in place.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LinkedProject {
    /// Stable id, derived from the folder name by [`link_id`] and kept stable across relinks.
    pub id: String,
    /// Display name; defaults to the folder's own name.
    pub name: String,
    /// One line about the project. Blank unless someone fills it in.
    pub description: String,
    /// Absolute path to the folder on this computer.
    pub path: String,
    /// The stage the project as a whole is in, one of [`LINKED_STAGE_ORDER`]. Records written
    /// before this field existed load in `planning`. Only a release moves it, into `deploy`, and
    /// never back ([`move_to_deploy_on_release`]).
    #[serde(default = "default_current_stage")]
    pub current_stage: String,
    /// The eight stages in canonical order, each with its detected files.
    pub stages: Vec<LinkedStage>,
    /// Facts the repository confirms for itself; blank where it confirms none.
    pub hosting: LinkedHosting,
    /// Task lists detected in the folder, with their items parsed out.
    pub tasks: Vec<LinkedTaskFile>,
    /// What happened to the link by itself, append-only (for now: the move into `deploy`).
    #[serde(default)]
    pub audit: AuditLog,
    /// Which git repository this is: the ids of its root commits, learned when it is linked,
    /// refreshed or opened. Relink accepts only a folder that shares one ([`same_repository`]).
    /// Empty for a folder that is not a repository, or a record not opened since this existed.
    #[serde(default)]
    pub repo_roots: Vec<String>,
    /// Per-app local autodeploy state persisted by `tools/app/deploy-app.mjs` (ports 5300..5999).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub autodeploy: Option<LinkedAutodeploy>,
    /// UTC Unix seconds, stamped by the writer on create and on every change.
    pub created_at: i64,
    pub updated_at: i64,
}

/// Stored per-app autodeploy metadata inside `$SPEKIN_DATA/links/<id>.json`.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct LinkedAutodeploy {
    pub port: u16,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub build_cmd: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub start_cmd: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub health_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub last_commit: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub pin_mode: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub updated_at: Option<String>,
}

/// Loopback health probe status reported by `deploy-app.mjs`.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AutodeployHealth {
    pub up: bool,
    pub status: u16,
    pub url: String,
}

/// Detected or configured build and start commands for a linked app.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct AutodeployCommands {
    pub kind: String,
    pub has_lockfile: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub build_cmd: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub start_cmd: Option<String>,
    pub health_path: String,
}

/// Read-only git pin inspection reported by `deploy-app.mjs`.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct AutodeployGitInfo {
    pub is_repo: bool,
    pub has_origin: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub remote_branch: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub head: Option<String>,
    pub dirty: bool,
    pub pin_mode: String,
}

/// Response for `GET /api/links/{id}/autodeploy` (Stage 08 Deployment S72 local runner card).
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct AutodeployStatusView {
    pub id: String,
    pub name: String,
    pub present: bool,
    pub port: u16,
    pub port_source: String,
    pub url: String,
    pub label: String,
    /// `"loaded"`, `"stopped"`, or `"unsupported-os"`.
    pub service: String,
    pub health: AutodeployHealth,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub git: Option<AutodeployGitInfo>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub commands: Option<AutodeployCommands>,
    #[serde(default)]
    pub recent_logs: Vec<String>,
}

/// Response for `GET /api/links/{id}/autodeploy/logs`.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AutodeployLogsView {
    pub id: String,
    pub lines: Vec<String>,
    pub text: String,
}

/// Request body for `POST /api/links/{id}/autodeploy/deploy`.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct AutodeployRunRequest {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub port: Option<u16>,
    #[serde(default)]
    pub watch: bool,
    #[serde(default)]
    pub allow_dirty: bool,
}

/// Response for `POST /api/links/{id}/autodeploy/deploy` and `POST .../stop`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AutodeployActionResult {
    pub ok: bool,
    pub summary: String,
    pub status: AutodeployStatusView,
}

/// Replace any occurrence of a local home folder path with `~` in user-visible deploy logs/messages.
pub fn scrub_home_paths(text: &str, home: Option<&str>) -> String {
    let mut out = text.to_string();
    if let Some(h) = home.map(str::trim).filter(|h| !h.is_empty() && *h != "/") {
        let trimmed = h.trim_end_matches('/');
        out = out.replace(trimmed, "~");
    }
    out
}

/// A task-shaped file found in the folder, with its items parsed out where the format allows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LinkedTaskFile {
    /// Relative path inside the linked folder.
    pub path: String,
    /// The items, in file order. Empty when the format is recognised but holds none.
    pub items: Vec<LinkedTaskItem>,
}

/// One task item: its text and whether the folder marks it done.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LinkedTaskItem {
    pub text: String,
    pub done: bool,
}

/// One link record as the API serves it: the record plus whether the folder is still there.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LinkedEntry {
    pub link: LinkedProject,
    /// False when the path no longer names a directory: the view must say so, never degrade
    /// silently.
    pub present: bool,
}

/// The list endpoint's body.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LinksResponse {
    pub links: Vec<LinkedEntry>,
}

/// The detail endpoint's body: the entry plus what the folder's own git reports right now.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LinkDetail {
    pub entry: LinkedEntry,
    /// None when the folder is missing or is not a git repository.
    pub git: Option<GitStatus>,
}

/// What `git status` and friends report for one linked folder, read through the folder's own git.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct GitStatus {
    pub is_repo: bool,
    pub branch: String,
    /// Empty when HEAD is detached or there is no upstream to compare with.
    pub upstream: String,
    pub ahead: i64,
    pub behind: i64,
    /// Path and two-letter status of every changed file, as porcelain reports them.
    pub files: Vec<GitFile>,
    /// The push URL of the first remote, empty when the folder has no remote.
    pub remote: String,
    pub head: String,
    pub last_commit: String,
}

/// One changed file with its porcelain status letters.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct GitFile {
    pub path: String,
    /// The two porcelain status letters, for example `M.` or `??`.
    pub status: String,
}

/// Body of `POST /api/links`: link the folder that already exists at this path, in place.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LinkCreateRequest {
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

/// Body of `PATCH /api/links/{id}`: only the metadata a person may correct; the path and the id
/// are fixed once the link exists.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LinkUpdateRequest {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stages: Option<Vec<LinkedStage>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hosting: Option<LinkedHosting>,
}

/// Body of `POST /api/links/{id}/git/commit`: the message alone; the writer stages the folder's
/// own tracked and new files itself.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct GitCommitRequest {
    pub message: String,
}

/// Outcome of a git action, with what the command printed, so the view can show the truth.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct GitAction {
    pub ok: bool,
    pub code: i32,
    pub output: String,
}

/// One folder's file list, as the Files view shows it: relative paths, sorted, capped.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct FilesResponse {
    /// Relative paths inside the linked folder, sorted.
    pub files: Vec<String>,
    /// True when the folder holds more files than the cap shows.
    pub truncated: bool,
}

/// One file's text, as the viewer shows it. Binary files come back with empty content and the
/// flag set; oversized files are cut at the reader's cap and marked truncated.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct FileContentView {
    /// The relative path that was asked for.
    pub path: String,
    /// The text, empty for binary files.
    pub content: String,
    pub truncated: bool,
    pub binary: bool,
}

/// What an unlink did: the record goes away, the folder itself is never touched.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct UnlinkResponse {
    pub removed: bool,
    pub id: String,
}

/// Derive a stable link id from a folder name: lower case, everything that is not a letter or
/// digit becomes `-`, runs collapsed, ends trimmed. An unusable name falls back to `project`.
pub fn link_id(folder_name: &str) -> String {
    let mut id = String::new();
    let mut dash = false;
    for ch in folder_name.trim().chars() {
        if ch.is_ascii_alphanumeric() {
            if dash && !id.is_empty() {
                id.push('-');
            }
            dash = false;
            id.extend(ch.to_lowercase());
        } else {
            dash = true;
        }
    }
    if id.is_empty() {
        return "project".into();
    }
    id
}

/// The stage a relative path belongs to, by segment keywords, in canonical stage order: the first
/// stage whose keyword appears as a whole segment wins, so the mapping never depends on walk
/// order. `None` when no keyword matches; the file is then simply not claimed by any stage.
pub fn stage_of_path(path: &str) -> Option<&'static str> {
    let segments: Vec<String> = path
        .split('/')
        .map(|s| s.trim_matches('"').to_lowercase())
        .collect();
    for (stage, keywords) in STAGE_KEYWORDS {
        for segment in &segments {
            if segment == "." || segment == ".." {
                continue;
            }
            let bare = segment.rsplit('.').next().unwrap_or(segment);
            if keywords.contains(&bare) || keywords.iter().any(|k| segment.contains(k)) {
                return Some(stage);
            }
        }
    }
    None
}

/// Group a folder's relative paths into the eight stages, in canonical order, each with its files
/// deduplicated and sorted. Stages with no match still appear, with an empty file list, so the
/// view can show all eight.
pub fn assign_stages(paths: &[String]) -> Vec<LinkedStage> {
    let mut by_stage: Vec<(String, BTreeSet<String>)> = LINKED_STAGE_ORDER
        .iter()
        .map(|s| (s.to_string(), BTreeSet::new()))
        .collect();
    for path in paths {
        let clean = path.trim().trim_start_matches("./").to_string();
        if clean.is_empty() {
            continue;
        }
        if let Some(stage) = stage_of_path(&clean)
            && let Some(slot) = by_stage.iter_mut().find(|(s, _)| s == stage)
        {
            slot.1.insert(clean);
        }
    }
    by_stage
        .into_iter()
        .map(|(stage, files)| LinkedStage {
            stage,
            summary: String::new(),
            files: files.into_iter().collect(),
        })
        .collect()
}

/// Hosting facts a repository confirms for itself, read from the files it already carries: a
/// platform config names the provider, `package.json`'s `homepage` and a `CNAME` give the URL.
/// Anything absent stays blank; the linker never guesses.
pub fn detect_hosting(file_contents: &[(String, String)]) -> LinkedHosting {
    let mut hosting = LinkedHosting::default();
    let mut url = String::new();
    for (path, content) in file_contents {
        let name = path.rsplit('/').next().unwrap_or(path).to_lowercase();
        for (file, provider) in HOSTING_FILES {
            if name == file && hosting.provider.is_empty() {
                hosting.provider = provider.to_string();
            }
        }
        if name == "package.json"
            && let Some(home) = json_string_field(content, "homepage")
            && url.is_empty()
        {
            url = home;
        }
        if name == "cname" {
            let domain = content.trim().trim_end_matches('.').to_string();
            if !domain.is_empty() && url.is_empty() {
                url = format!("https://{domain}");
            }
        }
    }
    hosting.url = url;
    hosting
}

/// True when the file name is one the view treats as a task list.
pub fn is_task_file(path: &str) -> bool {
    let name = path.rsplit('/').next().unwrap_or(path).to_lowercase();
    TASK_FILE_NAMES.contains(&name.as_str())
}

/// Parse the items out of a task-shaped file. Markdown and YAML-ish checklists give `- [ ] text`
/// and `- [x] text`; JSON accepts the common shapes (`{"tasks": [...]}`, a bare array, or objects
/// with `title`/`name`/`text` plus `done`/`completed`/`status`). Lines or entries that match
/// nothing are skipped rather than guessed at.
pub fn parse_task_items(path: &str, content: &str) -> Vec<LinkedTaskItem> {
    let name = path.rsplit('/').next().unwrap_or(path).to_lowercase();
    if name.ends_with(".json") {
        return parse_json_tasks(content);
    }
    let mut items = Vec::new();
    for line in content.lines() {
        let trimmed = line.trim_start();
        if let Some(rest) = trimmed.strip_prefix("- [ ] ") {
            items.push(LinkedTaskItem {
                text: rest.trim().into(),
                done: false,
            });
        } else if let Some(rest) = trimmed.strip_prefix("- [x] ") {
            items.push(LinkedTaskItem {
                text: rest.trim().into(),
                done: true,
            });
        } else if let Some(rest) = trimmed.strip_prefix("- [X] ") {
            items.push(LinkedTaskItem {
                text: rest.trim().into(),
                done: true,
            });
        }
    }
    items
}

/// Accept the shapes a task list actually ships in: a top-level array, or an object holding one
/// under `tasks`, `todos` or `items`. Each entry is either a string or an object with a title-ish
/// field and a done-ish flag.
fn parse_json_tasks(content: &str) -> Vec<LinkedTaskItem> {
    let value: Option<serde_json::Value> = serde_json::from_str(content).ok();
    let list = match value {
        Some(serde_json::Value::Array(list)) => list,
        Some(serde_json::Value::Object(map)) => {
            let picked = ["tasks", "todos", "items"]
                .iter()
                .find_map(|key| map.get(*key))
                .and_then(|v| v.as_array().cloned());
            match picked {
                Some(list) => list,
                None => return Vec::new(),
            }
        }
        _ => return Vec::new(),
    };
    let mut items = Vec::new();
    for entry in list {
        match entry {
            serde_json::Value::String(text) => items.push(LinkedTaskItem { text, done: false }),
            serde_json::Value::Object(map) => {
                let title = ["title", "name", "text", "summary"]
                    .iter()
                    .find_map(|key| map.get(*key))
                    .and_then(|v| v.as_str())
                    .unwrap_or_default();
                let done = ["done", "completed", "complete"]
                    .iter()
                    .filter_map(|key| map.get(*key))
                    .any(|v| v.as_bool() == Some(true))
                    || map
                        .get("status")
                        .and_then(|v| v.as_str())
                        .is_some_and(|s| s.eq_ignore_ascii_case("done"));
                if !title.is_empty() {
                    items.push(LinkedTaskItem {
                        text: title.to_string(),
                        done,
                    });
                }
            }
            _ => {}
        }
    }
    items
}

/// One release of a linked project: a git tag shaped `vX.Y` or `vX.Y.Z` (owner, 11 Dec 2026).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LinkedRelease {
    /// The tag name exactly as git has it, for example `v1.2.0`.
    pub tag: String,
    /// The full id of the commit the tag points at.
    pub commit: String,
    /// UTC Unix seconds: the tagger date of an annotated tag, the commit date of a lightweight one.
    pub date: i64,
    /// An annotated tag's message; empty for a lightweight tag.
    pub notes: String,
}

/// Body of `GET /api/links/{id}/releases`: every release, newest version first.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ReleasesResponse {
    pub releases: Vec<LinkedRelease>,
}

/// The version a tag names, when the whole name is `v<int>.<int>` or `v<int>.<int>.<int>`.
/// `vX.Y` reads as `vX.Y.0`. Anything else (`v1.2-beta`, `release-1`, `1.2.3`) is not a release.
pub fn release_version(tag: &str) -> Option<(u64, u64, u64)> {
    let rest = tag.strip_prefix('v')?;
    let parts: Vec<&str> = rest.split('.').collect();
    if !(2..=3).contains(&parts.len()) {
        return None;
    }
    let mut numbers = [0u64; 3];
    for (slot, part) in numbers.iter_mut().zip(&parts) {
        if part.is_empty() || !part.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        *slot = part.parse().ok()?;
    }
    Some((numbers[0], numbers[1], numbers[2]))
}

/// Keep only the tags that are releases, newest version first; equal versions (`v2.0` and
/// `v2.0.0`) are ordered by tag date, newest first, then by name so the order is stable.
pub fn releases_from_tags(tags: Vec<LinkedRelease>) -> Vec<LinkedRelease> {
    let mut releases: Vec<((u64, u64, u64), LinkedRelease)> = tags
        .into_iter()
        .filter_map(|t| release_version(&t.tag).map(|v| (v, t)))
        .collect();
    releases.sort_by(|(va, a), (vb, b)| {
        vb.cmp(va)
            .then_with(|| b.date.cmp(&a.date))
            .then_with(|| b.tag.cmp(&a.tag))
    });
    releases.into_iter().map(|(_, r)| r).collect()
}

/// The stage every link record starts in, and the one records written before `current_stage`
/// existed load in.
pub fn default_current_stage() -> String {
    LINKED_STAGE_ORDER[0].to_string()
}

/// The stage a linked project reaches when it is released: `deploy`, the last stage.
pub const DEPLOY_STAGE: &str = "deploy";

/// The automatic, forward-only move into `deploy` (owner, 11 Dec 2026). Run whenever a linked
/// project is opened or refreshed, with its newest release, if any. When there is a release and
/// the project is still before `deploy`, the stage becomes `deploy` and exactly one audit entry
/// is appended. Nothing else changes, and no call ever moves the stage back: a deleted tag
/// (`newest` is `None`) or a project already in `deploy` leaves the record as it is.
/// Returns whether the record changed (so the caller writes it). `now` is UTC Unix seconds.
pub fn move_to_deploy_on_release(
    link: &mut LinkedProject,
    newest: Option<&LinkedRelease>,
    now: u64,
) -> bool {
    let Some(release) = newest else {
        return false;
    };
    if link.current_stage == DEPLOY_STAGE {
        return false;
    }
    let from = std::mem::replace(&mut link.current_stage, DEPLOY_STAGE.to_string());
    link.audit.append(
        AuditEvent {
            actor: "spekin".into(),
            action: AuditAction::StageMove,
            target_id: link.id.clone(),
            revision: Some(release.tag.clone()),
            reason: format!(
                "release {} found: moved from {from} to {DEPLOY_STAGE}",
                release.tag
            ),
        },
        now,
    );
    true
}

/// Pull one top-level string field out of a JSON object, for the `homepage` read above. Tolerant
/// on purpose: a broken manifest simply confirms nothing.
fn json_string_field(content: &str, field: &str) -> Option<String> {
    let value: serde_json::Value = serde_json::from_str(content).ok()?;
    value
        .get(field)?
        .as_str()
        .map(str::to_string)
        .filter(|s| !s.is_empty())
}

/// One commit the push would send: on the current branch, not yet on its upstream.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OutgoingCommit {
    /// Short hash, as git abbreviates it.
    pub hash: String,
    /// The commit's first line.
    pub subject: String,
}

/// Body of `GET /api/links/{id}/git/outgoing`: the commits Push would send, newest first. Empty
/// when the branch has no upstream, is level with it, or the folder is not a repository.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OutgoingResponse {
    pub commits: Vec<OutgoingCommit>,
}

/// Read `git log --format=%h%x09%s` output into commits; lines without a tab are skipped.
pub fn parse_outgoing(text: &str) -> Vec<OutgoingCommit> {
    text.lines()
        .filter_map(|line| {
            let (hash, subject) = line.split_once('\t')?;
            let hash = hash.trim();
            (!hash.is_empty()).then(|| OutgoingCommit {
                hash: hash.to_string(),
                subject: subject.trim().to_string(),
            })
        })
        .collect()
}

/// One name a folder could be linked under, and where it was read (`GET /api/links/suggest`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NameCandidate {
    /// The name as the source spells it.
    pub name: String,
    /// Where it came from: `package.json`, `Cargo.toml`, `git remote` or `folder`.
    pub source: String,
}

/// Body of `GET /api/links/suggest?path=`: the names the Link a folder dialog offers, best first.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NameSuggestion {
    /// The folder's absolute path, as read.
    pub path: String,
    /// Distinct names, best first: `package.json` name, `Cargo.toml` package name, the git
    /// remote's repository name, then the folder's own name. Never empty for a real folder.
    pub candidates: Vec<NameCandidate>,
}

/// Body of `POST /api/links/pick`: the folder chosen in the computer's own folder dialog.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct FolderPick {
    /// The chosen folder's absolute path; blank when nothing was chosen.
    pub path: String,
    /// True when the person closed the dialog without choosing.
    pub cancelled: bool,
}

/// Body of `GET /api/links/pick`: whether this server can open a folder dialog at all.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct FolderPicker {
    /// True on a Mac with `osascript`; the dialog opens on the computer that runs Spekin.
    pub available: bool,
    /// Why not, in words, when it is not available; blank otherwise.
    pub reason: String,
}

/// The names a folder could be linked under, best first and without repeats (case-insensitive):
/// the `package.json` name (an npm scope dropped), the `[package]` name in `Cargo.toml`, the
/// repository name in the git remote's URL, then the folder's own name.
pub fn name_candidates(
    folder: &str,
    package_json: Option<&str>,
    cargo_toml: Option<&str>,
    remote_url: Option<&str>,
) -> Vec<NameCandidate> {
    let found = [
        (
            package_json
                .and_then(|c| json_string_field(c, "name"))
                .map(|n| {
                    n.rsplit_once('/')
                        .map_or(n.clone(), |(_, tail)| tail.to_string())
                }),
            "package.json",
        ),
        (cargo_toml.and_then(cargo_package_name), "Cargo.toml"),
        (remote_url.and_then(remote_repo_name), "git remote"),
        (Some(folder.trim().to_string()), "folder"),
    ];
    let mut out: Vec<NameCandidate> = Vec::new();
    for (name, source) in found {
        let Some(name) = name.map(|n| n.trim().to_string()).filter(|n| !n.is_empty()) else {
            continue;
        };
        if out.iter().any(|c| c.name.eq_ignore_ascii_case(&name)) {
            continue;
        }
        out.push(NameCandidate {
            name,
            source: source.to_string(),
        });
    }
    out
}

/// `name = "…"` inside the `[package]` table of a `Cargo.toml`; a workspace root has none.
fn cargo_package_name(content: &str) -> Option<String> {
    let mut in_package = false;
    for line in content.lines() {
        let line = line.trim();
        if line.starts_with('[') {
            in_package = line == "[package]";
            continue;
        }
        if !in_package {
            continue;
        }
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        if key.trim() == "name" {
            let value = value.trim().trim_matches(|c| c == '"' || c == '\'');
            return (!value.is_empty()).then(|| value.to_string());
        }
    }
    None
}

/// The repository name at the end of a git remote URL (`https://host/owner/name.git`,
/// `git@host:owner/name.git`, or a plain path).
fn remote_repo_name(url: &str) -> Option<String> {
    let url = url.trim().trim_end_matches('/');
    let tail = url.rsplit(['/', ':', '\\']).next()?;
    let name = tail.strip_suffix(".git").unwrap_or(tail);
    (!name.is_empty()).then(|| name.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn link_id_is_a_stable_slug() {
        assert_eq!(link_id("Milestonium"), "milestonium");
        assert_eq!(link_id("yravg Solvarium"), "yravg-solvarium");
        assert_eq!(link_id("  Hatch_POS "), "hatch-pos");
        assert_eq!(link_id("///"), "project");
        assert_eq!(link_id(""), "project");
    }

    #[test]
    fn stage_keywords_place_paths_by_segment() {
        assert_eq!(stage_of_path("docs/planning/plan.md"), Some("planning"));
        assert_eq!(stage_of_path("SPEC.md"), Some("spec"));
        assert_eq!(stage_of_path("docs/spec/v1.md"), Some("spec"));
        assert_eq!(stage_of_path("src/components/Button.tsx"), Some("frontend"));
        assert_eq!(
            stage_of_path("crates/spekin-server/src/lib.rs"),
            Some("backend")
        );
        assert_eq!(stage_of_path("tests/live_projects.rs"), Some("testing"));
        assert_eq!(stage_of_path("tools/deploy.sh"), Some("deploy"));
        assert_eq!(stage_of_path("Dockerfile"), Some("deploy"));
        assert_eq!(
            stage_of_path(".github/workflows/ci.yml"),
            Some("integration")
        );
        assert_eq!(stage_of_path("README.md"), None);
    }

    #[test]
    fn assign_stages_keeps_the_canonical_order_and_dedupes() {
        let paths = vec![
            "docs/planning/a.md".to_string(),
            "docs/planning/a.md".to_string(),
            "README.md".to_string(),
            "deploy/run.sh".to_string(),
        ];
        let stages = assign_stages(&paths);
        let ids: Vec<&str> = stages.iter().map(|s| s.stage.as_str()).collect();
        assert_eq!(ids, LINKED_STAGE_ORDER);
        let planning = stages.iter().find(|s| s.stage == "planning").unwrap();
        assert_eq!(planning.files, vec!["docs/planning/a.md".to_string()]);
        let spec = stages.iter().find(|s| s.stage == "spec").unwrap();
        assert!(spec.files.is_empty());
    }

    #[test]
    fn hosting_comes_only_from_what_the_repository_wrote_down() {
        let files = vec![
            (
                "package.json".to_string(),
                r#"{"name":"x","homepage":"https://example.test/site"}"#.to_string(),
            ),
            ("vercel.json".to_string(), "{}".to_string()),
            ("CNAME".to_string(), "site.example.test.\n".to_string()),
        ];
        let hosting = detect_hosting(&files);
        assert_eq!(hosting.provider, "Vercel");
        assert_eq!(hosting.url, "https://example.test/site");
        assert_eq!(hosting.status, "");
        assert_eq!(hosting.last_checked, "");

        let blank = detect_hosting(&[("README.md".to_string(), "# hi".to_string())]);
        assert_eq!(blank, LinkedHosting::default());
    }

    #[test]
    fn task_parsing_reads_checklists_and_known_json_shapes() {
        let md = "- [ ] one\n- [x] Two\nnot a task\n";
        assert_eq!(parse_task_items("TODO.md", md).len(), 2);
        assert!(parse_task_items("TODO.md", md)[1].done);

        let json = r#"{"tasks":[{"title":"ship","done":true},{"text":"ask"}]}"#;
        let items = parse_task_items("tasks.json", json);
        assert_eq!(items.len(), 2);
        assert!(items[0].done);
        assert!(!items[1].done);

        let arr = r#"[{"name":"look","status":"done"},"plain"]"#;
        assert_eq!(parse_task_items("tasks.json", arr).len(), 2);
        assert!(parse_task_items("tasks.json", "{\"other\":[]}").is_empty());
        assert!(parse_task_items("tasks.json", "not json").is_empty());
        assert!(is_task_file("TODO.MD"));
        assert!(!is_task_file("README.md"));
        assert!(is_task_file("docs/tasks.md"));
    }

    fn tag(name: &str, commit: &str, date: i64, notes: &str) -> LinkedRelease {
        LinkedRelease {
            tag: name.to_string(),
            commit: commit.to_string(),
            date,
            notes: notes.to_string(),
        }
    }

    #[test]
    fn only_vx_y_and_vx_y_z_tags_are_releases() {
        assert_eq!(release_version("v1.2"), Some((1, 2, 0)));
        assert_eq!(release_version("v1.2.3"), Some((1, 2, 3)));
        assert_eq!(release_version("v10.0.12"), Some((10, 0, 12)));
        for not_a_release in [
            "v1.2-beta",
            "release-1",
            "1.2.3",
            "v1",
            "v1.2.3.4",
            "V1.2",
            "v1..2",
            "v1.2.",
            "v.1.2",
            "v1.+2",
            "v1.2 ",
            "",
        ] {
            assert_eq!(release_version(not_a_release), None, "{not_a_release}");
        }
    }

    #[test]
    fn releases_are_filtered_and_ordered_newest_version_first() {
        let tags = vec![
            tag("v1.2", "aaa", 100, ""),
            tag("v1.10.0", "bbb", 50, "big one"),
            tag("v1.2-beta", "ccc", 300, ""),
            tag("release-1", "ddd", 400, ""),
            tag("1.2.3", "eee", 500, ""),
            tag("v1.9.9", "fff", 200, ""),
            tag("v0.1", "ggg", 10, ""),
        ];
        let releases = releases_from_tags(tags);
        let names: Vec<&str> = releases.iter().map(|r| r.tag.as_str()).collect();
        // Semantic order, not string order: 1.10.0 is newer than 1.9.9.
        assert_eq!(names, ["v1.10.0", "v1.9.9", "v1.2", "v0.1"]);
        assert_eq!(releases[0].notes, "big one");
        assert_eq!(releases[0].commit, "bbb");
    }

    #[test]
    fn equal_versions_are_ordered_by_tag_date_newest_first() {
        let releases = releases_from_tags(vec![
            tag("v2.0", "old", 100, ""),
            tag("v2.0.0", "new", 200, ""),
        ]);
        let names: Vec<&str> = releases.iter().map(|r| r.tag.as_str()).collect();
        assert_eq!(names, ["v2.0.0", "v2.0"]);
    }

    fn project(stage: &str) -> LinkedProject {
        LinkedProject {
            id: "demo".into(),
            name: "Demo".into(),
            description: String::new(),
            path: "/tmp/demo".into(),
            current_stage: stage.into(),
            stages: Vec::new(),
            hosting: LinkedHosting::default(),
            tasks: Vec::new(),
            audit: AuditLog::new(),
            repo_roots: Vec::new(),
            autodeploy: None,
            created_at: 0,
            updated_at: 0,
        }
    }

    #[test]
    fn a_record_written_before_current_stage_existed_loads_in_planning() {
        let old = r#"{"id":"demo","name":"Demo","description":"","path":"/tmp/demo",
            "stages":[],"hosting":{"provider":"","url":"","status":"","last_checked":""},
            "tasks":[],"created_at":1,"updated_at":1}"#;
        let link: LinkedProject = serde_json::from_str(old).expect("old record loads");
        assert_eq!(link.current_stage, "planning");
        assert!(link.audit.is_empty());
    }

    #[test]
    fn no_release_leaves_the_stage_where_it_is() {
        let mut link = project("design");
        assert!(!move_to_deploy_on_release(&mut link, None, 10));
        assert_eq!(link.current_stage, "design");
        assert!(link.audit.is_empty());
    }

    #[test]
    fn the_first_release_moves_the_project_into_deploy_once_with_one_audit_entry() {
        let mut link = project("planning");
        let release = tag("v1.0.0", "abc", 5, "");
        assert!(move_to_deploy_on_release(&mut link, Some(&release), 10));
        assert_eq!(link.current_stage, "deploy");
        assert_eq!(link.audit.len(), 1);
        let entry = &link.audit.entries()[0];
        assert_eq!(entry.action, AuditAction::StageMove);
        assert_eq!(entry.target_id, "demo");
        assert_eq!(entry.revision.as_deref(), Some("v1.0.0"));
        assert_eq!(entry.at, 10);
        assert!(entry.reason.contains("planning"), "{}", entry.reason);
        assert!(link.audit.verify().is_ok());

        // A second refresh with the same (or a newer) release writes nothing more.
        let newer = tag("v1.1.0", "def", 6, "");
        assert!(!move_to_deploy_on_release(&mut link, Some(&newer), 11));
        assert_eq!(link.audit.len(), 1);
    }

    #[test]
    fn the_move_is_forward_only() {
        // Deleting the tag afterwards (no release any more) never moves the project back.
        let mut link = project("deploy");
        assert!(!move_to_deploy_on_release(&mut link, None, 10));
        assert_eq!(link.current_stage, "deploy");
        assert!(link.audit.is_empty());
        // Every stage before deploy moves forward on a release; none moves back.
        for stage in LINKED_STAGE_ORDER {
            let mut link = project(stage);
            let moved = move_to_deploy_on_release(&mut link, Some(&tag("v0.1", "a", 1, "")), 2);
            assert_eq!(moved, stage != "deploy", "{stage}");
            assert_eq!(link.current_stage, "deploy", "{stage}");
        }
    }

    fn hosting(url: &str, by_owner: bool) -> LinkedHosting {
        LinkedHosting {
            url: url.into(),
            url_by_owner: by_owner,
            ..LinkedHosting::default()
        }
    }

    #[test]
    fn a_detected_address_fills_the_url_only_while_the_owner_has_set_none() {
        let detected = LinkedHosting {
            provider: "Vercel".into(),
            url: "https://detected.example".into(),
            ..LinkedHosting::default()
        };
        // Nothing set yet: the detected address fills it.
        let merged = refresh_hosting(detected.clone(), &LinkedHosting::default());
        assert_eq!(merged.url, "https://detected.example");
        assert!(!merged.url_by_owner);
        assert_eq!(merged.provider, "Vercel");

        // The owner's address always wins, and measured facts survive a refresh.
        let mut owner = hosting("https://mine.example", true);
        owner.status = "up".into();
        owner.response_ms = 120;
        owner.last_checked = "Sat, 12 Dec 2026 05:00:00 GMT".into();
        let merged = refresh_hosting(detected.clone(), &owner);
        assert_eq!(merged.url, "https://mine.example");
        assert!(merged.url_by_owner);
        assert_eq!(merged.status, "up");
        assert_eq!(merged.response_ms, 120);
        assert_eq!(merged.last_checked, "Sat, 12 Dec 2026 05:00:00 GMT");

        // A detected address that changed replaces an older detected one.
        let merged = refresh_hosting(detected, &hosting("https://old.example", false));
        assert_eq!(merged.url, "https://detected.example");
    }

    #[test]
    fn the_owner_sets_the_address_and_clearing_it_lets_detection_fill_it_again() {
        let mut current = hosting("https://detected.example", false);
        current.status = "down".into();
        let incoming = LinkedHosting {
            url: " https://mine.example ".into(),
            status: "up".into(),
            ..LinkedHosting::default()
        };
        let set = owner_sets_hosting(&current, incoming);
        assert_eq!(set.url, "https://mine.example");
        assert!(set.url_by_owner);
        // A new address has not been measured; a status sent by the client is never taken.
        assert_eq!(set.status, "");
        assert_eq!(set.response_ms, 0);

        let cleared = owner_sets_hosting(&set, LinkedHosting::default());
        assert_eq!(cleared.url, "");
        assert!(!cleared.url_by_owner);

        // Sending the same address keeps the last measurement.
        let mut measured = set.clone();
        measured.status = "slow".into();
        let same = owner_sets_hosting(&measured, hosting("https://mine.example", false));
        assert_eq!(same.status, "slow");
        assert!(same.url_by_owner);
    }

    #[test]
    fn a_check_is_up_slow_or_down_with_three_seconds_as_the_line() {
        assert_eq!(classify_site(Some(200), 10), SITE_UP);
        assert_eq!(classify_site(Some(301), 2_999), SITE_UP);
        assert_eq!(classify_site(Some(204), 3_000), SITE_UP);
        assert_eq!(classify_site(Some(200), 3_001), SITE_SLOW);
        assert_eq!(classify_site(Some(399), 9_000), SITE_SLOW);
        assert_eq!(classify_site(Some(404), 10), SITE_DOWN);
        assert_eq!(classify_site(Some(500), 10), SITE_DOWN);
        assert_eq!(classify_site(Some(101), 10), SITE_DOWN);
        // No answer at all (refused, timed out, bad TLS): down.
        assert_eq!(classify_site(None, 10), SITE_DOWN);
    }

    #[test]
    fn a_missing_address_is_not_set_and_never_down() {
        assert_eq!(site_status_without_check(""), Some(SITE_NOT_SET));
        assert_eq!(site_status_without_check("   "), Some(SITE_NOT_SET));
        assert_eq!(site_status_without_check("https://x.example"), None);
    }

    #[test]
    fn an_override_is_what_shows_until_it_is_cleared_and_the_measurement_is_kept() {
        let mut h = hosting("https://x.example", true);
        h.status = SITE_DOWN.into();
        assert_eq!(
            effective_site_status(&h),
            SiteStatusView {
                status: SITE_DOWN.into(),
                overridden: false,
                measured: SITE_DOWN.into(),
            }
        );

        set_site_override(&mut h, "up").expect("up is allowed");
        assert_eq!(h.override_status, "up");
        let view = effective_site_status(&h);
        assert_eq!(view.status, "up");
        assert!(view.overridden);
        assert_eq!(view.measured, SITE_DOWN, "the measured result is kept");

        // A later check changes the measurement, never the override.
        h.status = SITE_SLOW.into();
        assert_eq!(effective_site_status(&h).status, "up");

        clear_site_override(&mut h);
        let view = effective_site_status(&h);
        assert_eq!(view.status, SITE_SLOW);
        assert!(!view.overridden);
    }

    #[test]
    fn only_up_slow_or_down_can_be_chosen_as_an_override() {
        let mut h = LinkedHosting::default();
        for ok in [SITE_UP, SITE_SLOW, SITE_DOWN] {
            assert!(set_site_override(&mut h, ok).is_ok(), "{ok}");
        }
        for bad in ["", "not_set", "UP", "broken"] {
            assert!(set_site_override(&mut h, bad).is_err(), "{bad}");
        }
        assert_eq!(
            h.override_status, SITE_DOWN,
            "a refused value changes nothing"
        );
    }

    #[test]
    fn with_no_address_and_no_override_the_status_is_not_set() {
        let view = effective_site_status(&LinkedHosting::default());
        assert_eq!(view.status, SITE_NOT_SET);
        assert!(!view.overridden);
        assert_eq!(view.measured, "");
    }

    #[test]
    fn every_summary_field_is_present_or_explicitly_empty() {
        let link = project("planning");
        let empty = link_summary(&link, false, None, None, None);
        let json = serde_json::to_value(&empty).expect("serialise");
        for key in [
            "present",
            "current_stage",
            "site",
            "site_url",
            "latest_release",
            "last_push",
            "uncommitted",
        ] {
            assert!(json.get(key).is_some(), "`{key}` is missing: {json}");
        }
        assert_eq!(json["latest_release"], serde_json::Value::Null);
        assert_eq!(json["last_push"], serde_json::Value::Null);
        assert_eq!(json["uncommitted"], serde_json::Value::Null);
        assert_eq!(json["site"]["status"], SITE_NOT_SET);
        assert_eq!(json["present"], false);

        let mut released = project("deploy");
        released.hosting = hosting("https://x.example", true);
        released.hosting.status = SITE_DOWN.into();
        released.hosting.override_status = SITE_UP.into();
        let full = link_summary(
            &released,
            true,
            Some(tag("v1.0", "abc", 7, "notes")),
            Some(1_796_119_200),
            Some(2),
        );
        assert_eq!(full.current_stage, "deploy");
        assert_eq!(full.site.status, SITE_UP);
        assert!(full.site.overridden);
        assert_eq!(full.site_url, "https://x.example");
        assert_eq!(full.latest_release.map(|r| r.tag), Some("v1.0".into()));
        assert_eq!(full.last_push, Some(1_796_119_200));
        assert_eq!(full.uncommitted, Some(2));
    }

    fn status(branch: &str, upstream: &str, ahead: i64) -> GitStatus {
        GitStatus {
            is_repo: true,
            branch: branch.into(),
            upstream: upstream.into(),
            ahead,
            behind: 0,
            files: Vec::new(),
            remote: String::new(),
            head: String::new(),
            last_commit: String::new(),
        }
    }

    fn confirmed(branch: &str, ahead: i64) -> GitPushRequest {
        GitPushRequest {
            branch: branch.into(),
            ahead,
        }
    }

    fn upstream(remote: &str, merge: &str) -> PushUpstream {
        PushUpstream {
            remote: remote.into(),
            merge: merge.into(),
        }
    }

    #[test]
    fn a_confirmed_push_goes_from_the_current_branch_to_its_own_upstream_never_forced() {
        let args = plan_push(
            &status("feature", "origin/feature", 2),
            &upstream("origin", "refs/heads/feature"),
            &confirmed("feature", 2),
        )
        .expect("a confirmed push is allowed");
        assert_eq!(
            args,
            [
                "-c",
                "push.followTags=false",
                "push",
                "--recurse-submodules=no",
                "origin",
                "refs/heads/feature:refs/heads/feature",
            ]
        );
        assert!(
            !args
                .iter()
                .any(|a| a.contains("force") || a.starts_with('+'))
        );

        // An upstream with another name on the remote is still the branch's own upstream.
        let args = plan_push(
            &status("local-name", "origin/other-name", 1),
            &upstream("origin", "refs/heads/other-name"),
            &confirmed("local-name", 1),
        )
        .expect("allowed");
        assert_eq!(
            args.last().map(String::as_str),
            Some("refs/heads/local-name:refs/heads/other-name")
        );
    }

    #[test]
    fn a_push_without_an_upstream_or_a_branch_is_refused_with_a_reason() {
        let refuse = |s: &GitStatus, u: &PushUpstream, c: &GitPushRequest| {
            plan_push(s, u, c).expect_err("refused").code
        };
        let mut not_repo = status("main", "origin/main", 1);
        not_repo.is_repo = false;
        assert_eq!(
            refuse(
                &not_repo,
                &upstream("origin", "refs/heads/main"),
                &confirmed("main", 1)
            ),
            "not_a_repository"
        );
        assert_eq!(
            refuse(&status("", "", 0), &upstream("", ""), &confirmed("", 0)),
            "detached_head"
        );
        assert_eq!(
            refuse(
                &status("main", "", 0),
                &upstream("", ""),
                &confirmed("main", 0)
            ),
            "no_upstream"
        );
        // An upstream in the same repository (remote ".") is not a remote: nothing to push to.
        assert_eq!(
            refuse(
                &status("main", "dev", 1),
                &upstream(".", "refs/heads/dev"),
                &confirmed("main", 1)
            ),
            "no_upstream"
        );
        // A remote name or merge ref that could be read as an option or a forced refspec.
        assert_eq!(
            refuse(
                &status("main", "x/main", 1),
                &upstream("--force", "refs/heads/main"),
                &confirmed("main", 1)
            ),
            "unsafe_upstream"
        );
        assert_eq!(
            refuse(
                &status("main", "origin/main", 1),
                &upstream("origin", "+refs/heads/main"),
                &confirmed("main", 1)
            ),
            "unsafe_upstream"
        );
    }

    #[test]
    fn a_changed_branch_or_count_asks_again_and_nothing_to_push_is_refused() {
        let up = upstream("origin", "refs/heads/main");
        let stale = plan_push(
            &status("main", "origin/main", 3),
            &up,
            &confirmed("main", 2),
        )
        .expect_err("count changed");
        assert_eq!(stale.code, "push_confirm_stale");
        assert_eq!(stale.branch, "main");
        assert_eq!(stale.ahead, 3, "the refusal carries what to confirm now");
        let stale = plan_push(&status("main", "origin/main", 2), &up, &confirmed("dev", 2))
            .expect_err("branch changed");
        assert_eq!(stale.code, "push_confirm_stale");
        let none = plan_push(
            &status("main", "origin/main", 0),
            &up,
            &confirmed("main", 0),
        )
        .expect_err("nothing to push");
        assert_eq!(none.code, "nothing_to_push");
    }

    fn roots(ids: &[&str]) -> Vec<String> {
        ids.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn relink_accepts_a_folder_of_the_same_repository_only() {
        // Same root commit: the same repository, moved or cloned again.
        assert!(same_repository(&roots(&["aaa"]), &roots(&["aaa"])).is_ok());
        // A history that gained a second root still shares the first.
        assert!(same_repository(&roots(&["aaa"]), &roots(&["bbb", "aaa"])).is_ok());
        // Another repository.
        let other = same_repository(&roots(&["aaa"]), &roots(&["ccc"])).expect_err("refused");
        assert_eq!(other.0, "not_same_repo");
        // Owner, 12 Dec 2026: a plain folder (not a git repository) may be relinked.
        assert!(same_repository(&roots(&["aaa"]), &[]).is_ok());
        assert!(same_repository(&[], &[]).is_ok());
        // Owner, 12 Dec 2026: an old link that never recorded its repository accepts the new
        // folder (which then records it).
        assert!(same_repository(&[], &roots(&["aaa"])).is_ok());
    }

    #[test]
    fn relink_records_the_new_repository_and_never_forgets_a_known_one() {
        assert_eq!(roots_after_relink(&[], &roots(&["aaa"])), roots(&["aaa"]));
        assert_eq!(
            roots_after_relink(&roots(&["aaa"]), &roots(&["aaa", "bbb"])),
            roots(&["aaa", "bbb"])
        );
        // Relinked to a plain folder: the known repository stays recorded.
        assert_eq!(roots_after_relink(&roots(&["aaa"]), &[]), roots(&["aaa"]));
    }

    #[test]
    fn a_record_written_before_repo_roots_existed_loads_with_none() {
        let old = r#"{"id":"demo","name":"Demo","description":"","path":"/tmp/demo",
            "stages":[],"hosting":{"provider":"","url":"","status":"","last_checked":""},
            "tasks":[],"created_at":1,"updated_at":1}"#;
        let link: LinkedProject = serde_json::from_str(old).expect("old record loads");
        assert!(link.repo_roots.is_empty());
    }

    fn names(c: &[NameCandidate]) -> Vec<(&str, &str)> {
        c.iter()
            .map(|c| (c.name.as_str(), c.source.as_str()))
            .collect()
    }

    #[test]
    fn name_candidates_best_first_without_repeats() {
        let pkg = r#"{"name":"@yravg/milestonium","version":"1.0.0"}"#;
        let cargo = "[workspace]\nmembers = []\n\n[package]\nname = \"milestonium-engine\"\nversion = \"0.1.0\"\n";
        let got = name_candidates(
            "Milestonium",
            Some(pkg),
            Some(cargo),
            Some("https://github.com/yravg/yravgMilestone.git"),
        );
        assert_eq!(
            names(&got),
            vec![
                ("milestonium", "package.json"),
                ("milestonium-engine", "Cargo.toml"),
                ("yravgMilestone", "git remote"),
            ]
        );
        // The folder name "Milestonium" repeats "milestonium" (case ignored), so it is dropped.
        let only = name_candidates("Milestonium", Some(r#"{"name":"Milestonium"}"#), None, None);
        assert_eq!(names(&only), vec![("Milestonium", "package.json")]);
    }

    #[test]
    fn name_candidates_fall_back_to_the_folder() {
        let got = name_candidates(
            "Milestonium",
            None,
            Some("[workspace]\nmembers = [\"a\"]\n"),
            None,
        );
        assert_eq!(names(&got), vec![("Milestonium", "folder")]);
        let broken = name_candidates(
            "x",
            Some("{not json"),
            Some("[package]\nversion = \"1\""),
            Some(""),
        );
        assert_eq!(names(&broken), vec![("x", "folder")]);
    }

    #[test]
    fn remote_repo_name_reads_https_ssh_and_paths() {
        assert_eq!(
            remote_repo_name("git@github.com:yravg/Spekin.git").as_deref(),
            Some("Spekin")
        );
        assert_eq!(
            remote_repo_name("https://github.com/yravg/Spekin/").as_deref(),
            Some("Spekin")
        );
        assert_eq!(remote_repo_name("/srv/git/tools").as_deref(), Some("tools"));
        assert_eq!(remote_repo_name("").as_deref(), None);
    }

    #[test]
    fn parse_outgoing_reads_hash_and_subject() {
        let got = parse_outgoing(
            "9c1d2e0\tWeekly digest: draft template\n5aa7b31\tTonnage per crane\n\nnoise\n",
        );
        assert_eq!(got.len(), 2);
        assert_eq!(got[0].hash, "9c1d2e0");
        assert_eq!(got[1].subject, "Tonnage per crane");
        assert!(parse_outgoing("").is_empty());
    }
}

#[cfg(test)]
mod autodeploy_tests {
    use super::*;

    #[test]
    fn autodeploy_roundtrips_inside_linked_project_and_scrubs_home_paths() {
        let raw = r#"{"id":"padelkita","name":"PadelKita","description":"","path":"/workspace/PadelKita","current_stage":"deploy","stages":[],"hosting":{"provider":"","url":"","status":"","last_checked":""},"tasks":[],"autodeploy":{"port":5300,"buildCmd":"npm run build","healthPath":"/","lastCommit":"d96ff30","pinMode":"local-HEAD"},"created_at":1,"updated_at":2}"#;
        let parsed: LinkedProject =
            serde_json::from_str(raw).expect("deserialize link with autodeploy");
        let auto = parsed.autodeploy.as_ref().expect("autodeploy preserved");
        assert_eq!(auto.port, 5300);
        assert_eq!(auto.build_cmd.as_deref(), Some("npm run build"));
        assert_eq!(auto.last_commit.as_deref(), Some("d96ff30"));
        assert_eq!(
            scrub_home_paths(
                "(no deploy log yet at /Users/demo/.local/share/spekin/deploys/padelkita.log)",
                Some("/Users/demo")
            ),
            "(no deploy log yet at ~/.local/share/spekin/deploys/padelkita.log)"
        );
    }
}
