// @vitest-environment jsdom
// Live mode: Cmd/Ctrl+K > S36 from an own or linked project opens the live usage page (S52); on the demo it stays S36.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../data/live', () => ({
  liveProjects: { list: () => Promise.resolve({ live: [{ id: 'hatchpos', name: 'HatchPOS', idea: '' }] }) },
}));
const { CommandPalette } = await import('./Palette');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined, clear: () => undefined });

let container: HTMLDivElement;
let root: Root;
let at = '';
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

async function pick(current: string, q: string) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  function Where() {
    const l = useLocation();
    at = l.pathname + l.search;
    return null;
  }
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={[current]}>
        <Where />
        <Routes>
          <Route path="*" element={<CommandPalette live current={current} onClose={() => undefined} />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  const input = container.querySelector<HTMLInputElement>('[aria-label="Command palette"] input') ?? document.querySelector<HTMLInputElement>('.spk-pal-in')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, q);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  });
}

describe('Cmd/Ctrl+K S36 in live mode', () => {
  it('from an own project opens its live usage page (S52)', async () => {
    await pick('/p/hatchpos/planning', 'S36');
    expect(at).toBe('/p/hatchpos/usage?r=S52');
  });
  it('from a linked project opens the live usage page of your project (S52)', async () => {
    await pick('/l/milestonium', 'S36');
    expect(at).toBe('/p/hatchpos/usage?r=S52');
  });
  it('on the demo project it stays the demo usage page (S36)', async () => {
    await pick('/p/meranti-yard/planning', 'S36');
    expect(at).toMatch(/^\/p\/meranti-yard\/usage\?.*r=S36/);
  });
});
