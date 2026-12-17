// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { EnterpriseBillingLegalScreen } from './EnterpriseBillingLegalScreen';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement | null = null;
let root: Root | null = null;

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  container?.remove();
  container = null;
  root = null;
});

describe('S84 Commercial Plans, SPK1 Offline License Engine & Bilingual Legal Pages (ENT-07)', () => {
  it('renders S84 with all 6 commercial/legal tabs, bilingual EN/ID toggle, and data-does compliance', async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/settings/billing']}>
          <EnterpriseBillingLegalScreen />
        </MemoryRouter>,
      );
    });

    const screen = container.querySelector('[data-screen="S84"]');
    expect(screen).not.toBeNull();
    expect(screen?.textContent).toContain('Plans, Offline SPK1 Licensing & Bilingual Legal');
    expect(screen?.textContent).toContain('Local Free');
    expect(screen?.textContent).toContain('Midtrans QRIS');

    const tabs = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    expect(tabs.map((t) => t.textContent?.trim())).toEqual([
      'Plans & pricing',
      '14-day evaluation',
      'Enterprise quote',
      'SPK1 license key',
      'Terms & Refund',
      'Privacy, DPA & SLA',
    ]);

    const expectedSnippets: [string, string][] = [
      ['14-day evaluation', '14-Day Pro & Team Evaluation'],
      ['Enterprise quote', 'Enterprise Proforma Quote'],
      ['SPK1 license key', 'Offline ECDSA P-256 License Key (SPK1)'],
      ['Terms & Refund', '14-Day Refund Guarantee'],
      ['Privacy, DPA & SLA', 'Indonesia UU PDP (UU No. 27 Tahun 2022)'],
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

    // Switch back to Terms & Refund and toggle Bahasa Indonesia
    const termsTab = tabs.find((t) => t.textContent?.trim() === 'Terms & Refund')!;
    await act(async () => termsTab.click());
    const langBtn = [...container.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      b.textContent?.includes('Toggle Bahasa Indonesia'),
    );
    expect(langBtn).toBeDefined();
    await act(async () => langBtn!.click());
    expect(container.textContent).toContain('Ketentuan Layanan');
    expect(container.textContent).toContain('Jaminan Pengembalian Dana 14 Hari');
  });
});
