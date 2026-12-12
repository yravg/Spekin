// Linked project (S59), added after the canvas (owner feedback 12 Dec 2026: "a linked folder card is added, then
// what?"). Opening a linked folder's card, or its Recent entry, shows this screen: the folder read in place, sorted
// into the eight stages, with its task lists, git, and the Deployment view (spec docs/handoff/incoming/
// linked-projects-deployment.md, rulings D-1 to D-6; API GET /api/links/{id}, files, content, git, summary,
// releases, live/check, git/commit, git/push, relink). Drawn inside the Projects shell (S27 rail), like the app.
// Sample: a fictional folder beside the Meranti Yard sample; no real path or client data.

export const tier = 'Linked projects';
export const order = 9;

export function boards(K) {
  const { ib, btn, note, NT } = K;
  // The rail's own icons (IntakeIcon in the app; boards-intake.mjs G), then the kit's.
  const G = {
    home: '<path d="M3 11l9-8 9 8"/><path d="M5 10v10h5v-6h4v6h5V10"/>',
    folder: '<path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    trash: '<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/>',
  };
  const ic = (n, sz = 16, sw = 1.75) => (G[n] ? `<svg class="ic" width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${G[n]}</svg>` : K.ic(n, sz, sw));
  const STAGES = [
    ['planning', 'Planning'], ['spec', 'Specification'], ['design', 'Design'], ['frontend', 'Frontend'],
    ['backend', 'Backend'], ['integration', 'Integration'], ['testing', 'Testing'], ['deploy', 'Deployment'],
  ];
  // One sample, read by the board and the app (sample/parts/linked.mjs). The words below follow the app's rules in
  // apps/web/src/data/linked-project.ts (view model) and apps/web/src/linked/LinkedProjectScreen.tsx.
  const LK = K.S.LINKED;
  const src = LK.links[0];
  const day = (sec) => new Date(sec * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const L = {
    id: src.id, name: src.name, path: src.path, branch: src.git.branch, upstream: src.git.upstream, ahead: src.git.ahead, dirty: src.git.files.length,
    files: src.stages,
    tasks: src.tasks[0].items.map((t) => [t.text, t.done]),
    taskPath: src.tasks[0].path,
    releases: src.releases.map((r) => [r.tag, day(r.date), r.commit.slice(0, 7), r.notes]),
    site: src.site, lastPush: day(src.last_push), outgoing: src.outgoing, content: src.contents['src/app.ts'],
  };
  const gone = LK.links[1];
  // Recent: links by when they changed, your projects by when they were made, newest first (LiveProjectsHome).
  const recent = [
    ...LK.links.map((l) => ({ name: l.name, at: l.updated_at * 1000, tone: l.present && l.current_stage === 'deploy' && l.site.status === 'up' ? 'ok' : 'half' })),
    ...LK.projects.map((p) => ({ name: p.name, at: p.createdAt, tone: 'ring' })),
  ].sort((a, b) => b.at - a.at).slice(0, 5);
  // Released (current stage Deployment) and the site is up: all eight ready, as stageTones in apps/web/src/data/links.ts.
  const tone = () => 'ok';
  const TXT = { ok: 'ready', half: 'in progress', ring: 'not started' };

  // ---------- the Projects shell, as built (LiveProjectsHome): rail with Recent, linked folders included ----------
  const rail = (gone = false) => `<nav class="int-rail" aria-label="Spekin" data-feature="F121">
<div class="int-rtop">${btn('New project', { cls: 'ink', icon: 'plus', does: 'Opens the Create project dialog', f: 'F130' })}</div>
<div class="int-rtop">${btn('Link a folder', { does: 'Opens the Link a folder dialog: link a folder that already exists on this computer, in place', f: 'F121' })}</div>
<button type="button" class="int-nav" data-does="Opens Home: the composer and your recent projects" data-feature="F121">${ic('home', 16)}Home</button>
<button type="button" class="int-nav" aria-current="page" data-does="Opens All projects" data-feature="F121">${ic('folder', 16)}Projects<span class="n">${LK.projects.length}</span></button>
<div class="int-rl">Recent<span>newest first</span></div>
${recent.map((r) => `<button type="button" class="int-rp" data-does="Opens ${r.name}" data-feature="${r.tone === 'ring' ? 'F121' : 'F626'}"><i class="dot ${r.tone}"></i><span>${r.name}</span></button>`).join('\n')}
<div class="int-rfoot"><button type="button" class="int-nav" data-does="Opens projects deleted in the last 30 days, each with Restore" data-feature="F134">${ic('trash', 16)}Recently deleted</button><div class="int-user">${ic('lock', 16)}<span><b>This computer</b>Your projects are kept here</span></div></div>
</nav>`;
  const top = (crumb) => `<header class="sp-top"><span class="sp-mark" aria-hidden="true">S</span><span class="int-crumb">${crumb}</span><span class="sp-fill"></span></header>`;
  const win = (main, crumb, gone) => `<div class="ap-root" data-screen="S59"><div class="int-app">${top(crumb)}<div class="int-body">${rail(gone)}${main}</div></div></div>`;

  // ---------- head: name, linked, path, git line, actions ----------
  const head = (o = {}) => `<div class="lp-head isnew" data-feature="F626">${NT}
<button type="button" class="lp-back" data-does="Goes back to All projects, to this folder's card in Linked folders" data-feature="F626">${ic('back', 14)}Projects</button>
<div class="lp-title"><h1>${o.name || L.name}</h1><span class="pill mute">linked</span>${o.gone ? '<span class="pill bad">Folder not found</span>' : `<span class="pill ok">Deployment · live</span>`}</div>
<p class="lp-path"><code>${o.path || L.path}</code>${o.gone ? '' : `<span>${L.branch} · ${L.dirty} uncommitted · ${L.ahead} ahead of origin/${L.branch}</span>`}</p>
<div class="lp-acts">${o.gone
    ? btn('Refresh', { sm: true, later: 'Reads the folder again; off while the folder is not at its path' })
    : btn('Refresh', { sm: true, icon: 'history', does: 'Reads the folder again: files, task lists, hosting and git (POST /api/links with its path)', f: 'F626' })}${btn('Copy path', { sm: true, does: 'Copies the folder path', f: 'F626' })}</div>
</div>`;

  // ---------- the eight stages: dot, name, file count; one is open ----------
  const stageBar = (open, o = {}) => `<div class="lp-stages isnew" role="tablist" aria-label="Stages" data-feature="F627">${NT}${STAGES.map(([id, name], i) => {
    const t = o.gone ? 'ring' : tone(i);
    return `<button type="button" role="tab" class="lp-st" aria-selected="${id === open}"${o.gone ? ' disabled title="Off while the folder is not at its path"' : ''} data-does="Shows the ${name} stage: its files and what a person wrote about it" data-feature="F627"><i class="dot ${t}" title="${name}: ${TXT[t]}"></i><span>${name}</span><em>${o.gone ? '–' : L.files[id].length}</em></button>`;
  }).join('')}<span class="lp-ready"><b>${o.gone ? 0 : 8} of 8 ready</b>${o.gone ? '' : 'Deployment: released v1.4.0, site up'}</span></div>`;

  // ---------- a stage: files on the left, the stage's words and the task lists on the right ----------
  const fileList = (stage, sel) => `<div class="lp-files isnew" data-feature="F628">${NT}<div class="lp-sh"><b>Files</b><span>${L.files[stage].length} in ${STAGES.find((s) => s[0] === stage)[1]}, read in place</span></div>
<ul role="list">${L.files[stage].map((f) => `<li><button type="button" class="lp-file${f === sel ? ' on' : ''}" aria-current="${f === sel}" data-does="Opens ${f} read-only, from the folder itself" data-feature="F628">${ic('doc', 14)}<span>${f}</span></button></li>`).join('')}</ul></div>`;
  const tasks = `<div class="lp-card isnew" data-feature="F629">${NT}<div class="lp-sh"><b>Task list</b><span>${L.taskPath} · ${L.tasks.filter((t) => t[1]).length} of ${L.tasks.length} done</span></div>
<ul role="list" class="lp-tasks">${L.tasks.map(([t, d]) => `<li class="${d ? 'done' : ''}"><i aria-hidden="true">${d ? ic('check', 12, 2.5) : ''}</i>${t}</li>`).join('')}</ul></div>`;
  const words = `<div class="lp-card isnew" data-feature="F630">${NT}<div class="lp-sh"><b>About this stage</b><span>your words, kept with the link</span></div>
<p class="lp-empty">Nothing written yet. Say what Frontend holds in this folder; the files stay as they are.</p>
${btn('Write a summary', { sm: true, does: 'Opens a text box for the stage summary (PATCH /api/links/{id}); only the record changes, never the folder', f: 'F630' })}</div>`;

  const vStages = win(`<section class="int-main" aria-label="${L.name}"><div class="lp">${head()}${stageBar('frontend')}
<div class="lp-grid">${fileList('frontend')}<div class="lp-side">${words}${tasks}</div></div></div></section>`, 'Projects · ' + L.name)
    + note('<b>Opened from its card or from Recent.</b> The card’s thumb and name, and its Recent entry, open this screen at <code>/l/meranti-site</code>. The eight dots and “8 of 8 ready” are the card’s, from the summary’s current stage.', 'left:300px;top:640px;width:360px')
    + note('<b>Read in place.</b> Files are the folder’s own, sorted by path keywords into the eight stages; nothing is copied. A stage with no files still shows, empty.', 'left:700px;top:640px;width:340px');

  // ---------- a file, read-only ----------
  const code = L.content.replace(/\n$/, '').split('\n');
  const viewer = `<div class="lp-view isnew" data-feature="F631">${NT}<div class="lp-sh"><b>src/app.ts</b><span>read-only · ${code.length} lines · from the folder</span><span class="sp-fill"></span>${ib('x', 'Close src/app.ts', { sm: true, does: 'Closes the file; the stage list stays', f: 'F631' })}</div>
<pre class="lp-code">${code.map((l, i) => `<span><em>${i + 1}</em>${l.replace(/</g, '&lt;') || ' '}</span>`).join('')}</pre></div>`;
  const vFile = win(`<section class="int-main" aria-label="${L.name}"><div class="lp">${head()}${stageBar('frontend')}
<div class="lp-grid">${fileList('frontend', 'src/app.ts')}${viewer}</div></div></section>`, 'Projects · ' + L.name)
    + note('<b>One file at a time, read-only.</b> GET /api/links/{id}/content. Large files show their first 256 KB; binary files say so. Editing stays in your own editor.', 'left:700px;top:660px;width:340px')
    + note('<b>Esc or ×</b> closes the file and gives focus back to its row.', 'left:300px;top:660px;width:300px');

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
  const vDeploy = win(`<section class="int-main" aria-label="${L.name}"><div class="lp">${head()}${stageBar('deploy')}
<div class="lp-dep">${summary}${rel}</div></div></section>`, 'Projects · ' + L.name)
    + note('<b>Deployment view (D-6).</b> Status summary first, then the release timeline. “Deployed” means a version tag; merges to main do not count. The site is checked when this view opens.', 'left:300px;top:640px;width:360px')
    + note('<b>Push asks first</b> (ruling D-2): Commit runs freely, Push always shows the confirm below.', 'left:700px;top:640px;width:320px');

  // ---------- Push confirm ----------
  const pushDlg = `<div class="int-scrim isnew" data-feature="F634">${NT}</div><div class="int-mod lp-push" role="dialog" aria-label="Push to origin">
<div class="int-mh"><b>Push to origin?</b><span class="sp-fill"></span>${ib('x', 'Close', { sm: true, does: 'Closes without pushing', f: 'F634' })}</div>
<div class="int-mb"><p>Pushes <b>${L.branch}</b> to <b>${L.upstream}</b>: ${L.ahead} commits. Never forced; a branch without an upstream is not pushed.</p>
<ul role="list" class="lp-commits">${L.outgoing.map((c) => `<li><code>${c.hash}</code>${c.subject}</li>`).join('')}</ul>
<p class="lp-hint">${L.dirty} uncommitted files stay on this computer. Commit them first if they should go too.</p></div>
<div class="int-mf"><span class="sp-fill"></span>${btn('Cancel', { cls: 'plain', does: 'Closes without pushing', f: 'F634' })}${btn('Push ' + L.ahead + ' commits', { cls: 'ink', does: 'Pushes main to origin/main (POST git/push with the branch and count shown here)', f: 'F634' })}</div></div>`;
  const vPush = win(`<section class="int-main" aria-label="${L.name}"><div class="lp">${head()}${stageBar('deploy')}
<div class="lp-dep">${summary}${rel}</div></div></section>${pushDlg}`, 'Projects · ' + L.name)
    + note('<b>The server checks the count again.</b> If the branch moved since this dialog opened, nothing is pushed and the dialog says what changed.', 'left:300px;top:640px;width:360px')
    + note('<b>Esc</b> or Cancel closes; nothing was sent.', 'left:700px;top:640px;width:280px');

  // ---------- the folder is gone (section 4): banner with Relink and Unlink; folder actions off ----------
  const banner = `<div class="sp-banner bad lp-gone isnew" role="alert" data-feature="F635">${NT}<span class="ib">${ic('alert', 16)}</span><p><b>Folder not found.</b> <code>${gone.path}</code> is not there any more. Relink points this project at the folder where it is now; its stages, words and history stay.</p>${btn('Relink…', { sm: true, cls: 'ink', does: 'Asks for the folder where the project is now (Choose in Finder or a path) and relinks it; only the same repository is accepted', f: 'F635' })}${btn('Unlink', { sm: true, does: 'Removes the link record; the folder, wherever it is, is not touched', f: 'F635' })}</div>`;
  const vGone = win(`<section class="int-main" aria-label="Old site"><div class="lp">${head({ name: gone.name, path: gone.path, gone: true })}${banner}${stageBar('planning', { gone: true })}
<p class="lp-empty">The stages, files and Deployment view come back once the folder is found.</p></div></section>`, 'Projects · Old site', true)
    + note('<b>No automatic search</b> (ruling D-3): Spekin never looks for the folder by itself. Relink takes a new path; the record keeps its id.', 'left:300px;top:420px;width:360px')
    + note('<b>Folder actions are off</b> (Refresh, stages, files, git) and say why on hover.', 'left:700px;top:420px;width:320px');

  return [{
    file: 'S59-linked-project', code: 'S59', tier: 'LINKED', name: 'Linked project: stages, files, tasks and Deployment',
    ext: 'New, added after the canvas (owner feedback, 12 Dec 2026). What opens from a linked folder’s card and its Recent entry. Built on the link API already in the app (tickets 01 to 07, ADR 0011).',
    lives: 'Projects shell (S27 rail). Route /l/:link, with ?stage= and ?file=; opened from the Linked folders card or Recent.',
    reuses: [['S27', 'S27-projects-home']],
    views: [
      { id: 'stages', label: 'Stages', html: vStages, entry: 'Projects › Linked folders › Meranti site (card name) › Frontend.', data: 'GET /api/links/meranti-site (stages, tasks); GET summary (current stage).' },
      { id: 'file', label: 'A file', html: vFile, entry: 'Stages › Frontend › src/app.ts.', data: 'GET /api/links/meranti-site/content?path=src/app.ts.' },
      { id: 'deploy', label: 'Deployment', html: vDeploy, entry: 'Stages › Deployment.', data: 'GET summary, GET releases; POST live/check on open.' },
      { id: 'push', label: 'Push confirm', html: vPush, entry: 'Deployment › Push.', data: 'GET git (branch, ahead); POST git/push { branch, ahead }.' },
      { id: 'gone', label: 'Folder not found', html: vGone, entry: 'Projects › Linked folders › Old site (Folder not found) › name.', data: 'GET /api/links (present: false).' },
    ],
    side: {
      must: [
        'A linked card’s thumb and name, and its Recent entry, open this screen; Back returns to the card.',
        'The eight stages show in order with the card’s dots; each lists its own files, read in place; nothing is copied.',
        'A file opens read-only from the folder; large and binary files say so.',
        'Deployment shows the status summary, then the releases newest first; the site is checked when it opens.',
        'Commit runs on request; Push always asks first, never forces, and pushes only to the branch’s own upstream.',
        'A folder that is gone shows the banner with Relink and Unlink; nothing searches for it by itself.',
      ],
      motion: [
        ['Stage tabs', 'Switch without animation; the file list keeps its scroll per stage.'],
        ['File view', 'Fades in in 120 ms.'],
        ['Reduce Motion', 'All of it is instant.'],
      ],
      stories: [
        ['F626', 'new', 'Linked project head: name, linked, path, git line, Refresh, Copy path, Back; opened from the card and Recent.', 'owner feedback'],
        ['F627', 'new', 'Eight stage tabs with the card’s dots, file counts and n of 8 ready.', 'owner feedback'],
        ['F628', 'new', 'Files of a stage, read in place.', 'IMP-83'],
        ['F629', 'new', 'Task lists found in the folder, with done items.', 'IMP-83'],
        ['F630', 'new', 'Stage summary in your words, kept in the link record.', 'IMP-83'],
        ['F631', 'new', 'Read-only file view.', 'IMP-83'],
        ['F632', 'new', 'Deployment status summary: live site with check and override, latest release, last push, uncommitted.', 'IMP-80'],
        ['F633', 'new', 'Release timeline, newest first.', 'IMP-76'],
        ['F634', 'new', 'Commit and Push, with the push confirm.', 'IMP-81'],
        ['F635', 'new', 'Folder not found: Relink and Unlink.', 'IMP-82'],
      ],
      where: '<span><b>Route:</b> <code>/l/:link</code>, <code>?stage=</code>, <code>?file=</code>.</span><span><b>API:</b> <code>/api/links/{id}</code> and its files, content, git, summary, releases, live, relink routes (Rust).</span><span><b>Registry:</b> S59 in <code>apps/web/src/workspace/screens.ts</code> (after: true until built).</span>',
    },
  }];
}
