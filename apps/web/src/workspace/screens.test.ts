// Lock test (yravg canvas board standard): screen numbers are permanent. Every locked number stays in the registry
// with its locked name, every registry entry is locked, and every screen board on the canvas has its number.
// @ts-ignore - node:fs has no type declarations in this web tsconfig
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import lock from './screens.lock.json';
import { liveTarget, SCREEN_RE, SCREENS, screenNumber, screenPath, withScreenParam } from './screens';
import { groupPalette, isPaletteKey, pushRecent, rankEntries, rankPalette, toggleFav, type PaletteEntry } from './palette-order';

const canvas = JSON.parse(readFileSync(new URL('../../../../docs/design/spekin-canvas/canvas-states.json', import.meta.url), 'utf8')) as { screen: string }[];

describe('screen numbers (lock)', () => {
  it('keeps every locked number with its locked name', () => {
    for (const [n, name] of Object.entries(lock.screens)) {
      expect(SCREENS.find((s) => s.n === n)?.name, n).toBe(name);
    }
  });
  it('locks every registry entry, once, in the S/T series', () => {
    const ns = SCREENS.map((s) => s.n);
    expect(new Set(ns).size).toBe(ns.length);
    for (const n of ns) {
      expect(n).toMatch(SCREEN_RE);
      expect(Object.keys(lock.screens)).toContain(n);
    }
  });
  it('gives every screen board on the canvas its board id as the number', () => {
    for (const b of canvas) expect(SCREENS.map((s) => s.n), b.screen).toContain(b.screen);
  });
  it('names the next free number after the highest S number', () => {
    const max = Math.max(...SCREENS.filter((s) => s.n.startsWith('S')).map((s) => Number(s.n.slice(1))));
    expect(lock.next).toBe('S' + String(max + 1).padStart(2, '0'));
  });
});

describe('screen lookup', () => {
  it('reads a typed number', () => {
    expect(screenNumber('s5')).toBe('S05');
    expect(screenNumber(' T1 ')).toBe('T01');
    expect(screenNumber('S99')).toBeNull();
    expect(screenNumber('decision')).toBeNull();
  });
  it('S36 opens the live usage page (S52) in live mode, away from the demo project', () => {
    const s36 = SCREENS.find((x) => x.n === 'S36')!;
    const demoPath = s36.open;
    expect(screenPath(s36, { live: true, project: 'hatchpos' })).toBe('/p/hatchpos/usage');
    expect(liveTarget(s36, { live: true }).n).toBe('S52');
    expect(screenPath(s36, { live: true, project: 'hatchpos', demo: true })).toBe(demoPath);
    expect(liveTarget(s36, { live: true, demo: true }).n).toBe('S36');
    expect(screenPath(s36, { live: false, project: null })).toBe(demoPath);
    expect(screenPath(s36, { live: true, project: null })).toBeNull();
  });
  it('opens retired and live-only screens only where they exist', () => {
    const s = (n: string) => SCREENS.find((x) => x.n === n)!;
    expect(screenPath(s('S43'), { live: true, project: 'p1' })).toBeNull();
    expect(screenPath(s('S51'), { live: false, project: 'p1' })).toBeNull();
    expect(screenPath(s('S51'), { live: true, project: null })).toBeNull();
    expect(screenPath(s('S51'), { live: true, project: 'p1' })).toBe('/p/p1/design');
    expect(screenPath(s('S05'), { live: true, project: null })).toBe('/p/meranti-yard/planning?artifact=decisions');
  });
  it('adds r=<number> to a path, keeping its query', () => {
    expect(withScreenParam('/p/meranti-yard/planning?artifact=pitch', 'S06')).toBe('/p/meranti-yard/planning?artifact=pitch&r=S06');
    expect(withScreenParam('/masuk', 'S02')).toBe('/masuk?r=S02');
  });
});

const E = (id: string, kind: PaletteEntry['kind'], label: string, extra: Partial<PaletteEntry> = {}): PaletteEntry => ({ id, kind, label, ...extra });
const entries = [
  E('scr:S05', 'screen', 'Decision log', { n: 'S05', kw: 'planning' }),
  E('scr:S06', 'screen', 'Pitch (Simple)', { n: 'S06', kw: 'planning', fav: true }),
  E('cmd:new', 'command', 'New project'),
  E('prj:a', 'project', 'Meranti Yard'),
  E('set:usage', 'setting', 'Models and usage'),
];

describe('palette order', () => {
  it('matches every word against number, name and keywords', () => {
    expect(rankEntries(entries, 'planning').map((e) => e.id)).toEqual(['scr:S05', 'scr:S06']);
    expect(rankEntries(entries, 's05').map((e) => e.id)).toEqual(['scr:S05']);
    expect(rankEntries(entries, 'zzz')).toEqual([]);
  });
  it('puts the exact number first, then Recent, Favourites, Windows, Commands, Projects, Settings', () => {
    const recent = ['prj:a'];
    const ranked = rankPalette(entries, '', recent, 'scr:S05');
    expect(groupPalette(ranked, recent, 'scr:S05').map(([g, es]) => [g, es.map((e) => e.id)])).toEqual([
      ['exact', ['scr:S05']],
      ['recent', ['prj:a']],
      ['favourite', ['scr:S06']],
      ['command', ['cmd:new']],
      ['setting', ['set:usage']],
    ]);
  });
  it('keeps the last 8 recent, newest first', () => {
    let r: string[] = [];
    for (let i = 0; i < 10; i++) r = pushRecent(r, 'x' + i);
    r = pushRecent(r, 'x5');
    expect(r).toEqual(['x5', 'x9', 'x8', 'x7', 'x6', 'x4', 'x3', 'x2']);
  });
  it('toggles a favourite', () => {
    expect(toggleFav(['S05'], 'S06')).toEqual(['S05', 'S06']);
    expect(toggleFav(['S05', 'S06'], 'S05')).toEqual(['S06']);
  });
  it('opens on Cmd+K and Ctrl+K only', () => {
    const k = { key: 'k', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false };
    expect(isPaletteKey({ ...k, metaKey: true })).toBe(true);
    expect(isPaletteKey({ ...k, ctrlKey: true, key: 'K' })).toBe(true);
    expect(isPaletteKey(k)).toBe(false);
    expect(isPaletteKey({ ...k, ctrlKey: true, shiftKey: true })).toBe(false);
  });
});
