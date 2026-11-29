// @vitest-environment jsdom
// @ts-ignore - node:fs has no type declarations in this web tsconfig
import { readFileSync } from 'node:fs';
// @ts-ignore - node:path has no type declarations in this web tsconfig
import { dirname, resolve } from 'node:path';
// @ts-ignore - node:url has no type declarations in this web tsconfig
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { BrowserRouter, MemoryRouter, Route, Routes, useNavigate } from 'react-router';
import { PROJECT, STAGES, USAGE } from '@spekin/sample';
import { layoutTierForWidth } from './layoutTier';
import {
  applyFinding,
  buildMobileHandoffSnapshot,
  createInitialMobileState,
  dismissFinding,
  duplicateFrameAsDraft,
  moveFrame,
  ResponsiveProjectShell,
} from './ResponsiveProjectShell';
import { ProjectShell } from '../shell/ProjectShell';

const noop = () => {};
// Not new URL(..., import.meta.url): under jsdom Vite turns that into an http URL.
const readCss = (fromHere: string): string =>
  readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), fromHere), 'utf8');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Mounts the T01 shell on a real browser history, so Back is tested against what the tab holds.
function mountRouted(tier: 'tablet' | 'phone') {
  window.history.replaceState(null, '', '/p/meranti-yard/design');
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  let go: (to: string) => void = noop;
  function Grab() {
    go = useNavigate();
    return null;
  }
  act(() => {
    root.render(
      <BrowserRouter>
        <Grab />
        <Routes>
          <Route
            path="/p/:project/:stage"
            element={
              <ResponsiveProjectShell
                tier={tier}
                project={PROJECT}
                usage={USAGE}
                stages={STAGES}
                currentStage={STAGES[2]!}
                onSwitchStage={noop}
              />
            }
          />
          <Route path="*" element={<div />} />
        </Routes>
      </BrowserRouter>,
    );
  });
  return {
    host,
    go: (to: string) => act(() => go(to)),
    click: (selector: string) => {
      const el = host.querySelector<HTMLElement>(selector);
      expect(el, selector).toBeTruthy();
      act(() => el!.click());
    },
    cleanup: () => {
      act(() => root.unmount());
      host.remove();
    },
  };
}

function renderResponsive(props: {
  tier: 'tablet' | 'phone';
  initialTab?: 'frames' | 'style' | 'review' | 'handoff';
  initialSheet?: 'none' | 'actions' | 'confirm' | 'ready' | 'stages' | 'filter' | 'propose';
  initialReviewPanel?: boolean;
}) {
  return renderToStaticMarkup(
    <ResponsiveProjectShell
      tier={props.tier}
      project={PROJECT}
      usage={USAGE}
      stages={STAGES}
      currentStage={STAGES[2]!}
      onSwitchStage={noop}
      initialTab={props.initialTab}
      initialSheet={props.initialSheet}
      initialReviewPanel={props.initialReviewPanel}
    />,
  );
}

describe('T01 Tablet and phone (IMP-20)', () => {
  it('F341: maps viewport width to desktop, tablet and phone tiers without inspecting user agent', () => {
    expect(layoutTierForWidth(1440)).toBe('desktop');
    expect(layoutTierForWidth(1024)).toBe('desktop');
    expect(layoutTierForWidth(1023)).toBe('tablet');
    expect(layoutTierForWidth(820)).toBe('tablet');
    expect(layoutTierForWidth(768)).toBe('tablet');
    expect(layoutTierForWidth(767)).toBe('phone');
    expect(layoutTierForWidth(390)).toBe('phone');
  });

  it('keeps desktop ProjectShell at >= 1024 px untouched (data-screen="S35")', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/p/meranti-yard/design']}>
        <Routes>
          <Route path="/p/:project/:stage" element={<ProjectShell />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(html).toContain('data-screen="S35"');
    expect(html).toContain('sp-stagebar');
    expect(html).not.toContain('data-todo');
  });

  it('renders tablet board (tablet) and review panel replacing the list (tabreview) with no data-todo or board-only classes', () => {
    const tabletHtml = renderResponsive({ tier: 'tablet', initialTab: 'frames' });
    expect(tabletHtml).toContain('data-screen="T01"');
    expect(tabletHtml).toContain('Inc. 2 · Spec r14');
    expect(tabletHtml).not.toContain('Variance alerts');
    expect(tabletHtml).toContain('mod-rail');
    expect(tabletHtml).not.toContain('mod-pn');
    expect(tabletHtml).toContain('5 on this board');
    expect(tabletHtml).toContain('Canvas editing is on desktop. Review, compare and hand off work here.');
    expect(tabletHtml).toContain('Open context');
    expect(tabletHtml).toContain('Propose change');
    expect(tabletHtml).not.toContain('data-todo');
    expect(tabletHtml).not.toMatch(/class="[^"]*\bisnew\b/);

    const reviewHtml = renderResponsive({ tier: 'tablet', initialTab: 'review', initialReviewPanel: true });
    expect(reviewHtml).toContain('mod-pn');
    expect(reviewHtml).not.toContain('mod-rail');
    expect(reviewHtml).toContain('Finding 1 of 3');
    expect(reviewHtml).toContain('Original r6');
    expect(reviewHtml).toContain('Changed r7');
    expect(reviewHtml).toContain('Apply change');
    expect(reviewHtml).toContain('Dismiss');
    expect(reviewHtml).not.toContain('data-todo');
  });

  it('renders all three phone states (phlist, phreview, phhand) with sheets, touch targets and accepted-only handoff', () => {
    const phListHtml = renderResponsive({ tier: 'phone', initialTab: 'frames', initialSheet: 'actions' });
    expect(phListHtml).toContain('data-screen="T01"');
    expect(phListHtml).toContain('>Search frames<');
    expect(phListHtml).toContain('mod-tb');
    expect(phListHtml).toContain('Move earlier');
    expect(phListHtml).toContain('Duplicate as draft');
    expect(phListHtml).toContain('Compare r6 with r5');
    expect(phListHtml).toContain('Cancel');

    const phReviewHtml = renderResponsive({ tier: 'phone', initialTab: 'review', initialSheet: 'confirm' });
    expect(phReviewHtml).toContain('Review · 1 of 3');
    expect(phReviewHtml).toContain('Apply change to F-03?');
    expect(phReviewHtml).toContain('Baseline now');
    expect(phReviewHtml).toContain('Apply r7');

    const phHandHtml = renderResponsive({ tier: 'phone', initialTab: 'handoff', initialSheet: 'ready' });
    expect(phHandHtml).toContain('Only accepted revisions. No local agent runs.');
    expect(phHandHtml).toContain('Draft, not accepted');
    expect(phHandHtml).toContain('Pending alternatives');
    expect(phHandHtml).toContain('Bundle ready');
    expect(phHandHtml).toContain('HO-0007 · 2 frames · 4 files · 1.4 MB');
    expect(phHandHtml).toContain('Download bundle');
    expect(phHandHtml).not.toContain('data-todo');
  });

  it('supports non-drag reorder, draft duplication, confirm-gated apply, dismiss-not-pass, and pinned accepted-only snapshots', () => {
    const s0 = createInitialMobileState();
    // Move F-03 (index 1) earlier -> index 0
    const moved = moveFrame(s0.frames, 1, -1);
    expect(moved[0]?.[0]).toBe('F-03');
    expect(moved[1]?.[0]).toBe('F-01');

    // Duplicate as draft leaves accepted baseline untouched
    const duped = duplicateFrameAsDraft(s0.frames, 1);
    expect(duped.length).toBe(s0.frames.length + 1);
    expect(duped[1]?.[2]).toBe('r6');
    expect(duped[1]?.[3][1]).toBe('Accepted');
    expect(duped[2]?.[2]).toBe('d1');
    expect(duped[2]?.[3][1]).toBe('Draft');

    // Dismissing keeps baseline r6 and records dismissal (not a pass)
    const dismissed = dismissFinding(s0, 0);
    expect(dismissed.baselineRev).toBe('r6');
    expect(dismissed.findings[0]?.status).toBe('dismissed');

    // Confirming Apply moves baseline r6 -> r7
    const applied = applyFinding(s0, 0, true);
    expect(applied.baselineRev).toBe('r7');
    expect(applied.findings[0]?.status).toBe('applied');
    // Unconfirmed apply changes nothing
    const unconfirmed = applyFinding(s0, 0, false);
    expect(unconfirmed.baselineRev).toBe('r6');

    // Snapshot includes only accepted checked revisions and stays pinned
    const snap = buildMobileHandoffSnapshot(s0.bundlePick);
    expect(snap.frames.map((f) => f.id)).toEqual(['F-01', 'F-03']);
    expect(snap.excluded).toContain('F-04 Alert drawer');
    expect(snap.excluded).toContain('F-03 alternatives');
  });

  it('F352: T01 honours the touch rules on tablet and phone', () => {
    const tablet = renderResponsive({ tier: 'tablet' });
    const phone = renderResponsive({ tier: 'phone' });
    for (const html of [tablet, phone]) {
      // The touch-compliant surface carries the id and uses 44 px tap targets.
      expect(html).toContain('data-feature="F352"');
      expect(html).toContain('mod-chb'); // 44 px tall button present in both tiers
    }
    expect(tablet).toContain('mod-t4'); // 44 px tablet tabs
    expect(phone).toContain('mod-tb'); // phone bottom tab bar
    // Actions are always-visible tap targets: the phone list opens a sheet, never a hover-only menu.
    const phoneActions = renderResponsive({ tier: 'phone', initialTab: 'frames', initialSheet: 'actions' });
    expect(phoneActions).toContain('Actions for F-03 Variance table');
    expect(phoneActions).toContain('role="dialog"');

    // The stylesheets make the rules real (app.css + the synced design package).
    const appCss = readCss('../app.css');
    const designCss = readCss('../../../../packages/design/spekin.css');
    expect(designCss).toMatch(/\.mod-chb\s*\{[^}]*height:44px/); // 44 px targets
    expect(designCss).toMatch(/\.mod-t4 button\s*\{[^}]*min-height:44px/);
    expect(appCss).toContain('env(safe-area-inset-top'); // safe areas
    expect(appCss).toContain('env(safe-area-inset-bottom');
    expect(appCss).toMatch(/\.sp-app\.ap-t01\s*\{[^}]*font: 400 16px/); // 16 px text
    expect(appCss).toContain('prefers-reduced-motion: reduce'); // Reduce Motion honoured
  });

  it('F544: the tablet and phone headers carry the Home mark and a Back button', () => {
    for (const html of [renderResponsive({ tier: 'tablet' }), renderResponsive({ tier: 'phone' })]) {
      expect(html).toMatch(/<a[^>]*class="sp-mark"[^>]*href="\/"[^>]*aria-label="Spekin home: all projects"/);
      expect(html).toContain('data-does="Goes to Projects home; your work keeps its saved state"');
      expect(html).toContain('aria-label="Back"');
      expect(html).toContain('data-does="Goes back to the previous screen in this tab; drafts stay saved"');
      expect(html).toContain('data-feature="F544"');
      expect(html).toContain('mod-nav');
    }
    // The phone review header keeps its own Back to frames and has no Spekin mark.
    const review = renderResponsive({ tier: 'phone', initialTab: 'review' });
    expect(review).toContain('Back to frames');
    expect(review).not.toContain('data-feature="F544"');

    const designCss = readCss('../../../../packages/design/spekin.css');
    expect(designCss).toMatch(/\.mod-nav a\.sp-mark\s*\{[^}]*width:44px;height:44px/); // 44 px targets
    expect(designCss).toMatch(/\.mod-nav \.sp-ibtn\s*\{[^}]*width:44px;height:44px/);
  });

  it.each(['tablet', 'phone'] as const)('F544 %s: Back on a first visit goes to Projects home', (tier) => {
    const t = mountRouted(tier);
    try {
      t.click('button[aria-label="Back"]');
      expect(window.location.pathname).toBe('/');
    } finally {
      t.cleanup();
    }
  });

  it.each(['tablet', 'phone'] as const)('F544 %s: Back returns to the previous screen in this tab', async (tier) => {
    const t = mountRouted(tier);
    try {
      t.go('/p/meranti-yard/planning');
      t.go('/p/meranti-yard/design');
      const popped = new Promise((done) => window.addEventListener('popstate', done, { once: true }));
      t.click('button[aria-label="Back"]');
      await act(async () => {
        await popped;
      });
      expect(window.location.pathname).toBe('/p/meranti-yard/planning');
    } finally {
      t.cleanup();
    }
  });

  it.each(['tablet', 'phone'] as const)('F544 %s: the Spekin mark opens Projects home', (tier) => {
    const t = mountRouted(tier);
    try {
      t.click('a[aria-label="Spekin home: all projects"]');
      expect(window.location.pathname).toBe('/');
    } finally {
      t.cleanup();
    }
  });
});
