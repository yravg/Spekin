// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { EnterpriseGovernanceScreen } from './EnterpriseGovernanceScreen';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement | null = null;
let root: Root | null = null;

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  container?.remove();
  container = null;
  root = null;
});

describe('S83 Enterprise Organisations, RBAC, OIDC SSO, Baseline Freeze & Brand Kit (ENT-06)', () => {
  it('renders S83 with all 6 governance tabs, brand swatches, and data-does compliance', async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/settings/enterprise']}>
          <EnterpriseGovernanceScreen />
        </MemoryRouter>,
      );
    });

    const screen = container.querySelector('[data-screen="S83"]');
    expect(screen).not.toBeNull();
    expect(screen?.textContent).toContain('Enterprise Governance, RBAC, OIDC SSO & Brand Kit');
    expect(screen?.textContent).toContain('Meranti Engineering Org');

    const tabs = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    expect(tabs.map((t) => t.textContent?.trim())).toEqual([
      'Organisations',
      'RBAC roles',
      'OIDC SSO',
      'Baseline freeze',
      'Audit export',
      'Brand kit',
    ]);

    const expectedSnippets: [string, string][] = [
      ['RBAC roles', 'Member roles & project access matrix'],
      ['OIDC SSO', 'OpenID Connect (OIDC) Single Sign-On'],
      ['Baseline freeze', 'Approved Baseline Freeze Lock'],
      ['Audit export', 'Tamper-evident SHA-256 hash-chained compliance log'],
      ['Brand kit', 'CONFIDENTIAL · MERANTI ENGINEERING INTERNAL'],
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
