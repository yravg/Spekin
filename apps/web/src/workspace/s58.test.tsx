// @vitest-environment jsdom
// S58 screen chip, favourite star and floating window (board S58-screen-chip-windows). Sample mode.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation, useRoutes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { routes } from '../routes';
import { AppFrame } from './Palette';
import { wins } from './win-store';
import * as W from './wins';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let at = '';
const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
});
beforeEach(() => {
  store.clear();
  wins.reset();
  Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true });
  Object.defineProperty(window, 'innerHeight', { value: 900, configurable: true });
});
afterEach(async () => {
  if (!root) return;
  await act(async () => root.unmount());
  container.remove();
  root = undefined as unknown as Root;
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
const $ = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const click = async (el: Element | null) => {
  expect(el).not.toBeNull();
  await act(async () => (el as HTMLElement).click());
};
const key = async (k: string, mods: KeyboardEventInit = {}, target: EventTarget = window) => {
  await act(async () => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...mods }));
  });
};
const type = async (text: string) => {
  const input = $<HTMLInputElement>('[aria-label="Command palette"] input')!;
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    set.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

describe('wins (port of yravg-extensions js/canvas/wins.js)', () => {
  const view = { w: 1440, h: 900 };
  it('opens one window per screen and brings it to the front again', () => {
    let s = W.openWin(W.empty(), 'S36', view);
    s = W.openWin(s, 'S05', view);
    expect(W.frontOf(s)).toBe('S05');
    s = W.openWin(s, 'S36', view);
    expect(Object.keys(s.wins)).toHaveLength(2);
    expect(W.frontOf(s)).toBe('S36');
  });
  it('minimise, restore, maximise and dock keep the place', () => {
    let s = W.openWin(W.empty(), 'S36', view, { x: 836, y: 150, w: 520, h: 300 });
    s = W.minimise(s, 'S36');
    expect(W.frontOf(s)).toBeNull();
    s = W.restore(s, 'S36');
    expect(s.wins.S36).toMatchObject({ mode: 'float', x: 836, y: 150 });
    expect(W.toggleMax(s, 'S36').wins.S36?.mode).toBe('max');
    expect(W.toggleDock(W.toggleDock(s, 'S36'), 'S36').wins.S36?.mode).toBe('float');
  });
  it('keeps the title bar on screen', () => {
    const s = W.moveWin(W.openWin(W.empty(), 'S36', view), 'S36', 5000, -400, view);
    expect(s.wins.S36).toMatchObject({ x: 1320, y: 8 });
  });
});

describe('S58 screen chip and star', () => {
  it('shows the number only, the name in the tooltip and the tab title', async () => {
    await open('/p/meranti-yard/planning?artifact=decisions');
    const chip = $('.sp-top [data-screen-chip]')!;
    expect(chip.textContent).toBe('S05');
    expect(chip.getAttribute('title')).toContain('S05 Decision log');
    expect(document.title).toBe('S05 Decision log · Spekin');
  });
  it('the star adds the screen to Favourites, the same list Cmd/Ctrl+K shows first', async () => {
    await open('/p/meranti-yard/planning?artifact=decisions');
    const star = $('.sp-top .sp-star')!;
    expect(star.getAttribute('aria-pressed')).toBe('false');
    await click(star);
    expect($('.sp-top .sp-star')!.getAttribute('aria-pressed')).toBe('true');
    expect(JSON.parse(store.get('spk.palette.favourites') ?? '[]')).toEqual(['S05']);
    await key('k', { ctrlKey: true });
    const fav = $('[aria-label="Command palette"] [role="group"][aria-label="Favourites"]');
    expect(fav?.textContent).toContain('S05');
  });
});

describe('S58 floating window', () => {
  it('Shift+Enter opens S36 in a window over the page; the link carries r=S36', async () => {
    await open('/p/meranti-yard/planning?artifact=decisions');
    await key('k', { ctrlKey: true });
    await type('S36');
    await key('Enter', { shiftKey: true }, $('[aria-label="Command palette"] input')!);
    const win = $('section.spk-win[data-win="S36"]')!;
    expect(win).not.toBeNull();
    expect(at).toContain('/p/meranti-yard/planning');
    expect(at).toContain('r=S36');
    expect(win.querySelector('.sp-scr')!.textContent).toBe('S36Models and usage');
    expect((win as HTMLElement).style.left).toBe('836px');
    expect($('.sp-top [data-screen-chip]')!.textContent).toBe('S05');
  });
  it('minimise sends it to the dock, the dock restores it, close removes it and the link goes back', async () => {
    await open('/p/meranti-yard/planning?artifact=decisions&r=S05');
    await act(async () => wins.open('S36'));
    expect(at).toContain('r=S36');
    await click($('[aria-label="Minimise S36 Models and usage"]'));
    expect($('section.spk-win')).toBeNull();
    expect($('.spk-dock')!.textContent).toBe('S36Models and usage');
    await click($('.spk-dock-w'));
    expect($('section.spk-win[data-mode="float"]')).not.toBeNull();
    await click($('[aria-label="Dock S36 Models and usage on the right"]'));
    expect($('section.spk-win.docked')).not.toBeNull();
    await click($('[aria-label="Close S36 Models and usage"]'));
    expect($('section.spk-win')).toBeNull();
    expect(at).toContain('r=S05');
    expect(at).not.toContain('r=S36');
  });
  it('a reload with r= naming another screen reopens it as the front window', async () => {
    await open('/p/meranti-yard/planning?artifact=decisions&r=S36');
    expect($('section.spk-win[data-win="S36"]')).not.toBeNull();
    await click($('[aria-label="Close S36 Models and usage"]'));
    expect(at).toContain('r=S05');
  });
});
