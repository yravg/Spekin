// @vitest-environment jsdom
// Unit tests for 03 Design card thumbnails (.lp-dgrid): real lazy image thumbnails for visual
// assets and visibility-gated, non-interactive scaled previews for HTML boards/wireframes.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AssetThumb, BoardThumb, Thumb } from '../ui/Thumb';
import { BoardsPart } from './StageParts';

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
    observedCount: () => callbacks.size,
  };
}

function must<T>(value: T | null | undefined, label: string): T {
  if (value == null) throw new Error('Expected ' + label);
  return value;
}

async function draw(node: React.ReactNode) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  await act(async () => root.render(node));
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

const rawUrl = (p: string) => '/api/links/milestonium/raw/' + p;

describe('BoardsPart content thumbnails', () => {
  it('renders lazy real image thumbnails for visual assets and falls back on error', async () => {
    const onOpenFile = vi.fn();
    const files = ['design/before-board.png', 'design/logo.svg'];
    const el = await draw(
      <BoardsPart files={files} allFiles={files} onOpenFile={onOpenFile} rawUrl={rawUrl} />,
    );

    expect(el.textContent).toContain('2 assets');
    const imgs = [...el.querySelectorAll('img.lp-dthumb-img')] as HTMLImageElement[];
    expect(imgs).toHaveLength(2);
    const firstImg = must(imgs[0], 'first asset img');
    const secondImg = must(imgs[1], 'second asset img');
    expect(firstImg.getAttribute('src')).toBe('/api/links/milestonium/raw/design/before-board.png');
    expect(firstImg.getAttribute('loading')).toBe('lazy');
    expect(firstImg.getAttribute('alt')).toBe('before-board.png');
    expect(secondImg.getAttribute('src')).toBe('/api/links/milestonium/raw/design/logo.svg');
    expect(secondImg.getAttribute('alt')).toBe('logo.svg');

    // Clicking the thumbnail button opens the asset file.
    const thumbBtn = must(firstImg.closest('button'), 'asset thumb button');
    expect(thumbBtn.getAttribute('aria-label')).toBe('Open visual asset before-board.png');
    await act(async () => thumbBtn.click());
    expect(onOpenFile).toHaveBeenCalledWith('design/before-board.png');

    // Image load failure falls back cleanly to extension chip.
    await act(async () => {
      firstImg.dispatchEvent(new Event('error'));
    });
    expect(el.querySelectorAll('img.lp-dthumb-img')).toHaveLength(1);
    expect(thumbBtn.textContent).toContain('PNG');
  });

  it('visibility-gates non-interactive HTML board preview iframes via IntersectionObserver', async () => {
    const io = installMockIO();
    const onOpenFile = vi.fn();
    const onOpenBoard = vi.fn();
    const files = ['design/F01-home.dc.html', 'design/index.html'];
    const el = await draw(
      <BoardsPart
        files={files}
        allFiles={files}
        onOpenFile={onOpenFile}
        onOpenBoard={onOpenBoard}
        rawUrl={rawUrl}
      />,
    );

    expect(el.textContent).toContain('2 boards');
    const thumbBtns = [...el.querySelectorAll('button.lp-dthumb-media')] as HTMLButtonElement[];
    expect(thumbBtns).toHaveLength(2);
    const firstBtn = must(thumbBtns[0], 'first board thumb');
    const secondBtn = must(thumbBtns[1], 'second board thumb');
    expect(io.observedCount()).toBe(2);

    // Before intersecting: no iframe is mounted, placeholders remain visible.
    expect(el.querySelectorAll('iframe.lp-dthumb-frame')).toHaveLength(0);
    expect(firstBtn.textContent).toContain('Canvas board');
    expect(secondBtn.textContent).toContain('HTML wireframe');

    // Once the first board enters the viewport, its non-interactive scaled iframe mounts.
    await act(async () => io.trigger(firstBtn, true));
    const frames = [...el.querySelectorAll('iframe.lp-dthumb-frame')] as HTMLIFrameElement[];
    expect(frames).toHaveLength(1);
    const frame = must(frames[0], 'board preview iframe');
    expect(frame.getAttribute('src')).toBe('/api/links/milestonium/raw/design/F01-home.dc.html');
    expect(frame.getAttribute('loading')).toBe('lazy');
    expect(frame.getAttribute('tabindex')).toBe('-1');
    expect(frame.getAttribute('aria-hidden')).toBe('true');
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin');
    expect(frame.style.transform).toMatch(/^scale\(/);
    expect(firstBtn.querySelector('.lp-dthumb-shield')).toBeTruthy();

    // Marking the iframe loaded switches it to ready state.
    await act(async () => {
      frame.dispatchEvent(new Event('load'));
    });
    expect(frame.classList.contains('is-ready')).toBe(true);

    // Scrolling off-screen unmounts the iframe so large board sets stay cheap.
    await act(async () => io.trigger(firstBtn, false));
    expect(el.querySelectorAll('iframe.lp-dthumb-frame')).toHaveLength(0);

    // Existing click behaviors: thumbnail opens board, Source button opens raw file.
    await act(async () => firstBtn.click());
    expect(onOpenBoard).toHaveBeenCalledWith('design/F01-home.dc.html');

    const sourceBtns = [...el.querySelectorAll('button')].filter((b) => b.textContent === 'Source');
    expect(sourceBtns).toHaveLength(2);
    await act(async () => must(sourceBtns[0], 'source button').click());
    expect(onOpenFile).toHaveBeenCalledWith('design/F01-home.dc.html');
  });

  it('falls back to icon tiles when rawUrl is unavailable', async () => {
    const files = ['design/index.html', 'design/hero.png'];
    const el = await draw(<BoardsPart files={files} allFiles={files} onOpenFile={vi.fn()} />);

    expect(el.querySelectorAll('iframe')).toHaveLength(0);
    expect(el.querySelectorAll('img')).toHaveLength(0);
    expect(el.textContent).toContain('HTML wireframe');
    expect(el.textContent).toContain('PNG');
  });

  it('uses the promoted ui/Thumb exports (Thumb, AssetThumb, BoardThumb)', async () => {
    const el = await draw(
      <div>
        <AssetThumb path="design/hero.png" src="/api/links/milestonium/raw/design/hero.png" onOpen={vi.fn()} />
        <BoardThumb path="design/home.dc.html" src={null} onOpen={vi.fn()} />
        <Thumb mode="markdown-snippet" path="docs/spec.md" markdown={'# Spec\n## Scope\nDetails'} />
      </div>,
    );
    expect(el.querySelector('[data-thumb-mode="image"]')).not.toBeNull();
    expect(el.querySelector('[data-thumb-mode="iframe-preview"]')).not.toBeNull();
    expect(el.querySelector('[data-thumb-mode="markdown-snippet"]')).not.toBeNull();
  });

  it('Wave C: BoardsPart (linked & 03 Design screens) magnifies BoardThumb and AssetThumb on focus and Escape dismisses', async () => {
    installMockIO();
    const files = ['design/F01-home.dc.html', 'design/before-board.png'];
    const el = await draw(
      <BoardsPart files={files} allFiles={files} onOpenFile={vi.fn()} onOpenBoard={vi.fn()} rawUrl={rawUrl} />,
    );

    const boardBtn = must(el.querySelector('[data-thumb-mode="iframe-preview"]'), 'board thumb') as HTMLButtonElement;
    await act(async () => boardBtn.focus());
    expect(document.querySelector('[data-thumb-zoom="iframe-preview"]')?.getAttribute('aria-label')).toBe(
      'Magnified preview of F01-home.dc.html',
    );
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(document.querySelector('[data-thumb-zoom="iframe-preview"]')).toBeNull();
    await act(async () => boardBtn.blur());

    const assetBtn = must(el.querySelector('[data-thumb-mode="image"]'), 'asset thumb') as HTMLButtonElement;
    await act(async () => assetBtn.focus());
    expect(document.querySelector('[data-thumb-zoom="image"]')?.getAttribute('aria-label')).toBe(
      'Magnified preview of before-board.png',
    );
    await act(async () => assetBtn.blur());
    expect(document.querySelector('[data-thumb-zoom="image"]')).toBeNull();
  });
});
