//! OD-B12: the OD Next **create** in Rust, dark (run card 3d). When OpenDesign's OD Next rollout
//! is on, the daemon decides the rollout for a turn (`evaluateOdNextRollout`), applies the bundled
//! `od-next-strategy` plugin (an `applied_plugin_snapshots` row the user message copies), freezes
//! the task inputs (`od-next-task-inputs/<task>/manifest.json`) and the session skills (an empty
//! package for a plain turn), composes the request bundle (`prompt/od_next.rs`) and writes the
//! strategy task (`strategy_task_executions`, `strategy_task_runs`), all before it answers `202`
//! (routes/runs.ts `handleRunCreate`, plugins/apply.ts, plugins/strategy-package.ts,
//! strategies/od-next/rollout.ts, task-input-snapshot.ts, task-store.ts, task-display.ts).
//!
//! This module computes and writes exactly that for a first turn of a plain project (claude,
//! design mode, task type `discovery`, nothing selected or attached). It is not routed: the
//! server still leaves every start the rollout takes to the daemon, because the rest of an OD
//! Next run (the agent start, settlement, follow-up turns: run cards 3e, 3f and 4) is not ported,
//! and a run must never be half-written by two writers. The parity tools reach it through the
//! `spekin-od-next-create` binary (`lib.rs` `od_next_create_json`).
//!
//! Ported from the OpenDesign daemon (Apache-2.0, copyright the OpenDesign authors; see NOTICE).

use std::collections::HashSet;
use std::io::Write as _;
use std::path::{Path, PathBuf};

use rusqlite::{Connection, OptionalExtension, params};
use sha2::{Digest, Sha256};

use super::js::Js;
use super::prompt::js_trim;
use super::prompt::od_next;

/// The bundled strategy plugin's id and folder below the OpenDesign checkout.
pub(crate) const PLUGIN_ID: &str = "od-next-strategy";
const PLUGIN_DIR: &str = "plugins/_official/scenarios/od-next-strategy";
const BUNDLE_SCHEMA: &str = "open-design.od-next-prompt-bundle/v2";
const FROZEN_SKILL_SCHEMA: &str = "open-design.od-next-frozen-skill-package/v1";
const DEFAULT_TASK_TYPES: [&str; 6] = [
    "prototype",
    "ppt",
    "marketing",
    "hyperframes",
    "discovery",
    "motion-design",
];
/// `OD_NEXT_PROMPT_STAGE_CONTRACT_V2`: the only pipeline the strategy may declare.
const STAGE_CONTRACT: [(&str, &[&str]); 3] = [
    ("discovery", &["discovery-question-form"]),
    ("plan", &["direction-picker", "todo-write"]),
    ("generate", &["file-write", "live-artifact"]),
];

fn sha256_hex(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

// ---------------------------------------------------------------------------------------------
// The rollout (strategies/od-next/rollout.ts)
// ---------------------------------------------------------------------------------------------

/// JavaScript's `Number(text)` for a string.
pub(crate) fn js_number(text: &str) -> f64 {
    let t = js_trim(text);
    if t.is_empty() {
        return 0.0;
    }
    match t {
        "Infinity" | "+Infinity" => return f64::INFINITY,
        "-Infinity" => return f64::NEG_INFINITY,
        _ => {}
    }
    let radix = |digits: &str, radix: u32| -> f64 {
        if digits.is_empty() || !digits.chars().all(|c| c.is_digit(radix)) {
            return f64::NAN;
        }
        digits.chars().fold(0.0, |n, c| {
            n * f64::from(radix) + f64::from(c.to_digit(radix).unwrap_or(0))
        })
    };
    let lower = t.get(..2).map(str::to_ascii_lowercase);
    match lower.as_deref() {
        Some("0x") => return radix(&t[2..], 16),
        Some("0o") => return radix(&t[2..], 8),
        Some("0b") => return radix(&t[2..], 2),
        _ => {}
    }
    let body = t.strip_prefix(['+', '-']).unwrap_or(t);
    let (mantissa, exponent) = match body.find(['e', 'E']) {
        Some(i) => (&body[..i], Some(&body[i + 1..])),
        None => (body, None),
    };
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    let mantissa_ok = match mantissa.split_once('.') {
        Some((a, b)) => {
            (digits(a) || a.is_empty())
                && (digits(b) || b.is_empty())
                && !(a.is_empty() && b.is_empty())
        }
        None => digits(mantissa),
    };
    let exponent_ok = exponent.is_none_or(|e| digits(e.strip_prefix(['+', '-']).unwrap_or(e)));
    if !mantissa_ok || !exponent_ok {
        return f64::NAN;
    }
    t.parse::<f64>().unwrap_or(f64::NAN)
}

/// `readOdNextRolloutPolicy`.
#[derive(Debug, Clone)]
pub(crate) struct Policy {
    pub requested_mode: String,
    pub requested_mode_source: &'static str,
    pub assignment_percent: f64,
    pub assignment_salt: String,
    pub content_enabled: bool,
    pub behavior_enabled: bool,
    pub task_types: Vec<String>,
    pub agents: Vec<String>,
    pub production_active_approved: bool,
    pub local_synthetic_canary: bool,
    /// `process.env.NODE_ENV === 'production'` (the synthetic canary is never on there).
    pub production: bool,
}

impl Policy {
    /// The policy as the daemon reads it from its environment (`env` gives a variable).
    pub(crate) fn from_env(env: &dyn Fn(&str) -> Option<String>) -> Policy {
        let flag = |key: &str, fallback: bool| {
            env(key).map_or(fallback, |v| v == "1" || v.to_lowercase() == "true")
        };
        let list = |key: &str| -> Vec<String> {
            env(key)
                .unwrap_or_default()
                .split(',')
                .map(|item| js_trim(item).to_owned())
                .filter(|item| !item.is_empty())
                .collect()
        };
        let task_types: Vec<String> = list("OD_NEXT_STRATEGY_TASK_TYPES")
            .into_iter()
            .filter(|t| DEFAULT_TASK_TYPES.contains(&t.as_str()))
            .collect();
        let percent =
            js_number(&env("OD_NEXT_STRATEGY_ASSIGNMENT_PERCENT").unwrap_or_else(|| "100".into()));
        let (requested_mode, requested_mode_source) =
            match env_mode(env("OD_NEXT_STRATEGY_ROLLOUT").as_deref()) {
                Some(mode) => (mode, "env"),
                None => ("active".to_owned(), "default"),
            };
        let salt = env("OD_NEXT_STRATEGY_ASSIGNMENT_SALT")
            .map(|s| js_trim(&s).to_owned())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "od-next-v2-rollout".into());
        let agents = list("OD_NEXT_STRATEGY_AGENTS");
        Policy {
            requested_mode,
            requested_mode_source,
            assignment_percent: if percent.is_finite() {
                percent.clamp(0.0, 100.0)
            } else {
                0.0
            },
            assignment_salt: salt,
            content_enabled: flag("OD_NEXT_STRATEGY_CONTENT_ENABLED", true),
            behavior_enabled: flag("OD_NEXT_STRATEGY_BEHAVIOR_ENABLED", true),
            task_types: if task_types.is_empty() {
                DEFAULT_TASK_TYPES.iter().map(|t| (*t).to_owned()).collect()
            } else {
                task_types
            },
            agents: if agents.is_empty() {
                crate::agents::agent_ids()
            } else {
                agents
            },
            production_active_approved: flag("OD_NEXT_STRATEGY_PRODUCTION_ACTIVE_APPROVED", true),
            local_synthetic_canary: flag("OD_NEXT_STRATEGY_LOCAL_SYNTHETIC_CANARY", false),
            production: env("NODE_ENV").as_deref() == Some("production"),
        }
    }

    /// The policy as `readOdNextRolloutPolicy` returns it.
    pub(crate) fn to_js(&self) -> Js {
        let list = |items: &[String]| Js::Arr(items.iter().map(|i| Js::from(i.as_str())).collect());
        Js::obj()
            .with("requestedMode", self.requested_mode.as_str())
            .with("requestedModeSource", self.requested_mode_source)
            .with("assignmentPercent", self.assignment_percent)
            .with("assignmentSalt", self.assignment_salt.as_str())
            .with("contentEnabled", self.content_enabled)
            .with("behaviorEnabled", self.behavior_enabled)
            .with("eligibleTaskTypes", list(&self.task_types))
            .with("eligibleAgents", list(&self.agents))
            .with("productionActiveApproved", self.production_active_approved)
            .with("localSyntheticCanary", self.local_synthetic_canary)
    }

    /// The policy of this process's environment.
    pub(crate) fn from_process() -> Policy {
        Policy::from_env(&|key| std::env::var(key).ok())
    }

    /// Whether a turn may be observed at all (`rolloutMayObserve` without the route): the daemon
    /// only then reads the strategy plugin, so only then is its source kind known.
    pub(crate) fn may_observe(&self) -> bool {
        self.requested_mode != "off" && self.content_enabled && self.behavior_enabled
    }
}

/// `envMode`: unset or blank is no choice, `observe` and `active` are those, anything else is off.
pub(crate) fn env_mode(value: Option<&str>) -> Option<String> {
    let trimmed = js_trim(value.unwrap_or_default());
    if trimmed.is_empty() {
        return None;
    }
    Some(if trimmed == "observe" || trimmed == "active" {
        trimmed.to_owned()
    } else {
        "off".to_owned()
    })
}

/// `stableOdNextAssignmentBucket`.
pub(crate) fn assignment_bucket(identity: &str, salt: &str) -> u32 {
    let digest = Sha256::digest(format!("{salt}:{identity}"));
    u32::from_be_bytes([digest[0], digest[1], digest[2], digest[3]]) % 10_000
}

/// One turn's facts the rollout reads.
#[derive(Debug, Clone, Copy)]
pub(crate) struct RolloutTurn<'a> {
    /// `<projectId>:<conversationId>`.
    pub identity: &'a str,
    pub task_type: Option<&'a str>,
    pub agent: Option<&'a str>,
    pub source_kind: Option<&'a str>,
    /// `eligible`, `explicit_user` or `not_applicable`.
    pub applicability: &'a str,
}

/// `evaluateOdNextRollout`, as the run records it (`strategyRolloutDecision`).
pub(crate) fn evaluate(policy: &Policy, turn: &RolloutTurn<'_>) -> Js {
    let bucket = assignment_bucket(turn.identity, &policy.assignment_salt);
    let mut reasons: Vec<&str> = Vec::new();
    match turn.applicability {
        "explicit_user" => reasons.push("od_next_rollout_explicit_user_authority"),
        "not_applicable" => reasons.push("od_next_rollout_not_applicable"),
        _ => {}
    }
    let eligibility = turn.applicability == "eligible";
    if policy.requested_mode == "off" {
        reasons.push("od_next_rollout_off");
    }
    if !policy.content_enabled {
        reasons.push("od_next_rollout_content_disabled");
    }
    if !policy.behavior_enabled {
        reasons.push("od_next_rollout_behavior_disabled");
    }
    if eligibility
        && !turn
            .task_type
            .is_some_and(|t| policy.task_types.iter().any(|x| x == t))
    {
        reasons.push("od_next_rollout_task_bucket_ineligible");
    }
    if eligibility
        && !turn
            .agent
            .is_some_and(|a| policy.agents.iter().any(|x| x == a))
    {
        reasons.push("od_next_rollout_agent_ineligible");
    }
    if eligibility && turn.source_kind != Some("bundled") {
        reasons.push("od_next_rollout_bundled_identity_required");
    }
    if eligibility && f64::from(bucket) >= policy.assignment_percent * 100.0 {
        reasons.push("od_next_rollout_assignment_excluded");
    }
    let canary = policy.local_synthetic_canary && !policy.production;
    if eligibility && !policy.production_active_approved && !canary {
        reasons.push("od_next_rollout_x2_active_unapproved");
    }
    let eligible = eligibility && policy.requested_mode == "active" && reasons.is_empty();
    let effective = if !eligibility
        || policy.requested_mode == "off"
        || !policy.content_enabled
        || !policy.behavior_enabled
    {
        "off"
    } else if eligible {
        "active"
    } else {
        "observe"
    };
    let class = match turn.applicability {
        "explicit_user" | "not_applicable" => turn.applicability,
        _ => effective,
    };
    let mut unique: Vec<&str> = Vec::new();
    for reason in &reasons {
        if !unique.contains(reason) {
            unique.push(reason);
        }
    }
    Js::obj()
        .with("schemaVersion", 1.0)
        .with("decisionClass", class)
        .with("requestedMode", policy.requested_mode.as_str())
        .with("effectiveMode", effective)
        .with("taskType", turn.task_type)
        .with("assignmentBucket", f64::from(bucket))
        .with("eligible", eligible)
        .with("syntheticCanary", canary)
        .with(
            "reasonCodes",
            Js::Arr(unique.iter().map(|r| Js::from(*r)).collect()),
        )
        .with(
            "primaryReasonCode",
            reasons
                .first()
                .copied()
                .unwrap_or("od_next_rollout_eligible"),
        )
}

// ---------------------------------------------------------------------------------------------
// The strategy plugin and its applied snapshot (plugins/strategy-package.ts, plugins/apply.ts)
// ---------------------------------------------------------------------------------------------

/// JSON with every object's keys sorted as JavaScript sorts strings (UTF-16 code units), as
/// `canonicalize` / `canonicalJsonValue` write it.
pub(crate) fn canonical(value: &Js) -> Js {
    match value {
        Js::Arr(items) => Js::Arr(items.iter().map(canonical).collect()),
        Js::Obj(entries) => {
            let mut sorted: Vec<(String, Js)> = entries
                .iter()
                .map(|(k, v)| (k.clone(), canonical(v)))
                .collect();
            sorted.sort_by(|a, b| a.0.encode_utf16().cmp(b.0.encode_utf16()));
            let mut out = Js::obj();
            for (k, v) in sorted {
                out.set(&k, v);
            }
            out
        }
        other => other.clone(),
    }
}

/// `normalizeStrategyAssetPath`.
pub(crate) fn normalize_asset_path(input: &str) -> Result<String, String> {
    if input.is_empty() || input.contains('\0') {
        return Err("Strategy asset path must be a non-empty relative path.".into());
    }
    if input.contains('\\') {
        return Err(
            "Strategy asset path must use POSIX separators; backslashes are not allowed.".into(),
        );
    }
    let bytes = input.as_bytes();
    if input.starts_with('/')
        || (bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':')
    {
        return Err("Strategy asset path must be relative to the plugin root.".into());
    }
    let mut parts = Vec::new();
    for part in input.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                return Err("Strategy asset path may not traverse outside the plugin root.".into());
            }
            p => parts.push(p),
        }
    }
    if parts.is_empty() {
        return Err("Strategy asset path must identify a file below the plugin root.".into());
    }
    Ok(format!("./{}", parts.join("/")))
}

/// A string field of a JSON object.
fn text<'a>(value: &'a Js, key: &str) -> Option<&'a str> {
    value.get(key).and_then(Js::as_str)
}

/// The bundled strategy plugin as the daemon resolves it (`resolvePluginFolder`): its manifest
/// (`open-design.json` with the gaps filled from SKILL.md's front matter), version and folder.
#[derive(Debug, Clone)]
pub(crate) struct StrategyPlugin {
    pub root: PathBuf,
    pub manifest: Js,
    pub version: String,
}

/// SKILL.md's front matter, for the only shape this port reads: plain `key: value` lines.
fn front_matter(text: &str) -> Result<Vec<(String, String)>, String> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut lines = text.lines();
    if lines.next().map(str::trim_end) != Some("---") {
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    for line in lines {
        if line.trim_end() == "---" {
            return Ok(out);
        }
        if line.trim().is_empty() {
            continue;
        }
        let (key, value) = line.split_once(':').ok_or_else(|| {
            format!("a SKILL.md front matter line this port does not read: {line:?}")
        })?;
        let value = value.trim();
        if line.starts_with([' ', '\t'])
            || value.is_empty()
            || value.starts_with(['"', '\'', '|', '>', '[', '{', '&', '*', '!', '#'])
        {
            return Err(format!(
                "a SKILL.md front matter value this port does not read: {line:?}"
            ));
        }
        out.push((key.trim().to_owned(), value.to_owned()));
    }
    Err("SKILL.md front matter that does not end".into())
}

/// Read the bundled strategy plugin from the checkout.
pub(crate) fn strategy_plugin(od_root: &Path) -> Result<StrategyPlugin, String> {
    let folder = od_root.join(PLUGIN_DIR);
    let root = folder
        .canonicalize()
        .map_err(|_| "Bundled strategy root is unavailable.".to_owned())?;
    let raw = std::fs::read_to_string(root.join("open-design.json"))
        .map_err(|_| "the strategy plugin has no readable open-design.json".to_owned())?;
    let mut manifest = Js::parse(&raw).ok_or("the strategy plugin manifest is not JSON")?;
    let od = manifest.get("od").cloned().unwrap_or(Js::Null);
    // The checks the daemon makes before it treats the folder as the internal strategy.
    let strategy = od
        .get("strategy")
        .ok_or("the plugin is not an internal bundled strategy")?;
    if text(strategy, "schema") != Some("open-design.bundled-strategy/v2")
        || text(strategy, "id") != Some(PLUGIN_ID)
    {
        return Err("Bundled strategy id does not match its installed identity.".into());
    }
    if text(&manifest, "name") != Some(PLUGIN_ID) {
        return Err("Bundled strategy id does not match its installed identity.".into());
    }
    // The agent-skill adapter only fills gaps; this port reads the gaps it can fill exactly and
    // refuses a manifest that would take anything else from SKILL.md.
    for key in [
        "specVersion",
        "name",
        "title",
        "version",
        "description",
        "tags",
        "compat",
    ] {
        if manifest.get(key).is_none() {
            return Err(format!(
                "a strategy manifest without {key} (SKILL.md would fill it)"
            ));
        }
    }
    for key in ["kind", "taskKind", "mode", "scenario"] {
        if od.get(key).is_none() {
            return Err(format!(
                "a strategy manifest without od.{key} (SKILL.md would fill it)"
            ));
        }
    }
    let compat = manifest.get("compat").map(Js::stringify);
    if compat.as_deref() != Some(r#"{"agentSkills":[{"path":"./SKILL.md"}]}"#) {
        return Err("a strategy manifest with other compat entries".into());
    }
    let skill = std::fs::read_to_string(root.join("SKILL.md"))
        .map_err(|_| "the strategy plugin has no readable SKILL.md".to_owned())?;
    let matter = front_matter(&skill)?;
    if let Some((key, _)) = matter
        .iter()
        .find(|(k, _)| k != "name" && k != "description")
    {
        return Err(format!("SKILL.md front matter with {key} (not ported)"));
    }
    if od.get("useCase").is_none() {
        // `examplePromptFromFrontmatter`: the first line of the description, else the first heading.
        let description = matter
            .iter()
            .find(|(k, _)| k == "description")
            .map(|(_, v)| v.clone())
            .unwrap_or_default();
        let query = description
            .lines()
            .map(str::trim)
            .find(|l| !l.is_empty())
            .map(str::to_owned);
        let query = match query {
            Some(q) => q,
            None => return Err("a SKILL.md without a description (not ported)".into()),
        };
        let mut od = od.clone();
        od.set("useCase", Js::obj().with("query", query.as_str()));
        manifest.set("od", od);
    }
    let version = text(&manifest, "version")
        .ok_or("a strategy manifest without a version")?
        .to_owned();
    Ok(StrategyPlugin {
        root,
        manifest,
        version,
    })
}

/// Read one declared asset without following a link out of the plugin (`readControlledStrategyAsset`).
fn read_asset(root: &Path, asset: &str) -> Result<Vec<u8>, String> {
    let normalized = normalize_asset_path(asset)?;
    let mut path = root.to_path_buf();
    for part in normalized.trim_start_matches("./").split('/') {
        path.push(part);
        let meta = std::fs::symlink_metadata(&path)
            .map_err(|_| format!("Bundled strategy asset is unavailable: {normalized}"))?;
        if meta.file_type().is_symlink() {
            return Err(format!(
                "Bundled strategy asset must not be a link: {normalized}"
            ));
        }
    }
    if !std::fs::metadata(&path).is_ok_and(|m| m.is_file()) {
        return Err(format!(
            "Bundled strategy asset is not a file: {normalized}"
        ));
    }
    std::fs::read(&path).map_err(|_| format!("Bundled strategy asset is unreadable: {normalized}"))
}

/// `createBundledStrategyBindingV2`: the applied strategy binding for one task type, with the
/// package hash over the declared roster (`buildStrategyPackageIdentity`).
pub(crate) fn strategy_binding(plugin: &StrategyPlugin, task_type: &str) -> Result<Js, String> {
    let declaration = plugin
        .manifest
        .get("od")
        .and_then(|od| od.get("strategy"))
        .ok_or("no strategy declaration")?;
    let assets = declaration.get("assets").ok_or("no strategy assets")?;
    let path_of = |key: &str| -> Result<String, String> {
        assets
            .get(key)
            .and_then(|a| text(a, "path"))
            .map(str::to_owned)
            .ok_or_else(|| format!("no strategy asset {key}"))
    };
    let profiles = assets
        .get("taskProfiles")
        .and_then(Js::as_array)
        .ok_or("no task profiles")?;
    let profile = profiles
        .iter()
        .find(|p| text(p, "taskType") == Some(task_type))
        .ok_or_else(|| format!("Bundled strategy does not declare task profile {task_type}."))?;
    let profile_path = text(profile, "path").ok_or("a task profile without a path")?;
    let profile_version = text(profile, "version").ok_or("a task profile without a version")?;
    let resources: Vec<String> = profile
        .get("resources")
        .and_then(Js::as_array)
        .map(|list| {
            list.iter()
                .filter_map(|r| text(r, "path").map(str::to_owned))
                .collect()
        })
        .unwrap_or_default();
    let mut declared = vec![
        "./open-design.json".to_owned(),
        "./SKILL.md".to_owned(),
        path_of("core")?,
        path_of("orchestration")?,
        profile_path.to_owned(),
        path_of("taskProfileMapping")?,
    ];
    declared.extend(resources);
    // A Map keyed by the normalised path: a repeated path keeps its first place.
    let mut roster: Vec<(String, Vec<u8>)> = Vec::new();
    for asset in &declared {
        let normalized = normalize_asset_path(asset)?;
        let bytes = read_asset(&plugin.root, asset)?;
        match roster.iter_mut().find(|(p, _)| *p == normalized) {
            Some(entry) => entry.1 = bytes,
            None => roster.push((normalized, bytes)),
        }
    }
    let mut digests: Vec<(String, String)> = roster
        .iter()
        .map(|(p, bytes)| (p.clone(), sha256_hex(bytes)))
        .collect();
    digests.sort_by(|a, b| a.0.encode_utf16().cmp(b.0.encode_utf16()));
    let digest_list = Js::Arr(
        digests
            .iter()
            .map(|(p, s)| {
                Js::obj()
                    .with("path", p.as_str())
                    .with("sha256", s.as_str())
            })
            .collect(),
    );
    let package_hash = sha256_hex(
        Js::obj()
            .with("schema", "open-design.strategy-package-identity/v1")
            .with("assets", digest_list.clone())
            .stringify()
            .as_bytes(),
    );
    let selected = normalize_asset_path(profile_path)?;
    let selected_sha = digests
        .iter()
        .find(|(p, _)| *p == selected)
        .map(|(_, s)| s.clone())
        .ok_or("Selected task profile is missing from strategy identity.")?;
    let recipe = text(declaration, "promptRecipe").ok_or("no prompt recipe")?;
    Ok(Js::obj()
        .with("schema", "open-design.applied-strategy/v2")
        .with("id", text(declaration, "id").unwrap_or(PLUGIN_ID))
        .with("version", plugin.version.as_str())
        .with("packageHash", package_hash.as_str())
        .with("assetDigests", digest_list)
        .with(
            "selectedTaskProfile",
            Js::obj()
                .with("taskType", task_type)
                .with("version", profile_version)
                .with("path", selected.as_str())
                .with("sha256", selected_sha.as_str()),
        )
        .with("taskProfileVersions", Js::Arr(vec![profile_version.into()]))
        .with("promptRecipe", recipe))
}

/// What `applyPlugin` computes for the strategy plugin (everything of the snapshot but its id,
/// time and status).
#[derive(Debug, Clone)]
pub(crate) struct Applied {
    pub plugin_spec_version: String,
    pub plugin_version: String,
    pub manifest_source_digest: String,
    pub strategy: Js,
    pub resolved_context: Js,
    pub craft_requires: Js,
    pub capabilities_granted: Js,
    pub capabilities_required: Js,
    pub assets_staged: Js,
    pub task_kind: String,
    pub pipeline: Js,
    pub plugin_title: String,
    pub plugin_description: Option<String>,
    pub query: Option<String>,
}

/// `applyPlugin` with the internal strategy binding, for the shape the bundled strategy has: assets,
/// a SKILL.md path, the three-stage pipeline and capabilities. A manifest with anything this port
/// does not resolve (inputs, a design system, craft, MCP, connectors, GenUI surfaces, localized
/// text, atoms, claude plugins) is refused.
pub(crate) fn apply(plugin: &StrategyPlugin, binding: &Js) -> Result<Applied, String> {
    let m = &plugin.manifest;
    let od = m.get("od").cloned().unwrap_or(Js::Null);
    for key in ["inputs", "connectors", "genui"] {
        if od.get(key).is_some() {
            return Err(format!("a strategy manifest with od.{key} (not ported)"));
        }
    }
    for key in ["title_i18n", "description_i18n"] {
        if m.get(key).is_some() {
            return Err(format!("a strategy manifest with {key} (not ported)"));
        }
    }
    let context = od.get("context").cloned().unwrap_or(Js::obj());
    for key in ["designSystem", "craft", "mcp", "claudePlugins", "atoms"] {
        if context.get(key).is_some() {
            return Err(format!(
                "a strategy manifest with od.context.{key} (not ported)"
            ));
        }
    }
    let mut items = Vec::new();
    let mut refs = Vec::new();
    for skill in context
        .get("skills")
        .and_then(Js::as_array)
        .cloned()
        .unwrap_or_default()
    {
        // A plugin-local SKILL.md is not a skill of the daemon's registry: it resolves to nothing.
        let id = text(&skill, "ref")
            .or_else(|| text(&skill, "path"))
            .unwrap_or_default();
        let id = js_trim(id);
        if !id.is_empty()
            && !(skill.get("ref").is_none() && id.trim_start_matches("./").ends_with("SKILL.md"))
        {
            return Err(format!(
                "a strategy manifest naming the skill {id:?} (the daemon's skill registry is not read)"
            ));
        }
    }
    let mut staged = Vec::new();
    for raw in context
        .get("assets")
        .and_then(Js::as_array)
        .cloned()
        .unwrap_or_default()
    {
        let Some(raw) = raw.as_str() else { continue };
        let path = js_trim(raw);
        if path.is_empty() {
            continue;
        }
        let label = path.rsplit('/').next().unwrap_or(path);
        items.push(
            Js::obj()
                .with("kind", "asset")
                .with("path", path)
                .with("label", label),
        );
        refs.push(Js::obj().with("kind", "asset").with("ref", path));
        if !raw.is_empty() {
            staged.push(
                Js::obj()
                    .with("path", raw)
                    .with("src", raw)
                    .with("stageAt", "run-start"),
            );
        }
    }
    let stages = od
        .get("pipeline")
        .and_then(|p| p.get("stages"))
        .and_then(Js::as_array)
        .cloned()
        .unwrap_or_default();
    for stage in &stages {
        let id = text(stage, "id").unwrap_or_default();
        for atom in stage
            .get("atoms")
            .and_then(Js::as_array)
            .cloned()
            .unwrap_or_default()
        {
            refs.push(
                Js::obj()
                    .with("kind", "pipeline-atom")
                    .with("ref", format!("{id}:{}", atom.as_str().unwrap_or_default())),
            );
        }
    }
    // `enforceOdNextStrategyPipelineV2`: exactly the three stages of the contract.
    let pipeline = od
        .get("pipeline")
        .ok_or("OD Next V2 pipeline contains unsupported top-level policy fields.")?;
    fn keys(v: &Js) -> Vec<&str> {
        match v {
            Js::Obj(e) => e.iter().map(|(k, _)| k.as_str()).collect(),
            _ => Vec::new(),
        }
    }
    if keys(pipeline) != ["stages"] || stages.len() != STAGE_CONTRACT.len() {
        return Err(
            "OD Next V2 pipeline must contain exactly discovery, plan, and generate.".into(),
        );
    }
    let mut contract = Vec::new();
    for (stage, (id, atoms)) in stages.iter().zip(STAGE_CONTRACT) {
        let mut k = keys(stage);
        k.sort_unstable();
        let actual: Vec<&str> = stage
            .get("atoms")
            .and_then(Js::as_array)
            .map(|a| a.iter().filter_map(Js::as_str).collect())
            .unwrap_or_default();
        if k != ["atoms", "id"] || text(stage, "id") != Some(id) || actual != atoms {
            return Err(format!(
                "OD Next V2 stage does not match the {id} contract."
            ));
        }
        contract.push(Js::obj().with("id", id).with(
            "atoms",
            Js::Arr(atoms.iter().map(|a| Js::from(*a)).collect()),
        ));
    }
    let digest = sha256_hex(
        canonical(
            &Js::obj()
                .with("manifest", m.clone())
                .with("inputs", Js::obj())
                .with("resolvedContextRefs", Js::Arr(refs)),
        )
        .stringify()
        .as_bytes(),
    );
    // `requiredCapabilities`: prompt:inject, pipeline:* with a pipeline, and what the manifest lists.
    let mut required: Vec<String> = vec!["prompt:inject".into(), "pipeline:*".into()];
    for cap in od
        .get("capabilities")
        .and_then(Js::as_array)
        .cloned()
        .unwrap_or_default()
    {
        if let Some(cap) = cap.as_str().filter(|c| !c.is_empty()) {
            required.push(cap.to_owned());
        }
    }
    let mut seen = HashSet::new();
    required.retain(|c| seen.insert(c.clone()));
    required.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
    let title = text(m, "title")
        .or_else(|| text(m, "name"))
        .unwrap_or_default();
    Ok(Applied {
        plugin_spec_version: text(m, "specVersion").unwrap_or("1.0.0").to_owned(),
        plugin_version: plugin.version.clone(),
        manifest_source_digest: digest,
        strategy: binding.clone(),
        resolved_context: Js::obj().with("items", Js::Arr(items)),
        craft_requires: Js::Arr(Vec::new()),
        // A bundled plugin is granted prompt:inject (`defaultCapabilities`), and apply adds it.
        capabilities_granted: Js::Arr(vec!["prompt:inject".into()]),
        capabilities_required: Js::Arr(required.iter().map(|c| Js::from(c.as_str())).collect()),
        assets_staged: Js::Arr(staged),
        task_kind: text(&od, "taskKind").unwrap_or("new-generation").to_owned(),
        pipeline: Js::obj().with("stages", Js::Arr(contract)),
        plugin_title: title.to_owned(),
        plugin_description: text(m, "description").map(str::to_owned),
        query: od
            .get("useCase")
            .and_then(|u| text(u, "query"))
            .filter(|q| !q.is_empty())
            .map(str::to_owned),
    })
}

/// The applied snapshot as the daemon reads it back (`rowToSnapshot`), the user message's
/// `applied_plugin_snapshot_json`.
pub(crate) fn snapshot_json(applied: &Applied, snapshot_id: &str, applied_at: f64) -> Js {
    Js::obj()
        .with("snapshotId", snapshot_id)
        .with("pluginId", PLUGIN_ID)
        .with("pluginSpecVersion", applied.plugin_spec_version.as_str())
        .with("pluginVersion", applied.plugin_version.as_str())
        .with(
            "manifestSourceDigest",
            applied.manifest_source_digest.as_str(),
        )
        .with("strategy", applied.strategy.clone())
        .with("inputs", Js::obj())
        .with("resolvedContext", applied.resolved_context.clone())
        .with("craftRequires", applied.craft_requires.clone())
        .with("capabilitiesGranted", applied.capabilities_granted.clone())
        .with(
            "capabilitiesRequired",
            applied.capabilities_required.clone(),
        )
        .with("assetsStaged", applied.assets_staged.clone())
        .with("taskKind", applied.task_kind.as_str())
        .with("appliedAt", applied_at)
        .with("connectorsRequired", Js::Arr(Vec::new()))
        .with("connectorsResolved", Js::Arr(Vec::new()))
        .with("mcpServers", Js::Arr(Vec::new()))
        .with("pipeline", applied.pipeline.clone())
        .with("genuiSurfaces", Js::Arr(Vec::new()))
        .with("pluginTitle", applied.plugin_title.as_str())
        .with("pluginDescription", applied.plugin_description.as_deref())
        .with("query", applied.query.as_deref())
        .with("status", "fresh")
}

// ---------------------------------------------------------------------------------------------
// The task inputs, the frozen skills, the task rows (task-input-snapshot.ts, task-store.ts)
// ---------------------------------------------------------------------------------------------

/// `buildOdNextTaskConfigurationV1` for a design-mode turn of the claude agent, in the key order
/// the task input manifest keeps.
pub(crate) fn task_configuration(
    task_type: &str,
    locale: Option<&str>,
    model: Option<&str>,
) -> Result<Js, String> {
    let mut configuration = Js::obj().with("sessionMode", "design");
    if let Some(model) = od_next::task_model(model)? {
        configuration.set("model", Js::Str(model));
    }
    configuration.set("mediaExecution", Js::obj().with("mode", "enabled"));
    Ok(Js::obj()
        .with("schema", "open-design.od-next-task-configuration/v1")
        .with("taskType", task_type)
        .with("locale", od_next::task_locale(locale)?)
        .with("selectedAgentId", "claude")
        .with("route", "full_plan")
        .with("mode", "unresolved")
        .with("configuration", configuration))
}

/// `createOdNextTaskInputSnapshot`'s `manifest.json` for a turn with nothing attached (the
/// tests' reference; a create writes [`crate::runs::task_inputs::TaskInputs::manifest`]).
#[cfg(test)]
pub(crate) fn task_input_manifest(task_execution_id: &str, configuration: &Js) -> String {
    let facts = Js::obj()
        .with("schema", "open-design.od-next-request-input-facts/v1")
        .with(
            "attachmentTransport",
            Js::obj()
                .with("scheme", "task-input")
                .with("rootEnvironmentVariable", "OD_TASK_INPUT_DIR")
                .with("access", "out_of_band"),
        )
        .with("attachments", Js::Arr(Vec::new()))
        .with("comments", Js::obj().with("count", 0.0))
        .with(
            "workspace",
            Js::obj()
                .with(
                    "project",
                    Js::obj()
                        .with("reference", "workspace:project")
                        .with("access", "out_of_band"),
                )
                .with("linkedDirectories", Js::Arr(Vec::new())),
        )
        .with(
            "mcp",
            Js::obj()
                .with("serverCount", 0.0)
                .with("registration", "out_of_band"),
        );
    Js::obj()
        .with("schema", "open-design.od-next-task-input-snapshot/v1")
        .with("taskExecutionId", task_execution_id)
        .with("taskConfiguration", configuration.clone())
        .with("requestInputFacts", facts)
        .with("files", Js::Arr(Vec::new()))
        .stringify()
}

/// The frozen session-skill package of a turn that selected nothing: its identity and the
/// persisted payload (`captureOdNextSessionSkillPackage`, `insertFrozenSkillPackage`).
pub(crate) fn empty_skill_package() -> (String, String) {
    let body = Js::obj()
        .with("schema", FROZEN_SKILL_SCHEMA)
        .with("selections", Js::Arr(Vec::new()));
    let identity = format!("sha256:{}", sha256_hex(body.stringify().as_bytes()));
    let payload = canonical(
        &Js::obj()
            .with("identity", identity.as_str())
            .with("schema", FROZEN_SKILL_SCHEMA)
            .with("selections", Js::Arr(Vec::new())),
    )
    .stringify();
    (identity, payload)
}

/// One row to insert: its table and its columns in the order the daemon's table has them.
#[derive(Debug, Clone)]
pub(crate) struct Row {
    pub table: &'static str,
    pub columns: Vec<(&'static str, Js)>,
}

impl Row {
    fn to_js(&self) -> Js {
        let mut out = Js::obj();
        for (column, value) in &self.columns {
            out.set(column, value.clone());
        }
        out
    }
}

/// The ids and times a create mints. Given, they make the create reproducible (the parity tools
/// replay a daemon create with its own ids and times).
#[derive(Debug, Clone)]
pub(crate) struct Minted {
    pub run_id: String,
    pub snapshot_id: String,
    pub task_execution_id: String,
    pub done_key: String,
    /// The snapshot's `applied_at`.
    pub applied_at: f64,
    /// The task's `created_at`.
    pub created_at: f64,
    /// The `202` answer's `strategyTask.display.observedAt`.
    pub observed_at: f64,
}

impl Minted {
    /// Fresh ids and the clock, as the daemon mints them.
    pub(crate) fn fresh() -> Minted {
        let now = crate::projects::now() as f64;
        Minted {
            run_id: crate::projects::new_id(),
            snapshot_id: crate::projects::new_id(),
            task_execution_id: format!("odnext_{}", crate::projects::new_id().replace('-', "")),
            done_key: crate::projects::new_id().replace('-', "")[..16].to_owned(),
            applied_at: now,
            created_at: now,
            observed_at: now,
        }
    }
}

/// A plain first turn the create reads.
#[derive(Debug, Clone)]
pub(crate) struct CreateTurn<'a> {
    pub od_root: &'a str,
    /// The engine's data folder (`RUNTIME_DATA_DIR`), absolute.
    pub od_data: &'a Path,
    pub daemon_url: &'a str,
    pub project: &'a str,
    pub conversation: &'a str,
    pub locale: Option<&'a str>,
    pub model: Option<&'a str>,
    pub current_prompt: &'a str,
    pub user_instructions: &'a str,
    /// OD-B15 (run card 3f-2): a follow-up's hand-off transcript, empty for a first turn.
    pub prior_transcript: &'a str,
    /// OD-B15: the task a follow-up continues (`continued_from_task_execution_id`).
    pub continued_from: Option<&'a str>,
    /// OD-B19: the project's metadata (a Spekin project's), stated in the bundle.
    pub metadata: Option<&'a Js>,
    /// OD-B19 (A3): the body's `systemPrompt`, in the bundle's client instructions.
    pub system_prompt: Option<&'a str>,
    /// OD-B20 (cards 3h, 3i): the personal memory body, a deck turn's craft references and the
    /// connected external MCP servers' directive the bundle states.
    pub memory_body: &'a str,
    pub craft: Option<&'a crate::runs::prompt::craft::Craft>,
    pub connected_mcp: &'a str,
    /// OD-B21 (card A4): the turn's frozen references (and a follow-up's inherited files) and its
    /// comment count.
    pub inputs: &'a crate::runs::task_inputs::TaskInputs,
}

/// Everything a create writes and answers.
#[derive(Debug, Clone)]
pub(crate) struct Created {
    pub decision: Js,
    pub minted: Minted,
    pub rows: Vec<Row>,
    /// `od-next-task-inputs/<task>` (absolute) and its `manifest.json` bytes.
    pub snapshot_dir: PathBuf,
    pub manifest: String,
    pub manifest_sha256: String,
    /// The `202` answer's OD Next fields.
    pub answer: Js,
    /// The run's `state.json` fields the create sets.
    pub state: Js,
    /// The user message's `applied_plugin_snapshot_json`.
    pub message_snapshot: String,
    /// The rollout policy the decision read.
    pub policy: Js,
    /// The applied pipeline's stage ids, in order.
    pub stages: Vec<String>,
    /// The selected task profile's resources (path, text) the start stages.
    pub resources: Vec<(String, String)>,
    /// OD-B20: the memory, craft and connected MCP servers the bundle states, for the start's
    /// recomposition of its records.
    pub memory_body: String,
    pub craft: Option<crate::runs::prompt::craft::Craft>,
    pub connected_mcp: String,
    /// OD-B21 (card A4): the frozen task inputs and the two bundle slots they fill.
    pub inputs: crate::runs::task_inputs::TaskInputs,
    pub attachment_facts: String,
    pub request_input_facts: String,
}

/// `projectStrategyTask` right after the create: one run, nothing timed yet.
fn strategy_task(task: &str, run: &str, binding: &Js, snapshot_id: &str, observed_at: f64) -> Js {
    Js::obj()
        .with("taskExecutionId", task)
        .with(
            "display",
            Js::obj()
                .with("id", task)
                .with("currentRunId", run)
                .with("runIds", Js::Arr(vec![run.into()]))
                // One task (1) plus its revision (0).
                .with("revision", 1.0)
                .with("state", "preparing")
                .with("elapsedMs", Js::Null)
                .with("observedAt", observed_at)
                .with("ticking", false),
        )
        .with(
            "strategy",
            Js::obj()
                .with("id", text(binding, "id").unwrap_or(PLUGIN_ID))
                .with("version", text(binding, "version").unwrap_or_default())
                .with(
                    "packageHash",
                    text(binding, "packageHash").unwrap_or_default(),
                )
                .with("snapshotId", snapshot_id),
        )
        .with("inputStage", "request")
        .with("outcome", "running")
        .with("route", Js::Null)
        .with("executionMode", Js::Null)
        .with("activeRunId", run)
        .with(
            "runMappings",
            Js::Arr(vec![Js::obj().with("runId", run).with("taskRunIndex", 0.0)]),
        )
        .with("terminal", false)
}

/// The rollout decision for a plain first turn, and whether the strategy plugin resolves.
pub(crate) fn decide(
    policy: &Policy,
    od_root: &Path,
    project: &str,
    conversation: &str,
) -> (Js, Option<StrategyPlugin>) {
    let plugin = if policy.may_observe() {
        strategy_plugin(od_root).ok()
    } else {
        None
    };
    let identity = format!("{project}:{conversation}");
    let decision = evaluate(
        policy,
        &RolloutTurn {
            identity: &identity,
            task_type: Some("discovery"),
            agent: Some("claude"),
            source_kind: plugin.as_ref().map(|_| "bundled"),
            applicability: "eligible",
        },
    );
    (decision, plugin)
}

/// Compute the create of a plain first turn the rollout takes, as the daemon would write it.
pub(crate) fn plan(
    policy: &Policy,
    turn: &CreateTurn<'_>,
    minted: Minted,
) -> Result<Created, String> {
    let (decision, plugin) = decide(
        policy,
        Path::new(turn.od_root),
        turn.project,
        turn.conversation,
    );
    if text(&decision, "effectiveMode") != Some("active") {
        return Err(format!(
            "a turn the OD Next rollout does not take (effective mode {})",
            text(&decision, "effectiveMode").unwrap_or_default()
        ));
    }
    let plugin = plugin.ok_or("the strategy plugin does not resolve")?;
    let binding = strategy_binding(&plugin, "discovery")?;
    let applied = apply(&plugin, &binding)?;
    let resources = task_resources(&plugin, &binding)?;
    let stages: Vec<String> = applied
        .pipeline
        .get("stages")
        .and_then(Js::as_array)
        .map(|s| {
            s.iter()
                .filter_map(|st| text(st, "id").map(str::to_owned))
                .collect()
        })
        .unwrap_or_default();
    let package_hash = text(&binding, "packageHash").unwrap_or_default().to_owned();
    let configuration = task_configuration("discovery", turn.locale, turn.model)?;
    let manifest = turn
        .inputs
        .manifest(&minted.task_execution_id, &configuration);
    let attachment_facts = turn.inputs.attachment_facts();
    let request_input_facts = turn.inputs.workspace_facts();
    let manifest_sha256 = sha256_hex(manifest.as_bytes());
    let snapshot_dir = turn
        .od_data
        .join("od-next-task-inputs")
        .join(&minted.task_execution_id);
    let (skill_identity, skill_payload) = empty_skill_package();
    let composed = od_next::compose_with_system_prompt(
        &od_next::Input {
            od_root: turn.od_root,
            locale: turn.locale,
            model: turn.model,
            user_instructions: turn.user_instructions,
            daemon_url: turn.daemon_url,
            snapshot_id: &minted.snapshot_id,
            done_key: &minted.done_key,
            current_prompt: turn.current_prompt,
            prior_transcript: turn.prior_transcript,
            tool_token: true,
            metadata: turn.metadata,
            memory_body: turn.memory_body,
            craft: turn.craft,
            connected_mcp: turn.connected_mcp,
            attachments: &attachment_facts,
            request_input_facts: &request_input_facts,
        },
        turn.system_prompt,
    )?;
    let bundle = composed.prompt;
    let bundle = bundle.as_str();
    #[allow(clippy::cast_precision_loss)] // A bundle's byte count fits a float exactly.
    let bundle_bytes = bundle.len() as f64;
    let bundle_sha = sha256_hex(bundle.as_bytes());
    let frozen_identity = canonical(
        &Js::obj()
            .with("schema", "open-design.od-next-frozen-input-identity/v1")
            .with("snapshotId", minted.snapshot_id.as_str())
            .with("strategyPackageHash", package_hash.as_str())
            .with("frozenSkillPackageIdentity", skill_identity.as_str())
            .with("taskInputManifestSha256", manifest_sha256.as_str()),
    )
    .stringify();
    let s = |v: &str| Js::Str(v.to_owned());
    let json = |v: &Js| Js::Str(v.stringify());
    let snapshot = Row {
        table: "applied_plugin_snapshots",
        columns: vec![
            ("id", s(&minted.snapshot_id)),
            ("project_id", s(turn.project)),
            ("conversation_id", s(turn.conversation)),
            ("run_id", s(&minted.run_id)),
            ("plugin_id", s(PLUGIN_ID)),
            ("plugin_spec_version", s(&applied.plugin_spec_version)),
            ("plugin_version", s(&applied.plugin_version)),
            ("manifest_source_digest", s(&applied.manifest_source_digest)),
            ("strategy_json", json(&applied.strategy)),
            ("source_marketplace_id", Js::Null),
            ("source_marketplace_entry_name", Js::Null),
            ("source_marketplace_entry_version", Js::Null),
            ("marketplace_trust", Js::Null),
            ("resolved_source", Js::Null),
            ("resolved_ref", Js::Null),
            ("archive_integrity", Js::Null),
            ("pinned_ref", Js::Null),
            ("task_kind", s(&applied.task_kind)),
            ("inputs_json", s("{}")),
            ("resolved_context_json", json(&applied.resolved_context)),
            ("craft_requires_json", json(&applied.craft_requires)),
            ("pipeline_json", json(&applied.pipeline)),
            ("genui_surfaces_json", s("[]")),
            ("capabilities_granted", json(&applied.capabilities_granted)),
            (
                "capabilities_required",
                json(&applied.capabilities_required),
            ),
            ("assets_staged_json", json(&applied.assets_staged)),
            ("connectors_required_json", s("[]")),
            ("connectors_resolved_json", s("[]")),
            ("mcp_servers_json", s("[]")),
            ("plugin_title", s(&applied.plugin_title)),
            (
                "plugin_description",
                applied.plugin_description.as_deref().into(),
            ),
            ("query_text", applied.query.as_deref().into()),
            ("status", s("fresh")),
            ("applied_at", Js::Num(minted.applied_at)),
            ("expires_at", Js::Null),
        ],
    };
    let task = Row {
        table: "strategy_task_executions",
        columns: vec![
            ("task_execution_id", s(&minted.task_execution_id)),
            ("schema_version", Js::Num(1.0)),
            ("revision", Js::Num(0.0)),
            ("project_id", s(turn.project)),
            ("conversation_id", s(turn.conversation)),
            ("snapshot_id", s(&minted.snapshot_id)),
            ("strategy_id", s(text(&binding, "id").unwrap_or(PLUGIN_ID))),
            (
                "strategy_version",
                s(text(&binding, "version").unwrap_or_default()),
            ),
            ("strategy_package_hash", s(&package_hash)),
            ("selected_agent_id", s("claude")),
            ("route", Js::Null),
            ("input_stage", s("request")),
            ("outcome", s("running")),
            ("execution_mode", Js::Null),
            ("execution_intent", s("produce")),
            ("plan_contract_json", Js::Null),
            ("plan_contract_hash", Js::Null),
            ("clarification_count", Js::Num(0.0)),
            ("plan_contract_repair_attempts", Js::Num(0.0)),
            ("initial_run_id", s(&minted.run_id)),
            ("latest_run_id", s(&minted.run_id)),
            ("prompt_bundle_schema", s(BUNDLE_SCHEMA)),
            ("prompt_bundle_text", s(bundle)),
            ("prompt_bundle_utf8_bytes", Js::Num(bundle_bytes)),
            ("prompt_bundle_sha256", s(&bundle_sha)),
            ("frozen_input_identity_json", s(&frozen_identity)),
            ("blocked_reason_codes_json", Js::Null),
            ("blocked_visible_text", Js::Null),
            ("created_at", Js::Num(minted.created_at)),
            ("updated_at", Js::Num(minted.created_at)),
            ("intent_resolution_version", Js::Null),
            ("deliverable_valid", Js::Null),
            (
                "continued_from_task_execution_id",
                turn.continued_from.map_or(Js::Null, Js::from),
            ),
        ],
    };
    let task_run = Row {
        table: "strategy_task_runs",
        columns: vec![
            ("task_execution_id", s(&minted.task_execution_id)),
            ("run_id", s(&minted.run_id)),
            ("input_stage", s("request")),
            ("task_run_index", Js::Num(0.0)),
            ("source_run_id", Js::Null),
            ("final_text_kind", s("bundle")),
            ("final_text_schema", s(BUNDLE_SCHEMA)),
            ("final_text", s(bundle)),
            ("final_text_utf8_bytes", Js::Num(bundle_bytes)),
            ("final_text_sha256", s(&bundle_sha)),
            ("created_at", Js::Num(minted.created_at)),
            ("display_timing_json", Js::Null),
            ("settlement_reason", Js::Null),
            ("settlement_facts_json", Js::Null),
            ("cold_start_final_text_json", Js::Null),
            ("resume_final_text_json", Js::Null),
        ],
    };
    let skills = Row {
        table: "strategy_task_frozen_skill_packages",
        columns: vec![
            ("task_execution_id", s(&minted.task_execution_id)),
            ("schema", s(FROZEN_SKILL_SCHEMA)),
            ("identity", s(&skill_identity)),
            ("payload_json", s(&skill_payload)),
        ],
    };
    let snapshot_dir_text = snapshot_dir.to_string_lossy().into_owned();
    let descriptor = Js::obj()
        .with("taskExecutionId", minted.task_execution_id.as_str())
        .with("snapshotDir", snapshot_dir_text.as_str())
        .with("manifestSha256", manifest_sha256.as_str());
    let projection = strategy_task(
        &minted.task_execution_id,
        &minted.run_id,
        &binding,
        &minted.snapshot_id,
        minted.observed_at,
    );
    let answer = Js::obj()
        .with("appliedPluginSnapshotId", minted.snapshot_id.as_str())
        .with("pluginId", PLUGIN_ID)
        .with("taskExecutionId", minted.task_execution_id.as_str())
        .with("strategyTask", projection);
    let state = Js::obj()
        .with("appliedPluginSnapshotId", minted.snapshot_id.as_str())
        .with("strategyRolloutDecision", decision.clone())
        .with("odNextTaskInputSnapshot", descriptor);
    let message_snapshot =
        snapshot_json(&applied, &minted.snapshot_id, minted.applied_at).stringify();
    Ok(Created {
        decision,
        minted,
        rows: vec![snapshot, task, task_run, skills],
        snapshot_dir,
        manifest,
        manifest_sha256,
        answer,
        state,
        message_snapshot,
        policy: policy.to_js(),
        stages,
        resources,
        memory_body: turn.memory_body.to_owned(),
        craft: turn.craft.cloned(),
        connected_mcp: turn.connected_mcp.to_owned(),
        inputs: turn.inputs.clone(),
        attachment_facts,
        request_input_facts,
    })
}

// ---------------------------------------------------------------------------------------------
// Writing it
// ---------------------------------------------------------------------------------------------

fn make_dir(path: &Path, recursive: bool) -> std::io::Result<()> {
    let mut builder = std::fs::DirBuilder::new();
    builder.recursive(recursive);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(path)
}

fn write_read_only(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o400);
    }
    let mut file = options.open(path)?;
    file.write_all(bytes)?;
    file.sync_all()
}

fn sql_value(value: &Js) -> rusqlite::types::Value {
    use rusqlite::types::Value;
    match value {
        Js::Null => Value::Null,
        Js::Bool(b) => Value::Integer(i64::from(*b)),
        #[allow(clippy::cast_possible_truncation)] // Whole numbers: times, counts and sizes.
        Js::Num(n) => Value::Integer(*n as i64),
        Js::Str(s) => Value::Text(s.clone()),
        other => Value::Text(other.stringify()),
    }
}

/// Write a planned create into the engine's data folder: the frozen task inputs first, then the
/// four rows in one transaction (the daemon's claim), after checking the turn's records are still
/// a plain first turn. On a failed write the frozen inputs are removed again.
pub(crate) fn write(db: &mut Connection, created: &Created) -> Result<(), String> {
    let root = created.snapshot_dir.parent().ok_or("no task input root")?;
    make_dir(root, true).map_err(|e| format!("od-next-task-inputs: {e}"))?;
    make_dir(&created.snapshot_dir, false).map_err(|e| format!("the task input folder: {e}"))?;
    let undo = |why: String| {
        let _ = std::fs::remove_dir_all(&created.snapshot_dir);
        why
    };
    make_dir(&created.snapshot_dir.join("attachments"), false)
        .map_err(|e| undo(format!("the task input attachments: {e}")))?;
    // OD-B21 (card A4): the frozen copies before the manifest that names them.
    created
        .inputs
        .write_files(&created.snapshot_dir)
        .map_err(undo)?;
    write_read_only(
        &created.snapshot_dir.join("manifest.json"),
        created.manifest.as_bytes(),
    )
    .map_err(|e| undo(format!("the task input manifest: {e}")))?;
    let tx = db
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| undo(format!("the engine database: {e}")))?;
    let (project_id, conversation_id) = created
        .rows
        .iter()
        .find(|r| r.table == "strategy_task_executions")
        .map(|r| {
            let get = |c: &str| {
                r.columns
                    .iter()
                    .find(|(k, _)| *k == c)
                    .and_then(|(_, v)| v.as_str())
                    .unwrap_or_default()
                    .to_owned()
            };
            (get("project_id"), get("conversation_id"))
        })
        .ok_or_else(|| undo("no task row".into()))?;
    let owned: Option<i64> = tx
        .query_row(
            "SELECT 1 FROM conversations WHERE id = ?1 AND project_id = ?2",
            params![conversation_id, project_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| undo(format!("the engine database: {e}")))?;
    if owned.is_none() {
        return Err(undo(
            "Strategy task conversation must belong to the selected project.".into(),
        ));
    }
    for row in &created.rows {
        let names: Vec<&str> = row.columns.iter().map(|(k, _)| *k).collect();
        let marks: Vec<String> = (1..=names.len()).map(|i| format!("?{i}")).collect();
        let sql = format!(
            "INSERT INTO {} ({}) VALUES ({})",
            row.table,
            names.join(", "),
            marks.join(", ")
        );
        let values: Vec<rusqlite::types::Value> =
            row.columns.iter().map(|(_, v)| sql_value(v)).collect();
        tx.execute(&sql, rusqlite::params_from_iter(values))
            .map_err(|e| undo(format!("{}: {e}", row.table)))?;
    }
    tx.commit()
        .map_err(|e| undo(format!("the engine database: {e}")))
}

/// The create as JSON for the parity tools (`spekin-od-next-create`).
pub(crate) fn to_json(
    created: &Created,
    project: &str,
    frames: &[Js],
    devloop: &[Row],
    shells: &Staged,
) -> String {
    let mut rows = Js::obj();
    for row in &created.rows {
        rows.set(row.table, Js::Arr(vec![row.to_js()]));
    }
    rows.set(
        "run_devloop_iterations",
        Js::Arr(devloop.iter().map(Row::to_js).collect()),
    );
    let mut files = Js::obj().with(
        &format!(
            "od-next-task-inputs/{}/manifest.json",
            created.minted.task_execution_id
        ),
        created.manifest.as_str(),
    );
    for (name, text) in &shells.files {
        files.set(&format!("projects/{project}/{name}"), Js::Str(text.clone()));
    }
    // OD-B21 (card A4): the frozen copies, by their SHA-256.
    for (rel, sha) in created.inputs.listed() {
        files.set(
            &format!(
                "od-next-task-inputs/{}/{rel}",
                created.minted.task_execution_id
            ),
            Js::Str(sha),
        );
    }
    Js::obj()
        .with("policy", created.policy.clone())
        .with("decision", created.decision.clone())
        .with("runId", created.minted.run_id.as_str())
        .with("snapshotId", created.minted.snapshot_id.as_str())
        .with("taskExecutionId", created.minted.task_execution_id.as_str())
        .with("doneKey", created.minted.done_key.as_str())
        .with("answer", created.answer.clone())
        .with("state", created.state.clone())
        .with(
            "messageAppliedPluginSnapshotJson",
            created.message_snapshot.as_str(),
        )
        .with("rows", rows)
        .with("frames", Js::Arr(frames.to_vec()))
        .with("files", files)
        .with(
            "staged",
            Js::Arr(shells.staged.iter().map(|s| Js::from(s.as_str())).collect()),
        )
        .with(
            "skipped",
            Js::Arr(
                shells
                    .skipped
                    .iter()
                    .map(|s| Js::from(s.as_str()))
                    .collect(),
            ),
        )
        .with("manifestSha256", created.manifest_sha256.as_str())
        .stringify()
}

/// For the parity tools (`spekin-od-next-create`): one turn as JSON in (`odRoot`, `odData` the
/// engine's absolute data folder, `daemonUrl`, `body` the run request, `write` to write it there,
/// and optionally `minted`: `runId`, `snapshotId`, `taskExecutionId`, `doneKey`, `appliedAt`,
/// `createdAt`, `observedAt`), the create as JSON out, or `{"refused": reason}`. The rollout is
/// read from this process's environment as the daemon reads its own.
pub(crate) fn create_json(input: &str) -> Result<String, String> {
    let v: serde_json::Value = serde_json::from_str(input).map_err(|e| format!("input: {e}"))?;
    let refused = |reason: String| Ok(format!("{{\"refused\":{}}}", Js::Str(reason).stringify()));
    let od_root = v["odRoot"].as_str().ok_or("no odRoot")?;
    let od_data = PathBuf::from(v["odData"].as_str().ok_or("no odData")?);
    if !od_data.is_absolute() {
        return Err("odData must be absolute".into());
    }
    let daemon_url = v["daemonUrl"].as_str().ok_or("no daemonUrl")?;
    let body = serde_json::to_vec(&v["body"]).map_err(|e| format!("body: {e}"))?;
    let mut ask = match super::start::eligible(&body, &axum::http::HeaderMap::new()) {
        Ok(ask) => ask,
        Err(reason) => return refused(reason),
    };
    // The OD Next create (a Spekin project's metadata is stated in its bundle).
    ask.od_next = true;
    let mut db = Connection::open(od_data.join("app.sqlite"))
        .map_err(|e| format!("the engine database: {e}"))?;
    let metadata = super::start::project_metadata_of(&db, &ask.project);
    // A replay (given ids, nothing written) reads a create the daemon already made, so the turn's
    // records are no longer those of a first turn.
    let replay = v.get("minted").is_some_and(serde_json::Value::is_object)
        && v["write"].as_bool() != Some(true);
    if !replay && let Err(reason) = super::start::plain_in(&db, &ask) {
        return refused(reason);
    }
    let instructions = match super::start::legacy_settings(&od_data.join("runs")) {
        Ok(text) => text,
        Err(reason) => return refused(reason),
    };
    // OD-B20 (cards 3h, 3i): the latched signals' craft, the memory and the connected MCP servers.
    ask.project_metadata = metadata.clone();
    let extras = match super::start::od_next_extras(&db, &od_data, Some(Path::new(od_root)), &ask) {
        Ok(extras) => extras,
        Err(reason) => return refused(reason),
    };
    // OD-B21 (card A4): the turn's references frozen, with the continued task's files.
    let inherited = match v.get("continuedFrom").and_then(serde_json::Value::as_str) {
        Some(task) => match crate::runs::task_inputs::inherited(&db, &od_data, task) {
            Ok(files) => files,
            Err(reason) => return refused(reason),
        },
        None => Vec::new(),
    };
    let inputs = match crate::runs::task_inputs::TaskInputs::freeze(
        &od_data.join("projects").join(&ask.project),
        &ask.attachments,
        &inherited,
        ask.comments_raw.as_array().map_or(0, Vec::len),
    ) {
        Ok(inputs) => inputs,
        Err(reason) => return refused(reason),
    };
    let minted = match v.get("minted").filter(|m| m.is_object()) {
        Some(m) => {
            let s = |key: &str| {
                m[key]
                    .as_str()
                    .map(str::to_owned)
                    .ok_or(format!("no minted.{key}"))
            };
            let n = |key: &str| m[key].as_f64().ok_or(format!("no minted.{key}"));
            Minted {
                run_id: s("runId")?,
                snapshot_id: s("snapshotId")?,
                task_execution_id: s("taskExecutionId")?,
                done_key: s("doneKey")?,
                applied_at: n("appliedAt")?,
                created_at: n("createdAt")?,
                observed_at: n("observedAt")?,
            }
        }
        None => Minted::fresh(),
    };
    let turn = CreateTurn {
        od_root,
        od_data: &od_data,
        daemon_url,
        project: &ask.project,
        conversation: &ask.conversation,
        locale: ask.locale.as_deref(),
        model: ask.model.as_deref(),
        current_prompt: &ask.prompt,
        user_instructions: &instructions,
        prior_transcript: v
            .get("priorTranscript")
            .and_then(serde_json::Value::as_str)
            .unwrap_or_default(),
        continued_from: v.get("continuedFrom").and_then(serde_json::Value::as_str),
        metadata: metadata.as_ref(),
        system_prompt: ask.system_prompt.as_deref(),
        memory_body: &extras.memory,
        craft: extras.craft.as_ref(),
        connected_mcp: &extras.mcp,
        inputs: &inputs,
    };
    let created = match plan(&Policy::from_process(), &turn, minted) {
        Ok(created) => created,
        Err(reason) => return refused(reason),
    };
    let times: Vec<StageTimes> = match v
        .get("minted")
        .and_then(|m| m.get("stages"))
        .and_then(serde_json::Value::as_array)
    {
        Some(list) => list
            .iter()
            .map(|t| {
                let n = |key: &str| t[key].as_f64().ok_or(format!("no stage {key}"));
                let started_at = n("startedAt")?;
                let completed_at = n("completedAt")?;
                Ok(StageTimes {
                    row_id: t["rowId"].as_str().ok_or("no stage rowId")?.to_owned(),
                    started_at,
                    ended_at: n("endedAt")?,
                    completed_at,
                    started_stamp: t["startedStamp"].as_f64().unwrap_or(started_at),
                    completed_stamp: t["completedStamp"].as_f64().unwrap_or(completed_at),
                })
            })
            .collect::<Result<_, String>>()?,
        None => created
            .stages
            .iter()
            .map(|_| {
                let now = crate::projects::now() as f64;
                StageTimes {
                    row_id: crate::projects::new_id(),
                    started_at: now,
                    ended_at: now,
                    completed_at: now,
                    started_stamp: now,
                    completed_stamp: now,
                }
            })
            .collect(),
    };
    let (frames, devloop) = pipeline(&created, &times)?;
    let shells = if v["write"].as_bool() == Some(true) {
        write(&mut db, &created)?;
        insert(&mut db, &devloop)?;
        stage_shells(
            &od_data.join("projects").join(&ask.project),
            &created.resources,
        )?
    } else {
        fresh_shells(&created.resources)
    };
    Ok(to_json(&created, &ask.project, &frames, &devloop, &shells))
}

// ---------------------------------------------------------------------------------------------
// Before the agent starts: the pipeline frames and devloop rows, the staged device shells
// (server.ts `firePipelineForRun`, plugins/pipeline.ts, strategies/od-next/device-frames.ts)
// ---------------------------------------------------------------------------------------------

/// Text the daemon builds from its contracts package (`tools/parity/od-next-create-golden.mjs`
/// cuts it out of the compiled package): the shells' root, the names it may stage, and the
/// `deck-framework.md` a discovery task stages.
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct FrameAssets {
    frame_root: String,
    managed_files: Vec<String>,
    deck_framework: String,
}

fn frame_assets() -> &'static FrameAssets {
    static ASSETS: std::sync::OnceLock<FrameAssets> = std::sync::OnceLock::new();
    ASSETS.get_or_init(|| {
        serde_json::from_str(include_str!("od_next_create.json"))
            .expect("od_next_create.json is generated by tools/parity/od-next-create-golden.mjs")
    })
}

/// The selected task profile's declared resources as text (`loadOdNextTaskAssetsForSnapshot`),
/// with the deck host protocol a discovery task adds.
pub(crate) fn task_resources(
    plugin: &StrategyPlugin,
    binding: &Js,
) -> Result<Vec<(String, String)>, String> {
    let task_type = binding
        .get("selectedTaskProfile")
        .and_then(|p| text(p, "taskType"))
        .ok_or("a binding without a task profile")?;
    let profile = plugin
        .manifest
        .get("od")
        .and_then(|od| od.get("strategy"))
        .and_then(|s| s.get("assets"))
        .and_then(|a| a.get("taskProfiles"))
        .and_then(Js::as_array)
        .and_then(|list| list.iter().find(|p| text(p, "taskType") == Some(task_type)))
        .ok_or("the task profile is not declared")?;
    // The roster must still be the one the snapshot froze (`loadBundledStrategyPromptAssetsV2`).
    if strategy_binding(plugin, task_type)?.stringify() != binding.stringify() {
        return Err(
            "Bundled strategy prompt content no longer matches the applied snapshot identity."
                .into(),
        );
    }
    let mut out = Vec::new();
    for resource in profile
        .get("resources")
        .and_then(Js::as_array)
        .cloned()
        .unwrap_or_default()
    {
        let path = normalize_asset_path(text(&resource, "path").unwrap_or_default())?;
        let bytes = read_asset(&plugin.root, &path)?;
        let text = String::from_utf8(bytes)
            .map_err(|_| format!("Bundled strategy prompt asset is not valid UTF-8: {path}"))?;
        out.push((path, text));
    }
    if task_type == "discovery" {
        out.push((
            "deck-framework.md".into(),
            frame_assets().deck_framework.clone(),
        ));
    }
    Ok(out)
}

/// `odNextManagedResourceName`.
fn managed_name(path: &str) -> Option<&str> {
    let base = path.rsplit('/').next().unwrap_or_default();
    frame_assets()
        .managed_files
        .iter()
        .any(|f| f == base)
        .then_some(base)
}

/// What staging the shells did: project-relative names staged and left alone, and the control
/// file it wrote (none when the control name is not ours).
#[derive(Debug, Clone, Default)]
pub(crate) struct Staged {
    pub staged: Vec<String>,
    pub skipped: Vec<String>,
    pub files: Vec<(String, String)>,
}

/// `readOwnership`: `None` when the control name is held by something not ours.
fn ownership(root: &Path) -> Option<Vec<(String, String)>> {
    let target = root.join(".od-next-device-frames.json");
    let Ok(meta) = std::fs::symlink_metadata(&target) else {
        return Some(Vec::new());
    };
    if meta.file_type().is_symlink() || !meta.is_file() {
        return None;
    }
    let parsed = Js::parse(&std::fs::read_to_string(&target).ok()?)?;
    if text(&parsed, "schema") != Some("open-design.od-next-device-frames/v1") {
        return None;
    }
    let Some(Js::Obj(files)) = parsed.get("files") else {
        return None;
    };
    let mut out = Vec::new();
    for (name, sha) in files {
        let sha = sha.as_str()?;
        let hex = sha.len() == 64
            && sha
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
        if !frame_assets().managed_files.contains(name) || !hex {
            return None;
        }
        out.push((name.clone(), sha.to_owned()));
    }
    Some(out)
}

/// `materializeOdNextDeviceFrames`: stage the shells into `<cwd>/.od-frames/` without ever
/// replacing a file that is not provably the daemon's own.
pub(crate) fn stage_shells(cwd: &Path, resources: &[(String, String)]) -> Result<Staged, String> {
    let assets = frame_assets();
    let shells: Vec<(&str, &str)> = resources
        .iter()
        .filter_map(|(p, t)| managed_name(p).map(|n| (n, t.as_str())))
        .collect();
    if shells.is_empty() {
        return Ok(Staged::default());
    }
    let root = cwd.join(&assets.frame_root);
    if let Ok(meta) = std::fs::symlink_metadata(&root)
        && (meta.file_type().is_symlink() || !meta.is_dir())
    {
        return Err("Device shell staging root is unsafe.".into());
    }
    std::fs::create_dir_all(&root).map_err(|e| format!("{}: {e}", assets.frame_root))?;
    let managed = |name: &str| format!("{}/{name}", assets.frame_root);
    let Some(previous) = ownership(&root) else {
        let mut skipped: Vec<String> = std::iter::once(managed(".od-next-device-frames.json"))
            .chain(shells.iter().map(|(n, _)| managed(n)))
            .collect();
        skipped.sort();
        return Ok(Staged {
            staged: Vec::new(),
            skipped,
            files: Vec::new(),
        });
    };
    let mut next: Vec<(String, String)> = Vec::new();
    let mut out = Staged::default();
    for (name, text) in &shells {
        let target = root.join(name);
        let recorded = previous
            .iter()
            .find(|(n, _)| n == name)
            .map(|(_, s)| s.as_str());
        if let Ok(meta) = std::fs::symlink_metadata(&target) {
            let current = if recorded.is_none() || meta.file_type().is_symlink() || !meta.is_file()
            {
                None
            } else {
                std::fs::read_to_string(&target).ok()
            };
            if current.is_none_or(|c| Some(sha256_hex(c.as_bytes()).as_str()) != recorded) {
                out.skipped.push(managed(name));
                continue;
            }
        }
        std::fs::write(&target, text).map_err(|e| format!("{}: {e}", managed(name)))?;
        // A name repeated in the roster keeps its first place with its last digest.
        match next.iter_mut().find(|(n, _)| n == name) {
            Some(entry) => entry.1 = sha256_hex(text.as_bytes()),
            None => next.push(((*name).to_owned(), sha256_hex(text.as_bytes()))),
        }
        out.staged.push(managed(name));
        out.files.push((managed(name), (*text).to_owned()));
    }
    for (name, sha) in &previous {
        if next.iter().any(|(n, _)| n == name) || out.skipped.contains(&managed(name)) {
            continue;
        }
        let target = root.join(name);
        let Ok(meta) = std::fs::symlink_metadata(&target) else {
            continue;
        };
        if meta.file_type().is_symlink() || !meta.is_file() {
            continue;
        }
        if std::fs::read_to_string(&target).is_ok_and(|c| sha256_hex(c.as_bytes()) == *sha) {
            let _ = std::fs::remove_file(&target);
        }
    }
    next.sort_by(|a, b| a.0.cmp(&b.0));
    let mut files = Js::obj();
    for (name, sha) in &next {
        files.set(name, Js::Str(sha.clone()));
    }
    let control = format!(
        "{}\n",
        pretty(
            &Js::obj()
                .with("schema", "open-design.od-next-device-frames/v1")
                .with("files", files),
            0
        )
    );
    std::fs::write(root.join(".od-next-device-frames.json"), &control)
        .map_err(|e| format!("the device frame manifest: {e}"))?;
    out.files
        .push((managed(".od-next-device-frames.json"), control));
    out.staged.sort();
    out.skipped.sort();
    Ok(out)
}

/// The shells a project without `.od-frames` gets, and the control file, without writing them.
pub(crate) fn fresh_shells(resources: &[(String, String)]) -> Staged {
    let assets = frame_assets();
    let managed = |name: &str| format!("{}/{name}", assets.frame_root);
    let mut out = Staged::default();
    let mut next: Vec<(String, String)> = Vec::new();
    for (path, text) in resources {
        let Some(name) = managed_name(path) else {
            continue;
        };
        match next.iter_mut().find(|(n, _)| n == name) {
            Some(entry) => entry.1 = sha256_hex(text.as_bytes()),
            None => next.push((name.to_owned(), sha256_hex(text.as_bytes()))),
        }
        out.staged.push(managed(name));
        out.files.push((managed(name), text.clone()));
    }
    if next.is_empty() {
        return out;
    }
    next.sort_by(|a, b| a.0.cmp(&b.0));
    let mut files = Js::obj();
    for (name, sha) in &next {
        files.set(name, Js::Str(sha.clone()));
    }
    let control = format!(
        "{}\n",
        pretty(
            &Js::obj()
                .with("schema", "open-design.od-next-device-frames/v1")
                .with("files", files),
            0
        )
    );
    out.files
        .push((managed(".od-next-device-frames.json"), control));
    out.staged.sort();
    out
}

/// `JSON.stringify(value, null, 2)` for objects of strings.
fn pretty(value: &Js, depth: usize) -> String {
    match value {
        Js::Obj(entries) if !entries.is_empty() => {
            let pad = "  ".repeat(depth + 1);
            let items: Vec<String> = entries
                .iter()
                .map(|(k, v)| {
                    format!(
                        "{pad}{}: {}",
                        Js::Str(k.clone()).stringify(),
                        pretty(v, depth + 1)
                    )
                })
                .collect();
            format!("{{\n{}\n{}}}", items.join(",\n"), "  ".repeat(depth))
        }
        other => other.stringify(),
    }
}

/// One stage's instants: when it started, its devloop row ended and it completed, the row's id,
/// and the journal stamps of the two frames. The daemon takes those stamps a moment after the
/// instants inside the frame, so a replay is given the stamps it observed.
#[derive(Debug, Clone)]
pub(crate) struct StageTimes {
    pub row_id: String,
    pub started_at: f64,
    pub ended_at: f64,
    pub completed_at: f64,
    pub started_stamp: f64,
    pub completed_stamp: f64,
}

/// `runPipeline` for the strategy's pipeline: every stage runs once (no `repeat`), its atoms are
/// the permissive built-in workers (no critique, no tokens yet), so each stage converges at once.
/// The frames (`pipeline_stage_started` / `_completed`, as the run journal keeps them) and the
/// `run_devloop_iterations` rows.
pub(crate) fn pipeline(
    created: &Created,
    times: &[StageTimes],
) -> Result<(Vec<Js>, Vec<Row>), String> {
    let mut frames = Vec::new();
    let mut rows = Vec::new();
    if times.len() != created.stages.len() {
        return Err("one time per pipeline stage".into());
    }
    for (stage, t) in created.stages.iter().zip(times) {
        let run = created.minted.run_id.as_str();
        let snapshot = created.minted.snapshot_id.as_str();
        frames.push(
            Js::obj()
                .with("event", "pipeline_stage_started")
                .with(
                    "data",
                    Js::obj()
                        .with("kind", "pipeline_stage_started")
                        .with("runId", run)
                        .with("snapshotId", snapshot)
                        .with("stageId", stage.as_str())
                        .with("iteration", 0.0)
                        .with("startedAt", t.started_at),
                )
                .with("timestamp", t.started_stamp),
        );
        rows.push(Row {
            table: "run_devloop_iterations",
            columns: vec![
                ("id", Js::Str(t.row_id.clone())),
                ("run_id", Js::from(run)),
                ("stage_id", Js::from(stage.as_str())),
                ("iteration", Js::Num(1.0)),
                ("artifact_diff_summary", Js::Null),
                ("critique_summary", Js::Null),
                ("tokens_used", Js::Null),
                ("ended_at", Js::Num(t.ended_at)),
            ],
        });
        frames.push(
            Js::obj()
                .with("event", "pipeline_stage_completed")
                .with(
                    "data",
                    Js::obj()
                        .with("kind", "pipeline_stage_completed")
                        .with("runId", run)
                        .with("snapshotId", snapshot)
                        .with("stageId", stage.as_str())
                        .with("iteration", 0.0)
                        .with("completedAt", t.completed_at)
                        .with("converged", true),
                )
                .with("timestamp", t.completed_stamp),
        );
    }
    Ok((frames, rows))
}

/// Insert rows in one transaction.
pub(crate) fn insert(db: &mut Connection, rows: &[Row]) -> Result<(), String> {
    let tx = db
        .transaction()
        .map_err(|e| format!("the engine database: {e}"))?;
    for row in rows {
        let names: Vec<&str> = row.columns.iter().map(|(k, _)| *k).collect();
        let marks: Vec<String> = (1..=names.len()).map(|i| format!("?{i}")).collect();
        let sql = format!(
            "INSERT INTO {} ({}) VALUES ({})",
            row.table,
            names.join(", "),
            marks.join(", ")
        );
        let values: Vec<rusqlite::types::Value> =
            row.columns.iter().map(|(_, v)| sql_value(v)).collect();
        tx.execute(&sql, rusqlite::params_from_iter(values))
            .map_err(|e| format!("{}: {e}", row.table))?;
    }
    tx.commit().map_err(|e| format!("the engine database: {e}"))
}
