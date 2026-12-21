// @vitest-environment jsdom
// Unit tests for Wave A Deliverable 3: Home S65-S72 visual stage pipeline strip + real per-project
// thumbnails with frame-icon fallback, and SamplesHome consistency.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { pickProjectCapture, type LinkedFolder } from '../data/links';
import { LinkedCard } from './LinkFolder';
import { SamplesHome } from './SamplesHome';
import { STAGE_NAMES, STAGE_SCREEN_IDS, StageProgress } from './StageProgress';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mounted: Array<{ el: HTMLElement; root: Root }> = [];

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
});

describe('Home S65-S72 pipeline strip & project thumbnails', () => {
  it('StageProgress renders 8 S65-S72 pipeline segments with done/current/upcoming states and accessible text', async () => {
    const marks = STAGE_NAMES.map((name, i) => ({
      name,
      tone: i < 2 ? ('ok' as const) : i === 2 ? ('half' as const) : ('ring' as const),
    }));
    const el = await draw(<StageProgress marks={marks} />);

    const segs = [...el.querySelectorAll('.int-pipe-track [data-stage-screen]')];
    expect(segs).toHaveLength(8);
    expect(segs.map((s) => s.getAttribute('data-stage-screen'))).toEqual([...STAGE_SCREEN_IDS]);
    expect(segs.map((s) => s.getAttribute('data-stage-state'))).toEqual([
      'done',
      'done',
      'current',
      'upcoming',
      'upcoming',
      'upcoming',
      'upcoming',
      'upcoming',
    ]);
    expect(el.querySelector('.int-cm em')?.textContent).toBe('2 of 8 ready · Design in progress');
    expect(el.querySelector('[role="group"]')?.getAttribute('aria-label')).toContain('Planning ready');
    expect(segs[0]?.getAttribute('aria-label')).toBe('S65 Planning — Ready');
    expect(segs[2]?.getAttribute('aria-label')).toBe('S67 Design — In progress');
  });

  it('does not say Not started for the whole card when some stages are already ready', async () => {
    const marks = STAGE_NAMES.map((name, i) => ({
      name,
      tone: [0, 1, 3, 5, 6].includes(i) ? ('ok' as const) : ('ring' as const),
    }));
    const el = await draw(<StageProgress marks={marks} />);
    expect(el.querySelector('.int-cm em')?.textContent).toBe('5 of 8 ready · Design not started');
    expect(el.querySelector('.int-cm em')?.textContent).not.toContain('ready · Not started');
  });

  it('pickProjectCapture prefers design screen captures, falls back to .dc.html boards, or returns null', () => {
    const imgCap = pickProjectCapture('padelkita', [
      { id: 'planning', files: ['docs/plan.md'] },
      { id: 'design', files: ['design/tokens.json', 'design/home-screen.png', 'design/home.dc.html'] },
    ]);
    expect(imgCap).toEqual({
      mode: 'image',
      path: 'design/home-screen.png',
      src: '/api/links/padelkita/raw/design/home-screen.png',
    });

    const boardCap = pickProjectCapture('padelkita', [
      { id: 'design', files: ['design/S01-home.dc.html'] },
    ]);
    expect(boardCap).toEqual({
      mode: 'iframe-preview',
      path: 'design/S01-home.dc.html',
      src: '/api/links/padelkita/raw/design/S01-home.dc.html',
    });

    const none = pickProjectCapture('padelkita', [{ id: 'planning', files: ['README.md'] }]);
    expect(none).toBeNull();
  });

  it('LinkedCard renders a real per-project image thumbnail when capture exists and falls back to frame icon otherwise', async () => {
    const withCapture: LinkedFolder = {
      id: 'padelkita',
      name: 'PadelKita',
      path: '/Users/you/Developer/padelkita',
      present: true,
      git: 'main · 0 uncommitted',
      currentStage: 'frontend',
      stages: ['ok', 'ok', 'ok', 'half', 'ring', 'ring', 'ring', 'ring'],
      updatedAt: Date.now(),
      lastPush: null,
      capture: { mode: 'image', path: 'design/home-screen.png', src: '/api/links/padelkita/raw/design/home-screen.png' },
    };

    const elWith = await draw(<LinkedCard folder={withCapture} onOpen={vi.fn()} />);
    const img = elWith.querySelector('img.lp-dthumb-img') as HTMLImageElement | null;
    expect(img).not.toBeNull();
    expect(img?.getAttribute('src')).toBe('/api/links/padelkita/raw/design/home-screen.png');
    expect(elWith.querySelectorAll('.int-pipe-track [data-stage-screen]')).toHaveLength(8);

    // Image error falls back cleanly to frame icon + No frames yet.
    await act(async () => {
      img?.dispatchEvent(new Event('error'));
    });
    expect(elWith.querySelector('img.lp-dthumb-img')).toBeNull();
    expect(elWith.querySelector('.int-th')?.textContent).toContain('No frames yet');

    const withoutCapture: LinkedFolder = { ...withCapture, id: 'plain', name: 'Plain', capture: null };
    const elWithout = await draw(<LinkedCard folder={withoutCapture} onOpen={vi.fn()} />);
    expect(elWithout.querySelector('img.lp-dthumb-img')).toBeNull();
    expect(elWithout.querySelector('.tk-e')?.textContent).toContain('No frames yet');
  });

  it('SamplesHome uses the same S65-S72 visual pipeline strip across all demo cards', async () => {
    const el = await draw(<SamplesHome />);
    const cards = [...el.querySelectorAll('.int-card')];
    expect(cards.length).toBeGreaterThan(0);
    for (const card of cards) {
      const segs = [...card.querySelectorAll('.int-pipe-track [data-stage-screen]')];
      expect(segs).toHaveLength(8);
      expect(segs[0]?.getAttribute('data-stage-screen')).toBe('S65');
      expect(segs[7]?.getAttribute('data-stage-screen')).toBe('S72');
      expect(card.querySelector('.int-cm em')?.textContent).toMatch(/of 8 ready/);
    }
  });

  it('Wave C: Home LinkedCard thumbnail reveals magnified preview on focus/hover and dismisses on Escape', async () => {
    const folder: LinkedFolder = {
      id: 'padelkita',
      name: 'PadelKita',
      path: '/Users/you/Developer/padelkita',
      present: true,
      git: 'main · 0 uncommitted',
      currentStage: 'frontend',
      stages: ['ok', 'ok', 'ok', 'half', 'ring', 'ring', 'ring', 'ring'],
      updatedAt: Date.now(),
      lastPush: null,
      capture: { mode: 'image', path: 'design/home-screen.png', src: '/api/links/padelkita/raw/design/home-screen.png' },
    };
    const el = await draw(<LinkedCard folder={folder} onOpen={vi.fn()} />);
    const thumbBtn = el.querySelector('button.int-th') as HTMLButtonElement;
    expect(thumbBtn).not.toBeNull();

    await act(async () => {
      thumbBtn.focus();
    });
    const zoom = document.querySelector('[data-thumb-zoom="image"]');
    expect(zoom).not.toBeNull();
    expect(zoom?.getAttribute('aria-label')).toBe('Magnified preview of home-screen.png');

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(document.querySelector('[data-thumb-zoom="image"]')).toBeNull();
  });
});
