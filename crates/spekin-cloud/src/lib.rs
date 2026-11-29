//! Spekin cloud (card OD-C8, phase 1): Spekin's own version of OpenDesign's cloud.
//!
//! OpenDesign's daemon reaches its cloud through the `vela` CLI (`VELA_BIN`) and, for the wallet,
//! one direct HTTP call. Spekin replaces the CLI with `spekin-vela` (Option B in
//! docs/research/opendesign-cloud-protocol.md), and this service is what that shim talks to:
//!
//! | Route | Who calls it | What it does |
//! |---|---|---|
//! | `POST /api/v1/cli/device-authorizations` | `spekin-vela login` | start a device sign-in: device code, user code, activation URL |
//! | `GET/POST /activate` | the person, in a browser | sign in or create a local account, approve the code |
//! | `POST /api/v1/cli/device-authorizations/{id}/outcome` | `spekin-vela login` (polls) | pending, or the control and runtime keys once |
//! | `GET /api/v1/me` | `spekin-vela whoami` | who a control key belongs to |
//! | `GET /api/v1/wallet/balance` | OpenDesign's daemon (vela-wallet.ts) | `{ balanceUsd, updatedAt }` |
//! | `GET /api/v1/billing/summary` | `spekin-vela billing summary` | the shape `vela billing summary --format json` prints |
//! | `GET /api/v1/workspaces` | OpenDesign's daemon (collab/vela-workspace-context.ts) | the workspace directory: phase 1 has one personal workspace per account |
//! | `GET /api/v1/message-center/messages` | OpenDesign's daemon (proxied for the web) | `{ messages: [], nextCursor: null, unreadCount: 0 }`: Spekin sends no in-app messages |
//! | `GET /api/v1/referrals/me` | OpenDesign's daemon (routes/vela-referral.ts) | Spekin has no referral campaign: `campaignStatus: "ended"`, `canShare: false` |
//! | `GET /api/v1/models` | `spekin-vela model list` | `{ source: "remote", data: [] }` in phase 1 |
//! | `POST /api/v1/cli/logout` | `spekin-vela logout` | revoke a control key |
//!
//! The CLI-to-service bodies are Spekin's own: vela's are closed source, and only the
//! daemon-to-CLI side (stdout lines, config file, JSON prints) has to match OpenDesign.
//! Rules (codes, expiry, email and password checks, the balance) live in `spekin_core::cloud`.
//! Keys are stored as SHA-256 hashes; passwords as Argon2id hashes. Accounts and keys persist
//! in `<data>/cloud.json`; device authorizations live in memory (they last 15 minutes).

mod page;

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use argon2::Argon2;
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{Html, IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Form, Json, Router};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use spekin_core::cloud::{
    self, AccountError, DEVICE_CODE_TTL_MS, DEVICE_POLL_INTERVAL_S, DeviceAuth, DeviceOutcome,
    USER_CODE_LEN,
};

/// Milliseconds since the Unix epoch. Injected so tests can move time.
pub type Clock = Arc<dyn Fn() -> u64 + Send + Sync>;

pub fn system_clock() -> Clock {
    Arc::new(|| {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0)
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Account {
    id: String,
    email: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    name: Option<String>,
    password_hash: String,
    created_at_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct KeyRecord {
    /// `controlKeyId` in OpenDesign's config file.
    id: String,
    account_id: String,
    control_hash: String,
    runtime_hash: String,
    created_at_ms: u64,
    #[serde(default)]
    revoked: bool,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
struct Stored {
    #[serde(default)]
    accounts: Vec<Account>,
    #[serde(default)]
    keys: Vec<KeyRecord>,
}

struct Pending {
    auth: DeviceAuth,
    device_code_hash: String,
}

struct Data {
    stored: Stored,
    devices: HashMap<String, Pending>,
}

/// The service state. Build it with [`Cloud::new`], serve it with [`router`].
pub struct Cloud {
    data: Mutex<Data>,
    clock: Clock,
    public_url: String,
    file: Option<PathBuf>,
}

impl Cloud {
    /// `public_url`: where a browser reaches this service (the activation page is under it).
    /// `data_dir`: where `cloud.json` lives; `None` keeps everything in memory (tests).
    pub fn new(public_url: &str, data_dir: Option<PathBuf>, clock: Clock) -> std::io::Result<Self> {
        let file = data_dir.map(|d| d.join("cloud.json"));
        let stored = match &file {
            Some(f) if f.exists() => serde_json::from_str(&std::fs::read_to_string(f)?)
                .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?,
            _ => Stored::default(),
        };
        Ok(Self {
            data: Mutex::new(Data {
                stored,
                devices: HashMap::new(),
            }),
            clock,
            public_url: public_url.trim_end_matches('/').to_string(),
            file,
        })
    }

    fn now(&self) -> u64 {
        (self.clock)()
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Data> {
        self.data.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn save(&self, stored: &Stored) -> Result<(), ApiError> {
        let Some(file) = &self.file else {
            return Ok(());
        };
        let write = || -> std::io::Result<()> {
            if let Some(dir) = file.parent() {
                std::fs::create_dir_all(dir)?;
            }
            let tmp = file.with_extension("json.tmp");
            std::fs::write(&tmp, serde_json::to_vec_pretty(stored)?)?;
            std::fs::rename(&tmp, file)
        };
        write().map_err(|e| ApiError::internal(&format!("cannot save cloud data: {e}")))
    }

    /// The account behind a `Bearer` control key, if the key is known and not revoked.
    fn account_for(&self, headers: &HeaderMap) -> Result<(Account, KeyRecord), ApiError> {
        let key = bearer(headers).ok_or_else(ApiError::unauthorized)?;
        let hash = sha256_hex(key);
        let data = self.lock();
        let record = data
            .stored
            .keys
            .iter()
            .find(|k| k.control_hash == hash && !k.revoked)
            .cloned()
            .ok_or_else(ApiError::unauthorized)?;
        let account = data
            .stored
            .accounts
            .iter()
            .find(|a| a.id == record.account_id)
            .cloned()
            .ok_or_else(ApiError::unauthorized)?;
        Ok((account, record))
    }
}

pub fn router(cloud: Arc<Cloud>) -> Router {
    Router::new()
        .route("/", get(home))
        .route("/api/health", get(health))
        .route("/api/v1/cli/device-authorizations", post(start_device))
        .route(
            "/api/v1/cli/device-authorizations/{id}/outcome",
            post(device_outcome),
        )
        .route("/activate", get(activate_page).post(activate_submit))
        .route("/api/v1/me", get(me))
        .route("/api/v1/wallet/balance", get(wallet_balance))
        .route("/api/v1/billing/summary", get(billing_summary))
        .route("/api/v1/models", get(models))
        .route("/api/v1/workspaces", get(workspaces))
        .route("/api/v1/message-center/messages", get(messages))
        .route("/api/v1/message-center/read-all", post(read_all))
        .route("/api/v1/referrals/me", get(referrals))
        .route("/api/v1/cli/logout", post(logout))
        .with_state(cloud)
}

// ---------- helpers ----------

struct ApiError {
    status: StatusCode,
    code: &'static str,
    message: String,
}

impl ApiError {
    fn new(status: StatusCode, code: &'static str, message: &str) -> Self {
        Self {
            status,
            code,
            message: message.to_string(),
        }
    }
    fn unauthorized() -> Self {
        Self::new(StatusCode::UNAUTHORIZED, "unauthorized", "sign in again")
    }
    fn internal(message: &str) -> Self {
        Self::new(StatusCode::INTERNAL_SERVER_ERROR, "internal", message)
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (
            self.status,
            Json(json!({ "error": self.code, "message": self.message })),
        )
            .into_response()
    }
}

fn random_bytes<const N: usize>() -> [u8; N] {
    let mut b = [0u8; N];
    getrandom::getrandom(&mut b).expect("the OS random source is available");
    b
}

fn random_hex(bytes: usize) -> String {
    let mut b = vec![0u8; bytes];
    getrandom::getrandom(&mut b).expect("the OS random source is available");
    hex(&b)
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn sha256_hex(s: &str) -> String {
    hex(&Sha256::digest(s.as_bytes()))
}

fn bearer(headers: &HeaderMap) -> Option<&str> {
    headers
        .get(header::AUTHORIZATION)?
        .to_str()
        .ok()?
        .strip_prefix("Bearer ")
        .map(str::trim)
        .filter(|k| !k.is_empty())
}

fn hash_password(password: &str) -> Result<String, ApiError> {
    let salt = SaltString::encode_b64(&random_bytes::<16>())
        .map_err(|_| ApiError::internal("cannot make a salt"))?;
    Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|_| ApiError::internal("cannot hash the password"))
}

fn password_matches(password: &str, stored: &str) -> bool {
    PasswordHash::new(stored)
        .map(|h| {
            Argon2::default()
                .verify_password(password.as_bytes(), &h)
                .is_ok()
        })
        .unwrap_or(false)
}

fn user_json(a: &Account) -> Value {
    let mut user = json!({ "id": a.id, "email": a.email, "plan": "free" });
    if let Some(name) = &a.name {
        user["name"] = json!(name);
    }
    user
}

fn iso_utc(ms: u64) -> String {
    // Civil date from days since 1970-01-01 (Howard Hinnant's algorithm); no date crate needed.
    let secs = ms / 1000;
    let (days, rem) = ((secs / 86_400) as i64, secs % 86_400);
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!(
        "{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}Z",
        rem / 3600,
        rem % 3600 / 60,
        rem % 60
    )
}

// ---------- routes ----------

async fn health() -> Json<Value> {
    Json(json!({ "ok": true, "service": "spekin-cloud" }))
}

async fn home() -> Html<String> {
    Html(page::home())
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct StartBody {
    #[serde(default)]
    client_name: Option<String>,
}

async fn start_device(State(cloud): State<Arc<Cloud>>, body: Option<Json<StartBody>>) -> Response {
    let _client = body.and_then(|b| b.0.client_name);
    let now = cloud.now();
    let id = format!("da_{}", random_hex(12));
    let device_code = random_hex(32);
    let mut data = cloud.lock();
    data.devices.retain(|_, p| !p.auth.is_expired(now));
    // A fresh user code that no live authorization holds.
    let user_code = loop {
        let code = cloud::user_code_from_bytes(&random_bytes::<USER_CODE_LEN>());
        if !data.devices.values().any(|p| p.auth.user_code == code) {
            break code;
        }
    };
    data.devices.insert(
        id.clone(),
        Pending {
            auth: DeviceAuth::new(id.clone(), user_code.clone(), now),
            device_code_hash: sha256_hex(&device_code),
        },
    );
    let uri = format!("{}/activate", cloud.public_url);
    (
        StatusCode::CREATED,
        Json(json!({
            "deviceAuthorizationId": id,
            "deviceCode": device_code,
            "userCode": user_code,
            "verificationUri": uri,
            "verificationUriComplete": format!("{uri}?code={user_code}"),
            "expiresIn": DEVICE_CODE_TTL_MS / 1000,
            "interval": DEVICE_POLL_INTERVAL_S,
        })),
    )
        .into_response()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OutcomeBody {
    device_code: String,
}

async fn device_outcome(
    State(cloud): State<Arc<Cloud>>,
    Path(id): Path<String>,
    Json(body): Json<OutcomeBody>,
) -> Result<Response, ApiError> {
    let now = cloud.now();
    let mut data = cloud.lock();
    let pending = data
        .devices
        .get_mut(&id)
        .filter(|p| p.device_code_hash == sha256_hex(&body.device_code))
        .ok_or_else(|| {
            ApiError::new(
                StatusCode::NOT_FOUND,
                "unknown_device_authorization",
                "start the sign-in again",
            )
        })?;
    let account_id = match pending.auth.poll(now) {
        DeviceOutcome::Pending => {
            return Ok(
                Json(json!({ "status": "pending", "interval": DEVICE_POLL_INTERVAL_S }))
                    .into_response(),
            );
        }
        DeviceOutcome::Denied => {
            return Ok((StatusCode::FORBIDDEN, Json(json!({ "status": "denied" }))).into_response());
        }
        DeviceOutcome::Expired => {
            return Ok((StatusCode::GONE, Json(json!({ "status": "expired" }))).into_response());
        }
        DeviceOutcome::AlreadyUsed => {
            return Ok((
                StatusCode::CONFLICT,
                Json(json!({ "status": "already_used" })),
            )
                .into_response());
        }
        DeviceOutcome::Approved { account_id } => account_id,
    };
    let account = data
        .stored
        .accounts
        .iter()
        .find(|a| a.id == account_id)
        .cloned()
        .ok_or_else(|| ApiError::internal("approved account is missing"))?;
    let control_key = format!("spk_ck_{}", random_hex(32));
    let runtime_key = format!("spk_rk_{}", random_hex(32));
    let record = KeyRecord {
        id: format!("ck_{}", random_hex(8)),
        account_id: account.id.clone(),
        control_hash: sha256_hex(&control_key),
        runtime_hash: sha256_hex(&runtime_key),
        created_at_ms: now,
        revoked: false,
    };
    data.stored.keys.push(record.clone());
    let snapshot = data.stored.clone();
    drop(data);
    cloud.save(&snapshot)?;
    Ok(Json(json!({
        "status": "approved",
        "controlKey": control_key,
        "controlKeyId": record.id,
        "runtimeKey": runtime_key,
        "apiUrl": cloud.public_url,
        "linkUrl": format!("{}/link", cloud.public_url),
        "user": user_json(&account),
    }))
    .into_response())
}

#[derive(Deserialize)]
struct CodeQuery {
    #[serde(default)]
    code: Option<String>,
}

async fn activate_page(Query(q): Query<CodeQuery>) -> Html<String> {
    let code = q
        .code
        .as_deref()
        .and_then(cloud::normalize_user_code)
        .unwrap_or_default();
    Html(page::activate(&code, "", "", None))
}

#[derive(Deserialize)]
struct ActivateForm {
    code: String,
    #[serde(default)]
    email: String,
    #[serde(default)]
    password: String,
    #[serde(default)]
    name: String,
    /// `signin`, `signup` or `deny`.
    intent: String,
}

async fn activate_submit(State(cloud): State<Arc<Cloud>>, Form(f): Form<ActivateForm>) -> Response {
    match activate(&cloud, &f) {
        Ok(page) => Html(page).into_response(),
        Err((status, message)) => (
            status,
            Html(page::activate(&f.code, &f.email, &f.name, Some(&message))),
        )
            .into_response(),
    }
}

fn activate(cloud: &Cloud, f: &ActivateForm) -> Result<String, (StatusCode, String)> {
    let bad = |m: &str| (StatusCode::BAD_REQUEST, m.to_string());
    let code = cloud::normalize_user_code(&f.code).ok_or_else(|| {
        bad("That code does not look right. It is eight letters, like WDJB-MJHT.")
    })?;
    let now = cloud.now();
    let device_id = {
        let data = cloud.lock();
        data.devices
            .iter()
            .find(|(_, p)| p.auth.user_code == code)
            .map(|(id, _)| id.clone())
            .ok_or_else(|| {
                (
                    StatusCode::NOT_FOUND,
                    "No sign-in is waiting for that code. Start again from the app.".to_string(),
                )
            })?
    };
    if f.intent == "deny" {
        let mut data = cloud.lock();
        if let Some(p) = data.devices.get_mut(&device_id) {
            p.auth
                .deny(now)
                .map_err(|e| (StatusCode::GONE, e.to_string()))?;
        }
        return Ok(page::done(
            "Sign-in refused",
            "Nothing was connected. You can close this tab.",
        ));
    }
    let email = cloud::normalize_email(&f.email).map_err(|e| bad(&e.to_string()))?;
    let account = match f.intent.as_str() {
        "signup" => {
            cloud::check_password(&f.password).map_err(|e: AccountError| bad(&e.to_string()))?;
            let name = cloud::normalize_name(&f.name).map_err(|e| bad(&e.to_string()))?;
            if cloud
                .lock()
                .stored
                .accounts
                .iter()
                .any(|a| a.email == email)
            {
                return Err((
                    StatusCode::CONFLICT,
                    "That email already has an account. Sign in instead.".into(),
                ));
            }
            let password_hash = hash_password(&f.password).map_err(|e| (e.status, e.message))?;
            let account = Account {
                id: format!("acct_{}", random_hex(8)),
                email,
                name,
                password_hash,
                created_at_ms: now,
            };
            let mut data = cloud.lock();
            if data
                .stored
                .accounts
                .iter()
                .any(|a| a.email == account.email)
            {
                return Err((
                    StatusCode::CONFLICT,
                    "That email already has an account. Sign in instead.".into(),
                ));
            }
            data.stored.accounts.push(account.clone());
            let snapshot = data.stored.clone();
            drop(data);
            cloud.save(&snapshot).map_err(|e| (e.status, e.message))?;
            account
        }
        "signin" => {
            let found = cloud
                .lock()
                .stored
                .accounts
                .iter()
                .find(|a| a.email == email)
                .cloned();
            // Verify against a real hash shape even for an unknown email, so both answers take as long.
            let ok = match &found {
                Some(a) => password_matches(&f.password, &a.password_hash),
                None => {
                    let _ = hash_password(&f.password);
                    false
                }
            };
            match (found, ok) {
                (Some(a), true) => a,
                _ => {
                    return Err((
                        StatusCode::UNAUTHORIZED,
                        "The email or the password is wrong.".into(),
                    ));
                }
            }
        }
        _ => return Err(bad("Choose Sign in or Create account.")),
    };
    let mut data = cloud.lock();
    let p = data.devices.get_mut(&device_id).ok_or_else(|| {
        (
            StatusCode::GONE,
            "This code has expired; start the sign-in again from the app.".to_string(),
        )
    })?;
    p.auth
        .approve(&account.id, now)
        .map_err(|e| (StatusCode::GONE, e.to_string()))?;
    Ok(page::done(
        "You are signed in",
        &format!(
            "Signed in as {}. Go back to Spekin; it finishes on its own.",
            account.email
        ),
    ))
}

async fn me(State(cloud): State<Arc<Cloud>>, headers: HeaderMap) -> Result<Json<Value>, ApiError> {
    let (account, _) = cloud.account_for(&headers)?;
    Ok(Json(user_json(&account)))
}

async fn wallet_balance(
    State(cloud): State<Arc<Cloud>>,
    headers: HeaderMap,
) -> Result<Json<Value>, ApiError> {
    let (account, _) = cloud.account_for(&headers)?;
    let w = cloud::wallet_balance(&cloud::starting_ledger(), &account.id);
    Ok(Json(
        json!({ "balanceUsd": w.balance_usd, "updatedAt": iso_utc(cloud.now()) }),
    ))
}

async fn billing_summary(
    State(cloud): State<Arc<Cloud>>,
    headers: HeaderMap,
) -> Result<Json<Value>, ApiError> {
    let (account, _) = cloud.account_for(&headers)?;
    let w = cloud::wallet_balance(&cloud::starting_ledger(), &account.id);
    // `membershipTier` is left out on purpose: OpenDesign reads "no tier" as the free plan.
    Ok(Json(json!({
        "balanceUsd": w.balance_usd,
        "totalAvailableCreditsUsd": w.balance_usd,
        "creditsPerUsd": cloud::CREDITS_PER_USD,
        "balances": { "totalAvailableCredits": w.credits, "subscriptionCredits": 0, "rechargeCredits": w.credits },
        "subscriptionStatus": "none",
        "availableActions": [],
    })))
}

async fn models(
    State(cloud): State<Arc<Cloud>>,
    headers: HeaderMap,
) -> Result<Json<Value>, ApiError> {
    cloud.account_for(&headers)?;
    Ok(Json(json!({ "source": "remote", "data": [] })))
}

/// The workspace directory OpenDesign's rail and Settings read. Phase 1: one personal workspace
/// per account, owned by it. Teams and invites are later OD-C8 work.
async fn workspaces(
    State(cloud): State<Arc<Cloud>>,
    headers: HeaderMap,
) -> Result<Json<Value>, ApiError> {
    let (account, _) = cloud.account_for(&headers)?;
    let suffix = account.id.trim_start_matches("acct_");
    Ok(Json(json!({ "items": [{
        "workspaceId": format!("ws_{suffix}"),
        "workspaceName": account.name.clone().unwrap_or_else(|| "Personal".into()),
        "workspaceType": "personal",
        "workspaceMemberId": format!("wm_{suffix}"),
        "role": "owner",
        "memberStatus": "active",
        "lifecycleState": "active",
        "memberCount": 1,
        "isDefault": true,
    }] })))
}

/// OpenDesign's message centre (public and signed-in). Spekin sends no in-app messages.
async fn messages() -> Json<Value> {
    Json(json!({ "messages": [], "nextCursor": null, "unreadCount": 0 }))
}

async fn read_all() -> Json<Value> {
    Json(json!({ "ok": true }))
}

/// OpenDesign's referral card. Spekin runs no referral campaign, so it says so in the shape
/// @open-design/contracts parseReferralSummary accepts.
async fn referrals(
    State(cloud): State<Arc<Cloud>>,
    headers: HeaderMap,
) -> Result<Json<Value>, ApiError> {
    cloud.account_for(&headers)?;
    Ok(Json(json!({
        "serverTime": iso_utc(cloud.now()),
        "campaignStatus": "ended",
        "canShare": false,
        "shareBlockReason": "ended",
        "inviterIssuedCount": 0,
        "inviterRewardLimit": 0,
        "inviteeIssuedCount": 0,
        "availableCardCount": 0,
        "inviteUrl": null,
        "invitee": null,
    })))
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct LogoutBody {
    #[serde(default)]
    control_key_id: Option<String>,
}

async fn logout(
    State(cloud): State<Arc<Cloud>>,
    headers: HeaderMap,
    body: Option<Json<LogoutBody>>,
) -> Result<Json<Value>, ApiError> {
    let (_, record) = cloud.account_for(&headers)?;
    if let Some(id) = body.and_then(|b| b.0.control_key_id)
        && !id.is_empty()
        && id != record.id
    {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "control_key_mismatch",
            "that key belongs to another sign-in",
        ));
    }
    let mut data = cloud.lock();
    for k in data.stored.keys.iter_mut().filter(|k| k.id == record.id) {
        k.revoked = true;
    }
    let snapshot = data.stored.clone();
    drop(data);
    cloud.save(&snapshot)?;
    Ok(Json(json!({ "ok": true, "controlKeyId": record.id })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn iso_dates() {
        assert_eq!(iso_utc(0), "1970-01-01T00:00:00Z");
        assert_eq!(iso_utc(1_795_910_400_000), "2026-11-29T00:00:00Z");
        assert_eq!(iso_utc(951_782_400_000 + 3_661_000), "2000-02-29T01:01:01Z");
    }

    #[test]
    fn passwords_round_trip_and_hashes_differ() {
        let a = hash_password("correct horse").unwrap_or_else(|_| panic!("hash"));
        let b = hash_password("correct horse").unwrap_or_else(|_| panic!("hash"));
        assert_ne!(a, b, "salted");
        assert!(a.starts_with("$argon2id$"));
        assert!(password_matches("correct horse", &a));
        assert!(!password_matches("wrong horse!", &a));
        assert!(!password_matches("x", "not a hash"));
    }
}
