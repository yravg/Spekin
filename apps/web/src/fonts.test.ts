// OD-A12: the app and every built board get their fonts from this repo, never from another computer.
// @ts-ignore - node:fs has no type declarations in this web tsconfig
import { existsSync, readdirSync, readFileSync } from 'node:fs';
// @ts-ignore - node:path has no type declarations in this web tsconfig
import { dirname, join, relative } from 'node:path';
// @ts-ignore - node:url has no type declarations in this web tsconfig
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const CANVAS = join(ROOT, 'docs/design/spekin-canvas');
const BOARD_DIRS = ['project', 'enhance/project', 'gaps/project'].map((d) => join(CANVAS, d));
const SHEETS = [...BOARD_DIRS, join(ROOT, 'packages/design')].map((d) => join(d, 'spekin.css'));
const FAMILIES = ['Inter', 'JetBrains Mono'];
const WEIGHTS = ['400', '500', '600', '700'];
const SUBSETS = ['latin', 'latin-ext'];

// A tag that makes the browser fetch something: <link href>, <script src>, <img src>, CSS url() and @import.
const REMOTE_LOAD = /<(?:link|script|img|iframe|source)\b[^>]*?\b(?:href|src)=["'](?:https?:)?\/\/[^"']*|url\(\s*["']?(?:https?:)?\/\/[^)]*|@import\s+(?:url\(\s*)?["'](?:https?:)?\/\/[^"']*/gi;

const faces = (css: string) =>
  [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => {
    const body = m[1] ?? '';
    const get = (name: string) => new RegExp(name + '\\s*:\\s*([^;}]+)').exec(body)?.[1]?.trim() ?? '';
    const url = /url\(\s*["']?([^"')]+)/.exec(body)?.[1] ?? '';
    return { family: get('font-family').replace(/["']/g, ''), weight: get('font-weight'), display: get('font-display'), range: get('unicode-range'), url };
  });
// latin-ext starts at U+0100; the plain latin range starts at U+0000.
const subset = (range: string) => (range.startsWith('U+0000') ? 'latin' : 'latin-ext');

describe('fonts come from this computer (OD-A12)', () => {
  it('the app page asks no other computer for anything', () => {
    for (const page of ['apps/web/index.html', 'apps/web/od.html']) {
      expect(readFileSync(join(ROOT, page), 'utf8').match(REMOTE_LOAD) ?? [], page).toEqual([]);
    }
  });

  it('no built board asks another computer for anything', () => {
    const boards: string[] = BOARD_DIRS.flatMap((d) => (readdirSync(d) as string[]).filter((f) => f.endsWith('.dc.html')).map((f) => join(d, f) as string));
    expect(boards.length).toBeGreaterThan(50);
    const bad = boards.filter((f) => readFileSync(f, 'utf8').match(REMOTE_LOAD));
    expect(bad.map((f) => relative(ROOT, f))).toEqual([]);
  });

  it.each(SHEETS.map((f) => [relative(ROOT, f), f]))('%s declares both families, four weights, latin and latin-ext, from files beside it', (_name, sheet) => {
    const css = readFileSync(sheet, 'utf8');
    expect(css.match(REMOTE_LOAD) ?? []).toEqual([]);
    const all = faces(css);
    const have = all.map((f) => [f.family, f.weight, subset(f.range)].join(' ')).sort();
    const want = FAMILIES.flatMap((fam) => WEIGHTS.flatMap((w) => SUBSETS.map((s) => [fam, w, s].join(' ')))).sort();
    expect(have).toEqual(want);
    for (const f of all) {
      expect(f.display, f.url).toBe('swap');
      const file = join(dirname(sheet), f.url);
      expect(existsSync(file), file).toBe(true);
      expect(readFileSync(file).subarray(0, 4).toString('latin1'), file).toBe('wOF2');
    }
  });

  it('every copy of a font file is the vendored one, with its OFL text beside the source', () => {
    const source = join(CANVAS, 'fonts');
    const files = (readdirSync(source) as string[]).filter((f) => f.endsWith('.woff2')).sort();
    expect(files).toEqual(['inter-latin-ext.woff2', 'inter-latin.woff2', 'jetbrains-mono-latin-ext.woff2', 'jetbrains-mono-latin.woff2']);
    for (const dir of SHEETS.map((s) => join(dirname(s), 'fonts'))) {
      for (const f of files) expect(readFileSync(join(dir, f)).equals(readFileSync(join(source, f))), join(dir, f)).toBe(true);
      // The licence travels with every copy of the font (OFL 1.1, condition 2).
      for (const [text, owner] of [['OFL-Inter.txt', 'The Inter Project Authors'], ['OFL-JetBrainsMono.txt', 'The JetBrains Mono Project Authors']]) {
        const licence = readFileSync(join(dir, text), 'utf8');
        expect(licence).toContain('SIL OPEN FONT LICENSE Version 1.1');
        expect(licence).toContain(owner);
      }
    }
    const notice = readFileSync(join(ROOT, 'NOTICE'), 'utf8');
    expect(notice).toContain('OFL-1.1');
    for (const family of FAMILIES) expect(notice).toContain(family);
  });
});
