//! `LocalCli` against a stand-in `claude` shell script, plus one real run.

use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Duration;

use super::super::local_cli::{CliInfo, LocalCli, detect, detect_in};
use super::super::{RunEvent, Runner, RunnerKind};
use super::stream_json::{RECORDING, recorded_events};
use super::{Scratch, collect, error_of, request, text};

/// Writes an executable `claude` into `dir`. A child shell writes the file, so this
/// process never holds it open for writing (parallel tests would hit "text busy").
pub fn fake_claude(dir: &Path, body: &str) -> PathBuf {
    use std::io::Write;
    let path = dir.join("claude");
    let mut writer = Command::new("/bin/sh")
        .args(["-c", "cat > \"$1\" && chmod 755 \"$1\"", "sh"])
        .arg(&path)
        .stdin(Stdio::piped())
        .spawn()
        .expect("spawn sh");
    writer
        .stdin
        .take()
        .expect("stdin")
        .write_all(format!("#!/bin/sh\n{body}\n").as_bytes())
        .expect("write script");
    assert!(writer.wait().expect("wait").success());
    path
}

fn cli(path: PathBuf) -> LocalCli {
    LocalCli::new(CliInfo {
        path,
        version: "test".into(),
    })
}

fn alive(pid: &str) -> bool {
    Command::new("/bin/sh")
        .args(["-c", "kill -0 \"$1\" 2>/dev/null", "sh", pid])
        .status()
        .expect("sh")
        .success()
}

async fn wait_for(what: &str, mut ready: impl FnMut() -> bool) {
    for _ in 0..500 {
        if ready() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("timed out waiting for {what}");
}

fn print_lines(lines: &[&str]) -> String {
    format!("cat <<'SPK_END'\n{}\nSPK_END", lines.join("\n"))
}

#[tokio::test]
async fn detect_finds_claude_and_reads_its_version() {
    let dir = Scratch::new();
    let path = fake_claude(dir.path(), "echo '9.9.9 (Claude Code)'");
    let joined = std::env::join_paths([Path::new("/nonexistent"), dir.path()]).unwrap();
    assert_eq!(
        detect_in(Some(&joined)).await,
        Some(CliInfo {
            path,
            version: "9.9.9 (Claude Code)".into()
        })
    );
}

#[tokio::test]
async fn detect_says_none_when_claude_is_missing_broken_or_not_executable() {
    assert_eq!(detect_in(None).await, None);
    assert_eq!(detect_in(Some(OsStr::new(""))).await, None);
    let empty = Scratch::new();
    assert_eq!(detect_in(Some(empty.path().as_os_str())).await, None);

    let broken = Scratch::new();
    fake_claude(broken.path(), "exit 1");
    assert_eq!(detect_in(Some(broken.path().as_os_str())).await, None);

    let plain = Scratch::new();
    std::fs::write(plain.path().join("claude"), "not a program").unwrap();
    assert_eq!(detect_in(Some(plain.path().as_os_str())).await, None);
}

#[tokio::test]
async fn detect_ignores_relative_path_entries() {
    // A `claude` in the working directory must never be picked up.
    let here = std::env::current_dir().unwrap();
    let dir = Scratch::new();
    fake_claude(dir.path(), "echo 1");
    let up = "../".repeat(here.components().count());
    let relative = format!(
        "{up}{}",
        dir.path().display().to_string().trim_start_matches('/')
    );
    assert!(Path::new(&relative).join("claude").is_file());
    assert_eq!(detect_in(Some(OsStr::new(&relative))).await, None);
}

#[tokio::test]
async fn runs_in_the_project_folder_with_safe_arguments_and_streams_the_reply() {
    let bin = Scratch::new();
    let project = Scratch::new();
    let script = format!(
        "for a in \"$@\"; do printf '%s\\n' \"[$a]\"; done > args.txt\n\
         cat > stdin.txt\n\
         printf '%s|%s' \"${{CLAUDECODE-unset}}\" \"$CLAUDE_CODE_MAX_OUTPUT_TOKENS\" > env.txt\n\
         {}",
        print_lines(&RECORDING)
    );
    let runner = cli(fake_claude(bin.path(), &script));
    let mut job = request("--dangerously-skip-permissions please");
    job.project_dir = project.path().into();
    job.max_tokens = 1234;

    assert_eq!(runner.kind(), RunnerKind::LocalCli);
    assert_eq!(collect(runner.run(job).await).await, recorded_events());

    let read = |name: &str| std::fs::read_to_string(project.path().join(name)).unwrap();
    let args: Vec<String> = read("args.txt").lines().map(String::from).collect();
    assert_eq!(
        args,
        [
            "-p",
            "--output-format",
            "stream-json",
            "--verbose",
            "--include-partial-messages",
            "--model",
            "claude-sonnet-5-5",
            "--append-system-prompt",
            "You are a test.",
            "--safe-mode",
            "--tools",
            "",
            "--strict-mcp-config",
            "--disable-slash-commands",
            "--no-session-persistence",
        ]
        .map(|a| format!("[{a}]"))
    );
    // The prompt goes on stdin, so it can never be read as a flag.
    assert_eq!(read("stdin.txt"), "--dangerously-skip-permissions please");
    assert_eq!(read("env.txt"), "unset|1234");
}

#[tokio::test]
async fn an_empty_system_prompt_adds_no_flag_and_the_model_is_passed() {
    let bin = Scratch::new();
    let project = Scratch::new();
    let script = format!(
        "printf '%s ' \"$@\" > args.txt\ncat >/dev/null\n{}",
        print_lines(&RECORDING)
    );
    let runner = cli(fake_claude(bin.path(), &script));
    let mut job = request("hi");
    job.project_dir = project.path().into();
    job.system = String::new();
    job.model = "claude-opus-5-5".into();
    collect(runner.run(job).await).await;
    let args = std::fs::read_to_string(project.path().join("args.txt")).unwrap();
    assert!(args.contains("--model claude-opus-5-5 "), "{args}");
    assert!(!args.contains("--append-system-prompt"), "{args}");
    assert!(!args.contains("dangerously"), "{args}");
}

#[tokio::test]
async fn a_large_prompt_and_a_chatty_child_do_not_deadlock() {
    let bin = Scratch::new();
    // Fills the stderr and stdout pipes before it reads any stdin.
    let script = format!(
        "i=0; while [ $i -lt 3000 ]; do echo 'noise noise noise noise noise noise' >&2; echo '{{\"type\":\"system\",\"pad\":\"xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx\"}}'; i=$((i+1)); done\ncat >/dev/null\n{}",
        print_lines(&RECORDING)
    );
    let runner = cli(fake_claude(bin.path(), &script));
    let events = collect(runner.run(request(&"x".repeat(2_000_000))).await).await;
    assert_eq!(events, recorded_events());
}

#[tokio::test]
async fn a_failing_cli_reports_its_status_and_stderr() {
    let bin = Scratch::new();
    let runner = cli(fake_claude(
        bin.path(),
        "cat >/dev/null\necho 'not logged in' >&2\nexit 3",
    ));
    let events = collect(runner.run(request("hi")).await).await;
    assert_eq!(events.len(), 1);
    let message = error_of(&events);
    assert!(message.contains('3'), "{message}");
    assert!(message.contains("not logged in"), "{message}");
}

#[tokio::test]
async fn a_cli_that_cannot_start_is_an_error_event() {
    let runner = cli(PathBuf::from("/nonexistent/claude"));
    let events = collect(runner.run(request("hi")).await).await;
    assert_eq!(events.len(), 1);
    assert!(error_of(&events).contains("could not start"));
}

/// Starts a job whose child records its pid, streams one piece, then hangs.
async fn hanging_job(bin: &Scratch, project: &Scratch) -> (super::super::Run, String) {
    let delta = super::stream_json::REC_DELTA_1;
    let script = format!("echo $$ > pid.txt\ncat <<'SPK_END'\n{delta}\nSPK_END\nexec sleep 60");
    let runner = cli(fake_claude(bin.path(), &script));
    let mut job = request("hi");
    job.project_dir = project.path().into();
    let mut run = runner.run(job).await;
    let first = tokio::time::timeout(Duration::from_secs(10), run.next())
        .await
        .expect("a first event");
    assert_eq!(first, Some(text("Sp")), "streams before the child exits");
    let pid = std::fs::read_to_string(project.path().join("pid.txt")).unwrap();
    let pid = pid.trim().to_string();
    assert!(alive(&pid));
    (run, pid)
}

#[tokio::test]
async fn cancel_kills_the_child_and_ends_the_stream() {
    let (bin, project) = (Scratch::new(), Scratch::new());
    let (run, pid) = hanging_job(&bin, &project).await;
    run.cancel_handle().cancel();
    assert_eq!(collect(run).await, vec![]);
    wait_for("the child to die", || !alive(&pid)).await;
}

#[tokio::test]
async fn dropping_the_run_kills_the_child() {
    let (bin, project) = (Scratch::new(), Scratch::new());
    let (run, pid) = hanging_job(&bin, &project).await;
    drop(run);
    wait_for("the child to die", || !alive(&pid)).await;
}

#[tokio::test]
async fn the_stream_ends_at_the_result_even_if_the_child_lingers() {
    let bin = Scratch::new();
    let script = format!("cat >/dev/null\n{}\nexec sleep 60", print_lines(&RECORDING));
    let runner = cli(fake_claude(bin.path(), &script));
    let started = std::time::Instant::now();
    assert_eq!(
        collect(runner.run(request("hi")).await).await,
        recorded_events()
    );
    assert!(started.elapsed() < Duration::from_secs(10));
}

#[tokio::test]
#[ignore = "runs the real claude CLI with the owner's account"]
async fn real_claude_cli_answers_a_tiny_prompt() {
    let info = detect().await.expect("claude on PATH");
    println!("{} ({})", info.path.display(), info.version);
    let project = Scratch::new();
    let mut job = request("Reply with exactly the word: ready");
    job.project_dir = project.path().into();
    let events = collect(LocalCli::new(info).run(job).await).await;
    println!("{events:?}");
    let Some(RunEvent::Done { full_text }) = events.last() else {
        panic!("no Done: {events:?}");
    };
    assert!(full_text.to_lowercase().contains("ready"), "{full_text}");
    assert!(events.iter().any(|e| matches!(
        e,
        RunEvent::Usage { input_tokens, output_tokens } if *input_tokens > 0 && *output_tokens > 0
    )));
}
