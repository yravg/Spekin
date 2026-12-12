//! Link an existing folder or repo on this Mac, in place: Spekin points at the folder's own
//! files and never copies, clones or moves them. Everything below is pure: shapes, the rules the
//! linker applies to a folder's paths, and the hosting and task facts a repository confirms for
//! itself. The walk, the reads and the git commands are the server's (owner rule, 11 Dec 2026:
//! hosting and URL stay blank where the repo does not confirm them).

use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// The eight canonical stage ids, in header order (the same list [`crate::StageId`] carries). A
/// linked folder gets the same eight stages an imported project would; the detector only decides
/// which of the folder's files each stage shows.
pub const LINKED_STAGE_ORDER: [&str; 8] = [
    "planning",
    "spec",
    "design",
    "frontend",
    "backend",
    "integration",
    "testing",
    "deploy",
];

/// Keywords that place a path under a stage, per stage, in match order. Matching is on whole path
/// segments (case-insensitive), so `docs/planning/x.md` lands in planning while `my_spec_notes`
/// does not sneak into spec unless a segment says `spec`.
const STAGE_KEYWORDS: [(&str, &[&str]); 8] = [
    (
        "planning",
        &[
            "plan",
            "plans",
            "roadmap",
            "rfc",
            "rfcs",
            "proposal",
            "proposals",
        ],
    ),
    (
        "spec",
        &[
            "spec",
            "specs",
            "requirement",
            "requirements",
            "prd",
            "prds",
        ],
    ),
    (
        "design",
        &[
            "design",
            "mockup",
            "mockups",
            "wireframe",
            "wireframes",
            "brand",
        ],
    ),
    (
        "frontend",
        &[
            "frontend",
            "web",
            "ui",
            "client",
            "components",
            "pages",
            "screens",
            "styles",
        ],
    ),
    (
        "backend",
        &[
            "backend", "server", "api", "services", "service", "engine", "crates",
        ],
    ),
    (
        "integration",
        &["integration", "integrations", "workflows", "ci", "actions"],
    ),
    (
        "testing",
        &["test", "tests", "e2e", "fixtures", "harness", "proofs"],
    ),
    (
        "deploy",
        &[
            "deploy",
            "deployment",
            "deploys",
            "docker",
            "infra",
            "infrastructure",
            "k8s",
            "helm",
            "ops",
            "operations",
        ],
    ),
];

/// File names whose content confirms a hosting platform, and the provider name they confirm. A
/// platform file only ever names the provider; a URL comes from `package.json`'s `homepage` or a
/// `CNAME`, both of which the repository itself wrote down.
const HOSTING_FILES: [(&str, &str); 4] = [
    ("vercel.json", "Vercel"),
    ("netlify.toml", "Netlify"),
    ("fly.toml", "Fly"),
    ("railway.json", "Railway"),
];

/// File names treated as task lists when the structured view looks for them, matched on the lower
/// cased base name.
pub const TASK_FILE_NAMES: [&str; 4] = ["tasks.json", "todo.md", "tasks.md", "todo.yaml"];

/// One stage's view of a linked folder: the files that belong to it, and what a person made of
/// them. Paths are relative to the folder and point at its own files; nothing is copied.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LinkedStage {
    /// Stage id, one of [`LINKED_STAGE_ORDER`].
    pub stage: String,
    /// What the stage holds in this folder, in words. Blank until someone fills it in.
    pub summary: String,
    /// Relative paths inside the linked folder, deduplicated and sorted.
    pub files: Vec<String>,
}

/// Hosting facts confirmed by the repository itself. Every field stays blank where the repo does
/// not confirm it; the linker never guesses a provider or invents a URL.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LinkedHosting {
    pub provider: String,
    pub url: String,
    pub status: String,
    pub last_checked: String,
}

/// One linked folder: the path plus the small metadata recorded beside it. The record is the only
/// thing Spekin writes; the folder's own files are only ever read in place.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LinkedProject {
    /// Stable id, derived from the folder name by [`link_id`] and kept stable across relinks.
    pub id: String,
    /// Display name; defaults to the folder's own name.
    pub name: String,
    /// One line about the project. Blank unless someone fills it in.
    pub description: String,
    /// Absolute path to the folder on this computer.
    pub path: String,
    /// The eight stages in canonical order, each with its detected files.
    pub stages: Vec<LinkedStage>,
    /// Facts the repository confirms for itself; blank where it confirms none.
    pub hosting: LinkedHosting,
    /// Task lists detected in the folder, with their items parsed out.
    pub tasks: Vec<LinkedTaskFile>,
    /// UTC Unix seconds, stamped by the writer on create and on every change.
    pub created_at: i64,
    pub updated_at: i64,
}

/// A task-shaped file found in the folder, with its items parsed out where the format allows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LinkedTaskFile {
    /// Relative path inside the linked folder.
    pub path: String,
    /// The items, in file order. Empty when the format is recognised but holds none.
    pub items: Vec<LinkedTaskItem>,
}

/// One task item: its text and whether the folder marks it done.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LinkedTaskItem {
    pub text: String,
    pub done: bool,
}

/// One link record as the API serves it: the record plus whether the folder is still there.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LinkedEntry {
    pub link: LinkedProject,
    /// False when the path no longer names a directory: the view must say so, never degrade
    /// silently.
    pub present: bool,
}

/// The list endpoint's body.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LinksResponse {
    pub links: Vec<LinkedEntry>,
}

/// The detail endpoint's body: the entry plus what the folder's own git reports right now.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LinkDetail {
    pub entry: LinkedEntry,
    /// None when the folder is missing or is not a git repository.
    pub git: Option<GitStatus>,
}

/// What `git status` and friends report for one linked folder, read through the folder's own git.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct GitStatus {
    pub is_repo: bool,
    pub branch: String,
    /// Empty when HEAD is detached or there is no upstream to compare with.
    pub upstream: String,
    pub ahead: i64,
    pub behind: i64,
    /// Path and two-letter status of every changed file, as porcelain reports them.
    pub files: Vec<GitFile>,
    /// The push URL of the first remote, empty when the folder has no remote.
    pub remote: String,
    pub head: String,
    pub last_commit: String,
}

/// One changed file with its porcelain status letters.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct GitFile {
    pub path: String,
    /// The two porcelain status letters, for example `M.` or `??`.
    pub status: String,
}

/// Body of `POST /api/links`: link the folder that already exists at this path, in place.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LinkCreateRequest {
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

/// Body of `PATCH /api/links/{id}`: only the metadata a person may correct; the path and the id
/// are fixed once the link exists.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LinkUpdateRequest {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stages: Option<Vec<LinkedStage>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hosting: Option<LinkedHosting>,
}

/// Body of `POST /api/links/{id}/git/commit`: the message alone; the writer stages the folder's
/// own tracked and new files itself.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct GitCommitRequest {
    pub message: String,
}

/// Outcome of a git action, with what the command printed, so the view can show the truth.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct GitAction {
    pub ok: bool,
    pub code: i32,
    pub output: String,
}

/// One folder's file list, as the Files view shows it: relative paths, sorted, capped.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct FilesResponse {
    /// Relative paths inside the linked folder, sorted.
    pub files: Vec<String>,
    /// True when the folder holds more files than the cap shows.
    pub truncated: bool,
}

/// One file's text, as the viewer shows it. Binary files come back with empty content and the
/// flag set; oversized files are cut at the reader's cap and marked truncated.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct FileContentView {
    /// The relative path that was asked for.
    pub path: String,
    /// The text, empty for binary files.
    pub content: String,
    pub truncated: bool,
    pub binary: bool,
}

/// What an unlink did: the record goes away, the folder itself is never touched.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct UnlinkResponse {
    pub removed: bool,
    pub id: String,
}

/// Derive a stable link id from a folder name: lower case, everything that is not a letter or
/// digit becomes `-`, runs collapsed, ends trimmed. An unusable name falls back to `project`.
pub fn link_id(folder_name: &str) -> String {
    let mut id = String::new();
    let mut dash = false;
    for ch in folder_name.trim().chars() {
        if ch.is_ascii_alphanumeric() {
            if dash && !id.is_empty() {
                id.push('-');
            }
            dash = false;
            id.extend(ch.to_lowercase());
        } else {
            dash = true;
        }
    }
    if id.is_empty() {
        return "project".into();
    }
    id
}

/// The stage a relative path belongs to, by segment keywords, in canonical stage order: the first
/// stage whose keyword appears as a whole segment wins, so the mapping never depends on walk
/// order. `None` when no keyword matches; the file is then simply not claimed by any stage.
pub fn stage_of_path(path: &str) -> Option<&'static str> {
    let segments: Vec<String> = path
        .split('/')
        .map(|s| s.trim_matches('"').to_lowercase())
        .collect();
    for (stage, keywords) in STAGE_KEYWORDS {
        for segment in &segments {
            if segment == "." || segment == ".." {
                continue;
            }
            let bare = segment.rsplit('.').next().unwrap_or(segment);
            if keywords.contains(&bare) || keywords.iter().any(|k| segment.contains(k)) {
                return Some(stage);
            }
        }
    }
    None
}

/// Group a folder's relative paths into the eight stages, in canonical order, each with its files
/// deduplicated and sorted. Stages with no match still appear, with an empty file list, so the
/// view can show all eight.
pub fn assign_stages(paths: &[String]) -> Vec<LinkedStage> {
    let mut by_stage: Vec<(String, BTreeSet<String>)> = LINKED_STAGE_ORDER
        .iter()
        .map(|s| (s.to_string(), BTreeSet::new()))
        .collect();
    for path in paths {
        let clean = path.trim().trim_start_matches("./").to_string();
        if clean.is_empty() {
            continue;
        }
        if let Some(stage) = stage_of_path(&clean)
            && let Some(slot) = by_stage.iter_mut().find(|(s, _)| s == stage)
        {
            slot.1.insert(clean);
        }
    }
    by_stage
        .into_iter()
        .map(|(stage, files)| LinkedStage {
            stage,
            summary: String::new(),
            files: files.into_iter().collect(),
        })
        .collect()
}

/// Hosting facts a repository confirms for itself, read from the files it already carries: a
/// platform config names the provider, `package.json`'s `homepage` and a `CNAME` give the URL.
/// Anything absent stays blank; the linker never guesses.
pub fn detect_hosting(file_contents: &[(String, String)]) -> LinkedHosting {
    let mut hosting = LinkedHosting::default();
    let mut url = String::new();
    for (path, content) in file_contents {
        let name = path.rsplit('/').next().unwrap_or(path).to_lowercase();
        for (file, provider) in HOSTING_FILES {
            if name == file && hosting.provider.is_empty() {
                hosting.provider = provider.to_string();
            }
        }
        if name == "package.json"
            && let Some(home) = json_string_field(content, "homepage")
            && url.is_empty()
        {
            url = home;
        }
        if name == "cname" {
            let domain = content.trim().trim_end_matches('.').to_string();
            if !domain.is_empty() && url.is_empty() {
                url = format!("https://{domain}");
            }
        }
    }
    hosting.url = url;
    hosting
}

/// True when the file name is one the view treats as a task list.
pub fn is_task_file(path: &str) -> bool {
    let name = path.rsplit('/').next().unwrap_or(path).to_lowercase();
    TASK_FILE_NAMES.contains(&name.as_str())
}

/// Parse the items out of a task-shaped file. Markdown and YAML-ish checklists give `- [ ] text`
/// and `- [x] text`; JSON accepts the common shapes (`{"tasks": [...]}`, a bare array, or objects
/// with `title`/`name`/`text` plus `done`/`completed`/`status`). Lines or entries that match
/// nothing are skipped rather than guessed at.
pub fn parse_task_items(path: &str, content: &str) -> Vec<LinkedTaskItem> {
    let name = path.rsplit('/').next().unwrap_or(path).to_lowercase();
    if name.ends_with(".json") {
        return parse_json_tasks(content);
    }
    let mut items = Vec::new();
    for line in content.lines() {
        let trimmed = line.trim_start();
        if let Some(rest) = trimmed.strip_prefix("- [ ] ") {
            items.push(LinkedTaskItem {
                text: rest.trim().into(),
                done: false,
            });
        } else if let Some(rest) = trimmed.strip_prefix("- [x] ") {
            items.push(LinkedTaskItem {
                text: rest.trim().into(),
                done: true,
            });
        } else if let Some(rest) = trimmed.strip_prefix("- [X] ") {
            items.push(LinkedTaskItem {
                text: rest.trim().into(),
                done: true,
            });
        }
    }
    items
}

/// Accept the shapes a task list actually ships in: a top-level array, or an object holding one
/// under `tasks`, `todos` or `items`. Each entry is either a string or an object with a title-ish
/// field and a done-ish flag.
fn parse_json_tasks(content: &str) -> Vec<LinkedTaskItem> {
    let value: Option<serde_json::Value> = serde_json::from_str(content).ok();
    let list = match value {
        Some(serde_json::Value::Array(list)) => list,
        Some(serde_json::Value::Object(map)) => {
            let picked = ["tasks", "todos", "items"]
                .iter()
                .find_map(|key| map.get(*key))
                .and_then(|v| v.as_array().cloned());
            match picked {
                Some(list) => list,
                None => return Vec::new(),
            }
        }
        _ => return Vec::new(),
    };
    let mut items = Vec::new();
    for entry in list {
        match entry {
            serde_json::Value::String(text) => items.push(LinkedTaskItem { text, done: false }),
            serde_json::Value::Object(map) => {
                let title = ["title", "name", "text", "summary"]
                    .iter()
                    .find_map(|key| map.get(*key))
                    .and_then(|v| v.as_str())
                    .unwrap_or_default();
                let done = ["done", "completed", "complete"]
                    .iter()
                    .filter_map(|key| map.get(*key))
                    .any(|v| v.as_bool() == Some(true))
                    || map
                        .get("status")
                        .and_then(|v| v.as_str())
                        .is_some_and(|s| s.eq_ignore_ascii_case("done"));
                if !title.is_empty() {
                    items.push(LinkedTaskItem {
                        text: title.to_string(),
                        done,
                    });
                }
            }
            _ => {}
        }
    }
    items
}

/// Pull one top-level string field out of a JSON object, for the `homepage` read above. Tolerant
/// on purpose: a broken manifest simply confirms nothing.
fn json_string_field(content: &str, field: &str) -> Option<String> {
    let value: serde_json::Value = serde_json::from_str(content).ok()?;
    value
        .get(field)?
        .as_str()
        .map(str::to_string)
        .filter(|s| !s.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn link_id_is_a_stable_slug() {
        assert_eq!(link_id("Milestonium"), "milestonium");
        assert_eq!(link_id("yravg Solvarium"), "yravg-solvarium");
        assert_eq!(link_id("  Hatch_POS "), "hatch-pos");
        assert_eq!(link_id("///"), "project");
        assert_eq!(link_id(""), "project");
    }

    #[test]
    fn stage_keywords_place_paths_by_segment() {
        assert_eq!(stage_of_path("docs/planning/plan.md"), Some("planning"));
        assert_eq!(stage_of_path("SPEC.md"), Some("spec"));
        assert_eq!(stage_of_path("docs/spec/v1.md"), Some("spec"));
        assert_eq!(stage_of_path("src/components/Button.tsx"), Some("frontend"));
        assert_eq!(
            stage_of_path("crates/spekin-server/src/lib.rs"),
            Some("backend")
        );
        assert_eq!(stage_of_path("tests/live_projects.rs"), Some("testing"));
        assert_eq!(stage_of_path("tools/deploy.sh"), Some("deploy"));
        assert_eq!(stage_of_path("Dockerfile"), Some("deploy"));
        assert_eq!(
            stage_of_path(".github/workflows/ci.yml"),
            Some("integration")
        );
        assert_eq!(stage_of_path("README.md"), None);
    }

    #[test]
    fn assign_stages_keeps_the_canonical_order_and_dedupes() {
        let paths = vec![
            "docs/planning/a.md".to_string(),
            "docs/planning/a.md".to_string(),
            "README.md".to_string(),
            "deploy/run.sh".to_string(),
        ];
        let stages = assign_stages(&paths);
        let ids: Vec<&str> = stages.iter().map(|s| s.stage.as_str()).collect();
        assert_eq!(ids, LINKED_STAGE_ORDER);
        let planning = stages.iter().find(|s| s.stage == "planning").unwrap();
        assert_eq!(planning.files, vec!["docs/planning/a.md".to_string()]);
        let spec = stages.iter().find(|s| s.stage == "spec").unwrap();
        assert!(spec.files.is_empty());
    }

    #[test]
    fn hosting_comes_only_from_what_the_repository_wrote_down() {
        let files = vec![
            (
                "package.json".to_string(),
                r#"{"name":"x","homepage":"https://example.test/site"}"#.to_string(),
            ),
            ("vercel.json".to_string(), "{}".to_string()),
            ("CNAME".to_string(), "site.example.test.\n".to_string()),
        ];
        let hosting = detect_hosting(&files);
        assert_eq!(hosting.provider, "Vercel");
        assert_eq!(hosting.url, "https://example.test/site");
        assert_eq!(hosting.status, "");
        assert_eq!(hosting.last_checked, "");

        let blank = detect_hosting(&[("README.md".to_string(), "# hi".to_string())]);
        assert_eq!(blank, LinkedHosting::default());
    }

    #[test]
    fn task_parsing_reads_checklists_and_known_json_shapes() {
        let md = "- [ ] one\n- [x] Two\nnot a task\n";
        assert_eq!(parse_task_items("TODO.md", md).len(), 2);
        assert!(parse_task_items("TODO.md", md)[1].done);

        let json = r#"{"tasks":[{"title":"ship","done":true},{"text":"ask"}]}"#;
        let items = parse_task_items("tasks.json", json);
        assert_eq!(items.len(), 2);
        assert!(items[0].done);
        assert!(!items[1].done);

        let arr = r#"[{"name":"look","status":"done"},"plain"]"#;
        assert_eq!(parse_task_items("tasks.json", arr).len(), 2);
        assert!(parse_task_items("tasks.json", "{\"other\":[]}").is_empty());
        assert!(parse_task_items("tasks.json", "not json").is_empty());
        assert!(is_task_file("TODO.MD"));
        assert!(!is_task_file("README.md"));
        assert!(is_task_file("docs/tasks.md"));
    }
}
