// @vitest-environment jsdom
// The Design stage of a real project (card OD-A3): the chat sends runs, the files show as sandboxed
// frames on the canvas with Preview and Document views, and failures are said with a next action.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { markAutoSend, type ChatState, type LiveChat } from '../data/chat';
import type { LiveProject } from '../data/live';
import { learnPrompt } from '../style/style-prompts';
import { LiveDesign } from './LiveDesign';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const project: LiveProject = { id: 'p-1', name: 'Budget', idea: 'A one-screen budget tracker for the weekly review.', domain: 'control', createdAt: 1, stages: [], daysLeft: 0, tracked: true };
const idle: ChatState = {
  at: 'ready',
  failure: null,
  turns: [
    { id: 'u1', role: 'user', text: 'A tracker', steps: [] },
    { id: 'a1', role: 'assistant', text: 'Drew it.', steps: ['Write index.html'], status: 'succeeded', agentName: 'Claude Code', tokens: { input_tokens: 1000, output_tokens: 500 } },
  ],
  run: null,
  problem: null,
  frames: [
    { path: 'index.html', title: 'index.html', mtime: 5, size: 450, revision: 2, src: '/od/preview/index.html?v=5' },
    { path: 'pages/about.html', title: 'About', mtime: 6, size: 100, revision: null, src: '/od/preview/pages/about.html?v=6' },
  ],
  takes: [],
  framesProblem: null,
  agent: { id: 'claude', name: 'Claude Code', bin: 'claude', available: true },
  usage: null,
};

function fake(initial: ChatState = idle) {
  let state = initial;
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
  return { chat, change };
}

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  sessionStorage.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
let at = '';
function Where() {
  at = useLocation().pathname;
  return null;
}
async function draw(chat: LiveChat, source: (path: string) => Promise<string> = async () => '<h1>Source of it</h1>') {
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={['/p/p-1/design']}>
        <Where />
        <LiveDesign project={project} chat={chat} readSource={source} />
      </MemoryRouter>,
    ),
  );
  await settle();
}
const text = () => container.textContent ?? '';
const q = <T extends Element>(selector: string) => container.querySelector<T>(selector);
const button = (label: string) => [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === label || b.getAttribute('aria-label') === label);
const click = async (el: Element | null | undefined) => {
  expect(el).toBeTruthy();
  await act(async () => void (el as HTMLElement).click());
  await settle();
};
const type = async (value: string) => {
  const box = q<HTMLTextAreaElement>('textarea[aria-label="Message composer"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, value);
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return box;
};

describe('the Design chat', () => {
  it('reads the project once and shows the conversation with its steps', async () => {
    const { chat } = fake();
    await draw(chat);
    expect(chat.load).toHaveBeenCalled();
    expect(q('.sp-ub')?.textContent).toBe('A tracker');
    expect(q('.sp-ai .h')?.textContent).toContain('Claude Code');
    expect(q('.sp-ai p')?.textContent).toBe('Drew it.');
    expect(text()).toContain('1,500 tokens');
    expect(text()).toContain('Write index.html');
    expect(q('.sp-model')?.textContent).toContain('Claude Code');
    expect(chat.send).not.toHaveBeenCalled();
  });

  it('sends what was typed and empties the box; keeps it when nothing was sent', async () => {
    const { chat } = fake();
    await draw(chat);
    await type('Make it blue');
    await click(button('Send'));
    expect(chat.send).toHaveBeenCalledWith('Make it blue');
    expect(q<HTMLTextAreaElement>('textarea')!.value).toBe('');
    chat.send.mockResolvedValueOnce(false);
    const box = await type('Again');
    await act(async () => void box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    await settle();
    expect(chat.send).toHaveBeenLastCalledWith('Again');
    expect(box.value).toBe('Again');
  });

  it('shows the run state with Stop while a run goes on', async () => {
    const { chat, change } = fake();
    await draw(chat);
    expect(q('.sp-run')).toBeNull();
    await change({ run: { phase: 'working', runId: 'r', startedAt: Date.now(), step: 'Write index.html', agentName: 'Claude Code', tokens: 2400 } });
    expect(q('.sp-run')?.textContent).toContain('Claude Code is working');
    expect(q('.sp-run')?.textContent).toContain('Write index.html');
    expect(button('Send')?.disabled).toBe(true);
    await click(button('Stop run'));
    expect(chat.stop).toHaveBeenCalled();
  });

  it("draws the reply's Markdown, never its HTML, and says who bills the run", async () => {
    const reply = '**Done.**\n\n- one\n- see [docs](https://example.com)\n\n<script>window.pwned = 1</script>';
    const { chat, change } = fake({ ...idle, turns: [{ id: 'u1', role: 'user', text: '**mine** stays as typed', steps: [] }, { id: 'a1', role: 'assistant', text: reply, steps: [], status: 'succeeded' }] });
    await draw(chat);
    expect(q('.sp-ai strong')?.textContent).toBe('Done.');
    expect(container.querySelectorAll('.sp-ai li')).toHaveLength(2);
    expect(q('.sp-ai a')?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(q('.sp-ai a')?.getAttribute('target')).toBe('_blank');
    expect(q('.sp-ai script')).toBeNull();
    expect(q('.sp-ai')?.textContent).toContain('<script>window.pwned = 1</script>');
    expect(q('.sp-ub')?.textContent).toBe('**mine** stays as typed');
    expect(q('.sp-est')?.textContent).toBe('no Spekin credits');
    await change({ run: { phase: 'reserving', runId: null, startedAt: Date.now(), step: '', agentName: 'Claude Code', tokens: 0 } });
    expect(q('.sp-run')?.textContent).toContain('Recording the run');
    expect(q('.sp-run')?.textContent).toContain("Billed by your agent's plan");
    expect(text()).not.toContain('Holding');
  });

  it('shows the words that were asked, not a prompt Spekin wrote, and sends the real prompt again', async () => {
    const learn = learnPrompt(['references/a.png']);
    const { chat } = fake({
      ...idle,
      turns: [
        { id: 'u1', role: 'user', text: 'Change the title\n\n[spekin:edit]\nCSS path: body > h1', steps: [] },
        { id: 'u2', role: 'user', text: learn, steps: [] },
      ],
      problem: { kind: 'run-failed', title: 'The run failed', detail: 'Send the message again.' },
    });
    await draw(chat);
    expect([...container.querySelectorAll('.ap-live-words')].map((e) => e.textContent)).toEqual(['Change the title', 'Learn style from 1 reference']);
    await click(button('Send again'));
    expect(chat.send).toHaveBeenCalledWith(learn);
  });

  it('sends the idea once when Home asked for it', async () => {
    markAutoSend('p-1');
    const { chat } = fake({ ...idle, turns: [], frames: [] });
    await draw(chat);
    expect(chat.send).toHaveBeenCalledTimes(1);
    expect(chat.send).toHaveBeenCalledWith(project.idea);
  });

  it('says what went wrong with the next action', async () => {
    const { chat, change } = fake({ ...idle, problem: { kind: 'run-failed', title: 'The run failed', detail: 'The upstream request failed. Send the message again.' } });
    await draw(chat);
    expect(q('[role="alert"]')?.textContent).toContain('The upstream request failed');
    await click(button('Send again'));
    expect(chat.send).toHaveBeenCalledWith('A tracker');
    await change({ problem: { kind: 'agent-signin', title: 'Claude Code is not signed in', detail: 'Run `claude auth login` in a terminal, then send again.' } });
    await click(button('Check again'));
    expect(chat.checkAgent).toHaveBeenCalled();
    await click(button('Models and usage'));
    expect(at).toBe('/p/p-1/usage');
  });
});

describe('the frames', () => {
  it('draws one sandboxed live preview per file, each a draft with its revision', async () => {
    await draw(fake().chat);
    const frames = [...container.querySelectorAll('.can-fr')];
    expect(frames.map((f) => f.getAttribute('data-frame'))).toEqual(['index.html', 'pages/about.html']);
    for (const frame of frames) {
      expect(frame.classList.contains('draft')).toBe(true);
      expect(frame.querySelector('.dt')?.textContent).toBe('Draft');
      const iframe = frame.querySelector('iframe')!;
      expect(iframe.getAttribute('sandbox')).toBe('allow-scripts');
    }
    expect(frames[0]!.querySelector('.r')?.textContent).toBe('r2');
    expect(frames[0]!.querySelector('iframe')!.getAttribute('src')).toBe('/od/preview/index.html?v=5&spkPageSize=1');
    expect(text()).not.toMatch(/Accepted/);
  });

  it('opens the selected frame in Preview and shows its source in Document', async () => {
    const source = vi.fn(async (path: string) => 'SOURCE ' + path);
    await draw(fake().chat, source);
    await click(button('Select About'));
    await click(button('Preview'));
    const preview = q<HTMLIFrameElement>('.ap-live-preview iframe')!;
    expect(preview.getAttribute('src')).toBe('/od/preview/pages/about.html?v=6&spkPageSize=1');
    expect(preview.getAttribute('sandbox')).toBe('allow-scripts');
    await click(button('Document'));
    expect(source).toHaveBeenCalledWith('pages/about.html');
    expect(q('.ap-live-source')?.textContent).toBe('SOURCE pages/about.html');
    expect(q('.sp-doc h2')?.textContent).toBe('About');
    await click(button('Canvas'));
    expect(container.querySelectorAll('.can-fr')).toHaveLength(2);
  });

  it('draws each thumbnail as tall as its page says, only from its own frame (finding 8)', async () => {
    await draw(fake().chat);
    const [first, second] = [...container.querySelectorAll<HTMLElement>('.can-fr')];
    const page = first!.querySelector('iframe')!;
    const tell = (data: unknown, source: Window | null) => act(async () => void window.dispatchEvent(new MessageEvent('message', { data, source })));
    expect(first!.getAttribute('data-page-height')).toBe('900');
    // Another window's word does not count.
    await tell({ type: 'spk:page-size', height: 3600 }, window);
    expect(first!.getAttribute('data-page-height')).toBe('900');
    await tell({ type: 'spk:page-size', height: 3600 }, page.contentWindow);
    expect(first!.getAttribute('data-page-height')).toBe('3600');
    expect(first!.querySelector<HTMLElement>('.can-fb')!.style.height).toBe('900px');
    expect(page.style.height).toBe('3600px');
    expect(second!.getAttribute('data-page-height')).toBe('900');
    // Eight screens at most; never less than one; other messages are ignored.
    await tell({ type: 'spk:page-size', height: 1e9 }, page.contentWindow);
    expect(first!.getAttribute('data-page-height')).toBe('7200');
    await tell({ type: 'spk:page-size', height: 10 }, page.contentWindow);
    expect(first!.getAttribute('data-page-height')).toBe('900');
    await tell({ type: 'other', height: 2000 }, page.contentWindow);
    expect(first!.getAttribute('data-page-height')).toBe('900');
  });

  it('fits a 1280 px page to a narrower Preview, as tall as the page, with a 100 % choice (finding 7)', async () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    const room = (name: string, size: number) =>
      function (this: HTMLElement) {
        return this.classList.contains(name) ? size : 0;
      };
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(room('ap-live-scroll', 960));
    const height = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(room('ap-live-scroll', 600));
    try {
      await draw(fake().chat);
      await click(button('Preview'));
      const preview = q<HTMLIFrameElement>('.ap-live-preview iframe')!;
      expect(q('.ap-live-preview')!.getAttribute('data-scale')).toBe('0.7500');
      expect(preview.style.width).toBe('1280px');
      expect(preview.style.height).toBe('800px');
      expect(preview.style.transform).toBe('scale(0.75)');
      expect(q<HTMLElement>('.ap-live-sizer')!.style.width).toBe('960px');
      // The page says it is 2400 px tall: the frame takes all of it, so the page never scrolls inside.
      await act(async () => void window.dispatchEvent(new MessageEvent('message', { data: { type: 'spk:page-size', height: 2400, width: 1280, view: 1280 }, source: preview.contentWindow })));
      expect(preview.style.height).toBe('2400px');
      expect(q<HTMLElement>('.ap-live-sizer')!.style.height).toBe('1800px');
      expect(q('.ap-live-preview')!.getAttribute('data-page-width')).toBe('1280');
      // 100 %: the page at its own size; the work area scrolls sideways.
      await click(button('100 %'));
      expect(q('.ap-live-preview')!.getAttribute('data-scale')).toBe('1.0000');
      expect(preview.style.transform).toBe('');
      expect(q<HTMLElement>('.ap-live-sizer')!.style.width).toBe('1280px');
      await click(button('Fit width'));
      expect(preview.style.transform).toBe('scale(0.75)');
    } finally {
      width.mockRestore();
      height.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it('lists the uploaded images of the project under the board, and opens one with its path to copy (finding 14)', async () => {
    const images = [
      { path: 'before/review-board.png', name: 'review-board.png', folder: 'before', size: 2048, mtime: 3 },
      { path: 'logo.png', name: 'logo.png', folder: '', size: 512, mtime: 4 },
    ];
    await draw(fake({ ...idle, images }).chat);
    const tiles = [...container.querySelectorAll('.ap-live-image')];
    expect(tiles.map((t) => t.getAttribute('data-image'))).toEqual(['before/review-board.png', 'logo.png']);
    expect(tiles[0]!.querySelector('.fd')?.textContent).toBe('before/');
    expect(tiles[1]!.querySelector('.fd')?.textContent).toBe('project top');
    expect(tiles[0]!.querySelector('img')!.getAttribute('src')).toBe('/od/api/projects/p-1/raw/before/review-board.png?v=3');
    // Images are not frames.
    expect(container.querySelectorAll('.can-fr')).toHaveLength(2);
    await click(button('Open image before/review-board.png'));
    // The viewer sits over the whole window, outside the board.
    const view = document.body.querySelector('[role="dialog"][aria-label="Image before/review-board.png"]')!;
    const inView = (label: string) => [...view.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
    expect(view.querySelector('code')?.textContent).toBe('before/review-board.png');
    const copy = vi.fn(() => true);
    Object.defineProperty(document, 'execCommand', { value: copy, configurable: true });
    await click(inView('Copy path'));
    expect(copy).toHaveBeenCalledWith('copy');
    expect(inView('Path copied')).toBeTruthy();
    await click(inView('Close'));
    expect(document.body.querySelector('.ap-live-imgview')).toBeNull();
  });

  it('shows no image section when the project has none', async () => {
    await draw(fake().chat);
    expect(q('.ap-live-images')).toBeNull();
  });

  it('a changed file shows its new version', async () => {
    const { chat, change } = fake();
    await draw(chat);
    await change({ frames: [{ ...idle.frames[0]!, mtime: 9, revision: 3, src: '/od/preview/index.html?v=9' }] });
    expect(q('.can-fr .r')?.textContent).toBe('r3');
    expect(q('.can-fr iframe')?.getAttribute('src')).toBe('/od/preview/index.html?v=9&spkPageSize=1');
  });

  it('says there is nothing yet, and when the conversation cannot be read', async () => {
    const { chat, change } = fake({ ...idle, turns: [], frames: [] });
    await draw(chat);
    expect(text()).toContain('No frames yet');
    await change({ at: 'failed', failure: 'no answer' });
    expect(q('[role="alert"]')?.textContent).toContain('no answer');
    await click(button('Try again'));
    expect(chat.load).toHaveBeenCalledTimes(2);
  });

  it('fills the Design chat from an example prompt chip on the empty board', async () => {
    await draw(fake({ ...idle, turns: [], frames: [] }).chat);
    const chip = button('Design the home screen for this project');
    expect(chip).toBeTruthy();
    await click(chip!);
    expect(q<HTMLTextAreaElement>('textarea[aria-label="Message composer"]')!.value).toBe('Design the home screen for this project');
  });
});
