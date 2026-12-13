// @vitest-environment jsdom
// Audit F-08 (owner, 13 Dec 2026): Meranti Yard's Planning opens the project shell with the stage bar;
// the S04 add-feature interview opens only from "Add feature"; its stop button is English with the
// Indonesian in brackets. Sample mode.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation, useRoutes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { routes } from './routes';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
});

let container: HTMLDivElement;
let root: Root;
let at = '';
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

async function open(path: string) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  function Where() {
    const l = useLocation();
    at = l.pathname + l.search;
    return null;
  }
  function App() {
    return (
      <>
        <Where />
        {useRoutes(routes)}
      </>
    );
  }
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>,
    ),
  );
}
const $ = (sel: string) => container.querySelector<HTMLElement>(sel);
const click = async (el: HTMLElement) => act(async () => el.click());

describe('Planning route (audit F-08)', () => {
  it('a bare /planning is the project shell with all eight stages, not the S04 interview', async () => {
    await open('/p/meranti-yard/planning');
    expect($('[data-screen="S04"]')).toBeNull();
    expect(container.querySelectorAll('button.sp-stage').length).toBe(8);
    await click([...container.querySelectorAll<HTMLElement>('button.sp-stage')].find((b) => b.textContent?.includes('Design'))!);
    expect(at).toBe('/p/meranti-yard/design');
  });

  it('S04 opens from Add feature, with the stop button in English and the Indonesian in brackets', async () => {
    await open('/p/meranti-yard/spec?depth=impact');
    const add = [...container.querySelectorAll<HTMLElement>('button')].find((b) => b.textContent?.trim() === 'Add feature' && b.dataset.feature === 'F447')!;
    expect(add).toBeTruthy();
    await click(add);
    expect(at).toBe('/p/meranti-yard/planning?artifact=feature');
    expect($('[data-screen="S04"]')).not.toBeNull();
    expect(container.textContent).toContain('Enough, write the pitch (Cukup, buat pitch)');
  });
});
