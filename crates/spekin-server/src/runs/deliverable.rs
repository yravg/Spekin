//! The end-of-run deliverable check of OpenDesign's daemon: which one file a finished run
//! delivers, and whether it is really there (card OD-B13). Ports `validateRunDeliverable`,
//! `validateProjectDeliverable` and `inferBaselineHtmlEntry`
//! (apps/daemon/src/run-deliverable-validation.ts), `validateChatRunDeliverable` and
//! `runTouchedArtifactPaths` (apps/daemon/src/runtimes/chat-run-records.ts:75-98, 120-136),
//! `findTouchedLinkedPage` (apps/daemon/src/artifacts/linked-page-delivery.ts) and what they read of
//! `resolveProjectDir` and `listFiles` (apps/daemon/src/projects.ts:87-164; the listing itself is
//! [`crate::files::disk::list`]).
//!
//! The result feeds the daemon's syntax finalizer (`finalizeSuccessfulRunDeliverable`,
//! artifacts/successful-run-deliverable-finalization.ts:50-83, which checks
//! `linkedPage ?? entryFile` when the result is valid); that Babel-based check is not ported here.
//!
//! Golden cases come from the compiled daemon: `tools/parity/deliverable-golden.mjs`.

use std::collections::HashSet;
use std::fs;
use std::io::Read as _;
use std::path::Path;

use reqwest::Url;

use super::js::Js;

/// `RunDeliverableValidation` (run-deliverable-validation.ts:15-23).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Validation {
    Valid,
    NotSucceeded,
    NoArtifact,
    ProjectMissing,
    EntryMissing,
    EntryNotTouched,
    EntryUnreadable,
    TypeMismatch,
}

impl Validation {
    /// The wire string.
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Validation::Valid => "valid",
            Validation::NotSucceeded => "not_succeeded",
            Validation::NoArtifact => "no_artifact",
            Validation::ProjectMissing => "project_missing",
            Validation::EntryMissing => "entry_missing",
            Validation::EntryNotTouched => "entry_not_touched",
            Validation::EntryUnreadable => "entry_unreadable",
            Validation::TypeMismatch => "type_mismatch",
        }
    }
}

/// `RunDeliverableValidationResult` (run-deliverable-validation.ts:25-32).
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Deliverable {
    validation: Validation,
    entry_file: Option<String>,
    artifact_kind: Option<String>,
    linked_page: Option<String>,
}

impl Deliverable {
    fn bare(validation: Validation) -> Deliverable {
        Deliverable {
            validation,
            entry_file: None,
            artifact_kind: None,
            linked_page: None,
        }
    }

    fn with_facts(validation: Validation, file: &ListedFile) -> Deliverable {
        Deliverable {
            validation,
            entry_file: Some(file.path.clone()),
            artifact_kind: Some(file.kind.clone()),
            linked_page: None,
        }
    }

    pub(crate) fn valid(&self) -> bool {
        self.validation == Validation::Valid
    }

    pub(crate) fn validation(&self) -> Validation {
        self.validation
    }

    /// The canonical entry, project-relative with `/`.
    pub(crate) fn entry_file(&self) -> Option<&str> {
        self.entry_file.as_deref()
    }

    /// The entry's `ProjectFileKind` (`html`, `image`, `text`, ...).
    pub(crate) fn artifact_kind(&self) -> Option<&str> {
        self.artifact_kind.as_deref()
    }

    /// The touched page reached by links from an untouched prototype entry: the syntax check's
    /// input, while the entry stays the canonical one.
    pub(crate) fn linked_page(&self) -> Option<&str> {
        self.linked_page.as_deref()
    }

    /// The result as the daemon builds it: `{valid, validation, entryFile?, artifactKind?,
    /// linkedPage?}` in that key order.
    #[cfg_attr(not(test), allow(dead_code))] // Read by the golden test; not wired yet.
    pub(crate) fn to_js(&self) -> Js {
        let mut out = Js::obj()
            .with("valid", self.valid())
            .with("validation", self.validation.as_str());
        if let Some(entry) = &self.entry_file {
            out.set("entryFile", Js::from(entry.as_str()));
        }
        if let Some(kind) = &self.artifact_kind {
            out.set("artifactKind", Js::from(kind.as_str()));
        }
        if let Some(page) = &self.linked_page {
            out.set("linkedPage", Js::from(page.as_str()));
        }
        out
    }
}

/// `ValidateRunDeliverableInput` (run-deliverable-validation.ts:34-49). `touched_paths: None` is
/// the daemon's `undefined` (no reliable per-file diff); `Some(&[])` is an empty list, which the
/// daemon reads as "nothing touched".
#[derive(Debug, Clone, Copy)]
pub(crate) struct DeliverableInput<'a> {
    pub(crate) projects_root: &'a Path,
    pub(crate) project_id: Option<&'a str>,
    pub(crate) project_metadata: Option<&'a Js>,
    /// `ChatRunStatus`: queued, running, succeeded, failed or canceled.
    pub(crate) run_status: &'a str,
    pub(crate) artifact_count: f64,
    pub(crate) touched_paths: Option<&'a [String]>,
    pub(crate) baseline_entry_file: Option<&'a str>,
    pub(crate) allow_independent_output: bool,
    pub(crate) allow_multiple_output_candidates: bool,
}

/// The inputs of `validateChatRunDeliverable` (runtimes/chat-run-records.ts:75-98). The daemon
/// reads the project row itself (`getProject(db, run.projectId)`); here the caller passes that
/// row's parsed metadata: `None` when there is no row, no `metadata_json` or it does not parse.
#[derive(Debug, Clone, Copy)]
pub(crate) struct ChatRunDeliverableInput<'a> {
    pub(crate) projects_root: &'a Path,
    pub(crate) project_id: Option<&'a str>,
    pub(crate) record_metadata: Option<&'a Js>,
    pub(crate) run_project_metadata: Option<&'a Js>,
    pub(crate) run_status: &'a str,
    pub(crate) artifact_count: f64,
    pub(crate) touched_paths: Option<&'a [String]>,
}

/// `validateChatRunDeliverable` (runtimes/chat-run-records.ts:75-98): the project row's metadata,
/// else the run's, and never a baseline entry or independent output.
pub(crate) fn validate_chat_run_deliverable(input: &ChatRunDeliverableInput) -> Deliverable {
    let metadata = present(input.record_metadata).or(present(input.run_project_metadata));
    validate_run_deliverable(&DeliverableInput {
        projects_root: input.projects_root,
        project_id: input.project_id,
        project_metadata: metadata,
        run_status: input.run_status,
        artifact_count: input.artifact_count,
        touched_paths: input.touched_paths,
        baseline_entry_file: None,
        allow_independent_output: false,
        allow_multiple_output_candidates: false,
    })
}

/// `validateRunDeliverable` (run-deliverable-validation.ts:224-254): resolve and verify the one
/// canonical file a run delivers. With `allow_independent_output` and touched paths, a run whose
/// project entry is missing, untouched or of the wrong kind may instead deliver a file it wrote
/// itself; with `allow_multiple_output_candidates` every distinct touched path must then pass, and
/// the first in sorted order is the answer.
pub(crate) fn validate_run_deliverable(input: &DeliverableInput) -> Deliverable {
    let primary = resolve_deliverable(input, Scope::Run, false);
    let touched_len = input.touched_paths.map_or(0, <[String]>::len);
    if primary.valid()
        || !input.allow_independent_output
        || touched_len == 0
        || !matches!(
            primary.validation,
            Validation::EntryMissing | Validation::EntryNotTouched | Validation::TypeMismatch
        )
    {
        return primary;
    }
    let independent = resolve_deliverable(input, Scope::Run, true);
    if !input.allow_multiple_output_candidates || touched_len < 2 {
        return independent;
    }
    let mut candidates: Vec<&String> = input.touched_paths.unwrap_or_default().iter().collect();
    candidates.sort();
    candidates.dedup();
    let mut representative: Option<Deliverable> = None;
    for candidate in candidates {
        let one = DeliverableInput {
            touched_paths: Some(std::slice::from_ref(candidate)),
            ..*input
        };
        let result = resolve_deliverable(&one, Scope::Run, true);
        if !result.valid() {
            return result;
        }
        representative.get_or_insert(result);
    }
    representative.unwrap_or(independent)
}

/// `validateProjectDeliverable` (run-deliverable-validation.ts:208-222): does the project hold a
/// usable canonical deliverable now, whichever run wrote it. Never use it to accept a completion
/// claim.
#[cfg_attr(not(test), allow(dead_code))] // Read by the golden test; not wired yet.
pub(crate) fn validate_project_deliverable(
    projects_root: &Path,
    project_id: Option<&str>,
    project_metadata: Option<&Js>,
) -> Deliverable {
    let input = DeliverableInput {
        projects_root,
        project_id,
        project_metadata,
        run_status: "succeeded",
        artifact_count: 1.0,
        touched_paths: None,
        baseline_entry_file: None,
        allow_independent_output: false,
        allow_multiple_output_candidates: false,
    };
    resolve_deliverable(&input, Scope::Project, false)
}

/// `runTouchedArtifactPaths(run)` (runtimes/chat-run-records.ts:120-136): the run record's
/// `artifactOutcome.diff.touchedPaths`, its non-empty strings; `None` when that is not a list.
#[cfg_attr(not(test), allow(dead_code))] // Read by the golden test; not wired yet.
pub(crate) fn run_touched_artifact_paths(run: &Js) -> Option<Vec<String>> {
    let list = run
        .get("artifactOutcome")
        .and_then(|outcome| outcome.get("diff"))
        .and_then(|diff| diff.get("touchedPaths"))
        .and_then(Js::as_array)?;
    Some(
        list.iter()
            .filter_map(Js::as_str)
            .filter(|path| !path.is_empty())
            .map(str::to_owned)
            .collect(),
    )
}

/// `inferBaselineHtmlEntry(projectRoot, paths)` (run-deliverable-validation.ts:51-56): of the
/// files a project held before a run (absolute paths), `index.html` at the root, else its only
/// root HTML page.
#[cfg_attr(not(test), allow(dead_code))] // Read by the golden test; not wired yet.
pub(crate) fn infer_baseline_html_entry<'p>(
    project_root: &str,
    paths: impl IntoIterator<Item = &'p str>,
) -> Option<String> {
    let root = resolve("", project_root);
    let root_html: Vec<String> = paths
        .into_iter()
        .map(|file| relative(&root, &resolve(&root, file)))
        .filter(|file| !file.contains('/') && is_html_name(file))
        .collect();
    if root_html.iter().any(|file| file == "index.html") {
        Some("index.html".to_owned())
    } else if root_html.len() == 1 {
        root_html.into_iter().next()
    } else {
        None
    }
}

/// `/\.html?$/i`.
#[cfg_attr(not(test), allow(dead_code))] // Read by the golden test; not wired yet.
fn is_html_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.ends_with(".html") || lower.ends_with(".htm")
}

/// `DeliverableValidationScope` (run-deliverable-validation.ts:166-184).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Scope {
    Run,
    #[cfg_attr(not(test), allow(dead_code))] // Read by the golden test; not wired yet.
    Project,
}

/// A file of the project listing: what the check reads of the daemon's `ProjectFile`.
#[derive(Debug, Clone)]
struct ListedFile {
    path: String,
    kind: String,
}

/// `value ?? undefined`: JSON `null` is no value.
fn present(value: Option<&Js>) -> Option<&Js> {
    value.filter(|v| !matches!(v, Js::Null))
}

fn meta_str<'a>(metadata: Option<&'a Js>, key: &str) -> Option<&'a str> {
    metadata.and_then(|m| m.get(key)).and_then(Js::as_str)
}

/// `projectKind(metadata)` (run-deliverable-validation.ts:83-97).
fn project_kind(metadata: Option<&Js>) -> Option<&str> {
    meta_str(metadata, "kind").filter(|kind| {
        matches!(
            *kind,
            "prototype" | "deck" | "template" | "other" | "brand" | "image" | "video" | "audio"
        )
    })
}

/// `acceptedDeliverableKinds(metadata)` with `PROJECT_KIND_FILE_KINDS` and
/// `isHyperFramesProject` (run-deliverable-validation.ts:58-133); `None` accepts any kind.
fn accepted_kinds(metadata: Option<&Js>) -> Option<&'static [&'static str]> {
    let hyperframes = meta_str(metadata, "videoModel") == Some("hyperframes-html")
        || meta_str(metadata, "intent") == Some("hyperframes");
    match project_kind(metadata)? {
        "prototype" | "template" => Some(&["html"]),
        "deck" => Some(&["html", "presentation", "pdf"]),
        "brand" => Some(&["html", "document", "pdf"]),
        "image" => Some(&["image"]),
        "video" if hyperframes => Some(&["video", "html"]),
        "video" => Some(&["video"]),
        "audio" => Some(&["audio"]),
        _ => None,
    }
}

fn accepts(accepted: Option<&[&str]>, kind: &str) -> bool {
    accepted.is_none_or(|kinds| kinds.contains(&kind))
}

/// `String.prototype.trim`: JavaScript's white space and line ends (U+FEFF yes, U+0085 no).
fn js_trim(text: &str) -> &str {
    text.trim_matches(|c: char| {
        matches!(
            c,
            '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'
                ..='\u{200a}'
                    | '\u{2028}'
                    | '\u{2029}'
                    | '\u{202f}'
                    | '\u{205f}'
                    | '\u{3000}'
                    | '\u{feff}'
        )
    })
}

/// `safeRelativeFile(value)` (run-deliverable-validation.ts:70-80).
fn safe_relative_file(value: &str) -> Option<String> {
    let normalized = js_trim(value).replace('\\', "/");
    if normalized.is_empty() || normalized.starts_with('/') {
        return None;
    }
    if normalized
        .split('/')
        .any(|segment| segment.is_empty() || segment == "." || segment == "..")
    {
        return None;
    }
    Some(normalized)
}

/// `isSafeId(id)` (projects.ts:1600-1605).
fn is_safe_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && !id.chars().all(|c| c == '.')
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

/// `resolveProjectDir(projectsRoot, projectId, metadata)` (projects.ts:87-138) with sandbox mode
/// off: an absolute `metadata.baseDir` (an imported folder), else `<projectsRoot>/<projectId>`;
/// `None` where the daemon throws (an unsafe id).
fn resolve_project_dir(
    projects_root: &Path,
    project_id: &str,
    metadata: Option<&Js>,
) -> Option<String> {
    if let Some(base) = meta_str(metadata, "baseDir")
        && base.starts_with('/')
    {
        return Some(normalize_absolute(base));
    }
    if !is_safe_id(project_id) {
        return None;
    }
    Some(join(&projects_root.to_string_lossy(), project_id))
}

/// `path.join(dir, name)` for a plain name.
fn join(dir: &str, name: &str) -> String {
    if dir.is_empty() {
        name.to_owned()
    } else if dir.ends_with('/') {
        format!("{dir}{name}")
    } else {
        format!("{dir}/{name}")
    }
}

/// The lexical form of an absolute POSIX path: no `.`, `..`, repeated or trailing `/`.
fn normalize_absolute(path: &str) -> String {
    let mut segments: Vec<&str> = Vec::new();
    for segment in path.split('/') {
        match segment {
            "" | "." => {}
            ".." => {
                segments.pop();
            }
            other => segments.push(other),
        }
    }
    format!("/{}", segments.join("/"))
}

/// `path.resolve(base, path)` on POSIX; a relative base is taken from the working directory.
fn resolve(base: &str, path: &str) -> String {
    if path.starts_with('/') {
        return normalize_absolute(path);
    }
    let base = if base.starts_with('/') {
        base.to_owned()
    } else {
        let cwd = std::env::current_dir()
            .map(|dir| dir.to_string_lossy().into_owned())
            .unwrap_or_else(|_| "/".to_owned());
        join(&cwd, base)
    };
    normalize_absolute(&join(&base, path))
}

/// `path.relative(from, to)` for two absolute, normalized POSIX paths.
fn relative(from: &str, to: &str) -> String {
    let from: Vec<&str> = from.split('/').filter(|s| !s.is_empty()).collect();
    let to: Vec<&str> = to.split('/').filter(|s| !s.is_empty()).collect();
    let common = from.iter().zip(&to).take_while(|(a, b)| a == b).count();
    let mut parts: Vec<&str> = vec![".."; from.len() - common];
    parts.extend(&to[common..]);
    parts.join("/")
}

/// `listFiles(projectsRoot, projectId, {metadata})` (projects.ts:149-164, 283-323): the files of
/// the folder, without hidden names, links, build folders and `.artifact.json` manifests. `None`
/// where the daemon throws (a folder it cannot read); a missing folder is empty.
fn list_files(dir: &str) -> Option<Vec<ListedFile>> {
    let files = crate::files::disk::list(Path::new(dir), None).ok()?;
    Some(
        files
            .iter()
            .filter_map(|file| {
                Some(ListedFile {
                    path: file.get("path")?.as_str()?.to_owned(),
                    kind: file.get("kind")?.as_str()?.to_owned(),
                })
            })
            .collect(),
    )
}

/// `inferredEntry(files, acceptedKinds)` (run-deliverable-validation.ts:139-158).
fn inferred_entry<'f>(
    files: &[&'f ListedFile],
    accepted: Option<&[&str]>,
) -> Option<&'f ListedFile> {
    if let Some(index) = files.iter().find(|file| file.path == "index.html") {
        return Some(index);
    }
    let root_html: Vec<&'f ListedFile> = files
        .iter()
        .copied()
        .filter(|file| !file.path.contains('/') && file.kind == "html")
        .collect();
    if root_html.len() == 1 {
        return Some(root_html[0]);
    }
    if let Some(kinds) = accepted {
        let compatible: Vec<&'f ListedFile> = files
            .iter()
            .copied()
            .filter(|file| kinds.contains(&file.kind.as_str()))
            .collect();
        if compatible.len() == 1 {
            return Some(compatible[0]);
        }
    }
    if files.len() == 1 {
        Some(files[0])
    } else {
        None
    }
}

/// `resolveDeliverable(input)` (run-deliverable-validation.ts:256-368).
fn resolve_deliverable(input: &DeliverableInput, scope: Scope, independent: bool) -> Deliverable {
    let run_scoped = scope == Scope::Run;
    if run_scoped && input.run_status != "succeeded" {
        return Deliverable::bare(Validation::NotSucceeded);
    }
    if run_scoped && (!input.artifact_count.is_finite() || input.artifact_count <= 0.0) {
        return Deliverable::bare(Validation::NoArtifact);
    }
    let Some(project_id) = input.project_id.filter(|id| !id.is_empty()) else {
        return Deliverable::bare(Validation::ProjectMissing);
    };
    let metadata = present(input.project_metadata);
    let Some(project_root) = resolve_project_dir(input.projects_root, project_id, metadata) else {
        return Deliverable::bare(Validation::ProjectMissing);
    };
    let Some(all_files) = list_files(&project_root) else {
        return Deliverable::bare(Validation::ProjectMissing);
    };

    let resolved_root = resolve("", &project_root);
    let touched: HashSet<String> = input
        .touched_paths
        .unwrap_or_default()
        .iter()
        .filter(|candidate| !candidate.is_empty())
        .map(|candidate| relative(&resolved_root, &resolve(&resolved_root, candidate)))
        .filter(|rel| !rel.is_empty() && !rel.starts_with(".."))
        .collect();
    let files: Vec<&ListedFile> = all_files
        .iter()
        .filter(|file| !independent || touched.contains(&file.path))
        .collect();
    let accepted = if independent {
        None
    } else {
        accepted_kinds(metadata)
    };
    let is_prototype = project_kind(metadata) == Some("prototype");
    let declared = if independent {
        None
    } else {
        meta_str(metadata, "entryFile").and_then(safe_relative_file)
    };
    let baseline_entry = if !independent && is_prototype && input.touched_paths.is_some() {
        input.baseline_entry_file.and_then(safe_relative_file)
    } else {
        None
    };
    let motion_sources: Vec<&ListedFile> = if meta_str(metadata, "intent") == Some("motion-design")
    {
        files
            .iter()
            .copied()
            .filter(|file| file.kind == "html")
            .collect()
    } else {
        Vec::new()
    };
    let motion_source = if motion_sources.len() == 1 {
        Some(motion_sources[0])
    } else {
        None
    };
    let baseline_selected = baseline_entry
        .as_ref()
        .and_then(|entry| files.iter().copied().find(|file| &file.path == entry));
    let selected = match &declared {
        Some(declared) => files.iter().copied().find(|file| &file.path == declared),
        None => baseline_selected
            .or(motion_source)
            .or_else(|| inferred_entry(&files, accepted)),
    };
    let Some(selected) = selected else {
        return Deliverable::bare(Validation::EntryMissing);
    };

    let entry_file = selected.path.as_str();
    let mut linked_page = None;
    if run_scoped && input.touched_paths.is_some() && !touched.contains(entry_file) {
        if is_prototype && selected.kind == "html" {
            let html_paths: HashSet<String> = files
                .iter()
                .filter(|file| file.kind == "html")
                .map(|file| file.path.clone())
                .collect();
            linked_page = find_touched_linked_page(
                Path::new(&project_root),
                entry_file,
                &html_paths,
                &touched,
            );
        }
        if linked_page.is_none() {
            return Deliverable::with_facts(Validation::EntryNotTouched, selected);
        }
    }
    if !accepts(accepted, &selected.kind) {
        return Deliverable::with_facts(Validation::TypeMismatch, selected);
    }
    if !entry_readable(&resolved_root, entry_file, independent) {
        return Deliverable::with_facts(Validation::EntryUnreadable, selected);
    }
    Deliverable {
        linked_page,
        ..Deliverable::with_facts(Validation::Valid, selected)
    }
}

/// The readability check of `resolveDeliverable` (run-deliverable-validation.ts:340-359): inside
/// the project (by its real path too, for independent output), a regular file, and it opens.
fn entry_readable(root: &str, entry_file: &str, independent: bool) -> bool {
    let target = resolve(root, entry_file);
    if relative(root, &target).starts_with("..") {
        return false;
    }
    if independent {
        let (Ok(real_root), Ok(real_target)) = (fs::canonicalize(root), fs::canonicalize(&target))
        else {
            return false;
        };
        let real_rel = relative(&real_root.to_string_lossy(), &real_target.to_string_lossy());
        if real_rel.starts_with("..") {
            return false;
        }
    }
    match fs::metadata(&target) {
        Ok(meta) if meta.is_file() => fs::File::open(&target).is_ok(),
        _ => false,
    }
}

const MAX_PAGES: usize = 64;
const MAX_PAGE_BYTES: u64 = 512 * 1024;
const MAX_TOTAL_BYTES: usize = 8 * 1024 * 1024;
const ORIGIN: &str = "https://opendesign.invalid";

/// `findTouchedLinkedPage` (artifacts/linked-page-delivery.ts:40-85): follow the local `<a href>`
/// and `<area href>` links of a prototype's entry, breadth first through the project's HTML pages
/// (at most 64 pages, 512 KiB each, 8 MiB in all), and answer the first page reached that this run
/// touched. Reads markup only.
pub(crate) fn find_touched_linked_page(
    project_root: &Path,
    entry_file: &str,
    html_paths: &HashSet<String>,
    touched_paths: &HashSet<String>,
) -> Option<String> {
    let root = fs::canonicalize(project_root).ok()?;
    let origin = Url::parse(&format!("{ORIGIN}/")).ok()?;
    let mut pending = vec![entry_file.to_owned()];
    let mut seen: HashSet<String> = pending.iter().cloned().collect();
    let mut total_bytes = 0usize;
    let mut index = 0;
    while index < pending.len() && index < MAX_PAGES {
        let current = pending[index].clone();
        index += 1;
        let Some(html) = read_page(&root, &current) else {
            continue;
        };
        total_bytes += html.len();
        if total_bytes > MAX_TOTAL_BYTES {
            return None;
        }
        if touched_paths.contains(&current) {
            return Some(current);
        }
        let links = scan_links(&html);
        let mut base = page_url(&origin, &current)?;
        if let Some(base_href) = links.base.filter(|href| !href.is_empty()) {
            match base.join(&base_href) {
                Ok(url) => base = url,
                Err(_) => continue,
            }
        }
        if base.origin().ascii_serialization() != ORIGIN {
            continue;
        }
        for href in &links.hrefs {
            let href = js_trim(href);
            if href.is_empty() || href.starts_with('#') || has_scheme_or_authority(href) {
                continue;
            }
            let Ok(url) = base.join(href) else { continue };
            if url.origin().ascii_serialization() != ORIGIN {
                continue;
            }
            let Some(rel) = decode_uri_component(url.path().get(1..).unwrap_or_default()) else {
                continue;
            };
            if !html_paths.contains(&rel) || seen.contains(&rel) {
                continue;
            }
            if seen.len() >= MAX_PAGES {
                break;
            }
            seen.insert(rel.clone());
            pending.push(rel);
        }
    }
    None
}

/// `/^(?:[a-z][a-z\d+.-]*:|\/\/)/i`.
fn has_scheme_or_authority(href: &str) -> bool {
    if href.starts_with("//") {
        return true;
    }
    let mut chars = href.chars();
    if !chars.next().is_some_and(|c| c.is_ascii_alphabetic()) {
        return false;
    }
    for c in chars {
        if c == ':' {
            return true;
        }
        if !(c.is_ascii_alphanumeric() || matches!(c, '+' | '.' | '-')) {
            return false;
        }
    }
    false
}

/// `pageUrl(relative)` (linked-page-delivery.ts:15-17).
fn page_url(origin: &Url, relative: &str) -> Option<Url> {
    let encoded: Vec<String> = relative.split('/').map(encode_uri_component).collect();
    origin.join(&encoded.join("/")).ok()
}

/// `encodeURIComponent`.
fn encode_uri_component(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for byte in text.bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&byte) {
            out.push(char::from(byte));
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

/// `decodeURIComponent`; `None` where it throws (a bad escape, or bytes that are not UTF-8).
fn decode_uri_component(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = std::str::from_utf8(bytes.get(i + 1..i + 3)?).ok()?;
            if !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
                return None;
            }
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// `readPage(root, relative)` (linked-page-delivery.ts:19-38): a project-owned regular file of at
/// most 512 KiB, by its real path, as UTF-8 text.
fn read_page(root: &Path, relative: &str) -> Option<String> {
    let target = fs::canonicalize(root.join(relative)).ok()?;
    target.strip_prefix(root).ok()?;
    let file = fs::File::open(&target).ok()?;
    let meta = file.metadata().ok()?;
    if !meta.is_file() || meta.len() > MAX_PAGE_BYTES {
        return None;
    }
    let mut buffer = Vec::new();
    file.take(meta.len() + 1).read_to_end(&mut buffer).ok()?;
    if buffer.len() as u64 != meta.len() {
        return None;
    }
    Some(String::from_utf8_lossy(&buffer).into_owned())
}

/// What `findTouchedLinkedPage` asks cheerio of one page: the first `base[href]` and every
/// `a[href], area[href]` in document order, their values decoded.
#[derive(Debug, Default, PartialEq, Eq)]
struct Links {
    base: Option<String>,
    hrefs: Vec<String>,
}

/// A WHATWG tokenizer's view of the page, as parse5 builds it under cheerio: comments, bogus
/// comments, raw text and RCDATA elements (`script` with its escaped states, `style`, `textarea`,
/// `title`, `noscript`, ...) hold no links, nor does anything after `<plaintext>`; inside
/// `<select>` link tags are dropped; inside `<svg>` / `<math>` raw text elements are ordinary.
fn scan_links(html: &str) -> Links {
    let c: Vec<char> = html.chars().collect();
    let n = c.len();
    let mut links = Links::default();
    let mut i = 0;
    let mut in_select = false;
    let mut foreign = 0usize;
    while i < n {
        if c[i] != '<' {
            i += 1;
            continue;
        }
        match c.get(i + 1) {
            Some('!') => {
                i = if starts_with(&c, i + 2, "--") {
                    comment_end(&c, i + 4)
                } else {
                    find_char(&c, i + 2, '>').map_or(n, |p| p + 1)
                };
            }
            Some('?') => i = find_char(&c, i + 2, '>').map_or(n, |p| p + 1),
            Some('/') => match c.get(i + 2) {
                Some(a) if a.is_ascii_alphabetic() => {
                    let Some((tag, next)) = read_tag(&c, i + 2) else {
                        break;
                    };
                    match tag.name.as_str() {
                        "select" => in_select = false,
                        "svg" | "math" => foreign = foreign.saturating_sub(1),
                        _ => {}
                    }
                    i = next;
                }
                Some('>') => i += 3,
                Some(_) => i = find_char(&c, i + 2, '>').map_or(n, |p| p + 1),
                None => break,
            },
            Some(a) if a.is_ascii_alphabetic() => {
                let Some((tag, next)) = read_tag(&c, i + 1) else {
                    break;
                };
                i = next;
                if foreign > 0 && breaks_out_of_foreign(&tag) {
                    foreign = 0;
                }
                let name = tag.name.as_str();
                match name {
                    "select" => in_select = true,
                    "input" | "keygen" | "textarea" => in_select = false,
                    "svg" | "math" if !tag.self_closing => foreign += 1,
                    _ => {}
                }
                let href = tag
                    .attrs
                    .iter()
                    .find(|(k, _)| k == "href")
                    .map(|(_, v)| v.clone());
                if let Some(href) = href
                    && !in_select
                {
                    if name == "a" || name == "area" {
                        links.hrefs.push(href);
                    } else if name == "base" && links.base.is_none() {
                        links.base = Some(href);
                    }
                }
                if foreign == 0 {
                    match name {
                        "script" => i = script_end(&c, i),
                        "style" | "xmp" | "iframe" | "noembed" | "noframes" | "noscript"
                        | "textarea" | "title" => i = raw_text_end(&c, i, name),
                        "plaintext" => break,
                        _ => {}
                    }
                }
            }
            _ => i += 1,
        }
    }
    links
}

/// The HTML start tags that end SVG / MathML content (WHATWG "in foreign content").
fn breaks_out_of_foreign(tag: &Tag) -> bool {
    matches!(
        tag.name.as_str(),
        "b" | "big"
            | "blockquote"
            | "body"
            | "br"
            | "center"
            | "code"
            | "dd"
            | "div"
            | "dl"
            | "dt"
            | "em"
            | "embed"
            | "h1"
            | "h2"
            | "h3"
            | "h4"
            | "h5"
            | "h6"
            | "head"
            | "hr"
            | "i"
            | "img"
            | "li"
            | "listing"
            | "menu"
            | "meta"
            | "nobr"
            | "ol"
            | "p"
            | "pre"
            | "ruby"
            | "s"
            | "small"
            | "span"
            | "strong"
            | "strike"
            | "sub"
            | "sup"
            | "table"
            | "tt"
            | "u"
            | "ul"
            | "var"
    ) || (tag.name == "font"
        && tag
            .attrs
            .iter()
            .any(|(k, _)| matches!(k.as_str(), "color" | "face" | "size")))
}

fn starts_with(c: &[char], at: usize, text: &str) -> bool {
    text.chars()
        .enumerate()
        .all(|(k, t)| c.get(at + k) == Some(&t))
}

fn starts_with_ignore_case(c: &[char], at: usize, text: &str) -> bool {
    text.chars()
        .enumerate()
        .all(|(k, t)| c.get(at + k).is_some_and(|x| x.to_ascii_lowercase() == t))
}

fn find_char(c: &[char], from: usize, wanted: char) -> Option<usize> {
    (from..c.len()).find(|&i| c[i] == wanted)
}

/// Where a comment opened at `from` (just after `<!--`) ends: after `-->` or `--!>`, or the
/// abrupt `<!-->` / `<!--->`.
fn comment_end(c: &[char], from: usize) -> usize {
    if c.get(from) == Some(&'>') {
        return from + 1;
    }
    if c.get(from) == Some(&'-') && c.get(from + 1) == Some(&'>') {
        return from + 2;
    }
    for i in from..c.len() {
        if starts_with(c, i, "-->") {
            return i + 3;
        }
        if starts_with(c, i, "--!>") {
            return i + 4;
        }
    }
    c.len()
}

fn is_tag_space(ch: char) -> bool {
    matches!(ch, '\t' | '\n' | '\u{c}' | '\r' | ' ')
}

/// `</name` at `at` followed by white space, `/` or `>` (an appropriate end tag).
fn end_tag_at(c: &[char], at: usize, name: &str) -> bool {
    starts_with(c, at, "</")
        && starts_with_ignore_case(c, at + 2, name)
        && c.get(at + 2 + name.len())
            .is_some_and(|&ch| is_tag_space(ch) || ch == '/' || ch == '>')
}

/// After a raw text or RCDATA element's text: the position of its end tag, or the end of the page.
fn raw_text_end(c: &[char], from: usize, name: &str) -> usize {
    (from..c.len())
        .find(|&i| end_tag_at(c, i, name))
        .unwrap_or(c.len())
}

/// After a script's text, through its escaped (`<!--`) and double-escaped (`<!-- <script>`)
/// states: the position of its `</script`, or the end of the page.
fn script_end(c: &[char], from: usize) -> usize {
    #[derive(PartialEq)]
    enum State {
        Data,
        Escaped,
        DoubleEscaped,
    }
    let mut state = State::Data;
    let mut i = from;
    while i < c.len() {
        match state {
            State::Data => {
                if end_tag_at(c, i, "script") {
                    return i;
                }
                if starts_with(c, i, "<!--") {
                    state = State::Escaped;
                    // The dashes of `<!--` may also close it (`<!-->`).
                    i += 2;
                    continue;
                }
            }
            State::Escaped => {
                if end_tag_at(c, i, "script") {
                    return i;
                }
                if starts_with(c, i, "-->") {
                    state = State::Data;
                    i += 3;
                    continue;
                }
                if c[i] == '<'
                    && starts_with_ignore_case(c, i + 1, "script")
                    && c.get(i + 7)
                        .is_some_and(|&ch| is_tag_space(ch) || ch == '/' || ch == '>')
                {
                    state = State::DoubleEscaped;
                    i += 7;
                    continue;
                }
            }
            State::DoubleEscaped => {
                if starts_with(c, i, "-->") {
                    state = State::Data;
                    i += 3;
                    continue;
                }
                if end_tag_at(c, i, "script") {
                    state = State::Escaped;
                    i += 8;
                    continue;
                }
            }
        }
        i += 1;
    }
    c.len()
}

/// A start or end tag: its lowercased name, its attributes (the first of a repeated name wins)
/// with character references decoded.
#[derive(Debug)]
struct Tag {
    name: String,
    attrs: Vec<(String, String)>,
    self_closing: bool,
}

/// Read a tag whose name starts at `at`; `None` when the page ends inside it (the tokenizer drops
/// such a tag). Answers the tag and the position after its `>`.
fn read_tag(c: &[char], at: usize) -> Option<(Tag, usize)> {
    let n = c.len();
    let mut p = at;
    let mut name = String::new();
    while p < n && !is_tag_space(c[p]) && c[p] != '/' && c[p] != '>' {
        name.push(lower(c[p]));
        p += 1;
    }
    let mut attrs: Vec<(String, String)> = Vec::new();
    let mut self_closing = false;
    loop {
        while p < n && (is_tag_space(c[p]) || c[p] == '/') {
            self_closing = c[p] == '/' && c.get(p + 1) == Some(&'>');
            p += 1;
        }
        if p >= n {
            return None;
        }
        if c[p] == '>' {
            p += 1;
            break;
        }
        self_closing = false;
        let mut attr = String::new();
        attr.push(lower(c[p]));
        p += 1;
        while p < n && !is_tag_space(c[p]) && !matches!(c[p], '/' | '>' | '=') {
            attr.push(lower(c[p]));
            p += 1;
        }
        while p < n && is_tag_space(c[p]) {
            p += 1;
        }
        if p >= n {
            return None;
        }
        let mut value = String::new();
        if c[p] == '=' {
            p += 1;
            while p < n && is_tag_space(c[p]) {
                p += 1;
            }
            if p >= n {
                return None;
            }
            match c[p] {
                quote @ ('"' | '\'') => {
                    let end = find_char(c, p + 1, quote)?;
                    value = decode_references(&c[p + 1..end]);
                    p = end + 1;
                }
                '>' => {}
                _ => {
                    let start = p;
                    while p < n && !is_tag_space(c[p]) && c[p] != '>' {
                        p += 1;
                    }
                    value = decode_references(&c[start..p]);
                }
            }
        }
        if !attrs.iter().any(|(k, _)| *k == attr) {
            attrs.push((attr, value));
        }
    }
    let tag = Tag {
        name,
        attrs,
        self_closing,
    };
    Some((tag, p))
}

fn lower(ch: char) -> char {
    if ch == '\0' {
        '\u{fffd}'
    } else {
        ch.to_ascii_lowercase()
    }
}

/// The named references decoded here; each is also a legacy one (valid without `;`).
const NAMED: [(&str, char); 8] = [
    ("nbsp", '\u{a0}'),
    ("quot", '"'),
    ("copy", '\u{a9}'),
    ("amp", '&'),
    ("reg", '\u{ae}'),
    ("lt", '<'),
    ("gt", '>'),
    ("apos", '\''),
];

/// Windows-1252 for the C1 numeric references `&#128;` to `&#159;`.
const C1: [u32; 32] = [
    0x20AC, 0x81, 0x201A, 0x0192, 0x201E, 0x2026, 0x2020, 0x2021, 0x02C6, 0x2030, 0x0160, 0x2039,
    0x0152, 0x8D, 0x017D, 0x8F, 0x90, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2013, 0x2014,
    0x02DC, 0x2122, 0x0161, 0x203A, 0x0153, 0x9D, 0x017E, 0x0178,
];

/// An attribute value with its character references decoded: numeric ones, and the named ones of
/// [`NAMED`] (a legacy name without `;` stays as written before `=` or a letter or digit).
fn decode_references(c: &[char]) -> String {
    let mut out = String::with_capacity(c.len());
    let mut i = 0;
    while i < c.len() {
        if c[i] != '&' {
            out.push(if c[i] == '\0' { '\u{fffd}' } else { c[i] });
            i += 1;
            continue;
        }
        if c.get(i + 1) == Some(&'#') {
            let hex = matches!(c.get(i + 2), Some('x' | 'X'));
            let start = if hex { i + 3 } else { i + 2 };
            let radix = if hex { 16 } else { 10 };
            let mut p = start;
            let mut value: u32 = 0;
            while let Some(digit) = c.get(p).and_then(|ch| ch.to_digit(radix)) {
                value = value.saturating_mul(radix).saturating_add(digit);
                p += 1;
            }
            if p == start {
                out.push('&');
                i += 1;
                continue;
            }
            if c.get(p) == Some(&';') {
                p += 1;
            }
            let code = match value {
                0 => 0xFFFD,
                0x80..=0x9F => C1[(value - 0x80) as usize],
                v if v > 0x10FFFF => 0xFFFD,
                v => v,
            };
            out.push(char::from_u32(code).unwrap_or('\u{fffd}'));
            i = p;
            continue;
        }
        let Some((name, ch)) = NAMED.iter().find(|(name, _)| starts_with(c, i + 1, name)) else {
            out.push('&');
            i += 1;
            continue;
        };
        let after = i + 1 + name.len();
        match c.get(after) {
            Some(';') => {
                out.push(*ch);
                i = after + 1;
            }
            Some(next) if next.is_ascii_alphanumeric() || *next == '=' => {
                out.push('&');
                i += 1;
            }
            _ => {
                out.push(*ch);
                i = after;
            }
        }
    }
    out
}

#[cfg(all(test, unix))]
mod tests {
    use std::os::unix::fs::{PermissionsExt, symlink};

    use super::*;

    /// `tools/parity/deliverable-golden.mjs` writes it from the compiled daemon.
    const GOLDEN: &str = include_str!("golden/deliverable.json");

    fn subst(value: &Js, root: &str) -> Js {
        match value {
            Js::Str(s) => Js::Str(s.replace("{root}", root)),
            Js::Arr(items) => Js::Arr(items.iter().map(|v| subst(v, root)).collect()),
            Js::Obj(entries) => Js::Obj(
                entries
                    .iter()
                    .map(|(k, v)| (k.clone(), subst(v, root)))
                    .collect(),
            ),
            other => other.clone(),
        }
    }

    fn strings(value: Option<&Js>) -> Option<Vec<String>> {
        value.and_then(Js::as_array).map(|items| {
            items
                .iter()
                .filter_map(Js::as_str)
                .map(str::to_owned)
                .collect()
        })
    }

    fn text<'a>(value: &'a Js, key: &str) -> &'a str {
        value.get(key).and_then(Js::as_str).unwrap_or_default()
    }

    fn build(root: &Path, files: &Js) {
        for file in files.as_array().into_iter().flatten() {
            let path = root.join(text(file, "path"));
            if file.get("dir").is_some() {
                fs::create_dir_all(&path).expect("a folder");
                continue;
            }
            fs::create_dir_all(path.parent().expect("a parent")).expect("a parent folder");
            if let Some(link) = file.get("link").and_then(Js::as_str) {
                symlink(link, &path).expect("a link");
                continue;
            }
            let pad = file.get("pad").and_then(Js::as_f64).unwrap_or(0.0) as usize;
            fs::write(&path, format!("{}{}", text(file, "text"), " ".repeat(pad))).expect("a file");
            if let Some(mode) = file.get("mode").and_then(Js::as_f64) {
                fs::set_permissions(&path, fs::Permissions::from_mode(mode as u32)).expect("chmod");
            }
        }
    }

    fn run_case(call: &str, root: &Path, input: &Js) -> Option<String> {
        let projects_root = root.join("projects");
        let project_id = input.get("projectId").and_then(Js::as_str);
        let metadata = input.get("projectMetadata");
        let touched = strings(input.get("touchedPaths"));
        let artifact_count = match input.get("artifactCount") {
            Some(Js::Str(s)) => s.parse::<f64>().unwrap_or(f64::NAN),
            Some(value) => value.as_f64().unwrap_or(f64::NAN),
            None => f64::NAN,
        };
        let run_status = input
            .get("runStatus")
            .and_then(Js::as_str)
            .unwrap_or_default();
        let flag = |key: &str| input.get(key).is_some_and(Js::truthy);
        match call {
            "run" => Some(
                validate_run_deliverable(&DeliverableInput {
                    projects_root: &projects_root,
                    project_id,
                    project_metadata: metadata,
                    run_status,
                    artifact_count,
                    touched_paths: touched.as_deref(),
                    baseline_entry_file: input.get("baselineEntryFile").and_then(Js::as_str),
                    allow_independent_output: flag("allowIndependentOutput"),
                    allow_multiple_output_candidates: flag("allowMultipleOutputCandidates"),
                })
                .to_js()
                .stringify(),
            ),
            "project" => Some(
                validate_project_deliverable(&projects_root, project_id, metadata)
                    .to_js()
                    .stringify(),
            ),
            "chat" => {
                // The daemon's getProject: a row only for a project id, its metadata_json parsed.
                let parsed = input
                    .get("record")
                    .filter(|record| record.is_record() && project_id.is_some())
                    .and_then(|record| record.get("metadataJson"))
                    .and_then(Js::as_str)
                    .filter(|json| !json.is_empty())
                    .and_then(Js::parse);
                let result = validate_chat_run_deliverable(&ChatRunDeliverableInput {
                    projects_root: &projects_root,
                    project_id,
                    record_metadata: parsed.as_ref(),
                    run_project_metadata: input.get("runProjectMetadata"),
                    run_status,
                    artifact_count,
                    touched_paths: touched.as_deref(),
                });
                Some(result.to_js().stringify())
            }
            "touched" => run_touched_artifact_paths(input.get("run").unwrap_or(&Js::Null))
                .map(|paths| Js::Arr(paths.into_iter().map(Js::from).collect()).stringify()),
            "baseline" => {
                let paths = strings(input.get("paths")).unwrap_or_default();
                infer_baseline_html_entry(
                    text(input, "projectRoot"),
                    paths.iter().map(String::as_str),
                )
                .map(|entry| Js::from(entry).stringify())
            }
            other => panic!("unknown call {other}"),
        }
    }

    #[test]
    fn replays_the_daemon_golden() {
        let golden = Js::parse(GOLDEN).expect("the golden parses");
        let cases = golden.get("cases").and_then(Js::as_array).expect("cases");
        assert!(cases.len() >= 40, "{} cases", cases.len());
        let mut failures = Vec::new();
        for case in cases {
            let dir = tempfile::tempdir().expect("a temporary folder");
            let root = dir.path().to_string_lossy().into_owned();
            let files = case.get("files").unwrap_or(&Js::Null);
            build(dir.path(), files);
            let input = subst(case.get("input").unwrap_or(&Js::Null), &root);
            let got = run_case(text(case, "call"), dir.path(), &input);
            let expected = case.get("expected").and_then(Js::as_str).map(str::to_owned);
            // Leave every file deletable.
            for file in files.as_array().into_iter().flatten() {
                if file.get("mode").is_some() {
                    let path = dir.path().join(text(file, "path"));
                    let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o644));
                }
            }
            if got != expected {
                failures.push(format!(
                    "{}: got {got:?}, daemon {expected:?}",
                    text(case, "name")
                ));
            }
        }
        assert!(
            failures.is_empty(),
            "{} of {} differ:\n{}",
            failures.len(),
            cases.len(),
            failures.join("\n")
        );
    }

    #[test]
    fn scans_links_as_cheerio_does() {
        // Each expectation is what cheerio answered for the same markup.
        let links = scan_links(
            "<base href=x/><a/href=sl.html><A HREF='b.html' href=c><select><a href=s.html>\
             </select><svg><style><a href=sv.html></a></style></svg><noscript><a href=n.html>\
             </noscript><script><!--<script></script><a href=ds.html></script>\
             <a href=\"x&amp;y&#x41;&#128;&#0;&notit;&copy;\"><a href=x&amp=1&ampy.html>",
        );
        assert_eq!(links.base.as_deref(), Some("x/"));
        assert_eq!(
            links.hrefs,
            [
                "sl.html",
                "b.html",
                "sv.html",
                "x&yA\u{20ac}\u{fffd}&notit;\u{a9}",
                "x&amp=1&ampy.html"
            ]
        );
    }

    #[test]
    fn paths_follow_node() {
        assert_eq!(relative("/a/b", "/a/b/c/d.html"), "c/d.html");
        assert_eq!(relative("/a/b", "/a/bc"), "../bc");
        assert_eq!(relative("/a/b", "/a/b"), "");
        assert_eq!(resolve("/a/b", "./x/../y.html"), "/a/b/y.html");
        assert_eq!(resolve("/a/b", "/z//q/"), "/z/q");
        assert_eq!(
            decode_uri_component("my%20page%C3%A9.html").as_deref(),
            Some("my pageé.html")
        );
        assert_eq!(decode_uri_component("bad%zz"), None);
        assert_eq!(decode_uri_component("%C3"), None);
        assert_eq!(
            encode_uri_component("my page(1)é.html"),
            "my%20page(1)%C3%A9.html"
        );
    }
}
