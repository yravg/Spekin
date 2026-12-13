//! Codebase organiser routes for linked folders (S64, Item 75, approved 13 Dec 2026).
//!
//! - `POST /api/links/{id}/organise/scan`: read-only. Reads the folder (`.git`, `node_modules`,
//!   `target`, `.claude/worktrees` and build output excluded), and answers the audit and the move
//!   plan from `spekin_core::plan_organise`, with the folder's own test/build gate and git state.
//! - `POST /api/links/{id}/organise/apply`: only with an approved subset of the current plan, on
//!   a clean tree at the plan's base commit. Starts one run: `git mv`, import rewrite, the detected
//!   gate, one local commit. Any failure, or Cancel, resets the folder to the base commit.
//! - `GET  /api/links/{id}/organise/apply`: the latest run (polled by the screen).
//! - `POST /api/links/{id}/organise/cancel`: stop the run and roll back.
//! - `GET  /api/links/{id}/organise/diff?commit=`: `git show` of the organiser's commit.
//! - `POST /api/links/{id}/organise/revert`: `git revert` of that commit, on a clean tree only.
//!
//! Never pushes: pushing stays with the S59 push confirm (`/git/push`, ADR 0011).

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use axum::{
    Json,
    extract::{Path as PathParam, Query, State},
};
use serde::Deserialize;
use spekin_core::{
    GitAction, ORGANISE_COMMIT_MESSAGE, OrganiseApplyRequest, OrganiseDiff, OrganiseGit,
    OrganiseInput, OrganiseJob, OrganiseMoveRef, OrganiseRevertRequest, OrganiseScan, OrganiseStep,
    detect_gate, is_code_file, is_commit_id, organise_excluded, plan_organise, rewrite_imports,
    suspect_move, unresolved_imports,
};
use tokio::process::Command;

use crate::linked::{IdPath, folder_of, run, scrub};
use crate::{AppState, ServerError};

/// Files larger than this are listed but not read (imports are not looked for in them).
const READ_MAX: u64 = 512 * 1024;
/// A folder with more files than this is too large to organise in one plan.
const FILES_MAX: usize = 40_000;
/// The longest a gate command may run.
const GATE_TIMEOUT: Duration = Duration::from_secs(15 * 60);
/// Lines of failing output kept for the screen.
const OUTPUT_TAIL: usize = 40;

const STEP_NAMES: [&str; 4] = [
    "1. Move files",
    "2. Update imports",
    "3. Run tests & build",
    "4. Local commit",
];

// ---------------------------------------------------------------------------------------------
// Reading the folder

/// Every path of the folder (forward slashes), the code and root config text, and git's tracked
/// set. A git folder lists through git itself, which honours `.gitignore`.
async fn read_folder(folder: &Path) -> Result<(OrganiseInput, bool), ServerError> {
    let is_repo = run(folder, &["rev-parse", "--is-inside-work-tree"])
        .await
        .map(|o| o.success() && o.text.trim() == "true")
        .unwrap_or(false);
    let mut input = OrganiseInput::default();
    if is_repo {
        let listed = run(
            folder,
            &[
                "ls-files",
                "-z",
                "--cached",
                "--others",
                "--exclude-standard",
            ],
        )
        .await?;
        let tracked = run(folder, &["ls-files", "-z", "--cached"]).await?;
        for p in listed
            .text
            .split('\0')
            .map(str::trim)
            .filter(|p| !p.is_empty())
        {
            if !organise_excluded(p) {
                input.files.insert(p.to_string());
            }
        }
        for p in tracked
            .text
            .split('\0')
            .map(str::trim)
            .filter(|p| !p.is_empty())
        {
            if !organise_excluded(p) {
                input.tracked.insert(p.to_string());
            }
        }
        // ls-files lists deleted-but-tracked paths too; keep only files that are on disk.
        input.files.retain(|p| folder.join(p).is_file());
    } else {
        let root = folder.to_path_buf();
        input.files = tokio::task::spawn_blocking(move || walk(&root))
            .await
            .unwrap_or_default();
    }
    if input.files.len() > FILES_MAX {
        return Err(ServerError::unprocessable(
            "folder_too_large",
            format!("the folder has more than {FILES_MAX} files; organise a smaller folder"),
        ));
    }
    let root = folder.to_path_buf();
    let files = input.files.clone();
    input.contents = tokio::task::spawn_blocking(move || read_texts(&root, &files))
        .await
        .unwrap_or_default();
    Ok((input, is_repo))
}

fn walk(root: &Path) -> BTreeSet<String> {
    let mut out = BTreeSet::new();
    let mut stack = vec![PathBuf::new()];
    while let Some(rel) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(root.join(&rel)) else {
            continue;
        };
        for e in entries.flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            let child = rel.join(&name);
            let key = child.to_string_lossy().replace('\\', "/");
            if organise_excluded(&key) {
                continue;
            }
            match e.file_type() {
                Ok(t) if t.is_dir() => stack.push(child),
                Ok(t) if t.is_file() => {
                    out.insert(key);
                    if out.len() > FILES_MAX {
                        return out;
                    }
                }
                _ => {}
            }
        }
    }
    out
}

/// Root config files a move may be named in: a hit makes that move high risk.
fn is_root_config(rel: &str) -> bool {
    if rel.contains('/') {
        return false;
    }
    rel == "package.json"
        || rel == "index.html"
        || rel.starts_with("tsconfig")
        || rel.contains(".config.")
        || rel == "Cargo.toml"
}

fn read_texts(root: &Path, files: &BTreeSet<String>) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    for p in files {
        if !is_code_file(p) && !is_root_config(p) {
            continue;
        }
        let path = root.join(p);
        if std::fs::metadata(&path)
            .map(|m| m.len())
            .unwrap_or(u64::MAX)
            > READ_MAX
        {
            continue;
        }
        if let Ok(text) = std::fs::read_to_string(&path) {
            out.insert(p.clone(), text);
        }
    }
    out
}

async fn git_text(folder: &Path, args: &[&str]) -> String {
    match run(folder, args).await {
        Ok(o) if o.success() => o.text.trim().to_string(),
        _ => String::new(),
    }
}

async fn git_state(folder: &Path, is_repo: bool) -> OrganiseGit {
    if !is_repo {
        return OrganiseGit {
            repo: false,
            branch: String::new(),
            base: String::new(),
            base_full: String::new(),
            clean: false,
            dirty: 0,
            ahead: 0,
            upstream: String::new(),
        };
    }
    let porcelain = git_text(folder, &["status", "--porcelain"]).await;
    let dirty = porcelain.lines().filter(|l| !l.trim().is_empty()).count() as u32;
    let upstream = git_text(folder, &["rev-parse", "--abbrev-ref", "@{upstream}"]).await;
    let ahead = if upstream.is_empty() {
        0
    } else {
        git_text(folder, &["rev-list", "--count", "@{upstream}..HEAD"])
            .await
            .parse()
            .unwrap_or(0)
    };
    OrganiseGit {
        repo: true,
        branch: git_text(folder, &["symbolic-ref", "--short", "HEAD"]).await,
        base: git_text(folder, &["rev-parse", "--short", "HEAD"]).await,
        base_full: git_text(folder, &["rev-parse", "HEAD"]).await,
        clean: dirty == 0,
        dirty,
        ahead,
        upstream,
    }
}

/// The read-only audit and plan, and the input it was made from.
async fn make_plan(folder: &Path) -> Result<(OrganiseScan, OrganiseInput), ServerError> {
    let (input, is_repo) = read_folder(folder).await?;
    let mut scan = plan_organise(&input);
    let package = input.contents.get("package.json").map(String::as_str);
    scan.gate = detect_gate(package, input.files.contains("Cargo.toml"));
    scan.git = git_state(folder, is_repo).await;
    Ok((scan, input))
}

pub(crate) async fn scan(
    State(s): State<AppState>,
    PathParam(params): PathParam<IdPath>,
) -> Result<Json<OrganiseScan>, ServerError> {
    let folder = folder_of(&s, &params.id)?;
    let (scan, _) = make_plan(&folder).await?;
    Ok(Json(scan))
}

// ---------------------------------------------------------------------------------------------
// Runs

struct Cell {
    job: OrganiseJob,
    cancel: bool,
    started: Instant,
    /// Seconds east of UTC, for the log's clock.
    offset: i64,
}

type Shared = Arc<Mutex<Cell>>;

fn jobs() -> &'static Mutex<HashMap<String, Shared>> {
    static JOBS: OnceLock<Mutex<HashMap<String, Shared>>> = OnceLock::new();
    JOBS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn snapshot(cell: &Shared) -> OrganiseJob {
    let c = cell.lock().expect("organise job lock");
    let mut job = c.job.clone();
    if job.state == "running" {
        job.elapsed_ms = c.started.elapsed().as_millis() as u64;
    }
    job
}

fn edit(cell: &Shared, f: impl FnOnce(&mut OrganiseJob)) {
    let mut c = cell.lock().expect("organise job lock");
    f(&mut c.job);
}

fn log(cell: &Shared, line: impl AsRef<str>) {
    let mut c = cell.lock().expect("organise job lock");
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
        + c.offset;
    let t = now.rem_euclid(86_400);
    let stamp = format!("[{:02}:{:02}:{:02}]", t / 3600, (t / 60) % 60, t % 60);
    let text = scrub(line.as_ref());
    c.job.log.push(format!("{stamp} {text}"));
}

fn cancelled(cell: &Shared) -> bool {
    cell.lock().expect("organise job lock").cancel
}

fn set_step(cell: &Shared, n: usize, state: &str, detail: impl Into<String>) {
    let detail = detail.into();
    edit(cell, |j| {
        j.step = n as u32 + 1;
        if let Some(s) = j.steps.get_mut(n) {
            s.state = state.to_string();
            s.detail = detail;
        }
    });
}

async fn utc_offset() -> i64 {
    let out = Command::new("date").arg("+%z").output().await;
    let text = out
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default();
    if text.len() != 5 {
        return 0;
    }
    let sign = if text.starts_with('-') { -1 } else { 1 };
    let h: i64 = text[1..3].parse().unwrap_or(0);
    let m: i64 = text[3..5].parse().unwrap_or(0);
    sign * (h * 3600 + m * 60)
}

pub(crate) async fn apply(
    State(s): State<AppState>,
    PathParam(params): PathParam<IdPath>,
    body: Json<OrganiseApplyRequest>,
) -> Result<Json<OrganiseJob>, ServerError> {
    let folder = folder_of(&s, &params.id)?;
    let request = body.0;
    if request.moves.is_empty() {
        return Err(ServerError::bad_request(
            "no_moves_selected",
            "select at least one move to apply",
        ));
    }
    if let Some(cell) = jobs().lock().expect("organise jobs").get(&params.id)
        && snapshot(cell).state == "running"
    {
        return Err(ServerError::conflict(
            "organise_running",
            "an organise run is already going in this folder",
        ));
    }
    let (scan, input) = make_plan(&folder).await?;
    if !scan.git.repo {
        return Err(ServerError::conflict(
            "not_a_repository",
            "the folder is not a git repository, so a failed apply could not be rolled back",
        ));
    }
    if scan.git.branch.is_empty() {
        return Err(ServerError::conflict(
            "detached_head",
            "the folder is not on a branch; check out a branch first",
        ));
    }
    if !scan.git.clean {
        return Err(ServerError::conflict(
            "dirty_tree",
            format!(
                "the folder has {} uncommitted change(s); commit or stash them first, so a rollback can never discard your work",
                scan.git.dirty
            ),
        ));
    }
    if request.base.is_empty() || !scan.git.base_full.starts_with(&request.base) {
        return Err(ServerError::conflict(
            "stale_plan",
            format!(
                "the folder moved on from {} to {}; scan again and approve the new plan",
                request.base, scan.git.base
            ),
        ));
    }
    if scan.gate.commands.is_empty() {
        return Err(ServerError::conflict(
            "no_gate",
            "no test or build command was found (package.json scripts.test / scripts.build, Cargo.toml); apply needs one to prove the moves",
        ));
    }
    let planned: BTreeSet<(&str, &str)> = scan
        .moves
        .iter()
        .map(|m| (m.from.as_str(), m.to.as_str()))
        .collect();
    let mut seen = BTreeSet::new();
    for m in &request.moves {
        if !planned.contains(&(m.from.as_str(), m.to.as_str())) || !seen.insert(m.from.clone()) {
            return Err(ServerError::conflict(
                "move_not_in_plan",
                format!(
                    "`{}` -> `{}` is not in the current plan; scan again",
                    m.from, m.to
                ),
            ));
        }
    }

    let imports: u32 = scan
        .moves
        .iter()
        .filter(|m| seen.contains(&m.from))
        .map(|m| m.imports)
        .sum();
    let job = OrganiseJob {
        state: "running".into(),
        step: 1,
        steps: STEP_NAMES
            .iter()
            .map(|n| OrganiseStep {
                name: (*n).to_string(),
                state: "queued".into(),
                detail: String::new(),
            })
            .collect(),
        log: Vec::new(),
        base: scan.git.base.clone(),
        base_full: scan.git.base_full.clone(),
        branch: scan.git.branch.clone(),
        commit: String::new(),
        moves: request.moves.len() as u32,
        imports,
        broken: 0,
        score_before: scan.score,
        score_after: 0,
        gate: scan.gate.commands.clone(),
        gate_results: Vec::new(),
        failed: String::new(),
        output: String::new(),
        suspect: String::new(),
        elapsed_ms: 0,
        ahead: scan.git.ahead,
        rollback_ms: 0,
        moved: 0,
        imports_done: 0,
        files_touched: 0,
        gate_outputs: Vec::new(),
        hint: String::new(),
    };
    let cell: Shared = Arc::new(Mutex::new(Cell {
        job,
        cancel: false,
        started: Instant::now(),
        offset: utc_offset().await,
    }));
    jobs()
        .lock()
        .expect("organise jobs")
        .insert(params.id.clone(), cell.clone());
    log(
        &cell,
        format!(
            "Verified clean git tree at {} ({})",
            scan.git.base, scan.git.branch
        ),
    );
    let first = snapshot(&cell);
    let gate = scan.gate.commands.clone();
    tokio::spawn(async move {
        run_apply(folder, cell, request.moves, input, gate).await;
    });
    Ok(Json(first))
}

pub(crate) async fn status(
    State(s): State<AppState>,
    PathParam(params): PathParam<IdPath>,
) -> Result<Json<OrganiseJob>, ServerError> {
    crate::linked::ensure_link_exists(&s, &params.id)?;
    let cell = jobs()
        .lock()
        .expect("organise jobs")
        .get(&params.id)
        .cloned();
    match cell {
        Some(cell) => Ok(Json(snapshot(&cell))),
        None => Err(ServerError::not_found(
            "no_organise_run",
            "no organise run for this folder since the server started",
        )),
    }
}

pub(crate) async fn cancel(
    State(s): State<AppState>,
    PathParam(params): PathParam<IdPath>,
) -> Result<Json<OrganiseJob>, ServerError> {
    crate::linked::ensure_link_exists(&s, &params.id)?;
    let cell = jobs()
        .lock()
        .expect("organise jobs")
        .get(&params.id)
        .cloned();
    let Some(cell) = cell else {
        return Err(ServerError::not_found(
            "no_organise_run",
            "no organise run for this folder",
        ));
    };
    if snapshot(&cell).state != "running" {
        return Err(ServerError::conflict(
            "organise_not_running",
            "the organise run has already finished",
        ));
    }
    cell.lock().expect("organise job lock").cancel = true;
    Ok(Json(snapshot(&cell)))
}

/// Fail the run at step `n` (0-based), roll back to the base commit and record why.
async fn fail(
    folder: &Path,
    cell: &Shared,
    n: usize,
    state: &str,
    why: &str,
    output: &str,
    moves: &[OrganiseMoveRef],
) {
    set_step(cell, n, "fail", why);
    let base_full = snapshot(cell).base_full;
    let base = snapshot(cell).base;
    let t = Instant::now();
    let reset = run(folder, &["reset", "--hard", &base_full]).await;
    let clean = run(folder, &["clean", "-fd"]).await;
    let ok =
        reset.map(|o| o.success()).unwrap_or(false) && clean.map(|o| o.success()).unwrap_or(false);
    let ms = t.elapsed().as_millis() as u64;
    log(
        cell,
        if ok {
            format!("[rollback] git reset --hard {base} && git clean -fd — working tree clean.")
        } else {
            format!(
                "[rollback] could not reset to {base}; run git reset --hard {base} in the folder"
            )
        },
    );
    let tail: Vec<&str> = output.lines().collect();
    let tail = tail[tail.len().saturating_sub(OUTPUT_TAIL)..].join("\n");
    let suspect = suspect_move(output, moves).unwrap_or_default();
    let elapsed = cell
        .lock()
        .expect("organise job lock")
        .started
        .elapsed()
        .as_millis() as u64;
    edit(cell, |j| {
        j.state = state.to_string();
        j.failed = why.to_string();
        j.output = scrub(&tail);
        j.hint = if state == "cancelled" {
            "You cancelled the run; the folder was reset before anything was committed.".into()
        } else if suspect.is_empty() {
            format!(
                "{why}. Read the output above, fix the cause or exclude a move, then approve again."
            )
        } else {
            format!(
                "The failing output names `{suspect}`, which this plan moves. Exclude that move or update what still points at its old path first."
            )
        };
        j.suspect = suspect;
        j.rollback_ms = ms;
        j.elapsed_ms = elapsed;
    });
}

async fn run_apply(
    folder: PathBuf,
    cell: Shared,
    moves: Vec<OrganiseMoveRef>,
    input: OrganiseInput,
    gate: Vec<String>,
) {
    let stop = |cell: &Shared| cancelled(cell);

    // 1. Move files with git mv, so history follows them.
    set_step(
        &cell,
        0,
        "run",
        format!("Moving {} files via `git mv`…", moves.len()),
    );
    let t = Instant::now();
    for m in &moves {
        if stop(&cell) {
            return fail(&folder, &cell, 0, "cancelled", "Cancelled", "", &moves).await;
        }
        if let Some(parent) = folder.join(&m.to).parent()
            && let Err(e) = std::fs::create_dir_all(parent)
        {
            let why = format!("could not create {}: {e}", m.to);
            return fail(&folder, &cell, 0, "failed", &why, &why, &moves).await;
        }
        match run(&folder, &["mv", "--", &m.from, &m.to]).await {
            Ok(o) if o.success() => {
                log(&cell, format!("git mv {} {}", m.from, m.to));
                edit(&cell, |j| j.moved += 1);
            }
            Ok(o) => {
                return fail(
                    &folder,
                    &cell,
                    0,
                    "failed",
                    "git mv failed",
                    &o.text,
                    &moves,
                )
                .await;
            }
            Err(e) => {
                return fail(
                    &folder,
                    &cell,
                    0,
                    "failed",
                    "git mv failed",
                    &e.message,
                    &moves,
                )
                .await;
            }
        }
    }
    set_step(
        &cell,
        0,
        "done",
        format!(
            "{} files moved via `git mv` · {:.1} s",
            moves.len(),
            t.elapsed().as_secs_f32()
        ),
    );

    // 2. Rewrite the relative imports that the moves changed.
    let map: BTreeMap<String, String> = moves
        .iter()
        .map(|m| (m.from.clone(), m.to.clone()))
        .collect();
    let expected: u32 = snapshot(&cell).imports;
    let touching = input
        .contents
        .iter()
        .filter(|(p, c)| is_code_file(p) && rewrite_imports(&input.files, p, c, &map).changed > 0)
        .count();
    set_step(
        &cell,
        1,
        "run",
        format!("Rewriting {expected} import specifiers across {touching} files…"),
    );
    let mut rewritten = 0u32;
    let mut files_touched = 0u32;
    let mut after_contents: BTreeMap<String, String> = BTreeMap::new();
    for (path, content) in &input.contents {
        if !is_code_file(path) {
            continue;
        }
        let new_path = map.get(path).cloned().unwrap_or_else(|| path.clone());
        let r = rewrite_imports(&input.files, path, content, &map);
        if r.changed > 0 {
            if stop(&cell) {
                return fail(&folder, &cell, 1, "cancelled", "Cancelled", "", &moves).await;
            }
            if let Err(e) = std::fs::write(folder.join(&new_path), &r.content) {
                let why = format!("could not write {new_path}: {e}");
                return fail(&folder, &cell, 1, "failed", &why, &why, &moves).await;
            }
            if let Ok(o) = run(&folder, &["add", "--", &new_path]).await
                && !o.success()
            {
                return fail(
                    &folder,
                    &cell,
                    1,
                    "failed",
                    "git add failed",
                    &o.text,
                    &moves,
                )
                .await;
            }
            rewritten += r.changed;
            files_touched += 1;
            edit(&cell, |j| {
                j.imports_done = rewritten;
                j.files_touched = files_touched;
            });
        }
        after_contents.insert(new_path, r.content);
    }
    let before_contents: BTreeMap<String, String> = input
        .contents
        .iter()
        .filter(|(p, _)| is_code_file(p))
        .map(|(p, c)| (p.clone(), c.clone()))
        .collect();
    let after_files: BTreeSet<String> = input
        .files
        .iter()
        .map(|p| map.get(p).cloned().unwrap_or_else(|| p.clone()))
        .collect();
    let broken_before = unresolved_imports(&input.files, &before_contents);
    let broken_after = unresolved_imports(&after_files, &after_contents);
    let broken = broken_after.saturating_sub(broken_before);
    log(
        &cell,
        format!(
            "Import rewrite: {rewritten} specifiers updated in {files_touched} files · {broken} unresolved"
        ),
    );
    edit(&cell, |j| {
        j.imports = rewritten;
        j.broken = broken;
    });
    if broken > 0 {
        let why = format!("{broken} import(s) no longer resolve after the moves");
        return fail(&folder, &cell, 1, "failed", &why, &why, &moves).await;
    }
    set_step(
        &cell,
        1,
        "done",
        format!("{rewritten} static imports updated across {files_touched} files"),
    );

    // 3. The folder's own gate, every command must pass.
    set_step(&cell, 2, "run", format!("Running {}", gate.join(" && ")));
    for cmd in &gate {
        let mut parts = cmd.split_whitespace();
        let program = parts.next().unwrap_or_default().to_string();
        let args: Vec<String> = parts.map(str::to_string).collect();
        log(&cell, format!("$ {cmd}"));
        let t = Instant::now();
        let mut command = Command::new(&program);
        command
            .args(&args)
            .current_dir(&folder)
            .env("CI", "1")
            .env("GIT_TERMINAL_PROMPT", "0")
            .kill_on_drop(true);
        let child = command.output();
        let watch = {
            let cell = cell.clone();
            async move {
                loop {
                    tokio::time::sleep(Duration::from_millis(200)).await;
                    if cancelled(&cell) {
                        break;
                    }
                }
            }
        };
        let result = tokio::select! {
            r = tokio::time::timeout(GATE_TIMEOUT, child) => Some(r),
            () = watch => None,
        };
        let secs = t.elapsed().as_secs_f32();
        match result {
            None => return fail(&folder, &cell, 2, "cancelled", "Cancelled", "", &moves).await,
            Some(Err(_)) => {
                let why = format!("{cmd} did not finish within 15 min");
                return fail(&folder, &cell, 2, "failed", &why, &why, &moves).await;
            }
            Some(Ok(Err(e))) => {
                let why = format!("{cmd} could not start: {e}");
                return fail(&folder, &cell, 2, "failed", &why, &why, &moves).await;
            }
            Some(Ok(Ok(out))) => {
                let mut text = String::from_utf8_lossy(&out.stdout).into_owned();
                text.push_str(&String::from_utf8_lossy(&out.stderr));
                let code = out.status.code().unwrap_or(-1);
                let line = format!("{cmd} · exit {code} · {secs:.1} s");
                log(&cell, &line);
                let tail: Vec<&str> = text.lines().collect();
                let tail = scrub(&tail[tail.len().saturating_sub(OUTPUT_TAIL)..].join("\n"));
                edit(&cell, |j| {
                    j.gate_results.push(line.clone());
                    if code == 0 {
                        j.gate_outputs.push(tail);
                    }
                });
                if code != 0 {
                    let why = format!("{cmd} · exit code {code}");
                    return fail(&folder, &cell, 2, "failed", &why, &text, &moves).await;
                }
            }
        }
    }
    set_step(&cell, 2, "done", format!("{} passed", gate.join(" && ")));

    // 4. One local commit of the staged moves and rewrites. Never pushed.
    if stop(&cell) {
        return fail(&folder, &cell, 3, "cancelled", "Cancelled", "", &moves).await;
    }
    let branch = snapshot(&cell).branch;
    set_step(&cell, 3, "run", format!("Committing locally on {branch}…"));
    match run(&folder, &["commit", "-m", ORGANISE_COMMIT_MESSAGE]).await {
        Ok(o) if o.success() => {}
        Ok(o) => {
            return fail(
                &folder,
                &cell,
                3,
                "failed",
                "git commit failed",
                &o.text,
                &moves,
            )
            .await;
        }
        Err(e) => {
            return fail(
                &folder,
                &cell,
                3,
                "failed",
                "git commit failed",
                &e.message,
                &moves,
            )
            .await;
        }
    }
    let sha = git_text(&folder, &["rev-parse", "--short", "HEAD"]).await;
    log(
        &cell,
        format!("Local commit {sha} — {ORGANISE_COMMIT_MESSAGE} (not pushed)"),
    );
    let after = make_plan(&folder).await.ok();
    let elapsed = cell
        .lock()
        .expect("organise job lock")
        .started
        .elapsed()
        .as_millis() as u64;
    edit(&cell, |j| {
        j.commit = sha.clone();
        j.score_after = after.as_ref().map_or(j.score_before, |(s, _)| s.score);
        j.ahead = after.as_ref().map_or(j.ahead + 1, |(s, _)| s.git.ahead);
        j.state = "done".into();
        j.elapsed_ms = elapsed;
    });
    set_step(
        &cell,
        3,
        "done",
        format!("Committed locally on {branch} · {sha} · not pushed"),
    );
}

// ---------------------------------------------------------------------------------------------
// Diff and revert

#[derive(Debug, Deserialize)]
pub(crate) struct DiffQuery {
    commit: String,
}

pub(crate) async fn diff(
    State(s): State<AppState>,
    PathParam(params): PathParam<IdPath>,
    Query(q): Query<DiffQuery>,
) -> Result<Json<OrganiseDiff>, ServerError> {
    let folder = folder_of(&s, &params.id)?;
    if !is_commit_id(&q.commit) {
        return Err(ServerError::bad_request(
            "bad_commit",
            "commit must be a 7 to 40 character hex id",
        ));
    }
    let out = run(
        &folder,
        &["show", "--stat", "--patch", "--no-color", "-M", &q.commit],
    )
    .await?;
    if !out.success() {
        return Err(ServerError::not_found(
            "commit_not_found",
            format!("no commit `{}` in this folder", q.commit),
        ));
    }
    const MAX: usize = 200 * 1024;
    let truncated = out.text.len() > MAX;
    let mut text = out.text;
    if truncated {
        let mut cut = MAX;
        while !text.is_char_boundary(cut) {
            cut -= 1;
        }
        text.truncate(cut);
    }
    Ok(Json(OrganiseDiff {
        commit: q.commit,
        text,
        truncated,
    }))
}

pub(crate) async fn revert(
    State(s): State<AppState>,
    PathParam(params): PathParam<IdPath>,
    body: Json<OrganiseRevertRequest>,
) -> Result<Json<GitAction>, ServerError> {
    let folder = folder_of(&s, &params.id)?;
    let commit = body.0.commit;
    if !is_commit_id(&commit) {
        return Err(ServerError::bad_request(
            "bad_commit",
            "commit must be a 7 to 40 character hex id",
        ));
    }
    let head = git_text(&folder, &["rev-parse", "HEAD"]).await;
    if !head.starts_with(&commit) {
        return Err(ServerError::conflict(
            "not_head",
            format!("`{commit}` is no longer the newest commit; revert it in git yourself"),
        ));
    }
    let message = git_text(&folder, &["log", "-1", "--pretty=%s", &commit]).await;
    if message != ORGANISE_COMMIT_MESSAGE {
        return Err(ServerError::conflict(
            "not_organise_commit",
            "only the organiser's own commit can be reverted here",
        ));
    }
    if !git_text(&folder, &["status", "--porcelain"])
        .await
        .is_empty()
    {
        return Err(ServerError::conflict(
            "dirty_tree",
            "commit or stash your changes first",
        ));
    }
    let out = run(&folder, &["revert", "--no-edit", &commit]).await?;
    Ok(Json(GitAction {
        ok: out.success(),
        code: out.code,
        output: out.text,
    }))
}
