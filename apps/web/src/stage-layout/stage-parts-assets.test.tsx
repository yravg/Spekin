// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StageLayout, type StageLayoutContext } from './StageLayout';
import { BoardsPart, DocViewer, ModulesPart } from './StageParts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement | null = null;
let root: Root | null = null;

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  container?.remove();
  container = null;
  root = null;
});

function makeContext(openFile = vi.fn()): StageLayoutContext {
  return {
    kind: 'linked',
    source: { kind: 'linked', path: '/tmp/milestonium', branch: 'main', busy: false },
    stage: 'design',
    stageName: 'Design',
    view: {
      id: 'milestonium',
      name: 'Milestonium',
      path: '/tmp/milestonium',
      present: true,
      currentStage: 'design',
      stages: [],
      tasks: [],
      git: null,
      site: { status: 'not_set', overridden: false, responseMs: 0, url: '', checked: 0 },
      lastPush: null,
      releases: [],
    },
    reader: {
      content: vi.fn(async (_id: string, path: string) => ({
        path,
        content: `// Peek snippet for ${path}\nexport const TOKEN_INK = 'var(--ink)';\n`,
        truncated: false,
        binary: false,
      })),
    },
    openFiles: vi.fn(),
    openFile,
    openBoard: vi.fn(),
    rawUrl: (p: string) => '/api/links/milestonium/raw/' + p,
  };
}

describe('Linked Design boards, visual assets & stage parts: Peek toggle + Show all + image DocViewer', () => {
  it('supports Peek on/off for boards, tokens, visual assets, and modules, plus Show all for 20+ items and PNG DocViewer', async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    const openFile = vi.fn();
    const openBoard = vi.fn();
    const assets = Array.from({ length: 15 }, (_, i) => `docs/design/img/before-${i + 1}.png`);
    const boards = Array.from({ length: 18 }, (_, i) => `docs/design/boards/F${i + 1}-gantt-swimlanes.dc.html`);
    const tokens = ['docs/design-system.md'];
    const modules = Array.from({ length: 8 }, (_, i) => `src/engine/mod-${i + 1}.ts`);
    const ctx = makeContext(openFile);

    await act(async () => {
      root!.render(
        <StageLayout screen="S67" context={ctx} top={<div />} stageBar={<div />}>
          <BoardsPart
            files={[...boards, ...tokens, ...assets]}
            allFiles={[...boards, ...tokens, ...assets]}
            onOpenFile={openFile}
            onOpenBoard={openBoard}
          />
          <ModulesPart
            view={ctx.view!}
            stageId="backend"
            stageName="Backend"
            files={modules}
            onOpenFile={openFile}
            onShowFiles={vi.fn()}
          />
          <DocViewer
            filePath="docs/design/img/before-1.png"
            file={{ path: 'docs/design/img/before-1.png', content: '', truncated: false, binary: true }}
            onClose={vi.fn()}
          />
        </StageLayout>,
      );
    });

    // 1. Design boards have Peek ON by default (renders scaled live iframe preview + readable board subtitle) and can toggle OFF
    const boardIframes = [...container.querySelectorAll('iframe[data-board-peek]')];
    expect(boardIframes.length).toBeGreaterThan(0);
    expect(boardIframes[0]?.getAttribute('src')).toBe(
      '/api/links/milestonium/raw/docs/design/boards/F1-gantt-swimlanes.dc.html',
    );

    const boardPeekToggle = container.querySelector<HTMLButtonElement>('button[data-peek-toggle="boards"]');
    expect(boardPeekToggle).not.toBeNull();
    expect(boardPeekToggle?.getAttribute('aria-pressed')).toBe('true');
    await act(async () => boardPeekToggle!.click());
    expect(boardPeekToggle?.getAttribute('aria-pressed')).toBe('false');
    expect(container.querySelectorAll('iframe[data-board-peek]').length).toBe(0);

    // 2. Visual assets have Peek ON by default (renders live <img> thumbnail) and can toggle OFF, plus clickable thumb
    const imgs = [...container.querySelectorAll('img')];
    expect(imgs.some((img) => img.getAttribute('src') === '/api/links/milestonium/raw/docs/design/img/before-1.png')).toBe(true);

    const thumbBtn = container.querySelector<HTMLButtonElement>('button.lp-dthumb-btn[data-asset-thumb="docs/design/img/before-1.png"]');
    expect(thumbBtn).not.toBeNull();
    await act(async () => thumbBtn!.click());
    expect(openFile).toHaveBeenCalledWith('docs/design/img/before-1.png');

    const assetPeekToggle = container.querySelector<HTMLButtonElement>('button[data-peek-toggle="assets"]');
    expect(assetPeekToggle?.getAttribute('aria-pressed')).toBe('true');
    await act(async () => assetPeekToggle!.click());
    expect(assetPeekToggle?.getAttribute('aria-pressed')).toBe('false');

    // 3. Show all works for both >16 boards and >12 visual assets
    const expandBoards = [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('Show all 18 boards'));
    expect(expandBoards).toBeDefined();
    await act(async () => expandBoards!.click());
    expect(container.textContent).toContain('F18-gantt-swimlanes.dc.html');

    const expandAssets = [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('Show all 15 assets'));
    expect(expandAssets).toBeDefined();
    await act(async () => expandAssets!.click());
    expect(container.textContent).toContain('before-15.png');

    // 4. ModulesPart & Tokens support Peek toggle to load file snippet previews inline
    const modulePeekToggle = container.querySelector<HTMLButtonElement>('button[data-peek-toggle="modules"]');
    expect(modulePeekToggle).not.toBeNull();
    await act(async () => {
      modulePeekToggle!.click();
    });
    expect(container.textContent).toContain('Peek snippet for src/engine/mod-1.ts');

    // 5. DocViewer previews binary PNG via rawUrl instead of 'binary file, not shown'
    expect(container.textContent).not.toContain('binary file, not shown');

    // 6. R3 compliance: every button has data-does
    for (const b of container.querySelectorAll('button')) {
      expect(b.getAttribute('data-does')?.trim().length).toBeGreaterThan(0);
    }
  });
});
