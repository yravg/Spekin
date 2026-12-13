// Linked project (S59), updated for Item 71 (13 Dec 2026): opens in the same full 8-stage Spekin
// project workspace shell (TopBar with ScreenChip + FavStar + Cmd/Ctrl+K, 01 Planning -> 08 Deployment
// StageBar, left workspace rail, structured stage tabs & work area, right Readiness Inspector) as the
// demo project, backed by the linked folder's real files read in place.
// Sample: fictional folders beside Meranti Yard only; no real path or client data.

export const tier = 'Linked projects';
export const order = 9;

export function boards(K) {
  const { ic, ib, btn, pill, note, NT, navMark, SCR } = K;
  const STAGES = [
    ['01', 'planning', 'Planning'],
    ['02', 'spec', 'Specification'],
    ['03', 'design', 'Design'],
    ['04', 'frontend', 'Frontend'],
    ['05', 'backend', 'Backend'],
    ['06', 'integration', 'Integration'],
    ['07', 'testing', 'Testing'],
    ['08', 'deploy', 'Deployment'],
  ];
  const LK = K.S.LINKED;
  const src = LK.links[0];
  const day = (sec) => new Date(sec * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const L = {
    id: src.id,
    name: src.name,
    path: src.path,
    branch: src.git.branch,
    upstream: src.git.upstream,
    ahead: src.git.ahead,
    dirty: src.git.files.length,
    files: src.stages,
    tasks: src.tasks[0].items.map((t) => [t.text, t.done]),
    taskPath: src.tasks[0].path,
    releases: src.releases.map((r) => [r.tag, day(r.date), r.commit.slice(0, 7), r.notes]),
    site: src.site,
    lastPush: day(src.last_push),
    outgoing: src.outgoing,
    content: src.contents['src/app.ts'],
  };
  const gone = LK.links[1];
  const recent = [
    ...LK.links.map((l) => ({
      id: l.id,
      name: l.name,
      link: true,
      at: l.updated_at * 1000,
      tone: l.present && l.current_stage === 'deploy' && l.site.status === 'up' ? 'ok' : l.present ? 'half' : 'ring',
    })),
    ...LK.projects.map((p) => ({ id: p.id, name: p.name, link: false, at: p.createdAt, tone: 'ring' })),
  ]
    .sort((a, b) => b.at - a.at)
    .slice(0, 5);

  const stageText = (id, isGone) => {
    if (isGone) return 'Not available';
    if (id === 'deploy') return 'v1.4.0 · up';
    const n = L.files[id].length;
    return n === 1 ? '1 file' : n + ' files';
  };

  // Group files by parent directory (mirrors LinkedStageViews.tsx groupByDir)
  const groupByDir = (paths) => {
    const map = new Map();
    for (const p of paths) {
      const idx = p.lastIndexOf('/');
      const dir = idx === -1 ? '(root)' : p.slice(0, idx);
      if (!map.has(dir)) map.set(dir, []);
      map.get(dir).push(p);
    }
    return [...map.entries()];
  };

  // ---------- Full S35-style workspace TopBar with linked-folder metadata ----------
  const topBar = (o = {}) => {
    const name = o.name || L.name;
    const path = o.path || L.path;
    const gitLine = `${L.branch} · ${L.dirty} uncommitted · ${L.ahead} ahead`;
    return `<header class="sp-top">
${navMark('F103')}
<div class="ap-grp isnew" data-feature="F626">${NT}
<button type="button" class="sp-proj" data-does="Opens the quick project switcher (Cmd/Ctrl+K), most recent first" data-feature="F103"><b>${name}</b><span>/</span><span>linked</span><kbd class="sp-kbd">⌘K</kbd></button>${SCR}
<span class="sp-sep"></span>
<button type="button" class="sp-chip lp-path-chip" data-does="Copies the linked folder path" data-feature="F626">${ic('link', 12)}<code>${path}</code></button>
${o.gone ? pill(['bad', 'Folder not found']) : `<span class="sp-chip lp-git-chip">${gitLine}</span>`}
</div>
<span class="sp-fill"></span>
${o.gone ? btn('Refresh', { sm: true, icon: 'history', later: 'Reads the folder again; off while the folder is not at its path' }) : btn('Refresh', { sm: true, icon: 'history', does: 'Reads the folder again: files, task lists, hosting and git (POST /api/links with its path)', f: 'F626' })}
${btn('Unlink', { sm: true, cls: 'plain', does: 'Removes the link record; the folder on disk is never touched', f: 'F635' })}
</header>`;
  };

  // ---------- Full 8-stage workflow StageBar (01 Planning -> 08 Deployment + Readiness) ----------
  const stageBar = (cur, o = {}) => `<nav class="sp-stagebar" aria-label="Workflow stages">
<ol class="sp-stl isnew" data-feature="F627">${NT}${STAGES.map(([n, id, name]) => {
    const t = o.gone ? 'ring' : 'ok';
    return `<li style="display:contents"><button type="button" class="sp-stage" data-stage="${id}"${!o.gone && id === cur ? ' aria-current="page"' : ''}${o.gone ? ' disabled title="Off while the folder is not at its path"' : ''} data-does="Switches the main workspace to ${name} in place, no reload" data-feature="F627"><span class="nm"><i>${n}</i>${name}</span><span class="ss"><span class="dot ${t}"></span>${stageText(id, o.gone)}</span></button></li>`;
  }).join('')}</ol>
${btn('Readiness', { icon: 'flag', does: 'Toggles the stage readiness inspector beside the work area', f: 'F101' })}
</nav>`;

  // ---------- Left workspace rail: stage summary, linked folder meta, Recent switcher ----------
  const rail = (stageName, curId, o = {}) => `<aside class="lp-rail" aria-label="Linked project navigation">
<div class="lp-rsec">
<div class="lp-rhead"><b>About ${stageName}</b><span>your words</span></div>
<div class="lp-rbox isnew" data-feature="F630">${NT}
<p>${o.gone ? 'Stage notes return once the folder is relinked.' : `Nothing written yet. Say what ${stageName} holds in this folder; the files stay as they are.`}</p>
${o.gone ? '' : btn('Write a summary', { sm: true, does: 'Opens a text box for the stage summary (PATCH /api/links/{id}); only the record changes, never the folder', f: 'F630' })}
</div>
</div>
<div class="lp-rsec">
<div class="lp-rhead"><b>Recent</b><span>newest first</span></div>
${recent.map((r) => `<button type="button" class="int-rp"${r.link && r.id === curId ? ' aria-current="page"' : ''}${r.link ? ` data-link-recent="${r.id}"` : ''} data-does="Opens ${r.name}" data-feature="${r.link ? 'F626' : 'F121'}"><i class="dot ${r.tone}"></i><span>${r.name}</span></button>`).join('\n')}
</div>
<div class="lp-rfoot">
<button type="button" class="int-nav" data-does="Opens All projects" data-feature="F121">${ic('list', 15)}All projects</button>
</div>
</aside>`;

  // ---------- Right Readiness Inspector ----------
  const inspector = (stageId, stageName, o = {}) => {
    const files = o.gone ? [] : L.files[stageId];
    const done = L.tasks.filter((t) => t[1]).length;
    return `<aside class="sp-insp" aria-label="Inspector" data-feature="F108">
<div class="sp-ih"><div class="a"><b>${stageName} readiness</b>${pill(o.gone ? ['bad', 'Missing'] : ['ok', '8 of 8 ready'])}<span class="sp-fill"></span></div><div class="s">${o.gone ? 'Folder not found on disk' : 'Deployment: released v1.4.0, site up'}</div></div>
<div class="sp-itabs" role="tablist"><button type="button" role="tab" aria-selected="true" data-does="Shows stage readiness overview" data-feature="F108">Overview</button><button type="button" role="tab" aria-selected="false" data-does="Shows files in this stage" data-feature="F108">Files</button></div>
<div class="sp-ib"><div class="lp-insp-list">
<div class="lp-insp-stat"><span>Stage files</span><b>${files.length}</b></div>
<div class="lp-insp-stat"><span>Task progress</span><b>${o.gone ? '–' : `${done} / ${L.tasks.length} done`}</b></div>
<div class="lp-insp-stat"><span>Branch</span><b>${o.gone ? '–' : L.branch}</b></div>
<div class="lp-insp-stat"><span>Uncommitted</span><b>${o.gone ? '–' : `${L.dirty} files`}</b></div>
</div></div>
</aside>`;
  };

  // ---------- Artifact tabs bar ----------
  const stageTabs = (stageId, primaryLabel, primaryIcon, activeTab, fileOpen, o = {}) => {
    const n = o.gone ? 0 : L.files[stageId].length;
    return `<div class="sp-tabs" role="tablist" aria-label="Stage views" data-feature="F104">
<button type="button" role="tab" class="sp-tab" aria-selected="${activeTab === 'overview' && !fileOpen}" data-does="Shows the structured ${primaryLabel} view for this stage" data-feature="F104">${ic(primaryIcon, 14)}${primaryLabel}</button>
<button type="button" role="tab" class="sp-tab" aria-selected="${activeTab === 'files' && !fileOpen}" data-does="Shows grouped, searchable files in this stage" data-feature="F628">${ic('layers', 14)}Files<span class="lp-tab-n">${n}</span></button>
<button type="button" role="tab" class="sp-tab" aria-selected="false" data-does="Opens the AI codebase organiser for this linked folder (S64)" data-feature="F671">${ic('spark', 14)}Organise</button>
${fileOpen ? `<button type="button" role="tab" class="sp-tab" aria-selected="true" data-does="Viewing ${fileOpen} read-only" data-feature="F631">${ic('doc', 14)}${fileOpen}</button>` : ''}
<span class="sp-fill"></span>
${pill(o.gone ? ['bad', 'Folder not found'] : ['ok', '8 of 8 ready'])}
</div>`;
  };

  const win = (stageId, stageName, curId, mainInner, o = {}, overlay = '') => `<div class="ap-root" data-screen="S59"><div class="sp-app" data-screen="S59">${topBar(o)}${stageBar(stageId, o)}<div class="sp-body">${rail(stageName, curId, o)}<section class="sp-main" aria-label="${o.name || L.name}">${mainInner}</section>${overlay}</div></div></div>`;

  // ---------- Stage Overview: Frontend (structured module cards + task list) ----------
  const groups = groupByDir(L.files.frontend);
  const modCards = `<div class="lp-mgrid isnew" data-feature="F628">${NT}${groups.map(([dir, list]) => `<div class="lp-mcard"><div class="lp-sh"><b>${dir}</b><span>${list.length} ${list.length === 1 ? 'file' : 'files'}</span></div><ul role="list" class="lp-flist">${list.map((f) => `<li><button type="button" class="lp-file" data-does="Opens ${f} read-only, from the folder itself" data-feature="F628">${ic('doc', 14)}<span>${f.slice(f.lastIndexOf('/') + 1)}</span></button></li>`).join('')}</ul></div>`).join('')}</div>`;
  const tasksCard = `<div class="lp-card isnew" data-feature="F629">${NT}<div class="lp-sh"><b>Task list</b><span>${L.taskPath} · ${L.tasks.filter((t) => t[1]).length} of ${L.tasks.length} done</span></div>
<ul role="list" class="lp-tasks">${L.tasks.map(([t, d]) => `<li class="${d ? 'done' : ''}"><i aria-hidden="true">${d ? ic('check', 12, 2.5) : ''}</i>${t}</li>`).join('')}</ul></div>`;

  const frontOverview = `${stageTabs('frontend', 'Overview', 'grid', 'overview', null)}<div class="sp-work"><div class="lp-work">
<div class="lp-shd"><div class="lp-shd-t"><div class="lp-shd-row"><h1>04 Frontend</h1>${pill(['ok', '4 files'])}</div><p>Grouped modules and entrypoints read in place from the linked folder.</p></div></div>
${modCards}${tasksCard}
</div>${inspector('frontend', 'Frontend')}</div>`;

  const vStages = win('frontend', 'Frontend', L.id, frontOverview)
    + note('<b>Same 8-stage workspace shell as the demo project.</b> Top bar with screen chip, favourite star, Cmd/Ctrl+K and folder metadata; 01 Planning to 08 Deployment stage bar; structured stage views instead of a flat file list.', 'left:300px;top:690px;width:390px')
    + note('<b>Structured per stage.</b> Planning shows plans & tasks, Specification renders the real PRD markdown, Design shows detected boards/assets, 04–07 group modules cleanly with a searchable Files tab.', 'left:720px;top:690px;width:370px');

  // ---------- A file, read-only ----------
  const code = L.content.replace(/\n$/, '').split('\n');
  const viewer = `<div class="lp-view isnew" data-feature="F631">${NT}<div class="lp-sh"><b>src/app.ts</b><span>read-only · ${code.length} lines · from the folder</span><span class="sp-fill"></span>${ib('x', 'Close src/app.ts', { sm: true, does: 'Closes the file; the stage view stays', f: 'F631' })}</div>
<pre class="lp-code">${code.map((l, i) => `<span><em>${i + 1}</em>${l.replace(/</g, '&lt;') || ' '}</span>`).join('')}</pre></div>`;
  const vFile = win('frontend', 'Frontend', L.id, `${stageTabs('frontend', 'Overview', 'grid', 'overview', 'src/app.ts')}<div class="sp-work"><div class="lp-work">${viewer}</div>${inspector('frontend', 'Frontend')}</div>`)
    + note('<b>One file at a time, read-only.</b> GET /api/links/{id}/content. Markdown files render cleanly with a Source toggle; code files show numbered lines.', 'left:300px;top:690px;width:360px')
    + note('<b>Esc or ×</b> closes the file and returns to the stage view.', 'left:700px;top:690px;width:300px');

  // ---------- Deployment: status summary, then releases newest first (D-6) ----------
  const sum = (k, v, sub = '') => `<div class="lp-kv"><span>${k}</span><b>${v}</b>${sub ? `<em>${sub}</em>` : ''}</div>`;
  const summary = `<div class="lp-sum isnew" data-feature="F632">${NT}
${sum('Live site', `<span class="pill ok">Up</span> ${L.site.response_ms} ms`, `<a href="${L.site.url}" target="_blank" rel="noreferrer" data-does="Opens the live site in a new tab" data-feature="F632">${L.site.url.replace(/^https?:\/\//, '')}</a> · checked ${day(L.site.checked)}`)}
${sum('Latest release', L.releases[0][0], L.releases[0][1] + ' · ' + L.releases[0][2])}
${sum('Last push', L.lastPush, 'newest commit on ' + L.upstream)}
${sum('Uncommitted', L.dirty + ' files', L.branch + ' · ' + L.ahead + ' commits not pushed')}
<div class="lp-sumacts">${btn('Check now', { sm: true, icon: 'globe', does: 'Checks the live site once (POST live/check, 10 s): up, slow or down', f: 'F632' })}${btn('Set status…', { sm: true, does: 'Sets the site status by hand; it shows as an override until cleared (PUT live/override)', f: 'F632' })}${btn('Commit…', { sm: true, does: 'Commits every change in the folder with your message (git add -A, git commit)', f: 'F634' })}${btn('Push', { sm: true, cls: 'ink', does: 'Asks you first, then pushes main to its own upstream; never forced', f: 'F634' })}</div>
</div>`;
  const rel = `<div class="lp-card isnew" data-feature="F633">${NT}<div class="lp-sh"><b>Releases</b><span>version tags, newest first; a release moves the project into Deployment</span></div>
<ol class="lp-rel">${L.releases.map(([v, d, c, t], i) => `<li${i === 0 ? ' class="latest"' : ''}><b>${v}</b><span>${t}</span><em>${d} · ${c}</em></li>`).join('')}</ol></div>`;
  const depMain = `${stageTabs('deploy', 'Deployment', 'globe', 'overview', null)}<div class="sp-work"><div class="lp-work">
<div class="lp-shd"><div class="lp-shd-t"><div class="lp-shd-row"><h1>08 Deployment</h1>${pill(['ok', 'Deployment · live'])}</div><p>The live site is checked when this tab opens. Status summary first, then release tags newest first.</p></div></div>
<div class="lp-dep">${summary}${rel}</div>
</div>${inspector('deploy', 'Deployment')}</div>`;

  const vDeploy = win('deploy', 'Deployment', L.id, depMain)
    + note('<b>Deployment rules locked (D-6).</b> Live site check on open (up/slow/down + manual override), status summary on top, newest-first release timeline below.', 'left:300px;top:690px;width:360px')
    + note('<b>Push asks first (D-2):</b> Commit runs freely in the linked folder; Push always opens the confirm dialog.', 'left:700px;top:690px;width:340px');

  // ---------- Push confirm ----------
  const pushDlg = `<div class="int-scrim isnew" data-feature="F634">${NT}</div><div class="int-mod lp-push" role="dialog" aria-label="Push to origin">
<div class="int-mh"><b>Push to origin?</b><span class="sp-fill"></span>${ib('x', 'Close', { sm: true, does: 'Closes without pushing', f: 'F634' })}</div>
<div class="int-mb"><p>Pushes <b>${L.branch}</b> to <b>${L.upstream}</b>: ${L.ahead} commits. Never forced; a branch without an upstream is not pushed.</p>
<ul role="list" class="lp-commits">${L.outgoing.map((c) => `<li><code>${c.hash}</code>${c.subject}</li>`).join('')}</ul>
<p class="lp-hint">${L.dirty} uncommitted files stay on this computer. Commit them first if they should go too.</p></div>
<div class="int-mf"><span class="sp-fill"></span>${btn('Cancel', { cls: 'plain', does: 'Closes without pushing', f: 'F634' })}${btn('Push ' + L.ahead + ' commits', { cls: 'ink', does: 'Pushes main to origin/main (POST git/push with the branch and count shown here)', f: 'F634' })}</div></div>`;
  const vPush = win('deploy', 'Deployment', L.id, depMain, {}, pushDlg)
    + note('<b>The server checks the count again.</b> If the branch moved since this dialog opened, nothing is pushed and the dialog says what changed.', 'left:300px;top:690px;width:360px')
    + note('<b>Esc</b> or Cancel closes; nothing was sent.', 'left:700px;top:690px;width:280px');

  // ---------- Folder not found ----------
  const banner = `<div class="sp-banner bad lp-gone isnew" role="alert" data-feature="F635">${NT}<span class="ib">${ic('alert', 16)}</span><p><b>Folder not found.</b> <code>${gone.path}</code> is not there any more. Relink points this project at the folder where it is now; its stages, words and history stay.</p>${btn('Relink…', { sm: true, cls: 'ink', does: 'Asks for the folder where the project is now (Choose in Finder or a path) and relinks it; only the same repository is accepted', f: 'F635' })}${btn('Unlink', { sm: true, does: 'Removes the link record; the folder, wherever it is, is not touched', f: 'F635' })}</div>`;
  const goneMain = `${stageTabs('planning', 'Overview', 'doc', 'overview', null, { gone: true })}<div class="sp-work"><div class="lp-work">${banner}<p class="lp-empty">The stages, files and Deployment view come back once the folder is found.</p></div>${inspector('planning', 'Planning', { gone: true })}</div>`;
  const vGone = win('planning', 'Planning', gone.id, goneMain, { name: gone.name, path: gone.path, gone: true })
    + note('<b>No automatic search (D-3):</b> Spekin never looks for the folder by itself. Relink takes a new path; the record keeps its id.', 'left:300px;top:690px;width:360px')
    + note('<b>Folder actions are off</b> (Refresh, stages, files, git) and say why on hover.', 'left:700px;top:690px;width:320px');

  return [{
    file: 'S59-linked-project',
    code: 'S59',
    tier: 'LINKED',
    name: 'Linked project: stages, files, tasks and Deployment',
    ext: 'Updated for Item 71 (13 Dec 2026): opens in the full 8-stage Spekin project workspace shell (S35) with structured stage views backed by the linked folder’s real files.',
    lives: 'Project workspace shell (S35 TopBar, StageBar, Inspector). Route /l/:link, with ?stage=, ?tab= and ?file=.',
    reuses: [['S35', 'S35-project-shell'], ['S58', 'S58-screen-chip-windows']],
    views: [
      { id: 'stages', label: 'Stages', html: vStages, entry: 'Projects › Linked folders › Meranti site › 04 Frontend.', data: 'GET /api/links/meranti-site (stages, tasks); GET summary.' },
      { id: 'file', label: 'A file', html: vFile, entry: '04 Frontend › src/app.ts.', data: 'GET /api/links/meranti-site/content?path=src/app.ts.' },
      { id: 'deploy', label: 'Deployment', html: vDeploy, entry: 'StageBar › 08 Deployment.', data: 'GET summary, GET releases; POST live/check on open.' },
      { id: 'push', label: 'Push confirm', html: vPush, entry: '08 Deployment › Push.', data: 'GET git (branch, ahead); POST git/push { branch, ahead }.' },
      { id: 'gone', label: 'Folder not found', html: vGone, entry: 'Recent › Old site (Folder not found).', data: 'GET /api/links (present: false).' },
    ],
    side: {
      must: [
        'Uses the full 8-stage Spekin workspace shell (TopBar with S59 screen chip, favourite star, Cmd/Ctrl+K, 01 Planning -> 08 Deployment StageBar, Readiness Inspector).',
        'Integrates linked-folder metadata (linked badge, folder path with copy, git branch + uncommitted count, Refresh, Unlink) cleanly in the header.',
        'Renders structured stage views: Planning (plans & tasks), Specification (rendered PRD/spec markdown with doc switcher), Design (boards & assets gallery), 04–07 (grouped modules + searchable Files tab).',
        'Keeps locked Deployment rules: live site check on open with manual override, status summary on top, newest-first release tags below, commit freely, explicit confirm before push.',
        'Shows a missing-folder banner with Relink and Unlink and no automatic search when the folder is gone.',
      ],
      motion: [
        ['Stage tabs', 'Switch in place without animation.'],
        ['File view', 'Fades in in 120 ms.'],
        ['Reduce Motion', 'All of it is instant.'],
      ],
      stories: [
        ['F626', 'new', 'Linked project workspace header: name, linked, S59 chip, favourite star, path copy, git status, Refresh, Unlink.', 'owner feedback'],
        ['F627', 'new', 'Full 8-stage workflow bar (01 Planning to 08 Deployment) with stage dots and Readiness inspector.', 'owner feedback'],
        ['F628', 'new', 'Structured stage views (Planning, Spec PRD reader, Design gallery, 04–07 grouped modules) and grouped searchable Files tab.', 'Item 71'],
        ['F629', 'new', 'Task lists found in the folder, with done items.', 'IMP-83'],
        ['F630', 'new', 'Stage summary in your words, kept in the link record.', 'IMP-83'],
        ['F631', 'new', 'Read-only file view (rendered Markdown + Source toggle, numbered code lines).', 'IMP-83'],
        ['F632', 'new', 'Deployment status summary: live site with check and override, latest release, last push, uncommitted.', 'IMP-80'],
        ['F633', 'new', 'Release timeline, newest first.', 'IMP-76'],
        ['F634', 'new', 'Commit and Push, with the push confirm.', 'IMP-81'],
        ['F635', 'new', 'Folder not found: Relink and Unlink.', 'IMP-82'],
      ],
      where: '<span><b>Route:</b> <code>/l/:link</code>, <code>?stage=</code>, <code>?tab=</code>, <code>?file=</code>.</span><span><b>API:</b> <code>/api/links/{id}</code> and its files, content, git, summary, releases, live, relink routes (Rust).</span><span><b>Registry:</b> S59 in <code>apps/web/src/workspace/screens.ts</code>.</span>',
    },
  }];
}
