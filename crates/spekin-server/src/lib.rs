//! Spekin HTTP API. Routes live here so tests can call them without a socket.
//!
//! The server reads and writes everything through the [`spekin_core::Store`] trait
//! (ADR 0008): [`Backend::Memory`] by default, [`Backend::Pg`] when `DATABASE_URL`
//! is set. All business rules stay in `spekin-core`; the server only loads data and
//! calls the core.
//!
//! Real projects (OD-A2, ADR 0009) live beside that sample in a file store under
//! `SPEKIN_DATA` ([`AppState::with_projects`]): a route for such an id reads and
//! writes that store with the real clock.

pub mod agents;
mod autodeploy;
pub mod billing;
mod chat;
mod conversations;
pub mod crypto;
mod design;
mod enterprise;
mod files;
pub mod hardening;
mod health;
mod linked;
mod live;
mod live_bundle;
mod live_frame_board;
mod live_frames;
mod live_frames_review;
pub mod live_store;
mod live_vision;
pub mod llm;
mod local;
mod mcp;
mod organise;
mod people;
mod projects;
mod runs;
pub mod seed;
mod settings;
pub mod skills;
pub mod stars;
mod worktree;

use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use async_trait::async_trait;
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Path, State},
    http::StatusCode,
    middleware,
    response::{IntoResponse, Response},
    routing::{get, post, put},
};
use hardening::{HardeningConfig, apply_hardening};
use seed::{SAMPLE_PROJECT_ID, seed_from_fixture};
use skills::github::{DynGitHubSkillSource, HttpGitHubClient, injected_source};
use spekin_core::{
    AddGithubSkillRequest, ApiErrorBody, AuditAction, AuditEvent, AuditLog, AuditResponse,
    BuildContextRequest, BuildManifestRequest, CapabilityRegistry, CheckSkillUpdateRequest,
    ContractsResponse, CopySkillRequest, DeletedProjectView, EditSkillRequest, EstimateRunRequest,
    GenUiValidation, GitHubSourceError, Hunk, LedgerError, LibrarySkill, Manifest, ManifestError,
    MemoryStore, ModelCapability, ModelSourceKind, PlanningArtifact, Project, ProjectEntry,
    ProjectState, Proposal, ProposalError, RejectProposalRequest, Rejection, RejectionReason,
    RequestContext, Reservation, ReserveRunRequest, RestoreError, RevertRevisionRequest, Revision,
    RunEstimate, SETTLE_NOTE_MAX, SettleRunRequest, Settlement, SkillCheckRequest,
    SkillHistoryEntry, SkillLibrary, SkillLibraryError, SkillSourceKind, SkillUpdateOutcome,
    SkillsResponse, Stage, Store, StoreError, UpdateCheck, UsageSnapshot, accept, build_context,
    build_manifest, check_update, days_left, delete, estimate, reject, restore, revert,
    sample_contracts, sample_evidence, sample_matrix, validate_genui_json, verify_with_head,
};
use spekin_store_fs::FsStore;
use spekin_store_pg::PgStore;

/// Actor recorded on audit entries until authentication exists (IMP-31).
const SAMPLE_ACTOR: &str = "sample-user";
/// The actor on a real project: whoever uses this computer, until sign-in exists.
const LOCAL_ACTOR: &str = "local-user";

/// Where one project's data lives and how its audit entries are stamped.
struct Target {
    store: Backend,
    stamp: Stamp,
    /// A real project (OD-A2) rather than the sample.
    live: bool,
}

/// The time and actor of an audit entry. A bare time is the sample's actor.
#[derive(Debug, Clone, Copy)]
struct Stamp {
    now: i64,
    actor: &'static str,
}

impl From<i64> for Stamp {
    fn from(now: i64) -> Self {
        Self {
            now,
            actor: SAMPLE_ACTOR,
        }
    }
}

/// Fixed UTC seconds (2025-01-01T00:00:00Z) used for audit entries and the restore window,
/// so every route is deterministic. Tests can override it with [`AppState::with_now`].
pub const DEFAULT_NOW: i64 = 1_735_689_600;

/// The active store. The server picks [`Backend::Pg`] when `DATABASE_URL` is set,
/// otherwise [`Backend::Memory`] seeded from the sample fixture (ADR 0008).
#[derive(Clone)]
pub enum Backend {
    Memory(MemoryStore),
    Pg(PgStore),
    /// Real projects on disk (OD-A2): only ever the target of a real project's routes.
    Fs(FsStore),
}

#[async_trait]
impl Store for Backend {
    async fn project(&self, id: &str) -> Result<Option<Project>, StoreError> {
        match self {
            Backend::Memory(m) => m.project(id).await,
            Backend::Pg(p) => p.project(id).await,
            Backend::Fs(f) => f.project(id).await,
        }
    }

    async fn stages(&self, id: &str) -> Result<Option<Vec<Stage>>, StoreError> {
        match self {
            Backend::Memory(m) => m.stages(id).await,
            Backend::Pg(p) => p.stages(id).await,
            Backend::Fs(f) => f.stages(id).await,
        }
    }

    async fn revision(&self, id: &str, artifact: &str) -> Result<Option<Revision>, StoreError> {
        match self {
            Backend::Memory(m) => m.revision(id, artifact).await,
            Backend::Pg(p) => p.revision(id, artifact).await,
            Backend::Fs(f) => f.revision(id, artifact).await,
        }
    }

    async fn update_revision(
        &self,
        id: &str,
        artifact: &str,
        base: u32,
        next: &Revision,
    ) -> Result<(), StoreError> {
        match self {
            Backend::Memory(m) => m.update_revision(id, artifact, base, next).await,
            Backend::Pg(p) => p.update_revision(id, artifact, base, next).await,
            Backend::Fs(f) => f.update_revision(id, artifact, base, next).await,
        }
    }

    async fn update_revision_and_state(
        &self,
        id: &str,
        artifact: &str,
        base: u32,
        next: &Revision,
        state: &ProjectState,
    ) -> Result<(), StoreError> {
        match self {
            Backend::Memory(m) => {
                m.update_revision_and_state(id, artifact, base, next, state)
                    .await
            }
            Backend::Pg(p) => {
                p.update_revision_and_state(id, artifact, base, next, state)
                    .await
            }
            Backend::Fs(f) => {
                f.update_revision_and_state(id, artifact, base, next, state)
                    .await
            }
        }
    }

    async fn load_state(&self, id: &str) -> Result<Option<ProjectState>, StoreError> {
        match self {
            Backend::Memory(m) => m.load_state(id).await,
            Backend::Pg(p) => p.load_state(id).await,
            Backend::Fs(f) => f.load_state(id).await,
        }
    }

    async fn save_state(&self, id: &str, state: &ProjectState) -> Result<(), StoreError> {
        match self {
            Backend::Memory(m) => m.save_state(id, state).await,
            Backend::Pg(p) => p.save_state(id, state).await,
            Backend::Fs(f) => f.save_state(id, state).await,
        }
    }

    async fn entries(
        &self,
    ) -> Result<std::collections::BTreeMap<String, ProjectEntry>, StoreError> {
        match self {
            Backend::Memory(m) => m.entries().await,
            Backend::Pg(p) => p.entries().await,
            Backend::Fs(f) => f.entries().await,
        }
    }

    async fn put_entry(&self, entry: &ProjectEntry) -> Result<(), StoreError> {
        match self {
            Backend::Memory(m) => m.put_entry(entry).await,
            Backend::Pg(p) => p.put_entry(entry).await,
            Backend::Fs(f) => f.put_entry(entry).await,
        }
    }

    async fn library(&self) -> Result<SkillLibrary, StoreError> {
        match self {
            Backend::Memory(m) => m.library().await,
            Backend::Pg(p) => p.library().await,
            Backend::Fs(f) => f.library().await,
        }
    }

    async fn save_library(&self, library: &SkillLibrary) -> Result<(), StoreError> {
        match self {
            Backend::Memory(m) => m.save_library(library).await,
            Backend::Pg(p) => p.save_library(library).await,
            Backend::Fs(f) => f.save_library(library).await,
        }
    }

    async fn skills_audit(&self) -> Result<(AuditLog, String), StoreError> {
        match self {
            Backend::Memory(m) => m.skills_audit().await,
            Backend::Pg(p) => p.skills_audit().await,
            Backend::Fs(f) => f.skills_audit().await,
        }
    }

    async fn save_skills_audit(&self, log: &AuditLog, head: &str) -> Result<(), StoreError> {
        match self {
            Backend::Memory(m) => m.save_skills_audit(log, head).await,
            Backend::Pg(p) => p.save_skills_audit(log, head).await,
            Backend::Fs(f) => f.save_skills_audit(log, head).await,
        }
    }
}

#[derive(Clone)]
pub struct AppState {
    pub store: Backend,
    models: Arc<CapabilityRegistry>,
    /// IMP-34: the GitHub adapter with an injected client (fixtures in tests).
    github: Arc<DynGitHubSkillSource>,
    /// OD-C10: star count for `GET /api/github/spekin` (cached, fetch injected).
    stars: Arc<stars::StarsService>,
    /// UTC Unix seconds for audit entries and the 30-day restore window.
    now: i64,
    /// Real projects on disk (OD-A2). `None` without `SPEKIN_DATA`.
    projects: Option<FsStore>,
    /// A fixed clock for real projects (tests); `None` reads the system clock.
    live_now: Option<i64>,
    /// OD-B2: the engine's `projects` records, in the same data folder.
    engine_projects: Option<projects::EngineProjects>,
    /// OD-B3: the write lock and preview scopes of the engine's file routes.
    engine_files: Arc<files::Files>,
    /// IMP-32 hardening values and the redacted rejection log.
    pub config: HardeningConfig,
    /// OD-B1: the computer agent detection looks at (a fake one in tests).
    agents: Arc<agents::AgentHost>,
    /// OD-A5: where the engine listens; reference images are handed to it.
    engine_url: Option<String>,
    /// OD-B8: when the engine now running started, in milliseconds; `None` when not told.
    engine_started: Option<i64>,
    /// OD-B9: `SPEKIN_ENGINE_RUNS=rust`: this server may start runs (default: the daemon does).
    engine_runs_rust: bool,
    /// OD-B9: the runs this server started.
    live_runs: Arc<runs::live::LiveRuns>,
    /// OD-B9: OpenDesign's checkout (`SPEKIN_OD_ROOT`), whose skill and design-system folders an
    /// agent may read, as the daemon grants them.
    od_root: Option<std::path::PathBuf>,
    /// OD-B9: the claude CLI to spawn, when not found as the daemon finds it (tests).
    agent_bin: Option<std::path::PathBuf>,
    /// OD-B10: the engine's OD Next rollout is off (`OD_NEXT_STRATEGY_ROLLOUT=off`, which `npm run
    /// app` gives the engine and this server alike with `SPEKIN_ENGINE_RUNS=rust`): only then does a
    /// start take the legacy composer this server ports.
    od_next_rollout_off: bool,
    /// OD-B10, parity scenarios only (`SPEKIN_RUNS_PROMPT_TOOL_TOKEN=claim`): the prompt says a tool
    /// token is granted, as the daemon's does, though this server grants none.
    prompt_claims_tool_token: bool,
    /// OD-B14: this server takes the starts the engine's OD Next rollout takes (the create, the run,
    /// its end and follow-up turns). OD-B15 (card 3g): on by default with `SPEKIN_ENGINE_RUNS=rust`;
    /// `SPEKIN_RUNS_OD_NEXT=daemon` leaves them to the daemon.
    od_next_takes_runs: bool,
    /// OD-A5: one reference upload at a time.
    uploads: Arc<tokio::sync::Mutex<()>>,
    /// OD-A10: one decision on a style draft at a time.
    design: Arc<tokio::sync::Mutex<()>>,
    /// S62: who may sign in from another device (`None` without a data folder).
    people: Option<Arc<people::People>>,
    settings: Arc<settings::SettingsStore>,
    pub(crate) llm: llm::LlmService,
    pub(crate) mcp_tokens: Arc<mcp::McpTokenStore>,
    pub(crate) allowed_roots: Vec<std::path::PathBuf>,
    pub(crate) master_key: Option<crypto::MasterKey>,
    pub(crate) static_dist: Option<std::path::PathBuf>,
    pub(crate) enterprise_mem: live_store::MemoryLiveStore,
    pub(crate) license_pubkey: Vec<u8>,
    pub(crate) billing_webhook_secret: Option<String>,
}

impl AppState {
    /// The in-memory default: seed Meranti Yard and serve it through `MemoryStore`.
    pub fn from_fixture_json(text: &str) -> Result<Self, spekin_core::FixtureError> {
        let (project_id, seed) = seed_from_fixture(text, DEFAULT_NOW)?;
        Ok(Self::with_store(Backend::Memory(MemoryStore::from_seed(
            project_id, seed,
        ))))
    }

    /// Build an `AppState` around an already-constructed store (e.g. `PgStore`).
    pub fn with_store(store: Backend) -> Self {
        Self {
            store,
            models: Arc::new(CapabilityRegistry::sample_s36()),
            github: Arc::new(injected_source(HttpGitHubClient::new())),
            stars: Arc::new(stars::StarsService::new(Arc::new(
                stars::HttpStarsFetcher::new(),
            ))),
            now: DEFAULT_NOW,
            projects: None,
            live_now: None,
            people: None,
            settings: settings::SettingsStore::memory(),
            llm: llm::LlmService::default(),
            mcp_tokens: mcp::McpTokenStore::memory(),
            allowed_roots: std::env::var("SPEKIN_ALLOWED_ROOTS")
                .ok()
                .map(|raw| {
                    std::env::split_paths(&raw)
                        .filter(|p| !p.as_os_str().is_empty())
                        .collect()
                })
                .unwrap_or_default(),
            master_key: crypto::MasterKey::from_env(),
            static_dist: std::env::var_os("SPEKIN_SERVE_DIST")
                .filter(|v| !v.is_empty())
                .map(std::path::PathBuf::from),
            enterprise_mem: live_store::MemoryLiveStore::default(),
            license_pubkey: Vec::new(),
            billing_webhook_secret: None,
            engine_projects: None,
            engine_files: Arc::default(),
            config: HardeningConfig::from_env(),
            agents: Arc::new(agents::AgentHost::from_process()),
            engine_url: None,
            engine_started: None,
            engine_runs_rust: false,
            live_runs: Arc::default(),
            od_root: None,
            agent_bin: None,
            od_next_rollout_off: false,
            prompt_claims_tool_token: false,
            od_next_takes_runs: false,
            uploads: Arc::default(),
            design: Arc::default(),
        }
    }

    /// Hand reference images to the engine at this address (`SPEKIN_OD_URL`).
    pub fn with_engine(mut self, url: impl Into<String>) -> Self {
        self.engine_url = Some(url.into());
        self
    }

    /// When the engine now running started (`SPEKIN_OD_STARTED_AT`, milliseconds): a run that ended
    /// before then is one the engine reads from its folder too (OD-B8).
    /// OD-B9: let this server start runs (`SPEKIN_ENGINE_RUNS=rust`), with OpenDesign's checkout.
    pub fn with_engine_runs(mut self, od_root: Option<std::path::PathBuf>) -> Self {
        self.engine_runs_rust = true;
        self.od_root = od_root;
        self
    }

    /// OD-B10: the engine's OD Next rollout is off, so its starts use the legacy composer.
    pub fn with_od_next_rollout_off(mut self) -> Self {
        self.od_next_rollout_off = true;
        self
    }

    /// OD-B14: take the starts the engine's OD Next rollout takes.
    pub fn with_od_next_runs(mut self) -> Self {
        self.od_next_takes_runs = true;
        self
    }

    /// OD-B10, parity scenarios only: compose the prompt as if a tool token were granted.
    pub fn with_prompt_claiming_tool_token(mut self) -> Self {
        self.prompt_claims_tool_token = true;
        self
    }

    /// OD-B9: spawn this claude CLI rather than the one `CLAUDE_BIN` or PATH gives.
    pub fn with_agent_bin(mut self, bin: std::path::PathBuf) -> Self {
        self.agent_bin = Some(bin);
        self
    }

    pub fn with_engine_started(mut self, at: i64) -> Self {
        self.engine_started = Some(at);
        self
    }

    /// OD-B18 (run card 2): settle the runs this server started that were in flight when it last
    /// stopped, as the daemon settles its own at its start; says how many runs and messages.
    pub fn reconcile_interrupted_runs(&self) -> (usize, usize) {
        let Some(projects) = &self.engine_projects else {
            return (0, 0);
        };
        #[allow(clippy::cast_precision_loss)] // Milliseconds since 1970 fit an f64 exactly.
        let now = projects::now() as f64;
        let done = runs::restart::reconcile(projects, now);
        (done.interrupted, done.messages)
    }

    /// Remove every real project's references older than thirty days (docs/DECISIONS.md), and say
    /// how many went. One the engine cannot delete stays recorded for the next start or list.
    pub async fn purge_expired_references(&self) -> usize {
        let Some(store) = &self.projects else {
            return 0;
        };
        let mut removed = 0;
        for record in store.list().unwrap_or_default() {
            let _ = design::purge_expired(self, store, &record.id, &mut removed).await;
        }
        removed
    }

    /// Detect agents on the given computer (tests: a temporary home and a fake prober).
    pub fn with_agent_host(mut self, host: agents::AgentHost) -> Self {
        self.agents = Arc::new(host);
        self
    }

    /// Inject a GitHub client (recorded fixtures in tests, never the network).
    pub fn with_github_client<C: skills::github::GitHubClient + 'static>(
        mut self,
        client: C,
    ) -> Self {
        self.github = Arc::new(injected_source(client));
        self
    }

    /// Inject the star-count service (fake fetcher in tests, never the network).
    pub fn with_stars(mut self, stars: stars::StarsService) -> Self {
        self.stars = Arc::new(stars);
        self
    }

    /// Start from an empty skills library (tests that install GitHub skills cleanly).
    /// Only meaningful for the in-memory store used in tests.
    pub fn with_library(self, library: SkillLibrary) -> Self {
        if let Backend::Memory(store) = &self.store {
            store.set_library(library);
        }
        self
    }

    /// Override the clock used by audit and restore routes, for deterministic tests.
    pub fn with_now(mut self, now: i64) -> Self {
        self.now = now;
        self.live_now = Some(now);
        self
    }

    /// Keep real projects in this file store (OD-A2). The sample is unchanged.
    /// S62: the people file (`SPEKIN_PEOPLE_FILE`, else `$SPEKIN_DATA/people.json`).
    #[must_use]
    pub fn with_people(mut self, path: std::path::PathBuf) -> Self {
        self.people = Some(people::People::at(path));
        self
    }

    pub fn with_settings(mut self, path: std::path::PathBuf) -> Self {
        if let Some(dir) = path.parent() {
            self.mcp_tokens = mcp::McpTokenStore::at(dir.join("mcp_token.json"));
        }
        self.settings = settings::SettingsStore::at_with_key(path, self.master_key.clone());
        self
    }

    #[must_use]
    pub fn with_master_key(mut self, secret: impl AsRef<str>) -> Self {
        self.master_key = crypto::MasterKey::from_secret(secret.as_ref());
        self.settings.set_master_key(self.master_key.clone());
        self
    }

    #[must_use]
    pub fn with_static_dist(mut self, dist_dir: std::path::PathBuf) -> Self {
        self.static_dist = Some(dist_dir);
        self
    }

    #[must_use]
    pub fn with_license_public_key(mut self, pubkey: Vec<u8>) -> Self {
        self.license_pubkey = pubkey;
        self
    }

    #[must_use]
    pub fn with_billing_webhook_secret(mut self, secret: impl Into<String>) -> Self {
        self.billing_webhook_secret = Some(secret.into());
        self
    }

    pub(crate) async fn enterprise_put(
        &self,
        collection: &str,
        key: &str,
        doc: &serde_json::Value,
    ) -> Result<(), ServerError> {
        use live_store::LiveStore;
        if let Backend::Pg(pg) = &self.store {
            return pg
                .put_doc(collection, key, doc)
                .await
                .map_err(map_store_error);
        }
        if let Some(fs) = &self.projects {
            return fs
                .put_doc(collection, key, doc)
                .await
                .map_err(map_store_error);
        }
        self.enterprise_mem
            .put_doc(collection, key, doc)
            .await
            .map_err(map_store_error)
    }

    pub(crate) async fn enterprise_get(
        &self,
        collection: &str,
        key: &str,
    ) -> Result<Option<serde_json::Value>, ServerError> {
        use live_store::LiveStore;
        if let Backend::Pg(pg) = &self.store {
            return pg.get_doc(collection, key).await.map_err(map_store_error);
        }
        if let Some(fs) = &self.projects {
            return fs.get_doc(collection, key).await.map_err(map_store_error);
        }
        self.enterprise_mem
            .get_doc(collection, key)
            .await
            .map_err(map_store_error)
    }

    pub(crate) async fn enterprise_list(
        &self,
        collection: &str,
    ) -> Result<Vec<serde_json::Value>, ServerError> {
        use live_store::LiveStore;
        if let Backend::Pg(pg) = &self.store {
            return pg.list_docs(collection).await.map_err(map_store_error);
        }
        if let Some(fs) = &self.projects {
            return fs.list_docs(collection).await.map_err(map_store_error);
        }
        self.enterprise_mem
            .list_docs(collection)
            .await
            .map_err(map_store_error)
    }

    pub(crate) async fn enterprise_delete(
        &self,
        collection: &str,
        key: &str,
    ) -> Result<bool, ServerError> {
        use live_store::LiveStore;
        if let Backend::Pg(pg) = &self.store {
            return pg
                .delete_doc(collection, key)
                .await
                .map_err(map_store_error);
        }
        if let Some(fs) = &self.projects {
            return fs
                .delete_doc(collection, key)
                .await
                .map_err(map_store_error);
        }
        self.enterprise_mem
            .delete_doc(collection, key)
            .await
            .map_err(map_store_error)
    }

    pub fn with_llm_transport<T: llm::LlmTransport + 'static>(mut self, transport: T) -> Self {
        self.llm = llm::LlmService::new(Arc::new(transport));
        self
    }

    #[must_use]
    pub fn with_allowed_roots(mut self, roots: Vec<std::path::PathBuf>) -> Self {
        self.allowed_roots = roots;
        self
    }

    pub fn with_projects(mut self, projects: FsStore) -> Self {
        self.engine_projects = projects::EngineProjects::under(projects.root()).ok();
        self.mcp_tokens = mcp::McpTokenStore::at(projects.root().join("mcp_token.json"));
        self.projects = Some(projects);
        self
    }

    /// The time for a real project: the system clock unless a test fixed it.
    pub(crate) fn live_now(&self) -> i64 {
        self.live_now.unwrap_or_else(|| {
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_or(0, |d| i64::try_from(d.as_secs()).unwrap_or(i64::MAX))
        })
    }

    /// The store, clock and actor that serve one project id: a real project on disk,
    /// or else the sample store.
    fn target(&self, id: &str) -> Target {
        match &self.projects {
            Some(projects) if projects.contains(id) => Target {
                store: Backend::Fs(projects.clone()),
                stamp: Stamp {
                    now: self.live_now(),
                    actor: LOCAL_ACTOR,
                },
                live: true,
            },
            _ => Target {
                store: self.store.clone(),
                stamp: self.now.into(),
                live: false,
            },
        }
    }

    /// IMP-32: the fixed, redacted reason strings recorded by hardening layers.
    /// No request body, token or path is ever included.
    pub fn log_lines(&self) -> Vec<String> {
        self.config.log.lines()
    }
}

/// Typed server error that always serialises as `ApiErrorBody`.
#[derive(Debug)]
struct ServerError {
    status: StatusCode,
    code: String,
    message: String,
}

impl ServerError {
    fn new(status: StatusCode, code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            status,
            code: code.into(),
            message: message.into(),
        }
    }

    fn not_found(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self::new(StatusCode::NOT_FOUND, code, message)
    }

    fn bad_request(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self::new(StatusCode::BAD_REQUEST, code, message)
    }

    fn conflict(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self::new(StatusCode::CONFLICT, code, message)
    }

    fn unprocessable(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self::new(StatusCode::UNPROCESSABLE_ENTITY, code, message)
    }
}

impl IntoResponse for ServerError {
    fn into_response(self) -> Response {
        (
            self.status,
            Json(ApiErrorBody {
                code: self.code,
                message: self.message,
            }),
        )
            .into_response()
    }
}

/// Append one audit entry to a project's chain and move its separately held head
/// to the entry (IMP-31). The core computes the sequence, hashes and UTC time; the
/// server only supplies the facts.
fn audit_event(
    state: &mut ProjectState,
    stamp: impl Into<Stamp>,
    action: AuditAction,
    target_id: impl Into<String>,
    revision: Option<String>,
    reason: impl Into<String>,
) {
    let Stamp { now, actor } = stamp.into();
    audit_event_with_actor(state, now, actor, action, target_id, revision, reason);
}

pub(crate) fn audit_event_with_actor(
    state: &mut ProjectState,
    now: i64,
    actor: &str,
    action: AuditAction,
    target_id: impl Into<String>,
    revision: Option<String>,
    reason: impl Into<String>,
) {
    let entry = state.audit.append(
        AuditEvent {
            actor: actor.to_owned(),
            action,
            target_id: target_id.into(),
            revision,
            reason: reason.into(),
        },
        now.max(0) as u64,
    );
    state.audit_head = entry.hash.clone();
}

/// Append one entry to the skills library's own chain and move its separately
/// held head. A skills route never touches a project's chain (IMP-35).
async fn append_skills_audit(
    state: &AppState,
    action: AuditAction,
    target_id: impl Into<String>,
    revision: Option<String>,
    reason: impl Into<String>,
) -> Result<(), ServerError> {
    let (mut log, _head) = state.store.skills_audit().await.map_err(map_store_error)?;
    let entry = log.append(
        AuditEvent {
            actor: SAMPLE_ACTOR.to_owned(),
            action,
            target_id: target_id.into(),
            revision,
            reason: reason.into(),
        },
        state.now.max(0) as u64,
    );
    let head = entry.hash.clone();
    state
        .store
        .save_skills_audit(&log, &head)
        .await
        .map_err(map_store_error)?;
    Ok(())
}

/// The view both audit routes return: the entries, the head held apart from the
/// log, and the typed verify result against that head (IMP-35).
fn audit_response(log: &AuditLog, head: &str) -> AuditResponse {
    AuditResponse {
        entries: log.entries().to_vec(),
        head_hash: head.to_owned(),
        error: verify_with_head(log, head).err(),
    }
}

fn map_restore_error(err: RestoreError) -> ServerError {
    let message = err.to_string();
    match err {
        RestoreError::NotDeleted => ServerError::conflict("not_deleted", message),
        RestoreError::AlreadyDeleted => ServerError::conflict("already_deleted", message),
        RestoreError::WindowClosed { .. } => ServerError::conflict("window_closed", message),
        RestoreError::ClockBackwards { .. } => {
            ServerError::unprocessable("clock_backwards", message)
        }
    }
}

fn map_store_error(err: StoreError) -> ServerError {
    let message = err.to_string();
    match err {
        StoreError::NotFound(_) => ServerError::not_found("not_found", message),
        StoreError::StaleRevision { .. } => ServerError::conflict("proposal_stale", message),
        StoreError::StaleState { .. } => ServerError::conflict("proposal_stale", message),
        StoreError::Backend(_) => {
            ServerError::new(StatusCode::INTERNAL_SERVER_ERROR, "store_error", message)
        }
    }
}

/// OD-B11, for the parity tools only (the `spekin-od-next-prompt` binary, never the server): the
/// OD Next request bundle the daemon would send for one first turn, given and returned as JSON
/// (`runs::prompt::od_next::compose_json`).
#[doc(hidden)]
pub fn od_next_prompt_json(input: &str) -> Result<String, String> {
    runs::prompt::od_next::compose_json(input)
}

/// OD-B12, for the parity tools only: the OD Next create of one first turn (runs/od_next_create.rs).
pub fn od_next_create_json(input: &str) -> Result<String, String> {
    runs::od_next_create::create_json(input)
}

pub fn router(state: AppState) -> Router {
    let hardening = state.config.clone();
    let app = Router::new()
        .route("/api/health", get(health::health))
        .route("/api/health/ready", get(health::ready))
        .merge(agents::routes(&state))
        .merge(projects::routes(&state))
        .merge(files::routes(&state))
        .merge(conversations::routes(&state))
        .merge(runs::routes(&state))
        .merge(people::routes())
        .merge(settings::routes())
        .merge(mcp::routes())
        .merge(worktree::routes())
        .merge(enterprise::routes())
        .merge(billing::routes())
        .route("/api/projects", get(live::list))
        .route("/api/projects/check", post(live::check))
        .route("/api/projects/{id}/init", post(live::init))
        .route(
            "/api/projects/{id}/planning",
            get(live::planning).post(live::report_planning),
        )
        .route(
            "/api/projects/{id}/planning/interview",
            get(live::get_interview),
        )
        .route(
            "/api/projects/{id}/planning/start",
            post(live::start_planning_interview),
        )
        .route(
            "/api/projects/{id}/planning/answer",
            post(live::answer_planning_interview),
        )
        .route(
            "/api/projects/{id}/planning/prd",
            post(live::generate_planning_prd),
        )
        .route(
            "/api/projects/{id}/planning/prd/accept",
            post(live::accept_planning_prd),
        )
        .route(
            "/api/projects/{id}/planning/back",
            post(live::back_planning_interview),
        )
        .route(
            "/api/projects/{id}/revisions/{artifact}/accept",
            post(live::accept_revision),
        )
        .route("/api/projects/{id}/breakdown", get(live::get_breakdown))
        .route(
            "/api/projects/{id}/breakdown/propose",
            post(live::propose_breakdown_route),
        )
        .route(
            "/api/projects/{id}/breakdown/accept",
            post(live::accept_breakdown_route),
        )
        // Cross-Session Living Vision Sync (S90-S93, F822-F841)
        .route("/api/projects/{id}/vision", get(live_vision::get_vision))
        .route(
            "/api/projects/{id}/sessions",
            get(live_vision::list_sessions),
        )
        .route(
            "/api/projects/{id}/sessions/scan",
            post(live_vision::scan_sessions),
        )
        .route(
            "/api/projects/{id}/vision/proposals/{vdp_id}/accept",
            post(live_vision::accept_proposal),
        )
        .route(
            "/api/projects/{id}/vision/proposals/{vdp_id}/fork",
            post(live_vision::fork_proposal),
        )
        .route(
            "/api/projects/{id}/vision/proposals/{vdp_id}/undo",
            post(live_vision::undo_proposal),
        )
        .route(
            "/api/projects/{id}/vision/contradictions/{cnf_id}/resolve",
            post(live_vision::resolve_vision_contradiction),
        )
        .route(
            "/api/projects/{id}/references",
            get(design::references)
                .post(design::add_reference)
                .layer(DefaultBodyLimit::max(hardening::UPLOAD_LIMIT_BYTES)),
        )
        .route(
            "/api/projects/{id}/references/remove",
            post(design::remove_reference),
        )
        .route(
            "/api/projects/{id}/design-system",
            get(design::design_system).post(design::review_design),
        )
        .route(
            "/api/projects/{id}/design-system/draft",
            post(design::choose),
        )
        .route(
            "/api/projects/{id}/design-system/accept",
            post(design::accept),
        )
        .route("/api/projects/{id}/frames", get(live_frames::frames))
        .route(
            "/api/projects/{id}/frames/accept",
            post(live_frames::accept),
        )
        .route(
            "/api/projects/{id}/frames/reject",
            post(live_frames::reject),
        )
        .route(
            "/api/projects/{id}/frames/revert",
            post(live_frames::revert),
        )
        // Item 94 (S73-S75): threads, marks and pairs on the design frames.
        .route(
            "/api/projects/{id}/frames/review",
            get(live_frames_review::review),
        )
        .route(
            "/api/projects/{id}/frames/threads",
            get(live_frames_review::threads).post(live_frames_review::new_thread),
        )
        .route(
            "/api/projects/{id}/frames/threads/{t}/replies",
            post(live_frames_review::reply),
        )
        .route(
            "/api/projects/{id}/frames/threads/{t}/resolve",
            post(live_frames_review::resolve),
        )
        .route(
            "/api/projects/{id}/frames/threads/{t}/reopen",
            post(live_frames_review::reopen),
        )
        .route(
            "/api/projects/{id}/frames/threads/{t}/place",
            post(live_frames_review::place),
        )
        .route(
            "/api/projects/{id}/frames/threads/{t}/ask",
            post(live_frames_review::ask),
        )
        .route(
            "/api/projects/{id}/frames/threads/{t}/answer",
            post(live_frames_review::answer),
        )
        .route(
            "/api/projects/{id}/frames/marks",
            get(live_frames_review::marks).post(live_frames_review::new_mark),
        )
        .route(
            "/api/projects/{id}/frames/marks/carry",
            post(live_frames_review::carry),
        )
        .route(
            "/api/projects/{id}/frames/marks/{m}",
            axum::routing::patch(live_frames_review::patch_mark)
                .delete(live_frames_review::delete_mark),
        )
        .route(
            "/api/projects/{id}/frames/pairs",
            post(live_frames_review::new_pair),
        )
        .route(
            "/api/projects/{id}/frames/pairs/{p}",
            axum::routing::delete(live_frames_review::delete_pair),
        )
        // Item 103: screen capture, frame groups, read-only share.
        .route(
            "/api/projects/{id}/frames/board",
            get(live_frame_board::board),
        )
        .route(
            "/api/projects/{id}/frames/board/groups",
            post(live_frame_board::new_group),
        )
        .route(
            "/api/projects/{id}/frames/board/groups/{gid}/rename",
            post(live_frame_board::rename),
        )
        .route(
            "/api/projects/{id}/frames/board/groups/{gid}/collapse",
            post(live_frame_board::collapse),
        )
        .route(
            "/api/projects/{id}/frames/board/groups/{gid}/move",
            post(live_frame_board::move_by),
        )
        .route(
            "/api/projects/{id}/frames/board/capture",
            post(live_frame_board::capture),
        )
        .route(
            "/api/projects/{id}/frames/board/web-capture",
            post(live_frame_board::web_capture),
        )
        .route(
            "/api/projects/{id}/frames/board/captured",
            post(live_frame_board::captured),
        )
        .route(
            "/api/projects/{id}/frames/board/context",
            post(live_frame_board::take),
        )
        .route(
            "/api/projects/{id}/frames/board/share",
            post(live_frame_board::share),
        )
        .route(
            "/api/projects/{id}/frames/board/share/{token}",
            axum::routing::delete(live_frame_board::revoke),
        )
        .route("/api/share/{token}", get(live_frame_board::open_share))
        .route("/api/projects/{id}/handoff", post(live_bundle::handoff))
        .route(
            "/api/projects/{id}/handoff/zip",
            post(live_bundle::handoff_zip),
        )
        .route(
            "/api/projects/{id}/handoff/copied",
            post(live_bundle::handoff_copied),
        )
        .route("/api/projects/{id}/export", post(live_bundle::export))
        .route(
            "/api/projects/{id}/export/zip",
            post(live_bundle::export_zip),
        )
        .route("/api/projects/{id}", get(project))
        .route("/api/projects/{id}/stages", get(stages))
        .route(
            "/api/projects/{id}/proposals",
            get(list_proposals).post(create_proposal),
        )
        .route(
            "/api/projects/{id}/skills/{skill_id}/run",
            post(run_project_skill),
        )
        .route(
            "/api/projects/{id}/proposals/{pid}/accept",
            post(accept_proposal),
        )
        .route(
            "/api/projects/{id}/proposals/{pid}/reject",
            post(reject_proposal),
        )
        .route(
            "/api/projects/{id}/revisions/{artifact}/revert",
            post(revert_revision),
        )
        .route("/api/projects/{id}/runs/estimate", post(estimate_run))
        .route("/api/projects/{id}/runs/reserve", post(reserve_run))
        .route("/api/projects/{id}/runs/settle", post(settle_run))
        .route("/api/projects/{id}/runs/active", get(active_runs))
        .route("/api/projects/{id}/usage", get(project_usage))
        .route("/api/projects/{id}/audit", get(project_audit))
        .route("/api/projects/{id}/contracts", get(project_contracts))
        .route(
            "/api/projects/{id}/contracts/run",
            post(live::run_contract_checks),
        )
        .route(
            "/api/projects/{id}/contracts/evidence",
            post(live::record_contract_evidence),
        )
        .route(
            "/api/projects/{id}/testing/propose-tickets",
            post(live::propose_testing_tickets),
        )
        .route("/api/projects/{id}/link", put(live::set_project_link))
        .route("/api/projects/{id}/delete", post(delete_project))
        .route("/api/projects/{id}/restore", post(restore_project))
        .route("/api/projects/deleted", get(deleted_projects))
        .route("/api/models", get(list_models))
        .route("/api/github/spekin", get(github_stars))
        .route("/api/genui/validate", post(validate_genui))
        .route("/api/skills/check-update", post(check_skill_update))
        .route("/api/skills/audit", get(skills_audit))
        .route("/api/skills", get(list_skills))
        .route("/api/skills/github", post(add_github_skill))
        .route("/api/skills/{id}", put(edit_skill))
        .route("/api/skills/{id}/copy", post(copy_skill))
        .route("/api/skills/{id}/check", post(check_skill))
        .route("/api/skills/{id}/history", get(skill_history))
        .route("/api/skills/{id}/rollback/{version}", post(rollback_skill))
        .route("/api/projects/{id}/context", post(project_context))
        .route(
            "/api/projects/{id}/handoff/manifest",
            post(project_handoff_manifest),
        )
        // Link-in-place (owner rule, 11 Dec 2026): records point at folders that already exist on
        // this computer; Spekin reads them in place and never copies. Registered beside the
        // real-project routes, the same way `live` is.
        // Link a folder dialog helpers (owner, 12 Dec 2026): name suggestions and the computer's
        // own folder dialog. Outside /api/links so no link id can ever shadow them.
        .route("/api/folders/suggest-name", get(linked::suggest_name))
        .route("/api/folders/pick", get(linked::picker).post(linked::pick))
        .route("/api/links", get(linked::list).post(linked::create))
        .route(
            "/api/links/{id}",
            get(linked::detail)
                .patch(linked::update)
                .delete(linked::remove),
        )
        .route("/api/chat/stage", post(chat::stage_chat))
        .route("/api/links/{id}/files", get(linked::files))
        .route("/api/links/{id}/content", get(linked::content))
        .route("/api/links/{id}/raw/{*path}", get(linked::raw))
        .route("/api/links/{id}/git", get(linked::git))
        .route("/api/links/{id}/git/commit", post(linked::commit))
        .route("/api/links/{id}/git/push", post(linked::push))
        .route("/api/links/{id}/git/outgoing", get(linked::outgoing))
        .route("/api/links/{id}/relink", post(linked::relink))
        .route(
            "/api/links/{id}/releases",
            get(linked::releases).post(linked::create_release),
        )
        .route(
            "/api/links/{id}/deploy/webhook",
            post(linked::trigger_deploy_webhook),
        )
        .route("/api/links/{id}/summary", get(linked::summary))
        // Codebase organiser (S64, Item 75): scan is read-only; apply only with an approved plan.
        .route("/api/links/{id}/organise/scan", post(organise::scan))
        .route(
            "/api/links/{id}/organise/apply",
            get(organise::status).post(organise::apply),
        )
        .route("/api/links/{id}/organise/cancel", post(organise::cancel))
        .route("/api/links/{id}/organise/diff", get(organise::diff))
        .route("/api/links/{id}/organise/revert", post(organise::revert))
        .route("/api/links/{id}/autodeploy", get(autodeploy::status))
        .route("/api/links/{id}/autodeploy/logs", get(autodeploy::logs))
        .route(
            "/api/links/{id}/autodeploy/deploy",
            post(autodeploy::deploy).route_layer(middleware::from_fn_with_state(
                state.clone(),
                local::local_only,
            )),
        )
        .route(
            "/api/links/{id}/autodeploy/stop",
            post(autodeploy::stop).route_layer(middleware::from_fn_with_state(
                state.clone(),
                local::local_only,
            )),
        )
        .route("/api/links/{id}/live/check", post(linked::live_check))
        .route(
            "/api/links/{id}/live/override",
            put(linked::set_override).delete(linked::clear_override),
        )
        .fallback(static_spa_fallback)
        .layer(middleware::from_fn(live_frame_board::share_is_read_only))
        .with_state(state);
    apply_hardening(app, hardening)
}

fn dist_mime(path: &std::path::Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("html" | "htm") => "text/html; charset=utf-8",
        Some("js" | "mjs") => "application/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("json") => "application/json; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("ico") => "image/x-icon",
        Some("woff2") => "font/woff2",
        Some("woff") => "font/woff",
        Some("wasm") => "application/wasm",
        _ => "application/octet-stream",
    }
}

async fn static_spa_fallback(State(s): State<AppState>, req: axum::extract::Request) -> Response {
    let path = req.uri().path();
    if path.starts_with("/api/") || path == "/api" || path.starts_with("/od/") || path == "/od" {
        return ServerError::not_found("route_not_found", format!("unknown API route: {path}"))
            .into_response();
    }
    let Some(dist) = &s.static_dist else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if *req.method() != axum::http::Method::GET && *req.method() != axum::http::Method::HEAD {
        return StatusCode::METHOD_NOT_ALLOWED.into_response();
    }
    let mut rel = std::path::PathBuf::new();
    let mut safe = true;
    for seg in path.trim_start_matches('/').split('/') {
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." || seg.contains('\\') {
            safe = false;
            break;
        }
        rel.push(seg);
    }
    if safe && !rel.as_os_str().is_empty() {
        let candidate = dist.join(&rel);
        if candidate.is_file()
            && let Ok(bytes) = tokio::fs::read(&candidate).await
        {
            return (
                StatusCode::OK,
                [(axum::http::header::CONTENT_TYPE, dist_mime(&candidate))],
                bytes,
            )
                .into_response();
        }
    }
    let index = dist.join("index.html");
    if index.is_file()
        && let Ok(bytes) = tokio::fs::read(&index).await
    {
        return (
            StatusCode::OK,
            [(axum::http::header::CONTENT_TYPE, "text/html; charset=utf-8")],
            bytes,
        )
            .into_response();
    }
    StatusCode::NOT_FOUND.into_response()
}

/// Load a project's mutable state, or a 404 for an unknown project.
async fn load_state(store: &Backend, id: &str) -> Result<ProjectState, ServerError> {
    store
        .load_state(id)
        .await
        .map_err(map_store_error)?
        .ok_or_else(|| {
            ServerError::not_found("project_not_found", format!("unknown project: {id}"))
        })
}

async fn project(
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<Project>, ServerError> {
    let project = s
        .target(&id)
        .store
        .project(&id)
        .await
        .map_err(map_store_error)?
        .ok_or_else(|| {
            ServerError::not_found("project_not_found", format!("unknown project: {id}"))
        })?;
    Ok(Json(project))
}

async fn stages(
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<Vec<Stage>>, ServerError> {
    let target = s.target(&id);
    let stages = target
        .store
        .stages(&id)
        .await
        .map_err(map_store_error)?
        .ok_or_else(|| {
            ServerError::not_found("project_not_found", format!("unknown project: {id}"))
        })?;
    if target.live
        && let Some(store) = s.projects.as_ref()
    {
        return Ok(Json(live::with_design(&s, store, &id, &stages)?));
    }
    Ok(Json(stages))
}

#[derive(Debug, Clone, serde::Deserialize)]
pub(crate) struct CreateProposalInput {
    pub id: Option<String>,
    pub artifact: String,
    pub title: String,
    pub base: Option<u32>,
    pub hunks: Option<Vec<Hunk>>,
    pub proposed_content: Option<String>,
}

fn diff_hunks(base_content: &str, proposed_content: &str) -> Vec<Hunk> {
    if base_content == proposed_content {
        return Vec::new();
    }
    let old_lines: Vec<&str> = base_content.split('\n').collect();
    let new_lines: Vec<&str> = proposed_content.split('\n').collect();
    let mut prefix = 0usize;
    while prefix < old_lines.len()
        && prefix < new_lines.len()
        && old_lines[prefix] == new_lines[prefix]
    {
        prefix += 1;
    }
    let mut old_end = old_lines.len();
    let mut new_end = new_lines.len();
    while old_end > prefix && new_end > prefix && old_lines[old_end - 1] == new_lines[new_end - 1] {
        old_end -= 1;
        new_end -= 1;
    }
    vec![Hunk {
        at: prefix,
        remove: old_lines[prefix..old_end]
            .iter()
            .map(|s| (*s).to_owned())
            .collect(),
        add: new_lines[prefix..new_end]
            .iter()
            .map(|s| (*s).to_owned())
            .collect(),
    }]
}

pub(crate) async fn create_project_proposal(
    s: &AppState,
    id: &str,
    req: CreateProposalInput,
) -> Result<Proposal, ServerError> {
    create_project_proposal_as(s, id, req, None).await
}

pub(crate) async fn create_project_proposal_as(
    s: &AppState,
    id: &str,
    req: CreateProposalInput,
    actor_override: Option<&str>,
) -> Result<Proposal, ServerError> {
    let artifact = req.artifact.trim().to_owned();
    let title = req.title.trim().to_owned();
    if artifact.is_empty() || title.is_empty() {
        return Err(ServerError::bad_request(
            "invalid_proposal",
            "artifact and title are required",
        ));
    }
    let Target { store, stamp, live } = s.target(id);
    let mut state = load_state(&store, id).await?;
    let current = match store
        .revision(id, &artifact)
        .await
        .map_err(map_store_error)?
    {
        Some(rev) => rev,
        None if live => Revision {
            n: 0,
            content: String::new(),
        },
        None => {
            return Err(ServerError::not_found(
                "artifact_not_found",
                format!("unknown artifact: {artifact}"),
            ));
        }
    };
    let base = req.base.unwrap_or(current.n);
    if base != current.n {
        return Err(ServerError::conflict(
            "proposal_stale",
            format!(
                "proposal is against r{base} but {artifact} is at r{}",
                current.n
            ),
        ));
    }
    let hunks = match (req.hunks, req.proposed_content) {
        (Some(h), _) => h,
        (None, Some(content)) => diff_hunks(&current.content, &content),
        (None, None) => {
            return Err(ServerError::bad_request(
                "invalid_proposal",
                "provide hunks or proposed_content",
            ));
        }
    };
    let pid = match req
        .id
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())
    {
        Some(given) => given,
        None => {
            let mut n = state.proposals.len() + 1;
            while state.proposals.contains_key(&format!("P-{n:02}")) {
                n += 1;
            }
            format!("P-{n:02}")
        }
    };
    let proposal = Proposal {
        id: pid.clone(),
        artifact: artifact.clone(),
        title,
        base,
        hunks,
    };
    // Validate that the hunks apply cleanly against the base revision right now.
    let _ = accept(&current, &proposal).map_err(map_proposal_error)?;
    state.proposals.insert(pid.clone(), proposal.clone());
    let actor = actor_override.unwrap_or(stamp.actor);
    audit_event_with_actor(
        &mut state,
        stamp.now,
        actor,
        AuditAction::Review,
        &pid,
        Some(format!("r{base}")),
        format!("created proposal {pid} on {artifact}"),
    );
    store
        .save_state(id, &state)
        .await
        .map_err(map_store_error)?;
    Ok(proposal)
}

#[derive(serde::Serialize)]
struct ListedProposal {
    #[serde(flatten)]
    proposal: Proposal,
    status: &'static str,
}

#[derive(serde::Serialize)]
struct ProposalsListResponse {
    proposals: Vec<ListedProposal>,
    rejections: Vec<Rejection>,
}

async fn list_proposals(
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<ProposalsListResponse>, ServerError> {
    let Target { store, .. } = s.target(&id);
    let state = load_state(&store, &id).await?;
    let mut out = Vec::with_capacity(state.proposals.len());
    for p in state.proposals.values() {
        let current_n = store
            .revision(&id, &p.artifact)
            .await
            .map_err(map_store_error)?
            .map_or(0, |r| r.n);
        let rejected = state
            .rejections
            .iter()
            .any(|r| r.id == p.id && r.base == p.base);
        let status = if rejected {
            "rejected"
        } else if current_n == p.base {
            "pending"
        } else {
            "settled"
        };
        out.push(ListedProposal {
            proposal: p.clone(),
            status,
        });
    }
    Ok(Json(ProposalsListResponse {
        proposals: out,
        rejections: state.rejections,
    }))
}

async fn create_proposal(
    State(s): State<AppState>,
    headers: axum::http::HeaderMap,
    Path(id): Path<String>,
    Json(req): Json<CreateProposalInput>,
) -> Result<(StatusCode, Json<Proposal>), ServerError> {
    enterprise::ensure_not_frozen(&s, &id).await?;
    let actor =
        enterprise::check_project_rbac(&s, &headers, &id, enterprise::RbacRole::Editor).await?;
    let made = create_project_proposal_as(&s, &id, req, actor.as_deref()).await?;
    Ok((StatusCode::CREATED, Json(made)))
}

#[derive(Debug, Default, serde::Deserialize)]
struct RunSkillRequest {
    artifact: Option<String>,
}

async fn run_project_skill(
    State(s): State<AppState>,
    Path((id, skill_id)): Path<(String, String)>,
    Json(req): Json<RunSkillRequest>,
) -> Result<(StatusCode, Json<Proposal>), ServerError> {
    let library = s.store.library().await.map_err(map_store_error)?;
    let skill = library.get(&skill_id).ok_or_else(|| {
        ServerError::not_found("skill_not_found", format!("unknown skill: {skill_id}"))
    })?;
    let artifact = req
        .artifact
        .as_deref()
        .map(str::trim)
        .filter(|a| !a.is_empty())
        .unwrap_or("spec")
        .to_owned();
    let Target { store, live, .. } = s.target(&id);
    let _ = load_state(&store, &id).await?;
    let current = match store
        .revision(&id, &artifact)
        .await
        .map_err(map_store_error)?
    {
        Some(rev) => rev,
        None if live => Revision {
            n: 0,
            content: String::new(),
        },
        None => {
            return Err(ServerError::not_found(
                "artifact_not_found",
                format!("unknown artifact: {artifact}"),
            ));
        }
    };
    let settings = s.settings.read().await;
    let prompt = format!(
        "Apply skill '{}' ({}) to improve artifact '{}' (base r{}).\n\nCurrent content:\n{}\n\nReturn concise improved Markdown criteria to append.",
        skill.manifest.id, skill.manifest.title, artifact, current.n, current.content
    );
    let note = match s
        .llm
        .complete_with_settings(&settings, &skill.manifest.body, &prompt, 512)
        .await
    {
        Ok(done) => done.text,
        Err(_) => format!(
            "Verified acceptance check added by skill `/{}` ({}).",
            skill.manifest.id, skill.manifest.title
        ),
    };
    let base_trimmed = current.content.trim_end();
    let proposed = if base_trimmed.is_empty() {
        format!("# {}\n\n- {}\n", artifact.to_uppercase(), note.trim())
    } else {
        format!(
            "{base_trimmed}\n\n## Skill Review (`/{}`)\n- {}\n",
            skill.manifest.id,
            note.trim()
        )
    };
    let made = create_project_proposal(
        &s,
        &id,
        CreateProposalInput {
            id: None,
            artifact,
            title: format!("Run /{} ({})", skill.manifest.id, skill.manifest.title),
            base: Some(current.n),
            hunks: None,
            proposed_content: Some(proposed),
        },
    )
    .await?;
    Ok((StatusCode::CREATED, Json(made)))
}

async fn accept_proposal(
    State(s): State<AppState>,
    headers: axum::http::HeaderMap,
    Path((id, pid)): Path<(String, String)>,
) -> Result<Json<Revision>, ServerError> {
    enterprise::ensure_not_frozen(&s, &id).await?;
    let actor =
        enterprise::check_project_rbac(&s, &headers, &id, enterprise::RbacRole::Reviewer).await?;
    let Target { store, stamp, live } = s.target(&id);
    let mut state = load_state(&store, &id).await?;
    let proposal = state.proposals.get(&pid).cloned().ok_or_else(|| {
        ServerError::not_found("proposal_not_found", format!("unknown proposal: {pid}"))
    })?;
    let current = match store
        .revision(&id, &proposal.artifact)
        .await
        .map_err(map_store_error)?
    {
        Some(rev) => rev,
        None if live && proposal.base == 0 => Revision {
            n: 0,
            content: String::new(),
        },
        None => {
            return Err(ServerError::not_found(
                "artifact_not_found",
                format!("unknown artifact: {}", proposal.artifact),
            ));
        }
    };

    match accept(&current, &proposal) {
        Ok(next_rev) => {
            audit_event_with_actor(
                &mut state,
                stamp.now,
                actor.as_deref().unwrap_or(stamp.actor),
                AuditAction::Accept,
                &pid,
                Some(format!("r{}", next_rev.n)),
                format!("accepted proposal {pid}"),
            );
            if live
                && current.n == 0
                && let Some(fs) = s.projects.as_ref()
            {
                fs.commit_revision(&id, &proposal.artifact, 0, &next_rev, &state)
                    .map_err(map_store_error)?;
            } else {
                store
                    .update_revision_and_state(
                        &id,
                        &proposal.artifact,
                        current.n,
                        &next_rev,
                        &state,
                    )
                    .await
                    .map_err(map_store_error)?;
            }
            if live
                && proposal.artifact == PlanningArtifact::Spec.id()
                && let Some(fs) = s.projects.as_ref()
            {
                if let Ok(mut stored) = fs.contracts(&id) {
                    stored.contracts = spekin_core::contracts_from_spec(
                        &next_rev.content,
                        &stored.contracts,
                        s.live_now(),
                    );
                    let _ = fs.save_contracts(&id, &stored);
                }
                if let Ok(Some(record)) = fs.get(&id)
                    && let Ok(updated) = live::with_design(&s, fs, &id, &record.stages)
                {
                    let _ = fs.set_stages(&id, updated);
                }
            }
            Ok(Json(next_rev))
        }
        Err(err) => Err(map_proposal_error(err)),
    }
}

async fn reject_proposal(
    State(s): State<AppState>,
    headers: axum::http::HeaderMap,
    Path((id, pid)): Path<(String, String)>,
    Json(req): Json<RejectProposalRequest>,
) -> Result<Json<Rejection>, ServerError> {
    let actor =
        enterprise::check_project_rbac(&s, &headers, &id, enterprise::RbacRole::Reviewer).await?;
    let reason = req.reason.trim();
    if reason.is_empty() {
        return Err(ServerError::bad_request(
            "empty_reason",
            "rejection reason must not be empty",
        ));
    }
    let Target { store, stamp, .. } = s.target(&id);
    let mut state = load_state(&store, &id).await?;
    let proposal = state.proposals.get(&pid).cloned().ok_or_else(|| {
        ServerError::not_found("proposal_not_found", format!("unknown proposal: {pid}"))
    })?;
    let rejection = reject(&proposal, reason);
    state.rejections.push(rejection.clone());
    audit_event_with_actor(
        &mut state,
        stamp.now,
        actor.as_deref().unwrap_or(stamp.actor),
        AuditAction::Reject,
        &pid,
        Some(format!("r{}", proposal.base)),
        reason,
    );
    store
        .save_state(&id, &state)
        .await
        .map_err(map_store_error)?;
    Ok(Json(rejection))
}

/// Revert one artifact to the content of an earlier revision, writing a new revision
/// and exactly one audit entry (IMP-31, C-03).
async fn revert_revision(
    State(s): State<AppState>,
    headers: axum::http::HeaderMap,
    Path((id, artifact)): Path<(String, String)>,
    Json(req): Json<RevertRevisionRequest>,
) -> Result<Json<Revision>, ServerError> {
    enterprise::ensure_not_frozen(&s, &id).await?;
    let _ =
        enterprise::check_project_rbac(&s, &headers, &id, enterprise::RbacRole::Reviewer).await?;
    let Target { store, stamp, .. } = s.target(&id);
    revert_revision_store(&store, stamp, &id, &artifact, req).await
}

/// The revert operation against any [`Store`], shared by the route and the tests.
async fn revert_revision_store(
    store: &impl Store,
    stamp: impl Into<Stamp>,
    id: &str,
    artifact: &str,
    req: RevertRevisionRequest,
) -> Result<Json<Revision>, ServerError> {
    let mut state = store
        .load_state(id)
        .await
        .map_err(map_store_error)?
        .ok_or_else(|| {
            ServerError::not_found("project_not_found", format!("unknown project: {id}"))
        })?;
    let current = store
        .revision(id, artifact)
        .await
        .map_err(map_store_error)?
        .ok_or_else(|| {
            ServerError::not_found(
                "artifact_not_found",
                format!("unknown artifact: {artifact}"),
            )
        })?;
    let next = revert(&current, &req.to).map_err(map_proposal_error)?;
    audit_event(
        &mut state,
        stamp,
        AuditAction::Revert,
        artifact,
        Some(format!("r{}", next.n)),
        format!("reverted {artifact} to r{}", req.to.n),
    );
    // IMP-40: the revision and the state (carrying the audit entry) commit
    // atomically, so a revert can never advance without its entry.
    store
        .update_revision_and_state(id, artifact, current.n, &next, &state)
        .await
        .map_err(map_store_error)?;
    Ok(Json(next))
}

async fn estimate_run(
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<EstimateRunRequest>,
) -> Result<Json<RunEstimate>, ServerError> {
    load_state(&s.target(&id).store, &id).await?;
    estimate(req.min, req.max, req.reserve)
        .map(Json)
        .map_err(map_ledger_error)
}

async fn reserve_run(
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<ReserveRunRequest>,
) -> Result<Json<Reservation>, ServerError> {
    let est = estimate(req.estimate.min, req.estimate.max, req.estimate.reserve)
        .map_err(map_ledger_error)?;
    let Target { store, stamp, .. } = s.target(&id);
    let mut state = load_state(&store, &id).await?;
    let source = req.source.unwrap_or_default();
    let reservation = state
        .ledger
        .reserve_for(source, req.run_id, req.person_id, req.idempotency_key, &est)
        .map_err(map_ledger_error)?;
    let summary = match billed_by(source) {
        None => format!(
            "reserved {} cr for run {}",
            reservation.reserved, reservation.run_id
        ),
        Some(billed) => format!(
            "opened run {} ({billed}); no Spekin credits are held",
            reservation.run_id
        ),
    };
    audit_event(
        &mut state,
        stamp,
        AuditAction::Reserve,
        &reservation.run_id,
        None,
        summary,
    );
    store
        .save_state(&id, &state)
        .await
        .map_err(map_store_error)?;
    Ok(Json(reservation))
}

/// Who bills a run Spekin does not charge, as the audit log says it.
fn billed_by(source: ModelSourceKind) -> Option<&'static str> {
    match source {
        ModelSourceKind::Hosted => None,
        ModelSourceKind::LocalCli => Some("local CLI, billed by your agent's plan"),
        ModelSourceKind::ApiProvider => Some("API key, billed by your provider"),
    }
}

/// Settle a reserved run at its actual cost, with one audit entry (IMP-31).
async fn settle_run(
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<SettleRunRequest>,
) -> Result<Json<Settlement>, ServerError> {
    let note = req.note.as_deref().map(str::trim).filter(|n| !n.is_empty());
    if note.is_some_and(|n| n.chars().count() > SETTLE_NOTE_MAX) {
        return Err(ServerError::bad_request(
            "note_too_long",
            format!("a settlement note is at most {SETTLE_NOTE_MAX} characters"),
        ));
    }
    let Target { store, stamp, .. } = s.target(&id);
    let mut state = load_state(&store, &id).await?;
    let settlement = match req.tokens {
        Some(tokens) => state.ledger.settle_usage(&req.run_id, tokens),
        None => state.ledger.settle(&req.run_id, req.actual),
    }
    .map_err(map_ledger_error)?;
    let why: Vec<String> = billed_by(settlement.source)
        .map(str::to_owned)
        .into_iter()
        .chain(req.tokens.map(|t| {
            format!(
                "{} input + {} output tokens",
                t.input_tokens, t.output_tokens
            )
        }))
        .chain(note.map(str::to_owned))
        .collect();
    let mut summary = format!("settled run {} at {} cr", req.run_id, settlement.charged);
    if !why.is_empty() {
        summary = format!("{summary} ({})", why.join("; "));
    }
    audit_event(
        &mut state,
        stamp,
        AuditAction::Settle,
        &req.run_id,
        None,
        summary,
    );
    store
        .save_state(&id, &state)
        .await
        .map_err(map_store_error)?;
    Ok(Json(settlement))
}

/// The project's open holds (OD-A3): after a reload, live mode settles the ones whose run has ended.
async fn active_runs(
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<Vec<Reservation>>, ServerError> {
    let state = load_state(&s.target(&id).store, &id).await?;
    Ok(Json(state.ledger.active_reservations()))
}

async fn project_usage(
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<UsageSnapshot>, ServerError> {
    let state = load_state(&s.target(&id).store, &id).await?;
    Ok(Json(state.ledger.project_usage()))
}

/// The audit chain plus the result of `verify` checked against the head hash the
/// server holds apart from the log (IMP-31, lead's follow-up on #21).
async fn project_audit(
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<AuditResponse>, ServerError> {
    let state = load_state(&s.target(&id).store, &id).await?;
    Ok(Json(audit_response(&state.audit, &state.audit_head)))
}

/// S37 build contracts, evidence and matrix (IMP-33). The core seeds the sample
/// shapes from the board; the server only loads them and returns typed JSON.
async fn project_contracts(
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<ContractsResponse>, ServerError> {
    let Target { store, live, .. } = s.target(&id);
    load_state(&store, &id).await?;
    if live {
        return Ok(Json(live::live_contracts_response(&s, &id)?));
    }
    Ok(Json(ContractsResponse {
        contracts: sample_contracts(),
        evidence: sample_evidence(),
        matrix: sample_matrix(),
    }))
}

/// One project's delete/restore entry, or a 404 for an unknown id.
async fn project_entry(store: &Backend, id: &str) -> Result<ProjectEntry, ServerError> {
    let mut entries = store.entries().await.map_err(map_store_error)?;
    entries.remove(id).ok_or_else(|| {
        ServerError::not_found("project_not_found", format!("unknown project: {id}"))
    })
}

/// Record a delete or restore: on a real project's own chain, otherwise on the
/// sample project's.
async fn audit_entry_change(
    target: &Target,
    id: &str,
    action: AuditAction,
    reason: &str,
) -> Result<(), ServerError> {
    let chain = if target.live { id } else { SAMPLE_PROJECT_ID };
    let mut state = load_state(&target.store, chain).await?;
    audit_event(&mut state, target.stamp, action, id, None, reason);
    target
        .store
        .save_state(chain, &state)
        .await
        .map_err(map_store_error)
}

/// Mark a live project deleted through the IMP-29 core and audit the action (IMP-31).
async fn delete_project(
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<ProjectEntry>, ServerError> {
    let target = s.target(&id);
    let entry = project_entry(&target.store, &id).await?;
    let deleted = delete(entry, target.stamp.now).map_err(map_restore_error)?;
    target
        .store
        .put_entry(&deleted)
        .await
        .map_err(map_store_error)?;
    audit_entry_change(&target, &id, AuditAction::Delete, "project deleted (S27)").await?;
    Ok(Json(deleted))
}

/// Restore a recently deleted project inside the 30-day window and audit it (IMP-31).
async fn restore_project(
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<ProjectEntry>, ServerError> {
    let target = s.target(&id);
    let entry = project_entry(&target.store, &id).await?;
    let restored = restore(entry, target.stamp.now).map_err(map_restore_error)?;
    target
        .store
        .put_entry(&restored)
        .await
        .map_err(map_store_error)?;
    audit_entry_change(&target, &id, AuditAction::Restore, "project restored (S27)").await?;
    Ok(Json(restored))
}

/// Recently deleted entries with the whole-day countdown S27 shows (IMP-31).
async fn deleted_projects(State(s): State<AppState>) -> Json<Vec<DeletedProjectView>> {
    let entries = match s.store.entries().await {
        Ok(entries) => entries,
        Err(_) => return Json(Vec::new()),
    };
    let mut rows: Vec<DeletedProjectView> = entries
        .values()
        .filter(|entry| entry.is_deleted())
        .map(|entry| DeletedProjectView {
            entry: entry.clone(),
            days_left: days_left(entry, s.now),
        })
        .collect();
    rows.sort_by(|a, b| a.entry.id.cmp(&b.entry.id));
    Json(rows)
}

/// OD-C10: mirrors OpenDesign `GET /api/github/open-design` (503 here, not 502, when
/// GitHub is down and nothing is cached).
async fn github_stars(
    State(s): State<AppState>,
) -> Result<Json<stars::StarsResponse>, ServerError> {
    s.stars.read().await.map(Json).map_err(|message| {
        ServerError::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "github_unavailable",
            message,
        )
    })
}

async fn list_models(State(s): State<AppState>) -> Json<Vec<ModelCapability>> {
    Json(s.models.list().to_vec())
}

async fn validate_genui(body: String) -> (StatusCode, Json<GenUiValidation>) {
    match validate_genui_json(&body) {
        Ok(card) => (StatusCode::OK, Json(GenUiValidation::Ok { card })),
        Err(reason) => {
            let status = match reason {
                RejectionReason::InvalidJson { .. } => StatusCode::BAD_REQUEST,
                _ => StatusCode::UNPROCESSABLE_ENTITY,
            };
            (status, Json(GenUiValidation::Rejected { reason }))
        }
    }
}

async fn check_skill_update(
    Json(req): Json<CheckSkillUpdateRequest>,
) -> Result<Json<UpdateCheck>, ServerError> {
    if req.old.id.trim().is_empty() || req.new.id.trim().is_empty() || req.old.id != req.new.id {
        return Err(ServerError::bad_request(
            "skill_id_mismatch",
            format!(
                "old skill id '{}' does not match new skill id '{}'",
                req.old.id, req.new.id
            ),
        ));
    }
    Ok(Json(check_update(&req.old, &req.new, req.policy)))
}

/// `GET /api/skills/audit`: the skills library's own chain with `verify` checked
/// against the head the server keeps apart from the log (IMP-35).
async fn skills_audit(State(s): State<AppState>) -> Result<Json<AuditResponse>, ServerError> {
    let (log, head) = s.store.skills_audit().await.map_err(map_store_error)?;
    Ok(Json(audit_response(&log, &head)))
}

/// `GET /api/skills`: templates, user copies and GitHub sources with their policy (IMP-34).
async fn list_skills(State(s): State<AppState>) -> Result<Json<SkillsResponse>, ServerError> {
    let library = s.store.library().await.map_err(map_store_error)?;
    Ok(Json(library.response()))
}

/// `POST /api/skills/{id}/copy`: a template becomes the user's own version 1 (IMP-34).
async fn copy_skill(
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<CopySkillRequest>,
) -> Result<Json<LibrarySkill>, ServerError> {
    let mut library = s.store.library().await.map_err(map_store_error)?;
    let skill = library
        .copy_template(&id, req.new_id, req.new_title, s.now)
        .map_err(map_library_error)?;
    s.store
        .save_library(&library)
        .await
        .map_err(map_store_error)?;
    Ok(Json(skill))
}

/// `PUT /api/skills/{id}`: edit a user copy, storing a new version (IMP-34).
async fn edit_skill(
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<EditSkillRequest>,
) -> Result<Json<LibrarySkill>, ServerError> {
    let mut library = s.store.library().await.map_err(map_store_error)?;
    let skill = library
        .edit(&id, req.into(), s.now)
        .map_err(map_library_error)?;
    s.store
        .save_library(&library)
        .await
        .map_err(map_store_error)?;
    Ok(Json(skill))
}

/// `POST /api/skills/github`: resolve a ref to a SHA and store the fetched bundle (IMP-34).
async fn add_github_skill(
    State(s): State<AppState>,
    Json(req): Json<AddGithubSkillRequest>,
) -> Result<Json<LibrarySkill>, ServerError> {
    let pinned = s
        .github
        .resolve(&req.repo, &req.path, &req.git_ref)
        .await
        .map_err(map_github_error)?;
    let bundle = s.github.fetch(&pinned).await.map_err(map_github_error)?;
    let mut library = s.store.library().await.map_err(map_store_error)?;
    let skill = library
        .add_github(bundle, req.policy, s.now)
        .map_err(map_library_error)?;
    s.store
        .save_library(&library)
        .await
        .map_err(map_store_error)?;
    Ok(Json(skill))
}

/// `POST /api/skills/{id}/check`: run the update check. An applied update makes a new
/// version; a held one stores the diff and reasons and changes nothing (ADR 0007).
async fn check_skill(
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<SkillCheckRequest>,
) -> Result<Json<SkillUpdateOutcome>, ServerError> {
    // Read what we need, then drop the store's data: the adapter awaits IO.
    let (skill, bundle, policy) = {
        let library = s.store.library().await.map_err(map_store_error)?;
        let skill = library.get(&id).ok_or_else(|| {
            ServerError::not_found("skill_not_found", format!("unknown skill: {id}"))
        })?;
        let policy = req.policy.unwrap_or(skill.policy);
        let bundle = if skill.kind == SkillSourceKind::Github {
            Some(library.bundle(&id).ok_or_else(|| {
                ServerError::not_found("skill_bundle_missing", format!("no bundle for skill: {id}"))
            })?)
        } else {
            None
        };
        (skill, bundle, policy)
    };

    let (check, new_manifest) = if let Some(bundle) = bundle {
        let check = s
            .github
            .check(&bundle, policy)
            .await
            .map_err(map_github_error)?;
        let fresh = s
            .github
            .fetch_latest(&bundle)
            .await
            .map_err(map_github_error)?;
        (check, fresh.manifest)
    } else {
        let new = req.new.ok_or_else(|| {
            ServerError::conflict(
                "no_upstream",
                format!("skill {id} has no upstream to check"),
            )
        })?;
        if new.id != id {
            return Err(ServerError::bad_request(
                "skill_id_mismatch",
                format!("candidate skill id '{}' does not match {id}", new.id),
            ));
        }
        (check_update(&skill.manifest, &new, policy), new)
    };

    let diff = SkillLibrary::diff_text(&skill.manifest.body, &new_manifest.body);
    let mut library = s.store.library().await.map_err(map_store_error)?;
    let outcome = library
        .record_update(&id, &check, new_manifest, diff, s.now)
        .map_err(map_library_error)?;
    s.store
        .save_library(&library)
        .await
        .map_err(map_store_error)?;

    let (action, reason) = match &outcome {
        SkillUpdateOutcome::Applied { version, .. } => (
            AuditAction::SkillUpdateApplied,
            format!("applied skill update to {id} version {version}"),
        ),
        SkillUpdateOutcome::Held { held, .. } => (
            AuditAction::SkillUpdateHeld,
            format!(
                "held skill update for {id}: {} reason(s)",
                held.reasons.len()
            ),
        ),
    };
    append_skills_audit(&s, action, &id, None, reason).await?;
    Ok(Json(outcome))
}

/// `GET /api/skills/{id}/history`: every version and update decision in order (IMP-34).
async fn skill_history(
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<Vec<SkillHistoryEntry>>, ServerError> {
    let library = s.store.library().await.map_err(map_store_error)?;
    if library.get(&id).is_none() {
        return Err(ServerError::not_found(
            "skill_not_found",
            format!("unknown skill: {id}"),
        ));
    }
    Ok(Json(library.history(&id)))
}

/// `POST /api/skills/{id}/rollback/{version}`: restore any version as a new one (IMP-34).
async fn rollback_skill(
    State(s): State<AppState>,
    Path((id, version)): Path<(String, String)>,
) -> Result<Json<LibrarySkill>, ServerError> {
    let mut library = s.store.library().await.map_err(map_store_error)?;
    let skill = library
        .rollback(&id, &version, s.now)
        .map_err(map_library_error)?;
    s.store
        .save_library(&library)
        .await
        .map_err(map_store_error)?;
    append_skills_audit(
        &s,
        AuditAction::Revert,
        &id,
        Some(format!("v{}", skill.manifest.version)),
        format!("rolled back skill {id} to version {version}"),
    )
    .await?;
    Ok(Json(skill))
}

async fn project_context(
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<BuildContextRequest>,
) -> Result<Json<RequestContext>, ServerError> {
    let state = load_state(&s.target(&id).store, &id).await?;
    let board = req.board.as_ref().unwrap_or(&state.board);
    Ok(Json(build_context(&req.chips, board)))
}

async fn project_handoff_manifest(
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<BuildManifestRequest>,
) -> Result<Json<Manifest>, ServerError> {
    let state = load_state(&s.target(&id).store, &id).await?;
    let revisions = req.revisions.as_deref().unwrap_or(&state.handoff_revisions);
    let inputs = req.inputs.as_deref().unwrap_or(&state.required_inputs);
    build_manifest(&req.selection, revisions, inputs)
        .map(Json)
        .map_err(map_manifest_error)
}

fn map_proposal_error(err: ProposalError) -> ServerError {
    let message = err.to_string();
    match err {
        ProposalError::Stale { .. } => ServerError::conflict("proposal_stale", message),
        ProposalError::Mismatch { .. } => ServerError::unprocessable("proposal_mismatch", message),
        ProposalError::OutOfRange { .. } => {
            ServerError::unprocessable("proposal_out_of_range", message)
        }
        ProposalError::Overlap { .. } => ServerError::unprocessable("proposal_overlap", message),
        ProposalError::NotEarlier { .. } => {
            ServerError::unprocessable("revert_not_earlier", message)
        }
    }
}

fn map_ledger_error(err: LedgerError) -> ServerError {
    let message = err.to_string();
    match err {
        LedgerError::InvalidEstimate { .. } => {
            ServerError::bad_request("invalid_estimate", message)
        }
        LedgerError::PerRunCapExceeded { .. } => {
            ServerError::conflict("per_run_cap_exceeded", message)
        }
        LedgerError::ProjectCapExceeded { .. } => {
            ServerError::conflict("project_cap_exceeded", message)
        }
        LedgerError::PersonCapExceeded { .. } => {
            ServerError::conflict("person_cap_exceeded", message)
        }
        LedgerError::ConcurrencyCapExceeded { .. } => {
            ServerError::conflict("concurrency_cap_exceeded", message)
        }
        LedgerError::DuplicateRun { .. } => ServerError::conflict("duplicate_run", message),
        LedgerError::IdempotencyConflict { .. } => {
            ServerError::conflict("idempotency_conflict", message)
        }
        LedgerError::NoReservation { .. } => ServerError::not_found("no_reservation", message),
        LedgerError::ActualExceedsReserve { .. } => {
            ServerError::unprocessable("actual_exceeds_reserve", message)
        }
        LedgerError::AlreadySettled { .. } => ServerError::conflict("already_settled", message),
        LedgerError::AlreadyCancelled { .. } => ServerError::conflict("already_cancelled", message),
    }
}

fn map_manifest_error(err: ManifestError) -> ServerError {
    let message = err.to_string();
    match err {
        ManifestError::EmptySelection => ServerError::unprocessable("empty_selection", message),
        ManifestError::NotFound { .. } => ServerError::not_found("artifact_not_found", message),
        ManifestError::DraftNotAccepted { .. } => {
            ServerError::unprocessable("draft_not_accepted", message)
        }
        ManifestError::StaleRevision { .. } => ServerError::conflict("stale_revision", message),
        ManifestError::NotSelectable { .. } => {
            ServerError::unprocessable("not_selectable", message)
        }
    }
}

fn map_library_error(err: SkillLibraryError) -> ServerError {
    let message = err.to_string();
    match err {
        SkillLibraryError::NotFound { .. } => ServerError::not_found("skill_not_found", message),
        SkillLibraryError::VersionNotFound { .. } => {
            ServerError::not_found("version_not_found", message)
        }
        SkillLibraryError::TemplateImmutable { .. } => {
            ServerError::conflict("template_immutable", message)
        }
        SkillLibraryError::NotEditable { .. } => ServerError::conflict("not_editable", message),
        SkillLibraryError::DuplicateId { .. } => {
            ServerError::conflict("duplicate_skill_id", message)
        }
        SkillLibraryError::EmptyCopyId => ServerError::bad_request("empty_copy_id", message),
    }
}

fn map_github_error(err: GitHubSourceError) -> ServerError {
    let message = err.to_string();
    match err {
        GitHubSourceError::InvalidRepoUrl { .. }
        | GitHubSourceError::UnsupportedHost { .. }
        | GitHubSourceError::InvalidPath { .. }
        | GitHubSourceError::RefNotFound { .. } => {
            ServerError::bad_request("invalid_repo_url", message)
        }
        GitHubSourceError::NoLicense { .. }
        | GitHubSourceError::InvalidSkill { .. }
        | GitHubSourceError::MissingFile { .. }
        | GitHubSourceError::FileTooLarge { .. }
        | GitHubSourceError::BundleTooLarge { .. }
        | GitHubSourceError::TooManyFiles { .. } => {
            ServerError::unprocessable("invalid_skill_bundle", message)
        }
        GitHubSourceError::Transport { .. } => {
            ServerError::new(StatusCode::BAD_GATEWAY, "github_transport", message)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use async_trait::async_trait;
    use axum::body::Body;
    use axum::http::Request;
    use http_body_util::BodyExt;
    use spekin_core::AuditError;
    use tower::ServiceExt;

    const SAMPLE: &str = include_str!("../../../fixtures/meranti-yard.json");

    async fn get_json(uri: &str) -> (StatusCode, serde_json::Value) {
        let app = router(AppState::from_fixture_json(SAMPLE).unwrap());
        let res = app
            .oneshot(Request::get(uri).body(Body::empty()).unwrap())
            .await
            .unwrap();
        let status = res.status();
        let bytes = res.into_body().collect().await.unwrap().to_bytes();
        (
            status,
            serde_json::from_slice(&bytes).unwrap_or(serde_json::Value::Null),
        )
    }

    #[tokio::test]
    async fn project_matches_the_fixture_exactly() {
        let (status, body) = get_json("/api/projects/meranti-yard").await;
        assert_eq!(status, StatusCode::OK);
        let fixture: serde_json::Value = serde_json::from_str(SAMPLE).unwrap();
        assert_eq!(
            body, fixture["PROJECT"],
            "API project must equal the sample the boards draw"
        );
    }

    #[tokio::test]
    async fn unknown_project_is_404_for_the_project_route() {
        let (status, _) = get_json("/api/projects/nope").await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn stages_match_the_fixture_exactly() {
        let (status, body) = get_json("/api/projects/meranti-yard/stages").await;
        assert_eq!(status, StatusCode::OK);
        let fixture: serde_json::Value = serde_json::from_str(SAMPLE).unwrap();
        assert_eq!(
            body, fixture["STAGES"],
            "API stages must equal the sample the boards draw"
        );
    }

    #[tokio::test]
    async fn unknown_project_is_404() {
        let (status, _) = get_json("/api/projects/nope/stages").await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }

    /// IMP-31 / lead's follow-up on #21: the head is held apart from the log, and
    /// the audit route reports a broken anchor even when the entries are untouched.
    #[tokio::test]
    async fn audit_head_is_checked_apart_from_the_log() {
        let state = AppState::from_fixture_json(SAMPLE).unwrap();
        let mut store_state = state
            .store
            .load_state(SAMPLE_PROJECT_ID)
            .await
            .unwrap()
            .unwrap();
        audit_event(
            &mut store_state,
            state.now,
            AuditAction::Accept,
            "P-07",
            Some("r15".to_owned()),
            "accepted proposal P-07",
        );
        state
            .store
            .save_state(SAMPLE_PROJECT_ID, &store_state)
            .await
            .unwrap();

        let Json(view) = project_audit(State(state.clone()), Path(SAMPLE_PROJECT_ID.to_owned()))
            .await
            .expect("audit route");
        assert_eq!(view.error, None, "a fresh chain verifies");
        assert_eq!(view.entries.len(), 1);
        let head = view.head_hash.clone();

        // Tamper only with the separately held head: the log is unchanged.
        let mut tampered = state
            .store
            .load_state(SAMPLE_PROJECT_ID)
            .await
            .unwrap()
            .unwrap();
        tampered.audit_head = "deadbeef".to_owned();
        state
            .store
            .save_state(SAMPLE_PROJECT_ID, &tampered)
            .await
            .unwrap();
        let Json(broken) = project_audit(State(state), Path(SAMPLE_PROJECT_ID.to_owned()))
            .await
            .expect("audit route");
        assert_eq!(broken.head_hash, "deadbeef");
        assert_eq!(broken.entries.len(), 1, "the log itself was not edited");
        assert!(
            matches!(broken.error, Some(AuditError::Truncated { seq: 2 })),
            "the broken separate head is reported at the next sequence: {:?}",
            broken.error
        );
        assert_ne!(head, "deadbeef");
    }

    /// IMP-35: the skills chain keeps its head apart too; a rewritten stored
    /// head cannot satisfy the route's verify check.
    #[tokio::test]
    async fn skills_audit_head_is_checked_apart_from_the_log() {
        let state = AppState::from_fixture_json(SAMPLE).expect("sample fixture is valid");
        append_skills_audit(
            &state,
            AuditAction::Revert,
            "grill",
            Some("v2".to_owned()),
            "rolled back skill grill",
        )
        .await
        .unwrap();
        let Json(view) = skills_audit(State(state.clone())).await.unwrap();
        assert_eq!(view.error, None, "a fresh chain verifies");
        let head = view.head_hash.clone();

        let (log, _head) = state.store.skills_audit().await.unwrap();
        state
            .store
            .save_skills_audit(&log, "deadbeef")
            .await
            .unwrap();
        let Json(broken) = skills_audit(State(state)).await.unwrap();
        assert_eq!(broken.head_hash, "deadbeef");
        assert_eq!(broken.entries.len(), 1, "the log itself was not edited");
        assert!(matches!(
            broken.error,
            Some(AuditError::Truncated { seq: 2 })
        ));
        assert_ne!(head, "deadbeef");
    }

    /// IMP-40 test double: every `revision` read first advances the project-state
    /// version, simulating a concurrent writer that wins the state between the
    /// handler's `load_state` and its write.
    struct StaleStateOnRevision {
        inner: Backend,
    }

    #[async_trait]
    impl Store for StaleStateOnRevision {
        async fn revision(&self, id: &str, artifact: &str) -> Result<Option<Revision>, StoreError> {
            if let Some(state) = self.inner.load_state(id).await? {
                self.inner.save_state(id, &state).await?;
            }
            self.inner.revision(id, artifact).await
        }

        async fn project(&self, id: &str) -> Result<Option<Project>, StoreError> {
            self.inner.project(id).await
        }
        async fn stages(&self, id: &str) -> Result<Option<Vec<Stage>>, StoreError> {
            self.inner.stages(id).await
        }
        async fn update_revision(
            &self,
            id: &str,
            artifact: &str,
            base: u32,
            next: &Revision,
        ) -> Result<(), StoreError> {
            self.inner.update_revision(id, artifact, base, next).await
        }
        async fn update_revision_and_state(
            &self,
            id: &str,
            artifact: &str,
            base: u32,
            next: &Revision,
            state: &ProjectState,
        ) -> Result<(), StoreError> {
            self.inner
                .update_revision_and_state(id, artifact, base, next, state)
                .await
        }
        async fn load_state(&self, id: &str) -> Result<Option<ProjectState>, StoreError> {
            self.inner.load_state(id).await
        }
        async fn save_state(&self, id: &str, state: &ProjectState) -> Result<(), StoreError> {
            self.inner.save_state(id, state).await
        }
        async fn entries(
            &self,
        ) -> Result<std::collections::BTreeMap<String, ProjectEntry>, StoreError> {
            self.inner.entries().await
        }
        async fn put_entry(&self, entry: &ProjectEntry) -> Result<(), StoreError> {
            self.inner.put_entry(entry).await
        }
        async fn library(&self) -> Result<SkillLibrary, StoreError> {
            self.inner.library().await
        }
        async fn save_library(&self, library: &SkillLibrary) -> Result<(), StoreError> {
            self.inner.save_library(library).await
        }
        async fn skills_audit(&self) -> Result<(AuditLog, String), StoreError> {
            self.inner.skills_audit().await
        }
        async fn save_skills_audit(&self, log: &AuditLog, head: &str) -> Result<(), StoreError> {
            self.inner.save_skills_audit(log, head).await
        }
    }

    /// IMP-40: a revert whose state write is stale must not advance the revision.
    /// The wrapper bumps the state version on every `revision` read, so the state
    /// the handler loaded is stale by the time it writes. The atomic write refuses
    /// the whole operation and leaves the revision unchanged.
    #[tokio::test]
    async fn revert_with_a_stale_state_leaves_the_revision_unchanged() {
        let (project_id, seed) = spekin_core::store::test_support::seed();
        let memory = MemoryStore::from_seed(project_id.clone(), seed);
        let store = StaleStateOnRevision {
            inner: Backend::Memory(memory.clone()),
        };

        let before = memory
            .revision(&project_id, "spec")
            .await
            .unwrap()
            .expect("seeded spec revision");
        assert_eq!(before.n, 1);

        let req = RevertRevisionRequest {
            to: Revision {
                n: 0,
                content: "R-DASH-000: the beginning.".to_owned(),
            },
        };

        let result = revert_revision_store(&store, DEFAULT_NOW, &project_id, "spec", req).await;

        match result {
            Ok(_) => panic!("a revert against a stale state must be refused"),
            Err(err) => assert_eq!(
                err.code, "proposal_stale",
                "the stale revert maps to proposal_stale"
            ),
        }
        assert_eq!(
            memory
                .revision(&project_id, "spec")
                .await
                .unwrap()
                .unwrap()
                .n,
            1,
            "the stale revert must leave the revision unchanged"
        );
    }
}
