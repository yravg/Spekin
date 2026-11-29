//! RA-1: the file store keeps many projects on disk and keeps them across restarts.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

use spekin_core::store::test_support;
use spekin_core::{
    CreateProjectRequest, ProjectDomain, ProjectRecord, Revision, Store, StoreError, delete,
    live_projects, new_project, new_project_state, next_created_at, restore,
};
use spekin_store_fs::{FsStore, data_dir};

/// A fresh directory, removed when the test ends.
struct TempDir(PathBuf);

impl TempDir {
    fn new() -> Self {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let path = std::env::temp_dir().join(format!(
            "spekin-fs-test-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = std::fs::remove_dir_all(&path);
        std::fs::create_dir_all(&path).expect("temp dir");
        Self(path)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

async fn create(store: &FsStore, name: &str) -> ProjectRecord {
    let existing = store.projects().await.expect("list");
    let record = new_project(
        &CreateProjectRequest {
            domain: ProjectDomain::Control,
            idea: format!("{name}: see cost and schedule variance every week."),
            name: Some(name.to_owned()),
        },
        next_created_at(1_000, &existing),
        |id| existing.iter().any(|r| r.id == id),
    )
    .expect("valid request");
    store
        .create_project(&record, &new_project_state())
        .await
        .expect("create");
    record
}

async fn listed(store: &FsStore) -> Vec<String> {
    live_projects(
        store.projects().await.expect("list"),
        &store.entries().await.expect("entries"),
    )
    .into_iter()
    .map(|r| r.id)
    .collect()
}

/// Every file and folder under `root`, relative to it.
fn tree(root: &Path) -> Vec<String> {
    fn walk(root: &Path, dir: &Path, out: &mut Vec<String>) {
        for item in std::fs::read_dir(dir).expect("read dir") {
            let path = item.expect("dir item").path();
            out.push(path.strip_prefix(root).unwrap().display().to_string());
            if path.is_dir() {
                walk(root, &path, out);
            }
        }
    }
    let mut out = Vec::new();
    walk(root, root, &mut out);
    out.sort();
    out
}

#[tokio::test]
async fn fs_store_passes_the_shared_suite() {
    let dir = TempDir::new();
    let store = FsStore::open(&dir.0).expect("open");
    let (project_id, seed) = test_support::seed();
    store.seed(&project_id, &seed).expect("seed");
    test_support::run_suite(&store).await;
}

#[tokio::test]
async fn a_new_store_is_empty() {
    let dir = TempDir::new();
    let store = FsStore::open(dir.0.join("not/yet/there")).expect("open creates the folder");
    assert!(store.projects().await.unwrap().is_empty());
    assert!(store.entries().await.unwrap().is_empty());
    assert!(store.library().await.unwrap().list().is_empty());
    assert!(store.skills_audit().await.unwrap().0.entries().is_empty());
}

#[tokio::test]
async fn created_projects_are_listed_newest_first_and_survive_a_reload() {
    let dir = TempDir::new();
    let (first, second) = {
        let store = FsStore::open(&dir.0).expect("open");
        let first = create(&store, "Yard costs").await;
        let second = create(&store, "Permit renewals").await;
        assert_eq!(listed(&store).await, [second.id.clone(), first.id.clone()]);
        (first, second)
    };

    let store = FsStore::open(&dir.0).expect("open again");
    assert_eq!(listed(&store).await, [second.id.clone(), first.id.clone()]);
    assert_eq!(
        store.project(&first.id).await.unwrap(),
        Some(first.project.clone())
    );
    assert_eq!(
        store.stages(&first.id).await.unwrap(),
        Some(first.stages.clone())
    );
    assert_eq!(
        store.load_state(&first.id).await.unwrap(),
        Some(new_project_state())
    );
    let mut all = store.projects().await.unwrap();
    all.sort_by_key(|r| r.created_at);
    assert_eq!(all, [first, second]);
}

#[tokio::test]
async fn the_layout_is_one_folder_per_project_with_no_temp_files_left() {
    let dir = TempDir::new();
    let store = FsStore::open(&dir.0).expect("open");
    let record = create(&store, "Yard costs").await;
    let state = store.load_state(&record.id).await.unwrap().unwrap();
    store.save_state(&record.id, &state).await.unwrap();
    assert_eq!(
        tree(&dir.0),
        [
            "projects",
            "projects/yard-costs",
            "projects/yard-costs/entry.json",
            "projects/yard-costs/project.json",
            "projects/yard-costs/state.json",
        ]
    );
}

#[tokio::test]
async fn delete_and_restore_survive_a_reload() {
    let dir = TempDir::new();
    let id = {
        let store = FsStore::open(&dir.0).expect("open");
        let record = create(&store, "Yard costs").await;
        let entry = store.entries().await.unwrap()[&record.id].clone();
        store
            .put_entry(&delete(entry, 2_000).unwrap())
            .await
            .unwrap();
        record.id
    };

    let store = FsStore::open(&dir.0).expect("open again");
    assert!(listed(&store).await.is_empty(), "deleted stays deleted");
    let entry = store.entries().await.unwrap()[&id].clone();
    assert_eq!(entry.deleted_at, Some(2_000));
    // Deleting never removes the project's files.
    assert!(store.project(&id).await.unwrap().is_some());
    store
        .put_entry(&restore(entry, 3_000).unwrap())
        .await
        .unwrap();

    let store = FsStore::open(&dir.0).expect("open a third time");
    assert_eq!(listed(&store).await, [id]);
}

#[tokio::test]
async fn revisions_and_state_survive_a_reload_and_stale_writes_change_nothing() {
    let dir = TempDir::new();
    let (project_id, seed) = test_support::seed();
    let store = FsStore::open(&dir.0).expect("open");
    store.seed(&project_id, &seed).expect("seed");
    let next = Revision {
        n: 2,
        content: "second".to_owned(),
    };
    let state = store.load_state(&project_id).await.unwrap().unwrap();
    store
        .update_revision_and_state(&project_id, "spec", 1, &next, &state)
        .await
        .unwrap();
    // The same state again is stale now: neither half is written.
    let third = Revision {
        n: 3,
        content: "third".to_owned(),
    };
    assert!(matches!(
        store
            .update_revision_and_state(&project_id, "spec", 2, &third, &state)
            .await,
        Err(StoreError::StaleState {
            base: 1,
            current: 2
        })
    ));

    let store = FsStore::open(&dir.0).expect("open again");
    assert_eq!(
        store.revision(&project_id, "spec").await.unwrap(),
        Some(next)
    );
    assert_eq!(
        store
            .load_state(&project_id)
            .await
            .unwrap()
            .unwrap()
            .version,
        2
    );
}

#[tokio::test]
async fn an_id_that_could_leave_the_data_folder_is_refused() {
    let dir = TempDir::new();
    let root = dir.0.join("data");
    let store = FsStore::open(&root).expect("open");
    let mut record = create(&store, "Yard costs").await;
    let before = tree(&dir.0);

    for id in ["..", "../outside", "a/b", "/etc", "", ".hidden", "UPPER"] {
        assert_eq!(store.project(id).await.unwrap(), None, "{id:?}");
        assert_eq!(store.load_state(id).await.unwrap(), None, "{id:?}");
        assert_eq!(store.revision(id, "spec").await.unwrap(), None, "{id:?}");
        record.id = id.to_owned();
        assert!(
            store
                .create_project(&record, &new_project_state())
                .await
                .is_err(),
            "{id:?}"
        );
        assert!(
            store.save_state(id, &new_project_state()).await.is_err(),
            "{id:?}"
        );
        assert!(
            store.put_entry(&record.new_entry()).await.is_err(),
            "{id:?}"
        );
    }
    assert_eq!(tree(&dir.0), before, "nothing was written anywhere");
}

#[tokio::test]
async fn leftovers_of_an_interrupted_write_are_ignored() {
    let dir = TempDir::new();
    let store = FsStore::open(&dir.0).expect("open");
    let record = create(&store, "Yard costs").await;
    // A half-made project folder and a half-written file, as a crash would leave them.
    let half = dir.0.join("projects/.new-other-1");
    std::fs::create_dir_all(&half).unwrap();
    std::fs::write(half.join("project.json"), "{").unwrap();
    std::fs::write(dir.0.join("projects/yard-costs/.state.json.tmp"), "{").unwrap();

    let store = FsStore::open(&dir.0).expect("open again");
    assert_eq!(listed(&store).await, [record.id.clone()]);
    assert!(store.load_state(&record.id).await.unwrap().is_some());
}

#[tokio::test]
async fn a_damaged_file_is_an_error_that_names_it_not_an_empty_list() {
    let dir = TempDir::new();
    let store = FsStore::open(&dir.0).expect("open");
    create(&store, "Yard costs").await;
    std::fs::write(dir.0.join("projects/yard-costs/project.json"), "{ nope").unwrap();

    let Err(StoreError::Backend(message)) = store.projects().await else {
        panic!("a damaged project.json must be reported");
    };
    assert!(message.contains("yard-costs/project.json"), "{message}");
    assert!(
        !message.contains(&dir.0.display().to_string()),
        "the API must not see the data folder's path: {message}"
    );
}

#[test]
fn the_data_folder_is_spekin_data_or_dot_spekin_in_home() {
    let os = |s: &str| Some(OsString::from(s));
    assert_eq!(
        data_dir(os("/tmp/spk"), os("/home/u")).unwrap(),
        PathBuf::from("/tmp/spk")
    );
    assert_eq!(
        data_dir(None, os("/home/u")).unwrap(),
        PathBuf::from("/home/u/.spekin")
    );
    assert_eq!(
        data_dir(os(""), os("/home/u")).unwrap(),
        PathBuf::from("/home/u/.spekin")
    );
    assert!(data_dir(None, None).is_err());
}
