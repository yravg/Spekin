// Floating windows (S58), typed port of the shared yravg-extensions js/canvas/wins.js (commit 57b593e), itself from
// Milestonium app/src/workspace/wins.js and Solvarium's workspace. The extensions are not an npm dependency of Spekin
// (private repo, no package feed), so the pure functions are kept here with the same names and behaviour; replace
// this file with the package import when Spekin takes the package. Each window has a screen number, a place and a
// mode (float, max, min, dock); the front window is the one the link carries as r=<number>; favourites are the
// starred numbers. Pure functions over a plain state so tests read them.

export const MIN_W = 320;
export const MIN_H = 200;
export const NARROW = 760;
export const TITLE_H = 36;

export type WinMode = 'float' | 'max' | 'min' | 'dock';
export interface Win {
  x: number;
  y: number;
  w: number;
  h: number;
  mode: WinMode;
  prev?: WinMode;
  z: number;
}
export interface WinState {
  wins: Record<string, Win>;
  favs: string[];
  z: number;
}
export interface View {
  w: number;
  h: number;
}

export const empty = (): WinState => ({ wins: {}, favs: [], z: 0 });

const topZ = (s: WinState) =>
  Object.entries(s.wins)
    .filter(([, w]) => w.mode !== 'min')
    .sort((a, b) => b[1].z - a[1].z)[0];
export const frontOf = (s: WinState): string | null => topZ(s)?.[0] ?? null;
/** The stacking layer of a window: 40-48 by its order, under the palette and dialogs (50+) and toasts (60). */
export const layerOf = (s: WinState, n: string) => 40 + Math.min(8, Object.values(s.wins).filter((w) => w.z < (s.wins[n]?.z ?? 0)).length);

/** Keeps the title bar on screen so a window can always be dragged back. */
export function clamp(w: Win, view: View): Win {
  const W = Math.max(MIN_W, Math.min(w.w, view.w - 16));
  const H = Math.max(MIN_H, Math.min(w.h, view.h - 16));
  const x = Math.max(8 - W + 120, Math.min(w.x, view.w - 120));
  const y = Math.max(8, Math.min(w.y, view.h - TITLE_H - 8));
  return { ...w, w: W, h: H, x, y };
}

export function openWin(s: WinState, n: string, view: View, size: Partial<Pick<Win, 'x' | 'y' | 'w' | 'h'>> = {}): WinState {
  const z = s.z + 1;
  const cur = s.wins[n];
  if (cur) return { ...s, z, wins: { ...s.wins, [n]: { ...cur, mode: cur.mode === 'min' ? (cur.prev ?? 'float') : cur.mode, z } } };
  const k = Object.keys(s.wins).length % 6;
  const w = clamp({ x: size.x ?? 96 + 28 * k, y: size.y ?? 72 + 28 * k, w: size.w ?? 760, h: size.h ?? 560, mode: view.w <= NARROW ? 'max' : 'float', z }, view);
  return { ...s, z, wins: { ...s.wins, [n]: w } };
}

export function closeWin(s: WinState, n: string): WinState {
  const wins = { ...s.wins };
  delete wins[n];
  return { ...s, wins };
}
export function focusWin(s: WinState, n: string): WinState {
  const w = s.wins[n];
  if (!w) return s;
  const z = s.z + 1;
  return { ...s, z, wins: { ...s.wins, [n]: { ...w, z } } };
}
export function moveWin(s: WinState, n: string, x: number, y: number, view: View): WinState {
  const w = s.wins[n];
  if (!w || w.mode !== 'float') return s;
  return { ...s, wins: { ...s.wins, [n]: clamp({ ...w, x, y }, view) } };
}
export function resizeWin(s: WinState, n: string, W: number, H: number, view: View): WinState {
  const w = s.wins[n];
  if (!w || w.mode !== 'float') return s;
  return { ...s, wins: { ...s.wins, [n]: clamp({ ...w, w: W, h: H }, view) } };
}
const setMode = (s: WinState, n: string, mode: WinMode): WinState => {
  const w = s.wins[n];
  if (!w) return s;
  return { ...s, wins: { ...s.wins, [n]: { ...w, mode, prev: w.mode === 'min' ? w.prev : w.mode } } };
};
export const toggleMax = (s: WinState, n: string) => setMode(s, n, s.wins[n]?.mode === 'max' ? 'float' : 'max');
export const minimise = (s: WinState, n: string) => setMode(s, n, 'min');
export const restore = (s: WinState, n: string) => (s.wins[n]?.mode === 'min' ? focusWin(setMode(s, n, s.wins[n]?.prev ?? 'float'), n) : focusWin(s, n));
export const toggleDock = (s: WinState, n: string) => setMode(s, n, s.wins[n]?.mode === 'dock' ? 'float' : 'dock');
export const isFav = (s: WinState, n: string) => s.favs.includes(n);
export const toggleFav = (s: WinState, n: string): WinState => ({ ...s, favs: isFav(s, n) ? s.favs.filter((x) => x !== n) : s.favs.concat(n) });
