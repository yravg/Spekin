// @vitest-environment jsdom
// T01 in live mode (card OD-A9): below 1024 px a real project and Projects home use the tablet and
// phone layouts, fed by the same live stores as the desktop screens. Nothing comes from the sample.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BundleView, FramesView } from '@spekin/contracts';
import type { ChatState, LiveChat } from '../data/chat';
import type { FrameWork, FrameWorkState } from '../data/frame-edit';
import type { FrameReview, FrameReviewState } from '../data/frame-review';
import type { LiveProject, LiveProjects } from '../data/live';
import type { OdClient } from '../data/od';
import type { LiveBundle, LiveBundleState } from '../delivery/live-bundle';
import { planningWith } from '../planning/fakes.testutil';
import { LiveProjectsHome } from '../projects/LiveProjectsHome';
import { LiveProjectShell, type LiveView } from '../shell/LiveProjectShell';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const IDS = ['planning', 'spec', 'design', 'frontend', 'backend', 'integration', 'testing', 'deploy'] as const;
const NAMES = ['Planning', 'Specification', 'Design', 'Frontend', 'Backend', 'Integration', 'Testing', 'Deployment'];
const yard: LiveProject = {
  id: 'p-1',
  name: 'Steel tonnage',
  idea: 'Track steel tonnage against budget for every package.',
  domain: 'control',
  createdAt: 1,
  stages: IDS.map((id, i) => ({ id, n: '0' + (i + 1), name: NAMES[i]!, st: 'ring', text: 'Not started' })),
  daysLeft: 0,
  tracked: true,
};
const rowsState: { live: LiveProject[]; deleted: LiveProject[] } = {
  live: [yard],
  deleted: [{ ...yard, id: 'p-2', name: 'Old yard', daysLeft: 12 }],
};
const projects: LiveProjects = {
  list: vi.fn(async () => ({ live: [...rowsState.live], deleted: [...rowsState.deleted] })),
  create: vi.fn(async () => 'p-9'),
  rename: vi.fn(async () => {}),
  remove: vi.fn(async (p: LiveProject) => {
    rowsState.live = rowsState.live.filter((x) => x.id !== p.id);
    rowsState.deleted = [...rowsState.deleted, { ...p, daysLeft: 30 }];
  }),
  restore: vi.fn(async (id: string) => {
    const found = rowsState.deleted.find((x) => x.id === id);
    if (!found) return;
    rowsState.deleted = rowsState.deleted.filter((x) => x.id !== id);
    rowsState.live = [{ ...found, daysLeft: 0 }, ...rowsState.live];
  }),
  duplicate: vi.fn(async (p: LiveProject) => {
    const id = 'copy-' + p.id;
    rowsState.live = [{ ...p, id, name: p.name + ' (copy)', idea: p.idea, domain: p.domain, createdAt: Date.now(), stages: p.stages, daysLeft: 0 }, ...rowsState.live];
    return id;
  }),
  open: vi.fn(async () => ({ state: 'ready' as const, project: yard, usage: { used: 0, reserved: 0, pending: 0, committed: 0, cap: 5000, left: 5000, severity: 'calm' as const } })),
};
const engine: OdClient = {
  health: async () => ({ ok: true, version: '0.27.3' }),
  version: async () => ({ version: '0.27.3', channel: 'development', packaged: false, platform: 'darwin', arch: 'arm64' }),
  agents: async () => [{ id: 'claude', name: 'Claude Code', bin: 'claude', available: true }],
};

function store<S>(initial: S) {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    state: () => state,
    subscribe: (l: () => void) => (listeners.add(l), () => void listeners.delete(l)),
    set: (patch: Partial<S>) => {
      state = { ...state, ...patch };
      for (const l of listeners) l();
    },
  };
}

const frame = { path: 'index.html', title: 'Budget', mtime: 5, size: 450, revision: 2, src: '/od/preview/index.html?v=5' };
function fakes(frames = [frame]) {
  const chats = store<ChatState>({ at: 'ready', failure: null, turns: [], run: null, problem: null, frames, takes: [], framesProblem: null, agent: { id: 'claude', name: 'Claude Code', bin: 'claude', available: true }, usage: null });
  const chat = {
    state: chats.state,
    subscribe: chats.subscribe,
    load: vi.fn(async () => {}),
    checkAgent: vi.fn(async () => {}),
    refresh: vi.fn(async () => {}),
    send: vi.fn(async (_text: string) => true),
    stop: vi.fn(async () => {}),
  } satisfies LiveChat;
  const view: FramesView = { frames: [], log: [] };
  const reviews = store<FrameReviewState>({ at: 'ready', view, busy: false, problem: null, notice: null });
  const review = {
    state: reviews.state,
    subscribe: reviews.subscribe,
    load: vi.fn(async () => {}),
    accepted: () => null,
    drafts: vi.fn(async () => [{ id: 'v2', version: 2 }] as never),
    draftText: vi.fn(async () => '<h1>Draft two</h1>'),
    accept: vi.fn(async () => true),
    reject: vi.fn(async () => true),
    revert: vi.fn(async () => true),
  } satisfies FrameReview;
  const works = store<FrameWorkState>({ pending: {}, busy: null, problem: null, notice: null } as never);
  const work = {
    state: works.state,
    subscribe: works.subscribe,
    edit: vi.fn(async () => true),
    apply: vi.fn(),
    dismiss: vi.fn(async () => {}),
    makeTakes: vi.fn(async () => true),
    pickTake: vi.fn(async () => {}),
    resume: vi.fn(async () => {}),
  } satisfies FrameWork;
  const bundleView: BundleView = {
    items: [
      { id: 'index.html', name: 'index.html', kind: 'frame', accepted_n: 1, sha256: 'ab', bytes: 20, left_out: null, selected: true },
      { id: 'about.html', name: 'about.html', kind: 'frame', accepted_n: null, sha256: null, bytes: null, left_out: 'Draft r1 is not accepted.', selected: false },
    ],
    manifest: { manifest_id: 'HM-1', spec_rev: 'r0', artifacts: [{ artifact_id: 'index.html', name: 'index.html', revision_label: 'r1', sha256: 'ab' }], exclusions: [], required_inputs: [] } as never,
    files: [{ path: 'index.html', bytes: 20, sha256: 'ab' }] as never,
    prompt: 'Build it',
    last_export: null,
  } as never;
  const bundles = store<LiveBundleState>({ at: 'ready', view: bundleView, framework: 'react', selected: null, busy: false, problem: null, notice: null, copied: null, refinalized: null });
  const bundle = {
    state: bundles.state,
    subscribe: bundles.subscribe,
    load: vi.fn(async () => {}),
    toggle: vi.fn(async () => {}),
    selectAll: vi.fn(async () => {}),
    clear: vi.fn(async () => {}),
    setFramework: vi.fn(async () => {}),
    refinalize: vi.fn(async () => {}),
    download: vi.fn(async () => {}),
    copy: vi.fn(async () => true),
  } satisfies LiveBundle;
  return { chat, chats, review, reviews, work, works, bundle };
}

let container: HTMLDivElement;
let root: Root;
const width = (w: number) => Object.defineProperty(window, 'innerWidth', { value: w, configurable: true, writable: true });
beforeEach(() => {
  sessionStorage.clear();
  rowsState.live = [yard];
  rowsState.deleted = [{ ...yard, id: 'p-2', name: 'Old yard', daysLeft: 12 }];
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  width(1024);
});

const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
let at = '';
function Where() {
  const location = useLocation();
  at = location.pathname + location.search;
  return null;
}

async function draw(path: string, f = fakes()) {
  const planning = planningWith().planning;
  const page = (view: LiveView) => (
    <LiveProjectShell
      view={view}
      projects={projects}
      engine={engine}
      chats={() => f.chat}
      choices={{ agentChoice: async () => null, chooseAgent: async () => {} }}
      plannings={() => planning}
      design={{ review: f.review, work: f.work, bundle: f.bundle, readSource: async () => '<h1>On disk</h1>' }}
    />
  );
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <Where />
        <Routes>
          <Route path="/" element={<p>home</p>} />
          <Route path="/p/:project/usage" element={page('usage')} />
          <Route path="/p/:project/:stage" element={page('stage')} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await settle();
  return f;
}

const q = <T extends Element = Element>(selector: string) => container.querySelector<T>(selector);
const all = (selector: string) => [...container.querySelectorAll(selector)];
const named = (label: string) =>
  all('button').find((b) => b.getAttribute('aria-label') === label || b.textContent?.trim() === label) as HTMLButtonElement | undefined;
const click = async (el: Element | null | undefined) => {
  expect(el).toBeTruthy();
  await act(async () => void (el as HTMLElement).click());
  await settle();
};
const tab = (name: string) => all('[role="tablist"][aria-label="Frame workspace"] button').find((b) => b.textContent?.startsWith(name));
const type = async (value: string) => {
  const box = q<HTMLTextAreaElement>('textarea[aria-label="Message composer"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, value);
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
/** Every control says what it does and which feature it is. */
const unexplained = () => all('button').filter((b) => !b.getAttribute('data-does') && !b.getAttribute('data-later')).map((b) => b.outerHTML);

describe('a real project on a phone', () => {
  beforeEach(() => width(390));

  it('lists the frames with the four tabs at the bottom, and never the desktop stage bar', async () => {
    await draw('/p/p-1/design');
    expect(q('[data-tier="phone"]')?.getAttribute('data-screen')).toBe('T01');
    expect(all('.mod-tb button').map((b) => b.textContent?.replace(/\d+$/, ''))).toEqual(['Frames', 'Style', 'Review', 'Hand off']);
    expect(q('.mod-pl [data-frame="index.html"]')?.textContent).toContain('Budget');
    expect(q('.sp-stage')).toBeNull();
    expect(q('.sp-chat')).toBeNull();
    expect(container.textContent).not.toContain('Meranti');
    expect(unexplained()).toEqual([]);
  });

  it('opens one frame in a sandboxed viewer and sends a change from the chat sheet', async () => {
    const f = await draw('/p/p-1/design');
    await click(q('[data-frame="index.html"] button.go'));
    const preview = q<HTMLIFrameElement>('.mod-pvw iframe')!;
    expect([preview.getAttribute('sandbox'), preview.getAttribute('src')]).toEqual(['allow-scripts', frame.src + (frame.src.includes('?') ? '&' : '?') + 'spkPageSize=1']);
    await click(named('Send a change'));
    expect(q('[role="dialog"][aria-label="Design chat"] .sp-chat')).toBeTruthy();
    await type('Make the heading bigger');
    await click(named('Send'));
    expect(f.chat.send).toHaveBeenCalledWith('Make the heading bigger');
    await click(named('Close chat'));
    expect(q('.sp-chat')).toBeNull();
    await click(named('Back to frames'));
    expect(q('.mod-pl')).toBeTruthy();
  });

  it('accepts in Review only after the confirm sheet, with Cancel as the default', async () => {
    const f = await draw('/p/p-1/design');
    await click(tab('Review'));
    expect(at).toBe('/p/p-1/design?artifact=review');
    expect(all('.mod-tg button').map((b) => b.textContent)).toEqual(['Original', 'Changed r2']);
    expect(q<HTMLIFrameElement>('.mod-pvw iframe')?.getAttribute('srcdoc')).toContain('Draft two');
    await click(named('Apply change'));
    expect(document.activeElement?.textContent).toBe('Cancel');
    expect(f.review.accept).not.toHaveBeenCalled();
    await click(named('Apply r1'));
    expect(f.review.accept).toHaveBeenCalledWith('index.html', '<h1>Draft two</h1>');
    await click(named('Dismiss'));
    expect(f.review.reject).toHaveBeenCalledWith('index.html', 2);
  });

  it('hands off accepted revisions only, with a ready sheet before the download', async () => {
    const f = await draw('/p/p-1/design');
    await click(tab('Hand off'));
    expect(at).toBe('/p/p-1/design?artifact=handoff');
    expect(all('[role="checkbox"]').map((b) => [b.getAttribute('aria-checked'), (b as HTMLButtonElement).disabled])).toEqual([
      ['true', false],
      ['false', true],
    ]);
    expect(container.textContent).toContain('Draft r1 is not accepted.');
    await click(all('button').find((b) => b.textContent?.startsWith('Prepare download')));
    expect(q('[role="dialog"]')?.textContent).toContain('HM-1');
    expect(f.bundle.download).not.toHaveBeenCalled();
    await click(named('Download zip'));
    expect(f.bundle.download).toHaveBeenCalled();
    expect(unexplained()).toEqual([]);
  });

  it('switches stage from the stage sheet and opens usage from the app bar', async () => {
    await draw('/p/p-1/planning');
    expect(q('[data-screen="S04"]')).toBeTruthy();
    await click(q('button[data-feature="F356"]'));
    expect(all('[role="dialog"][aria-label="Stages"] .mod-sa[data-feature="F356"]')).toHaveLength(8);
    await click(all('[role="dialog"] .mod-sa')[2]);
    expect(at).toBe('/p/p-1/design');
    await click(q('button[data-feature="F355"]'));
    expect(at).toBe('/p/p-1/usage');
    expect(container.textContent).toContain('Models and usage');
  });

  it('keeps the live style screens under the Style tab', async () => {
    await draw('/p/p-1/design');
    await click(tab('Style'));
    expect(at).toBe('/p/p-1/design?artifact=style');
    expect(q('[data-screen="S30"]')).toBeTruthy();
    expect(tab('Style')?.getAttribute('aria-current')).toBe('page');
    // Its chat is a sheet, not a column beside it.
    expect(q('[role="dialog"][aria-label="Chat"]')).toBeNull();
    await click(named('Open chat'));
    expect(q('[role="dialog"][aria-label="Chat"] > .sp-chat')).toBeTruthy();
    await click(named('Close chat'));
    expect(q('[role="dialog"]')).toBeNull();
  });
});

describe('what a closed chat must still say', () => {
  beforeEach(() => width(390));

  it('shows the run and the problem on a screen whose chat is a sheet', async () => {
    const f = await draw('/p/p-1/planning');
    await act(async () => f.chats.set({ problem: { kind: 'run-failed', title: 'The run failed', detail: 'Send the message again.' } }));
    expect(q('[role="alert"]')?.textContent).toContain('The run failed. Send the message again.');
  });

  it('keeps the Review count on the other tabs', async () => {
    await draw('/p/p-1/design');
    expect(tab('Review')?.querySelector('.bd')?.textContent).toBe('1');
    await click(tab('Hand off'));
    expect(tab('Review')?.querySelector('.bd')?.textContent).toBe('1');
  });

  it('never shows another page under the name of the earlier draft', async () => {
    const f = fakes();
    f.review.drafts.mockResolvedValue([{ id: 'v1', version: 1 }, { id: 'v2', version: 2 }] as never);
    f.review.draftText.mockImplementation(((_path: string, id: string) => (id === 'v1' ? new Promise<string>(() => {}) : Promise.resolve('<h1>Draft two</h1>'))) as never);
    await draw('/p/p-1/design?artifact=review', f);
    await click(named('Previous r1'));
    expect(q('.mod-tg')).toBeTruthy();
    expect(q<HTMLIFrameElement>('.mod-pvw iframe')?.getAttribute('srcdoc')).toBe('');
  });
});

describe('the other review controls on a phone', () => {
  beforeEach(() => width(390));

  it('reverts to an earlier accepted revision', async () => {
    const f = fakes();
    const revision = (n: number) => ({ n, content: '<h1>r' + n + '</h1>' });
    f.reviews.set({ view: { frames: [{ path: 'index.html', revisions: [revision(1), revision(2)] }], log: [] } as never });
    await draw('/p/p-1/design?artifact=review', f);
    expect(named('Revert to r2')).toBeUndefined();
    await click(named('Revert to r1'));
    expect(f.review.revert).toHaveBeenCalledWith('index.html', 1);
  });

  it('uses a take as the next draft', async () => {
    const f = fakes();
    f.chats.set({ takes: [{ ...frame, path: 'index.take-a1-2.html', title: 'Take', src: '/od/preview/take.html' }] });
    await draw('/p/p-1/design?artifact=review', f);
    await click(named('Use take'));
    expect(f.work.pickTake).toHaveBeenCalledWith('index.take-a1-2.html');
  });

  it('answers an element edit made on the desktop', async () => {
    const f = fakes();
    f.works.set({ pending: { 'index.html': { path: 'index.html', label: 'the heading', instruction: 'Bigger', after: 3, before: { version: 2 } } } } as never);
    await draw('/p/p-1/design', f);
    await click(named('Apply'));
    expect(f.work.apply).toHaveBeenCalledWith('index.html');
  });

  it('lists the uploaded images under the frames, and opens one with its path (finding 14)', async () => {
    const f = fakes();
    f.chats.set({ images: [{ path: 'before/review-board.png', name: 'review-board.png', folder: 'before', size: 2048, mtime: 3 }] });
    await draw('/p/p-1/design', f);
    const tile = q('.mod-pb .ap-live-images.in-list .ap-live-image')!;
    expect(tile.getAttribute('data-image')).toBe('before/review-board.png');
    expect(tile.querySelector('.fd')?.textContent).toBe('before/');
    await click(tile);
    const view = document.body.querySelector('[role="dialog"][aria-label="Image before/review-board.png"]');
    expect(view?.querySelector('code')?.textContent).toBe('before/review-board.png');
    expect(unexplained()).toEqual([]);
  });

  it('searches and filters the frame list', async () => {
    await draw('/p/p-1/design', fakes([frame, { ...frame, path: 'about.html', title: 'About', src: '/od/preview/about.html' }]));
    await click(named('Filter by status'));
    await click(named('Accepted'));
    expect(all('.mod-pl [data-frame]')).toHaveLength(0);
    expect(container.textContent).toContain('No frame matches.');
    await click(named('Filter by status'));
    await click(named('All'));
    const search = q<HTMLInputElement>('input[aria-label="Search frames"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'abo');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(all('.mod-pl [data-frame]').map((e) => e.getAttribute('data-frame'))).toEqual(['about.html']);
  });
});

describe('a real project on a tablet', () => {
  beforeEach(() => width(820));

  it('shows the list beside one frame, and the chat and review in place of the list', async () => {
    await draw('/p/p-1/design');
    expect(q('[data-tier="tablet"]')).toBeTruthy();
    expect(q('.mod-t4')).toBeTruthy();
    expect(q('.mod-bd .mod-rail [data-frame="index.html"]')).toBeTruthy();
    expect(q('.mod-bd .mod-vw .mod-pvw iframe')?.getAttribute('sandbox')).toBe('allow-scripts');
    await click(named('Propose change'));
    expect(q('.mod-rail')).toBeNull();
    expect(q('.mod-bd .ap-t01-chat .sp-chat')).toBeTruthy();
    expect(q('.mod-vw')).toBeTruthy();
    await click(tab('Review'));
    expect(q('.mod-bd .mod-pn .mod-it')).toBeTruthy();
    expect(q('.sp-chat')).toBeNull();
  });
});

describe('a real project at 1024 px and wider', () => {
  it('keeps the desktop shell', async () => {
    width(1024);
    await draw('/p/p-1/design');
    expect(q('[data-tier]')).toBeNull();
    expect(all('button.sp-stage')).toHaveLength(8);
  });
});

describe('Projects home on a phone', () => {
  it('lists the real projects as rows and creates one from a sheet', async () => {
    width(390);
    await act(async () =>
      root.render(
        <MemoryRouter initialEntries={['/']}>
          <Where />
          <LiveProjectsHome projects={projects} />
        </MemoryRouter>,
      ),
    );
    await settle();
    expect(q('[data-tier="phone"]')?.getAttribute('data-screen')).toBe('S27');
    expect(q('.mod-pl [data-project="p-1"]')?.textContent).toContain('Steel tonnage');
    expect(q('.int-rail')).toBeNull();
    await click(named('New project'));
    const idea = q<HTMLTextAreaElement>('[role="dialog"] textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(idea, 'A tracker for the weekly cost review.');
      idea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    // No domain is chosen for the person (audit F-06): Create waits for one.
    expect((named('Create project') as HTMLButtonElement).disabled).toBe(true);
    await click([...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] .mod-chb')].find((b) => (b.textContent ?? '').includes('Project control'))!);
    await click(named('Create project'));
    expect(projects.create).toHaveBeenCalledWith('control', 'A tracker for the weekly cost review.');
    expect(at).toBe('/p/p-9/planning');
    expect(unexplained()).toEqual([]);
  });

  it('duplicates a project from the action sheet, shows the copy among the rows, and deletes the copy again', async () => {
    width(390);
    await act(async () =>
      root.render(
        <MemoryRouter initialEntries={['/']}>
          <Where />
          <LiveProjectsHome projects={projects} />
        </MemoryRouter>,
      ),
    );
    await settle();
    await click(named('Actions for Steel tonnage'));
    expect(all('.mod-sa').map((b) => b.textContent?.trim())).toEqual(['Open', 'Duplicate', 'Delete']);
    await click(all('.mod-sa').find((b) => b.textContent?.trim() === 'Duplicate'));
    expect(projects.duplicate).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('Steel tonnage (copy)');
    // The copy leaves through its own sheet, exactly like the desktop menu.
    await click(named('Actions for Steel tonnage (copy)'));
    expect(all('.mod-sa').map((b) => b.textContent?.trim())).toEqual(['Open', 'Duplicate', 'Delete']);
    await click([...all('.mod-sa')].find((b) => b.textContent?.trim() === 'Delete'));
    expect(projects.remove).toHaveBeenCalledTimes(1);
    expect(container.textContent).not.toContain('(copy)');
    expect(unexplained()).toEqual([]);
  });
});
