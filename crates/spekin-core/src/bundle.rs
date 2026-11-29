//! OD-A6: what leaves a real project. S34 hands accepted frames and DESIGN.md to a coding agent;
//! S25 exports the accepted Markdown. Both are a manifest (`handoff::build_manifest`) and a zip.
//! Drafts and takes are listed with the reason and are never bundled. The manifest id is derived
//! from the manifest itself, so the same selection of the same workspace makes the same bytes and
//! any change makes a new manifest. A hand-off also holds the local files its pages link to
//! (OD-A8), as the project folder has them. Pure rules, no IO.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::assets::{
    ASSET_MAX_BYTES, ASSETS_MAX_BYTES, ASSETS_MAX_FILES, AssetFile, Base, Link, Target, css_links,
    folder_of, html_links,
};
use crate::handoff::{
    ArtifactRevisionRecord, ArtifactRevisionState, Manifest, ManifestAsset, ManifestError,
    ManifestLink, ManifestLinkReason, ManifestSelection, ManifestSelectionItem, RequiredInput,
    build_manifest, sha256_hex,
};
use crate::planning::PlanningArtifact;
use crate::{AuditAction, AuditEntry, FrameError, Revision, frame_key, frame_path, is_take_path};

/// The accepted DESIGN.md artifact key, shared with design_system (OD-A5).
pub use crate::design_system::DESIGN_ARTIFACT as DESIGN_KEY;
/// The design system's file, in the engine and in a zip.
const DESIGN_PATH: &str = "DESIGN.md";
const DESIGN_KIND: &str = "design";
const FRAME_KIND: &str = "frame";
const TAKE_KIND: &str = "take";
const PLANNING_KIND: &str = "planning";
/// The linked files whose text a copied prompt carries, and how much of it.
const TEXT_ASSETS: [&str; 6] = [".css", ".js", ".mjs", ".json", ".svg", ".txt"];
const PROMPT_ASSET_BYTES: usize = 500_000;

/// The framework a hand-off guide is written for (S34).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export)]
pub enum HandoffFramework {
    React,
    Vue,
    Svelte,
    Next,
    Js,
}

impl HandoffFramework {
    const fn id(self) -> &'static str {
        match self {
            HandoffFramework::React => "react",
            HandoffFramework::Vue => "vue",
            HandoffFramework::Svelte => "svelte",
            HandoffFramework::Next => "next",
            HandoffFramework::Js => "js",
        }
    }

    const fn name(self) -> &'static str {
        match self {
            HandoffFramework::React => "React",
            HandoffFramework::Vue => "Vue 3",
            HandoffFramework::Svelte => "Svelte",
            HandoffFramework::Next => "Next.js",
            HandoffFramework::Js => "JavaScript",
        }
    }

    const fn how(self) -> &'static str {
        match self {
            HandoffFramework::React => {
                "Build each page as React function components in TypeScript, one component per section."
            }
            HandoffFramework::Vue => {
                "Build each page as Vue 3 single-file components with `<script setup lang=\"ts\">`."
            }
            HandoffFramework::Svelte => {
                "Build each page as Svelte components, one component per section."
            }
            HandoffFramework::Next => {
                "Build each page as a Next.js App Router route under `app/`, in TypeScript."
            }
            HandoffFramework::Js => {
                "Build each page as plain HTML, CSS and JavaScript, with no framework."
            }
        }
    }
}

/// Body of `POST /api/projects/{id}/handoff`: what to preview.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct HandoffRequest {
    pub framework: HandoffFramework,
    /// The ticked item ids; absent means every accepted item.
    pub selected: Option<Vec<String>>,
    /// The engine files whose text is not an accepted revision: pages, takes and `DESIGN.md`.
    pub drafts: Vec<String>,
}

/// Body of `POST …/handoff/zip` and `…/handoff/copied`: the manifest the person was looking at.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SealHandoffRequest {
    pub request: HandoffRequest,
    pub manifest_id: String,
}

/// Body of `POST /api/projects/{id}/export`: the Markdown files that differ from what is accepted.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ExportRequest {
    pub drafts: Vec<String>,
}

/// Body of `POST …/export/zip`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SealExportRequest {
    pub request: ExportRequest,
    pub manifest_id: String,
}

/// One row of what could leave the project.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct BundleItem {
    /// The id to tick: a page path, `design`, or a planning artifact id.
    pub id: String,
    /// The file name shown.
    pub name: String,
    /// `frame`, `design`, `take` or `planning`.
    pub kind: String,
    /// The accepted revision; absent means it cannot be ticked.
    pub accepted_n: Option<u32>,
    /// SHA-256 and size of the accepted text.
    pub sha256: Option<String>,
    pub bytes: Option<u32>,
    /// Why a draft or take of it stays behind.
    pub left_out: Option<String>,
    pub selected: bool,
}

/// One file of the zip.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct BundleEntry {
    pub path: String,
    pub bytes: u32,
    pub sha256: String,
}

/// The latest manifest that left this project.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LastExport {
    pub manifest_id: String,
    /// The files accepted or reverted since: that manifest no longer matches them.
    pub changed: Vec<String>,
}

/// Answer of the hand-off and export previews.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct BundleView {
    pub items: Vec<BundleItem>,
    /// Absent while nothing accepted is ticked.
    pub manifest: Option<Manifest>,
    /// Every file of the zip, in its order.
    pub files: Vec<BundleEntry>,
    /// The text Copy for a coding agent puts on the clipboard (hand-off only).
    pub prompt: Option<String>,
    pub last_export: Option<LastExport>,
}

/// Which of the two bundles.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ExportOf {
    /// S34, recorded in the audit as `handoff:<manifest id>`.
    Handoff,
    /// S25, recorded as `export:<manifest id>`.
    Export,
}

impl ExportOf {
    pub const fn prefix(self) -> &'static str {
        match self {
            ExportOf::Handoff => "handoff",
            ExportOf::Export => "export",
        }
    }

    /// The file a bundle of this kind would take from an audit target.
    fn file(self, target: &str) -> Option<&str> {
        if target == DESIGN_KEY {
            return Some(DESIGN_PATH);
        }
        match self {
            ExportOf::Handoff => frame_path(target),
            ExportOf::Export => PlanningArtifact::from_id(target).map(PlanningArtifact::file),
        }
    }
}

/// The latest manifest of this kind in the audit trail, and what was accepted or reverted since.
pub fn last_export(entries: &[AuditEntry], of: ExportOf) -> Option<LastExport> {
    let (at, manifest_id) = entries.iter().enumerate().rev().find_map(|(at, e)| {
        let (prefix, id) = e.target_id.split_once(':')?;
        (e.action == AuditAction::Export && prefix == of.prefix()).then(|| (at, id.to_owned()))
    })?;
    let mut changed: Vec<String> = Vec::new();
    for entry in &entries[at + 1..] {
        if !matches!(entry.action, AuditAction::Accept | AuditAction::Revert) {
            continue;
        }
        if let Some(file) = of.file(&entry.target_id)
            && !changed.iter().any(|c| c == file)
        {
            changed.push(file.to_owned());
        }
    }
    Some(LastExport {
        manifest_id,
        changed,
    })
}

/// The accepted revisions of one project.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BundleSource {
    /// The project's name, for the guide.
    pub name: String,
    /// Page path and its current accepted revision.
    pub frames: Vec<(String, Revision)>,
    pub design: Option<Revision>,
    pub planning: Vec<(PlanningArtifact, Revision)>,
    /// The linked files read from the project folder so far, by path ([`wanted_assets`]).
    pub assets: BTreeMap<String, AssetFile>,
}

/// A preview with the bytes of its zip entries, in zip order.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Bundle {
    pub view: BundleView,
    pub files: Vec<(String, Vec<u8>)>,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum BundleError {
    #[error(transparent)]
    Manifest(#[from] ManifestError),
    #[error("what would be bundled changed since manifest {expected} was shown: read it again")]
    Changed { expected: String },
    #[error("the manifest could not be written")]
    Serialize,
}

impl BundleError {
    /// The stable machine code the API answers with.
    pub const fn code(&self) -> &'static str {
        match self {
            BundleError::Manifest(error) => match error {
                ManifestError::EmptySelection => "empty_selection",
                ManifestError::NotFound { .. } => "artifact_not_found",
                ManifestError::DraftNotAccepted { .. } => "draft_not_accepted",
                ManifestError::StaleRevision { .. } => "stale_revision",
                ManifestError::NotSelectable { .. } => "not_selectable",
            },
            BundleError::Changed { .. } => "manifest_changed",
            BundleError::Serialize => "manifest_failed",
        }
    }
}

/// One thing that could be bundled: accepted, or a draft or take to be listed as left out.
struct Candidate {
    id: String,
    /// The path in the zip (accepted), or the engine file name (draft).
    name: String,
    kind: &'static str,
    state: ArtifactRevisionState,
    revision: Revision,
    reason: Option<String>,
}

impl Candidate {
    fn record(&self) -> ArtifactRevisionRecord {
        ArtifactRevisionRecord {
            artifact_id: self.id.clone(),
            name: self.name.clone(),
            kind: self.kind.to_owned(),
            revision: self.revision.clone(),
            state: self.state,
            latest_accepted_rev: None,
            exclusion_reason: self.reason.clone(),
        }
    }

    fn accepted(id: &str, name: String, kind: &'static str, revision: &Revision) -> Self {
        Candidate {
            id: id.to_owned(),
            name,
            kind,
            state: ArtifactRevisionState::Accepted,
            revision: revision.clone(),
            reason: None,
        }
    }

    /// A file that differs from what is accepted. It carries no text: it can never be bundled.
    fn draft(id: &str, name: &str, kind: &'static str, accepted: Option<u32>, then: &str) -> Self {
        let reason = match accepted {
            Some(n) => format!("Draft newer than the accepted r{n}, not accepted. {then}"),
            None => format!("Draft, never accepted. {then}"),
        };
        Candidate {
            id: id.to_owned(),
            name: name.to_owned(),
            kind,
            state: ArtifactRevisionState::Draft,
            revision: Revision {
                n: accepted.map_or(1, |n| n + 1),
                content: String::new(),
            },
            reason: Some(reason),
        }
    }
}

/// `frames/<path>-r<n>.<ext>`; a second name that differs only by letter case gets `~2`, so
/// unpacking on a disk that ignores case loses nothing.
fn frame_file(path: &str, n: u32, taken: &mut HashSet<String>) -> String {
    let (stem, ext) = path.rsplit_once('.').unwrap_or((path, "html"));
    let mut name = format!("frames/{stem}-r{n}.{ext}");
    let mut again = 1;
    while !taken.insert(name.to_lowercase()) {
        again += 1;
        name = format!("frames/{stem}-r{n}~{again}.{ext}");
    }
    name
}

fn size(text: &str) -> u32 {
    u32::try_from(text.len()).unwrap_or(u32::MAX)
}

/// The rows of a view: one per id, accepted text first, with why a draft of it stays behind.
fn items(candidates: &[Candidate], selected: &[String]) -> Vec<BundleItem> {
    let mut rows: Vec<BundleItem> = Vec::new();
    for c in candidates {
        if !rows.iter().any(|r| r.id == c.id) {
            rows.push(BundleItem {
                id: c.id.clone(),
                name: match c.kind {
                    FRAME_KIND | TAKE_KIND => c.id.clone(),
                    _ => c.name.clone(),
                },
                kind: c.kind.to_owned(),
                accepted_n: None,
                sha256: None,
                bytes: None,
                left_out: None,
                selected: false,
            });
        }
        let Some(row) = rows.iter_mut().find(|r| r.id == c.id) else {
            continue;
        };
        if c.state == ArtifactRevisionState::Accepted {
            row.accepted_n = Some(c.revision.n);
            row.sha256 = Some(sha256_hex(&c.revision.content));
            row.bytes = Some(size(&c.revision.content));
            row.selected = selected.contains(&c.id);
        } else {
            row.left_out.clone_from(&c.reason);
        }
    }
    rows
}

/// The ticked ids as exact revisions: the accepted one, else whatever there is, which
/// `build_manifest` then refuses with its reason.
fn selection(candidates: &[Candidate], selected: &[String]) -> Vec<ManifestSelectionItem> {
    selected
        .iter()
        .map(|id| {
            let found = candidates.iter().find(|c| c.id == *id);
            ManifestSelectionItem {
                artifact_id: id.clone(),
                revision_n: found.map_or(0, |c| c.revision.n),
            }
        })
        .collect()
}

/// Pages and their text by project path, each with the bundled pages that use it.
type UsedBy = BTreeSet<String>;

/// What the pages of a bundle link to.
#[derive(Default)]
struct Walked {
    /// Project files, by path.
    files: BTreeMap<String, UsedBy>,
    /// Addresses that can never be bundled.
    links: BTreeMap<(String, ManifestLinkReason), UsedBy>,
}

/// Follows the links of every page, and those of the stylesheets already read.
fn walk(pages: &[(&str, &str)], assets: &BTreeMap<String, AssetFile>) -> Walked {
    let mut walked = Walked::default();
    // Each stylesheet is read once however many pages link to it.
    let mut sheets: HashMap<&str, Vec<Link>> = HashMap::new();
    for &(page, content) in pages {
        let (links, base) = html_links(content);
        let base = Base::of(folder_of(page), base.as_deref());
        let mut queue: Vec<(Base, Link)> = links.into_iter().map(|l| (base.clone(), l)).collect();
        let mut followed = HashSet::new();
        while let Some((base, link)) = queue.pop() {
            let page = page.to_owned();
            match base.resolve(&link.url) {
                Target::File(path) => {
                    if link.stylesheet
                        && followed.insert(path.clone())
                        && let Some((name, AssetFile::Found(data))) = assets.get_key_value(&path)
                        && data.len() <= ASSET_MAX_BYTES
                    {
                        let inner = sheets
                            .entry(name.as_str())
                            .or_insert_with(|| css_links(&String::from_utf8_lossy(data)));
                        let from = Base::Dir(folder_of(name).to_owned());
                        queue.extend(inner.iter().map(|l| (from.clone(), l.clone())));
                    }
                    walked.files.entry(path).or_default().insert(page);
                }
                Target::Remote(url) => {
                    let key = (url, ManifestLinkReason::Remote);
                    walked.links.entry(key).or_default().insert(page);
                }
                Target::Outside(url) => {
                    let key = (url, ManifestLinkReason::Outside);
                    walked.links.entry(key).or_default().insert(page);
                }
                Target::Ignored => {}
            }
        }
    }
    walked
}

/// Every accepted page, in path order.
fn pages(source: &BundleSource) -> Vec<&(String, Revision)> {
    let mut frames: Vec<&(String, Revision)> = source.frames.iter().collect();
    frames.sort_by(|a, b| a.0.cmp(&b.0));
    frames
}

/// The pages of a hand-off request: the ticked ones, or every accepted one.
fn ticked<'a>(source: &'a BundleSource, request: &HandoffRequest) -> Vec<(&'a str, &'a str)> {
    let wanted: Option<HashSet<&str>> = request
        .selected
        .as_ref()
        .map(|ids| ids.iter().map(String::as_str).collect());
    pages(source)
        .into_iter()
        .filter(|(path, _)| wanted.as_ref().is_none_or(|w| w.contains(path.as_str())))
        .map(|(path, r)| (path.as_str(), r.content.as_str()))
        .collect()
}

/// The project files still to be read for this hand-off. A stylesheet that is read can name more,
/// so the caller reads and asks again until this is empty; it never asks for more than
/// [`ASSETS_MAX_FILES`] in all.
pub fn wanted_assets(source: &BundleSource, request: &HandoffRequest) -> Vec<String> {
    let room = ASSETS_MAX_FILES.saturating_sub(source.assets.len());
    walk(&ticked(source, request), &source.assets)
        .files
        .into_keys()
        .filter(|path| !source.assets.contains_key(path))
        .take(room)
        .collect()
}

/// The linked files a bundle holds, with what it leaves out and why.
#[derive(Default)]
struct Linked<'a> {
    files: Vec<(ManifestAsset, &'a [u8])>,
    unbundled: Vec<ManifestLink>,
}

/// Takes the walked files in path order, under `frames/` so that each page's relative address still
/// leads to them. `taken` holds the names already in the bundle, lower-cased.
fn linked<'a>(source: &'a BundleSource, walked: Walked, mut taken: HashSet<String>) -> Linked<'a> {
    let mut out = Linked::default();
    let mut left = walked.links;
    let mut total = 0_usize;
    for (path, used_by) in walked.files {
        let name = format!("frames/{path}");
        let reason = match source.assets.get(&path) {
            None => ManifestLinkReason::Unread,
            Some(AssetFile::Missing) => ManifestLinkReason::Missing,
            Some(AssetFile::TooLarge) => ManifestLinkReason::TooLarge,
            Some(AssetFile::Found(data))
                if data.len() > ASSET_MAX_BYTES || total + data.len() > ASSETS_MAX_BYTES =>
            {
                ManifestLinkReason::TooLarge
            }
            // A disk that ignores letter case would unpack one name over the other.
            Some(AssetFile::Found(_)) if !taken.insert(name.to_lowercase()) => {
                ManifestLinkReason::NameClash
            }
            Some(AssetFile::Found(data)) => {
                total += data.len();
                let asset = ManifestAsset {
                    name,
                    source: path,
                    bytes: u32::try_from(data.len()).unwrap_or(u32::MAX),
                    sha256: sha256_hex(data),
                    used_by: used_by.into_iter().collect(),
                };
                out.files.push((asset, data.as_slice()));
                continue;
            }
        };
        left.entry((path, reason)).or_default().extend(used_by);
    }
    out.unbundled = left
        .into_iter()
        .map(|((url, reason), used_by)| ManifestLink {
            label: format!("{url} ({})", reason.label()),
            url,
            reason,
            used_by: used_by.into_iter().collect(),
        })
        .collect();
    out
}

/// The manifest of the ticked candidates, with its id; `None` when nothing is ticked.
fn manifest(
    prefix: &str,
    framework: &str,
    spec_rev: String,
    candidates: &[Candidate],
    selected: &[String],
    inputs: &[RequiredInput],
    linked: &Linked<'_>,
) -> Result<Option<Manifest>, BundleError> {
    if selected.is_empty() {
        return Ok(None);
    }
    let request = ManifestSelection {
        manifest_id: String::new(),
        spec_rev,
        framework: framework.to_owned(),
        items: selection(candidates, selected),
    };
    let records: Vec<_> = candidates.iter().map(Candidate::record).collect();
    let mut made = build_manifest(&request, &records, inputs)?;
    made.assets = linked.files.iter().map(|(a, _)| a.clone()).collect();
    made.unbundled.clone_from(&linked.unbundled);
    for left in &mut made.exclusions {
        match left.state {
            ArtifactRevisionState::Draft => "draft".clone_into(&mut left.revision_label),
            ArtifactRevisionState::Pending => "take".clone_into(&mut left.revision_label),
            _ => {}
        }
    }
    let json = made.to_json().map_err(|_| BundleError::Serialize)?;
    made.manifest_id = format!("{prefix}-{}", &sha256_hex(&json)[..12]);
    Ok(Some(made))
}

/// The zip entries of a manifest: its files, the manifest itself and, for a hand-off, the guide.
fn files(
    made: &Manifest,
    candidates: &[Candidate],
    guide: Option<&str>,
    linked: &Linked<'_>,
) -> Result<Vec<(String, Vec<u8>)>, BundleError> {
    let json = made.to_json().map_err(|_| BundleError::Serialize)? + "\n";
    let mut out = vec![("MANIFEST.json".to_owned(), json.into_bytes())];
    if let Some(guide) = guide {
        out.push(("GUIDE.md".to_owned(), guide.as_bytes().to_vec()));
    }
    for artifact in &made.artifacts {
        if let Some(c) = candidates
            .iter()
            .find(|c| c.state == ArtifactRevisionState::Accepted && c.id == artifact.artifact_id)
        {
            out.push((
                artifact.name.clone(),
                c.revision.content.as_bytes().to_vec(),
            ));
        }
    }
    out.extend(
        linked
            .files
            .iter()
            .map(|(a, data)| (a.name.clone(), data.to_vec())),
    );
    out.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(out)
}

fn listed(files: &[(String, Vec<u8>)]) -> Vec<BundleEntry> {
    files
        .iter()
        .map(|(path, data)| BundleEntry {
            path: path.clone(),
            bytes: u32::try_from(data.len()).unwrap_or(u32::MAX),
            sha256: sha256_hex(data),
        })
        .collect()
}

fn input(name: &str, revision: Option<&Revision>) -> RequiredInput {
    RequiredInput {
        name: name.to_owned(),
        present: revision.is_some(),
        revision: revision.map(Revision::label),
    }
}

fn planned(source: &BundleSource, artifact: PlanningArtifact) -> Option<&Revision> {
    source
        .planning
        .iter()
        .find(|(a, _)| *a == artifact)
        .map(|(_, r)| r)
}

fn spec_rev(source: &BundleSource) -> String {
    planned(source, PlanningArtifact::Spec).map_or_else(|| "none".to_owned(), Revision::label)
}

fn guide(project: &str, framework: HandoffFramework, made: &Manifest) -> String {
    let mut lines = vec![
        format!(
            "# Hand-off guide: {}",
            project.replace(char::is_control, " ")
        ),
        String::new(),
        format!(
            "Manifest {} · framework {} · spec {}",
            made.manifest_id,
            framework.name(),
            made.spec_rev
        ),
        String::new(),
        "## What to build".to_owned(),
        String::new(),
        framework.how().to_owned(),
        "Match the layout, text and colours of each accepted page. When DESIGN.md is included, it names the tokens to use."
            .to_owned(),
        "Build only what is listed under Files. Anything under Left out is not accepted; do not build it."
            .to_owned(),
        "Where an input is missing, ask for it instead of making it up.".to_owned(),
        String::new(),
        "## Files".to_owned(),
        String::new(),
    ];
    for a in &made.artifacts {
        lines.push(format!(
            "- {} ({} {}, sha256 {})",
            a.name, a.artifact_id, a.revision_label, a.sha256
        ));
    }
    if !made.assets.is_empty() {
        lines.extend([
            String::new(),
            "## Linked files".to_owned(),
            String::new(),
            "The pages link to these. They are as the project folder has them, not accepted revisions."
                .to_owned(),
            String::new(),
        ]);
        for a in &made.assets {
            lines.push(format!(
                "- {} (used by {}, sha256 {})",
                a.name,
                a.used_by.join(", "),
                a.sha256
            ));
        }
    }
    if !made.unbundled.is_empty() {
        lines.extend([
            String::new(),
            "## Links not in this zip".to_owned(),
            String::new(),
        ]);
        lines.extend(made.unbundled.iter().map(|l| format!("- {}", l.label)));
    }
    lines.extend([String::new(), "## Left out".to_owned(), String::new()]);
    if made.exclusions.is_empty() {
        lines.push("- Nothing.".to_owned());
    }
    for e in &made.exclusions {
        lines.push(format!("- {} ({}): {}", e.name, e.revision_label, e.reason));
    }
    lines.extend([String::new(), "## Inputs".to_owned(), String::new()]);
    lines.extend(
        made.required_inputs
            .iter()
            .map(|i| format!("- {}", i.label)),
    );
    lines.join("\n") + "\n"
}

fn add_file(out: &mut String, name: &str, sha256: &str, text: &str) {
    let end = if text.ends_with('\n') { "" } else { "\n" };
    out.push_str(&format!(
        "\n===== file: {name} (sha256 {sha256}) =====\n{text}{end}===== end of {name} =====\n"
    ));
}

/// The guide followed by the text of every bundled file, linked text files included.
fn prompt(guide: &str, made: &Manifest, files: &[(String, Vec<u8>)]) -> String {
    let mut out = format!(
        "Spekin hand-off {}. Follow the guide below, then the files after it.\n\n{guide}",
        made.manifest_id
    );
    for a in &made.artifacts {
        if let Some((_, data)) = files.iter().find(|(n, _)| *n == a.name) {
            add_file(&mut out, &a.name, &a.sha256, &String::from_utf8_lossy(data));
        }
    }
    let mut room = PROMPT_ASSET_BYTES;
    for a in &made.assets {
        let lower = a.name.to_ascii_lowercase();
        if TEXT_ASSETS.iter().any(|end| lower.ends_with(end))
            && let Some((_, data)) = files.iter().find(|(n, _)| *n == a.name)
            && data.len() <= room
            && let Ok(text) = std::str::from_utf8(data)
        {
            room -= data.len();
            add_file(&mut out, &a.name, &a.sha256, text);
        }
    }
    out
}

/// S34: the accepted frames and DESIGN.md, for a coding agent.
pub fn handoff_bundle(
    source: &BundleSource,
    request: &HandoffRequest,
) -> Result<Bundle, BundleError> {
    let mut taken = HashSet::new();
    let mut candidates: Vec<Candidate> = pages(source)
        .into_iter()
        .map(|(path, r)| {
            Candidate::accepted(path, frame_file(path, r.n, &mut taken), FRAME_KIND, r)
        })
        .collect();
    if let Some(r) = &source.design {
        let name = DESIGN_PATH.to_owned();
        candidates.push(Candidate::accepted(DESIGN_KEY, name, DESIGN_KIND, r));
    }
    // Everything accepted is ticked until the person says otherwise.
    let selected = request
        .selected
        .clone()
        .unwrap_or_else(|| candidates.iter().map(|c| c.id.clone()).collect());

    let mut drafts = request.drafts.clone();
    drafts.sort();
    drafts.dedup();
    for path in &drafts {
        if path == DESIGN_PATH {
            let n = source.design.as_ref().map(|r| r.n);
            let then = "Accept it on the Design system screen first.";
            candidates.push(Candidate::draft(
                DESIGN_KEY,
                DESIGN_PATH,
                DESIGN_KIND,
                n,
                then,
            ));
        } else if !matches!(frame_key(path), Ok(_) | Err(FrameError::Take)) {
            // Not a page of the project: it is neither listed nor written into the guide.
        } else if is_take_path(path) {
            candidates.push(Candidate {
                state: ArtifactRevisionState::Pending,
                reason: Some(
                    "A take (alternative) is never bundled. Pick it, then accept the frame."
                        .to_owned(),
                ),
                ..Candidate::draft(path, path, TAKE_KIND, None, "")
            });
        } else {
            let n = source.frames.iter().find(|f| f.0 == *path).map(|f| f.1.n);
            let then = "Accept it in review first.";
            candidates.push(Candidate::draft(path, path, FRAME_KIND, n, then));
        }
    }

    // Only the names of ticked pages are in the way of a linked file.
    let names = candidates
        .iter()
        .filter(|c| c.state == ArtifactRevisionState::Accepted && selected.contains(&c.id))
        .map(|c| c.name.to_lowercase())
        .collect();
    let walked = walk(&ticked(source, request), &source.assets);
    let linked = linked(source, walked, names);

    let design = source.design.as_ref();
    let inputs = [
        input("PRD", None),
        input("Screenshots", None),
        input("Specification", planned(source, PlanningArtifact::Spec)),
        input(DESIGN_PATH, design),
    ];
    let made = manifest(
        "m",
        request.framework.id(),
        spec_rev(source),
        &candidates,
        &selected,
        &inputs,
        &linked,
    )?;
    let (mut entries, mut text) = (Vec::new(), None);
    if let Some(made) = &made {
        let guide = guide(&source.name, request.framework, made);
        entries = files(made, &candidates, Some(&guide), &linked)?;
        text = Some(prompt(&guide, made, &entries));
    }
    Ok(Bundle {
        view: BundleView {
            items: items(&candidates, &selected),
            manifest: made,
            files: listed(&entries),
            prompt: text,
            last_export: None,
        },
        files: entries,
    })
}

/// S25: the accepted planning Markdown and DESIGN.md.
pub fn export_bundle(source: &BundleSource, drafts: &[String]) -> Result<Bundle, BundleError> {
    let wanted = PlanningArtifact::ALL
        .into_iter()
        .map(|a| (a.id(), a.file(), PLANNING_KIND, planned(source, a)))
        .chain([(DESIGN_KEY, DESIGN_PATH, DESIGN_KIND, source.design.as_ref())]);
    let mut candidates = Vec::new();
    let mut selected = Vec::new();
    let mut missing = Vec::new();
    for (id, file, kind, accepted) in wanted {
        let changed = drafts.iter().any(|d| d == file);
        if let Some(r) = accepted {
            candidates.push(Candidate::accepted(id, file.to_owned(), kind, r));
            selected.push(id.to_owned());
        }
        if changed {
            let n = accepted.map(|r| r.n);
            candidates.push(Candidate::draft(id, file, kind, n, "Accept it first."));
        } else if accepted.is_none() {
            missing.push((id, file, kind));
        }
    }
    let design = source.design.as_ref();
    let inputs = [
        input("Interview", planned(source, PlanningArtifact::Interview)),
        input("Decision log", planned(source, PlanningArtifact::Decisions)),
        input("Pitch", planned(source, PlanningArtifact::Pitch)),
        input("Specification", planned(source, PlanningArtifact::Spec)),
        input(DESIGN_PATH, design),
    ];
    let made = manifest(
        "x",
        "markdown",
        spec_rev(source),
        &candidates,
        &selected,
        &inputs,
        &Linked::default(),
    )?;
    let entries = match &made {
        Some(made) => files(made, &candidates, None, &Linked::default())?,
        None => Vec::new(),
    };
    let mut rows = items(&candidates, &selected);
    // Files that do not exist at all are listed too, so the screen shows the five.
    rows.extend(missing.into_iter().map(|(id, file, kind)| BundleItem {
        id: id.to_owned(),
        name: file.to_owned(),
        kind: kind.to_owned(),
        accepted_n: None,
        sha256: None,
        bytes: None,
        left_out: None,
        selected: false,
    }));
    let order = ["interview", "decisions", "pitch", "spec", DESIGN_KEY];
    rows.sort_by_key(|r| order.iter().position(|id| *id == r.id));
    Ok(Bundle {
        view: BundleView {
            items: rows,
            manifest: made,
            files: listed(&entries),
            prompt: None,
            last_export: None,
        },
        files: entries,
    })
}

/// CRC-32 (IEEE), as zip wants it.
pub fn crc32(data: &[u8]) -> u32 {
    let mut crc = u32::MAX;
    for &byte in data {
        crc ^= u32::from(byte);
        for _ in 0..8 {
            crc = (crc >> 1) ^ (0xEDB8_8320 & 0u32.wrapping_sub(crc & 1));
        }
    }
    !crc
}

/// A zip with the files stored as they are, in name order, dated 1980-01-01 00:00: the same files
/// always make the same bytes. For the few small text files of a bundle (no zip64).
pub fn zip_store(files: &[(String, Vec<u8>)]) -> Vec<u8> {
    // Version 2.0, UTF-8 names, stored, 00:00, 1980-01-01.
    const HEAD: [u16; 5] = [20, 0x0800, 0, 0, 0x0021];
    fn u16s(out: &mut Vec<u8>, values: &[u16]) {
        out.extend(values.iter().flat_map(|v| v.to_le_bytes()));
    }
    fn u32s(out: &mut Vec<u8>, values: &[u32]) {
        out.extend(values.iter().flat_map(|v| v.to_le_bytes()));
    }
    let len32 = |n: usize| u32::try_from(n).unwrap_or(u32::MAX);
    let len16 = |n: usize| u16::try_from(n).unwrap_or(u16::MAX);

    let mut sorted: Vec<&(String, Vec<u8>)> = files.iter().collect();
    sorted.sort_by(|a, b| a.0.cmp(&b.0));
    let mut out = Vec::new();
    let mut central = Vec::new();
    for (name, data) in &sorted {
        let offset = len32(out.len());
        let sizes = [crc32(data), len32(data.len()), len32(data.len())];
        u32s(&mut out, &[0x0403_4b50]);
        u16s(&mut out, &HEAD);
        u32s(&mut out, &sizes);
        u16s(&mut out, &[len16(name.len()), 0]);
        out.extend_from_slice(name.as_bytes());
        out.extend_from_slice(data);

        u32s(&mut central, &[0x0201_4b50]);
        u16s(&mut central, &[20]);
        u16s(&mut central, &HEAD);
        u32s(&mut central, &sizes);
        // Name length; no extra field, comment, disk number or attributes.
        u16s(&mut central, &[len16(name.len()), 0, 0, 0, 0]);
        u32s(&mut central, &[0, offset]);
        central.extend_from_slice(name.as_bytes());
    }
    let (start, size) = (len32(out.len()), len32(central.len()));
    let count = len16(sorted.len());
    out.append(&mut central);
    u32s(&mut out, &[0x0605_4b50]);
    u16s(&mut out, &[0, 0, count, count]);
    u32s(&mut out, &[size, start]);
    u16s(&mut out, &[0]);
    out
}
