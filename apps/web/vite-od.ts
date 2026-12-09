// OpenDesign's own workspace screens, mounted unchanged in Spekin (cards OD-C1 to OD-C7, ADR 0009).
// Owner, 29 Nov 2026: "don't reinvent the wheel, just use directly what is there".
// The screens are OpenDesign's apps/web/src (Apache-2.0, vendor/open-design, see NOTICE). They run as their
// own page (od.html) with OpenDesign's React 18; Spekin's pages stay on React 19. Vite's dev pre-bundler
// cannot hold two Reacts, so in live mode the OpenDesign page is built once per OpenDesign commit (cached
// in node_modules/.cache/spekin-od-web) and served as files. Their code is never edited; at build time this file only:
//   1. points OpenDesign's '/api', '/artifacts', '/frames' at '/od/...' (the OD-A1 proxy to the daemon);
//   2. writes "Spekin" for the OpenDesign name in UI text and serves Spekin's mark for OpenDesign's logos
//      (audit C1: Apache-2.0 gives no trademark rights);
//   3. serves OpenDesign's public files (agent icons, model icons, fonts) at the paths its code expects;
//   4. in live mode only, sends OpenDesign's workspace URLs to that page. Sample mode, the harness and CI
//      never see it, and Spekin's own build is unchanged.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, statSync, cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { extname, join, normalize, sep } from 'node:path';
import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from 'node:http';
import type { Plugin, Connect, InlineConfig, PluginOption } from 'vite';

const WEB = (repoRoot: string) => join(repoRoot, 'vendor/open-design/apps/web');
export const OD_BASE = '/od-web/';

export { OD_PAGES, isOdPage, rewriteDaemonPaths, rebrandText, FILE_REWRITES, applyFileRewrites } from './od-app/rules';
import { isOdPage, rewriteDaemonPaths, rebrandText, applyFileRewrites } from './od-app/rules';
import { fromOdScreens, guard, guardRoute } from './od-app/projects-guard';
import { localMedia } from './od-app/local-media-serve';
import { rustUrl, type EngineRoutes } from './od-app/engine-routes';
import { isRunStart, startRun, type EngineRuns } from './od-app/run-starts';
import { odBuildBroken } from './od-app/build-guard';
import { createSseRebrander, isJsonContentType, isSseContentType, rebrandJsonBody, rebrandScope, shouldRebrandJson, shouldRebrandSse } from './od-app/rebrand-response';

// OpenDesign's own marks (audit C1) are replaced by Spekin's mark; everything else in public/ is served as is.
const BRAND_FILES = new Set(['/logo.svg', '/logo-mark.svg', '/logo-scan.svg', '/logo-tiles.svg', '/logo-03.svg', '/brand-icon.svg', '/app-icon.svg', '/auth-symbol.svg', '/official_badge.svg']);
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf', '.js': 'text/javascript', '.webm': 'video/webm', '.json': 'application/json', '.wasm': 'application/wasm' };

const sendFile = (res: ServerResponse, file: string) => {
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
      cpSync(pub, join(o.dir, 'public'), { recursive: true, filter: (f: string) => !BRAND_FILES.has(f.slice(pub.length)) });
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
  // Rebuild when OpenDesign's commit or any of Spekin's mount files change.
  const mine = ['vite-od.ts', 'od.html', 'od-app/main.tsx', 'od-app/mac-only.ts', 'od-app/local-media.ts', 'od-app/rules.ts', 'od-app/rail-1024.css'].map((f) => readFileSync(join(o.webRoot, f), 'utf8')).join('\n');
  const commit = odCommit(o.repoRoot) + ':' + createHash('sha256').update(mine).digest('hex').slice(0, 16);
  // OD-A14: a stamp only counts when the page it stamps is whole; a cut-short build is built again.
  if (isFile(stamp) && readFileSync(stamp, 'utf8') === commit && !builtBroken(o.outDir)) return false;
  rmSync(stamp, { force: true });
  const { build } = await import('vite');
  const cfg: InlineConfig = {
    root: o.webRoot,
    base: OD_BASE,
    configFile: false,
    logLevel: 'warn',
    plugins: [o.react(), odTransform(o.repoRoot, o.mark)],
    build: { outDir: o.outDir, emptyOutDir: true, chunkSizeWarningLimit: 99999, rollupOptions: { input: join(o.webRoot, 'od.html'), onwarn: () => {} } },
  };
  // Two tries: a second vite instance can empty outDir under the first one's build.
  let broken: string | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    await build(cfg);
    broken = builtBroken(o.outDir);
    if (!broken) break;
  }
  if (broken) throw new Error(`[od] OpenDesign screens build is incomplete (${broken}); not stamped, the next start builds again`);
  writeFileSync(stamp, commit);
  return true;
}

/** OD-A14: od-app/build-guard.ts on the files in outDir. */
const builtBroken = (outDir: string) => {
  const html = join(outDir, 'od.html');
  return odBuildBroken(isFile(html) ? readFileSync(html, 'utf8') : null, (f) => {
    const file = join(outDir, f);
    return isFile(file) ? statSync(file).size : null;
  });
};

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
      // OD-A13: the preview pictures and clips the screens would otherwise ask other computers for.
      server.middlewares.use(localMedia(join(o.repoRoot, 'vendor/open-design')));
    },
  };
}

/**
 * OD-C12: Spekin's soft delete in front of the /od proxy (live mode only). See od-app/projects-guard.ts.
 * Vite runs configureServer middlewares before its proxy, so OpenDesign's project list, open and delete
 * calls reach this first. Same this-computer rule as the proxy (a request the OD-A11 tailnet gate let
 * in reads as local): anything else gets a 404.
 */
export function odProjectsGuard(o: { api: string; od: string; live: boolean; allowed: (headers: Record<string, unknown>) => boolean }): Plugin {
  return {
    name: 'spekin-opendesign-projects-guard',
    configureServer(server) {
      if (!o.live) return;
      server.middlewares.use((req, res, next) => {
        const method = req.method ?? 'GET';
        const url = req.url ?? '/';
        if (!fromOdScreens(req.headers) || !guardRoute(method, url)) return next();
        if (!o.allowed(req.headers)) {
          res.statusCode = 404;
          return res.end();
        }
        const headers = Object.fromEntries(Object.entries(req.headers).filter((e): e is [string, string] => typeof e[1] === 'string'));
        guard({ method, url, headers }, { fetch: (u, init) => fetch(u, init), api: o.api, od: o.od })
          .then((r) => {
            if (!r) return next();
            res.statusCode = r.status;
            res.setHeader('Content-Type', r.type);
            res.end(r.body);
          })
          .catch((e: unknown) => {
            res.statusCode = 502;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ code: 'spekin_guard_failed', message: String(e) }));
          });
      });
    },
  };
}

/**
 * OD-B5: with SPEKIN_ENGINE_ROUTES=rust, mark the calls Rust answers (od-app/engine-routes.ts) so
 * the proxy sends them there. Registered after the OD-C12 guard, so a guarded call is judged first.
 * `prefix` is made anew for each server and stands in the URL only between here and the proxy.
 * Same loopback-only rule as the proxy: anything else is left alone, and /od answers it 404.
 */
export function odRustRoutes(o: { api: string; od: string; live: boolean; mode: EngineRoutes; runs: EngineRuns; prefix: string; allowed: (headers: Record<string, unknown>) => boolean }): Plugin {
  return {
    name: 'spekin-engine-routes',
    configureServer(server) {
      if (!o.live || o.mode !== 'rust') return;
      server.config.logger.info('[od] engine routes: rust (ported reads from ' + o.api + ', the rest from the daemon)');
      if (o.runs === 'rust') server.config.logger.info('[od] run starts: rust takes the plain first turn it writes at parity (OD-B9), the daemon the rest');
      server.middlewares.use((req, res, next) => {
        if (!o.allowed(req.headers)) return next();
        // OD-B9: a run start is read here (the body decides) and forwarded to the server that takes it.
        if (o.runs === 'rust' && isRunStart(req.method ?? 'GET', req.url ?? '/')) {
          const chunks: Buffer[] = [];
          req.on('data', (c: Buffer) => chunks.push(c));
          req.on('end', () => {
            const headers = Object.fromEntries(Object.entries(req.headers).filter((e): e is [string, string] => typeof e[1] === 'string'));
            startRun({ url: req.url ?? '/', headers, body: Buffer.concat(chunks).toString('utf8') }, { api: o.api, od: o.od, fetch: (u, init) => fetch(u, init) })
              .then((r) => {
                res.statusCode = r.status;
                res.setHeader('Content-Type', r.type);
                if (r.engine === 'rust') res.setHeader('x-spekin-engine', 'rust');
                res.end(r.body);
              })
              .catch((e: unknown) => {
                res.statusCode = 502;
                res.setHeader('Content-Type', 'application/json; charset=utf-8');
                res.end(JSON.stringify({ code: 'spekin_run_start_failed', message: String(e) }));
              });
          });
          return;
        }
        const request = { method: req.method ?? 'GET', url: req.url ?? '/', headers: req.headers };
        void rustUrl(request, { api: o.api, fetch: (url) => fetch(url, { signal: AbortSignal.timeout(2000) }) }, { runs: o.runs })
          .then((url) => {
            if (url) req.url = o.prefix + url;
            next();
          })
          .catch(() => next());
      });
    },
  };
}

/**
 * OD-C11: Connect middleware that rebrands user-facing "OpenDesign" / "Open Design" text in
 * `/od/api/*` JSON and SSE responses without editing vendor/open-design or breaking Rust/daemon parity.
 */
export function odRebrandResponsesMiddleware(o: { allowed: (headers: Record<string, unknown>) => boolean }): Connect.NextHandleFunction {
  return (req: IncomingMessage, res: ServerResponse, next: Connect.NextFunction) => {
    if (req.method === 'HEAD' || !o.allowed(req.headers)) return next();
    const scope = rebrandScope(req.url ?? '/');
    if (!scope) return next();

    // Ask upstream for uncompressed UTF-8 so JSON and SSE frames can be inspected safely.
    delete req.headers['accept-encoding'];

    const origWriteHead = res.writeHead.bind(res);
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);

    type Mode = 'undecided' | 'passthrough' | 'json' | 'sse';
    let mode: Mode = 'undecided';
    let pendingHead: { statusCode: number; statusMessage?: string } | null = null;
    const chunks: Buffer[] = [];
    let sse: ReturnType<typeof createSseRebrander> | null = null;
    let decoder: TextDecoder | null = null;

    const toBuffer = (chunk: unknown, encoding?: BufferEncoding): Buffer => {
      if (Buffer.isBuffer(chunk)) return chunk;
      if (chunk instanceof Uint8Array) return Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
      return Buffer.from(String(chunk), encoding ?? 'utf8');
    };

    const headerString = (name: string): string | undefined => {
      const v = res.getHeader(name);
      return Array.isArray(v) ? v.join(', ') : v !== undefined ? String(v) : undefined;
    };

    const flushHead = () => {
      res.writeHead = origWriteHead;
      if (!pendingHead) return;
      const { statusCode, statusMessage } = pendingHead;
      pendingHead = null;
      if (statusMessage !== undefined) origWriteHead(statusCode, statusMessage);
      else origWriteHead(statusCode);
    };

    const decide = () => {
      if (mode !== 'undecided') return;
      const status = pendingHead?.statusCode ?? res.statusCode ?? 200;
      const encoding = (headerString('content-encoding') ?? '').trim().toLowerCase();
      if (encoding && encoding !== 'identity') {
        mode = 'passthrough';
        flushHead();
        return;
      }
      const ct = headerString('content-type');
      if (isJsonContentType(ct) && shouldRebrandJson(scope, status)) {
        mode = 'json';
        return;
      }
      if (isSseContentType(ct) && shouldRebrandSse(scope)) {
        mode = 'sse';
        res.removeHeader('content-length');
        sse = createSseRebrander(scope);
        decoder = new TextDecoder('utf-8');
        flushHead();
        return;
      }
      mode = 'passthrough';
      flushHead();
    };

    const applyHeaderArg = (headers: OutgoingHttpHeaders | readonly string[] | undefined) => {
      if (!headers) return;
      if (Array.isArray(headers)) {
        for (let i = 0; i + 1 < headers.length; i += 2) {
          res.setHeader(String(headers[i]), String(headers[i + 1]));
        }
        return;
      }
      for (const [k, v] of Object.entries(headers)) {
        if (v !== undefined) res.setHeader(k, v);
      }
    };

    res.writeHead = ((statusCode: number, statusMessageOrHeaders?: string | OutgoingHttpHeaders | readonly string[], headers?: OutgoingHttpHeaders | readonly string[]) => {
      res.statusCode = statusCode;
      if (typeof statusMessageOrHeaders === 'string') {
        pendingHead = { statusCode, statusMessage: statusMessageOrHeaders };
        applyHeaderArg(headers);
      } else {
        pendingHead = { statusCode };
        applyHeaderArg(statusMessageOrHeaders);
      }
      return res;
    }) as ServerResponse['writeHead'];

    res.write = ((chunk: unknown, encodingOrCb?: BufferEncoding | ((error?: Error | null) => void), cb?: (error?: Error | null) => void) => {
      decide();
      const encoding = typeof encodingOrCb === 'string' ? encodingOrCb : undefined;
      const callback = typeof encodingOrCb === 'function' ? encodingOrCb : cb;
      if (mode === 'passthrough') {
        return encoding ? origWrite(chunk, encoding, callback) : origWrite(chunk, callback);
      }
      const buf = toBuffer(chunk, encoding);
      if (mode === 'json') {
        chunks.push(buf);
        if (callback) callback(null);
        return true;
      }
      const text = decoder!.decode(buf, { stream: true });
      const out = sse!.push(text);
      if (out) return origWrite(out, 'utf8', callback);
      if (callback) callback(null);
      return true;
    }) as ServerResponse['write'];

    res.end = ((chunkOrCb?: unknown, encodingOrCb?: BufferEncoding | (() => void), cb?: () => void) => {
      let chunk: unknown;
      let encoding: BufferEncoding | undefined;
      let callback: (() => void) | undefined;
      if (typeof chunkOrCb === 'function') {
        callback = chunkOrCb as () => void;
      } else {
        chunk = chunkOrCb;
        if (typeof encodingOrCb === 'function') callback = encodingOrCb;
        else {
          encoding = encodingOrCb;
          callback = cb;
        }
      }
      decide();
      if (mode === 'passthrough') {
        if (chunk === undefined) return origEnd(callback);
        return encoding ? origEnd(chunk, encoding, callback) : origEnd(chunk, callback);
      }
      if (mode === 'json') {
        if (chunk !== undefined) chunks.push(toBuffer(chunk, encoding));
        const raw = Buffer.concat(chunks);
        const status = pendingHead?.statusCode ?? res.statusCode ?? 200;
        const text = raw.toString('utf8');
        const nextText = rebrandJsonBody(text, scope, status);
        const out = nextText === text ? raw : Buffer.from(nextText, 'utf8');
        res.removeHeader('transfer-encoding');
        res.setHeader('content-length', String(out.length));
        flushHead();
        return origEnd(out, callback);
      }
      let out = '';
      if (chunk !== undefined) out += sse!.push(decoder!.decode(toBuffer(chunk, encoding), { stream: true }));
      const tailDecoded = decoder!.decode();
      if (tailDecoded) out += sse!.push(tailDecoded);
      out += sse!.flush();
      if (out) return origEnd(out, 'utf8', callback);
      return origEnd(callback);
    }) as ServerResponse['end'];

    next();
  };
}

/**
 * OD-C11: Vite plugin that installs odRebrandResponsesMiddleware in live mode before odProjectsGuard,
 * odRustRoutes and the /od proxy, so both daemon and Rust engine answers are rebranded consistently.
 */
export function odRebrandResponses(o: { live: boolean; allowed: (headers: Record<string, unknown>) => boolean }): Plugin {
  return {
    name: 'spekin-opendesign-rebrand-responses',
    configureServer(server) {
      if (!o.live) return;
      server.middlewares.use(odRebrandResponsesMiddleware({ allowed: o.allowed }));
    },
  };
}
