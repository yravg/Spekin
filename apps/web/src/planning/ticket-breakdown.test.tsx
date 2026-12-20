// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BreakdownView, ContractsResponse } from '@spekin/contracts';
import type { LiveProject } from '../data/live';
import { LivePhoneTabs } from '../mobile/LivePhoneTabs';
import { fakeChat, settle, stages } from './fakes.testutil';
import type { LivePlanning } from './live-planning';
import { LiveBreakdownScreen } from './LiveBreakdownScreen';
import { HandOffFlowCard } from './PrdInterviewViews';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockProposal: BreakdownView = {
  proposal: {
    revision: 1,
    spec_revision: 1,
    tickets: [
      {
        id: 'T-01',
        requirement: 'R-01',
        title: 'Daily berth schedule view',
        lane: 'frontend',
        priority: 1,
        depends_on: [],
        acceptance: ['Renders vessels sorted by arrival window', 'Shows empty state when none scheduled'],
      },
      {
        id: 'T-02',
        requirement: 'R-02',
        title: 'Persist berth assignments API',
        lane: 'backend',
        priority: 2,
        depends_on: ['T-01'],
        acceptance: ['Stores and validates berth assignments in the backend store'],
      },
    ],
  },
  accepted: null,
  tickets: [],
};

const mockAccepted: BreakdownView = {
  proposal: mockProposal.proposal,
  accepted: {
    revision: 1,
    spec_revision: 1,
    accepted_at: 1_735_689_600n,
  },
  tickets: mockProposal.proposal!.tickets,
};

const mockContracts: ContractsResponse = {
  contracts: [
    {
      id: 'C-01',
      title: 'Daily berth schedule view',
      changed_at: 1_735_689_600n,
      stage: 'frontend',
      ticket_id: 'T-01',
      checks: [
        { name: 'Renders vessels sorted by arrival window', kind: 'harness', owner: 'ui' },
        { name: 'Shows empty state when none scheduled', kind: 'harness', owner: 'ui' },
      ],
    },
    {
      id: 'C-02',
      title: 'Persist berth assignments API',
      changed_at: 1_735_689_600n,
      stage: 'backend',
      ticket_id: 'T-02',
      checks: [
        { name: 'Stores and validates berth assignments in the backend store', kind: 'property', owner: 'core' },
      ],
    },
  ],
  evidence: [],
  matrix: [],
};

const fakeProject: LiveProject = {
  id: 'harbour-ops',
  name: 'Harbour Ops',
  domain: 'dashboard',
  idea: 'Daily berth schedule for harbour pilots',
  createdAt: 1,
  stages: stages(),
  daysLeft: 0,
  tracked: true,
};

const fakePlanningState = {
  at: 'ready' as const,
  stages: null,
  drafts: {},
  accepted: {},
  error: null,
};

const fakePlanning: LivePlanning = {
  subscribe: () => () => undefined,
  state: () => fakePlanningState,
  load: async () => undefined,
} as unknown as LivePlanning;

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
const button = (label: string) =>
  [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
const click = async (el: Element | null | undefined) => {
  expect(el).toBeTruthy();
  await act(async () => void (el as HTMLElement).click());
  await wait();
};

describe('03 Ticket breakdown UI', () => {
  it('HandOffFlowCard makes step 03 actionable after spec accept and marks 03/04 done after breakdown accept', async () => {
    const onOpenBreakdown = vi.fn();
    await act(async () =>
      root.render(
        <HandOffFlowCard
          revision={1}
          specAcceptedRevision={1}
          onReviewSpec={vi.fn()}
          onOpenPrd={vi.fn()}
          onOpenBreakdown={onOpenBreakdown}
          onOpenContracts={vi.fn()}
        />,
      ),
    );

    await click(button('Review the ticket breakdown'));
    expect(onOpenBreakdown).toHaveBeenCalledTimes(1);

    await act(async () =>
      root.render(
        <HandOffFlowCard
          revision={1}
          specAcceptedRevision={1}
          breakdownAcceptedRevision={1}
          ticketCount={2}
          contractCount={2}
          onReviewSpec={vi.fn()}
          onOpenPrd={vi.fn()}
          onOpenBreakdown={onOpenBreakdown}
          onOpenContracts={vi.fn()}
        />,
      ),
    );

    const items = [...container.querySelectorAll('.rea-flow li')];
    expect(items[2]?.className).toBe('done');
    expect(items[2]?.textContent).toContain('done · 2 tickets');
    expect(items[3]?.className).toBe('done');
    expect(items[3]?.textContent).toContain('done · 2 contracts');
    expect(items[4]?.className).toBe('next');
    expect(items[4]?.textContent).toContain('waits');
  });

  it('LiveBreakdownScreen shows proposal, accepts breakdown, and links contracts', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method = init?.method ?? 'GET';
      if (url.endsWith('/breakdown') && method === 'GET') {
        return new Response(JSON.stringify(mockProposal), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.endsWith('/breakdown/accept') && method === 'POST') {
        return new Response(
          JSON.stringify(mockAccepted, (_k, v) => (typeof v === 'bigint' ? Number(v) : v)),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.endsWith('/contracts') && method === 'GET') {
        return new Response(
          JSON.stringify(mockContracts, (_k, v) => (typeof v === 'bigint' ? Number(v) : v)),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });

    const onStagesChanged = vi.fn();
    const chat = fakeChat();
    await act(async () =>
      root.render(
        <MemoryRouter>
          <LiveBreakdownScreen
            project={fakeProject}
            chat={chat.chat}
            specAcceptedRevision={1}
            onStagesChanged={onStagesChanged}
          />
        </MemoryRouter>,
      ),
    );
    await wait();

    expect(container.textContent).toContain('from spec r1');
    expect(container.textContent).toContain('Daily berth schedule view');
    expect(container.textContent).toContain('Renders vessels sorted by arrival window');

    await click(button('Accept the breakdown'));

    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/breakdown/accept'),
      expect.objectContaining({ method: 'POST' }),
    );
    expect(container.textContent).toContain('r1 · accepted');
    expect(container.textContent).toContain('C-01');
    expect(onStagesChanged).toHaveBeenCalledTimes(1);
  });

  it('LivePhoneTabs shows empty state before accept and real tickets with contract link after accept', async () => {
    const emptyBreakdown: BreakdownView = { proposal: null, accepted: null, tickets: [] };
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/breakdown')) {
        return new Response(JSON.stringify(emptyBreakdown), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ contracts: [], evidence: [], matrix: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    await act(async () =>
      root.render(
        <MemoryRouter>
          <LivePhoneTabs
            projectId="harbour-ops"
            projectName="Harbour Ops"
            stage="planning"
            tab="Tickets"
            stages={[]}
            planning={fakePlanning}
          />
        </MemoryRouter>,
      ),
    );
    await wait();

    expect(container.textContent).toContain('No tickets yet');
    expect(container.textContent).toContain('Tickets appear after you accept the breakdown proposal in Planning.');

    vi.restoreAllMocks();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/breakdown')) {
        return new Response(
          JSON.stringify(mockAccepted, (_k, v) => (typeof v === 'bigint' ? Number(v) : v)),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify(mockContracts, (_k, v) => (typeof v === 'bigint' ? Number(v) : v)),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });

    await act(async () =>
      root.render(
        <MemoryRouter>
          <LivePhoneTabs
            key="accepted"
            projectId="harbour-ops"
            projectName="Harbour Ops"
            stage="planning"
            tab="Tickets"
            stages={[]}
            planning={fakePlanning}
          />
        </MemoryRouter>,
      ),
    );
    await wait();

    expect(container.textContent).toContain('Daily berth schedule view');
    const row = [...container.querySelectorAll('button.rea-prow')].find((b) =>
      b.textContent?.includes('Daily berth schedule view'),
    );
    await click(row);
    expect(container.textContent).toContain('Open in Frontend');
  });
});
