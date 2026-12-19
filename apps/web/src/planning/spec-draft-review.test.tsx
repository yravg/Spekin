// @vitest-environment jsdom
// Tests for the 4 PadelKita live-run gaps:
// 1. Native 02 Specification shows the PRD-derived spec draft and accepts it as spec r1.
// 2. Native stage data (Plans tab, Files count, Inspector) includes accepted planning/prd.md and spec.md.
// 3. "Open the PRD" from Planning hand-off opens PrdDocumentCard in accepted read-only state (no Accept button).
// 4. Stale legacy copy and legacy Spec/Start planning views are fixed/hidden for native PRD-interview projects.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InterviewState, PlanningView, Revision } from '@spekin/contracts';
import type { LiveProject, LiveProjects } from '../data/live';
import type { OdClient } from '../data/od';
import { mergeNativeProjectDocs, engineStageView } from '../stage-layout/native-stage';
import { HandOffFlowCard, PrdDocumentCard } from './PrdInterviewViews';
import { LiveProjectShell } from '../shell/LiveProjectShell';
import { fakeChat, settle, stages } from './fakes.testutil';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SPEC_DRAFT = `# Specification draft — PadelKita

Derived from accepted PRD r1.

## R-01: Problem

Build: Indonesian padel court booking app.

## R-02: Users

Players and club owners (D-001).

## R-03: Goals and success

Real-time availability and IDR QRIS payment (D-002).
`;

const PRD_MD = `# PRD r1

## 1. Problem

Build: Indonesian padel court booking app.
`;

function acceptedInterview(): InterviewState {
  return {
    phase: 'accepted',
    idea: 'Indonesian padel court booking app',
    answers: [
      {
        q_id: 'Q-01',
        topic: 'Users',
        question: 'Who reads and acts on this first?',
        answer: 'Players and club owners',
        skipped: false,
        decision_id: 'D-001',
        at: 100,
      },
    ],
    prd: {
      revision: 1,
      markdown: PRD_MD,
      sections: [
        { n: '1', heading: 'Problem', body: 'Build: Indonesian padel court booking app.' },
        { n: '2', heading: 'Users', body: 'Players and club owners (D-001).' },
      ],
      decided_count: 1,
      open_count: 0,
      created_at: 100,
    },
    accepted_revision: 1,
    spec_draft_markdown: SPEC_DRAFT,
    committed_in_folder: false,
  };
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

const wait = () => act(settle);
const button = (label: string) => [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
const click = async (el: Element | null | undefined) => {
  expect(el).toBeTruthy();
  await act(async () => void (el as HTMLElement).click());
  await wait();
};

describe('Finding 2: mergeNativeProjectDocs', () => {
  it('includes accepted planning/prd.md and spec.md in stage files and honest stage summaries', () => {
    const base = engineStageView('padel-1', 'PadelKita', []);
    const merged = mergeNativeProjectDocs(base, acceptedInterview(), null);
    const planStage = merged.view.stages.find((s) => s.id === 'planning')!;
    const specStage = merged.view.stages.find((s) => s.id === 'spec')!;
    expect(planStage.files).toContain('planning/prd.md');
    expect(specStage.files).toContain('spec.md');
    expect(merged.storedDocs['planning/prd.md']).toBe(PRD_MD);
    expect(merged.storedDocs['spec.md']).toBe(SPEC_DRAFT);
    expect(planStage.summary).toContain('PRD r1 accepted');
    expect(specStage.summary).toContain('Spec draft from PRD r1');
  });

  it('prefers accepted spec content over draft markdown once spec r1 is accepted', () => {
    const base = engineStageView('padel-1', 'PadelKita', []);
    const acceptedSpec = { artifact: 'spec' as const, n: 1, content: SPEC_DRAFT + '\n## R-04: Payments\n\nQRIS.\n' };
    const merged = mergeNativeProjectDocs(base, acceptedInterview(), acceptedSpec);
    expect(merged.storedDocs['spec.md']).toBe(acceptedSpec.content);
    expect(merged.view.stages.find((s) => s.id === 'spec')!.summary).toContain('r1 accepted');
  });
});

describe('Finding 3 & 1: PrdDocumentCard accepted state & HandOffFlowCard step 03 progression', () => {
  it('renders PrdDocumentCard as accepted read-only without an Accept button when accepted=true', async () => {
    const onClose = vi.fn();
    await act(async () =>
      root.render(
        <PrdDocumentCard
          revision={1}
          decidedCount={1}
          openCount={0}
          sections={[{ n: '1', heading: 'Problem', body: 'Padel booking.' }]}
          nextQuestionNum={2}
          accepted
          onClose={onClose}
          onAccept={vi.fn()}
          onAskChange={vi.fn()}
          onBackToInterview={vi.fn()}
        />,
      ),
    );
    expect(container.textContent).toContain('r1 · accepted');
    expect(container.textContent).not.toContain('to accept');
    expect(button('Accept PRD r1')).toBeUndefined();
    await click(button('Back to next steps'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('advances HandOffFlowCard step 02 to done and step 03 Ticket breakdown to next when specAcceptedRevision is set', async () => {
    await act(async () =>
      root.render(
        <HandOffFlowCard
          revision={1}
          specAcceptedRevision={1}
          onReviewSpec={vi.fn()}
          onOpenPrd={vi.fn()}
          onOpenContracts={vi.fn()}
        />,
      ),
    );
    const items = [...container.querySelectorAll('.rea-flow li')];
    expect(items[1]?.className).toBe('done');
    expect(items[1]?.textContent).toContain('Spec r1 accepted');
    expect(items[2]?.className).toBe('now');
    expect(items[2]?.textContent).toContain('Ticket breakdown');
  });
});

describe('Findings 1, 2, 3, 4: LiveProjectShell native PRD-interview flow', () => {
  it('shows spec draft on /spec, accepts it as r1, updates stage bar, and hides legacy Start planning', async () => {
    let specAccepted: Revision | null = null;
    const iv = acceptedInterview();

    const makeStages = () => {
      const s = stages();
      return s.map((st) => {
        if (st.id === 'planning') return { ...st, st: 'ok' as const, text: 'Ready · PRD r1' };
        if (st.id === 'spec') return specAccepted ? { ...st, st: 'ok' as const, text: 'Accepted r1' } : { ...st, st: 'half' as const, text: 'Draft from PRD r1' };
        if (st.id === 'frontend' && specAccepted) return { ...st, st: 'half' as const, text: '0 of 3 contracts met' };
        return st;
      });
    };

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/planning/interview')) {
        return new Response(JSON.stringify(iv), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.endsWith('/revisions/spec/accept') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { base: number; content: string };
        expect(body.base).toBe(0);
        expect(body.content).toBe(SPEC_DRAFT);
        specAccepted = { n: 1, content: body.content };
        return new Response(JSON.stringify(specAccepted), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.endsWith('/planning') || url.endsWith('/planning/report')) {
        const pv: PlanningView = {
          stages: makeStages(),
          accepted: specAccepted ? [{ artifact: 'spec', n: specAccepted.n, content: specAccepted.content }] : [],
        };
        return new Response(JSON.stringify(pv), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.endsWith('/contracts')) {
        return new Response(JSON.stringify({ contracts: [], evidence: [], matrix: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/od/api/projects/') && url.endsWith('/files')) {
        return new Response(JSON.stringify({ files: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    const project = (): LiveProject => ({
      id: 'padel-1',
      name: 'PadelKita',
      idea: iv.idea,
      domain: 'dashboard',
      createdAt: 1,
      stages: makeStages(),
      daysLeft: 0,
    });
    const projects: LiveProjects = {
      list: vi.fn(),
      create: vi.fn(),
      rename: vi.fn(),
      remove: vi.fn(),
      restore: vi.fn(),
      open: vi.fn(async () => ({ state: 'ready' as const, project: project(), usage: null })),
    };
    const engine: OdClient = {
      health: async () => ({ ok: true, version: '0.27.3' }),
      version: async () => ({ version: '0.27.3', channel: 'development', packaged: false, platform: 'darwin', arch: 'arm64' }),
      agents: async () => [],
    };
    const chat = fakeChat();

    let at = '';
    function Where() {
      const location = useLocation();
      at = location.pathname + location.search;
      return null;
    }

    await act(async () =>
      root.render(
        <MemoryRouter initialEntries={['/p/padel-1/planning']}>
          <Where />
          <Routes>
            <Route path="/p/:project/:stage" element={<LiveProjectShell projects={projects} engine={engine} chats={() => chat.chat} />} />
          </Routes>
        </MemoryRouter>,
      ),
    );
    await wait();

    // Finding 4: Planning chat intro does NOT show stale "The interview starts when you press Start the interview."
    expect(container.textContent).not.toContain('The interview starts when you press Start the interview.');

    // Finding 3: "Open the PRD" opens read-only accepted PRD (no Accept PRD r1 button)
    await click(button('Open the PRD'));
    expect(container.textContent).toContain('r1 · accepted');
    expect(button('Accept PRD r1')).toBeUndefined();
    await click(button('Back to next steps'));

    // Finding 1: "Review the spec draft" lands on /p/padel-1/spec (not ?artifact=spec)
    await click(button('Review the spec draft'));
    expect(at).toBe('/p/padel-1/spec');
    expect(container.querySelector('[data-req="R-01"]')).not.toBeNull();
    expect(container.textContent).toContain('Draft from PRD r1');
    expect(container.textContent).toContain('r1 · to accept');
    expect(container.textContent).not.toContain('Start planning');
    expect(container.querySelector('.spk-older-tab')).toBeNull();

    // Finding 4: About Specification does NOT say "Nothing written yet for Specification"
    expect(container.textContent).not.toContain('Nothing written yet for Specification');

    // Finding 1: Accept spec r1 calls POST /revisions/spec/accept and updates UI + stage bar immediately
    await click(button('Accept spec r1'));
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/revisions/spec/accept'), expect.objectContaining({ method: 'POST' }));
    expect(container.textContent).toContain('Accepted r1');
    expect(button('Accept spec r1')).toBeUndefined();

    // UX Gap (a): StageBar updates immediately without manual reload, including right after navigating to 04 Frontend
    const stageBarBeforeNav = container.querySelector('.sp-stagebar')?.textContent ?? '';
    expect(stageBarBeforeNav).toContain('Accepted r1');
    expect(stageBarBeforeNav).toContain('0 of 3 contracts met');

    await click(button('Open 04 Frontend contracts'));
    expect(at).toBe('/p/padel-1/frontend');
    const stageBarAfterNav = container.querySelector('.sp-stagebar')?.textContent ?? '';
    expect(stageBarAfterNav).toContain('Accepted r1');
    expect(stageBarAfterNav).toContain('0 of 3 contracts met');
    expect(stageBarAfterNav).not.toContain('Draft from PRD r1');
  });

  it('UX Gap (c): legacy ?artifact=spec view shows Accepted r1 (never "Not written spec.md") against an accepted r1', async () => {
    const iv = acceptedInterview();
    const s = stages().map((st) => {
      if (st.id === 'planning') return { ...st, st: 'ok' as const, text: 'Ready · PRD r1' };
      if (st.id === 'spec') return { ...st, st: 'ok' as const, text: 'Accepted r1' };
      return st;
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/planning/interview')) {
        return new Response(JSON.stringify(iv), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.endsWith('/planning') || url.endsWith('/planning/report')) {
        const pv: PlanningView = {
          stages: s,
          accepted: [{ artifact: 'spec', n: 1, content: SPEC_DRAFT }],
        };
        return new Response(JSON.stringify(pv), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/od/api/projects/') && url.endsWith('/files')) {
        // Engine has interview.md draft (drafts > 0 -> legacy LivePlanningScreen S07 renders at ?artifact=spec), but NO spec.md draft
        return new Response(
          JSON.stringify({ files: [{ name: 'interview.md', kind: 'text', size: 42, mtime: 1 }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/od/api/projects/') && url.includes('interview.md')) {
        return new Response('# Interview\n\n### Q1. Who?\nPlayers.\n', { status: 200, headers: { 'Content-Type': 'text/plain' } });
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    const projects: LiveProjects = {
      list: vi.fn(),
      create: vi.fn(),
      rename: vi.fn(),
      remove: vi.fn(),
      restore: vi.fn(),
      open: vi.fn(async () => ({
        state: 'ready' as const,
        project: { id: 'padel-legacy-1', name: 'PadelKita', idea: iv.idea, domain: 'booking' as const, createdAt: 1, stages: s, daysLeft: 0 },
        usage: null,
      })),
    };
    const engine: OdClient = {
      health: async () => ({ ok: true, version: '0.27.3' }),
      version: async () => ({ version: '0.27.3', channel: 'development', packaged: false, platform: 'darwin', arch: 'arm64' }),
      agents: async () => [],
    };
    const chat = fakeChat();

    await act(async () =>
      root.render(
        <MemoryRouter initialEntries={['/p/padel-legacy-1/spec?artifact=spec']}>
          <Routes>
            <Route path="/p/:project/:stage" element={<LiveProjectShell projects={projects} engine={engine} chats={() => chat.chat} />} />
          </Routes>
        </MemoryRouter>,
      ),
    );
    await wait();

    expect(container.querySelector('[data-screen="S07"]')).not.toBeNull();
    expect(container.textContent).toContain('Accepted r1');
    expect(container.textContent).toContain('3 requirements');
    expect(container.textContent).toContain('R-01: Problem');
    expect(container.textContent).not.toContain('Not written');
    expect(container.textContent).not.toContain('spec.md is not written yet');
  });
});
