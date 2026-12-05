//! OD-B21 (card A4): the daemon's freeze, comment normaliser and reference list as oracle
//! (`golden/task_inputs.json`, tools/parity/task-inputs-golden.mjs).

use std::path::Path;

use base64::Engine as _;
use serde_json::Value;

use super::task_inputs::{TaskInputs, resolve};
use crate::runs::js::Js;

const GOLDEN: &str = include_str!("golden/task_inputs.json");

fn golden() -> Value {
    serde_json::from_str(GOLDEN).expect("golden/task_inputs.json")
}

fn materialize(dir: &Path, files: &Value) {
    for f in files.as_array().into_iter().flatten() {
        let path = dir.join(f["path"].as_str().expect("path"));
        std::fs::create_dir_all(path.parent().expect("parent")).expect("mkdir");
        if f["dir"].as_bool() == Some(true) {
            std::fs::create_dir_all(&path).expect("dir");
        } else if let Some(target) = f["link"].as_str() {
            #[cfg(unix)]
            std::os::unix::fs::symlink(target, &path).expect("symlink");
        } else if let Some(n) = f["fill"].as_u64() {
            std::fs::write(&path, vec![0x6d; usize::try_from(n).expect("size")]).expect("fill");
        } else {
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(f["b64"].as_str().expect("b64"))
                .expect("base64");
            std::fs::write(&path, bytes).expect("write");
        }
    }
}

fn sha(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    format!("{:x}", Sha256::digest(bytes))
}

#[cfg(unix)]
fn mode(path: &Path) -> String {
    use std::os::unix::fs::PermissionsExt;
    format!(
        "{:o}",
        std::fs::metadata(path).expect("mode").permissions().mode() & 0o777
    )
}

#[cfg(unix)]
fn mkdir_700(path: &Path) {
    use std::os::unix::fs::DirBuilderExt;
    std::fs::DirBuilder::new()
        .mode(0o700)
        .create(path)
        .expect("mkdir");
}

#[cfg(unix)]
#[test]
fn every_freeze_is_the_daemons() {
    let golden = golden();
    // The create's own task configuration (its keys in the daemon's order), checked against the
    // recorded one.
    let configuration = crate::runs::od_next_create::task_configuration("discovery", None, None)
        .expect("configuration");
    assert_eq!(
        crate::runs::od_next_create::canonical(&configuration).stringify(),
        crate::runs::od_next_create::canonical(
            &Js::parse(&golden["configuration"].to_string()).expect("configuration")
        )
        .stringify()
    );
    let cases = golden["freeze"].as_array().expect("freeze");
    assert!(cases.len() >= 20, "{} cases", cases.len());
    let (mut taken, mut refused) = (0, 0);
    for case in cases {
        let name = case["name"].as_str().unwrap_or_default();
        let c = &case["case"];
        let expect = &case["expect"];
        let base = tempfile::tempdir().expect("base");
        let project = base.path().join("project");
        std::fs::create_dir_all(&project).expect("project");
        materialize(&project, &c["files"]);
        materialize(&base.path().join("outside"), &c["outside"]);
        let snapshots = base.path().join("od-next-task-inputs");
        std::fs::create_dir_all(&snapshots).expect("snapshots");
        let mut chain = vec![c];
        while let Some(prior) = chain.last().map(|s| &s["prior"]).filter(|p| !p.is_null()) {
            chain.push(prior);
        }
        chain.reverse();
        let mut inherited = Vec::new();
        let root = project.to_string_lossy().into_owned();
        for (i, step) in chain.iter().enumerate() {
            let last = i + 1 == chain.len();
            let attachments: Vec<String> = step["attachments"]
                .as_array()
                .expect("attachments")
                .iter()
                .map(|a| a.as_str().expect("a").replace("@ROOT@", &root))
                .collect();
            let count = usize::try_from(step["commentCount"].as_u64().unwrap_or(0)).expect("count");
            let frozen = TaskInputs::freeze(&project, &attachments, &inherited, count);
            let inputs = match frozen {
                Err(why) => {
                    assert!(last, "{name}: a prior step failed: {why}");
                    assert!(
                        !expect["error"].is_null(),
                        "{name}: refused ({why}), the daemon froze it"
                    );
                    refused += 1;
                    break;
                }
                Ok(inputs) => {
                    assert!(
                        expect["error"].is_null() || !last,
                        "{name}: frozen, the daemon refused it"
                    );
                    inputs
                }
            };
            let task = format!("odnext_{:032}", i + 1);
            let dir = snapshots.join(&task);
            mkdir_700(&dir);
            mkdir_700(&dir.join("attachments"));
            inputs.write_files(&dir).expect("write");
            let manifest = inputs.manifest(&task, &configuration);
            {
                use std::io::Write as _;
                use std::os::unix::fs::OpenOptionsExt;
                let mut f = std::fs::OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .mode(0o400)
                    .open(dir.join("manifest.json"))
                    .expect("manifest");
                f.write_all(manifest.as_bytes()).expect("manifest");
            }
            if last {
                taken += 1;
                assert_eq!(
                    manifest,
                    expect["manifest"].as_str().expect("manifest"),
                    "{name}: manifest"
                );
                assert_eq!(
                    inputs.attachment_facts(),
                    expect["attachmentFacts"].as_str().unwrap_or_default(),
                    "{name}: attachment facts"
                );
                assert_eq!(
                    inputs.workspace_facts(),
                    expect["workspaceFacts"].as_str().unwrap_or_default(),
                    "{name}: workspace facts"
                );
                let refs: Vec<Value> = inputs.references().into_iter().map(Value::String).collect();
                assert_eq!(
                    Value::Array(refs),
                    expect["references"],
                    "{name}: references"
                );
                let mut names: Vec<String> = std::fs::read_dir(dir.join("attachments"))
                    .expect("ls")
                    .map(|e| e.expect("entry").file_name().to_string_lossy().into_owned())
                    .collect();
                names.sort();
                let files: Vec<Value> = names
                    .iter()
                    .map(|n| {
                        let p = dir.join("attachments").join(n);
                        serde_json::json!({ "name": n, "mode": mode(&p), "sha256": sha(&std::fs::read(&p).expect("read")) })
                    })
                    .collect();
                assert_eq!(Value::Array(files), expect["files"], "{name}: frozen files");
                assert_eq!(
                    mode(&dir),
                    expect["modes"]["snapshot"].as_str().expect("m"),
                    "{name}"
                );
                assert_eq!(
                    mode(&dir.join("attachments")),
                    expect["modes"]["attachments"].as_str().expect("m"),
                    "{name}"
                );
                assert_eq!(
                    mode(&dir.join("manifest.json")),
                    expect["modes"]["manifest"].as_str().expect("m"),
                    "{name}"
                );
            } else {
                inherited = TaskInputs::load(&snapshots, &task, &sha(manifest.as_bytes()))
                    .expect("load")
                    .into_iter()
                    .map(|(_, f)| f)
                    .collect();
            }
        }
        // Owner-writable again, so the temporary folder can go.
        let _ = std::process::Command::new("chmod")
            .args(["-R", "u+w"])
            .arg(base.path())
            .status();
    }
    assert!(
        taken >= 10 && refused >= 8,
        "taken {taken}, refused {refused}"
    );
}

#[test]
fn every_comment_normalises_and_states_as_the_daemons() {
    let golden = golden();
    for case in golden["comments"].as_array().expect("comments") {
        let name = case["name"].as_str().unwrap_or_default();
        let raw = Js::parse(&case["comments"].to_string()).expect("comments");
        match super::references::normalize_comments(&raw) {
            Ok(normalized) => {
                assert_eq!(
                    case["ported"],
                    Value::Bool(true),
                    "{name}: taken, not ported"
                );
                assert_eq!(
                    Js::Arr(normalized.clone()).stringify(),
                    case["normalized"].as_str().expect("n"),
                    "{name}"
                );
                assert_eq!(
                    super::references::comment_hint(&normalized),
                    case["hint"].as_str().expect("h"),
                    "{name}: hint"
                );
            }
            Err(why) => assert_eq!(
                case["ported"],
                Value::Bool(false),
                "{name}: refused ({why})"
            ),
        }
    }
}

#[test]
fn every_reference_list_is_the_daemons() {
    let golden = golden();
    for case in golden["references"].as_array().expect("references") {
        let name = case["name"].as_str().unwrap_or_default();
        let base = tempfile::tempdir().expect("base");
        let project = base.path().join("project");
        std::fs::create_dir_all(&project).expect("project");
        materialize(&project, &case["files"]);
        let root = resolve("/", &project.to_string_lossy());
        let attachments: Vec<String> = case["attachments"]
            .as_array()
            .expect("a")
            .iter()
            .map(|a| a.as_str().expect("a").replace("@ROOT@", &root))
            .collect();
        let safe: Vec<String> = super::references::safe_project_attachments(&project, &attachments)
            .into_iter()
            .map(|a| a.replace(&root, "@ROOT@"))
            .collect();
        let expected: Vec<String> = case["safe"]
            .as_array()
            .expect("s")
            .iter()
            .map(|v| v.as_str().expect("s").to_owned())
            .collect();
        assert_eq!(safe, expected, "{name}");
        assert_eq!(
            super::references::project_attachment_hint(&safe),
            case["hint"].as_str().expect("h"),
            "{name}: hint"
        );
    }
}
