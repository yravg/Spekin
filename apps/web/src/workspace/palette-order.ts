// Command palette order (yravg canvas board standard; Milestonium app/src/lib/palette.js as the reference).
// Groups, in order: the exact screen-number match, Recent (last 8), Favourites, Windows (screens), Items,
// Commands, Projects, Settings. Empty groups are dropped. Pure functions so tests read them.

export type PaletteKind = 'screen' | 'item' | 'command' | 'project' | 'setting';
export type PaletteGroup = 'exact' | 'recent' | 'favourite' | PaletteKind;

export interface PaletteEntry {
  id: string;
  kind: PaletteKind;
  label: string;
  /** Screen number for a screen entry: S05, T01. */
  n?: string;
  sub?: string;
  kw?: string;
  fav?: boolean;
}

export const GROUP_LABEL: Record<PaletteGroup, string> = {
  exact: 'Screen number',
  recent: 'Recent',
  favourite: 'Favourites',
  screen: 'Windows',
  item: 'Items',
  command: 'Commands',
  project: 'Projects',
  setting: 'Settings',
};

const words = (q: string) => q.toLowerCase().split(/\s+/).filter(Boolean);

/** Every word of the query must appear in the number, label, sub text or keywords; better matches come first. */
export function rankEntries(entries: PaletteEntry[], q: string): PaletteEntry[] {
  const ws = words(q);
  if (!ws.length) return entries.slice();
  const scored: [PaletteEntry, number, number][] = [];
  entries.forEach((e, i) => {
    const label = e.label.toLowerCase();
    const n = (e.n ?? '').toLowerCase();
    const hay = [n, label, (e.sub ?? '').toLowerCase(), (e.kw ?? '').toLowerCase()].join(' ');
    if (!ws.every((w) => hay.includes(w))) return;
    let score = 0;
    for (const w of ws) {
      if (n === w) score += 8;
      else if (n.startsWith(w)) score += 4;
      if (label.startsWith(w)) score += 3;
      else if (new RegExp('\\b' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(label)) score += 2;
    }
    scored.push([e, score, i]);
  });
  return scored.sort((a, b) => b[1] - a[1] || a[2] - b[2]).map((x) => x[0]);
}

/** Recently used entries move to the top, most recent first; an exact screen-number match goes first of all. */
export function rankPalette(entries: PaletteEntry[], q: string, recent: string[], exactId: string | null): PaletteEntry[] {
  const at = (id: string) => {
    const i = recent.indexOf(id);
    return i < 0 ? Infinity : i;
  };
  const out = rankEntries(entries, q)
    .map((e, i) => [e, i] as const)
    .sort((a, b) => at(a[0].id) - at(b[0].id) || a[1] - b[1])
    .map((x) => x[0]);
  const hit = exactId ? entries.find((e) => e.id === exactId) : undefined;
  return hit ? [hit, ...out.filter((e) => e !== hit)] : out;
}

const KINDS: PaletteGroup[] = ['favourite', 'screen', 'item', 'command', 'project', 'setting'];
export const groupKey = (e: PaletteEntry): PaletteGroup => (e.kind === 'screen' && e.fav ? 'favourite' : e.kind);

export function groupPalette(ranked: PaletteEntry[], recent: string[], exactId: string | null): [PaletteGroup, PaletteEntry[]][] {
  const isRecent = (e: PaletteEntry) => recent.includes(e.id) && e.id !== exactId;
  const first = exactId ? ranked.filter((e) => e.id === exactId) : [];
  const groups: [PaletteGroup, PaletteEntry[]][] = [
    ['exact', first],
    ['recent', ranked.filter(isRecent)],
    ...KINDS.map((k): [PaletteGroup, PaletteEntry[]] => [k, ranked.filter((e) => !isRecent(e) && e.id !== exactId && groupKey(e) === k)]),
  ];
  return groups.filter((g) => g[1].length > 0);
}

export const pushRecent = (recent: string[] | null | undefined, id: string, max = 8): string[] =>
  [id, ...(recent ?? []).filter((x) => x !== id)].slice(0, max);

export const toggleFav = (favs: string[], n: string): string[] => (favs.includes(n) ? favs.filter((x) => x !== n) : [...favs, n]);

/** Cmd+K on macOS, Ctrl+K elsewhere (either is accepted, as Milestonium does). */
export const isPaletteKey = (e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>) =>
  (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k';
