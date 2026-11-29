//! OD-A5: reference images of a real project (S28). A person adds PNG, JPEG or WebP images; the
//! limits are the ones of docs/DECISIONS.md. The server checks the bytes with these rules before it
//! hands them to the engine, which keeps the file in the project folder. Pure rules, no IO.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::{SECONDS_PER_DAY, Timestamp, sha256_hex};

/// The largest image: 10 MB (docs/DECISIONS.md, 22 Nov 2026).
pub const REFERENCE_MAX_BYTES: usize = 10 * 1024 * 1024;
/// The most images one batch holds (docs/DECISIONS.md, 22 Nov 2026).
pub const REFERENCE_BATCH_MAX: usize = 30;
/// How long an image is kept after it was added (docs/DECISIONS.md, 22 Nov 2026).
pub const REFERENCE_KEEP_DAYS: i64 = 30;
/// The folder of the engine's project folder that holds the images.
pub const REFERENCE_DIR: &str = "references";
/// The longest file name a person's file may have.
const NAME_MAX_CHARS: usize = 200;
/// The longest stored file name, without its extension.
const STEM_MAX_CHARS: usize = 60;

/// Body of `POST /api/projects/{id}/references`: one image, as OpenDesign's JSON upload sends it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AddReferenceRequest {
    /// The file name on the person's computer.
    pub name: String,
    /// One id for all files picked together.
    pub batch: String,
    /// The person confirmed they may use the image.
    pub consent: bool,
    /// The file's bytes in base64.
    pub content: String,
}

/// One reference image the project keeps.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Reference {
    /// The file in the engine's project folder, such as `references/site-costs.png`.
    pub path: String,
    /// The name it had on the person's computer.
    pub name: String,
    pub mime: String,
    pub bytes: u32,
    pub batch: String,
    pub sha256: String,
    /// UTC Unix seconds.
    #[ts(type = "number")]
    pub added_at: i64,
}

/// One reference as the app lists it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ListedReference {
    #[serde(flatten)]
    pub reference: Reference,
    /// Whole days until it is removed; at least 1.
    pub days_left: u32,
}

impl ListedReference {
    pub fn new(reference: Reference, now: Timestamp) -> Self {
        let days_left = reference_days_left(&reference, now);
        Self {
            reference,
            days_left,
        }
    }
}

/// Body of `POST /api/projects/{id}/references/remove`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RemoveReferenceRequest {
    /// The stored file, as the list gives it.
    pub path: String,
}

/// Answer of `GET /api/projects/{id}/references` and of a removal.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ReferencesView {
    /// In the order they were added; expired ones are left out.
    pub references: Vec<ListedReference>,
    pub max_bytes: u32,
    pub max_per_batch: u32,
    pub keep_days: u32,
}

impl ReferencesView {
    pub fn new(references: Vec<Reference>, now: Timestamp) -> Self {
        Self {
            references: references
                .into_iter()
                .filter(|r| !is_expired(r, now))
                .map(|r| ListedReference::new(r, now))
                .collect(),
            max_bytes: REFERENCE_MAX_BYTES as u32,
            max_per_batch: REFERENCE_BATCH_MAX as u32,
            keep_days: REFERENCE_KEEP_DAYS as u32,
        }
    }
}

/// When a reference is due for removal.
fn expires_at(reference: &Reference) -> Timestamp {
    reference
        .added_at
        .saturating_add(REFERENCE_KEEP_DAYS * SECONDS_PER_DAY)
}

pub fn is_expired(reference: &Reference, now: Timestamp) -> bool {
    now >= expires_at(reference)
}

/// The whole days left, rounded up and never more than the thirty; `0` once expired.
pub fn reference_days_left(reference: &Reference, now: Timestamp) -> u32 {
    let remaining = expires_at(reference).saturating_sub(now.max(reference.added_at));
    let days = remaining.max(0).saturating_add(SECONDS_PER_DAY - 1) / SECONDS_PER_DAY;
    u32::try_from(days).unwrap_or(0)
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum ReferenceError {
    #[error("confirm that you may use this image")]
    NoConsent,
    #[error("the file needs a name of at most {NAME_MAX_CHARS} characters")]
    Name,
    #[error("the batch id is not valid")]
    Batch,
    #[error("the file is empty")]
    Empty,
    #[error("an image can be at most {} MB", REFERENCE_MAX_BYTES / (1024 * 1024))]
    TooLarge,
    #[error("only PNG, JPEG and WebP images are accepted")]
    NotAnImage,
    #[error("one batch holds at most {REFERENCE_BATCH_MAX} images")]
    BatchFull,
}

impl ReferenceError {
    /// The stable machine code the API answers with.
    pub const fn code(&self) -> &'static str {
        match self {
            ReferenceError::NoConsent => "consent_required",
            ReferenceError::Name => "invalid_name",
            ReferenceError::Batch => "invalid_batch",
            ReferenceError::Empty => "empty_file",
            ReferenceError::TooLarge => "file_too_large",
            ReferenceError::NotAnImage => "not_an_image",
            ReferenceError::BatchFull => "batch_full",
        }
    }
}

/// The accepted image types, told apart by their first bytes, never by the name.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ImageType {
    Png,
    Jpeg,
    Webp,
}

impl ImageType {
    pub fn sniff(bytes: &[u8]) -> Option<Self> {
        if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
            Some(ImageType::Png)
        } else if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
            Some(ImageType::Jpeg)
        } else if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
            Some(ImageType::Webp)
        } else {
            None
        }
    }

    pub const fn mime(self) -> &'static str {
        match self {
            ImageType::Png => "image/png",
            ImageType::Jpeg => "image/jpeg",
            ImageType::Webp => "image/webp",
        }
    }

    pub const fn extension(self) -> &'static str {
        match self {
            ImageType::Png => "png",
            ImageType::Jpeg => "jpg",
            ImageType::Webp => "webp",
        }
    }
}

/// What the server does with an image that passed the checks.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Intake {
    /// The project already holds these bytes: a retry never adds a second copy.
    Kept(Reference),
    /// A new image. `file_name` is safe for a folder and free among the stored references.
    New {
        file_name: String,
        image: ImageType,
        sha256: String,
    },
}

/// A lower-case ASCII file name from the person's one; the extension follows the bytes.
fn stem_of(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or(name);
    let stem = base.rsplit_once('.').map_or(base, |(stem, _)| stem);
    let mut out = String::new();
    for c in stem.chars() {
        let c = c.to_ascii_lowercase();
        if c.is_ascii_alphanumeric() || c == '_' {
            out.push(c);
        } else if !out.is_empty() && !out.ends_with('-') {
            out.push('-');
        }
        if out.len() >= STEM_MAX_CHARS {
            break;
        }
    }
    let out = out.trim_end_matches('-');
    if out.is_empty() {
        "image".to_owned()
    } else {
        out.to_owned()
    }
}

/// Check one image against the limits and the references the project already has.
pub fn check_reference(
    request: &AddReferenceRequest,
    bytes: &[u8],
    existing: &[Reference],
) -> Result<Intake, ReferenceError> {
    if !request.consent {
        return Err(ReferenceError::NoConsent);
    }
    let name = request.name.trim();
    if name.is_empty()
        || name.chars().count() > NAME_MAX_CHARS
        || name.chars().any(char::is_control)
    {
        return Err(ReferenceError::Name);
    }
    let batch = &request.batch;
    if batch.is_empty()
        || batch.len() > 64
        || !batch.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
    {
        return Err(ReferenceError::Batch);
    }
    if bytes.is_empty() {
        return Err(ReferenceError::Empty);
    }
    if bytes.len() > REFERENCE_MAX_BYTES {
        return Err(ReferenceError::TooLarge);
    }
    let image = ImageType::sniff(bytes).ok_or(ReferenceError::NotAnImage)?;
    let sha256 = sha256_hex(bytes);
    if let Some(kept) = existing.iter().find(|r| r.sha256 == sha256) {
        return Ok(Intake::Kept(kept.clone()));
    }
    if existing.iter().filter(|r| r.batch == *batch).count() >= REFERENCE_BATCH_MAX {
        return Err(ReferenceError::BatchFull);
    }
    let stem = stem_of(name);
    let taken = |file: &str| {
        existing
            .iter()
            .any(|r| r.path == format!("{REFERENCE_DIR}/{file}"))
    };
    let mut file_name = format!("{stem}.{}", image.extension());
    let mut n = 1;
    while taken(&file_name) {
        n += 1;
        file_name = format!("{stem}-{n}.{}", image.extension());
    }
    Ok(Intake::New {
        file_name,
        image,
        sha256,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\nrest";

    fn request(name: &str) -> AddReferenceRequest {
        AddReferenceRequest {
            name: name.into(),
            batch: "b-1".into(),
            consent: true,
            content: String::new(),
        }
    }

    fn stored(path: &str, sha: &str, batch: &str) -> Reference {
        Reference {
            path: path.into(),
            name: path.into(),
            mime: "image/png".into(),
            bytes: 1,
            batch: batch.into(),
            sha256: sha.into(),
            added_at: 1,
        }
    }

    fn new_name(name: &str, bytes: &[u8], existing: &[Reference]) -> String {
        match check_reference(&request(name), bytes, existing).unwrap() {
            Intake::New { file_name, .. } => file_name,
            Intake::Kept(r) => panic!("kept {r:?}"),
        }
    }

    #[test]
    fn the_limits_are_the_decided_ones() {
        assert_eq!(REFERENCE_MAX_BYTES, 10 * 1024 * 1024);
        assert_eq!(REFERENCE_BATCH_MAX, 30);
        let view = ReferencesView::new(Vec::new(), 0);
        assert_eq!((view.max_bytes, view.max_per_batch), (10_485_760, 30));
    }

    #[test]
    fn a_reference_is_kept_thirty_days_and_counts_them_down() {
        assert_eq!(REFERENCE_KEEP_DAYS, 30);
        let r = stored("references/a.png", "a", "b-1");
        let day = SECONDS_PER_DAY;
        for (after, left, expired) in [
            (0, 30, false),
            (1, 30, false),
            (day, 29, false),
            (30 * day - 1, 1, false),
            (30 * day, 0, true),
            (90 * day, 0, true),
            // A clock behind the upload never promises more than thirty days.
            (-5 * day, 30, false),
        ] {
            let now = r.added_at + after;
            assert_eq!(reference_days_left(&r, now), left, "{after}");
            assert_eq!(is_expired(&r, now), expired, "{after}");
        }
    }

    #[test]
    fn the_view_leaves_expired_references_out_and_says_the_days_left() {
        let day = SECONDS_PER_DAY;
        let old = stored("references/old.png", "a", "b-1");
        let mut new = stored("references/new.png", "b", "b-1");
        new.added_at += 10 * day;
        let view = ReferencesView::new(vec![old.clone(), new.clone()], old.added_at + 30 * day);
        assert_eq!(view.keep_days, 30);
        assert_eq!(
            view.references,
            vec![ListedReference {
                reference: new,
                days_left: 10
            }]
        );
        let json = serde_json::to_value(&view).expect("json");
        assert_eq!(json["references"][0]["path"], "references/new.png");
        assert_eq!(json["references"][0]["days_left"], 10);
    }

    #[test]
    fn the_type_comes_from_the_bytes_not_the_name() {
        assert_eq!(ImageType::sniff(PNG), Some(ImageType::Png));
        assert_eq!(
            ImageType::sniff(&[0xff, 0xd8, 0xff, 0xe0]),
            Some(ImageType::Jpeg)
        );
        assert_eq!(
            ImageType::sniff(b"RIFF\0\0\0\0WEBPVP8 "),
            Some(ImageType::Webp)
        );
        for other in [&b"<svg></svg>"[..], b"GIF89a", b"RIFF\0\0\0\0WAVE", b"%PDF"] {
            assert_eq!(ImageType::sniff(other), None);
        }
        assert_eq!(
            check_reference(&request("a.png"), b"<html>", &[]),
            Err(ReferenceError::NotAnImage)
        );
        assert_eq!(new_name("photo.png", &[0xff, 0xd8, 0xff], &[]), "photo.jpg");
    }

    #[test]
    fn a_file_name_is_made_safe_and_free() {
        assert_eq!(
            new_name("Site Costs (Q2).PNG", PNG, &[]),
            "site-costs-q2.png"
        );
        assert_eq!(new_name("../../etc/passwd", PNG, &[]), "passwd.png");
        assert_eq!(new_name("C:\\a\\b.png", PNG, &[]), "b.png");
        assert_eq!(new_name(".hidden", PNG, &[]), "image.png");
        assert_eq!(new_name("\u{65e5}\u{672c}.png", PNG, &[]), "image.png");
        assert!(new_name(&"a".repeat(150), PNG, &[]).len() <= 64);
        let two = [
            stored("references/shot.png", "x", "b-0"),
            stored("references/shot-2.png", "y", "b-0"),
        ];
        assert_eq!(new_name("shot.png", PNG, &two), "shot-3.png");
    }

    #[test]
    fn the_same_bytes_are_kept_once() {
        let sha = crate::sha256_hex(PNG);
        let had = stored("references/a.png", &sha, "b-0");
        assert_eq!(
            check_reference(&request("again.png"), PNG, std::slice::from_ref(&had)),
            Ok(Intake::Kept(had))
        );
    }

    #[test]
    fn size_batch_consent_and_name_are_refused() {
        let mut big = PNG.to_vec();
        big.resize(REFERENCE_MAX_BYTES, 0);
        assert!(check_reference(&request("a.png"), &big, &[]).is_ok());
        big.push(0);
        assert_eq!(
            check_reference(&request("a.png"), &big, &[]),
            Err(ReferenceError::TooLarge)
        );
        assert_eq!(
            check_reference(&request("a.png"), b"", &[]),
            Err(ReferenceError::Empty)
        );

        let full: Vec<Reference> = (0..REFERENCE_BATCH_MAX)
            .map(|i| stored(&format!("references/{i}.png"), &i.to_string(), "b-1"))
            .collect();
        assert_eq!(
            check_reference(&request("a.png"), PNG, &full),
            Err(ReferenceError::BatchFull)
        );
        assert!(check_reference(&request("a.png"), PNG, &full[1..]).is_ok());

        let mut no = request("a.png");
        no.consent = false;
        assert_eq!(
            check_reference(&no, PNG, &[]),
            Err(ReferenceError::NoConsent)
        );
        for name in ["", "   ", "a\nb", &"a".repeat(201)] {
            assert_eq!(
                check_reference(&request(name), PNG, &[]),
                Err(ReferenceError::Name)
            );
        }
        for batch in ["", "a b", &"a".repeat(65)] {
            let mut bad = request("a.png");
            bad.batch = batch.to_owned();
            assert_eq!(check_reference(&bad, PNG, &[]), Err(ReferenceError::Batch));
        }
        assert_eq!(ReferenceError::TooLarge.code(), "file_too_large");
        assert_eq!(
            ReferenceError::TooLarge.to_string(),
            "an image can be at most 10 MB"
        );
    }
}
