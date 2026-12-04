// OD-C1 to OD-C7: rules of the OpenDesign mount (vite-od.ts). OpenDesign's code is never edited; these
// rewrites are the only changes, so each one is pinned here.
// @ts-ignore - node:fs has no type declarations in this web tsconfig (same as mobile/mobile.test.tsx)
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyFileRewrites, FILE_REWRITES, isOdPage, rebrandText, rewriteDaemonPaths } from '../od-app/rules';

describe('which URLs open OpenDesign screens in live mode', () => {
  it('takes the workspace pages; Spekin keeps / and /projects unless D-OD-2 says otherwise', () => {
    for (const u of ['/', '/projects']) expect(isOdPage(u), u).toBe(false);
    for (const u of ['/', '/projects', '/projects/']) expect(isOdPage(u, { home: true }), u).toBe(true);
    for (const u of ['/create', '/projects/abc', '/design-systems', '/plugins', '/settings?section=memory', '/community', '/automations', '/marketplace']) expect(isOdPage(u), u).toBe(true);
  });
  it('leaves every Spekin route alone', () => {
    for (const u of ['/p/meranti-yard/spec', '/p/x/planning?artifact=pitch', '/masuk', '/syarat', '/privasi', '/new/interview', '/welcome', '/skills', '/od/api/health', '/od-web/assets/x.js']) expect(isOdPage(u), u).toBe(false);
  });
});

describe('daemon paths', () => {
  it("point '/api', '/artifacts' and '/frames' at the /od proxy", () => {
    expect(rewriteDaemonPaths("fetch('/api/projects')")).toBe("fetch('/od/api/projects')");
    expect(rewriteDaemonPaths('fetch(`/api/projects/${id}`)')).toBe('fetch(`/od/api/projects/${id}`)');
    expect(rewriteDaemonPaths('"/artifacts/a.html" + \'/frames\'')).toBe('"/od/artifacts/a.html" + \'/od/frames\'');
  });
  it('leaves other strings alone', () => {
    for (const s of ["'/apis'", "'/apiary/x'", "'https://x.test/api/y'", "'/od/api/x'", 'const api = 1']) expect(rewriteDaemonPaths(s)).toBe(s);
  });
});

describe('brand', () => {
  it('writes Spekin for the OpenDesign name in UI text', () => {
    expect(rebrandText("'Welcome to OpenDesign'")).toBe("'Welcome to Spekin'");
    expect(rebrandText("'© 2026 Open Design'")).toBe("'© 2026 Spekin'");
  });
  it('keeps identifiers and package names', () => {
    for (const s of ['openDesign', "'@open-design/contracts'", 'OpenDesignGithubRepoResponse', 'open-design:gh-stars']) expect(rebrandText(s)).toBe(s);
  });
  it('points the GitHub badge at Spekin with no made-up count', () => {
    const src = "const API = '/od/api/github/open-design';\nconst REPO = 'https://github.com/nexu-io/open-design';\nexport const GITHUB_STARS_FALLBACK_LABEL = '40K+';";
    const out = applyFileRewrites('components/useGithubStars.ts', src);
    expect(out).toContain("'/api/github/spekin'");
    expect(out).toContain("'https://github.com/yravg/Spekin'");
    expect(out).not.toContain('40K+');
    expect(applyFileRewrites('components/Other.tsx', src)).toBe(src);
  });
});

describe('OD-C13 Delete dialog signed out', () => {
  it('treats "no workspace" as 0 public links, and keeps the signed-in path', () => {
    const src = "const shareReadStatus = target && !workspaceContext ? 'error' : status;\n  const activeShareCount = history ? history.publications.length : null;";
    const out = applyFileRewrites('components/project-actions/useProjectDeleteFlow.ts', src);
    expect(out).toContain("target && !workspaceContext ? 'ready' : status");
    expect(out).toContain('target && !workspaceContext ? 0 : history ? history.publications.length : null');
  });
});

describe('OD-C15 a way back to Spekin from OpenDesign\'s rail', () => {
  it('adds a Spekin projects button after Home that loads /spekin', () => {
    const src = "        <NavButton\n          active={view === 'community'}\n          ariaLabel={communityLabel}";
    const out = applyFileRewrites('components/EntryNavRail.tsx', src);
    expect(out).toContain('testId="entry-nav-spekin"');
    expect(out).toContain("window.location.assign('/spekin')");
    expect(out.indexOf('entry-nav-spekin')).toBeLessThan(out.indexOf("view === 'community'"));
  });
});

// A rewrite whose text is gone (after an OpenDesign update) would do nothing silently; this catches it
// wherever vendor/open-design is checked out (npm run app, local runs).
const VENDOR_SRC = decodeURIComponent(new URL('../../../vendor/open-design/apps/web/src/', import.meta.url).pathname);
describe.skipIf(!existsSync(VENDOR_SRC))('every rewrite still matches the pinned OpenDesign code', () => {
  for (const [file, pairs] of Object.entries(FILE_REWRITES)) {
    it(file, () => {
      // Same order as vite-od.ts transform(): daemon paths, then brand, then these rewrites.
      const code = rebrandText(rewriteDaemonPaths(readFileSync(VENDOR_SRC + file, 'utf8')));
      for (const [from] of pairs) expect(code.includes(from), from).toBe(true);
    });
  }
});
