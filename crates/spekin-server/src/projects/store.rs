//! The records of the `projects` group. With the engine's database (`<data>/od/app.sqlite`, as in
//! `npm run app`) they are the engine's own (OD-B5, [`engine_db`](super::engine_db)). Without it,
//! as in the parity gate, they are one document per project under `<data>/engine/projects/`.
//! The project's files are where the engine keeps them, `<data>/od/projects/<id>`, so both
//! servers read the same files.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};

use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use spekin_core::StoreError;
use spekin_store_fs::DocStore;

use super::engine_db;
use super::refusal::Refusal;
use crate::conversations::db as chat_db;

/// One project: its fields as the API answers them, and what belongs to it.
#[derive(Serialize, Deserialize)]
pub(crate) struct ProjectDoc {
    pub project: Map<String, Value>,
    /// The conversations made with it. They are kept in the database ([`EngineProjects::chat`]);
    /// without the engine's, the record also holds them as they were made.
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

/// What became of a new project.
pub(crate) enum Created {
    Made,
    ProjectTaken,
    ConversationTaken,
}

/// The records and files of the engine-shaped projects. Cloning shares the lock.
#[derive(Clone)]
pub(crate) struct EngineProjects {
    docs: DocStore,
    /// The engine's database, used whenever it is there.
    database: PathBuf,
    /// This server's own conversations, used only without the engine's database.
    own_chat: PathBuf,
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
            database: data.join("od").join("app.sqlite"),
            own_chat: data.join("engine").join("conversations.sqlite"),
            files: data.join("od").join("projects"),
            writes: Arc::default(),
        })
    }

    /// The engine's run folders (OD-B8).
    pub fn runs(&self) -> PathBuf {
        self.files.with_file_name("runs")
    }

    /// OD-B18: the marks of the runs this server has in flight (`runs::restart`), in its own
    /// folder beside the engine's.
    pub fn in_flight(&self) -> PathBuf {
        self.own_chat.with_file_name("runs-in-flight")
    }

    /// OD-B18: the marks of every run this server started, kept after they end: the engine never
    /// holds such a run in memory, so this server reads it back from disk at any time.
    pub fn owned_runs(&self) -> PathBuf {
        self.own_chat.with_file_name("runs-owned")
    }

    /// The engine's database, when it is there. Asked each time: the engine may start later.
    fn engine(&self) -> Option<&Path> {
        self.database.is_file().then_some(self.database.as_path())
    }

    /// Whether the records are the engine's own, so this server sees what the engine made.
    pub fn shares_the_engine(&self) -> bool {
        self.engine().is_some()
    }

    /// The database of the conversations: the engine's when it is there.
    pub fn chat(&self) -> Result<Connection, Refusal> {
        match self.engine() {
            Some(db) => engine_db::open(db),
            None => chat_db::open_own(&self.own_chat),
        }
    }

    /// One project's record. `501` for one left to the engine.
    pub fn get(&self, id: &str) -> Result<Option<ProjectDoc>, Refusal> {
        match self.engine() {
            Some(db) => engine_db::get(db, id),
            None => Ok(self.docs.get(id)?),
        }
    }

    /// The projects a request without a workspace may see.
    pub fn list(&self) -> Result<Vec<ProjectDoc>, Refusal> {
        match self.engine() {
            Some(db) => engine_db::list(db),
            None => Ok(self.docs.list()?),
        }
    }

    /// The caller holds the write lock.
    pub fn create(&self, doc: &ProjectDoc) -> Result<Created, Refusal> {
        if let Some(db) = self.engine() {
            return engine_db::create(db, doc);
        }
        let docs: Vec<ProjectDoc> = self.docs.list()?;
        if docs.iter().any(|other| other.id() == doc.id()) {
            return Ok(Created::ProjectTaken);
        }
        let chat = self.chat()?;
        let made: Vec<_> = doc
            .conversations
            .iter()
            .filter_map(Value::as_object)
            .collect();
        for conversation in &made {
            let id = conversation.get("id").and_then(Value::as_str);
            if engine_db::conversation_taken(&chat, id)? {
                return Ok(Created::ConversationTaken);
            }
        }
        if !self.docs.create(doc.id(), doc)? {
            return Ok(Created::ProjectTaken);
        }
        for conversation in made {
            engine_db::insert_conversation(&chat, doc.id(), conversation)?;
        }
        Ok(Created::Made)
    }

    /// Save a changed project. The caller holds the write lock, so it is still there unless the
    /// engine removed it.
    pub fn save(&self, id: &str, doc: &ProjectDoc) -> Result<(), Refusal> {
        let saved = match self.engine() {
            Some(db) => engine_db::update(db, id, &doc.project)?,
            None => self.docs.put(id, doc)?,
        };
        saved.then_some(()).ok_or_else(Refusal::not_found)
    }

    /// Save a project's changed tabs.
    pub fn save_tabs(&self, id: &str, doc: &ProjectDoc) -> Result<(), Refusal> {
        match (self.engine(), &doc.tabs) {
            (Some(db), Some(tabs)) => engine_db::save_tabs(db, id, tabs),
            _ => self.save(id, doc),
        }
    }

    /// `false` when the id has no record.
    pub fn remove(&self, id: &str) -> Result<bool, Refusal> {
        match self.engine() {
            Some(db) => engine_db::remove(db, id),
            None => {
                let removed = self.docs.remove(id)?;
                if removed {
                    chat_db::forget_project(&self.chat()?, id)?;
                }
                Ok(removed)
            }
        }
    }

    /// The project changed now. The caller holds the write lock.
    pub fn touch(&self, id: &str) -> Result<(), Refusal> {
        let now = super::now();
        if let Some(db) = self.engine() {
            return engine_db::touch(db, id, now);
        }
        if let Some(mut doc) = self.docs.get::<ProjectDoc>(id)? {
            doc.project.insert("updatedAt".into(), now.into());
            self.docs.put(id, &doc)?;
        }
        Ok(())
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
    pub fn remove_files(&self, id: &str) -> Result<(), Refusal> {
        let ids = match self.engine() {
            Some(db) => engine_db::ids(db)?,
            None => self
                .docs
                .list::<ProjectDoc>()?
                .iter()
                .map(|doc| doc.id().to_owned())
                .collect(),
        };
        if !ids.iter().any(|other| other.eq_ignore_ascii_case(id)) {
            // As the engine does: the record is gone, so a folder that will not go is left.
            let _ = std::fs::remove_dir_all(self.folder(id));
        }
        Ok(())
    }
}
