// @vitest-environment jsdom
// Unit tests for Wave A Deliverable 2: type-aware Files tab previews in FilesExplorer (F715/F716).
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StageReader, StageView } from './stage-data';
import { FilesExplorer } from './StageParts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type IOEntry = { target: Element; isIntersecting: boolean };
type IOCallback = (entries: IOEntry[]) => void;

let mounted: Array<{ el: HTMLElement; root: Root }> = [];
const origIO = globalThis.IntersectionObserver;

function installMockIO() {
  const callbacks = new Map<Element, IOCallback>();
  class MockIntersectionObserver {
    private cb: IOCallback;
    constructor(cb: IOCallback) {
      this.cb = cb;
    }
    observe(target: Element) {
      callbacks.set(target, this.cb);
    }
    unobserve(target: Element) {
      callbacks.delete(target);
    }
    disconnect() {
      for (const [el, cb] of callbacks) {
        if (cb === this.cb) callbacks.delete(el);
      }
    }
  }
  globalThis.IntersectionObserver = MockIntersectionObserver as unknown as typeof IntersectionObserver;
  return {
    trigger(target: Element, isIntersecting: boolean) {
      const cb = callbacks.get(target);
      if (!cb) throw new Error('element is not observed');
      cb([{ target, isIntersecting }]);
    },
  };
}

function must<T>(value: T | null | undefined, label: string): T {
  if (value == null) throw new Error('Expected ' + label);
  return value;
}

const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));

async function draw(node: React.ReactNode) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  await act(async () => root.render(node));
  await settle();
  mounted.push({ el, root });
  return el;
}

afterEach(async () => {
  for (const m of mounted) {
    await act(async () => m.root.unmount());
    m.el.remove();
  }
  mounted = [];
  globalThis.IntersectionObserver = origIO;
});

function makeView(): StageView {
  return {
    id: 'demo-proj',
    name: 'Demo Project',
    path: '/tmp/demo-proj',
    present: true,
    currentStage: 'design',
    git: { branch: 'main', upstream: 'origin/main', dirty: 0, ahead: 0 },
    site: { status: 'unchecked', overridden: false, responseMs: 0, url: '', checked: 0 },
    lastPush: null,
    releases: [],
    tasks: [],
    stages: [
      {
        id: 'design',
        name: 'Design',
        files: [
          'PRD.md',
          'hero.png',
          'logo.svg',
          'home.dc.html',
          'tokens.json',
        ],
        summary: '',
      },
    ],
  };
}

const makeReader = (): StageReader => ({
  content: vi.fn(async (_id: string, path: string) => {
    if (path === 'PRD.md') {
      return {
        path,
        content: '# Variance Dashboard\nStatus: Accepted\n## Goals\nTrack **budget variance** across all yards.',
        truncated: false,
        binary: false,
      };
    }
    return { path, content: '{}', truncated: false, binary: false };
  }),
});

const rawUrl = (p: string) => '/api/links/demo-proj/raw/' + p;

describe('FilesExplorer type-aware previews (F715/F716)', () => {
  it('renders markdown snippets, image thumbnails, gated HTML iframes, and preserves plain rows + actions', async () => {
    const io = installMockIO();
    const onOpenFile = vi.fn();
    const onOpenBoard = vi.fn();
    const reader = makeReader();

    const el = await draw(
      <FilesExplorer
        view={makeView()}
        stageId="design"
        selectedFile={null}
        onRefresh={vi.fn()}
        onOpenFile={onOpenFile}
        onOpenBoard={onOpenBoard}
        source={reader}
        rawUrl={rawUrl}
      />,
    );

    // Counts and .lp-file count stay exact (5 files in root).
    expect(el.querySelector('.lp-fz-counts')?.textContent).toBe('0 folders · 5 files');
    expect(el.querySelectorAll('.lp-fz-list .lp-file')).toHaveLength(5);

    // 1. Markdown preview via ui/Markdown: title, first heading, status, and rendered body.
    const mdRow = must(el.querySelector('[data-preview-type="markdown"]'), 'markdown row');
    expect(mdRow.querySelector('.lp-dthumb-md-title')?.textContent).toBe('Variance Dashboard');
    expect(mdRow.querySelector('.lp-dthumb-md-status')?.textContent).toBe('Accepted');
    expect(mdRow.querySelector('.lp-dthumb-md-h')?.textContent).toBe('Goals');
    expect(mdRow.querySelector('.ap-md strong')?.textContent).toBe('budget variance');

    // 2. Image thumbnails for png and svg.
    const imgs = [...el.querySelectorAll('[data-preview-type="image"] img.lp-dthumb-img')] as HTMLImageElement[];
    expect(imgs).toHaveLength(2);
    expect(imgs[0]!.getAttribute('src')).toBe('/api/links/demo-proj/raw/hero.png');
    expect(imgs[0]!.getAttribute('loading')).toBe('lazy');
    expect(imgs[1]!.getAttribute('src')).toBe('/api/links/demo-proj/raw/logo.svg');

    // 3. HTML canvas preview is IntersectionObserver-gated.
    const htmlRow = must(el.querySelector('[data-preview-type="html"]'), 'html row');
    const htmlThumb = must(htmlRow.querySelector('button.lp-dthumb-media'), 'html thumb');
    expect(htmlRow.querySelector('iframe')).toBeNull();

    await act(async () => io.trigger(htmlThumb, true));
    const frame = must(htmlRow.querySelector('iframe.lp-dthumb-frame'), 'html iframe') as HTMLIFrameElement;
    expect(frame.getAttribute('src')).toBe('/api/links/demo-proj/raw/home.dc.html');
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin');
    expect(htmlRow.querySelector('.lp-dthumb-shield')).toBeTruthy();

    // Unmounts when scrolled off-screen.
    await act(async () => io.trigger(htmlThumb, false));
    expect(htmlRow.querySelector('iframe')).toBeNull();

    // Clicking HTML thumb opens board; clicking Source opens raw file in viewer.
    await act(async () => (htmlThumb as HTMLButtonElement).click());
    expect(onOpenBoard).toHaveBeenCalledWith('home.dc.html');

    const htmlSourceBtn = [...htmlRow.querySelectorAll('button')].find((b) => b.textContent === 'Source');
    await act(async () => must(htmlSourceBtn, 'html source button').click());
    expect(onOpenFile).toHaveBeenCalledWith('home.dc.html');

    // 4. Plain text/code row (tokens.json) stays a clean text-only .lp-file row.
    const jsonBtn = [...el.querySelectorAll('.lp-fz-list .lp-file')].find((b) => b.textContent === 'tokens.json');
    expect(jsonBtn?.closest('[data-preview-type]')).toBeNull();
    await act(async () => (must(jsonBtn, 'json file button') as HTMLButtonElement).click());
    expect(onOpenFile).toHaveBeenCalledWith('tokens.json');
  });

  it('Wave C: FilesExplorer thumbnails reveal magnified preview on hover/focus across markdown, image, and html rows', async () => {
    installMockIO();
    const el = await draw(
      <FilesExplorer
        view={makeView()}
        stageId="design"
        selectedFile={null}
        onRefresh={vi.fn()}
        onOpenFile={vi.fn()}
        onOpenBoard={vi.fn()}
        source={makeReader()}
        rawUrl={rawUrl}
      />,
    );

    const mdThumb = must(el.querySelector('[data-preview-type="markdown"] button.lp-dthumb-media'), 'md thumb') as HTMLButtonElement;
    await act(async () => mdThumb.focus());
    expect(document.querySelector('[data-thumb-zoom="markdown-snippet"]')?.getAttribute('aria-label')).toBe('Magnified preview of PRD.md');

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(document.querySelector('[data-thumb-zoom="markdown-snippet"]')).toBeNull();
    await act(async () => mdThumb.blur());

    const htmlThumb = must(el.querySelector('[data-preview-type="html"] button.lp-dthumb-media'), 'html thumb') as HTMLButtonElement;
    await act(async () => {
      htmlThumb.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true, clientX: 220, clientY: 180 }));
    });
    expect(document.querySelector('[data-thumb-zoom="iframe-preview"]')?.getAttribute('aria-label')).toBe('Magnified preview of home.dc.html');
    await act(async () => {
      htmlThumb.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }));
    });
    expect(document.querySelector('[data-thumb-zoom="iframe-preview"]')).toBeNull();
  });
});
