// The screen-number registry (yravg canvas board standard, Milestonium's app/src/workspace/screens.js as the
// reference). Every screen board on the Spekin canvas (docs/design/spekin-canvas/project) is one screen with a
// permanent number: its board id, S02 to S57, T01 and T02. Main, F00, R00 and G00 are maps, not screens.
// A new screen takes the next free number (screens.lock.json "next"). A number is never changed or reused:
// screens.test.ts holds this list against screens.lock.json. The Command palette (Cmd/Ctrl+K) lists every screen
// by number, name and keywords; `r=<number>` in a link reopens that screen. Pure data so node tests read it.
//
// open: where the screen lives today
//   string           an app path; '{project}' is a project of yours (live mode only)
//   null             cannot open: retired (ADR 0010 removed OpenDesign), or drawn and not built yet. The number stays taken.
// live: true       the screen exists only in live mode (`npm run app`), on one of your own projects
// after: true      numbered after the canvas (S58 and up), drawn on its own board first
// sample: true     the path names the sample (sample mode only); in live mode the screen opens from its own list
export const SCREEN_RE = /^[ST]\d{2}$/;

export interface Screen {
  n: string;
  name: string;
  kw: string;
  open: string | null;
  live?: true;
  sample?: true;
  /** In live mode, outside the demo project, this screen opens as that live screen instead (S36 -> S52). */
  liveAs?: string;
  after?: true;
}

const M = '/p/meranti-yard';

export const SCREENS: Screen[] = [
  { n: 'S02', name: 'Sign-in and legal pages', kw: 'sign in login email code google terms privacy masuk syarat privasi', open: '/masuk' },
  { n: 'S04', name: 'Interview', kw: 'interview questions new project pitch skip cukup', open: '/new/interview' },
  { n: 'S05', name: 'Decision log', kw: 'decision log decisions planning answers', open: M + '/planning?artifact=decisions' },
  { n: 'S06', name: 'Pitch (Simple)', kw: 'pitch proposal planning breakdown', open: M + '/planning?artifact=pitch' },
  { n: 'S07', name: 'Spec document at every depth', kw: 'spec specification depth simple detailed expert principles', open: M + '/spec?depth=simple' },
  { n: 'S14', name: 'Design system: kit and GAP register', kw: 'design system kit tokens gap register components', open: M + '/design/system' },
  { n: 'S15', name: 'Ticket board: trust-ladder order, slices and locks', kw: 'tickets board ladder slices locks backlog', open: M + '/planning?artifact=tickets' },
  { n: 'S16', name: 'Ticket detail: criteria and copyable prompt', kw: 'ticket detail criteria prompt copy', open: M + '/planning?artifact=ticket-T-05' },
  { n: 'S18', name: 'Verification and review report', kw: 'review report verification testing findings', open: M + '/testing' },
  { n: 'S19', name: 'ADRs and glossary', kw: 'adr glossary records decisions terms', open: M + '/spec/records?type=glossary' },
  { n: 'S20', name: 'Agent inbox', kw: 'agent inbox steer approve messages', open: M + '/spec?inbox=1' },
  { n: 'S21', name: 'Canvas step: approval and sandboxed preview', kw: 'canvas step approve preview sandbox', open: M + '/design?artifact=canvas-step' },
  { n: 'S25', name: 'Export (Markdown, zip, yravgbuilder)', kw: 'export markdown zip yravgbuilder download', open: M + '/spec/export' },
  { n: 'S27', name: 'Projects home: home, all projects, switcher, create', kw: 'projects home start all new create', open: '/' },
  { n: 'S28', name: 'Reference intake: drop, pick, paste screenshots', kw: 'references intake screenshots drop paste', open: M + '/design' },
  { n: 'S29', name: 'Frames canvas: board, frames, prompt bar and jobs', kw: 'frames canvas board prompt jobs', open: M + '/design' },
  { n: 'S30', name: 'Style review: tokens learned from references', kw: 'style review tokens palette type', open: M + '/design' },
  { n: 'S31', name: 'Alternatives: takes stack and compare with the baseline', kw: 'alternatives takes compare baseline', open: M + '/design' },
  { n: 'S32', name: 'Targeted change: select a part, instruct, review in place', kw: 'targeted change element edit select instruct', open: M + '/design' },
  { n: 'S33', name: 'Review and accept: nitpick pins, stale items and the S08 exact diff', kw: 'review accept pins diff nitpick', open: M + '/design' },
  { n: 'S34', name: 'Coding hand-off', kw: 'hand-off handoff coding zip agent', open: M + '/design' },
  { n: 'S35', name: 'Project shell: eight stages, artifacts, chat and canvas', kw: 'project shell stages chat design', open: M + '/design' },
  { n: 'S36', name: 'Models and usage: source, local CLI, API key, estimate, ledger and caps', kw: 'models usage credits api key cli ledger caps settings', open: M + '/usage?section=models', liveAs: 'S52' },
  { n: 'S37', name: 'Build contracts and release readiness', kw: 'build contracts release readiness backend evidence', open: M + '/backend?view=contracts' },
  { n: 'S38', name: 'Contextual GenUI panel in chat', kw: 'genui panel chat cards', open: M + '/design' },
  { n: 'S40', name: 'Skills library: free templates, your own copies, GitHub sources that update', kw: 'skills library templates github', open: M + '/spec' },
  { n: 'S41', name: 'Enhance prompt', kw: 'enhance prompt improve rewrite', open: M + '/design' },
  { n: 'S42', name: 'Create: Home composer, Working directory, kinds', kw: 'opendesign create', open: null },
  { n: 'S43', name: 'Design systems: your systems, official presets, detail', kw: 'opendesign design systems', open: null },
  { n: 'S44', name: 'Plugins: expert suites, skills, kind filter, Add', kw: 'opendesign plugins', open: null },
  { n: 'S45', name: 'Settings (1 of 2): Models & providers, General, Instructions', kw: 'opendesign settings', open: null },
  { n: 'S46', name: 'Settings (2 of 2): Memory, Media providers, Spekin MCP, Privacy, About', kw: 'opendesign settings', open: null },
  { n: 'S47', name: 'Community, search and the folded rail', kw: 'opendesign community', open: null },
  { n: 'S48', name: 'OpenDesign at 1024: the rail open', kw: 'opendesign 1024', open: null },
  { n: 'S49', name: 'Live: Projects home states', kw: 'live projects home', open: '/', live: true },
  { n: 'S50', name: "Live: a project's empty, missing and failed states", kw: 'live project empty stage', open: '/p/{project}/frontend', live: true },
  { n: 'S51', name: 'Live: design chat, frame and run states', kw: 'live design chat run frames', open: '/p/{project}/design', live: true },
  { n: 'S52', name: 'Live: Models and usage states', kw: 'live models usage agents cli', open: '/p/{project}/usage', live: true },
  { n: 'S53', name: 'Live: planning run and drafts', kw: 'live planning run drafts', open: '/p/{project}/planning', live: true },
  { n: 'S54', name: 'Live: element edit, takes and review', kw: 'live element edit takes review', open: '/p/{project}/design', live: true },
  { n: 'S55', name: 'Live: references and style', kw: 'live references style', open: '/p/{project}/design', live: true },
  { n: 'S56', name: 'Live: hand-off and export', kw: 'live hand-off handoff export', open: '/p/{project}/spec/export', live: true },
  { n: 'S57', name: 'Live: tablet and phone', kw: 'live tablet phone mobile', open: '/p/{project}/design', live: true },
  // Added after the canvas (owner, 12 Dec 2026), built 12 Dec 2026. It lives in every project screen; it opens on S05, as drawn.
  { n: 'S58', name: 'Screen chip, favourite star and floating window', kw: 'screen number chip favourite star floating window dock link', open: M + '/planning?artifact=decisions', after: true },
  // Added after the canvas (owner feedback, 12 Dec 2026). Built 13 Dec; in live mode it opens from a linked folder's card or Recent.
  { n: 'S59', name: 'Linked project: stages, files, tasks and Deployment', kw: 'linked folder project stages files tasks deployment release push relink', open: '/l/meranti-site', after: true, sample: true },
  // Added after the canvas (live app audit, 12 Dec 2026; owner decisions 13 Dec). Drawn on S60 to S63; they open once built and approved.
  { n: 'S60', name: 'Live stages 04 to 08 for real projects', kw: 'live stages frontend backend integration testing deployment contracts evidence release tag site check push', open: '/p/meranti-live/frontend', after: true },
  { n: 'S61', name: 'Phone tabs: Spec, Tickets and Export', kw: 'phone mobile tabs spec tickets export', open: M + '/spec', after: true },
  { n: 'S62', name: 'Sign-in gate: e-mail and code, people and access', kw: 'sign in gate login email code people access passcode settings', open: '/settings/people', after: true },
  { n: 'S63', name: 'Planning for real projects: the PRD interview', kw: 'planning prd interview questions decisions real project', open: '/p/meranti-live/planning', after: true },
  // Added after the canvas (Item 75, owner approval 13 Dec 2026). Built 13 Dec: the Organise tab of a linked project.
  { n: 'S64', name: 'Codebase organiser: audit, move plan, apply and rollback', kw: 'codebase organiser organize structure audit move plan imports rollback enterprise mattpo linked folder', open: '/l/meranti-site?tab=organise', after: true, sample: true },
  // Item 91 (owner, 13 Dec 2026): one shared stage layout for demo, native and linked projects. Drawn inside Spekin (project "Spekin", Design frames); waits for owner approval.
  // Item 91 (approved 14 Dec 2026): the stage screens of the shared layout; every project opens its stages here.
  // S35, S59 and S60 keep their numbers as history.
  { n: 'S65', name: 'Shared stage layout: 01 Planning', kw: 'shared stage layout planning demo native linked files explorer tasks branch', open: M + '/planning?view=stage', after: true, sample: true },
  { n: 'S66', name: 'Shared stage layout: 02 Specification', kw: 'shared stage layout spec demo native linked files explorer tasks branch', open: M + '/spec?view=stage', after: true, sample: true },
  { n: 'S67', name: 'Shared stage layout: 03 Design', kw: 'shared stage layout design demo native linked files explorer tasks branch', open: M + '/design?view=stage', after: true, sample: true },
  { n: 'S68', name: 'Shared stage layout: 04 Frontend', kw: 'shared stage layout frontend demo native linked files explorer tasks branch', open: M + '/frontend?view=stage', after: true, sample: true },
  { n: 'S69', name: 'Shared stage layout: 05 Backend', kw: 'shared stage layout backend demo native linked files explorer tasks branch', open: M + '/backend?view=stage', after: true, sample: true },
  { n: 'S70', name: 'Shared stage layout: 06 Integration', kw: 'shared stage layout integration demo native linked files explorer tasks branch', open: M + '/integration?view=stage', after: true, sample: true },
  { n: 'S71', name: 'Shared stage layout: 07 Testing', kw: 'shared stage layout testing demo native linked files explorer tasks branch', open: M + '/testing?view=stage', after: true, sample: true },
  { n: 'S72', name: 'Shared stage layout: 08 Deployment', kw: 'shared stage layout deploy demo native linked files explorer tasks branch', open: M + '/deploy?view=stage', after: true, sample: true },
  // Item 94 (Enrico, 13 Dec 2026): Design-canvas review features (findings 2 to 4 of Item 91). Drawn inside Spekin; waits for owner approval.
  { n: 'S73', name: 'Design canvas: Before / After frame pair', kw: 'design canvas before after pair compare screenshot frame switch', open: null, after: true },
  { n: 'S74', name: 'Design canvas: NEW / PARTIAL marks and notes layer', kw: 'design canvas marks annotations notes new partial feature id layer', open: null, after: true },
  { n: 'S75', name: 'Design canvas: comment threads on a frame', kw: 'design canvas comments threads reply resolve revision review', open: null, after: true },
  { n: 'S76', name: 'Test sign-in: password link and set-password page', kw: 'test sign in password link set password samples only bot tester aside one-time', open: '/set-password', after: true },
  { n: 'S77', name: 'Samples-only Home: the demo projects, read only', kw: 'samples only home demo projects read only access aside bot', open: '/?as=samples', after: true, sample: true },
  { n: 'S78', name: 'Home workspace: unified recent grid, stage dots, search, linked status, attachments & polish', kw: 'home workspace recent grid stage dots tooltips search filter linked status attachments resume template', open: '/', live: true, after: true },
  { n: 'S79', name: 'Workspace settings: AI models, coding hand-off & storage', kw: 'settings workspace ai model provider api key local endpoint handoff cursor claude storage path', open: '/settings', after: true },
  { n: 'S81', name: 'Live AI runner, grounded PRD interview, proposals, skills & MCP', kw: 'ai runner llm provider interview proposals skills library mcp connector settings test', open: '/settings/ai', after: true },
  { n: 'S82', name: 'Worktree coding proposals, real check gate, review report & releases', kw: 'worktree coding proposal diff linked chat check runner review report release tag webhook', open: '/settings/worktree', after: true },
  { n: 'S83', name: 'Enterprise organisations, RBAC, OIDC SSO, baseline freeze & brand kit', kw: 'enterprise organisation workspace rbac roles oidc sso baseline freeze audit export brand kit watermark', open: '/settings/enterprise', after: true },
  { n: 'S84', name: 'Commercial plans, SPK1 offline license engine & bilingual legal pages', kw: 'billing pricing plans trial proforma quote spk1 license ecdsa midtrans qris stripe legal terms privacy uu pdp gdpr dpa sla', open: '/settings/billing', after: true },
  // Cross-Session Living Vision & Multi-Agent Artifact Sync (S90-S93, F822-F841).
  { n: 'S90', name: 'Living Vision Hub: goal, certainty meter, delta queue and contradictions', kw: 'living vision sync goal certainty meter delta proposals contradictions timeline provenance', open: '/p/{project}/vision', after: true },
  { n: 'S91', name: 'Session connectors: historical backfill, transcript reader and redaction audit', kw: 'sessions connectors claude orca antigravity gemini aside backfill transcript redaction privacy', open: '/p/{project}/vision?tab=sessions', after: true },
  { n: 'S92', name: 'Live canvas & worktrees: watcher, F-ID collision guard and MCP hooks', kw: 'live canvas watcher worktree collision guard ticket diff aside bridge mcp hooks', open: '/p/{project}/vision?tab=canvas', after: true },
  { n: 'S93', name: 'Vision mobile triage, 1024px rail and RLVR certificate gate', kw: 'mobile triage 390px 1024px rail rlvr certificate reward grader session search', open: '/p/{project}/vision?tab=mobile', after: true },
  { n: 'T01', name: 'Tablet and phone: frame list, review and hand off', kw: 'tablet phone mobile narrow', open: M + '/design' },
  { n: 'T02', name: 'Desktop at 1024: the same screens in a smaller window', kw: 'desktop 1024 small window', open: M + '/design' },
];

/** "s5", "S05", " t1 " -> "S05" / "T01"; null when the text is not a screen number. */
export function screenNumber(q: string): string | null {
  const m = /^\s*([st])\s*0*(\d{1,2})\s*$/i.exec(q);
  if (!m) return null;
  const n = (m[1] ?? '').toUpperCase() + (m[2] ?? '').padStart(2, '0');
  return SCREENS.some((s) => s.n === n) ? n : null;
}

export const screenByNumber = (n: string | null | undefined): Screen | undefined => SCREENS.find((s) => s.n === n);

/** The app path that opens a screen, or null when it cannot open here (retired, or live-only without a project). */
export function screenPath(s: Screen, ctx: { live: boolean; project: string | null; demo?: boolean }): string | null {
  const as = liveTarget(s, ctx);
  if (as !== s) return screenPath(as, ctx);
  if (!s.open) return null;
  if (s.live && !ctx.live) return null;
  if (s.sample && ctx.live) return null;
  if (!s.open.includes('{project}')) return s.open;
  return ctx.project ? s.open.replace('{project}', encodeURIComponent(ctx.project)) : null;
}

/** The screen that really opens: in live mode, away from the demo project, S36 is the live usage page S52. */
export function liveTarget(s: Screen, ctx: { live: boolean; demo?: boolean }): Screen {
  if (!ctx.live || ctx.demo || !s.liveAs) return s;
  return screenByNumber(s.liveAs) ?? s;
}

/** The path with `r=<number>` set, so a reload (or a shared link) reopens the screen. */
export function withScreenParam(path: string, n: string): string {
  const [p, q = ''] = path.split('?');
  const search = new URLSearchParams(q);
  search.set('r', n);
  return p + '?' + search.toString();
}

/** The screen's short name, before any ": details" part (window titles and the dock, as the S58 board draws them). */
export const shortName = (s: Screen): string => s.name.split(':')[0] ?? s.name;
