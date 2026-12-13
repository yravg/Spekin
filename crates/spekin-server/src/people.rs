//! People and access (S62): the owner's list of who may sign in from another device, and the
//! sign-in itself. The rules are `spekin_core::people`; this keeps the file
//! (`SPEKIN_PEOPLE_FILE`, else `$SPEKIN_DATA/people.json`, mode 0600) and answers the web gate.
//!
//! Every route here is for this computer only. The web gate (apps/web/gateway/tailnet-gate.ts)
//! refuses `/api/people` from any other device, even a signed-in one, and calls the sign-in and
//! session routes itself.

use std::path::{Path as FsPath, PathBuf};
use std::sync::Arc;

use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use base64::Engine as _;
use serde::Deserialize;
use serde_json::json;
use spekin_core::people::{
    PeopleError, PeopleFile, Scope, SetupRefused, SignInRefused, new_code, password_error,
    password_hash,
};

use crate::AppState;

pub struct People {
    path: PathBuf,
    lock: tokio::sync::Mutex<()>,
}

fn random<const N: usize>() -> [u8; N] {
    let mut b = [0u8; N];
    getrandom::fill(&mut b).expect("the system gives random bytes");
    b
}

impl People {
    pub fn at(path: PathBuf) -> Arc<Self> {
        Arc::new(Self {
            path,
            lock: tokio::sync::Mutex::new(()),
        })
    }

    fn load(&self) -> std::io::Result<PeopleFile> {
        match std::fs::read_to_string(&self.path) {
            Ok(text) => serde_json::from_str(&text).map_err(std::io::Error::other),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(PeopleFile::new(
                base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(random::<32>()),
            )),
            Err(e) => Err(e),
        }
    }

    fn save(&self, data: &PeopleFile) -> std::io::Result<()> {
        save_private(
            &self.path,
            &(serde_json::to_string_pretty(data).map_err(std::io::Error::other)? + "\n"),
        )
    }
}

/// Written next to the file and renamed over it, readable by this user only.
fn save_private(path: &FsPath, text: &str) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension(format!("tmp-{}", std::process::id()));
    std::fs::write(&tmp, text)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600))?;
    }
    std::fs::rename(&tmp, path)
}

pub(crate) fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/people", get(list).post(add))
        .route("/api/people/code", post(renew))
        .route("/api/people/pause", post(pause))
        .route("/api/people/remove", post(remove))
        .route("/api/people/sign-in", post(sign_in))
        .route("/api/people/session", post(session))
        .route("/api/people/sign-out", post(sign_out))
        .route("/api/people/setup", post(setup))
        .route("/api/people/setup/redeem", post(redeem))
        .route("/api/people/password/clear", post(clear_password))
}

fn answer(status: StatusCode, body: serde_json::Value) -> Response {
    (status, Json(body)).into_response()
}

fn off() -> Response {
    answer(
        StatusCode::SERVICE_UNAVAILABLE,
        json!({ "error": "people_off", "message": "People and access needs SPEKIN_DATA (npm run app)." }),
    )
}

fn broken(e: &std::io::Error) -> Response {
    answer(
        StatusCode::INTERNAL_SERVER_ERROR,
        json!({ "error": "people_file", "message": format!("The people file could not be read or written: {e}") }),
    )
}

fn refused(e: &PeopleError) -> Response {
    let status = match e {
        PeopleError::BadEmail | PeopleError::BadScope(_) | PeopleError::NotSamples(_) => {
            StatusCode::UNPROCESSABLE_ENTITY
        }
        PeopleError::Exists(_) => StatusCode::CONFLICT,
        PeopleError::Missing(_) => StatusCode::NOT_FOUND,
    };
    answer(
        status,
        json!({ "error": e.code(), "message": e.to_string() }),
    )
}

/// Why a change was not made; turned into the answer at the edge (kept small, unlike a Response).
enum Fail {
    Off,
    File(std::io::Error),
    Refused(PeopleError),
}

impl Fail {
    fn answer(self) -> Response {
        match self {
            Fail::Off => off(),
            Fail::File(e) => broken(&e),
            Fail::Refused(e) => refused(&e),
        }
    }
}

/// Run one change on the file under the lock, then save it.
async fn change<T>(
    s: &AppState,
    f: impl FnOnce(&mut PeopleFile, i64) -> Result<T, PeopleError>,
) -> Result<T, Fail> {
    let Some(people) = s.people.clone() else {
        return Err(Fail::Off);
    };
    let _held = people.lock.lock().await;
    let mut data = people.load().map_err(Fail::File)?;
    let out = f(&mut data, s.live_now()).map_err(Fail::Refused)?;
    people.save(&data).map_err(Fail::File)?;
    Ok(out)
}

async fn list(State(s): State<AppState>) -> Response {
    let Some(people) = s.people.clone() else {
        return off();
    };
    match people.load() {
        Ok(data) => answer(StatusCode::OK, json!({ "people": data.view(s.live_now()) })),
        Err(e) => broken(&e),
    }
}

#[derive(Deserialize)]
struct Email {
    email: String,
}

#[derive(Deserialize)]
struct Add {
    email: String,
    /// `samples` for read-only sample projects; absent or `full` for everything (item 92).
    #[serde(default)]
    scope: Option<String>,
}

async fn add(State(s): State<AppState>, Json(b): Json<Add>) -> Response {
    let scope = match Scope::parse(b.scope.as_deref()) {
        Ok(scope) => scope,
        Err(e) => return refused(&e),
    };
    let code = new_code(&random::<20>());
    let id = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(random::<6>());
    let shown = code.clone();
    match change(&s, |d, now| d.add(&b.email, &code, id, scope, now)).await {
        Ok(()) => answer(
            StatusCode::OK,
            json!({ "email": b.email.trim().to_lowercase(), "code": shown, "scope": scope }),
        ),
        Err(f) => f.answer(),
    }
}

async fn renew(State(s): State<AppState>, Json(b): Json<Email>) -> Response {
    let code = new_code(&random::<20>());
    let shown = code.clone();
    match change(&s, |d, now| d.renew(&b.email, &code, now)).await {
        Ok(()) => answer(
            StatusCode::OK,
            json!({ "email": b.email.trim().to_lowercase(), "code": shown }),
        ),
        Err(f) => f.answer(),
    }
}

#[derive(Deserialize)]
struct Pause {
    email: String,
    paused: bool,
}

async fn pause(State(s): State<AppState>, Json(b): Json<Pause>) -> Response {
    match change(&s, |d, now| d.pause(&b.email, b.paused, now)).await {
        Ok(()) => answer(StatusCode::OK, json!({ "ok": true })),
        Err(f) => f.answer(),
    }
}

async fn remove(State(s): State<AppState>, Json(b): Json<Email>) -> Response {
    match change(&s, |d, now| d.remove(&b.email, now)).await {
        Ok(()) => answer(StatusCode::OK, json!({ "ok": true })),
        Err(f) => f.answer(),
    }
}

#[derive(Deserialize)]
struct SignIn {
    email: String,
    code: String,
    #[serde(default)]
    device: String,
    #[serde(default)]
    stay: bool,
}

async fn sign_in(State(s): State<AppState>, Json(b): Json<SignIn>) -> Response {
    let token = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(random::<32>());
    let given = token.clone();
    let out = change(&s, |d, now| {
        Ok(d.sign_in(&b.email, &b.code, &token, &b.device, b.stay, now))
    })
    .await;
    match out {
        Err(f) => f.answer(),
        Ok(Ok(expires)) => answer(
            StatusCode::OK,
            json!({ "token": given, "expires": expires }),
        ),
        Ok(Err(SignInRefused::Mismatch { tries_left })) => answer(
            StatusCode::UNAUTHORIZED,
            json!({ "error": "mismatch", "tries_left": tries_left,
                "message": format!("That e-mail and code do not match. {tries_left} {} left, then wait 15 minutes.", if tries_left == 1 { "try" } else { "tries" }) }),
        ),
        Ok(Err(SignInRefused::Locked { until })) => answer(
            StatusCode::TOO_MANY_REQUESTS,
            json!({ "error": "locked", "until": until,
                "message": "Too many wrong tries for this e-mail. Wait 15 minutes, or ask the owner for a new code." }),
        ),
    }
}

#[derive(Deserialize)]
struct Token {
    token: String,
}

async fn session(State(s): State<AppState>, Json(b): Json<Token>) -> Response {
    let Some(people) = s.people.clone() else {
        return off();
    };
    let data = match people.load() {
        Ok(d) => d,
        Err(e) => return broken(&e),
    };
    match data.session(&b.token, s.live_now()) {
        Ok(who) => answer(
            StatusCode::OK,
            json!({ "email": who.email, "scope": who.scope }),
        ),
        Err(reason) => answer(
            StatusCode::UNAUTHORIZED,
            json!({ "error": "signed_out", "reason": reason }),
        ),
    }
}

async fn sign_out(State(s): State<AppState>, Json(b): Json<Token>) -> Response {
    match change(&s, |d, now| {
        d.sign_out(&b.token, now);
        Ok(())
    })
    .await
    {
        Ok(()) => answer(StatusCode::OK, json!({ "ok": true })),
        Err(f) => f.answer(),
    }
}

/// The owner makes a one-time set-password link for a samples person (item 92 follow-up). The
/// token is in the link's fragment, so no server ever logs it; only its hash is kept.
async fn setup(State(s): State<AppState>, Json(b): Json<Email>) -> Response {
    let token = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(random::<32>());
    let path = format!("/set-password#t={token}");
    match change(&s, |d, now| d.start_setup(&b.email, &token, now)).await {
        Ok(expires) => {
            let base = std::env::var("SPEKIN_PUBLIC_URL")
                .ok()
                .map(|u| u.trim().trim_end_matches('/').to_owned())
                .filter(|u| u.starts_with("https://") || u.starts_with("http://"));
            answer(
                StatusCode::OK,
                json!({ "email": b.email.trim().to_lowercase(), "path": path,
                    "url": base.map(|b| b + &path), "expires": expires }),
            )
        }
        Err(f) => f.answer(),
    }
}

#[derive(Deserialize)]
struct Redeem {
    token: String,
    password: String,
}

/// The link's holder sets the password. 404: no such link; 410: used or expired; 422: too weak.
/// Called by the web gate only (`/__spekin/set-password`); /api/people is never reached from outside.
async fn redeem(State(s): State<AppState>, Json(b): Json<Redeem>) -> Response {
    let Some(people) = s.people.clone() else {
        return off();
    };
    let refused_link = |r: SetupRefused| match r {
        SetupRefused::Unknown => answer(
            StatusCode::NOT_FOUND,
            json!({ "error": "link_unknown", "message": "This link is not valid. Ask the owner for a new one." }),
        ),
        SetupRefused::Gone => answer(
            StatusCode::GONE,
            json!({ "error": "link_gone", "message": "This link was used already or has expired. Ask the owner for a new one." }),
        ),
    };
    // Check the link before the slow hash, so a wrong link costs nothing.
    match people.load() {
        Ok(d) => {
            if let Err(r) = d.setup_for(&b.token, s.live_now()) {
                return refused_link(r);
            }
        }
        Err(e) => return broken(&e),
    }
    if let Some(why) = password_error(&b.password) {
        return answer(
            StatusCode::UNPROCESSABLE_ENTITY,
            json!({ "error": "weak_password", "message": why }),
        );
    }
    let hash = password_hash(&b.password, &random::<16>());
    match change(&s, |d, now| Ok(d.finish_setup(&b.token, hash, now))).await {
        Ok(Ok(email)) => answer(StatusCode::OK, json!({ "email": email })),
        Ok(Err(r)) => refused_link(r),
        Err(f) => f.answer(),
    }
}

async fn clear_password(State(s): State<AppState>, Json(b): Json<Email>) -> Response {
    match change(&s, |d, now| d.clear_password(&b.email, now)).await {
        Ok(()) => answer(StatusCode::OK, json!({ "ok": true })),
        Err(f) => f.answer(),
    }
}
