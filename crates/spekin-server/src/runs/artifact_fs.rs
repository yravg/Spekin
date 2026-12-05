//! The project snapshot before and after a run and its diff (run-artifact-fs.ts).
//!
//! OD-B13 (in progress). Ported from the OpenDesign daemon (Apache-2.0, copyright the OpenDesign authors; see NOTICE).
//!
//! The daemon fingerprints the files of a project before a run and again at its end, and counts
//! what the run created or changed (`vendor/open-design/apps/daemon/src/run-artifact-fs.ts`). This
//! is its synchronous snapshot (`snapshotProjectArtifacts`), `diffRunArtifacts`,
//! `primaryArtifactChangeForRun`, `supportingAssetFilesChangedForRun` and
//! `createRunArtifactBaselines`, with what they need from `runtimes/run-artifacts.ts`
//! (`isArtifactPath`, `isDesignSystemFile`, `isPreviewModulePath`) and `artifacts/manifest.ts`
//! (`parsePersistedManifest`, as far as deciding whether a sidecar is valid), plus
//! `inferBaselineHtmlEntry` (`run-deliverable-validation.ts:51-56`) and the `run.artifactPaths`
//! mapping of `server.ts:12424-12433`. Paths are strings as the daemon holds them (POSIX
//! `path.join` / `path.relative`). `tools/parity/artifact-fs-golden.mjs` writes the golden the
//! tests replay from the compiled daemon.

use std::collections::HashMap;
use std::os::unix::ffi::OsStrExt as _;
use std::os::unix::fs::MetadataExt as _;

use super::js::Js;

// ---- classification (runtimes/run-artifacts.ts:66-116, run-artifact-fs.ts:26-103) ----------

/// `ARTIFACT_EXTENSIONS` (`runtimes/run-artifacts.ts:66-89`).
const ARTIFACT_EXTENSIONS: &[&str] = &[
    ".html", ".htm", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".svg", ".mp4", ".mov",
    ".webm", ".mp3", ".wav", ".m4a",
];

/// `RENDER_DEPENDENCY_EXTENSIONS` (`run-artifact-fs.ts:78-86`).
const RENDER_DEPENDENCY_EXTENSIONS: &[&str] =
    &[".css", ".cjs", ".js", ".jsx", ".mjs", ".ts", ".tsx"];

/// `SUPPORTING_MEDIA_EXTENSIONS` (`run-artifact-fs.ts:88-91`).
const SUPPORTING_MEDIA_EXTENSIONS: &[&str] = &[
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".svg", ".mp4", ".mov", ".webm", ".mp3",
    ".wav", ".m4a",
];

/// `isArtifactPath` (`runtimes/run-artifacts.ts:94-99`): the lower-cased text from its last dot is
/// an artifact extension (a dot file such as `.html` counts).
pub(crate) fn is_artifact_path(path: &str) -> bool {
    let lower = path.to_lowercase();
    lower
        .rfind('.')
        .is_some_and(|dot| ARTIFACT_EXTENSIONS.contains(&&lower[dot..]))
}

/// `isDesignSystemFile` (`runtimes/run-artifacts.ts:103-106`).
pub(crate) fn is_design_system_file(path: &str) -> bool {
    let lower = path.to_lowercase();
    lower.ends_with("/design.md") || lower == "design.md"
}

/// `isPreviewModulePath` (`runtimes/run-artifacts.ts:110-116`):
/// `/(^|\/)preview\/[^/]+\.html$/i` on the lower-cased path.
pub(crate) fn is_preview_module_path(path: &str) -> bool {
    let lower = path.to_lowercase();
    let Some(stem) = lower.strip_suffix(".html") else {
        return false;
    };
    let Some(slash) = stem.rfind('/') else {
        return false;
    };
    if stem.len() == slash + 1 {
        return false;
    }
    stem[..slash]
        .strip_suffix("preview")
        .is_some_and(|head| head.is_empty() || head.ends_with('/'))
}

/// Node's `path.extname` (POSIX).
fn extname(path: &str) -> &str {
    let bytes = path.as_bytes();
    let mut start_dot: Option<usize> = None;
    let mut start_part = 0;
    let mut end: Option<usize> = None;
    let mut matched_slash = true;
    // 0: no dot seen before the extension's dot; 1: a dot; -1: another character.
    let mut pre_dot_state = 0;
    for i in (0..bytes.len()).rev() {
        let code = bytes[i];
        if code == b'/' {
            if !matched_slash {
                start_part = i + 1;
                break;
            }
            continue;
        }
        if end.is_none() {
            matched_slash = false;
            end = Some(i + 1);
        }
        if code == b'.' {
            if start_dot.is_none() {
                start_dot = Some(i);
            } else if pre_dot_state != 1 {
                pre_dot_state = 1;
            }
        } else if start_dot.is_some() {
            pre_dot_state = -1;
        }
    }
    let (Some(dot), Some(end)) = (start_dot, end) else {
        return "";
    };
    if pre_dot_state == 0 || (pre_dot_state == 1 && dot == end - 1 && dot == start_part + 1) {
        return "";
    }
    &path[dot..end]
}

/// `extensionOf` (`run-artifact-fs.ts:93-95`).
fn extension_of(path: &str) -> String {
    extname(path).to_lowercase()
}

/// `isRenderDependencyPath` (`run-artifact-fs.ts:97-99`).
fn is_render_dependency_path(path: &str) -> bool {
    RENDER_DEPENDENCY_EXTENSIONS.contains(&extension_of(path).as_str())
}

/// `isSupportingMediaPath` (`run-artifact-fs.ts:101-103`).
fn is_supporting_media_path(path: &str) -> bool {
    SUPPORTING_MEDIA_EXTENSIONS.contains(&extension_of(path).as_str())
}

/// `isTrackedRunFile` (`run-artifact-fs.ts:30-32`), on an entry name.
fn is_tracked_run_file(name: &str) -> bool {
    is_artifact_path(name) || is_design_system_file(name) || is_render_dependency_path(name)
}

/// `MANIFEST_SIDECAR_SUFFIX` (`run-artifact-fs.ts:43`).
const MANIFEST_SIDECAR_SUFFIX: &str = ".artifact.json";

/// `isManifestSidecarPath` (`run-artifact-fs.ts:45-47`).
fn is_manifest_sidecar_path(name: &str) -> bool {
    name.to_lowercase().ends_with(MANIFEST_SIDECAR_SUFFIX)
}

/// `hasValidManifestSidecar` (`run-artifact-fs.ts:56-65`): `<file>.artifact.json` reads (UTF-8,
/// invalid bytes replaced as Node replaces them) and passes `parsePersistedManifest` with the
/// file's base name as the fallback entry.
fn has_valid_manifest_sidecar(full_path: &str, base_name: &str) -> bool {
    if is_manifest_sidecar_path(full_path) {
        return false;
    }
    let Ok(raw) = std::fs::read(format!("{full_path}{MANIFEST_SIDECAR_SUFFIX}")) else {
        return false;
    };
    persisted_manifest_is_valid(&String::from_utf8_lossy(&raw), base_name)
}

// ---- manifest sidecars (artifacts/manifest.ts:3-262) ----------------------------------------

const MAX_TITLE_LENGTH: usize = 200;
const MAX_SOURCE_SKILL_ID_LENGTH: usize = 128;
const MAX_DESIGN_SYSTEM_ID_LENGTH: usize = 128;
const MAX_SUPPORTING_FILE_LENGTH: usize = 260;
const MAX_SUPPORTING_FILES: usize = 128;
const MAX_METADATA_BYTES: usize = 16 * 1024;
const ALLOWED_KINDS: &[&str] = &[
    "html",
    "deck",
    "react-component",
    "markdown-document",
    "svg",
    "diagram",
    "code-snippet",
    "mini-app",
    "design-system",
];
const ALLOWED_RENDERERS: &[&str] = &[
    "html",
    "deck-html",
    "react-component",
    "markdown",
    "svg",
    "diagram",
    "code",
    "mini-app",
    "design-system",
];
const ALLOWED_EXPORTS: &[&str] = &["html", "pdf", "zip", "jsx", "md", "svg", "txt"];
const ALLOWED_STATUS: &[&str] = &["streaming", "complete", "error"];

/// A JavaScript string's `length` (UTF-16 code units).
fn js_len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// JavaScript's `String.prototype.trim`: WhiteSpace and LineTerminator code points.
fn js_trim(s: &str) -> &str {
    fn js_space(c: char) -> bool {
        matches!(
            c,
            '\u{9}'
                | '\u{a}'
                | '\u{b}'
                | '\u{c}'
                | '\u{d}'
                | ' '
                | '\u{a0}'
                | '\u{1680}'
                | '\u{2000}'
                ..='\u{200a}'
                    | '\u{2028}'
                    | '\u{2029}'
                    | '\u{202f}'
                    | '\u{205f}'
                    | '\u{3000}'
                    | '\u{feff}'
        )
    }
    s.trim_matches(js_space)
}

/// `validateBoundedString` (`artifacts/manifest.ts:55-65`): passes when `None` would be returned.
fn bounded_string_ok(value: &Js, max_len: usize, allow_empty: bool) -> bool {
    let Js::Str(s) = value else { return false };
    (allow_empty || !s.is_empty()) && js_len(s) <= max_len
}

/// `validateSupportingPath` (`artifacts/manifest.ts:67-84`): passes when no error is returned.
fn supporting_path_ok(value: &Js) -> bool {
    let Js::Str(value) = value else { return false };
    if value.is_empty() || js_len(value) > MAX_SUPPORTING_FILE_LENGTH {
        return false;
    }
    let b = value.as_bytes();
    if (b.len() >= 2 && b[0].is_ascii_alphabetic() && b[1] == b':') || value.starts_with('/') {
        return false;
    }
    if value.contains('\0') {
        return false;
    }
    let normalized = value.replace('\\', "/");
    if normalized.contains("..") {
        return false;
    }
    let parts: Vec<&str> = normalized.split('/').filter(|p| !p.is_empty()).collect();
    !parts.is_empty() && !parts.iter().any(|p| *p == "." || *p == "..")
}

/// `parsePersistedManifest(raw, fallbackEntry) !== null` (`artifacts/manifest.ts:251-262`, with
/// `validateArtifactManifestInput` at 86-215; `sanitizeManifest` never fails, so a manifest is
/// valid exactly when validation passes). `JSON.parse` is [`Js::parse`], which refuses numbers past
/// f64, nesting past 128 levels and lone surrogate escapes, all of which JavaScript reads.
fn persisted_manifest_is_valid(raw: &str, fallback_entry: &str) -> bool {
    let Some(parsed) = Js::parse(raw) else {
        return false;
    };
    // `!parsed || parsed.version !== 1`: only an object has a `version`.
    if !parsed.is_record() || parsed.get("version").and_then(Js::as_f64) != Some(1.0) {
        return false;
    }
    let field = |key: &str| parsed.get(key);
    let entry = match field("entry") {
        Some(Js::Str(s)) if !s.is_empty() => s.as_str(),
        _ => fallback_entry,
    };
    // validateArtifactManifestInput (manifest.ts:86-215).
    if !field("kind").is_some_and(|k| bounded_string_ok(k, 64, false))
        || !field("kind")
            .and_then(Js::as_str)
            .is_some_and(|k| ALLOWED_KINDS.contains(&k))
    {
        return false;
    }
    if !field("renderer").is_some_and(|r| bounded_string_ok(r, 64, false))
        || !field("renderer")
            .and_then(Js::as_str)
            .is_some_and(|r| ALLOWED_RENDERERS.contains(&r))
    {
        return false;
    }
    match field("exports").and_then(Js::as_array) {
        Some(exports) if !exports.is_empty() => {
            if !exports
                .iter()
                .all(|e| e.as_str().is_some_and(|e| ALLOWED_EXPORTS.contains(&e)))
            {
                return false;
            }
        }
        _ => return false,
    }
    if let Some(status) = field("status")
        && !status.as_str().is_some_and(|s| ALLOWED_STATUS.contains(&s))
    {
        return false;
    }
    if let Some(primary) = field("primary")
        && *primary != Js::Bool(true)
        && !supporting_path_ok(primary)
    {
        return false;
    }
    if let Some(files) = field("supportingFiles") {
        let Some(files) = files.as_array() else {
            return false;
        };
        if files.len() > MAX_SUPPORTING_FILES || !files.iter().all(supporting_path_ok) {
            return false;
        }
    }
    if let Some(title) = field("title")
        && !bounded_string_ok(title, MAX_TITLE_LENGTH, false)
    {
        return false;
    }
    if let Some(skill) = field("sourceSkillId")
        && !bounded_string_ok(skill, MAX_SOURCE_SKILL_ID_LENGTH, true)
    {
        return false;
    }
    if let Some(ds) = field("designSystemId")
        && *ds != Js::Null
        && !bounded_string_ok(ds, MAX_DESIGN_SYSTEM_ID_LENGTH, true)
    {
        return false;
    }
    if let Some(metadata) = field("metadata")
        && (!metadata.is_record() || metadata.stringify().len() > MAX_METADATA_BYTES)
    {
        return false;
    }
    let manifest_entry = match field("entry") {
        Some(Js::Str(s)) if !js_trim(s).is_empty() => js_trim(s),
        _ => entry,
    };
    supporting_path_ok(&Js::Str(manifest_entry.to_owned()))
}

// ---- SHA-1 (node:crypto createHash('sha1'), run-artifact-fs.ts:131) ------------------------

/// SHA-1 of the bytes, as lower-case hex (`createHash('sha1').update(bytes).digest('hex')`).
pub(crate) fn sha1_hex(data: &[u8]) -> String {
    let mut h: [u32; 5] = [
        0x6745_2301,
        0xEFCD_AB89,
        0x98BA_DCFE,
        0x1032_5476,
        0xC3D2_E1F0,
    ];
    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut message = data.to_vec();
    message.push(0x80);
    while message.len() % 64 != 56 {
        message.push(0);
    }
    message.extend_from_slice(&bit_len.to_be_bytes());
    for block in message.as_chunks::<64>().0 {
        let mut w = [0u32; 80];
        for (i, word) in block.as_chunks::<4>().0.iter().enumerate() {
            w[i] = u32::from_be_bytes(*word);
        }
        for i in 16..80 {
            w[i] = (w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]).rotate_left(1);
        }
        let [mut a, mut b, mut c, mut d, mut e] = h;
        for (i, wi) in w.iter().enumerate() {
            let (f, k) = match i {
                0..=19 => ((b & c) | (!b & d), 0x5A82_7999),
                20..=39 => (b ^ c ^ d, 0x6ED9_EBA1),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8F1B_BCDC),
                _ => (b ^ c ^ d, 0xCA62_C1D6),
            };
            let temp = a
                .rotate_left(5)
                .wrapping_add(f)
                .wrapping_add(e)
                .wrapping_add(k)
                .wrapping_add(*wi);
            e = d;
            d = c;
            c = b.rotate_left(30);
            b = a;
            a = temp;
        }
        for (slot, v) in h.iter_mut().zip([a, b, c, d, e]) {
            *slot = slot.wrapping_add(v);
        }
    }
    h.iter().map(|v| format!("{v:08x}")).collect()
}

// ---- POSIX paths as Node's node:path writes them ---------------------------------------------

/// Node's `normalizeString` for POSIX (`lib/path.js`).
fn normalize_string(path: &str, allow_above_root: bool) -> String {
    let bytes = path.as_bytes();
    let mut res = String::new();
    let mut last_segment_length: usize = 0;
    let mut last_slash: isize = -1;
    let mut dots: i32 = 0;
    let mut code = 0u8;
    let len = isize::try_from(bytes.len()).unwrap_or(isize::MAX);
    let mut i: isize = 0;
    while i <= len {
        if i < len {
            code = bytes[i.unsigned_abs()];
        } else if code == b'/' {
            break;
        } else {
            code = b'/';
        }
        if code == b'/' {
            if last_slash == i - 1 || dots == 1 {
                // A run of slashes or a "." segment: nothing to add.
            } else if dots == 2 {
                let ends_in_dotdot =
                    res.len() >= 2 && last_segment_length == 2 && res.ends_with("..");
                if !ends_in_dotdot {
                    if res.len() > 2 {
                        match res.rfind('/') {
                            None => {
                                res.clear();
                                last_segment_length = 0;
                            }
                            Some(at) => {
                                res.truncate(at);
                                last_segment_length = match res.rfind('/') {
                                    Some(s) => res.len() - 1 - s,
                                    None => res.len(),
                                };
                            }
                        }
                        last_slash = i;
                        dots = 0;
                        i += 1;
                        continue;
                    } else if !res.is_empty() {
                        res.clear();
                        last_segment_length = 0;
                        last_slash = i;
                        dots = 0;
                        i += 1;
                        continue;
                    }
                }
                if allow_above_root {
                    res.push_str(if res.is_empty() { ".." } else { "/.." });
                    last_segment_length = 2;
                }
            } else {
                let from = (last_slash + 1).unsigned_abs();
                let segment = &path[from..i.unsigned_abs()];
                if !res.is_empty() {
                    res.push('/');
                }
                res.push_str(segment);
                last_segment_length = (i - last_slash - 1).unsigned_abs();
            }
            last_slash = i;
            dots = 0;
        } else if code == b'.' && dots != -1 {
            dots += 1;
        } else {
            dots = -1;
        }
        i += 1;
    }
    res
}

/// Node's `path.normalize` (POSIX).
fn normalize(path: &str) -> String {
    if path.is_empty() {
        return ".".to_owned();
    }
    let absolute = path.starts_with('/');
    let trailing = path.ends_with('/');
    let mut out = normalize_string(path, !absolute);
    if out.is_empty() {
        if absolute {
            return "/".to_owned();
        }
        return if trailing { "./" } else { "." }.to_owned();
    }
    if trailing {
        out.push('/');
    }
    if absolute { format!("/{out}") } else { out }
}

/// Node's `path.join(dir, name)` (POSIX).
fn join(dir: &str, name: &str) -> String {
    match (dir.is_empty(), name.is_empty()) {
        (true, true) => ".".to_owned(),
        (true, false) => normalize(name),
        (false, true) => normalize(dir),
        (false, false) => normalize(&format!("{dir}/{name}")),
    }
}

/// Node's `path.resolve(path)` (POSIX); a relative path is taken from the process's working
/// directory, as Node takes it from `process.cwd()`.
fn resolve(path: &str) -> String {
    let mut joined = path.to_owned();
    if !path.starts_with('/') {
        let cwd = std::env::current_dir()
            .map(|d| d.to_string_lossy().into_owned())
            .unwrap_or_default();
        joined = if path.is_empty() {
            cwd
        } else {
            format!("{cwd}/{path}")
        };
    }
    let absolute = joined.starts_with('/');
    let out = normalize_string(&joined, !absolute);
    if absolute {
        format!("/{out}")
    } else if out.is_empty() {
        ".".to_owned()
    } else {
        out
    }
}

/// Node's `path.relative(from, to)` (POSIX).
fn relative(from: &str, to: &str) -> String {
    if from == to {
        return String::new();
    }
    let from = resolve(from);
    let to = resolve(to);
    if from == to {
        return String::new();
    }
    let (fb, tb) = (from.as_bytes(), to.as_bytes());
    let from_start = 1;
    let from_end = fb.len();
    let from_len = from_end - from_start;
    let to_start = 1;
    let to_len = tb.len() - to_start;
    let length = from_len.min(to_len);
    let mut last_common_sep: isize = -1;
    let mut i = 0;
    while i < length {
        let code = fb[from_start + i];
        if code != tb[to_start + i] {
            break;
        } else if code == b'/' {
            last_common_sep = isize::try_from(i).unwrap_or(-1);
        }
        i += 1;
    }
    if i == length {
        if to_len > length {
            if tb[to_start + i] == b'/' {
                return to[to_start + i + 1..].to_owned();
            }
            if i == 0 {
                return to[to_start + i..].to_owned();
            }
        } else if from_len > length {
            if fb[from_start + i] == b'/' {
                last_common_sep = isize::try_from(i).unwrap_or(-1);
            } else if i == 0 {
                last_common_sep = 0;
            }
        }
    }
    let mut out = String::new();
    let mut j = (isize::try_from(from_start).unwrap_or(0) + last_common_sep + 1).unsigned_abs();
    while j <= from_end {
        if j == from_end || fb[j] == b'/' {
            out.push_str(if out.is_empty() { ".." } else { "/.." });
        }
        j += 1;
    }
    let tail_from = (isize::try_from(to_start).unwrap_or(0) + last_common_sep).unsigned_abs();
    format!("{out}{}", &to[tail_from..])
}

// ---- the snapshot (run-artifact-fs.ts:105-252) ----------------------------------------------

/// `ArtifactFingerprint` (`run-artifact-fs.ts:105-119`).
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct ArtifactFingerprint {
    pub(crate) size: u64,
    /// `fs.statSync(file).mtimeMs`: `sec * 1000 + nsec / 1e6` in f64, as Node computes it.
    pub(crate) mtime_ms: f64,
    /// SHA-1 hex of the content for a tracked file up to 1 MiB that could be read, else `None`.
    pub(crate) hash: Option<String>,
    /// Tracked only because of a valid `.artifact.json` sidecar (`manifestBacked: true`).
    pub(crate) manifest_backed: bool,
}

impl ArtifactFingerprint {
    /// The fingerprint as the daemon's object (`{ size, mtimeMs, hash, manifestBacked? }`).
    #[cfg_attr(not(test), allow(dead_code))] // Read by the golden test; not wired yet.
    pub(crate) fn to_js(&self) -> Js {
        #[allow(clippy::cast_precision_loss)] // As JavaScript holds it.
        let size = self.size as f64;
        let mut out = Js::obj()
            .with("size", size)
            .with("mtimeMs", self.mtime_ms)
            .with("hash", self.hash.clone());
        if self.manifest_backed {
            out.set("manifestBacked", Js::Bool(true));
        }
        out
    }
}

/// `ArtifactSnapshot` (`run-artifact-fs.ts:156-162`): path -> fingerprint in the order the walk met
/// the files, plus the coverage the daemon keeps in its `snapshotCoverage` WeakMap. A snapshot no
/// scan made ([`Default`]) has no coverage, as a `new Map()` has none in the daemon.
#[derive(Debug, Clone, Default)]
pub(crate) struct ArtifactSnapshot {
    entries: Vec<(String, ArtifactFingerprint)>,
    index: HashMap<String, usize>,
    complete: bool,
}

impl ArtifactSnapshot {
    /// `snapshot.get(path)`.
    pub(crate) fn get(&self, path: &str) -> Option<&ArtifactFingerprint> {
        self.index.get(path).map(|&at| &self.entries[at].1)
    }

    /// `snapshot.set(path, fingerprint)`: a path already there keeps its place.
    pub(crate) fn set(&mut self, path: String, fingerprint: ArtifactFingerprint) {
        if let Some(&at) = self.index.get(&path) {
            self.entries[at].1 = fingerprint;
            return;
        }
        self.index.insert(path.clone(), self.entries.len());
        self.entries.push((path, fingerprint));
    }

    /// The entries in the order the walk met them.
    pub(crate) fn iter(&self) -> impl Iterator<Item = (&str, &ArtifactFingerprint)> {
        self.entries.iter().map(|(path, fp)| (path.as_str(), fp))
    }

    /// `snapshot.keys()`.
    pub(crate) fn keys(&self) -> impl Iterator<Item = &str> {
        self.entries.iter().map(|(path, _)| path.as_str())
    }

    #[cfg_attr(not(test), allow(dead_code))] // Read by the golden test; not wired yet.
    pub(crate) fn len(&self) -> usize {
        self.entries.len()
    }

    /// `snapshotCoverage.get(snapshot) === true`: the scan read every directory and file it meant
    /// to and stopped at no cap.
    pub(crate) fn is_complete(&self) -> bool {
        self.complete
    }
}

/// `IGNORED_DIR_NAMES` (`run-artifact-fs.ts:166-175`).
const IGNORED_DIR_NAMES: &[&str] = &[
    "node_modules",
    ".git",
    ".tmp",
    "dist",
    "build",
    ".next",
    ".cache",
    ".turbo",
];
/// `MAX_FILES` (`run-artifact-fs.ts:180`): tracked files a snapshot holds at most.
const MAX_FILES: usize = 5000;
/// `MAX_OTHER_FILES` (`run-artifact-fs.ts:187`): other files a snapshot holds at most.
const MAX_OTHER_FILES: usize = 5000;
/// `HASH_MAX_BYTES` (`run-artifact-fs.ts:124`).
const HASH_MAX_BYTES: u64 = 1024 * 1024;

/// One walk of `snapshotProjectArtifacts`.
struct Walk {
    snapshot: ArtifactSnapshot,
    complete: bool,
    tracked_count: usize,
    other_count: usize,
}

impl Walk {
    fn both_caps_reached(&self) -> bool {
        self.tracked_count >= MAX_FILES && self.other_count >= MAX_OTHER_FILES
    }

    /// `walk(dir)` (`run-artifact-fs.ts:211-248`).
    fn walk(&mut self, dir: &str) {
        if self.both_caps_reached() {
            self.complete = false;
            return;
        }
        // `fs.readdirSync(dir, { withFileTypes: true })`: libuv's scandir, sorted by strcmp.
        let Ok(reader) = std::fs::read_dir(dir) else {
            self.complete = false;
            return;
        };
        let mut entries = Vec::new();
        for entry in reader {
            let Ok(entry) = entry else {
                self.complete = false;
                return;
            };
            entries.push((entry.file_name(), entry.file_type().ok()));
        }
        entries.sort_by(|a, b| a.0.as_bytes().cmp(b.0.as_bytes()));
        for (raw_name, file_type) in entries {
            if self.both_caps_reached() {
                self.complete = false;
                return;
            }
            let Some(file_type) = file_type else { continue };
            // Node reads a name that is not UTF-8 with replacement characters, and then finds no
            // directory or file at the path it builds from it.
            let lossy = raw_name.to_string_lossy();
            let exact = raw_name.to_str();
            if file_type.is_dir() {
                if IGNORED_DIR_NAMES.contains(&lossy.as_ref()) || lossy.starts_with('.') {
                    continue;
                }
                match exact {
                    Some(name) => self.walk(&join(dir, name)),
                    None => self.complete = false,
                }
            } else if file_type.is_file() && !is_manifest_sidecar_path(&lossy) {
                let Some(name) = exact else {
                    self.complete = false;
                    continue;
                };
                self.file(dir, name);
            }
        }
    }

    /// One regular file of `walk` (`run-artifact-fs.ts:225-245`).
    fn file(&mut self, dir: &str, name: &str) {
        let full = join(dir, name);
        let tracked = is_tracked_run_file(name);
        let manifest_backed = !tracked && has_valid_manifest_sidecar(&full, name);
        let tracked_for_budget = tracked || manifest_backed;
        let over = if tracked_for_budget {
            self.tracked_count >= MAX_FILES
        } else {
            self.other_count >= MAX_OTHER_FILES
        };
        if over {
            self.complete = false;
            return;
        }
        let Ok(stat) = std::fs::metadata(&full) else {
            // Race (file removed mid-walk) or permission error: skipped.
            self.complete = false;
            return;
        };
        let size = stat.len();
        let mtime_ms = mtime_ms(&stat);
        let mut hash = None;
        if tracked_for_budget && size <= HASH_MAX_BYTES {
            match std::fs::read(&full) {
                Ok(bytes) => hash = Some(sha1_hex(&bytes)),
                Err(_) => self.complete = false,
            }
        }
        self.snapshot.set(
            full,
            ArtifactFingerprint {
                size,
                mtime_ms,
                hash,
                manifest_backed,
            },
        );
        if tracked_for_budget {
            self.tracked_count += 1;
        } else {
            self.other_count += 1;
        }
    }
}

/// `stats.mtimeMs` as Node computes it from the stat's seconds and nanoseconds (both held as f64):
/// `sec * 1000 + nsec / 1e6`.
#[allow(clippy::cast_precision_loss)] // As Node holds them.
fn mtime_ms(stat: &std::fs::Metadata) -> f64 {
    stat.mtime() as f64 * 1000.0 + stat.mtime_nsec() as f64 / 1e6
}

/// `snapshotProjectArtifacts(rootDir)` (`run-artifact-fs.ts:197-252`): walks `root_dir` (directories
/// sorted by name, dot directories and `IGNORED_DIR_NAMES` skipped, symlinks skipped, `.artifact.json`
/// sidecars never fingerprinted) and fingerprints every file under it. Tracked files (artifact
/// extensions, `DESIGN.md`, render dependencies, and files with a valid manifest sidecar) get a
/// content hash when up to 1 MiB; other files only size and mtime. Each class stops at 5000 files.
/// Keys are `path.join(dir, name)` strings. Best effort: a directory or file that cannot be read
/// is left out and the snapshot is marked incomplete; a missing root gives an empty, incomplete
/// snapshot. The daemon's run start uses `snapshotProjectArtifactsAsync` (lines 259-333), whose
/// result is the same except that it counts a file against its cap before the stat, so a file whose
/// stat fails still takes a place there; call this one off the async runtime (`spawn_blocking`).
pub(crate) fn snapshot_project_artifacts(root_dir: &str) -> ArtifactSnapshot {
    let mut walk = Walk {
        snapshot: ArtifactSnapshot::default(),
        complete: true,
        tracked_count: 0,
        other_count: 0,
    };
    walk.walk(root_dir);
    let mut snapshot = walk.snapshot;
    snapshot.complete = walk.complete;
    snapshot
}

// ---- the diff (run-artifact-fs.ts:335-460) --------------------------------------------------

/// `RunArtifactDiff` (`run-artifact-fs.ts:335-380`).
#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct RunArtifactDiff {
    /// Artifact files (or manifest-backed files) present after the run and not before.
    pub(crate) created: u64,
    /// Artifact files present before and after whose size, mtime or hash changed.
    pub(crate) modified: u64,
    /// `created + modified` (`run_finished.artifact_count`).
    pub(crate) touched: u64,
    /// A `DESIGN.md` was created or changed.
    pub(crate) design_system_created: bool,
    /// `preview/*.html` modules created or changed.
    pub(crate) preview_module_count: u64,
    /// Snapshot keys (absolute as the walk built them) of the artifact files created or changed.
    pub(crate) touched_paths: Vec<String>,
    pub(crate) content_created: u64,
    pub(crate) content_modified: u64,
    /// `contentCreated + contentModified`.
    pub(crate) content_touched: u64,
    pub(crate) content_touched_paths: Vec<String>,
    pub(crate) render_dependency_touched: u64,
    pub(crate) render_dependency_touched_paths: Vec<String>,
    pub(crate) supporting_media_touched: u64,
    /// Files of any kind created or changed (`run_finished.files_written_count`).
    pub(crate) files_written: u64,
    /// `filesWrittenUnknown: true`: either snapshot was incomplete or made by no scan.
    pub(crate) files_written_unknown: bool,
}

impl RunArtifactDiff {
    /// The diff as the daemon's object, in its key order; `filesWrittenUnknown` only when true.
    #[cfg_attr(not(test), allow(dead_code))] // Read by the golden test; not wired yet.
    pub(crate) fn to_js(&self) -> Js {
        #[allow(clippy::cast_precision_loss)] // Counts, as JavaScript holds them.
        let n = |v: u64| Js::Num(v as f64);
        let list = |paths: &[String]| Js::Arr(paths.iter().cloned().map(Js::Str).collect());
        let mut out = Js::obj()
            .with("created", n(self.created))
            .with("modified", n(self.modified))
            .with("touched", n(self.touched))
            .with("designSystemCreated", self.design_system_created)
            .with("previewModuleCount", n(self.preview_module_count))
            .with("touchedPaths", list(&self.touched_paths))
            .with("contentCreated", n(self.content_created))
            .with("contentModified", n(self.content_modified))
            .with("contentTouched", n(self.content_touched))
            .with("contentTouchedPaths", list(&self.content_touched_paths))
            .with("renderDependencyTouched", n(self.render_dependency_touched))
            .with(
                "renderDependencyTouchedPaths",
                list(&self.render_dependency_touched_paths),
            )
            .with("supportingMediaTouched", n(self.supporting_media_touched))
            .with("filesWritten", n(self.files_written));
        if self.files_written_unknown {
            out.set("filesWrittenUnknown", Js::Bool(true));
        }
        out
    }
}

/// `diffRunArtifacts(before, after)` (`run-artifact-fs.ts:386-460`): walks `after` in its order; a
/// path is written when it is new or its size, mtime or hash changed (deletions are ignored).
/// Content changes compare hashes when both sides have one, else size and mtime. Paths are
/// classified with backslashes read as slashes.
pub(crate) fn diff_run_artifacts(
    before: &ArtifactSnapshot,
    after: &ArtifactSnapshot,
) -> RunArtifactDiff {
    let mut d = RunArtifactDiff::default();
    for (file_path, fingerprint) in after.iter() {
        let prior = before.get(file_path);
        let is_new = prior.is_none();
        let is_changed = prior.is_some_and(|p| {
            p.size != fingerprint.size
                || p.mtime_ms != fingerprint.mtime_ms
                || p.hash != fingerprint.hash
        });
        if !is_new && !is_changed {
            continue;
        }
        d.files_written += 1;
        let content_changed = match prior {
            None => true,
            Some(p) => match (&p.hash, &fingerprint.hash) {
                (Some(a), Some(b)) => a != b,
                _ => p.size != fingerprint.size || p.mtime_ms != fingerprint.mtime_ms,
            },
        };
        let classify_path = file_path.replace('\\', "/");
        if is_artifact_path(&classify_path) || fingerprint.manifest_backed {
            if is_new {
                d.created += 1;
            } else {
                d.modified += 1;
            }
            d.touched_paths.push(file_path.to_owned());
            if content_changed {
                if is_new {
                    d.content_created += 1;
                } else {
                    d.content_modified += 1;
                }
                d.content_touched_paths.push(file_path.to_owned());
                if is_supporting_media_path(&classify_path) {
                    d.supporting_media_touched += 1;
                }
            }
        }
        if content_changed && is_render_dependency_path(&classify_path) {
            d.render_dependency_touched += 1;
            d.render_dependency_touched_paths.push(file_path.to_owned());
        }
        if is_preview_module_path(&classify_path) {
            d.preview_module_count += 1;
        }
        if is_design_system_file(&classify_path) {
            d.design_system_created = true;
        }
    }
    d.touched = d.created + d.modified;
    d.content_touched = d.content_created + d.content_modified;
    d.files_written_unknown = !before.is_complete() || !after.is_complete();
    d
}

// ---- what the run finish makes of a diff (run-artifact-fs.ts:462-515) ------------------------

/// `PrimaryArtifactChange` (`run-artifact-fs.ts:462`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(not(test), allow(dead_code))] // Read by the golden test; not wired yet.
pub(crate) enum PrimaryArtifactChange {
    None,
    Created,
    Modified,
}

impl PrimaryArtifactChange {
    #[cfg_attr(not(test), allow(dead_code))] // Read by the golden test; not wired yet.
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            PrimaryArtifactChange::None => "none",
            PrimaryArtifactChange::Created => "created",
            PrimaryArtifactChange::Modified => "modified",
        }
    }
}

/// The path ends in one of the extensions (ASCII case-insensitive, as a `/\.(?:…)$/i` test).
fn ends_with_ext(path: &str, exts: &[&str]) -> bool {
    exts.iter().any(|ext| {
        path.len() > ext.len()
            && path.as_bytes()[path.len() - ext.len() - 1] == b'.'
            && path.as_bytes()[path.len() - ext.len()..].eq_ignore_ascii_case(ext.as_bytes())
    })
}

/// `primaryArtifactChangeForRun(input)` (`run-artifact-fs.ts:464-503`): `None` (the daemon's
/// `undefined`) for a design-system project, an `ask` or `plan` turn, or a run that asked for
/// clarification.
#[cfg_attr(not(test), allow(dead_code))] // Read by the golden test; not wired yet.
pub(crate) fn primary_artifact_change_for_run(
    diff: &RunArtifactDiff,
    project_kind: Option<&str>,
    had_existing_artifacts: bool,
    interaction_mode: Option<&str>,
    clarification_requested: bool,
) -> Option<PrimaryArtifactChange> {
    if project_kind == Some("design_system")
        || matches!(interaction_mode, Some("ask" | "plan"))
        || clarification_requested
    {
        return None;
    }
    let touched_any = |exts: &[&str]| {
        diff.content_touched_paths
            .iter()
            .any(|p| ends_with_ext(p, exts))
    };
    let changed = match project_kind {
        Some("prototype" | "live_artifact" | "slide_deck" | "template") => {
            touched_any(&["html", "htm"]) || diff.render_dependency_touched > 0
        }
        Some("image") => touched_any(&["png", "jpg", "jpeg", "gif", "webp", "avif", "svg"]),
        Some("video") => touched_any(&["mp4", "mov", "webm"]),
        Some("audio") => touched_any(&["mp3", "wav", "m4a"]),
        _ => diff.content_touched > 0 || diff.render_dependency_touched > 0,
    };
    Some(if !changed {
        PrimaryArtifactChange::None
    } else if had_existing_artifacts {
        PrimaryArtifactChange::Modified
    } else {
        PrimaryArtifactChange::Created
    })
}

/// `supportingAssetFilesChangedForRun(diff, projectKind)` (`run-artifact-fs.ts:505-515`).
#[cfg_attr(not(test), allow(dead_code))] // Read by the golden test; not wired yet.
pub(crate) fn supporting_asset_files_changed_for_run(
    diff: &RunArtifactDiff,
    project_kind: Option<&str>,
) -> Option<u64> {
    matches!(
        project_kind,
        Some("prototype" | "live_artifact" | "slide_deck" | "template")
    )
    .then_some(diff.supporting_media_touched)
}

// ---- per-run baselines (run-artifact-fs.ts:517-559) -----------------------------------------

/// `RunArtifactBaseline` (`run-artifact-fs.ts:517-527`).
#[derive(Debug, Clone)]
pub(crate) struct RunArtifactBaseline {
    pub(crate) cwd: String,
    pub(crate) before: ArtifactSnapshot,
    /// Another run was open in the same cwd while this one ran, so its diff is not trusted.
    pub(crate) contended: bool,
}

/// `createRunArtifactBaselines(cap)` (`run-artifact-fs.ts:533-559`): baselines by run id in the
/// order they were first remembered.
#[derive(Debug)]
pub(crate) struct RunArtifactBaselines {
    cap: usize,
    baselines: Vec<(String, RunArtifactBaseline)>,
}

impl Default for RunArtifactBaselines {
    /// The daemon's `createRunArtifactBaselines()`: cap 2000.
    fn default() -> Self {
        RunArtifactBaselines::new(2000)
    }
}

impl RunArtifactBaselines {
    pub(crate) fn new(cap: usize) -> Self {
        RunArtifactBaselines {
            cap,
            baselines: Vec::new(),
        }
    }

    /// `remember(runId, cwd, before)`: at the cap the oldest baseline goes first; every other open
    /// run in the same cwd, and this one, become contended. A run id already held keeps its place.
    pub(crate) fn remember(&mut self, run_id: &str, cwd: &str, before: ArtifactSnapshot) {
        if self.baselines.len() >= self.cap && !self.baselines.is_empty() {
            self.baselines.remove(0);
        }
        let mut contended = false;
        for (id, other) in &mut self.baselines {
            if id != run_id && other.cwd == cwd {
                other.contended = true;
                contended = true;
            }
        }
        let baseline = RunArtifactBaseline {
            cwd: cwd.to_owned(),
            before,
            contended,
        };
        match self.baselines.iter_mut().find(|(id, _)| id == run_id) {
            Some(slot) => slot.1 = baseline,
            None => self.baselines.push((run_id.to_owned(), baseline)),
        }
    }

    /// `peek(runId)`.
    #[cfg_attr(not(test), allow(dead_code))] // Read by the golden test; not wired yet.
    pub(crate) fn peek(&self, run_id: &str) -> Option<&RunArtifactBaseline> {
        self.baselines
            .iter()
            .find(|(id, _)| id == run_id)
            .map(|(_, b)| b)
    }

    /// `take(runId)`.
    pub(crate) fn take(&mut self, run_id: &str) -> Option<RunArtifactBaseline> {
        let at = self.baselines.iter().position(|(id, _)| id == run_id)?;
        Some(self.baselines.remove(at).1)
    }
}

// ---- paths the run finish keeps (server.ts:12424-12433, run-deliverable-validation.ts:51-56) --

/// `run.artifactPaths` from a diff's touched paths (`server.ts:12424-12433`): each made relative
/// to `cwd` (`path.relative`), backslashes turned into slashes, and the empty path, `..`, paths
/// starting `../` and absolute paths dropped.
pub(crate) fn run_artifact_paths(cwd: &str, touched_paths: &[String]) -> Vec<String> {
    touched_paths
        .iter()
        .map(|file_path| relative(cwd, file_path).replace('\\', "/"))
        .filter(|p| !p.is_empty() && p != ".." && !p.starts_with("../") && !p.starts_with('/'))
        .collect()
}

/// `inferBaselineHtmlEntry(projectRoot, paths)` (`run-deliverable-validation.ts:51-56`): of the
/// paths directly in the project root that end `.htm` or `.html` (any case), `index.html` when it
/// is there, else the only one, else `None`.
pub(crate) fn infer_baseline_html_entry<'a>(
    project_root: &str,
    paths: impl IntoIterator<Item = &'a str>,
) -> Option<String> {
    let root_html: Vec<String> = paths
        .into_iter()
        .map(|file| relative(project_root, file))
        .filter(|file| !file.contains('/') && ends_with_ext(file, &["html", "htm"]))
        .collect();
    if root_html.iter().any(|f| f == "index.html") {
        return Some("index.html".to_owned());
    }
    match root_html.as_slice() {
        [only] => Some(only.clone()),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use std::os::unix::fs::PermissionsExt as _;
    use std::path::Path;
    use std::time::{Duration, UNIX_EPOCH};

    use super::*;

    /// `tools/parity/artifact-fs-golden.mjs --write` writes it from the compiled daemon.
    const GOLDEN: &str = include_str!("golden/artifact_fs.json");
    const MARK: &str = "<root>";

    fn arr(v: &Js) -> &[Js] {
        v.as_array().map_or(&[], Vec::as_slice)
    }
    fn s(v: &Js) -> &str {
        v.as_str().expect("a string")
    }
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    fn int(v: &Js) -> u64 {
        v.as_f64().expect("a number") as u64
    }

    fn unlock_all(dir: &Path) {
        let Ok(meta) = std::fs::symlink_metadata(dir) else {
            return;
        };
        if !meta.is_dir() {
            return;
        }
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o755)).expect("chmod dir");
        for entry in std::fs::read_dir(dir).expect("read dir") {
            let entry = entry.expect("entry");
            let kind = entry.file_type().expect("type");
            if kind.is_dir() {
                unlock_all(&entry.path());
            } else if !kind.is_symlink() {
                std::fs::set_permissions(entry.path(), std::fs::Permissions::from_mode(0o644))
                    .expect("chmod file");
            }
        }
    }

    fn content(spec: &Js) -> Vec<u8> {
        match spec {
            Js::Str(text) => text.as_bytes().to_vec(),
            _ => {
                let fill = u8::try_from(int(spec.get("fill").expect("fill"))).expect("a byte");
                vec![fill; usize::try_from(int(spec.get("len").expect("len"))).expect("len")]
            }
        }
    }

    fn write_file(full: &Path, bytes: &[u8], sec: u64, nsec: u64) {
        std::fs::create_dir_all(full.parent().expect("parent")).expect("mkdir");
        std::fs::write(full, bytes).expect("write");
        let at = UNIX_EPOCH + Duration::new(sec, u32::try_from(nsec).expect("nsec"));
        let file = std::fs::File::options()
            .write(true)
            .open(full)
            .expect("open");
        file.set_modified(at).expect("set mtime");
    }

    /// Rebuilds a recorded tree under `real` (wiped first), as the golden script built it.
    fn build(real: &Path, tree: &Js) {
        unlock_all(real);
        if real.exists() {
            std::fs::remove_dir_all(real).expect("wipe");
        }
        std::fs::create_dir_all(real).expect("mkdir root");
        for dir in arr(tree.get("dirs").expect("dirs")) {
            std::fs::create_dir_all(real.join(s(&arr(dir)[0]))).expect("mkdir");
        }
        let files = arr(tree.get("files").expect("files"));
        for file in files {
            let f = arr(file);
            write_file(
                &real.join(s(&f[0])),
                &content(&f[1]),
                int(&f[2]),
                int(&f[3]),
            );
        }
        for bulk in arr(tree.get("bulk").expect("bulk")) {
            let b = arr(bulk);
            let bytes = content(&b[4]);
            for i in 0..int(&b[3]) {
                let name = format!("{}{i:05}{}", s(&b[1]), s(&b[2]));
                write_file(
                    &real.join(s(&b[0])).join(name),
                    &bytes,
                    int(&b[5]),
                    int(&b[6]),
                );
            }
        }
        for link in arr(tree.get("links").expect("links")) {
            let l = arr(link);
            std::os::unix::fs::symlink(s(&l[1]), real.join(s(&l[0]))).expect("symlink");
        }
        for file in files {
            let f = arr(file);
            if f[4].as_f64().is_some() {
                let mode = u32::try_from(int(&f[4])).expect("mode");
                assert!(mode < 0o1000, "{mode}");
                std::fs::set_permissions(
                    real.join(s(&f[0])),
                    std::fs::Permissions::from_mode(mode),
                )
                .expect("chmod");
            }
        }
        let mut dirs: Vec<&Js> = arr(tree.get("dirs").expect("dirs")).iter().collect();
        dirs.sort_by_key(|d| std::cmp::Reverse(s(&arr(d)[0]).len()));
        for dir in dirs {
            let d = arr(dir);
            if d[1].as_f64().is_some() {
                let mode = u32::try_from(int(&d[1])).expect("mode");
                std::fs::set_permissions(
                    real.join(s(&d[0])),
                    std::fs::Permissions::from_mode(mode),
                )
                .expect("chmod dir");
            }
        }
    }

    fn mask(real: &str, path: &str) -> String {
        if path == real {
            return MARK.to_owned();
        }
        let rest = path
            .strip_prefix(real)
            .filter(|rest| rest.starts_with('/'))
            .unwrap_or_else(|| panic!("outside the root: {path}"));
        format!("{MARK}{rest}")
    }

    fn masked_snapshot(real: &str, snapshot: &ArtifactSnapshot) -> Js {
        Js::Arr(
            snapshot
                .iter()
                .map(|(path, fp)| Js::Arr(vec![Js::Str(mask(real, path)), fp.to_js()]))
                .collect(),
        )
    }

    fn masked_diff(real: &str, diff: &RunArtifactDiff) -> Js {
        let mut diff = diff.clone();
        for list in [
            &mut diff.touched_paths,
            &mut diff.content_touched_paths,
            &mut diff.render_dependency_touched_paths,
        ] {
            for path in list.iter_mut() {
                *path = mask(real, path);
            }
        }
        diff.to_js()
    }

    /// The first place two texts differ, with some of each around it.
    fn first_difference(ours: &str, theirs: &str) -> String {
        let at = ours
            .bytes()
            .zip(theirs.bytes())
            .position(|(a, b)| a != b)
            .unwrap_or(ours.len().min(theirs.len()));
        let from = at.saturating_sub(120);
        let cut = |t: &str| {
            String::from_utf8_lossy(&t.as_bytes()[from.min(t.len())..(at + 120).min(t.len())])
                .into_owned()
        };
        format!("\n ours: …{}\n them: …{}", cut(ours), cut(theirs))
    }

    const PRIMARY_INPUTS: &[(Option<&str>, bool, Option<&str>, bool)] = &[
        (None, false, None, false),
        (Some("prototype"), true, None, false),
        (Some("prototype"), false, Some("chat"), false),
        (Some("live_artifact"), true, None, false),
        (Some("slide_deck"), false, None, false),
        (Some("template"), true, None, false),
        (Some("image"), false, None, false),
        (Some("video"), true, None, false),
        (Some("audio"), false, None, false),
        (Some("other"), true, None, false),
        (Some("design_system"), true, None, false),
        (Some("prototype"), true, Some("ask"), false),
        (Some("prototype"), true, Some("plan"), false),
        (Some("prototype"), true, None, true),
    ];
    const SUPPORTING_KINDS: &[Option<&str>] = &[
        None,
        Some("prototype"),
        Some("live_artifact"),
        Some("slide_deck"),
        Some("template"),
        Some("image"),
        Some("other"),
    ];

    #[test]
    fn golden_trees_snapshot_and_diff_as_the_daemon() {
        let golden = Js::parse(GOLDEN).expect("golden file");
        let cases = arr(golden.get("cases").expect("cases"));
        assert!(cases.len() >= 40, "{} cases", cases.len());
        let tmp = tempfile::tempdir().expect("temp dir");
        let real_path = tmp.path().join("p");
        let real = real_path.to_str().expect("a UTF-8 temp dir").to_owned();
        let mut failures = Vec::new();
        for case in cases {
            let name = s(case.get("name").expect("name"));
            let given = format!("{real}{}", s(case.get("rootSuffix").expect("rootSuffix")));
            let digest = case.get("digest") == Some(&Js::Bool(true));
            build(&real_path, case.get("before").expect("before"));
            let before = snapshot_project_artifacts(&given);
            build(&real_path, case.get("after").expect("after"));
            let after = snapshot_project_artifacts(&given);
            let diff = diff_run_artifacts(&before, &after);
            let snap_out = |snapshot: &ArtifactSnapshot| {
                let text = masked_snapshot(&real, snapshot);
                if digest {
                    #[allow(clippy::cast_precision_loss)]
                    let count = snapshot.len() as f64;
                    Js::obj()
                        .with("count", count)
                        .with("sha1", sha1_hex(text.stringify().as_bytes()))
                } else {
                    text
                }
            };
            let primary = PRIMARY_INPUTS
                .iter()
                .map(|&(kind, had, mode, asked)| {
                    primary_artifact_change_for_run(&diff, kind, had, mode, asked)
                        .map(|c| Js::Str(c.as_str().to_owned()))
                        .unwrap_or(Js::Null)
                })
                .collect();
            #[allow(clippy::cast_precision_loss)]
            let supporting = SUPPORTING_KINDS
                .iter()
                .map(|&kind| {
                    supporting_asset_files_changed_for_run(&diff, kind)
                        .map_or(Js::Null, |n| Js::Num(n as f64))
                })
                .collect();
            let ours = Js::obj()
                .with("before", snap_out(&before))
                .with("beforeComplete", before.is_complete())
                .with("after", snap_out(&after))
                .with("afterComplete", after.is_complete())
                .with("diff", masked_diff(&real, &diff))
                .with(
                    "reverse",
                    masked_diff(&real, &diff_run_artifacts(&after, &before)),
                )
                .with(
                    "fromUnscanned",
                    if digest {
                        Js::Null
                    } else {
                        masked_diff(
                            &real,
                            &diff_run_artifacts(&ArtifactSnapshot::default(), &after),
                        )
                    },
                )
                .with(
                    "artifactPaths",
                    Js::Arr(
                        run_artifact_paths(&given, &diff.touched_paths)
                            .into_iter()
                            .map(Js::Str)
                            .collect(),
                    ),
                )
                .with(
                    "baselineEntryBefore",
                    infer_baseline_html_entry(&given, before.keys()),
                )
                .with(
                    "baselineEntryAfter",
                    infer_baseline_html_entry(&given, after.keys()),
                )
                .with("primary", Js::Arr(primary))
                .with("supporting", Js::Arr(supporting))
                .stringify();
            let theirs = case.get("expected").expect("expected").stringify();
            if ours != theirs {
                failures.push(format!("{name}:{}", first_difference(&ours, &theirs)));
            }
        }
        unlock_all(&real_path);
        assert!(
            failures.is_empty(),
            "{} of {} cases differ:\n{}",
            failures.len(),
            cases.len(),
            failures.join("\n")
        );
    }

    #[test]
    fn golden_paths_map_as_the_daemon() {
        let golden = Js::parse(GOLDEN).expect("golden file");
        let cases = arr(golden.get("paths").expect("paths"));
        assert!(cases.len() >= 10);
        for case in cases {
            let cwd = s(case.get("cwd").expect("cwd"));
            let paths: Vec<String> = arr(case.get("paths").expect("paths"))
                .iter()
                .map(|p| s(p).to_owned())
                .collect();
            let ours = Js::obj()
                .with(
                    "artifactPaths",
                    Js::Arr(
                        run_artifact_paths(cwd, &paths)
                            .into_iter()
                            .map(Js::Str)
                            .collect(),
                    ),
                )
                .with(
                    "baselineEntry",
                    infer_baseline_html_entry(cwd, paths.iter().map(String::as_str)),
                )
                .stringify();
            let theirs = Js::obj()
                .with(
                    "artifactPaths",
                    case.get("artifactPaths").expect("artifactPaths").clone(),
                )
                .with(
                    "baselineEntry",
                    case.get("baselineEntry").expect("baselineEntry").clone(),
                )
                .stringify();
            assert_eq!(ours, theirs, "cwd {cwd}, paths {paths:?}");
        }
    }

    #[test]
    fn golden_baseline_registry_steps_as_the_daemon() {
        let golden = Js::parse(GOLDEN).expect("golden file");
        let steps = arr(golden.get("baselines").expect("baselines"));
        assert!(steps.len() >= 10);
        let mut registry = RunArtifactBaselines::new(3);
        for (at, step) in steps.iter().enumerate() {
            let op = s(step.get("op").expect("op"));
            let id = s(step.get("id").expect("id"));
            let got = match op {
                "remember" => {
                    let mut snapshot = ArtifactSnapshot::default();
                    for i in 0..int(step.get("snapshotSize").expect("size")) {
                        snapshot.set(
                            format!("/x/{i}"),
                            ArtifactFingerprint {
                                size: i,
                                mtime_ms: 0.0,
                                hash: None,
                                manifest_backed: false,
                            },
                        );
                    }
                    registry.remember(id, s(step.get("cwd").expect("cwd")), snapshot);
                    None
                }
                "peek" => registry.peek(id).cloned(),
                "take" => registry.take(id),
                other => panic!("op {other}"),
            };
            #[allow(clippy::cast_precision_loss)]
            let ours = got.map_or(Js::Null, |b| {
                Js::obj()
                    .with("cwd", b.cwd)
                    .with("contended", b.contended)
                    .with("snapshotSize", b.before.len() as f64)
            });
            assert_eq!(
                ours.stringify(),
                step.get("result").expect("result").stringify(),
                "step {at} ({op} {id})"
            );
        }
    }

    #[test]
    fn sha1_matches_known_digests() {
        assert_eq!(sha1_hex(b""), "da39a3ee5e6b4b0d3255bfef95601890afd80709");
        assert_eq!(sha1_hex(b"abc"), "a9993e364706816aba3e25717850c26c9cd0d89d");
        assert_eq!(
            sha1_hex(b"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"),
            "84983e441c3bd26ebaae4aa1f95129e5e54670f1"
        );
    }
}
