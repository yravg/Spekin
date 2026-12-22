//! ENT-06 (S83, F775-F780): Multi-tenant Organisations, 5-role RBAC enforcement, OIDC Single
//! Sign-On, Approved Baseline Freeze locks, SHA-256 hash-chained `.audit.json`/`.audit.csv`
//! compliance exports, and Workspace Brand Kit watermarks.

use axum::{
    Json, Router,
    extract::{Path as PathParam, Query, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
    routing::get,
};
use serde::{Deserialize, Serialize};
use spekin_core::{AuditAction, Store, verify_with_head};
use subtle::ConstantTimeEq;

use crate::{AppState, ServerError, audit_event_with_actor, load_state, map_store_error};

const ORGS_COL: &str = "orgs";
const SSO_COL: &str = "sso";
const FREEZE_COL: &str = "freezes";
const BRAND_COL: &str = "brand";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RbacRole {
    Owner,
    Admin,
    Reviewer,
    Editor,
    Viewer,
}

impl RbacRole {
    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "owner" => Some(Self::Owner),
            "admin" => Some(Self::Admin),
            "reviewer" => Some(Self::Reviewer),
            "editor" => Some(Self::Editor),
            "viewer" => Some(Self::Viewer),
            _ => None,
        }
    }

    pub fn rank(self) -> u8 {
        match self {
            Self::Owner => 5,
            Self::Admin => 4,
            Self::Reviewer => 3,
            Self::Editor => 2,
            Self::Viewer => 1,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OrgMember {
    pub email: String,
    pub role: RbacRole,
    pub added_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Organisation {
    pub id: String,
    pub slug: String,
    pub name: String,
    pub tier: String,
    pub members: Vec<OrgMember>,
    #[serde(default)]
    pub projects: Vec<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Deserialize)]
struct CreateOrgRequest {
    pub name: String,
    pub slug: Option<String>,
    #[serde(default)]
    pub projects: Vec<String>,
}

#[derive(Debug, Serialize)]
struct OrgsListResponse {
    pub orgs: Vec<Organisation>,
}

#[derive(Debug, Deserialize)]
struct UpsertMemberRequest {
    pub email: String,
    pub role: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct StoredSsoConfig {
    pub issuer: String,
    pub client_id: String,
    pub encrypted_secret: String,
    pub secret_tail: Option<String>,
    pub redirect_uri: String,
    pub updated_at: i64,
}

#[derive(Debug, Serialize)]
pub struct SsoConfigView {
    pub configured: bool,
    pub issuer: String,
    pub client_id: String,
    pub has_client_secret: bool,
    pub client_secret_hint: Option<String>,
    pub redirect_uri: String,
    pub updated_at: i64,
}

#[derive(Debug, Deserialize)]
struct UpdateSsoConfigRequest {
    pub issuer: String,
    pub client_id: String,
    pub client_secret: Option<String>,
    pub redirect_uri: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct BaselineFreezeRecord {
    pub project_id: String,
    pub frozen: bool,
    pub reason: String,
    pub actor: String,
    pub spec_revision: Option<u32>,
    pub updated_at: i64,
}

#[derive(Debug, Default, Deserialize)]
struct FreezeActionRequest {
    #[serde(default)]
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BrandKit {
    pub org_display_name: String,
    pub accent_preset: String,
    pub watermark: String,
    pub updated_at: i64,
}

impl Default for BrandKit {
    fn default() -> Self {
        Self {
            org_display_name: String::new(),
            accent_preset: "terracotta".to_owned(),
            watermark: String::new(),
            updated_at: 0,
        }
    }
}

#[derive(Debug, Deserialize)]
struct UpdateBrandRequest {
    pub org_display_name: Option<String>,
    pub accent_preset: Option<String>,
    pub watermark: Option<String>,
}

pub(crate) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/orgs", get(list_orgs).post(create_org))
        .route(
            "/api/orgs/{id}/members",
            get(list_members).patch(upsert_member),
        )
        .route(
            "/api/auth/sso/config",
            get(get_sso_config).put(put_sso_config),
        )
        .route("/api/auth/sso/start", get(sso_start))
        .route("/api/auth/sso/callback", get(sso_callback))
        .route(
            "/api/projects/{id}/freeze",
            get(get_freeze)
                .post(freeze_baseline)
                .delete(unfreeze_baseline),
        )
        .route("/api/projects/{id}/audit/export", get(export_audit))
        .route("/api/settings/brand", get(get_brand).put(put_brand))
}

pub(crate) fn caller_email(headers: &HeaderMap) -> Option<String> {
    headers
        .get("x-spekin-person")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_ascii_lowercase())
}

fn slugify(raw: &str) -> String {
    let mut s = String::new();
    let mut dash = false;
    for ch in raw.trim().chars() {
        if ch.is_ascii_alphanumeric() {
            if dash && !s.is_empty() {
                s.push('-');
            }
            dash = false;
            s.push(ch.to_ascii_lowercase());
        } else {
            dash = true;
        }
    }
    if s.is_empty() { "org".to_owned() } else { s }
}

async fn load_all_orgs(s: &AppState) -> Result<Vec<Organisation>, ServerError> {
    let docs = s.enterprise_list(ORGS_COL).await?;
    let mut out = Vec::with_capacity(docs.len());
    for d in docs {
        if let Ok(org) = serde_json::from_value::<Organisation>(d) {
            out.push(org);
        }
    }
    out.sort_by(|a, b| a.slug.cmp(&b.slug));
    Ok(out)
}

/// ENT-06 F776: Check caller RBAC role on a project when an org boundary applies, and return
/// the verified caller email (if present) for stamping into `AuditEvent`.
pub(crate) async fn check_project_rbac(
    s: &AppState,
    headers: &HeaderMap,
    project_id: &str,
    min_role: RbacRole,
) -> Result<Option<String>, ServerError> {
    let person = caller_email(headers);
    let explicit_org = headers
        .get("x-spekin-org")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|v| !v.is_empty());

    let orgs = load_all_orgs(s).await?;
    let target_org = if let Some(oid) = explicit_org {
        Some(
            orgs.into_iter()
                .find(|o| o.id == oid || o.slug == oid)
                .ok_or_else(|| {
                    ServerError::not_found("org_not_found", format!("Unknown organisation: {oid}"))
                })?,
        )
    } else {
        orgs.into_iter()
            .find(|o| o.projects.iter().any(|p| p == project_id))
    };

    if let Some(org) = target_org {
        let Some(who) = person.as_deref() else {
            // Local loopback owner without x-spekin-person header when no explicit org header was sent
            if explicit_org.is_none() {
                return Ok(None);
            }
            return Err(ServerError::new(
                StatusCode::FORBIDDEN,
                "rbac_forbidden",
                "Authenticated organisation member email is required.",
            ));
        };
        let member = org
            .members
            .iter()
            .find(|m| m.email.eq_ignore_ascii_case(who))
            .ok_or_else(|| {
                ServerError::new(
                    StatusCode::FORBIDDEN,
                    "rbac_forbidden",
                    format!("{who} is not a member of organisation {}", org.slug),
                )
            })?;
        if member.role.rank() < min_role.rank() {
            return Err(ServerError::new(
                StatusCode::FORBIDDEN,
                "rbac_forbidden",
                format!(
                    "Role {:?} cannot perform this action (requires {:?} or higher).",
                    member.role, min_role
                ),
            ));
        }
    }
    Ok(person)
}

/// ENT-06 F778: Reject mutations on a project whose baseline is frozen.
pub(crate) async fn ensure_not_frozen(s: &AppState, project_id: &str) -> Result<(), ServerError> {
    if let Some(val) = s.enterprise_get(FREEZE_COL, project_id).await?
        && let Ok(rec) = serde_json::from_value::<BaselineFreezeRecord>(val)
        && rec.frozen
    {
        return Err(ServerError::conflict(
            "baseline_frozen",
            format!(
                "Project {project_id} baseline is frozen by {} ({}). Unfreeze with an audit reason first.",
                rec.actor, rec.reason
            ),
        ));
    }
    Ok(())
}

pub(crate) async fn current_brand(s: &AppState) -> BrandKit {
    if let Ok(Some(val)) = s.enterprise_get(BRAND_COL, "workspace").await
        && let Ok(b) = serde_json::from_value::<BrandKit>(val)
    {
        return b;
    }
    BrandKit::default()
}

async fn list_orgs(
    State(s): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<OrgsListResponse>, ServerError> {
    let all = load_all_orgs(&s).await?;
    let orgs = if let Some(who) = caller_email(&headers) {
        all.into_iter()
            .filter(|o| o.members.iter().any(|m| m.email.eq_ignore_ascii_case(&who)))
            .collect()
    } else {
        all
    };
    Ok(Json(OrgsListResponse { orgs }))
}

async fn create_org(
    State(s): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<CreateOrgRequest>,
) -> Result<(StatusCode, Json<Organisation>), ServerError> {
    let name = req.name.trim().to_owned();
    if name.is_empty() {
        return Err(ServerError::bad_request(
            "org_name_required",
            "Organisation name must not be empty.",
        ));
    }
    let slug = slugify(req.slug.as_deref().unwrap_or(&name));
    let existing = load_all_orgs(&s).await?;
    if existing.iter().any(|o| o.slug == slug) {
        return Err(ServerError::conflict(
            "org_slug_taken",
            format!("Organisation slug `{slug}` is already in use."),
        ));
    }
    let now = s.live_now();
    let owner_email = caller_email(&headers).unwrap_or_else(|| "owner@local".to_owned());
    let id = format!("org-{slug}");
    let org = Organisation {
        id: id.clone(),
        slug,
        name,
        tier: "enterprise".to_owned(),
        members: vec![OrgMember {
            email: owner_email,
            role: RbacRole::Owner,
            added_at: now,
        }],
        projects: req.projects,
        created_at: now,
        updated_at: now,
    };
    let val = serde_json::to_value(&org).unwrap_or_default();
    s.enterprise_put(ORGS_COL, &id, &val).await?;
    Ok((StatusCode::CREATED, Json(org)))
}

#[derive(Serialize)]
struct MembersListResponse {
    pub org_id: String,
    pub members: Vec<OrgMember>,
}

async fn list_members(
    State(s): State<AppState>,
    headers: HeaderMap,
    PathParam(org_id): PathParam<String>,
) -> Result<Json<MembersListResponse>, ServerError> {
    let val = s.enterprise_get(ORGS_COL, &org_id).await?.ok_or_else(|| {
        ServerError::not_found("org_not_found", format!("Unknown organisation: {org_id}"))
    })?;
    let org: Organisation = serde_json::from_value(val).map_err(|e| {
        ServerError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "decode_error",
            e.to_string(),
        )
    })?;
    if let Some(who) = caller_email(&headers)
        && !org
            .members
            .iter()
            .any(|m| m.email.eq_ignore_ascii_case(&who))
    {
        return Err(ServerError::new(
            StatusCode::FORBIDDEN,
            "rbac_forbidden",
            "Not a member of this organisation.",
        ));
    }
    Ok(Json(MembersListResponse {
        org_id: org.id,
        members: org.members,
    }))
}

async fn upsert_member(
    State(s): State<AppState>,
    headers: HeaderMap,
    PathParam(org_id): PathParam<String>,
    Json(req): Json<UpsertMemberRequest>,
) -> Result<Json<Organisation>, ServerError> {
    let role = RbacRole::parse(&req.role).ok_or_else(|| {
        ServerError::bad_request(
            "invalid_role",
            "Role must be owner, admin, reviewer, editor, or viewer.",
        )
    })?;
    let email = req.email.trim().to_ascii_lowercase();
    if !email.contains('@') {
        return Err(ServerError::bad_request(
            "invalid_email",
            "A valid member email address is required.",
        ));
    }
    let val = s.enterprise_get(ORGS_COL, &org_id).await?.ok_or_else(|| {
        ServerError::not_found("org_not_found", format!("Unknown organisation: {org_id}"))
    })?;
    let mut org: Organisation = serde_json::from_value(val).map_err(|e| {
        ServerError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "decode_error",
            e.to_string(),
        )
    })?;

    if let Some(who) = caller_email(&headers) {
        let caller = org
            .members
            .iter()
            .find(|m| m.email.eq_ignore_ascii_case(&who))
            .ok_or_else(|| {
                ServerError::new(
                    StatusCode::FORBIDDEN,
                    "rbac_forbidden",
                    "Not a member of this organisation.",
                )
            })?;
        if caller.role.rank() < RbacRole::Admin.rank() {
            return Err(ServerError::new(
                StatusCode::FORBIDDEN,
                "rbac_forbidden",
                "Only Owner or Admin can manage organisation members.",
            ));
        }
    }

    let now = s.live_now();
    if let Some(existing) = org.members.iter_mut().find(|m| m.email == email) {
        existing.role = role;
    } else {
        crate::billing::check_org_seat_quota(&s, &org.slug, org.members.len()).await?;
        org.members.push(OrgMember {
            email,
            role,
            added_at: now,
        });
    }
    org.updated_at = now;
    let saved = serde_json::to_value(&org).unwrap_or_default();
    s.enterprise_put(ORGS_COL, &org.id, &saved).await?;
    Ok(Json(org))
}

fn sso_signing_secret(s: &AppState) -> Vec<u8> {
    if let Ok(secret) = std::env::var("SPEKIN_SSO_STATE_SECRET")
        && !secret.trim().is_empty()
    {
        return secret.into_bytes();
    }
    if let Some(mk) = &s.master_key {
        return mk.derive_hmac_key(b"spekin-oidc-state-hmac-v1").to_vec();
    }
    static EPHEMERAL_SSO_SECRET: std::sync::OnceLock<[u8; 32]> = std::sync::OnceLock::new();
    EPHEMERAL_SSO_SECRET
        .get_or_init(|| {
            let mut buf = [0_u8; 32];
            let _ = getrandom::fill(&mut buf);
            buf
        })
        .to_vec()
}

fn sign_oidc_state(s: &AppState, payload: &str) -> String {
    let key = ring::hmac::Key::new(ring::hmac::HMAC_SHA256, &sso_signing_secret(s));
    let tag = ring::hmac::sign(&key, payload.as_bytes());
    let hex: String = tag.as_ref().iter().map(|b| format!("{b:02x}")).collect();
    format!("{payload}.{hex}")
}

fn verify_oidc_state(s: &AppState, token: &str) -> bool {
    let Some((payload, sig_hex)) = token.rsplit_once('.') else {
        return false;
    };
    let key = ring::hmac::Key::new(ring::hmac::HMAC_SHA256, &sso_signing_secret(s));
    let expected = ring::hmac::sign(&key, payload.as_bytes());
    let expected_hex: String = expected
        .as_ref()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    sig_hex.as_bytes().ct_eq(expected_hex.as_bytes()).into()
}

fn to_sso_view(cfg: &StoredSsoConfig) -> SsoConfigView {
    let has_secret = !cfg.encrypted_secret.is_empty();
    let hint = cfg.secret_tail.as_ref().map(|t| format!("••••{t}"));
    SsoConfigView {
        configured: !cfg.issuer.is_empty() && !cfg.client_id.is_empty(),
        issuer: cfg.issuer.clone(),
        client_id: cfg.client_id.clone(),
        has_client_secret: has_secret,
        client_secret_hint: hint,
        redirect_uri: cfg.redirect_uri.clone(),
        updated_at: cfg.updated_at,
    }
}

async fn load_sso(s: &AppState) -> StoredSsoConfig {
    s.enterprise_get(SSO_COL, "default")
        .await
        .ok()
        .flatten()
        .and_then(|v| serde_json::from_value::<StoredSsoConfig>(v).ok())
        .unwrap_or_default()
}

async fn get_sso_config(State(s): State<AppState>) -> Json<SsoConfigView> {
    let cfg = load_sso(&s).await;
    Json(to_sso_view(&cfg))
}

async fn put_sso_config(
    State(s): State<AppState>,
    Json(req): Json<UpdateSsoConfigRequest>,
) -> Result<Json<SsoConfigView>, ServerError> {
    let issuer = req.issuer.trim().trim_end_matches('/').to_owned();
    let client_id = req.client_id.trim().to_owned();
    if issuer.is_empty() || client_id.is_empty() {
        return Err(ServerError::bad_request(
            "invalid_sso_config",
            "Both OIDC issuer and client_id are required.",
        ));
    }
    let mut cfg = load_sso(&s).await;
    cfg.issuer = issuer;
    cfg.client_id = client_id;
    if let Some(secret) = req
        .client_secret
        .as_deref()
        .map(str::trim)
        .filter(|v| !v.is_empty())
    {
        let chars: Vec<char> = secret.chars().collect();
        let tail: String = chars.iter().skip(chars.len().saturating_sub(4)).collect();
        cfg.secret_tail = Some(tail);
        cfg.encrypted_secret = match &s.master_key {
            Some(mk) => mk.encrypt(secret).map_err(|e| {
                ServerError::new(StatusCode::INTERNAL_SERVER_ERROR, "crypto_error", e)
            })?,
            None => secret.to_owned(),
        };
    }
    cfg.redirect_uri = req
        .redirect_uri
        .map(|u| u.trim().to_owned())
        .filter(|u| !u.is_empty())
        .unwrap_or_else(|| "/api/auth/sso/callback".to_owned());
    cfg.updated_at = s.live_now();
    let val = serde_json::to_value(&cfg).unwrap_or_default();
    s.enterprise_put(SSO_COL, "default", &val).await?;
    Ok(Json(to_sso_view(&cfg)))
}

#[derive(Serialize)]
struct SsoStartResponse {
    pub authorize_url: String,
    pub state: String,
    pub nonce: String,
    pub issuer: String,
    pub client_id: String,
}

async fn sso_start(State(s): State<AppState>) -> Result<Json<SsoStartResponse>, ServerError> {
    let cfg = load_sso(&s).await;
    if cfg.issuer.is_empty() || cfg.client_id.is_empty() {
        return Err(ServerError::unprocessable(
            "sso_not_configured",
            "Configure OIDC issuer and client_id via PUT /api/auth/sso/config first.",
        ));
    }
    let mut rand_bytes = [0_u8; 16];
    let _ = getrandom::fill(&mut rand_bytes);
    let nonce: String = rand_bytes.iter().map(|b| format!("{b:02x}")).collect();
    let raw_state = format!("ts-{}-{}", s.live_now(), &nonce[..16]);
    let state = sign_oidc_state(&s, &raw_state);
    let authorize_url = format!(
        "{}/protocol/openid-connect/auth?response_type=code&scope=openid%20email%20profile&client_id={}&redirect_uri={}&state={}&nonce={}",
        cfg.issuer, cfg.client_id, cfg.redirect_uri, state, nonce
    );
    Ok(Json(SsoStartResponse {
        authorize_url,
        state,
        nonce,
        issuer: cfg.issuer,
        client_id: cfg.client_id,
    }))
}

#[derive(Deserialize)]
struct SsoCallbackQuery {
    pub state: Option<String>,
    pub code: Option<String>,
    pub email: Option<String>,
}

#[derive(Serialize)]
struct SsoCallbackResponse {
    pub ok: bool,
    pub email: String,
    pub verified_state: bool,
}

async fn sso_callback(
    State(s): State<AppState>,
    Query(q): Query<SsoCallbackQuery>,
) -> Result<Json<SsoCallbackResponse>, ServerError> {
    let state_token = q.state.as_deref().unwrap_or_default();
    if !verify_oidc_state(&s, state_token) {
        return Err(ServerError::new(
            StatusCode::UNAUTHORIZED,
            "invalid_oidc_state",
            "OIDC state signature verification failed.",
        ));
    }
    let code = q.code.as_deref().unwrap_or_default().trim();
    if code.is_empty() {
        return Err(ServerError::bad_request(
            "missing_oidc_code",
            "Missing OIDC authorization code.",
        ));
    }
    let email = q
        .email
        .as_deref()
        .map(str::trim)
        .filter(|e| e.contains('@'))
        .unwrap_or("sso-user@enterprise.local")
        .to_ascii_lowercase();
    Ok(Json(SsoCallbackResponse {
        ok: true,
        email,
        verified_state: true,
    }))
}

async fn get_freeze(
    State(s): State<AppState>,
    PathParam(id): PathParam<String>,
) -> Result<Json<BaselineFreezeRecord>, ServerError> {
    let rec = s
        .enterprise_get(FREEZE_COL, &id)
        .await?
        .and_then(|v| serde_json::from_value::<BaselineFreezeRecord>(v).ok())
        .unwrap_or(BaselineFreezeRecord {
            project_id: id,
            frozen: false,
            reason: String::new(),
            actor: String::new(),
            spec_revision: None,
            updated_at: 0,
        });
    Ok(Json(rec))
}

async fn freeze_baseline(
    State(s): State<AppState>,
    headers: HeaderMap,
    PathParam(id): PathParam<String>,
    Json(req): Json<FreezeActionRequest>,
) -> Result<Json<BaselineFreezeRecord>, ServerError> {
    let verified = check_project_rbac(&s, &headers, &id, RbacRole::Reviewer).await?;
    let target = s.target(&id);
    let mut state = load_state(&target.store, &id).await?;
    let spec_revision = target
        .store
        .revision(&id, "spec")
        .await
        .map_err(map_store_error)?
        .map(|r| r.n);
    let actor = verified.unwrap_or_else(|| target.stamp.actor.to_owned());
    let reason = if req.reason.trim().is_empty() {
        "Approved baseline freeze".to_owned()
    } else {
        req.reason.trim().to_owned()
    };
    let now = s.live_now();
    audit_event_with_actor(
        &mut state,
        now,
        &actor,
        AuditAction::Review,
        "spec",
        spec_revision.map(|n| format!("r{n}")),
        format!("BaselineFreeze: {reason}"),
    );
    target
        .store
        .save_state(&id, &state)
        .await
        .map_err(map_store_error)?;

    let rec = BaselineFreezeRecord {
        project_id: id.clone(),
        frozen: true,
        reason,
        actor,
        spec_revision,
        updated_at: now,
    };
    let val = serde_json::to_value(&rec).unwrap_or_default();
    s.enterprise_put(FREEZE_COL, &id, &val).await?;
    Ok(Json(rec))
}

async fn unfreeze_baseline(
    State(s): State<AppState>,
    headers: HeaderMap,
    PathParam(id): PathParam<String>,
    Json(req): Json<FreezeActionRequest>,
) -> Result<Json<BaselineFreezeRecord>, ServerError> {
    let reason = req.reason.trim().to_owned();
    if reason.is_empty() {
        return Err(ServerError::bad_request(
            "reason_required",
            "Unfreezing an approved baseline requires a non-empty audit reason.",
        ));
    }
    let verified = check_project_rbac(&s, &headers, &id, RbacRole::Reviewer).await?;
    let target = s.target(&id);
    let mut state = load_state(&target.store, &id).await?;
    let spec_revision = target
        .store
        .revision(&id, "spec")
        .await
        .map_err(map_store_error)?
        .map(|r| r.n);
    let actor = verified.unwrap_or_else(|| target.stamp.actor.to_owned());
    let now = s.live_now();
    audit_event_with_actor(
        &mut state,
        now,
        &actor,
        AuditAction::Review,
        "spec",
        spec_revision.map(|n| format!("r{n}")),
        format!("BaselineUnfreeze: {reason}"),
    );
    target
        .store
        .save_state(&id, &state)
        .await
        .map_err(map_store_error)?;

    let rec = BaselineFreezeRecord {
        project_id: id.clone(),
        frozen: false,
        reason,
        actor,
        spec_revision,
        updated_at: now,
    };
    let val = serde_json::to_value(&rec).unwrap_or_default();
    s.enterprise_put(FREEZE_COL, &id, &val).await?;
    Ok(Json(rec))
}

#[derive(Deserialize)]
struct AuditExportQuery {
    pub format: Option<String>,
}

fn csv_cell(raw: &str) -> String {
    if raw.contains(',') || raw.contains('"') || raw.contains('\n') || raw.contains('\r') {
        format!("\"{}\"", raw.replace('"', "\"\""))
    } else {
        raw.to_owned()
    }
}

async fn export_audit(
    State(s): State<AppState>,
    PathParam(id): PathParam<String>,
    Query(q): Query<AuditExportQuery>,
) -> Result<Response, ServerError> {
    let target = s.target(&id);
    let state = load_state(&target.store, &id).await?;
    let verify_err = verify_with_head(&state.audit, &state.audit_head).err();
    let chain_valid = verify_err.is_none();
    let fmt = q
        .format
        .as_deref()
        .unwrap_or("json")
        .trim()
        .to_ascii_lowercase();

    if fmt == "csv" {
        let mut csv =
            String::from("seq,at,actor,action,target_id,revision,prev_hash,hash,reason\n");
        for e in state.audit.entries() {
            let action_str = serde_json::to_value(e.action)
                .ok()
                .and_then(|v| v.as_str().map(str::to_owned))
                .unwrap_or_else(|| format!("{:?}", e.action));
            csv.push_str(&format!(
                "{},{},{},{},{},{},{},{},{}\n",
                e.seq,
                e.at,
                csv_cell(&e.actor),
                csv_cell(&action_str),
                csv_cell(&e.target_id),
                csv_cell(e.revision.as_deref().unwrap_or("")),
                csv_cell(&e.prev_hash),
                csv_cell(&e.hash),
                csv_cell(&e.reason),
            ));
        }
        let disp = format!("attachment; filename=\"{id}.audit.csv\"");
        return Ok((
            StatusCode::OK,
            [
                (header::CONTENT_TYPE, "text/csv; charset=utf-8".to_owned()),
                (header::CONTENT_DISPOSITION, disp),
            ],
            csv,
        )
            .into_response());
    }

    let body = serde_json::json!({
        "project_id": id,
        "head_hash": state.audit_head,
        "chain_valid": chain_valid,
        "error": verify_err,
        "entries": state.audit.entries(),
    });
    let disp = format!("attachment; filename=\"{id}.audit.json\"");
    Ok((
        StatusCode::OK,
        [
            (
                header::CONTENT_TYPE,
                "application/json; charset=utf-8".to_owned(),
            ),
            (header::CONTENT_DISPOSITION, disp),
        ],
        serde_json::to_string_pretty(&body).unwrap_or_default(),
    )
        .into_response())
}

async fn get_brand(State(s): State<AppState>) -> Json<BrandKit> {
    Json(current_brand(&s).await)
}

async fn put_brand(
    State(s): State<AppState>,
    Json(req): Json<UpdateBrandRequest>,
) -> Result<Json<BrandKit>, ServerError> {
    let mut brand = current_brand(&s).await;
    if let Some(name) = req.org_display_name {
        brand.org_display_name = name.trim().to_owned();
    }
    if let Some(preset) = req.accent_preset {
        let p = preset.trim().to_ascii_lowercase();
        if !["terracotta", "deep-slate", "forest-pine"].contains(&p.as_str()) {
            return Err(ServerError::bad_request(
                "invalid_accent_preset",
                "Accent preset must be terracotta, deep-slate, or forest-pine.",
            ));
        }
        brand.accent_preset = p;
    }
    if let Some(wm) = req.watermark {
        brand.watermark = wm.trim().to_owned();
    }
    brand.updated_at = s.live_now();
    let val = serde_json::to_value(&brand).unwrap_or_default();
    s.enterprise_put(BRAND_COL, "workspace", &val).await?;
    Ok(Json(brand))
}
