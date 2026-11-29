//! OD-A6: what leaves a real project. The hand-off (S34) and the export (S25) bundle accepted
//! revisions only, and the same selection always makes the same bytes.

use spekin_core::{
    ArtifactRevisionState, AuditAction, AuditEvent, AuditLog, BundleError, BundleSource, ExportOf,
    HandoffFramework, HandoffRequest, ManifestError, ManifestInputStatus, PlanningArtifact,
    Revision, crc32, export_bundle, handoff_bundle, last_export, sha256_hex, zip_store,
};

fn rev(n: u32, content: &str) -> Revision {
    Revision {
        n,
        content: content.to_owned(),
    }
}

fn source() -> BundleSource {
    BundleSource {
        name: "Steel tracker".into(),
        frames: vec![
            ("pages/about.html".into(), rev(1, "<p>about</p>")),
            ("index.html".into(), rev(2, "<h1>two</h1>")),
        ],
        design: None,
        planning: vec![(PlanningArtifact::Spec, rev(1, "# Spec\n"))],
        assets: Default::default(),
    }
}

fn request(selected: Option<&[&str]>, drafts: &[&str]) -> HandoffRequest {
    HandoffRequest {
        framework: HandoffFramework::React,
        selected: selected.map(|s| s.iter().map(|&p| p.to_owned()).collect()),
        drafts: drafts.iter().map(|&p| p.to_owned()).collect(),
    }
}

/// The entries of a stored zip: name and bytes, read from the local file headers.
fn entries(zip: &[u8]) -> Vec<(String, Vec<u8>)> {
    let u16_at = |i: usize| u16::from_le_bytes([zip[i], zip[i + 1]]) as usize;
    let u32_at = |i: usize| u32::from_le_bytes([zip[i], zip[i + 1], zip[i + 2], zip[i + 3]]);
    let mut at = 0;
    let mut out = Vec::new();
    while u32_at(at) == 0x0403_4b50 {
        assert_eq!(u16_at(at + 8), 0, "stored, not compressed");
        assert_eq!((u16_at(at + 10), u16_at(at + 12)), (0, 0x21), "fixed time");
        let size = u32_at(at + 18) as usize;
        let name_len = u16_at(at + 26);
        assert_eq!(u16_at(at + 28), 0, "no extra field");
        let name = String::from_utf8(zip[at + 30..at + 30 + name_len].to_vec()).unwrap();
        let data = zip[at + 30 + name_len..at + 30 + name_len + size].to_vec();
        assert_eq!(u32_at(at + 14), crc32(&data), "{name}");
        out.push((name, data));
        at += 30 + name_len + size;
    }
    assert_eq!(u32_at(at), 0x0201_4b50, "central directory follows");
    assert_eq!(u32_at(zip.len() - 22), 0x0605_4b50, "end record");
    assert_eq!(u16_at(zip.len() - 12), out.len());
    out
}

#[test]
fn crc32_matches_the_published_check_value() {
    assert_eq!(crc32(b"123456789"), 0xCBF4_3926);
    assert_eq!(crc32(b""), 0);
}

#[test]
fn a_zip_holds_the_files_in_name_order_whatever_order_they_came_in() {
    let a = ("b.md".to_owned(), b"two".to_vec());
    let b = ("a.md".to_owned(), "un — ü".as_bytes().to_vec());
    let one = zip_store(&[a.clone(), b.clone()]);
    let two = zip_store(&[b.clone(), a.clone()]);
    assert_eq!(one, two);
    assert_eq!(entries(&one), vec![b, a]);
}

#[test]
fn every_accepted_revision_is_bundled_by_default_with_its_sha256() {
    let bundle = handoff_bundle(&source(), &request(None, &[])).unwrap();
    let manifest = bundle.view.manifest.clone().unwrap();
    let rows: Vec<_> = manifest
        .artifacts
        .iter()
        .map(|a| (a.artifact_id.as_str(), a.name.as_str(), a.revision_n))
        .collect();
    assert_eq!(
        rows,
        vec![
            ("index.html", "frames/index-r2.html", 2),
            ("pages/about.html", "frames/pages/about-r1.html", 1),
        ]
    );
    assert_eq!(manifest.spec_rev, "r1");
    assert_eq!(manifest.framework, "react");
    assert!(manifest.manifest_id.starts_with("m-"));
    let zip = zip_store(&bundle.files);
    let files = entries(&zip);
    for artifact in &manifest.artifacts {
        let (_, data) = files.iter().find(|(n, _)| *n == artifact.name).unwrap();
        assert_eq!(
            sha256_hex(std::str::from_utf8(data).unwrap()),
            artifact.sha256
        );
    }
    let names: Vec<_> = files.iter().map(|(n, _)| n.as_str()).collect();
    assert_eq!(
        names,
        vec![
            "GUIDE.md",
            "MANIFEST.json",
            "frames/index-r2.html",
            "frames/pages/about-r1.html"
        ]
    );
    // The view lists every file of the zip with its size and hash.
    for listed in &bundle.view.files {
        let (_, data) = files.iter().find(|(n, _)| *n == listed.path).unwrap();
        assert_eq!(listed.bytes as usize, data.len());
        assert_eq!(
            listed.sha256,
            sha256_hex(std::str::from_utf8(data).unwrap())
        );
    }
    assert_eq!(bundle.view.files.len(), files.len());
    let written = &files.iter().find(|(n, _)| n == "MANIFEST.json").unwrap().1;
    assert_eq!(
        std::str::from_utf8(written).unwrap(),
        manifest.to_json().unwrap() + "\n"
    );
}

#[test]
fn missing_inputs_are_named_and_never_invented() {
    let manifest = handoff_bundle(&source(), &request(None, &[]))
        .unwrap()
        .view
        .manifest
        .unwrap();
    let labels: Vec<_> = manifest
        .required_inputs
        .iter()
        .map(|i| i.label.as_str())
        .collect();
    assert_eq!(
        labels,
        vec![
            "DESIGN.md: missing",
            "PRD: missing",
            "Screenshots: missing",
            "Specification: r1"
        ]
    );
    let none = BundleSource {
        planning: vec![],
        ..source()
    };
    let manifest = handoff_bundle(&none, &request(None, &[]))
        .unwrap()
        .view
        .manifest
        .unwrap();
    assert_eq!(manifest.spec_rev, "none");
    assert!(
        manifest
            .required_inputs
            .iter()
            .all(|i| i.status == ManifestInputStatus::Missing)
    );
}

#[test]
fn an_accepted_design_system_is_an_item_of_the_hand_off() {
    let with = BundleSource {
        design: Some(rev(3, "# Design system\n")),
        ..source()
    };
    let bundle = handoff_bundle(&with, &request(None, &[])).unwrap();
    let manifest = bundle.view.manifest.unwrap();
    let design = manifest
        .artifacts
        .iter()
        .find(|a| a.artifact_id == "design")
        .unwrap();
    assert_eq!((design.name.as_str(), design.revision_n), ("DESIGN.md", 3));
    assert!(bundle.files.iter().any(|(n, _)| n == "DESIGN.md"));
    assert!(
        manifest
            .required_inputs
            .iter()
            .any(|i| i.label == "DESIGN.md: r3")
    );
}

#[test]
fn drafts_and_takes_are_left_out_with_their_reason() {
    let drafts = [
        "index.html",
        "new.html",
        "index.take-ab-1.html",
        "DESIGN.md",
    ];
    let bundle = handoff_bundle(&source(), &request(None, &drafts)).unwrap();
    let manifest = bundle.view.manifest.clone().unwrap();
    let left: Vec<_> = manifest
        .exclusions
        .iter()
        .map(|e| (e.artifact_id.as_str(), e.revision_label.as_str(), e.state))
        .collect();
    assert_eq!(
        left,
        vec![
            ("design", "draft", ArtifactRevisionState::Draft),
            ("index.html", "draft", ArtifactRevisionState::Draft),
            (
                "index.take-ab-1.html",
                "take",
                ArtifactRevisionState::Pending
            ),
            ("new.html", "draft", ArtifactRevisionState::Draft),
        ]
    );
    let reason = |id: &str| {
        manifest
            .exclusions
            .iter()
            .find(|e| e.artifact_id == id)
            .unwrap()
            .reason
            .clone()
    };
    assert_eq!(
        reason("index.html"),
        "Draft newer than the accepted r2, not accepted. Accept it in review first."
    );
    assert_eq!(
        reason("new.html"),
        "Draft, never accepted. Accept it in review first."
    );
    assert_eq!(
        reason("index.take-ab-1.html"),
        "A take (alternative) is never bundled. Pick it, then accept the frame."
    );
    // Only the accepted text is in the zip.
    assert!(
        bundle
            .files
            .iter()
            .all(|(n, _)| !n.contains("new") && !n.contains("take"))
    );
    // The list shows the same: an accepted frame stays tickable, a draft or take does not.
    let item = |id: &str| bundle.view.items.iter().find(|i| i.id == id).unwrap();
    assert_eq!(item("index.html").accepted_n, Some(2));
    assert!(item("index.html").selected);
    assert_eq!(
        item("index.html").left_out.as_deref(),
        Some(reason("index.html").as_str())
    );
    assert_eq!(item("new.html").accepted_n, None);
    assert!(!item("new.html").selected);
    assert_eq!(item("index.take-ab-1.html").kind, "take");
    assert_eq!(item("design").accepted_n, None);
}

#[test]
fn a_draft_or_a_take_cannot_be_ticked() {
    let drafts = ["new.html", "index.take-ab-1.html"];
    let err = |id: &str| {
        handoff_bundle(&source(), &request(Some(&["index.html", id]), &drafts)).unwrap_err()
    };
    assert!(matches!(
        err("new.html"),
        BundleError::Manifest(ManifestError::DraftNotAccepted { .. })
    ));
    assert!(matches!(
        err("index.take-ab-1.html"),
        BundleError::Manifest(ManifestError::NotSelectable { .. })
    ));
    assert!(matches!(
        err("nothing.html"),
        BundleError::Manifest(ManifestError::NotFound { .. })
    ));
}

#[test]
fn nothing_ticked_makes_a_list_and_no_manifest() {
    let bundle = handoff_bundle(&source(), &request(Some(&[]), &[])).unwrap();
    assert!(bundle.view.manifest.is_none());
    assert!(bundle.view.files.is_empty() && bundle.files.is_empty());
    assert!(bundle.view.prompt.is_none());
    assert_eq!(bundle.view.items.len(), 2);
}

#[test]
fn the_same_selection_is_byte_identical_and_a_new_accept_makes_a_new_manifest() {
    let one = handoff_bundle(&source(), &request(None, &["new.html"])).unwrap();
    let two = handoff_bundle(&source(), &request(None, &["new.html"])).unwrap();
    assert_eq!(zip_store(&one.files), zip_store(&two.files));
    assert_eq!(one.view.prompt, two.view.prompt);
    // The order the accepted revisions are read in does not matter.
    let mut turned = source();
    turned.frames.reverse();
    let three = handoff_bundle(&turned, &request(None, &["new.html"])).unwrap();
    assert_eq!(zip_store(&one.files), zip_store(&three.files));

    let mut next = source();
    next.frames[1] = ("index.html".into(), rev(3, "<h1>three</h1>"));
    let four = handoff_bundle(&next, &request(None, &["new.html"])).unwrap();
    let id = |b: &spekin_core::Bundle| b.view.manifest.as_ref().unwrap().manifest_id.clone();
    assert_ne!(id(&one), id(&four));
    // Another framework or another selection is another manifest too.
    let vue = HandoffRequest {
        framework: HandoffFramework::Vue,
        ..request(None, &["new.html"])
    };
    assert_ne!(id(&one), id(&handoff_bundle(&source(), &vue).unwrap()));
    let some = request(Some(&["index.html"]), &["new.html"]);
    assert_ne!(id(&one), id(&handoff_bundle(&source(), &some).unwrap()));
}

#[test]
fn the_prompt_and_the_guide_carry_the_manifest_the_framework_and_the_files() {
    let vue = HandoffRequest {
        framework: HandoffFramework::Vue,
        ..request(Some(&["index.html"]), &["new.html"])
    };
    let bundle = handoff_bundle(&source(), &vue).unwrap();
    let manifest = bundle.view.manifest.unwrap();
    let prompt = bundle.view.prompt.unwrap();
    let guide = &bundle
        .files
        .iter()
        .find(|(n, _)| n == "GUIDE.md")
        .unwrap()
        .1;
    let guide = std::str::from_utf8(guide).unwrap();
    for text in [prompt.as_str(), guide] {
        assert!(text.contains(&manifest.manifest_id));
        assert!(text.contains("Vue 3"));
        assert!(text.contains("frames/index-r2.html"));
        assert!(text.contains(&manifest.artifacts[0].sha256));
        assert!(text.contains("PRD: missing"));
        assert!(text.contains("new.html"), "says what is left out");
    }
    assert!(prompt.contains("<h1>two</h1>"), "the accepted page itself");
    assert!(!prompt.contains("<p>about</p>"), "not ticked, not sent");
}

#[test]
fn nothing_in_a_bundle_is_a_link_or_expires() {
    let bundle = handoff_bundle(&source(), &request(None, &[])).unwrap();
    let json = serde_json::to_string(&bundle.view.manifest)
        .unwrap()
        .to_lowercase();
    for word in ["http", "url", "token", "expir", "share"] {
        assert!(!json.contains(word), "{word}");
    }
}

#[test]
fn paths_that_would_unpack_onto_each_other_get_their_own_names() {
    let twins = BundleSource {
        frames: vec![
            ("A.html".into(), rev(1, "upper")),
            ("a.html".into(), rev(1, "lower")),
        ],
        ..source()
    };
    let manifest = handoff_bundle(&twins, &request(None, &[]))
        .unwrap()
        .view
        .manifest
        .unwrap();
    let mut names: Vec<_> = manifest
        .artifacts
        .iter()
        .map(|a| a.name.to_lowercase())
        .collect();
    names.sort();
    names.dedup();
    assert_eq!(names.len(), 2);
}

#[test]
fn the_export_is_the_accepted_markdown_with_its_own_manifest() {
    let with = BundleSource {
        design: Some(rev(1, "# Design system\n")),
        planning: vec![
            (PlanningArtifact::Interview, rev(2, "# Interview\n")),
            (PlanningArtifact::Spec, rev(1, "# Spec\n")),
        ],
        ..source()
    };
    let drafts = ["pitch.md".to_owned(), "spec.md".to_owned()];
    let bundle = export_bundle(&with, &drafts).unwrap();
    let manifest = bundle.view.manifest.clone().unwrap();
    assert!(manifest.manifest_id.starts_with("x-"));
    assert_eq!(manifest.framework, "markdown");
    assert_eq!(manifest.spec_rev, "r1");
    let names: Vec<_> = bundle.files.iter().map(|(n, _)| n.as_str()).collect();
    assert_eq!(
        names,
        vec!["DESIGN.md", "MANIFEST.json", "interview.md", "spec.md"]
    );
    for a in &manifest.artifacts {
        let (_, data) = bundle.files.iter().find(|(n, _)| *n == a.name).unwrap();
        assert_eq!(sha256_hex(std::str::from_utf8(data).unwrap()), a.sha256);
    }
    let spec = &bundle.files.iter().find(|(n, _)| n == "spec.md").unwrap().1;
    assert_eq!(spec, b"# Spec\n", "the accepted text, not the draft");
    let left: Vec<_> = manifest
        .exclusions
        .iter()
        .map(|e| (e.name.as_str(), e.reason.as_str()))
        .collect();
    assert_eq!(
        left,
        vec![
            ("pitch.md", "Draft, never accepted. Accept it first."),
            (
                "spec.md",
                "Draft newer than the accepted r1, not accepted. Accept it first."
            ),
        ]
    );
    let labels: Vec<_> = manifest
        .required_inputs
        .iter()
        .map(|i| i.label.as_str())
        .collect();
    assert_eq!(
        labels,
        vec![
            "DESIGN.md: r1",
            "Decision log: missing",
            "Interview: r2",
            "Pitch: missing",
            "Specification: r1"
        ]
    );
    assert!(bundle.view.prompt.is_none());
    assert_eq!(
        zip_store(&bundle.files),
        zip_store(&export_bundle(&with, &drafts).unwrap().files)
    );
}

#[test]
fn an_export_with_nothing_accepted_lists_the_drafts_and_makes_no_manifest() {
    let empty = BundleSource {
        name: "Empty".into(),
        frames: vec![("index.html".into(), rev(1, "<p/>"))],
        design: None,
        planning: vec![],
        assets: Default::default(),
    };
    let bundle = export_bundle(&empty, &["spec.md".to_owned()]).unwrap();
    assert!(bundle.view.manifest.is_none() && bundle.files.is_empty());
    assert_eq!(bundle.view.items.len(), 5);
    let spec = bundle.view.items.iter().find(|i| i.id == "spec").unwrap();
    assert_eq!(
        spec.left_out.as_deref(),
        Some("Draft, never accepted. Accept it first.")
    );
}

#[test]
fn the_last_export_names_what_was_accepted_or_reverted_since() {
    let mut log = AuditLog::new();
    let mut add = |action, target: &str| {
        let event = AuditEvent {
            actor: "owner".into(),
            action,
            target_id: target.into(),
            revision: None,
            reason: String::new(),
        };
        log.append(event, 1);
    };
    add(AuditAction::Accept, "frame:index.html");
    add(AuditAction::Export, "handoff:m-1");
    add(AuditAction::Export, "export:x-1");
    add(AuditAction::Accept, "spec");
    add(AuditAction::Reject, "frame:new.html");
    add(AuditAction::Accept, "frame:index.html");
    add(AuditAction::Revert, "frame:index.html");
    add(AuditAction::Accept, "design");
    let entries = log.entries();
    let seen = last_export(entries, ExportOf::Handoff).unwrap();
    assert_eq!(seen.manifest_id, "m-1");
    assert_eq!(seen.changed, ["index.html", "DESIGN.md"]);
    let seen = last_export(entries, ExportOf::Export).unwrap();
    assert_eq!(seen.manifest_id, "x-1");
    assert_eq!(seen.changed, ["spec.md", "DESIGN.md"]);
    assert_eq!(last_export(&entries[..1], ExportOf::Handoff), None);
}

#[test]
fn a_reported_draft_that_is_not_a_project_page_adds_no_line_to_the_guide() {
    let odd = BundleSource {
        name: "Steel\n## Files\n- planted".into(),
        ..source()
    };
    let drafts = [
        "x.html\n## Files\n- planted.html",
        "../up.html",
        "notes.md",
        ".hidden/a.html",
    ];
    let bundle = handoff_bundle(&odd, &request(None, &drafts)).unwrap();
    assert!(bundle.view.manifest.unwrap().exclusions.is_empty());
    assert_eq!(bundle.view.items.len(), 2);
    let prompt = bundle.view.prompt.unwrap();
    assert_eq!(prompt.matches("\n## Files\n").count(), 1, "{prompt}");
}
