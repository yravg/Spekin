// OpenDesign's own workspace screens, mounted unchanged in Spekin (cards OD-C1 to OD-C7, ADR 0009).
// Owner, 29 Nov 2026: "don't reinvent the wheel, just use directly what is there".
// The screens are OpenDesign's apps/web/src (Apache-2.0, vendor/open-design, see NOTICE). They run as their
// own page (od.html) with OpenDesign's React 18; Spekin's pages stay on React 19. Vite's dev pre-bundler
// cannot hold two Reacts, so in live mode the OpenDesign page is built once per OpenDesign commit (cached
// in apps/web/.od-web/) and served as files. Their code is never edited; at build time this file only:
//   1. points OpenDesign's '/api', '/artifacts', '/frames' at '/od/...' (the OD-A1 proxy to the daemon);
//   2. writes "Spekin" for the OpenDesign name in UI text and serves Spekin's mark for OpenDesign's logos
//      (audit C1: Apache-2.0 gives no trademark rights);
//   3. serves OpenDesign's public files (agent icons, model icons, fonts) at the paths its code expects;
//   4. in live mode only, sends OpenDesign's workspace URLs to that page. Sample mode, the harness and CI
//      never see it, and Spekin's own build is unchanged.
import { execFileSync } from 'node:child_process';
import { createReadStream, existsSync, statSync, cpSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { extname, join, normalize, sep } from 'node:path';
import type { Plugin, Connect, InlineConfig, PluginOption } from 'vite';

const WEB = (repoRoot: string) => join(repoRoot, 'vendor/open-design/apps/web');
export const OD_BASE = '/od-web/';

/** URL paths that open OpenDesign's screens in live mode. The first path part decides. */
export const OD_PAGES = ['create', 'onboarding', 'design-systems', 'brands', 'automations', 'tasks', 'plugins', 'marketplace', 'library', 'integrations', 'settings', 'community', 'drafts', 'all-projects', 'members', 'board', 'workspace-settings'];
/**
 * `home: false` (default, reversible): Spekin's S27 keeps "/" and "/projects"; OpenDesign's Home opens at
 * "/create" (OpenDesign's router shows Home for any path it does not know) and its project pages at
 * "/projects/<id>". `home: true` (SPEKIN_OD_HOME=1, owner decision D-OD-2 option a): OpenDesign's Home
 * takes "/" and its All projects takes "/projects".
 */
export const isOdPage = (url: string, o: { home?: boolean } = {}) => {
  const path = url.split(/[?#]/)[0] ?? '/';
  const parts = path.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
  const first = parts[0] ?? '';
  if (first === '') return o.home === true;
  if (first === 'projects') return o.home === true || parts.length > 1;
  return OD_PAGES.includes(first);
};

/** '/api/x' -> '/od/api/x' inside string and template literals only. */
export const rewriteDaemonPaths = (code: string) => code.replace(/(['"`])\/(api|artifacts|frames)(?=[/'"`?$])/g, '$1/od/$2');

/** UI text: the OpenDesign name becomes Spekin. Identifiers (openDesign, @open-design/...) are untouched. */
export const rebrandText = (code: string) => code.replace(/\bOpen ?Design\b(?![A-Za-z])/g, 'Spekin');

/** Exact rewrites in named OpenDesign files, where a value is OpenDesign's own and not a path or a name. */
export const FILE_REWRITES: Record<string, [string, string][]> = {
  // The GitHub badge counts Spekin's repository, not OpenDesign's, and never shows a made-up fallback.
  'components/useGithubStars.ts': [
    ["'/od/api/github/open-design'", "'/api/github/spekin'"],
    ["'https://github.com/nexu-io/open-design'", "'https://github.com/yravg/Spekin'"],
    ["GITHUB_STARS_FALLBACK_LABEL = '40K+'", "GITHUB_STARS_FALLBACK_LABEL = 'Star'"],
  ],
};
export const applyFileRewrites = (rel: string, code: string) => (FILE_REWRITES[rel] ?? []).reduce((c, [a, b]) => c.split(a).join(b), code);

// OpenDesign's own marks (audit C1) are replaced by Spekin's mark; everything else in public/ is served as is.
const BRAND_FILES = new Set(['/logo.svg', '/logo-mark.svg', '/logo-scan.svg', '/logo-tiles.svg', '/logo-03.svg', '/brand-icon.svg', '/app-icon.svg', '/auth-symbol.svg', '/official_badge.svg']);
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf', '.js': 'text/javascript', '.webm': 'video/webm', '.json': 'application/json', '.wasm': 'application/wasm' };

const sendFile = (res: import('node:http').ServerResponse, file: string) => {
  res.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream');
  createReadStream(file).pipe(res);
};
const isFile = (f: string) => existsSync(f) && statSync(f).isFile();

/** The build-time half: used only by buildOdWeb(). */
function odTransform(repoRoot: string, mark: string): Plugin {
  const web = WEB(repoRoot);
  const src = join(web, 'src') + sep;
  const pub = join(web, 'public');
  const vendorRequire = createRequire(join(web, 'package.json'));
  const REACT = new Set(['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime']);
  return {
    name: 'spekin-opendesign-transform',
    enforce: 'pre',
    config: () => ({ define: { 'process.env': '{}' } }),
    // od-app/main.tsx boots OpenDesign with OpenDesign's React, never Spekin's.
    resolveId(id, importer) {
      if (importer && importer.includes(`${sep}apps${sep}web${sep}od-app${sep}`) && REACT.has(id)) return vendorRequire.resolve(id);
      return null;
    },
    transform(code, id) {
      const file = id.split('?')[0] ?? id;
      if (!file.startsWith(src) || !/\.(tsx?|jsx?|css)$/.test(file)) return null;
      let out = rewriteDaemonPaths(code);
      if (/\.(tsx?|jsx?)$/.test(file)) out = applyFileRewrites(file.slice(src.length), rebrandText(out));
      return out === code ? null : { code: out, map: null };
    },
    writeBundle(o) {
      if (!o.dir || !existsSync(pub)) return;
      cpSync(pub, join(o.dir, 'public'), { recursive: true, filter: (f) => !BRAND_FILES.has(f.slice(pub.length)) });
      for (const b of BRAND_FILES) cpSync(mark, join(o.dir, 'public', b));
    },
  };
}

export const odCommit = (repoRoot: string) => execFileSync('git', ['-C', join(repoRoot, 'vendor/open-design'), 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
/** True when vendor/open-design is checked out and its web dependencies are installed. */
export const odReady = (repoRoot: string) => existsSync(join(WEB(repoRoot), 'node_modules/react')) && existsSync(join(WEB(repoRoot), 'src/App.tsx'));

/** Builds OpenDesign's page into outDir unless it was already built for this OpenDesign commit. */
export async function buildOdWeb(o: { repoRoot: string; webRoot: string; mark: string; outDir: string; react: () => PluginOption }) {
  const stamp = join(o.outDir, '.commit');
  const commit = odCommit(o.repoRoot) + ':' + readFileSync(join(o.webRoot, 'vite-od.ts'), 'utf8').length;
  if (isFile(stamp) && readFileSync(stamp, 'utf8') === commit) return false;
  const { build } = await import('vite');
  const cfg: InlineConfig = {
    root: o.webRoot,
    base: OD_BASE,
    configFile: false,
    logLevel: 'warn',
    plugins: [o.react(), odTransform(o.repoRoot, o.mark)],
    build: { outDir: o.outDir, emptyOutDir: true, chunkSizeWarningLimit: 99999, rollupOptions: { input: join(o.webRoot, 'od.html'), onwarn: () => {} } },
  };
  await build(cfg);
  writeFileSync(stamp, commit);
  return true;
}

/** The serving half, in Spekin's own vite config. Live mode only. */
export function odServe(o: { repoRoot: string; webRoot: string; mark: string; outDir: string; react: () => PluginOption; live: boolean; home: boolean }): Plugin {
  const pub = join(o.outDir, 'public');
  const serve: Connect.NextHandleFunction = (req, res, next) => {
    const url = req.url ?? '/';
    const path = decodeURIComponent(url.split(/[?#]/)[0] ?? '/');
    if (path.includes('..')) return next();
    if (req.method === 'GET' && (req.headers.accept ?? '').includes('text/html') && isOdPage(url, { home: o.home })) return sendFile(res, join(o.outDir, 'od.html'));
    if (path.startsWith(OD_BASE)) {
      const f = normalize(join(o.outDir, path.slice(OD_BASE.length)));
      return f.startsWith(o.outDir) && isFile(f) ? sendFile(res, f) : next();
    }
    // OpenDesign's code asks for /agent-icons/..., /fonts/... and its logos at the site root.
    const f = join(pub, path);
    return path !== '/' && isFile(f) ? sendFile(res, f) : next();
  };
  return {
    name: 'spekin-opendesign-serve',
    async configureServer(server) {
      if (!o.live || !odReady(o.repoRoot)) return;
      const built = await buildOdWeb(o);
      server.config.logger.info(`[od] OpenDesign screens ${built ? 'built' : 'up to date'} at ${odCommit(o.repoRoot).slice(0, 12)}`);
      server.middlewares.use(serve);
    },
  };
}
