// @vitest-environment jsdom
// S04 to S07 for a real project (card OD-A7): the artifacts a run wrote, their draft state, and a
// person's Accept. Nothing comes from the sample.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LiveProject, LiveProjects } from '../data/live';
import type { OdClient } from '../data/od';
import { LiveProjectShell } from '../shell/LiveProjectShell';
import { FOUR, planningWith, settle, stages } from './fakes.testutil';
import { isPlanningPrompt, startPrompt } from './live-prompts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const idea = 'Track steel tonnage against budget for every package.';
const yard: LiveProject = { id: 'p-1', name: 'Steel tonnage', idea, domain: 'control', createdAt: 1, stages: stages(), daysLeft: 0, tracked: true };
const projects: LiveProjects = {
  list: vi.fn(),
  create: vi.fn(),
  rename: vi.fn(),
  remove: vi.fn(),
  restore: vi.fn(),
  open: vi.fn(async () => ({ state: 'ready' as const, project: yard, usage: null })),
};
const engine: OdClient = {
  health: async () => ({ ok: true, version: '0.27.3' }),
  version: async () => ({ version: '0.27.3', channel: 'development', packaged: false, platform: 'darwin', arch: 'arm64' }),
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

let at = '';
function Where() {
  const location = useLocation();
  at = location.pathname + location.search;
  return null;
}
const wait = () => act(settle);
async function draw(path: string, made: ReturnType<typeof planningWith>) {
  const page = <LiveProjectShell projects={projects} engine={engine} chats={() => made.chat.chat} plannings={() => made.planning} />;
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <Where />
        <Routes>
          <Route path="/p/:project/:stage" element={page} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await wait();
}
const text = () => container.textContent ?? '';
const work = () => container.querySelector('section.sp-main')!;
const button = (label: string) => [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
const click = async (el: Element | null | undefined) => {
  expect(el).toBeTruthy();
  await act(async () => void (el as HTMLElement).click());
  await wait();
};
const stageWords = () => [...container.querySelectorAll('button.sp-stage .ss')].map((e) => e.textContent);
const type = async (el: HTMLTextAreaElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

describe('live planning screens (OD-A7)', () => {
  it('offers Start planning where nothing is written, and sends the planning prompt', async () => {
    const made = planningWith();
    await draw('/p/p-1/planning', made);
    expect(container.querySelector('[data-screen="S65"]')).not.toBeNull();
    expect(work().getAttribute('data-screen')).toBe('S04');
    expect(work().querySelector('.ap-live-quote')?.textContent).toBe(idea);
    expect(text()).not.toContain('Nothing here yet');
    await click(button('Start planning'));
    expect(made.chat.sent).toEqual([startPrompt({ idea, domain: 'Project control' })]);
  });

  it('offers Start planning on the empty Specification stage too', async () => {
    const made = planningWith();
    // Aside review (14 Dec): the stage bar opens Specification in the shared stage view (S66); the spec
    // document, with Start planning, is its older view at ?artifact=spec.
    await draw('/p/p-1/spec?artifact=spec', made);
    expect(work().getAttribute('data-screen')).toBe('S07');
    expect(button('Start planning')).toBeTruthy();
  });

  it('opens Specification from the stage bar in the shared stage view, the spec document as a tab', async () => {
    await draw('/p/p-1/spec', planningWith());
    expect(document.querySelector('[data-source="native"]')?.getAttribute('data-screen')).toBe('S66');
    expect([...document.querySelectorAll('.spk-older-tab')].map((t) => t.textContent)).toEqual(['Spec']);
  });

  it('shows the four artifacts as drafts, each on its screen, and the stage bar follows', async () => {
    const made = planningWith(FOUR);
    await draw('/p/p-1/planning', made);
    expect(stageWords()[0]).toBe('Ready for review');
    expect(work().textContent).toContain('Who is it for?');
    expect((work().querySelector('textarea') as HTMLTextAreaElement).value).toBe('The planner.');
    expect(work().textContent).toContain('One yard.');
    expect(work().querySelector('[data-draft-state]')?.getAttribute('data-draft-state')).toBe('draft');

    const tab = (name: string) => [...work().querySelectorAll('[role="tab"]')].find((t) => t.textContent === name);
    await click(tab('Decision log'));
    expect(at).toBe('/p/p-1/planning?artifact=decisions');
    expect(work().getAttribute('data-screen')).toBe('S05');
    expect(work().textContent).toContain('D-001: Weekly');
    await click(tab('Pitch'));
    expect(work().getAttribute('data-screen')).toBe('S06');
    expect(work().textContent).toContain('One page of tonnage.');
    await click(tab('Spec'));
    expect(at).toBe('/p/p-1/spec?artifact=spec');
    expect(work().getAttribute('data-screen')).toBe('S07');
    expect(work().querySelector('[data-req="R-001"]')).not.toBeNull();
    expect(text()).not.toMatch(/Meranti|Variance|\bRina\b/);
  });

  it('accepts a draft only through the button', async () => {
    const made = planningWith(FOUR);
    await draw('/p/p-1/planning?artifact=pitch', made);
    expect(made.server.accepted).toEqual([]);
    await click(button('Accept draft'));
    expect(made.server.accepted).toEqual([{ artifact: 'pitch', n: 1, content: FOUR['pitch.md'] }]);
    expect(work().querySelector('[data-draft-state]')?.getAttribute('data-draft-state')).toBe('accepted');
    expect(work().textContent).toContain('Accepted r1');
    expect(button('Accept draft')).toBeUndefined();
  });

  it('re-runs with an edited answer, and does not accept a draft with unsent edits', async () => {
    const made = planningWith(FOUR);
    await draw('/p/p-1/planning', made);
    const update = () => [...work().querySelectorAll('button')].find((b) => b.textContent?.startsWith('Update planning'));
    expect(update()!.disabled).toBe(true);
    await type(work().querySelector('textarea')!, 'The yard manager.');
    expect(update()!.textContent).toBe('Update planning (1 changed answer)');
    expect(button('Accept draft')!.disabled).toBe(true);
    await click(update());
    expect(made.chat.sent).toHaveLength(1);
    expect(isPlanningPrompt(made.chat.sent[0]!)).toBe(true);
    expect(made.chat.sent[0]).toContain('- Q1: The yard manager.');
  });

  it('does not claim to be planning during a design run, and waits to start', async () => {
    const made = planningWith();
    await draw('/p/p-1/planning', made);
    await act(async () =>
      made.chat.change({
        turns: [{ id: 'u', role: 'user', text: 'Draw a screen', steps: [] }],
        run: { phase: 'working', runId: 'r', startedAt: Date.now(), step: '', agentName: 'Claude Code', tokens: 0 },
      }),
    );
    await wait();
    expect(work().textContent).not.toContain('is writing');
    expect(button('Start planning')!.disabled).toBe(true);
    expect(stageWords()[0]).toBe('Not started');
  });

  it('shows the run in a planning chat, by what was asked, and stops it', async () => {
    const made = planningWith();
    const stop = vi.spyOn(made.chat.chat, 'stop');
    await draw('/p/p-1/planning', made);
    await act(async () =>
      made.chat.change({
        turns: [
          { id: 'u', role: 'user', text: startPrompt({ idea, domain: null }), steps: [] },
          { id: 'a', role: 'assistant', text: 'Writing the interview.', steps: ['Write interview.md'], status: 'running', agentName: 'Claude Code' },
        ],
        run: { phase: 'working', runId: 'r', startedAt: Date.now(), step: 'Write interview.md', agentName: 'Claude Code', tokens: 0 },
      }),
    );
    await wait();
    const chat = container.querySelector('aside.sp-chat')!;
    expect(chat.querySelector('.sp-ub')?.textContent).toBe('Start planning');
    expect(chat.textContent).toContain('Writing the interview.');
    expect(chat.textContent).toContain('Write interview.md');
    expect(stageWords()[0]).toBe('In progress');
    expect(work().textContent).toContain('is writing');
    await click(chat.querySelector('[aria-label="Stop run"]'));
    expect(stop).toHaveBeenCalled();
  });
});
