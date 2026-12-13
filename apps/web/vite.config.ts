import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { frontFromEnv, fromThisComputer, tailnetPlugin } from './gateway/tailnet-gate';

// The sample data and the design CSS live in the repo outside apps/web (one source with the canvas).
const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
// SPK_WEB_PORT lets two worktrees run side by side (e.g. 5174); point the harness at it with APP_URL.
const port = Number(process.env.SPK_WEB_PORT || 5173);
// Live mode (`npm run app`): /api and /od both reach the Rust server (crates/spekin-server), which
// answers /od/api/* itself (ADR 0010); the path goes through unchanged.
// The browser's Origin header goes through unchanged, so the server still refuses other sites.
const api = 'http://127.0.0.1:' + (process.env.SPK_API_PORT || 8787);

// The server runs programs on this computer and binds to loopback only. The proxy must not widen
// that: it serves a request from this computer, or one the tailnet gate (gateway/tailnet-gate.ts,
// D-TAIL-1) let in with this install's token and made local. Anything else gets a 404 here, which in
// live mode the gate never lets it reach.
const local = (req: { headers: Record<string, unknown> }) => (fromThisComputer(req.headers) ? undefined : false);

// The VPS (spekin.yraveragehub.io): Google sign-in by oauth2-proxy in front; see docs/handoff/vps-deploy.md.
const front = frontFromEnv(process.env);
const hosts = ['.ts.net', ...(front ? [front.host] : [])];

export default defineConfig({
  plugins: [tailnetPlugin({ live: process.env.VITE_SPK_DATA === 'api', tokenFile: process.env.SPEKIN_TAILNET_TOKEN_FILE, peopleFile: process.env.SPEKIN_PEOPLE_FILE, webPort: port, front }), react()],
  // Tailnet (owner): tailscale serve proxies *.ts.net to this loopback-only server. Sample mode shows
  // the sample app there; /api and /od answer this computer only. Live mode asks for the token first.
  server: { host: '127.0.0.1', port, strictPort: true, allowedHosts: hosts, fs: { allow: [repoRoot], deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', 'tailnet-token*'] }, proxy: { '/api': { target: api, bypass: local }, '^/od/': { target: api, bypass: local } } },
  // `npm run app -- --prod` (the live address, audit F-05) serves the built bundle here with the same proxy.
  preview: { host: '127.0.0.1', port, strictPort: true, allowedHosts: hosts, proxy: { '/api': { target: api, bypass: local }, '^/od/': { target: api, bypass: local } } },
});