//! The compiled daemon as oracle: `golden/prompt.json` (tools/parity/prompt-golden.mjs).

use serde_json::Value;

use super::todo_recall::RecalledTodo;
use super::*;

const GOLDEN: &str = include_str!("../golden/prompt.json");

fn golden() -> Value {
    serde_json::from_str(GOLDEN).expect("golden/prompt.json")
}

fn entries(value: &Value) -> Vec<Entry> {
    value
        .as_array()
        .expect("entries")
        .iter()
        .map(Entry::from_value)
        .collect()
}

#[test]
fn every_recorded_turn_composes_to_the_daemons_bytes_telemetry_and_cache() {
    let golden = golden();
    let cases = golden["cases"].as_array().expect("cases");
    assert!(cases.len() >= 30, "{} cases", cases.len());
    let mut resumed = 0;
    for case in cases {
        let name = case["name"].as_str().unwrap_or_default();
        let i = &case["input"];
        let s = |key: &str| i[key].as_str().unwrap_or_default();
        let (files, folders) = (entries(&i["files"]), entries(&i["folders"]));
        let task_list = task_list(&i["taskList"]);
        // OD-B19: a turn with derived inputs is derived here too, and checked against the daemon's.
        let derived = (!case["derived"].is_null()).then(|| derive(name, i, &case["derived"]));
        // OD-B21 (card A4): the references kept and the comments as sent, normalised here.
        let attachments: Vec<String> = i["attachments"]
            .as_array()
            .map(|a| {
                a.iter()
                    .filter_map(|v| v.as_str().map(str::to_owned))
                    .collect()
            })
            .unwrap_or_default();
        let comments = crate::runs::references::normalize_comments(
            &Js::parse(&i["comments"].to_string()).unwrap_or(Js::Null),
        )
        .expect(name);
        let mut extra = derived.as_ref().map_or_else(Extra::default, |d| Extra {
            signals: d.signals,
            memory: d.memory.clone(),
            mcp_connected: &d.mcp.connected,
            resume_continuation_original_request: i["continuation"].as_str(),
            ..Extra::default()
        });
        extra.attachments = &attachments;
        extra.comments = &comments;
        let turn = Turn {
            craft: derived.as_ref().and_then(|d| d.craft.as_ref()),
            system_prompt: i["systemPrompt"].as_str(),
        };
        let resume = match i["resume"]["stored"].as_str() {
            None => None,
            Some(stored) => {
                resumed += 1;
                let current = compose_turn(
                    &Input {
                        locale: i["locale"].as_str(),
                        user_instructions: s("userInstructions"),
                        daemon_url: s("daemonUrl"),
                        tool_token: i["toolToken"].as_bool().unwrap_or_default(),
                        done_key: s("doneKey"),
                        cwd: i["cwd"].as_str(),
                        files: &files,
                        folders: &folders,
                        message: s("message"),
                        current_prompt: s("currentPrompt"),
                        resume: None,
                        task_list: &task_list,
                    },
                    &extra,
                    &turn,
                )
                .stable_hash;
                Some(Resume {
                    stored_hash: (stored == "same").then_some(current),
                })
            }
        };
        let composed = compose_turn(
            &Input {
                locale: i["locale"].as_str(),
                user_instructions: s("userInstructions"),
                daemon_url: s("daemonUrl"),
                tool_token: i["toolToken"].as_bool().unwrap_or_default(),
                done_key: s("doneKey"),
                cwd: i["cwd"].as_str(),
                files: &files,
                folders: &folders,
                message: s("message"),
                current_prompt: s("currentPrompt"),
                resume,
                task_list: &task_list,
            },
            &extra,
            &turn,
        );
        assert_eq!(
            composed.prompt,
            case["composedPrompt"].as_str().unwrap_or_default(),
            "{name}: prompt"
        );
        assert_eq!(
            composed.telemetry.stringify(),
            case["promptTelemetry"].as_str().unwrap_or_default(),
            "{name}: promptTelemetry"
        );
        assert_eq!(
            composed.cache.stringify(),
            case["promptCache"].as_str().unwrap_or_default(),
            "{name}: promptCache"
        );
        assert_eq!(
            composed.stable_hash,
            case["stableHash"].as_str().unwrap_or_default(),
            "{name}: stable hash"
        );
    }
    assert!(resumed >= 3, "{resumed} resumed turns");
    let derived = cases.iter().filter(|c| !c["derived"].is_null()).count();
    assert!(derived >= 40, "{derived} turns with derived inputs");
}

const CONVERSATION: &str = "meranti-chat";

/// What the Rust derivations give for a recorded turn.
pub(super) struct Derived {
    pub signals: intent::Signals,
    pub memory: memory::Memory,
    pub mcp: mcp::Servers,
    pub craft: Option<craft::Craft>,
}

/// OD's craft files the golden carries (`odCraft`).
fn od_craft() -> &'static Value {
    static OD: std::sync::OnceLock<Value> = std::sync::OnceLock::new();
    OD.get_or_init(|| golden()["odCraft"].clone())
}

/// Files under a directory (`name`, `content`).
fn write_files(dir: &std::path::Path, files: &Value) {
    for f in files.as_array().into_iter().flatten() {
        let path = dir.join(f["name"].as_str().expect("name"));
        std::fs::create_dir_all(path.parent().expect("parent")).expect("mkdir");
        std::fs::write(&path, f["content"].as_str().expect("content")).expect("write");
    }
}

fn signals_value(s: &intent::Signals) -> Value {
    serde_json::from_str(&s.json()).expect("signals JSON")
}

fn servers_value(list: &[mcp::Server]) -> Value {
    Value::Array(
        list.iter()
            .map(|s| serde_json::json!({ "id": s.id, "label": s.label }))
            .collect(),
    )
}

/// The turn's data directory as the golden wrote it (whole-second mtimes).
fn data_dir(files: &Value) -> tempfile::TempDir {
    let dir = tempfile::tempdir().expect("a data directory");
    for f in files.as_array().into_iter().flatten() {
        let path = dir.path().join(f["path"].as_str().expect("path"));
        std::fs::create_dir_all(path.parent().expect("parent")).expect("mkdir");
        std::fs::write(&path, f["content"].as_str().expect("content")).expect("write");
        if let Some(ms) = f["mtimeMs"].as_u64() {
            std::fs::File::options()
                .write(true)
                .open(&path)
                .and_then(|file| {
                    file.set_modified(std::time::UNIX_EPOCH + std::time::Duration::from_millis(ms))
                })
                .expect("mtime");
        }
    }
    dir
}

/// The latch on a conversations table holding the stored record (or no row).
fn latch(signals: &Value, fresh: intent::Signals) -> (intent::Signals, Option<String>) {
    let db = rusqlite::Connection::open_in_memory().expect("db");
    db.execute_batch("CREATE TABLE conversations (id TEXT PRIMARY KEY, intent_signals_json)")
        .expect("table");
    if signals["noRow"].as_bool() != Some(true) {
        db.execute(
            "INSERT INTO conversations (id, intent_signals_json) VALUES (?1, ?2)",
            rusqlite::params![CONVERSATION, signals["stored"].as_str()],
        )
        .expect("row");
    }
    let latched = intent::latch(&db, CONVERSATION, fresh).expect("latch");
    let after = db
        .query_row(
            "SELECT intent_signals_json FROM conversations WHERE id = ?1",
            [CONVERSATION],
            |r| r.get::<_, Option<String>>(0),
        )
        .ok()
        .flatten();
    (latched, after)
}

/// The turn's derivations, each checked against what the daemon derived (`record`). OD-B20: a project
/// with metadata (an OD Next case) asks for the craft its kind asks for.
pub(super) fn derive(name: &str, i: &Value, record: &Value) -> Derived {
    let s = |key: &str| i[key].as_str().unwrap_or_default();
    let texts = [
        intent::user_authored(s("message")),
        intent::user_authored(s("currentPrompt")),
    ];
    assert_eq!(
        serde_json::json!(texts),
        record["userTexts"],
        "{name}: user texts"
    );
    let fresh = intent::fresh(s("message"), s("currentPrompt"));
    assert_eq!(
        signals_value(&fresh),
        record["fresh"],
        "{name}: fresh signals"
    );
    let (signals, after) = latch(&i["signals"], fresh);
    assert_eq!(
        signals_value(&signals),
        record["signals"],
        "{name}: latched signals"
    );
    assert_eq!(
        after.as_deref(),
        record["storedAfter"].as_str(),
        "{name}: stored signals"
    );
    let dir = data_dir(&i["data"]);
    let craft_dir = dir.path().join("craft");
    std::fs::create_dir_all(&craft_dir).expect("craft dir");
    write_files(
        &craft_dir,
        if i["craft"].is_array() {
            &i["craft"]
        } else {
            od_craft()
        },
    );
    let requested = craft::requirements(&craft::Requirements {
        metadata_kind: i["metadata"]["kind"].as_str(),
        freeform_deck_signal: signals.deck,
        ..craft::Requirements::default()
    });
    assert_eq!(
        serde_json::json!(requested),
        record["craft"]["requested"],
        "{name}: craft requested"
    );
    let craft = craft::load(&craft_dir, &requested);
    assert_eq!(
        craft.as_ref().map(|c| c.body.as_str()),
        record["craft"]["body"].as_str(),
        "{name}: craft body"
    );
    assert_eq!(
        craft.as_ref().map(|c| serde_json::json!(c.sections)),
        (!record["craft"]["sections"].is_null()).then(|| record["craft"]["sections"].clone()),
        "{name}: craft sections"
    );
    let cfg = memory::config(dir.path());
    assert_eq!(
        serde_json::json!({
            "enabled": cfg.enabled,
            "chatExtractionEnabled": cfg.chat_extraction,
            "profile": cfg.profile,
            "rewrite": cfg.rewrite,
            "verify": cfg.verify,
        }),
        record["memoryConfig"],
        "{name}: memory config"
    );
    let memory = memory::read(dir.path()).expect("memory");
    assert_eq!(
        memory.body,
        record["memoryBody"].as_str().unwrap_or_default(),
        "{name}: memory"
    );
    let now = i["nowMs"].as_f64().expect("nowMs");
    let mcp = mcp::servers(dir.path(), now, false).expect("MCP servers");
    assert_eq!(
        servers_value(&mcp.enabled),
        record["mcp"]["enabled"],
        "{name}: enabled MCP"
    );
    assert_eq!(
        servers_value(&mcp.connected),
        record["mcp"]["connected"],
        "{name}: connected MCP"
    );
    assert_eq!(
        mcp::claude_mcp_json(&mcp).as_deref(),
        record["mcpJson"].as_str(),
        "{name}: .mcp.json"
    );
    Derived {
        signals,
        memory,
        mcp,
        craft,
    }
}

/// OD-B19: a turn the daemon would refresh an MCP token for is refused; the others derive as recorded.
#[test]
fn derivations_alone_are_the_daemons() {
    let golden = golden();
    let list = golden["derivations"].as_array().expect("derivations");
    assert!(list.len() >= 9);
    let (mut refused, mut written, mut unlinked) = (0, 0, 0);
    for d in list {
        let (name, i, record) = (
            d["name"].as_str().unwrap_or_default(),
            &d["input"],
            &d["derived"],
        );
        let dir = data_dir(&i["data"]);
        let got = mcp::servers(dir.path(), i["nowMs"].as_f64().expect("nowMs"), false);
        if record["mcp"]["refused"].as_bool() == Some(true) {
            refused += 1;
            assert!(got.is_err(), "{name}: refused");
        } else {
            let got = got.expect("MCP servers");
            assert_eq!(
                servers_value(&got.connected),
                record["mcp"]["connected"],
                "{name}"
            );
            let file = mcp::claude_mcp_json(&got);
            assert_eq!(
                file.as_deref(),
                record["mcpJson"].as_str(),
                "{name}: .mcp.json"
            );
            if file.is_some() {
                written += 1;
            } else {
                unlinked += 1;
            }
        }
    }
    assert!(
        refused >= 1 && written >= 5 && unlinked >= 2,
        "{refused} {written} {unlinked}"
    );
}

/// OD-B19: a URL is written as `new URL(url).toString()` writes it, dropped when it is not http(s),
/// and refused when this port would have to guess.
#[test]
fn mcp_urls_are_the_daemons_or_refused() {
    let ok = |u: &str| mcp::http_url(u).expect(u);
    assert_eq!(
        ok("HTTP://Yard.Example:80").as_deref(),
        Some("http://yard.example/")
    );
    assert_eq!(ok("ftp://yard.example/"), None);
    assert_eq!(ok("not a url"), None);
    for unsure in [
        "http:yard.example",
        "https://[::1]/",
        "https://user@yard.example/",
        "https://yard.example/a/../b",
        "https://yard.example/a b",
        "https://010.0.0.1/",
        "https://yard.example:99999/",
        "https://xn--yard.example/",
    ] {
        assert!(mcp::http_url(unsure).is_err(), "{unsure}");
    }
}

/// OD-B19: `.mcp.json` goes only into a directory under the projects root.
#[test]
fn mcp_json_is_written_only_under_the_projects_root() {
    let sep = std::path::MAIN_SEPARATOR;
    let root = format!("{sep}data{sep}projects");
    assert!(mcp::managed_project_cwd(
        &format!("{root}{sep}meranti"),
        &root
    ));
    assert!(!mcp::managed_project_cwd(&root, &root));
    assert!(!mcp::managed_project_cwd(
        &format!("{root}-other{sep}x"),
        &root
    ));
    assert!(!mcp::managed_project_cwd("", &root));
    assert!(!mcp::managed_project_cwd(&format!("{root}{sep}x"), ""));
}

/// OD-B19: craft.ts alone: the sections a run asks for and what loading them gives.
#[test]
fn craft_is_the_daemons() {
    let golden = golden();
    let strs = |v: &Value| -> Vec<String> {
        v.as_array()
            .into_iter()
            .flatten()
            .filter_map(|x| x.as_str().map(str::to_owned))
            .collect()
    };
    let resolves = golden["craftResolves"].as_array().expect("craftResolves");
    assert!(resolves.len() >= 8);
    for case in resolves {
        let i = &case["input"];
        let (modes, requires, applies, exempt) = (
            strs(&i["skillModes"]),
            strs(&i["skillRequires"]),
            strs(&i["designSystemApplies"]),
            strs(&i["designSystemExemptions"]),
        );
        fn refs(v: &[String]) -> Vec<&str> {
            v.iter().map(String::as_str).collect()
        }
        let (modes, requires, applies, exempt) =
            (refs(&modes), refs(&requires), refs(&applies), refs(&exempt));
        let got = craft::requirements(&craft::Requirements {
            web_clone: i["isWebCloneRun"].as_bool().unwrap_or_default(),
            metadata_kind: i["metadataKind"].as_str(),
            skill_modes: &modes,
            freeform_deck_signal: i["freeformDeckSignal"].as_bool().unwrap_or_default(),
            skill_requires: &requires,
            design_system_applies: &applies,
            design_system_exemptions: &exempt,
        });
        assert_eq!(serde_json::json!(got), case["requested"], "{i}");
    }
    let loads = golden["craftLoads"].as_array().expect("craftLoads");
    assert!(loads.len() >= 3);
    for case in loads {
        let dir = tempfile::tempdir().expect("craft dir");
        write_files(dir.path(), &case["files"]);
        let got = craft::load(dir.path(), &strs(&case["requested"]));
        let want = &case["loaded"];
        assert_eq!(
            got.as_ref().map_or("", |c| c.body.as_str()),
            want["body"].as_str().unwrap_or_default(),
            "{}",
            case["requested"]
        );
        assert_eq!(
            serde_json::json!(got.map(|c| c.sections).unwrap_or_default()),
            want["sections"]
        );
    }
}

/// OD-B19: the exact detectors agree with the daemon on every recorded text.
#[test]
fn the_intent_detectors_are_the_daemons() {
    let golden = golden();
    for s in golden["signals"].as_array().expect("signals") {
        let text = s["text"].as_str().unwrap_or_default();
        let user = intent::user_authored(text);
        let got = intent::detect(&[&user, &user]);
        let want = serde_json::json!({
            "deck": s["deck"], "media": s["media"], "platform": s["platform"], "devicePlatform": s["devicePlatform"],
        });
        assert_eq!(signals_value(&got), want, "signals of {text:?}");
    }
}

/// OD-B19: what this port does not read the way the daemon would is refused, never guessed.
#[test]
fn unsure_inputs_are_refused() {
    let dir = data_dir(&serde_json::json!([
        { "path": "memory/MEMORY.md", "content": "- [A](user_a.md)\n" },
        { "path": "memory/user_a.md", "content": "---\nname: A\ntags:\n  - x\n---\nbody" },
        { "path": "mcp-config.json", "content": "{\"servers\":[{\"id\":\"a\",\"transport\":\"http\",\"url\":\"https://user@host.example/\"}]}" },
    ]));
    assert!(memory::read(dir.path()).is_err());
    assert!(mcp::servers(dir.path(), 0.0, false).is_err());
    assert_eq!(
        mcp::servers(dir.path(), 0.0, true),
        Ok(mcp::Servers::default())
    );
}

/// A golden case's `taskList` (the whole snapshot an earlier turn declared), if any.
fn task_list(value: &Value) -> Vec<RecalledTodo> {
    value
        .as_array()
        .into_iter()
        .flatten()
        .map(|t| RecalledTodo {
            content: t["content"].as_str().unwrap_or_default().to_owned(),
            status: t["status"].as_str().unwrap_or_default().to_owned(),
        })
        .collect()
}

/// OD-B17 (card 4d): the latest task list of a reply's events, the plan recalled and its block.
#[test]
fn the_task_list_recall_is_the_daemons() {
    let golden = golden();
    let recalls = golden["todoRecalls"].as_array().expect("todoRecalls");
    assert!(recalls.len() >= 15, "{} recall cases", recalls.len());
    let mut blocks = 0;
    for (n, case) in recalls.iter().enumerate() {
        let events = Js::parse(&case["events"].to_string()).expect("events");
        let input = todo_recall::latest_todo_write_input(&events);
        let expected_input = Js::parse(&case["input"].to_string()).expect("input");
        assert_eq!(
            input.clone().unwrap_or(Js::Null).to_value(),
            expected_input.to_value(),
            "case {n}: latest input"
        );
        let recalled = todo_recall::recalled_todos(input.as_ref());
        assert_eq!(recalled, task_list(&case["recalled"]), "case {n}: recalled");
        let rendered = todo_recall::render(&recalled);
        blocks += usize::from(rendered.is_some());
        assert_eq!(
            rendered.as_deref(),
            case["rendered"].as_str(),
            "case {n}: rendered"
        );
    }
    assert!(blocks >= 5, "{blocks} rendered blocks");
}

#[test]
fn redaction_is_the_daemons_on_every_recorded_text() {
    let golden = golden();
    let redactions = golden["redactions"].as_array().expect("redactions");
    assert!(redactions.len() >= 50);
    for pair in redactions {
        let (text, want) = (
            pair[0].as_str().unwrap_or_default(),
            pair[1].as_str().unwrap_or_default(),
        );
        assert_eq!(redact::redact_prompt_text(text), want, "redacting {text:?}");
    }
}

#[test]
fn the_tool_token_changes_one_line_only() {
    let with = runtime_tool_prompt("http://127.0.0.1:9422", true);
    let without = runtime_tool_prompt("http://127.0.0.1:9422", false);
    let differ = with
        .lines()
        .zip(without.lines())
        .filter(|(a, b)| a != b)
        .count();
    assert_eq!((with.lines().count(), differ), (without.lines().count(), 1));
    assert!(without.contains("`OD_TOOL_TOKEN` is not available"));
}

#[test]
fn od_next_form_overrides_are_the_daemons() {
    // OD-B20: the golden's OD Next form cases compare the whole bundle; this pins the id rules.
    use super::od_next::form_override;
    assert!(
        form_override("[form answers — Discovery]\n- a: b")
            .contains("the discovery form. Apply them")
    );
    assert!(form_override("[form answers: crew]").contains("the crew form. Treat them"));
    assert!(form_override("  [Form Answers]").contains("the form form."));
    assert!(form_override("Make a gate log page").is_empty());
}
