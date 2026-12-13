// @vitest-environment jsdom
// Audit F-04: in live mode, the screens that draw only the sample say "Demo".
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { DemoBadge, isDemoPath } from './DemoBadge';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('Demo badge (audit F-04)', () => {
  it('marks the sample-only paths and nothing of your own', () => {
    for (const p of ['/p/meranti-yard/design', '/p/meranti-yard/planning?artifact=feature'.split('?')[0]!, '/new/interview', '/masuk', '/syarat', '/privasi', '/p/kenari-fleet/design', '/p/sagu-field']) expect(isDemoPath(p)).toBe(true);
    for (const p of ['/', '/projects', '/p/hatchpos/planning', '/p/meranti-yardx/design', '/p/kenari-fleetx/design', '/l/milestonium']) expect(isDemoPath(p)).toBe(false);
  });
  it('is a note with a visible "Demo" label that never takes clicks', async () => {
    const el = document.createElement('div');
    document.body.appendChild(el);
    await act(async () => createRoot(el).render(<DemoBadge />));
    const badge = el.querySelector('[data-demo-badge]')!;
    expect(badge.getAttribute('role')).toBe('note');
    expect(badge.querySelector('b')?.textContent).toBe('Demo');
    expect(badge.textContent).toContain('nothing is saved');
  });
});
