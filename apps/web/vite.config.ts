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
// D-TAIL-1, S62) let in for a signed-in person and made local. Anything else gets a 404 here, which in
// live mode the gate never lets it reach.
const local = (req: { headers: Record<string, unknown> }) => (fromThisComputer(req.headers) ? undefined : false);

// The VPS (spekin.yraveragehub.io): Google sign-in by oauth2-proxy in front; see docs/handoff/vps-deploy.md.
const front = frontFromEnv(process.env);
const hosts = ['.ts.net', ...(front ? [front.host] : [])];

export default defineConfig({
  plugins: [tailnetPlugin({ live: process.env.VITE_SPK_DATA === 'api', apiPort: Number(process.env.SPK_API_PORT || 8787), webPort: port, front }), react()],
  // Tailnet (owner): tailscale serve proxies *.ts.net to this loopback-only server. Sample mode shows
  // the sample app there; /api and /od answer this computer only. Live mode asks for the token first.
  server: { host: '127.0.0.1', port, strictPort: true, allowedHosts: hosts, fs: { allow: [repoRoot], deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', 'tailnet-token*'] }, proxy: { '/api': { target: api, bypass: local }, '^/od/': { target: api, bypass: local } } },
  // Strictly acyclic tier-based chunking (< 500 kB per chunk, zero circular chunk edges) paired with
  // React.lazy route/screen splitting for Enterprise (S81-S84), Living Vision (S90-S93), and Canvas screens.
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/')) {
            return 'vendor';
          }
          if (
            id.includes('/fixtures/') ||
            id.includes('/packages/sample/') ||
            id.includes('/packages/contracts/') ||
            id.includes('/src/data/') ||
            id.includes('/src/state/') ||
            id.includes('/src/capture/') ||
            id.includes('/src/ui/') ||
            id.includes('/src/linked/linked-helpers') ||
            id.includes('/src/planning/Markdown') ||
            id.includes('/src/planning/live-prompts') ||
            id.includes('/src/style/style-prompts') ||
            id.includes('/src/projects/IntakeIcon') ||
            id.includes('/src/home-path') ||
            id.includes('/src/fonts') ||
            id.includes('/src/auth/scope') ||
            id.includes('/src/auth/session') ||
            id.includes('/src/shell/ChatPanel') ||
            id.includes('/src/shell/LiveChatParts') ||
            id.includes('/src/shell/ArtifactTabs') ||
            id.includes('/src/shell/Inspector') ||
            id.includes('/src/shell/ViewSwitch') ||
            id.includes('/src/shell/MiniDashboard') ||
            id.includes('/src/shell/StageBar') ||
            id.includes('/src/shell/NotFound') ||
            id.includes('/src/shell/chat-scope') ||
            id.includes('/src/shell/designPath') ||
            id.includes('/src/shell/demo-design') ||
            id.includes('/src/shell/demo-words') ||
            id.includes('/src/shell/primitives') ||
            id.includes('/src/shell/useOutsideDismiss')
          ) {
            return 'foundation';
          }
          // Leave React.lazy dynamic modules to Rollup's natural dynamic chunk splitter
          if (
            id.includes('/src/enterprise/') ||
            id.includes('/src/vision/') ||
            id.includes('/src/canvas/FramesCanvasWorkArea') ||
            id.includes('/src/stage-layout/LinkedCanvasBoard') ||
            id.includes('/src/stage-layout/parse-board-html')
          ) {
            return undefined;
          }
          if (
            id.includes('/src/delivery/') ||
            id.includes('/src/export/') ||
            id.includes('/src/tickets/') ||
            id.includes('/src/spec/') ||
            id.includes('/src/records/') ||
            id.includes('/src/inbox/') ||
            id.includes('/src/interview/') ||
            id.includes('/src/enhance/') ||
            id.includes('/src/genui/') ||
            id.includes('/src/canvas/CanvasStepWorkArea') ||
            id.includes('/src/shell/LiveDesign.') ||
            id.includes('/src/mobile/LiveMobileDesign')
          ) {
            return 'workareas-spec-delivery';
          }
          if (
            id.includes('/src/review/') ||
            id.includes('/src/models/') ||
            id.includes('/src/skills/') ||
            id.includes('/src/organise/') ||
            id.includes('/src/shell/DesignWorkArea') ||
            id.includes('/src/style/') ||
            id.includes('/src/intake/') ||
            id.includes('/src/design-system/')
          ) {
            return 'workareas-design-review';
          }
          return undefined;
        },
      },
    },
  },
  // `npm run app -- --prod` (the live address, audit F-05) serves the built bundle here with the same proxy.
  preview: { host: '127.0.0.1', port, strictPort: true, allowedHosts: hosts, proxy: { '/api': { target: api, bypass: local }, '^/od/': { target: api, bypass: local } } },
});