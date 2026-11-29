//! Named JSON documents in one folder, one file per id (OD-B2). Writes are atomic, as the
//! rest of this store's are, and one lock guards the read-then-write steps.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};

use serde::Serialize;
use serde::de::DeserializeOwned;
use spekin_core::StoreError;

use crate::{folder_name, io_error, read_json, sync_dir, write_json};

const SUFFIX: &str = ".json";
/// Room for the temporary file's longer name within the usual 255-byte limit.
const LONGEST_NAME: usize = 200;

/// One folder of documents. Cloning shares the folder and the lock.
#[derive(Clone)]
pub struct DocStore {
    dir: Arc<PathBuf>,
    lock: Arc<Mutex<()>>,
}

impl DocStore {
    /// Open the folder. It is made on the first write, so reading an unused one changes nothing.
    pub fn open(dir: impl Into<PathBuf>) -> Result<Self, StoreError> {
        Ok(Self {
            dir: Arc::new(dir.into()),
            lock: Arc::new(Mutex::new(())),
        })
    }

    /// One document, or `None` when the id has none or could not name one.
    pub fn get<T: DeserializeOwned>(&self, id: &str) -> Result<Option<T>, StoreError> {
        let _guard = self.guard();
        match self.path(id) {
            Some(path) => read_json(&path, &name_of(&path)),
            None => Ok(None),
        }
    }

    /// Every document, ordered by file name.
    pub fn list<T: DeserializeOwned>(&self) -> Result<Vec<T>, StoreError> {
        let _guard = self.guard();
        let fail = |e: std::io::Error| io_error("list the documents folder", &e);
        let items = match fs::read_dir(self.dir.as_path()) {
            Ok(items) => items,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(e) => return Err(fail(e)),
        };
        let mut paths = Vec::new();
        for item in items {
            let path = item.map_err(fail)?.path();
            // Unfinished writes end in `.tmp`.
            if name_of(&path).ends_with(SUFFIX) {
                paths.push(path);
            }
        }
        paths.sort();
        let mut documents = Vec::new();
        for path in paths {
            documents.extend(read_json(&path, &name_of(&path))?);
        }
        Ok(documents)
    }

    /// Add a document. `false`, and nothing written, when the id already has one.
    pub fn create<T: Serialize>(&self, id: &str, document: &T) -> Result<bool, StoreError> {
        let _guard = self.guard();
        let path = self
            .path(id)
            .ok_or_else(|| StoreError::NotFound(format!("document: {id}")))?;
        if path.exists() {
            return Ok(false);
        }
        fs::create_dir_all(self.dir.as_path())
            .and_then(|()| sync_dir(self.dir.parent()))
            .map_err(|e| io_error("create the documents folder", &e))?;
        write_json(&path, &name_of(&path), document)?;
        Ok(true)
    }

    /// Replace a document that is there. `false` when the id has none.
    pub fn put<T: Serialize>(&self, id: &str, document: &T) -> Result<bool, StoreError> {
        let _guard = self.guard();
        match self.path(id).filter(|path| path.is_file()) {
            Some(path) => write_json(&path, &name_of(&path), document).map(|()| true),
            None => Ok(false),
        }
    }

    /// Remove a document. `false` when the id has none.
    pub fn remove(&self, id: &str) -> Result<bool, StoreError> {
        let _guard = self.guard();
        let Some(path) = self.path(id) else {
            return Ok(false);
        };
        match fs::remove_file(&path).and_then(|()| sync_dir(path.parent())) {
            Ok(()) => Ok(true),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
            Err(e) => Err(io_error(&format!("remove {}", name_of(&path)), &e)),
        }
    }

    fn guard(&self) -> MutexGuard<'_, ()> {
        self.lock
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// The file of an id. Only letters, digits, `.`, `_` and `-` name one, and never dots
    /// alone, which keeps every path inside the folder.
    fn path(&self, id: &str) -> Option<PathBuf> {
        let allowed = !id.chars().all(|c| c == '.')
            && id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'));
        let name = folder_name(id) + SUFFIX;
        (allowed && name.len() <= LONGEST_NAME).then(|| self.dir.join(name))
    }
}

/// A file's own name, which errors may show: the folder stays private.
fn name_of(path: &Path) -> String {
    path.file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned()
}
