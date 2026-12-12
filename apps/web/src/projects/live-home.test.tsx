// @vitest-environment jsdom
// S27 in live mode (card OD-A2): the engine's projects; the demo projects sit beside them (owner, 12 Dec 2026).
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { takeAutoSend } from '../data/chat';
import type { LiveList, LiveProject, LiveProjects } from '../data/live';
import { LiveProjectsHome } from './LiveProjectsHome';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const IDEA = 'Track steel tonnage against budget for every package.';
const NAMES = ['Planning', 'Specification', 'Design', 'Frontend', 'Backend', 'Integration', 'Testing', 'Deployment'];
const stages = NAMES.map((name, i) => ({ id: 'planning' as const, n: '0' + (i + 1), name, st: 'ring' as const, text: 'Not started' }));
const project = (id: string, name: string, createdAt: number, over: Partial<LiveProject> = {}): LiveProject => ({
  id,
  name,
  idea: IDEA,
  domain: 'control',
  createdAt,
  stages,
  daysLeft: 0,
  ...over,
});

function fake(start: LiveList) {
  const state: LiveList = { live: [...start.live], deleted: [...start.deleted] };
  const projects: LiveProjects = {
    list: vi.fn(async () => ({ live: [...state.live], deleted: [...state.deleted] })),
    create: vi.fn(async () => 'made-1'),
    open: vi.fn(async () => ({ state: 'missing' as const })),
    remove: vi.fn(async ({ id }) => {
      const p = state.live.find((x) => x.id === id)!;
      state.live = state.live.filter((x) => x.id !== id);
      state.deleted.push({ ...p, daysLeft: 30 });
    }),
    restore: vi.fn(async (id) => {
      const p = state.deleted.find((x) => x.id === id)!;
      state.deleted = state.deleted.filter((x) => x.id !== id);
      state.live.push({ ...p, daysLeft: 0 });
    }),
  };
  return projects;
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
});

function Where() {
  const at = useLocation();
  return <p data-where>{at.pathname}</p>;
}

const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));

async function draw(projects: LiveProjects, view: 'home' | 'all' | 'first' = 'home') {
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<LiveProjectsHome initialView={view} projects={projects} />} />
          <Route path="/p/:project/:stage" element={<Where />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await settle();
}

const text = () => container.textContent ?? '';
const all = (selector: string) => [...container.querySelectorAll<HTMLElement>(selector)];
const button = (label: string) => all('button').find((b) => b.textContent?.trim() === label || b.getAttribute('aria-label') === label)!;
const click = async (el: Element | undefined) => {
  expect(el).toBeTruthy();
  await act(async () => void (el as HTMLElement).click());
  await settle();
};
const type = async (value: string) => {
  const box = container.querySelector('textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, value);
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const cards = () => all('.int-card:not([data-demo]) .int-cn').map((c) => c.textContent);
// The name only: a Viewer card adds its pill after the name.
const demos = () => all('[data-demos] .int-card[data-demo] .int-cn').map((c) => c.firstChild?.textContent);
const ownText = () => {
  const copy = container.cloneNode(true) as HTMLElement;
  copy.querySelector('[data-demos]')?.remove();
  return copy.textContent ?? '';
};
const DEMO_NAMES = ['Meranti Yard', 'Kenari Fleet', 'Bakau Permits', 'Pelita Clinic', 'Rawa Warehouse', 'Tembaga Quote', 'Sagu Field Notes'];
const NO_SAMPLE = /Meranti|Kenari|Bakau|Rina|Saved 12|of 5,000 cr/;

describe('S27 Projects home, live (OD-A2)', () => {
  it("lists the engine's projects in order with their stage dots and no sample data", async () => {
    await draw(fake({ live: [project('b', 'Newer yard', 20), project('a', 'Older yard', 10)], deleted: [] }), 'all');
    expect(container.querySelector('[data-screen="S27"]')).not.toBeNull();
    expect(cards()).toEqual(['Newer yard', 'Older yard']);
    expect(text()).toContain('2 projects, newest first');
    const marks = all('.int-card .int-mk');
    expect(marks[0]!.getAttribute('aria-label')).toBe('Stages: ' + NAMES.map((n) => n + ' not started').join(', '));
    expect(marks[0]!.querySelectorAll('.dot.ring')).toHaveLength(8);
    expect(all('.int-card .int-cm em')[0]!.textContent).toBe('0 of 8 ready');
    expect(ownText()).not.toMatch(NO_SAMPLE);
  });

  it('draws eight not-started dots for a project with no stages saved yet', async () => {
    await draw(fake({ live: [project('c', 'From the CLI', 1, { stages: [], domain: null, idea: '' })], deleted: [] }), 'all');
    expect(all('.int-card:not([data-demo]) .int-mk .dot.ring')).toHaveLength(8);
    expect(text()).toContain('0 of 8 ready');
  });

  it('starts with the four domain choices when there is no project, and creates one from the idea', async () => {
    const projects = fake({ live: [], deleted: [] });
    await draw(projects);
    expect(text()).toContain('Start your first project');
    expect(all('.int-sc b').map((b) => b.textContent)).toEqual(['Dashboard', 'Engineering', 'Project control', 'Finance and stock']);
    expect(ownText()).not.toMatch(NO_SAMPLE);
    expect(demos()).toEqual(DEMO_NAMES);

    await click(all('.int-sc')[0]);
    expect(container.querySelector('[role="dialog"][aria-label="New project"]')).not.toBeNull();
    expect(container.querySelector('[role="radio"][aria-checked="true"] b')?.textContent).toBe('Dashboard');
    const create = () => all('.int-mf button').find((b) => b.textContent?.includes('Create project')) as HTMLButtonElement;
    expect(create().disabled).toBe(true);
    await type('too short');
    expect(create().disabled).toBe(true);
    await type(IDEA);
    expect(create().disabled).toBe(false);
    await click(create());
    expect(projects.create).toHaveBeenCalledWith('dashboard', IDEA);
    expect(container.querySelector('[data-where]')?.textContent).toBe('/p/made-1/planning');
    // The dialog creates only: "Creating it costs no credits".
    expect(takeAutoSend('made-1')).toBe(false);
  });

  it('creates from the composer on Home with the chosen domain and starts its design run', async () => {
    sessionStorage.clear();
    const projects = fake({ live: [project('a', 'Yard', 1)], deleted: [] });
    await draw(projects);
    await click(all('.int-chip').find((c) => c.textContent === 'Finance and stock'));
    await type(IDEA);
    await click(button('Start'));
    expect(projects.create).toHaveBeenCalledWith('finance', IDEA);
    expect(container.querySelector('[data-where]')?.textContent).toBe('/p/made-1/design');
    // As OpenDesign's Home: the project screen sends the request, once.
    expect(takeAutoSend('made-1')).toBe(true);
    expect(takeAutoSend('made-1')).toBe(false);
  });

  it('keeps the idea and says why when creating fails', async () => {
    const projects = fake({ live: [project('a', 'Yard', 1)], deleted: [] });
    projects.create = vi.fn(async () => Promise.reject(new Error('the engine is not answering')));
    await draw(projects);
    await type(IDEA);
    await click(button('Start'));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('the engine is not answering');
    expect(container.querySelector('textarea')?.value).toBe(IDEA);
  });

  it.each(['home', 'all'] as const)('keeps every demo project beside your own on %s, and a demo opens the sample (owner, 12 Dec)', async (view) => {
    await draw(fake({ live: [project('p-9', 'Yard', 1)], deleted: [] }), view);
    expect(cards()).toEqual(['Yard']);
    expect(container.querySelector('[data-demos] .int-sh b')?.textContent).toBe('Demo projects');
    expect(demos()).toEqual(DEMO_NAMES);
    expect(all('[data-demos] .int-card .int-cm em')).toHaveLength(7);
    expect(container.querySelector('[data-demos] .int-card [aria-label^="Actions for"]')).toBeNull();
    await click(all('[data-demos] .int-card .int-cn')[1]!);
    expect(container.querySelector('[data-where]')?.textContent).toBe('/p/meranti-yard/design');
  });

  it('opens a project at its planning stage', async () => {
    await draw(fake({ live: [project('p-9', 'Yard', 1)], deleted: [] }), 'all');
    await click(container.querySelector('.int-card .int-cn')!);
    expect(container.querySelector('[data-where]')?.textContent).toBe('/p/p-9/planning');
  });

  it('deletes from the card menu and restores from Recently deleted', async () => {
    const projects = fake({ live: [project('a', 'Yard costs', 1)], deleted: [] });
    await draw(projects, 'all');
    await click(button('Actions for Yard costs'));
    await click(all('[role="menu"] button').find((b) => b.textContent === 'Delete'));
    expect(projects.remove).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }));
    expect(cards()).toEqual([]);
    expect(text()).toContain('0 projects');

    await click(all('.int-rfoot button')[0]);
    expect(text()).toContain('Recently deleted');
    expect(cards()).toEqual(['Yard costs']);
    expect(text()).toContain('30 days left');
    await click(button('Restore'));
    expect(projects.restore).toHaveBeenCalledWith('a');
    expect(cards()).toEqual([]);
    await click(all('.int-nav').find((n) => n.textContent?.startsWith('Projects')));
    expect(cards()).toEqual(['Yard costs']);
  });

  it('says so and offers Try again when the projects cannot be read', async () => {
    const projects = fake({ live: [project('a', 'Yard', 1)], deleted: [] });
    const list = projects.list;
    let fail = true;
    projects.list = vi.fn(async () => (fail ? Promise.reject(new Error('cannot reach the API')) : list()));
    await draw(projects);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('cannot reach the API');
    expect(text()).not.toContain('Start your first project');
    fail = false;
    await click(button('Try again'));
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(text()).toContain('Yard');
  });
});
