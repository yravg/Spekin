// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LivingVisionScreen } from './LivingVisionScreen';
import { computeVisionCertainty } from './vision-data';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

async function renderVision(initialUrl = '/p/meranti-yard/vision') {
  await act(async () => {
    root.render(
      <MemoryRouter key={initialUrl} initialEntries={[initialUrl]}>
        <Routes>
          <Route path="/p/:project/vision" element={<LivingVisionScreen liveMode={false} />} />
        </Routes>
      </MemoryRouter>,
    );
  });
}

async function click(el: Element | null | undefined) {
  expect(el).toBeTruthy();
  await act(async () => {
    (el as HTMLElement).click();
  });
}

describe('Living Vision Sync (S90-S93, F822-F841)', () => {
  it('reproduces GV-SYNC-01 exact integer certainty math (54% baseline -> 98% post-sync)', () => {
    const pre = computeVisionCertainty({
      confirmed_decisions: 8,
      total_decisions: 12,
      grounded_requirements: 5,
      total_requirements: 10,
      synced_boards: 2,
      total_boards: 4,
      open_contradictions: 1,
      pending_proposals: 2,
    });
    expect(pre.total).toBe(54);
    expect(pre.decision_pts).toBe(20);
    expect(pre.requirement_pts).toBe(15);
    expect(pre.canvas_pts).toBe(13);
    expect(pre.hygiene_pts).toBe(6);

    const post = computeVisionCertainty({
      confirmed_decisions: 12,
      total_decisions: 12,
      grounded_requirements: 10,
      total_requirements: 10,
      synced_boards: 4,
      total_boards: 4,
      open_contradictions: 0,
      pending_proposals: 1,
    });
    expect(post.total).toBe(98);
    expect(post.total - pre.total).toBe(44);
  });

  it('S90: renders 54% baseline, accepts VDP-01 (T1 -> T2), supports 1-step Undo, Fork What-If, and resolves CNF-01', async () => {
    await renderVision('/p/meranti-yard/vision');
    expect(container.querySelector('[data-screen="S90"]')).not.toBeNull();
    const score = () => container.querySelector('[data-testid="certainty-score"]')?.textContent;
    expect(score()).toBe('54%');

    // Accept VDP-01 -> 59%
    const vdp1 = container.querySelector('[data-testid="proposal-VDP-01"]')!;
    await click(vdp1.querySelector('button.primary'));
    expect(score()).toBe('59%');
    expect(vdp1.textContent).toContain('Accepted (T2)');

    // 1-step Undo -> back to 54%
    const undoBtn = [...vdp1.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Undo');
    await click(undoBtn);
    expect(score()).toBe('54%');
    expect(vdp1.textContent).toContain('Pending (T1)');

    // Fork VDP-02 as What-If (non-mutating)
    const vdp2 = container.querySelector('[data-testid="proposal-VDP-02"]')!;
    const forkBtn = [...vdp2.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Fork as What-If');
    await click(forkBtn);
    expect(vdp2.textContent).toContain('What-If Fork');
    expect(score()).toBe('54%');

    // Resolve CNF-01 (+5 hygiene pts -> 59%)
    const cnf1 = container.querySelector('[data-testid="conflict-CNF-01"]')!;
    await click(cnf1.querySelector('button.primary'));
    expect(cnf1.textContent).toContain('Resolved');
    expect(score()).toBe('59%');
  });

  it('S91: displays 6-source connector matrix, runs idempotent backfill scan, and shows redaction audit', async () => {
    await renderVision('/p/meranti-yard/vision?tab=sessions');
    expect(container.querySelector('[data-screen="S91"]')).not.toBeNull();
    expect(container.textContent).toContain('Claude Code');
    expect(container.textContent).toContain('Orca & Worktrees');
    expect(container.textContent).toContain('Antigravity (agy)');
    expect(container.textContent).toContain('Gemini & Handoffs');
    expect(container.textContent).toContain('Aside Reviews');
    expect(container.textContent).toContain('/spekin-mode Files');
    expect(container.textContent).toContain('HOME_PATH_NORM');

    const scanBtn = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Run Idempotent Backfill Scan'),
    );
    await click(scanBtn);
    expect(container.querySelector('[data-testid="scan-summary"]')?.textContent).toContain('0 new duplicates');
  });

  it('S92 & S93: surfaces worktree F-ID collisions (F746-F750, F751) and RLVR 48/48 certificate gate', async () => {
    await renderVision('/p/meranti-yard/vision?tab=canvas');
    expect(container.querySelector('[data-screen="S92"]')).not.toBeNull();
    expect(container.textContent).toContain('F746, F747, F748, F749, F750');
    expect(container.textContent).toContain('Collides: F751');

    await renderVision('/p/meranti-yard/vision?tab=mobile');
    expect(container.querySelector('[data-screen="S93"]')).not.toBeNull();
    expect(container.textContent).toContain('48 / 48');
    expect(container.textContent).toContain('0.963');
  });
});
