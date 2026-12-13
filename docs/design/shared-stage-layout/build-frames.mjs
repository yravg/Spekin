// Item 91: builds the eight stage boards (S65 to S72) as HTML pages and puts them in a Spekin project as Design frames.
// The canvas lives INSIDE Spekin (owner change, 13 Dec 2026): each page is a frame on the project's Design board.
//
//   node docs/design/shared-stage-layout/build-frames.mjs <out-dir>                 # write the pages only
//   node docs/design/shared-stage-layout/build-frames.mjs <out-dir> --push <project> # also write them into the project
//        (POST /od/api/projects/<project>/files, the same call Spekin's own element edit uses; SPEKIN_URL, default http://127.0.0.1:5173)
//
// The Before screenshots are NOT in git (they show a private linked folder). They are uploaded into the project once with
//   curl -X POST -F dir=before -F "files=@<stage>-<kind>.png;type=image/png" $SPEKIN_URL/od/api/projects/<project>/upload
// (one file per call), where <kind> is linked, linkedfiles, demo or native; capture with capture-before.mjs.
// Tokens: the :root block of packages/design/spekin.css is copied in verbatim, so the boards use the app's own tokens.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { STAGES, SHARED, SOURCES } from './stages.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '../../..');
const css = readFileSync(join(ROOT, 'packages/design/spekin.css'), 'utf8');
const tokens = css.slice(css.indexOf(':root{'), css.indexOf('}', css.indexOf(':root{')) + 1);

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const mk = (kind, f, label) => `<span class="mk ${kind}" data-feature="${f}">${kind === 'new' ? 'NEW' : 'PARTIAL'} · ${f}${label ? ' · ' + esc(label).toUpperCase() : ''}</span>`;
const v = (key) => Object.entries(SOURCES).map(([s, d]) => `<span data-src="${s}">${esc(d[key])}</span>`).join('');

const STYLE = `${tokens}
*{box-sizing:border-box}html,body{margin:0}body{width:1280px;font-family:var(--font);font-size:var(--t13);color:var(--ink);background:var(--ground)}
.hd{padding:20px 24px 12px;display:flex;gap:16px;align-items:flex-end}.hd .t{flex:1}.ey{font:600 var(--t11)/1.3 var(--mono);letter-spacing:.06em;color:var(--accent-ink)}
h1{font-size:var(--t26);margin:4px 0 2px;letter-spacing:-.01em}.ext{color:var(--ink-dim);margin:0;max-width:820px;line-height:1.45}
.seg{display:inline-flex;border:1px solid var(--line-strong);border-radius:var(--r-chip);background:var(--surface);padding:2px}.seg button{border:0;background:none;font:600 var(--t12) var(--font);padding:6px 14px;border-radius:var(--r-chip);color:var(--ink-dim);cursor:pointer}.seg button[aria-pressed=true]{background:var(--ink);color:var(--on-ink)}
.bar{display:flex;gap:12px;align-items:center;padding:0 24px 12px}.bar .lb{font-size:var(--t11);color:var(--ink-faint);text-transform:uppercase;letter-spacing:.06em}
.view{padding:0 24px 24px}[hidden]{display:none!important}
.win{position:relative;width:1232px;height:740px;background:var(--canvas);border-radius:12px;box-shadow:var(--shadow-win);overflow:hidden;display:grid;grid-template-columns:minmax(0,1fr);grid-template-rows:40px 46px minmax(0,1fr) 24px}
.tb1{overflow:hidden;display:flex;align-items:center;gap:8px;padding:0 10px;border-bottom:1px solid var(--line);background:var(--surface);font-size:var(--t12);white-space:nowrap}.logo{width:22px;height:22px;border-radius:6px;background:var(--ink);color:var(--on-ink);display:grid;place-items:center;font-weight:700}
.c{border:1px solid var(--line);border-radius:var(--r-chip);padding:2px 8px;color:var(--ink-dim);font-size:var(--t11)}.c.m{font-family:var(--mono)}.sp{flex:1}.btn{border:1px solid var(--line-strong);border-radius:var(--r-input);padding:3px 9px;font-size:var(--t11);background:var(--surface)}.btn.ink{background:var(--ink);color:var(--on-ink);border-color:var(--ink)}
.badge{background:var(--accent-soft);color:var(--accent-ink);border:1px solid var(--accent-line);border-radius:var(--r-chip);padding:2px 8px;font-size:var(--t11);font-weight:600}
.stg{display:grid;grid-template-columns:repeat(8,1fr);border-bottom:1px solid var(--line);background:var(--surface)}.stg div{padding:6px 10px;border-right:1px solid var(--line);font-size:var(--t11);color:var(--ink-faint)}.stg b{display:block;color:var(--ink);font-size:var(--t12)}.stg .on{box-shadow:inset 0 -2px 0 var(--accent);background:var(--accent-soft)}
.body{display:grid;grid-template-columns:250px minmax(0,1fr) 250px;min-height:0}
.chat{border-right:1px solid var(--line);background:var(--surface);padding:10px;display:flex;flex-direction:column;gap:8px;min-height:0;overflow:hidden}.chat h4,.insp h4{margin:0;font-size:var(--t12)}
.card{border:1px solid var(--line);border-radius:var(--r-card);padding:8px;background:var(--surface);font-size:var(--t11);color:var(--ink-dim);line-height:1.4}.card b{color:var(--ink)}
.msg{background:var(--ground);border-radius:var(--r-card);padding:8px;font-size:var(--t11);line-height:1.45}.comp{margin-top:auto;border:1px solid var(--line-strong);border-radius:var(--r-input);padding:8px;color:var(--ink-faint);font-size:var(--t11)}
.main{display:flex;flex-direction:column;min-width:0;min-height:0}.tabs{display:flex;gap:2px;padding:6px 10px 0;border-bottom:1px solid var(--line);background:var(--surface);flex-wrap:nowrap;overflow:hidden}.tab{padding:6px 10px;font-size:var(--t12);color:var(--ink-dim);border-bottom:2px solid transparent;white-space:nowrap}.tab.on{color:var(--ink);border-color:var(--ink);font-weight:600}.tab.new{outline:2px solid var(--mk-new);outline-offset:-2px;border-radius:6px 6px 0 0}.tab.part{outline:2px dashed var(--mk-part);outline-offset:-2px;border-radius:6px 6px 0 0}
.wa{padding:14px;overflow:hidden;min-height:0}.wt{margin:0 0 10px;font-size:var(--t15);display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.pill{font-size:var(--t11);font-weight:500;border:1px solid var(--line);border-radius:var(--r-chip);padding:1px 8px;color:var(--ink-dim);background:var(--surface)}.pill.ok{color:var(--ok-ink);background:var(--ok-soft);border-color:transparent}.pill.warn{color:var(--warn-ink);background:var(--warn-soft);border-color:transparent}
table.tb{width:100%;border-collapse:collapse;background:var(--surface);border:1px solid var(--line);border-radius:var(--r-card);font-size:var(--t11)}.tb th,.tb td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--line)}.tb th{color:var(--ink-faint);font-weight:500}
.sub{margin:14px 0 8px;font-weight:600;font-size:var(--t12);display:flex;gap:8px;align-items:center}
.cards3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}.cd{background:var(--surface);border:1px solid var(--line);border-radius:var(--r-card);padding:10px;font-size:var(--t11)}.cd b{display:block;font-family:var(--mono);font-size:var(--t11);margin-bottom:4px}.cd span{color:var(--ink-dim)}
.chips{display:flex;gap:6px;align-items:center;margin-bottom:10px;flex-wrap:wrap}.chip{border:1px solid var(--line);border-radius:var(--r-chip);padding:2px 8px;font:var(--t11) var(--mono);background:var(--surface)}.chip.on{background:var(--ink);color:var(--on-ink)}
.doc{background:var(--surface);border:1px solid var(--line);border-radius:var(--r-card);padding:14px;font-size:var(--t12);line-height:1.5}.doc p{margin:2px 0 10px;color:var(--ink-dim)}
.board{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.fr{background:var(--surface);border:1px solid var(--line);border-radius:var(--r-card);padding:8px;display:flex;flex-wrap:wrap;gap:6px;align-items:center;font-size:var(--t11)}.fr i{display:block;width:100%;height:84px;border-radius:6px;background:repeating-linear-gradient(135deg,var(--track) 0 8px,var(--ground) 8px 16px)}.fr b{flex:1}
.insp{border-left:1px solid var(--line);background:var(--surface);padding:10px;display:flex;flex-direction:column;gap:8px;overflow:hidden}.kv{display:flex;justify-content:space-between;font-size:var(--t11);padding:3px 0;border-bottom:1px solid var(--line)}.kv span:first-child{color:var(--ink-faint)}.ck{font-size:var(--t11);display:flex;gap:6px;align-items:center}.ck i{width:8px;height:8px;border-radius:50%;background:var(--ok)}.ck i.o{background:var(--line-strong)}
.task{font-size:var(--t11);display:flex;gap:6px;padding:3px 0}.task s{color:var(--ink-faint)}
.st{display:flex;align-items:center;gap:10px;padding:0 10px;font-size:var(--t11);color:var(--ink-dim);border-top:1px solid var(--line);background:var(--surface)}
.mk{font:700 10px/1 var(--mono);letter-spacing:.04em;padding:3px 6px;border-radius:4px;white-space:nowrap;z-index:var(--z-tag)}.mk.new{background:var(--mk-new);color:var(--mk-new-ink)}.mk.part{background:var(--surface);color:var(--warn-ink);border:1.5px dashed var(--mk-part)}
.out-new{outline:2px solid var(--mk-new);outline-offset:2px;border-radius:8px}.out-part{outline:2px dashed var(--mk-part);outline-offset:2px;border-radius:8px}
.note{position:absolute;z-index:var(--z-note);max-width:230px;background:var(--mk-note);color:#fff;border-radius:8px;padding:8px 10px;font-size:var(--t11);line-height:1.4;box-shadow:var(--shadow-note)}.note b{color:var(--mk-note-key)}
.files{display:grid;grid-template-columns:240px minmax(0,1fr);gap:10px;height:100%}.tree{background:var(--surface);border:1px solid var(--line);border-radius:var(--r-card);padding:8px;font:var(--t11)/1.8 var(--mono)}.tree .on{background:var(--accent-soft);border-radius:4px}
.aside{display:grid;grid-template-columns:1.2fr 1fr 1fr;gap:12px;margin-top:16px}.ac{background:var(--surface);border:1px solid var(--line);border-radius:var(--r-card);padding:12px;font-size:var(--t12);line-height:1.45}.ac h5{margin:0 0 8px;font-size:var(--t12);text-transform:uppercase;letter-spacing:.06em;color:var(--ink-faint)}.ac ul{margin:0;padding-left:16px}.ac li{margin-bottom:6px}.ac code{font:var(--t11) var(--mono);background:var(--ground);padding:0 3px;border-radius:3px;word-break:break-all}
.shots{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}.shot{margin:0;background:var(--surface);border:1px solid var(--line);border-radius:var(--r-card);overflow:hidden}.shot img{display:block;width:100%;height:auto;border-bottom:1px solid var(--line)}.shot figcaption{padding:8px 10px;font-size:var(--t12)}.shot figcaption span{display:block;color:var(--ink-dim);font-size:var(--t11);font-family:var(--mono)}
[data-src]{display:none}body[data-s=demo] [data-src=demo],body[data-s=native] [data-src=native],body[data-s=linked] [data-src=linked]{display:inline}
body[data-s=demo] .lk-only,body[data-s=native] .lk-only{display:none}`;

function board(st, i) {
  const own = [...SHARED, ...st.own];
  const tabs = st.tabs.map((t) => (Array.isArray(t) ? `<span class="tab ${t[1]}" data-feature="${t[2]}" data-does="Opens the ${esc(t[0])} artifact of this stage">${esc(t[0])}</span>` : `<span class="tab${t === st.active ? ' on' : ''}" data-tab="${esc(t)}" data-does="Opens the ${esc(t)} artifact of this stage">${esc(t)}</span>`)).join('');
  const stages = STAGES.map((s) => `<div class="${s.id === st.id ? 'on' : ''}" data-does="Opens ${s.name}">${s.n}<b>${s.name}</b></div>`).join('');
  const files = `<div class="files"><div class="tree" data-feature="F680">▾ ${st.id === 'spec' ? 'docs' : st.id}/<br>&nbsp;&nbsp;▸ specs<br>&nbsp;&nbsp;<span class="on">· ${st.id === 'spec' ? 'PRD.md' : 'README.md'}</span><br>&nbsp;&nbsp;· tasks.json<br>&nbsp;&nbsp;· notes.md</div><div class="doc" data-feature="F681"><div class="chips">${mk('new', 'F681', 'document viewer')}<span class="chip on">${st.id === 'spec' ? 'PRD.md' : 'README.md'}</span><span class="btn" data-does="Opens the file in the editor of this computer">Open file</span></div><b>${st.name}</b><p>Read in place from the ${v('path')}. Markdown renders, code shows with line numbers; nothing is copied.</p></div></div>`;
  const win = `<div class="win" data-screen="${st.S}">
  <div class="tb1"><span class="logo">S</span><b>${v('project')}</b><span class="badge" data-feature="F686">${v('badge')}</span>${mk('new', 'F686', '')}
   <span class="c m out-part" data-feature="F682">${v('path')}</span><span class="c m out-part" data-feature="F682">⎇ ${v('branch')}</span>${mk('part', 'F682', '')}<span class="sp"></span>
   <span class="c">Spec r14</span><span class="c">${st.S}</span><span class="c">☆</span><span class="c">⌘K</span><span class="btn lk-only out-part" data-feature="F687" data-does="Reads the folder again">Refresh</span><span class="btn ink" data-does="Shows or hides the Readiness inspector">Readiness</span></div>
  <div class="stg">${stages}</div>
  <div class="body">
   <aside class="chat"><h4>${st.name} chat</h4>
    <div class="card out-part" data-feature="F685"><b>About this stage</b> ${mk('part', 'F685', 'summary')}<br>Weekly variance view from the imported cost report. <u data-does="Edits the stage summary">Write a summary</u></div>
    <div class="card"><b>Context for the next run</b><br>Spec r14 · ${st.n} ${st.name} · 3 files</div>
    <div class="msg"><b>Spekin</b> ${st.id === 'planning' ? 'Who reads the variance view first?' : 'Ready for the next step of ' + st.name + '. Ask, or pick a file to discuss.'}</div>
    <div class="comp" data-does="Sends a message to the stage chat">Ask about ${st.name.toLowerCase()}…</div></aside>
   <section class="main"><div class="tabs">${tabs}</div>
    <div class="wa"><div data-pane="work">${st.work}</div><div data-pane="files" hidden>${files}</div></div></section>
   <aside class="insp"><h4>${st.name} readiness <span class="pill">2 of 4</span></h4>
    <div class="ck"><i></i>Spec accepted</div><div class="ck"><i></i>Decisions recorded</div><div class="ck"><i class="o"></i>Contracts pass</div><div class="ck"><i class="o"></i>Owner sign-off</div>
    <div class="out-part" data-feature="F683" style="padding:4px">${mk('part', 'F683', 'readiness rows')}
     <div class="kv"><span>Stage files</span><span>${v('files')}</span></div><div class="kv"><span>Task progress</span><span>${v('tasks')}</span></div><div class="kv"><span>Branch</span><span>${v('branch')}</span></div><div class="kv"><span>Uncommitted</span><span>${v('unc')}</span></div></div>
    <div class="card out-new" data-feature="F684"><b>Tasks</b> ${mk('new', 'F684', 'tasks.json')}<div class="task">☑ <s>Import cost report</s></div><div class="task">☑ <s>Variance per package</s></div><div class="task">☐ Alert over 2%</div><div class="task">☐ Look-ahead 3 weeks</div></div>
   </aside></div>
  <div class="st"><span>${v('status')}</span><span class="sp"></span><span>${st.S} · Item 91 shared stage layout</span></div>
  <div class="note" style="left:270px;bottom:44px"><b>${esc(st.notes[0][0])}:</b> ${esc(st.notes[0][1])}</div>
  <div class="note" style="right:270px;bottom:44px"><b>${esc(st.notes[1][0])}:</b> ${esc(st.notes[1][1])}</div>
  <div class="note" style="right:270px;top:440px;max-width:240px"><b>Click Files:</b> the folder Explorer and document viewer open in the work area, for every project type (F680, F681).</div>
 </div>`;
  const stories = own.map((o) => `<li>${mk(o.kind, o.f, o.label)}<br><b>Exists:</b> <code>${esc(o.where)}</code><br><b>Missing:</b> ${esc(o.missing)}</li>`).join('');
  const aside = `<div class="aside">
  <div class="ac"><h5>Stories · NEW and PARTIAL (nothing removed)</h5><ul>${stories}</ul></div>
  <div class="ac"><h5>What each project type supplies</h5><ul><li><b>Demo sample:</b> ${esc(st.supply.demo)}</li><li><b>Native live:</b> ${esc(st.supply.native)}</li><li><b>Linked folder:</b> ${esc(st.supply.linked)}</li></ul>
   <h5 style="margin-top:12px">Where it lives</h5><ul><li>Base (kept): <code>apps/web/src/shell/ProjectShell.tsx</code>, demo ${esc(st.demoScreen)}</li><li>Becomes one <code>StageLayout</code> fed by a per-source adapter</li><li>Retired: <code>${esc(st.retire)}</code>; the separate stage branches of <code>LiveProjectShell.tsx</code></li></ul></div>
  <div class="ac"><h5>States (Entry · Data)</h5><ul><li><b>Demo sample</b> · Home › Demo projects › Meranti Yard › ${st.n} ${st.name} · sample/meranti-yard</li><li><b>Native live</b> · Home › your project › ${st.n} ${st.name} · /api/projects/{id}</li><li><b>Linked folder</b> · Home › linked card › ${st.n} ${st.name} · /api/links/{id}</li><li><b>Files tab</b> · any of the three › Files · the stage folder</li></ul>
   <h5 style="margin-top:12px">How to read</h5><ul><li>${mk('new', 'F…', 'new')} yellow: not in the demo layout today</li><li>${mk('part', 'F…', 'partial')} amber dashed: exists for one project type only</li><li>Navy note: behaviour a still cannot show</li></ul></div>
 </div>`;
  const shot = (k, cap, url) => `<figure class="shot"><img src="before/${st.id}-${k}.png" alt="${esc(cap)}" width="1440" height="900"><figcaption><b>${esc(cap)}</b><span>${esc(url)}</span></figcaption></figure>`;
  const before = `<div class="shots">
  ${shot('demo', 'Demo project (the reference): ProjectShell.tsx', '/p/meranti-yard/' + st.id)}
  ${shot('linked', 'Linked folder: LinkedProjectScreen + LinkedStageViews (0c0c2ac)', '/l/milestonium?stage=' + st.id)}
  ${shot('native', 'Native live: LiveProjectShell + RealStageViews', '/p/meranti-live/' + st.id)}
  ${shot('linkedfiles', 'Linked folder, Files tab: LinkedFilesExplorer (only here today)', '/l/milestonium?stage=' + st.id + '&tab=files')}
 </div>`;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${st.S} · ${st.n} ${st.name} · shared stage layout</title><style>${STYLE}</style></head>
<body data-s="demo" data-screen="${st.S}">
<div class="hd"><div class="t"><div class="ey">${st.S} · ${st.n} ${st.name.toUpperCase()} · ITEM 91 · ONE SHARED STAGE LAYOUT</div><h1>${st.n} ${st.name}: one layout for demo, native and linked projects</h1>
<p class="ext"><b>Extends</b> the demo stage (${esc(st.demoScreen)}) and adds what only linked folders have today. <b>Lives in</b> /p/:project/${st.id} and /l/:link?stage=${st.id}, drawn by one component.</p></div>
<div class="seg" role="group" aria-label="Before or After"><button type="button" class="vw" data-v="before" aria-pressed="false" data-does="Shows today's app: real screenshots">Before</button><button type="button" class="vw" data-v="after" aria-pressed="true" data-does="Shows the shared layout">After</button></div></div>
<div class="bar" id="srcbar"><span class="lb">State</span><div class="seg" role="group" aria-label="Project type"><button type="button" class="vs" data-s="demo" aria-pressed="true" data-does="Fills the layout from the demo sample">Demo sample</button><button type="button" class="vs" data-s="native" aria-pressed="false" data-does="Fills the layout from a native live project">Native live</button><button type="button" class="vs" data-s="linked" aria-pressed="false" data-does="Fills the layout from a linked folder">Linked folder</button><button type="button" class="vs" data-s="files" aria-pressed="false" data-does="Opens the Files tab">Files tab</button></div></div>
<div class="view" data-view="after">${win}${aside}</div>
<div class="view" data-view="before" hidden>${before}</div>
<script>
const $=(q)=>[...document.querySelectorAll(q)];
$('.vw').forEach(b=>b.onclick=()=>{$('.vw').forEach(x=>x.setAttribute('aria-pressed',x===b));$('.view').forEach(v=>v.hidden=v.dataset.view!==b.dataset.v);document.getElementById('srcbar').hidden=b.dataset.v==='before';});
$('.vs').forEach(b=>b.onclick=()=>{$('.vs').forEach(x=>x.setAttribute('aria-pressed',x===b));const f=b.dataset.s==='files';if(!f)document.body.dataset.s=b.dataset.s;document.querySelector('[data-pane=work]').hidden=f;document.querySelector('[data-pane=files]').hidden=!f;$('.tab').forEach(t=>t.classList.toggle('on',f?t.textContent==='Files':t.dataset.tab===${JSON.stringify(st.active)}));});
</script></body></html>`;
}

const out = process.argv[2];
if (!out) throw new Error('usage: build-frames.mjs <out-dir> [--push <project>]');
mkdirSync(out, { recursive: true });
const pages = STAGES.map((st, i) => [`${st.n}-${st.id}.html`, board(st, i)]);
for (const [name, html] of pages) writeFileSync(join(out, name), html);
console.log('wrote', pages.length, 'pages to', out, pages.map(([n, h]) => n + ' ' + h.length + 'B').join(', '));
const at = process.argv.indexOf('--push');
if (at > 0) {
  const project = process.argv[at + 1];
  const base = process.env.SPEKIN_URL || 'http://127.0.0.1:5173';
  for (const [name, content] of pages) {
    const res = await fetch(`${base}/od/api/projects/${encodeURIComponent(project)}/files`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, content }) });
    console.log('push', name, res.status);
    if (!res.ok) process.exitCode = 1;
  }
}
