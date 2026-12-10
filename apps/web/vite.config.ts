import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { odProjectsGuard, odRebrandResponses, odRustRoutes, odServe } from './vite-od';
import { engineRoutes } from './od-app/engine-routes';
import { engineRuns } from './od-app/run-starts';
import { frontFromEnv, fromThisComputer, tailnetPlugin } from './od-app/tailnet-gate';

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
// that: it serves a request from this computer, or one the tailnet gate (od-app/tailnet-gate.ts,
// OD-A11) let in with this install's token and made local. Anything else gets a 404 here, which in
// live mode the gate never lets it reach.
const local = (req: { headers: Record<string, unknown> }) => (fromThisComputer(req.headers) ? undefined : false);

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
  // D-OD-2 (decided, option a; card OD-C14): OpenDesign's Home takes "/" and "/projects" in live mode and
  // Spekin's S27 moves to "/spekin". SPEKIN_OD_HOME=0 keeps the old layout (S27 on "/").
  home: process.env.SPEKIN_OD_HOME !== '0',
};

// The VPS (spekin.yraveragehub.io): Google sign-in by oauth2-proxy in front; see docs/handoff/vps-deploy.md.
const front = frontFromEnv(process.env);
const hosts = ['.ts.net', ...(front ? [front.host] : [])];

const engine = engineRoutes(process.env.SPEKIN_ENGINE_ROUTES);
// OD-B9: who starts a run (od-app/run-starts.ts); "rust" needs SPEKIN_ENGINE_ROUTES=rust (tools/app/lib.mjs checks).
const runs = engineRuns(process.env.SPEKIN_ENGINE_RUNS);
// Not guessable: only odRustRoutes puts it on a URL.
const rustPrefix = '/__spk-rust-' + randomUUID();

export default defineConfig({
  // Tells Spekin's router whether OpenDesign owns "/" (live mode only), so S27 knows its own address.
  define: { 'import.meta.env.VITE_SPK_OD_HOME': JSON.stringify(odOpts.live && odOpts.home ? '1' : '0') },
  plugins: [tailnetPlugin({ live: odOpts.live, tokenFile: process.env.SPEKIN_TAILNET_TOKEN_FILE, peopleFile: process.env.SPEKIN_PEOPLE_FILE, webPort: port, front }), react(), odServe(odOpts), odRebrandResponses({ live: odOpts.live, allowed: fromThisComputer }), odProjectsGuard({ api, od, live: odOpts.live, allowed: fromThisComputer }), odRustRoutes({ api, od, live: odOpts.live, mode: engine, runs, prefix: rustPrefix, allowed: fromThisComputer })],
  // Tailnet (owner): tailscale serve proxies *.ts.net to this loopback-only server. Sample mode shows
  // the sample app there; /api and /od answer this computer only. Live mode asks for the token first.
  server: { host: '127.0.0.1', port, strictPort: true, allowedHosts: hosts, fs: { allow: [repoRoot], deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', 'tailnet-token*'] }, proxy: { [rustPrefix + '/']: { target: api, changeOrigin: true, rewrite: (path) => path.slice(rustPrefix.length), bypass: local }, '/api': { target: api, bypass: local }, '^/od/': { target: od, changeOrigin: true, rewrite: (path) => path.replace(/^\/od/, ''), bypass: local } } },
  preview: { host: '127.0.0.1', port, strictPort: true, allowedHosts: hosts },
});
