// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { AiPlanningSkillsScreen } from './AiPlanningSkillsScreen';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement | null = null;
let root: Root | null = null;

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  container?.remove();
  container = null;
  root = null;
});

describe('S81 Live AI Runner, Grounded PRD, Proposals, Skills & MCP screen (ENT-02 & ENT-03)', () => {
  it('renders S81 with all 6 enterprise tabs, interactive actions, and data-does compliance', async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/settings/ai']}>
          <AiPlanningSkillsScreen />
        </MemoryRouter>,
      );
    });

    const screen = container.querySelector('[data-screen="S81"]');
    expect(screen).not.toBeNull();
    expect(screen?.textContent).toContain('AI Runner, Dynamic PRD & Spekin MCP');
    expect(screen?.textContent).toContain('Question 3 of 12');

    const tabs = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    expect(tabs.map((t) => t.textContent?.trim())).toEqual([
      'PRD interview',
      'Live artifacts',
      'Spec proposal',
      'Skills library',
      'Spekin MCP',
      'Provider probe',
    ]);

    const expectedSnippets: [string, string][] = [
      ['Live artifacts', 'Live Planning & Specification artifacts'],
      ['Spec proposal', 'Proposal P-104'],
      ['Skills library', '/grill-spec'],
      ['Spekin MCP', 'JSON-RPC 2.0 (/api/mcp)'],
      ['Provider probe', 'POST /api/settings/test'],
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
