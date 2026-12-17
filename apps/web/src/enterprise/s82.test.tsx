// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { WorktreeGateScreen } from './WorktreeGateScreen';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement | null = null;
let root: Root | null = null;

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  container?.remove();
  container = null;
  root = null;
});

describe('S82 Worktree Coding Proposals, Real Check Gate, Review Report & Releases (ENT-04)', () => {
  it('renders S82 with all 6 tabs, worktree diff controls, and data-does compliance', async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/settings/worktree']}>
          <WorktreeGateScreen />
        </MemoryRouter>,
      );
    });

    const screen = container.querySelector('[data-screen="S82"]');
    expect(screen).not.toBeNull();
    expect(screen?.textContent).toContain('Isolated Worktree Agent, Real Checks & Releases');
    expect(screen?.textContent).toContain('SPEKIN_ALLOWED_ROOTS');

    const tabs = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    expect(tabs.map((t) => t.textContent?.trim())).toEqual([
      'Linked stage chat',
      'Worktree proposal',
      'Real check gate',
      'Failing check log',
      'Review report',
      'Release & webhook',
    ]);

    const expectedSnippets: [string, string][] = [
      ['Worktree proposal', 'Worktree Proposal WP-08'],
      ['Real check gate', 'Real command runner'],
      ['Failing check log', 'Contract C-04 failure output'],
      ['Review report', 'Verification & Review Report'],
      ['Release & webhook', 'Cut annotated semver release'],
    ];

    for (const [tabLabel, snippet] of expectedSnippets) {
      const btn = tabs.find((t) => t.textContent?.trim() === tabLabel)!;
      await act(async () => btn.click());
      expect(btn.getAttribute('aria-selected')).toBe('true');
      expect(container.textContent).toContain(snippet);
      for (const b of container.querySelectorAll('button')) {
        expect(b.getAttribute('data-does')?.trim().length).toBeGreaterThan(0);
      }
    }
  });
});
