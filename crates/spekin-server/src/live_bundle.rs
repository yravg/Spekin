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

fn inject_bundle_file(bundle: &mut Bundle, path: &str, content: String) {
    let data = content.into_bytes();
    let entry = spekin_core::BundleEntry {
        path: path.to_owned(),
        bytes: u32::try_from(data.len()).unwrap_or(u32::MAX),
        sha256: spekin_core::sha256_hex(&data),
    };
    if let Some(prompt) = bundle.view.prompt.as_mut() {
        prompt.push_str(&format!(
            "\n===== file: {path} (sha256 {}) =====\n{}\n===== end of {path} =====\n",
            entry.sha256,
            String::from_utf8_lossy(&data).trim_end()
        ));
    }
    bundle.view.files.push(entry);
    bundle.files.push((path.to_owned(), data));
}

async fn apply_workspace_bundle_rules(s: &AppState, project_id: &str, bundle: &mut Bundle) {
    if bundle.view.manifest.is_none() {
        return;
    }
    let cfg = s.settings.read().await;
    if cfg.handoff_configured || cfg.handoff_format != "markdown" {
        let structure_body = match cfg.repo_structure.as_str() {
            "monorepo" => {
                "# Repository Structure (monorepo)\n\n\
                 - `apps/web/` — web client and UI screens\n\
                 - `crates/spekin-core/` — pure domain model and acceptance rules\n\
                 - `crates/spekin-server/` — HTTP API and storage adapters\n\
                 - `packages/contracts/` — shared TypeScript contract types\n\
                 - `packages/design/` — shared CSS custom property tokens\n"
            }
            "standard" => {
                "# Repository Structure (standard)\n\n\
                 - `src/` — application source modules\n\
                 - `tests/` — unit and integration test suites\n\
                 - `docs/` — accepted specification and architecture notes\n\
                 - `public/` — static assets\n"
            }
            _ => {
                "# Repository Structure (custom)\n\n\
                 Follow the existing workspace layout and keep pure domain logic separate from UI adapters.\n"
            }
        };
        inject_bundle_file(bundle, "REPO_STRUCTURE.md", structure_body.to_owned());

        let want_cursor = cfg.include_cursor_rules
            || cfg.handoff_format == "cursor"
            || cfg.handoff_format == "all";
        if want_cursor {
            let cursor_mdc = format!(
                "---\ndescription: Spekin living-spec rules for project {project_id}\nglobs: **/*\nalwaysApply: true\n---\n\n\
                 # Spekin Project Rules\n\n\
                 - Build strictly against the accepted artifacts in `MANIFEST.json`.\n\
                 - Repository layout: `{}` (see `REPO_STRUCTURE.md`).\n\
                 - Write a failing test before implementing each requirement.\n",
                cfg.repo_structure
            );
            inject_bundle_file(bundle, ".cursor/rules/spekin.mdc", cursor_mdc);
        }

        let want_claude = cfg.include_claude_rules
            || cfg.handoff_format == "claude"
            || cfg.handoff_format == "all";
        if want_claude {
            let claude_md = format!(
                "# CLAUDE.md — Spekin Hand-off ({project_id})\n\n\
                 - Target layout: `{}` (see `REPO_STRUCTURE.md`).\n\
                 - Treat `SPEC.md` and `DESIGN.md` as the contract; do not build excluded drafts.\n\
                 - Keep design tokens in CSS custom properties without raw hex literals.\n",
                cfg.repo_structure
            );
            let agents_md = format!(
                "# AGENTS.md — Spekin Workspace Rules ({project_id})\n\n\
                 1. Verify every requirement in `MANIFEST.json` with automated tests.\n\
                 2. Follow the `{}` folder boundaries documented in `REPO_STRUCTURE.md`.\n",
                cfg.repo_structure
            );
            inject_bundle_file(bundle, "CLAUDE.md", claude_md);
            inject_bundle_file(bundle, "AGENTS.md", agents_md);
        }
    }

    let brand = crate::enterprise::current_brand(s).await;
    if !brand.watermark.is_empty() || !brand.org_display_name.is_empty() {
        let wm_body = format!(
            "# Brand & Confidentiality Notice\n\n\
             - Organisation: {}\n\
             - Accent preset: `{}`\n\
             - Watermark: {}\n",
            if brand.org_display_name.is_empty() {
                "Workspace"
            } else {
                &brand.org_display_name
            },
            brand.accent_preset,
            if brand.watermark.is_empty() {
                "INTERNAL WORKSPACE EXPORT"
            } else {
                &brand.watermark
            },
        );
        inject_bundle_file(bundle, "BRAND_WATERMARK.md", wm_body);
    }

    bundle.files.sort_by(|a, b| a.0.cmp(&b.0));
    bundle.view.files.sort_by(|a, b| a.path.cmp(&b.path));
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
    apply_workspace_bundle_rules(s, id, &mut bundle).await;
    Ok(bundle)
}

async fn export_of(
    s: &AppState,
    store: &FsStore,
    id: &str,
    req: &ExportRequest,
) -> Result<Bundle, ServerError> {
    let mut bundle = export_bundle(&source(store, id)?, &req.drafts).map_err(map_bundle_error)?;
    apply_workspace_bundle_rules(s, id, &mut bundle).await;
    Ok(bundle)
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
    let bundle = export_of(&s, projects(&s)?, &id, &req).await?;
    Ok(Json(shown(&s, &id, ExportOf::Export, bundle).await?))
}

/// S25: download the export the person was looking at.
pub(crate) async fn export_zip(
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<SealExportRequest>,
) -> Result<impl IntoResponse, ServerError> {
    let store = projects(&s)?;
    let bundle = export_of(&s, store, &id, &req.request).await?;
    let made = same_manifest(&bundle, &req.manifest_id)?;
    let of = ExportOf::Export;
    record(&s, store, &id, of, &made, &bundle, "downloaded the zip of").await?;
    Ok(download(of, &made, &bundle))
}
