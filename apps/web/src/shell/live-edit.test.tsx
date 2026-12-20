// @vitest-environment jsdom
// OD-A4: the Design stage of a real project: change one element (S32), takes of a page (S31) and
// compare, accept, reject, revert (S33). The data rules are tested in data/frame-*.test.ts.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatState, LiveChat } from '../data/chat';
import type { FrameWork, FrameWorkState } from '../data/frame-edit';
import type { FrameReview, FrameReviewState } from '../data/frame-review';
import type { LiveProject } from '../data/live';
import { LiveDesign } from './LiveDesign';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const project: LiveProject = { id: 'p-1', name: 'Budget', idea: '', domain: 'control', createdAt: 1, stages: [], daysLeft: 0, tracked: true };
const frame = (path: string, revision: number, mtime = revision) => ({ path, title: path, mtime, size: 10, revision, src: '/od/preview/s/' + path + '?v=' + mtime });
const idle: ChatState = {
  at: 'ready',
  failure: null,
  turns: [],
  run: null,
  problem: null,
  frames: [frame('index.html', 2)],
  takes: [frame('index.take-ab-1.html', 1), frame('index.take-ab-2.html', 1), frame('other.take-cd-1.html', 1)],
  framesProblem: null,
  agent: null,
  usage: null,
};

function store<T>(initial: T) {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    state: () => state,
    subscribe: (l: () => void) => (listeners.add(l), () => void listeners.delete(l)),
    change: (patch: Partial<T>) =>
      act(async () => {
        state = { ...state, ...patch };
        for (const l of listeners) l();
      }),
  };
}

function world(options: { chat?: Partial<ChatState>; work?: Partial<FrameWorkState>; review?: Partial<FrameReviewState> } = {}) {
  const chats = store<ChatState>({ ...idle, ...options.chat });
  const chat = { state: chats.state, subscribe: chats.subscribe, load: vi.fn(async () => {}), checkAgent: vi.fn(async () => {}), refresh: vi.fn(async () => {}), send: vi.fn(async () => true), stop: vi.fn(async () => {}) } satisfies LiveChat;
  const works = store<FrameWorkState>({ pending: {}, busy: null, problem: null, notice: null, ...options.work });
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
  const reviews = store<FrameReviewState>({
    at: 'ready',
    view: { frames: [{ path: 'index.html', revisions: [{ n: 1, content: '<h1>one</h1>' }, { n: 2, content: '<h1>two</h1>' }] }], log: [] },
    busy: false,
    problem: null,
    notice: null,
    ...options.review,
  });
  const review = {
    state: reviews.state,
    subscribe: reviews.subscribe,
    load: vi.fn(async () => {}),
    accepted: (path: string) => reviews.state().view.frames.find((f) => f.path === path)?.revisions.at(-1) ?? null,
    drafts: vi.fn(async () => [{ id: 'v-1', version: 1 }, { id: 'v-2', version: 2 }]),
    draftText: vi.fn(async (_p: string, id: string) => (id === 'v-2' ? '<h1>three</h1>' : '<h1>one</h1>')),
    accept: vi.fn(async () => true),
    reject: vi.fn(async () => true),
    revert: vi.fn(async () => true),
  } satisfies FrameReview;
  return { chat, chats, work, works, review, reviews };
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

const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
const pickable = vi.fn(async (path: string) => '<base href="/od/x/"><h1>pick ' + path + '</h1>');
async function draw(w: ReturnType<typeof world>, readSource: (path: string) => Promise<string> = async () => '<h1>three</h1>') {
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={['/p/p-1/design']}>
        <LiveDesign project={project} chat={w.chat} work={w.work} review={w.review} readSource={readSource} readPickable={pickable} />
      </MemoryRouter>,
    ),
  );
  await settle();
}
const q = <T extends Element>(selector: string) => container.querySelector<T>(selector);
const all = (selector: string) => [...container.querySelectorAll(selector)];
const button = (label: string) => [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === label || b.getAttribute('aria-label') === label);
const click = async (el: Element | null | undefined) => {
  expect(el).toBeTruthy();
  await act(async () => void (el as HTMLElement).click());
  await settle();
};
const enter = async (box: HTMLTextAreaElement | HTMLInputElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box) as object, 'value')!.set!.call(box, value);
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const key = async (el: Element, name: string) => {
  await act(async () => void el.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true })));
  await settle();
};
const said = (data: unknown, source: unknown) => act(async () => void window.dispatchEvent(new MessageEvent('message', { data, source: source as Window })));
const clicked = { type: 'od:comment-target', elementId: 'dom:h1', selector: 'h1', domSelector: 'body > h1:nth-of-type(1)', label: 'h1', text: 'Old', htmlHint: '<h1>', position: { x: 10, y: 20, width: 100, height: 30 } };

describe('changing one element', () => {
  it('turns on the engine selection bridge in a frame that stays sandboxed, and asks the person', async () => {
    const w = world();
    await draw(w);
    await click(button('Preview'));
    expect(q('iframe')!.getAttribute('src')).toBe('/od/preview/s/index.html?v=2&spkPageSize=1');
    await click(button('Edit element'));
    const page = q<HTMLIFrameElement>('.ap-live-preview iframe')!;
    expect(pickable).toHaveBeenCalledWith('index.html');
    expect(page.getAttribute('src')).toBeNull();
    expect(page.getAttribute('srcdoc')).toContain('<h1>pick index.html</h1>');
    expect(page.getAttribute('sandbox')).toBe('allow-scripts');
    await said(clicked, window);
    expect(q('.ap-live-ask')).toBeNull();
    await said(clicked, page.contentWindow);
    expect(q('.ap-live-ask')?.textContent).toContain('h1');
    expect(q('.ap-live-outline')).not.toBeNull();
    const box = q<HTMLTextAreaElement>('.ap-live-ask textarea')!;
    expect(box.placeholder).toBe('What should change about this element?');
    expect(button('Send change')!.disabled).toBe(true);
    await enter(box, 'say New');
    await key(box, 'Enter');
    expect(w.work.edit).toHaveBeenCalledWith('index.html', expect.objectContaining({ selector: 'body > h1:nth-of-type(1)', label: 'h1' }), 'say New');
    expect(q('.ap-live-ask')).toBeNull();
  });

  it('closes the question with Escape and cannot start while a run goes on', async () => {
    const w = world();
    await draw(w);
    await click(button('Preview'));
    await click(button('Edit element'));
    await said(clicked, q<HTMLIFrameElement>('.ap-live-preview iframe')!.contentWindow);
    await key(q('.ap-live-ask textarea')!, 'Escape');
    expect(q('.ap-live-ask')).toBeNull();
    await w.chats.change({ run: { phase: 'working', runId: 'r', startedAt: Date.now(), step: '', agentName: 'Claude Code', tokens: 0 } });
    expect(button('Edit element')!.disabled).toBe(true);
  });

  it('offers Apply or Dismiss for the new draft, in place', async () => {
    const w = world({ work: { pending: { 'index.html': { path: 'index.html', label: 'h1', instruction: 'say New', before: { id: 'v-1', version: 1 }, after: 2 } } } });
    await draw(w);
    expect(w.work.resume).toHaveBeenCalled();
    const bar = q('[data-pending="index.html"]')!;
    expect(bar.textContent).toContain('draft r2');
    expect(bar.textContent).toContain('say New');
    await click(button('Apply'));
    expect(w.work.apply).toHaveBeenCalledWith('index.html');
    await click(button('Dismiss'));
    expect(w.work.dismiss).toHaveBeenCalledWith('index.html');
    await w.works.change({ pending: {}, problem: 'The agent did not change index.html.' });
    expect(q('.sp-banner.bad')?.textContent).toContain('did not change');
  });
});

describe('an edit that was running when the page was reloaded', () => {
  it('is finished only once the chat has read the project and no run is going', async () => {
    const w = world();
    let loaded!: () => void;
    w.chat.load.mockImplementation(() => new Promise<void>((resolve) => (loaded = resolve)));
    await draw(w);
    // The chat is ready, but it has not yet looked for a run that is still going.
    expect(w.work.resume).not.toHaveBeenCalled();
    await w.chats.change({ run: { phase: 'working', runId: 'r', startedAt: Date.now(), step: '', agentName: 'Claude Code', tokens: 0 } });
    await act(async () => loaded());
    await settle();
    expect(w.work.resume).not.toHaveBeenCalled();
    await w.chats.change({ run: null });
    expect(w.work.resume).toHaveBeenCalledTimes(1);
  });
});

describe('takes of a page', () => {
  it('asks for three by default and shows the takes of this page beside the current draft', async () => {
    const w = world();
    await draw(w);
    await click(button('Takes (2)'));
    expect(all('.ap-live-take').map((t) => t.getAttribute('data-take'))).toEqual(['index.html', 'index.take-ab-1.html', 'index.take-ab-2.html']);
    expect(all('.ap-live-take iframe').every((f) => f.getAttribute('sandbox') === 'allow-scripts')).toBe(true);
    await click(button('Make takes'));
    expect(w.work.makeTakes).toHaveBeenLastCalledWith('index.html', 3, '');
    await click(button('More takes'));
    await enter(q<HTMLInputElement>('.ap-live-asktakes input')!, 'bolder');
    await click(button('Make takes'));
    expect(w.work.makeTakes).toHaveBeenLastCalledWith('index.html', 4, 'bolder');
    await click(button('Keep take 2'));
    expect(w.work.pickTake).toHaveBeenCalledWith('index.take-ab-2.html');
  });
});

describe('comparing and deciding', () => {
  const compare = async (w: ReturnType<typeof world>) => {
    await draw(w);
    await click(button('Compare'));
    await settle();
  };
  it('shows the accepted revision beside the latest draft, with the changed lines', async () => {
    const w = world();
    await compare(w);
    expect(q<HTMLSelectElement>('select[aria-label="Left side"]')!.value).toBe('a:2');
    expect(q<HTMLSelectElement>('select[aria-label="Right side"]')!.value).toBe('d:v-2');
    const sides = all('.ap-live-cmp iframe');
    expect(sides).toHaveLength(2);
    expect(sides.every((f) => f.getAttribute('sandbox') === 'allow-scripts')).toBe(true);
    expect(sides[1]!.getAttribute('srcdoc')).toContain('<base href="/od/preview/s/">');
    expect(sides[1]!.getAttribute('srcdoc')).toContain('<h1>three</h1>');
    expect(all('.ap-live-diff li[data-kind="del"]').map((l) => l.textContent)).toEqual([expect.stringContaining('<h1>two</h1>')]);
    expect(all('.ap-live-diff li[data-kind="add"]').map((l) => l.textContent)).toEqual([expect.stringContaining('<h1>three</h1>')]);
    await click(button('Accept draft r2 as r3'));
    expect(w.review.accept).toHaveBeenCalledWith('index.html', '<h1>three</h1>');
    await click(button('Reject draft r2'));
    expect(w.review.reject).toHaveBeenCalledWith('index.html', 2);
    await click(button('Revert to r1'));
    expect(w.review.revert).toHaveBeenCalledWith('index.html', 1);
  });

  it('decides nothing while a run goes on, and lists the decisions taken', async () => {
    const entry = { action: 'reject', reason: 'rejected draft r2 of index.html; no revision made', target_id: 'frame:index.html', seq: 1, at: 1 };
    const w = world({ chat: { run: { phase: 'working', runId: 'r', startedAt: Date.now(), step: '', agentName: 'Claude Code', tokens: 0 } } });
    await w.reviews.change({ view: { ...w.review.state().view, log: [entry as never] } });
    await compare(w);
    expect(button('Accept draft r2 as r3')!.disabled).toBe(true);
    expect(button('Reject draft r2')!.disabled).toBe(true);
    expect(button('Revert to r1')!.disabled).toBe(true);
    expect(q('.ap-live-log')?.textContent).toContain('rejected draft r2');
  });

  it('says on the board what is accepted and what is still a draft', async () => {
    const w = world();
    await draw(w, async () => '<h1>two</h1>');
    expect(q('.can-fr .dt')?.textContent).toBe('Accepted r2');
    await act(async () => root.unmount());
    root = createRoot(container);
    await draw(w, async () => '<h1>newer</h1>');
    expect(q('.can-fr .dt')?.textContent).toBe('Draft');
    expect(q('.can-fr')?.textContent).toContain('r2 accepted');
  });
});
