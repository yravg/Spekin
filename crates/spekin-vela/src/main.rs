//! `spekin-vela`: the IO side of the shim (see lib.rs for the protocol it follows).

use std::io::{BufRead, Write};
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::time::{Duration, Instant};

use serde_json::{Value, json};
use spekin_vela::{
    COMPLETION_PREFIX, Command, Env, VERSION, api_url, config_path, parse_args, profile,
    profile_name, signed_in, with_login, with_pending_revocation, without_login,
};

fn env_var(key: &str) -> Option<String> {
    std::env::var(key).ok()
}

fn fail(message: &str) -> ExitCode {
    eprintln!("spekin-vela: {message}");
    ExitCode::from(1)
}

struct Ctx {
    profile: String,
    path: PathBuf,
    config: Value,
}

impl Ctx {
    fn load() -> Result<Self, String> {
        let env = env_var;
        let path = config_path(&env).ok_or("HOME is not set and AMR_HOME is not set")?;
        let config = match std::fs::read_to_string(&path) {
            Ok(text) => serde_json::from_str(&text)
                .map_err(|_| format!("{} is not valid JSON", path.display()))?,
            Err(_) => json!({}),
        };
        Ok(Self {
            profile: profile_name(&env),
            path,
            config,
        })
    }

    fn profile(&self) -> Option<&Value> {
        profile(&self.config, &self.profile)
    }

    fn key(&self, field: &str) -> Option<String> {
        self.profile()?
            .get(field)?
            .as_str()
            .map(str::to_string)
            .filter(|k| !k.is_empty())
    }

    fn api(&self) -> Result<String, String> {
        api_url(&env_var, self.profile()).ok_or_else(|| {
            "no Spekin cloud is set: set VELA_API_URL (npm run app does)".to_string()
        })
    }

    fn save(&self, config: &Value) -> Result<(), String> {
        write_private(
            &self.path,
            &serde_json::to_vec_pretty(config).map_err(|e| e.to_string())?,
        )
        .map_err(|e| format!("cannot write {}: {e}", self.path.display()))
    }
}

/// Write the credentials file readable by its owner only.
fn write_private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, bytes)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600))?;
    }
    std::fs::rename(&tmp, path)
}

fn client() -> reqwest::Client {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .user_agent(VERSION)
        .build()
        .expect("http client")
}

async fn get_json(url: &str, key: &str) -> Result<Value, String> {
    let res = client()
        .get(url)
        .bearer_auth(key)
        .send()
        .await
        .map_err(|e| format!("cannot reach the Spekin cloud: {e}"))?;
    let status = res.status();
    let body: Value = res.json().await.unwrap_or(Value::Null);
    if status.is_success() {
        Ok(body)
    } else {
        Err(format!(
            "the Spekin cloud answered {status}: {}",
            body["message"].as_str().unwrap_or("")
        ))
    }
}

fn print_json(v: &Value) {
    println!("{v}");
}

fn open_browser(url: &str) -> Result<(), String> {
    if env_var.get("SPEKIN_VELA_OPEN_BROWSER").as_deref() == Some("0") {
        return Err("SPEKIN_VELA_OPEN_BROWSER=0".into());
    }
    let mut cmd = if cfg!(target_os = "macos") {
        std::process::Command::new("open")
    } else if cfg!(windows) {
        let mut c = std::process::Command::new("cmd");
        c.args(["/c", "start", ""]);
        c
    } else {
        std::process::Command::new("xdg-open")
    };
    let status = cmd
        .arg(url)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map_err(|e| e.to_string())?;
    if status.success() {
        Ok(())
    } else {
        Err(format!("opener exited with {status}"))
    }
}

async fn login(receipt: bool) -> ExitCode {
    let ctx = match Ctx::load() {
        Ok(c) => c,
        Err(e) => return fail(&e),
    };
    let api = match ctx.api() {
        Ok(a) => a,
        Err(e) => return fail(&e),
    };
    // The daemon sets this env as well as the flag; either opts in.
    let receipt =
        receipt || env_var.get("OPEN_DESIGN_AMR_AUTH_COMPLETION").as_deref() == Some("stdin-v1");
    if receipt {
        println!("{COMPLETION_PREFIX}stdin-v1");
    }
    let start = match client()
        .post(format!("{api}/api/v1/cli/device-authorizations"))
        .json(&json!({ "clientName": "spekin-vela" }))
        .send()
        .await
    {
        Ok(r) if r.status().is_success() => r.json::<Value>().await.unwrap_or(Value::Null),
        Ok(r) => {
            return fail(&format!(
                "the Spekin cloud refused to start a sign-in ({})",
                r.status()
            ));
        }
        Err(e) => return fail(&format!("cannot reach the Spekin cloud at {api}: {e}")),
    };
    let (Some(id), Some(device_code), Some(user_code), Some(url)) = (
        start["deviceAuthorizationId"].as_str(),
        start["deviceCode"].as_str(),
        start["userCode"].as_str(),
        start["verificationUriComplete"]
            .as_str()
            .or(start["verificationUri"].as_str()),
    ) else {
        return fail("the Spekin cloud sent an incomplete device authorization");
    };
    println!("Open this URL to continue:\n{url}\n\nCode: {user_code}");
    if let Err(why) = open_browser(url) {
        eprintln!("could not open browser automatically: {why}");
    }
    let interval = Duration::from_secs(start["interval"].as_u64().unwrap_or(2).clamp(1, 30));
    let deadline = Instant::now() + Duration::from_secs(start["expiresIn"].as_u64().unwrap_or(900));
    let approved = loop {
        tokio::time::sleep(interval).await;
        if Instant::now() > deadline {
            return fail("the code expired; start the sign-in again");
        }
        let res = client()
            .post(format!(
                "{api}/api/v1/cli/device-authorizations/{id}/outcome"
            ))
            .json(&json!({ "deviceCode": device_code }))
            .send()
            .await;
        let Ok(res) = res else { continue }; // a blip; keep polling until the deadline
        let status = res.status();
        let body: Value = res.json().await.unwrap_or(Value::Null);
        match body["status"].as_str() {
            Some("pending") => continue,
            Some("approved") => break body,
            Some("denied") => {
                if receipt {
                    println!("{COMPLETION_PREFIX}cancelled");
                }
                return fail("the sign-in was refused on the activation page");
            }
            Some("expired") => return fail("the code expired; start the sign-in again"),
            _ => return fail(&format!("the Spekin cloud answered {status}")),
        }
    };
    let previous = std::fs::read(&ctx.path).ok();
    let next = with_login(ctx.config.clone(), &ctx.profile, &approved);
    if let Err(e) = ctx.save(&next) {
        return fail(&e);
    }
    let email = approved["user"]["email"].as_str().unwrap_or("").to_string();
    if receipt {
        println!("{COMPLETION_PREFIX}credentials_persisted");
        let mut line = String::new();
        let _ = std::io::stdin().lock().read_line(&mut line);
        if line.trim() != "credentials_accepted" {
            // The app did not take the credentials: put the file back as it was.
            let _ = match previous {
                Some(bytes) => write_private(&ctx.path, &bytes),
                None => std::fs::remove_file(&ctx.path),
            };
            return fail("the app did not accept the new sign-in");
        }
    }
    println!("Signed in to Spekin cloud as {email}");
    let _ = std::io::stdout().flush();
    ExitCode::SUCCESS
}

async fn revoke(api: &str, key: &str, key_id: &str) -> Result<(), ()> {
    let res = client()
        .post(format!("{api}/api/v1/cli/logout"))
        .bearer_auth(key)
        .json(&json!({ "controlKeyId": key_id }))
        .send()
        .await
        .map_err(|_| ())?;
    // 401: the cloud no longer knows the key, which is what a logout wants.
    if res.status().is_success() || res.status() == reqwest::StatusCode::UNAUTHORIZED {
        Ok(())
    } else {
        Err(())
    }
}

async fn logout(
    json_out: bool,
    expected_user: Option<String>,
    control_key_id: Option<String>,
    retry_pending: bool,
) -> ExitCode {
    let ctx = match Ctx::load() {
        Ok(c) => c,
        Err(e) => return fail(&e),
    };
    if retry_pending {
        let pending = ctx.config["pendingRevocations"]
            .as_array()
            .cloned()
            .unwrap_or_default();
        let mut left = Vec::new();
        for p in pending {
            let (api, key, id) = (
                p["apiUrl"].as_str().unwrap_or(""),
                p["controlKey"].as_str().unwrap_or(""),
                p["controlKeyId"].as_str().unwrap_or(""),
            );
            if revoke(api, key, id).await.is_err() {
                left.push(p);
            }
        }
        let mut next = ctx.config.clone();
        next["pendingRevocations"] = json!(left);
        if let Err(e) = ctx.save(&next) {
            return fail(&e);
        }
        print_json(&json!({ "ok": true, "revocationPending": !left.is_empty() }));
        return ExitCode::SUCCESS;
    }
    let user_id = ctx
        .profile()
        .and_then(|p| p["user"]["id"].as_str())
        .unwrap_or("")
        .to_string();
    let key_id = ctx.key("controlKeyId").unwrap_or_default();
    if expected_user.as_ref().is_some_and(|u| *u != user_id)
        || control_key_id.as_ref().is_some_and(|k| *k != key_id)
    {
        if json_out {
            print_json(&json!({ "ok": false, "error": "logout_target_changed" }));
        }
        return fail("the saved sign-in is not the one asked to sign out");
    }
    let mut next = ctx.config.clone();
    let mut pending = false;
    if let (Some(key), Ok(api)) = (ctx.key("controlKey"), ctx.api())
        && revoke(&api, &key, &key_id).await.is_err()
    {
        pending = true;
        next = with_pending_revocation(next, &api, &key, &key_id);
    }
    next = without_login(next, &ctx.profile);
    if let Err(e) = ctx.save(&next) {
        return fail(&e);
    }
    if json_out {
        print_json(&json!({ "ok": true, "revocationPending": pending }));
    } else {
        println!("Signed out of Spekin cloud");
    }
    ExitCode::SUCCESS
}

async fn with_key(path: &str) -> Result<Value, String> {
    let ctx = Ctx::load()?;
    let key = ctx
        .key("controlKey")
        .ok_or("not signed in; run spekin-vela login")?;
    get_json(&format!("{}{path}", ctx.api()?), &key).await
}

async fn run(cmd: Command) -> ExitCode {
    match cmd {
        Command::Version => {
            println!("{VERSION}");
            ExitCode::SUCCESS
        }
        Command::Help => {
            println!(
                "{VERSION}\nCommands: login, logout, whoami, status, billing summary, model preset, model list, --version"
            );
            ExitCode::SUCCESS
        }
        Command::Login { receipt } => login(receipt).await,
        Command::Logout {
            json,
            expected_user,
            control_key_id,
            retry_pending,
        } => logout(json, expected_user, control_key_id, retry_pending).await,
        Command::BillingSummary => match with_key("/api/v1/billing/summary").await {
            Ok(v) => {
                print_json(&v);
                ExitCode::SUCCESS
            }
            Err(e) => fail(&e),
        },
        Command::ModelPreset => {
            print_json(&json!({ "source": "preset", "data": [] }));
            ExitCode::SUCCESS
        }
        Command::ModelList => {
            let signed = Ctx::load().ok().is_some_and(|c| signed_in(c.profile()));
            if !signed {
                print_json(&json!({ "source": "remote", "data": [] }));
                return ExitCode::SUCCESS;
            }
            match with_key("/api/v1/models").await {
                Ok(v) => {
                    print_json(&v);
                    ExitCode::SUCCESS
                }
                Err(e) => fail(&e),
            }
        }
        Command::Whoami { json } => match with_key("/api/v1/me").await {
            Ok(v) if json => {
                print_json(&v);
                ExitCode::SUCCESS
            }
            Ok(v) => {
                println!("{}", v["email"].as_str().unwrap_or(""));
                ExitCode::SUCCESS
            }
            Err(e) => fail(&e),
        },
        Command::Status { json } => {
            let ctx = match Ctx::load() {
                Ok(c) => c,
                Err(e) => return fail(&e),
            };
            let p = ctx.profile();
            let v = json!({
                "loggedIn": signed_in(p),
                "profile": ctx.profile,
                "user": p.and_then(|p| p.get("user")).cloned().unwrap_or(Value::Null),
                "apiUrl": ctx.api().ok(),
                "configPath": ctx.path.display().to_string(),
            });
            if json {
                print_json(&v);
            } else {
                println!(
                    "{}",
                    if signed_in(p) {
                        "Signed in"
                    } else {
                        "Not signed in"
                    }
                );
            }
            ExitCode::SUCCESS
        }
        Command::Unsupported(what) => {
            eprintln!("spekin-vela: \"{what}\" is not part of Spekin cloud phase 1 (card OD-C8)");
            ExitCode::from(2)
        }
    }
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    run(parse_args(&args)).await
}
