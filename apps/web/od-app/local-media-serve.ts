// OD-A13: the serving half of local-media.ts, in the live app's web server. /od-media/<host>/<path> answers
// with the vendored engine's own copy when it has one, else with a placeholder picture, or "no content" for a
// clip or sound (the screen then keeps its poster). It never asks another computer for anything.
import { createReadStream, realpathSync, statSync } from 'node:fs';
import { extname, resolve, sep } from 'node:path';
import type { Connect } from 'vite';
import { LOCAL_MEDIA } from './local-media';

const PICTURES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif' };
const CLIPS: Record<string, string> = { '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg' };

/** Where the engine's checkout holds what its catalogue names elsewhere: [address, folder in the checkout]. */
const COPIES: [RegExp, string][] = [
  [/^raw\.githubusercontent\.com\/nexu-io\/open-design\/[^/]+\//, ''],
  [/^repo-assets\.open-design\.ai\/plugin-previews\//, 'data/plugin-previews/'],
];

const PLACEHOLDER =
  '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480" viewBox="0 0 640 480"><rect width="640" height="480" fill="#8a8f98" fill-opacity=".18"/>' +
  '<text x="320" y="248" text-anchor="middle" font-family="system-ui,sans-serif" font-size="26" fill="#6b7079">Preview not on this computer</text></svg>';

/** The engine's own file for a <host>/<path>, if it is a picture, clip or sound inside the folder that address
 * names (after links are followed, so neither ".." nor a link reaches anything else). */
function copy(engine: string, address: string): { file: string; type: string } | null {
  for (const [from, to] of COPIES) {
    if (!from.test(address)) continue;
    const type = PICTURES[extname(address).toLowerCase()] ?? CLIPS[extname(address).toLowerCase()];
    if (!type || address.includes('\0')) return null;
    try {
      const folder = realpathSync(resolve(engine, to || '.'));
      const file = realpathSync(resolve(folder, address.replace(from, '')));
      if (!file.startsWith(folder + sep) || (PICTURES[extname(file).toLowerCase()] ?? CLIPS[extname(file).toLowerCase()]) !== type) return null;
      return statSync(file).isFile() ? { file, type } : null;
    } catch {
      return null;
    }
  }
  return null;
}

export function localMedia(engine: string): Connect.NextHandleFunction {
  return (req, res, next) => {
    const url = req.url ?? '';
    if (!url.startsWith(LOCAL_MEDIA) || (req.method !== 'GET' && req.method !== 'HEAD')) return next();
    let address = url.slice(LOCAL_MEDIA.length).split(/[?#]/)[0] ?? '';
    try {
      address = decodeURIComponent(address);
    } catch {
      address = '';
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const found = copy(engine, address);
    if (found) {
      res.setHeader('Content-Type', found.type);
      if (req.method === 'HEAD') return void res.end();
      return void createReadStream(found.file)
        .on('error', () => res.destroy())
        .pipe(res);
    }
    const wanted = req.headers['sec-fetch-dest'];
    if (wanted === 'video' || wanted === 'audio' || (wanted !== 'image' && CLIPS[extname(address).toLowerCase()])) {
      res.statusCode = 204;
      return void res.end();
    }
    res.setHeader('Content-Type', 'image/svg+xml');
    res.end(req.method === 'HEAD' ? undefined : PLACEHOLDER);
  };
}
