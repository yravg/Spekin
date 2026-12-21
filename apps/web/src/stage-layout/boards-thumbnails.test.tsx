// @vitest-environment jsdom
// Unit tests for 03 Design card thumbnails (.lp-dgrid): real lazy image thumbnails for visual
// assets and visibility-gated, non-interactive scaled previews for HTML boards/wireframes.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AssetThumb, BoardThumb, Thumb } from '../ui/Thumb';
import { BoardsPart, ModulesPart } from './StageParts';
import { StageAbout } from './StageMain';
import { StageLayout, type StageLayoutContext } from './StageLayout';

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
  await act(async () => root.render(<MemoryRouter>{node}</MemoryRouter>));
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

  it('reaches all 247 design boards (including board 247) without silent truncation and opens exact paths', async () => {
    installMockIO();
    const onOpenFile = vi.fn();
    const onOpenBoard = vi.fn();
    const boards = Array.from({ length: 247 }, (_, i) => {
      const n = String(i + 1).padStart(3, '0');
      return i === 0 ? 'design/wireframe.html' : `design/boards/F${n}-board-${n}.dc.html`;
    });
    const el = await draw(
      <BoardsPart
        files={boards}
        allFiles={boards}
        onOpenFile={onOpenFile}
        onOpenBoard={onOpenBoard}
        rawUrl={rawUrl}
      />,
    );

    const section = must(el.querySelector('[data-design-section="boards"]'), 'boards section');
    expect(section.textContent).toContain('247 boards');
    expect(section.textContent).toContain('Showing 16 of 247');
    expect(section.querySelectorAll('.lp-dcard')).toHaveLength(16);

    // Progressive expand: Show 24 more -> 40 boards in a keyboard-focusable scrollable region.
    const showMoreBtn = must(
      [...section.querySelectorAll('button')].find((b) => b.textContent === 'Show 24 more'),
      'Show 24 more button',
    );
    await act(async () => showMoreBtn.click());
    expect(section.querySelectorAll('.lp-dcard')).toHaveLength(40);
    const listAfterMore = must(section.querySelector('[data-design-list="boards"]'), 'boards list');
    expect(listAfterMore.classList.contains('lp-dgrid-scroll')).toBe(true);
    expect(listAfterMore.getAttribute('role')).toBe('region');
    expect(listAfterMore.getAttribute('tabindex')).toBe('0');

    // Expand all: candidate count (247) matches rendered card count (247), including final board 247.
    const showAllBtn = must(
      [...section.querySelectorAll('button')].find((b) => b.textContent === 'Show all 247'),
      'Show all 247 button',
    );
    await act(async () => showAllBtn.click());
    expect(section.querySelectorAll('.lp-dcard')).toHaveLength(boards.length);
    expect(section.textContent).toContain('Showing all 247');

    const finalPath = 'design/boards/F247-board-247.dc.html';
    const finalCard = must(section.querySelector(`.lp-dcard[data-path="${finalPath}"]`), 'board 247 card');
    const finalThumb = must(finalCard.querySelector('button.lp-dthumb-media'), 'board 247 thumb') as HTMLButtonElement;
    const finalNameBtn = must(finalCard.querySelector('button.lp-file'), 'board 247 name btn') as HTMLButtonElement;
    const finalSourceBtn = must(
      [...finalCard.querySelectorAll('button')].find((b) => b.textContent === 'Source'),
      'board 247 Source btn',
    );
    expect(finalNameBtn.textContent).toContain('F247-board-247.dc.html');

    await act(async () => finalThumb.click());
    expect(onOpenBoard).toHaveBeenLastCalledWith(finalPath);
    await act(async () => finalNameBtn.click());
    expect(onOpenBoard).toHaveBeenCalledTimes(2);
    expect(onOpenBoard).toHaveBeenLastCalledWith(finalPath);
    await act(async () => finalSourceBtn.click());
    expect(onOpenFile).toHaveBeenLastCalledWith(finalPath);

    // Collapse back with Show fewer.
    const showFewerBtn = must(
      [...section.querySelectorAll('button')].find((b) => b.textContent === 'Show fewer'),
      'Show fewer button',
    );
    await act(async () => showFewerBtn.click());
    expect(section.querySelectorAll('.lp-dcard')).toHaveLength(16);

    // Filter directly reaches board 247 even while collapsed.
    const filterInput = must(
      section.querySelector('input[aria-label="Filter design boards"]'),
      'boards filter input',
    ) as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(filterInput, 'F247');
      filterInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(section.querySelectorAll('.lp-dcard')).toHaveLength(1);
    expect(section.querySelector(`.lp-dcard[data-path="${finalPath}"]`)).not.toBeNull();
    expect(section.textContent).toContain('1 matching of 247');

    const clearBtn = must(
      section.querySelector('button[aria-label="Clear filter design boards"]'),
      'clear boards filter button',
    ) as HTMLButtonElement;
    await act(async () => clearBtn.click());
    expect(section.querySelectorAll('.lp-dcard')).toHaveLength(16);
  });

  it('reaches all 104 visual assets (including asset 104) without silent truncation and opens exact paths', async () => {
    const onOpenFile = vi.fn();
    const assets = Array.from({ length: 104 }, (_, i) => {
      const n = String(i + 1).padStart(3, '0');
      return `design/assets/asset-${n}.png`;
    });
    const el = await draw(
      <BoardsPart files={assets} allFiles={assets} onOpenFile={onOpenFile} rawUrl={rawUrl} />,
    );

    const section = must(el.querySelector('[data-design-section="assets"]'), 'assets section');
    expect(section.textContent).toContain('104 assets');
    expect(section.textContent).toContain('Showing 12 of 104');
    expect(section.querySelectorAll('.lp-dcard')).toHaveLength(12);

    // Expand all: candidate count (104) matches rendered card count (104), including final asset 104.
    const showAllBtn = must(
      [...section.querySelectorAll('button')].find((b) => b.textContent === 'Show all 104'),
      'Show all 104 button',
    );
    await act(async () => showAllBtn.click());
    expect(section.querySelectorAll('.lp-dcard')).toHaveLength(assets.length);
    expect(section.textContent).toContain('Showing all 104');

    const listEl = must(section.querySelector('[data-design-list="assets"]'), 'assets list');
    expect(listEl.classList.contains('lp-dgrid-scroll')).toBe(true);
    expect(listEl.getAttribute('role')).toBe('region');
    expect(listEl.getAttribute('tabindex')).toBe('0');

    const finalPath = 'design/assets/asset-104.png';
    const finalCard = must(section.querySelector(`.lp-dcard[data-path="${finalPath}"]`), 'asset 104 card');
    const finalImg = must(finalCard.querySelector('img.lp-dthumb-img'), 'asset 104 img') as HTMLImageElement;
    expect(finalImg.getAttribute('src')).toBe('/api/links/milestonium/raw/' + finalPath);
    expect(finalImg.getAttribute('loading')).toBe('lazy');

    const finalThumb = must(finalCard.querySelector('button.lp-dthumb-media'), 'asset 104 thumb') as HTMLButtonElement;
    const finalNameBtn = must(finalCard.querySelector('button.lp-file'), 'asset 104 name btn') as HTMLButtonElement;
    await act(async () => finalThumb.click());
    expect(onOpenFile).toHaveBeenLastCalledWith(finalPath);
    await act(async () => finalNameBtn.click());
    expect(onOpenFile).toHaveBeenCalledTimes(2);
    expect(onOpenFile).toHaveBeenLastCalledWith(finalPath);

    // Filter reaches asset 104 directly.
    const filterInput = must(
      section.querySelector('input[aria-label="Filter visual assets"]'),
      'assets filter input',
    ) as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(filterInput, 'asset-104');
      filterInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(section.querySelectorAll('.lp-dcard')).toHaveLength(1);
    expect(section.querySelector(`.lp-dcard[data-path="${finalPath}"]`)).not.toBeNull();
    expect(section.textContent).toContain('1 matching of 104');
  });

  it('expands design system & tokens beyond 12 files without silent truncation', async () => {
    const onOpenFile = vi.fn();
    const tokens = Array.from({ length: 18 }, (_, i) => `design/tokens/token-${String(i + 1).padStart(2, '0')}.css`);
    const el = await draw(<BoardsPart files={tokens} allFiles={tokens} onOpenFile={onOpenFile} rawUrl={rawUrl} />);

    const section = must(el.querySelector('[data-design-section="tokens"]'), 'tokens section');
    expect(section.textContent).toContain('18 files');
    expect(section.textContent).toContain('Showing 12 of 18');
    expect(section.querySelectorAll('li')).toHaveLength(12);

    const showAllBtn = must(
      [...section.querySelectorAll('button')].find((b) => b.textContent === 'Show all 18'),
      'Show all 18 button',
    );
    await act(async () => showAllBtn.click());
    expect(section.querySelectorAll('li')).toHaveLength(18);
    const lastTokenBtn = must(
      [...section.querySelectorAll<HTMLButtonElement>('button.lp-file')].find((b) => b.textContent === 'design/tokens/token-18.css'),
      'token 18 button',
    );
    await act(async () => lastTokenBtn.click());
    expect(onOpenFile).toHaveBeenCalledWith('design/tokens/token-18.css');
  });

  it('empty boards state offers Link a folder and Open Design frames for native projects', async () => {
    const onLink = vi.fn();
    const context: StageLayoutContext = {
      kind: 'native',
      source: { kind: 'native', path: null, branch: 'No git', onLink },
      stage: 'design',
      stageName: 'Design',
      view: {
        id: 'proj-empty-design',
        name: 'Empty Design',
        path: '',
        present: true,
        currentStage: 'design',
        git: null,
        stages: [],
        tasks: [],
        site: { status: '', overridden: false, responseMs: 0, url: '', checked: 0 },
        lastPush: null,
        releases: [],
      },
      reader: null,
      openFiles: () => undefined,
      openFile: () => undefined,
    };
    const el = await draw(
      <StageLayout
        screen="S67"
        context={context}
        top={null}
        stageBar={null}
      >
        <BoardsPart files={[]} allFiles={[]} onOpenFile={vi.fn()} />
      </StageLayout>,
    );

    expect(el.textContent).toContain('Link a project folder');
    const linkBtn = must(
      [...el.querySelectorAll('button')].find((b) => b.textContent === 'Link a folder'),
      'Link a folder',
    );
    const framesBtn = must(
      [...el.querySelectorAll('button')].find((b) => b.textContent === 'Open Design frames'),
      'Open Design frames',
    );
    await act(async () => linkBtn.click());
    expect(onLink).toHaveBeenCalledTimes(1);
    expect(framesBtn.getAttribute('data-does')).toContain('Design frames');
  });

  it('empty Modules state offers Link a folder and Open Files for native projects', async () => {
    const onLink = vi.fn();
    const onShowFiles = vi.fn();
    const context: StageLayoutContext = {
      kind: 'native',
      source: { kind: 'native', path: null, branch: 'No git', onLink },
      stage: 'frontend',
      stageName: 'Frontend',
      view: {
        id: 'proj-empty-modules',
        name: 'Empty Modules',
        path: '',
        present: true,
        currentStage: 'frontend',
        git: null,
        stages: [],
        tasks: [],
        site: { status: '', overridden: false, responseMs: 0, url: '', checked: 0 },
        lastPush: null,
        releases: [],
      },
      reader: null,
      openFiles: () => undefined,
      openFile: () => undefined,
    };
    const el = await draw(
      <StageLayout screen="S68" context={context} top={null} stageBar={null}>
        <ModulesPart
          view={context.view!}
          stageId="frontend"
          stageName="Frontend"
          files={[]}
          onOpenFile={vi.fn()}
          onShowFiles={onShowFiles}
        />
      </StageLayout>,
    );

    expect(el.textContent).toContain('Link a project folder');
    const linkBtn = must([...el.querySelectorAll('button')].find((b) => b.textContent === 'Link a folder'), 'Link a folder');
    const filesBtn = must([...el.querySelectorAll('button')].find((b) => b.textContent === 'Open Files'), 'Open Files');
    await act(async () => linkBtn.click());
    expect(onLink).toHaveBeenCalledTimes(1);
    await act(async () => filesBtn.click());
    expect(onShowFiles).toHaveBeenCalledTimes(1);
  });

  it('About copy names stage files instead of Nothing written when files exist', async () => {
    const context: StageLayoutContext = {
      kind: 'native',
      source: { kind: 'native', path: null, branch: 'No git' },
      stage: 'design',
      stageName: 'Design',
      view: {
        id: 'proj-about-files',
        name: 'About files',
        path: '',
        present: true,
        currentStage: 'design',
        git: null,
        stages: [{ id: 'design', name: 'Design', files: ['design/a.dc.html', 'design/b.dc.html'], summary: '' }],
        tasks: [],
        site: { status: '', overridden: false, responseMs: 0, url: '', checked: 0 },
        lastPush: null,
        releases: [],
      },
      reader: null,
      openFiles: () => undefined,
      openFile: () => undefined,
    };
    const el = await draw(
      <StageLayout screen="S67" context={context} top={null} stageBar={null}>
        <StageAbout />
      </StageLayout>,
    );
    expect(el.textContent).toContain('No summary yet for Design. 2 stage files are listed below.');
    expect(el.textContent).not.toContain('Nothing written yet for Design');
  });
});
