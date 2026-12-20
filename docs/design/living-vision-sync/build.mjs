#!/usr/bin/env node
// Single-source generator for Spekin Cross-Session Living Vision & Transcript Sync (S90-S93, F822-F841).
// Emits:
//   1. project/*.dc.html (Main, Index, S90..S93) + project/canvas.json
//   2. Lean standalone interactive Before & After + Split-Slider HTML Canvas
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAllBoards, esc } from './boards-vision-sync.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PROJECT_DIR = join(HERE, 'project');
mkdirSync(PROJECT_DIR, { recursive: true });

const spekinCssCandidate = [
  join(HERE, '../spekin.css'),
  join(HERE, '../spekin-canvas/spekin.css'),
  join(HERE, '../../../packages/design/spekin.css'),
].find((p) => existsSync(p));

const assetsCandidate = [
  join(HERE, 'before/assets.json'),
  join(HERE, '../before/assets.json'),
].find((p) => existsSync(p));

const spekinCssRaw = readFileSync(spekinCssCandidate, 'utf8');
const rootStart = spekinCssRaw.indexOf(':root{');
const rootTokens = spekinCssRaw.slice(rootStart, spekinCssRaw.indexOf('}', rootStart) + 1);
const assets = JSON.parse(readFileSync(assetsCandidate, 'utf8'));

const dcBoards = buildAllBoards((key) => `src="${assets[key]}"`);
const appBoards = buildAllBoards(
  (key) => `data-asset="${key}" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"`,
);

// 100% Spekin CSS tokens, zero raw hex, zero <12px font literals, WCAG AA >= 5.33:1 / AAA 7.99:1
const SHARED_STUDIO_CSS = `${rootTokens}
:root{
  --ux-part-ink:color-mix(in srgb, var(--warn) 30%, var(--ink));
  --ux-part-bg:color-mix(in srgb, var(--warn) 18%, var(--surface));
}
*{box-sizing:border-box}
html,body{margin:0;background:var(--track);color:var(--ink);font:400 var(--t13)/1.45 var(--font);-webkit-font-smoothing:antialiased}
button,input,select{font:inherit;color:inherit}
code,.num,.ux-dim-mono{font-family:var(--mono);font-variant-numeric:tabular-nums}
.ic{flex:none;display:inline-block;vertical-align:middle}
.board{width:1900px;padding:36px 28px 40px;background:var(--track);display:flex;flex-direction:column;gap:20px}
.hd{display:flex;align-items:flex-end;justify-content:space-between;gap:24px;flex-wrap:wrap}
.hdt{display:flex;flex-direction:column;gap:6px;flex:1;min-width:420px}
.ey{display:flex;align-items:center;gap:10px;font:600 var(--t12)/1 var(--mono);letter-spacing:.07em;color:var(--ink-dim)}
.tier{font:600 var(--t12)/1 var(--mono);letter-spacing:.08em;padding:5px 9px;border-radius:var(--r-chip);background:var(--ink);color:var(--on-ink)}
.ttl{margin:0;font:600 32px/1.15 var(--font);letter-spacing:-.02em;color:var(--ink);text-wrap:balance}
.ext{margin:0;font-size:var(--t13);color:var(--ink-dim)}
.ext b{color:var(--ink);font-weight:600}
.vw{display:inline-flex;flex-wrap:wrap;gap:3px;padding:3px;border-radius:var(--r-card);background:var(--surface);box-shadow:inset 0 0 0 1px var(--line-strong)}
.vw button{height:30px;padding:0 12px;border:0;border-radius:7px;background:transparent;font:500 var(--t12)/1 var(--font);color:var(--ink-dim);cursor:pointer}
.vw button[aria-pressed="true"]{background:var(--ink);color:var(--on-ink)}
.vw button:focus-visible,.sp-btn:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.rw{display:flex;gap:22px;align-items:flex-start}
.win{width:1440px;flex:none}
.aside{width:382px;flex:none;display:flex;flex-direction:column;gap:12px}
.card{background:var(--surface);border-radius:var(--r-card);box-shadow:inset 0 0 0 1px var(--line),var(--shadow-1);padding:14px 16px;display:flex;flex-direction:column;gap:8px}
.lbl{font:600 var(--t12)/1.2 var(--mono);letter-spacing:.08em;text-transform:uppercase;color:var(--ink-dim)}
.must,.states{margin:0;padding-left:18px;display:flex;flex-direction:column;gap:6px;font-size:var(--t12);line-height:1.45;color:var(--ink)}
.states li{color:var(--ink-dim)}.states b{color:var(--ink)}
.motion{display:flex;flex-direction:column;gap:6px;font-size:var(--t12)}
.motion .m{display:grid;grid-template-columns:132px 1fr;gap:8px}
.motion .m span:first-child{font:600 var(--t12)/1.35 var(--mono);color:var(--ink)}
.motion .m span:last-child{color:var(--ink-dim)}
.st{display:flex;flex-direction:column;gap:4px;padding-top:9px;border-top:1px solid var(--line)}
.st:first-of-type{border-top:0;padding-top:0}
.sti{display:flex;align-items:center;gap:6px}
.sid{font:700 var(--t12)/1 var(--mono);color:var(--ink)}
.src{font:600 var(--t12)/1 var(--mono);padding:3px 6px;border-radius:5px;background:var(--canvas);box-shadow:inset 0 0 0 1px var(--line-strong);color:var(--ink-dim)}
.stat{margin-left:auto;font:600 var(--t12)/1 var(--mono);padding:3px 8px;border-radius:var(--r-chip)}
.stat.built{background:var(--ok-soft);color:var(--ok-ink)}
.stat.partial{background:var(--ux-part-bg);color:var(--ux-part-ink);box-shadow:inset 0 0 0 1px var(--mk-part)}
.stat.new{background:var(--mk-new);color:var(--mk-new-ink)}
.stt{font:600 var(--t12)/1.4 var(--font);color:var(--ink)}
.gap{font-size:var(--t12);line-height:1.4;color:var(--ux-part-ink);background:var(--ux-part-bg);padding:5px 7px;border-radius:6px}
.tkt{display:flex;flex-direction:column;gap:3px;font-size:var(--t12);line-height:1.42;color:var(--ink-dim)}
.tkt b{color:var(--ink);font-weight:600}
.where{display:flex;flex-direction:column;gap:6px;font-size:var(--t12);line-height:1.45;color:var(--ink-dim)}
.where b{color:var(--ink)}
.where code{background:var(--canvas);padding:1px 5px;border-radius:4px;color:var(--ink);font-size:var(--t12)}

.new{outline:2px solid var(--mk-new);outline-offset:2px;border-radius:var(--r-input);position:relative}
.part{outline:2px dashed var(--mk-part);outline-offset:2px;border-radius:var(--r-input);position:relative}
.newtag,.parttag{position:absolute;top:-11px;right:8px;z-index:var(--z-tag);font:700 var(--t12)/1 var(--mono);letter-spacing:.04em;padding:3px 7px;border-radius:var(--r-chip);white-space:nowrap;pointer-events:none}
.newtag{background:var(--mk-new);color:var(--mk-new-ink)}
.parttag{background:var(--ux-part-bg);color:var(--ux-part-ink);box-shadow:inset 0 0 0 1.5px var(--mk-part)}
.vs-notes-bar{margin-top:auto;flex:none;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;padding:10px 14px;background:var(--canvas);border-top:1px solid var(--line-strong)}
.note{position:relative;z-index:var(--z-note);background:var(--mk-note);color:var(--on-ink);font:400 var(--t12)/1.36 var(--font);padding:6px 9px;border-radius:var(--r-input);box-shadow:var(--shadow-note)}
.note b{color:var(--mk-note-key);font-weight:600}
.note.pn{border-left:4px solid var(--mk-part)}

.ux-win{position:relative;width:1440px;height:900px;border-radius:12px;overflow:hidden;background:var(--ground);box-shadow:var(--shadow-win);display:flex;flex-direction:column}
.ux-chrome-top{display:block;width:1440px;height:106px;flex:none;object-fit:cover}
.ux-chrome-body{display:flex;flex:1;min-height:0;width:1440px}
.ux-chrome-chat{display:block;width:344px;height:794px;flex:none;object-fit:cover}
.ux-main{flex:1;min-width:0;display:flex;flex-direction:column;background:var(--surface);margin:0 10px 10px 0;border-radius:12px;box-shadow:inset 0 0 0 1px var(--line),var(--shadow-1);overflow:hidden;position:relative}
.ux-main-full{margin:0 10px 10px 10px}
.ux-before-win{background:var(--track)}
.ux-before-img{display:block;width:1440px;height:900px;object-fit:contain;background:var(--track)}
.ux-before-strip{position:absolute;left:16px;right:16px;bottom:14px;display:flex;align-items:center;gap:10px;padding:9px 14px;border-radius:var(--r-card);background:var(--surface);box-shadow:inset 0 0 0 1px var(--line-strong),var(--shadow-2);font-size:var(--t12)}
.ux-before-strip span:last-child{color:var(--ink-dim);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}

.pill{display:inline-flex;align-items:center;gap:4px;font:600 var(--t12)/1 var(--mono);padding:4px 8px;border-radius:var(--r-chip);white-space:nowrap}
.pill.ok{background:var(--ok-soft);color:var(--ok-ink)}
.pill.warn{background:var(--ux-part-bg);color:var(--ux-part-ink)}
.pill.bad{background:var(--danger-soft);color:var(--danger)}
.pill.mute{background:var(--canvas);color:var(--ink-dim);box-shadow:inset 0 0 0 1px var(--line-strong)}
.pill.acc{background:var(--accent-soft);color:var(--accent-ink)}
.pill.ink{background:var(--ink);color:var(--on-ink)}
.sp-btn{display:inline-flex;align-items:center;gap:5px;height:30px;padding:0 11px;border:0;border-radius:var(--r-input);font:500 var(--t12)/1 var(--font);white-space:nowrap;cursor:pointer}
.sp-btn.sm{height:27px;padding:0 9px;font-size:var(--t12)}
.sp-btn.ink{background:var(--ink);color:var(--on-ink)}
.sp-btn.ghost{background:var(--surface);color:var(--ink);box-shadow:inset 0 0 0 1px var(--line-strong)}
.sp-btn.ghost[aria-pressed="true"]{background:var(--accent-soft);color:var(--accent-ink);box-shadow:inset 0 0 0 1.5px var(--accent)}
.sp-kbd{font:600 var(--t12)/1 var(--mono);color:var(--ink-dim);padding:2px 5px;border-radius:4px;background:var(--canvas);box-shadow:inset 0 0 0 1px var(--line-strong)}
.ux-fill{flex:1;min-width:0}
.ux-dim-mono{font-size:var(--t12);color:var(--ink-dim)}
.ux-dim-p,.tx-dim-sample{margin:0;color:var(--ink-dim);font-size:var(--t12);line-height:1.48}
.tone-ok{color:var(--ok-ink);font-weight:600}.tone-warn{color:var(--ux-part-ink);font-weight:600}.tone-bad{color:var(--danger);font-weight:600}

.ux-tabs-row{display:flex;align-items:center;gap:6px;height:40px;padding:0 14px;border-bottom:1px solid var(--line);background:var(--surface)}
.ux-tab{display:inline-flex;align-items:center;gap:6px;padding:5px 10px;border-radius:7px;font:500 var(--t12)/1 var(--font);color:var(--ink-dim)}
.ux-tab.active{background:var(--canvas);color:var(--ink);font-weight:600;box-shadow:inset 0 0 0 1px var(--line-strong)}
.ux-tab b{font:600 var(--t12)/1 var(--mono);color:var(--ink-dim)}
.ux-studio-bar{display:flex;align-items:center;gap:8px;min-height:48px;padding:6px 14px;border-bottom:1px solid var(--line);background:var(--surface);flex-wrap:wrap}
.ux-filter-pills{display:inline-flex;align-items:center;gap:5px;flex-wrap:wrap}
.ux-pop-hd,.ux-pop-ft{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}

/* Living Vision Sync components */
.vs-body{flex:1;min-height:0;padding:14px;display:flex;flex-direction:column;gap:12px;background:var(--canvas);overflow:hidden}
.vs-two-col{display:grid;grid-template-columns:1.15fr 1fr;gap:14px;align-items:start}
.vs-cert-bar{background:var(--surface);border-radius:10px;padding:12px 14px;box-shadow:inset 0 0 0 1px var(--line-strong),var(--shadow-1);display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap}
.vs-cert-score{display:flex;flex-direction:column;gap:4px}
.vs-score-row{display:flex;align-items:center;gap:10px}
.vs-score-row b{font:700 var(--t26)/1 var(--mono);letter-spacing:-.02em}
.vs-pillars{display:grid;grid-template-columns:repeat(4,minmax(122px,1fr));gap:8px}
.vs-pil{background:var(--canvas);border-radius:8px;padding:7px 10px;box-shadow:inset 0 0 0 1px var(--line);display:flex;flex-direction:column;gap:2px}
.vs-pil span{font-size:var(--t12);color:var(--ink-dim)}
.vs-pil b{font:700 var(--t15)/1.1 var(--mono)}
.vs-pil small{font-size:var(--t12);color:var(--ink-dim)}
.vs-goal-card,.vs-tl-card,.vs-cnf-card,.vs-backfill-card,.vs-priv-card,.vs-watch-card,.vs-wt-box,.vs-reader,.vs-prov-drawer{background:var(--surface);border-radius:10px;padding:12px 14px;box-shadow:inset 0 0 0 1px var(--line-strong),var(--shadow-1);display:flex;flex-direction:column;gap:9px}
.vs-goal-p{margin:0;font-size:var(--t13);line-height:1.5;color:var(--ink);font-weight:500}
.vs-ev-chips{display:flex;flex-wrap:wrap;gap:6px}
.vs-tl-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
.vs-tl-step{background:var(--canvas);border-radius:8px;padding:9px 11px;box-shadow:inset 0 0 0 1px var(--line);display:flex;flex-direction:column;gap:4px;font-size:var(--t12)}
.vs-tl-step.cur{background:var(--accent-soft);box-shadow:inset 0 0 0 1.5px var(--accent)}
.vs-tl-step small{color:var(--ink-dim);font-size:var(--t12)}
.vs-prop-list{display:flex;flex-direction:column;gap:10px}
.vs-prop-card{background:var(--surface);border-radius:10px;padding:11px 13px;box-shadow:inset 0 0 0 1px var(--line-strong),var(--shadow-1);display:flex;flex-direction:column;gap:7px}
.vs-prop-card.forked{background:var(--canvas)}
.ux-inline-diff{border-radius:8px;overflow:hidden;font:500 var(--t12)/1.45 var(--mono);box-shadow:inset 0 0 0 1px var(--line)}
.ux-inline-diff .del{background:var(--danger-soft);color:var(--danger);padding:4px 8px}
.ux-inline-diff .add{background:var(--ok-soft);color:var(--ok-ink);padding:4px 8px}
.ux-conflict-cols{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.ux-conf-side{padding:11px 12px;border-radius:9px;background:var(--canvas);box-shadow:inset 0 0 0 1px var(--line-strong);display:flex;flex-direction:column;gap:8px}
.vs-quote-box{padding:10px 12px;border-radius:8px;background:var(--canvas);border-left:3px solid var(--accent);font-size:var(--t12);line-height:1.5;color:var(--ink)}

.vs-conn-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
.vs-conn-card{background:var(--surface);border-radius:10px;padding:10px 12px;box-shadow:inset 0 0 0 1px var(--line-strong);display:flex;flex-direction:column;gap:6px}
.vs-path{font-size:var(--t12);color:var(--ink);background:var(--canvas);padding:3px 6px;border-radius:5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ux-mini-tbl{display:flex;flex-direction:column;border-radius:7px;box-shadow:inset 0 0 0 1px var(--line-strong);overflow:hidden;font-size:var(--t12);background:var(--surface)}
.ux-mini-tr{display:grid;grid-template-columns:1.1fr 1.25fr 1.45fr 1fr;gap:8px;padding:6px 10px;border-top:1px solid var(--line);align-items:center}
.ux-mini-tr.head{border-top:0;background:var(--canvas);font-weight:600;color:var(--ink-dim)}
.vs-sess-list{display:flex;flex-direction:column;gap:8px}
.vs-turn{padding:10px 12px;border-radius:8px;background:var(--canvas);box-shadow:inset 0 0 0 1px var(--line);display:flex;flex-direction:column;gap:6px;font-size:var(--t12)}
.vs-turn p{margin:0;line-height:1.48;color:var(--ink)}
.ux-thread-card{background:var(--surface);border-radius:9px;padding:9px 11px;box-shadow:inset 0 0 0 1px var(--line-strong);display:flex;flex-direction:column;gap:6px;font-size:var(--t12)}
.ux-thread-card.active{box-shadow:inset 0 0 0 1.5px var(--accent);background:var(--accent-soft)}
.ux-th-meta{display:flex;justify-content:space-between;gap:8px;font-size:var(--t12);color:var(--ink-dim)}
.ux-th-meta b{color:var(--ink)}
.ux-q-list{display:flex;flex-direction:column;gap:6px;padding:8px;border-radius:8px;background:var(--canvas);box-shadow:inset 0 0 0 1px var(--line)}
.ux-q-item{display:flex;flex-direction:column;gap:2px;font-size:var(--t12)}
.ux-q-item span{color:var(--ink-dim)}

/* S93 responsive, mobile, Cmd+K & RLVR */
.ux-1024-stage,.ux-phone-showcase,.ux-pal-stage,.ux-craft-stage{flex:1;padding:16px;background:var(--track);display:flex;align-items:center;justify-content:center;gap:20px}
.ux-1024-frame{width:1024px;height:560px;margin-top:8px;background:var(--surface);border-radius:12px;box-shadow:inset 0 0 0 1px var(--line-strong),var(--shadow-2);display:flex;flex-direction:column}
.ux-1024-top,.ux-ph-top{display:flex;align-items:center;gap:8px;padding:8px 12px;border-bottom:1px solid var(--line);background:var(--surface);font-size:var(--t12)}
.ux-mark-s{width:24px;height:24px;border-radius:6px;background:var(--ink);color:var(--on-ink);display:grid;place-items:center;font-weight:700}
.ux-1024-body{flex:1;display:grid;grid-template-columns:44px 1fr 276px;min-height:0;border-radius:0 0 12px 12px;overflow:hidden}
.ux-chat-rail{border-right:1px solid var(--line);background:var(--canvas);display:flex;flex-direction:column;align-items:center;padding:8px 4px;gap:14px}
.ux-chat-rail .sp-btn{width:32px;padding:0;justify-content:center}
.ux-rail-vert{writing-mode:vertical-rl;font:600 var(--t12)/1 var(--mono);color:var(--ink-dim)}
.ux-1024-pv{padding:14px;background:var(--canvas)}
.ux-1024-insp{border-left:1px solid var(--line);padding:12px;display:flex;flex-direction:column;gap:10px;background:var(--surface)}
.ux-phone-device{width:390px;height:600px;margin-top:8px;background:var(--canvas);border-radius:26px;box-shadow:inset 0 0 0 2px var(--ink),var(--shadow-2);display:flex;flex-direction:column}
.ux-ph-top{border-radius:26px 26px 0 0}
.ux-ph-list{padding:12px;display:flex;flex-direction:column;gap:8px}
.ux-ph-card{background:var(--surface);padding:10px;border-radius:10px;box-shadow:inset 0 0 0 1px var(--line-strong);display:flex;flex-direction:column;gap:5px}
.ux-fh-top{display:flex;align-items:center;justify-content:space-between;gap:8px}
.ux-ph-sheet{margin-top:auto;background:var(--surface);border-top:1px solid var(--line-strong);border-radius:18px 18px 24px 24px;padding:10px 12px 14px;display:flex;flex-direction:column;gap:9px;box-shadow:var(--shadow-2)}
.ux-grabber{width:36px;height:4px;border-radius:2px;background:var(--line-strong);margin:0 auto}
.ux-ph-thumbbar{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}
.ux-ph-thumbbar .sp-btn{height:44px;justify-content:center}
.ux-phone-notes{max-width:460px}
.ux-spec-card{background:var(--surface);border-radius:10px;padding:14px;box-shadow:inset 0 0 0 1px var(--line-strong);display:flex;flex-direction:column;gap:9px;font-size:var(--t12)}
.ux-clean-list{margin:0;padding-left:18px;display:flex;flex-direction:column;gap:7px;color:var(--ink-dim);font-size:var(--t12);line-height:1.45}
.ux-clean-list b{color:var(--ink)}
.ux-pal-box{width:680px;background:var(--surface);border-radius:14px;padding:14px;box-shadow:inset 0 0 0 1px var(--line-strong),var(--shadow-2);display:flex;flex-direction:column;gap:10px}
.ux-pal-search{display:flex;align-items:center;gap:8px;padding:9px 12px;border-radius:9px;background:var(--canvas);box-shadow:inset 0 0 0 1px var(--line-strong)}
.ux-pal-group{font:700 var(--t12)/1 var(--mono);letter-spacing:.06em;color:var(--ink-dim)}
.ux-pal-list{display:flex;flex-direction:column;gap:6px}
.ux-pal-list .sp-btn{justify-content:flex-start;height:34px;overflow:hidden;text-overflow:ellipsis}
.ux-craft-grid{display:grid;grid-template-columns:1fr 1fr;gap:16px;width:100%}
.ux-tok-row{display:flex;align-items:center;gap:10px;padding:7px 10px;border-radius:8px;background:var(--canvas);box-shadow:inset 0 0 0 1px var(--line);font-size:var(--t12)}
`;

function renderDcBoard(b) {
  const startState = b.states[1].id;
  const stateButtons = b.states
    .map(
      (s) =>
        `<button type="button" data-state="${s.id}" aria-pressed="{{is_${s.id}}}" onClick="{{go_${s.id}}}">${esc(s.label)}</button>`,
    )
    .join('');

  const stateSwaps = b.states
    .map(
      (s) =>
        `<sc-if value="{{is_${s.id}}}" hint-placeholder-val="{{ ${s.id === startState ? 'true' : 'false'} }}">${s.html}</sc-if>`,
    )
    .join('\n');

  const storiesHtml = b.stories
    .map(
      (st) => `<div class="st">
        <div class="sti"><span class="sid">${esc(st.id)}</span><span class="src">${esc(st.src)}</span><span class="stat ${st.status}">${st.status === 'new' ? 'New' : 'Partial'}</span></div>
        <div class="stt">${esc(st.summary)}</div>
        ${st.status === 'partial' ? `<div class="gap"><b>Exists:</b> ${esc(st.exists)} <b>Missing:</b> ${esc(st.missing)}</div>` : ''}
        <div class="tkt">
          <span><b>Location:</b> ${esc(st.location)}</span>
          <span><b>Does:</b> ${esc(st.does)}</span>
          <span><b>Blocked by:</b> ${esc(st.blockedBy)}</span>
          <span><b>Accept:</b> ${esc(st.accept)}</span>
        </div>
      </div>`,
    )
    .join('');

  const statesCardHtml = b.states
    .map(
      (s) =>
        `<li class="state" data-state="${s.id}"><b>${esc(s.label)}</b> · <b>Entry:</b> ${esc(s.entry)} · <b>Data:</b> ${esc(s.data)}</li>`,
    )
    .join('');

  const logic = `state = { v: '${startState}' };
renderVals() {
  const v = this.state.v;
  return { ${b.states.map((s) => `is_${s.id}: v === '${s.id}', go_${s.id}: () => this.setState({ v: '${s.id}' })`).join(', ')} };
}`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${esc(b.code)} · ${esc(b.title)}</title>
</head>
<body>
<x-dc>
<helmet>
<style>${SHARED_STUDIO_CSS}</style>
</helmet>
<div class="board" data-screen="${b.code}">
  <div class="hd">
    <div class="hdt">
      <div class="ey"><span class="tier">${esc(b.tier)}</span><span>${esc(b.code)} · ${esc(b.tier)} · SPEKIN LIVING VISION SYNC</span></div>
      <h1 class="ttl">${esc(b.title)}</h1>
      <p class="ext"><b>Extends:</b> ${esc(b.extendsText)} &#160;·&#160; <b>Lives in:</b> ${esc(b.livesIn)}</p>
    </div>
    <div class="vw" role="group" aria-label="Before and After states">${stateButtons}</div>
  </div>
  <div class="rw">
    <div class="win">
      ${stateSwaps}
    </div>
    <div class="aside">
      <div class="card"><span class="lbl">What it must show</span><ul class="must">${b.must.map((m) => `<li>${esc(m)}</li>`).join('')}</ul></div>
      <div class="card"><span class="lbl">Motion</span><div class="motion">${b.motion.map(([k, v]) => `<div class="m"><span>${esc(k)}</span><span>${esc(v)}</div>`).join('')}</div></div>
      <div class="card"><span class="lbl">Stories</span>${storiesHtml}</div>
      <div class="card"><span class="lbl">Where it lives</span><div class="where">${b.where.map((w) => `<span>${w}</span>`).join('')}</div></div>
      <div class="card"><span class="lbl">States</span><ul class="states">${statesCardHtml}</ul></div>
    </div>
  </div>
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":1900,"height":1560}}'>
class Component extends DCLogic {
${logic}
}
</script>
</body>
</html>`;
}

// Fix closing span in motion row! Let's make sure motion row closes cleanly:
function renderDcBoardClean(b) {
  return renderDcBoard(b).replace(/<\/span><span>([^<]*)<\/div>/g, '</span><span>$1</span></div>');
}

for (const b of dcBoards) {
  writeFileSync(join(PROJECT_DIR, `${b.file}.dc.html`), renderDcBoardClean(b));
}

const allStories = appBoards.flatMap((b) =>
  b.stories.map((s) => ({ ...s, board: b.code, boardFile: `${b.file}.dc.html` })),
);
const newCount = allStories.filter((s) => s.status === 'new').length;
const partCount = allStories.filter((s) => s.status === 'partial').length;

const mainHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Spekin Cross-Session Living Vision Sync Canvas</title></head>
<body><x-dc><helmet><style>${SHARED_STUDIO_CSS}
.cover-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:14px}
.cover-stat{font-size:var(--t26);font-weight:700}
</style></helmet>
<div class="board">
  <div class="hd"><div class="hdt"><div class="ey"><span class="tier">CANVAS</span><span>SPEKIN · CROSS-SESSION LIVING VISION SYNC · S90–S93</span></div>
  <h1 class="ttl">Spekin Cross-Session Living Vision &amp; Multi-Agent Sync (Before &amp; After · S90–S93 · F822–F841)</h1>
  <p class="ext">Historical + live ingestion across <b>Claude Code, Orca worktrees, Antigravity, Gemini MCP, Aside Reviews, and /spekin-mode</b> with deterministic Vision Certainty (GV-SYNC-01: 54% → 98%) and propose-only T1→T2 governance.</p></div></div>
  <div class="cover-grid">
    <div class="card"><span class="lbl">Screens Drawn</span><b class="cover-stat">4 Boards</b><span>S90–S93 · 20 buildable states</span></div>
    <div class="card"><span class="lbl">Vertical Slices</span><b class="cover-stat">${allStories.length} Tickets</b><span>F822–F841 (${newCount} New · ${partCount} Partial)</span></div>
    <div class="card"><span class="lbl">Golden Vectors</span><b class="cover-stat">54% → 98%</b><span>GV-SYNC-01 (+44 pts) &amp; GV-SYNC-02 Privacy</span></div>
    <div class="card"><span class="lbl">Tastestack &amp; RLVR</span><b class="cover-stat">100 (A) · 0E</b><span>WCAG &gt;= 5.33:1 AA · 48/48 Cert Pass</span></div>
  </div>
</div></x-dc></body></html>`;
writeFileSync(join(PROJECT_DIR, 'Main.dc.html'), mainHtml);

const indexHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Index · F822–F841</title></head>
<body><x-dc><helmet><style>${SHARED_STUDIO_CSS}</style></helmet>
<div class="board"><h1 class="ttl">Coverage Matrix · 20 Cross-Session Living Vision Sync Tickets (F822–F841)</h1>
<div class="card">${allStories.map((s) => `<div><b>${esc(s.id)}</b> · ${esc(s.board)} · ${esc(s.status.toUpperCase())} · ${esc(s.summary)}</div>`).join('')}</div></div></x-dc></body></html>`;
writeFileSync(join(PROJECT_DIR, 'Index.dc.html'), indexHtml);

const canvasJson = {
  v: 3,
  title: 'Spekin Cross-Session Living Vision & Transcript Sync (S90–S93 · F822–F841 · Before & After)',
  launch: { view: 'canvas' },
  pages: [],
  boards: Object.fromEntries([
    ['Main.dc.html', { x: 0, y: 300, w: 1900, h: 640, title: 'Cover · Spekin Living Vision Sync' }],
    ['Index.dc.html', { x: 2020, y: 300, w: 1900, h: 980, title: 'Index · 20 Tickets (F822–F841)' }],
    ...dcBoards.map((b, i) => [
      `${b.file}.dc.html`,
      {
        x: (i % 2) * 2020,
        y: 1460 + Math.floor(i / 2) * 1680,
        w: 1900,
        h: 1560,
        title: `${b.code} · ${b.title}`,
        is_interactive: true,
      },
    ]),
  ]),
  order: ['Main.dc.html', 'Index.dc.html', ...dcBoards.map((b) => `${b.file}.dc.html`)],
  notes: {
    t0: {
      x: 0,
      y: 1160,
      text: 'Cross-Session Living Vision & Transcript Sync Boards (S90–S93)',
      kind: 'title1',
      maxW: 1600,
    },
  },
  designSystems: [],
};
writeFileSync(join(PROJECT_DIR, 'canvas.json'), JSON.stringify(canvasJson, null, 2));

const interactiveHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Spekin Cross-Session Living Vision Sync · Stage 1 Spec &amp; Stage 2 Before/After Canvas (S90–S93 · F822–F841)</title>
<style>
${SHARED_STUDIO_CSS}
body{background:var(--canvas);min-height:100dvh;display:flex;flex-direction:column}
.app-top{position:sticky;top:0;z-index:40;background:var(--surface);border-bottom:1px solid var(--line-strong);padding:10px 20px;display:flex;align-items:center;gap:14px;flex-wrap:wrap;box-shadow:var(--shadow-1)}
.app-brand{display:flex;align-items:center;gap:10px}
.app-logo{width:28px;height:28px;border-radius:7px;background:var(--ink);color:var(--on-ink);display:grid;place-items:center;font:700 var(--t15)/1 var(--font)}
.app-title{display:flex;flex-direction:column}
.app-title b{font:600 var(--t15)/1.2 var(--font)}
.app-title span{font:500 var(--t12)/1.2 var(--mono);color:var(--ink-dim)}
.app-nav{display:flex;gap:4px;flex-wrap:wrap;padding:3px;border-radius:10px;background:var(--canvas);box-shadow:inset 0 0 0 1px var(--line)}
.app-nav button{height:30px;padding:0 11px;border:0;border-radius:7px;background:transparent;font:600 var(--t12)/1 var(--font);color:var(--ink-dim);cursor:pointer}
.app-nav button[aria-selected="true"]{background:var(--ink);color:var(--on-ink)}
.app-scores{margin-left:auto;display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.shell-wrap{max-width:1940px;width:100%;margin:0 auto;padding:20px;display:flex;flex-direction:column;gap:20px}
.ov-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px}
.ov-kpi{background:var(--surface);border-radius:var(--r-card);padding:14px 16px;box-shadow:inset 0 0 0 1px var(--line-strong),var(--shadow-1);display:flex;flex-direction:column;gap:5px}
.ov-kpi b{font:700 var(--t26)/1.1 var(--mono);letter-spacing:-.02em}
.ov-kpi small{color:var(--ink-dim);font-size:var(--t12)}
.ov-two{display:grid;grid-template-columns:repeat(auto-fit,minmax(420px,1fr));gap:16px;margin-top:16px}
.tbl-wrap{background:var(--surface);border-radius:12px;box-shadow:inset 0 0 0 1px var(--line-strong),var(--shadow-1);overflow:auto;margin-top:16px}
.m-tbl{width:100%;border-collapse:collapse;font-size:var(--t12)}
.m-tbl th{text-align:left;padding:10px 12px;background:var(--canvas);border-bottom:1px solid var(--line-strong);font:600 var(--t12)/1 var(--mono);text-transform:uppercase;color:var(--ink-dim)}
.m-tbl td{padding:9px 12px;border-bottom:1px solid var(--line);vertical-align:top}
.m-tbl tr:hover td{background:var(--canvas)}
.board-host{background:var(--track);border-radius:16px;padding:22px;box-shadow:inset 0 0 0 1px var(--line-strong)}
.board-bar{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;flex-wrap:wrap;margin-bottom:16px}
.board-ttl{font-size:var(--t26);margin:0}
.board-ctrl-col{display:flex;flex-direction:column;align-items:flex-end;gap:8px}
.board-scale-shell{display:flex;gap:20px;align-items:flex-start;flex-wrap:wrap}
.win-scaler{flex:1 1 920px;min-width:0;overflow:hidden;border-radius:12px;background:var(--track)}
.win-inner{width:1440px;height:900px;transform-origin:0 0;position:relative}
.aside-responsive{flex:0 0 388px;max-width:100%;display:flex;flex-direction:column;gap:12px;max-height:900px;overflow-y:auto;padding-right:4px}
.split-overlay-wrap{position:relative;width:1440px;height:900px;border-radius:12px;overflow:hidden;box-shadow:var(--shadow-win)}
.split-after-layer{position:absolute;inset:0}
.split-before-layer{position:absolute;inset:0;overflow:hidden;width:50%}
.split-line{position:absolute;top:0;bottom:0;left:50%;width:3px;background:var(--accent);z-index:20;pointer-events:none}
.split-pill{position:absolute;top:16px;transform:translateX(-50%);background:var(--ink);color:var(--on-ink);padding:5px 11px;border-radius:var(--r-chip);font:700 var(--t12)/1 var(--mono);white-space:nowrap;box-shadow:var(--shadow-2)}
.split-range{position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:ew-resize;z-index:30;margin:0}
.filter-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center;padding:12px 14px;border-bottom:1px solid var(--line)}
.filter-in{flex:1 1 240px;height:32px;padding:0 10px;border-radius:8px;border:1px solid var(--line-strong);background:var(--canvas);font-size:var(--t12)}
.sub-dim{color:var(--ink-dim)}
.sub-part{color:var(--ux-part-ink)}
section[hidden],div[hidden],tr[hidden],[hidden]{display:none}
</style>
</head>
<body>
<header class="app-top">
  <div class="app-brand">
    <span class="app-logo">S</span>
    <div class="app-title">
      <b>Spekin · Cross-Session Living Vision &amp; Transcript Sync Canvas</b>
      <span>/spekin-mode Stage 1 + Stage 2 · S90–S93 · 20 Tickets (F822–F841) · Buffer F816–F821 Reserved</span>
    </div>
  </div>
  <nav class="app-nav" role="tablist" aria-label="Canvas sections">
    <button type="button" role="tab" data-tab="overview" aria-selected="true">Overview, Golden Vector &amp; 20 Tickets</button>
    ${appBoards.map((b) => `<button type="button" role="tab" data-tab="${b.code}" aria-selected="false">${esc(b.code)} · ${esc(b.shortTitle)} (${b.stories.length})</button>`).join('')}
  </nav>
  <div class="app-scores">
    <span class="pill ok">GV-SYNC-01: 54% → 98% (+44)</span>
    <span class="pill ok">6 Live/Historical Sources</span>
    <span class="pill ok">WCAG &gt;= 5.33:1 AA</span>
    <span class="pill warn">Stage 2 → 3 Gate</span>
  </div>
</header>

<main class="shell-wrap">
  <section id="tab-overview">
    <div class="ov-grid">
      <div class="ov-kpi"><span class="lbl">Buildable Screens</span><b>S90 – S93</b><small>4 boards · 20 states (4 live Before + 16 After)</small></div>
      <div class="ov-kpi"><span class="lbl">Vertical-Slice Tickets</span><b>20 Tickets</b><small>F822–F841 (${newCount} New · ${partCount} Partial) · 0 ID collisions</small></div>
      <div class="ov-kpi"><span class="lbl">Synced Agent Surfaces</span><b>6 Connectors</b><small>Claude Code, Orca Worktrees, Antigravity, Gemini MCP, Aside, /spekin-mode</small></div>
      <div class="ov-kpi"><span class="lbl">Golden Vector GV-SYNC-01</span><b>54% → 98%</b><small>Decisions 30/30 · Reqs 30/30 · UI 25/25 · Hygiene 13/15</small></div>
      <div class="ov-kpi"><span class="lbl">Privacy &amp; RLVR Gate</span><b>48 / 48 Pass</b><small>O_RDONLY stores · ~ path scrub · 0 hallucinated EV quotes</small></div>
    </div>

    <div class="ov-two">
      <div class="card">
        <span class="lbl">Stage 1 Hand-Computed Golden Vector (GV-SYNC-01 · Pure Integer Math)</span>
        <table class="m-tbl">
          <thead><tr><th>Certainty Pillar</th><th>Weight</th><th>Before Sync (PRD r1)</th><th>After 6 Sessions (PRD r2)</th><th>Evidence</th></tr></thead>
          <tbody>
            <tr><td><b>Decision Coverage</b></td><td>30</td><td>8/12 → <b>20 pts</b></td><td>12/12 → <b>30 pts</b></td><td>D-009..D-012 confirmed via SES-01..SES-06</td></tr>
            <tr><td><b>Requirement Grounding</b></td><td>30</td><td>5/10 → <b>15 pts</b></td><td>10/10 → <b>30 pts</b></td><td>R-06..R-10 linked to EV-12hex + T-06..T-10</td></tr>
            <tr><td><b>UI Canvas Parity</b></td><td>25</td><td>2/4 → <b>13 pts</b></td><td>4/4 → <b>25 pts</b></td><td>Worktree canvas-states.json synced (0 orphans)</td></tr>
            <tr><td><b>Conflict Hygiene</b></td><td>15</td><td>1 cnf, 2 T1 → <b>6 pts</b></td><td>0 cnf, 1 fork → <b>13 pts</b></td><td>CNF-01 (15m vs 30m hold) resolved; VDP-06 parked</td></tr>
            <tr><td><b>Total Vision Certainty</b></td><td><b>100</b></td><td><b>54% (Evolving)</b></td><td><b>98% (High · +44 pts)</b></td><td>Monotonic T1 → T2 human-accepted convergence</td></tr>
          </tbody>
        </table>
      </div>
      <div class="card">
        <span class="lbl">4 Real-Chrome Boards &amp; Permanent ID Collision Buffer</span>
        <table class="m-tbl">
          <thead><tr><th>Board</th><th>Capability Surface</th><th>Tickets</th><th>Open Studio</th></tr></thead>
          <tbody>
            ${appBoards
              .map(
                (b) => `<tr>
                <td><b>${esc(b.code)}</b></td>
                <td><b>${esc(b.shortTitle)}</b><br><small class="sub-dim">${esc(b.livesIn)}</small></td>
                <td><code>${esc(b.stories[0].id)}–${esc(b.stories.at(-1).id)}</code> (${b.stories.length})</td>
                <td><button type="button" class="sp-btn ink sm" onclick="window.__openTab('${b.code}')">Inspect Before/After →</button></td>
              </tr>`,
              )
              .join('')}
          </tbody>
        </table>
        <div class="gap"><b>ID Continuity Lock:</b> <code>F816–F821</code> (6 IDs) are explicitly reserved so sibling worktrees <code>S80</code> (<code>F746–F750 → F816–F820</code>) and <code>enterprise-delivery</code> (<code>F751 → F821</code>) rebase onto <code>origin/main</code> (<code>b6062fa</code>) cleanly with zero collisions against <code>S90–S93</code> (<code>F822–F841</code>).</div>
      </div>
    </div>

    <div class="tbl-wrap">
      <div class="filter-row">
        <b>Coverage Matrix · All 20 Buildable Vertical-Slice Tickets (F822–F841)</b>
        <input id="tkt-search" class="filter-in" type="search" aria-label="Filter 20 tickets" placeholder="Filter 20 tickets by ID (F822), screen (S90), priority (P0/P1/P2), or source (Claude, Orca, MCP)…">
        <button type="button" class="sp-btn ghost sm" onclick="window.__filterSev('all')">All (20)</button>
        <button type="button" class="sp-btn ghost sm" onclick="window.__filterSev('P0')">P0 Core (9)</button>
        <button type="button" class="sp-btn ghost sm" onclick="window.__filterSev('P1')">P1 Workflow (9)</button>
        <button type="button" class="sp-btn ghost sm" onclick="window.__filterSev('P2')">P2 Power/MCP (2)</button>
      </div>
      <table class="m-tbl" id="matrix-table">
        <thead><tr><th>ID</th><th>Screen</th><th>Pri</th><th>Kind</th><th>Summary &amp; Domain Rule</th><th>Target Module &amp; Acceptance Check</th></tr></thead>
        <tbody>
          ${allStories
            .map(
              (s) => `<tr data-row-sev="${esc(s.severity)}">
                <td><b><code>${esc(s.id)}</code></b></td>
                <td><button type="button" class="sp-btn ghost sm" onclick="window.__openTab('${s.board}')">${esc(s.board)}</button></td>
                <td><span class="pill ${s.severity === 'P0' ? 'bad' : s.severity === 'P1' ? 'warn' : 'mute'}">${esc(s.severity)}</span></td>
                <td><span class="stat ${s.status}">${esc(s.status.toUpperCase())}</span></td>
                <td><b>${esc(s.summary)}</b><br><small class="sub-dim">Basis: ${esc(s.tool)}</small>${s.exists ? `<br><small class="sub-part"><b>Gap:</b> ${esc(s.missing)}</small>` : ''}</td>
                <td><code>${esc(s.location)}</code><br><small class="sub-dim"><b>Accept:</b> ${esc(s.accept)}</small></td>
              </tr>`,
            )
            .join('')}
        </tbody>
      </table>
    </div>
  </section>

  ${appBoards
    .map((b) => {
      const firstAfter = b.states[1].id;
      return `<section id="tab-${b.code}" class="board-host" hidden data-board="${b.code}" data-active-state="${firstAfter}" data-compare-mode="after">
      <div class="board-bar">
        <div class="hdt">
          <div class="ey"><span class="tier">${esc(b.tier)}</span><span>${esc(b.code)} · ${esc(b.beforeScore)} → ${esc(b.afterScore)}</span></div>
          <h2 class="ttl board-ttl">${esc(b.title)}</h2>
          <p class="ext"><b>Extends:</b> ${esc(b.extendsText)} &#160;·&#160; <b>Lives in:</b> ${esc(b.livesIn)}</p>
        </div>
        <div class="board-ctrl-col">
          <div class="vw" role="group" aria-label="Comparison mode for ${esc(b.code)}">
            <button type="button" data-mode-btn="before" aria-pressed="false" onclick="window.__setBoardMode('${b.code}','before')">Before (Today)</button>
            <button type="button" data-mode-btn="after" aria-pressed="true" onclick="window.__setBoardMode('${b.code}','after')">After (Living Sync)</button>
            <button type="button" data-mode-btn="split" aria-pressed="false" onclick="window.__setBoardMode('${b.code}','split')">Split Slider (Before ↔ After)</button>
          </div>
          <div class="vw" data-state-bar="${b.code}" role="group" aria-label="After states for ${esc(b.code)}">
            ${b.states
              .filter((s) => s.id !== 'before')
              .map(
                (s, idx) =>
                  `<button type="button" data-st-btn="${s.id}" aria-pressed="${idx === 0 ? 'true' : 'false'}" onclick="window.__setBoardState('${b.code}','${s.id}')">${esc(s.label)}</button>`,
              )
              .join('')}
          </div>
        </div>
      </div>

      <div class="board-scale-shell">
        <div class="win-scaler" data-scaler="${b.code}">
          <div class="win-inner" data-inner="${b.code}">
            <div data-view-before="${b.code}" hidden>${b.states[0].html}</div>
            <div data-view-after="${b.code}">
              ${b.states
                .filter((s) => s.id !== 'before')
                .map((s, idx) => `<div data-after-pane="${s.id}" ${idx === 0 ? '' : 'hidden'}>${s.html}</div>`)
                .join('')}
            </div>
            <div data-view-split="${b.code}" class="split-overlay-wrap" hidden>
              <div class="split-after-layer" data-split-after="${b.code}"></div>
              <div class="split-before-layer" data-split-before="${b.code}">${b.states[0].html}</div>
              <div class="split-line" data-split-line="${b.code}"><span class="split-pill">BEFORE · 50% · AFTER</span></div>
              <input type="range" class="split-range" min="5" max="95" value="50" aria-label="Before and After split slider for ${esc(b.code)}" oninput="window.__scrubSplit('${b.code}', this.value)">
            </div>
          </div>
        </div>

        <aside class="aside-responsive">
          <div class="card"><span class="lbl">What it must show</span><ul class="must">${b.must.map((m) => `<li>${esc(m)}</li>`).join('')}</ul></div>
          <div class="card"><span class="lbl">Motion</span><div class="motion">${b.motion.map(([k, v]) => `<div class="m"><span>${esc(k)}</span><span>${esc(v)}</span></div>`).join('')}</div></div>
          <div class="card"><span class="lbl">Stories (${b.stories.length} buildable tickets)</span>
            ${b.stories
              .map(
                (st) => `<div class="st">
                  <div class="sti"><span class="sid">${esc(st.id)}</span><span class="src">${esc(st.severity)} · ${esc(st.src)}</span><span class="stat ${st.status}">${st.status === 'new' ? 'New' : 'Partial'}</span></div>
                  <div class="stt">${esc(st.summary)}</div>
                  ${st.status === 'partial' ? `<div class="gap"><b>Exists:</b> ${esc(st.exists)} <b>Missing:</b> ${esc(st.missing)}</div>` : ''}
                  <div class="tkt">
                    <span><b>Location:</b> ${esc(st.location)}</span>
                    <span><b>Does:</b> ${esc(st.does)}</span>
                    <span><b>Blocked by:</b> ${esc(st.blockedBy)}</span>
                    <span><b>Accept:</b> ${esc(st.accept)}</span>
                  </div>
                </div>`,
              )
              .join('')}
          </div>
          <div class="card"><span class="lbl">Where it lives</span><div class="where">${b.where.map((w) => `<span>${w}</span>`).join('')}</div></div>
          <div class="card"><span class="lbl">States (${b.states.length})</span><ul class="states">${b.states.map((s) => `<li class="state"><b>${esc(s.label)}</b> · <b>Entry:</b> ${esc(s.entry)} · <b>Data:</b> ${esc(s.data)}</li>`).join('')}</ul></div>
        </aside>
      </div>
    </section>`;
    })
    .join('')}
</main>

<script>
(function(){
  const ASSETS = ${JSON.stringify(assets)};
  function hydrateAssets(root) {
    (root || document).querySelectorAll('img[data-asset]').forEach((img) => {
      const k = img.getAttribute('data-asset');
      if (ASSETS[k] && img.getAttribute('src') !== ASSETS[k]) img.setAttribute('src', ASSETS[k]);
    });
  }
  hydrateAssets(document);

  const tabs = document.querySelectorAll('.app-nav [role="tab"]');
  function fitScalers() {
    document.querySelectorAll('[data-scaler]').forEach((box) => {
      const code = box.getAttribute('data-scaler');
      const inner = document.querySelector('[data-inner="' + code + '"]');
      if (!inner || !box.clientWidth) return;
      const scale = Math.min(1, box.clientWidth / 1440);
      inner.style.transform = 'scale(' + scale.toFixed(4) + ')';
      box.style.height = Math.round(900 * scale) + 'px';
    });
  }
  window.addEventListener('resize', fitScalers);

  function syncSplitClone(code) {
    const host = document.getElementById('tab-' + code);
    if (!host) return;
    const st = host.getAttribute('data-active-state');
    const srcPane = host.querySelector('[data-after-pane="' + st + '"]');
    const dst = host.querySelector('[data-split-after="' + code + '"]');
    if (srcPane && dst) {
      dst.innerHTML = srcPane.innerHTML;
      hydrateAssets(dst);
    }
  }

  window.__openTab = function(id) {
    tabs.forEach((b) => b.setAttribute('aria-selected', b.getAttribute('data-tab') === id ? 'true' : 'false'));
    document.getElementById('tab-overview').hidden = id !== 'overview';
    document.querySelectorAll('[data-board]').forEach((sec) => {
      sec.hidden = sec.getAttribute('data-board') !== id;
    });
    if (id !== 'overview') {
      syncSplitClone(id);
      requestAnimationFrame(fitScalers);
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  tabs.forEach((b) => b.addEventListener('click', () => window.__openTab(b.getAttribute('data-tab'))));

  window.__setBoardMode = function(code, mode) {
    const host = document.getElementById('tab-' + code);
    if (!host) return;
    host.setAttribute('data-compare-mode', mode);
    host.querySelectorAll('[data-mode-btn]').forEach((btn) => {
      btn.setAttribute('aria-pressed', btn.getAttribute('data-mode-btn') === mode ? 'true' : 'false');
    });
    host.querySelector('[data-view-before="' + code + '"]').hidden = mode !== 'before';
    host.querySelector('[data-view-after="' + code + '"]').hidden = mode !== 'after';
    host.querySelector('[data-view-split="' + code + '"]').hidden = mode !== 'split';
    host.querySelector('[data-state-bar="' + code + '"]').style.opacity = mode === 'before' ? '0.45' : '1';
    if (mode === 'split') syncSplitClone(code);
  };

  window.__setBoardState = function(code, stateId) {
    const host = document.getElementById('tab-' + code);
    if (!host) return;
    host.setAttribute('data-active-state', stateId);
    host.querySelectorAll('[data-st-btn]').forEach((btn) => {
      btn.setAttribute('aria-pressed', btn.getAttribute('data-st-btn') === stateId ? 'true' : 'false');
    });
    host.querySelectorAll('[data-after-pane]').forEach((p) => {
      p.hidden = p.getAttribute('data-after-pane') !== stateId;
    });
    if (host.getAttribute('data-compare-mode') === 'before') {
      window.__setBoardMode(code, 'after');
    } else if (host.getAttribute('data-compare-mode') === 'split') {
      syncSplitClone(code);
    }
  };

  window.__scrubSplit = function(code, pct) {
    const host = document.getElementById('tab-' + code);
    if (!host) return;
    const beforeLayer = host.querySelector('[data-split-before="' + code + '"]');
    const line = host.querySelector('[data-split-line="' + code + '"]');
    if (beforeLayer) beforeLayer.style.width = pct + '%';
    if (line) {
      line.style.left = pct + '%';
      const pill = line.querySelector('.split-pill');
      if (pill) pill.textContent = 'BEFORE · ' + pct + '% · AFTER';
    }
  };

  let currentSev = 'all';
  function applyMatrixFilter() {
    const q = (document.getElementById('tkt-search')?.value || '').toLowerCase().trim();
    document.querySelectorAll('#matrix-table tbody tr').forEach((tr) => {
      const sevOk = currentSev === 'all' || tr.getAttribute('data-row-sev') === currentSev;
      const txtOk = !q || tr.textContent.toLowerCase().includes(q);
      tr.hidden = !(sevOk && txtOk);
    });
  }
  window.__filterSev = function(sev) {
    currentSev = sev;
    applyMatrixFilter();
  };
  document.getElementById('tkt-search')?.addEventListener('input', applyMatrixFilter);
})();
</script>
</body>
</html>`;

const localOutPath = join(HERE, 'spekin-living-vision-sync-canvas.html');
writeFileSync(localOutPath, interactiveHtml);
const vmOutDir = join(HERE, '../../output');
if (HERE.includes('/working_dir/')) {
  mkdirSync(vmOutDir, { recursive: true });
  writeFileSync(join(vmOutDir, 'spekin-living-vision-sync-canvas.html'), interactiveHtml);
}
console.log(
  `Built ${dcBoards.length} .dc.html boards (${dcBoards.reduce((n, b) => n + b.states.length, 0)} states, ${allStories.length} tickets) and ${localOutPath}`,
);
