// Live mode (`npm run app`, card OD-A1): the pure parts of tools/app/run.mjs, so they can be tested.
import { isAbsolute, join, resolve } from 'node:path';
import { tailnetTokenFile } from './tailnet.mjs';

export const LOOPBACK = '127.0.0.1';
// OD-B5: who answers the ported reads of the engine's API in live mode (apps/web/od-app/engine-routes.ts):
// "rust" sends them to Spekin's server, "daemon" (the fallback) leaves everything with OpenDesign.
export const DEFAULT_ENGINE_ROUTES = 'rust';
const DEFAULT_PORTS = { SPEKIN_OD_PORT: 8790, SPK_API_PORT: 8787, SPK_WEB_PORT: 5173, SPEKIN_CLOUD_PORT: 8791 };

// Card OD-C8: OpenDesign reaches its cloud (open-design.ai, Vela/AMR) through the vela CLI named by
// VELA_BIN and a few endpoint variables (docs/research/opendesign-cloud-protocol.md, section 1).
// None of them may come in from the shell: live mode sets its own, pointing at Spekin cloud.
const CLOUD_ENV = /^(VELA_.*|AMR_HOME|OD_VELA_WEB_URLS?|OPEN_DESIGN_AMR_.*|OD_COLLAB_CLOUD_URL|OD_WORKSPACE_CONTEXT_SOURCE)$/;
// SPEKIN_CLOUD=off: no VELA_BIN, so the daemon answers vela/status with 503 amr-runtime-unavailable.
// It would still find a real vela on PATH; this loopback discard port gives that one nowhere to go.
const CLOUD_OFF_API = 'http://' + LOOPBACK + ':9';

// OpenDesign's daemon sends nothing home from Spekin (docs/research/opendesign-copy-audit.md, B4:
// "Spekin keeps telemetry off by default"). A fresh OpenDesign install turns metrics and content ON,
// and it picks up an AMR sign-in from the home folder, so both the environment and the saved config
// say off.
const TELEMETRY_OFF = { metrics: false, content: false, artifactManifest: false };
const TELEMETRY_ENV = /^(OPEN_DESIGN_TELEMETRY_RELAY_URL|OPEN_DESIGN_OBJECT_RELAY_URL|LANGFUSE_.*|POSTHOG_.*)$/;

function port(env, name) {
  const raw = env[name];
  if (raw === undefined || raw === '') return DEFAULT_PORTS[name];
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new Error(name + ' must be a port number (1 to 65535), not "' + raw + '"');
  return n;
}

/** Ports and folders for one run. SPEKIN_DATA is Spekin's data root; the daemon keeps `od/` inside it. */
export function appConfig(env, home, root) {
  const odPort = port(env, 'SPEKIN_OD_PORT');
  const apiPort = port(env, 'SPK_API_PORT');
  const webPort = port(env, 'SPK_WEB_PORT');
  const cloud = env.SPEKIN_CLOUD !== 'off';
  const cloudPort = cloud ? port(env, 'SPEKIN_CLOUD_PORT') : null;
  const ports = [odPort, apiPort, webPort, ...(cloud ? [cloudPort] : [])];
  const twice = ports.find((p, i) => ports.indexOf(p) !== i);
  if (twice !== undefined) throw new Error('port ' + twice + ' is set for two services; SPEKIN_OD_PORT, SPK_API_PORT and SPK_WEB_PORT (and SPEKIN_CLOUD_PORT) must differ');
  const engineRoutes = env.SPEKIN_ENGINE_ROUTES || DEFAULT_ENGINE_ROUTES;
  if (engineRoutes !== 'daemon' && engineRoutes !== 'rust') throw new Error('SPEKIN_ENGINE_ROUTES must be "daemon" or "rust", not "' + engineRoutes + '"');
  // OD-B9: who starts a run. "rust" needs the Rust routes too (a Rust run's status, events and stop go there).
  const engineRuns = env.SPEKIN_ENGINE_RUNS || 'daemon';
  if (engineRuns !== 'daemon' && engineRuns !== 'rust') throw new Error('SPEKIN_ENGINE_RUNS must be "daemon" or "rust", not "' + engineRuns + '"');
  if (engineRuns === 'rust' && engineRoutes !== 'rust') throw new Error('SPEKIN_ENGINE_RUNS=rust needs SPEKIN_ENGINE_ROUTES=rust');
  const data = env.SPEKIN_DATA ? (isAbsolute(env.SPEKIN_DATA) ? env.SPEKIN_DATA : resolve(root, env.SPEKIN_DATA)) : join(home, '.spekin');
  const target = env.CARGO_TARGET_DIR ? (isAbsolute(env.CARGO_TARGET_DIR) ? env.CARGO_TARGET_DIR : resolve(root, env.CARGO_TARGET_DIR)) : join(root, 'target');
  return {
    root,
    odDir: join(root, 'vendor', 'open-design'),
    data,
    odDataDir: join(data, 'od'),
    odPort,
    apiPort,
    webPort,
    cloud,
    cloudPort,
    engineRoutes,
    engineRuns,
    cloudDataDir: join(data, 'cloud'),
    velaBin: join(target, 'debug', process.platform === 'win32' ? 'spekin-vela.exe' : 'spekin-vela'),
  };
}

/** The shell's environment without cloud settings, plus Spekin's own. Both engines look here. */
function withSpekinCloud(base, cfg) {
  const env = Object.fromEntries(Object.entries(base).filter(([k]) => !CLOUD_ENV.test(k)));
  const cloudUrl = cfg.cloud ? 'http://' + LOOPBACK + ':' + cfg.cloudPort : null;
  return {
    ...env,
    // The vela CLI keeps its sign-in here; OpenDesign would otherwise read ~/.amr.
    AMR_HOME: join(cfg.cloudDataDir, 'amr'),
    ...(cloudUrl
      ? { VELA_BIN: cfg.velaBin, VELA_API_URL: cloudUrl, OD_VELA_WEB_URL: cloudUrl }
      : { VELA_API_URL: CLOUD_OFF_API }),
  };
}

export function daemonEnv(base, cfg) {
  const env = Object.fromEntries(Object.entries(base).filter(([k]) => !TELEMETRY_ENV.test(k)));
  return {
    ...withSpekinCloud(env, cfg),
    OD_DATA_DIR: cfg.odDataDir,
    OD_PORT: String(cfg.odPort),
    OD_BIND_HOST: LOOPBACK,
    // The daemon refuses a browser Origin it does not know; the web app calls it through the vite proxy.
    OD_WEB_PORT: String(cfg.webPort),
    OPEN_DESIGN_VELA_TELEMETRY: '0',
    OD_NEXT_TASK_OBSERVABILITY_MODE: 'off',
    // OD-B9: Rust writes the legacy run, so with SPEKIN_ENGINE_RUNS=rust the daemon composes legacy runs too
    // and both servers start a run the same way. OD-B11: a rollout set in the shell is kept (and reaches the
    // server too, which then leaves every start the rollout takes to the daemon).
    ...(cfg.engineRuns === 'rust' ? { OD_NEXT_STRATEGY_ROLLOUT: rolloutFor(base) } : {}),
  };
}

/** The daemon's app-config.json with telemetry off, or null when the file already states a choice. */
export function withTelemetryOff(config) {
  if (config && config.telemetry !== undefined) return null;
  return { ...config, telemetry: { ...TELEMETRY_OFF } };
}

/** Spekin cloud (crates/spekin-cloud) on loopback, or null when SPEKIN_CLOUD=off. */
export function cloudEnv(base, cfg) {
  if (!cfg.cloud) return null;
  const url = 'http://' + LOOPBACK + ':' + cfg.cloudPort;
  return { ...base, SPEKIN_CLOUD_BIND: LOOPBACK + ':' + cfg.cloudPort, SPEKIN_CLOUD_PUBLIC_URL: url, SPEKIN_CLOUD_DATA: cfg.cloudDataDir };
}

export function serverEnv(base, cfg, odStartedAt) {
  // OD-B8: a run that ended before this engine started is read from disk by the engine too. Only the
  // launcher that starts both knows the time, so none comes in from the shell.
  const shell = Object.fromEntries(Object.entries(base).filter(([name]) => name !== 'SPEKIN_OD_STARTED_AT'));
  const started = odStartedAt === undefined ? {} : { SPEKIN_OD_STARTED_AT: String(odStartedAt) };
  // SPEKIN_DATA is absolute here: the server keeps real projects in `projects/` beside the daemon's `od/`.
  // OD-B5: the server also lists agents, so it finds the cloud's as the daemon does.
  return { ...withSpekinCloud(shell, cfg), ...started, SPEKIN_BIND: LOOPBACK + ':' + cfg.apiPort, SPEKIN_WEB_ORIGIN: 'http://' + LOOPBACK + ':' + cfg.webPort, SPEKIN_DATA: cfg.data, SPEKIN_OD_URL: 'http://' + LOOPBACK + ':' + cfg.odPort, ...runsEnv(cfg, shell) };
}

/**
 * OD-B9: the Rust server starts runs only when told to, and then needs the engine's install for its skills folders.
 * OD-B10: it is told the engine's OD Next rollout is off (daemonEnv sets it), so it composes the legacy prompt the engine would.
 * OD-B11: or the rollout the shell set, the same one the engine gets.
 */
function runsEnv(cfg, shell = {}) {
  return cfg.engineRuns === 'rust' ? { SPEKIN_ENGINE_RUNS: 'rust', SPEKIN_OD_ROOT: cfg.odDir, OD_NEXT_STRATEGY_ROLLOUT: rolloutFor(shell) } : { SPEKIN_ENGINE_RUNS: 'daemon' };
}

/**
 * OD-B11: with SPEKIN_ENGINE_RUNS=rust the engine's OD Next rollout is turned off, because Rust starts only
 * legacy runs (the OD Next run is not ported; its bundle is, runs/prompt/od_next.rs). A rollout the shell
 * sets is kept: then Rust leaves every start the rollout takes to the daemon.
 */
function rolloutFor(env) {
  return env.OD_NEXT_STRATEGY_ROLLOUT || 'off';
}

export function webEnv(base, cfg) {
  const env = { ...base };
  // The live app reaches both back ends through the dev proxy, never directly.
  delete env.VITE_API_BASE;
  // OD-A11: the web server asks other devices for this install's token.
  return { ...env, SPEKIN_TAILNET_TOKEN_FILE: tailnetTokenFile(cfg.data), VITE_SPK_DATA: 'api', SPK_WEB_PORT: String(cfg.webPort), SPK_API_PORT: String(cfg.apiPort), SPEKIN_OD_PORT: String(cfg.odPort), SPEKIN_ENGINE_ROUTES: cfg.engineRoutes, SPEKIN_ENGINE_RUNS: cfg.engineRuns };
}

/** `stamp` is what the last build recorded: the submodule commit and the Node ABI (native modules). */
export function needsBuild(stamp, now, built) {
  return !built || !stamp || stamp.commit !== now.commit || stamp.abi !== now.abi;
}
