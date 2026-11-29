//! OD-B4: the engine's preview routes with its bridge scripts, served by this server under
//! `/od/api/projects/{id}`. The parity gate compares pages and headers with the engine's
//! recordings and the golden tests compare the injection; these tests pin what neither shows:
//! scopes, the guards, path safety, large pages and the Vite swap.

#[path = "support/engine.rs"]
mod engine;

use axum::{
    Router,
    http::{Method, StatusCode, header},
};
use engine::*;
use serde_json::Value;

const GATE: &str = "<!doctype html><html><head><title>Gate: log</title></head><body><h1>Gate log</h1><img src=\"yard.png\"></body></html>";

fn motion(reply: &Reply) -> &str {
    reply
        .headers
        .get("x-od-motion-output")
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
}

fn text(reply: &Reply) -> String {
    String::from_utf8(reply.bytes.clone()).expect("UTF-8")
}

/// The scope in a bridged page's `<base>`.
fn scope_of(page: &str) -> String {
    let (_, after) = page.split_once("/preview/").expect("a base on a scope");
    after.split('/').next().expect("scope").to_owned()
}

async fn bridged(app: &Router, base: &str, path: &str, query: &str) -> Reply {
    let reply = get(app, &format!("{base}/raw/{path}?{query}")).await;
    assert_eq!(reply.status, StatusCode::OK, "{query}: {}", reply.json());
    reply
}

#[tokio::test]
async fn a_page_asked_with_a_bridge_carries_it_and_reads_from_a_preview_scope() {
    let data = tempfile::tempdir().expect("temp");
    let app = app(data.path());
    let base = project(&app, "gate").await;
    let other = project(&app, "berth").await;
    write(&app, &base, "screens/gate.html", GATE).await;
    write(&app, &base, "screens/yard.png", "png").await;
    write(&app, &other, "index.html", GATE).await;

    let first = bridged(
        &app,
        &base,
        "screens/gate.html",
        "odPreviewBridge=selection",
    )
    .await;
    let page = text(&first);
    assert!(page.contains("<script data-od-url-selection-bridge>"));
    assert!(page.contains("<style data-od-preview-hidden-guard>"));
    assert!(
        page.contains("<title>Gate- log</title>"),
        "the file name a print takes"
    );
    assert!(
        !page.contains("data-od-url-scroll-bridge"),
        "only what was asked"
    );
    assert!(page.contains("<base href=\"/api/projects/gate/preview/"));
    assert!(page.contains("/screens/\" data-od-project-preview-base>"));
    assert_eq!(
        first.header(header::CONTENT_TYPE),
        "text/html; charset=utf-8"
    );
    assert_eq!(first.header(header::CACHE_CONTROL), "no-cache");
    assert_eq!(
        first.header(header::CONTENT_SECURITY_POLICY),
        "",
        "raw files carry none"
    );
    assert_eq!(motion(&first), "html");

    // The same page is the same bytes, also after the scope was renewed: a frame does not reload.
    let scope = scope_of(&page);
    let renewed = call(
        &app,
        Method::POST,
        &format!("{base}/preview/{scope}/renew"),
        &[("x-od-preview-scope-renewal", "1")],
        Vec::new(),
    )
    .await;
    assert_eq!(renewed.status, StatusCode::OK, "{}", renewed.json());
    let again = bridged(
        &app,
        &base,
        "screens/gate.html",
        "odPreviewBridge=selection",
    )
    .await;
    assert_eq!(again.bytes, first.bytes);
    let tag = first.header(header::ETAG).to_owned();
    let fresh = call(
        &app,
        Method::GET,
        &format!("{base}/raw/screens/gate.html?odPreviewBridge=selection"),
        &[("if-none-match", &tag)],
        Vec::new(),
    )
    .await;
    assert_eq!(fresh.status, StatusCode::NOT_MODIFIED);
    assert!(fresh.bytes.is_empty());
    // A date alone does not make a page's copy current: its bytes may differ for the same file.
    let dated = call(
        &app,
        Method::GET,
        &format!("{base}/raw/screens/gate.html?odPreviewBridge=selection"),
        &[("if-modified-since", "Fri, 01 Jan 2100 00:00:00 GMT")],
        Vec::new(),
    )
    .await;
    assert_eq!(dated.status, StatusCode::OK);

    // The scope reads this project's files, with the preview's headers, and no other project's.
    let asset = get(&app, &format!("{base}/preview/{scope}/screens/yard.png")).await;
    assert_eq!(asset.status, StatusCode::OK);
    assert!(
        asset
            .header(header::CONTENT_SECURITY_POLICY)
            .starts_with("sandbox allow-scripts allow-forms;")
    );
    assert_eq!(asset.header(header::X_CONTENT_TYPE_OPTIONS), "nosniff");
    let foreign = get(&app, &format!("{other}/preview/{scope}/index.html")).await;
    assert_eq!(foreign.json()["error"]["code"], "PREVIEW_SCOPE_NOT_FOUND");
    let others = text(&bridged(&app, &other, "index.html", "odPreviewBridge=selection").await);
    assert_ne!(scope_of(&others), scope, "a scope per project");

    // An address handed out by `preview-url` is its own scope.
    let address = get(&app, &format!("{base}/preview-url?file=screens/gate.html")).await;
    assert_eq!(
        address.header(header::CONTENT_TYPE),
        "application/json; charset=utf-8",
        "as the engine writes it"
    );
    assert!(
        !address.json()["url"]
            .as_str()
            .expect("url")
            .contains(&scope)
    );
}

#[tokio::test]
async fn the_query_says_which_scripts_a_page_gets() {
    let data = tempfile::tempdir().expect("temp");
    let app = app(data.path());
    let base = project(&app, "gate").await;
    write(&app, &base, "index.html", GATE).await;
    write(&app, &base, "site.css", "h1{}").await;

    let both = text(
        &bridged(
            &app,
            &base,
            "index.html",
            "odPreviewBridge=scroll&odPreviewBridge=snapshot",
        )
        .await,
    );
    assert!(
        both.contains("data-od-url-scroll-bridge") && both.contains("data-od-url-snapshot-bridge")
    );
    assert!(!both.contains("data-od-url-selection-bridge"));
    let listed = text(
        &bridged(
            &app,
            &base,
            "index.html",
            "odPreviewBridge=sandbox,focus+redirect",
        )
        .await,
    );
    for marker in [
        "data-od-sandbox-shim",
        "data-od-preview-focus-guard",
        "data-od-preview-redirect-guard",
    ] {
        assert!(listed.contains(marker), "{marker}");
    }
    // A name nobody knows adds no script, but the page still reads from a scope, as the engine's does.
    let unknown = text(&bridged(&app, &base, "index.html", "odPreviewBridge=nothing").await);
    assert!(unknown.contains("data-od-project-preview-base"));
    assert!(!unknown.contains("data-od-preview-hidden-guard"));
    // A motion preview has the guards but no scope.
    let still = text(&bridged(&app, &base, "index.html", "odMotionPreview=1").await);
    assert!(still.contains("data-od-preview-hidden-guard"));
    assert!(!still.contains("data-od-project-preview-base"));
    for query in ["", "odMotionPreview=true", "v=3"] {
        assert_eq!(
            text(&bridged(&app, &base, "index.html", query).await),
            GATE,
            "{query}"
        );
    }
    // Only pages are changed.
    let css = bridged(&app, &base, "site.css", "odPreviewBridge=selection").await;
    assert_eq!(css.bytes, b"h1{}");
    assert_eq!(motion(&css), "");
    // The workspace rewrite of a page's links is not ported.
    let refused = get(
        &app,
        &format!("{base}/raw/index.html?workspaceId=w&workspaceMemberId=m"),
    )
    .await;
    assert_eq!(refused.status, StatusCode::NOT_IMPLEMENTED);
}

#[tokio::test]
async fn a_very_large_page_is_sent_as_stored_in_the_parts_asked_for() {
    let data = tempfile::tempdir().expect("temp");
    let app = app(data.path());
    let base = project(&app, "gate").await;
    let page = format!(
        "<meta name=\"od-motion-output\" content=\"video\"><body>{}</body>",
        "m".repeat(2 * 1024 * 1024)
    );
    write(&app, &base, "big.html", &page).await;
    let url = format!("{base}/raw/big.html?odPreviewBridge=selection");

    let whole = get(&app, &url).await;
    assert_eq!(whole.status, StatusCode::OK);
    assert_eq!(whole.bytes, page.as_bytes());
    assert_eq!(whole.header(header::ACCEPT_RANGES), "bytes");
    assert_eq!(motion(&whole), "", "only a HEAD reads a large page for it");
    let part = call(
        &app,
        Method::GET,
        &url,
        &[("range", "bytes=1-4")],
        Vec::new(),
    )
    .await;
    assert_eq!(part.status, StatusCode::PARTIAL_CONTENT);
    assert_eq!(part.bytes, b"meta");
    let head = call(&app, Method::HEAD, &url, &[], Vec::new()).await;
    assert_eq!(head.status, StatusCode::OK);
    assert_eq!(motion(&head), "video");
}

#[tokio::test]
async fn a_vite_entry_page_is_shown_as_its_built_copy() {
    let data = tempfile::tempdir().expect("temp");
    let app = app(data.path());
    let base = project(&app, "gate").await;
    let entry = "<script type=\"module\" src=\"/src/main.ts\"></script>";
    write(&app, &base, "app/index.html", entry).await;
    let raw = format!("{base}/raw/app/index.html");
    let address = get(&app, &format!("{base}/preview-url?file=app/index.html")).await;
    let preview = format!("/od{}", address.json()["url"].as_str().expect("url"));
    for url in [&raw, &preview] {
        assert_eq!(
            text(&get(&app, url).await),
            entry,
            "{url}: nothing built yet"
        );
    }
    write(
        &app,
        &base,
        "app/dist/index.html",
        "<head></head><script src=\"/assets/main.js\"></script>",
    )
    .await;
    let built = "<head></head><script src=\"dist/assets/main.js\"></script>";
    for url in [&raw, &preview] {
        assert_eq!(text(&get(&app, url).await), built, "{url}");
    }
    let bridged = text(&bridged(&app, &base, "app/index.html", "odPreviewBridge=selection").await);
    assert!(
        bridged.contains("dist/assets/main.js")
            && bridged.contains("/preview/")
            && bridged.contains("data-od-url-selection-bridge")
    );
    // The code view reads the file as it is.
    assert_eq!(
        text(&get(&app, &format!("{base}/files/app/index.html")).await),
        entry
    );
}

#[cfg(unix)]
#[tokio::test]
async fn bridged_pages_and_built_copies_never_leave_the_project() {
    let data = tempfile::tempdir().expect("temp");
    let app = app(data.path());
    let base = project(&app, "gate").await;
    write(&app, &base, "index.html", GATE).await;
    let entry = "<script type=\"module\" src=\"/src/main.ts\"></script>";
    write(&app, &base, "app/index.html", entry).await;
    let outside = data.path().join("outside.html");
    std::fs::write(&outside, "<body>OUTSIDE</body>").expect("outside");
    let folder = data.path().join("od/projects/gate");
    std::os::unix::fs::symlink(&outside, folder.join("link.html")).expect("link");
    std::fs::create_dir_all(folder.join("app/dist")).expect("dist");
    std::os::unix::fs::symlink(&outside, folder.join("app/dist/index.html")).expect("link");

    for name in [
        "link.html",
        "..%2F..%2Foutside.html",
        "..%2Foutside.html",
        "%2Fetc%2Fhosts",
        ".file-versions%2Fx.html",
    ] {
        let reply = get(
            &app,
            &format!("{base}/raw/{name}?odPreviewBridge=selection"),
        )
        .await;
        assert!(reply.status.is_client_error(), "{name}: {}", reply.status);
        assert!(!text(&reply).contains("OUTSIDE"), "{name}");
        assert!(
            !text(&reply).contains("data-od-project-preview-base"),
            "{name}: no scope is opened"
        );
    }
    // A built copy that is a link out of the project is not read: the entry page is sent.
    let reply = get(&app, &format!("{base}/raw/app/index.html")).await;
    assert_eq!(text(&reply), entry);
    // A scope opens nothing outside its project either.
    let page = text(&bridged(&app, &base, "index.html", "odPreviewBridge=selection").await);
    let scope = scope_of(&page);
    for name in ["link.html", "..%2F..%2Foutside.html", "%2Fetc%2Fhosts"] {
        let reply = get(&app, &format!("{base}/preview/{scope}/{name}")).await;
        assert!(reply.status.is_client_error(), "{name}: {}", reply.status);
        assert!(!text(&reply).contains("OUTSIDE"), "{name}");
    }
}

#[tokio::test]
async fn preview_routes_answer_this_computer_only() {
    let data = tempfile::tempdir().expect("temp");
    let app = app(data.path());
    let base = project(&app, "gate").await;
    write(&app, &base, "index.html", GATE).await;
    let page = text(&bridged(&app, &base, "index.html", "odPreviewBridge=selection").await);
    let scope = scope_of(&page);
    let routes = [
        (Method::GET, format!("{base}/preview-url?file=index.html")),
        (
            Method::GET,
            format!("{base}/raw/index.html?odPreviewBridge=selection"),
        ),
        (
            Method::GET,
            format!("{base}/raw/index.html?odMotionPreview=1"),
        ),
        (Method::GET, format!("{base}/preview/{scope}/index.html")),
        (Method::HEAD, format!("{base}/preview/{scope}/index.html")),
        (Method::POST, format!("{base}/preview/{scope}/renew")),
    ];
    for (method, path) in &routes {
        // A foreign name that resolves to this computer (DNS rebinding), also with no origin.
        for headers in [
            [
                ("host", "evil.example:8787"),
                ("x-od-preview-scope-renewal", "1"),
            ],
            [("host", "127.0.0.1.evil.example"), ("origin", "null")],
            [
                ("origin", "https://evil.example"),
                ("x-od-preview-scope-renewal", "1"),
            ],
        ] {
            let reply = call(&app, method.clone(), path, &headers, Vec::new()).await;
            assert_eq!(
                reply.status,
                StatusCode::FORBIDDEN,
                "{method} {path} {headers:?}"
            );
        }
    }
    // A sandboxed frame (`Origin: null`) may read under a scope, with the engine's answer to it.
    let sandboxed = call(
        &app,
        Method::GET,
        &format!("{base}/preview/{scope}/index.html"),
        &[("origin", "null")],
        Vec::new(),
    )
    .await;
    assert_eq!(sandboxed.status, StatusCode::OK);
    assert_eq!(sandboxed.header(header::ACCESS_CONTROL_ALLOW_ORIGIN), "*");
    // It may not mint a scope or ask for a bridged page.
    for path in [
        format!("{base}/preview-url?file=index.html"),
        format!("{base}/raw/index.html?odPreviewBridge=selection"),
    ] {
        let refused = call(&app, Method::GET, &path, &[("origin", "null")], Vec::new()).await;
        assert_eq!(refused.status, StatusCode::FORBIDDEN, "{path}");
    }
    let unknown = get(
        &app,
        &format!("{base}/preview/00000000-0000-4000-8000-000000000000/index.html"),
    )
    .await;
    let code: Value = unknown.json();
    assert_eq!(code["error"]["code"], "PREVIEW_SCOPE_NOT_FOUND");
}
