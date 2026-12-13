// Item 94: the drawing kit for the canvas review feature boards (S73 to S75). It redraws today's live Design board
// chrome (LiveDesign.tsx: top bar, stage bar, Design chat, Design frames tabs, Canvas | Preview | Document | Compare,
// Takes, Hand off) with the app's own tokens, so a feature can be drawn on top of it and marked NEW or PARTIAL.

export const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
/** A NEW (yellow) or PARTIAL (amber dashed) marker with its feature ID. */
export const mk = (kind, f, label) => `<span class="mk ${kind}" data-feature="${f}">${kind === 'new' ? 'NEW' : 'PARTIAL'} · ${f}${label ? ' · ' + esc(label).toUpperCase() : ''}</span>`;
/** A navy note at a point of the window: behaviour a still cannot show. */
export const note = (x, y, key, text, w) => `<div class="note" style="left:${x}px;top:${y}px${w ? ';max-width:' + w + 'px' : ''}"><b>${esc(key)}</b> ${text}</div>`;

/** A drawn page inside a frame (the shared stage layout boards, small): a header, a stage row, a window. */
export const mini = (title, tone = '') => `<div class="pg ${tone}"><i class="pe"></i><i class="pgh" style="width:62%"></i><i class="pl" style="width:84%"></i><div class="pw"><i class="pc"></i><div class="pm"><i class="pr"></i><i class="pr" style="width:70%"></i><i class="pb"></i><i class="pr" style="width:55%"></i></div><i class="pc"></i></div><span class="pt">${esc(title)}</span></div>`;
/** Today's screenshot side of a pair, drawn as a greyed capture. */
export const shotMini = (title) => `<div class="pg shotpg"><i class="pe"></i><div class="pw"><i class="pc"></i><div class="pm"><i class="pr"></i><i class="pr" style="width:62%"></i><i class="pr" style="width:80%"></i></div></div><span class="pt">${esc(title)}</span></div>`;

/** One frame on the board, as LiveDesign.tsx Frames() draws it: title, path, rN, Draft / Accepted, takes, eye. */
export const frame = ({ title, r = 1, status = 'Draft', extra = '', body, sel = false, cls = '', x, y, w = 300, h = 190 }) =>
  `<div class="fr ${sel ? 'sel' : ''} ${cls}" style="left:${x}px;top:${y}px;width:${w}px"><div class="fh"><b>${esc(title)}</b>${r ? `<span class="r">r${r}</span>` : ''}<span class="dt ${status.startsWith('Accepted') ? 'ok' : ''}">${esc(status)}</span>${extra}<span class="sp"></span><span class="eye" data-does="Opens the frame in the Preview view">◉</span></div><div class="fb" style="height:${h}px">${body}</div></div>`;

export const STAGE_NAMES = [['01', 'Planning', 'Not started'], ['02', 'Specification', 'Not started'], ['03', 'Design', '11 to review'], ['04', 'Frontend', 'Not started'], ['05', 'Backend', 'Not started'], ['06', 'Integration', 'Not started'], ['07', 'Testing', 'Not started'], ['08', 'Deployment', 'Not started']];

/** Today's Design board window with a work area and optional extra tool-row buttons. */
export function win({ S, view = 'Canvas', crumb = 'Design frames', tools = '', work, chatSel = '03-design.html', chatMsg, pick = '' }) {
  const views = ['Canvas', 'Preview', 'Document', 'Compare'].map((v) => `<span class="vb${v === view ? ' on' : ''}" data-does="Shows the ${v} view">${v}</span>`).join('');
  const stages = STAGE_NAMES.map(([n, name, st]) => `<div class="${n === '03' ? 'on' : ''}" data-does="Opens ${name}">${n} <b>${name}</b><span>${st}</span></div>`).join('');
  return `<div class="win" data-screen="${S}">
  <div class="tb1"><span class="logo">S</span><span class="c">‹</span><b>Spekin</b><span class="dim">/ Dashboard</span><span class="c">⌘K</span><span class="c">S51</span><span class="c">☆</span><span class="c">Increment <b>First version</b></span><span class="c">Spec <b>not accepted</b></span><span class="sp"></span><span class="ok-dot">● Saved on this computer</span><span class="dim">Usage</span><span class="c">EN | ID</span></div>
  <div class="stg">${stages}</div>
  <div class="body">
   <aside class="chat"><h4>Design chat <span class="dim">· ${esc(chatSel)} selected</span></h4>
    <div class="msg"><b>Spekin</b><br>${chatMsg || 'Describe a screen. Your own agent draws it as a page on this computer; it appears on the board as a draft.'}</div>
    <div class="comp" data-does="Sends a message to the Design chat">Describe a screen to design…<span class="row"><span class="c">Local · Hermes</span><span class="sp"></span><span class="send">↑</span></span></div></aside>
   <section class="main">
    <div class="tabs"><span class="tab on">Design frames</span><span class="tab">References</span><span class="tab">Style</span><span class="tab">Design system</span></div>
    <div class="tool"><span class="vsw">${views}</span><span class="crumb">Design › <b>${esc(crumb)}</b></span><span class="sp"></span>${tools}<span class="btn" data-does="Shows the takes of the selected frame">Takes</span><span class="btn ink" data-does="Opens the coding hand-off">⇩ Hand off</span></div>
    ${pick}
    <div class="wa">${work}</div>
   </section>
  </div>
 </div>`;
}

/** The frame picker row that Preview / Compare show when there is more than one frame. */
export const pickRow = (on, names) => `<div class="pick">${names.map((n) => `<span class="btn${n === on ? ' on' : ''}" data-does="Shows ${esc(n)}">${esc(n)}</span>`).join('')}</div>`;

/** Today's phone Design screen (Frames list, Style, Review, Hand off) with a body. */
export const phone = ({ S, body, sheet = '', title = 'Frames' }) => `<div class="ph" data-screen="${S}"><div class="pht"><span class="logo">S</span><span class="c">‹</span><b>Spekin</b><span class="sp"></span><span class="c">Design ▾</span><span class="dim">Usage</span></div>
 <div class="phb"><h3>${esc(title)}</h3>${body}</div>${sheet}
 <div class="phn"><span class="on">▦<br>Frames</span><span>◐<br>Style</span><span>✉<br>Review</span><span>⇩<br>Hand off</span></div></div>`;

export const STYLE = (tokens) => `${tokens}
*{box-sizing:border-box}html,body{margin:0}body{width:1280px;font-family:var(--font);font-size:var(--t13);color:var(--ink);background:var(--ground)}
.hd{padding:20px 24px 12px;display:flex;gap:16px;align-items:flex-end}.hd .t{flex:1}.ey{font:600 var(--t11)/1.3 var(--mono);letter-spacing:.06em;color:var(--accent-ink)}
h1{font-size:var(--t26);margin:4px 0 2px;letter-spacing:-.01em}.ext{color:var(--ink-dim);margin:0;max-width:860px;line-height:1.45}
.seg{display:inline-flex;flex-wrap:wrap;border:1px solid var(--line-strong);border-radius:var(--r-chip);background:var(--surface);padding:2px}.seg button{border:0;background:none;font:600 var(--t12) var(--font);padding:6px 12px;border-radius:var(--r-chip);color:var(--ink-dim);cursor:pointer}.seg button[aria-pressed=true]{background:var(--ink);color:var(--on-ink)}
.bar{display:flex;gap:12px;align-items:center;padding:0 24px 12px}.bar .lb{font-size:var(--t11);color:var(--ink-faint);text-transform:uppercase;letter-spacing:.06em}
.view{padding:0 24px 24px}[hidden]{display:none!important}.dim{color:var(--ink-faint)}.sp{flex:1}
.win{position:relative;width:1232px;height:740px;background:var(--canvas);border-radius:12px;box-shadow:var(--shadow-win);overflow:hidden;display:grid;grid-template-columns:minmax(0,1fr);grid-template-rows:40px 44px minmax(0,1fr)}
.tb1{overflow:hidden;display:flex;align-items:center;gap:7px;padding:0 10px;border-bottom:1px solid var(--line);background:var(--surface);font-size:var(--t12);white-space:nowrap}.logo{width:22px;height:22px;border-radius:6px;background:var(--ink);color:var(--on-ink);display:grid;place-items:center;font-weight:700;flex:none}
.c{border:1px solid var(--line);border-radius:var(--r-chip);padding:2px 8px;color:var(--ink-dim);font-size:var(--t11);white-space:nowrap}.ok-dot{color:var(--ok-ink);font-size:var(--t11)}
.btn{border:1px solid var(--line-strong);border-radius:var(--r-input);padding:3px 9px;font-size:var(--t11);background:var(--surface);white-space:nowrap;color:var(--ink)}.btn.ink{background:var(--ink);color:var(--on-ink);border-color:var(--ink)}.btn.on{border-color:var(--accent);background:var(--accent-soft);color:var(--accent-ink)}
.stg{display:grid;grid-template-columns:repeat(8,1fr);border-bottom:1px solid var(--line);background:var(--surface)}.stg div{padding:5px 10px;border-right:1px solid var(--line);font-size:var(--t11);color:var(--ink-faint);overflow:hidden;white-space:nowrap}.stg b{color:var(--ink);font-size:var(--t12)}.stg span{display:block}.stg .on{box-shadow:inset 0 -2px 0 var(--accent);background:var(--accent-soft)}
.body{display:grid;grid-template-columns:240px minmax(0,1fr);min-height:0}
.chat{border-right:1px solid var(--line);background:var(--surface);padding:10px;display:flex;flex-direction:column;gap:8px;min-height:0;overflow:hidden}.chat h4{margin:0;font-size:var(--t12)}
.msg{background:var(--ground);border-radius:var(--r-card);padding:8px;font-size:var(--t11);line-height:1.45}.comp{margin-top:auto;border:1px solid var(--line-strong);border-radius:var(--r-input);padding:8px;color:var(--ink-faint);font-size:var(--t11)}.comp .row{display:flex;margin-top:22px;align-items:center}.send{width:20px;height:20px;border-radius:50%;background:var(--line);display:grid;place-items:center}
.main{display:flex;flex-direction:column;min-width:0;min-height:0;position:relative}.tabs{display:flex;gap:2px;padding:6px 10px 0;border-bottom:1px solid var(--line);background:var(--surface)}.tab{padding:6px 10px;font-size:var(--t12);color:var(--ink-dim);border-bottom:2px solid transparent;white-space:nowrap}.tab.on{color:var(--ink);border-color:var(--ink);font-weight:600}
.tool{display:flex;gap:6px;align-items:center;padding:6px 10px;border-bottom:1px solid var(--line);background:var(--surface);white-space:nowrap;overflow:hidden}.vsw{display:inline-flex;border:1px solid var(--line);border-radius:var(--r-input);padding:1px}.vb{padding:3px 9px;font-size:var(--t11);color:var(--ink-dim);border-radius:6px}.vb.on{background:var(--ground);color:var(--ink);font-weight:600}.crumb{font-size:var(--t11);color:var(--ink-faint);margin-left:6px}.crumb b{color:var(--ink)}
.pick{display:flex;gap:6px;padding:6px 10px;border-bottom:1px solid var(--line);background:var(--surface);overflow:hidden}
.wa{position:relative;flex:1;min-height:0;overflow:hidden;background:var(--canvas)}
.bt{position:absolute;left:24px;top:12px;font-size:var(--t13);font-weight:600}.bt span{font-weight:400;color:var(--ink-faint);margin-left:8px;font-size:var(--t12)}
.fr{position:absolute}.fh{display:flex;align-items:center;gap:6px;height:24px;font-size:var(--t11);white-space:nowrap}.fh b{font-size:var(--t12)}.fh .r{color:var(--ink-faint);font-family:var(--mono)}.fh .dt{background:var(--warn-soft);color:var(--warn-ink);border-radius:var(--r-chip);padding:1px 6px}.fh .dt.ok{background:var(--ok-soft);color:var(--ok-ink)}.eye{color:var(--ink-faint)}
.fb{position:relative;border:1px solid var(--line);border-radius:6px;background:var(--surface);overflow:hidden}.fr.sel .fb{outline:2px solid var(--accent);outline-offset:1px}
.pg{position:absolute;inset:6px;display:flex;flex-direction:column;gap:4px}.pg i{display:block;border-radius:2px;background:var(--line)}.pg .pe{height:4px;width:30%;background:var(--accent-line)}.pg .pgh{height:7px;background:var(--ink-faint)}.pg .pl{height:4px}.pg .pw{flex:1;display:grid;grid-template-columns:18% 1fr 18%;gap:4px;border:1px solid var(--line);border-radius:4px;padding:4px}.pg .pc{background:var(--ground)}.pg .pm{display:flex;flex-direction:column;gap:4px}.pg .pr{height:5px}.pg .pb{flex:1;background:var(--accent-soft)}.pg .pt{position:absolute;right:4px;bottom:2px;font:var(--t11) var(--mono);color:var(--ink-faint)}
.shotpg{filter:grayscale(1);opacity:.85}.shotpg .pw{background:var(--ground)}
.mk{font:700 10px/1 var(--mono);letter-spacing:.04em;padding:3px 6px;border-radius:4px;white-space:nowrap;z-index:var(--z-tag)}.mk.new{background:var(--mk-new);color:var(--mk-new-ink)}.mk.part{background:var(--surface);color:var(--warn-ink);border:1.5px dashed var(--mk-part)}
.out-new{outline:2px solid var(--mk-new);outline-offset:2px;border-radius:8px}.out-part{outline:2px dashed var(--mk-part);outline-offset:2px;border-radius:8px}
.note{position:absolute;z-index:var(--z-note);max-width:230px;background:var(--mk-note);color:#fff;border-radius:8px;padding:8px 10px;font-size:var(--t11);line-height:1.4;box-shadow:var(--shadow-note)}.note b{color:var(--mk-note-key)}
.pair{display:inline-flex;border:1px solid var(--line-strong);border-radius:var(--r-chip);padding:1px;background:var(--surface)}.pair span{padding:1px 7px;border-radius:var(--r-chip);font-size:var(--t11);color:var(--ink-dim)}.pair .on{background:var(--ink);color:var(--on-ink)}
.chip{border-radius:var(--r-chip);padding:1px 7px;font-size:var(--t11);white-space:nowrap}.chip.warn{background:var(--warn-soft);color:var(--warn-ink)}.chip.ok{background:var(--ok-soft);color:var(--ok-ink)}.chip.info{background:var(--accent-soft);color:var(--accent-ink)}.chip.bad{background:var(--danger-soft);color:var(--danger)}
.dlg{position:absolute;z-index:60;background:var(--surface);border:1px solid var(--line-strong);border-radius:12px;box-shadow:var(--shadow-2);padding:14px;font-size:var(--t12)}.dlg h3{margin:0 0 8px;font-size:var(--t15)}.dlg .o{display:flex;gap:8px;align-items:center;border:1px solid var(--line);border-radius:var(--r-input);padding:6px 8px;margin-bottom:6px}.dlg .o.on{border-color:var(--accent);background:var(--accent-soft)}.dlg .f{display:flex;gap:8px;align-items:center;margin:6px 0}.dlg .in{flex:1;border:1px solid var(--line-strong);border-radius:var(--r-input);padding:4px 8px;color:var(--ink)}.dlg .acts{display:flex;gap:6px;justify-content:flex-end;margin-top:10px}.shim{position:absolute;inset:0;background:rgba(20,20,20,.18);z-index:59}
.pv{position:absolute;left:16px;top:12px;bottom:12px;background:var(--surface);border:1px solid var(--line);border-radius:6px;overflow:hidden}.pv .pg{inset:14px}
.pane{position:absolute;right:0;top:0;bottom:0;width:250px;background:var(--surface);border-left:1px solid var(--line);padding:10px;display:flex;flex-direction:column;gap:6px;font-size:var(--t11);overflow:hidden}.pane h4{margin:0;font-size:var(--t12);display:flex;gap:6px;align-items:center}
.it{border:1px solid var(--line);border-radius:var(--r-card);padding:6px 8px;line-height:1.4;color:var(--ink-dim)}.it b{color:var(--ink)}.it.on{border-color:var(--accent);background:var(--accent-soft)}.it.lost{border-style:dashed;border-color:var(--mk-part)}.it.done{opacity:.6}
.pin{position:absolute;z-index:3;min-width:20px;height:20px;border-radius:10px 10px 10px 2px;display:grid;place-items:center;font:700 10px/1 var(--mono);padding:0 5px;box-shadow:var(--shadow-1)}.pin.new{background:var(--mk-new);color:var(--mk-new-ink)}.pin.part{background:var(--surface);color:var(--warn-ink);border:1.5px dashed var(--mk-part)}.pin.nt{background:var(--mk-note);color:#fff}.pin.cm{background:var(--accent);color:var(--on-ink);border-radius:10px 10px 10px 2px}.pin.cm.done{background:var(--ink-faint)}.pin.lost{opacity:.5;outline:1.5px dashed var(--mk-part)}.pin.many{background:var(--ink);color:var(--on-ink)}
.th{display:flex;flex-direction:column;gap:4px}.cm{border-top:1px solid var(--line);padding-top:5px;line-height:1.4;color:var(--ink-dim)}.cm b{color:var(--ink)}.cm:first-child{border-top:0;padding-top:0}.rep{border:1px solid var(--line-strong);border-radius:var(--r-input);padding:5px 7px;color:var(--ink-faint)}.acts{display:flex;gap:6px;flex-wrap:wrap}
.hint{position:absolute;left:50%;transform:translateX(-50%);top:10px;z-index:3;background:var(--ink);color:var(--on-ink);border-radius:var(--r-chip);padding:5px 12px;font-size:var(--t11);white-space:nowrap}
.ban{margin:8px 10px 0;border-radius:var(--r-card);padding:6px 10px;font-size:var(--t11);background:var(--warn-soft);color:var(--warn-ink);display:flex;gap:8px;align-items:center}
.ph{position:relative;width:390px;height:844px;background:var(--canvas);border-radius:28px;box-shadow:var(--shadow-win);overflow:hidden;display:flex;flex-direction:column;flex:none}.pht{display:flex;gap:8px;align-items:center;padding:14px 12px 8px;font-size:var(--t13)}.phb{flex:1;padding:0 12px;overflow:hidden;position:relative}.phb h3{font-size:var(--t18);margin:6px 0 8px}
.phn{display:grid;grid-template-columns:repeat(4,1fr);border-top:1px solid var(--line);background:var(--surface);text-align:center;font-size:var(--t11);padding:6px 0 18px;color:var(--ink-faint)}.phn .on{color:var(--ink);font-weight:600}
.row1{display:flex;gap:8px;align-items:center;background:var(--surface);border:1px solid var(--line);border-radius:var(--r-card);padding:8px;margin-bottom:8px;font-size:var(--t12)}.th1{width:64px;height:44px;border:1px solid var(--line);border-radius:4px;position:relative;flex:none;background:var(--surface)}.th1 .pg{inset:3px;gap:2px}.th1 .pt{display:none}.row1 .tx{flex:1;min-width:0}.row1 .tx b{display:block}
.sheet{position:absolute;left:0;right:0;bottom:62px;background:var(--surface);border-top:1px solid var(--line-strong);border-radius:16px 16px 0 0;padding:10px 12px;box-shadow:var(--shadow-drawer);font-size:var(--t12);display:flex;flex-direction:column;gap:6px;z-index:4}.sheet .grab{width:36px;height:4px;border-radius:2px;background:var(--line-strong);margin:0 auto 4px}
.phs{display:flex;gap:28px;align-items:flex-start}.phs .ac{flex:1}
.aside{display:grid;grid-template-columns:1.25fr 1fr 1fr;gap:12px;margin-top:16px}.ac{background:var(--surface);border:1px solid var(--line);border-radius:var(--r-card);padding:12px;font-size:var(--t12);line-height:1.45}.ac h5{margin:0 0 8px;font-size:var(--t12);text-transform:uppercase;letter-spacing:.06em;color:var(--ink-faint)}.ac ul{margin:0;padding-left:16px}.ac li{margin-bottom:6px}.ac code{font:var(--t11) var(--mono);background:var(--ground);padding:0 3px;border-radius:3px;word-break:break-all}
.stc{margin-top:16px;display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px}.stc .ac b.k{display:block;font-size:var(--t11);text-transform:uppercase;letter-spacing:.06em;color:var(--ink-faint);margin-bottom:2px}
.shots{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}.shot{margin:0;background:var(--surface);border:1px solid var(--line);border-radius:var(--r-card);overflow:hidden}.shot img{display:block;width:100%;height:auto;border-bottom:1px solid var(--line)}.shot img.tall{width:auto;max-width:100%;height:520px;margin:0 auto}.shot figcaption{padding:8px 10px;font-size:var(--t12)}.shot figcaption span{display:block;color:var(--ink-dim);font-size:var(--t11);font-family:var(--mono)}`;
