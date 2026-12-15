use spekin_core::MemoryStore;
use spekin_server::hardening::{bind_addr, is_loopback};
use spekin_server::seed::seed_from_fixture;
use spekin_server::{AppState, Backend, DEFAULT_NOW, router};
use spekin_store_fs::FsStore;
use spekin_store_pg::PgStore;

fn fixture_path() -> String {
    std::env::var("SPEKIN_FIXTURE").unwrap_or_else(|_| "fixtures/meranti-yard.json".into())
}

fn read_fixture() -> String {
    let path = fixture_path();
    std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("cannot read fixture {path}: {e}"))
}

/// `cargo run -p spekin-server -- seed-sample [--yes]`: seed Meranti Yard into the
/// Postgres store. Refuses to overwrite unless `--yes` is given (ADR 0008).
async fn seed_sample(args: &[String]) {
    let url = std::env::var("DATABASE_URL")
        .expect("seed-sample needs DATABASE_URL to know where to write");
    if !args.iter().any(|a| a == "--yes") {
        eprintln!("seed-sample overwrites every table in {url}.");
        eprintln!("Re-run with --yes to confirm.");
        std::process::exit(2);
    }
    let text = read_fixture();
    let (project_id, seed) = seed_from_fixture(&text, DEFAULT_NOW).expect("fixture is valid");
    let store = PgStore::connect(&url)
        .await
        .unwrap_or_else(|e| panic!("cannot connect to {url}: {e}"));
    store
        .seed(&project_id, &seed)
        .await
        .unwrap_or_else(|e| panic!("cannot seed {url}: {e}"));
    println!("seeded Meranti Yard into {url}");
}

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.iter().skip(1).any(|a| a == "seed-sample") {
        seed_sample(&args).await;
        return;
    }

    // Pick the store: Postgres when DATABASE_URL is set, otherwise the in-memory
    // sample (ADR 0008).
    let store = match std::env::var("DATABASE_URL") {
        Ok(url) => Backend::Pg(
            PgStore::connect(&url)
                .await
                .expect("connect to DATABASE_URL"),
        ),
        Err(_) => {
            let text = read_fixture();
            let (project_id, seed) =
                seed_from_fixture(&text, DEFAULT_NOW).expect("fixture is valid");
            Backend::Memory(MemoryStore::from_seed(project_id, seed))
        }
    };

    let mut state = AppState::with_store(store);
    // Real projects (OD-A2, `npm run app`) are files under SPEKIN_DATA, beside the sample.
    if let Some(data) = std::env::var_os("SPEKIN_DATA").filter(|v| !v.is_empty()) {
        let settings_file = std::path::PathBuf::from(&data).join("settings.json");
        let projects = FsStore::open(data)
            .unwrap_or_else(|e| panic!("cannot open the SPEKIN_DATA folder: {e}"));
        println!("real projects are kept under {}", projects.root().display());
        state = state.with_projects(projects).with_settings(settings_file);
    }
    // S62: people and access, beside the projects.
    if let Some(file) = std::env::var_os("SPEKIN_PEOPLE_FILE")
        .filter(|v| !v.is_empty())
        .map(std::path::PathBuf::from)
        .or_else(|| {
            std::env::var_os("SPEKIN_DATA")
                .filter(|v| !v.is_empty())
                .map(|d| std::path::PathBuf::from(d).join("people.json"))
        })
    {
        state = state.with_people(file);
    }
    // Reference images are handed to the engine (OD-A5).
    if let Ok(url) = std::env::var("SPEKIN_OD_URL") {
        state = state.with_engine(url);
    }
    // OD-B8: runs that ended before this engine started are on disk only, for it as for us.
    if let Some(at) = std::env::var("SPEKIN_OD_STARTED_AT")
        .ok()
        .and_then(|at| at.parse().ok())
    {
        state = state.with_engine_started(at);
    }
    // OD-B9: run starts in Rust only when asked for; the daemon starts them otherwise.
    if std::env::var("SPEKIN_ENGINE_RUNS").as_deref() == Ok("rust") {
        let root = std::env::var_os("SPEKIN_OD_ROOT")
            .filter(|v| !v.is_empty())
            .map(std::path::PathBuf::from);
        state = state.with_engine_runs(root);
        // OD-B10: starts here take the legacy composer, so only an engine whose OD Next rollout is off
        // hands them over. OD-B11: read as the daemon reads it (rollout.ts `envMode`): unset or blank is
        // its default (`active`), `observe` and `active` are those modes, any other value is `off`. A
        // value with non-ASCII white space is never read as off (JavaScript trims more than ASCII).
        let rollout = std::env::var("OD_NEXT_STRATEGY_ROLLOUT").unwrap_or_default();
        let mode = rollout.trim_matches(|c: char| c.is_ascii_whitespace());
        if !mode.is_empty() && mode.is_ascii() && mode != "observe" && mode != "active" {
            state = state.with_od_next_rollout_off();
        }
        // OD-B14/OD-B15 (card 3g): OD Next starts (the rollout's) are this server's too, unless
        // SPEKIN_RUNS_OD_NEXT=daemon leaves them to the daemon.
        if std::env::var("SPEKIN_RUNS_OD_NEXT").as_deref() != Ok("daemon") {
            state = state.with_od_next_runs();
        }
        if std::env::var("SPEKIN_RUNS_PROMPT_TOOL_TOKEN").as_deref() == Ok("claim") {
            state = state.with_prompt_claiming_tool_token();
        }
    }
    // OD-B18: runs this server left in flight when it stopped are settled before it serves.
    let (interrupted, messages) = state.reconcile_interrupted_runs();
    if interrupted > 0 || messages > 0 {
        println!(
            "settled {interrupted} interrupted runs and {messages} messages from the last start"
        );
    }
    // Reference images older than thirty days go at start; the app starts the engine first.
    let purge = state.clone();
    tokio::spawn(async move {
        let removed = purge.purge_expired_references().await;
        if removed > 0 {
            println!("removed {removed} expired reference images");
        }
    });
    let addr = bind_addr();
    if !is_loopback(&addr) {
        eprintln!(
            "warning: SPEKIN_BIND={addr} is not loopback; the API is reachable from other hosts"
        );
    }
    let listener = tokio::net::TcpListener::bind(&addr).await.expect("bind");
    println!("spekin-server listening on http://{addr}");
    axum::serve(listener, router(state)).await.expect("server");
}
