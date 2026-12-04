// Pure rules of the OpenDesign mount (OD-C1 to OD-C7), kept free of Node imports so the web tests and
// typecheck can load them. vite-od.ts applies them; src/od-mount.test.ts pins them.

/** URL paths that open OpenDesign's screens in live mode. The first path part decides. */
export const OD_PAGES = ['create', 'onboarding', 'design-systems', 'brands', 'automations', 'tasks', 'plugins', 'marketplace', 'library', 'integrations', 'settings', 'community', 'drafts', 'all-projects', 'members', 'board', 'workspace-settings'];
/**
 * `home: false` (default, reversible): Spekin's S27 keeps "/" and "/projects"; OpenDesign's Home opens at
 * "/create" (OpenDesign's router shows Home for any path it does not know) and its project pages at
 * "/projects/<id>". `home: true` (SPEKIN_OD_HOME=1, owner decision D-OD-2 option a): OpenDesign's Home
 * takes "/" and its All projects takes "/projects".
 */
export const isOdPage = (url: string, o: { home?: boolean } = {}) => {
  const path = url.split(/[?#]/)[0] ?? '/';
  const parts = path.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
  const first = parts[0] ?? '';
  if (first === '') return o.home === true;
  if (first === 'projects') return o.home === true || parts.length > 1;
  return OD_PAGES.includes(first);
};

/** '/api/x' -> '/od/api/x' inside string and template literals only. */
export const rewriteDaemonPaths = (code: string) => code.replace(/(['"`])\/(api|artifacts|frames)(?=[/'"`?$])/g, '$1/od/$2');

/** UI text: the OpenDesign name becomes Spekin. Identifiers (openDesign, @open-design/...) are untouched. */
export const rebrandText = (code: string) => code.replace(/\bOpen ?Design\b(?![A-Za-z])/g, 'Spekin');

/**
 * OD-C16: widest window (px) at which OpenDesign's rail still auto-collapses; OpenDesign's own value is
 * OD_RAIL_COLLAPSE_MAX. At 1080 px and below OpenDesign keeps the rail's grid track at 0 with
 * pointer-events: none even after "Expand sidebar", so at 1024 px Home, Community and the Spekin projects
 * button (OD-C15) cannot be reached. Spekin's 1024 px band is a full desktop (T02), so the rail docks there
 * as it does at 1440. Two halves change together: od-app/rail-1024.css undoes OpenDesign's stylesheet rule
 * from RAIL_COLLAPSE_MAX + 1 to OD_RAIL_COLLAPSE_MAX (a CSS @import is inlined without this file's rewrites),
 * and the EntryNavRail.tsx rewrite below moves the matching JS query (it parks the update rocket outside
 * the hidden rail).
 */
export const RAIL_COLLAPSE_MAX = 1023;
export const OD_RAIL_COLLAPSE_MAX = 1080;

/** Exact rewrites in named OpenDesign files (TS/JS only, paths under vendor/open-design/apps/web/src/), where a value is OpenDesign's own and not a path or a name. */
export const FILE_REWRITES: Record<string, [string, string][]> = {
  // The GitHub badge counts Spekin's repository, not OpenDesign's, and never shows a made-up fallback.
  'components/useGithubStars.ts': [
    ["'/od/api/github/open-design'", "'/api/github/spekin'"],
    ["'https://github.com/nexu-io/open-design'", "'https://github.com/yravg/Spekin'"],
    ["GITHUB_STARS_FALLBACK_LABEL = '40K+'", "GITHUB_STARS_FALLBACK_LABEL = 'Star'"],
  ],
  // OD-C13 (found by the OD-B2 worker): signed out, OpenDesign has no workspace context, so its Delete dialog
  // reports the public-share check as failed without asking and Delete can never be confirmed. Public links
  // need a signed-in workspace, Spekin cannot publish them yet (Share to community is OD-C8 phase 2), and
  // Spekin's delete is a soft delete (OD-C12) that keeps the engine project, so "no workspace" means 0 links.
  // Remove these two lines when OD-C8 phase 2 adds sharing (same switch: SPEKIN_CAN_SHARE in projects-guard.ts).
  'components/project-actions/useProjectDeleteFlow.ts': [
    ["const shareReadStatus = target && !workspaceContext ? 'error' : status;", "const shareReadStatus = target && !workspaceContext ? 'ready' : status;"],
    ['const activeShareCount = history ? ', 'const activeShareCount = target && !workspaceContext ? 0 : history ? '],
  ],
  // OD-C15: with OpenDesign's Home on "/" (OD-C14), its rail gets one button back to Spekin's projects
  // (S27, "/spekin"). A full load, because "/spekin" is Spekin's page, not a view of OpenDesign's router.
  // With SPEKIN_OD_HOME=0 Spekin's router sends "/spekin" on to "/".
  'components/EntryNavRail.tsx': [
    // OD-C16 (see RAIL_COLLAPSE_MAX): the JS half of the narrow-window rail collapse.
    [`const RAIL_AUTO_COLLAPSE_QUERY = '(max-width: ${OD_RAIL_COLLAPSE_MAX}px)';`, `const RAIL_AUTO_COLLAPSE_QUERY = '(max-width: ${RAIL_COLLAPSE_MAX}px)';`],
    [
      "        <NavButton\n          active={view === 'community'}",
      "        <NavButton\n          ariaLabel=\"Spekin projects\"\n          label=\"Spekin projects\"\n          onClick={() => window.location.assign('/spekin')}\n          testId=\"entry-nav-spekin\"\n        >\n          <Icon name=\"kanban\" size={16} />\n        </NavButton>\n        <NavButton\n          active={view === 'community'}",
    ],
  ],
};
export const applyFileRewrites = (rel: string, code: string) => (FILE_REWRITES[rel] ?? []).reduce((c, [a, b]) => c.split(a).join(b), code);

