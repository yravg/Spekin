// @vitest-environment jsdom
// Item 94 (S73-S75, approved 14 Dec 2026) on the live Design board: comment threads, NEW / PARTIAL
// marks and notes, and Before / After pairs. A fake of the Rust API keeps the lists in memory and
// answers with the same refusals (409 stale, 404 unknown); the page never changes.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatState, LiveChat } from '../data/chat';
import { createFrameNotes, carryPlan, finds, pairHealth, type FramePair, type Mark, type NotesServer, type ReviewView, type Thread } from '../data/frame-notes';
import type { FrameReview, FrameReviewState } from '../data/frame-review';
import type { LiveProject } from '../data/live';
import { usePhoneNotes } from '../mobile/LivePhoneNotes';
import { LiveDesign } from './LiveDesign';
import { elementName } from './LiveFrameNotes';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const project: LiveProject = { id: 'p-1', name: 'Budget', idea: 'A budget tracker.', domain: 'control', createdAt: 1, stages: [], daysLeft: 0, tracked: true };
const frames = [
  { path: '03-design.html', title: '03-design.html', mtime: 5, size: 450, revision: 3, src: '/od/preview/03-design.html?v=5' },
  { path: '04-frontend.html', title: '04-frontend.html', mtime: 6, size: 100, revision: null, src: '/od/preview/04-frontend.html?v=6' },
];
const chatState: ChatState = {
  at: 'ready',
  failure: null,
  turns: [],
  run: null,
  problem: null,
  frames,
  takes: [],
  framesProblem: null,
  images: [{ path: 'before/03-design.png', name: '03-design.png', folder: 'before', size: 10, mtime: 1 }],
  agent: { id: 'claude', name: 'Claude Code', bin: 'claude', available: true },
  usage: null,
} as ChatState;

const anchor = (x: number, y: number, selector: string | null = 'body > h1') => ({ selector, dx: 0, dy: 0, x_pct: x, y_pct: y });
const thread = (id: string, revision: number, status: 'open' | 'resolved', body: string, selector: string | null = 'body > h1'): Thread => ({
  id,
  path: '03-design.html',
  revision,
  anchor: anchor(20, 30, selector),
  status,
  comments: [{ id: 'c1', by: 'rina@meranti.example', body, at: 1, kind: 'person' }],
  resolved_by: status === 'resolved' ? 'owner' : null,
  resolved_at: status === 'resolved' ? 2 : null,
});
const mark = (id: string, kind: 'new' | 'partial' | 'note', feature: string | null, revision = 3, lost_on: number | null = null, selector = 'body > h1'): Mark => ({
  id,
  path: '03-design.html',
  revision,
  kind,
  feature,
  label: 'Files Explorer ' + id,
  note: kind === 'note' ? 'Same rows as the inspector' : '',
  anchor: anchor(40, 50, selector),
  by: 'owner',
  at: 1,
  lost_on,
});

/** The Rust API in memory: enough of it for the board, with its refusals. */
function fakeServer(start: Partial<ReviewView> = {}) {
  const view: ReviewView = { pairs: [], suggested: [], marks: [], threads: [], ...start };
  const calls: { method: string; rest: string; body: unknown }[] = [];
  const server: NotesServer = {
    async call<T>(_id: string, method: string, rest: string, body?: unknown): Promise<T> {
      calls.push({ method, rest, body });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- a stand-in for the server reads any body
      const b = (body ?? {}) as Record<string, any>;
      if (rest === 'review') return structuredClone(view) as T;
      if (rest === 'threads' && method === 'POST') {
        if (b.revision !== 3) throw new Error('the frame is at r3, not r' + b.revision + ': reload and try again');
        const t: Thread = { id: 't' + (view.threads.length + 1), path: b.path, revision: b.revision, anchor: b.anchor, status: 'open', comments: [{ id: 'c1', by: 'owner', body: b.body, at: 3, kind: 'person' }], resolved_by: null, resolved_at: null };
        view.threads.push(t);
        return t as T;
      }
      const verb = /^threads\/(\w+)\/(\w+)$/.exec(rest);
      if (verb) {
        const t = view.threads.find((x) => x.id === verb[1]);
        if (!t) throw new Error('no thread ' + verb[1]);
        if (verb[2] === 'resolve') Object.assign(t, { status: 'resolved', resolved_by: 'owner', resolved_at: 4 });
        if (verb[2] === 'replies') t.comments.push({ id: 'c' + (t.comments.length + 1), by: 'owner', body: b.body, at: 4, kind: 'person' });
        if (verb[2] === 'ask') {
          t.comments.push({ id: 'c' + (t.comments.length + 1), by: 'owner', body: 'Sent this thread to the agent as a change request.', at: 4, kind: 'ask' });
          return { thread: t, request: 'Change request from comment thread ' + t.id } as T;
        }
        if (verb[2] === 'answer') t.comments.push({ id: 'c' + (t.comments.length + 1), by: 'agent', body: b.body, at: 5, kind: 'agent' });
        return t as T;
      }
      if (rest === 'marks' && method === 'POST') {
        const m = { id: 'm' + (view.marks.length + 1), by: 'owner', at: 3, lost_on: null, ...b } as Mark;
        view.marks.push(m);
        return m as T;
      }
      if (rest === 'marks/carry') {
        for (const m of view.marks) {
          if ((b.found as string[]).includes(m.id)) Object.assign(m, { revision: b.revision, lost_on: null });
          else Object.assign(m, { lost_on: b.revision });
        }
        return {} as T;
      }
      if (rest === 'pairs' && method === 'POST') {
        const p: FramePair = { id: 'p1', after: b.after, before: b.before, labels: b.labels, after_rev_at_pair: 3, before_rev_at_pair: null, made_by: 'owner', made_at: 3 };
        view.pairs.push(p);
        return p as T;
      }
      return {} as T;
    },
  };
  return { server, calls, view };
}

function world(start: Partial<ReviewView> = {}, turns: ChatState['turns'] = []) {
  let state: ChatState = { ...chatState, turns };
  const listeners = new Set<() => void>();
  const chat = {
    state: () => state,
    subscribe: (l: () => void) => (listeners.add(l), () => void listeners.delete(l)),
    load: vi.fn(async () => {}),
    checkAgent: vi.fn(async () => {}),
    refresh: vi.fn(async () => {}),
    send: vi.fn(async (_text: string) => true),
    stop: vi.fn(async () => {}),
  } satisfies LiveChat;
  const change = (patch: Partial<ChatState>) =>
    act(async () => {
      state = { ...state, ...patch };
      for (const l of listeners) l();
    });
  const reviewState: FrameReviewState = {
    at: 'ready',
    view: { frames: [{ path: '03-design.html', revisions: [1, 2, 3].map((n) => ({ n, content: '<h1>r' + n + '</h1>' })) }], log: [] },
    busy: false,
    problem: null,
    notice: null,
  };
  const review = {
    state: () => reviewState,
    subscribe: () => () => {},
    load: vi.fn(async () => {}),
    accepted: () => reviewState.view.frames[0]!.revisions.at(-1)!,
    drafts: vi.fn(async () => [{ id: 'v-4', version: 4 }]),
    draftText: vi.fn(async () => '<h1>r4</h1>'),
    accept: vi.fn(async () => true),
    reject: vi.fn(async () => true),
    revert: vi.fn(async () => true),
  } as unknown as FrameReview;
  const api = fakeServer(start);
  const notes = createFrameNotes('p-1', api.server);
  return { chat, change, review, notes, api };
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
const pickable = vi.fn(async (path: string) => '<h1>pick ' + path + '</h1>');
async function draw(w: ReturnType<typeof world>, canWrite = true, source = '<h1>Today</h1>') {
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={['/p/p-1/design']}>
        <LiveDesign project={project} chat={w.chat} review={w.review} notes={w.notes} canWrite={canWrite} readSource={async () => source} readPickable={pickable} />
      </MemoryRouter>,
    ),
  );
  await settle();
  await settle();
}
const text = () => container.textContent ?? '';
const q = <T extends Element>(selector: string) => container.querySelector<T>(selector);
const button = (label: string | RegExp) =>
  [...container.querySelectorAll('button')].find((b) => (typeof label === 'string' ? b.textContent?.trim() === label : label.test(b.textContent ?? '')));
const click = async (el: Element | null | undefined) => {
  expect(el).toBeTruthy();
  await act(async () => void (el as HTMLElement).click());
  await settle();
};
const fill = async (el: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const said = (data: unknown, source: unknown) => act(async () => void window.dispatchEvent(new MessageEvent('message', { data, source: source as Window })));
const target = { type: 'od:comment-target', elementId: 'dom:h1', selector: 'h1', domSelector: 'body > h1', label: 'h1', text: 'Today', htmlHint: '<h1>', position: { x: 600, y: 100, width: 100, height: 30 } };
async function openPreview() {
  await click(container.querySelector('[aria-label="Open 03-design.html"]'));
  expect(q('.ap-live-preview')).toBeTruthy();
}

describe('a readable element name, never the CSS path', () => {
  it('prefers aria-label, then text, then tag', () => {
    const el = (htmlHint: string, text = '', selector = 'body > main:nth-of-type(1) > nav:nth-of-type(1)', label = 'element') => ({ selector, label, text, htmlHint });
    expect(elementName(el('<nav id="files" aria-label="Files">', 'Files explorer'))).toBe('nav “Files”');
    expect(elementName(el('<nav id="files">', 'Files explorer'))).toBe('nav “Files explorer”');
    expect(elementName(el('', ''))).toBe('nav');
    expect(elementName(el('<p>', 'x'.repeat(60))).length).toBeLessThan(50);
  });
});

describe('S75 comment threads', () => {
  it('Empty: the Comments button shows 0, the pane says why, and a click on the page starts a thread on r3', async () => {
    const w = world();
    await draw(w);
    await openPreview();
    await click(button('✉ Comments 0'));
    expect(button('✉ Comments 0')!.getAttribute('aria-pressed')).toBe('true');
    expect(text()).toContain('No threads on this frame.');
    expect(text()).toContain('Click a point of the page to start a thread on r3.');
    expect(q('.ap-live-preview')!.getAttribute('data-pinning')).toBe('true');
    await settle();
    await said(target, q<HTMLIFrameElement>('.ap-live-preview iframe')!.contentWindow);
    const box = q<HTMLTextAreaElement>('textarea[aria-label="Comment"]')!;
    expect(text()).toContain('New thread on r3 · h1 “Today”');
    expect(text()).not.toContain('body > h1');
    await fill(box, 'Files tab should open on the stage folder.');
    await click(button('Comment'));
    const made = w.api.calls.find((c) => c.rest === 'threads' && c.method === 'POST')!.body as { revision: number; anchor: { selector: string; x_pct: number } };
    expect(made.revision).toBe(3);
    expect(made.anchor.selector).toBe('body > h1');
    expect(made.anchor.x_pct).toBeCloseTo((650 / 1280) * 100, 0);
    expect(button('✉ Comments 1')).toBeTruthy();
    expect(container.querySelectorAll('.ap-rv-pin.cm').length).toBe(1);
  });

  it('In use and Resolved: reply, resolve, the Resolved tab, and Ask the agent links the answer back', async () => {
    const w = world({ threads: [thread('t1', 3, 'open', 'Files tab should open on the stage folder.'), thread('t2', 3, 'resolved', 'Old ask')] });
    await draw(w);
    await openPreview();
    await click(button('✉ Comments 1'));
    expect(text()).toContain('Comments · 1 open');
    await fill(q<HTMLInputElement>('input[aria-label="Reply"]')!, 'Agreed; drawn in S65.');
    await click(button('Reply'));
    expect(w.api.view.threads[0]!.comments.at(-1)!.body).toBe('Agreed; drawn in S65.');
    await click(button('Ask the agent'));
    expect(w.chat.send).toHaveBeenCalledWith('Change request from comment thread t1');
    await w.change({ turns: [{ id: 'a9', role: 'assistant', text: 'Moved the Files tab to the stage folder.', steps: [], status: 'succeeded' }] });
    await settle();
    expect(w.api.calls.some((c) => c.rest === 'threads/t1/answer')).toBe(true);
    expect(w.api.calls.some((c) => c.rest === 'threads/t1/resolve')).toBe(false);
    await click(button('Resolve'));
    expect(w.api.calls.filter((c) => c.rest === 'threads/t1/resolve').length).toBe(1);
    await click(button('Resolved 2'));
    expect(text()).toContain('Old ask');
    expect(container.querySelectorAll('.ap-rv-pin.cm.done').length).toBe(2);
  });

  it('On the board: n open on the frame head, Open comments only filters, and Compare warns before Accept without blocking', async () => {
    const w = world({ threads: [thread('t1', 3, 'open', 'one'), thread('t2', 3, 'open', 'two')] });
    await draw(w);
    expect(q('.can-fr[data-frame="03-design.html"] .ap-rv-count')!.textContent).toContain('2 open');
    expect(container.querySelectorAll('.can-fr').length).toBe(2);
    await click(button('Open comments only'));
    expect(container.querySelectorAll('.can-fr').length).toBe(1);
    await click(container.querySelector('[aria-label="Open 03-design.html"]'));
    await click(button('Compare'));
    await settle();
    const warn = q('[data-open-warning]');
    expect(warn?.textContent).toContain('2 open comment threads on this frame; you can still accept');
    expect((button(/Accept draft r4/) as HTMLButtonElement).disabled).toBe(false);
  });

  it('Edge revision changed: a thread from r2 says the page changed, offers Compare, and an element that is gone can be placed again', async () => {
    const w = world({ threads: [thread('t1', 2, 'open', 'Move the badge left.', 'body > h1'), thread('t2', 2, 'open', 'Readiness the same inspector?', 'main .gone')] });
    await draw(w, true, '<h1>Today</h1>');
    await openPreview();
    await click(button('✉ Comments 2'));
    expect(text()).toContain('on r2 · page changed since');
    expect(button('Compare r2 · r3')).toBeTruthy();
    await click(q('[data-thread="t2"]'));
    expect(text()).toContain('its element is gone in r3');
    await click(button('Place again'));
    expect(text()).toContain('Click the page where it should go now.');
    await said(target, q<HTMLIFrameElement>('.ap-live-preview iframe')!.contentWindow);
    expect(w.api.calls.some((c) => c.rest === 'threads/t2/place' && (c.body as { revision: number }).revision === 3)).toBe(true);
    await click(button('Compare r2 · r3'));
    expect(text()).toContain('Accept draft r4');
  });

  it('Edge many threads: 40 threads, 12 open, all listed and counted', async () => {
    const many = Array.from({ length: 40 }, (_, i) => thread('t' + (i + 1), 3, i < 12 ? 'open' : 'resolved', 'Thread ' + (i + 1)));
    const w = world({ threads: many });
    await draw(w);
    await openPreview();
    await click(button('✉ Comments 12'));
    expect(container.querySelectorAll('.ap-rv-pane[aria-label="Comments"] [data-thread]').length).toBe(12);
    expect(container.querySelectorAll('.ap-rv-pin.cm').length).toBe(40);
  });

  it('a "samples" person reads threads but has no Reply, Resolve, Ask or new thread', async () => {
    const w = world({ threads: [thread('t1', 3, 'open', 'one')] });
    await draw(w, false);
    await openPreview();
    await click(button('✉ Comments 1'));
    expect(text()).toContain('one');
    for (const label of ['Resolve', 'Ask the agent', 'Reply']) expect(button(label)).toBeUndefined();
    expect(q('.ap-live-preview')!.getAttribute('data-pinning')).toBeNull();
    expect(text()).not.toContain('Click a point of the page');
  });
});

describe('S74 marks and notes', () => {
  it('Adding a mark: NEW with a feature ID; a bad ID is refused in the dialog; the page is not sent anywhere', async () => {
    const w = world();
    await draw(w);
    await openPreview();
    await click(button('◈ Marks 0'));
    expect(text()).toContain('No marks on this frame.');
    await said(target, q<HTMLIFrameElement>('.ap-live-preview iframe')!.contentWindow);
    expect(q('[role="dialog"][aria-label="New mark"]')).toBeTruthy();
    const [feature, label] = [...container.querySelectorAll<HTMLInputElement>('.ap-rv-dialog input')];
    await fill(feature!, '687');
    await fill(label!, 'Refresh button');
    expect((button('Add mark') as HTMLButtonElement).disabled).toBe(true);
    await fill(feature!, 'F687');
    await click(button('Add mark'));
    const made = w.api.calls.find((c) => c.rest === 'marks' && c.method === 'POST')!.body as Record<string, unknown>;
    expect(made).toMatchObject({ path: '03-design.html', revision: 3, kind: 'new', feature: 'F687', label: 'Refresh button' });
    expect(button('◈ Marks 1')).toBeTruthy();
    expect(w.chat.send).not.toHaveBeenCalled();
  });

  it('In use, Layer off and Edge many marks: pins, filters, notes in navy, clusters +n', async () => {
    const many = [mark('m1', 'new', 'F686'), mark('m2', 'partial', 'F682'), mark('m3', 'note', null), ...Array.from({ length: 23 }, (_, i) => mark('m' + (i + 4), 'new', 'F' + (700 + i)))];
    const w = world({ marks: many });
    await draw(w);
    await openPreview();
    await click(button('◈ Marks 26'));
    expect(text()).toContain('Marks · 26');
    expect(q('.ap-rv-more')!.textContent).toBe('+25');
    await click(button('PART'));
    expect(container.querySelectorAll('.ap-rv-pane[aria-label="Marks"] [data-mark]').length).toBe(1);
    await click(button('◈ Marks 26'));
    expect(q('.ap-rv-layer')).toBeNull();
  });

  it('Edge new revision: marks made on r2 are carried to r3; one whose element is gone is listed as lost, never dropped', async () => {
    const w = world({ marks: [mark('m1', 'new', 'F686', 2), mark('m2', 'partial', 'F690', 2, null, '.readiness-rows')] });
    await draw(w, true, '<h1>Today</h1>');
    await openPreview();
    await settle();
    const carry = w.api.calls.find((c) => c.rest === 'marks/carry')!.body;
    expect(carry).toEqual({ path: '03-design.html', revision: 3, found: ['m1'], lost: ['m2'] });
    expect(text()).toContain('1 of 2 marks found their element on r3. 1 lost it; they stay listed until you place or delete them.');
    await click(button('◈ Marks 2'));
    expect(text()).toContain('Lost on r3 (1)');
    expect(button('Place again')).toBeTruthy();
  });
});

describe('S73 Before / After pairs', () => {
  it('Pairing: ⇄ Pair offers the before/ screenshot with the same name first and pairs it', async () => {
    const w = world({ suggested: [{ after: '03-design.html', before: 'before/03-design.png' }] });
    await draw(w);
    await click(q('.can-fr[data-frame="03-design.html"]')!.querySelector('[data-feature="F700"]'));
    expect(text()).toContain('Pair 03-design.html with a Before');
    expect(text()).toContain('suggested: same name as the frame');
    expect(q<HTMLInputElement>('.ap-rv-opt.on input')!.checked).toBe(true);
    await click(button('Pair'));
    expect(w.api.calls.find((c) => c.rest === 'pairs')!.body).toMatchObject({ after: '03-design.html', before: { kind: 'image', path: 'before/03-design.png' } });
    expect(q('.ap-rv-modal')).toBeNull();
  });

  it('In use: After by default, Before shows the image; side changed and side gone are said', async () => {
    const pair = (before: string): FramePair => ({ id: 'p1', after: '03-design.html', before: { kind: 'image', path: before }, labels: { before: 'Today', after: 'With the feature' }, after_rev_at_pair: 1, before_rev_at_pair: null, made_by: 'owner', made_at: 1 });
    const w = world({ pairs: [pair('before/03-design.png')] });
    await draw(w);
    const head = q('.can-fr[data-frame="03-design.html"]')!;
    expect(head.querySelector('.ap-rv-seg [aria-pressed="true"]')!.textContent).toBe('After');
    expect(head.querySelector('.ap-rv-warn')!.textContent).toBe('paired at r1 · now r3');
    await click([...head.querySelectorAll('.ap-rv-seg button')][0]);
    expect(q<HTMLImageElement>('.ap-rv-before')!.alt).toBe('Before: before/03-design.png');
    await act(async () => root.unmount());
    root = createRoot(container);
    const gone = world({ pairs: [pair('before/frontend.png')] });
    await draw(gone);
    expect(text()).toContain('Before file is gone');
  });

  it('pure rules: finds, carryPlan and pairHealth', () => {
    expect(finds('<main><h1>x</h1></main>', 'main > h1')).toBe(true);
    expect(finds('<main></main>', 'main > h1')).toBe(false);
    expect(finds('<main></main>', null)).toBe(true);
    expect(carryPlan([mark('m1', 'new', 'F1', 3)], '03-design.html', 3, '')).toBeNull();
    const p: FramePair = { id: 'p1', after: 'a.html', before: { kind: 'frame', path: 'b.html' }, labels: { before: 'B', after: 'A' }, after_rev_at_pair: 1, before_rev_at_pair: 0, made_by: 'o', made_at: 1 };
    expect(pairHealth(p, { 'a.html': { n: 3 } }, new Set(['b.html']))).toEqual({ moved: 3, gone: false });
    expect(pairHealth(p, {}, new Set())).toEqual({ moved: null, gone: true });
  });
});

describe('Phone (rule 5)', () => {
  function Phone({ notes, canWrite }: { notes: ReturnType<typeof world>['notes']; canWrite: boolean }) {
    const { overlay, bar } = usePhoneNotes({ notes, projectId: 'p-1', path: '03-design.html', current: 3, canWrite });
    return (
      <div>
        {overlay ? overlay({ w: 358, h: 252 }) : null}
        {bar}
      </div>
    );
  }
  it('reads threads in a bottom sheet with Reply and Resolve, never Ask; marks and pairs are read-only', async () => {
    const pair: FramePair = { id: 'p1', after: '03-design.html', before: { kind: 'image', path: 'before/03-design.png' }, labels: { before: 'Today', after: 'With' }, after_rev_at_pair: 3, before_rev_at_pair: null, made_by: 'owner', made_at: 1 };
    const w = world({ threads: [thread('t1', 3, 'open', 'Files tab should open on the stage folder.')], marks: [mark('m1', 'new', 'F686')], pairs: [pair] });
    await act(async () => void (await w.notes.load()));
    await act(async () => root.render(<Phone notes={w.notes} canWrite />));
    expect(container.querySelectorAll('.ap-rv-pin.cm').length).toBe(1);
    await click(button('✉ Comments 1'));
    expect(q('[role="dialog"][aria-label="Comment threads"]')).toBeTruthy();
    expect(button('Ask the agent')).toBeUndefined();
    await fill(q<HTMLInputElement>('input[aria-label="Reply"]')!, 'Seen on the phone.');
    await click(button('Reply'));
    await click(button('Resolve'));
    expect(w.api.calls.map((c) => c.rest)).toEqual(expect.arrayContaining(['threads/t1/replies', 'threads/t1/resolve']));
    await click(button('Close'));
    await click(button('◈ Marks 1'));
    expect(text()).toContain('Marks are added and moved on a computer.');
    for (const label of ['Move', 'Delete', 'Place again', '⇄ Pair']) expect(button(label)).toBeUndefined();
    await click(button('Close'));
    await click(button('Before'));
    expect(q<HTMLImageElement>('.ap-rv-phone-before')!.alt).toBe('Before: before/03-design.png');
  });
});

describe('S74 on the board and S73 Compare', () => {
  it('On the board: the Marks toggle on Canvas shows n marks on heads and grouped counts on thumbnails', async () => {
    const w = world({ marks: [mark('m1', 'new', 'F686'), mark('m2', 'new', 'F687'), mark('m3', 'partial', 'F690')] });
    await draw(w);
    expect(q('.ap-rv-count.mk')).toBeNull();
    await click(button('◈ Marks'));
    expect(q('.can-fr[data-frame="03-design.html"] .ap-rv-count.mk')!.textContent).toBe('3 marks');
    expect(q('.can-fr[data-frame="03-design.html"] .ap-rv-bubble')!.textContent).toBe('+3');
  });

  it('Compare: the pair Before (an image) is a side; View r2 starts Compare at r2', async () => {
    const pair: FramePair = { id: 'p1', after: '03-design.html', before: { kind: 'image', path: 'before/03-design.png' }, labels: { before: 'Today', after: 'With' }, after_rev_at_pair: 3, before_rev_at_pair: null, made_by: 'owner', made_at: 1 };
    const w = world({ pairs: [pair], threads: [thread('t1', 2, 'open', 'Old')] });
    await draw(w);
    await click(container.querySelector('[aria-label="Open 03-design.html"]'));
    await click(button('Compare'));
    expect(q<HTMLSelectElement>('select[aria-label="Left side"]')!.value).toBe('p:before');
    expect(q<HTMLImageElement>('.ap-rv-cmp-img')!.alt).toBe('Before: before/03-design.png');
    expect(text()).toContain('An image side has no lines to compare.');
    await click(button('Preview'));
    await click(button('✉ Comments 1'));
    await click(button('View r2'));
    expect(q<HTMLSelectElement>('select[aria-label="Left side"]')!.value).toBe('a:2');
  });
});

describe('auto-mode follow-ups (14 Dec)', () => {
  it("another person's thread appears without a reload (the open board reads the notes again)", async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const w = world();
      await draw(w);
      await openPreview();
      await click(button('✉ Comments 0'));
      w.api.view.threads.push(thread('t1', 3, 'open', 'From someone else'));
      await act(async () => void vi.advanceTimersByTime(5000));
      await settle();
      expect(button('✉ Comments 1')).toBeTruthy();
      expect(text()).toContain('From someone else');
    } finally {
      vi.useRealTimers();
    }
  });

  it('a mark pin dragged on the page moves the mark; a plain click only selects it', async () => {
    const w = world({ marks: [mark('m1', 'new', 'F686')] });
    await draw(w);
    await openPreview();
    await click(button('◈ Marks 1'));
    const layer = q<HTMLDivElement>('.ap-rv-layer')!;
    layer.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 500, right: 1000, bottom: 500, x: 0, y: 0, toJSON: () => ({}) });
    const pin = q<HTMLButtonElement>('[data-mark="m1"].ap-rv-pin')!;
    const fire = (type: string, x: number, y: number) =>
      act(async () => void pin.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 }), { pointerId: 1 })));
    await fire('pointerdown', 400, 250);
    await fire('pointermove', 600, 100);
    await fire('pointerup', 600, 100);
    await click(pin);
    await settle();
    const patch = w.api.calls.find((c) => c.method === 'PATCH' && c.rest === 'marks/m1')!.body as { anchor: { x_pct: number; y_pct: number } };
    expect(patch.anchor).toMatchObject({ x_pct: 60, y_pct: 20 });
    expect(w.api.calls.filter((c) => c.method === 'PATCH').length).toBe(1);
    await click(q('[data-mark="m1"].ap-rv-pin'));
    expect(q('[data-mark="m1"].ap-rv-pin')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('phone frame list: a paired row has the read-only Before | After switch', async () => {
    function Rows({ notes }: { notes: ReturnType<typeof world>['notes'] }) {
      const n = usePhoneNotes({ notes, projectId: 'p-1', path: '04-frontend.html', current: 3, canWrite: false });
      return (
        <div>
          {n.rowThumb('03-design.html')}
          {n.rowSwitch('03-design.html')}
          {n.rowSwitch('04-frontend.html')}
        </div>
      );
    }
    const pair: FramePair = { id: 'p1', after: '03-design.html', before: { kind: 'image', path: 'before/03-design.png' }, labels: { before: 'Today', after: 'With' }, after_rev_at_pair: 3, before_rev_at_pair: null, made_by: 'owner', made_at: 1 };
    const w = world({ pairs: [pair] });
    await act(async () => void (await w.notes.load()));
    await act(async () => root.render(<Rows notes={w.notes} />));
    expect(container.querySelectorAll('.ap-rv-seg').length).toBe(1);
    await click(button('Before'));
    expect(q('.mod-th img')).toBeTruthy();
  });
});
