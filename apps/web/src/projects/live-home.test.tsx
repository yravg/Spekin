// @vitest-environment jsdom
// S27 in live mode (card OD-A2): the engine's projects; the demo projects sit beside them (owner, 12 Dec 2026).
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { takeAutoSend } from '../data/chat';
import { stageTones, type LinkedFolder, type LinkedFolders, type LinkOutcome, type PickerState } from '../data/links';
import type { NameCandidate } from '@spekin/contracts';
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
    rename: vi.fn(async (id: string, name: string) => {
      state.live = state.live.map((x) => (x.id === id ? { ...x, name: name.trim() } : x));
    }),
    duplicate: vi.fn(async (p) => {
      const id = 'copy-' + p.id;
      state.live.unshift({
        id,
        name: p.name + ' (copy)',
        idea: p.idea,
        domain: p.domain,
        createdAt: Date.now(),
        stages,
        daysLeft: 0,
      });
      return id;
    }),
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

function fakeLinks(
  answer: (path: string, name: string) => Promise<LinkOutcome>,
  start: LinkedFolder[] = [],
  dialog: { picker?: PickerState; pick?: () => Promise<string | null>; names?: NameCandidate[] } = {},
) {
  const state = [...start];
  const links: LinkedFolders = {
    list: vi.fn(async () => [...state]),
    suggest: vi.fn(async () => dialog.names ?? []),
    picker: vi.fn(async () => dialog.picker ?? { available: false, reason: 'the folder dialog needs Spekin to run on a Mac' }),
    pick: vi.fn(dialog.pick ?? (async () => null)),
    link: vi.fn(async (path: string, name: string) => {
      const out = await answer(path, name);
      if (out.at === 'linked') state.push(out.folder);
      return out;
    }),
  };
  return links;
}
const noLinks = () => fakeLinks(async () => ({ at: 'nodata' }));

async function draw(projects: LiveProjects, view: 'home' | 'all' | 'first' = 'home', links: LinkedFolders = noLinks()) {
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<LiveProjectsHome initialView={view} projects={projects} links={links} />} />
          <Route path="/p/:project/:stage" element={<Where />} />
          <Route path="/l/:link" element={<Where />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await settle();
}

const text = () => container.textContent ?? '';
const all = (selector: string) => [...container.querySelectorAll<HTMLElement>(selector)];
const button = (label: string) => all('button').find((b) => b.textContent?.trim() === label || b.getAttribute('aria-label') === label)!;
const createBtn = () => all('button').find((b) => b.textContent?.trim().startsWith('Create project')) as HTMLButtonElement;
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
const cards = () => all('.int-card:not([data-demo]):not(.ap-link-card) .int-cn').map((c) => c.textContent);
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
    expect(all('.int-card .int-cm em')[0]!.textContent).toBe('0 of 8 ready · Not started');
    expect(ownText()).not.toMatch(NO_SAMPLE);
  });

  it('draws eight not-started dots for a project with no stages saved yet', async () => {
    await draw(fake({ live: [project('c', 'From the CLI', 1, { stages: [], domain: null, idea: '' })], deleted: [] }), 'all');
    expect(all('.int-card:not([data-demo]) .int-mk .dot.ring')).toHaveLength(8);
    expect(text()).toContain('0 of 8 ready');
  });

  it('starts with the five live domain choices (including Consumer booking) when there is no project, and creates one from the idea', async () => {
    const projects = fake({ live: [], deleted: [] });
    await draw(projects);
    expect(text()).toContain('Start your first project');
    expect(all('.int-sc b').map((b) => b.textContent)).toEqual([
      'Dashboard',
      'Engineering',
      'Project control',
      'Finance and stock',
      'Consumer booking',
    ]);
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

  it('creates a Consumer booking project when the booking domain chip is chosen', async () => {
    const projects = fake({ live: [project('a', 'Yard', 1)], deleted: [] });
    await draw(projects);
    await click(all('.int-chip').find((c) => c.textContent === 'Consumer booking'));
    await type('Court booking with hourly availability, 15-minute holds and instant payment.');
    await click(button('Start'));
    expect(all('.int-rc[aria-checked="true"]').map((b) => b.textContent)).toEqual([
      expect.stringContaining('Consumer booking'),
    ]);
    await click(createBtn());
    expect(projects.create).toHaveBeenCalledWith(
      'booking',
      'Court booking with hourly availability, 15-minute holds and instant payment.',
    );
    expect(container.querySelector('[data-where]')?.textContent).toBe('/p/made-1/planning');
  });

  it('one door (audit F-06): Start opens New project with the idea filled in; it creates there and opens Planning', async () => {
    sessionStorage.clear();
    const projects = fake({ live: [project('a', 'Yard', 1)], deleted: [] });
    await draw(projects);
    await click(all('.int-chip').find((c) => c.textContent === 'Finance and stock'));
    await type(IDEA);
    await click(button('Start'));
    expect(projects.create).not.toHaveBeenCalled();
    expect((all('textarea').at(-1) as HTMLTextAreaElement | undefined)?.value).toBe(IDEA);
    expect(all('.int-rc[aria-checked="true"]').map((b) => b.textContent)).toEqual([expect.stringContaining('Finance and stock')]);
    await click(createBtn());
    expect(projects.create).toHaveBeenCalledWith('finance', IDEA);
    expect(container.querySelector('[data-where]')?.textContent).toBe('/p/made-1/planning');
    // No design run is started behind the person's back.
    expect(takeAutoSend('made-1')).toBe(false);
  });

  it('no silent domain (audit F-06): Create waits until a domain is chosen', async () => {
    const projects = fake({ live: [project('a', 'Yard', 1)], deleted: [] });
    await draw(projects);
    await type(IDEA);
    await click(button('Start'));
    expect(all('.int-rc[aria-checked="true"]')).toHaveLength(0);
    expect(createBtn().disabled).toBe(true);
    expect(container.textContent).toContain('Choose what it is for first.');
    await click(all('.int-rc').find((c) => (c.textContent ?? '').includes('Project control'))!);
    expect(createBtn().disabled).toBe(false);
    await click(createBtn());
    expect(projects.create).toHaveBeenCalledWith('control', IDEA);
  });

  it('keeps the idea and says why when creating fails', async () => {
    const projects = fake({ live: [project('a', 'Yard', 1)], deleted: [] });
    projects.create = vi.fn(async () => Promise.reject(new Error('the engine is not answering')));
    await draw(projects);
    await type(IDEA);
    await click(button('Start'));
    await click(all('.int-rc')[0]!);
    await click(createBtn());
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('the engine is not answering');
    expect(container.querySelector('textarea')?.value).toBe(IDEA);
  });

  it.each(['home', 'all'] as const)('keeps every demo project beside your own on %s, and a demo opens its own project (owner, 13 Dec)', async (view) => {
    await draw(fake({ live: [project('p-9', 'Yard', 1)], deleted: [] }), view);
    expect(cards()).toEqual(['Yard']);
    expect(container.querySelector('[data-demos] .int-sh b')?.textContent).toBe('Demo projects');
    expect(demos()).toEqual(DEMO_NAMES);
    expect(all('[data-demos] .int-card .int-cm em')).toHaveLength(7);
    expect(container.querySelector('[data-demos] .int-card [aria-label^="Actions for"]')).toBeNull();
    await click(all('[data-demos] .int-card .int-cn')[1]!);
    expect(container.querySelector('[data-where]')?.textContent).toBe('/p/kenari-fleet/design');
  });

  // Bug 13 Dec 2026: every demo card opened Meranti Yard. Each card now opens its own id.
  it.each([
    [0, 'meranti-yard'],
    [1, 'kenari-fleet'],
    [2, 'bakau-permits'],
    [3, 'pelita-clinic'],
    [4, 'rawa-warehouse'],
    [5, 'tembaga-quote'],
    [6, 'sagu-field'],
  ] as const)('demo card %i opens /p/%s/design, not Meranti Yard', async (i, id) => {
    await draw(fake({ live: [], deleted: [] }), 'all');
    await click(all('[data-demos] .int-card .int-cn')[i]!);
    expect(container.querySelector('[data-where]')?.textContent).toBe('/p/' + id + '/design');
  });

  it('renames a project from its card menu, and refuses an empty name (audit F-15)', async () => {
    const projects = fake({ live: [project('p-9', 'A shift handover log for the', 1)], deleted: [] });
    await draw(projects, 'all');
    await click(container.querySelector('[aria-label="Actions for A shift handover log for the"]')!);
    await click(all('[role="menuitem"]').find((b) => b.textContent === 'Rename')!);
    const input = container.querySelector<HTMLInputElement>('[role="dialog"][aria-label="Rename project"] input')!;
    expect(input.value).toBe('A shift handover log for the');
    const set = async (v: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, v);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    await set('   ');
    await click(button('Save name'));
    expect(container.querySelector('[role="dialog"] [role="alert"]')?.textContent).toContain('A project needs a name.');
    expect(projects.rename).not.toHaveBeenCalled();
    await set('Shift handover log');
    await click(button('Save name'));
    expect(projects.rename).toHaveBeenCalledWith('p-9', 'Shift handover log');
    expect(container.querySelector('[aria-label="Rename project"]')).toBeNull();
    expect(cards()).toEqual(['Shift handover log']);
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

const MILE = '/Users/you/Developer/Milestonium';
const linkedAt = (id: string, name: string, path: string, currentStage: string, updatedAt: number, over: Partial<LinkedFolder> = {}): LinkedFolder => ({
  id,
  name,
  path,
  present: true,
  git: 'main · 0 uncommitted',
  currentStage,
  stages: stageTones(currentStage),
  updatedAt,
  lastPush: null,
  ...over,
});
const mile = linkedAt('milestonium', 'Milestonium', MILE, 'frontend', Date.UTC(2026, 11, 12), { lastPush: Date.UTC(2026, 11, 10) });
const field = (label: string) => container.querySelector<HTMLInputElement>('[role="dialog"] input[aria-label="' + label + '"]')!;
const fill = async (label: string, value: string) => {
  const box = field(label);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, value);
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const linkBtn = () => all('[role="dialog"] .int-mf .sp-btn.ink')[0]!;
const msg = () => container.querySelector('[role="dialog"] [data-link-state]');
const linkDialog = () => container.querySelector('[role="dialog"][aria-label="Link a folder"]');

describe('Link a folder (wireframe link-existing-folder.html, owner approved 12 Dec)', () => {
  it('opens from the rail and from All projects; Link waits for a path; Cancel and Escape close it', async () => {
    await draw(fake({ live: [project('p-9', 'Yard', 1)], deleted: [] }), 'all');
    expect(all('button').filter((b) => b.textContent === 'Link a folder')).toHaveLength(2);
    expect(text()).toContain('Linked folders');
    expect(container.querySelector('[data-link-empty]')?.textContent).toContain('No linked folders yet');
    await click(all('.int-rail button').find((b) => b.textContent === 'Link a folder'));
    expect(linkDialog()).not.toBeNull();
    expect(text()).toContain('Nothing is copied, cloned or moved.');
    expect((linkBtn() as HTMLButtonElement).disabled).toBe(true);
    await fill('Folder on this computer', MILE);
    expect((linkBtn() as HTMLButtonElement).disabled).toBe(false);
    expect(field('Name').placeholder).toBe('Milestonium');
    await click(button('Cancel'));
    expect(linkDialog()).toBeNull();
    await click(all('.int-ph button').find((b) => b.textContent === 'Link a folder'));
    expect(linkDialog()).not.toBeNull();
    await act(async () => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
    expect(linkDialog()).toBeNull();
  });

  it('links: Linking… while the server reads, then Linked with the counts, then Open project opens it (S59)', async () => {
    let finish!: (o: LinkOutcome) => void;
    const links = fakeLinks(() => new Promise((r) => (finish = r)));
    await draw(fake({ live: [project('p-9', 'Yard', 1)], deleted: [] }), 'home', links);
    await click(all('.int-rail button').find((b) => b.textContent === 'Link a folder'));
    await fill('Folder on this computer', MILE);
    await click(linkBtn());
    expect(links.link).toHaveBeenCalledWith(MILE, '');
    expect(linkBtn().textContent).toBe('Linking…');
    expect((linkBtn() as HTMLButtonElement).disabled).toBe(true);
    expect(msg()?.getAttribute('data-link-state')).toBe('linking');
    await act(async () => finish({ at: 'linked', folder: mile, files: 214, taskLists: 2, hosting: 'not set', isRepo: true }));
    await settle();
    expect(msg()?.textContent).toBe('Linked. Milestonium: 214 files sorted into the eight stages, 2 task lists, hosting: not set.');
    expect(linkBtn().textContent).toBe('Open project');
    await click(linkBtn());
    expect(container.querySelector('[data-where]')?.textContent).toBe('/l/milestonium');
  });

  it.each([
    [{ at: 'notfound', path: MILE + 'x' } as LinkOutcome, 'notfound', 'Folder not found. ' + MILE + 'x is not a folder on this computer. Check the path and try again.'],
    [
      { at: 'taken', id: 'milestonium', existing: '/Users/you/Old/Milestonium' } as LinkOutcome,
      'taken',
      'Already linked. The name milestonium already links to /Users/you/Old/Milestonium. Open that link, or Relink it to this folder.',
    ],
    [{ at: 'nodata' } as LinkOutcome, 'nodata', 'Linking is off. Spekin has no data folder (SPEKIN_DATA). Start it with npm run app.'],
    [
      { at: 'linked', folder: { ...mile, git: 'No git' }, files: 3, taskLists: 0, hosting: 'not set', isRepo: false } as LinkOutcome,
      'nogit',
      'Linked, without git. This folder is not a git repository, so Releases, Commit and Push stay off. Everything else works.',
    ],
    [{ at: 'failed', detail: 'Failed to fetch' } as LinkOutcome, 'failed', 'The folder was not linked. Failed to fetch'],
  ])('shows the server answer %#, keeping what was typed', async (answer, state, words) => {
    await draw(fake({ live: [], deleted: [] }), 'all', fakeLinks(async () => answer));
    await click(all('.int-ph button').find((b) => b.textContent === 'Link a folder'));
    await fill('Folder on this computer', MILE);
    await click(linkBtn());
    expect(msg()?.getAttribute('data-link-state')).toBe(state);
    expect(msg()?.textContent).toBe(words);
    expect(field('Folder on this computer').value).toBe(MILE);
    expect(field('Folder on this computer').closest('.int-fi')?.classList.contains('ap-link-err')).toBe(state === 'notfound');
    expect(linkBtn().textContent).toBe(state === 'nogit' ? 'Open project' : 'Link');
  });

  it('lists linked folders on All projects, and says when a folder is gone', async () => {
    const gone = linkedAt('old', 'Old', '/x/Old', 'planning', 5, { present: false, git: '' });
    await draw(fake({ live: [], deleted: [] }), 'all', fakeLinks(async () => ({ at: 'nodata' }), [mile, gone]));
    expect(all('[data-linked] [data-link]').map((c) => c.getAttribute('data-link'))).toEqual(['milestonium', 'old']);
    expect(container.querySelector('[data-link="old"]')?.textContent).toContain('Folder not found');
  });
});

describe('Linked cards, Recent and the folder dialog (owner feedback, 12 Dec)', () => {
  it('draws a linked card like a project card: stage dots, n of 8 ready, time and owner; thumb and name open S59', async () => {
    await draw(fake({ live: [], deleted: [] }), 'all', fakeLinks(async () => ({ at: 'nodata' }), [mile]));
    const card = container.querySelector('[data-linked] [data-link="milestonium"]')!;
    expect(card.getAttribute('data-stage')).toBe('frontend');
    expect([...card.querySelectorAll('.int-mk .dot')].map((d) => d.className)).toEqual([
      'dot ok', 'dot ok', 'dot ok', 'dot half', 'dot ring', 'dot ring', 'dot ring', 'dot ring',
    ]);
    expect(card.querySelector('.int-cm em')?.textContent).toBe('3 of 8 ready · Frontend in progress');
    expect(card.querySelector('.int-mk')?.getAttribute('aria-label')).toContain('Frontend in progress');
    expect(card.querySelector('.int-cf')?.textContent).toBe('Pushed 10 Dec 2026YYou');
    expect(card.querySelector('.int-th')?.getAttribute('data-later')).toBeNull();
    await click(card.querySelector('.int-cn') ?? undefined);
    expect(container.querySelector('[data-where]')?.textContent).toBe('/l/milestonium');
  });

  it('lists linked folders in Recent with your projects, newest first; a linked one opens S59', async () => {
    const older = linkedAt('notes', 'Notes', '/x/Notes', 'planning', 1_000);
    const links = fakeLinks(async () => ({ at: 'nodata' }), [mile, older]);
    await draw(fake({ live: [project('p-9', 'Yard', Date.UTC(2026, 11, 11))], deleted: [] }), 'home', links);
    expect(all('.int-rail .int-rp').map((b) => b.textContent)).toEqual(['Milestonium', 'Yard', 'Notes']);
    const rec = container.querySelector<HTMLButtonElement>('[data-link-recent="milestonium"]')!;
    expect(rec.querySelector('.dot')?.className).toBe('dot half');
    await click(rec);
    expect(container.querySelector('[data-where]')?.textContent).toBe('/l/milestonium');
  });

  it('chooses the folder in Finder and suggests the name from the project', async () => {
    const names: NameCandidate[] = [
      { name: 'yravgMilestone', source: 'git remote' },
      { name: 'Milestonium', source: 'folder' },
    ];
    const links = fakeLinks(async () => ({ at: 'nodata' }), [], { picker: { available: true }, pick: async () => MILE, names });
    await draw(fake({ live: [], deleted: [] }), 'all', links);
    await click(all('.int-ph button').find((b) => b.textContent === 'Link a folder'));
    await settle();
    const choose = button('Choose in Finder…') as HTMLButtonElement;
    expect(choose.disabled).toBe(false);
    await click(choose);
    await settle();
    expect(links.pick).toHaveBeenCalledTimes(1);
    expect(field('Folder on this computer').value).toBe(MILE);
    await act(async () => void (await new Promise((r) => setTimeout(r, 300))));
    expect(links.suggest).toHaveBeenCalledWith(MILE);
    expect(field('Name').value).toBe('yravgMilestone');
    const chips = all('[data-name-suggestions] .int-chip');
    expect(chips.map((c) => c.textContent)).toEqual(['yravgMilestonegit remote', 'Milestoniumfolder']);
    await click(chips[1]);
    expect(field('Name').value).toBe('Milestonium');
    expect(chips[1]?.getAttribute('aria-pressed')).toBe('true');
  });

  it('says plainly when Finder cannot open, and keeps paste-a-path', async () => {
    await draw(fake({ live: [], deleted: [] }), 'all', fakeLinks(async () => ({ at: 'nodata' })));
    await click(all('.int-ph button').find((b) => b.textContent === 'Link a folder'));
    await settle();
    const off = container.querySelector<HTMLButtonElement>('[data-picker="off"]')!;
    expect(off.disabled).toBe(true);
    expect(container.querySelector('[data-picker-note]')?.textContent).toBe(
      'Choose in Finder is not available: the folder dialog needs Spekin to run on a Mac. Paste the path instead.',
    );
    await fill('Folder on this computer', MILE);
    expect((linkBtn() as HTMLButtonElement).disabled).toBe(false);
  });

  it('includes Demo projects in search results (e.g. searching "Meranti") without a duplicate unfiltered strip', async () => {
    await draw(fake({ live: [project('p1', 'Yard Tracker', 1000)], deleted: [] }), 'home');
    const search = container.querySelector<HTMLInputElement>('input[aria-label="Search projects"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'Meranti');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(container.textContent).toContain('Matching projects (1)');
    expect(container.querySelector('[data-recent-grid]')?.textContent).toContain('Meranti Yard');
    expect(container.querySelector('[data-demos]')).toBeNull();
  });

  it('duplicates a native project from the card menu', async () => {
    const p = fake({ live: [project('p1', 'Steel Board', 1000)], deleted: [] });
    await draw(p, 'home');
    await click(container.querySelector('button[aria-label="Actions for Steel Board"]')!);
    const dup = all('[role="menuitem"]').find((b) => b.textContent === 'Duplicate');
    expect(dup).toBeTruthy();
    await click(dup!);
    expect(p.duplicate).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('Steel Board (copy)');
  });
});
