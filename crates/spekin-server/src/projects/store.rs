//! The records of the `projects` group: one document per project under
//! `<data>/engine/projects/`. The project's files are where the engine keeps them,
//! `<data>/od/projects/<id>`, so both servers read the same files.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use spekin_core::StoreError;
use spekin_store_fs::DocStore;

/// One project: its fields as the API answers them, and what belongs to it.
#[derive(Serialize, Deserialize)]
pub(crate) struct ProjectDoc {
    pub project: Map<String, Value>,
    /// The conversations made with it (the `runs` group will serve them).
    #[serde(default)]
    pub conversations: Vec<Value>,
    /// The saved tabs, with the time of the save.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tabs: Option<Map<String, Value>>,
}

impl ProjectDoc {
    pub fn id(&self) -> &str {
        self.project
            .get("id")
            .and_then(Value::as_str)
            .unwrap_or_default()
    }
}

/// The records and files of the engine-shaped projects. Cloning shares the lock.
#[derive(Clone)]
pub(crate) struct EngineProjects {
    docs: DocStore,
    files: PathBuf,
    /// Held across a read, a check and the write that follows.
    writes: Arc<Mutex<()>>,
}

impl EngineProjects {
    pub fn under(data: &Path) -> Result<Self, StoreError> {
        // The answer names the folder, so it is absolute, as the engine's is.
        let data = std::path::absolute(data).map_err(|e| {
            StoreError::Backend(format!("cannot use the data folder: {}", e.kind()))
        })?;
        Ok(Self {
            docs: DocStore::open(data.join("engine").join("projects"))?,
            files: data.join("od").join("projects"),
            writes: Arc::default(),
        })
    }

    pub fn docs(&self) -> &DocStore {
        &self.docs
    }

    /// Hold this while changing a record.
    pub fn writing(&self) -> MutexGuard<'_, ()> {
        self.writes
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Where a stored project's files are. The id was checked when the project was made.
    pub fn folder(&self, id: &str) -> PathBuf {
        self.files.join(id)
    }

    /// Remove the files of a project whose record has just been removed. A record whose id
    /// differs only by case may share the folder on this disk, so then the folder stays.
    pub fn remove_files(&self, id: &str) -> Result<(), StoreError> {
        let shared = self
            .docs
            .list::<ProjectDoc>()?
            .iter()
            .any(|doc| doc.id().eq_ignore_ascii_case(id));
        if !shared {
            // As the engine does: the record is gone, so a folder that will not go is left.
            let _ = std::fs::remove_dir_all(self.folder(id));
        }
        Ok(())
    }
}
