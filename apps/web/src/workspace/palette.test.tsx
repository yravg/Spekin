// @vitest-environment jsdom
// Cmd/Ctrl+K command palette from any page (yravg canvas board standard). Sample mode.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation, useRoutes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { routes } from '../routes';
import { AppFrame } from './Palette';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let at = '';

// Node's own localStorage is off without --localstorage-file, so give the page a memory store.
const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
});
beforeEach(() => store.clear());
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
        {useRoutes([{ element: <AppFrame />, children: routes }])}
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

const key = async (k: string, mods: KeyboardEventInit = {}) => {
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...mods }));
  });
};
const pal = () => document.querySelector('[role="dialog"][aria-label="Command palette"]');
const input = () => pal()?.querySelector('input') as HTMLInputElement;
async function type(text: string) {
  await act(async () => {
    const el = input();
    const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!;
    set.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const press = async (k: string) => {
  await act(async () => {
    input().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  });
};

describe('command palette', () => {
  it('opens with Ctrl+K and with Cmd+K on a project screen, and lists screens by number', async () => {
    await open('/p/meranti-yard/design');
    expect(pal()).toBeNull();
    await key('k', { ctrlKey: true });
    expect(pal()).not.toBeNull();
    expect(pal()!.textContent).toContain('S05');
    expect(pal()!.textContent).toContain('Decision log');
    await press('Escape');
    expect(pal()).toBeNull();
    await key('k', { metaKey: true });
    expect(pal()).not.toBeNull();
  });

  it('puts the typed screen number first and opens it with r=<number> on Enter', async () => {
    await open('/p/meranti-yard/design');
    await key('k', { ctrlKey: true });
    await type('s5');
    const groups = [...pal()!.querySelectorAll('[role="group"]')].map((g) => g.getAttribute('aria-label'));
    expect(groups[0]).toBe('Screen number');
    await press('Enter');
    expect(pal()).toBeNull();
    expect(at).toBe('/p/meranti-yard/planning?artifact=decisions&r=S05');
    expect(document.title).toBe('S05 Decision log · Spekin');
  });

  it('finds a screen by keyword and returns focus on Esc', async () => {
    await open('/masuk');
    const b = document.createElement('button');
    document.body.appendChild(b);
    b.focus();
    await key('k', { ctrlKey: true });
    expect(document.activeElement).toBe(input());
    await type('ticket detail');
    expect(pal()!.querySelector('[role="option"]')?.textContent).toContain('S16');
    await press('Escape');
    await act(async () => new Promise<void>((r) => requestAnimationFrame(() => r())));
    expect(document.activeElement).toBe(b);
    b.remove();
  });

  it('stars a screen into Favourites and keeps Recent', async () => {
    await open('/masuk');
    await key('k', { ctrlKey: true });
    const star = pal()!.querySelector('[aria-label="Add S06 to favourites"]') as HTMLButtonElement;
    await act(async () => star.click());
    expect(JSON.parse(localStorage.getItem('spk.palette.favourites') ?? '[]')).toEqual(['S06']);
    const groups = [...pal()!.querySelectorAll('[role="group"]')].map((g) => g.getAttribute('aria-label'));
    expect(groups.slice(0, 2)).toEqual(['Favourites', 'Windows']);
  });

  it('a link with only ?r=<number> opens that screen', async () => {
    await open('/?r=S06');
    expect(at).toBe('/p/meranti-yard/planning?artifact=pitch&r=S06');
  });

  it('leaves Cmd+K to the sample Projects home, which draws its own switcher (F128)', async () => {
    await open('/');
    await key('k', { metaKey: true });
    expect(pal()).toBeNull();
    expect(document.querySelector('[aria-label="Switch project"]')).not.toBeNull();
  });
});
