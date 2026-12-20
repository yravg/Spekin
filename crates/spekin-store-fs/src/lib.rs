//! File implementation of [`spekin_core::Store`] for real projects (OD-A2, ADR 0009):
//! many projects as JSON files under one data folder (`SPEKIN_DATA`).
//!
//! ```text
//! projects/<id>/project.json   the record (name, domain, idea, eight stages)
//! projects/<id>/state.json     the project state (ledger, audit) and its revisions
//! projects/<id>/entry.json     the delete/restore entry
//! projects/<id>/references.json  the reference images the engine keeps (OD-A5)
//! projects/<id>/design-draft.json  a person's choices in the style draft (OD-A10)
//! projects/<id>/design-threads.json, design-marks.json, design-pairs.json
//!                              what people left on the design frames (Item 94)
//! library.json                 the skills library (written only by a seed or a save)
//! skills-audit.json            the skills audit chain and its head (the same)
//! ```
//!
//! A folder name is the project id with `~` before each capital letter, so two ids that
//! differ only by case stay apart on a case-insensitive disk.
//!
//! Every write goes to a temporary file that is then renamed over the old one, so a
//! reader sees the old file or the new one, never half of either. A new project is
//! built in a hidden folder and renamed into place, so it appears complete or not at
//! all. The revision and the state share `state.json`, which makes
//! [`Store::update_revision_and_state`] one rename.
//!
//! One lock guards the read-check-write steps inside one process. Two servers on the
//! same data folder are not supported.
//!
//! [`DocStore`] keeps other records in the same way, one JSON file per id (OD-B2: the
//! engine's projects, under `engine/projects/`).

use std::collections::BTreeMap;
use std::fs;
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

use async_trait::async_trait;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use spekin_core::{
    AuditLog, DesignBoard, DraftMark, GENESIS_HASH, InterviewState, Project, ProjectEntry,
    ProjectRecord, ProjectState, Reference, Revision, SkillLibrary, Stage, Store, StoreError,
    StoreSeed, StoredBreakdown, StoredContracts, VisionSyncState, is_project_id,
};

mod docs;
pub use docs::DocStore;

const PROJECTS: &str = "projects";
const PROJECT_FILE: &str = "project.json";
const STATE_FILE: &str = "state.json";
const ENTRY_FILE: &str = "entry.json";
const LIBRARY_FILE: &str = "library.json";
const SKILLS_AUDIT_FILE: &str = "skills-audit.json";
const REFERENCES_FILE: &str = "references.json";
const DESIGN_DRAFT_FILE: &str = "design-draft.json";
const CONTRACTS_FILE: &str = "contracts.json";
const BREAKDOWN_FILE: &str = "breakdown.json";
const VISION_SYNC_FILE: &str = "vision_sync.json";

/// One of the lists people leave on a project's design frames (Item 94, S73-S75).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReviewList {
    Threads,
    Marks,
    Pairs,
}

impl ReviewList {
    fn file(self) -> &'static str {
        match self {
            Self::Threads => "design-threads.json",
            Self::Marks => "design-marks.json",
            Self::Pairs => "design-pairs.json",
        }
    }
}
const INTERVIEW_FILE: &str = "interview.json";
const DESIGN_BOARD_FILE: &str = "design-board.json";

/// `state.json`: one file, so a revision and the state commit together.
#[derive(Serialize, Deserialize)]
struct StateFile {
    state: Option<ProjectState>,
    #[serde(default)]
    revisions: BTreeMap<String, Revision>,
    /// Every accepted revision of an artifact, oldest first (OD-A4: Revert reads it).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    history: BTreeMap<String, Vec<Revision>>,
}

impl StateFile {
    /// Make `next` the current revision of an artifact and keep the ones before it.
    fn put(&mut self, artifact: &str, next: &Revision) {
        let kept = self.history.entry(artifact.to_owned()).or_default();
        let before = self.revisions.insert(artifact.to_owned(), next.clone());
        // A revision written before histories were kept.
        if kept.is_empty() {
            kept.extend(before);
        }
        kept.push(next.clone());
    }
}

/// `skills-audit.json`: the chain, with its head held apart from it.
#[derive(Serialize, Deserialize)]
struct SkillsAuditFile {
    log: AuditLog,
    head: String,
}

/// The file store. Cloning shares the same folder and lock.
#[derive(Clone)]
pub struct FsStore {
    root: Arc<PathBuf>,
    lock: Arc<Mutex<()>>,
}

impl FsStore {
    /// Open a data folder, creating it if it is not there yet.
    pub fn open(root: impl Into<PathBuf>) -> Result<Self, StoreError> {
        let root = root.into();
        fs::create_dir_all(root.join(PROJECTS))
            .map_err(|e| io_error("create the data folder", &e))?;
        Ok(Self {
            root: Arc::new(root),
            lock: Arc::new(Mutex::new(())),
        })
    }

    /// The data folder this store reads and writes.
    pub fn root(&self) -> &Path {
        &self.root
    }

    /// Whether this store keeps a project under this id.
    pub fn contains(&self, id: &str) -> bool {
        self.project_dir(id)
            .is_some_and(|dir| dir.join(PROJECT_FILE).is_file())
    }

    /// One project's record.
    pub fn get(&self, id: &str) -> Result<Option<ProjectRecord>, StoreError> {
        let _guard = self.guard();
        self.read_record(id)
    }

    /// Every project, deleted ones included, ordered by id.
    pub fn list(&self) -> Result<Vec<ProjectRecord>, StoreError> {
        let _guard = self.guard();
        let mut records = Vec::new();
        for id in self.folder_ids()? {
            if let Some(record) = self.read_record(&id)? {
                records.push(record);
            }
        }
        Ok(records)
    }

    /// Add a project with its first state and its live deletion entry, all or nothing.
    /// Initialising an id that is already here changes nothing and returns what is stored.
    pub fn init(
        &self,
        record: &ProjectRecord,
        state: &ProjectState,
    ) -> Result<ProjectRecord, StoreError> {
        let _guard = self.guard();
        if let Some(stored) = self.read_record(&record.id)? {
            return Ok(stored);
        }
        let dir = self.writable_path(&record.id)?;
        // Build the folder out of sight, then rename it into place.
        let staging = self.root.join(PROJECTS).join(temp_name("new"));
        let built = (|| {
            fs::create_dir(&staging).map_err(|e| io_error("create a project folder", &e))?;
            self.write(&staging.join(PROJECT_FILE), record)?;
            self.write(
                &staging.join(STATE_FILE),
                &StateFile {
                    state: Some(state.clone()),
                    revisions: BTreeMap::new(),
                    history: BTreeMap::new(),
                },
            )?;
            self.write(&staging.join(ENTRY_FILE), &record.new_entry())?;
            fs::rename(&staging, &dir)
                .and_then(|()| sync_dir(dir.parent()))
                .map_err(|e| io_error("put the new project in place", &e))
        })();
        if built.is_err() {
            let _ = fs::remove_dir_all(&staging);
        }
        built.map(|()| record.clone())
    }

    /// Every accepted revision of a project, by artifact.
    pub fn revisions(&self, id: &str) -> Result<BTreeMap<String, Revision>, StoreError> {
        let _guard = self.guard();
        Ok(self
            .read_state(id)?
            .map(|file| file.revisions)
            .unwrap_or_default())
    }

    /// The reference images of a project (OD-A5), in the order added.
    pub fn references(&self, id: &str) -> Result<Vec<Reference>, StoreError> {
        let _guard = self.guard();
        Ok(self.read_in(id, REFERENCES_FILE)?.unwrap_or_default())
    }

    /// Record one more reference image of a stored project.
    pub fn add_reference(&self, id: &str, reference: &Reference) -> Result<(), StoreError> {
        let _guard = self.guard();
        let path = self.writable_dir(id)?.join(REFERENCES_FILE);
        if self.read_record(id)?.is_none() {
            return Err(StoreError::NotFound(format!("project: {id}")));
        }
        let mut kept: Vec<Reference> = self.read(&path)?.unwrap_or_default();
        kept.push(reference.clone());
        self.write(&path, &kept)
    }

    /// Forget one reference image; a path that is not recorded changes nothing.
    pub fn remove_reference(&self, id: &str, path: &str) -> Result<(), StoreError> {
        let _guard = self.guard();
        let file = self.writable_dir(id)?.join(REFERENCES_FILE);
        let mut kept: Vec<Reference> = self.read(&file)?.unwrap_or_default();
        let before = kept.len();
        kept.retain(|reference| reference.path != path);
        if kept.len() == before {
            return Ok(());
        }
        self.write(&file, &kept)
    }

    /// A person's choices about the tokens of a project's style draft (OD-A10), oldest first.
    pub fn design_marks(&self, id: &str) -> Result<Vec<DraftMark>, StoreError> {
        let _guard = self.guard();
        Ok(self.read_in(id, DESIGN_DRAFT_FILE)?.unwrap_or_default())
    }

    /// Replace the choices kept for a stored project's style draft.
    pub fn save_design_marks(&self, id: &str, marks: &[DraftMark]) -> Result<(), StoreError> {
        let _guard = self.guard();
        let path = self.writable_dir(id)?.join(DESIGN_DRAFT_FILE);
        if self.read_record(id)?.is_none() {
            return Err(StoreError::NotFound(format!("project: {id}")));
        }
        self.write(&path, &marks.to_vec())
    }

    /// One review list of a stored project (threads, marks or pairs); empty when none was kept.
    pub fn review_list<T: DeserializeOwned>(
        &self,
        id: &str,
        list: ReviewList,
    ) -> Result<Vec<T>, StoreError> {
        let _guard = self.guard();
        Ok(self.read_in(id, list.file())?.unwrap_or_default())
    }

    /// Read, change and write one review list under the lock, so two changes never lose one.
    /// When `change` refuses, nothing is written and its refusal comes back as `Ok(Err(..))`.
    pub fn update_review_list<T, R, E>(
        &self,
        id: &str,
        list: ReviewList,
        change: impl FnOnce(&mut Vec<T>) -> Result<R, E>,
    ) -> Result<Result<R, E>, StoreError>
    where
        T: DeserializeOwned + Serialize,
    {
        let _guard = self.guard();
        if self.read_record(id)?.is_none() {
            return Err(StoreError::NotFound(format!("project: {id}")));
        }
        let path = self.writable_dir(id)?.join(list.file());
        let mut items: Vec<T> = self.read(&path)?.unwrap_or_default();
        match change(&mut items) {
            Ok(done) => {
                self.write(&path, &items)?;
                Ok(Ok(done))
            }
            Err(refused) => Ok(Err(refused)),
        }
    }

    /// Groups, share links and the next-run frame list (item 103). Empty when none was kept.
    pub fn design_board(&self, id: &str) -> Result<DesignBoard, StoreError> {
        let _guard = self.guard();
        Ok(self.read_in(id, DESIGN_BOARD_FILE)?.unwrap_or_default())
    }

    /// Read, change and write the design board under the lock.
    pub fn update_design_board<R, E>(
        &self,
        id: &str,
        change: impl FnOnce(&mut DesignBoard) -> Result<R, E>,
    ) -> Result<Result<R, E>, StoreError> {
        let _guard = self.guard();
        if self.read_record(id)?.is_none() {
            return Err(StoreError::NotFound(format!("project: {id}")));
        }
        let path = self.writable_dir(id)?.join(DESIGN_BOARD_FILE);
        let mut board: DesignBoard = self.read(&path)?.unwrap_or_default();
        match change(&mut board) {
            Ok(done) => {
                self.write(&path, &board)?;
                Ok(Ok(done))
            }
            Err(refused) => Ok(Err(refused)),
        }
    }

    /// The accepted revisions of every artifact of a project, oldest first.
    pub fn revision_histories(
        &self,
        id: &str,
    ) -> Result<BTreeMap<String, Vec<Revision>>, StoreError> {
        let _guard = self.guard();
        let Some(mut file) = self.read_state(id)? else {
            return Ok(BTreeMap::new());
        };
        // An artifact accepted before histories were kept has its current revision only.
        for (artifact, current) in &file.revisions {
            file.history
                .entry(artifact.clone())
                .or_insert_with(|| vec![current.clone()]);
        }
        Ok(file.history)
    }

    /// Replace the stages of a stored project; nothing else in its record changes.
    pub fn set_stages(&self, id: &str, stages: Vec<Stage>) -> Result<ProjectRecord, StoreError> {
        let _guard = self.guard();
        let mut record = self
            .read_record(id)?
            .ok_or_else(|| StoreError::NotFound(format!("project: {id}")))?;
        if record.stages != stages {
            record.stages = stages;
            self.write(&self.writable_dir(id)?.join(PROJECT_FILE), &record)?;
        }
        Ok(record)
    }

    /// Attach or detach a linked folder id on a stored project record (S60).
    pub fn set_link_id(
        &self,
        id: &str,
        link_id: Option<String>,
    ) -> Result<ProjectRecord, StoreError> {
        let _guard = self.guard();
        let mut record = self
            .read_record(id)?
            .ok_or_else(|| StoreError::NotFound(format!("project: {id}")))?;
        if record.link_id != link_id {
            record.link_id = link_id;
            self.write(&self.writable_dir(id)?.join(PROJECT_FILE), &record)?;
        }
        Ok(record)
    }

    /// Read stored build contracts and check evidence for a real project (S60).
    pub fn contracts(&self, id: &str) -> Result<StoredContracts, StoreError> {
        let _guard = self.guard();
        let Some(dir) = self.project_dir(id) else {
            return Ok(StoredContracts::default());
        };
        Ok(self.read(&dir.join(CONTRACTS_FILE))?.unwrap_or_default())
    }

    /// Persist build contracts and check evidence for a real project (S60).
    pub fn save_contracts(&self, id: &str, stored: &StoredContracts) -> Result<(), StoreError> {
        let _guard = self.guard();
        if self.read_record(id)?.is_none() {
            return Err(StoreError::NotFound(format!("project: {id}")));
        }
        self.write(&self.writable_dir(id)?.join(CONTRACTS_FILE), stored)
    }

    /// Read the stored ticket breakdown proposal and accepted tickets for a real project.
    pub fn breakdown(&self, id: &str) -> Result<StoredBreakdown, StoreError> {
        let _guard = self.guard();
        let Some(dir) = self.project_dir(id) else {
            return Ok(StoredBreakdown::default());
        };
        Ok(self.read(&dir.join(BREAKDOWN_FILE))?.unwrap_or_default())
    }

    /// Persist the ticket breakdown proposal and accepted tickets for a real project.
    pub fn save_breakdown(&self, id: &str, stored: &StoredBreakdown) -> Result<(), StoreError> {
        let _guard = self.guard();
        if self.read_record(id)?.is_none() {
            return Err(StoreError::NotFound(format!("project: {id}")));
        }
        self.write(&self.writable_dir(id)?.join(BREAKDOWN_FILE), stored)
    }

    /// Read the persisted PRD interview state for a real project (S63).
    pub fn interview(&self, id: &str) -> Result<Option<InterviewState>, StoreError> {
        let _guard = self.guard();
        let Some(dir) = self.project_dir(id) else {
            return Ok(None);
        };
        self.read(&dir.join(INTERVIEW_FILE))
    }

    /// Persist the PRD interview state for a real project (S63).
    pub fn save_interview(&self, id: &str, state: &InterviewState) -> Result<(), StoreError> {
        let _guard = self.guard();
        if self.read_record(id)?.is_none() {
            return Err(StoreError::NotFound(format!("project: {id}")));
        }
        self.write(&self.writable_dir(id)?.join(INTERVIEW_FILE), state)
    }

    /// Read the persisted Living Vision Sync state for a real project (S90-S93).
    pub fn vision_sync(&self, id: &str) -> Result<Option<VisionSyncState>, StoreError> {
        let _guard = self.guard();
        let Some(dir) = self.project_dir(id) else {
            return Ok(None);
        };
        self.read(&dir.join(VISION_SYNC_FILE))
    }

    /// Persist the Living Vision Sync state for a real project (S90-S93).
    pub fn save_vision_sync(&self, id: &str, state: &VisionSyncState) -> Result<(), StoreError> {
        let _guard = self.guard();
        if self.read_record(id)?.is_none() {
            return Err(StoreError::NotFound(format!("project: {id}")));
        }
        self.write(&self.writable_dir(id)?.join(VISION_SYNC_FILE), state)
    }

    /// Store the next revision of an artifact, its first one included (`base` 0), together
    /// with the state that carries its audit entry. One write: a refusal changes nothing.
    pub fn commit_revision(
        &self,
        id: &str,
        artifact: &str,
        base: u32,
        next: &Revision,
        state: &ProjectState,
    ) -> Result<(), StoreError> {
        let _guard = self.guard();
        let mut file = self
            .read_state(id)?
            .ok_or_else(|| StoreError::NotFound(format!("project: {id}")))?;
        let current = file.revisions.get(artifact).map_or(0, |r| r.n);
        if current != base {
            return Err(StoreError::StaleRevision { base, current });
        }
        advance_state(&mut file, state)?;
        file.put(artifact, next);
        self.write(&self.writable_dir(id)?.join(STATE_FILE), &file)
    }

    /// Write one seeded project (used by the shared store suite). Overwrites that
    /// project, the library and the skills audit.
    pub fn seed(&self, project_id: &str, seed: &StoreSeed) -> Result<(), StoreError> {
        let _guard = self.guard();
        let dir = self.writable_dir(project_id)?;
        let record = ProjectRecord {
            id: project_id.to_owned(),
            project: seed.project.clone(),
            stages: seed.stages.clone(),
            domain: None,
            idea: String::new(),
            created_at: 0,
            link_id: None,
        };
        self.write(&dir.join(PROJECT_FILE), &record)?;
        self.write(
            &dir.join(STATE_FILE),
            &StateFile {
                state: Some(seed.state.clone()),
                revisions: seed.revisions.clone(),
                history: BTreeMap::new(),
            },
        )?;
        for (id, entry) in &seed.entries {
            self.write(&self.writable_dir(id)?.join(ENTRY_FILE), entry)?;
        }
        self.write(&self.root.join(LIBRARY_FILE), &seed.library)?;
        self.write(
            &self.root.join(SKILLS_AUDIT_FILE),
            &SkillsAuditFile {
                log: AuditLog::new(),
                head: GENESIS_HASH.to_owned(),
            },
        )
    }

    fn guard(&self) -> MutexGuard<'_, ()> {
        // The lock protects no in-memory data, so a panic elsewhere leaves nothing
        // half-changed behind it.
        self.lock
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// The folder of a project id, or `None` when the id could not name one. This
    /// check is what keeps every path inside the data folder.
    fn project_dir(&self, id: &str) -> Option<PathBuf> {
        is_project_id(id).then(|| self.root.join(PROJECTS).join(folder_name(id)))
    }

    /// The folder path of an id that is about to be written.
    fn writable_path(&self, id: &str) -> Result<PathBuf, StoreError> {
        self.project_dir(id)
            .ok_or_else(|| StoreError::NotFound(format!("project: {id}")))
    }

    /// The project's folder, created if needed.
    fn writable_dir(&self, id: &str) -> Result<PathBuf, StoreError> {
        let dir = self.writable_path(id)?;
        fs::create_dir_all(&dir).map_err(|e| io_error("create a project folder", &e))?;
        Ok(dir)
    }

    /// How a file is named in errors: relative to the data folder, never the full path.
    fn name_of(&self, path: &Path) -> String {
        path.strip_prefix(self.root.as_path())
            .unwrap_or(path)
            .display()
            .to_string()
    }

    /// Read a JSON file; `None` when it does not exist.
    fn read<T: DeserializeOwned>(&self, path: &Path) -> Result<Option<T>, StoreError> {
        read_json(path, &self.name_of(path))
    }

    /// Write a JSON file atomically: a temporary file beside it, synced, then renamed.
    fn write<T: Serialize>(&self, path: &Path, value: &T) -> Result<(), StoreError> {
        write_json(path, &self.name_of(path), value)
    }

    fn read_record(&self, id: &str) -> Result<Option<ProjectRecord>, StoreError> {
        self.read_in(id, PROJECT_FILE)
    }

    fn read_state(&self, id: &str) -> Result<Option<StateFile>, StoreError> {
        self.read_in(id, STATE_FILE)
    }

    /// One of a project's files; `None` for an id that could not name a project.
    fn read_in<T: DeserializeOwned>(&self, id: &str, file: &str) -> Result<Option<T>, StoreError> {
        match self.project_dir(id) {
            Some(dir) => self.read(&dir.join(file)),
            None => Ok(None),
        }
    }

    /// The ids that have a folder. Hidden folders (unfinished creations) and anything
    /// else that is not a project folder are skipped.
    fn folder_ids(&self) -> Result<Vec<String>, StoreError> {
        let fail = |e: std::io::Error| io_error("list the projects folder", &e);
        let mut ids = Vec::new();
        for item in fs::read_dir(self.root.join(PROJECTS)).map_err(fail)? {
            let item = item.map_err(fail)?;
            if let Some(id) = item.file_name().to_str().and_then(id_of_folder)
                && item.path().is_dir()
            {
                ids.push(id);
            }
        }
        ids.sort();
        Ok(ids)
    }

    /// The state file with the artifact checked to still be at `base`.
    fn checked_revision(
        &self,
        id: &str,
        artifact: &str,
        base: u32,
    ) -> Result<StateFile, StoreError> {
        let missing = || StoreError::NotFound(format!("artifact: {artifact}"));
        let file = self.read_state(id)?.ok_or_else(missing)?;
        let current = file.revisions.get(artifact).ok_or_else(missing)?.n;
        if current != base {
            return Err(StoreError::StaleRevision { base, current });
        }
        Ok(file)
    }
}

/// Read a JSON file; `None` when it does not exist. `name` is how an error names it.
fn read_json<T: DeserializeOwned>(path: &Path, name: &str) -> Result<Option<T>, StoreError> {
    let bytes = match fs::read(path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(io_error(&format!("read {name}"), &e)),
    };
    serde_json::from_slice(&bytes)
        .map(Some)
        .map_err(|e| StoreError::Backend(format!("{name} is damaged: {e}")))
}

/// Write a JSON file atomically: a temporary file beside it, synced, then renamed.
fn write_json<T: Serialize>(path: &Path, name: &str, value: &T) -> Result<(), StoreError> {
    let bytes = serde_json::to_vec_pretty(value)
        .map_err(|e| StoreError::Backend(format!("cannot encode {name}: {e}")))?;
    let temp = path.with_file_name(temp_name(
        &path.file_name().unwrap_or_default().to_string_lossy(),
    ));
    let result = (|| {
        let mut file = fs::File::create(&temp)?;
        file.write_all(&bytes)?;
        file.sync_all()?;
        fs::rename(&temp, path)?;
        sync_dir(path.parent())
    })();
    result.map_err(|e| {
        let _ = fs::remove_file(&temp);
        io_error(&format!("write {name}"), &e)
    })
}

/// Write a file in one step: a hidden temporary file beside it, synced, then renamed over it
/// (OD-B3: the engine's project files and their versions). The folder must be there.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    // A short temporary name, so that a long file name still leaves room for it.
    let temp = path.with_file_name(temp_name("write"));
    let result = (|| {
        let mut file = fs::File::create_new(&temp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        fs::rename(&temp, path)?;
        sync_dir(path.parent())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
}

/// The folder an id is kept in: `~` marks each capital letter.
fn folder_name(id: &str) -> String {
    let mut name = String::with_capacity(id.len());
    for c in id.chars() {
        if c.is_ascii_uppercase() {
            name.push('~');
            name.push(c.to_ascii_lowercase());
        } else {
            name.push(c);
        }
    }
    name
}

/// The id a folder holds, if the folder is one [`folder_name`] could have made.
fn id_of_folder(name: &str) -> Option<String> {
    let mut id = String::with_capacity(name.len());
    let mut chars = name.chars();
    while let Some(c) = chars.next() {
        id.push(match c {
            '~' => chars.next()?.to_ascii_uppercase(),
            c => c,
        });
    }
    (is_project_id(&id) && folder_name(&id) == name).then_some(id)
}

/// Replace the state, refusing a stale version and bumping it on success (IMP-40).
fn advance_state(file: &mut StateFile, state: &ProjectState) -> Result<(), StoreError> {
    if let Some(current) = &file.state
        && current.version != state.version
    {
        return Err(StoreError::StaleState {
            base: state.version,
            current: current.version,
        });
    }
    let mut next = state.clone();
    next.version = state.version.saturating_add(1);
    file.state = Some(next);
    Ok(())
}

/// A hidden name no other write of this process or of an earlier one is using.
fn temp_name(name: &str) -> String {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    format!(
        ".{name}.{}-{}.tmp",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    )
}

/// Make a rename durable. Only Unix lets a folder be opened and synced.
fn sync_dir(dir: Option<&Path>) -> std::io::Result<()> {
    #[cfg(unix)]
    if let Some(dir) = dir {
        fs::File::open(dir)?.sync_all()?;
    }
    #[cfg(not(unix))]
    let _ = dir;
    Ok(())
}

/// A backend error without the data folder's path (it reaches API clients).
fn io_error(what: &str, e: &std::io::Error) -> StoreError {
    StoreError::Backend(format!("cannot {what}: {}", e.kind()))
}

#[async_trait]
impl Store for FsStore {
    async fn project(&self, id: &str) -> Result<Option<Project>, StoreError> {
        Ok(self.get(id)?.map(|r| r.project))
    }

    async fn stages(&self, id: &str) -> Result<Option<Vec<Stage>>, StoreError> {
        Ok(self.get(id)?.map(|r| r.stages))
    }

    async fn revision(&self, id: &str, artifact: &str) -> Result<Option<Revision>, StoreError> {
        let _guard = self.guard();
        Ok(self
            .read_state(id)?
            .and_then(|mut file| file.revisions.remove(artifact)))
    }

    async fn update_revision(
        &self,
        id: &str,
        artifact: &str,
        base: u32,
        next: &Revision,
    ) -> Result<(), StoreError> {
        let _guard = self.guard();
        let mut file = self.checked_revision(id, artifact, base)?;
        file.put(artifact, next);
        self.write(&self.writable_dir(id)?.join(STATE_FILE), &file)
    }

    async fn update_revision_and_state(
        &self,
        id: &str,
        artifact: &str,
        base: u32,
        next: &Revision,
        state: &ProjectState,
    ) -> Result<(), StoreError> {
        let _guard = self.guard();
        // Both checks come before the one write, so a refusal changes nothing.
        let mut file = self.checked_revision(id, artifact, base)?;
        advance_state(&mut file, state)?;
        file.put(artifact, next);
        self.write(&self.writable_dir(id)?.join(STATE_FILE), &file)
    }

    async fn load_state(&self, id: &str) -> Result<Option<ProjectState>, StoreError> {
        let _guard = self.guard();
        Ok(self.read_state(id)?.and_then(|file| file.state))
    }

    async fn save_state(&self, id: &str, state: &ProjectState) -> Result<(), StoreError> {
        let _guard = self.guard();
        let mut file = self.read_state(id)?.unwrap_or_else(|| StateFile {
            state: None,
            revisions: BTreeMap::new(),
            history: BTreeMap::new(),
        });
        advance_state(&mut file, state)?;
        self.write(&self.writable_dir(id)?.join(STATE_FILE), &file)
    }

    async fn entries(&self) -> Result<BTreeMap<String, ProjectEntry>, StoreError> {
        let _guard = self.guard();
        let mut entries = BTreeMap::new();
        for id in self.folder_ids()? {
            if let Some(entry) = self.read_in::<ProjectEntry>(&id, ENTRY_FILE)? {
                entries.insert(id, entry);
            }
        }
        Ok(entries)
    }

    async fn put_entry(&self, entry: &ProjectEntry) -> Result<(), StoreError> {
        let _guard = self.guard();
        let dir = self.writable_dir(&entry.id)?;
        self.write(&dir.join(ENTRY_FILE), entry)
    }

    async fn library(&self) -> Result<SkillLibrary, StoreError> {
        let _guard = self.guard();
        Ok(self
            .read(&self.root.join(LIBRARY_FILE))?
            .unwrap_or_else(SkillLibrary::empty))
    }

    async fn save_library(&self, library: &SkillLibrary) -> Result<(), StoreError> {
        let _guard = self.guard();
        self.write(&self.root.join(LIBRARY_FILE), library)
    }

    async fn skills_audit(&self) -> Result<(AuditLog, String), StoreError> {
        let _guard = self.guard();
        Ok(self
            .read::<SkillsAuditFile>(&self.root.join(SKILLS_AUDIT_FILE))?
            .map_or_else(
                || (AuditLog::new(), GENESIS_HASH.to_owned()),
                |file| (file.log, file.head),
            ))
    }

    async fn save_skills_audit(&self, log: &AuditLog, head: &str) -> Result<(), StoreError> {
        let _guard = self.guard();
        self.write(
            &self.root.join(SKILLS_AUDIT_FILE),
            &SkillsAuditFile {
                log: log.clone(),
                head: head.to_owned(),
            },
        )
    }
}
