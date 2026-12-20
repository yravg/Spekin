// @vitest-environment jsdom
// Unit & DOM integration tests for Wave C Deliverable 2:
// Requirements coverage matrix on 01 Planning (planning/LivePlanningScreen.tsx) — R-ID chip grid
// with accept-status tone dots (open / answered / accepted / rejected, token-only) replacing
// header text counts, plus per-question expand-inside-card Q + answer snippet via ui/Markdown.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LiveProject, LiveProjects } from '../data/live';
import type { OdClient } from '../data/od';
import { LiveProjectShell } from '../shell/LiveProjectShell';
import { planningWith, settle, stages } from './fakes.testutil';
import { parsePlanningCoverage } from './LivePlanningScreen';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const idea = 'Real-time padel court booking and club operations.';
const project: LiveProject = {
  id: 'p-cov',
  name: 'PadelOps',
  idea,
  domain: 'dashboard',
  createdAt: 1,
  stages: stages(),
  daysLeft: 0,
  tracked: true,
};

const projects: LiveProjects = {
  list: vi.fn(),
  create: vi.fn(),
  rename: vi.fn(),
  remove: vi.fn(),
  restore: vi.fn(),
  open: vi.fn(async () => ({ state: 'ready' as const, project, usage: null })),
};

const engine: OdClient = {
  health: async () => ({ ok: true, version: '0.27.3' }),
  version: async () => ({
    version: '0.27.3',
    channel: 'development',
    packaged: false,
    platform: 'darwin',
    arch: 'arm64',
  }),
  agents: async () => [],
};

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
});

const wait = () => act(settle);

async function draw(path: string, made: ReturnType<typeof planningWith>) {
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route
            path="/p/:project/:stage"
            element={
              <LiveProjectShell
                projects={projects}
                engine={engine}
                chats={() => made.chat.chat}
                plannings={() => made.planning}
              />
            }
          />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await wait();
}

function must<T>(value: T | null | undefined, label: string): T {
  if (value == null) throw new Error('Expected ' + label);
  return value;
}

const click = async (el: Element | null | undefined) => {
  expect(el).toBeTruthy();
  await act(async () => void (el as HTMLElement).click());
  await wait();
};

const typeTextarea = async (el: HTMLTextAreaElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

const MATRIX_FILES = {
  'interview.md': [
    '# Interview',
    '',
    'Scope questions for court booking.',
    '',
    '## Q1. Who books courts first?',
    'Answer: Club members via **mobile web** with `QR` check-in.',
    'Assumption: No native app store build in v1.',
    '',
    '## Q2. How are refunds settled?',
    'Answer: Automatic wallet credit up to 24h before start.',
    'Assumption: Same-day cancellations need manager override.',
    '',
    '## Q3. Which ERP export format is required?',
    'Answer: TBD',
    '',
    '## Q4. Should we support crypto payments?',
    'Status: Rejected',
    'Answer: Rejected for v1 compliance.',
    '',
    '## Q5. What timezone governs court slots?',
    'Answer: Club local timezone (`Asia/Jakarta`).',
  ].join('\n'),
  'decisions.md': [
    '# Decision log',
    '',
    '## D-001: Payments',
    'Decision: QRIS only in v1.',
    'Rejected: R-004 crypto gateway.',
    'From: Q1, Q4',
  ].join('\n'),
  'pitch.md': '# Pitch\n\nFast court booking.\n',
  'spec.md': [
    '# Specification',
    '',
    '## Requirements',
    '',
    '### R-001: Member mobile booking',
    'The system shall let members reserve 60-minute or 90-minute slots with **instant lock**.',
    '',
    '### R-002: Wallet refund credit',
    'The system shall credit the member wallet when cancelled `>= 24h` ahead.',
    '',
    '### R-003: ERP accounting export',
    'TBD',
    '',
    '### R-004: Crypto checkout',
    'Status: Rejected',
    'Out of scope per D-001.',
    '',
    '### R-005: Club timezone slot grid',
    'All slot boundaries follow the club venue timezone.',
  ].join('\n'),
};

describe('Wave C: 01 Planning requirements coverage matrix', () => {
  it('parsePlanningCoverage classifies open, answered, accepted, and rejected requirements and questions deterministically', () => {
    const covDraft = parsePlanningCoverage({
      drafts: {
        interview: { text: MATRIX_FILES['interview.md'], mtime: 1, size: 100 },
        decisions: { text: MATRIX_FILES['decisions.md'], mtime: 1, size: 100 },
        spec: { text: MATRIX_FILES['spec.md'], mtime: 1, size: 100 },
      },
      accepted: {
        spec: {
          artifact: 'spec',
          n: 1,
          content: [
            '# Specification',
            '## Requirements',
            '### R-001: Member mobile booking',
            'The system shall let members reserve 60-minute or 90-minute slots with **instant lock**.',
          ].join('\n'),
        },
        interview: {
          artifact: 'interview',
          n: 1,
          content: [
            '# Interview',
            '## Q1. Who books courts first?',
            'Answer: Club members via **mobile web** with `QR` check-in.',
            'Assumption: No native app store build in v1.',
          ].join('\n'),
        },
      },
      edits: {},
    });

    expect(covDraft.requirements.map((r) => [r.id, r.status])).toEqual([
      ['R-001', 'accepted'],
      ['R-002', 'answered'],
      ['R-003', 'open'],
      ['R-004', 'rejected'],
      ['R-005', 'answered'],
    ]);

    expect(covDraft.questions.map((q) => [q.id, q.status])).toEqual([
      ['Q1', 'accepted'],
      ['Q2', 'answered'],
      ['Q3', 'open'],
      ['Q4', 'rejected'],
      ['Q5', 'answered'],
    ]);
  });

  it('replaces header text counts with R-ID chip grid + tone dots and expands per-question Q + answer via ui/Markdown', async () => {
    const made = planningWith(MATRIX_FILES);
    await draw('/p/p-cov/planning', made);

    const work = must(container.querySelector('section.sp-main'), 'work area');
    const matrix = must(work.querySelector('[data-coverage-matrix]'), 'coverage matrix');

    // R-ID chips grid renders all 5 R-IDs with token-only tone dots (.dot.warn / .dot.ring / .dot.bad / .dot.ok).
    const chips = [...matrix.querySelectorAll('[data-req-chip]')];
    expect(chips).toHaveLength(5);
    expect(chips.map((c) => c.getAttribute('data-req-chip'))).toEqual([
      'R-001',
      'R-002',
      'R-003',
      'R-004',
      'R-005',
    ]);
    expect(chips.map((c) => c.getAttribute('data-accept-status'))).toEqual([
      'answered',
      'answered',
      'open',
      'rejected',
      'answered',
    ]);
    expect(chips[0]?.querySelector('.dot.warn')).not.toBeNull();
    expect(chips[2]?.querySelector('.dot.ring')).not.toBeNull();
    expect(chips[3]?.querySelector('.dot.bad')).not.toBeNull();

    // Clicking an R-ID chip expands its requirement detail snippet inside the matrix card via ui/Markdown.
    await click(chips[0]);
    const reqDetail = must(matrix.querySelector('[data-req-detail="R-001"]'), 'R-001 detail');
    expect(reqDetail.querySelector('.ap-md strong')?.textContent).toBe('instant lock');

    // Per-question list (>=5 records dense) starts collapsed and expands inside card via ui/Markdown.
    const qCards = [...matrix.querySelectorAll('[data-matrix-question]')];
    expect(qCards).toHaveLength(5);
    expect(matrix.querySelector('[data-question-snippet="Q1"]')).toBeNull();

    const q1Toggle = must(
      qCards[0]?.querySelector('button.ap-cov-qtoggle'),
      'Q1 expand button',
    ) as HTMLButtonElement;
    expect(q1Toggle.getAttribute('aria-expanded')).toBe('false');
    await click(q1Toggle);
    expect(q1Toggle.getAttribute('aria-expanded')).toBe('true');

    const q1Snippet = must(matrix.querySelector('[data-question-snippet="Q1"]'), 'Q1 snippet');
    expect(q1Snippet.textContent).toContain('Who books courts first?');
    expect(q1Snippet.querySelector('.ap-md strong')?.textContent).toBe('mobile web');
    expect(q1Snippet.querySelector('.ap-md code')?.textContent).toBe('QR');

    // Live textarea edits in the interview update the expanded answer snippet immediately, keeping existing ids/actions intact.
    const q1Textarea = must(
      work.querySelector('[data-question="Q1"] textarea'),
      'Q1 textarea',
    ) as HTMLTextAreaElement;
    await typeTextarea(q1Textarea, 'Players and **coaches** via `PWA` pass.');
    expect(matrix.querySelector('[data-question-snippet="Q1"] .ap-md strong')?.textContent).toBe('coaches');
    expect(matrix.querySelector('[data-question-snippet="Q1"] .ap-md code')?.textContent).toBe('PWA');

    // Switching to Spec (?artifact=spec) removes plain "5 requirements" header text from .meta and upgrades dots to ok on Accept.
    const specTab = [...work.querySelectorAll('[role="tab"]')].find((t) => t.textContent === 'Spec');
    await click(specTab);
    const meta = must(work.querySelector('.meta[data-draft-state]'), '.meta row');
    expect(meta.textContent).not.toMatch(/\d+\s+requirements?\b/);

    const acceptBtn = [...work.querySelectorAll('button')].find(
      (b) => b.getAttribute('data-feature') === 'F432',
    );
    await click(acceptBtn);
    expect(work.querySelector('.meta')?.getAttribute('data-draft-state')).toBe('accepted');
    const r1AfterAccept = must(work.querySelector('[data-req-chip="R-001"]'), 'R-001 chip after accept');
    expect(r1AfterAccept.getAttribute('data-accept-status')).toBe('accepted');
    expect(r1AfterAccept.querySelector('.dot.ok')).not.toBeNull();
  });

  it('marks previously accepted R-IDs and questions removed in a newer draft as rejected and uses token-only dot classes', () => {
    const cov = parsePlanningCoverage({
      drafts: {
        spec: {
          text: '# Specification\n\n### R-01: Keep booking\nMembers book courts.\n',
          mtime: 2,
          size: 80,
        },
        interview: {
          text: '# Interview\n\n## Q1. Keep question?\nAnswer: Yes.\n',
          mtime: 2,
          size: 60,
        },
      },
      accepted: {
        spec: {
          artifact: 'spec',
          n: 1,
          content:
            '# Specification\n\n### R-01: Keep booking\nMembers book courts.\n\n### R-02: Dropped feature\nLegacy scope.\n',
        },
        interview: {
          artifact: 'interview',
          n: 1,
          content:
            '# Interview\n\n## Q1. Keep question?\nAnswer: Yes.\n\n## Q2. Dropped question?\nAnswer: Legacy.\n',
        },
      },
      edits: {},
    });

    expect(cov.requirements.map((r) => [r.id, r.status])).toEqual([
      ['R-01', 'accepted'],
      ['R-02', 'rejected'],
    ]);
    expect(cov.questions.map((q) => [q.id, q.status])).toEqual([
      ['Q1', 'accepted'],
      ['Q2', 'rejected'],
    ]);
    expect(cov.counts).toEqual({
      open: 0,
      answered: 0,
      accepted: 1,
      rejected: 1,
    });
  });
});
