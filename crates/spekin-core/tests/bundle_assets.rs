//! OD-A8: a hand-off also holds the local files its accepted pages link to, each with its sha256.
//! Remote addresses are listed and never fetched, and the same files make the same zip.

use std::collections::BTreeMap;

use spekin_core::{
    ASSET_MAX_BYTES, AssetFile, BundleSource, HandoffFramework, HandoffRequest, ManifestLinkReason,
    Revision, handoff_bundle, sha256_hex, wanted_assets, zip_store,
};

const HOME: &str = r#"<!doctype html>
<link rel="icon" href="icon.ico">
<LINK REL='preload StyleSheet' href=../css/site.css?v=2>
<style>.hero { background: url( "../img/bg%20one.png" ) } /* url(commented.png) */</style>
<img src='../img/logo.png#top' srcset="../img/logo.png 1x, ../img/logo@2x.png 2x" alt="a > b">
<div style="background-image:url(&quot;../img/tile.png&quot;)"></div>
<script src="app.js"></script>
<script>document.write('<img src="from-script.png">')</script>
<!-- <img src="from-comment.png"> -->
<img src="https://cdn.example.com/x.png"><script src="//cdn.example.com/y.js"></script>
<img src="../../../etc/passwd"><img src="/rooted.png"><img src="../.od/secret.png">
<img src="data:image/png;base64,AA=="><img src="gone.png"><a href="other.html">x</a>
"#;
const SITE: &str = r#"@import "more.css"; @font-face { src: url('../img/font.woff2') }
a::after { content: "url(in-a-string.png)" } b { background: url(https://cdn.example.com/b.png) }"#;
/// Not UTF-8.
const BINARY: &[u8] = &[0x89, b'P', b'N', b'G', 0xff, 0x00, 0xfe];

fn source(assets: BTreeMap<String, AssetFile>) -> BundleSource {
    BundleSource {
        name: "Steel tracker".into(),
        frames: vec![
            (
                "pages/home.html".into(),
                Revision {
                    n: 2,
                    content: HOME.into(),
                },
            ),
            (
                "index.html".into(),
                Revision {
                    n: 1,
                    content: r#"<img src="img/logo.png"><img src="only-index.png">"#.into(),
                },
            ),
        ],
        design: None,
        planning: Vec::new(),
        assets,
    }
}

fn found(text: &[u8]) -> AssetFile {
    AssetFile::Found(text.to_vec())
}

/// Every file of the made-up project folder.
fn folder() -> BTreeMap<String, AssetFile> {
    let files: [(&str, &[u8]); 9] = [
        ("css/site.css", SITE.as_bytes()),
        (
            "css/more.css",
            b"p { background: url(../img/deep.png) } @import 'site.css';",
        ),
        ("img/bg one.png", BINARY),
        ("img/logo.png", BINARY),
        ("img/logo@2x.png", b"2x"),
        ("img/tile.png", b"tile"),
        ("img/font.woff2", b"font"),
        ("img/deep.png", b"deep"),
        ("pages/app.js", b"console.log('app')\n"),
    ];
    let mut all: BTreeMap<_, _> = files
        .into_iter()
        .map(|(path, data)| (path.to_owned(), found(data)))
        .collect();
    all.insert("pages/gone.png".into(), AssetFile::Missing);
    all.insert("only-index.png".into(), found(b"index only"));
    all
}

fn request(selected: Option<&[&str]>) -> HandoffRequest {
    HandoffRequest {
        framework: HandoffFramework::React,
        selected: selected.map(|s| s.iter().map(|&p| p.to_owned()).collect()),
        drafts: Vec::new(),
    }
}

const HOME_ONLY: Option<&[&str]> = Some(&["pages/home.html"]);

#[test]
fn the_files_to_read_are_found_page_by_page_and_through_stylesheets() {
    let all = folder();
    let mut have = BTreeMap::new();
    let first = wanted_assets(&source(have.clone()), &request(HOME_ONLY));
    assert_eq!(
        first,
        [
            "css/site.css",
            "img/bg one.png",
            "img/logo.png",
            "img/logo@2x.png",
            "img/tile.png",
            "pages/app.js",
            "pages/gone.png",
        ]
    );
    let mut rounds = Vec::new();
    loop {
        let wanted = wanted_assets(&source(have.clone()), &request(HOME_ONLY));
        if wanted.is_empty() {
            break;
        }
        for path in &wanted {
            have.insert(path.clone(), all[path].clone());
        }
        rounds.push(wanted);
    }
    assert_eq!(rounds[1], ["css/more.css", "img/font.woff2"]);
    assert_eq!(rounds[2], ["img/deep.png"]);
    assert_eq!(rounds.len(), 3);
    assert!(wanted_assets(&source(BTreeMap::new()), &request(Some(&[]))).is_empty());
}

#[test]
fn linked_files_are_bundled_beside_the_page_each_with_its_sha256() {
    let bundle = handoff_bundle(&source(folder()), &request(HOME_ONLY)).expect("bundle");
    let made = bundle.view.manifest.as_ref().expect("manifest");
    let names: Vec<&str> = bundle.files.iter().map(|f| f.0.as_str()).collect();
    assert_eq!(
        names,
        [
            "GUIDE.md",
            "MANIFEST.json",
            "frames/css/more.css",
            "frames/css/site.css",
            "frames/img/bg one.png",
            "frames/img/deep.png",
            "frames/img/font.woff2",
            "frames/img/logo.png",
            "frames/img/logo@2x.png",
            "frames/img/tile.png",
            "frames/pages/app.js",
            "frames/pages/home-r2.html",
        ]
    );
    assert_eq!(made.assets.len(), 9);
    for asset in &made.assets {
        let (_, data) = bundle
            .files
            .iter()
            .find(|f| f.0 == asset.name)
            .expect(&asset.name);
        assert_eq!(asset.sha256, sha256_hex(data), "{}", asset.name);
        assert_eq!(asset.bytes as usize, data.len());
        assert_eq!(asset.name, format!("frames/{}", asset.source));
        assert_eq!(asset.used_by, ["pages/home.html"]);
        let listed = bundle.view.files.iter().find(|f| f.path == asset.name);
        assert_eq!(listed.expect("listed").sha256, asset.sha256);
    }
    let logo = made.assets.iter().find(|a| a.source == "img/logo.png");
    assert_eq!(logo.expect("logo").sha256, sha256_hex(BINARY));
    let json = String::from_utf8(bundle.files[1].1.clone()).expect("json");
    assert!(json.contains(&sha256_hex(BINARY)));
}

#[test]
fn what_is_not_in_the_zip_is_listed_with_its_reason() {
    let bundle = handoff_bundle(&source(folder()), &request(HOME_ONLY)).expect("bundle");
    let made = bundle.view.manifest.expect("manifest");
    let left: Vec<(&str, ManifestLinkReason)> = made
        .unbundled
        .iter()
        .map(|l| (l.url.as_str(), l.reason))
        .collect();
    use ManifestLinkReason::{Missing, Outside, Remote};
    assert_eq!(
        left,
        [
            ("../../../etc/passwd", Outside),
            ("../.od/secret.png", Outside),
            ("//cdn.example.com/y.js", Remote),
            ("/rooted.png", Outside),
            ("https://cdn.example.com/b.png", Remote),
            ("https://cdn.example.com/x.png", Remote),
            ("pages/gone.png", Missing),
        ]
    );
    assert!(
        made.unbundled
            .iter()
            .all(|l| l.used_by == ["pages/home.html"])
    );
    let guide = String::from_utf8(bundle.files[0].1.clone()).expect("guide");
    assert!(guide.contains("## Linked files"));
    assert!(guide.contains("frames/img/logo.png"));
    assert!(guide.contains("https://cdn.example.com/x.png (remote address: listed, not fetched)"));
    assert!(guide.contains("pages/gone.png (not in the project folder)"));
    for ignored in [
        "data:image",
        "from-script",
        "from-comment",
        "commented",
        "in-a-string",
        "icon.ico",
        "other.html",
    ] {
        assert!(!guide.contains(ignored), "{ignored}");
    }
    // The copied prompt carries the text of text files, and only names the others.
    let prompt = bundle.view.prompt.expect("prompt");
    assert!(prompt.contains("===== file: frames/pages/app.js (sha256 "));
    assert!(prompt.contains("console.log('app')"));
    assert!(!prompt.contains("===== file: frames/img/logo.png"));
}

#[test]
fn the_zip_is_the_same_twice_and_a_changed_file_makes_a_new_manifest() {
    let make = |assets| handoff_bundle(&source(assets), &request(None)).expect("bundle");
    let (one, two) = (make(folder()), make(folder()));
    assert_eq!(zip_store(&one.files), zip_store(&two.files));
    let made = one.view.manifest.expect("manifest");
    // A file two pages link to is in the zip once and names both.
    let logo = made.assets.iter().find(|a| a.source == "img/logo.png");
    assert_eq!(
        logo.expect("logo").used_by,
        ["index.html", "pages/home.html"]
    );
    assert!(made.assets.iter().any(|a| a.source == "only-index.png"));
    let mut changed = folder();
    changed.insert("img/tile.png".into(), found(b"another tile"));
    let new = make(changed).view.manifest.expect("manifest");
    assert_ne!(new.manifest_id, made.manifest_id);
    // An unticked page takes its files with it.
    let home = handoff_bundle(&source(folder()), &request(HOME_ONLY)).expect("bundle");
    let home = home.view.manifest.expect("manifest");
    assert!(!home.assets.iter().any(|a| a.source == "only-index.png"));
}

#[test]
fn too_large_unread_and_clashing_files_are_listed_not_bundled() {
    let page = r#"<img src="a.png"><img src="A.png"><img src="big.png"><img src="huge.png"><img src="unread.png"><img src="index-r1.html">"#;
    let mut assets = BTreeMap::new();
    assets.insert("a.png".to_owned(), found(b"lower"));
    assets.insert("A.png".to_owned(), found(b"upper"));
    assets.insert("big.png".to_owned(), AssetFile::TooLarge);
    assets.insert("huge.png".to_owned(), found(&vec![0; ASSET_MAX_BYTES + 1]));
    assets.insert("index-r1.html".to_owned(), found(b"not the frame"));
    let mut source = source(assets);
    source.frames = vec![(
        "index.html".into(),
        Revision {
            n: 1,
            content: page.into(),
        },
    )];
    let bundle = handoff_bundle(&source, &request(None)).expect("bundle");
    let made = bundle.view.manifest.expect("manifest");
    let bundled: Vec<&str> = made.assets.iter().map(|a| a.source.as_str()).collect();
    assert_eq!(bundled, ["A.png"]);
    use ManifestLinkReason::{NameClash, TooLarge, Unread};
    let left: Vec<(&str, ManifestLinkReason)> = made
        .unbundled
        .iter()
        .map(|l| (l.url.as_str(), l.reason))
        .collect();
    assert_eq!(
        left,
        [
            ("a.png", NameClash),
            ("big.png", TooLarge),
            ("huge.png", TooLarge),
            ("index-r1.html", NameClash),
            ("unread.png", Unread),
        ]
    );
    // The frame itself is the accepted page.
    let frame = bundle.files.iter().find(|f| f.0 == "frames/index-r1.html");
    assert_eq!(frame.expect("frame").1, page.as_bytes());
}

#[test]
fn a_page_without_links_makes_the_manifest_it_made_before() {
    let mut plain = source(BTreeMap::new());
    plain.frames = vec![(
        "index.html".into(),
        Revision {
            n: 1,
            content: "<h1>plain</h1>".into(),
        },
    )];
    let bundle = handoff_bundle(&plain, &request(None)).expect("bundle");
    let json = String::from_utf8(bundle.files[1].1.clone()).expect("json");
    assert!(
        !json.contains("\"assets\"") && !json.contains("\"unbundled\""),
        "{json}"
    );
}

#[test]
fn hostile_pages_are_read_quickly() {
    for page in [
        "<".repeat(300_000),
        "<img ".repeat(60_000),
        "<img src=\"".repeat(30_000),
        "<style>".to_owned() + &"url(".repeat(150_000),
        "<style>".to_owned() + &"/*".repeat(300_000),
        "<script>".to_owned() + &"</".repeat(300_000),
        "<!--".repeat(150_000),
        "<img src=a/".to_owned() + &"../".repeat(200_000),
    ] {
        let mut hostile = source(BTreeMap::new());
        hostile.frames = vec![(
            "index.html".into(),
            Revision {
                n: 1,
                content: page,
            },
        )];
        let started = std::time::Instant::now();
        let _ = wanted_assets(&hostile, &request(None));
        let _ = handoff_bundle(&hostile, &request(None)).expect("bundle");
        assert!(started.elapsed().as_secs() < 5, "{:?}", started.elapsed());
    }
}
