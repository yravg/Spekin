//! OD-A2: the file store keeps many projects on disk and keeps them across restarts.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

use spekin_core::store::test_support;
use spekin_core::{
    InitProjectRequest, ProjectDomain, ProjectRecord, Revision, Store, StoreError, delete,
    new_project_record, new_project_state, restore,
};
use spekin_store_fs::FsStore;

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

fn record(id: &str, name: &str) -> ProjectRecord {
    new_project_record(
        id,
        &InitProjectRequest {
            name: name.to_owned(),
            domain: Some(ProjectDomain::Control),
            idea: Some(format!(
                "{name}: see cost and schedule variance every week."
            )),
        },
        1_000,
    )
    .expect("valid project")
}

fn init(store: &FsStore, id: &str, name: &str) -> ProjectRecord {
    store
        .init(&record(id, name), &new_project_state())
        .expect("init")
}

fn ids(store: &FsStore) -> Vec<String> {
    store
        .list()
        .expect("list")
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
    assert!(store.list().unwrap().is_empty());
    assert!(store.entries().await.unwrap().is_empty());
    assert!(!store.contains("anything"));
    assert!(store.library().await.unwrap().list().is_empty());
}

#[tokio::test]
async fn many_projects_are_kept_and_survive_a_reload() {
    let dir = TempDir::new();
    let (first, second) = {
        let store = FsStore::open(&dir.0).expect("open");
        (
            init(&store, "p-one", "Yard costs"),
            init(&store, "p-two", "Permit renewals"),
        )
    };

    let store = FsStore::open(&dir.0).expect("open again");
    assert_eq!(ids(&store), ["p-one", "p-two"]);
    assert_eq!(store.get("p-one").unwrap(), Some(first.clone()));
    assert_eq!(store.get("p-two").unwrap(), Some(second));
    assert_eq!(
        store.project("p-one").await.unwrap(),
        Some(first.project.clone())
    );
    assert_eq!(
        store.stages("p-one").await.unwrap(),
        Some(first.stages.clone())
    );
    assert_eq!(
        store.load_state("p-one").await.unwrap(),
        Some(new_project_state())
    );
    assert_eq!(store.entries().await.unwrap()["p-one"], first.new_entry());
}

#[tokio::test]
async fn initialising_again_changes_nothing() {
    let dir = TempDir::new();
    let store = FsStore::open(&dir.0).expect("open");
    let first = init(&store, "p-one", "Yard costs");
    let state = store.load_state("p-one").await.unwrap().unwrap();
    store.save_state("p-one", &state).await.unwrap();
    let entry = store.entries().await.unwrap()["p-one"].clone();
    store
        .put_entry(&delete(entry, 2_000).unwrap())
        .await
        .unwrap();

    let again = store
        .init(&record("p-one", "Another name"), &new_project_state())
        .expect("idempotent");

    assert_eq!(again, first, "the stored record wins");
    assert_eq!(store.load_state("p-one").await.unwrap().unwrap().version, 2);
    assert!(store.entries().await.unwrap()["p-one"].is_deleted());
    assert_eq!(ids(&store), ["p-one"]);
}

#[tokio::test]
async fn ids_that_differ_only_by_case_are_different_projects() {
    let dir = TempDir::new();
    let store = FsStore::open(&dir.0).expect("open");
    init(&store, "Abc", "Upper");
    assert!(
        !store.contains("abc"),
        "a case-insensitive disk must not match"
    );
    assert_eq!(store.get("abc").unwrap(), None);
    init(&store, "abc", "Lower");
    assert_eq!(store.get("Abc").unwrap().unwrap().project.name, "Upper");
    assert_eq!(store.get("abc").unwrap().unwrap().project.name, "Lower");
    assert_eq!(ids(&store), ["Abc", "abc"]);
}

#[tokio::test]
async fn the_layout_is_one_folder_per_project_with_no_temp_files_left() {
    let dir = TempDir::new();
    let store = FsStore::open(&dir.0).expect("open");
    init(&store, "p-one", "Yard costs");
    let state = store.load_state("p-one").await.unwrap().unwrap();
    store.save_state("p-one", &state).await.unwrap();
    assert_eq!(
        tree(&dir.0),
        [
            "projects",
            "projects/p-one",
            "projects/p-one/entry.json",
            "projects/p-one/project.json",
            "projects/p-one/state.json",
        ]
    );
}

#[tokio::test]
async fn delete_and_restore_survive_a_reload() {
    let dir = TempDir::new();
    {
        let store = FsStore::open(&dir.0).expect("open");
        init(&store, "p-one", "Yard costs");
        let entry = store.entries().await.unwrap()["p-one"].clone();
        store
            .put_entry(&delete(entry, 2_000).unwrap())
            .await
            .unwrap();
    }

    let store = FsStore::open(&dir.0).expect("open again");
    let entry = store.entries().await.unwrap()["p-one"].clone();
    assert_eq!(entry.deleted_at, Some(2_000));
    // Deleting never removes the project's files.
    assert!(store.get("p-one").unwrap().is_some());
    store
        .put_entry(&restore(entry, 3_000).unwrap())
        .await
        .unwrap();

    let store = FsStore::open(&dir.0).expect("open a third time");
    assert!(!store.entries().await.unwrap()["p-one"].is_deleted());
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
    let mut bad = init(&store, "p-one", "Yard costs");
    let before = tree(&dir.0);

    for id in ["..", "../outside", "a/b", "/etc", "", ".hidden", "~up"] {
        assert!(!store.contains(id), "{id:?}");
        assert_eq!(store.project(id).await.unwrap(), None, "{id:?}");
        assert_eq!(store.load_state(id).await.unwrap(), None, "{id:?}");
        assert_eq!(store.revision(id, "spec").await.unwrap(), None, "{id:?}");
        bad.id = id.to_owned();
        assert!(store.init(&bad, &new_project_state()).is_err(), "{id:?}");
        assert!(
            store.save_state(id, &new_project_state()).await.is_err(),
            "{id:?}"
        );
        assert!(store.put_entry(&bad.new_entry()).await.is_err(), "{id:?}");
    }
    assert_eq!(tree(&dir.0), before, "nothing was written anywhere");
}

#[tokio::test]
async fn leftovers_of_an_interrupted_write_are_ignored() {
    let dir = TempDir::new();
    let store = FsStore::open(&dir.0).expect("open");
    init(&store, "p-one", "Yard costs");
    // A half-made project folder and a half-written file, as a crash would leave them.
    let half = dir.0.join("projects/.new-1-1");
    std::fs::create_dir_all(&half).unwrap();
    std::fs::write(half.join("project.json"), "{").unwrap();
    std::fs::write(dir.0.join("projects/p-one/.state.json.1-9.tmp"), "{").unwrap();

    let store = FsStore::open(&dir.0).expect("open again");
    assert_eq!(ids(&store), ["p-one"]);
    assert!(store.load_state("p-one").await.unwrap().is_some());
}

#[tokio::test]
async fn a_damaged_file_is_an_error_that_names_it_not_an_empty_list() {
    let dir = TempDir::new();
    let store = FsStore::open(&dir.0).expect("open");
    init(&store, "p-one", "Yard costs");
    std::fs::write(dir.0.join("projects/p-one/project.json"), "{ nope").unwrap();

    let Err(StoreError::Backend(message)) = store.list() else {
        panic!("a damaged project.json must be reported");
    };
    assert!(message.contains("p-one/project.json"), "{message}");
    assert!(
        !message.contains(&dir.0.display().to_string()),
        "the API must not see the data folder's path: {message}"
    );
}
