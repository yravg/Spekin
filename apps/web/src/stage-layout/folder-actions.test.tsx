// @vitest-environment jsdom
// Item 91, Aside review (14 Dec 2026): Refresh and Unlink show whenever a folder is linked, native or linked, and
// Unlink asks first with the same confirm on both types. A project without a folder offers Link instead.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { FolderActions, SourceParts } from './SourceParts';
import type { StageSourceInfo } from './stage-data';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function draw(node: React.ReactNode) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  await act(async () => root.render(node));
  return el;
}
const press = async (b: Element | null | undefined) => {
  if (!b) throw new Error('nothing to press');
  await act(async () => (b as HTMLButtonElement).click());
};
const named = (el: Element, name: string) => [...el.querySelectorAll('button')].find((b) => b.textContent === name);

describe('F722 Refresh / Unlink on every linked folder', () => {
  for (const kind of ['native', 'linked'] as const) {
    it(`${kind}: Unlink asks first; Keep changes nothing, Unlink in the confirm unlinks`, async () => {
      const onUnlink = vi.fn();
      const source: StageSourceInfo = { kind, path: '/tmp/yard', branch: 'main', onRefresh: () => undefined, onUnlink };
      const el = await draw(<FolderActions source={source} />);
      expect(named(el, 'Refresh')).toBeTruthy();
      await press(named(el, 'Unlink'));
      expect(el.querySelector('[role="alertdialog"]')?.getAttribute('aria-label')).toBe('Unlink this folder?');
      await press(named(el, 'Keep'));
      expect(el.querySelector('[role="alertdialog"]')).toBeNull();
      expect(onUnlink).not.toHaveBeenCalled();
      await press(named(el, 'Unlink'));
      await press(el.querySelector('[role="alertdialog"] .ink'));
      expect(onUnlink).toHaveBeenCalledTimes(1);
      el.remove();
    });
  }

  it('native without a folder: no Refresh or Unlink; the path chip offers Link', async () => {
    const onLink = vi.fn();
    const source: StageSourceInfo = { kind: 'native', path: null, branch: 'No git', onLink };
    const el = await draw(
      <>
        <SourceParts source={source} />
        <FolderActions source={source} />
      </>,
    );
    expect(el.querySelector('[data-feature="F722"]')).toBeNull();
    await press(el.querySelector('.spk-path'));
    expect(onLink).toHaveBeenCalledTimes(1);
    el.remove();
  });
});
