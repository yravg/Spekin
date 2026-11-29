//! `SPEKIN_RUNNER` selection.

use super::super::{RunnerEnv, RunnerKind, SelectError, select_runner_with};
use super::Scratch;

/// A PATH holding a working stand-in `claude`.
#[cfg(unix)]
fn with_cli() -> Scratch {
    let dir = Scratch::new();
    super::local_cli::fake_claude(dir.path(), "echo '9.9.9 (Claude Code)'");
    dir
}

fn env(mode: Option<&str>, key: Option<&str>, path: Option<&Scratch>) -> RunnerEnv {
    RunnerEnv {
        mode: mode.map(String::from),
        api_key: key.map(String::from),
        path: path.map(|dir| dir.path().into()),
    }
}

async fn pick(env: RunnerEnv) -> Result<RunnerKind, SelectError> {
    select_runner_with(env).await.map(|runner| runner.kind())
}

#[cfg(unix)]
#[tokio::test]
async fn auto_prefers_the_cli_even_when_a_key_is_set() {
    let cli = with_cli();
    for mode in [None, Some(""), Some("auto"), Some(" AUTO ")] {
        let kind = pick(env(mode, Some("k"), Some(&cli))).await.unwrap();
        assert_eq!(kind, RunnerKind::LocalCli, "{mode:?}");
    }
}

#[tokio::test]
async fn auto_falls_back_to_the_api_then_says_what_is_missing() {
    let empty = Scratch::new();
    assert_eq!(
        pick(env(None, Some("k"), Some(&empty))).await.unwrap(),
        RunnerKind::AnthropicApi
    );
    for key in [None, Some(""), Some("  ")] {
        let error = pick(env(None, key, Some(&empty))).await.unwrap_err();
        assert!(matches!(error, SelectError::NoSource), "{error}");
        assert!(error.to_string().contains("ANTHROPIC_API_KEY"));
    }
}

#[cfg(unix)]
#[tokio::test]
async fn an_explicit_choice_never_switches_to_another_source() {
    let cli = with_cli();
    let empty = Scratch::new();
    assert_eq!(
        pick(env(Some("cli"), None, Some(&cli))).await.unwrap(),
        RunnerKind::LocalCli
    );
    assert!(matches!(
        pick(env(Some("cli"), Some("k"), Some(&empty))).await,
        Err(SelectError::CliNotFound)
    ));
    assert_eq!(
        pick(env(Some("api"), Some("k"), Some(&cli))).await.unwrap(),
        RunnerKind::AnthropicApi
    );
    assert!(matches!(
        pick(env(Some("api"), None, Some(&cli))).await,
        Err(SelectError::ApiKeyMissing)
    ));
    assert_eq!(
        pick(env(Some("Fake"), Some("k"), Some(&cli)))
            .await
            .unwrap(),
        RunnerKind::Fake
    );
}

#[tokio::test]
async fn an_unknown_mode_is_an_error() {
    let error = pick(env(Some("gpt"), None, None)).await.unwrap_err();
    assert!(matches!(error, SelectError::UnknownMode(_)));
    assert!(error.to_string().contains("gpt"));
}

#[test]
fn debug_output_of_the_environment_never_shows_the_key() {
    let shown = format!("{:?}", env(None, Some("test-secret-value"), None));
    assert!(!shown.contains("test-secret-value"), "{shown}");
}
