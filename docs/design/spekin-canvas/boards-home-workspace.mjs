// Home & Projects workspace fixes, core features & polish (S78, S79, Item 105, 15 Dec 2026).
// Covers P0.1–P0.3 (unified Recent projects grid, reconciled progress dots + tooltips, S Spekin brand),
// P1.4–P1.7 (Settings & AI/Model config on S79, Project Search & Filtering, Linked Folder Status in footer,
// Context Attachments in Prompt Box), and P2.8–P2.9 (Empty-state Resume CTA, Start-from template chips).
// Sample: fictional Meranti Yard & Meranti Site records only; no real paths or client data.

export const tier = 'Home & Workspace';
export const order = 10;

export function boards(K) {
  const { ic, btn, pill, note } = K;

  const tag = (f, label) => `<span class="newtag">NEW · ${f} · ${label}</span>`;
  const tkt = (loc, does, blocked, accept) =>
    `<div class="tkt"><b>Location:</b> ${loc} · <b>Does:</b> ${does} · <b>Blocked by:</b> ${blocked} · <b>Accept:</b> ${accept}</div>`;

  const STAGES = ['Planning', 'Specification', 'Design', 'Frontend', 'Backend', 'Integration', 'Testing', 'Deployment'];
  const TONE_TXT = { ok: 'Ready', half: 'In progress', ring: 'Not started', warn: 'Needs review', bad: 'Blocked' };

  const dots = (tones, currentLabel) => {
    const ready = tones.filter((t) => t === 'ok').length;
    const label = `${ready} of 8 ready${currentLabel ? ' · ' + currentLabel : ''}`;
    return `<div class="int-cm isnew" data-feature="F736">${tag('F736', 'STAGE DOTS')}<span class="int-mk" role="group" aria-label="${label}">${tones
      .map((t, i) => `<span class="dot ${t}" tabindex="0" role="img" aria-label="${STAGES[i]} — ${TONE_TXT[t]}" title="${STAGES[i]} — ${TONE_TXT[t]}"></span>`)
      .join('')}</span><em>${label}</em></div>`;
  };

  const rail = ({ active = 'home', linkedMissing = false } = {}) => `<nav class="int-rail" aria-label="Spekin">
<div class="int-rtop">${btn('New project', { cls: 'ink', icon: 'plus', does: 'Opens the Create project dialog', f: 'F130' })}</div>
<div class="int-rtop">${btn('Link a folder', { cls: 'ghost', does: 'Opens the Link a folder dialog to link an existing folder in place', f: 'F739' })}</div>
<button type="button" class="int-nav"${active === 'home' ? ' aria-current="page"' : ''} data-does="Opens Home: the composer and unified recent projects" data-feature="F735">${ic('grid', 15)}Home</button>
<button type="button" class="int-nav"${active === 'all' ? ' aria-current="page"' : ''} data-does="Opens All projects with search and filters" data-feature="F738">${ic('layers', 15)}Projects<span class="n">3</span></button>
<div class="int-rl">Recent<span>newest first</span></div>
<button type="button" class="int-rp" data-does="Opens Meranti Site (linked folder)" data-feature="F735"><i class="dot half"></i><span>Meranti Site</span></button>
<button type="button" class="int-rp" data-does="Opens Meranti Yard" data-feature="F735"><i class="dot half"></i><span>Meranti Yard</span></button>
<button type="button" class="int-rp" data-does="Opens Harbor Desk" data-feature="F735"><i class="dot ring"></i><span>Harbor Desk</span></button>
<div class="int-rfoot">
<button type="button" class="int-nav"${active === 'settings' ? ' aria-current="page"' : ''} data-does="Opens Workspace Settings: LLM provider, API keys, hand-off export and storage path (S79)" data-feature="F743">${ic('sliders', 15)}Settings</button>
<button type="button" class="int-nav" data-does="Opens projects deleted in the last 30 days, each with Restore" data-feature="F134">${ic('history', 15)}Recently deleted</button>
<div class="int-user isnew" data-feature="F739">${tag('F739', 'LINKED STATUS')}${ic('link', 15)}<span><b>${linkedMissing ? 'Folder missing' : 'This computer · 1 linked'}</b>${linkedMissing ? '/Users/sample/meranti-site not found' : '/Users/sample/meranti-site'}</span>${linkedMissing ? btn('Relink', { sm: true, cls: 'ink', does: 'Opens Relink for the missing folder; never auto-searches disk', f: 'F739' }) : btn('Manage', { sm: true, cls: 'plain', does: 'Opens linked folder status: open, change or unlink', f: 'F739' })}</div>
</div>
</nav>`;

  const top = (crumb = 'Spekin') => `<header class="sp-top">
<span class="isnew" style="display:inline-flex;align-items:center;gap:8px" data-feature="F737">${tag('F737', 'BRAND')}<span class="sp-mark" aria-hidden="true">S</span><span class="int-crumb">${crumb}</span></span>
<span class="sp-fill"></span>
</header>`;

  const searchBar = (q = '', domain = 'all', status = 'all') => `<div class="int-sbar isnew" data-feature="F738">${tag('F738', 'SEARCH & FILTER')}
<span class="int-sfield">${ic('search', 14)}<span>${q || 'Search projects by name, domain, or status…'}</span><kbd class="sp-kbd">⌘K</kbd></span>
<button type="button" class="int-chip" aria-pressed="${domain === 'all' ? 'true' : 'false'}" data-does="Filters projects to all domains" data-feature="F738">All domains</button>
<button type="button" class="int-chip" aria-pressed="${domain === 'control' ? 'true' : 'false'}" data-does="Filters projects to Project control" data-feature="F738">Project control</button>
<button type="button" class="int-chip" aria-pressed="${status === 'progress' ? 'true' : 'false'}" data-does="Filters projects currently in progress" data-feature="F738">In progress</button>
</div>`;

  const cardLinked = `<article class="int-card ap-link-card isnew" data-feature="F735">${tag('F735', 'RECENT LINKED')}
<div class="int-thw"><button type="button" class="int-th" aria-label="Open Meranti Site" data-does="Opens linked project Meranti Site (S59)" data-feature="F735"><div class="tk-e">${ic('layers', 20)}Linked folder</div></button></div>
<div class="int-cb">
<button type="button" class="int-cn" data-does="Opens Meranti Site" data-feature="F735">Meranti Site${pill(['mute', 'linked'])}</button>
<span class="int-cp">/Users/sample/meranti-site</span>
<span class="int-cp">main · 0 uncommitted</span>
${dots(['ok', 'ok', 'half', 'ring', 'ring', 'ring', 'ring', 'ring'], 'Design in progress')}
<div class="int-cf"><span>Updated 14 Dec 2026</span></div>
</div></article>`;

  const cardProgress = `<article class="int-card">
<div class="int-thw"><button type="button" class="int-th" aria-label="Open Meranti Yard" data-does="Opens Meranti Yard" data-feature="F735"><div class="tk-e">${ic('frame', 20)}2 frames</div></button></div>
<div class="int-cb">
<button type="button" class="int-cn" data-does="Opens Meranti Yard" data-feature="F735">Meranti Yard</button>
<span class="int-cp">Track steel tonnage and offshore schedule variance</span>
<span class="int-cp">Project control</span>
${dots(['ring', 'ring', 'half', 'ring', 'ring', 'ring', 'ring', 'ring'], 'Design in progress')}
<div class="int-cf"><span>Created 13 Dec 2026</span></div>
</div></article>`;

  const cardEmpty = `<article class="int-card isnew" data-feature="F741">${tag('F741', 'EMPTY RESUME')}
<div class="int-thw"><button type="button" class="int-th" aria-label="Open Harbor Desk" data-does="Opens Harbor Desk to continue setup" data-feature="F741"><div class="tk-e">${ic('frame', 20)}No frames yet</div></button></div>
<div class="int-cb">
<button type="button" class="int-cn" data-does="Opens Harbor Desk" data-feature="F741">Harbor Desk</button>
<span class="int-cp">No idea recorded</span>
<span class="int-cp">No domain chosen</span>
${dots(['ring', 'ring', 'ring', 'ring', 'ring', 'ring', 'ring', 'ring'], 'Not started')}
<div class="int-cf"><span>Created 12 Dec 2026</span>${btn('Continue setup', { sm: true, cls: 'ink', does: 'Opens Harbor Desk directly in Planning to resume setup', f: 'F741' })}</div>
</div></article>`;

  const composer = ({ selectedDomain = null, attachments = [], text = 'Describe the app you want, in 20 characters or more' } = {}) => `<div class="int-hero">
<h1 class="int-h1">Describe what you want to build</h1>
<p class="int-sub">Spekin turns the idea into a spec, a design and a coding hand-off. Nothing is approved until you review it.</p>
<div class="int-comp isnew" data-feature="F740">${tag('F740', 'ATTACHMENTS')}
<div class="ta">${text}</div>
${attachments.length ? `<div class="int-att-list">${attachments.map((a) => `<span class="sp-cchip">${ic('clip', 12)}${a}<button type="button" aria-label="Remove ${a}" data-does="Removes attachment ${a} from the prompt" data-feature="F740">${ic('x', 11)}</button></span>`).join('')}</div>` : ''}
<div class="int-cr">
<button type="button" class="sp-btn plain sm" data-does="Opens file picker to attach images, wireframes, PRDs, Markdown or code snippets" data-feature="F740">${ic('clip', 14)}Attach files</button>
<span class="sp-fill"></span>
<span class="int-cnt">${text.length} / 4,000</span>
<button type="button" class="sp-send" aria-label="Start" data-does="Opens New project with idea and attached context files" data-feature="F740">${ic('up', 15, 2)}</button>
</div>
</div>
<div class="int-chips isnew" data-feature="F742">${tag('F742', 'START FROM')}
<span class="lb">Start from</span>
${[
  ['dashboard', 'Dashboard'],
  ['engineering', 'Engineering'],
  ['control', 'Project control'],
  ['finance', 'Finance and stock'],
]
  .map(([id, label]) => `<button type="button" class="int-chip" aria-pressed="${selectedDomain === id ? 'true' : 'false'}" data-does="Selects ${label} domain and pre-fills a starter prompt if the box is empty" data-feature="F742">${label}</button>`)
  .join('')}
</div>
</div>`;

  const s78Home = `<div class="int-app">${top('Spekin')}<div class="int-body">${rail({ active: 'home' })}<section class="int-main" aria-label="Home"><div class="ap-live-scroll">${composer()}${searchBar()}<div class="int-strip"><div class="int-sh"><b>Recent projects</b>${btn('View all 3', { sm: true, cls: 'plain', does: 'Opens All projects', f: 'F738' })}</div><div class="int-grid">${cardLinked}${cardProgress}${cardEmpty}</div></div></div></section></div></div>`
    + note('<b>Unified Recent list.</b> Recent projects grid renders the exact same newest-first mix of native projects and linked folders as the sidebar.', 'left:260px;top:760px;width:360px')
    + note('<b>Hover or focus any dot.</b> Tooltip shows Stage name — Status (e.g. Design — In progress) matching the readiness text.', 'left:650px;top:760px;width:360px');

  const s78Search = `<div class="int-app">${top('Spekin')}<div class="int-body">${rail({ active: 'home' })}<section class="int-main" aria-label="Home"><div class="ap-live-scroll">${searchBar('Meranti', 'control', 'progress')}<div class="int-strip"><div class="int-sh"><b>Matching projects (2)</b>${btn('Clear filters', { sm: true, cls: 'plain', does: 'Clears search text and domain/status filters', f: 'F738' })}</div><div class="int-grid">${cardLinked}${cardProgress}</div></div></div></section></div></div>`
    + note('<b>Cmd/Ctrl + K focuses search.</b> Filters Recent and All projects instantly by name, domain, or stage status.', 'left:260px;top:640px;width:360px')
    + note('<b>Zero dead states.</b> Clear filters button resets query, domain, and status chips in one click.', 'left:650px;top:640px;width:340px');

  const s78Attach = `<div class="int-app">${top('Spekin')}<div class="int-body">${rail({ active: 'home' })}<section class="int-main" aria-label="Home"><div class="ap-live-scroll">${composer({
    selectedDomain: 'control',
    attachments: ['wireframe-home.png', 'project-prd.md'],
    text: 'Build a project control workspace tracking schedule milestones, cost variance, progress S-curves, and EAC forecasts.',
  })}<div class="int-strip"><div class="int-sh"><b>Recent projects</b></div><div class="int-grid">${cardLinked}${cardProgress}</div></div></div></section></div></div>`
    + note('<b>Template chip pre-fill.</b> Clicking Project control highlights the chip and fills a domain starter prompt when the box is empty or uses another starter.', 'left:260px;top:740px;width:380px')
    + note('<b>Context passes through.</b> Attached filenames and text excerpts carry into New project and initial Planning context.', 'left:670px;top:740px;width:360px');

  const s78Missing = `<div class="int-app">${top('Spekin')}<div class="int-body">${rail({ active: 'home', linkedMissing: true })}<section class="int-main" aria-label="Home"><div class="ap-live-scroll"><div class="sp-banner warn" role="alert"><b>Linked folder missing.</b> <code>/Users/sample/meranti-site</code> was not found on this computer. Relink it to its new path or unlink it. ${btn('Relink', { sm: true, cls: 'ink', does: 'Opens Relink dialog for the missing folder', f: 'F739' })} ${btn('Unlink', { sm: true, cls: 'plain', does: 'Unlinks the missing folder record without touching disk', f: 'F739' })}</div><div class="int-strip"><div class="int-sh"><b>Recent projects</b></div><div class="int-grid">${cardLinked}${cardProgress}${cardEmpty}</div></div></div></section></div></div>`
    + note('<b>No automatic disk search.</b> Missing linked folders surface a clear warning with manual Relink and Unlink actions only.', 'left:260px;top:640px;width:380px')
    + note('<b>Sidebar footer status.</b> This computer always displays active linked folder count, path, or missing state.', 'left:670px;top:640px;width:350px');

  const s78All = `<div class="int-app">${top('Spekin')}<div class="int-body">${rail({ active: 'all' })}<section class="int-main" aria-label="All projects"><div class="ap-live-scroll"><div class="int-ph"><div><h1>All projects</h1><p>2 projects and 1 linked folder, newest first</p></div><span class="sp-fill"></span>${btn('Link a folder', { cls: 'ghost', does: 'Opens Link a folder dialog', f: 'F739' })}${btn('New project', { cls: 'ink', icon: 'plus', does: 'Opens Create project dialog', f: 'F130' })}</div>${searchBar()}<div class="int-grid">${cardLinked}${cardProgress}${cardEmpty}</div></div></section></div></div>`
    + note('<b>Consistent card anatomy.</b> Every card shows reconciled stage dots, readiness summary, and direct Resume CTA on empty cards.', 'left:260px;top:680px;width:380px')
    + note('<b>Same search everywhere.</b> Search and domain/status filters work identically across Home and All projects.', 'left:670px;top:680px;width:340px');

  // ---- S79 Workspace Settings
  const settingsShell = (tab, inner) => `<div class="int-app">${top('Spekin')}<div class="int-body">${rail({ active: 'settings' })}<section class="int-main" aria-label="Workspace settings"><div class="ap-live-scroll">
<div class="int-ph"><div><h1>Workspace settings</h1><p>Stored safely on this computer in Rust ($SPEKIN_DATA/settings.json). API keys are write-only and never echoed back.</p></div><span class="sp-fill"></span>${btn('Back to Home', { cls: 'plain', does: 'Returns to Projects home', f: 'F743' })}</div>
<div class="sp-tabs" role="tablist" aria-label="Settings sections">
<button type="button" role="tab" class="sp-tab" aria-selected="${tab === 'models' ? 'true' : 'false'}" data-does="Shows LLM provider, API key and local endpoint settings" data-feature="F744">AI &amp; Models</button>
<button type="button" role="tab" class="sp-tab" aria-selected="${tab === 'handoff' ? 'true' : 'false'}" data-does="Shows coding hand-off export preferences" data-feature="F745">Coding hand-off</button>
<button type="button" role="tab" class="sp-tab" aria-selected="${tab === 'storage' ? 'true' : 'false'}" data-does="Shows default local storage path settings" data-feature="F745">Storage</button>
</div>
${inner}
</div></section></div></div>`;

  const s79Models = settingsShell(
    'models',
    `<div class="card isnew" data-feature="F744">${tag('F744', 'AI & MODELS')}
<div class="int-fl"><div class="lb">Active provider<span>Used for Planning &amp; Design runs</span></div><div class="int-chips"><button type="button" class="int-chip" aria-pressed="true" data-does="Selects Anthropic Claude provider" data-feature="F744">Anthropic</button><button type="button" class="int-chip" aria-pressed="false" data-does="Selects OpenAI provider" data-feature="F744">OpenAI</button><button type="button" class="int-chip" aria-pressed="false" data-does="Selects OpenAI-compatible local endpoint" data-feature="F744">Local endpoint</button></div></div>
<div class="int-fl"><div class="lb">Model ID<span>Default model for new runs</span></div><div class="int-fi">claude-sonnet-4-6</div></div>
<div class="int-fl"><div class="lb">API key<span>Saved key: ••••4f9a (write-only; never returned to browser)</span></div><div class="int-fi">Enter new key to replace…</div></div>
<div class="int-fl"><div class="lb">Local model endpoint<span>Optional OpenAI-compatible URL (e.g. Ollama / llama-server)</span></div><div class="int-fi">http://127.0.0.1:8080/v1</div></div>
<div class="int-mf">${btn('Clear saved key', { cls: 'plain', does: 'Removes the stored API key from server settings', f: 'F744' })}<span class="sp-fill"></span>${btn('Save settings', { cls: 'ink', does: 'Saves provider, model, key and endpoint via PUT /api/settings', f: 'F744' })}</div>
</div>`,
  )
    + note('<b>Secrets stay server-side.</b> API keys are stored with 0600 permissions in $SPEKIN_DATA and only a 4-char hint is ever sent to the UI.', 'left:260px;top:640px;width:390px')
    + note('<b>Local model ready.</b> Supports local OpenAI-compatible endpoints (Ollama, oMLX, llama-server) with zero cloud calls.', 'left:680px;top:640px;width:360px');

  const s79Handoff = settingsShell(
    'handoff',
    `<div class="card isnew" data-feature="F745">${tag('F745', 'HANDOFF PREFS')}
<div class="int-fl"><div class="lb">Hand-off format<span>Default coding export bundle</span></div><div class="int-chips"><button type="button" class="int-chip" aria-pressed="true" data-does="Exports Markdown spec and tickets" data-feature="F745">Markdown + Tickets</button><button type="button" class="int-chip" aria-pressed="false" data-does="Exports Cursor rules (.cursor/rules)" data-feature="F745">Cursor rules</button><button type="button" class="int-chip" aria-pressed="false" data-does="Exports Claude rules (CLAUDE.md + AGENTS.md)" data-feature="F745">Claude rules</button></div></div>
<div class="int-fl"><div class="lb">Repository structure<span>Default layout for generated hand-off</span></div><div class="int-fi">monorepo (apps/ + crates/ + docs/)</div></div>
<div class="int-mf"><span class="sp-fill"></span>${btn('Save settings', { cls: 'ink', does: 'Saves coding hand-off preferences via PUT /api/settings', f: 'F745' })}</div>
</div>`,
  )
    + note('<b>Exports match your stack.</b> Choose Markdown, Cursor rules, Claude rules, and repo layout once for every project.', 'left:260px;top:540px;width:380px')
    + note('<b>Rust-persisted defaults.</b> Settings persist across reloads and live restarts via /api/settings.', 'left:670px;top:540px;width:350px');

  const s79Storage = settingsShell(
    'storage',
    `<div class="card isnew" data-feature="F745">${tag('F745', 'STORAGE PATH')}
<div class="int-fl"><div class="lb">Default local storage path<span>Where new local projects and exports are placed</span></div><div class="int-fi">/Users/sample/SpekinProjects</div></div>
<div class="int-mf"><span class="sp-fill"></span>${btn('Save settings', { cls: 'ink', does: 'Saves default local storage path via PUT /api/settings', f: 'F745' })}</div>
</div>`,
  )
    + note('<b>Local-first path.</b> Sets the default directory suggested when exporting or linking new projects.', 'left:260px;top:480px;width:360px')
    + note('<b>Never modifies existing folders.</b> Changing the default path only affects future projects.', 'left:650px;top:480px;width:350px');

  const s79Saved = settingsShell(
    'models',
    `<div class="sp-banner ok" role="status"><b>Settings saved.</b> Provider, hand-off preferences, and storage path updated on this computer.</div>
<div class="card" data-feature="F744"><div class="int-fl"><div class="lb">Active provider</div><div class="int-fi">Anthropic · claude-sonnet-4-6 · Key ••••4f9a</div></div></div>`,
  )
    + note('<b>Immediate confirmation.</b> Saving returns updated masked settings from Rust and confirms persistence.', 'left:260px;top:460px;width:360px')
    + note('<b>No secret echo.</b> Saved response only ever includes has_api_key and api_key_hint.', 'left:650px;top:460px;width:350px');

  return [
    {
      file: 'S78-home-workspace',
      code: 'S78',
      tier: 'HOME',
      name: 'Home workspace: unified recent grid, stage dots, search, linked status, attachments & polish',
      ext: 'Item 105 (15 Dec 2026): fixes P0 bugs (missing linked project in Recent grid, progress dots vs readiness counter, S Spekin brand), adds P1 search/filter, linked folder footer status, and prompt context attachments, plus P2 empty-card Resume CTA and Start-from chip selection/pre-fill.',
      lives: 'Live Projects Home (/, /projects) in apps/web/src/projects/LiveProjectsHome.tsx.',
      reuses: [['S27', 'S27-projects'], ['S59', 'S59-linked-project']],
      views: [
        { id: 'home', label: 'Home (unified)', html: s78Home, entry: 'Open / in live mode.', data: 'liveProjects.list() + liveLinks.list() merged newest first.' },
        { id: 'search', label: 'Search & filter', html: s78Search, entry: 'Home > press Cmd/Ctrl+K or type in Search projects bar.', data: 'Filtered live + linked projects by query, domain, and status.' },
        { id: 'attach', label: 'Prompt + attachments', html: s78Attach, entry: 'Home > click Project control chip > click Attach files.', data: 'Starter prompt + attached file chips passed into New project.' },
        { id: 'missing', label: 'Linked missing', html: s78Missing, entry: 'Home when a linked folder path no longer exists on disk.', data: 'LinkedFolder with present=false showing Relink/Unlink banner.' },
        { id: 'all', label: 'All projects', html: s78All, entry: 'Home > click Projects in left sidebar or View all.', data: 'Unified All projects list with search and filters.' },
      ],
      side: {
        must: [
          '[F735] Recent projects grid matches the sidebar Recent list (native + linked folders, newest first).',
          '[F736] Stage progress dots reconcile with X of 8 ready (showing active stage when in progress) and expose accessible hover/focus tooltips.',
          '[F737] Top-left brand header displays S Spekin instead of duplicating Projects.',
          '[F738] Project search bar with Cmd/Ctrl+K shortcut and domain/status filter chips.',
          '[F739] Linked folder status in sidebar footer (This computer) with active path/count, missing-folder warning, Relink, Change, and Unlink.',
          '[F740] Context attachments in prompt box (images, PRDs, Markdown, code) with preview chips, remove action, and submission hand-off.',
          '[F741] Direct Continue setup / Resume primary button on empty-state project cards.',
          '[F742] Start-from template chips visibly highlight selection and pre-fill a helpful starter prompt.',
        ],
        motion: [
          ['Dot tooltip', 'Appears on hover and keyboard focus without layout shift.'],
          ['Search filter', 'Filters cards in place as you type; Escape clears focus.'],
        ],
        stories: [
          ['F735', 'new', 'Unified Recent projects grid matching sidebar Recent order (native + linked folders, newest first).' + tkt('LiveProjectsHome.tsx Recent projects grid', 'Renders merged native + linked recent items in newest-first order matching sidebar Recent', 'None', 'Linked folder at top of sidebar also appears first in Recent projects grid'), 'Item 105 P0.1'],
          ['F736', 'new', 'Reconciled progress dots and readiness label with accessible hover/focus tooltips per stage.' + tkt('LiveProjectsHome.tsx & LinkFolder.tsx stage dot bar', 'Shows X of 8 ready plus active stage name when in progress; each dot has tabIndex=0 and styled tooltip with stage name + status', 'None', 'Hovering or focusing dot 3 shows Design — In progress and label reads 0 of 8 ready · Design in progress'), 'Item 105 P0.2'],
          ['F737', 'new', 'Top-left sidebar brand header reads S Spekin instead of duplicating Projects.' + tkt('LiveProjectsHome.tsx header .sp-top', 'Displays S Spekin brand identity in top-left header', 'None', 'Top-left header reads Spekin and does not duplicate Projects nav item'), 'Item 105 P0.3'],
          ['F738', 'new', 'Project search bar (with Cmd/Ctrl+K) and domain/status filter controls.' + tkt('LiveProjectsHome.tsx Home & All projects header', 'Filters projects by name, idea, path, domain, and stage status; Cmd/Ctrl+K focuses search on Home', 'None', 'Typing filters cards immediately; Clear filters restores full list'), 'Item 105 P1.5'],
          ['F739', 'new', 'Linked folder status in sidebar footer (This computer) with path/badge, missing-folder warning, Relink, Change, and Unlink.' + tkt('LiveProjectsHome.tsx sidebar footer .int-rfoot', 'Shows connected folder path/count with Manage/Change/Unlink; missing folders show explicit Relink/Unlink with no auto-search', 'None', 'Linked folder path appears in sidebar footer; missing folder shows Relink/Unlink'), 'Item 105 P1.6'],
          ['F740', 'new', 'Context attachments in Home prompt box with preview chips, remove action, and submission passthrough.' + tkt('LiveProjectsHome.tsx .int-comp prompt box', 'File picker attaches images/PRDs/Markdown/code snippets, renders preview chips with remove, and passes context into New project creation', 'None', 'Attaching a .md or .png shows chip, remove drops it, submitting includes attachment context'), 'Item 105 P1.7'],
          ['F741', 'new', 'Empty-state project cards include a direct primary Continue setup / Resume button.' + tkt('LiveProjectsHome.tsx LiveCard footer', 'When a project has no idea recorded or 0 started stages, renders a primary Continue setup button directly on the card', 'None', 'Empty card displays Continue setup button that opens the project directly'), 'Item 105 P2.8'],
          ['F742', 'new', 'Start-from template chips highlight selection and pre-fill a starter prompt.' + tkt('LiveProjectsHome.tsx domainChips', 'Clicking Dashboard/Engineering/Project control/Finance highlights the active chip and fills a domain starter prompt if empty or replacing a prior starter', 'None', 'Clicking Project control sets aria-pressed=true and fills starter prompt without clobbering custom text'), 'Item 105 P2.9'],
        ],
        where: '<span><b>Route:</b> <code>/</code> and <code>/projects</code> (live mode).</span><span><b>Code:</b> <code>apps/web/src/projects/LiveProjectsHome.tsx</code>, <code>apps/web/src/projects/LinkFolder.tsx</code>.</span>',
      },
    },
    {
      file: 'S79-workspace-settings',
      code: 'S79',
      tier: 'HOME',
      name: 'Workspace settings: AI models, coding hand-off & storage',
      ext: 'Item 105 P1.4 (15 Dec 2026): adds a Settings entry in the bottom-left sidebar and a dedicated Rust-backed workspace settings screen for LLM providers/API keys/local endpoints, coding hand-off export preferences, and default local storage path.',
      lives: '/settings route in apps/web/src/settings/WorkspaceSettingsScreen.tsx backed by Rust GET/PUT /api/settings.',
      reuses: [['S27', 'S27-projects']],
      views: [
        { id: 'models', label: 'AI & Models', html: s79Models, entry: 'Home > click Settings in bottom-left sidebar.', data: 'GET /api/settings (provider, model, masked key hint, local endpoint).' },
        { id: 'handoff', label: 'Coding hand-off', html: s79Handoff, entry: 'Settings > click Coding hand-off tab.', data: 'GET /api/settings (handoff_format, include_cursor_rules, include_claude_rules, repo_structure).' },
        { id: 'storage', label: 'Storage', html: s79Storage, entry: 'Settings > click Storage tab.', data: 'GET /api/settings (default_storage_path).' },
        { id: 'saved', label: 'Saved', html: s79Saved, entry: 'Settings > edit fields > click Save settings.', data: 'PUT /api/settings returning masked settings confirmation.' },
      ],
      side: {
        must: [
          '[F743] Settings entry in bottom-left sidebar near Recently deleted / This computer.',
          '[F744] LLM provider, model ID, write-only API key (masked hint only), and local model endpoint URL.',
          '[F745] Coding hand-off export preferences (Markdown, Cursor rules, Claude rules, repo structure) and default local storage path.',
        ],
        motion: [
          ['Section switch', 'Switches between AI & Models, Coding hand-off, and Storage in place.'],
        ],
        stories: [
          ['F743', 'new', 'Settings navigation entry in bottom-left sidebar near Recently deleted / This computer.' + tkt('LiveProjectsHome.tsx sidebar .int-rfoot', 'Navigates to /settings workspace settings screen', 'None', 'Clicking Settings opens /settings with data-screen=S79'), 'Item 105 P1.4'],
          ['F744', 'new', 'LLM provider, write-only API key (with masked hint) and local model endpoint configuration persisted in Rust.' + tkt('WorkspaceSettingsScreen.tsx + crates/spekin-server/src/settings.rs', 'Reads and updates provider/model/endpoint/key via GET/PUT /api/settings; key stored server-side with 0600 perms and never returned in responses', 'F743', 'Saving an API key persists a 4-char hint across reload and never echoes raw key'), 'Item 105 P1.4'],
          ['F745', 'new', 'Coding hand-off export preferences and default local storage path persisted in Rust.' + tkt('WorkspaceSettingsScreen.tsx + crates/spekin-server/src/settings.rs', 'Configures Markdown/Cursor/Claude rules, repo structure, and default local storage path via PUT /api/settings', 'F743', 'Toggling hand-off options and saving storage path persists across reload'), 'Item 105 P1.4'],
        ],
        where: '<span><b>Route:</b> <code>/settings</code>.</span><span><b>Rust API:</b> <code>GET /api/settings</code>, <code>PUT /api/settings</code> in <code>crates/spekin-server/src/settings.rs</code>.</span><span><b>UI:</b> <code>apps/web/src/settings/WorkspaceSettingsScreen.tsx</code>.</span>',
      },
    },
  ];
}
