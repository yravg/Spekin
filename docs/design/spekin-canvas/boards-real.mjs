// Real projects (S60 to S63), added after the canvas from the live app audit of 12 Dec 2026
// (docs/handoff/supplement-2026-12-12-live-app-audit.md, fix plan lines 9, 11, 12 and 16; findings F-01, F-07, F-11,
// F-18 and F-23). Owner decisions, 13 Dec 2026: draw all of them before any app code; for real projects Planning is
// the PRD interview, not one-shot drafts. Drawn only: nothing here is built yet (after: true in screens.ts).
// Sample: the fictional Meranti Yard project and its fictional linked folder only. No real path, person or client.
// Spekin's own look (the S35 shell, S02 public page, T01 device frames). Open Design is not copied here.

export const tier = 'Real projects: stages, phone tabs, sign-in and the PRD interview';
export const order = 10;

export function boards(K) {
  const { S, ic, ib, btn, pill, note, NT, top, chatPanel } = K;
  const nw = (f, inner, cls = '', tag = 'div', attrs = '') => `<${tag} class="isnew ${cls}" data-feature="${f}"${attrs}>${NT}${inner}</${tag}>`;
  const rb = (label, does, f, cls = '', extra = '') => `<button type="button" class="${cls}"${extra} data-does="${does}" data-feature="${f}">${label}</button>`;
  const dot = (k, t = '') => `<span class="dot ${k}"${t ? ` title="${t}"` : ''}></span>`;

  // ================================================================ shared: the S35 shell with honest stage states
  // The stage bar copies K.stagebar's markup; the statuses are what the server computes for a real project (F-02).
  const ST = (map) => S.STAGES.map((s) => ({ ...s, ...(map[s.id] ? { st: map[s.id][0], text: map[s.id][1] } : {}) }));
  const BUILD = ST(S.REAL_STAGES_BUILD);
  const LIVE = ST(S.REAL_STAGES_LIVE);
  const stagebar = (cur, list) => `<nav class="sp-stagebar" aria-label="Workflow stages">
<ol class="sp-stl isnew" data-feature="F636">${NT}${list.map((s) => `<li style="display:contents"><button type="button" class="sp-stage"${s.id === cur ? ' aria-current="page"' : ''} data-does="Switches to ${s.name}; its status is computed from the project's own artifacts, contracts, evidence and releases, never a fixed text" data-feature="F636"><span class="nm"><i>${s.n}</i>${s.name}</span><span class="ss"><span class="dot ${s.st}"></span>${s.text}</span></button></li>`).join('')}</ol>
${btn('Readiness', { icon: 'flag', does: 'Opens the stage inspector: what this stage still needs, read from the same data as the stage bar', f: 'F101' })}
</nav>`;
  const shell = (screen, stage, list, chat, main, spec = 'r3</span>accepted') => `<div class="sp-app" data-screen="${screen}">${top({ save: ['ok', 'Saved 10:12'], source: { kind: 'native', link: true, branch: 'No git' } }).replace('<span class="r">' + S.PROJECT.spec + '</span>accepted', '<span class="r">' + spec)}${stagebar(stage, list)}<div class="sp-body">${chat}${main}</div></div>`;
  const chat = (stage, msgs, ph, ctx = [['req', 'Spec', 'r3'], ['doc', `${stage} contracts`, '5']]) => chatPanel({
    title: `${stage} chat`, sub: 'this stage only', ctxItems: ctx,
    ctxFoot: 'Each stage keeps its own chat; Planning turns stay in Planning', msgs, ph,
  });

  // ================================================================ S60 Live stages 04 to 08 for real projects
  const CONTRACTS = S.REAL_CONTRACTS;
  const cRow = ([id, t, st, k, n, ev], open = false) => `<div class="rea-crow${open ? ' open' : ''}" role="row">
${rb(`${ic(open ? 'down' : 'chevR', 14)}<b>${id}</b>`, `${open ? 'Folds' : 'Unfolds'} ${id}: its checks, their owner lane and the latest evidence with its log`, 'F638', 'rea-cid', ` aria-expanded="${open}"`)}
<span class="rea-ct">${t}</span><span class="rea-cn">${n} checks</span>${pill([k === 'bad' ? 'bad' : k === 'warn' ? 'warn' : 'ok', st])}<span class="rea-cev">${ev}</span></div>`;
  const checks = `<div class="rea-checks isnew" data-feature="F639">${NT}
<div class="rea-chk"><span class="dot ok"></span><code>banner hidden at 2.9%</code><em>unit · UI</em><span>passed · 0.4 s</span></div>
<div class="rea-chk"><span class="dot bad"></span><code>banner shows at 3.1%</code><em>harness · UI</em><span>failed · 4.8 s</span></div>
<div class="rea-chk"><span class="dot ok"></span><code>threshold read from spec r3</code><em>property · Core</em><span>passed · 0.4 s</span></div>
<pre class="rea-log" aria-label="Log of the failed check, last 4 lines">expect(banner).toBeVisible()
  received: hidden (overrun 3.1%, threshold 5%)
  at variance-banner.spec.ts:41
1 failed, 2 passed · commit 4f2a91c</pre>
<div class="rea-acts">${btn('Open full log', { sm: true, icon: 'doc', does: 'Opens the whole log of this run (kept up to 256 KB) in a side panel', f: 'F639' })}${btn('Ask the agent to fix it', { sm: true, icon: 'spark', does: 'Puts the failed check and its log into this stage’s chat as context; nothing runs until you send', f: 'F639' })}${btn('Run C-04 again', { sm: true, does: 'Asks your agent to run the three checks of C-04 on the current commit; the result is stored as new evidence', f: 'F640' })}</div>
</div>`;
  const frontHead = (title, pv, sub, acts = null) => `<div class="rea-h isnew" data-feature="F637">${NT}<div class="rea-ht"><h2>${title}</h2>${pill(pv)}</div><p>${sub}</p>
${acts !== null ? acts : `<div class="rea-acts">${btn('Run all checks', { sm: true, cls: 'ink', icon: 'check', does: 'Asks your agent to run every check of this stage on the current commit; each result is stored as evidence with its commit, time and log', f: 'F640' })}${btn('Open tickets', { sm: true, icon: 'list', does: 'Opens the accepted tickets in Specification that these contracts come from', f: 'F637' })}</div>`}</div>`;
  const gate = nw('F641', `${ic('alert', 16)}<div><b>Stage gate: not passed.</b> 2 reasons. <span>C-04 has a failing check on 4f2a91c. C-05 changed after its last run, so its evidence is stale.</span></div>`, 'rea-gate', 'div', ' role="status"');
  const front = `<section class="sp-main" aria-label="Frontend"><div class="rea">${frontHead('04 Frontend', ['warn', '3 of 5 contracts met'], 'Contracts come from the accepted tickets in Specification r3. Evidence is the result of each check, run by your agent on a commit. Nothing here is a mock-up: every row is read from <code>/api/projects/{id}/contracts</code>.')}
${gate}
<div class="rea-tbl isnew" role="table" aria-label="Frontend contracts" data-feature="F638">${NT}<div class="rea-thd" role="row"><span>Contract</span><span>What it promises</span><span>Checks</span><span>Status</span><span>Latest evidence</span></div>
${CONTRACTS.map((c) => cRow(c, c[0] === 'C-04') + (c[0] === 'C-04' ? checks : '')).join('')}</div></div></section>`;
  const frontChat = chat('Frontend', `<div class="sp-ub">Why is C-04 failing?</div>
<div class="sp-ai"><div class="h"><span class="av">S</span>Spekin<em>your agent · 12 s</em></div><p>The banner reads its threshold from an old constant (5%). Spec r3 says 3%. I can change it and run C-04 again.</p></div>`, 'Ask about a contract or a failing check…');
  const vFront = shell('S60', 'frontend', BUILD, frontChat, front)
    + note('<b>trigger: open 04 Frontend on your own project.</b> Today it says “Nothing here yet. Planning comes first.” (F-01). Here the stage reads its contracts and evidence from the server; the stage bar shows what each stage really holds (F-02).', 'left:430px;top:700px;width:360px')
    + note('<b>Backend, Integration and Testing</b> use this same page: the contracts of that stage, with checks by owner lane (UI, Core). Testing lists every check of the project, failing first.', 'left:810px;top:700px;width:330px');

  // ---- states: empty, loading, error (drawn on Backend)
  const sCard = (k, f, inner, attrs = '') => nw(f, `<span class="rea-sk">${k}</span>${inner}`, 'rea-scard', 'div', attrs);
  const skel = `<div class="rea-skl" aria-hidden="true">${[78, 64, 70, 52].map((w) => `<i style="width:${w}%"></i>`).join('')}</div>`;
  const states = `<section class="sp-main" aria-label="Backend"><div class="rea">${frontHead('05 Backend', ['mute', 'No contracts yet'], 'Three ways this page can look before it has rows. Each says what is true and what to do next.')}
<div class="rea-cols3">
${sCard('Empty', 'F642', `<h3>No Backend contracts yet</h3><p>Contracts are written when you accept a ticket in Specification. 2 tickets wait for your answer in the breakdown proposal.</p>${btn('Open the breakdown', { sm: true, cls: 'ink', does: 'Opens the ticket breakdown proposal in Specification; accepting it writes the tickets and their contracts', f: 'F642' })}<p class="rea-fine">A project with nothing saved says instead: “Nothing saved in Spekin yet: plan it, or link its folder.”</p>`)}
${sCard('Loading', 'F642', `<h3>Reading contracts…</h3>${skel}<p class="rea-fine">Shown after 300 ms; rows replace it in place. The stage bar keeps its last status meanwhile.</p>`, ' aria-busy="true"')}
${sCard('Error', 'F642', `<h3>Could not read the contracts</h3><p>The Spekin server answered 503. Nothing was changed; your evidence is kept.</p>${btn('Try again', { sm: true, icon: 'history', does: 'Reads the contracts again (GET /api/projects/{id}/contracts)', f: 'F642' })}<p class="rea-fine">After 3 failed tries: “Spekin’s server is not answering. Is it running?” with the same button.</p>`, ' role="alert"')}
</div></div></section>`;
  const vStates = shell('S60', 'backend', ST({ ...Object.fromEntries(BUILD.map((x) => [x.id, [x.st, x.text]])), backend: ['ring', 'No contracts yet'] }), chat('Backend', '<p class="rea-chatempty">No messages in Backend yet. Ask about a contract, an entity or a migration.</p>', 'Ask about the Backend contracts…'), states)
    + note('<b>trigger: open a stage that has no rows yet.</b> Empty, loading and error each say what is true. “Planning comes first” is never shown after Planning is ready.', 'left:430px;top:700px;width:360px')
    + note('<b>The chat is per stage</b> (F-16): Backend starts empty instead of repeating the Planning turns.', 'left:810px;top:700px;width:300px');

  // ---- Deployment: live-site check on open, status summary on top, newest-first releases below
  const kv = (k, v, sub = '') => `<div class="rea-kv"><span>${k}</span><b>${v}</b>${sub ? `<em>${sub}</em>` : ''}</div>`;
  const site = (state) => ({
    up: [`<span class="pill ok">Up</span> 182 ms`, 'checked just now, when this tab opened'],
    slow: [`<span class="pill warn">Slow</span> 2.9 s`, 'answered, but over 2 s · checked just now'],
    down: [`<span class="pill bad">Down</span> no answer in 10 s`, 'checked just now · last up 13 Dec, 08:20'],
    maint: [`<span class="pill inf">Planned maintenance</span>`, 'set by you until 14 Dec, 06:00 · the check says Down'],
    checking: [`<span class="rea-spin" aria-hidden="true"></span>Checking…`, 'one request, at most 10 s'],
  })[state];
  const summary = (state = 'up', linked = true) => nw('F643', `<div class="rea-sumh"><b>Status</b><span>meranti-yard.example · the address in this project’s settings</span></div>
<div class="rea-sumg">
${kv('Live site', site(state)[0], site(state)[1])}
${kv('Deployed version', 'v1.2', '11 Dec 2026 · a1b2c3d · the newest version tag')}
${kv('On main, not released', '4 merges', 'merges to main do not count as deployed')}
${linked ? kv('Linked folder', '2 commits not pushed', 'main · 1 file uncommitted') : kv('Folder', 'none linked', 'link one to read tags and push')}
</div>
<div class="rea-acts">${btn('Check now', { sm: true, icon: 'globe', does: 'Checks the live site once more (one request, 10 s): up, slow (over 2 s) or down', f: 'F643' })}${btn('Set status…', { sm: true, does: 'Opens the manual status: Planned maintenance with an end time and a note; it shows as an override until you clear it', f: 'F644' })}${linked ? btn('Commit…', { sm: true, does: 'Commits the folder’s changes with your message; Spekin may also commit for a task you gave it. Nothing leaves this computer', f: 'F646' }) + btn('Push…', { sm: true, cls: 'ink', does: 'Opens the push confirm: nothing is pushed until you press Push in it; never forced', f: 'F646' }) : ''}</div>`, 'rea-sum', 'div', ' role="region" aria-label="Deployment status"');
  const REL = S.REAL_RELEASES;
  const timeline = (empty = false) => nw('F645', `<div class="rea-sumh"><b>Releases</b><span>newest first · a version tag is the only “deployed” signal</span></div>${empty
    ? `<div class="rea-tlempty"><b>Not deployed yet.</b> A version tag such as <code>v1.0</code> marks a release. Merges to main do not count. 12 merges on main so far.</div>`
    : `<ol class="rea-tl"><li class="merge"><i></i><b>main</b><span>4 merges since v1.2: not a release</span><em>newest 13 Dec, 09:58</em></li>${REL.map(([v, d, t], i) => `<li class="${i === 0 ? 'latest' : ''}"><i></i><b>${v}</b><span>${t}</span><em>${d}</em>${i === 0 ? pill(['ok', 'live']) : ''}</li>`).join('')}</ol>
<p class="rea-fine">${ic('flag', 12)} Moved into Deployment by itself on 11 Dec, when tag v1.2 appeared. Nothing to press.</p>`}`, 'rea-tlc');
  const depHead = (pv, off = false) => frontHead('08 Deployment', pv, 'The site is checked each time this tab opens. Status first, then the releases, newest first.', `<div class="rea-acts">${btn('Release notes', { sm: true, icon: 'doc', does: 'Opens the notes of the newest release, read from its tag message', f: 'F645' })}${off ? `<button type="button" class="sp-btn ghost sm" disabled title="Off until you relink the folder" data-does="Opens the linked folder in Finder; off while it is not at its path" data-feature="F647">Open folder</button>` : btn('Open folder', { sm: true, icon: 'link', does: 'Opens the linked folder in Finder', f: 'F645' })}</div>`);
  const deployMain = (inner) => `<section class="sp-main" aria-label="Deployment"><div class="rea">${inner}</div></section>`;
  const depChat = chat('Deployment', '<p class="rea-chatempty">No messages in Deployment yet. Ask what changed since v1.2, or for release notes.</p>', 'Ask what changed since the last release…', [['doc', 'Releases', '3'], ['globe', 'Live site', 'up']]);
  const vDeploy = shell('S60', 'deploy', LIVE, depChat, deployMain(`${depHead(['ok', 'v1.2 · site up'])}${summary('up')}${timeline()}`))
    + note('<b>trigger: open 08 Deployment.</b> The live-site check runs once on open (up, slow or down). The summary is on top; the release timeline sits below, newest first.', 'left:430px;top:700px;width:360px')
    + note('<b>Only a version tag means deployed.</b> The dashed “main” row shows merges since v1.2 and is never counted as a release.', 'left:810px;top:700px;width:330px');

  // ---- site states and the manual override
  const pop = nw('F644', `<div class="rea-sumh"><b>Set status by hand</b><span>for planned work; the check keeps running underneath</span></div>
<div class="rea-seg" role="radiogroup" aria-label="Status">${rb('From the check', 'Clears the override; the status comes from the live check again', 'F644', '', ' role="radio" aria-checked="false"')}${rb('Planned maintenance', 'Shows Planned maintenance instead of Down until the end time', 'F644', '', ' role="radio" aria-checked="true"')}</div>
<label class="rea-fl"><span>Until</span><span class="rea-in">14 Dec 2026, 06:00</span></label><label class="rea-fl"><span>Note</span><span class="rea-in">Database move, about 2 hours</span></label>
<div class="rea-acts">${btn('Save', { sm: true, cls: 'ink', does: 'Saves the override; it ends by itself at the end time', f: 'F644' })}${btn('Cancel', { sm: true, cls: 'plain', does: 'Closes without a change', f: 'F644' })}</div>`, 'rea-pop', 'div', ' role="dialog" aria-label="Set status by hand"');
  const mini = (state) => `<div class="rea-mini">${kv('Live site', site(state)[0], site(state)[1])}</div>`;
  const siteMain = deployMain(`${frontHead('08 Deployment', ['mute', 'site states'], 'Every answer the live check can give, the manual override, and a project with no release yet.', '')}
<div class="rea-states">${nw('F643', `<span class="rea-sk">Live check</span>${mini('checking')}${mini('up')}${mini('slow')}${mini('down')}${mini('maint')}`, 'rea-scard')}${pop}${nw('F645', `<span class="rea-sk">No release yet</span><p><b>Not deployed yet.</b> A version tag such as <code>v1.0</code> marks a release. Merges to main do not count.</p><span class="rea-sk">No folder linked</span><p>Your own project has no folder, so Spekin cannot read tags or push. ${rb('Link its folder', 'Opens Link a folder for this project; nothing is copied', 'F645', 'rea-link')}</p>`, 'rea-scard')}</div>`);
  const vSite = shell('S60', 'deploy', LIVE, depChat, siteMain)
    + note('<b>trigger: the check answers, or you set it.</b> Up under 2 s, Slow over 2 s, Down after 10 s with no answer. Planned maintenance is your override and says so.', 'left:430px;top:700px;width:360px')
    + note('<b>The override ends by itself</b> at its end time; until then the real check result still shows under it.', 'left:810px;top:700px;width:320px');

  // ---- push confirm (linked folder)
  const dlg = nw('F646', `<h3>Push 2 commits to origin/main?</h3><p>From the linked folder. Nothing leaves this computer until you press Push. Never forced.</p>
<ul class="rea-commits"><li><code>4f2a91c</code>Read the alert threshold from spec r3</li><li><code>b81d02e</code>Export only the filtered rows</li></ul>
<p class="rea-fine">1 uncommitted file stays on this computer. If the branch moved since this opened, nothing is sent and the dialog says so.</p>
<div class="rea-acts">${btn('Cancel', { cls: 'plain', does: 'Closes the dialog; nothing is pushed', f: 'F646' })}<span class="sp-fill"></span>${btn('Push 2 commits', { cls: 'ink', does: 'Pushes exactly the 2 commits shown to origin/main (POST git/push with the count); refuses if the count changed', f: 'F646' })}</div>`, 'rea-dlg', 'div', ' role="dialog" aria-modal="true" aria-label="Push confirm"');
  const vPush = shell('S60', 'deploy', LIVE, depChat, deployMain(`${depHead(['ok', 'v1.2 · site up'])}${summary('up')}${timeline()}<div class="rea-scrim"></div>${dlg}`))
    + note('<b>trigger: Push…</b> Spekin may commit in a linked folder, but every push waits for your explicit Push in this dialog.', 'left:430px;top:700px;width:360px')
    + note('<b>Exactly what is shown is sent:</b> the server checks the count again and refuses if it changed.', 'left:810px;top:700px;width:300px');

  // ---- linked folder missing
  const banner = nw('F647', `${ic('alert', 16)}<div><b>Folder not found.</b> The linked folder is no longer at <code>~/Sites/meranti-yard</code>. Spekin does not search for it. Relink it to the same repository, or unlink it.</div>${btn('Relink…', { sm: true, cls: 'ink', does: 'Opens Choose in Finder; only a folder with the same repository is accepted', f: 'F647' })}${btn('Unlink', { sm: true, cls: 'plain', does: 'Removes the link record; the folder itself is never touched', f: 'F647' })}`, 'rea-banner', 'div', ' role="alert"');
  const offBtn = (l, why) => `<button type="button" class="sp-btn ${l === 'Push…' ? 'ink' : 'ghost'} sm" disabled title="${why}" data-does="${why}" data-feature="F647">${l}</button>`;
  const goneSum = summary('up').replace('2 commits not pushed', 'not found').replace('main · 1 file uncommitted', 'commit and push are off until you relink').replace(/<button[^>]*F646[^>]*>Commit…<\/button>/, offBtn('Commit…', 'Off until you relink the folder: there is nothing to commit in')).replace(/<button[^>]*F646[^>]*>Push…<\/button>/, offBtn('Push…', 'Off until you relink the folder: there is nothing to push from'));
  const vGone = shell('S60', 'deploy', LIVE, depChat, deployMain(`${banner}${depHead(['ok', 'v1.2 · site up'], true)}${goneSum}${timeline()}`))
    + note('<b>trigger: the folder moved or was deleted.</b> A banner with Relink; no automatic search. The site check still runs: it needs only the address.', 'left:430px;top:700px;width:360px')
    + note('<b>Releases show the last known tags</b> until the folder is back; Commit and Push explain why they are off.', 'left:810px;top:700px;width:320px');

  // ================================================================ S61 Phone tabs (extends T01)
  const PW = 390, PH = 844, PS = 0.86;
  const device = (x, y, inner, label, cap) => `<div class="rea-dcap" style="left:${x}px;top:${y - 44}px">${cap}</div><div class="mod-dv ph" style="left:${x}px;top:${y}px;width:${Math.round(PW * PS + 14)}px;height:${Math.round(PH * PS + 14)}px" role="group" aria-label="${label}"><div class="mod-scr" style="width:${Math.round(PW * PS)}px;height:${Math.round(PH * PS)}px"><div class="mod-dsc" style="width:${PW}px;height:${PH}px;transform:scale(${PS})">${inner}</div></div></div>`;
  const pStatus = '<div class="mod-ph-bar"><span>10:12</span><i></i></div>';
  const pHead = (stage) => `<div class="mod-pa">${K.navMark('F544', { touch: true })}<b>Meranti Yard</b><span class="fl"></span><button type="button" class="mod-chb" data-does="Opens the stage list as a bottom sheet; a stage opens on its last tab" data-feature="F356">${stage}${ic('chev', 14)}</button></div>`;
  const TABS = { Planning: [['Interview', 'comment'], ['Decisions', 'list'], ['Pitch', 'doc'], ['Tickets', 'grid']], Specification: [['Spec', 'doc'], ['Records', 'list'], ['Export', 'download'], ['Frames', 'frame']] };
  const pTabs = (stage, cur) => nw('F648', TABS[stage].map(([l, i]) => `<button type="button" role="tab"${l === cur ? ' aria-current="page"' : ''} data-does="Shows ${l} in ${stage}; the link keeps the tab (?artifact=)" data-feature="F648">${ic(i, 22)}${l}</button>`).join(''), 'mod-tb', 'div', ' role="tablist" aria-label="' + stage + ' tabs"') + '<div class="mod-hb ph"></div>';
  const pBody = (inner) => `<div class="rea-pb">${inner}</div>`;
  const phone = (stage, tab, inner) => pStatus + pHead(stage) + pBody(inner) + pTabs(stage, tab);
  const SPEC = S.REAL_SPEC;
  const specDoc = nw('F649', `<div class="rea-pt"><b>Spec</b>${pill(['ok', 'Accepted r3'])}<span class="fl"></span>${rb(ic('list', 20), 'Opens the outline of the spec as a bottom sheet', 'F649', 'rea-pib', ' aria-label="Outline"')}</div>${SPEC.map(([n, h, t]) => `<section class="rea-psec"><h4><i>${n}</i>${h}</h4><p>${t}</p></section>`).join('')}`, 'rea-pdoc');
  const before = `<div class="rea-pt"><b>Frames</b><span class="rea-pmute">Canvas editing is on desktop</span></div>${['F-01 Variance list', 'F-02 Package detail', 'F-03 Alert banner', 'F-04 Filters', 'F-05 Export'].map((f) => `<div class="rea-prow dim"><i class="rea-th"></i><span>${f}</span></div>`).join('')}`;
  const outline = `<div class="rea-psheet isnew" data-feature="F649" role="dialog" aria-label="Spec outline">${NT}<i class="grab"></i><b>Outline</b>${SPEC.map(([n, h]) => rb(`<i>${n}</i>${h}`, `Scrolls the spec to section ${n}`, 'F649', 'rea-pol')).join('')}</div>`;
  const pScrim = '<div class="rea-pscrim"></div>';
  const ph1 = device(40, 76, pStatus + pHead('Specification') + pBody(before) + '<div class="mod-tb" role="tablist" aria-label="Frame workspace (today)">' + [['Frames', 'frame'], ['Style', 'grid'], ['Review', 'eye'], ['Hand off', 'share']].map(([l, i]) => `<button type="button" role="tab"${l === 'Frames' ? ' aria-current="page"' : ''} data-does="Today: shows ${l}; every tab maps to the frame list on a phone (F-11)" data-feature="F344">${ic(i, 22)}${l}</button>`).join('') + '</div><div class="mod-hb ph"></div>', 'Before: Specification shows Frames', '<b>Before</b> today: the header says Specification, the body shows Frames (F-11)')
    + device(470, 76, phone('Specification', 'Spec', specDoc), 'After: the Spec tab', '<b>After</b> /spec opens the Spec tab')
    + device(900, 76, phone('Specification', 'Spec', specDoc + pScrim + outline), 'After: outline sheet', '<b>After</b> tap the outline: a bottom sheet');
  const TK = S.REAL_TICKETS;
  const tkList = nw('F650', `<div class="rea-pt"><b>Tickets</b><span class="rea-pmute">5 from breakdown r2</span></div>${TK.map(([id, t, s, k]) => rb(`<span class="tx"><b>${id}</b>${t}</span>${pill([k, s])}`, `Opens ticket ${id}: its criteria, contract and status`, 'F650', 'rea-prow')).join('')}`, 'rea-pdoc');
  const T7 = S.REAL_TICKET_DETAILS['T-07'], t7 = TK.find((t) => t[0] === 'T-07');
  const tkDetail = nw('F650', `<div class="rea-pt">${rb(ic('back', 20), 'Back to the ticket list', 'F650', 'rea-pib', ' aria-label="Back to tickets"')}<b>${t7[0]}</b>${pill([t7[3], t7[2]])}</div><section class="rea-psec"><h4>${t7[1]}</h4><p>${T7.what}</p></section><section class="rea-psec"><h4>Acceptance</h4><p>${T7.acceptance.map(([k, t]) => `${dot(k)} ${t}`).join('<br>')}</p></section><section class="rea-psec"><h4>Contract</h4><p>${T7.contract} · ${rb('Open in Frontend', 'Opens 04 Frontend at contract C-04', 'F650', 'rea-link')}</p></section>`, 'rea-pdoc');
  const ph2 = device(40, 76, phone('Planning', 'Tickets', tkList), 'Tickets list', '<b>Tickets</b> ?artifact=tickets opens the list')
    + device(470, 76, phone('Planning', 'Tickets', tkDetail), 'Ticket detail', '<b>A ticket</b> full screen, Back returns to the list');
  const EXP = S.REAL_EXPORT;
  const expList = nw('F651', `<div class="rea-pt"><b>Export</b><span class="rea-pmute">accepted revisions only</span></div>${EXP.map(([n, s, ok]) => `<label class="rea-pck${ok ? '' : ' off'}"><span class="bx">${ok ? ic('check', 14, 2.5) : ''}</span><span class="tx"><b>${n}</b>${s}</span></label>`).join('')}<div class="rea-pbar">${btn('Prepare export · 4 files', { cls: 'ink', does: 'Builds the zip from the 4 accepted revisions; drafts never leave Spekin', f: 'F651' })}</div>`, 'rea-pdoc');
  const ready = `<div class="rea-psheet isnew" data-feature="F651" role="dialog" aria-label="Export ready">${NT}<i class="grab"></i><b>Export ready</b><p>${S.REAL_EXPORT_READY.file} · ${S.REAL_EXPORT_READY.files} files · ${S.REAL_EXPORT_READY.size}</p>${btn('Download zip', { cls: 'ink', icon: 'download', does: 'Downloads the zip to this phone', f: 'F651' })}${btn('Share…', { icon: 'share', does: 'Opens the phone’s share sheet with the zip', f: 'F651' })}</div>`;
  const ph3 = device(40, 76, phone('Specification', 'Export', expList), 'Export list', '<b>Export</b> /spec/export opens Export')
    + device(470, 76, phone('Specification', 'Export', expList + pScrim + ready), 'Export ready', '<b>Ready</b> a bottom sheet with the zip');
  const pState = (h, p, b, attrs = '') => `<div class="rea-pstate"${attrs}><h4>${h}</h4><p>${p}</p>${b}</div>`;
  const ph4 = device(40, 76, phone('Planning', 'Tickets', nw('F652', pState('No tickets yet', 'Tickets appear after you accept the breakdown proposal in Planning.', btn('Open the breakdown', { cls: 'ink', does: 'Opens the breakdown proposal; accepting it writes the tickets', f: 'F652' })), 'rea-pdoc')), 'Empty', '<b>Empty</b> no tickets yet')
    + device(470, 76, phone('Specification', 'Spec', nw('F652', `<div class="rea-pt"><b>Spec</b></div>${skel}${skel}`, 'rea-pdoc', 'div', ' aria-busy="true"')), 'Loading', '<b>Loading</b> the asked tab’s own skeleton')
    + device(900, 76, phone('Specification', 'Export', nw('F652', pState('Could not load Export', 'The Spekin server did not answer. Nothing was changed.', btn('Try again', { cls: 'ink', icon: 'history', does: 'Loads the export list again', f: 'F652' }), ' role="alert"'), 'rea-pdoc')), 'Error', '<b>Error</b> the tab says so, with Try again');
  const rules = (x, y, w) => nw('F653', `<h4>Rules for the phone</h4><p>The link decides the tab: <code>/spec</code> → Spec, <code>?artifact=tickets</code> → Tickets, <code>/spec/export</code> → Export. Frames shows only for Frames and Design.</p><p>The header names the stage, the bottom bar names the tab; both always match the body.</p><p>Targets 44 × 44 px; no sideways scroll at 390 px.</p>`, 'rea-rules', 'div', ` style="left:${x}px;top:${y}px;width:${w}px"`);
  const phoneBoard = (inner) => `<div class="ap-root rea-pwin" data-screen="S61">${inner}</div>`;
  const vPh1 = phoneBoard(ph1 + rules(1260, 76, 160)).replace('rea-rules', 'rea-rules rea-rnarrow')
    + note('<b>trigger: open /spec on a phone.</b> Before, every tab showed the Frames list. After, the phone shows the tab that was asked for.', 'left:40px;top:826px;width:400px')
    + note('<b>The outline</b> is a bottom sheet so the spec keeps the full width.', 'left:480px;top:826px;width:400px');
  const vPh2 = phoneBoard(ph2 + rules(900, 76, 300))
    + note('<b>trigger: ?artifact=tickets.</b> Planning › Tickets opens the ticket list, not Frames.', 'left:40px;top:826px;width:400px')
    + note('<b>A ticket opens full screen</b>; its contract links to 04 Frontend (S60).', 'left:480px;top:826px;width:400px');
  const vPh3 = phoneBoard(ph3 + rules(900, 76, 300))
    + note('<b>trigger: /spec/export.</b> Only accepted revisions can be ticked; a draft says why it is off.', 'left:40px;top:826px;width:400px')
    + note('<b>Download or share</b> from a bottom sheet; nothing leaves Spekin before you press it.', 'left:480px;top:826px;width:400px');
  const vPh4 = phoneBoard(ph4 + rules(1260, 76, 160)).replace('rea-rules', 'rea-rules rea-rnarrow')
    + note('<b>trigger: the tab has nothing, is loading or failed.</b> Each tab shows its own state, never a Frames fallback.', 'left:40px;top:826px;width:400px')
    + note('<b>Loading</b> uses the tab’s own shape, so nothing jumps when rows arrive.', 'left:480px;top:826px;width:400px');

  // ================================================================ S62 Sign-in gate (styled as S02)
  const pubTop = (route) => `<header class="gpa-ph">${K.navMark('F541')}<b class="gpa-brand">Spekin</b><span class="gpa-route">${route}</span><span class="sp-fill"></span></header>`;
  const hero = `<div class="gpa-hero"><h1>Sign in to this Spekin</h1><p>This Spekin belongs to its owner. Only people the owner has added can sign in, each with their own e-mail and code.</p>
<ol class="gpa-steps"><li><i>1</i><span><b>Your e-mail</b>, the one the owner added.</span></li><li><i>2</i><span><b>Your code</b>, which the owner gave you once. It is yours alone.</span></li><li><i>3</i><span><b>Stay signed in</b> on this device for 30 days, or sign out any time.</span></li></ol></div>`;
  const field = (l, v, ph, o = {}) => `<label class="gpa-fl"><span class="l">${l}</span><span class="gpa-in${o.focus ? ' focus' : ''}${o.err ? ' rea-err' : ''}" role="textbox" aria-label="${l}"${o.err ? ' aria-invalid="true" aria-describedby="rea-e1"' : ''}>${v ? `<span>${v}</span>` : `<span class="ph">${ph}</span>`}</span>${o.hint ? `<span class="gpa-hint${o.err ? ' err' : ''}"${o.err ? ' id="rea-e1"' : ''}>${o.hint}</span>` : ''}</label>`;
  const gCard = (inner, f = 'F654') => nw(f, inner, 'rea-gcard');
  const signForm = (o = {}) => gCard(`<div><h2>Sign in</h2><p class="gpa-sub">E-mail and code. No password to make, no link to open.</p></div>
${o.banner || ''}${field('E-mail', o.email ?? 'rina@meranti.example', 'name@company.com', { focus: !o.err })}
${field('Code', o.code ?? '•••••-•••••-•••••-•••••', 'xxxxx-xxxxx-xxxxx-xxxxx', { err: o.err, hint: o.err ? `${ic('alert', 14)}<span>That e-mail and code do not match. 4 tries left, then wait 15 minutes.</span>` : 'Four groups of five letters and digits. Paste it whole.' })}
<label class="rea-ck"><span class="bx">${ic('check', 12, 2.5)}</span>Stay signed in on this device for 30 days</label>
${btn(o.busy ? '<span class="rea-spin" aria-hidden="true"></span>Signing in…' : 'Sign in', { cls: 'ink', does: 'Checks the e-mail and code on the server; a match opens Spekin, anything else stays here with the same message', f: 'F655' })}
<p class="gpa-fine">Lost your code? Ask the owner for a new one. The old code stops working at once.</p>`);
  const gatePage = (card, route = 'spekin.example') => `<div class="ap-root" data-screen="S62"><div class="gpa-pub">${pubTop(route)}<div class="gpa-pb">${hero}${card}</div></div></div>`;
  const vSign = gatePage(signForm())
    + note('<b>trigger: open the Spekin address on another device.</b> The gate is styled as S02 instead of the plain form (F-18). No per-device unlock link, no terminal step.', 'left:420px;top:700px;width:380px')
    + note('<b>Labels are real labels</b> (F-23): screen readers say “E-mail” and “Code”.', 'left:820px;top:700px;width:300px');
  const vWrong = gatePage(signForm({ err: true, code: 'kq7pm-x2rtn-…' }))
    + note('<b>trigger: a wrong code, or an e-mail that is not on the list.</b> The same message either way, so the list never leaks. A wrong code never gets in.', 'left:420px;top:700px;width:380px')
    + note('<b>5 wrong tries</b> lock that e-mail for 15 minutes; the owner sees it in People and access.', 'left:820px;top:700px;width:300px');
  const offBanner = nw('F656', `${ic('lock', 16)}<p><b>You were signed out.</b> The owner changed your code or paused your access. Ask the owner if you need back in.</p>`, 'gpa-bn warn');
  const vStates2 = gatePage(signForm({ banner: offBanner, busy: true }))
    + note('<b>trigger: the owner reset, paused or removed you.</b> Every open tab of yours signs out at once and lands here with this banner.', 'left:420px;top:700px;width:380px')
    + note('<b>Signing in…</b> is the loading state; the button keeps its width and the fields lock until the answer.', 'left:820px;top:700px;width:300px');
  // People and access: inside Spekin, owner only.
  const PEOPLE = S.REAL_PEOPLE;
  // Item 92: each person has an access scope; "Samples only" reads the two sample projects, read-only.
  const access = (r, sc) => r === 'owner' ? '<span class="rea-acc">Everything</span>' : sc === 'samples' ? `<span class="rea-acc isnew" data-feature="F680">${pill(['acc', 'Samples only'])}</span>` : '<span class="rea-acc">Full</span>';
  // Item 92 follow-up: a Samples only person can get a one-time set-password link (F683), and the password can be removed.
  const pwBtns = (e, sc, pw) => sc !== 'samples' ? '' : btn('Password link', { sm: true, does: `Makes a one-time link, for 30 minutes, that lets ${e} set a password; shown to you once to copy`, f: 'F683' }) + (pw ? btn('Remove password', { sm: true, cls: 'plain', does: `Removes the password of ${e} and signs them out now`, f: 'F683' }) : '');
  const pRow = ([e, r, last, k, s, sc, pw]) => `<div class="rea-prow2" role="row"><b>${e}</b>${access(r, sc)}<span>${last}</span>${pill([k, s])}<span class="rea-acts">${r === 'owner' ? '<span class="rea-fine">you</span>' : btn('New code', { sm: true, does: `Makes a new code for ${e}, shown to you once to copy; the old code and every session of ${e} stop at once`, f: 'F658' }) + pwBtns(e, sc, pw) + btn(s === 'Paused' ? 'Resume' : 'Pause', { sm: true, cls: 'plain', does: `${s === 'Paused' ? 'Lets ' + e + ' sign in again' : 'Stops ' + e + ' from signing in and signs them out now'}`, f: 'F658' }) + ib('x', `Remove ${e}`, { sm: true, does: `Removes ${e} from the list after you confirm`, f: 'F658' })}</span></div>`;
  const newCode = (who = 'budi@meranti.example', samples = false) => nw('F659', `<div class="rea-sumh"><b>Code for ${who}</b><span>shown once · copy it now</span>${samples ? `<span class="rea-acc isnew" data-feature="F680">${pill(['acc', 'Samples only · read-only'])}</span>` : ''}</div><code class="rea-code">h4tmw-8qzpe-r2kcn-5xvda</code><div class="rea-acts">${btn('Copy code', { sm: true, cls: 'ink', icon: 'link', does: 'Copies the code; give it to the person yourself (chat, in person). Spekin never e-mails it', f: 'F659' })}${btn('Done', { sm: true, cls: 'plain', does: 'Closes; the code cannot be shown again, only replaced', f: 'F659' })}</div>`, 'rea-newcode', 'div', ' role="status"');
  const scopeSeg = (samples) => `<div class="rea-addscope isnew" data-feature="F680">${NT}<span class="rea-sk" id="rea-scope-l">Access</span><div class="rea-seg" role="radiogroup" aria-labelledby="rea-scope-l">${rb('Full access', 'The person sees everything you see, except People and access', 'F680', '', ` role="radio" aria-checked="${!samples}"`)}${rb('Samples only (read-only)', 'The person opens the two sample projects only and can change nothing; your own and linked projects stay hidden', 'F680', '', ` role="radio" aria-checked="${samples}"`)}</div><p class="rea-fine">${samples ? 'Samples only: the sample projects Meranti Yard and Meranti Live, read-only. Your own and linked projects, lists and changes answer 403.' : 'Full access: everything you see, except this page.'}</p></div>`;
  const setLink = (who) => nw('F683', `<div class="rea-sumh"><b>Set-password link for ${who}</b><span>works once · 30 minutes · copy it now</span></div><code class="rea-code">https://spekin.example/set-password#t=Qm9vdHN0cmFwLWxpbmstZm9yLXRoZS1zYW1wbGU</code><div class="rea-acts">${btn('Copy link', { sm: true, cls: 'ink', icon: 'link', does: 'Copies the link; give it to the tester only. It sets a password once, then stops working', f: 'F683' })}${btn('Done', { sm: true, cls: 'plain', does: 'Closes; the link cannot be shown again, only replaced', f: 'F683' })}</div><p class="rea-fine">The password it sets opens the sample projects only, from any browser, with the same lockout as a code. Remove it here any time.</p>`, 'rea-newcode', 'div', ' role="status"');
  const peoplePage = ({ samples = false, link = false } = {}) => {
    const list = samples ? [...PEOPLE, [S.REAL_SAMPLES_PERSON, 'member', 'never signed in', 'mute', 'Code not used yet', 'samples']] : PEOPLE;
    return `<section class="sp-main" aria-label="People and access"><div class="rea">
<div class="rea-h isnew" data-feature="F657">${NT}<div class="rea-ht"><h2>People and access</h2>${pill(['mute', `${list.length} people`])}</div><p>Who may sign in to this Spekin from another device. Only you, the owner, see this page. Codes are stored as a hash; nobody can read them back.</p>
<div class="rea-acts">${field('Add a person', '', 'name@company.com')}${btn('Add and make a code', { sm: true, cls: 'ink', icon: 'plus', does: 'Adds the e-mail to the list with the access you chose and shows their code once', f: 'F657' })}</div></div>
${scopeSeg(samples)}
${link ? setLink(S.REAL_SAMPLES_PERSON) : samples ? newCode(S.REAL_SAMPLES_PERSON, true) : newCode()}
<div class="rea-ppl isnew" role="table" aria-label="People" data-feature="F658">${NT}<div class="rea-thd2" role="row"><span>Person</span><span>Access</span><span>Last sign-in</span><span>Status</span><span></span></div>${list.map(pRow).join('')}</div>
<p class="rea-fine">This computer itself never needs a code.</p>
</div></section>`;
  };
  const people = peoplePage();
  const vPeople = `<div class="sp-app rea-app1" data-screen="S62"><header class="sp-top">${K.navMark('F541')}<span class="rea-crumb">Settings<span>/</span><b>People and access</b></span><span class="sp-fill"></span>${pill(['mute', 'owner only'])}<!--screen-chip--></header><div class="sp-body rea-solo">${people}</div></div>`
    + note('<b>trigger: Settings › People and access (owner only).</b> Replaces <code>npm run people</code>: add, new code, pause, remove, all in the app. Empty list: “Only you so far. Add a person to let them sign in from another device.”', 'left:420px;top:700px;width:380px')
    + note('<b>The code shows once.</b> The owner passes it on; Spekin sends no e-mail and makes no unlock link.', 'left:820px;top:700px;width:300px');
  const vSamples = `<div class="sp-app rea-app1" data-screen="S62"><header class="sp-top">${K.navMark('F541')}<span class="rea-crumb">Settings<span>/</span><b>People and access</b></span><span class="sp-fill"></span>${pill(['mute', 'owner only'])}<!--screen-chip--></header><div class="sp-body rea-solo">${peoplePage({ samples: true })}</div></div>`
    + note('<b>trigger: Access › Samples only (read-only), then Add and make a code.</b> For a test or review account (item 92): it signs in like anyone, then sees only the two sample projects; / opens Meranti Yard.', 'left:420px;top:700px;width:380px')
    + note('<b>Enforced by the gate, not hidden in the page.</b> Every change, /l/*, a real project, every list and People and access answer 403; a new code keeps the access.', 'left:820px;top:700px;width:300px');
  const vSetLink = `<div class="sp-app rea-app1" data-screen="S62"><header class="sp-top">${K.navMark('F541')}<span class="rea-crumb">Settings<span>/</span><b>People and access</b></span><span class="sp-fill"></span>${pill(['mute', 'owner only'])}<!--screen-chip--></header><div class="sp-body rea-solo">${peoplePage({ samples: true, link: true })}</div></div>`
    + note('<b>trigger: a Samples only row › Password link.</b> For an automated tester whose browser forgets cookies (item 92): it sets a password once, then signs in with e-mail and password on every run.', 'left:420px;top:700px;width:380px')
    + note('<b>Only the link’s hash is kept.</b> It works once and for 30 minutes; a new link replaces it. Full access people get no button.', 'left:820px;top:700px;width:300px');
  const setForm = gCard(`<div><h2>Set a password</h2><p class="gpa-sub">For a Samples only test account. This link works once, for 30 minutes.</p></div>
${field('New password', '•••••••••••••••••••••••••', 'at least 16 characters', { hint: '16 or more characters, or 10 or more with three of: lower case, upper case, digit, symbol.' })}
${field('Again', '•••••••••••••••••••••••••', 'the same password', { focus: true })}
${btn('Set password', { cls: 'ink', does: 'Sets the password on the server and spends the link; the password then signs in from any browser, sample projects only', f: 'F684' })}
<p class="gpa-fine">Then sign in with your e-mail and this password in the Code field. Link used or expired? Ask the owner for a new one.</p>`, 'F684');
  const setHero = `<div class="gpa-hero"><h1>Set a password</h1><p>The owner of this Spekin made you a one-time link for a test account that opens the sample projects only.</p></div>`;
  const vSetPass = `<div class="ap-root" data-screen="S62"><div class="gpa-pub">${pubTop('spekin.example/set-password')}<div class="gpa-pb">${setHero}${setForm}</div></div></div>`
    + note('<b>trigger: open the set-password link (another device, signed out).</b> The token sits after #, so no server log ever holds it; the page drops it from the address once read.', 'left:420px;top:700px;width:380px')
    + note('<b>After it works:</b> “Password set for <i>e-mail</i>. Sign in with it now.” A used or expired link says so (410); an unknown one says it is not valid (404).', 'left:820px;top:700px;width:300px');
  const phScreen = (card) => `<div class="mod-ph-bar"><span>10:12</span><i></i></div><div class="rea-pgate"><div class="rea-pgh">${K.navMark('F541', { touch: true })}<b class="gpa-brand">Spekin</b></div><h1>Sign in to this Spekin</h1>${card}</div>`;
  const vPhone = phoneBoard(device(40, 76, phScreen(signForm()), 'Sign-in on a phone', '<b>Phone</b> 390 px: one column, no sideways scroll')
    + device(470, 76, phScreen(signForm({ err: true, code: 'kq7pm-x2rtn-…' })), 'Wrong code on a phone', '<b>Wrong code</b> the message under the field')
    + nw('F660', `<h4>At 390 px</h4><p>The card is the full width minus 16 px each side (F-17 had a fixed 440 px card and 178 px of sideways scroll).</p><p>The hero shrinks to its title; the steps go.</p><p>The code field asks for letters, not the number pad.</p>`, 'rea-rules', 'div', ' style="left:900px;top:76px;width:300px"')).replace('data-screen="S61"', 'data-screen="S62"')
    + note('<b>trigger: open the address on a phone.</b> Same gate, one column; 0 px sideways scroll is part of the check.', 'left:40px;top:826px;width:400px')
    + note('<b>The sample /masuk retires in live mode:</b> it redirects to this gate. The demo keeps it.', 'left:480px;top:826px;width:400px');

  // ================================================================ S63 Planning for real projects: the PRD interview
  const LATER = S.REAL_LATER;
  const PLAN0 = ST(S.REAL_STAGES_PLAN0);
  const PLAN5 = ST(S.REAL_STAGES_PLAN5);
  const PLANP = ST(S.REAL_STAGES_PLANP);
  const PLANA = ST(S.REAL_STAGES_PLANA);
  const ANS = S.REAL_ANSWERS;
  const seg = (n) => `<span class="gpa-seg12" aria-hidden="true">${Array.from({ length: 12 }, (_, i) => `<i class="${i < n - 1 ? (i === 3 ? 'skip' : 'done') : i === n - 1 ? 'cur' : ''}"></i>`).join('')}</span>`;
  const ivBar = (n) => nw('F663', `<span class="c">Question ${n} of 12 at most</span>${seg(n)}<span class="sp-fill"></span>${btn('Enough, write the PRD', { cls: 'ink', does: 'Stops the interview, lists what is still open, then writes the PRD from the decisions so far (Indonesian: Cukup, buat PRD)', f: 'F664' })}`, 'rea-ivbar');
  const doneRows = ANS.map(([id, q, a, d]) => `<div class="rea-dec" title="${q}">${dot(a === 'Skipped' ? 'warn' : 'ok')}<span class="id">${id}</span><b>${a}</b>${rb(d, `Opens ${d} in ${d.startsWith('OQ') ? 'the open questions' : 'the decision log'}`, 'F665', 'gpa-idb')}</div>`).join('');
  const qCard = nw('F662', `<div class="k">Question 5 of 12 at most<span class="sp-fill"></span>${pill(['mute', 'One question at a time'])}</div><h3>Which formats must Export give?</h3>
<div class="gpa-rec"><div class="t">${ic('spark', 12)}Recommended answer</div><p>CSV and XLSX, only the filtered rows, with the spec revision in the file name.</p></div>
<div class="gpa-alts">Other answers: ${rb('CSV only', 'Uses “CSV only” as the answer', 'F662', 'gpa-ch')}${rb('CSV, XLSX and PDF', 'Uses “CSV, XLSX and PDF” as the answer', 'F662', 'gpa-ch')}</div>
<div class="gpa-acts">${btn('Accept', { cls: 'ink', icon: 'check', does: 'Writes decision D-005 with the question, the answer, the other answers and the time; the next question follows', f: 'F662' })}${btn('Edit', { does: 'Puts the recommendation in the box so you can change it first', f: 'F662' })}${btn('Skip', { cls: 'plain', does: 'Records it as an open question in the PRD; nothing is decided', f: 'F662' })}<span class="sp-fill"></span><span class="gpa-hint">Saved after each answer; a reload comes back here.</span></div>`, 'gpa-q');
  const ivSide = `<aside class="rea-ivside">${nw('F665', `<h4>Decisions<span>3 decided · 1 open</span></h4>${doneRows}`, 'rea-pc')}${nw('F666', `<h4>PRD so far<span>4 of 7 sections</span></h4>${[['Problem', 'ok'], ['Users', 'ok'], ['Goals and success', 'ok'], ['Scope', 'half'], ['Requirements', 'ring'], ['Non-goals', 'ring'], ['Open questions', 'half']].map(([n, k]) => `<div class="rea-need">${dot(k)}<span>${n}</span></div>`).join('')}`, 'rea-pc')}</aside>`;
  const planMain = (inner, side = ivSide) => `<section class="sp-main" aria-label="Planning"><div class="rea rea-iv"><div class="rea-ivmain">${inner}</div>${side}</div></section>`;
  const planChat = (msgs) => chatPanel({ title: 'Planning chat', sub: 'the interview', ctxItems: [['doc', 'Idea', 'as typed'], ['doc', 'Decisions', '3']], ctxFoot: 'The interview asks; you can also type here', msgs, ph: 'Type your own answer, or ask a question back…' });
  const idea = S.REAL_IDEA;
  // start (empty)
  const startCard = nw('F661', `<span class="rea-sk">Planning · ${S.PROJECT.name}</span><h2>Let’s write the PRD together</h2><p class="rea-idea">“${idea}”</p><p>I ask one question at a time, each with a recommended answer you can accept, edit or skip. Every answer becomes a decision. When you are done, or after 12 questions, I write the PRD for you to accept.</p>
<div class="rea-acts">${btn('Start the interview', { cls: 'ink', icon: 'comment', does: 'Asks question 1; your agent prepares it from the idea and the domain', f: 'F661' })}${btn('Edit the idea', { does: 'Opens the idea text to change it before the first question', f: 'F661' })}</div>
<p class="rea-fine">No files are written in one go: the old one-shot drafts (interview, decisions, pitch and spec at once) are gone for real projects.</p>`, 'rea-scard rea-start');
  const vStart = shell('S63', 'planning', PLAN0, planChat('<p class="rea-chatempty">The interview starts when you press Start the interview.</p>'), planMain(startCard, ''), 'none</span>yet')
    + note('<b>trigger: New project › Start planning, or 01 Planning on a project with no PRD.</b> Owner decision 13 Dec: the PRD interview, not one-shot drafts (F-07).', 'left:430px;top:700px;width:380px')
    + note('<b>The stage bar is honest:</b> Planning “Interview · 0 of 12”, Specification “Waits on the PRD”.', 'left:830px;top:700px;width:300px');
  // a question
  const vAsk = shell('S63', 'planning', PLAN5, planChat(`<div class="sp-ub">${idea}</div><div class="sp-ai"><div class="h"><span class="av">S</span>Spekin<em>your agent · interview</em></div><p>Four answered, one skipped. Next: Export.</p></div>`), planMain(ivBar(5) + qCard), 'none</span>yet')
    + note('<b>trigger: answer, or Accept.</b> One question at a time; each answer writes a decision (D-005) and the next question follows.', 'left:430px;top:700px;width:380px')
    + note('<b>English label first,</b> the Indonesian in the tooltip (F-08). The interview stops at 12 or when you press it.', 'left:830px;top:700px;width:300px');
  // loading and error
  const loadCard = nw('F667', `<span class="rea-sk">Loading</span><div class="k">Question 6 of 12 at most</div><h3><span class="rea-spin" aria-hidden="true"></span>Writing the next question…</h3>${skel}<p class="rea-fine">Your agent reads the idea and the 4 decisions. Usually 5 to 15 s.</p>${btn('Stop', { sm: true, cls: 'plain', does: 'Stops this question; your answers so far stay saved', f: 'F667' })}`, 'rea-scard', 'div', ' aria-busy="true"');
  const errCard = nw('F667', `<span class="rea-sk">Error</span><h3>The agent did not answer</h3><p>No agent was found on this computer, or it stopped. Your 5 answers (4 decided, 1 skipped) are saved.</p><div class="rea-acts">${btn('Try again', { sm: true, cls: 'ink', icon: 'history', does: 'Asks for question 6 again', f: 'F667' })}${btn('Open Models and usage', { sm: true, does: 'Opens Models and usage (S36) to pick or check an agent', f: 'F667' })}</div>`, 'rea-scard', 'div', ' role="alert"');
  const vWait = shell('S63', 'planning', PLAN5, planChat(`<div class="sp-ub">Accept</div>`), planMain(ivBar(6) + `<div class="rea-cols2">${loadCard}${errCard}</div>`), 'none</span>yet')
    + note('<b>trigger: after each answer.</b> Loading shows in the question’s own place; a failure keeps every answer.', 'left:430px;top:700px;width:380px')
    + note('<b>No agent</b> sends you to Models and usage instead of a dead end.', 'left:830px;top:700px;width:300px');
  // the saved PRD
  const PRD = S.REAL_PRD;
  const prdDoc = nw('F668', `<div class="rea-prdh"><b>prd.md</b>${pill(['warn', 'r1 · to accept'])}<span>written from 4 decisions and 1 open question · saved in this project</span></div>${PRD.map(([n, h, t]) => `<section class="rea-psec"><h4><i>${n}</i>${h}</h4><p>${t}</p></section>`).join('')}
<div class="rea-acts">${btn('Accept PRD r1', { cls: 'ink', icon: 'check', does: 'Accepts r1: Planning becomes Ready and Specification gets a draft from it to review', f: 'F668' })}${btn('Ask for a change', { does: 'Puts the PRD into the chat as context; the change becomes r2 for you to accept', f: 'F668' })}${btn('Back to the interview', { cls: 'plain', does: 'Reopens the interview at question 6; the PRD is written again when you stop', f: 'F668' })}</div>`, 'rea-prd');
  const prdSide = `<aside class="rea-ivside">${nw('F669', `<h4>Where it is kept</h4><p>Own project: in Spekin, as <code>planning/prd.md</code> with its revisions.</p><p>Linked folder: also written to <code>PRD.md</code> in the folder after you accept, as a commit you can see. Never pushed without your confirm.</p>`, 'rea-pc')}${nw('F665', `<h4>Decisions<span>4 decided · 1 open</span></h4>${doneRows}<div class="rea-dec" title="Which formats must Export give?">${dot('ok')}<span class="id">Q-05</span><b>CSV and XLSX, filtered rows</b>${rb('D-005', 'Opens D-005 in the decision log', 'F666', 'gpa-idb')}</div>`, 'rea-pc')}</aside>`;
  const vPrd = shell('S63', 'planning', PLANP, planChat(`<div class="sp-ub">Enough, write the PRD</div><div class="sp-ai"><div class="h"><span class="av">S</span>Spekin<em>your agent · 41 s</em></div><p>PRD r1 is ready. One question is still open (OQ-01); it is listed in section 5.</p></div>`), planMain(prdDoc, prdSide), 'none</span>yet')
    + note('<b>trigger: Enough, write the PRD, or question 12.</b> The PRD is one document, written from the decisions; open questions stay visible.', 'left:430px;top:700px;width:380px')
    + note('<b>Accepting</b> is the only way the PRD moves on; until then Specification waits.', 'left:830px;top:700px;width:300px');
  // hand-off into the stages
  const step = (n, h, p, st, k) => `<li class="${k}"><i>${n}</i><div><b>${h}</b><p>${p}</p></div>${pill([k === 'done' ? 'ok' : k === 'now' ? 'acc' : 'mute', st])}</li>`;
  const flow = nw('F670', `<div class="rea-prdh"><b>What happens next</b><span>each step waits for your accept; nothing skips ahead</span></div><ol class="rea-flow">
${step('01', 'PRD r1 accepted', 'Planning is Ready. The PRD is the source for everything below.', 'done', 'done')}
${step('02', 'Spec draft from PRD r1', 'Specification gets a draft spec with requirement ids, for you to review and accept.', 'to review', 'now')}
${step('03', 'Ticket breakdown', 'A proposal of tickets with acceptance criteria. No ticket exists before you accept it.', 'waits', 'next')}
${step('04', 'Contracts per ticket', 'Each accepted ticket writes its contract and checks into 04 to 07 (S60).', 'waits', 'next')}
${step('05', 'Build, test, release', 'Evidence fills the stages; a version tag moves the project into Deployment.', 'waits', 'next')}
</ol><div class="rea-acts">${btn('Review the spec draft', { cls: 'ink', does: 'Opens 02 Specification on the draft made from PRD r1', f: 'F670' })}${btn('Open the PRD', { does: 'Opens prd.md r1, read-only, with its decisions', f: 'F670' })}</div>`, 'rea-prd');
  const vHand = shell('S63', 'planning', PLANA, planChat(`<div class="sp-ub">Accept PRD r1</div><div class="sp-ai"><div class="h"><span class="av">S</span>Spekin<em>your agent · 33 s</em></div><p>Planning is ready. I drafted the spec from PRD r1: 9 requirements, 1 open question. It waits in Specification.</p></div>`), planMain(flow, prdSide.replace('Where it is kept', 'Kept as').replace(/<p>Linked folder[\s\S]*?<\/p>/, '<p>Linked folder: <code>PRD.md</code>, committed, not pushed.</p>')), 'r1</span>draft')
    + note('<b>trigger: Accept PRD r1.</b> The stage bar moves: Planning Ready, Specification “Draft from PRD r1”. Each later step is a proposal you accept.', 'left:430px;top:700px;width:380px')
    + note('<b>From tickets to contracts:</b> the same contracts S60 shows in 04 to 07.', 'left:830px;top:700px;width:300px');

  // ================================================================ boards
  const reg = (n) => `<span><b>Registry:</b> ${n} in <code>apps/web/src/workspace/screens.ts</code> (after: true, open: null until built and approved).</span>`;
  return [
    {
      file: 'S60-live-stages', code: 'S60', tier: 'REAL', name: 'Live stages 04 to 08 for real projects',
      ext: 'New, added after the canvas (live app audit 12 Dec 2026, fix plan line 11; F-01, F-02). Frontend to Deployment for your own and linked projects, read from contracts, evidence, tags and the live site. Drawn only.',
      lives: 'Project shell (S35). Routes /p/:project/frontend, /backend, /integration, /testing, /deploy; a linked folder shows the same pages inside S59.',
      reuses: [['S35', 'S35-project-shell'], ['S59', 'S59-linked-project']],
      views: [
        { id: 'front', label: 'Frontend', html: vFront, entry: 'Home › Meranti Yard › 04 Frontend › C-04.', data: 'GET /api/projects/{id}/contracts (contracts, checks, evidence, gate); GET stages.' },
        { id: 'states', label: 'Empty, loading, error', html: vStates, entry: 'Home › Meranti Yard › 05 Backend (no contracts yet).', data: 'GET contracts → [] / pending / 503.' },
        { id: 'deploy', label: 'Deployment', html: vDeploy, entry: 'Home › Meranti Yard › 08 Deployment.', data: 'POST live/check on open; GET summary, GET releases (version tags).' },
        { id: 'site', label: 'Site states', html: vSite, entry: '08 Deployment › Set status….', data: 'live/check: up < 2 s, slow > 2 s, down after 10 s; PUT live/override { until, note }.' },
        { id: 'push', label: 'Push confirm', html: vPush, entry: '08 Deployment › Push….', data: 'GET git (ahead, outgoing); POST git/push { branch, ahead }.' },
        { id: 'gone', label: 'Folder not found', html: vGone, entry: '08 Deployment, linked folder moved.', data: 'GET link (present: false).' },
      ],
      side: {
        must: [
          'Every stage after Design reads real rows: contracts, their checks and the latest evidence; never “Planning comes first” once Planning is ready.',
          'The stage bar computes each stage from the project’s own data, the same data the stage shows.',
          'Empty, loading and error each say what is true and what to do next.',
          'Deployment checks the live site each time it opens: up, slow or down; a manual Planned maintenance override ends by itself.',
          'Status summary first, then the releases newest first. Only a version tag means deployed; merges to main do not count. Moving into Deployment is automatic.',
          'Spekin may commit in a linked folder; every push needs your Push in the confirm. A missing folder shows a banner with Relink and no automatic search.',
        ],
        motion: [
          ['Contract row', 'Unfolds in 160 ms, ease-out; the log fades in 120 ms.'],
          ['Live check', 'The status pill swaps without movement when the answer arrives.'],
          ['Push dialog', 'Scrim fades 120 ms, the dialog rises 8 px in 180 ms.'],
          ['Reduce Motion', 'All of it is instant.'],
        ],
        stories: [
          ['F636', 'new', 'Stage bar computed from the project’s artifacts, contracts, evidence and releases (F-02).', 'audit F-02'],
          ['F637', 'new', 'Stage page head: title, met count, Run all checks, Open tickets.', 'audit F-01'],
          ['F638', 'new', 'Contracts table from /contracts: id, promise, checks, status (met, failing, not run, stale), latest evidence.', 'PRD'],
          ['F639', 'new', 'A contract unfolded: its checks by kind and owner lane, the failed log, Ask the agent to fix it.', 'PRD'],
          ['F640', 'new', 'Run checks on the current commit; results are stored as evidence.', 'PRD'],
          ['F641', 'new', 'Stage gate: passed or not, with reasons.', 'PRD'],
          ['F642', 'new', 'Empty, loading and error states that say what is true.', 'audit F-01'],
          ['F643', 'new', 'Deployment status summary with the live check on open: up, slow, down.', 'owner rule'],
          ['F644', 'new', 'Manual status override (Planned maintenance) with an end time.', 'owner rule'],
          ['F645', 'new', 'Release timeline, newest first; version tags only; automatic move into Deployment.', 'owner rule'],
          ['F646', 'new', 'Commit freely, push only after the confirm; never forced.', 'owner rule'],
          ['F647', 'new', 'Linked folder missing: banner with Relink and Unlink, no automatic search.', 'owner rule'],
        ],
        where: `<span><b>Route:</b> <code>/p/:project/frontend</code> … <code>/deploy</code>; linked folders inside <code>/l/:link</code> (S59).</span><span><b>API:</b> <code>/api/projects/{id}/contracts</code> (exists, unread today); deployment reads reuse the link routes (summary, releases, live/check, live/override, git/push).</span><span><b>Open:</b> what an own project without a folder shows in Deployment (drawn: “Link its folder”).</span>${reg('S60')}`,
      },
    },
    {
      file: 'S61-phone-tabs', code: 'S61', tier: 'REAL', name: 'Phone tabs: Spec, Tickets and Export',
      ext: 'New, added after the canvas (live app audit 12 Dec 2026, fix plan line 9; F-11). Extends T01: on a phone the body shows the tab that was asked for, not always Frames. Drawn only.',
      lives: 'Every project route below 768 px: /p/:project/spec, ?artifact=tickets, /spec/export. Same routes as desktop.',
      reuses: [['T01', 'T01-tablet-phone']],
      views: [
        { id: 'spec', label: 'Before and after', html: vPh1, entry: 'Phone 390 › Meranti Yard › Specification.', data: 'GET spec (accepted r3).' },
        { id: 'tickets', label: 'Tickets', html: vPh2, entry: 'Phone 390 › Planning › Tickets › T-07.', data: 'GET tickets (breakdown r2).' },
        { id: 'export', label: 'Export', html: vPh3, entry: 'Phone 390 › Specification › Export › Prepare export.', data: 'GET export list (accepted only); POST export.' },
        { id: 'states', label: 'Empty, loading, error', html: vPh4, entry: 'Phone 390 › Tickets (none) / Spec (loading) / Export (server down).', data: 'GET → [] / pending / error.' },
      ],
      side: {
        must: [
          'The link decides the tab on a phone, exactly as on desktop.',
          'The header names the stage and the bottom bar names the tab; both match the body.',
          'Spec reads as a document with an outline sheet; Tickets lists and opens full screen; Export ticks accepted revisions only.',
          'Empty, loading and error belong to the asked tab, never a Frames fallback.',
          '44 × 44 px targets and no sideways scroll at 390 px.',
        ],
        motion: [
          ['Bottom sheet', 'Rises in 240 ms, cubic-bezier(0.23,1,0.32,1); drag down closes.'],
          ['Tab switch', 'Instant; each tab keeps its scroll.'],
          ['Reduce Motion', 'Sheets appear without movement.'],
        ],
        stories: [
          ['F648', 'new', 'Bottom tab bar per stage, from the link (?artifact=, /spec, /spec/export).', 'audit F-11'],
          ['F649', 'new', 'Spec tab on a phone: the document with an outline sheet.', 'audit F-11'],
          ['F650', 'new', 'Tickets tab on a phone: list and full-screen ticket with its contract.', 'audit F-11'],
          ['F651', 'new', 'Export tab on a phone: accepted only, ready sheet with download and share.', 'audit F-11'],
          ['F652', 'new', 'Empty, loading and error per tab.', 'audit F-11'],
          ['F653', 'new', 'Phone rules: link decides the tab, header and tab bar match the body.', 'T01'],
        ],
        where: `<span><b>Code to change when built:</b> the mobile branch of <code>shell/LiveProjectShell.tsx</code> (<code>LiveMobileDesign</code>) and <code>mobile/ResponsiveProjectShell.tsx</code>, which map every tab to Frames today.</span>${reg('S61')}`,
      },
    },
    {
      file: 'S62-sign-in-gate', code: 'S62', tier: 'REAL', name: 'Sign-in gate: e-mail and code, people and access',
      ext: 'New, added after the canvas (live app audit 12 Dec 2026, fix plan line 12; F-18, F-23, F-17). The real gate, styled as S02, with Clausarium’s people and access: e-mail plus a personal code from an owner-managed list. Drawn only.',
      lives: 'Every page of a Spekin opened from another device; People and access in Settings (owner only). /masuk redirects here in live mode.',
      reuses: [['S02', 'S02-sign-in']],
      views: [
        { id: 'sign', label: 'Sign in', html: vSign, entry: 'Another device › the Spekin address.', data: 'POST /api/session { email, code } (hash compare, rate limit).' },
        { id: 'wrong', label: 'Wrong code', html: vWrong, entry: 'Sign in › a wrong code.', data: 'POST /api/session → 401, tries left.' },
        { id: 'out', label: 'Signed out, signing in', html: vStates2, entry: 'Owner pressed New code or Pause › your open tab.', data: 'Any request → 401 signed_out; POST /api/session pending.' },
        { id: 'people', label: 'People and access', html: vPeople, entry: 'Settings › People and access (owner, on this computer).', data: 'GET/POST/PATCH/DELETE /api/people (owner only).' },
        { id: 'samples', label: 'Samples only (read-only)', html: vSamples, entry: 'People and access › Access: Samples only › Add and make a code.', data: 'POST /api/people { email, scope: "samples" } → { email, code, scope }; GET /api/people rows carry scope.' },
        { id: 'phone', label: 'Phone', html: vPhone, entry: 'Phone 390 › the Spekin address.', data: 'Same as Sign in.' },
      ],
      side: {
        must: [
          'Styled as S02, not the plain form; real labels on E-mail and Code.',
          'E-mail plus a personal code from the owner’s list; no per-device unlock links, no terminal step.',
          'A wrong code never gets in; the message is the same for an unknown e-mail; 5 tries lock 15 minutes.',
          'The owner adds, re-codes, pauses and removes people in the app; a code shows once.',
          'Each person has an access: Full, or Samples only (read-only: the two sample projects, nothing else, enforced by the gate).',
          'A change signs that person out at once, with a banner that says why.',
          'One column at 390 px, no sideways scroll. /masuk (the sample) redirects here in live mode.',
        ],
        motion: [
          ['Error', 'The message fades in 120 ms; the card does not shake.'],
          ['Signing in', 'The spinner turns once per 800 ms; the button keeps its width.'],
          ['Reduce Motion', 'No spinner turn; the label alone says Signing in….'],
        ],
        stories: [
          ['F654', 'new', 'Gate card styled as S02: e-mail, code, stay signed in.', 'audit F-18'],
          ['F655', 'new', 'Sign in checks e-mail and code; a wrong code never gets in; same message for unknown e-mail.', 'audit F-18'],
          ['F656', 'new', 'Signed out by the owner: banner with the reason.', 'Clausarium'],
          ['F657', 'new', 'People and access page (owner only): add a person.', 'Clausarium'],
          ['F658', 'new', 'Per person: new code, pause or resume, remove; last sign-in and lock state.', 'Clausarium'],
          ['F659', 'new', 'A new code shows once, to copy; never e-mailed.', 'Clausarium'],
          ['F660', 'new', 'The gate at 390 px: one column, no sideways scroll (F-17).', 'audit F-17'],
          ['F680', 'new', 'Access per person: Full or Samples only (read-only sample projects), chosen when adding, shown in the list.', 'item 92'],
        ],
        where: `<span><b>Code to change when built:</b> <code>apps/web/gateway/tailnet-gate.ts</code> (the form), <code>tools/app/people.mjs</code> (the list, moved behind an owner API); retire the <code>?spk=</code> unlock links.</span><span><b>Open:</b> whether this computer (localhost) stays signed in as owner without a code (drawn: yes).</span>${reg('S62')}`,
      },
    },
    {
      file: 'S76-test-sign-in', code: 'S76', tier: 'REAL', name: 'Test sign-in: password link and set-password page',
      ext: 'New (item 92 follow-up, owner 13 Dec 2026). An automated tester (the Aside bot) opens a fresh browser each run, so a cookie never survives and a one-time code is not enough. Like Solvarium’s password and one-time reset link: the owner makes a one-time link for a Samples only person; the tester sets a password with it; the password then signs in from any browser, sample projects only.',
      lives: 'People and access (owner, S62) for the link; /set-password on any device, signed out, for the page.',
      reuses: [['S62', 'S62-sign-in-gate']],
      views: [
        { id: 'setlink', label: 'Password link (Samples only)', html: vSetLink, screen: 'S62', screenName: 'Sign-in gate: e-mail and code, people and access', entry: 'People and access › a Samples only row › Password link.', data: 'POST /api/people/setup { email } → { path: "/set-password#t=…", url, expires } (owner only; 422 not_samples for full access).' },
        { id: 'setpass', label: 'Set a password', html: vSetPass, entry: 'The set-password link, on another device.', data: 'POST /__spekin/set-password { token, password } → Rust /api/people/setup/redeem: 200 { email } | 404 | 410 | 422.' },
      ],
      side: {
        must: [
          'Only a Samples only person gets a Password link; full access people get none, and a password never signs them in.',
          'The link works once and for 30 minutes; only its SHA-256 is kept; a new link replaces the old one.',
          'The token is after # so no server logs it; the page drops it from the address once read.',
          'The password is stored as an Argon2id hash, signs in through the same door as a code, and has the same lockout (5 tries, 15 minutes).',
          'Remove password ends that person’s sessions at once.',
        ],
        motion: [
          ['Setting', 'The button says Setting… and keeps its width until the answer.'],
          ['Reduce Motion', 'No change: nothing moves.'],
        ],
        stories: [
          ['F683', 'new', 'Password link for a Samples only person: one-time, 30 minutes, hash kept; Remove password.', 'item 92'],
          ['F684', 'new', 'Set-password page: the link sets a password once; it then signs in from any browser, samples only.', 'item 92'],
        ],
        where: `<span><b>Code:</b> <code>crates/spekin-core/src/people.rs</code> (setup, password), <code>crates/spekin-server/src/people.rs</code> (/api/people/setup, /setup/redeem, /password/clear), <code>apps/web/gateway/tailnet-gate.ts</code> (/__spekin/set-password), <code>apps/web/src/auth/</code>.</span>${reg('S76')}`,
      },
    },
    {
      file: 'S63-planning-interview', code: 'S63', tier: 'REAL', name: 'Planning for real projects: the PRD interview',
      ext: 'New, added after the canvas (live app audit 12 Dec 2026, fix plan line 16; F-07, F-08). Owner decision 13 Dec: real projects plan through the PRD interview, one question at a time, not one-shot drafts. Drawn only.',
      lives: 'Project shell (S35), 01 Planning: /p/:project/planning. Uses the S04 question card.',
      reuses: [['S04', 'S04-interview'], ['S35', 'S35-project-shell']],
      views: [
        { id: 'start', label: 'Start', html: vStart, entry: 'New project › Start planning.', data: 'GET planning (no PRD, no answers).' },
        { id: 'ask', label: 'A question', html: vAsk, entry: 'Planning › Start the interview › question 5.', data: 'POST planning/answer { q, answer | skip }; GET next question.' },
        { id: 'wait', label: 'Loading and error', html: vWait, entry: 'Planning › Accept (question 6 pending / agent missing).', data: 'Run pending; run failed (no agent).' },
        { id: 'prd', label: 'The PRD', html: vPrd, entry: 'Planning › Enough, write the PRD.', data: 'POST planning/prd → prd.md r1; GET decisions.' },
        { id: 'hand', label: 'Into the stages', html: vHand, entry: 'The PRD › Accept PRD r1.', data: 'POST accept prd r1 → spec draft proposal; GET stages.' },
      ],
      side: {
        must: [
          'Real projects plan through the interview: one question at a time, each with a recommended answer to accept, edit or skip.',
          'Every answer is a decision saved at once; a skip is an open question; a reload comes back to the same question.',
          'The interview stops at 12 questions or on “Enough, write the PRD”; then the PRD is written from the decisions.',
          'The PRD is saved with revisions; accepting it makes Planning Ready and sends a spec draft to Specification.',
          'Each next step (spec, breakdown, contracts) is a proposal you accept; nothing skips ahead.',
          'Loading and errors keep every answer; no agent leads to Models and usage.',
        ],
        motion: [
          ['Next question', 'The card fades out 120 ms and the next rises 8 px in 180 ms.'],
          ['Decision row', 'Slides in at the top of Decisions in 160 ms.'],
          ['Reduce Motion', 'Cards swap without movement.'],
        ],
        stories: [
          ['F661', 'new', 'Start: the idea and Start the interview; no one-shot drafts.', 'owner decision'],
          ['F662', 'new', 'Question card for a real project: recommended answer, other answers, Accept, Edit, Skip.', 'PRD R-ONB-3'],
          ['F663', 'new', 'Progress: question n of 12 at most.', 'PRD R-ONB-5'],
          ['F664', 'new', 'Enough, write the PRD (English label; Indonesian in the tooltip).', 'audit F-08'],
          ['F665', 'new', 'Decisions and open questions beside the interview.', 'PRD AC-4'],
          ['F666', 'new', 'PRD so far: sections filled.', 'PRD'],
          ['F667', 'new', 'Loading and error for the next question; answers are kept.', 'audit F-07'],
          ['F668', 'new', 'The saved PRD with revisions: Accept, Ask for a change, Back to the interview.', 'owner decision'],
          ['F669', 'new', 'Where the PRD is kept: in Spekin; in a linked folder also as PRD.md, committed, never pushed without confirm.', 'owner rule'],
          ['F670', 'new', 'Hand-off into the stages: spec draft, breakdown, contracts, release.', 'PRD AC-6'],
        ],
        where: `<span><b>Code to change when built:</b> the planning run in <code>crates/spekin-server/src/runs/</code> (one question per run instead of four files), and the live Planning screen; the S04 card is reused.</span><span><b>Open:</b> whether a linked folder gets <code>PRD.md</code> written into it (drawn: yes, as a commit).</span>${reg('S63')}`,
      },
    },
  ];
}
