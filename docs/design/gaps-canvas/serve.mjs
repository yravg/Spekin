// Serves the published gaps-canvas snapshot so any agent can open it: node docs/design/gaps-canvas/serve.mjs
// -> http://127.0.0.1:5182/  (PORT to change). The snapshot links its stylesheet and images as /_blob/<id>
// (claude.ai upload ids); blobs-gaps.json maps each id to a file in docs/design/spekin-canvas/gaps/project.
// Reference images (ref/*.png) are private and not in git: copy them in as the gaps handoff says, or they show empty.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = fileURLToPath(new URL('.', import.meta.url));
const dir = path.join(here, 'v1797073830');
const gen = path.join(here, '../spekin-canvas/gaps/project');
const blobs = JSON.parse(fs.readFileSync(path.join(here, '../spekin-canvas/blobs-gaps.json'), 'utf8'));
const byId = Object.fromEntries(Object.entries(blobs).map(([name, id]) => [id, name.endsWith('.css') ? name : 'ref/' + name]));
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2' };
const port = Number(process.env.PORT || 5182);
http
  .createServer((q, r) => {
    const u = decodeURIComponent(q.url.split('?')[0]);
    const blob = u.match(/^\/_blob\/([0-9a-f]+)$/);
    const f = blob ? path.join(gen, byId[blob[1]] ?? 'missing') : path.join(dir, u === '/' ? 'Main.dc.html' : u);
    if (!f.startsWith(dir) && !f.startsWith(gen)) { r.writeHead(403); r.end(); return; }
    fs.readFile(f, (e, b) => {
      if (e) { r.writeHead(404); r.end('not found'); return; }
      r.writeHead(200, { 'content-type': (blob && f.endsWith('.css') ? 'text/css' : mime[path.extname(f)]) || 'text/plain' });
      r.end(b);
    });
  })
  .listen(port, '127.0.0.1', () => console.log('gaps canvas snapshot: http://127.0.0.1:' + port + '/  (Main, G00, S02 ... S25)'));
