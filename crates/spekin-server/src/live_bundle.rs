//! OD-A6: what leaves a real project. The hand-off (S34) and the export (S25) read the accepted
//! revisions only; a preview records nothing, a zip download or a copied prompt writes one audit
//! entry with the manifest id. No link is ever made (R-WS-3). The rules are in
//! `spekin_core::bundle`. A hand-off also reads the local files its pages link to from the
//! project folder, through the engine (OD-A8); web addresses are never fetched.

use axum::Json;
use axum::extract::{Path, State};
use axum::http::header::{CONTENT_DISPOSITION, CONTENT_TYPE};
use axum::response::IntoResponse;
use spekin_core::{
    ASSETS_MAX_BYTES, AssetFile, AuditAction, Bundle, BundleError, BundleSource, BundleView,
    DESIGN_KEY, ExportOf, ExportRequest, HandoffRequest, ManifestError, PlanningArtifact,
    SealExportRequest, SealHandoffRequest, Store, export_bundle, frame_path, handoff_bundle,
    last_export, wanted_assets, zip_store,
};
use spekin_store_fs::FsStore;

use crate::design::ProjectFiles;
use crate::live::{projects, real_project};
use crate::{AppState, ServerError, Target, audit_event, map_store_error};

fn map_bundle_error(err: BundleError) -> ServerError {
    let (code, message) = (err.code(), err.to_string());
    match err {
        BundleError::Manifest(ManifestError::NotFound { .. }) => {
            ServerError::not_found(code, message)
        }
        BundleError::Manifest(ManifestError::StaleRevision { .. })
        | BundleError::Changed { .. } => ServerError::conflict(code, message),
        BundleError::Manifest(_) => ServerError::unprocessable(code, message),
        BundleError::Serialize => {
            ServerError::new(axum::http::StatusCode::INTERNAL_SERVER_ERROR, code, message)
        }
    }
}

/// The accepted revisions the file store holds for a real project.
fn source(store: &FsStore, id: &str) -> Result<BundleSource, ServerError> {
    let name = real_project(store, id)?.project.name;
    let mut revisions = store.revisions(id).map_err(map_store_error)?;
    let design = revisions.remove(DESIGN_KEY);
    let planning = PlanningArtifact::ALL
        .into_iter()
        .filter_map(|a| revisions.remove(a.id()).map(|r| (a, r)))
        .collect();
    let frames = revisions
        .into_iter()
        .filter_map(|(key, r)| frame_path(&key).map(|path| (path.to_owned(), r)))
        .collect();
    Ok(BundleSource {
        name,
        frames,
        design,
        planning,
        assets: Default::default(),
    })
}

/// A bundle's view with what the audit trail says about the last one of its kind.
async fn shown(
    s: &AppState,
    id: &str,
    of: ExportOf,
    bundle: Bundle,
) -> Result<BundleView, ServerError> {
    let state = crate::load_state(&s.target(id).store, id).await?;
    let mut view = bundle.view;
    view.last_export = last_export(state.audit.entries(), of);
    Ok(view)
}

/// The id of the bundle's manifest, when it is the one the person was looking at.
fn same_manifest(bundle: &Bundle, expected: &str) -> Result<String, ServerError> {
    let made = bundle
        .view
        .manifest
        .as_ref()
        .ok_or_else(|| map_bundle_error(ManifestError::EmptySelection.into()))?;
    if made.manifest_id != expected {
        return Err(map_bundle_error(BundleError::Changed {
            expected: expected.to_owned(),
        }));
    }
    Ok(made.manifest_id.clone())
}

/// One audit entry for a manifest that left the project.
async fn record(
    s: &AppState,
    store: &FsStore,
    id: &str,
    of: ExportOf,
    manifest_id: &str,
    bundle: &Bundle,
    how: &str,
) -> Result<(), ServerError> {
    let files: Vec<_> = bundle
        .view
        .manifest
        .iter()
        .flat_map(|m| &m.artifacts)
        .collect();
    let listed: Vec<_> = files
        .iter()
        .map(|a| format!("{} {}", a.artifact_id, a.revision_label))
        .collect();
    let mut reason = format!("{how} manifest {manifest_id}: {}", listed.join(", "));
    let linked = bundle.view.manifest.as_ref().map_or(0, |m| m.assets.len());
    if linked > 0 {
        reason += &format!(" and {linked} linked files");
    }
    let Target {
        store: states,
        stamp,
        ..
    } = s.target(id);
    let mut state = crate::load_state(&states, id).await?;
    audit_event(
        &mut state,
        stamp,
        AuditAction::Export,
        format!("{}:{manifest_id}", of.prefix()),
        None,
        reason,
    );
    store.save_state(id, &state).await.map_err(map_store_error)
}

/// The answer that downloads a zip.
fn download(of: ExportOf, manifest_id: &str, bundle: &Bundle) -> impl IntoResponse + use<> {
    let name = format!(
        "attachment; filename=\"spekin-{}-{manifest_id}.zip\"",
        of.prefix()
    );
    (
        [
            (CONTENT_TYPE, "application/zip".to_owned()),
            (CONTENT_DISPOSITION, name),
        ],
        zip_store(&bundle.files),
    )
}

/// Reads what the ticked pages link to, and what their stylesheets link to in turn.
async fn read_linked(
    s: &AppState,
    id: &str,
    req: &HandoffRequest,
    held: &mut BundleSource,
) -> Result<(), ServerError> {
    let mut total = 0;
    loop {
        let wanted = wanted_assets(held, req);
        if wanted.is_empty() {
            return Ok(());
        }
        let files = ProjectFiles::open(s, id)?;
        for path in wanted {
            // Past the whole bundle's size there is nothing left to read a file for.
            let file = if total > ASSETS_MAX_BYTES {
                AssetFile::TooLarge
            } else {
                files.read(&path).await?
            };
            if let AssetFile::Found(data) = &file {
                total += data.len();
            }
            held.assets.insert(path, file);
        }
    }
}

async fn handoff_of(
    s: &AppState,
    store: &FsStore,
    id: &str,
    req: &HandoffRequest,
) -> Result<Bundle, ServerError> {
    let mut held = source(store, id)?;
    read_linked(s, id, req, &mut held).await?;
    let mut bundle = handoff_bundle(&held, req).map_err(map_bundle_error)?;
    // Item 94, rule 4: marks and open threads as text beside the pages, never in them.
    crate::live_frames_review::with_notes(s, store, id, &mut bundle)?;
    Ok(bundle)
}

fn export_of(store: &FsStore, id: &str, req: &ExportRequest) -> Result<Bundle, ServerError> {
    export_bundle(&source(store, id)?, &req.drafts).map_err(map_bundle_error)
}

/// S34: what the hand-off would hold.
pub(crate) async fn handoff(
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<HandoffRequest>,
) -> Result<Json<BundleView>, ServerError> {
    let bundle = handoff_of(&s, projects(&s)?, &id, &req).await?;
    Ok(Json(shown(&s, &id, ExportOf::Handoff, bundle).await?))
}

/// S34: download the hand-off the person was looking at.
pub(crate) async fn handoff_zip(
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<SealHandoffRequest>,
) -> Result<impl IntoResponse, ServerError> {
    let store = projects(&s)?;
    let bundle = handoff_of(&s, store, &id, &req.request).await?;
    let made = same_manifest(&bundle, &req.manifest_id)?;
    let of = ExportOf::Handoff;
    record(&s, store, &id, of, &made, &bundle, "downloaded the zip of").await?;
    Ok(download(of, &made, &bundle))
}

/// S34: the person copied the agent prompt of the manifest shown.
pub(crate) async fn handoff_copied(
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<SealHandoffRequest>,
) -> Result<Json<BundleView>, ServerError> {
    let store = projects(&s)?;
    let bundle = handoff_of(&s, store, &id, &req.request).await?;
    let made = same_manifest(&bundle, &req.manifest_id)?;
    let of = ExportOf::Handoff;
    record(
        &s,
        store,
        &id,
        of,
        &made,
        &bundle,
        "copied the agent prompt of",
    )
    .await?;
    Ok(Json(shown(&s, &id, of, bundle).await?))
}

/// S25: what the export would hold.
pub(crate) async fn export(
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<ExportRequest>,
) -> Result<Json<BundleView>, ServerError> {
    let bundle = export_of(projects(&s)?, &id, &req)?;
    Ok(Json(shown(&s, &id, ExportOf::Export, bundle).await?))
}

/// S25: download the export the person was looking at.
pub(crate) async fn export_zip(
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<SealExportRequest>,
) -> Result<impl IntoResponse, ServerError> {
    let store = projects(&s)?;
    let bundle = export_of(store, &id, &req.request)?;
    let made = same_manifest(&bundle, &req.manifest_id)?;
    let of = ExportOf::Export;
    record(&s, store, &id, of, &made, &bundle, "downloaded the zip of").await?;
    Ok(download(of, &made, &bundle))
}
