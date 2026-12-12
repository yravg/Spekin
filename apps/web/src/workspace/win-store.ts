// S58 window and favourites store: one state for the project-bar star, the Command palette star and the floating
// windows. Favourites keep the palette's key (spk.palette.favourites); window places are kept under spk.wins so a
// window reopens where it was. Which window is open after a reload comes from r=<number> (AppFrame), not from here.
import { useSyncExternalStore } from 'react';
import * as W from './wins';

export const FAV_KEY = 'spk.palette.favourites';
const WIN_KEY = 'spk.wins';

const read = (key: string): unknown => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
};
const write = (key: string, v: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    // Private mode or a full store: it still works, it only forgets.
  }
};

function load(): W.WinState {
  const f = read(FAV_KEY);
  const favs = Array.isArray(f) ? f.filter((x): x is string => typeof x === 'string') : [];
  return { ...W.empty(), favs };
}

let state: W.WinState = load();
/** Last place of each window, by number, so reopening a closed window puts it back. */
const places: Record<string, Pick<W.Win, 'x' | 'y' | 'w' | 'h'>> = (() => {
  const p = read(WIN_KEY);
  return p && typeof p === 'object' ? (p as Record<string, Pick<W.Win, 'x' | 'y' | 'w' | 'h'>>) : {};
})();
/** Where a screen first opens when it has no place yet: S36 where the S58 board draws it. */
const FIRST: Record<string, Pick<W.Win, 'x' | 'y' | 'w' | 'h'>> = { S36: { x: 836, y: 150, w: 520, h: 300 } };
const subs = new Set<() => void>();

function set(next: W.WinState) {
  if (next === state) return;
  if (next.favs !== state.favs) write(FAV_KEY, next.favs);
  for (const [n, w] of Object.entries(next.wins)) if (w.mode === 'float') places[n] = { x: w.x, y: w.y, w: w.w, h: w.h };
  write(WIN_KEY, places);
  state = next;
  subs.forEach((f) => f());
}

export const viewNow = (): W.View => ({ w: window.innerWidth, h: window.innerHeight });

export const wins = {
  get: () => state,
  subscribe(f: () => void) {
    subs.add(f);
    return () => subs.delete(f);
  },
  open: (n: string, size?: Partial<Pick<W.Win, 'x' | 'y' | 'w' | 'h'>>) => set(W.openWin(state, n, viewNow(), size ?? places[n] ?? FIRST[n] ?? {})),
  close: (n: string) => set(W.closeWin(state, n)),
  focus: (n: string) => set(W.focusWin(state, n)),
  move: (n: string, x: number, y: number) => set(W.moveWin(state, n, x, y, viewNow())),
  resize: (n: string, w: number, h: number) => set(W.resizeWin(state, n, w, h, viewNow())),
  toggleMax: (n: string) => set(W.toggleMax(state, n)),
  minimise: (n: string) => set(W.minimise(state, n)),
  restore: (n: string) => set(W.restore(state, n)),
  toggleDock: (n: string) => set(W.toggleDock(state, n)),
  toggleFav: (n: string) => set(W.toggleFav(state, n)),
  /** Tests only: start from a clean state. */
  reset: () => {
    state = load();
    for (const k of Object.keys(places)) delete places[k];
    subs.forEach((f) => f());
  },
};

export const useWins = (): W.WinState => useSyncExternalStore(wins.subscribe, wins.get, wins.get);
