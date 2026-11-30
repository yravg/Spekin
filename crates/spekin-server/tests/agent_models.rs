//! OD-B6: the live model lists. Detection runs the same commands the engine runs, against fake
//! CLIs with fictional model names; a failing, silent or unreadable answer gives the fallback
//! list. The recorded engine answers are checked by `npm run gate:od:fixture`.

#[path = "support/computer.rs"]
mod computer;

use std::collections::BTreeMap;
use std::time::Duration;

use serde_json::{Value, json};
use spekin_server::agents::{Dialogue, ProbeRequest, ProbeResult, Prober, ProcessProber, Turn};

use computer::{Machine, agent, agents_of, exit, ok};

fn ids(agents: &[Value], id: &str) -> Vec<String> {
    agent(agents, id)["models"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m["id"].as_str().unwrap().to_owned())
        .collect()
}

#[track_caller]
fn live<'a>(agents: &'a [Value], id: &str) -> &'a Value {
    let found = agent(agents, id);
    assert_eq!(found["modelsSource"], "live", "{id}");
    &found["models"]
}

#[track_caller]
fn fallback(agents: &[Value], id: &str) {
    let found = agent(agents, id);
    assert_eq!(found["available"], true, "{id}");
    assert_eq!(found["modelsSource"], "fallback", "{id}");
}

const DEFAULT: &str = "Default (CLI config)";

fn default_model() -> Value {
    json!({"id": "default", "label": DEFAULT})
}

#[tokio::test]
async fn codex_reads_its_debug_catalog() {
    let machine = Machine::new();
    let catalog = json!({"models": [
        {"slug": " teak-1 ", "display_name": "Teak One", "additional_speed_tiers": [" fast ", 3]},
        {"slug": "teak-2", "name": "Teak Two", "service_tiers": [
            {"id": "flex", "label": "Flex"}, {"id": "flex"}, {"name": "no id"}, {"id": "bare"}]},
        {"slug": "teak-hidden", "visibility": "hidden"},
        {"slug": "", "id": "teak-empty-slug"},
        {"id": "gpt-5.5"},
        {"slug": "teak-1"},
        "not a model"
    ]});
    machine
        .cli("bin/codex", "codex-cli 0.99.0")
        .answer("bin/codex debug models", ok(&catalog.to_string()));
    let agents = machine.agents().await;
    assert_eq!(
        *live(&agents, "codex"),
        json!([
            default_model(),
            {"id": "teak-1", "label": "Teak One", "additionalSpeedTiers": ["fast"],
             "serviceTierOptions": [{"id": "priority", "label": "Fast"}]},
            {"id": "teak-2", "label": "Teak Two", "serviceTierOptions": [
                {"id": "flex", "label": "Flex"}, {"id": "bare", "label": "bare"}]},
            // The table's own options fill what the CLI did not say.
            {"id": "gpt-5.5", "label": "gpt-5.5", "additionalSpeedTiers": ["fast"],
             "serviceTierOptions": [{"id": "priority", "label": "Fast"}]}
        ])
    );
    assert_eq!(
        machine.call("bin/codex debug models").timeout,
        Duration::from_secs(5)
    );
}

#[tokio::test]
async fn opencode_keeps_each_models_variants() {
    let machine = Machine::new();
    let listing = "# header\nmeranti/sail-1\n{\n  \"cost\": { \"input\": 1 },\n  \"variants\": { \"low\": {}, \"high\": {}, \"bad id\": {} }\n}\nmeranti/sail-2\nnot a model id\nmeranti/sail-1\nteak/hull-1:free\n{\"variants\": []}\nteak/hull-2\n{ truncated";
    machine
        .cli("bin/opencode", "1.4.0")
        .answer("bin/opencode models --verbose", ok(listing));
    let agents = machine.agents().await;
    assert_eq!(
        *live(&agents, "opencode"),
        json!([
            default_model(),
            {"id": "meranti/sail-1", "label": "meranti/sail-1", "reasoningOptions": [
                {"id": "default", "label": "Default"}, {"id": "low", "label": "low"},
                {"id": "high", "label": "high"}]},
            {"id": "meranti/sail-2", "label": "meranti/sail-2"},
            {"id": "teak/hull-1:free", "label": "teak/hull-1:free"},
            {"id": "teak/hull-2", "label": "teak/hull-2"}
        ])
    );
    let call = machine.call("bin/opencode models --verbose");
    assert_eq!(call.timeout, Duration::from_secs(15));
    assert_eq!(call.output_limit, 8 * 1024 * 1024);
    assert_eq!(call.env["OPENCODE_DISABLE_PROJECT_CONFIG"], "true");
    // The same binary also serves BYOK OpenCode, which has no list command.
    fallback(&agents, "byok-opencode");
}

#[tokio::test]
async fn cursor_grok_and_codebuddy_read_their_listings() {
    let machine = Machine::new();
    machine
        .cli("bin/cursor-agent", "2026.11.01")
        .answer(
            "bin/cursor-agent models",
            ok("Available models\n\nteak-auto - Teak Auto\nteak-max\ndefault - again\n(a note)\nteak-max - twice"),
        )
        .cli("bin/grok", "grok 1")
        .answer(
            "bin/grok models",
            ok("You are logged in.\n* grok-teak-4 (default)\n  - grok-teak-fast\ngrok-teak-fast\nteak-9"),
        )
        .cli("bin/codebuddy", "cbc 2")
        .answer(
            "bin/codebuddy --help",
            ok("  --model <model>  Model to use.\n     Currently supported: (teak-a, teak-b,\n teak-a, default, )\n"),
        );
    let agents = machine.agents().await;
    assert_eq!(
        *live(&agents, "cursor-agent"),
        json!([default_model(), {"id": "teak-auto", "label": "Teak Auto"}, {"id": "teak-max", "label": "teak-max"}])
    );
    assert_eq!(
        *live(&agents, "grok-build"),
        json!([default_model(), {"id": "grok-teak-4", "label": "grok-teak-4"}, {"id": "grok-teak-fast", "label": "grok-teak-fast"}])
    );
    assert_eq!(
        *live(&agents, "codebuddy"),
        json!([default_model(), {"id": "teak-a", "label": "teak-a"}, {"id": "teak-b", "label": "teak-b"}])
    );
    let timeout = |key: &str| machine.call(key).timeout.as_secs();
    assert_eq!(timeout("bin/cursor-agent models"), 5);
    assert_eq!(timeout("bin/grok models"), 10);
    assert_eq!(timeout("bin/codebuddy --help"), 10);
}

#[tokio::test]
async fn grok_answers_with_only_the_default_when_it_names_no_model() {
    let machine = Machine::new();
    machine
        .cli("bin/grok", "grok 1")
        .answer("bin/grok models", ok("Please sign in."));
    let agents = machine.agents().await;
    assert_eq!(*live(&agents, "grok-build"), json!([default_model()]));
}

#[tokio::test]
async fn a_failing_empty_or_killed_list_command_gives_the_fallback_list() {
    let machine = Machine::new();
    let killed = ProbeResult::Killed {
        stdout: "meranti/sail-1\n".into(),
        stderr: String::new(),
    };
    machine
        .cli("bin/codex", "codex-cli 0.99.0")
        .answer("bin/codex debug models", ok(r#"{"models": []}"#))
        .cli("bin/opencode", "1.4.0")
        .answer("bin/opencode models --verbose", killed)
        .cli("bin/cursor-agent", "2026.11.01")
        .answer(
            "bin/cursor-agent models",
            ok("No models available for this account."),
        )
        .cli("bin/grok", "grok 1")
        .answer("bin/grok models", exit(1, "network"))
        .cli("bin/codebuddy", "cbc 2")
        .answer("bin/codebuddy --help", ok("--model <model> any"))
        .cli("bin/pi", "0.50.0")
        .answer("bin/pi --list-models", ok("provider model"));
    let agents = machine.agents().await;
    for id in [
        "codex",
        "opencode",
        "cursor-agent",
        "grok-build",
        "codebuddy",
        "pi",
    ] {
        fallback(&agents, id);
    }
    assert_eq!(ids(&agents, "codebuddy"), ["default"]);
}

#[tokio::test]
async fn pi_reads_its_table() {
    let machine = Machine::new();
    machine.cli("bin/pi", "0.50.0").answer(
        "bin/pi --list-models",
        ok("# comment\nprovider  model  context\nmeranti   sail-1  200K\nlonely\nmeranti sail-1 x\nteak hull-2"),
    );
    let agents = machine.agents().await;
    assert_eq!(
        ids(&agents, "pi"),
        ["default", "meranti/sail-1", "teak/hull-2"]
    );
    let call = machine.call("bin/pi --list-models");
    assert_eq!(call.timeout, Duration::from_secs(60));
    assert_eq!(call.output_limit, 8 * 1024 * 1024);
}

fn harness(machine: &Machine, models: &str) {
    let probe = json!({"v": 1, "type": "probe", "runtime": "open-design", "protocol_version": 1,
        "plugin_version": "0.4.0", "capabilities": {"session_resume": true, "session_cancel": true,
        "structured_events": true}});
    machine
        .cli("bin/dsh", "0.1.2")
        .file(".dsh/profiles/open-design/package.json", "{}", 0o644)
        .answer(
            "bin/dsh --profile open-design --probe",
            ok(&probe.to_string()),
        )
        .answer("bin/dsh --profile open-design --models", ok(models));
}

#[tokio::test]
async fn the_harness_lists_its_profiles_models() {
    let machine = Machine::new();
    let frame = json!({"v": 1, "type": "models", "runtime": "open-design", "models": [
        {"provider": "teak", "provider_name": "Teak Cloud", "id": "hull", "name": "Hull",
         "reasoning_options": [{"id": "low", "name": "Low"}, {"id": "high", "name": "High", "default": true},
                               {"id": "low", "name": "Again"}]},
        {"provider": "teak", "provider_name": "Teak Cloud", "id": "mast", "name": "Mast", "reasoning_options": []},
        {"provider": "teak", "provider_name": "Teak Cloud", "id": "mast", "name": "Twice"}
    ]});
    harness(&machine, &frame.to_string());
    let agents = machine.agents().await;
    assert_eq!(
        *live(&agents, "deepseek-harness"),
        json!([
            default_model(),
            {"id": "teak/hull", "label": "Hull · Teak Cloud", "reasoningOptions": [
                {"id": "low", "label": "Low"}, {"id": "high", "label": "High", "default": true}]},
            {"id": "teak/mast", "label": "Mast · Teak Cloud"}
        ])
    );
}

#[tokio::test]
async fn the_harness_needs_every_model_well_formed() {
    for broken in [
        r#"{"v":1,"type":"models","runtime":"open-design","models":[{"provider":"a","provider_name":"A","id":"x","name":"X"},{"provider":"a"}]}"#,
        r#"{"v":1,"type":"models","runtime":"open-design","models":[{"provider":"a","provider_name":"A","id":"x","name":"X","reasoning_options":null}]}"#,
        r#"{"v":2,"type":"models","runtime":"open-design","models":[]}"#,
        "{}\n{}",
    ] {
        let machine = Machine::new();
        harness(&machine, broken);
        fallback(&machine.agents().await, "deepseek-harness");
    }
}

/// Agent id, its binary and the arguments the engine gives it to speak ACP.
const ACP: [(&str, &str, &str); 8] = [
    (
        "devin",
        "devin",
        "--permission-mode dangerous --respect-workspace-trust false acp",
    ),
    ("hermes", "hermes", "acp --accept-hooks"),
    ("trae-cli", "traecli", "acp serve"),
    ("kimi", "kimi", "acp"),
    ("kiro", "kiro-cli", "acp"),
    ("kilo", "kilo", "acp"),
    ("vibe", "vibe-acp", ""),
    ("reasonix", "reasonix", "acp"),
];

fn hello() -> Value {
    json!({"jsonrpc": "2.0", "id": 1, "result": {"protocolVersion": 1}})
}

fn session(result: Value) -> Value {
    json!({"jsonrpc": "2.0", "id": 2, "result": result})
}

#[tokio::test]
async fn every_acp_agent_is_asked_for_a_session_and_its_models() {
    let machine = Machine::new();
    for (_, bin, args) in ACP {
        machine
            .cli(&format!("bin/{bin}"), "1.0.0")
            .script(
                &format!("bin/{bin} {args}"),
                &[
                    json!({"jsonrpc": "2.0", "method": "session/update", "params": {}}),
                    hello(),
                    session(json!({"models": {"currentModelId": "teak-2", "availableModels": [
                        {"modelId": " teak-1 ", "name": "Teak One"}, {"modelId": "teak-2", "name": "teak-2"},
                        {"modelId": "teak-1"}, {"modelId": "default"}, {"name": "no id"}]}})),
                ],
            );
    }
    let agents = machine.agents().await;
    for (id, bin, args) in ACP {
        assert_eq!(
            *live(&agents, id),
            json!([
                default_model(),
                {"id": "teak-1", "label": "Teak One (teak-1)"},
                {"id": "teak-2", "label": "teak-2 • current"}
            ])
        );
        let call = machine.call(&format!("bin/{bin} {args}"));
        assert_eq!(call.timeout, Duration::from_secs(15), "{id}");
        assert_eq!(
            call.heard,
            [
                json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
                    "protocolVersion": 1, "clientCapabilities": {"terminal": false},
                    "clientInfo": {"name": "open-design-detect", "version": "runtime-adapter"}}}),
                json!({"jsonrpc": "2.0", "id": 2, "method": "session/new", "params": {
                    "cwd": std::env::temp_dir().components().collect::<std::path::PathBuf>(),
                    "mcpServers": []}}),
            ],
            "{id}"
        );
    }
}

#[tokio::test]
async fn an_acp_model_config_option_wins_over_the_model_list() {
    let machine = Machine::new();
    let options = json!([
        {"id": "mode", "category": "mode", "options": [{"value": "x"}]},
        {"id": "engine", "type": "text", "category": "model", "options": []},
        {"id": "Model_ID", "type": "select", "currentValue": "teak-b", "options": [
            {"value": "teak-a", "name": "Teak A"}, {"id": "teak-b"}, {"value": "teak-a"}, 7]}
    ]);
    machine
        .cli("bin/kilo", "1")
        .script(
            "bin/kilo acp",
            &[hello(), session(json!({"configOptions": options, "models": {"availableModels": [{"modelId": "other"}]}}))],
        )
        // An option with nothing to choose: the model list is used after all.
        .cli("bin/kiro-cli", "1")
        .script(
            "bin/kiro-cli acp",
            &[hello(), session(json!({"configOptions": [{"id": "model", "options": []}],
                "models": {"availableModels": [{"modelId": "other"}]}}))],
        )
        // A session with no models at all is still an answer.
        .cli("bin/traecli", "1")
        .script("bin/traecli acp serve", &[hello(), session(json!({}))]);
    let agents = machine.agents().await;
    assert_eq!(
        *live(&agents, "kilo"),
        json!([
            default_model(),
            {"id": "teak-a", "label": "Teak A (teak-a)"},
            {"id": "teak-b", "label": "teak-b • current"}
        ])
    );
    assert_eq!(ids(&agents, "kiro"), ["default", "other"]);
    assert_eq!(*live(&agents, "trae-cli"), json!([default_model()]));
}

#[tokio::test]
async fn a_silent_refusing_or_early_exiting_acp_agent_gives_the_fallback_list() {
    let machine = Machine::new();
    machine
        // Exits without a word.
        .cli("bin/devin", "1")
        // Refuses the session.
        .cli("bin/hermes", "1")
        .script(
            "bin/hermes acp --accept-hooks",
            &[
                hello(),
                json!({"jsonrpc": "2.0", "id": 2, "error": {"code": -32000, "message": "sign in"}}),
            ],
        )
        // Answers initialize and then nothing.
        .cli("bin/kimi", "1")
        .script("bin/kimi acp", &[hello()])
        // A frame with the wrong id is not an answer.
        .cli("bin/kilo", "1")
        .script("bin/kilo acp", &[hello(), json!({"id": "2", "result": {}})])
        // An internal error about something else is noise; the answer still counts.
        .cli("bin/kiro-cli", "1")
        .script(
            "bin/kiro-cli acp",
            &[
                hello(),
                json!({"id": 99, "error": {"code": -32603, "message": "cleanup"}}),
                session(json!({"models": {"availableModels": [{"modelId": "teak-k"}]}})),
            ],
        );
    let agents = machine.agents().await;
    for id in ["devin", "hermes", "kimi", "kilo"] {
        fallback(&agents, id);
    }
    assert_eq!(ids(&agents, "kiro"), ["default", "teak-k"]);
}

#[tokio::test]
async fn the_acp_time_limit_and_reasonix_settings_come_from_the_environment() {
    let mut machine = Machine::new();
    machine
        .env
        .insert("OD_ACP_TIMEOUT_MS".to_owned(), "2500".to_owned());
    machine.cli("bin/reasonix", "1");
    machine.agents().await;
    let call = machine.call("bin/reasonix acp");
    assert_eq!(call.timeout, Duration::from_millis(2500));
    assert_eq!(call.env["REASONIX_HOME"], machine.at(".reasonix"));
    assert!(call.env["REASONIX_ACP_SYSTEM_APPEND"].starts_with("# OpenDesign integration"));

    machine
        .env
        .insert("REASONIX_HOME".to_owned(), "/spk-reasonix".to_owned());
    machine.fake.calls.lock().unwrap().clear();
    machine.agents().await;
    assert_eq!(
        machine.env_of("bin/reasonix acp")["REASONIX_HOME"],
        "/spk-reasonix"
    );
}

const VELA: &str = "bin/vela model list --all --format json";

fn catalog(data: Value) -> ProbeResult {
    ok(&json!({"source": "remote", "data": data}).to_string())
}

#[tokio::test]
async fn amr_reads_the_remote_catalog_in_the_engines_order() {
    let machine = Machine::new();
    let data = json!([
        {"id": "vela/public_model_teak_9", "enabled": false},
        {"id": "seedream-4"},
        {"id": "claude_sonnet_4_6_teak", "default": true, "inputPriceUsdPerMillion": "3",
         "output_price_usd_per_million": 15, "context_length": 200000},
        {"id": "deepseek_v3_2"},
        {"id": "deepseek-v4-flash", "pricing": {"input_cost_per_token": 0.0000005}},
        {"id": "Teak-9"},
        {"id": "teak-9", "metadata": {"cost": "low", "capability": "advanced", "contextWindowTokens": 8}},
        {"id": "teak-9"},
        {"id": ""},
        {}
    ]);
    machine
        .cli("bin/vela", "vela 1")
        .answer(VELA, catalog(data));
    let agents = machine.agents().await;
    assert_eq!(
        *live(&agents, "amr"),
        json!([
            {"id": "deepseek-v4-flash", "label": "deepseek-v4-flash", "inputPriceUsdPerMillion": 0.5,
             "metadata": {"cost": "low"}},
            {"id": "claude-sonnet-4.6-teak", "label": "claude-sonnet-4.6-teak", "default": true,
             "inputPriceUsdPerMillion": 3, "outputPriceUsdPerMillion": 15,
             "metadata": {"cost": "high", "contextWindowTokens": 200000}},
            {"id": "deepseek-v3.2", "label": "deepseek-v3.2"},
            {"id": "teak-9", "label": "teak-9", "enabled": false},
            {"id": "Teak-9", "label": "Teak-9"}
        ])
    );
    let call = machine.call(VELA);
    assert_eq!(call.timeout, Duration::from_secs(10));
    assert_eq!(
        call.env["OPENCODE_TEST_HOME"],
        machine
            .dir
            .path()
            .join("od/amr/opencode-home")
            .display()
            .to_string()
    );
}

#[tokio::test]
async fn amr_prices_come_from_opencodes_catalog_when_vela_gives_none() {
    let machine = Machine::new();
    let prices = json!({
        "openrouter": {"models": {"anthropic/claude-teak-4-6": {"cost": {"input": 9, "output": 9}}}},
        "opencode": {"models": {
            "gemini-teak": {"cost": {"input": 0.25, "output": 1.5}, "context_length": 1000},
            "unpriced": {"cost": {"output": 1}},
            "other/slug": {"id": "vendor/glm-teak", "pricing": {"input": 2}}
        }}
    });
    machine
        .file(
            ".amr/opencode-cache/opencode/models.json",
            &prices.to_string(),
            0o644,
        )
        .cli("bin/vela", "vela 1")
        .answer(
            VELA,
            catalog(json!([
                {"id": "claude-teak-4.6", "metadata": {"capability": "standard"}},
                {"id": "gemini-teak-preview"},
                {"id": "glm-teak"},
                {"id": "unpriced"}
            ])),
        );
    let agents = machine.agents().await;
    assert_eq!(
        *live(&agents, "amr"),
        json!([
            {"id": "claude-teak-4.6", "label": "claude-teak-4.6", "inputPriceUsdPerMillion": 9,
             "outputPriceUsdPerMillion": 9, "metadata": {"cost": "very_high", "capability": "standard"}},
            {"id": "gemini-teak-preview", "label": "gemini-teak-preview", "inputPriceUsdPerMillion": 0.25,
             "outputPriceUsdPerMillion": 1.5, "metadata": {"cost": "low", "contextWindowTokens": 1000}},
            {"id": "glm-teak", "label": "glm-teak", "inputPriceUsdPerMillion": 2, "metadata": {"cost": "high"}},
            {"id": "unpriced", "label": "unpriced"}
        ])
    );
}

#[tokio::test]
async fn amr_retries_only_a_passing_failure_and_remembers_its_last_list() {
    let machine = Machine::new();
    machine
        .cli("bin/vela", "vela 1")
        .once(VELA, exit(1, "upstream returned 503"))
        .once(VELA, exit(1, "request timeout"))
        .once(VELA, catalog(json!([{"id": "teak-1"}])))
        .answer(VELA, exit(1, "not signed in"));
    let app = machine.app();
    let first = agents_of(app.clone()).await;
    assert_eq!(ids(&first, "amr"), ["teak-1"]);
    let tries = || machine.calls().iter().filter(|c| *c == VELA).count();
    assert_eq!(tries(), 3);
    // A lasting failure is asked once, and the last list for this profile stands.
    let second = agents_of(app).await;
    assert_eq!(ids(&second, "amr"), ["teak-1"]);
    assert_eq!(agent(&second, "amr")["modelsSource"], "live");
    assert_eq!(tries(), 4);
}

#[tokio::test]
async fn amr_has_no_list_when_vela_never_gave_one() {
    for answer in [
        exit(1, "not signed in"),
        ok("not json"),
        ok(r#"{"source":"preset","data":[{"id":"teak-1"}]}"#),
        ok(r#"{"source":"remote","data":[]}"#),
        ProbeResult::Killed {
            stdout: String::new(),
            stderr: String::new(),
        },
    ] {
        let machine = Machine::new();
        machine.cli("bin/vela", "vela 1").answer(VELA, answer);
        let agents = machine.agents().await;
        fallback(&agents, "amr");
        assert_eq!(agent(&agents, "amr")["models"], json!([]));
        assert_eq!(machine.calls().iter().filter(|c| *c == VELA).count(), 1);
    }
}

#[tokio::test]
async fn a_missing_cli_runs_no_model_probe() {
    let machine = Machine::new();
    let agents = machine.agents().await;
    assert!(agents.iter().all(|a| a["modelsSource"] == "fallback"));
    assert!(machine.calls().is_empty());
}

/// Says hello, then keeps every line the process writes until one says `end`.
#[derive(Default)]
struct Echo {
    heard: String,
}

impl Dialogue for Echo {
    fn open(&mut self) -> Vec<u8> {
        b"hello\n".to_vec()
    }

    fn hear(&mut self, chunk: &[u8]) -> Turn {
        let said = String::from_utf8_lossy(chunk);
        let answer = if said.contains("got hello") {
            b"more\n".to_vec()
        } else {
            Vec::new()
        };
        self.heard.push_str(&said);
        if self.heard.contains("end") {
            Turn::Over
        } else {
            Turn::Say(answer)
        }
    }

    fn end(&mut self) {
        self.heard.push_str("<closed>");
    }
}

async fn talk(script: &str, ms: u64) -> (String, Duration) {
    let mut echo = Echo::default();
    let request = ProbeRequest {
        program: "/bin/sh".into(),
        args: vec!["-c".into(), script.into()],
        env: BTreeMap::from([("ONLY".to_owned(), "this".to_owned())]),
        timeout: Duration::from_millis(ms),
        output_limit: 64 * 1024,
    };
    let started = std::time::Instant::now();
    ProcessProber.converse(request, &mut echo).await;
    (echo.heard, started.elapsed())
}

#[tokio::test]
async fn the_real_prober_holds_a_conversation_and_always_ends_it() {
    let quick = Duration::from_secs(10);
    // Both directions, with only the given environment; it stops as soon as the dialogue is done.
    let (heard, took) = talk(
        "read a; echo \"got $a $ONLY\"; read b; echo \"$b end\"; sleep 30",
        20_000,
    )
    .await;
    assert_eq!(heard, "got hello this\nmore end\n");
    assert!(took < quick, "{took:?}");
    // A process that exits early closes the conversation.
    let (heard, _) = talk("read a; echo bye; exit 3", 5_000).await;
    assert_eq!(heard, "bye\n<closed>");
    // A silent one is cut off at the time limit.
    let (heard, took) = talk("sleep 30", 300).await;
    assert_eq!(heard, "");
    assert!(took < quick, "{took:?}");
    // So is one that floods, and one that ignores its input.
    let (_, took) = talk("yes", 20_000).await;
    assert!(took < quick, "{took:?}");
    let (heard, _) = talk("exec 0<&-; echo late; sleep 30", 400).await;
    assert!(heard.starts_with("late") || heard.is_empty(), "{heard:?}");
    // Nothing to run: nothing heard.
    let mut echo = Echo::default();
    let request = ProbeRequest {
        program: "/spk-no-such-file".into(),
        args: Vec::new(),
        env: BTreeMap::new(),
        timeout: Duration::from_secs(1),
        output_limit: 1024,
    };
    ProcessProber.converse(request, &mut echo).await;
    assert_eq!(echo.heard, "");
}
