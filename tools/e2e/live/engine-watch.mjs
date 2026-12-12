// OD-B5: which server answered each engine call a live proof's browser made. The Rust server marks
// its engine answers with `x-spekin-engine: rust`; anything else came from OpenDesign's daemon (or
// from the OD-C12 guard in front of it). The mode is SPEKIN_ENGINE_ROUTES, as `npm run app` reads
// it, and report() fails the proof when the answers do not match it.
// ADR 0010: the Rust server is the only engine, so its routes are the default.
const DEFAULT_ENGINE_ROUTES = 'rust';
import { guardLocal } from '../local-only.mjs';

export const engineMode = process.env.SPEKIN_ENGINE_ROUTES || DEFAULT_ENGINE_ROUTES;

const PREVIEW = /^\/api\/projects\/[^/]+\/preview\//;

/** One line per kind of call: ids and file names left out. */
function kind(method, path) {
  const parts = path.split('/');
  if (parts[3] === 'projects' && parts.length > 4) {
    parts[4] = ':id';
    if (['raw', 'preview'].includes(parts[5]) && parts.length > 6) parts.splice(6, Infinity, '…');
    if (parts[5] === 'files' && parts.length > 6) parts.splice(6, Infinity, '…', ...(parts.includes('versions') ? ['versions'] : []));
  }
  if (parts[3] === 'runs' && parts.length > 4) parts[4] = ':run';
  return method + ' ' + parts.join('/');
}

export function engineWatch(name) {
  const answered = { rust: new Map(), daemon: new Map() };
  const record = (method, url, headers) => {
    const { pathname } = new URL(url);
    if (!pathname.startsWith('/od/') && !PREVIEW.test(pathname)) return;
    const who = headers['x-spekin-engine'] === 'rust' ? answered.rust : answered.daemon;
    const what = kind(method, pathname);
    who.set(what, (who.get(what) ?? 0) + 1);
  };
  const total = (map) => [...map.values()].reduce((a, b) => a + b, 0);
  // OD-A13: every request a watched browser made to another computer. It was stopped, and the proof fails.
  const outside = [];
  let watched = 0;
  const nothingLeft = (what) => {
    if (outside.length) throw new Error(name + ': ' + what + ': the browser asked another computer: ' + [...new Set(outside)].slice(0, 6).join(', '));
  };
  return {
    answered,
    /** A call a proof made itself, with fetch. */
    fetched: (method, url, response) => record(method, url, Object.fromEntries(response.headers)),
    /** Every page and frame of a Playwright browser context. Await it before the context opens a page.
     * `also` names the tailnet hosts the proof itself opens the app at. */
    async watch(context, { also } = {}) {
      watched++;
      context.on('response', (r) => record(r.request().method(), r.url(), r.headers()));
      await guardLocal(context, outside, { also });
    },
    nothingLeft,
    report() {
      nothingLeft('the run');
      if (watched) console.log('[' + name + '] 0 requests to another computer from ' + watched + ' browser context(s)');
      for (const [who, map] of Object.entries(answered)) {
        const lines = [...map].sort(([a], [b]) => a.localeCompare(b)).map(([what, n]) => what + ' ×' + n);
        console.log('[' + name + '] engine routes=' + engineMode + ': ' + who + ' answered ' + total(map) + ' engine call(s)' + (lines.length ? ':\n    ' + lines.join('\n    ') : ''));
      }
      const rust = total(answered.rust);
      if (engineMode === 'rust' && rust === 0) throw new Error(name + ': SPEKIN_ENGINE_ROUTES=rust, but the Rust server answered no engine call');
      if (engineMode === 'daemon' && rust > 0) throw new Error(name + ': SPEKIN_ENGINE_ROUTES=daemon, but the Rust server answered ' + rust + ' engine call(s)');
    },
  };
}
