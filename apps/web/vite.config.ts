import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { odProjectsGuard, odRustRoutes, odServe } from './vite-od';
import { engineRoutes } from './od-app/engine-routes';

// The sample data and the design CSS live in the repo outside apps/web (one source with the canvas).
const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
// SPK_WEB_PORT lets two worktrees run side by side (e.g. 5174); point the harness at it with APP_URL.
const port = Number(process.env.SPK_WEB_PORT || 5173);
// Live mode (`npm run app`): /api is the Rust server, /od/* is OpenDesign's daemon with /od removed.
// The browser's Origin header goes through unchanged, so the daemon still refuses other sites.
// With SPEKIN_ENGINE_ROUTES=rust (OD-B5) the ported reads of /od/* go to the Rust server instead,
// as the same paths: see od-app/engine-routes.ts.
const api = 'http://127.0.0.1:' + (process.env.SPK_API_PORT || 8787);
const od = 'http://127.0.0.1:' + (process.env.SPEKIN_OD_PORT || 8790);
// The daemon runs programs on this computer and binds to loopback only. The proxy must not widen
// that: a request under another name (tailscale serve keeps the tailnet name) or one another proxy
// passed on (X-Forwarded-*) gets a 404.
const fromThisComputer = (headers: Record<string, unknown>) =>
  /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(String(headers.host ?? '')) && !Object.keys(headers).some((h) => h === 'forwarded' || h.startsWith('x-forwarded-'));

// OpenDesign's workspace screens (OD-C1 to OD-C7): in live mode (npm run app) OpenDesign's URLs open its own
// page, built once per OpenDesign commit into node_modules/.cache. Sample mode, the harness and CI are unchanged.
const odOpts = {
  repoRoot: repoRoot.replace(/\/$/, ''),
  webRoot: fileURLToPath(new URL('.', import.meta.url)).replace(/\/$/, ''),
  mark: fileURLToPath(new URL('./od-app/spekin-mark.svg', import.meta.url)),
  // Build cache outside the tracked tree (node_modules/.cache), rebuilt when the OpenDesign commit changes.
  outDir: fileURLToPath(new URL('../../node_modules/.cache/spekin-od-web', import.meta.url)),
  react,
  live: process.env.VITE_SPK_DATA === 'api',
  // D-OD-2 (open): 1 gives OpenDesign's Home "/" and "/projects"; unset keeps Spekin's S27 there.
  home: process.env.SPEKIN_OD_HOME === '1',
};

const engine = engineRoutes(process.env.SPEKIN_ENGINE_ROUTES);
// Not guessable: only odRustRoutes puts it on a URL.
const rustPrefix = '/__spk-rust-' + randomUUID();

export default defineConfig({
  plugins: [react(), odServe(odOpts), odProjectsGuard({ api, od, live: odOpts.live, allowed: fromThisComputer }), odRustRoutes({ api, live: odOpts.live, mode: engine, prefix: rustPrefix, allowed: fromThisComputer })],
  // Tailnet preview (owner): tailscale serve proxies *.ts.net to this loopback-only server.
  server: { host: '127.0.0.1', port, strictPort: true, allowedHosts: ['.ts.net'], fs: { allow: [repoRoot] }, proxy: { [rustPrefix + '/']: { target: api, changeOrigin: true, rewrite: (path) => path.slice(rustPrefix.length), bypass: (req) => (fromThisComputer(req.headers) ? undefined : false) }, '/api': api, '^/od/': { target: od, changeOrigin: true, rewrite: (path) => path.replace(/^\/od/, ''), bypass: (req) => (fromThisComputer(req.headers) ? undefined : false) } } },
  preview: { host: '127.0.0.1', port, strictPort: true, allowedHosts: ['.ts.net'] },
});
