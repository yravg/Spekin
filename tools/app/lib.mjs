// Live mode (`npm run app`, card OD-A1): the pure parts of tools/app/run.mjs, so they can be tested.
import { isAbsolute, join, resolve } from 'node:path';

export const LOOPBACK = '127.0.0.1';
const DEFAULT_PORTS = { SPEKIN_OD_PORT: 8790, SPK_API_PORT: 8787, SPK_WEB_PORT: 5173 };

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
  const ports = [odPort, apiPort, webPort];
  const twice = ports.find((p, i) => ports.indexOf(p) !== i);
  if (twice !== undefined) throw new Error('port ' + twice + ' is set for two services; SPEKIN_OD_PORT, SPK_API_PORT and SPK_WEB_PORT must differ');
  const data = env.SPEKIN_DATA ? (isAbsolute(env.SPEKIN_DATA) ? env.SPEKIN_DATA : resolve(root, env.SPEKIN_DATA)) : join(home, '.spekin');
  return { root, odDir: join(root, 'vendor', 'open-design'), data, odDataDir: join(data, 'od'), odPort, apiPort, webPort };
}

export function daemonEnv(base, cfg) {
  const env = Object.fromEntries(Object.entries(base).filter(([k]) => !TELEMETRY_ENV.test(k)));
  return {
    ...env,
    OD_DATA_DIR: cfg.odDataDir,
    OD_PORT: String(cfg.odPort),
    OD_BIND_HOST: LOOPBACK,
    // The daemon refuses a browser Origin it does not know; the web app calls it through the vite proxy.
    OD_WEB_PORT: String(cfg.webPort),
    OPEN_DESIGN_VELA_TELEMETRY: '0',
    OD_NEXT_TASK_OBSERVABILITY_MODE: 'off',
  };
}

/** The daemon's app-config.json with telemetry off, or null when the file already states a choice. */
export function withTelemetryOff(config) {
  if (config && config.telemetry !== undefined) return null;
  return { ...config, telemetry: { ...TELEMETRY_OFF } };
}

export function serverEnv(base, cfg) {
  // SPEKIN_DATA is absolute here: the server keeps real projects in `projects/` beside the daemon's `od/`.
  return { ...base, SPEKIN_BIND: LOOPBACK + ':' + cfg.apiPort, SPEKIN_WEB_ORIGIN: 'http://' + LOOPBACK + ':' + cfg.webPort, SPEKIN_DATA: cfg.data };
}

export function webEnv(base, cfg) {
  const env = { ...base };
  // The live app reaches both back ends through the dev proxy, never directly.
  delete env.VITE_API_BASE;
  return { ...env, VITE_SPK_DATA: 'api', SPK_WEB_PORT: String(cfg.webPort), SPK_API_PORT: String(cfg.apiPort), SPEKIN_OD_PORT: String(cfg.odPort) };
}

/** `stamp` is what the last build recorded: the submodule commit and the Node ABI (native modules). */
export function needsBuild(stamp, now, built) {
  return !built || !stamp || stamp.commit !== now.commit || stamp.abi !== now.abi;
}
