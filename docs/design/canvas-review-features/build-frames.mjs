// Item 94: builds the three canvas review feature boards (S73 frame pair, S74 marks layer, S75 comment threads) as
// HTML pages and puts them in the Spekin project "Spekin" as Design frames, the same way as Item 91
// (docs/design/shared-stage-layout/). Each page: Before (today's screenshots) | After (the feature, state by state).
//
//   node docs/design/canvas-review-features/build-frames.mjs <out-dir>                  # write the pages only
//   node docs/design/canvas-review-features/build-frames.mjs <out-dir> --push <project> # also write them into the project
//        (POST /od/api/projects/<project>/files {name, content}; SPEKIN_URL, default http://127.0.0.1:5173)
//
// Before screenshots are NOT in git: capture them with capture-before.mjs, then upload each once with
//   curl -X POST -F dir=before -F "files=@review-<kind>.png;type=image/png" $SPEKIN_URL/od/api/projects/<project>/upload
// where <kind> is board, preview, compare or phone (one file per call, Spekin finding 5).
// Tokens: the :root block of packages/design/spekin.css is copied in verbatim.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { esc, mk, STYLE } from './kit.mjs';
import { FEATURES } from './features.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '../../..');
const css = readFileSync(join(ROOT, 'packages/design/spekin.css'), 'utf8');
const at = css.indexOf(':root{');
if (at < 0) throw new Error('packages/design/spekin.css has no :root{ block');
const tokens = css.slice(at, css.indexOf('}', at) + 1);

function page(ft) {
  const first = ft.states[0].id;
  const stateBtns = ft.states.map((s) => `<button type="button" class="vs" data-s="${s.id}" aria-pressed="${s.id === first}" data-does="Shows the ${esc(s.label)} state">${esc(s.label)}</button>`).join('');
  const views = ft.states.map((s) => {
    const card = `<div class="ac"><h5>State · ${esc(s.label)}</h5><b class="k">Entry</b>${esc(s.entry)}<br><b class="k" style="margin-top:6px">Data</b><code>${esc(s.data)}</code></div>`;
    return s.phone
      ? `<div data-st="${s.id}" class="phs">${s.after()}<div class="ac" style="max-width:420px"><h5>State · ${esc(s.label)}</h5><b class="k">Entry</b>${esc(s.entry)}<br><b class="k" style="margin-top:6px">Data</b><code>${esc(s.data)}</code><h5 style="margin-top:14px">Phone rule</h5>Today's phone Design screen (Frames, Style, Review, Hand off) is kept; the feature is added inside it. 390 px wide, no sideways scroll.</div></div>`
      : `<div data-st="${s.id}">${s.after()}<div class="stc">${card}</div></div>`;
  }).join('');
  const stories = ft.features.map((o) => `<li>${mk(o.kind, o.f, o.label)}<br><b>Exists today:</b> <code>${esc(o.exists)}</code><br><b>Missing:</b> ${esc(o.missing)}</li>`).join('');
  const statesList = ft.states.map((s) => `<li><b>${esc(s.label)}</b> · ${esc(s.entry)}</li>`).join('');
  const aside = `<div class="aside">
  <div class="ac"><h5>Features · NEW and PARTIAL (nothing removed)</h5><ul>${stories}</ul></div>
  <div class="ac"><h5>What exists today</h5><p style="margin:0">${ft.today}</p><h5 style="margin-top:12px">Where it lives</h5><ul><li><code>apps/web/src/shell/LiveDesign.tsx</code> (board, Preview, tool row)</li><li><code>crates/spekin-server/src/live_frames.rs</code> (revisions: accept, reject, revert)</li><li>Proposed storage and endpoints: <code>docs/handoff/supplement-2026-12-13-canvas-review-features.md</code></li></ul></div>
  <div class="ac"><h5>States (Entry)</h5><ul>${statesList}</ul><h5 style="margin-top:12px">How to read</h5><ul><li>${mk('new', 'F…', '')} yellow: not in Spekin today</li><li>${mk('part', 'F…', '')} amber dashed: exists in part</li><li>Navy note: behaviour a still cannot show</li></ul></div>
 </div>`;
  const shots = ft.before.map(([k, cap, url]) => `<figure class="shot"><img src="before/review-${k}.png" alt="${esc(cap)}" ${k === 'phone' ? 'class="tall" width="390" height="844"' : 'width="1440" height="900"'}><figcaption><b>${esc(cap)}</b><span>${esc(url)}</span></figcaption></figure>`).join('');
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${ft.S} · ${esc(ft.name)} · canvas review features</title><style>${STYLE(tokens)}</style></head>
<body data-s="${first}" data-screen="${ft.S}">
<div class="hd"><div class="t"><div class="ey">${ft.S} · ITEM 94 · FINDING ${ft.finding} · DESIGN CANVAS REVIEW FEATURES</div><h1>${esc(ft.title)}</h1>
<p class="ext">${ft.ext} <b>Lives in</b> /p/:project/design.</p></div>
<div class="seg" role="group" aria-label="Before or After"><button type="button" class="vw" data-v="before" aria-pressed="false" data-does="Shows today's app: real screenshots">Before</button><button type="button" class="vw" data-v="after" aria-pressed="true" data-does="Shows the feature">After</button></div></div>
<div class="bar" id="stbar"><span class="lb">State</span><div class="seg" role="group" aria-label="State">${stateBtns}</div></div>
<div class="view" data-view="after">${views}${aside}</div>
<div class="view" data-view="before" hidden><div class="shots">${shots}</div></div>
<script>
const $=(q)=>[...document.querySelectorAll(q)];
const show=(s)=>{document.body.dataset.s=s;$('.vs').forEach(x=>x.setAttribute('aria-pressed',x.dataset.s===s));$('[data-st]').forEach(e=>e.hidden=e.dataset.st!==s);};
$('.vw').forEach(b=>b.onclick=()=>{$('.vw').forEach(x=>x.setAttribute('aria-pressed',x===b));$('.view').forEach(v=>v.hidden=v.dataset.view!==b.dataset.v);document.getElementById('stbar').hidden=b.dataset.v==='before';});
$('.vs').forEach(b=>b.onclick=()=>show(b.dataset.s));
show(document.body.dataset.s);
</script></body></html>`;
}

const out = process.argv[2];
if (!out) throw new Error('usage: build-frames.mjs <out-dir> [--push <project>]');
mkdirSync(out, { recursive: true });
const pages = FEATURES.map((ft) => [`${ft.slug}.html`, page(ft)]);
for (const [name, html] of pages) writeFileSync(join(out, name), html);
console.log('wrote', pages.map((p) => p[0]).join(', '));
const pi = process.argv.indexOf('--push');
if (pi > 0) {
  const project = process.argv[pi + 1];
  const base = process.env.SPEKIN_URL || 'http://127.0.0.1:5173';
  for (const [name, content] of pages) {
    const r = await fetch(`${base}/od/api/projects/${project}/files`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, content }) }).catch((e) => ({ ok: false, status: e.message }));
    console.log('push', name, r.status);
    if (!r.ok) process.exitCode = 1;
  }
}
