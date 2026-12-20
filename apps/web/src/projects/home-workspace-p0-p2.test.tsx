// @vitest-environment jsdom
// Item 105: Unit & integration tests for all 9 P0/P1/P2 Home & Workspace items (S78, S79).
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LinkedFolder, LinkedFolders } from '../data/links';
import type { LiveList, LiveProject, LiveProjects } from '../data/live';
import { sampleSettings } from '../data/settings';
import { WorkspaceSettingsScreen } from '../settings/WorkspaceSettingsScreen';
import { LiveProjectsHome } from './LiveProjectsHome';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NAMES = ['Planning', 'Specification', 'Design', 'Frontend', 'Backend', 'Integration', 'Testing', 'Deployment'];
const makeStages = (tones: ('ok' | 'half' | 'ring' | 'warn' | 'bad')[]) =>
  NAMES.map((name, i) => ({ id: 'planning' as const, n: '0' + (i + 1), name, st: tones[i] ?? ('ring' as const), text: '' }));

const makeProject = (id: string, name: string, createdAt: number, over: Partial<LiveProject> = {}): LiveProject => ({
  id,
  name,
  idea: 'Track project milestones and deliverables.',
  domain: 'control',
  createdAt,
  stages: makeStages(['ring', 'ring', 'ring', 'ring', 'ring', 'ring', 'ring', 'ring']),
  daysLeft: 0,
  tracked: true,
  ...over,
});

const makeLink = (id: string, name: string, path: string, updatedAt: number, over: Partial<LinkedFolder> = {}): LinkedFolder => ({
  id,
  name,
  path,
  present: true,
  git: 'main · 0 uncommitted',
  currentStage: 'design',
  stages: ['ok', 'ok', 'half', 'ring', 'ring', 'ring', 'ring', 'ring'],
  updatedAt,
  lastPush: null,
  ...over,
});

function fakeProjects(start: LiveList): LiveProjects {
  const state: LiveList = { live: [...start.live], deleted: [...start.deleted] };
  return {
    list: vi.fn(async () => ({ live: [...state.live], deleted: [...state.deleted] })),
    create: vi.fn(async () => 'created-1'),
    open: vi.fn(async () => ({ state: 'missing' as const })),
    remove: vi.fn(async () => undefined),
    restore: vi.fn(async () => undefined),
    rename: vi.fn(async () => undefined),
  };
}

function fakeLinks(start: LinkedFolder[]): LinkedFolders {
  const state = [...start];
  return {
    list: vi.fn(async () => [...state]),
    link: vi.fn(async () => ({ at: 'nodata' as const })),
    suggest: vi.fn(async () => []),
    picker: vi.fn(async () => ({ available: false as const, reason: 'test' })),
    pick: vi.fn(async () => null),
    unlink: vi.fn(async (id: string) => {
      const idx = state.findIndex((f) => f.id === id);
      if (idx >= 0) state.splice(idx, 1);
    }),
    relink: vi.fn(async (id: string, nextPath: string) => {
      const f = state.find((x) => x.id === id);
      if (f) {
        f.path = nextPath;
        f.present = true;
      }
    }),
  };
}

function Where() {
  const at = useLocation();
  return <p data-where="">{at.pathname}</p>;
}

let container: HTMLDivElement;
let root: Root;
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

async function renderHome(projects: LiveProjects, links: LinkedFolders) {
  const settingsClient = sampleSettings();
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<LiveProjectsHome projects={projects} links={links} />} />
          <Route path="/settings" element={<WorkspaceSettingsScreen client={settingsClient} />} />
          <Route path="/p/:project/:stage" element={<Where />} />
          <Route path="/l/:link" element={<Where />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await settle();
}

describe('Item 105: Home & Workspace P0-P2', () => {
  it('P0.1/P0.2/P0.3: unifies Recent projects grid with sidebar, clarifies dots + tooltips, and brands header S Spekin', async () => {
    const spekin = makeProject('spekin', 'Spekin', 2000, {
      stages: makeStages(['ring', 'ring', 'half', 'ring', 'ring', 'ring', 'ring', 'ring']),
    });
    const hatchpos = makeProject('hatchpos', 'HatchPOS', 1000, { idea: '', domain: null });
    const milestonium = makeLink('milestonium', 'Milestonium', '/Users/sample/milestonium', 3000);

    await renderHome(fakeProjects({ live: [spekin, hatchpos], deleted: [] }), fakeLinks([milestonium]));

    // P0.3: Top-left header reads Spekin (not duplicate Projects)
    expect(container.querySelector('.sp-top .int-crumb')?.textContent).toBe('Spekin');

    // P0.1: Sidebar Recent and main Recent projects grid match in exact newest-first order
    const sidebarNames = [...container.querySelectorAll('.int-rp span')].map((el) => el.textContent);
    expect(sidebarNames).toEqual(['Milestonium', 'Spekin', 'HatchPOS']);

    const gridCards = [...container.querySelectorAll('[data-recent-grid] .int-card .int-cn')].map((el) => el.textContent?.replace('linked', '').trim());
    expect(gridCards).toEqual(['Milestonium', 'Spekin', 'HatchPOS']);

    // P0.2: Spekin card reconciles orange 3rd dot with readiness summary and tooltips
    const spekinCard = container.querySelector('[data-project="spekin"]')!;
    expect(spekinCard.querySelector('.int-cm em')?.textContent).toBe('0 of 8 ready · Design in progress');
    const dots = [...spekinCard.querySelectorAll('.int-mk .dot')];
    expect(dots).toHaveLength(8);
    expect(dots[2]!.getAttribute('data-tip')).toBe('Design — In progress');
    expect(dots[2]!.getAttribute('tabindex')).toBe('0');

    // P2.8: Empty-state HatchPOS card has direct primary Continue setup button
    const emptyCard = container.querySelector('[data-project="hatchpos"]')!;
    const resumeBtn = [...emptyCard.querySelectorAll('button')].find((b) => b.textContent === 'Continue setup');
    expect(resumeBtn).toBeTruthy();
  });

  it('P1.5: filters projects by search query, Cmd/Ctrl+K shortcut, and status filter', async () => {
    const spekin = makeProject('spekin', 'Spekin', 2000, {
      domain: 'engineering',
      stages: makeStages(['ring', 'ring', 'half', 'ring', 'ring', 'ring', 'ring', 'ring']),
    });
    const hatchpos = makeProject('hatchpos', 'HatchPOS', 1000, { domain: 'finance' });
    const milestonium = makeLink('milestonium', 'Milestonium', '/Users/sample/milestonium', 3000);

    await renderHome(fakeProjects({ live: [spekin, hatchpos], deleted: [] }), fakeLinks([milestonium]));

    const search = container.querySelector<HTMLInputElement>('input[aria-label="Search projects"]')!;
    expect(search).toBeTruthy();

    // Cmd/Ctrl+K focuses search input
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true, cancelable: true }));
    });
    expect(document.activeElement).toBe(search);

    // Filter by query
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(search, 'Milestonium');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const matched = [...container.querySelectorAll('[data-recent-grid] .int-card')];
    expect(matched).toHaveLength(1);
    expect(matched[0]!.getAttribute('data-link')).toBe('milestonium');

    // Clear filters
    const clearBtn = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Clear filters')!;
    await act(async () => clearBtn.click());
    expect(container.querySelectorAll('[data-recent-grid] .int-card')).toHaveLength(3);
  });

  it('P1.6: displays linked folder status in sidebar footer and missing-folder Relink/Unlink warning', async () => {
    const missing = makeLink('old-repo', 'Old Repo', '/Users/sample/missing-repo', 3000, { present: false });
    const links = fakeLinks([missing]);
    await renderHome(fakeProjects({ live: [makeProject('p1', 'Alpha', 1000)], deleted: [] }), links);

    const status = container.querySelector('[data-linked-status]')!;
    expect(status.getAttribute('data-linked-status')).toBe('missing');
    expect(status.textContent).toContain('Folder missing');
    expect(container.querySelector('[data-missing-link-banner]')?.textContent).toContain('/Users/sample/missing-repo');

    // Unlink missing folder directly from warning banner
    const unlinkBtn = [...container.querySelectorAll<HTMLButtonElement>('[data-missing-link-banner] button')].find((b) => b.textContent === 'Unlink')!;
    await act(async () => unlinkBtn.click());
    await settle();
    expect(links.unlink).toHaveBeenCalledWith('old-repo');
    expect(container.querySelector('[data-missing-link-banner]')).toBeNull();
  });

  it('P1.7 & P2.9: Start-from chip highlights & pre-fills starter prompt; attachments show chips and pass through submit', async () => {
    const projects = fakeProjects({ live: [makeProject('p1', 'Alpha', 1000)], deleted: [] });
    await renderHome(projects, fakeLinks([]));

    // Click Project control chip -> highlighted + pre-fills starter prompt
    const controlChip = [...container.querySelectorAll<HTMLButtonElement>('.int-chips .int-chip')].find((b) => b.textContent?.includes('Project control'))!;
    await act(async () => controlChip.click());
    expect(controlChip.getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('[data-selected-domain="control"]')).toBeTruthy();

    const ta = container.querySelector<HTMLTextAreaElement>('textarea.ap-live-idea')!;
    expect(ta.value).toContain('project control workspace');

    // Attach a Markdown PRD file
    const fileInput = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const mdFile = new File(['# Spec\nTrack offshore steel'], 'spec.md', { type: 'text/markdown' });
    Object.defineProperty(fileInput, 'files', { value: [mdFile], configurable: true });
    await act(async () => {
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await settle();
    expect(container.querySelector('.int-att-list')?.textContent).toContain('spec.md');

    // Submit -> opens New project dialog -> Create project passes combined idea with attachment context
    const sendBtn = container.querySelector<HTMLButtonElement>('.sp-send')!;
    expect(sendBtn.disabled).toBe(false);
    await act(async () => sendBtn.click());

    const createBtn = [...container.querySelectorAll<HTMLButtonElement>('.int-mod .int-mf button')].find((b) => b.textContent?.includes('Create project'))!;
    await act(async () => createBtn.click());
    await settle();

    expect(projects.create).toHaveBeenCalledTimes(1);
    const [submittedDomain, submittedIdea] = (projects.create as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(submittedDomain).toBe('control');
    expect(submittedIdea).toContain('Attached references:');
    expect(submittedIdea).toContain('spec.md');
  });

  it('P1.4: Settings entry in sidebar navigates to S79 WorkspaceSettingsScreen and saves settings safely', async () => {
    await renderHome(fakeProjects({ live: [makeProject('p1', 'Alpha', 1000)], deleted: [] }), fakeLinks([]));

    const settingsBtn = [...container.querySelectorAll<HTMLButtonElement>('.int-rfoot button')].find((b) => b.textContent?.includes('Settings'))!;
    await act(async () => settingsBtn.click());
    await settle();

    expect(container.querySelector('[data-screen="S79"]')).toBeTruthy();
    const keyInput = container.querySelector<HTMLInputElement>('input[aria-label="API key"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(keyInput, 'demo-key-9876');
      keyInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const saveBtn = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Save settings')!;
    await act(async () => saveBtn.click());
    await settle();

    expect(container.querySelector('[data-settings-saved]')).toBeTruthy();
    expect(container.textContent).toContain('••••9876');
    expect(keyInput.value).toBe('');
  });
});
