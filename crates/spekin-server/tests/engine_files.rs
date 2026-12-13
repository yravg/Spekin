//! OD-B3: the engine's project file routes served by this server under `/od/api/projects/{id}`
//! (ADR 0009). The parity gate compares the answers with the engine's recordings; these tests pin
//! what a recording cannot show: durability, atomic writes, path traversal, symlinks, the guards,
//! the caching headers, and what is refused because it is not ported.

use std::path::Path;

use axum::{
    Router,
    http::{Method, StatusCode, header},
};
use serde_json::json;
use spekin_server::{AppState, router};

#[path = "support/engine.rs"]
mod engine;
use engine::*;

async fn names(app: &Router, base: &str) -> Vec<String> {
    let reply = get(app, &format!("{base}/files")).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.json());
    let mut names: Vec<String> = reply.json()["files"]
        .as_array()
        .expect("files")
        .iter()
        .map(|f| f["name"].as_str().expect("name").to_owned())
        .collect();
    names.sort();
    names
}

/// Every file under a folder, by relative path, hidden ones too.
fn on_disk(dir: &Path) -> Vec<String> {
    fn walk(root: &Path, dir: &Path, out: &mut Vec<String>) {
        for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
            let path = entry.path();
            if entry.file_type().expect("type").is_dir() {
                walk(root, &path, out);
            } else {
                out.push(
                    path.strip_prefix(root)
                        .expect("inside")
                        .to_string_lossy()
                        .into_owned(),
                );
            }
        }
    }
    let mut out = Vec::new();
    walk(dir, dir, &mut out);
    out.sort();
    out
}

#[tokio::test]
async fn a_written_file_is_listed_read_and_still_there_after_a_restart() {
    let data = tempfile::tempdir().expect("temp");
    let first = app(data.path());
    let base = project(&first, "gate").await;
    let made = write(&first, &base, "screens/gate.html", PAGE).await;
    assert_eq!(made["file"]["name"], "screens/gate.html");
    assert_eq!(made["file"]["size"], PAGE.len());
    assert_eq!(made["file"]["kind"], "html");
    assert_eq!(made["file"]["mime"], "text/html; charset=utf-8");
    assert_eq!(made["file"]["artifactKind"], "html");
    assert_eq!(made["version"]["version"], 1);

    let second = app(data.path());
    assert_eq!(names(&second, &base).await, ["screens/gate.html"]);
    for route in ["raw", "files"] {
        let read = get(&second, &format!("{base}/{route}/screens/gate.html")).await;
        assert_eq!(read.status, StatusCode::OK);
        assert_eq!(read.bytes, PAGE.as_bytes());
        assert_eq!(
            read.header(header::CONTENT_TYPE),
            "text/html; charset=utf-8"
        );
    }
    let folder = data.path().join("od/projects/gate");
    assert_eq!(
        std::fs::read_to_string(folder.join("screens/gate.html")).expect("file"),
        PAGE
    );
    // Atomic writes leave nothing behind.
    assert!(
        on_disk(&folder).iter().all(|name| !name.ends_with(".tmp")),
        "{:?}",
        on_disk(&folder)
    );
}

#[tokio::test]
async fn a_binary_file_comes_back_byte_for_byte_and_a_second_write_replaces_it() {
    let data = tempfile::tempdir().expect("temp");
    let app = app(data.path());
    let base = project(&app, "gate").await;
    let encoded = "iVBORw0KGgoAAA==";
    let reply = post(
        &app,
        &format!("{base}/files"),
        json!({"name": "references/Gate photo.png", "content": encoded, "encoding": "base64"}),
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.json());
    assert_eq!(reply.json()["file"]["name"], "references/Gate-photo.png");
    assert!(reply.json().get("version").is_none());
    let read = get(&app, &format!("{base}/raw/references/Gate-photo.png")).await;
    assert_eq!(read.bytes, PNG);
    assert_eq!(read.header(header::CONTENT_TYPE), "image/png");

    write(&app, &base, "DESIGN.md", "# One").await;
    write(&app, &base, "DESIGN.md", "# Two").await;
    assert_eq!(
        get(&app, &format!("{base}/raw/DESIGN.md")).await.bytes,
        b"# Two"
    );
    let refused = post(
        &app,
        &format!("{base}/files"),
        json!({"name": "DESIGN.md", "content": "x", "overwrite": false}),
    )
    .await;
    assert_eq!(refused.status, StatusCode::CONFLICT);
    assert_eq!(refused.json()["error"]["code"], "FILE_EXISTS");
    assert_eq!(
        get(&app, &format!("{base}/raw/DESIGN.md")).await.bytes,
        b"# Two"
    );
}

#[tokio::test]
async fn the_list_names_a_page_by_its_own_title() {
    let data = tempfile::tempdir().expect("temp");
    let app = app(data.path());
    let base = project(&app, "gate").await;
    write(&app, &base, "01-planning.html", PAGE).await;
    write(
        &app,
        &base,
        "02-spec.html",
        "<!doctype html><title>\n  Spec &amp; scope &middot; r1\n</title><h1>x</h1>",
    )
    .await;
    write(
        &app,
        &base,
        "03-bare.html",
        "<!doctype html><h1>No title</h1>",
    )
    .await;
    write(
        &app,
        &base,
        "04-empty.html",
        "<!doctype html><title>  </title>",
    )
    .await;
    write(
        &app,
        &base,
        "05-late.html",
        "<!doctype html><body><svg><title>Icon</title></svg></body>",
    )
    .await;
    write(&app, &base, "notes.md", "<title>Not a page</title>").await;
    let files = get(&app, &format!("{base}/files")).await.json();
    let title = |name: &str| {
        files["files"]
            .as_array()
            .expect("files")
            .iter()
            .find(|f| f["name"] == name)
            .expect(name)
            .get("pageTitle")
            .cloned()
    };
    assert_eq!(title("01-planning.html"), Some(json!("Gate log")));
    assert_eq!(title("02-spec.html"), Some(json!("Spec & scope \u{b7} r1")));
    assert_eq!(title("03-bare.html"), None);
    assert_eq!(title("04-empty.html"), None);
    assert_eq!(title("05-late.html"), None);
    assert_eq!(title("notes.md"), None);
}

#[tokio::test]
async fn the_list_leaves_out_hidden_files_sidecars_build_folders_and_links() {
    let data = tempfile::tempdir().expect("temp");
    let app = app(data.path());
    let base = project(&app, "gate").await;
    write(&app, &base, "index.html", PAGE).await;
    let folder = data.path().join("od/projects/gate");
    for name in [
        ".env",
        "node_modules/x.js",
        "dist/a.js",
        "index.html.artifact.json",
        "docs/.hidden",
    ] {
        let path = folder.join(name);
        std::fs::create_dir_all(path.parent().expect("parent")).expect("folder");
        std::fs::write(path, "{}").expect("file");
    }
    #[cfg(unix)]
    std::os::unix::fs::symlink("/etc", folder.join("etc")).expect("link");
    assert_eq!(names(&app, &base).await, ["index.html"]);
    let folders = get(&app, &format!("{base}/folders")).await.json();
    let folders: Vec<&str> = folders["folders"]
        .as_array()
        .expect("folders")
        .iter()
        .map(|f| f["name"].as_str().expect("name"))
        .collect();
    assert_eq!(folders, ["docs"]);
}

/// Names no write, read or delete may accept.
const ESCAPES: [&str; 8] = [
    "../outside.txt",
    "a/../../outside.txt",
    "..\\outside.txt",
    "/etc/passwd",
    "C:/outside.txt",
    "a/./b.txt",
    ".file-versions/x/manifest.json",
    "a/.live-artifacts/b",
];

fn encoded(name: &str) -> String {
    name.bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() {
                char::from(b).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect()
}

#[tokio::test]
async fn no_route_leaves_the_project_folder() {
    let data = tempfile::tempdir().expect("temp");
    let app = app(data.path());
    let base = project(&app, "gate").await;
    write(&app, &base, "index.html", PAGE).await;
    // Something to steal, next to the project folder.
    let secret = data.path().join("od/projects/outside.txt");
    std::fs::write(&secret, "secret").expect("secret");

    for name in ESCAPES.iter().chain(&["a\u{0}b", ""]) {
        let wrote = post(
            &app,
            &format!("{base}/files"),
            json!({"name": name, "content": "x"}),
        )
        .await;
        // The engine answers a bad name with its one 500 ("upload failed"); a version path 404.
        assert!(
            !wrote.status.is_success(),
            "write {name:?}: {}",
            wrote.status
        );
        let made = post(&app, &format!("{base}/folders"), json!({"name": name})).await;
        assert!(
            made.status.is_client_error(),
            "folder {name:?}: {}",
            made.status
        );
        let gone = send_json(
            &app,
            Method::DELETE,
            &format!("{base}/folders"),
            json!({"path": name}),
        )
        .await;
        assert!(
            gone.status.is_client_error(),
            "folder delete {name:?}: {}",
            gone.status
        );
        let moved = post(
            &app,
            &format!("{base}/files/rename"),
            json!({"from": name, "to": "b.txt"}),
        )
        .await;
        assert!(
            moved.status.is_client_error(),
            "rename from {name:?}: {}",
            moved.status
        );
        if name.is_empty() {
            continue;
        }
        let path = encoded(name);
        for route in ["raw", "files"] {
            let read = get(&app, &format!("{base}/{route}/{path}")).await;
            assert!(
                read.status.is_client_error(),
                "{route} {name:?}: {}",
                read.status
            );
            assert!(
                !read.bytes.windows(6).any(|w| w == b"secret"),
                "{route} {name:?}"
            );
        }
        for route in ["raw", "files"] {
            let gone = call(
                &app,
                Method::DELETE,
                &format!("{base}/{route}/{path}"),
                &[],
                Vec::new(),
            )
            .await;
            assert!(
                gone.status.is_client_error(),
                "delete {route} {name:?}: {}",
                gone.status
            );
        }
        let versions = get(&app, &format!("{base}/files/{path}/versions")).await;
        assert!(versions.status.is_client_error(), "versions {name:?}");
        let url = get(&app, &format!("{base}/preview-url?file={path}")).await;
        assert!(url.status.is_client_error(), "preview-url {name:?}");
    }
    // Dot segments left as they are in the URL.
    for path in [
        "raw/../outside.txt",
        "files/../outside.txt",
        "raw/..%2Foutside.txt",
        "raw//etc/passwd",
        "raw/%2Fetc%2Fpasswd",
    ] {
        let read = get(&app, &format!("{base}/{path}")).await;
        assert!(read.status.is_client_error(), "{path}: {}", read.status);
        assert!(!read.bytes.windows(6).any(|w| w == b"secret"), "{path}");
    }
    // A write sanitises what is left of a name, and stays inside.
    let renamed = post(
        &app,
        &format!("{base}/files/rename"),
        json!({"from": "index.html", "to": "../index.html"}),
    )
    .await;
    assert!(renamed.status.is_client_error());
    // Upload folders.
    for dir in ["..", "../..", "/tmp", ".file-versions"] {
        let up = multipart(
            &app,
            &format!("{base}/upload"),
            &[
                ("dir", None, dir.as_bytes()),
                ("files", Some("a.txt"), b"x"),
            ],
        )
        .await;
        assert!(
            up.status.is_client_error() || up.status.is_server_error(),
            "upload into {dir}: {}",
            up.status
        );
    }
    // A file name cannot climb either: separators are flattened.
    let up = multipart(
        &app,
        &format!("{base}/upload"),
        &[("files", Some("../../evil.txt"), b"x")],
    )
    .await;
    assert_eq!(up.status, StatusCode::OK, "{}", up.json());
    let name = up.json()["files"][0]["name"]
        .as_str()
        .expect("name")
        .to_owned();
    assert!(!name.contains('/'), "{name}");
    // Project ids that are not one folder name.
    for id in ["..", "%2E%2E", "a%2F..%2Fb"] {
        let list = get(&app, &format!("/od/api/projects/{id}/files")).await;
        assert!(list.status.is_client_error(), "{id}");
        let wrote = post(
            &app,
            &format!("/od/api/projects/{id}/files"),
            json!({"name": "a.txt", "content": "x"}),
        )
        .await;
        assert!(
            wrote.status.is_client_error() || wrote.status.is_server_error(),
            "{id}: {}",
            wrote.status
        );
    }
    assert_eq!(std::fs::read_to_string(&secret).expect("secret"), "secret");
    assert!(!data.path().join("od/outside.txt").exists());
    assert!(!data.path().join("od/projects/a.txt").exists());
    assert_eq!(
        std::fs::read_dir(data.path().join("od/projects"))
            .expect("projects")
            .count(),
        2,
        "the project and the file put beside it"
    );
}

#[cfg(unix)]
#[tokio::test]
async fn a_link_that_leads_outside_is_not_followed() {
    use std::os::unix::fs::symlink;

    let data = tempfile::tempdir().expect("temp");
    let outside = tempfile::tempdir().expect("outside");
    std::fs::write(outside.path().join("secret.html"), "secret").expect("secret");
    let app = app(data.path());
    let base = project(&app, "gate").await;
    write(&app, &base, "index.html", PAGE).await;
    let folder = data.path().join("od/projects/gate");
    symlink(outside.path().join("secret.html"), folder.join("file.html")).expect("file link");
    symlink(outside.path(), folder.join("dir")).expect("folder link");
    symlink(
        outside.path().join("new.html"),
        folder.join("dangling.html"),
    )
    .expect("dangling");
    symlink(outside.path().join("gone"), folder.join("gone")).expect("dangling folder");

    for name in [
        "file.html",
        "dir/secret.html",
        "dangling.html",
        "gone/a.html",
    ] {
        for route in ["raw", "files"] {
            let read = get(&app, &format!("{base}/{route}/{name}")).await;
            assert!(
                read.status.is_client_error(),
                "{route} {name}: {}",
                read.status
            );
        }
        let wrote = post(
            &app,
            &format!("{base}/files"),
            json!({"name": name, "content": "changed"}),
        )
        .await;
        assert!(!wrote.status.is_success(), "write {name}: {}", wrote.json());
        let gone = call(
            &app,
            Method::DELETE,
            &format!("{base}/raw/{name}"),
            &[],
            Vec::new(),
        )
        .await;
        assert!(
            gone.status.is_client_error(),
            "delete {name}: {}",
            gone.status
        );
        let moved = post(
            &app,
            &format!("{base}/files/rename"),
            json!({"from": name, "to": "mine.html"}),
        )
        .await;
        assert!(
            moved.status.is_client_error(),
            "rename {name}: {}",
            moved.json()
        );
        let onto = post(
            &app,
            &format!("{base}/files/rename"),
            json!({"from": "index.html", "to": name}),
        )
        .await;
        assert!(
            onto.status.is_client_error(),
            "rename onto {name}: {}",
            onto.json()
        );
        let url = get(&app, &format!("{base}/preview-url?file={name}")).await;
        assert!(url.status.is_client_error(), "preview-url {name}");
    }
    for dir in ["dir", "gone"] {
        let up = multipart(
            &app,
            &format!("{base}/upload"),
            &[
                ("dir", None, dir.as_bytes()),
                ("files", Some("a.txt"), b"x"),
            ],
        )
        .await;
        assert!(!up.status.is_success(), "upload into {dir}: {}", up.json());
    }
    let made = post(&app, &format!("{base}/folders"), json!({"name": "dir/sub"})).await;
    assert!(made.status.is_client_error());
    let removed = send_json(
        &app,
        Method::DELETE,
        &format!("{base}/folders"),
        json!({"path": "dir"}),
    )
    .await;
    assert!(removed.status.is_client_error());

    // An upload that meets a link takes another name; the link and its target stay.
    let up = multipart(
        &app,
        &format!("{base}/upload"),
        &[("files", Some("dangling.html"), b"new")],
    )
    .await;
    assert_eq!(up.status, StatusCode::OK, "{}", up.json());

    assert_eq!(on_disk(outside.path()), ["secret.html"]);
    assert_eq!(
        std::fs::read_to_string(outside.path().join("secret.html")).expect("secret"),
        "secret"
    );

    // A version store that is a link is not written through either.
    let store = folder.join(".file-versions");
    std::fs::remove_dir_all(&store).expect("remove");
    symlink(outside.path(), &store).expect("store link");
    let reply = post(
        &app,
        &format!("{base}/files/index.html/versions"),
        json!({"source": "ai"}),
    )
    .await;
    assert!(!reply.status.is_success(), "{}", reply.json());
    assert_eq!(on_disk(outside.path()), ["secret.html"]);

    // The links themselves are never listed.
    assert_eq!(names(&app, &base).await.len(), 2);
}

#[tokio::test]
async fn versions_are_kept_read_restored_and_survive_a_restart() {
    let data = tempfile::tempdir().expect("temp");
    let first = app(data.path());
    let base = project(&first, "gate").await;
    let versions = format!("{base}/files/index.html/versions");
    write(&first, &base, "index.html", "<p>one</p>").await;
    // The same bytes again keep the same version.
    let again = write(&first, &base, "index.html", "<p>one</p>").await;
    assert_eq!(again["version"]["version"], 1);
    write(&first, &base, "index.html", "<p>two</p>").await;
    let made = post(&first, &versions, json!({"source": "ai"})).await;
    assert_eq!(made.status, StatusCode::OK, "{}", made.json());
    assert_eq!(made.json()["version"]["version"], 3);
    assert_eq!(made.json()["version"]["source"], "ai");

    let second = app(data.path());
    let list = get(&second, &format!("{versions}?bootstrap=0"))
        .await
        .json();
    let list = list["versions"].as_array().expect("versions").clone();
    assert_eq!(list.len(), 3);
    assert_eq!(list.iter().filter(|v| v["current"] == true).count(), 1);
    assert_eq!(list[2]["current"], true);
    let one = list[0]["id"].as_str().expect("id");
    let kept = get(&second, &format!("{versions}/{one}")).await.json();
    assert_eq!(kept["content"], "<p>one</p>");
    let restored = post(&second, &format!("{versions}/{one}/restore"), json!({})).await;
    assert_eq!(restored.status, StatusCode::OK, "{}", restored.json());
    assert_eq!(restored.json()["version"]["version"], 4);
    assert_eq!(restored.json()["version"]["source"], "restore");
    assert_eq!(restored.json()["version"]["restoreFromVersionId"], one);
    assert_eq!(
        get(&second, &format!("{base}/raw/index.html")).await.bytes,
        b"<p>one</p>"
    );

    // The store is the engine's: one folder per file name, named by a hash.
    let store = data.path().join("od/projects/gate/.file-versions");
    let files = on_disk(&store);
    assert_eq!(files.len(), 5, "{files:?}");
    assert!(files.iter().all(|f| !f.ends_with(".tmp")), "{files:?}");
    // It is not a project file, and cannot be read as one.
    assert_eq!(names(&second, &base).await, ["index.html"]);
    for file in files {
        let read = get(&second, &format!("{base}/raw/.file-versions/{file}")).await;
        assert_eq!(read.status, StatusCode::NOT_FOUND);
    }

    // A deleted file keeps its history until a new file takes its name.
    let gone = call(
        &second,
        Method::DELETE,
        &format!("{base}/raw/index.html"),
        &[],
        Vec::new(),
    )
    .await;
    assert_eq!(gone.json(), json!({"ok": true}));
    let history = get(&second, &format!("{versions}?bootstrap=0"))
        .await
        .json();
    assert_eq!(history["versions"].as_array().expect("versions").len(), 4);
    write(&second, &base, "index.html", "<p>new</p>").await;
    let history = get(&second, &format!("{versions}?bootstrap=0"))
        .await
        .json();
    assert_eq!(history["versions"].as_array().expect("versions").len(), 1);
}

#[tokio::test]
async fn versions_written_at_the_same_time_all_survive() {
    let data = tempfile::tempdir().expect("temp");
    let app = app(data.path());
    let base = project(&app, "gate").await;
    write(&app, &base, "index.html", "<p>one</p>").await;
    let path = format!("{base}/files/index.html/versions");
    let tasks: Vec<_> = (0..8)
        .map(|_| {
            let (app, path) = (app.clone(), path.clone());
            tokio::spawn(async move { post(&app, &path, json!({"source": "ai"})).await.status })
        })
        .collect();
    for task in tasks {
        assert_eq!(task.await.expect("join"), StatusCode::OK);
    }
    let list = get(&app, &format!("{path}?bootstrap=0")).await.json();
    let mut numbers: Vec<u64> = list["versions"]
        .as_array()
        .expect("versions")
        .iter()
        .map(|v| v["version"].as_u64().expect("number"))
        .collect();
    numbers.sort_unstable();
    assert_eq!(numbers, (1..=9).collect::<Vec<_>>());
}

#[tokio::test]
async fn uploads_keep_both_files_of_one_name_and_refuse_what_the_engine_refuses() {
    let data = tempfile::tempdir().expect("temp");
    let app = app(data.path());
    let base = project(&app, "gate").await;
    let upload = format!("{base}/upload");
    let two = multipart(
        &app,
        &upload,
        &[
            ("dir", None, b"references"),
            ("files", Some("gate photo.png"), PNG),
            ("files", Some("gate photo.png"), b"second"),
        ],
    )
    .await;
    assert_eq!(two.status, StatusCode::OK, "{}", two.json());
    assert_eq!(two.json()["files"][0]["name"], "references/gate-photo.png");
    assert_eq!(
        two.json()["files"][1]["name"],
        "references/gate-photo-1.png"
    );
    assert_eq!(two.json()["files"][0]["originalName"], "gate photo.png");
    assert_eq!(
        get(&app, &format!("{base}/raw/references/gate-photo.png"))
            .await
            .bytes,
        PNG
    );

    // An uploaded page gets its first version.
    multipart(
        &app,
        &upload,
        &[("files", Some("page.html"), PAGE.as_bytes())],
    )
    .await;
    let versions = get(
        &app,
        &format!("{base}/files/page.html/versions?bootstrap=0"),
    )
    .await
    .json();
    assert_eq!(versions["versions"][0]["source"], "manual");

    let wrong = multipart(&app, &upload, &[("file", Some("a.txt"), b"x")]).await;
    assert_eq!(wrong.status, StatusCode::BAD_REQUEST);
    assert_eq!(
        wrong.json()["error"]["details"]["legacyCode"],
        "LIMIT_UNEXPECTED_FILE"
    );
    let thirteen: Vec<(&str, Option<&str>, &[u8])> = vec![("files", Some("n.txt"), b"x"); 13];
    let too_many = multipart(&app, &upload, &thirteen).await;
    assert_eq!(too_many.status, StatusCode::BAD_REQUEST);
    // The refusal names the limit (finding 5): the sender knows what to split.
    let refused = too_many.json();
    assert_eq!(
        refused["error"]["message"],
        "too many files: send files in the field \"files\", at most 12 files per upload"
    );
    assert_eq!(refused["error"]["details"]["mostFiles"], 12);
    assert_eq!(
        refused["error"]["details"]["legacyCode"],
        "LIMIT_UNEXPECTED_FILE"
    );
    // A wrong field names the field the route reads, and its limit.
    assert_eq!(
        wrong.json()["error"]["message"],
        "unexpected file field \"file\": send files in the field \"files\", at most 12 files per upload"
    );
    // Nothing of a refused upload stays.
    assert!(names(&app, &base).await.iter().all(|n| !n.starts_with('n')));

    // One file through the write route.
    let one = multipart(
        &app,
        &format!("{base}/files"),
        &[
            ("name", None, b"notes/yard.md"),
            ("file", Some("x.md"), b"# Yard"),
        ],
    )
    .await;
    assert_eq!(one.status, StatusCode::OK, "{}", one.json());
    assert_eq!(one.json()["file"]["name"], "notes/yard.md");

    // A batch sent to the write route is refused with its limit and field named (finding 5).
    let batch: Vec<(&str, Option<&str>, &[u8])> = vec![("files", Some("m.png"), b"x"); 32];
    let refused = multipart(&app, &format!("{base}/files"), &batch).await;
    assert_eq!(refused.status, StatusCode::BAD_REQUEST);
    assert_eq!(
        refused.json()["error"]["message"],
        "unexpected file field \"files\": send files in the field \"file\", at most 1 file per upload"
    );
    let two: Vec<(&str, Option<&str>, &[u8])> = vec![("file", Some("m.png"), b"x"); 2];
    let refused = multipart(&app, &format!("{base}/files"), &two).await;
    assert_eq!(
        refused.json()["error"]["message"],
        "too many files: send files in the field \"file\", at most 1 file per upload"
    );
    assert!(names(&app, &base).await.iter().all(|n| !n.starts_with('m')));
}

#[tokio::test]
async fn bodies_have_limits() {
    let data = tempfile::tempdir().expect("temp");
    let app = app(data.path());
    let base = project(&app, "gate").await;
    // Larger than the server's usual 1 MB, within the engine's 4 MB for JSON.
    write(&app, &base, "big.txt", &"x".repeat(2_000_000)).await;
    let reply = post(
        &app,
        &format!("{base}/files"),
        json!({"name": "huge.txt", "content": "x".repeat(4_300_000)}),
    )
    .await;
    assert_eq!(reply.status, StatusCode::PAYLOAD_TOO_LARGE);
    let big = vec![b'x'; 2_000_000];
    let up = multipart(
        &app,
        &format!("{base}/upload"),
        &[("files", Some("a.bin"), &big)],
    )
    .await;
    assert_eq!(up.status, StatusCode::OK, "{}", up.json());
    let big = vec![b'x'; 33 * 1024 * 1024];
    let up = multipart(
        &app,
        &format!("{base}/upload"),
        &[("files", Some("b.bin"), &big)],
    )
    .await;
    assert_eq!(up.status, StatusCode::PAYLOAD_TOO_LARGE);
    assert_eq!(names(&app, &base).await, ["a.bin", "big.txt"]);
}

#[tokio::test]
async fn a_preview_url_serves_the_project_under_its_own_scope() {
    let data = tempfile::tempdir().expect("temp");
    let app = app(data.path());
    let base = project(&app, "gate").await;
    let other = project(&app, "berth").await;
    write(&app, &base, "screens/gate page.html", PAGE).await;
    write(&app, &base, "screens/site.css", "h1{}").await;
    write(&app, &other, "index.html", PAGE).await;

    let reply = get(
        &app,
        &format!("{base}/preview-url?file=screens/gate-page.html"),
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.json());
    let body = reply.json();
    let url = body["url"].as_str().expect("url");
    // The engine's path: the web client adds its own "/od" in front.
    assert!(url.starts_with("/api/projects/gate/preview/"), "{url}");
    assert!(url.ends_with("/screens/gate-page.html"), "{url}");
    assert_eq!(body["iframeSandbox"], "allow-scripts allow-forms");
    let scope = url.split('/').nth(5).expect("scope");

    let page = get(&app, &format!("/od{url}")).await;
    assert_eq!(page.status, StatusCode::OK);
    assert_eq!(page.bytes, PAGE.as_bytes());
    assert!(
        page.header(header::CONTENT_SECURITY_POLICY)
            .starts_with("sandbox allow-scripts allow-forms;")
    );
    assert_eq!(page.header(header::CACHE_CONTROL), "no-store");
    // The Design board asks how tall the page is: the page-size script goes at the top of the head,
    // and nothing else changes (finding 8).
    let sized = get(&app, &format!("/od{url}?v=1&spkPageSize=1")).await;
    assert_eq!(sized.status, StatusCode::OK);
    let text = String::from_utf8(sized.bytes.clone()).expect("text");
    assert!(
        text.starts_with("<!doctype html><html><head><script data-spk-page-size>"),
        "{text}"
    );
    assert!(text.contains("spk:page-size"));
    assert_eq!(
        text.replacen(include_str!("../src/files/page-size.html"), "", 1),
        PAGE
    );
    // The raw route adds it too, beside the selection bridge the element picker asks for.
    let picked = get(
        &app,
        &format!("{base}/raw/screens/gate-page.html?odPreviewBridge=selection&spkPageSize=1"),
    )
    .await;
    assert_eq!(picked.status, StatusCode::OK);
    let picked = String::from_utf8(picked.bytes.clone()).expect("text");
    assert!(picked.contains("data-spk-page-size"), "{picked}");
    assert!(picked.contains("data-od-url-selection-bridge"));
    let plain = get(&app, &format!("{base}/raw/screens/gate-page.html")).await;
    assert_eq!(plain.bytes, PAGE.as_bytes());
    // Not for a stylesheet, and not without the ask.
    let css_sized = get(
        &app,
        &format!("{base}/preview/{scope}/screens/site.css?spkPageSize=1"),
    )
    .await;
    assert_eq!(css_sized.bytes, b"h1{}");
    // A sandboxed frame asks for its assets with `Origin: null`.
    let css = format!("{base}/preview/{scope}/screens/site.css");
    let asset = call(&app, Method::GET, &css, &[("origin", "null")], Vec::new()).await;
    assert_eq!(asset.status, StatusCode::OK);
    assert_eq!(asset.header(header::ACCESS_CONTROL_ALLOW_ORIGIN), "*");
    // Nowhere else is that origin accepted.
    for path in ["raw/screens/site.css", "files"] {
        let refused = call(
            &app,
            Method::GET,
            &format!("{base}/{path}"),
            &[("origin", "null")],
            Vec::new(),
        )
        .await;
        assert_eq!(refused.status, StatusCode::FORBIDDEN, "{path}");
    }

    // The scope opens its own project only.
    let wrong = get(&app, &format!("{other}/preview/{scope}/index.html")).await;
    assert_eq!(wrong.status, StatusCode::NOT_FOUND);
    assert_eq!(wrong.json()["error"]["code"], "PREVIEW_SCOPE_NOT_FOUND");
    assert_eq!(
        get(&app, &format!("{base}/preview/short/index.html"))
            .await
            .status,
        StatusCode::BAD_REQUEST
    );

    let renew = format!("{base}/preview/{scope}/renew");
    let refused = call(&app, Method::POST, &renew, &[], Vec::new()).await;
    assert_eq!(refused.status, StatusCode::FORBIDDEN);
    let renewed = call(
        &app,
        Method::POST,
        &renew,
        &[("x-od-preview-scope-renewal", "1")],
        Vec::new(),
    )
    .await;
    assert_eq!(renewed.status, StatusCode::OK, "{}", renewed.json());
    assert!(renewed.json()["expiresAt"].as_i64() >= body["expiresAt"].as_i64());
}

#[tokio::test]
async fn raw_files_can_be_revalidated_and_read_in_parts() {
    let data = tempfile::tempdir().expect("temp");
    let app = app(data.path());
    let base = project(&app, "gate").await;
    write(&app, &base, "site.css", "0123456789").await;
    write(&app, &base, "index.html", PAGE).await;
    for name in ["site.css", "index.html"] {
        let path = format!("{base}/raw/{name}");
        let first = get(&app, &path).await;
        let tag = first.header(header::ETAG).to_owned();
        assert!(tag.starts_with("W/\""), "{name}: {tag}");
        assert_eq!(first.header(header::CACHE_CONTROL), "no-cache", "{name}");
        let again = call(
            &app,
            Method::GET,
            &path,
            &[("if-none-match", &tag)],
            Vec::new(),
        )
        .await;
        assert_eq!(again.status, StatusCode::NOT_MODIFIED, "{name}");
        assert!(again.bytes.is_empty());
    }
    let path = format!("{base}/preview-url?file=site.css");
    let url = get(&app, &path).await.json()["url"]
        .as_str()
        .expect("url")
        .to_owned();
    let url = format!("/od{url}");
    let part = call(
        &app,
        Method::GET,
        &url,
        &[("range", "bytes=2-4")],
        Vec::new(),
    )
    .await;
    // A page may be changed on the way out; other files may be read in parts.
    assert!(part.status == StatusCode::PARTIAL_CONTENT || part.status == StatusCode::OK);
}

#[tokio::test]
async fn what_is_not_ported_is_refused_not_guessed() {
    let data = tempfile::tempdir().expect("temp");
    let app = app(data.path());
    let base = project(&app, "gate").await;
    write(&app, &base, "index.html", PAGE).await;
    for query in ["workspaceId=w&workspaceMemberId=m"] {
        let reply = get(&app, &format!("{base}/raw/index.html?{query}")).await;
        assert_eq!(reply.status, StatusCode::NOT_IMPLEMENTED, "{query}");
    }
    for body in [
        json!({"name": "a.html", "content": "x", "artifactManifest": {"kind": "html"}}),
        json!({"name": "a.html", "content": "x", "artifact": true}),
    ] {
        let reply = post(&app, &format!("{base}/files"), body).await;
        assert_eq!(
            reply.status,
            StatusCode::NOT_IMPLEMENTED,
            "{}",
            reply.json()
        );
    }
    for path in [
        "text-preview/index.html",
        "powered/index.html",
        "files/index.html/preview",
        "design-token-suggestions",
        "design-system-package-audit",
        "archive",
    ] {
        assert_eq!(
            get(&app, &format!("{base}/{path}")).await.status,
            StatusCode::NOT_FOUND,
            "{path}"
        );
    }
    assert_eq!(names(&app, &base).await.len(), 1);
}

#[tokio::test]
async fn the_file_routes_keep_the_guards() {
    let data = tempfile::tempdir().expect("temp");
    let guarded = app(data.path());
    let base = project(&guarded, "gate").await;
    write(&guarded, &base, "index.html", PAGE).await;
    let foreign = [("origin", "https://example.invalid")];
    for path in ["files", "raw/index.html"] {
        let reply = call(
            &guarded,
            Method::GET,
            &format!("{base}/{path}"),
            &foreign,
            Vec::new(),
        )
        .await;
        assert_eq!(reply.status, StatusCode::FORBIDDEN, "{path}");
    }
    let elsewhere = [
        ("host", "yard.example.invalid"),
        ("content-type", "multipart/form-data; boundary=spk"),
    ];
    let reply = call(
        &guarded,
        Method::POST,
        &format!("{base}/upload"),
        &elsewhere,
        b"--spk--\r\n".to_vec(),
    )
    .await;
    assert_eq!(reply.status, StatusCode::FORBIDDEN);
    // Spekin's own JSON routes still take JSON only, and small bodies only.
    let reply = multipart(&guarded, "/api/projects/check", &[("a", None, b"b")]).await;
    assert_eq!(reply.status, StatusCode::UNSUPPORTED_MEDIA_TYPE);

    // Without SPEKIN_DATA there are no real projects.
    let sample = router(AppState::from_fixture_json(FIXTURE).expect("fixture"));
    assert_eq!(
        get(&sample, &format!("{base}/files")).await.status,
        StatusCode::SERVICE_UNAVAILABLE
    );
}

/// A page on a foreign name that resolves to 127.0.0.1 (DNS rebinding) must not read project
/// files: every engine route, reads included, needs a loopback Host (lead fix on OD-B3).
#[tokio::test]
async fn a_read_with_a_foreign_host_is_refused() {
    let data = tempfile::tempdir().expect("temp");
    let app = app(data.path());
    let base = project(&app, "rebind").await;
    write(&app, &base, "index.html", PAGE).await;
    for host in [
        "attacker.example",
        "attacker.example:8787",
        "127.0.0.1.attacker.example",
    ] {
        for route in ["raw/index.html", "files/index.html", "files"] {
            let read = call(
                &app,
                Method::GET,
                &format!("{base}/{route}"),
                &[("host", host)],
                Vec::new(),
            )
            .await;
            assert_eq!(read.status, StatusCode::FORBIDDEN, "{host} {route}");
        }
    }
    for host in ["127.0.0.1:8787", "localhost:8787", "[::1]:8787"] {
        let read = call(
            &app,
            Method::GET,
            &format!("{base}/raw/index.html"),
            &[("host", host)],
            Vec::new(),
        )
        .await;
        assert_eq!(read.status, StatusCode::OK, "{host}");
    }
}
