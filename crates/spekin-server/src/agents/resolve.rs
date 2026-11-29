//! Which file is an agent's CLI: the `*_BIN` override, else the first match on PATH and in the
//! user's toolchain folders, else (Codex) the desktop app. Reads the disk; starts nothing.
//! POSIX only: the engine's Windows rules are not ported.

use std::cmp::Ordering;
use std::os::unix::fs::PermissionsExt;
use std::path::{Component, Path, PathBuf};

use super::defs::AgentDef;
use super::host::{AgentEnv, AgentHost};

#[derive(Debug, Clone)]
pub(crate) struct Launch {
    /// The file detection reports.
    pub selected: PathBuf,
    /// The file the probes run: Codex's native binary when the selected one is its wrapper.
    pub program: PathBuf,
    pub path_prepend: Vec<PathBuf>,
}

/// `.`, `..` and doubled slashes removed, without reading the disk.
fn tidy(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for part in path.components() {
        match part {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            other => out.push(other),
        }
    }
    out
}

fn non_blank(value: Option<&str>) -> Option<&str> {
    value.map(str::trim).filter(|v| !v.is_empty())
}

/// An absolute or `~` folder named by a variable.
fn user_folder(raw: Option<&str>, home: &Path) -> Option<PathBuf> {
    let value = non_blank(raw)?;
    if value == "~" {
        return Some(home.to_owned());
    }
    if let Some(rest) = value.strip_prefix("~/") {
        return Some(home.join(rest));
    }
    Path::new(value).is_absolute().then(|| PathBuf::from(value))
}

/// `OD_AGENT_HOME` replaces the home searched, and keeps the search inside it.
fn detection_home(host: &AgentHost) -> (PathBuf, bool) {
    match host.var("OD_AGENT_HOME").filter(|v| !v.is_empty()) {
        Some(home) => (PathBuf::from(home), true),
        None => (host.home(), false),
    }
}

/// `v1.2.3` folders newest first, other names after them in name order.
fn by_version(left: &str, right: &str) -> Ordering {
    fn parts(name: &str) -> Option<[u64; 3]> {
        let mut numbers = name.strip_prefix('v').unwrap_or(name).split('.');
        let mut next = || numbers.next()?.parse().ok();
        let found = [next()?, next()?, next()?];
        numbers.next().is_none().then_some(found)
    }
    match (parts(left), parts(right)) {
        (Some(l), Some(r)) => r.cmp(&l),
        (Some(_), None) => Ordering::Less,
        (None, Some(_)) => Ordering::Greater,
        (None, None) => left.cmp(right),
    }
}

/// `<root>/<version>/<tail>` for every version folder that has it.
fn version_dirs(root: &Path, tail: &str) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(root) else {
        return Vec::new();
    };
    let mut names: Vec<String> = entries
        .filter_map(Result::ok)
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir() || t.is_symlink()))
        .filter_map(|e| e.file_name().into_string().ok())
        .collect();
    names.sort_by(|a, b| by_version(a, b));
    names
        .iter()
        .map(|name| root.join(name).join(tail))
        .filter(|dir| dir.exists())
        .collect()
}

/// Where users install CLIs, searched beside PATH (a desktop app often starts with a short PATH).
pub(crate) fn toolchain_dirs(host: &AgentHost) -> Vec<PathBuf> {
    let (home, sandboxed) = detection_home(host);
    // Under the override, no variable of the real computer may widen the search.
    let var = |key: &str| if sandboxed { None } else { host.var(key) };
    let mut dirs = Vec::new();
    if let Some(vite_plus) = user_folder(var("VP_HOME"), &home) {
        dirs.push(vite_plus.join("bin"));
    }
    let prefix = var("NPM_CONFIG_PREFIX").or_else(|| var("npm_config_prefix"));
    if let Some(prefix) = non_blank(prefix) {
        dirs.push(tidy(&Path::new(prefix).join("bin")));
    }
    for relative in [
        ".local/bin",
        ".vite-plus/bin",
        ".kimi-code/bin",
        ".opencode/bin",
        ".grok/bin",
        ".bun/bin",
        ".volta/bin",
        ".asdf/shims",
        "Library/pnpm",
        ".cargo/bin",
        ".npm-global/bin",
        ".npm-packages/bin",
        ".deno/bin",
        "go/bin",
        ".pyenv/shims",
    ] {
        dirs.push(home.join(relative));
    }
    let mise_override = user_folder(var("MISE_DATA_DIR"), &home);
    let mise = mise_override
        .clone()
        .unwrap_or_else(|| home.join(".local/share/mise"));
    dirs.push(mise.join("shims"));
    if mise_override.is_none() {
        dirs.push(home.join(".mise/shims"));
    }
    dirs.push(home.join(".nix-profile/bin"));
    if !sandboxed {
        for system in [
            "/opt/homebrew/bin",
            "/usr/local/bin",
            "/run/current-system/sw/bin",
            "/nix/var/nix/profiles/default/bin",
        ] {
            dirs.push(PathBuf::from(system));
        }
    }
    let installs = mise.join("installs");
    dirs.extend(version_dirs(&installs.join("npm-openai-codex"), "bin"));
    for (root, tail) in [
        (installs.join("node"), "bin"),
        (home.join(".nvm/versions/node"), "bin"),
        (
            home.join(".local/share/fnm/node-versions"),
            "installation/bin",
        ),
        (home.join(".fnm/node-versions"), "installation/bin"),
    ] {
        dirs.extend(version_dirs(&root, tail));
    }
    dirs
}

fn unique(dirs: impl IntoIterator<Item = PathBuf>) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = Vec::new();
    for dir in dirs {
        if !dir.as_os_str().is_empty() && !out.contains(&dir) {
            out.push(dir);
        }
    }
    out
}

/// Every folder searched, in order: PATH, then the toolchain folders.
pub(crate) fn search_dirs(host: &AgentHost) -> Vec<PathBuf> {
    let path = host.var("PATH").unwrap_or_default();
    unique(
        path.split(':')
            .map(PathBuf::from)
            .chain(toolchain_dirs(host)),
    )
}

/// Every file of this name on the search path. A match need not run: only a probe can tell.
fn all_on_path(dirs: &[PathBuf], bin: &str) -> Vec<PathBuf> {
    unique(
        dirs.iter()
            .map(|dir| tidy(&dir.join(bin)))
            .filter(|f| f.exists()),
    )
}

fn is_executable(path: &Path) -> bool {
    path.metadata()
        .is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
}

/// A path the user named: absolute (or `~`), a file, executable.
fn named_executable(host: &AgentHost, raw: Option<&str>) -> Option<PathBuf> {
    let path = PathBuf::from(host.expand_home(non_blank(raw)?));
    (path.is_absolute() && is_executable(&path)).then_some(path)
}

/// The OpenCode that serves `byok-opencode`: named by a variable, shipped beside the selected
/// `vela`, or on the search path.
pub(crate) fn amr_opencode(
    host: &AgentHost,
    configured: &AgentEnv,
    dirs: &[PathBuf],
) -> Option<PathBuf> {
    let var = |key: &str| {
        configured
            .get(key)
            .map(String::as_str)
            .or_else(|| host.var(key))
    };
    if let Some(named) = named_executable(host, var("VELA_OPENCODE_BIN")) {
        return Some(named);
    }
    let beside = named_executable(host, var("VELA_BIN"))
        .and_then(|vela| Some(vela.parent()?.join("libexec/opencode/opencode")))
        .filter(|path| is_executable(path));
    beside.or_else(|| {
        ["opencode-cli", "opencode"]
            .iter()
            .find_map(|bin| all_on_path(dirs, bin).into_iter().next())
    })
}

/// The Codex desktop app carries the CLI inside it and does not put it on PATH.
fn codex_app(host: &AgentHost) -> Option<PathBuf> {
    if !cfg!(target_os = "macos") {
        return None;
    }
    let (home, sandboxed) = detection_home(host);
    const INSIDE: &str = "Codex.app/Contents/Resources/codex";
    let system = (!sandboxed).then(|| Path::new("/Applications").join(INSIDE));
    system
        .into_iter()
        .chain([home.join("Applications").join(INSIDE)])
        .find(|path| is_executable(path))
}

/// The package names Node uses for this computer: (`darwin-arm64`, `aarch64-apple-darwin`).
fn codex_platform() -> (&'static str, &'static str) {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("macos", "aarch64") => ("darwin-arm64", "aarch64-apple-darwin"),
        ("macos", _) => ("darwin-x64", "x86_64-apple-darwin"),
        (_, "aarch64") => ("linux-arm64", "aarch64-unknown-linux-musl"),
        _ => ("linux-x64", "x86_64-unknown-linux-musl"),
    }
}

/// The native binary behind an npm `codex` wrapper (the wrapper needs `node` on PATH).
fn codex_native(wrapper: &Path) -> Option<(PathBuf, Option<PathBuf>)> {
    let (suffix, triple) = codex_platform();
    let seeds = [
        Some(wrapper.to_owned()),
        std::fs::canonicalize(wrapper).ok(),
    ];
    let roots = unique(
        seeds
            .into_iter()
            .flatten()
            .flat_map(|seed| {
                seed.ancestors()
                    .skip(1)
                    .map(Path::to_owned)
                    .collect::<Vec<_>>()
            })
            .filter(|root| root.parent().is_some()),
    );
    for root in roots {
        let scoped = root.join("node_modules/@openai");
        let mut packages = vec![scoped.join(format!("codex-{suffix}"))];
        if let Ok(entries) = std::fs::read_dir(&scoped) {
            packages.extend(
                entries
                    .filter_map(Result::ok)
                    .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
                    .filter(|e| e.file_name().to_string_lossy().starts_with("codex-"))
                    .map(|e| e.path()),
            );
        }
        for package in unique(packages) {
            let vendor = package.join("vendor").join(triple);
            let found = [
                vendor.join("codex/codex"),
                package.join("codex"),
                package.join("bin/codex"),
                package.join("vendor/codex"),
            ]
            .into_iter()
            .find(|candidate| is_executable(candidate));
            if let Some(found) = found {
                let helpers = vendor.join("path");
                return Some((found, helpers.is_dir().then_some(helpers)));
            }
        }
    }
    None
}

/// The CLI detection would run for `def`. `skip` holds PATH matches a probe proved unusable;
/// overrides are deliberate choices and are never skipped.
pub(crate) fn launch(
    host: &AgentHost,
    def: &AgentDef,
    configured: &AgentEnv,
    dirs: &[PathBuf],
    skip: &[PathBuf],
) -> Option<Launch> {
    let named = def.bin_env_key.as_deref().and_then(|key| {
        let raw = configured
            .get(key)
            .map(String::as_str)
            .or_else(|| host.var(key));
        named_executable(host, raw)
    });
    let built_in = || {
        (def.id == "byok-opencode")
            .then(|| amr_opencode(host, configured, dirs))
            .flatten()
    };
    let on_path = || {
        let mut found = unique(
            std::iter::once(&def.bin)
                .chain(&def.fallback_bins)
                .flat_map(|bin| all_on_path(dirs, bin)),
        );
        found.retain(|path| !skip.contains(path));
        if def.id == "copilot" {
            // The copy the VS Code extension unpacks only installs Copilot: try it last.
            found.sort_by_key(|path| {
                path.to_string_lossy()
                    .to_lowercase()
                    .contains("/code/user/globalstorage/github.copilot-chat/copilotcli/")
            });
        }
        found.into_iter().next()
    };
    let app = || (def.id == "codex").then(|| codex_app(host)).flatten();
    let selected = named.or_else(built_in).or_else(on_path).or_else(app)?;
    let mut path_prepend: Vec<PathBuf> = selected
        .parent()
        .filter(|_| selected.is_absolute())
        .map(Path::to_owned)
        .into_iter()
        .collect();
    let mut program = selected.clone();
    if def.id == "codex"
        && let Some((native, helpers)) = codex_native(&selected)
    {
        program = native;
        path_prepend.extend(helpers);
    }
    Some(Launch {
        selected,
        program,
        path_prepend,
    })
}
