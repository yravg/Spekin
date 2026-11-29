//! What a probe's answer means. Pure: text in, a verdict out.

use std::sync::LazyLock;

use regex::Regex;
use serde_json::Value;

use super::defs::table;
use super::probe::{ProbeResult, SpawnFailure};

fn re(pattern: &str) -> Regex {
    Regex::new(pattern).expect("a fixed pattern")
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum NotInvocable {
    NotExecutable,
    MissingTarget,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum VersionOutcome {
    NotInvocable(NotInvocable),
    /// It ran. `None` when it gave no version.
    Spawned(Option<String>),
}

/// A wrapper that started but never reached its program says so on stderr.
static TARGET_MISSING: LazyLock<Regex> = LazyLock::new(|| {
    re(concat!(
        r"(?-u:\b)MODULE_NOT_FOUND(?-u:\b)",
        r"|(?i:(?-u:\b)Cannot find module(?-u:\b))",
        r"|(?i:is not recognized as (?:an internal or external command|the name of a cmdlet))",
        r"|(?-u:\b)CommandNotFoundException(?-u:\b)",
        r"|(?i:The system cannot find the (?:path|file) specified)",
    ))
});

pub(crate) fn version_outcome(result: &ProbeResult) -> VersionOutcome {
    use VersionOutcome::{NotInvocable as Broken, Spawned};
    match result {
        ProbeResult::Exited {
            code: 0, stdout, ..
        } => {
            let first = stdout.trim().split('\n').next().map(str::trim);
            Spawned(first.filter(|line| !line.is_empty()).map(str::to_owned))
        }
        ProbeResult::Exited { code: 126, .. } => Broken(NotInvocable::NotExecutable),
        ProbeResult::Exited {
            code: 127 | 9009, ..
        } => Broken(NotInvocable::MissingTarget),
        ProbeResult::Exited { stderr, .. } if TARGET_MISSING.is_match(stderr) => {
            Broken(NotInvocable::MissingTarget)
        }
        ProbeResult::Failed(SpawnFailure::NotExecutable) => Broken(NotInvocable::NotExecutable),
        ProbeResult::Failed(SpawnFailure::NotFound) => Broken(NotInvocable::MissingTarget),
        _ => Spawned(None),
    }
}

/// DeepSeek Harness prints a bare semantic version, with or without `v`.
pub(crate) fn harness_version(raw: &str) -> Option<String> {
    static VERSION: LazyLock<Regex> = LazyLock::new(|| {
        re(r"^v?([0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)$")
    });
    Some(VERSION.captures(raw.trim())?[1].to_owned())
}

/// The profile's answer to `--probe`: one JSON frame naming itself and what it can do.
pub(crate) fn is_harness_probe_frame(stdout: &str) -> bool {
    let mut lines = stdout.lines().filter(|line| !line.trim().is_empty());
    let (Some(line), None) = (lines.next(), lines.next()) else {
        return false;
    };
    let Ok(frame) = serde_json::from_str::<Value>(line) else {
        return false;
    };
    let one = |key: &str| frame[key].as_f64() == Some(1.0);
    one("v")
        && one("protocol_version")
        && frame["type"] == "probe"
        && frame["runtime"] == "open-design"
        && frame["plugin_version"]
            .as_str()
            .is_some_and(|v| !v.is_empty())
        && ["session_resume", "session_cancel", "structured_events"]
            .iter()
            .all(|c| frame["capabilities"][c] == Value::Bool(true))
}

// ---- Sign-in ----

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum AuthStatus {
    Ok,
    Missing,
    Unknown,
}

#[derive(Debug)]
pub(crate) struct Auth {
    pub status: AuthStatus,
    pub message: Option<String>,
    /// The end of what the probe wrote to stderr.
    pub detail: Option<String>,
}

impl Auth {
    pub(crate) fn ok() -> Self {
        Self {
            status: AuthStatus::Ok,
            message: None,
            detail: None,
        }
    }
}

static AUTH_FAILURE: LazyLock<Regex> = LazyLock::new(|| {
    // An HTTP status number counts only beside words that say it is one.
    let status = concat!(
        r"(?:(?-u:\b)http(?:[ /]?[0-9](?:\.[0-9])?)?(?-u:\b)",
        r"|(?-u:\b)(?:status|error|response)(?:[ _-]?code)?(?-u:\b)",
        r"|(?-u:\b)code\s*[:=#]",
        r"|(?-u:\b)(?:server|http)[ _-]?error(?-u:\b))[\s:=#-]*",
    );
    let words = concat!(
        r"unauthor(?:ized|ised)|authenticat(?:e|ed|ion)|invalid[ _-]?(?:api[ _-]?)?key",
        r"|incorrect api key|no api key|x-api-key|missing[ _-]?credentials?",
        r"|not (?:authenticated|logged[ _-]?in)|please (?:sign|log)[ _-]?in",
        r"|oauth token (?:has )?expired|session expired",
        r"|credentials? (?:are )?(?:missing|invalid|required)",
    );
    re(&format!(
        r"(?i)((?-u:\b)(?:{words})(?-u:\b)|/login(?-u:\b)|{status}401(?-u:\b))"
    ))
});

/// True when an auth complaint on a line belongs to a tool the agent ran (`gh: not logged in`),
/// not to the agent's own account.
fn tools_complaint(text: &str) -> bool {
    static TOOL: LazyLock<Regex> = LazyLock::new(|| {
        re(concat!(
            r"(?i)(?-u:\b)tool[_ -](?:error|use|call|result)(?-u:\b)",
            r"|(?-u:\b)tool\s+[A-Za-z0-9_./-]+\s+(?:failed|error)(?-u:\b)",
            r"|(?-u:\b)(?:mcp_auth_required|mcp|connector|plugin)(?-u:\b)",
        ))
    });
    // The Unix `program: message` convention, and npm's `npm ERR!`.
    static SPEAKER: LazyLock<Regex> =
        LazyLock::new(|| re(r"^[ \t]*([A-Za-z][A-Za-z0-9_.+-]{0,31})(?::[ \t]|[ \t]ERR!)"));
    // These say how bad a line is, not who wrote it.
    const SEVERITIES: [&str; 15] = [
        "err", "error", "errors", "warn", "warning", "fatal", "panic", "critical", "crit", "note",
        "notice", "info", "debug", "trace", "verbose",
    ];
    text.lines()
        .filter(|line| AUTH_FAILURE.is_match(line))
        .any(|line| {
            if TOOL.is_match(line) {
                return true;
            }
            let Some(found) = SPEAKER.captures(line) else {
                return false;
            };
            let speaker = found[1].to_lowercase();
            !SEVERITIES.contains(&speaker.as_str())
                && !AUTH_FAILURE.is_match(&speaker)
                && !table().own_agent_command_names.contains(&speaker)
                && AUTH_FAILURE.is_match(&line[found[0].len()..])
        })
}

/// For an agent with no rules of its own: does this read like its account is signed out?
fn is_generic_auth_failure(text: &str) -> bool {
    // The gateway's own provider credentials are not the user's sign-in.
    static PLATFORM: LazyLock<Regex> = LazyLock::new(|| {
        re(
            r"(?i)(?:^|[^A-Za-z0-9_.-])upstream_provider_(?:unauthenticated|forbidden)(?:$|[^A-Za-z0-9_.-])",
        )
    });
    !PLATFORM.is_match(text) && !tools_complaint(text) && AUTH_FAILURE.is_match(text)
}

fn is_claude_auth_failure(text: &str) -> bool {
    if let Ok(answer) = serde_json::from_str::<Value>(text) {
        let says = |value: bool| {
            ["authenticated", "loggedIn"]
                .iter()
                .any(|k| answer[k] == Value::Bool(value))
        };
        if says(true) {
            return false;
        }
        if says(false) {
            return true;
        }
    }
    static YES: LazyLock<Regex> =
        LazyLock::new(|| re(r#"(?i)"(?:authenticated|loggedIn)"\s*:\s*true"#));
    static NO: LazyLock<Regex> = LazyLock::new(|| {
        re(
            r#"(?i)"(?:authenticated|loggedIn)"\s*:\s*false|not authenticated|not logged[ _-]?in|authentication required|please (?:sign|log)[ _-]?in"#,
        )
    });
    !YES.is_match(text) && NO.is_match(text)
}

fn is_cursor_auth_failure(text: &str) -> bool {
    static NO: LazyLock<Regex> = LazyLock::new(|| {
        re(
            r"(?i)authentication required|not authenticated|not logged in|unauthenticated|agent login|cursor_api_key",
        )
    });
    NO.is_match(text)
}

/// The sign-in message when this output shows a signed-out account.
fn signed_out(agent_id: &str, agent_name: &str, output: &str) -> Option<String> {
    let guidance = || table().auth_guidance.get(agent_id).cloned();
    match agent_id {
        "claude" => is_claude_auth_failure(output).then(guidance)?,
        "cursor-agent" => is_cursor_auth_failure(output).then(guidance)?,
        _ => is_generic_auth_failure(output).then(|| {
            format!("{agent_name} appears to be installed but is not authenticated. Sign in with the CLI in a terminal, then rescan. If OpenDesign was launched outside an interactive shell, your shell rc files (e.g. ~/.zshrc) may not be loaded into its environment.")
        }),
    }
}

/// The last 400 characters of what a probe wrote.
fn tail(text: &str) -> Option<String> {
    let text = text.trim();
    let skip = text.chars().count().saturating_sub(400);
    (!text.is_empty()).then(|| text.chars().skip(skip).collect())
}

/// The verdict of an agent's sign-in probe (`auth status`, `login status`, `status`).
pub(crate) fn auth_outcome(
    agent_id: &str,
    agent_name: &str,
    program: &str,
    args: &[String],
    result: &ProbeResult,
) -> Auth {
    let (succeeded, stdout, stderr) = match result {
        ProbeResult::Exited {
            code,
            stdout,
            stderr,
        } => (*code == 0, stdout.as_str(), stderr.as_str()),
        ProbeResult::Killed { stdout, stderr } => (false, stdout.as_str(), stderr.as_str()),
        ProbeResult::Failed(_) => (false, "", ""),
    };
    // A failed probe is read with the line naming the command, as the engine's error carries it.
    let output = match result {
        _ if succeeded => format!("{stdout}\n{stderr}"),
        ProbeResult::Failed(failure) => {
            let code = match failure {
                SpawnFailure::NotFound => "ENOENT",
                SpawnFailure::NotExecutable => "EACCES",
                SpawnFailure::Other => "UNKNOWN",
            };
            format!("spawn {program} {code}\n\n")
        }
        _ => format!(
            "Command failed: {program} {}\n{stderr}\n{stdout}\n{stderr}",
            args.join(" ")
        ),
    };
    if let Some(message) = signed_out(agent_id, agent_name, &output) {
        return Auth {
            status: AuthStatus::Missing,
            message: Some(message),
            detail: tail(stderr),
        };
    }
    if succeeded {
        return Auth::ok();
    }
    Auth {
        status: AuthStatus::Unknown,
        message: Some(format!(
            "{agent_name} authentication status could not be verified with `{agent_id} {}`.",
            args.join(" ")
        )),
        detail: tail(stderr),
    }
}

// ---- Codex config.toml ----

/// A line without its comment; a `#` inside quotes stays.
fn without_comment(line: &str) -> &str {
    let (mut single, mut double) = (false, false);
    for (at, c) in line.char_indices() {
        match c {
            '\'' if !double => single = !single,
            '"' if !single => double = !double,
            '#' if !single && !double => return &line[..at],
            _ => {}
        }
    }
    line
}

/// The text between the quotes that open `value`.
fn quoted(value: &str) -> Option<&str> {
    let quote = value.chars().next().filter(|c| matches!(c, '"' | '\''))?;
    value[1..].split_once(quote).map(|(inside, _)| inside)
}

fn setting<'a>(line: &'a str, key: &str) -> Option<&'a str> {
    let value = line.strip_prefix(key)?.trim_start().strip_prefix('=')?;
    Some(quoted(value.trim_start())?.trim()).filter(|v| !v.is_empty())
}

/// The environment variable that holds the key of the provider Codex is set to use. A narrow
/// line reader, as the engine's: it looks for these two settings only.
pub(crate) fn codex_provider_env_key(toml: &str) -> Option<String> {
    let lines = || toml.lines().map(|line| without_comment(line).trim());
    let provider = lines()
        .take_while(|line| !line.starts_with('['))
        .find_map(|line| setting(line, "model_provider"))?;
    let mut inside = false;
    for line in lines() {
        if line.starts_with('[') {
            let name = line
                .strip_prefix('[')
                .and_then(|l| l.strip_suffix(']'))
                .and_then(|l| l.trim().strip_prefix("model_providers."))
                .map(str::trim_start)
                .map(|name| quoted(name).unwrap_or(name));
            inside = name == Some(provider);
        } else if inside && let Some(key) = setting(line, "env_key") {
            return Some(key.to_owned());
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn exited(code: i32, stdout: &str, stderr: &str) -> ProbeResult {
        ProbeResult::Exited {
            code,
            stdout: stdout.into(),
            stderr: stderr.into(),
        }
    }

    fn status(id: &str, result: &ProbeResult) -> AuthStatus {
        auth_outcome(id, "Agent", "/bin/agent", &["status".to_owned()], result).status
    }

    #[test]
    fn a_failed_version_probe_is_broken_only_when_the_program_never_ran() {
        use VersionOutcome::{NotInvocable as Broken, Spawned};
        let of = |result| version_outcome(&result);
        assert_eq!(
            of(exited(0, "\n  1.2 \r\nmore", "")),
            Spawned(Some("1.2".into()))
        );
        assert_eq!(of(exited(0, " \n", "1.2")), Spawned(None));
        assert_eq!(of(exited(1, "1.2", "unknown option")), Spawned(None));
        assert_eq!(of(exited(126, "", "")), Broken(NotInvocable::NotExecutable));
        assert_eq!(
            of(exited(9009, "", "")),
            Broken(NotInvocable::MissingTarget)
        );
        assert_eq!(
            of(exited(1, "", "code: 'MODULE_NOT_FOUND'")),
            Broken(NotInvocable::MissingTarget)
        );
        assert_eq!(of(ProbeResult::Failed(SpawnFailure::Other)), Spawned(None));
    }

    #[test]
    fn claude_is_believed_when_it_says_it_is_signed_in() {
        let ok = exited(
            0,
            r#"{"loggedIn": true, "note": "not logged in elsewhere"}"#,
            "",
        );
        assert_eq!(status("claude", &ok), AuthStatus::Ok);
        assert_eq!(
            status("claude", &exited(1, r#"{"loggedIn": false}"#, "")),
            AuthStatus::Missing
        );
        assert_eq!(
            status("claude", &exited(0, "Please log in", "")),
            AuthStatus::Missing
        );
        assert_eq!(
            status("claude", &exited(1, "boom", "")),
            AuthStatus::Unknown
        );
    }

    #[test]
    fn a_tools_sign_in_error_is_not_the_agents() {
        for text in [
            "gh: not logged in",
            "npm ERR! 401 Unauthorized: authentication",
            "tool bash failed: unauthorized",
            "upstream_provider_unauthenticated: credentials are missing",
            "exit code 401",
            "line 401",
            "logged in using ChatGPT",
        ] {
            assert_eq!(
                status("codex", &exited(1, "", text)),
                AuthStatus::Unknown,
                "{text}"
            );
        }
        for text in [
            "Not logged in",
            "Error: status 401",
            "codex: not authenticated",
            "code: 401",
            "see /login",
        ] {
            assert_eq!(
                status("codex", &exited(1, "", text)),
                AuthStatus::Missing,
                "{text}"
            );
        }
        let ok = exited(0, "Logged in using ChatGPT", "");
        assert_eq!(status("codex", &ok), AuthStatus::Ok);
    }

    #[test]
    fn only_the_last_400_characters_are_kept() {
        let long = "x".repeat(500) + " not authenticated";
        let auth = auth_outcome(
            "cursor-agent",
            "Cursor Agent",
            "c",
            &[],
            &exited(1, "", &long),
        );
        assert_eq!(auth.detail.unwrap().chars().count(), 400);
    }

    #[test]
    fn the_codex_provider_key_is_read_from_its_table_only() {
        let toml = "model_provider = 'a b'\n[model_providers.other]\nenv_key = \"NO\"\n[model_providers.\"a b\"]\nname = \"x\"\nenv_key = 'A#B' # note\n";
        assert_eq!(codex_provider_env_key(toml).as_deref(), Some("A#B"));
        assert_eq!(codex_provider_env_key("[x]\nmodel_provider = \"a\""), None);
    }

    #[test]
    fn harness_versions_and_probe_frames() {
        assert_eq!(
            harness_version("v0.1.2-rc.1").as_deref(),
            Some("0.1.2-rc.1")
        );
        assert_eq!(harness_version("dsh 0.1.2"), None);
        assert!(!is_harness_probe_frame("{}\n{}"));
        assert!(!is_harness_probe_frame(r#"{"v":1,"type":"probe"}"#));
    }
}
