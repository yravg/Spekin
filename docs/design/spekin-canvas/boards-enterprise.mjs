// Enterprise & end-to-end builder canvas boards (S81–S84, F757–F785, 17 Dec 2026).
// Spec: docs/handoff/enterprise-full-delivery.md (approved 17 Dec 2026).
// Sample data: fictional Meranti Yard & Meranti Site records only; no real secrets, paths, or client data.

export const tier = 'Enterprise & End-to-End Builder';
export const order = 11;

export function boards(K) {
  const { ic, btn, pill, note } = K;
  const tag = (f, label) => `<span class="newtag">NEW · ${f} · ${label}</span>`;
  const tkt = (loc, does, blocked, accept) =>
    `<div class="tkt"><b>Location:</b> ${loc} · <b>Does:</b> ${does} · <b>Blocked by:</b> ${blocked} · <b>Accept:</b> ${accept}</div>`;

  const topBar = (crumb, rightFeature, rightLabel = 'Back to Home') => `<header class="sp-top">
<button type="button" class="sp-mark" aria-label="Back to Spekin Home" data-does="Returns to Projects home" data-feature="${rightFeature}">S</button>
<span class="int-crumb">Spekin</span>
<span class="sp-sep"></span>
<span class="int-crumb">${crumb}</span>
<span class="sp-fill"></span>
${btn(rightLabel, { sm: true, cls: 'plain', does: 'Returns to Projects home', f: rightFeature })}
</header>`;

  const wsRail = (active, fNav) => `<nav class="int-rail" aria-label="Enterprise workspace navigation">
<button type="button" class="int-nav"${active === 'ai' ? ' aria-current="page"' : ''} data-does="Opens AI Runner, live planning artifacts, skills library and MCP connector (S81)" data-feature="${fNav}">${ic('spark', 15)}AI Runner &amp; MCP</button>
<button type="button" class="int-nav"${active === 'worktree' ? ' aria-current="page"' : ''} data-does="Opens Worktree coding proposals, real check runner and release tags (S82)" data-feature="${fNav}">${ic('code', 15)}Worktree &amp; Gate</button>
<button type="button" class="int-nav"${active === 'gov' ? ' aria-current="page"' : ''} data-does="Opens Organisation workspaces, RBAC, OIDC SSO, baseline freeze and brand kit (S83)" data-feature="${fNav}">${ic('lock', 15)}Governance &amp; Brand</button>
<button type="button" class="int-nav"${active === 'billing' ? ' aria-current="page"' : ''} data-does="Opens Plans, 14-day evaluation, SPK1 license verification and bilingual legal pages (S84)" data-feature="${fNav}">${ic('layers', 15)}Billing &amp; Legal</button>
<div class="int-rfoot">
<button type="button" class="int-nav" data-does="Opens Workspace Settings (S79)" data-feature="${fNav}">${ic('server', 15)}Settings</button>
<div class="int-user">${ic('lock', 15)}<span><b>Meranti Org</b>Hybrid FsStore + PgStore</span></div>
</div>
</nav>`;

  const tabBar = (items, cur, f) => `<div class="ent-tabs" role="tablist">${items
    .map(([id, label, feat]) => `<button type="button" role="tab" class="ent-tab" aria-selected="${cur === id ? 'true' : 'false'}" data-does="Switches view to ${label}" data-feature="${feat || f}">${label}</button>`)
    .join('')}</div>`;

  // ================================================================ S81: Live AI Planning, Proposals, Skills & MCP
  const s81Tabs = [
    ['interview', 'PRD interview', 'F758'],
    ['artifacts', 'Live artifacts', 'F759'],
    ['proposal', 'Spec proposal', 'F760'],
    ['skills', 'Skills library', 'F761'],
    ['mcp', 'Spekin MCP', 'F762'],
    ['provider', 'Provider probe', 'F763'],
  ];

  const s81Shell = (cur, body) => `<div class="int-app">${topBar('AI Runner, Planning &amp; MCP', 'F757')}<div class="int-body">${wsRail('ai', 'F757')}<section class="int-main" aria-label="AI Runner and Planning"><div class="ent-wrap">
<div class="ent-head"><div><h1>AI Runner, Dynamic PRD &amp; Spekin MCP</h1><p>Multi-provider Rust LLM runner driving grounded PRD interviews, live stage artifacts, exact diff proposals, reusable skills, and MCP tools.</p></div><div class="ent-head-acts">${pill(['ok', 'Local + BYOK ready'])}</div></div>
${tabBar(s81Tabs, cur, 'F757')}
${body}
</div></section></div></div>`;

  const s81Interview = s81Shell(
    'interview',
    `<div class="ent-grid2">
<div class="ent-card isnew" data-feature="F758">${tag('F758', 'DYNAMIC INTERVIEW')}
<div class="ent-ch"><b>Question 3 of 12 · Project control domain</b>${pill(['acc', 'Grounded in 2 attachments'])}</div>
<p class="ent-sub">Context read: <code>wireframe-home.png</code>, <code>project-prd.md</code>, and Meranti Yard idea.</p>
<div class="ent-row"><div class="ent-row-main"><b>How should offshore package cost overruns above 3% trigger alerts and baseline variance logs?</b><span>Recommended: Flag any WBS package exceeding +3.0% EAC variance and require a reason before baseline export.</span></div></div>
<div class="ent-acts">
${btn('Accept recommendation', { cls: 'ink', icon: 'check', does: 'Records decision D-003 and generates the next domain-grounded question via the configured LLM provider', f: 'F758' })}
${btn('Skip to open question', { cls: 'ghost', does: 'Marks Q-03 as OQ-03 in the PRD and advances', f: 'F758' })}
${btn('Compile PRD draft', { cls: 'plain', does: 'Compiles prd.md revision from recorded decisions and attachments', f: 'F758' })}
</div>
</div>
<div class="ent-card isnew" data-feature="F757">${tag('F757', 'ACTIVE RUNNER')}
<div class="ent-ch"><b>Active Rust LLM runner</b>${pill(['ok', 'Connected'])}</div>
<div class="ent-list">
<div class="ent-row"><div class="ent-row-main"><b>Provider · Local OpenAI-compatible</b><span>127.0.0.1:8080/v1 · qwen3-coder-30b</span></div>${pill(['mute', '0 cloud bytes'])}</div>
<div class="ent-row"><div class="ent-row-main"><b>Fallback · CLI &amp; BYOK adapters</b><span>Anthropic, OpenAI, OpenRouter, Claude CLI, Codex CLI</span></div>${btn('Switch provider', { sm: true, cls: 'ghost', does: 'Opens provider connection probe tab', f: 'F757' })}</div>
</div>
</div>
</div>`,
  )
    + note('<b>Grounded in idea, domain &amp; files.</b> Questions adapt to the project domain and uploaded references instead of a static 12-item array.', 'left:280px;top:770px;width:360px')
    + note('<b>Zero Claude-only lock-in.</b> Rust LlmProvider runs against Anthropic, OpenAI, OpenRouter, local llama-server/Ollama, or installed CLIs.', 'left:670px;top:770px;width:370px');

  const s81Artifacts = s81Shell(
    'artifacts',
    `<div class="ent-card isnew" data-feature="F759">${tag('F759', 'LIVE ARTIFACTS')}
<div class="ent-ch"><b>Live Planning &amp; Specification artifacts · Meranti Yard</b>${pill(['ok', '4 accepted · 1 draft'])}</div>
<div class="ent-list">
<div class="ent-row"><div class="ent-row-main"><b>Pitch (S06) · planning/pitch.md</b><span>Accepted r2 · Problem, appetite, offshore cost variance scope and rabbit holes</span></div>${btn('Open Pitch', { sm: true, cls: 'ghost', does: 'Opens live Pitch artifact reader for the current project', f: 'F759' })}</div>
<div class="ent-row"><div class="ent-row-main"><b>Decision log (S05) · planning/decisions.md</b><span>Accepted r3 · 5 recorded interview decisions and 1 open question</span></div>${btn('Open Decisions', { sm: true, cls: 'ghost', does: 'Opens live Decision log reader', f: 'F759' })}</div>
<div class="ent-row"><div class="ent-row-main"><b>Specification (S07) &amp; Tickets (S15/S16)</b><span>Accepted r3 · 9 requirements and 5 trust-ladder vertical slices</span></div>${btn('Open Tickets', { sm: true, cls: 'ghost', does: 'Opens live Ticket board derived from accepted breakdown', f: 'F759' })}</div>
<div class="ent-row"><div class="ent-row-main"><b>ADRs &amp; Glossary (S19)</b><span>Accepted r1 · Architecture records and bilingual domain terms</span></div>${btn('Open Records', { sm: true, cls: 'ghost', does: 'Opens live ADRs and Glossary records', f: 'F759' })}</div>
</div>
</div>`,
  )
    + note('<b>Live data, never Meranti fixture fallback.</b> Every tab reads accepted and draft revisions from GET /api/projects/{id}/planning.', 'left:280px;top:770px;width:360px')
    + note('<b>Instant stage sync.</b> Accepting any revision updates build contracts and stage readiness in one write.', 'left:670px;top:770px;width:350px');

  const s81Proposal = s81Shell(
    'proposal',
    `<div class="ent-card isnew" data-feature="F760">${tag('F760', 'LIVE PROPOSAL')}
<div class="ent-ch"><b>Proposal P-104 · Tighten variance alert threshold in Specification r3</b>${pill(['warn', 'Awaiting review'])}</div>
<p class="ent-sub">Created via <code>POST /api/projects/meranti-yard/proposals</code> against base revision <code>r3</code>. Nothing mutates <code>spec.md</code> until accepted.</p>
<div class="ent-diff">
<div class="ent-diff-h">spec/requirements.md · base r3 -&gt; proposed r4</div>
<div class="ent-diff-ctx">  R-VAR-01: Package forecast variance is recomputed on each approved WST import.</div>
<div class="ent-diff-del">- R-VAR-02: Highlight packages exceeding +5.0% variance over approved budget.</div>
<div class="ent-diff-add">+ R-VAR-02: Highlight packages exceeding +3.0% variance over approved budget and log audit reason.</div>
</div>
<div class="ent-acts">
${btn('Accept proposal as r4', { cls: 'ink', icon: 'check', does: 'Commits proposed diff as Specification r4 and appends an audit event', f: 'F760' })}
${btn('Dismiss proposal', { cls: 'plain', does: 'Marks proposal P-104 dismissed without changing Specification r3', f: 'F760' })}
</div>
</div>`,
  )
    + note('<b>Proposals before mutations.</b> Stage chat and MCP tools create reviewable Proposal records instead of overwriting accepted revisions.', 'left:280px;top:770px;width:370px')
    + note('<b>Stale-base protection.</b> Accepting against an outdated base revision returns 409 Conflict cleanly.', 'left:680px;top:770px;width:340px');

  const s81Skills = s81Shell(
    'skills',
    `<div class="ent-card isnew" data-feature="F761">${tag('F761', 'LIVE SKILLS')}
<div class="ent-ch"><b>Skills library · unlocked for live projects (/skills)</b>${pill(['ok', '4 skills active'])}</div>
<div class="ent-list">
<div class="ent-row"><div class="ent-row-main"><b>/grill-spec · Grill the specification</b><span>Reads pitch &amp; spec · Proposes missing edge cases and acceptance checks</span></div>${btn('Run /grill-spec', { sm: true, cls: 'ink', does: 'Runs /grill-spec against the active project and creates a reviewable Proposal', f: 'F761' })}</div>
<div class="ent-row"><div class="ent-row-main"><b>/slice-tickets · Vertical-slice breakdown</b><span>Reads accepted spec · Proposes TDD vertical slices and build contracts</span></div>${btn('Run /slice-tickets', { sm: true, cls: 'ghost', does: 'Runs /slice-tickets to propose vertical-slice tickets', f: 'F761' })}</div>
<div class="ent-row"><div class="ent-row-main"><b>/security-audit · OWASP &amp; UU PDP check</b><span>Reads spec &amp; contracts · Proposes auth, rate-limit and privacy controls</span></div>${btn('Copy skill', { sm: true, cls: 'plain', does: 'Creates an editable workspace copy of /security-audit', f: 'F761' })}</div>
</div>
</div>`,
  )
    + note('<b>Live /skills unlocked.</b> Real projects can browse templates, fork workspace copies, and invoke /skill-name directly in chat.', 'left:280px;top:770px;width:360px')
    + note('<b>Manifest-enforced safety.</b> Skills can only read declared artifacts and emit Proposals.', 'left:670px;top:770px;width:340px');

  const s81Mcp = s81Shell(
    'mcp',
    `<div class="ent-grid2">
<div class="ent-card isnew" data-feature="F762">${tag('F762', 'SPEKIN MCP')}
<div class="ent-ch"><b>Spekin MCP Server · JSON-RPC 2.0 (/api/mcp)</b>${pill(['ok', 'Token active'])}</div>
<p class="ent-sub">Expose accepted specifications, tickets, glossary, and proposal tools to Claude Code, Cursor, and Windsurf.</p>
<pre class="ent-code">{
  "mcpServers": {
    "spekin": {
      "endpoint": "127.0.0.1:8787/api/mcp",
      "headers": { "Authorization": "Bearer spk_mcp_••••9a2c" }
    }
  }
}</pre>
<div class="ent-acts">
${btn('Rotate MCP token', { cls: 'ink', does: 'Issues a new 256-bit scoped MCP bearer token and revokes the previous token', f: 'F762' })}
${btn('Revoke token', { cls: 'plain', does: 'Revokes active MCP bearer access immediately', f: 'F762' })}
</div>
</div>
<div class="ent-card">
<div class="ent-ch"><b>Exposed MCP capabilities</b>${pill(['mute', 'Read + Propose'])}</div>
<ul class="ent-ul">
<li><code>resources/list</code> &amp; <code>resources/read</code>: accepted PRD, Spec, Tickets, Contracts, ADRs.</li>
<li><code>tools/call · spekin_propose_change</code>: submits an exact diff Proposal for human review.</li>
<li><code>tools/call · spekin_record_evidence</code>: records verified test check output against a contract.</li>
</ul>
</div>
</div>`,
  )
    + note('<b>External IDEs stay in sync.</b> Coding agents read live accepted specs over /api/mcp without scraping files.', 'left:280px;top:770px;width:360px')
    + note('<b>Never bypasses review.</b> MCP write tools only create Proposals or contract evidence, never silent spec edits.', 'left:670px;top:770px;width:360px');

  const s81Provider = s81Shell(
    'provider',
    `<div class="ent-card isnew" data-feature="F763">${tag('F763', 'PROVIDER PROBE')}
<div class="ent-ch"><b>Provider connection probe · POST /api/settings/test</b>${pill(['ok', '200 OK · 38 ms'])}</div>
<div class="ent-kpis">
<div class="ent-kpi"><span>Active provider</span><b>Local HTTP</b><em>OpenAI-compatible /v1</em></div>
<div class="ent-kpi"><span>Model</span><b>qwen3-coder</b><em>32k context verified</em></div>
<div class="ent-kpi"><span>Round-trip</span><b>38 ms</b><em>Loopback 127.0.0.1:8080</em></div>
<div class="ent-kpi"><span>Secret storage</span><b>AES-256-GCM</b><em>Masked ••••4f9a only</em></div>
</div>
<div class="ent-acts">
${btn('Test connection now', { cls: 'ink', icon: 'spark', does: 'Probes the configured LLM provider via POST /api/settings/test and reports latency and model readiness', f: 'F763' })}
${btn('Open Workspace settings', { cls: 'ghost', does: 'Opens S79 Workspace settings to edit provider keys or local endpoint', f: 'F763' })}
</div>
</div>`,
  )
    + note('<b>Verify before running.</b> One click tests API key or local endpoint reachability and model availability.', 'left:280px;top:770px;width:360px')
    + note('<b>Keys never leave Rust.</b> Browser receives status, latency, and model list without echoing secrets.', 'left:670px;top:770px;width:350px');

  // ================================================================ S82: Worktree Coding Agent, Real Check Gate & Releases
  const s82Tabs = [
    ['chat', 'Linked stage chat', 'F765'],
    ['diff', 'Worktree proposal', 'F764'],
    ['checks', 'Real check gate', 'F766'],
    ['failing', 'Failing check log', 'F766'],
    ['report', 'Review report', 'F767'],
    ['release', 'Release & webhook', 'F768'],
  ];

  const s82Shell = (cur, body) => `<div class="int-app">${topBar('Worktree Coding &amp; Verification Gate', 'F764')}<div class="int-body">${wsRail('worktree', 'F764')}<section class="int-main" aria-label="Worktree Builder and Check Gate"><div class="ent-wrap">
<div class="ent-head"><div><h1>Isolated Worktree Agent, Real Checks &amp; Releases</h1><p>Stages 04–08 run coding tasks inside throwaway git worktrees, execute real repository test suites, and cut verified semver releases.</p></div><div class="ent-head-acts">${pill(['mute', 'Meranti Site · /Users/sample/meranti-site'])}</div></div>
${tabBar(s82Tabs, cur, 'F764')}
${body}
</div></section></div></div>`;

  const s82Chat = s82Shell(
    'chat',
    `<div class="ent-grid2">
<div class="ent-card isnew" data-feature="F765">${tag('F765', 'LINKED CHAT')}
<div class="ent-ch"><b>04 Frontend stage chat · Meranti Site</b>${pill(['ok', 'Worktree sandbox active'])}</div>
<div class="ent-list">
<div class="ent-row"><div class="ent-row-main"><b>You · Ticket T-07</b><span>Update variance alert banner threshold from 5% to 3% per Specification r4 and run unit checks.</span></div></div>
<div class="ent-row"><div class="ent-row-main"><b>Spekin Worktree Agent · detached worktree wt-91c4</b><span>Edited <code>src/alerts/threshold.ts</code> and <code>src/alerts/threshold.test.ts</code> in throwaway worktree. Your main working tree was not touched.</span></div></div>
</div>
<div class="ent-acts">
${btn('Run ticket in worktree', { cls: 'ink', icon: 'spark', does: 'Runs the coding prompt inside an isolated git worktree and captures a reviewable diff proposal', f: 'F765' })}
${btn('Inspect worktree diff', { cls: 'ghost', does: 'Opens the generated Worktree proposal diff view', f: 'F764' })}
</div>
</div>
<div class="ent-card isnew" data-feature="F770">${tag('F770', 'ROOT SANDBOX')}
<div class="ent-ch"><b>Allowed repository roots</b>${pill(['ok', 'Enforced'])}</div>
<p class="ent-sub"><code>SPEKIN_ALLOWED_ROOTS</code> confines folder linking, check runners, and git worktrees to approved workspace directories.</p>
<pre class="ent-code">/Users/sample/meranti-site (verified git repo · clean)
Outside paths -&gt; 403 path_outside_allowed_roots</pre>
</div>
</div>`,
  )
    + note('<b>Chat enabled on linked folders.</b> Linked projects (/l/:link) run full stage chats and ticket tasks without mutating uncommitted files.', 'left:280px;top:770px;width:370px')
    + note('<b>Path traversal blocked.</b> SPEKIN_ALLOWED_ROOTS rejects any link or runner outside approved directories with 403.', 'left:680px;top:770px;width:350px');

  const s82Diff = s82Shell(
    'diff',
    `<div class="ent-card isnew" data-feature="F764">${tag('F764', 'WORKTREE DIFF')}
<div class="ent-ch"><b>Worktree Proposal WP-08 · Ticket T-07 (base commit 4f2a91c)</b>${pill(['warn', 'Ready to apply'])}</div>
<p class="ent-sub">Generated in throwaway detached worktree and cleaned up. Target linked branch <code>main</code> has 0 conflicting dirty files.</p>
<div class="ent-diff">
<div class="ent-diff-h">src/alerts/threshold.ts · commit 4f2a91c</div>
<div class="ent-diff-del">- export const VARIANCE_ALERT_PCT = 0.05;</div>
<div class="ent-diff-add">+ export const VARIANCE_ALERT_PCT = 0.03;</div>
</div>
<div class="ent-acts">
${btn('Apply proposal to branch', { cls: 'ink', icon: 'check', does: 'Applies the verified patch cleanly to the linked git repository and creates a local commit', f: 'F764' })}
${btn('Discard worktree proposal', { cls: 'plain', does: 'Discards WP-08 without touching the linked repository', f: 'F764' })}
</div>
</div>`,
  )
    + note('<b>Dirty tree never clobbered.</b> Apply runs git apply --check first and returns 409 if local edits conflict.', 'left:280px;top:770px;width:360px')
    + note('<b>Local commit only.</b> Applying commits locally per ADR 0011 and never pushes without explicit confirmation.', 'left:670px;top:770px;width:360px');

  const s82Checks = s82Shell(
    'checks',
    `<div class="ent-card isnew" data-feature="F766">${tag('F766', 'REAL CHECKS')}
<div class="ent-ch"><b>04 Frontend Build Contracts · Real command runner</b>${pill(['warn', '2 passed · 1 failing'])}</div>
<p class="ent-sub">Fake 40 ms passes removed: checks execute real repository test commands and record commit SHA, duration, exit code, and 4 KB output.</p>
<div class="ent-list">
<div class="ent-row"><div class="ent-row-main"><b>C-01 · Package summary KPI cards</b><span><code>npm test -- kpi.test.ts</code> · commit 4f2a91c · 612 ms · exit 0</span></div>${pill(['ok', 'Passed'])}</div>
<div class="ent-row"><div class="ent-row-main"><b>C-04 · Variance alert threshold 3.0%</b><span><code>npm test -- threshold.test.ts</code> · commit 4f2a91c · 840 ms · exit 1</span></div>${pill(['bad', 'Failed'])}</div>
<div class="ent-row"><div class="ent-row-main"><b>C-06 · Unlinked sandbox check</b><span>No linked folder or runner configured · honest status kept</span></div>${pill(['mute', 'Not run'])}</div>
</div>
<div class="ent-acts">
${btn('Run all stage checks', { cls: 'ink', icon: 'check', does: 'Executes real contract checks via POST /api/projects/{id}/contracts/run and records live evidence', f: 'F766' })}
${btn('Inspect failing check C-04', { cls: 'ghost', does: 'Opens the captured stdout/stderr log for failing contract C-04', f: 'F766' })}
</div>
</div>`,
  )
    + note('<b>Engine truth wins.</b> Unlinked projects without a check command stay Not run instead of fabricating PASS.', 'left:280px;top:770px;width:360px')
    + note('<b>Audited evidence.</b> Every run records commit SHA, elapsed ms, exit status, and bounded 4 KB output.', 'left:670px;top:770px;width:350px');

  const s82Failing = s82Shell(
    'failing',
    `<div class="ent-card isnew" data-feature="F766">${tag('F766', 'FAILURE LOG')}
<div class="ent-ch"><b>Contract C-04 failure output · commit 4f2a91c</b>${pill(['bad', 'Exit code 1 · 840 ms'])}</div>
<pre class="ent-code">FAIL src/alerts/threshold.test.ts
AssertionError: expected banner visibility at +3.1% variance to be true
  Expected: 0.03 (Spec r4 R-VAR-02)
  Received: 0.05 (src/alerts/threshold.ts:4)</pre>
<div class="ent-acts">
${btn('Draft worktree fix proposal', { cls: 'ink', icon: 'spark', does: 'Launches an isolated worktree agent seeded with the failing check log to propose a fix', f: 'F764' })}
${btn('Re-run C-04 check', { cls: 'ghost', does: 'Re-runs contract C-04 check command on current HEAD', f: 'F766' })}
</div>
</div>`,
  )
    + note('<b>One-click fix loop.</b> Failing log feeds straight into a throwaway worktree agent to draft a reviewable patch.', 'left:280px;top:770px;width:360px')
    + note('<b>No silent retries.</b> Every re-run appends a timestamped Evidence record against the current git SHA.', 'left:670px;top:770px;width:350px');

  const s82Report = s82Shell(
    'report',
    `<div class="ent-card isnew" data-feature="F767">${tag('F767', 'REVIEW REPORT')}
<div class="ent-ch"><b>07 Testing · Verification &amp; Review Report (live S18)</b>${pill(['warn', '8 of 9 criteria met'])}</div>
<div class="ent-list">
<div class="ent-row"><div class="ent-row-main"><b>Unmet · R-VAR-02 (+3.0% alert banner check C-04)</b><span>Failed on commit 4f2a91c · Worktree proposal WP-08 ready to apply</span></div>${pill(['bad', 'Blocking release'])}</div>
<div class="ent-row"><div class="ent-row-main"><b>Verified · R-VAR-01, R-EXP-01..07 (8 contracts)</b><span>All checks green on commit 4f2a91c with recorded logs</span></div>${pill(['ok', 'Verified'])}</div>
</div>
<div class="ent-acts">
${btn('Propose follow-up ticket', { cls: 'ink', does: 'Creates a follow-up ticket proposal in Specification from selected unmet findings', f: 'F767' })}
${btn('Export verification report', { cls: 'ghost', does: 'Downloads the Markdown verification matrix with commit SHAs and check timestamps', f: 'F767' })}
</div>
</div>`,
  )
    + note('<b>Live verification matrix.</b> Computes met, failing, and stale criteria from real contract evidence.', 'left:280px;top:770px;width:360px')
    + note('<b>Closes the loop.</b> Unmet findings turn into tracked follow-up ticket proposals in one click.', 'left:670px;top:770px;width:350px');

  const s82Release = s82Shell(
    'release',
    `<div class="ent-grid2">
<div class="ent-card isnew" data-feature="F768">${tag('F768', 'RELEASE TAG')}
<div class="ent-ch"><b>08 Deployment · Cut annotated semver release</b>${pill(['ok', 'v1.3.0 ready'])}</div>
<div class="ent-field"><span class="ent-flbl">Tag version (semver)</span><div class="ent-fbox"><code>v1.3.0</code><span>Annotated git tag on HEAD</span></div></div>
<div class="ent-field"><span class="ent-flbl">Release notes (from accepted Spec r4 &amp; verified contracts)</span><div class="ent-fbox"><span>Tighten WBS variance alert to 3.0% and add hash-chained audit export</span></div></div>
<div class="ent-acts">
${btn('Create annotated tag v1.3.0', { cls: 'ink', icon: 'flag', does: 'Creates annotated git tag v1.3.0 in the linked repository via POST /api/links/{id}/releases', f: 'F768' })}
</div>
</div>
<div class="ent-card isnew" data-feature="F769">${tag('F769', 'DEPLOY WEBHOOK')}
<div class="ent-ch"><b>CI / Deployment webhook &amp; live health</b>${pill(['ok', '200 OK · 142 ms'])}</div>
<div class="ent-list">
<div class="ent-row"><div class="ent-row-main"><b>Live endpoint · meranti-yard.example/healthz</b><span>HTTP 200 · release v1.2.0 active · TLS valid</span></div>${pill(['ok', 'Healthy'])}</div>
<div class="ent-row"><div class="ent-row-main"><b>Signed deploy webhook</b><span>HMAC-SHA256 trigger on release tag confirmation</span></div>${btn('Trigger deploy webhook', { sm: true, cls: 'ghost', does: 'Dispatches signed HMAC-SHA256 deployment webhook for the confirmed release tag', f: 'F769' })}</div>
</div>
</div>
</div>`,
  )
    + note('<b>Annotated git tags in-app.</b> Cuts validated vX.Y.Z tags locally; remote push still requires explicit ADR 0011 confirmation.', 'left:280px;top:770px;width:370px')
    + note('<b>Signed deploy trigger.</b> Fires HMAC-signed CI/CD webhook and tracks live endpoint health.', 'left:680px;top:770px;width:340px');

  // ================================================================ S83: Enterprise Governance, RBAC, SSO, Freeze & Brand
  const s83Tabs = [
    ['orgs', 'Organisations', 'F775'],
    ['rbac', 'RBAC roles', 'F776'],
    ['sso', 'OIDC SSO', 'F777'],
    ['freeze', 'Baseline freeze', 'F778'],
    ['audit', 'Audit export', 'F779'],
    ['brand', 'Brand kit', 'F780'],
  ];

  const s83Shell = (cur, body) => `<div class="int-app">${topBar('Enterprise Governance &amp; Brand Kit', 'F775')}<div class="int-body">${wsRail('gov', 'F775')}<section class="int-main" aria-label="Enterprise Governance and Brand"><div class="ent-wrap">
<div class="ent-head"><div><h1>Enterprise Governance, RBAC, OIDC SSO &amp; Brand Kit</h1><p>Multi-tenant organisation isolation, five-role permissions, OIDC Single Sign-On, baseline freeze locks, verifiable compliance exports, and brand watermarks.</p></div><div class="ent-head-acts">${pill(['ok', 'Enterprise active'])}</div></div>
${tabBar(s83Tabs, cur, 'F775')}
${body}
</div></section></div></div>`;

  const s83Orgs = s83Shell(
    'orgs',
    `<div class="ent-card isnew" data-feature="F775">${tag('F775', 'ORGANISATIONS')}
<div class="ent-ch"><b>Organisation workspaces · strict tenant isolation</b>${btn('New workspace', { sm: true, cls: 'ink', icon: 'plus', does: 'Creates an isolated organisation workspace via POST /api/orgs', f: 'F775' })}</div>
<div class="ent-list">
<div class="ent-row"><div class="ent-row-main"><b>Meranti Engineering Org (slug: meranti-eng)</b><span>14 members · 6 private projects · PgStore encrypted · Jakarta / Bandung</span></div>${pill(['ok', 'Active workspace'])}</div>
<div class="ent-row"><div class="ent-row-main"><b>Harbor Fabrication JV (slug: harbor-jv)</b><span>8 members · 3 private projects · External contractor boundary</span></div>${btn('Switch workspace', { sm: true, cls: 'ghost', does: 'Switches active tenant context to Harbor Fabrication JV', f: 'F775' })}</div>
</div>
</div>`,
  )
    + note('<b>Hard tenant boundary.</b> Projects, files, audit trails, and secrets never cross organisation workspaces.', 'left:280px;top:770px;width:360px')
    + note('<b>Demo vs private isolation.</b> Bundled demo projects remain read-only and separate from private org data.', 'left:670px;top:770px;width:350px');

  const s83Rbac = s83Shell(
    'rbac',
    `<div class="ent-card isnew" data-feature="F776">${tag('F776', '5-ROLE RBAC')}
<div class="ent-ch"><b>Member roles &amp; project access matrix</b>${btn('Invite member', { sm: true, cls: 'ink', icon: 'plus', does: 'Invites an organisation member with a scoped RBAC role', f: 'F776' })}</div>
<div class="ent-list">
<div class="ent-row"><div class="ent-row-main"><b>arik@meranti.example · Owner</b><span>Full org, billing, license, SSO, baseline unfreeze, and member administration</span></div>${pill(['ink', 'Owner'])}</div>
<div class="ent-row"><div class="ent-row-main"><b>rina@meranti.example · Admin</b><span>Manage members, freeze/unfreeze baselines, configure brand kit &amp; webhooks</span></div>${btn('Change role', { sm: true, cls: 'ghost', does: 'Updates RBAC role for rina@meranti.example via PATCH /api/orgs/{id}/members', f: 'F776' })}</div>
<div class="ent-row"><div class="ent-row-main"><b>budi@meranti.example · Reviewer</b><span>Accept/dismiss proposals, freeze baselines, and export audit logs</span></div>${pill(['ok', 'Reviewer'])}</div>
<div class="ent-row"><div class="ent-row-main"><b>sari@meranti.example · Editor · tamu@meranti.example · Viewer</b><span>Editors create drafts &amp; proposals; Viewers have strict read-only access (writes -&gt; 403)</span></div>${pill(['mute', 'Editor / Viewer'])}</div>
</div>
</div>`,
  )
    + note('<b>Server-enforced RBAC.</b> Every write, accept, freeze, and admin route checks the caller role in Rust middleware.', 'left:280px;top:770px;width:370px')
    + note('<b>Remote admin capable.</b> Owners and Admins manage members over HTTPS without requiring loopback access.', 'left:680px;top:770px;width:340px');

  const s83Sso = s83Shell(
    'sso',
    `<div class="ent-card isnew" data-feature="F777">${tag('F777', 'OIDC SSO')}
<div class="ent-ch"><b>OpenID Connect (OIDC) Single Sign-On</b>${pill(['ok', 'OIDC configured'])}</div>
<div class="ent-grid2">
<div class="ent-field"><span class="ent-flbl">Issuer discovery host</span><div class="ent-fbox"><code>id.meranti-yard.example/realms/engineering</code></div></div>
<div class="ent-field"><span class="ent-flbl">Client ID &amp; encrypted secret</span><div class="ent-fbox"><code>spekin-enterprise</code><span>Secret ••••8c1d (AES-256-GCM)</span></div></div>
</div>
<div class="ent-row"><div class="ent-row-main"><b>Verified actor attribution</b><span>Every accepted revision and baseline lock records the authenticated OIDC email and subject claim.</span></div>${pill(['ok', 'Enforced'])}</div>
<div class="ent-acts">
${btn('Save OIDC configuration', { cls: 'ink', does: 'Saves OIDC issuer, client ID and encrypted secret via PUT /api/auth/sso/config', f: 'F777' })}
${btn('Test SSO redirect', { cls: 'ghost', does: 'Initiates signed state/nonce OIDC authorization check via GET /api/auth/sso/start', f: 'F777' })}
</div>
</div>`,
  )
    + note('<b>Works with Okta, Entra, Google &amp; Keycloak.</b> Standard OIDC authorization-code flow with HMAC-signed state and nonce.', 'left:280px;top:770px;width:370px')
    + note('<b>True audit identity.</b> Replaces generic owner strings with verified user emails in every audit event.', 'left:680px;top:770px;width:340px');

  const s83Freeze = s83Shell(
    'freeze',
    `<div class="ent-card hi isnew" data-feature="F778">${tag('F778', 'BASELINE FREEZE')}
<div class="ent-ch"><b>Approved Baseline Freeze Lock · Meranti Yard Specification r4</b>${pill(['acc', 'Frozen baseline'])}</div>
<p class="ent-sub">Frozen by <code>rina@meranti.example</code> (Admin) on 17 Dec 2026 · SHA-256 <code>e4b91c08…7a2f</code>. Direct edits and unreviewed overwrites return <code>409 baseline_frozen</code>.</p>
<div class="ent-list">
<div class="ent-row"><div class="ent-row-main"><b>Specification r4 &amp; 9 Build Contracts</b><span>Locked for Sprint 4 execution · Changes require an explicit Unfreeze reason logged to the audit chain</span></div>${pill(['ok', 'Locked'])}</div>
</div>
<div class="ent-acts">
${btn('Unfreeze with audit reason', { cls: 'ink', icon: 'lock', does: 'Unfreezes baseline r4 after recording a mandatory actor and reason in the hash-chained audit log', f: 'F778' })}
${btn('Freeze new revision', { cls: 'ghost', does: 'Places an Approved Baseline Freeze lock on the latest accepted revision', f: 'F778' })}
</div>
</div>`,
  )
    + note('<b>Change-control discipline.</b> Frozen baselines block silent drift during contractor hand-off and sprint execution.', 'left:280px;top:770px;width:370px')
    + note('<b>Audited unfreeze.</b> Only Owner, Admin, or Reviewer roles can freeze or unfreeze, always with a signed reason.', 'left:680px;top:770px;width:340px');

  const s83Audit = s83Shell(
    'audit',
    `<div class="ent-card isnew" data-feature="F779">${tag('F779', 'AUDIT EXPORT')}
<div class="ent-ch"><b>Tamper-evident SHA-256 hash-chained compliance log</b>${pill(['ok', 'Chain verified · 48 entries'])}</div>
<div class="ent-list">
<div class="ent-row"><div class="ent-row-main"><b>#48 · BaselineFreeze · spec r4 · rina@meranti.example</b><span>prev 91ab…04e2 -&gt; hash e4b9…7a2f · 17 Dec 2026 09:42 UTC</span></div>${pill(['ok', 'Valid hash'])}</div>
<div class="ent-row"><div class="ent-row-main"><b>#47 · Accept · spec r4 · budi@meranti.example</b><span>prev 3c70…88d1 -&gt; hash 91ab…04e2 · 17 Dec 2026 09:38 UTC</span></div>${pill(['ok', 'Valid hash'])}</div>
</div>
<div class="ent-acts">
${btn('Export .audit.json', { cls: 'ink', icon: 'download', does: 'Downloads the full SHA-256 hash-chained audit ledger and verification head as .audit.json', f: 'F779' })}
${btn('Export .audit.csv', { cls: 'ghost', icon: 'download', does: 'Downloads the compliance audit trail and security events as .audit.csv', f: 'F779' })}
</div>
</div>`,
  )
    + note('<b>Cryptographic integrity.</b> Every entry hashes the previous entry digest so tampering breaks verification immediately.', 'left:280px;top:770px;width:370px')
    + note('<b>External auditor ready.</b> Exports clean JSON and CSV files verifiable outside Spekin.', 'left:680px;top:770px;width:340px');

  const s83Brand = s83Shell(
    'brand',
    `<div class="ent-card isnew" data-feature="F780">${tag('F780', 'BRAND KIT')}
<div class="ent-ch"><b>Workspace Brand Kit (/settings/brand)</b>${pill(['ok', 'Applied to exports'])}</div>
<div class="ent-grid2">
<div class="ent-field"><span class="ent-flbl">Organisation display name</span><div class="ent-fbox"><span>Meranti Offshore Engineering</span></div></div>
<div class="ent-field"><span class="ent-flbl">Export confidentiality watermark</span><div class="ent-fbox"><span>CONFIDENTIAL · MERANTI ENGINEERING INTERNAL</span></div></div>
</div>
<div class="ent-swatch-row">
<span class="ent-flbl">Accent preset:</span>
<button type="button" class="ent-swatch" aria-pressed="true" data-does="Selects yravg Terracotta brand accent preset" data-feature="F780">Terracotta</button>
<button type="button" class="ent-swatch" aria-pressed="false" data-does="Selects Deep Slate brand accent preset" data-feature="F780">Deep Slate</button>
<button type="button" class="ent-swatch" aria-pressed="false" data-does="Selects Forest Pine brand accent preset" data-feature="F780">Forest Pine</button>
</div>
<div class="ent-wm-preview"><b>Export header preview · Meranti Offshore Engineering</b><span>CONFIDENTIAL · MERANTI ENGINEERING INTERNAL · Spec r4</span></div>
<div class="ent-acts">
${btn('Save brand kit', { cls: 'ink', does: 'Saves workspace brand kit and export watermark via PUT /api/settings/brand', f: 'F780' })}
</div>
</div>`,
  )
    + note('<b>Branded hand-off bundles &amp; reports.</b> Injects organisation header, logo mark, and confidentiality watermark into exports.', 'left:280px;top:770px;width:370px')
    + note('<b>Token-safe presets.</b> Brand accents map cleanly onto semantic CSS tokens with verified WCAG AA contrast.', 'left:680px;top:770px;width:350px');

  // ================================================================ S84: Commercial Billing, SPK1 License & Bilingual Legal
  const s84Tabs = [
    ['plans', 'Plans & pricing', 'F783'],
    ['trial', '14-day evaluation', 'F782'],
    ['quote', 'Enterprise quote', 'F782'],
    ['license', 'SPK1 license key', 'F781'],
    ['terms', 'Terms & Refund', 'F784'],
    ['privacy', 'Privacy, DPA & SLA', 'F784'],
  ];

  const s84Shell = (cur, body) => `<div class="int-app">${topBar('Billing, SPK1 Licensing &amp; Legal', 'F781')}<div class="int-body">${wsRail('billing', 'F781')}<section class="int-main" aria-label="Billing, Licensing and Legal"><div class="ent-wrap">
<div class="ent-head"><div><h1>Plans, Offline SPK1 Licensing &amp; Bilingual Legal</h1><p>Transparent USD / IDR tiers, 14-day Pro evaluation, Midtrans QRIS &amp; Stripe billing, air-gapped ECDSA P-256 SPK1 keys, and bilingual EN/ID legal terms.</p></div><div class="ent-head-acts">${pill(['ok', 'EN / ID Bilingual'])}</div></div>
${tabBar(s84Tabs, cur, 'F781')}
${body}
</div></section></div></div>`;

  const s84Plans = s84Shell(
    'plans',
    `<div class="ent-grid4 isnew" data-feature="F783">${tag('F783', 'USD & IDR PLANS')}
<div class="ent-card"><div class="ent-ch"><b>Local Free</b>${pill(['mute', 'Forever'])}</div><div class="ent-plan-price">$0<small>Rp 0</small></div><ul class="ent-ul"><li>Unlimited local FsStore projects</li><li>BYOK &amp; Local LLM runner</li><li>Git worktree proposals</li></ul>${btn('Current local tier', { sm: true, cls: 'ghost', does: 'Confirms Local Free self-hosted tier', f: 'F783' })}</div>
<div class="ent-card hi"><div class="ent-ch"><b>Pro</b>${pill(['acc', '14-day trial'])}</div><div class="ent-plan-price">$19<small>/mo · Rp 290k</small></div><ul class="ent-ul"><li>Cloud sync &amp; Spekin MCP</li><li>Skills GitHub auto-sync</li><li>Midtrans QRIS &amp; Stripe</li></ul>${btn('Start 14-day trial', { sm: true, cls: 'ink', does: 'Opens 14-day Pro evaluation activation', f: 'F782' })}</div>
<div class="ent-card"><div class="ent-ch"><b>Team</b>${pill(['ok', 'RBAC'])}</div><div class="ent-plan-price">$49<small>/seat · Rp 750k</small></div><ul class="ent-ul"><li>PgStore shared workspaces</li><li>5-role RBAC &amp; Baseline freeze</li><li>Brand kit watermarks</li></ul>${btn('Checkout Team', { sm: true, cls: 'ghost', does: 'Creates Midtrans QRIS or Stripe checkout session for Team tier', f: 'F782' })}</div>
<div class="ent-card"><div class="ent-ch"><b>Enterprise</b>${pill(['ink', 'SPK1 + SSO'])}</div><div class="ent-plan-price">Custom<small>USD / IDR</small></div><ul class="ent-ul"><li>OIDC SSO &amp; offline SPK1 key</li><li>Signed .audit.json/.csv &amp; DPA</li><li>99.9% SLA &amp; Docker self-host</li></ul>${btn('Generate quote', { sm: true, cls: 'ghost', does: 'Opens Enterprise proforma quote generator', f: 'F782' })}</div>
</div>`,
  )
    + note('<b>Local-first stays generous.</b> Solo local FsStore + BYOK/local LLM remains free without artificial cloud walls.', 'left:280px;top:770px;width:360px')
    + note('<b>Dual-currency checkout.</b> Supports IDR via Midtrans QRIS/Virtual Account and USD via Stripe.', 'left:670px;top:770px;width:350px');

  const s84Trial = s84Shell(
    'trial',
    `<div class="ent-card isnew" data-feature="F782">${tag('F782', 'EVALUATION & QRIS')}
<div class="ent-ch"><b>14-Day Pro &amp; Team Evaluation · No card required</b>${pill(['ok', '14 days remaining'])}</div>
<p class="ent-sub">Evaluation unlocks RBAC preview, Baseline Freeze, Brand Kit watermarks, and MCP connector. When ready, pay via Midtrans QRIS (IDR) or Stripe (USD).</p>
<div class="ent-acts">
${btn('Activate 14-day evaluation', { cls: 'ink', icon: 'spark', does: 'Activates a 14-day evaluation grant via POST /api/billing/trial', f: 'F782' })}
${btn('Pay with Midtrans QRIS (IDR)', { cls: 'ghost', does: 'Requests Midtrans QRIS checkout session via POST /api/billing/checkout', f: 'F782' })}
${btn('Pay with Stripe (USD)', { cls: 'ghost', does: 'Requests Stripe checkout session via POST /api/billing/checkout', f: 'F782' })}
</div>
</div>`,
  )
    + note('<b>Honest merchant state.</b> When live merchant keys are unset, checkout reports test/not-configured cleanly without fake charges.', 'left:280px;top:770px;width:380px')
    + note('<b>HMAC-SHA256 webhook verification.</b> Billing webhooks verify Midtrans and Stripe signatures before upgrading tier state.', 'left:690px;top:770px;width:350px');

  const s84Quote = s84Shell(
    'quote',
    `<div class="ent-card isnew" data-feature="F782">${tag('F782', 'PROFORMA QUOTE')}
<div class="ent-ch"><b>Enterprise Proforma Quote · Q-2026-0114</b>${pill(['ok', 'IDR / USD ready'])}</div>
<div class="ent-grid2">
<div class="ent-field"><span class="ent-flbl">Customer organisation</span><div class="ent-fbox"><span>PT Meranti Offshore Engineering · 25 seats · Annual</span></div></div>
<div class="ent-field"><span class="ent-flbl">Total (annual Enterprise self-hosted SPK1)</span><div class="ent-fbox"><b>Rp 225.000.000 / yr</b><span>(or $14,700 USD)</span></div></div>
</div>
<div class="ent-acts">
${btn('Generate proforma quote', { cls: 'ink', icon: 'doc', does: 'Generates an itemized USD/IDR Enterprise proforma quote via POST /api/billing/quote', f: 'F782' })}
</div>
</div>`,
  )
    + note('<b>Procurement friendly.</b> Generates structured proforma quotes for Indonesian PT/BUMN and international procurement teams.', 'left:280px;top:770px;width:370px')
    + note('<b>Includes SPK1 fulfillment.</b> Settled enterprise invoices issue an offline ECDSA P-256 SPK1 license key.', 'left:680px;top:770px;width:350px');

  const s84License = s84Shell(
    'license',
    `<div class="ent-grid2">
<div class="ent-card isnew" data-feature="F781">${tag('F781', 'SPK1 ECDSA KEY')}
<div class="ent-ch"><b>Offline ECDSA P-256 License Key (SPK1)</b>${pill(['ok', 'Signature verified'])}</div>
<p class="ent-sub">Air-gapped enterprise installs verify <code>SPK1.&lt;payload&gt;.&lt;sig&gt;</code> using Rust <code>ring</code> ECDSA P-256 SHA-256 with zero phone-home calls.</p>
<pre class="ent-code">SPK1.eyJvcmciOiJtZXJhbnRpLWVuZyIsInRpZXIiOiJlbnRlcnByaXNlIiwic2VhdHMiOjI1fQ.MEUCIQD9…</pre>
<div class="ent-acts">
${btn('Verify & activate SPK1 key', { cls: 'ink', icon: 'check', does: 'Verifies ECDSA P-256 signature and activates license via POST /api/billing/license', f: 'F781' })}
</div>
</div>
<div class="ent-card isnew" data-feature="F785">${tag('F785', 'DOCKER & HEALTH')}
<div class="ent-ch"><b>Self-hosted container &amp; VPS readiness</b>${pill(['ok', '/api/health 200'])}</div>
<ul class="ent-ul">
<li>Multi-stage <code>Dockerfile</code> &amp; <code>docker-compose.enterprise.yml</code> (Axum + PostgreSQL 16).</li>
<li>Native static asset serving (<code>SPEKIN_SERVE_DIST</code>) with CSP, HSTS, and rate limiting.</li>
</ul>
</div>
</div>`,
  )
    + note('<b>Zero phone-home required.</b> Air-gapped corporate servers verify SPK1 ECDSA P-256 signatures completely offline.', 'left:280px;top:770px;width:360px')
    + note('<b>Production container ready.</b> Ships Dockerfile, docker-compose.enterprise.yml, and /api/health probe.', 'left:670px;top:770px;width:350px');

  const s84Terms = s84Shell(
    'terms',
    `<div class="ent-card isnew" data-feature="F784">${tag('F784', 'BILINGUAL TERMS')}
<div class="ent-ch"><b>Terms of Service &amp; 14-Day Refund Policy (EN / Bahasa Indonesia)</b>${btn('Toggle Bahasa Indonesia', { sm: true, cls: 'ghost', does: 'Switches legal document language between English and Bahasa Indonesia', f: 'F784' })}</div>
<div class="ent-legal">
<h2>1. Customer Ownership &amp; Living Spec Licence</h2>
<p>You retain 100% intellectual property ownership over all ideas, PRDs, specifications, design frames, and source code created or linked in Spekin. Self-hosted components are licensed under Apache-2.0.</p>
<h3>2. 14-Day Refund Guarantee (Jaminan Pengembalian Dana 14 Hari)</h3>
<p>First-time Pro and Team subscriptions may request a full refund within 14 calendar days of initial charge with immediate downgrade to Local Free and full export retention.</p>
</div>
</div>`,
  )
    + note('<b>Complete bilingual legal copy.</b> Replaces sample stub copy in live mode while keeping S02 sample tests untouched.', 'left:280px;top:770px;width:370px')
    + note('<b>Clear IP &amp; refund terms.</b> Explicitly guarantees customer code ownership and 14-day refund window.', 'left:680px;top:770px;width:350px');

  const s84Privacy = s84Shell(
    'privacy',
    `<div class="ent-card isnew" data-feature="F784">${tag('F784', 'UU PDP · GDPR · SLA')}
<div class="ent-ch"><b>Privacy Policy (UU PDP &amp; GDPR), DPA &amp; 99.9% Enterprise SLA</b>${btn('Switch legal section', { sm: true, cls: 'ghost', does: 'Cycles Privacy (UU PDP & GDPR), Data Processing Addendum, and 99.9% SLA sections', f: 'F784' })}</div>
<div class="ent-legal">
<h2>Indonesia UU PDP (UU No. 27 Tahun 2022) &amp; EU GDPR Compliance</h2>
<p>Local-first installations keep project data on your machine or PostgreSQL instance. Hosted deployments encrypt secrets with AES-256-GCM, never train models on customer specifications, and honour 72-hour breach notification, data portability, and erasure rights.</p>
<h3>Data Processing Addendum (DPA) &amp; 99.9% Monthly Uptime SLA</h3>
<p>Enterprise agreements include signed DPA subprocessor disclosures and a 99.9% monthly availability commitment backed by service-credit remedies.</p>
</div>
</div>`,
  )
    + note('<b>Indonesian &amp; global compliance.</b> Covers Indonesia UU No. 27/2022 (UU PDP) alongside GDPR controller/processor duties.', 'left:280px;top:770px;width:370px')
    + note('<b>No model training on specs.</b> Customer prompts, attachments, and repositories are never used for model training.', 'left:680px;top:770px;width:350px');

  return [
    {
      file: 'S81-live-ai-planning-skills',
      code: 'S81',
      tier: 'ENTERPRISE',
      name: 'Live AI runner, grounded PRD interview, proposals, skills & MCP',
      ext: 'ENT-02 & ENT-03 (17 Dec 2026): wires StoredSettings to a multi-provider Rust LlmProvider, grounds the PRD interview in idea/domain/attachments, serves live S05–S19 artifacts and exact diff Proposals, unlocks live /skills, and adds the /api/mcp JSON-RPC 2.0 server.',
      lives: '/settings/ai workspace hub plus live project /p/:project/planning, /p/:project/spec, and /skills.',
      reuses: [['S35', 'S35-project-shell'], ['S79', 'S79-workspace-settings']],
      views: [
        { id: 'interview', label: 'PRD interview', html: s81Interview, entry: 'Open /settings/ai on the PRD interview tab.', data: 'GET /api/projects/{id}/planning/interview + active StoredSettings provider.' },
        { id: 'artifacts', label: 'Live artifacts', html: s81Artifacts, entry: 'AI Runner & MCP > click Live artifacts tab.', data: 'GET /api/projects/{id}/planning accepted & draft revisions.' },
        { id: 'proposal', label: 'Spec proposal', html: s81Proposal, entry: 'AI Runner & MCP > click Spec proposal tab.', data: 'POST /api/projects/{id}/proposals exact diff Proposal record.' },
        { id: 'skills', label: 'Skills library', html: s81Skills, entry: 'AI Runner & MCP > click Skills library tab.', data: 'GET /api/skills templates and workspace copies.' },
        { id: 'mcp', label: 'Spekin MCP', html: s81Mcp, entry: 'AI Runner & MCP > click Spekin MCP tab.', data: 'POST /api/mcp JSON-RPC 2.0 tools/list and token metadata.' },
        { id: 'provider', label: 'Provider probe', html: s81Provider, entry: 'AI Runner & MCP > click Provider probe tab.', data: 'POST /api/settings/test latency and model readiness report.' },
      ],
      side: {
        must: [
          '[F757] Multi-provider Rust LlmProvider supporting Anthropic, OpenAI, OpenRouter, Local OpenAI-compatible HTTP, and installed CLIs.',
          '[F758] Dynamic PRD interview grounded in the project idea, domain pack, and uploaded reference files.',
          '[F759] Live readers for Pitch (S06), Decision log (S05), Spec (S07), Tickets (S15/S16), and ADRs/Glossary (S19).',
          '[F760] Live POST /api/projects/{id}/proposals creation and exact diff accept/dismiss workflow.',
          '[F761] Live /skills library unlocked outside sample mode plus /skill-name chat invocation.',
          '[F762] Spekin MCP JSON-RPC 2.0 endpoint (/api/mcp) with scoped 256-bit bearer token.',
          '[F763] Live provider connection probe (POST /api/settings/test) with round-trip latency and secret masking.',
        ],
        motion: [
          ['Tab switch', 'Swaps active panel immediately with zero layout jump.'],
          ['Diff review', 'Highlights removed and added lines with semantic status tokens.'],
        ],
        stories: [
          ['F757', 'new', 'Multi-provider Rust LLM runner reading StoredSettings (Anthropic, OpenAI, OpenRouter, Local OpenAI-compatible HTTP, and non-Claude CLIs).' + tkt('crates/spekin-server/src/llm.rs + settings.rs', 'Routes stage chat, PRD interview, and proposal generation through the configured provider without echoing raw keys', 'F751', 'Mock OpenAI/Anthropic HTTP server completes chat and interview turns using StoredSettings'), 'ENT-02'],
          ['F758', 'new', 'Dynamic idea, domain, and attachment-grounded PRD interview.' + tkt('crates/spekin-core/src/interview.rs + crates/spekin-server/src/live.rs', 'Adapts interview questions and recommendations to the project idea, domain, and attached files with offline domain fallback', 'F757', 'Starting an interview on two different domains produces distinct domain-grounded questions'), 'ENT-02'],
          ['F759', 'new', 'Live Planning and Specification artifact views (Pitch, Decision log, Spec, Tickets, ADRs/Glossary).' + tkt('apps/web/src/enterprise/AiPlanningSkillsScreen.tsx + LiveProjectShell.tsx', 'Reads real accepted and draft revisions from Rust instead of falling back to sample Meranti fixtures', 'F757', 'Live project planning and spec artifact tabs render persisted revisions'), 'ENT-02'],
          ['F760', 'new', 'Live proposal creation route (POST /api/projects/{id}/proposals) and exact diff review.' + tkt('crates/spekin-server/src/lib.rs + proposals handlers', 'Creates exact diff Proposals against base revisions and commits new revision only on explicit accept', 'F757', 'POST proposals creates pending Proposal; accept increments revision and appends audit entry'), 'ENT-02'],
          ['F761', 'new', 'Live Skills library (/skills) unlocked for real projects plus slash-skill execution.' + tkt('apps/web/src/routes.tsx + crates/spekin-server/src/skills/', 'Removes sampleOnly block on /skills and runs selected skills to emit reviewable Proposals', 'F760', 'Opening /skills in live mode lists templates and running a skill creates a Proposal'), 'ENT-03'],
          ['F762', 'new', 'Spekin MCP JSON-RPC 2.0 server (/api/mcp) with scoped bearer token rotation.' + tkt('crates/spekin-server/src/mcp.rs', 'Serves initialize, resources/list, resources/read, tools/list, and tools/call (propose/evidence only) behind bearer auth', 'F760', 'Authenticated JSON-RPC tools/call creates a Proposal; unauthenticated call returns 401'), 'ENT-03'],
          ['F763', 'new', 'Live provider connection probe (POST /api/settings/test).' + tkt('crates/spekin-server/src/settings.rs + WorkspaceSettingsScreen.tsx', 'Probes configured LLM endpoint/API and returns latency, model readiness, and zero raw secret bytes', 'F757', 'POST /api/settings/test against mock provider returns ok=true and latency_ms'), 'ENT-03'],
        ],
        where: '<span><b>Route:</b> <code>/settings/ai</code>, <code>/skills</code>, <code>/p/:project/planning</code>, <code>/p/:project/spec</code>.</span><span><b>Rust API:</b> <code>POST /api/projects/{id}/proposals</code>, <code>POST /api/mcp</code>, <code>POST /api/settings/test</code>.</span>',
      },
    },
    {
      file: 'S82-live-builder-worktree-gate',
      code: 'S82',
      tier: 'ENTERPRISE',
      name: 'Worktree coding proposals, real check gate, review report & releases',
      ext: 'ENT-04 (17 Dec 2026): executes Stage 04–07 coding prompts in isolated git worktrees emitting diff Proposals, enables Stage Chat on linked folders, replaces fake 40 ms passes with real command execution, and adds semver release tagging + deploy webhooks.',
      lives: '/settings/worktree workspace gate plus /l/:link and /p/:project/frontend..deploy.',
      reuses: [['S59', 'S59-linked-project'], ['S60', 'S60-live-stages']],
      views: [
        { id: 'chat', label: 'Linked stage chat', html: s82Chat, entry: 'Open /settings/worktree on the Linked stage chat tab.', data: 'POST /api/links/{id}/worktree/propose + SPEKIN_ALLOWED_ROOTS check.' },
        { id: 'diff', label: 'Worktree proposal', html: s82Diff, entry: 'Worktree & Gate > click Worktree proposal tab.', data: 'GET/POST /api/links/{id}/worktree/proposals/{pid}/apply.' },
        { id: 'checks', label: 'Real check gate', html: s82Checks, entry: 'Worktree & Gate > click Real check gate tab.', data: 'POST /api/projects/{id}/contracts/run real command exit codes and logs.' },
        { id: 'failing', label: 'Failing check log', html: s82Failing, entry: 'Worktree & Gate > click Failing check log tab.', data: 'Recorded Evidence stdout/stderr log on failed contract check.' },
        { id: 'report', label: 'Review report', html: s82Report, entry: 'Worktree & Gate > click Review report tab.', data: 'GET /api/projects/{id}/contracts verification matrix (live S18).' },
        { id: 'release', label: 'Release & webhook', html: s82Release, entry: 'Worktree & Gate > click Release & webhook tab.', data: 'POST /api/links/{id}/releases + POST /api/links/{id}/deploy/webhook.' },
      ],
      side: {
        must: [
          '[F764] Isolated git-worktree runner producing reviewable diff Proposals without touching dirty working trees.',
          '[F765] Live Stage Chat and ticket runner enabled on linked repositories (/l/:link).',
          '[F766] Honest contract check runner: executes real commands and leaves unconfigured checks as NotRun (never fake 40 ms PASS).',
          '[F767] Live Verification & Review Report (/p/:project/testing/report) with failing-check-to-ticket proposals.',
          '[F768] Annotated semver (vX.Y.Z) release tag creation inside 08 Deployment.',
          '[F769] HMAC-SHA256 signed CI/CD deployment webhook trigger and live endpoint health status.',
          '[F770] SPEKIN_ALLOWED_ROOTS path sandbox guarding folder linking, check runners, and worktree creation.',
        ],
        motion: [
          ['Check run', 'Updates status pills in place when real process exits.'],
          ['Diff apply', 'Confirms clean git apply before committing locally.'],
        ],
        stories: [
          ['F764', 'new', 'Isolated git-worktree coding runner producing reviewable diff Proposals.' + tkt('crates/spekin-server/src/worktree.rs', 'Creates detached git worktree, runs change/script, captures unified git diff, removes temp worktree, and applies cleanly only on accept', 'F757', 'Dirty file in main linked repo remains untouched during worktree proposal generation and conflicting apply returns 409'), 'ENT-04'],
          ['F765', 'new', 'Live Stage Chat and ticket execution enabled in LinkedProjectScreen (/l/:link).' + tkt('apps/web/src/linked/LinkedProjectScreen.tsx + WorktreeGateScreen.tsx', 'Replaces disabled chat placeholder on linked folders with live stage chat wired to worktree proposals', 'F764', 'Linked project screen renders active stage chat and submits worktree proposal tasks'), 'ENT-04'],
          ['F766', 'new', 'Real contract check execution replacing fake 40 ms PASS in live.rs.' + tkt('crates/spekin-server/src/live.rs + spekin-core/src/contracts.rs', 'Executes SPEKIN_CHECK_RUNNER or declared check command in linked folder; leaves unconfigured unlinked checks NotRun', 'F751', 'Failing script records EvidenceResult::Failed with exit output; unlinked project without runner stays unverified'), 'ENT-04'],
          ['F767', 'new', 'Live 07 Testing Verification & Review Report with follow-up ticket proposals.' + tkt('apps/web/src/enterprise/WorktreeGateScreen.tsx + LiveProjectShell.tsx', 'Displays live contract verification matrix and creates follow-up ticket proposals from unmet checks', 'F766', 'Unmet contract check appears as blocking finding and proposes follow-up ticket'), 'ENT-04'],
          ['F768', 'new', 'Annotated semver vX.Y.Z release tag creator in 08 Deployment.' + tkt('crates/spekin-server/src/linked.rs', 'Validates semver tag name and creates annotated git tag locally via git tag -a -m without pushing', 'F770', 'POST /api/links/{id}/releases creates annotated tag v1.3.0 and invalid tag returns 422'), 'ENT-04'],
          ['F769', 'new', 'Signed CI/deployment webhook trigger and health check status.' + tkt('crates/spekin-server/src/linked.rs', 'Signs deployment payload with HMAC-SHA256 and records webhook delivery status', 'F768', 'Webhook dispatch signs body with X-Spekin-Signature HMAC-SHA256 header'), 'ENT-04'],
          ['F770', 'new', 'SPEKIN_ALLOWED_ROOTS server path sandbox.' + tkt('crates/spekin-server/src/linked.rs', 'Canonicalizes requested folder paths and rejects paths outside SPEKIN_ALLOWED_ROOTS with 403 Forbidden', 'None', 'Linking or running a path outside SPEKIN_ALLOWED_ROOTS returns 403 path_outside_allowed_roots'), 'ENT-04'],
        ],
        where: '<span><b>Route:</b> <code>/settings/worktree</code>, <code>/l/:link</code>, <code>/p/:project/frontend</code>..<code>/deploy</code>.</span><span><b>Rust API:</b> <code>/api/links/{id}/worktree/*</code>, <code>/api/projects/{id}/contracts/run</code>, <code>/api/links/{id}/releases</code>.</span>',
      },
    },
    {
      file: 'S83-enterprise-governance-brand',
      code: 'S83',
      tier: 'ENTERPRISE',
      name: 'Enterprise organisations, RBAC, OIDC SSO, baseline freeze & brand kit',
      ext: 'ENT-06 (17 Dec 2026): adds multi-tenant Organisations, 5-role RBAC enforcement, OIDC Single Sign-On, Approved Baseline Freeze locks, verifiable .audit.json/.audit.csv compliance exports, and Workspace Brand Kit watermarks.',
      lives: '/settings/enterprise and /settings/brand backed by Rust /api/orgs, /api/auth/sso/*, /api/projects/{id}/freeze, /api/projects/{id}/audit/export, and /api/settings/brand.',
      reuses: [['S62', 'S62-sign-in-gate'], ['S79', 'S79-workspace-settings']],
      views: [
        { id: 'orgs', label: 'Organisations', html: s83Orgs, entry: 'Open /settings/enterprise on the Organisations tab.', data: 'GET/POST /api/orgs tenant workspaces.' },
        { id: 'rbac', label: 'RBAC roles', html: s83Rbac, entry: 'Governance & Brand > click RBAC roles tab.', data: 'GET/PATCH /api/orgs/{id}/members five-role RBAC assignments.' },
        { id: 'sso', label: 'OIDC SSO', html: s83Sso, entry: 'Governance & Brand > click OIDC SSO tab.', data: 'GET/PUT /api/auth/sso/config + GET /api/auth/sso/start.' },
        { id: 'freeze', label: 'Baseline freeze', html: s83Freeze, entry: 'Governance & Brand > click Baseline freeze tab.', data: 'POST/DELETE /api/projects/{id}/freeze baseline lock record.' },
        { id: 'audit', label: 'Audit export', html: s83Audit, entry: 'Governance & Brand > click Audit export tab.', data: 'GET /api/projects/{id}/audit/export (json or csv SHA-256 chain).' },
        { id: 'brand', label: 'Brand kit', html: s83Brand, entry: 'Governance & Brand > click Brand kit tab.', data: 'GET/PUT /api/settings/brand org display name, accent preset, and watermark.' },
      ],
      side: {
        must: [
          '[F775] Multi-tenant Organisation workspaces isolating projects, members, and compliance logs.',
          '[F776] Five-role RBAC (owner, admin, editor, reviewer, viewer) enforced server-side across read/write/accept/freeze routes.',
          '[F777] OIDC Single Sign-On (/api/auth/sso/start and /callback) recording authenticated user emails in audit entries.',
          '[F778] Approved Baseline Freeze Lock blocking unreviewed specification or contract edits with 409 Conflict.',
          '[F779] Verifiable SHA-256 hash-chained .audit.json and .audit.csv compliance exports.',
          '[F780] Workspace Brand Kit (/settings/brand) applying org identity, token-safe accent preset, and confidentiality watermark to exports.',
        ],
        motion: [
          ['Freeze lock', 'Displays locked baseline banner immediately upon freeze confirmation.'],
          ['Swatch switch', 'Updates preview accent using semantic CSS custom properties.'],
        ],
        stories: [
          ['F775', 'new', 'Multi-tenant Organisations and isolated workspaces.' + tkt('crates/spekin-server/src/enterprise.rs + spekin-store-pg', 'Creates and lists tenant organisations and scopes project visibility per organisation', 'F771', 'Projects created in Org A are invisible to members of Org B'), 'ENT-06'],
          ['F776', 'new', 'Five-role RBAC (owner, admin, editor, reviewer, viewer) enforced in Rust.' + tkt('crates/spekin-server/src/enterprise.rs', 'Enforces role matrix: Viewer read-only (403 on write), Editor draft/propose, Reviewer accept/freeze, Admin members/brand, Owner billing/SSO', 'F775', 'Viewer POST proposal returns 403; Editor accept revision returns 403; Reviewer accept succeeds'), 'ENT-06'],
          ['F777', 'new', 'OIDC Single Sign-On (/api/auth/sso/start & /callback) and verified actor emails in audit trail.' + tkt('crates/spekin-server/src/enterprise.rs + audit_event', 'Generates HMAC-signed OIDC authorization URLs, validates state/nonce callback, and stamps actor email in AuditEvent', 'F773', 'SSO start returns valid OIDC redirect with state & nonce; accepted revision logs actor email'), 'ENT-06'],
          ['F778', 'new', 'Approved Baseline Freeze Lock on accepted Specifications and Build Contracts.' + tkt('crates/spekin-server/src/enterprise.rs + live.rs', 'Freezes accepted revision; subsequent accept_revision or contract mutation returns 409 baseline_frozen until unfrozen with reason', 'F776', 'Accepting a new spec revision while frozen returns 409; unfreezing with reason logs audit event and unlocks'), 'ENT-06'],
          ['F779', 'new', 'Verifiable SHA-256 hash-chained .audit.json and .audit.csv compliance export.' + tkt('crates/spekin-server/src/enterprise.rs', 'Exports full audit chain with prev_hash, hash, actor, timestamp, and chain_valid verification proof in JSON and CSV', 'F771', 'Exported .audit.json and .audit.csv verify every SHA-256 link from genesis to audit_head'), 'ENT-06'],
          ['F780', 'new', 'Workspace Brand Kit (/settings/brand) with export confidentiality watermarks.' + tkt('crates/spekin-server/src/settings.rs + live_bundle.rs', 'Stores org display name, accent preset, and watermark text and embeds watermark header into exported bundles', 'F755', 'PUT /api/settings/brand persists brand kit and exported hand-off README includes watermark'), 'ENT-06'],
        ],
        where: '<span><b>Route:</b> <code>/settings/enterprise</code> and <code>/settings/brand</code>.</span><span><b>Rust API:</b> <code>/api/orgs/*</code>, <code>/api/auth/sso/*</code>, <code>/api/projects/{id}/freeze</code>, <code>/api/projects/{id}/audit/export</code>, <code>/api/settings/brand</code>.</span>',
      },
    },
    {
      file: 'S84-enterprise-billing-legal',
      code: 'S84',
      tier: 'ENTERPRISE',
      name: 'Commercial plans, SPK1 offline license engine & bilingual legal pages',
      ext: 'ENT-07 (17 Dec 2026): adds ECDSA P-256 SPK1 offline license verification, Midtrans QRIS & Stripe billing routes/webhooks, Enterprise USD/IDR proforma quotes, bilingual EN/ID legal pages (Terms, UU PDP & GDPR, Refund, DPA, 99.9% SLA), and Docker self-host files.',
      lives: '/settings/billing, /pricing, and /legal (plus live /syarat and /privasi redirects while keeping S02 intact in sample mode).',
      reuses: [['S02', 'S02-sign-in'], ['S79', 'S79-workspace-settings']],
      views: [
        { id: 'plans', label: 'Plans & pricing', html: s84Plans, entry: 'Open /settings/billing on the Plans & pricing tab.', data: 'GET /api/billing/config USD & IDR plan tiers and active quotas.' },
        { id: 'trial', label: '14-day evaluation', html: s84Trial, entry: 'Billing & Legal > click 14-day evaluation tab.', data: 'POST /api/billing/trial + POST /api/billing/checkout (Midtrans QRIS / Stripe).' },
        { id: 'quote', label: 'Enterprise quote', html: s84Quote, entry: 'Billing & Legal > click Enterprise quote tab.', data: 'POST /api/billing/quote itemized USD/IDR proforma quote.' },
        { id: 'license', label: 'SPK1 license key', html: s84License, entry: 'Billing & Legal > click SPK1 license key tab.', data: 'POST /api/billing/license offline ECDSA P-256 verification + GET /api/health.' },
        { id: 'terms', label: 'Terms & Refund', html: s84Terms, entry: 'Billing & Legal > click Terms & Refund tab.', data: 'Bilingual EN/ID Terms of Service and 14-Day Refund policy.' },
        { id: 'privacy', label: 'Privacy, DPA & SLA', html: s84Privacy, entry: 'Billing & Legal > click Privacy, DPA & SLA tab.', data: 'Bilingual EN/ID UU PDP & GDPR Privacy Policy, DPA, and 99.9% SLA.' },
      ],
      side: {
        must: [
          '[F781] Offline ECDSA P-256 SPK1 license key verifier and Free / Pro / Team / Enterprise quota enforcement.',
          '[F782] Billing API (/api/billing/config, /trial, /checkout, /quote, /license, /webhook) with HMAC-SHA256 Midtrans QRIS & Stripe verification.',
          '[F783] Bilingual EN/ID pricing and workspace billing screen in USD and IDR.',
          '[F784] Bilingual EN/ID Terms, Indonesia UU PDP & GDPR Privacy, 14-Day Refund, DPA, and 99.9% SLA without breaking S02 sample mode.',
          '[F785] Multi-stage Dockerfile, docker-compose.enterprise.yml, and /api/health readiness probe.',
        ],
        motion: [
          ['Language toggle', 'Switches legal and pricing copy between English and Bahasa Indonesia in place.'],
          ['License check', 'Validates ECDSA signature locally with instant status feedback.'],
        ],
        stories: [
          ['F781', 'new', 'ECDSA P-256 SPK1 offline license key engine and plan quota enforcement.' + tkt('crates/spekin-server/src/billing.rs', 'Verifies SPK1.<payload>.<sig> tokens offline with ring ECDSA_P256_SHA256_FIXED and enforces seat/tier limits', 'None', 'Valid signed SPK1 key activates Enterprise seats; tampered payload or expired key returns 422 invalid_license'), 'ENT-07'],
          ['F782', 'new', 'Midtrans QRIS & Stripe billing checkout, proforma quote generator, and HMAC-SHA256 webhooks.' + tkt('crates/spekin-server/src/billing.rs', 'Serves /api/billing/{config,trial,checkout,quote,webhook} with constant-time HMAC-SHA256 webhook verification', 'F781', 'Valid HMAC webhook upgrades org tier; invalid signature returns 401; proforma quote computes USD and IDR totals'), 'ENT-07'],
          ['F783', 'new', 'Bilingual EN/ID commercial pricing (/pricing) and workspace billing (/settings/billing).' + tkt('apps/web/src/enterprise/EnterpriseBillingLegalScreen.tsx', 'Renders Local Free, Pro, Team, and Enterprise tiers in USD and IDR with trial, checkout, quote, and SPK1 activation', 'F781', 'Switching tabs renders plans, trial, quote, and SPK1 license activation cleanly'), 'ENT-07'],
          ['F784', 'new', 'Bilingual EN/ID legal suite (/legal: Terms, UU PDP & GDPR Privacy, 14-Day Refund, DPA, 99.9% SLA).' + tkt('apps/web/src/enterprise/EnterpriseBillingLegalScreen.tsx + routes.tsx', 'Serves full EN/ID legal documents at /legal (and live /syarat, /privasi) while keeping S02 sample routes untouched', 'None', '/legal toggles EN and ID across Terms, UU PDP/GDPR, Refund, DPA, and SLA; S02 sample tests pass unchanged'), 'ENT-07'],
          ['F785', 'new', 'Production Dockerfile, docker-compose.enterprise.yml, and /api/health endpoint.' + tkt('Dockerfile + docker-compose.enterprise.yml + crates/spekin-server/src/lib.rs', 'Provides multi-stage Rust+Web Docker build, Postgres 16 compose stack, and /api/health JSON readiness check', 'F774', 'GET /api/health returns 200 ok with store mode and version; Docker manifests pass rules check'), 'ENT-07'],
        ],
        where: '<span><b>Route:</b> <code>/settings/billing</code>, <code>/pricing</code>, <code>/legal</code>.</span><span><b>Rust API:</b> <code>/api/billing/*</code>, <code>/api/health</code>.</span><span><b>Deploy:</b> <code>Dockerfile</code>, <code>docker-compose.enterprise.yml</code>.</span>',
      },
    },
  ];
}
