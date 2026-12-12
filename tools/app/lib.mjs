// Configuration for the live-mode launcher. Spekin's own engine stands alone:
// the Rust server on :8787 serves /api over its stores, and the web app talks
// to it through the dev server's /api proxy. There is no external daemon and
// no cloud shim; everything below is about ports, paths and the two processes.
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const LOOPBACK = '127.0.0.1';

// The ports Spekin listens on. The API and the web front; nothing else.
export const DEFAULT_PORTS = Object.freeze({
  SPK_API_PORT: 8787,
  SPK_WEB_PORT: 5173,
});

const PORT_KEYS = ['SPK_API_PORT', 'SPK_WEB_PORT'];

function port(name, fallback) {
  const raw = String(fallback ?? '');
  if (!raw) return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new Error(`${name} must be a port number, got ${raw}`);
  return n;
}

function dataRoot(env, home, root) {
  const raw = env.SPEKIN_DATA;
  if (!raw) return join(home, '.spekin');
  return resolve(root, raw);
}

// Resolve the whole live-mode configuration from the environment and the repo
// layout. Pure: no spawning, no reading files, no network.
export function appConfig(env = {}, home = process.env.HOME, root = process.cwd()) {
  const cfg = {
    apiPort: port('SPK_API_PORT', env.SPK_API_PORT ?? DEFAULT_PORTS.SPK_API_PORT),
    webPort: port('SPK_WEB_PORT', env.SPK_WEB_PORT ?? DEFAULT_PORTS.SPK_WEB_PORT),
    dataRoot: dataRoot(env, home, root),
    toolsDir: join(dirname(fileURLToPath(import.meta.url))),
    repoRoot: resolve(join(dirname(fileURLToPath(import.meta.url)), '..', '..')),
  };
  // Two services may not share a port.
  const seen = new Map();
  for (const key of PORT_KEYS) {
    const p = cfg[key === 'SPK_API_PORT' ? 'apiPort' : 'webPort'];
    if (seen.has(p)) throw new Error(`${key} and ${seen.get(p)} both claim port ${p}`);
    seen.set(p, key);
  }
  return cfg;
}

// Environment for the Rust server. It binds loopback, keeps its data under the
// data root, and knows where the web front lives. It takes no engine URL: there is
// no external engine to hand work to, so it starts runs itself (SPEKIN_ENGINE_RUNS=rust, ADR 0010).
// The inherited shell environment (PATH above all) is preserved so the child can find its tools.
export function serverEnv(env = {}, cfg) {
  return {
    ...env,
    SPEKIN_BIND: `${LOOPBACK}:${cfg.apiPort}`,
    SPEKIN_DATA: cfg.dataRoot,
    SPEKIN_WEB_ORIGIN: `http://${LOOPBACK}:${cfg.webPort}`,
    SPEKIN_ENGINE_RUNS: 'rust',
    // The engine is this same server: its /od/api/* routes answer the engine's paths.
    SPEKIN_OD_URL: `http://${LOOPBACK}:${cfg.apiPort}/od`,
    // The prompt assets runs compose from (engine-assets/opendesign/README.md).
    SPEKIN_OD_ROOT: env.SPEKIN_OD_ROOT || join(cfg.repoRoot, 'engine-assets', 'opendesign'),
  };
}

// Environment for the web front. It runs in api mode (real data through the
// proxy) and is told where this install's tailnet token and people file live,
// so the gate can offer the e-mail and passcode sign-in to other devices.
// The inherited shell environment is preserved the same way as for the server.
export function webEnv(env = {}, cfg) {
  return {
    ...env,
    VITE_SPK_DATA: 'api',
    SPK_WEB_PORT: String(cfg.webPort),
    SPK_API_PORT: String(cfg.apiPort),
    SPEKIN_TAILNET_TOKEN_FILE: join(cfg.dataRoot, 'tailnet-token'),
    SPEKIN_PEOPLE_FILE: join(cfg.dataRoot, 'people.json'),
  };
}
