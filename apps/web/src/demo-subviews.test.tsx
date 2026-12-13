// @vitest-environment jsdom
// Item 92 follow-up (13 Dec 2026, Enrico): the stages drew each demo's own data, but the sub-views inside a stage
// (pitch, tickets, spec depth, records, export, delivery views, canvas step, design system, usage, report, inbox and the
// Design panels) still drew Meranti Yard in every demo. Each sub-view of a demo now draws the demo's own words, in the
// same shapes; Meranti Yard's sub-views stay as they were.
import { act, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, useRoutes } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { routes } from './routes';
import { sampleData } from './data/source';
import { DemoProvider } from './shell/demo-design';
import { localizerFor, wordMapper } from './shell/demo-words';
import { FramesCanvasWorkArea } from './canvas/FramesCanvasWorkArea';
import { ReviewAcceptWorkArea } from './review/ReviewAcceptWorkArea';
import { TargetedChangeWorkArea } from './review/TargetedChangeWorkArea';
import { StyleReviewWorkArea } from './style/StyleReviewWorkArea';
import { ReferenceIntakeWorkArea } from './intake/ReferenceIntakeWorkArea';
import { CodingHandoffWorkArea } from './delivery/CodingHandoffWorkArea';
import { GenUiWorkArea } from './genui/GenUiWorkArea';
import { EnhancePromptWorkArea } from './enhance/EnhancePromptWorkArea';
import { ExportWorkArea } from './export/ExportWorkArea';
import { CanvasStepWorkArea } from './canvas/CanvasStepWorkArea';
import { TicketDetailWorkArea } from './tickets/TicketDetailWorkArea';
import { AgentInboxWorkArea } from './inbox/AgentInboxWorkArea';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DEMOS = Object.keys(sampleData.DEMO_PROJECTS);
// Names that belong to Meranti Yard's artifacts only (same list as demo-stages.test.tsx).
const MERANTI_ARTIFACTS = /R-DASH|Variance|variance|VarianceAlert|Meranti|meranti|(?<![A-Z])P-0[1-4](?!\d)|Jacket|Hook-up|cost line|EAC|build 0412|inc-2-alerts|Alert drawer|REF-02|Site cost report|site-costs/;

// Every mode a panel draws, including the raw and source views a click opens (DESIGN.md Markdown, the hand-off
// manifest, export previews, copied prompts). Aside found DESIGN.md's Markdown source still titled "Meranti Yard" in
// Tembaga Quote (14 Dec): the default view was clean, the source view was not, so every mode is drawn here.
const noop = () => {};
const MODES: [string, unknown, Record<string, unknown>, string, string[]][] = [
  ['style', StyleReviewWorkArea, {}, 'initialMode', ['learning', 'review', 'conflict', 'markdown', 'promote', 'accepted']],
  ['handoff', CodingHandoffWorkArea, {}, 'initialMode', ['select', 'manifest', 'ready', 'copied', 'blocked', 'stale']],
  ['export', ExportWorkArea, {}, 'initialMode', ['md', 'yb', 'left', 'build', 'done', 'back']],
  ['genui', GenUiWorkArea, {}, 'initialMode', ['stream', 'cards', 'question', 'fallback', 'confirm', 'pinned']],
  ['intake', ReferenceIntakeWorkArea, {}, 'initialMode', ['empty', 'drop', 'imported', 'rejected', 'pii', 'pasted']],
  ['canvas', FramesCanvasWorkArea, {}, 'initialState', ['board', 'multi', 'chat', 'jobs', 'over', 'empty']],
  ['canvas-step', CanvasStepWorkArea, {}, 'initialState', ['grid', 'detail', 'sandbox', 'untrusted', 'approve', 'approved']],
  ['targeted', TargetedChangeWorkArea, {}, 'initialState', ['select', 'working', 'applied', 'compare', 'variations', 'clip']],
  ['review', ReviewAcceptWorkArea, {}, 'initialState', ['pins', 'hover', 'stale', 'diff', 'accepted', 'rejected']],
  ['ticket', TicketDetailWorkArea, { ticketId: 'T-05', onSelectTicket: noop, onBackToBoard: noop, onIntent: noop }, 'initialMode', ['detail', 'copied', 'pulled', 'stale']],
  ['ticket-T-08', TicketDetailWorkArea, { ticketId: 'T-08', onSelectTicket: noop, onBackToBoard: noop, onIntent: noop }, 'initialMode', ['detail', 'stale']],
  ['inbox', AgentInboxWorkArea, { onClose: noop }, 'moment', ['cap', 'empty']],
];

// Every sub-view a URL opens, with the screen it draws.
const SUBVIEWS: [string, string][] = [
  ['planning?artifact=pitch', 'S06'],
  ['planning?artifact=tickets', 'S15'],
  ['planning?artifact=ticket-T-05', 'S16'],
  ['planning?artifact=ticket-T-08', 'S16'],
  ...['simple', 'detailed', 'expert', 'deeper', 'principles', 'impact'].map((d): [string, string] => ['spec?depth=' + d, 'S07']),
  ...['glossary', 'adrs', 'propose', 'contradiction', 'stale'].map((t): [string, string] => ['spec/records?type=' + t, 'S19']),
  ...['md', 'yb', 'zip'].map((f): [string, string] => ['spec/export?format=' + f, 'S25']),
  ...['contracts', 'detail', 'matrix', 'gate', 'fail', 'evidence'].map((v): [string, string] => ['backend?view=' + v, 'S37']),
  ['design?artifact=canvas-step', 'S21'],
  ...['kit', 'tokens', 'gap', 'register', 'reuse', 'policy'].map((t): [string, string] => ['design/system?tab=' + t, 'S14']),
  ...['models', 'next', 'ledger', 'limits'].map((s): [string, string] => ['usage?section=' + s, 'S36']),
  ...['report', 'none', 'split', 'risk', 'prop'].map((r): [string, string] => ['testing/report?rev=' + r, 'S18']),
  ['design?inbox=1', 'S20'],
  ['backend?inbox=1&moment=cap', 'S20'],
];

// The Design stage's panels open by a click on the board (ProjectShell designSub); each is drawn in the demo's provider.
// Drawn with no props: every callback is optional, as in ProjectShell's defaults.
function bare(C: unknown): () => ReactElement {
  const Panel = C as () => ReactElement;
  return () => <Panel />;
}
const PANELS: [string, () => ReactElement][] = [
  ['canvas', bare(FramesCanvasWorkArea)],
  ['review', bare(ReviewAcceptWorkArea)],
  ['targeted', bare(TargetedChangeWorkArea)],
  ['style', bare(StyleReviewWorkArea)],
  ['intake', bare(ReferenceIntakeWorkArea)],
  ['handoff', bare(CodingHandoffWorkArea)],
  ['genui', bare(GenUiWorkArea)],
  ['enhance', bare(EnhancePromptWorkArea)],
];

async function render(node: ReactElement) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  await act(async () => root.render(node));
  const text = el.textContent ?? '';
  const screen = el.querySelector('[data-screen]')?.getAttribute('data-screen') ?? null;
  await act(async () => root.unmount());
  el.remove();
  return { text, screen };
}

function App() {
  return useRoutes(routes);
}
const drawRoute = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
const drawPanel = (id: string, make: () => ReactElement) =>
  render(
    <MemoryRouter initialEntries={['/p/' + id + '/design']}>
      <DemoProvider projectId={id}>{make()}</DemoProvider>
    </MemoryRouter>,
  );

describe('every sub-view of a demo draws its own data (13 Dec 2026)', () => {
  for (const id of DEMOS) {
    const demo = sampleData.DEMO_PROJECTS[id]!;
    it.each(SUBVIEWS)(id + ' %s: its screen, own name, no Meranti artifact', async (sub, screenId) => {
      const { text, screen } = await drawRoute('/p/' + id + '/' + sub);
      expect(screen).toBe(screenId);
      expect(text).toContain(demo.PROJECT.name);
      expect(text.length).toBeGreaterThan(800); // not an empty shell
      expect(text.match(MERANTI_ARTIFACTS)?.[0] ?? null).toBeNull();
    });
    it.each(PANELS)(id + ' Design panel %s: own board, no Meranti artifact', async (_name, make) => {
      const { text } = await drawPanel(id, make);
      expect(text.length).toBeGreaterThan(500);
      expect(text.match(MERANTI_ARTIFACTS)?.[0] ?? null).toBeNull();
    });
  }

  for (const [name, C, base, prop, values] of MODES) {
    for (const id of DEMOS) {
      it.each(values)(id + ' ' + name + ' in mode %s: no Meranti artifact in any view or source', async (mode) => {
        const Panel = C as (p: Record<string, unknown>) => ReactElement;
        // Two Meranti ids mapped to one demo id would give React duplicate keys: that is an error too.
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
        const { text } = await drawPanel(id, () => <Panel {...base} {...{ [prop]: mode }} />);
        const keyErrors = logged.mock.calls.filter((c) => String(c[0]).includes('same key'));
        logged.mockRestore();
        expect(text.length).toBeGreaterThan(300);
        expect(text.match(MERANTI_ARTIFACTS)?.[0] ?? null).toBeNull();
        expect(keyErrors).toEqual([]);
      });
    }
  }

  // Views a click opens inside a stage (the replay in tools/e2e/live/demo-subviews-proof.mjs runs every board state).
  it.each(DEMOS)('%s Specification: the skill detail and its edit copy are in the demo words', async (id) => {
    const el = document.createElement('div');
    document.body.appendChild(el);
    const root = createRoot(el);
    await act(async () =>
      root.render(
        <MemoryRouter initialEntries={['/p/' + id + '/spec']}>
          <App />
        </MemoryRouter>,
      ),
    );
    const click = async (sel: string, text: string) => {
      const hit = [...el.querySelectorAll<HTMLElement>(sel)].find((x) => x.textContent?.includes(text));
      expect(hit, sel + ' ' + text).toBeTruthy();
      await act(async () => hit!.click());
    };
    await click('.skl-cn', 'Grill the idea');
    const detail = el.textContent ?? '';
    await click('button', 'Copy and edit');
    const edit = el.textContent ?? '';
    await act(async () => root.unmount());
    el.remove();
    expect(detail.match(MERANTI_ARTIFACTS)?.[0] ?? null).toBeNull();
    expect(edit.match(MERANTI_ARTIFACTS)?.[0] ?? null).toBeNull();
    expect(edit).toContain(sampleData.DEMO_PROJECTS[id]!.PROJECT.name.split(' ')[0]);
  });

  it('names each demo panel tab after the demo board', async () => {
    for (const id of DEMOS) {
      const { text } = await drawPanel(id, PANELS[0]![1]);
      expect(text).toContain(sampleData.DEMO_PROJECTS[id]!.design.board);
    }
  });

  it('keeps Meranti Yard on its own sub-views and panels', async () => {
    for (const [sub] of SUBVIEWS) {
      const { text } = await drawRoute('/p/meranti-yard/' + sub);
      expect(text, sub).toContain('Meranti Yard');
    }
    for (const [name, make] of PANELS) {
      const { text } = await drawPanel('meranti-yard', make);
      expect(text, name).toMatch(/Variance|R-DASH|Alert drawer|REF-02|Site cost report|site-costs/);
    }
  });
});

describe('demo word map (demo-words.ts)', () => {
  const kenari = sampleData.DEMO_PROJECTS['kenari-fleet']!.vocab;
  const map = wordMapper(kenari);

  it('maps Meranti words, ids and rows to the demo', () => {
    expect(map('Variance table for Meranti Yard')).toBe('Voyage timeline for Kenari Fleet');
    expect(map('R-DASH-014 · build 0412')).toBe('R-FLT-014 · build 0108');
    expect(map('P-01 Jacket fabrication is over budget')).toBe('KF-01 Kenari Satu is over plan');
    expect(map('GET /projects/{id}/variance-alerts')).toBe('GET /projects/{id}/slip-clashes');
  });

  it('fixes a or an before the new word', () => {
    expect(map('Raise an alert for a package')).toBe('Raise a clash for a vessel');
    expect(wordMapper(sampleData.DEMO_PROJECTS['rawa-warehouse']!.vocab)('A variance flag')).toBe('A difference flag');
    expect(wordMapper(sampleData.DEMO_PROJECTS['sagu-field']!.vocab)('a variance flag')).toBe('an open item flag');
  });

  it("maps Meranti's two references to two different demo ids", () => {
    expect(map('learned from REF-02, REF-03')).toBe('learned from REF-01, REF-11');
    expect(map('# DESIGN.md · Meranti Yard')).toBe('# DESIGN.md · Kenari Fleet');
  });

  it('leaves icon and tone tokens and look-alike ids alone', () => {
    expect(map('alert')).toBe('alert');
    expect(map('package')).toBe('package');
    expect(map('AP-01 and P-012')).toBe('AP-01 and P-012');
  });

  it('is the identity for Meranti Yard and real projects', () => {
    const value = { a: ['Variance table'] };
    expect(localizerFor(null)(value)).toBe(value);
  });
});
