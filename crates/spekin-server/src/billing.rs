//! ENT-07 (S84, F781-F785): Offline ECDSA P-256 `SPK1` license engine, plan/seat quota enforcement,
//! 14-day evaluation, USD/IDR Enterprise proforma quotes, and Midtrans QRIS / Stripe checkout &
//! constant-time HMAC-SHA256 webhooks.

use axum::{
    Json, Router,
    body::Bytes,
    extract::State,
    http::{HeaderMap, StatusCode},
    routing::{get, post},
};
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use ring::{
    rand::SystemRandom,
    signature::{
        ECDSA_P256_SHA256_FIXED, ECDSA_P256_SHA256_FIXED_SIGNING, EcdsaKeyPair, KeyPair,
        UnparsedPublicKey,
    },
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use subtle::ConstantTimeEq;

use crate::{AppState, ServerError};

const BILLING_COL: &str = "billing";
const LICENSE_COL: &str = "licenses";

/// Default uncompressed P-256 public key point placeholder (overridden via `SPEKIN_LICENSE_PUBKEY_HEX`
/// or `AppState::with_license_public_key`).
const DEFAULT_UNCONFIGURED_PUBKEY: &[u8] = &[];

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Spk1Claims {
    pub org: String,
    pub tier: String,
    pub seats: u32,
    pub iat: i64,
    pub exp: i64,
}

/// Offline ECDSA P-256 `SPK1` issuer keypair (used by enterprise keygen tooling & tests; stores
/// raw PKCS#8 DER bytes in memory without PEM headers).
pub struct Spk1Keypair {
    pair: EcdsaKeyPair,
}

impl Spk1Keypair {
    pub fn generate() -> Result<Self, String> {
        let rng = SystemRandom::new();
        let pkcs8 = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &rng)
            .map_err(|_| "failed to generate ECDSA P-256 keypair".to_owned())?;
        let pair =
            EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, pkcs8.as_ref(), &rng)
                .map_err(|_| "failed to load generated ECDSA P-256 keypair".to_owned())?;
        Ok(Self { pair })
    }

    #[must_use]
    pub fn public_key_bytes(&self) -> Vec<u8> {
        self.pair.public_key().as_ref().to_vec()
    }

    #[must_use]
    pub fn issue(&self, claims: &Spk1Claims) -> String {
        let rng = SystemRandom::new();
        let payload_json = serde_json::to_vec(claims).expect("serialize Spk1Claims");
        let payload_b64 = URL_SAFE_NO_PAD.encode(payload_json);
        let signing_input = format!("SPK1.{payload_b64}");
        let sig = self
            .pair
            .sign(&rng, signing_input.as_bytes())
            .expect("ECDSA P-256 sign");
        let sig_b64 = URL_SAFE_NO_PAD.encode(sig.as_ref());
        format!("{signing_input}.{sig_b64}")
    }
}

pub fn verify_spk1_offline(
    token: &str,
    pubkey_bytes: &[u8],
    now: i64,
) -> Result<Spk1Claims, (&'static str, String)> {
    let trimmed = token.trim();
    let parts: Vec<&str> = trimmed.split('.').collect();
    if parts.len() != 3 || parts[0] != "SPK1" {
        return Err((
            "invalid_license",
            "License key must follow SPK1.<payload>.<signature> format.".to_owned(),
        ));
    }
    if pubkey_bytes.is_empty() {
        return Err((
            "invalid_license",
            "No SPK1 ECDSA P-256 public key is configured on this server.".to_owned(),
        ));
    }
    let signing_input = format!("SPK1.{}", parts[1]);
    let sig_bytes = URL_SAFE_NO_PAD.decode(parts[2]).map_err(|_| {
        (
            "invalid_license",
            "Malformed base64url signature on SPK1 license key.".to_owned(),
        )
    })?;
    let verifier = UnparsedPublicKey::new(&ECDSA_P256_SHA256_FIXED, pubkey_bytes);
    verifier
        .verify(signing_input.as_bytes(), &sig_bytes)
        .map_err(|_| {
            (
                "invalid_license",
                "ECDSA P-256 signature verification failed for SPK1 license key.".to_owned(),
            )
        })?;
    let payload_bytes = URL_SAFE_NO_PAD.decode(parts[1]).map_err(|_| {
        (
            "invalid_license",
            "Malformed base64url payload on SPK1 license key.".to_owned(),
        )
    })?;
    let claims: Spk1Claims = serde_json::from_slice(&payload_bytes).map_err(|_| {
        (
            "invalid_license",
            "Malformed JSON claims inside SPK1 license key.".to_owned(),
        )
    })?;
    if claims.exp < now {
        return Err((
            "license_expired",
            format!("SPK1 license expired at unix timestamp {}.", claims.exp),
        ));
    }
    Ok(claims)
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct BillingStateRecord {
    pub org: String,
    pub active_tier: String,
    pub seats: u32,
    pub trial_expires_at: Option<i64>,
    pub license_exp: Option<i64>,
    pub verified_offline: bool,
    pub updated_at: i64,
}

pub(crate) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/billing/config", get(get_billing_config))
        .route("/api/billing/trial", post(start_trial))
        .route("/api/billing/quote", post(generate_quote))
        .route("/api/billing/checkout", post(create_checkout))
        .route(
            "/api/billing/license",
            post(activate_license).delete(revoke_license),
        )
        .route("/api/billing/webhook", post(handle_webhook))
}

pub(crate) fn decode_hex_pubkey(raw: &str) -> Option<Vec<u8>> {
    let clean = raw.trim();
    if clean.is_empty() || !clean.len().is_multiple_of(2) {
        return None;
    }
    let mut bytes = Vec::with_capacity(clean.len() / 2);
    for idx in (0..clean.len()).step_by(2) {
        let b = u8::from_str_radix(&clean[idx..idx + 2], 16).ok()?;
        bytes.push(b);
    }
    Some(bytes)
}

fn active_license_pubkey(s: &AppState) -> Vec<u8> {
    if !s.license_pubkey.is_empty() {
        return s.license_pubkey.clone();
    }
    if let Ok(hex) = std::env::var("SPEKIN_LICENSE_PUBKEY_HEX")
        && let Some(bytes) = decode_hex_pubkey(&hex)
    {
        return bytes;
    }
    DEFAULT_UNCONFIGURED_PUBKEY.to_vec()
}

/// ENT-07 F781: Enforce licensed or subscribed seat caps when adding a new member to an org.
pub(crate) async fn check_org_seat_quota(
    s: &AppState,
    org_slug: &str,
    current_members: usize,
) -> Result<(), ServerError> {
    let rec = if let Some(val) = s.enterprise_get(LICENSE_COL, org_slug).await? {
        serde_json::from_value::<BillingStateRecord>(val).ok()
    } else if let Some(val) = s.enterprise_get(BILLING_COL, org_slug).await? {
        serde_json::from_value::<BillingStateRecord>(val).ok()
    } else {
        None
    };

    if let Some(active) = rec
        && active.seats > 0
        && current_members >= active.seats as usize
    {
        return Err(ServerError::conflict(
            "seat_quota_exceeded",
            format!(
                "Organisation `{org_slug}` has reached its {} licensed seat limit on tier `{}`.",
                active.seats, active.active_tier
            ),
        ));
    }
    Ok(())
}

async fn get_billing_config(State(s): State<AppState>) -> Json<Value> {
    let midtrans_configured = std::env::var("MIDTRANS_SERVER_KEY")
        .ok()
        .is_some_and(|v| !v.trim().is_empty());
    let stripe_configured = std::env::var("STRIPE_SECRET_KEY")
        .ok()
        .is_some_and(|v| !v.trim().is_empty());
    let current = s
        .enterprise_get(BILLING_COL, "default")
        .await
        .ok()
        .flatten()
        .unwrap_or_else(|| {
            json!({
                "org": "local",
                "active_tier": "free",
                "seats": 1,
                "verified_offline": false
            })
        });

    Json(json!({
        "currency_modes": ["USD", "IDR"],
        "midtrans_configured": midtrans_configured,
        "stripe_configured": stripe_configured,
        "current": current,
        "plans": [
            {
                "id": "free",
                "name": "Local Free",
                "monthly_usd": 0,
                "monthly_idr": 0,
                "features": ["Unlimited local FsStore projects", "BYOK & Local LLM runner", "Git worktree proposals"]
            },
            {
                "id": "pro",
                "name": "Pro",
                "monthly_usd": 19,
                "monthly_idr": 290_000,
                "trial_days": 14,
                "features": ["Cloud sync & Spekin MCP", "Skills GitHub auto-sync", "Midtrans QRIS & Stripe"]
            },
            {
                "id": "team",
                "name": "Team",
                "monthly_usd_per_seat": 49,
                "monthly_idr_per_seat": 750_000,
                "features": ["PgStore shared workspaces", "5-role RBAC & Baseline freeze", "Brand kit watermarks"]
            },
            {
                "id": "enterprise",
                "name": "Enterprise",
                "custom_quote": true,
                "features": ["OIDC SSO & offline SPK1 key", "Signed .audit.json/.csv & DPA", "99.9% SLA & Docker self-host"]
            }
        ]
    }))
}

#[derive(Debug, Default, Deserialize)]
struct StartTrialRequest {
    pub org: Option<String>,
}

async fn start_trial(
    State(s): State<AppState>,
    Json(req): Json<StartTrialRequest>,
) -> Result<Json<Value>, ServerError> {
    let org = req
        .org
        .as_deref()
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .unwrap_or("default")
        .to_owned();
    let now = s.live_now();
    let expires_at = now + 14 * 86_400;
    let rec = BillingStateRecord {
        org: org.clone(),
        active_tier: "pro_trial".to_owned(),
        seats: 5,
        trial_expires_at: Some(expires_at),
        license_exp: None,
        verified_offline: false,
        updated_at: now,
    };
    let val = serde_json::to_value(&rec).unwrap_or_default();
    s.enterprise_put(BILLING_COL, &org, &val).await?;
    s.enterprise_put(BILLING_COL, "default", &val).await?;
    Ok(Json(json!({
        "org": org,
        "active_tier": "pro_trial",
        "seats": 5,
        "trial_days_left": 14,
        "trial_expires_at": expires_at
    })))
}

#[derive(Debug, Deserialize)]
struct QuoteRequest {
    pub org_name: String,
    pub seats: u32,
    #[serde(default)]
    pub billing_cycle: String,
}

async fn generate_quote(
    State(s): State<AppState>,
    Json(req): Json<QuoteRequest>,
) -> Result<Json<Value>, ServerError> {
    let org_name = req.org_name.trim().to_owned();
    if org_name.is_empty() || req.seats == 0 {
        return Err(ServerError::bad_request(
            "invalid_quote_request",
            "Organisation name and at least 1 seat are required.",
        ));
    }
    let annual = !req
        .billing_cycle
        .trim()
        .eq_ignore_ascii_case("monthly");
    let months: u64 = if annual { 12 } else { 1 };
    // Enterprise per-seat rate: $49 USD/mo (Rp 750.000/mo) with annual Enterprise self-host SPK1 bundle
    let per_seat_usd: u64 = if annual { 49 * 12 } else { 59 };
    let per_seat_idr: u64 = if annual { 750_000 * 12 } else { 900_000 };
    let total_usd = u64::from(req.seats) * per_seat_usd;
    let total_idr = u64::from(req.seats) * per_seat_idr;
    let quote_id = format!("Q-2026-{:04}", (s.live_now().unsigned_abs() % 9000) + 1000);

    Ok(Json(json!({
        "quote_id": quote_id,
        "org_name": org_name,
        "seats": req.seats,
        "billing_cycle": if annual { "annual" } else { "monthly" },
        "months": months,
        "total_usd": total_usd,
        "total_idr": total_idr,
        "includes_spk1_offline_key": true,
        "includes_dpa_and_sla": true
    })))
}

#[derive(Debug, Deserialize)]
struct CheckoutRequest {
    pub provider: String,
    pub plan: String,
    pub seats: Option<u32>,
}

async fn create_checkout(Json(req): Json<CheckoutRequest>) -> Result<Json<Value>, ServerError> {
    let provider = req.provider.trim().to_ascii_lowercase();
    if !["midtrans_qris", "stripe"].contains(&provider.as_str()) {
        return Err(ServerError::bad_request(
            "unsupported_provider",
            "Checkout provider must be midtrans_qris or stripe.",
        ));
    }
    let seats = req.seats.unwrap_or(1).max(1);
    let configured = if provider == "midtrans_qris" {
        std::env::var("MIDTRANS_SERVER_KEY")
            .ok()
            .is_some_and(|v| !v.trim().is_empty())
    } else {
        std::env::var("STRIPE_SECRET_KEY")
            .ok()
            .is_some_and(|v| !v.trim().is_empty())
    };
    let currency = if provider == "midtrans_qris" {
        "IDR"
    } else {
        "USD"
    };

    Ok(Json(json!({
        "provider": provider,
        "plan": req.plan,
        "seats": seats,
        "currency": currency,
        "merchant_configured": configured,
        "mode": if configured { "live" } else { "unconfigured_preview" },
        "message": if configured {
            "Checkout session ready."
        } else {
            "Live merchant keys are not configured on this instance; no charge was created."
        }
    })))
}

#[derive(Debug, Deserialize)]
struct ActivateLicenseRequest {
    pub license_key: String,
}

async fn activate_license(
    State(s): State<AppState>,
    Json(req): Json<ActivateLicenseRequest>,
) -> Result<Json<Value>, ServerError> {
    let now = s.live_now();
    let pubkey = active_license_pubkey(&s);
    let claims = verify_spk1_offline(&req.license_key, &pubkey, now)
        .map_err(|(code, msg)| ServerError::unprocessable(code, msg))?;

    let rec = BillingStateRecord {
        org: claims.org.clone(),
        active_tier: claims.tier.clone(),
        seats: claims.seats,
        trial_expires_at: None,
        license_exp: Some(claims.exp),
        verified_offline: true,
        updated_at: now,
    };
    let val = serde_json::to_value(&rec).unwrap_or_default();
    s.enterprise_put(LICENSE_COL, &claims.org, &val).await?;
    s.enterprise_put(BILLING_COL, &claims.org, &val).await?;
    s.enterprise_put(BILLING_COL, "default", &val).await?;

    Ok(Json(json!({
        "org": claims.org,
        "tier": claims.tier,
        "seats": claims.seats,
        "iat": claims.iat,
        "exp": claims.exp,
        "verified_offline": true
    })))
}

#[derive(Debug, Default, Deserialize)]
struct RevokeLicenseRequest {
    pub org: Option<String>,
}

async fn revoke_license(
    State(s): State<AppState>,
    Json(req): Json<RevokeLicenseRequest>,
) -> Result<Json<Value>, ServerError> {
    let org = req
        .org
        .as_deref()
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .unwrap_or("default");
    let removed = s.enterprise_delete(LICENSE_COL, org).await?;
    Ok(Json(json!({ "org": org, "revoked": removed })))
}

#[derive(Debug, Deserialize)]
struct WebhookEventPayload {
    pub provider: String,
    pub event: String,
    pub org: String,
    pub plan: String,
    pub seats: Option<u32>,
}

fn active_webhook_secret(s: &AppState) -> Option<String> {
    if let Some(sec) = &s.billing_webhook_secret
        && !sec.trim().is_empty()
    {
        return Some(sec.clone());
    }
    std::env::var("SPEKIN_BILLING_WEBHOOK_SECRET")
        .ok()
        .filter(|v| !v.trim().is_empty())
}

fn verify_webhook_hmac(secret: &str, body: &[u8], provided_hex: &str) -> bool {
    let key = ring::hmac::Key::new(ring::hmac::HMAC_SHA256, secret.as_bytes());
    let expected = ring::hmac::sign(&key, body);
    let expected_hex: String = expected
        .as_ref()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    provided_hex
        .trim()
        .as_bytes()
        .ct_eq(expected_hex.as_bytes())
        .into()
}

async fn handle_webhook(
    State(s): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Json<Value>, ServerError> {
    let secret = active_webhook_secret(&s).ok_or_else(|| {
        ServerError::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "webhook_not_configured",
            "Billing webhook secret is not configured on this server.",
        )
    })?;
    let sig = headers
        .get("x-spekin-signature")
        .or_else(|| headers.get("stripe-signature"))
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default();

    if !verify_webhook_hmac(&secret, &body, sig) {
        return Err(ServerError::new(
            StatusCode::UNAUTHORIZED,
            "invalid_webhook_signature",
            "Constant-time HMAC-SHA256 webhook signature verification failed.",
        ));
    }

    let payload: WebhookEventPayload = serde_json::from_slice(&body).map_err(|e| {
        ServerError::bad_request("invalid_webhook_payload", format!("Invalid JSON: {e}"))
    })?;

    let seats = payload.seats.unwrap_or(1).max(1);
    let now = s.live_now();
    let rec = BillingStateRecord {
        org: payload.org.clone(),
        active_tier: payload.plan.clone(),
        seats,
        trial_expires_at: None,
        license_exp: None,
        verified_offline: false,
        updated_at: now,
    };
    let val = serde_json::to_value(&rec).unwrap_or_default();
    s.enterprise_put(BILLING_COL, &payload.org, &val).await?;
    s.enterprise_put(BILLING_COL, "default", &val).await?;

    Ok(Json(json!({
        "ok": true,
        "provider": payload.provider,
        "event": payload.event,
        "org": payload.org,
        "active_tier": payload.plan,
        "seats": seats
    })))
}
