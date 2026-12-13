//! Codebase organiser for linked projects (S64, Item 75, approved 13 Dec 2026).
//!
//! Pure rules only: the read-only structure audit (score, findings, tiles), the concrete move
//! plan, the relative-import rewrite that follows a move, and the test/build gate a folder
//! declares for itself. The walk, the reads, `git mv`, the gate run, the commit and the rollback
//! are the server's (`crates/spekin-server/src/organise.rs`).
//!
//! The standard is the `/mattpo-mode` codebase-design one: deep modules over shallow wrappers,
//! tests beside the module they cover, no flat dump of unrelated files in one folder, no two
//! sibling modules importing each other. Moves are proposed only for JavaScript and TypeScript
//! files, whose imports this module can rewrite; anything else is reported, never moved.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Folders the organiser never reads or moves: version control, dependencies, build output and
/// agent worktree copies (owner rule: `.claude/worktrees`, `node_modules`, `target`, `.git`).
pub const ORGANISE_EXCLUDED_DIRS: [&str; 14] = [
    ".git",
    "node_modules",
    "target",
    ".claude",
    ".worktrees",
    ".crafts-src",
    "dist",
    "build",
    "coverage",
    ".next",
    ".turbo",
    ".cache",
    "vendor",
    "out",
];

/// File extensions whose relative imports the organiser can read and rewrite.
pub const ORGANISE_CODE_EXTS: [&str; 8] = ["ts", "tsx", "js", "jsx", "mjs", "cjs", "mts", "cts"];

/// The commit message of a successful apply (one local commit on the current branch).
pub const ORGANISE_COMMIT_MESSAGE: &str = "refactor: organise modules per mattpo-mode";

/// A folder with at least this many code files directly inside it is a flat dump candidate.
const FLAT_DUMP_MIN: usize = 10;
/// A name group inside a flat dump needs this many non-test files to become its own module.
const GROUP_MIN: usize = 3;
/// A folder needs this many code files before a generic helper in it is moved into `core/`.
const CORE_MIN: usize = 6;

const GENERIC_STEMS: [&str; 7] = [
    "helper", "helpers", "utils", "util", "misc", "common", "shared",
];
const NO_GROUP_STEMS: [&str; 16] = [
    "index",
    "main",
    "app",
    "use",
    "types",
    "type",
    "utils",
    "util",
    "helpers",
    "helper",
    "constants",
    "config",
    "styles",
    "style",
    "setup",
    "vite",
];

/// One structural issue the audit found. `text` may hold `` `code` `` spans.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OrganiseFinding {
    /// `detached_tests`, `flat_dump`, `generic_helpers`, `shallow_wrappers` or `cycle_leaks`.
    pub kind: String,
    pub text: String,
    pub count: u32,
}

/// One proposed move: a tracked file, where it goes, why, how many import specifiers change.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OrganiseMove {
    pub from: String,
    pub to: String,
    pub reason: String,
    /// `test` (co-locate), `group` (flat dump into a module) or `core` (generic helper).
    pub kind: String,
    /// Import specifiers in the folder that the move rewrites.
    pub imports: u32,
    /// `low`, `med` or `high`.
    pub risk: String,
}

/// One line of the Before or After tree.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OrganiseTreeEntry {
    pub path: String,
    pub tag: String,
    /// `keep`, `move` (Before) or `new` (After).
    pub mark: String,
}

/// The test/build gate the folder declares, shown read-only before approval.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OrganiseGate {
    /// Commands in run order, e.g. `npm test`, `npm run build`, `cargo test`.
    pub commands: Vec<String>,
    /// Where each came from, e.g. `package.json scripts.test`.
    pub sources: Vec<String>,
}

/// The folder's git state as the plan saw it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OrganiseGit {
    pub repo: bool,
    pub branch: String,
    /// Short and full base commit (HEAD when scanned); empty without commits.
    pub base: String,
    pub base_full: String,
    pub clean: bool,
    /// Changed or untracked paths (`git status --porcelain`).
    pub dirty: u32,
    #[ts(type = "number")]
    pub ahead: i64,
    pub upstream: String,
}

/// The three summary tiles of the clean state.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OrganiseTiles {
    pub shallow_wrappers: u32,
    pub cycle_leaks: u32,
    /// Percent of source folders with a test beside their code.
    pub colocated_pct: u32,
}

/// Answer of `POST /api/links/{id}/organise/scan`: read-only, nothing on disk changes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OrganiseScan {
    pub score: u32,
    /// `Enterprise-clean`, `Fair structure` or `Needs structure`.
    pub verdict: String,
    pub findings: Vec<OrganiseFinding>,
    pub moves: Vec<OrganiseMove>,
    pub before: Vec<OrganiseTreeEntry>,
    pub after: Vec<OrganiseTreeEntry>,
    pub before_note: String,
    pub after_note: String,
    pub imports_total: u32,
    pub files_scanned: u32,
    pub tiles: OrganiseTiles,
    pub gate: OrganiseGate,
    pub git: OrganiseGit,
}

/// One move the owner approved (a subset of the scan's moves, unchanged).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OrganiseMoveRef {
    pub from: String,
    pub to: String,
}

/// Body of `POST /api/links/{id}/organise/apply`: the approved subset and the base commit the
/// plan was made on. A different HEAD, a dirty tree or a move not in the current plan is refused.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OrganiseApplyRequest {
    pub base: String,
    pub moves: Vec<OrganiseMoveRef>,
}

/// Body of `POST /api/links/{id}/organise/revert`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OrganiseRevertRequest {
    pub commit: String,
}

/// One of the four apply steps.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OrganiseStep {
    pub name: String,
    /// `queued`, `run`, `done` or `fail`.
    pub state: String,
    pub detail: String,
}

/// An apply run, polled with `GET /api/links/{id}/organise/apply`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OrganiseJob {
    /// `running`, `done`, `failed` or `cancelled`.
    pub state: String,
    /// The step running now or last run, 1 to 4.
    pub step: u32,
    pub steps: Vec<OrganiseStep>,
    pub log: Vec<String>,
    pub base: String,
    pub base_full: String,
    pub branch: String,
    /// Short SHA of the local commit, once written.
    pub commit: String,
    pub moves: u32,
    pub imports: u32,
    pub broken: u32,
    pub score_before: u32,
    pub score_after: u32,
    pub gate: Vec<String>,
    /// Each gate command with its exit code and seconds, e.g. `npm test · exit 0 · 3.1 s`.
    pub gate_results: Vec<String>,
    /// The failing command, and the tail of its output.
    pub failed: String,
    pub output: String,
    /// The `from` path of the move the failure output names, if any.
    pub suspect: String,
    #[ts(type = "number")]
    pub elapsed_ms: u64,
    #[ts(type = "number")]
    pub ahead: i64,
    #[ts(type = "number")]
    pub rollback_ms: u64,
    /// Files moved so far (step 1).
    pub moved: u32,
    /// Import specifiers rewritten so far (step 2), and the files they sit in.
    pub imports_done: u32,
    pub files_touched: u32,
    /// The tail of each passing gate command's output, in run order.
    pub gate_outputs: Vec<String>,
    /// A one-line reason a failed run stopped, with `code` spans.
    pub hint: String,
}

/// Answer of `GET /api/links/{id}/organise/diff`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OrganiseDiff {
    pub commit: String,
    pub text: String,
    pub truncated: bool,
}

// ---------------------------------------------------------------------------------------------
// Paths

/// True when a relative path (forward slashes) sits under an excluded folder.
pub fn organise_excluded(rel: &str) -> bool {
    rel.split('/')
        .any(|seg| ORGANISE_EXCLUDED_DIRS.contains(&seg))
}

fn ext_of(path: &str) -> &str {
    let name = file_name(path);
    match name.rfind('.') {
        Some(i) if i > 0 => &name[i + 1..],
        _ => "",
    }
}

fn file_name(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}

fn dir_of(path: &str) -> &str {
    match path.rfind('/') {
        Some(i) => &path[..i],
        None => "",
    }
}

fn join(dir: &str, name: &str) -> String {
    if dir.is_empty() {
        name.to_string()
    } else {
        format!("{dir}/{name}")
    }
}

/// True for a JavaScript or TypeScript file.
pub fn is_code_file(path: &str) -> bool {
    ORGANISE_CODE_EXTS.contains(&ext_of(path))
}

/// True for `x.test.ts`, `x.spec.tsx` and the like.
pub fn is_test_file(path: &str) -> bool {
    let name = file_name(path);
    is_code_file(path) && (name.contains(".test.") || name.contains(".spec."))
}

/// The file name without its extension and without `.test` / `.spec`.
fn stem(path: &str) -> String {
    let name = file_name(path);
    let base = match name.rfind('.') {
        Some(i) if i > 0 => &name[..i],
        _ => name,
    };
    let base = base
        .strip_suffix(".test")
        .or_else(|| base.strip_suffix(".spec"))
        .unwrap_or(base);
    base.to_string()
}

/// The first word of a file stem: `ScheduleTable` -> `schedule`, `table-utils` -> `table`.
fn first_word(stem: &str) -> String {
    let mut out = String::new();
    for (i, c) in stem.chars().enumerate() {
        if c == '-' || c == '_' || c == '.' {
            break;
        }
        if i > 0 && c.is_uppercase() {
            break;
        }
        out.extend(c.to_lowercase());
    }
    out
}

/// Join a relative specifier onto a folder and fold `.` and `..`; `None` if it climbs out.
fn normalise(dir: &str, spec: &str) -> Option<String> {
    let mut parts: Vec<&str> = if dir.is_empty() {
        Vec::new()
    } else {
        dir.split('/').collect()
    };
    for seg in spec.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            s => parts.push(s),
        }
    }
    Some(parts.join("/"))
}

/// A relative specifier from folder `from_dir` to path `to`, always starting `./` or `../`.
fn relative(from_dir: &str, to: &str) -> String {
    let a: Vec<&str> = if from_dir.is_empty() {
        Vec::new()
    } else {
        from_dir.split('/').collect()
    };
    let b: Vec<&str> = if to.is_empty() {
        Vec::new()
    } else {
        to.split('/').collect()
    };
    let mut common = 0;
    while common < a.len() && common < b.len() && a[common] == b[common] {
        common += 1;
    }
    let ups = a.len() - common;
    let rest = b[common..].join("/");
    let mut out = String::new();
    if ups == 0 {
        out.push_str("./");
    } else {
        for _ in 0..ups {
            out.push_str("../");
        }
    }
    out.push_str(&rest);
    if out.ends_with('/') && out.len() > 2 {
        out.pop();
    }
    out
}

// ---------------------------------------------------------------------------------------------
// Imports

/// One relative import specifier in a file: byte range of the text between the quotes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImportSite {
    pub start: usize,
    pub end: usize,
    pub spec: String,
}

const IMPORT_WORDS: [&str; 7] = [
    "from",
    "import",
    "require",
    "mock",
    "resolve",
    "importActual",
    "requireActual",
];

/// Relative specifiers (`./x`, `../y`) used by `import`, `export … from`, `import()`,
/// `require()`, `vi.mock()` / `jest.mock()` and `require.resolve()`. Plain string literals that
/// merely look like paths are not imports and are left alone.
pub fn import_sites(content: &str) -> Vec<ImportSite> {
    let bytes = content.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < bytes.len() {
        let q = bytes[i];
        if q != b'\'' && q != b'"' {
            i += 1;
            continue;
        }
        let start = i + 1;
        let mut j = start;
        while j < bytes.len() && bytes[j] != q && bytes[j] != b'\n' {
            j += 1;
        }
        if j >= bytes.len() || bytes[j] != q {
            i = j + 1;
            continue;
        }
        let spec = &content[start..j];
        if (spec.starts_with("./") || spec.starts_with("../")) && preceded_by_import(bytes, i) {
            out.push(ImportSite {
                start,
                end: j,
                spec: spec.to_string(),
            });
        }
        i = j + 1;
    }
    out
}

fn preceded_by_import(bytes: &[u8], quote: usize) -> bool {
    let mut k = quote;
    while k > 0 && bytes[k - 1].is_ascii_whitespace() {
        k -= 1;
    }
    if k > 0 && bytes[k - 1] == b'(' {
        k -= 1;
        while k > 0 && bytes[k - 1].is_ascii_whitespace() {
            k -= 1;
        }
    }
    let end = k;
    while k > 0 && (bytes[k - 1].is_ascii_alphanumeric() || bytes[k - 1] == b'_') {
        k -= 1;
    }
    let word = std::str::from_utf8(&bytes[k..end]).unwrap_or("");
    IMPORT_WORDS.contains(&word)
}

/// How a specifier reached its file, so the rewrite keeps the same style.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ImportStyle {
    /// `./x.ts` names the file exactly.
    Exact,
    /// `./x` with the extension left off.
    NoExt,
    /// `./dir` meaning `./dir/index.*`.
    Index,
    /// `./x.js` naming `x.ts` (TypeScript ESM): keeps the written extension.
    JsForTs(String),
}

/// Resolve a relative specifier written in `importer` against the folder's file set.
pub fn resolve_import(
    files: &BTreeSet<String>,
    importer: &str,
    spec: &str,
) -> Option<(String, ImportStyle)> {
    let joined = normalise(dir_of(importer), spec)?;
    if files.contains(&joined) {
        return Some((joined, ImportStyle::Exact));
    }
    for ext in ORGANISE_CODE_EXTS {
        let p = format!("{joined}.{ext}");
        if files.contains(&p) {
            return Some((p, ImportStyle::NoExt));
        }
    }
    for ext in ORGANISE_CODE_EXTS {
        let p = format!("{joined}/index.{ext}");
        if files.contains(&p) {
            return Some((p, ImportStyle::Index));
        }
    }
    let written = ext_of(&joined).to_string();
    let swaps: &[&str] = match written.as_str() {
        "js" => &["ts", "tsx"],
        "jsx" => &["tsx"],
        "mjs" => &["mts"],
        "cjs" => &["cts"],
        _ => &[],
    };
    let base = joined.strip_suffix(&format!(".{written}"))?;
    for ext in swaps {
        let p = format!("{base}.{ext}");
        if files.contains(&p) {
            return Some((p, ImportStyle::JsForTs(written.clone())));
        }
    }
    None
}

fn strip_ext(path: &str) -> &str {
    let e = ext_of(path);
    if e.is_empty() {
        path
    } else {
        &path[..path.len() - e.len() - 1]
    }
}

fn spec_for(new_importer: &str, target: &str, style: &ImportStyle) -> String {
    let from = dir_of(new_importer);
    match style {
        ImportStyle::Exact => relative(from, target),
        ImportStyle::NoExt => relative(from, strip_ext(target)),
        ImportStyle::Index => relative(from, dir_of(target)),
        ImportStyle::JsForTs(written) => {
            relative(from, &format!("{}.{written}", strip_ext(target)))
        }
    }
}

/// The result of rewriting one file's imports for a set of moves.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Rewrite {
    pub content: String,
    pub changed: u32,
}

/// Rewrite the relative imports of one file (`old_path` before the moves) so they still reach
/// the same files after `moves` (old path -> new path). Specifiers that do not resolve are left
/// exactly as written.
pub fn rewrite_imports(
    files: &BTreeSet<String>,
    old_path: &str,
    content: &str,
    moves: &BTreeMap<String, String>,
) -> Rewrite {
    let new_path = moves.get(old_path).map_or(old_path, String::as_str);
    let mut out = String::with_capacity(content.len());
    let mut last = 0;
    let mut changed = 0;
    for site in import_sites(content) {
        let Some((target, style)) = resolve_import(files, old_path, &site.spec) else {
            continue;
        };
        let new_target = moves.get(&target).map_or(target.as_str(), String::as_str);
        let next = spec_for(new_path, new_target, &style);
        if next != site.spec {
            out.push_str(&content[last..site.start]);
            out.push_str(&next);
            last = site.end;
            changed += 1;
        }
    }
    out.push_str(&content[last..]);
    Rewrite {
        content: out,
        changed,
    }
}

/// Relative imports that do not resolve to a file in `files`.
pub fn unresolved_imports(files: &BTreeSet<String>, contents: &BTreeMap<String, String>) -> u32 {
    let mut n = 0;
    for (path, content) in contents {
        for site in import_sites(content) {
            if resolve_import(files, path, &site.spec).is_none() {
                n += 1;
            }
        }
    }
    n
}

// ---------------------------------------------------------------------------------------------
// Gate

/// The test/build gate from the root `package.json` scripts and a root `Cargo.toml`.
pub fn detect_gate(package_json: Option<&str>, has_cargo_toml: bool) -> OrganiseGate {
    let mut gate = OrganiseGate {
        commands: Vec::new(),
        sources: Vec::new(),
    };
    if let Some(text) = package_json
        && let Ok(value) = serde_json::from_str::<serde_json::Value>(text)
        && let Some(scripts) = value.get("scripts").and_then(|s| s.as_object())
    {
        let test = scripts.get("test").and_then(|t| t.as_str()).unwrap_or("");
        if !test.trim().is_empty() && !test.contains("no test specified") {
            gate.commands.push("npm test".into());
            gate.sources.push("package.json scripts.test".into());
        }
        if scripts
            .get("build")
            .and_then(|t| t.as_str())
            .is_some_and(|b| !b.trim().is_empty())
        {
            gate.commands.push("npm run build".into());
            gate.sources.push("package.json scripts.build".into());
        }
    }
    if has_cargo_toml {
        gate.commands.push("cargo test".into());
        gate.sources.push("Cargo.toml".into());
    }
    gate
}

// ---------------------------------------------------------------------------------------------
// Audit and plan

/// What the server read: every file path (forward slashes, excluded folders already removed),
/// the text of the code files, and which paths git tracks (only those can move).
#[derive(Debug, Clone, Default)]
pub struct OrganiseInput {
    pub files: BTreeSet<String>,
    pub contents: BTreeMap<String, String>,
    pub tracked: BTreeSet<String>,
}

fn risk_for(imports: u32, config_hit: bool) -> &'static str {
    if config_hit || imports > 15 {
        "high"
    } else if imports > 5 {
        "med"
    } else {
        "low"
    }
}

/// The audit and the move plan. `gate` and `git` are filled by the caller.
pub fn plan_organise(input: &OrganiseInput) -> OrganiseScan {
    let code: Vec<&String> = input
        .files
        .iter()
        .filter(|p| is_code_file(p) && !organise_excluded(p))
        .collect();
    let mut taken: BTreeSet<String> = BTreeSet::new();
    let mut targets: BTreeSet<String> = BTreeSet::new();
    let mut moves: Vec<OrganiseMove> = Vec::new();
    let movable = |p: &str| input.tracked.contains(p);

    let mut push_move = |from: &str,
                         to: String,
                         reason: String,
                         kind: &str,
                         taken: &mut BTreeSet<String>,
                         targets: &mut BTreeSet<String>| {
        if input.files.contains(&to) || targets.contains(&to) || taken.contains(from) {
            return;
        }
        taken.insert(from.to_string());
        targets.insert(to.clone());
        moves.push(OrganiseMove {
            from: from.to_string(),
            to,
            reason,
            kind: kind.to_string(),
            imports: 0,
            risk: String::new(),
        });
    };

    // A. Tests detached in a top-level tests/ folder go beside the one source file they cover.
    let mut detached = 0u32;
    let sources_by_stem: BTreeMap<String, Vec<&String>> = {
        let mut m: BTreeMap<String, Vec<&String>> = BTreeMap::new();
        for p in &code {
            if !is_test_file(p) && p.split('/').any(|s| s == "src") {
                m.entry(stem(p).to_lowercase()).or_default().push(p);
            }
        }
        m
    };
    for p in &code {
        if !is_test_file(p) {
            continue;
        }
        let segs: Vec<&str> = p.split('/').collect();
        let in_tests = segs
            .iter()
            .take(segs.len().saturating_sub(1))
            .any(|s| *s == "tests" || *s == "test")
            && !segs.contains(&"src");
        if !in_tests || segs.contains(&"e2e") {
            continue;
        }
        let content = input.contents.get(*p).map_or("", String::as_str);
        if content.contains("@playwright/test") {
            continue;
        }
        detached += 1;
        if let Some(list) = sources_by_stem.get(&stem(p).to_lowercase())
            && list.len() == 1
            && movable(p)
        {
            let to = join(dir_of(list[0]), file_name(p));
            push_move(
                p,
                to,
                "Co-locate test with module contract".into(),
                "test",
                &mut taken,
                &mut targets,
            );
        }
    }

    // Folder -> code files directly inside it.
    let mut by_dir: BTreeMap<&str, Vec<&String>> = BTreeMap::new();
    for p in &code {
        by_dir.entry(dir_of(p)).or_default().push(p);
    }

    // B. A flat dump: one folder with many files; a name group of 3+ becomes its own module.
    let mut flat_dirs = 0u32;
    for (dir, list) in &by_dir {
        let non_test = list.iter().filter(|p| !is_test_file(p)).count();
        if non_test < FLAT_DUMP_MIN {
            continue;
        }
        flat_dirs += 1;
        let mut groups: BTreeMap<String, Vec<&String>> = BTreeMap::new();
        for p in list {
            let w = first_word(&stem(p));
            if w.len() < 3 || NO_GROUP_STEMS.contains(&w.as_str()) {
                continue;
            }
            groups.entry(w).or_default().push(p);
        }
        for (word, members) in groups {
            if members.iter().filter(|p| !is_test_file(p)).count() < GROUP_MIN {
                continue;
            }
            let sub = join(dir, &word);
            if input
                .files
                .iter()
                .any(|f| f.starts_with(&format!("{sub}/")))
            {
                continue;
            }
            for p in members {
                if !movable(p) || file_name(p).starts_with("index.") {
                    continue;
                }
                push_move(
                    p,
                    join(&sub, file_name(p)),
                    format!("Group {word} files into one module"),
                    "group",
                    &mut taken,
                    &mut targets,
                );
            }
        }
    }

    // C. Generic helpers loose in a busy folder move into its shared core/.
    let mut generic = 0u32;
    for (dir, list) in &by_dir {
        let last = file_name(dir);
        if ["core", "lib", "utils", "shared", "common"].contains(&last) {
            continue;
        }
        let busy = list.iter().filter(|p| !is_test_file(p)).count() >= CORE_MIN;
        for p in list {
            if is_test_file(p) || !GENERIC_STEMS.contains(&stem(p).to_lowercase().as_str()) {
                continue;
            }
            generic += 1;
            if busy && movable(p) {
                push_move(
                    p,
                    join(&join(dir, "core"), file_name(p)),
                    "Move generic helper into shared core".into(),
                    "core",
                    &mut taken,
                    &mut targets,
                );
            }
        }
    }

    // Import impact per move.
    let map: BTreeMap<String, String> = moves
        .iter()
        .map(|m| (m.from.clone(), m.to.clone()))
        .collect();
    let mut impact: BTreeMap<String, u32> = BTreeMap::new();
    let mut imports_total = 0u32;
    for (path, content) in &input.contents {
        for site in import_sites(content) {
            let Some((target, style)) = resolve_import(&input.files, path, &site.spec) else {
                continue;
            };
            let owner = if map.contains_key(path) {
                Some(path.clone())
            } else if map.contains_key(&target) {
                Some(target.clone())
            } else {
                None
            };
            if let Some(owner) = owner {
                let new_path = map.get(path).map_or(path.as_str(), String::as_str);
                let new_target = map.get(&target).map_or(target.as_str(), String::as_str);
                if spec_for(new_path, new_target, &style) != site.spec {
                    *impact.entry(owner).or_default() += 1;
                    imports_total += 1;
                }
            }
        }
    }
    let configs: Vec<&String> = input
        .contents
        .iter()
        .filter(|(p, _)| !is_code_file(p))
        .map(|(_, c)| c)
        .collect();
    for m in &mut moves {
        m.imports = impact.get(&m.from).copied().unwrap_or(0);
        let hit = configs.iter().any(|c| c.contains(&m.from));
        m.risk = risk_for(m.imports, hit).to_string();
    }

    // Shallow wrappers: files that only re-export, or hold almost no code.
    let mut shallow = 0u32;
    for p in &code {
        if is_test_file(p) {
            continue;
        }
        let Some(c) = input.contents.get(*p) else {
            continue;
        };
        let lines: Vec<&str> = c
            .lines()
            .map(str::trim)
            .filter(|l| {
                !l.is_empty() && !l.starts_with("//") && !l.starts_with("/*") && !l.starts_with('*')
            })
            .collect();
        let reexport_only = !lines.is_empty()
            && lines
                .iter()
                .all(|l| l.starts_with("export ") && l.contains(" from "));
        if reexport_only && !file_name(p).starts_with("index.") {
            shallow += 1;
        }
    }

    // Cycle leaks: two sibling module folders that import each other.
    let mut edges: BTreeSet<(String, String)> = BTreeSet::new();
    for (path, content) in &input.contents {
        let a = dir_of(path);
        for site in import_sites(content) {
            if let Some((t, _)) = resolve_import(&input.files, path, &site.spec) {
                let b = dir_of(&t);
                if a != b && dir_of(a) == dir_of(b) && !a.is_empty() && !b.is_empty() {
                    edges.insert((a.to_string(), b.to_string()));
                }
            }
        }
    }
    let cycles = edges
        .iter()
        .filter(|(a, b)| a < b && edges.contains(&(b.clone(), a.clone())))
        .count() as u32;

    // Co-located tests: source folders with a test beside their code.
    let mut src_dirs = 0u32;
    let mut covered = 0u32;
    for list in by_dir.values() {
        if list.iter().any(|p| !is_test_file(p)) {
            src_dirs += 1;
            if list.iter().any(|p| is_test_file(p)) {
                covered += 1;
            }
        }
    }
    let colocated_pct = (covered * 100).checked_div(src_dirs).unwrap_or(100);

    // Score.
    let mut penalty = 0u32;
    penalty += (detached * 4).min(24);
    penalty += (flat_dirs * 10).min(20);
    penalty += (generic * 5).min(15);
    penalty += (shallow * 3).min(15);
    penalty += (cycles * 5).min(15);
    if colocated_pct < 50 {
        penalty += ((50 - colocated_pct) / 5).min(10);
    }
    let score = 100u32.saturating_sub(penalty);
    let verdict = if score >= 90 {
        "Enterprise-clean"
    } else if score >= 70 {
        "Fair structure"
    } else {
        "Needs structure"
    };

    let mut findings = Vec::new();
    let mut add = |kind: &str, count: u32, text: String| {
        if count > 0 {
            findings.push(OrganiseFinding {
                kind: kind.into(),
                text,
                count,
            });
        }
    };
    let plural = |n: u32, one: &str, many: &str| {
        if n == 1 {
            format!("1 {one}")
        } else {
            format!("{n} {many}")
        }
    };
    add(
        "shallow_wrappers",
        shallow,
        format!(
            "{} that only re-export",
            plural(shallow, "shallow wrapper file", "shallow wrapper files")
        ),
    );
    add(
        "flat_dump",
        flat_dirs,
        format!(
            "{} with {FLAT_DUMP_MIN}+ loose files",
            plural(flat_dirs, "flat folder", "flat folders")
        ),
    );
    add(
        "detached_tests",
        detached,
        format!(
            "{} detached from their modules in `tests/`",
            plural(detached, "test", "tests")
        ),
    );
    add(
        "generic_helpers",
        generic,
        format!(
            "{} (`helper`, `utils`) loose in busy folders",
            plural(generic, "generic helper", "generic helpers")
        ),
    );
    add(
        "cycle_leaks",
        cycles,
        format!(
            "{} between sibling modules",
            plural(cycles, "import cycle", "import cycles")
        ),
    );

    // Trees.
    let mut before: Vec<OrganiseTreeEntry> = Vec::new();
    let mut after: Vec<OrganiseTreeEntry> = Vec::new();
    let entry = code.iter().find(|p| {
        let s = stem(p);
        (s == "app" || s == "main" || s == "index") && dir_of(p).ends_with("src")
    });
    if let Some(e) = entry {
        let keep = OrganiseTreeEntry {
            path: (*e).clone(),
            tag: "entry".into(),
            mark: "keep".into(),
        };
        before.push(keep.clone());
        after.push(keep);
    }
    for m in &moves {
        let (b, a) = match m.kind.as_str() {
            "test" => ("co-locate", "co-located"),
            "core" => ("collapse", "shared core"),
            _ => ("move", "feature"),
        };
        before.push(OrganiseTreeEntry {
            path: m.from.clone(),
            tag: b.into(),
            mark: "move".into(),
        });
        after.push(OrganiseTreeEntry {
            path: m.to.clone(),
            tag: a.into(),
            mark: "new".into(),
        });
    }
    let from_dirs: BTreeSet<&str> = moves.iter().map(|m| dir_of(&m.from)).collect();
    let to_dirs: BTreeSet<&str> = moves.iter().map(|m| dir_of(&m.to)).collect();
    let before_note = if moves.is_empty() {
        "nothing to move".to_string()
    } else {
        format!(
            "{} · {}",
            plural(from_dirs.len() as u32, "folder", "folders"),
            plural(moves.len() as u32, "file", "files")
        )
    };
    let after_note = if moves.is_empty() {
        "unchanged".to_string()
    } else {
        plural(to_dirs.len() as u32, "cohesive module", "cohesive modules")
    };

    OrganiseScan {
        score,
        verdict: verdict.into(),
        findings,
        moves,
        before,
        after,
        before_note,
        after_note,
        imports_total,
        files_scanned: code.len() as u32,
        tiles: OrganiseTiles {
            shallow_wrappers: shallow,
            cycle_leaks: cycles,
            colocated_pct,
        },
        gate: OrganiseGate {
            commands: Vec::new(),
            sources: Vec::new(),
        },
        git: OrganiseGit {
            repo: false,
            branch: String::new(),
            base: String::new(),
            base_full: String::new(),
            clean: false,
            dirty: 0,
            ahead: 0,
            upstream: String::new(),
        },
    }
}

/// The `from` of the first approved move that the failure output names (path or file name).
pub fn suspect_move(output: &str, moves: &[OrganiseMoveRef]) -> Option<String> {
    for m in moves {
        if output.contains(&m.from) {
            return Some(m.from.clone());
        }
    }
    for m in moves {
        let s = stem(&m.from);
        if s.len() >= 3
            && (output.contains(&format!("/{s}'"))
                || output.contains(&format!("/{s}\""))
                || output.contains(file_name(&m.from)))
        {
            return Some(m.from.clone());
        }
    }
    None
}

/// True for a 7 to 40 character hex commit id.
pub fn is_commit_id(s: &str) -> bool {
    (7..=40).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_hexdigit())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn set(paths: &[&str]) -> BTreeSet<String> {
        paths.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn excluded_folders_are_skipped() {
        assert!(organise_excluded("node_modules/x/index.js"));
        assert!(organise_excluded(".claude/worktrees/a/src/x.ts"));
        assert!(organise_excluded("crates/x/target/debug/y.js"));
        assert!(organise_excluded(".git/HEAD"));
        assert!(!organise_excluded("src/targets.ts"));
    }

    #[test]
    fn finds_relative_import_sites_only() {
        let src = "import a from './a';\nexport * from \"../b.js\";\nconst c = require('./c');\nconst d = await import('./d');\nvi.mock('./e');\nconst s = './not-an-import';\nimport x from 'react';\n";
        let specs: Vec<String> = import_sites(src).into_iter().map(|s| s.spec).collect();
        assert_eq!(specs, vec!["./a", "../b.js", "./c", "./d", "./e"]);
    }

    #[test]
    fn relative_paths_are_well_formed() {
        assert_eq!(
            relative("src/features/schedule", "src/core/format"),
            "../../core/format"
        );
        assert_eq!(relative("src", "src/table"), "./table");
        assert_eq!(relative("", "src/a.ts"), "./src/a.ts");
        assert_eq!(relative("tests", "src/a"), "../src/a");
    }

    #[test]
    fn resolves_ext_index_and_js_for_ts() {
        let files = set(&["src/a.ts", "src/lib/index.ts", "src/b.tsx"]);
        assert_eq!(
            resolve_import(&files, "src/x.ts", "./a"),
            Some(("src/a.ts".into(), ImportStyle::NoExt))
        );
        assert_eq!(
            resolve_import(&files, "src/x.ts", "./lib"),
            Some(("src/lib/index.ts".into(), ImportStyle::Index))
        );
        assert_eq!(
            resolve_import(&files, "src/x.ts", "./b.js"),
            Some(("src/b.tsx".into(), ImportStyle::JsForTs("js".into())))
        );
        assert_eq!(resolve_import(&files, "src/x.ts", "./missing"), None);
        assert_eq!(resolve_import(&files, "src/x.ts", "../../../out"), None);
    }

    #[test]
    fn rewrite_follows_both_importer_and_target_moves() {
        let files = set(&["src/app.ts", "src/helper.ts", "tests/app.test.ts"]);
        let moves: BTreeMap<String, String> = [
            (
                "src/helper.ts".to_string(),
                "src/core/helper.ts".to_string(),
            ),
            (
                "tests/app.test.ts".to_string(),
                "src/app.test.ts".to_string(),
            ),
        ]
        .into_iter()
        .collect();
        let app = "import { f } from './helper';\nimport React from 'react';\n";
        let r = rewrite_imports(&files, "src/app.ts", app, &moves);
        assert_eq!(r.changed, 1);
        assert_eq!(
            r.content,
            "import { f } from './core/helper';\nimport React from 'react';\n"
        );
        let test = "import { run } from '../src/app.js';\nimport { f } from \"../src/helper\";\n";
        let r = rewrite_imports(&files, "tests/app.test.ts", test, &moves);
        assert_eq!(r.changed, 2);
        assert_eq!(
            r.content,
            "import { run } from './app.js';\nimport { f } from \"./core/helper\";\n"
        );
        let helper = "export const f = () => 1;\n";
        assert_eq!(
            rewrite_imports(&files, "src/helper.ts", helper, &moves).changed,
            0
        );
    }

    #[test]
    fn gate_is_detected_from_package_json_and_cargo() {
        let g = detect_gate(
            Some(r#"{"scripts":{"test":"vitest run","build":"vite build"}}"#),
            true,
        );
        assert_eq!(g.commands, vec!["npm test", "npm run build", "cargo test"]);
        let none = detect_gate(
            Some(r#"{"scripts":{"test":"echo \"Error: no test specified\" && exit 1"}}"#),
            false,
        );
        assert!(none.commands.is_empty());
        assert!(detect_gate(None, false).commands.is_empty());
    }

    fn input(files: &[(&str, &str)]) -> OrganiseInput {
        let mut i = OrganiseInput::default();
        for (p, c) in files {
            i.files.insert(p.to_string());
            i.tracked.insert(p.to_string());
            i.contents.insert(p.to_string(), c.to_string());
        }
        i
    }

    #[test]
    fn plan_co_locates_detached_tests_and_counts_imports() {
        let i = input(&[
            ("src/table.mjs", "export const t = 1;\n"),
            ("src/app.mjs", "import { t } from './table.mjs';\n"),
            (
                "tests/table.test.mjs",
                "import { t } from '../src/table.mjs';\n",
            ),
        ]);
        let scan = plan_organise(&i);
        assert_eq!(scan.moves.len(), 1);
        let m = &scan.moves[0];
        assert_eq!(
            (m.from.as_str(), m.to.as_str(), m.kind.as_str()),
            ("tests/table.test.mjs", "src/table.test.mjs", "test")
        );
        assert_eq!(m.imports, 1);
        assert_eq!(m.risk, "low");
        assert_eq!(scan.imports_total, 1);
        assert!(scan.score < 100);
        assert!(scan.findings.iter().any(|f| f.kind == "detached_tests"));
    }

    #[test]
    fn plan_groups_a_flat_dump_and_moves_generic_helpers() {
        let mut files: Vec<(String, String)> = Vec::new();
        for n in ["Alpha", "Beta", "Gamma", "Delta", "Omega", "Sigma"] {
            files.push((format!("src/{n}.tsx"), "export const x = 1;\n".into()));
        }
        files.push((
            "src/Table.tsx".into(),
            "import { a } from './table-utils';\n".into(),
        ));
        files.push(("src/TableRow.tsx".into(), "export const r = 1;\n".into()));
        files.push(("src/table-utils.ts".into(), "export const a = 1;\n".into()));
        files.push(("src/helper.ts".into(), "export const h = 1;\n".into()));
        files.push((
            "src/main.tsx".into(),
            "import { h } from './helper';\nimport { r } from './TableRow';\n".into(),
        ));
        let refs: Vec<(&str, &str)> = files
            .iter()
            .map(|(a, b)| (a.as_str(), b.as_str()))
            .collect();
        let scan = plan_organise(&input(&refs));
        let tos: BTreeMap<&str, &str> = scan
            .moves
            .iter()
            .map(|m| (m.from.as_str(), m.to.as_str()))
            .collect();
        assert_eq!(tos.get("src/Table.tsx"), Some(&"src/table/Table.tsx"));
        assert_eq!(tos.get("src/TableRow.tsx"), Some(&"src/table/TableRow.tsx"));
        assert_eq!(
            tos.get("src/table-utils.ts"),
            Some(&"src/table/table-utils.ts")
        );
        assert_eq!(tos.get("src/helper.ts"), Some(&"src/core/helper.ts"));
        assert!(!tos.contains_key("src/main.tsx"));
        assert!(scan.findings.iter().any(|f| f.kind == "flat_dump"));
    }

    #[test]
    fn untracked_files_never_move_and_a_clean_tree_has_no_moves() {
        let mut i = input(&[
            ("src/table.ts", "export const t = 1;\n"),
            ("src/table.test.ts", "import { t } from './table';\n"),
        ]);
        let scan = plan_organise(&i);
        assert!(scan.moves.is_empty());
        assert!(scan.score >= 90, "score {}", scan.score);
        assert_eq!(scan.tiles.colocated_pct, 100);
        i.files.insert("tests/table.test.ts".into());
        i.contents
            .insert("tests/table.test.ts".into(), String::new());
        // Two candidates for one stem: still no move for an untracked test.
        assert!(plan_organise(&i).moves.is_empty());
    }

    #[test]
    fn unresolved_count_and_suspect() {
        let files = set(&["src/a.ts"]);
        let contents: BTreeMap<String, String> = [(
            "src/a.ts".to_string(),
            "import x from './gone';\n".to_string(),
        )]
        .into_iter()
        .collect();
        assert_eq!(unresolved_imports(&files, &contents), 1);
        let moves = vec![OrganiseMoveRef {
            from: "src/table-utils.ts".into(),
            to: "src/table/table-utils.ts".into(),
        }];
        assert_eq!(
            suspect_move("Error: Cannot find module '../table-utils'", &moves),
            Some("src/table-utils.ts".into())
        );
        assert_eq!(suspect_move("all good", &moves), None);
        assert!(is_commit_id("9a3c12e"));
        assert!(!is_commit_id("HEAD~1"));
    }
}
