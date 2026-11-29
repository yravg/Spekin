//! OD-B2: named JSON documents under the data folder (the engine's records).

use serde_json::{Value, json};
use spekin_store_fs::DocStore;

fn store() -> (tempfile::TempDir, DocStore) {
    let dir = tempfile::tempdir().expect("temp folder");
    let store = DocStore::open(dir.path().join("engine/projects")).expect("open");
    (dir, store)
}

fn files(dir: &tempfile::TempDir) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(dir.path().join("engine/projects"))
        .expect("folder")
        .map(|e| e.expect("entry").file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    names
}

#[test]
fn a_document_is_created_once_changed_listed_and_removed() {
    let (dir, store) = store();
    assert!(store.create("yard", &json!({"n": 1})).expect("create"));
    assert!(!store.create("yard", &json!({"n": 2})).expect("again"));
    assert_eq!(
        store.get::<Value>("yard").expect("get"),
        Some(json!({"n": 1}))
    );
    assert!(store.put("yard", &json!({"n": 3})).expect("put"));
    assert!(!store.put("berth", &json!({})).expect("no such document"));
    assert!(store.create("berth", &json!({"n": 4})).expect("create"));
    assert_eq!(
        store.list::<Value>().expect("list"),
        vec![json!({"n": 4}), json!({"n": 3})]
    );
    assert_eq!(
        files(&dir),
        ["berth.json", "yard.json"],
        "no temporary file is left"
    );
    assert!(store.remove("yard").expect("remove"));
    assert!(!store.remove("yard").expect("already gone"));
    assert_eq!(store.get::<Value>("yard").expect("get"), None);
}

#[test]
fn documents_survive_a_new_store_on_the_same_folder() {
    let (dir, store) = store();
    store.create("yard", &json!({"n": 1})).expect("create");
    let again = DocStore::open(dir.path().join("engine/projects")).expect("open");
    assert_eq!(
        again.get::<Value>("yard").expect("get"),
        Some(json!({"n": 1}))
    );
}

#[test]
fn ids_that_differ_by_case_stay_apart() {
    let (_dir, store) = store();
    assert!(store.create("Yard", &json!(1)).expect("create"));
    assert!(store.create("yard", &json!(2)).expect("create"));
    assert_eq!(store.get::<Value>("Yard").expect("get"), Some(json!(1)));
    assert_eq!(store.get::<Value>("yard").expect("get"), Some(json!(2)));
}

#[test]
fn an_id_that_could_leave_the_folder_names_nothing() {
    let (dir, store) = store();
    for id in ["", ".", "..", "a/b", "a\\b", "a b", &"A".repeat(128)] {
        assert_eq!(store.get::<Value>(id).expect("get"), None, "{id}");
        assert!(!store.remove(id).expect("remove"), "{id}");
        assert!(store.create(id, &json!(1)).is_err(), "{id}");
    }
    // Dots and a leading dot are fine inside the folder.
    assert!(store.create(".hidden.v1_a-b", &json!(1)).expect("create"));
    assert_eq!(store.list::<Value>().expect("list").len(), 1);
    assert_eq!(files(&dir), [".hidden.v1_a-b.json"]);
}

#[test]
fn a_damaged_document_is_an_error_without_the_data_folder_in_it() {
    let (dir, store) = store();
    std::fs::create_dir_all(dir.path().join("engine/projects")).expect("folder");
    std::fs::write(dir.path().join("engine/projects/yard.json"), "{").expect("write");
    let error = store.get::<Value>("yard").expect_err("damaged").to_string();
    assert!(error.contains("yard.json"), "{error}");
    assert!(
        !error.contains(dir.path().to_str().expect("path")),
        "{error}"
    );
}
