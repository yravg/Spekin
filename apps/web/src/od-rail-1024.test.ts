// OD-C16: OpenDesign's rail is usable at 1024 px (docs/handoff/opendesign-parity.md). OpenDesign's code is never
// edited: od-app/rail-1024.css undoes its narrow-window collapse from 1024 to 1080 px and a rewrite in
// od-app/rules.ts moves the matching JS query. These tests fail when either half drifts from the other or
// when OpenDesign's own text moves.
// @ts-ignore - node:fs has no type declarations in this web tsconfig (same as od-mount.test.ts)
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyFileRewrites, OD_RAIL_COLLAPSE_MAX, RAIL_COLLAPSE_MAX } from '../od-app/rules';

const read = (rel: string) => readFileSync(decodeURIComponent(new URL(rel, import.meta.url).pathname), 'utf8');
const SHEET = read('../od-app/rail-1024.css');
const QUERY = (px: number) => `const RAIL_AUTO_COLLAPSE_QUERY = '(max-width: ${px}px)';`;

describe('OD-C16 the rail docks at 1024 px', () => {
  it('collapses only below 1024 px, where OpenDesign collapses at 1080 px and below', () => {
    expect(RAIL_COLLAPSE_MAX).toBe(1023);
    expect(OD_RAIL_COLLAPSE_MAX).toBeGreaterThanOrEqual(1024);
  });
  it('the stylesheet covers exactly the band OpenDesign would hide and Spekin keeps', () => {
    expect(SHEET).toContain(`@media (min-width: ${RAIL_COLLAPSE_MAX + 1}px) and (max-width: ${OD_RAIL_COLLAPSE_MAX}px) {`);
    expect(SHEET.match(/@media/g)?.length).toBe(1);
  });
  it('puts back the open rail: its grid track, clicks, overflow and the main panel gutter', () => {
    for (const s of [
      'grid-template-columns: var(--entry-rail-width, 56px) minmax(0, 1fr);',
      '.entry.entry--rail-open .entry-nav-rail.is-open {\n    pointer-events: auto;',
      '.entry.entry--rail-open .entry-nav-rail {\n    overflow: visible;',
      '.entry-shell--no-header .entry.entry--rail-open .entry-main--scroll {\n    margin-left: 0;',
    ]) expect(SHEET, s).toContain(s);
  });
  it('the JS query moves with the stylesheet', () => {
    const out = applyFileRewrites('components/EntryNavRail.tsx', QUERY(OD_RAIL_COLLAPSE_MAX));
    expect(out).toBe(QUERY(RAIL_COLLAPSE_MAX));
  });
  it('is loaded after OpenDesign\'s stylesheets and rebuilds the cached page when it changes', () => {
    const main = read('../od-app/main.tsx');
    const at = main.indexOf("import './rail-1024.css';");
    expect(at).toBeGreaterThan(main.indexOf("styles/home/index.css';"));
    expect(at).toBeGreaterThan(main.indexOf("apps/web/src/index.css';"));
    expect(read('../vite-od.ts')).toContain("'od-app/rail-1024.css'");
  });
});

// OpenDesign's text that the stylesheet answers. If OpenDesign changes its collapse rule or the values for an
// open rail, this fails and rail-1024.css (and RAIL_COLLAPSE_MAX) must be checked again.
const ENTRY_CSS = decodeURIComponent(new URL('../../../vendor/open-design/apps/web/src/styles/home/entry-layout.css', import.meta.url).pathname);
describe.skipIf(!existsSync(ENTRY_CSS))('OD-C16 still matches the pinned OpenDesign stylesheet', () => {
  const css = existsSync(ENTRY_CSS) ? readFileSync(ENTRY_CSS, 'utf8') : '';
  it('OpenDesign hides the open rail at its width with these exact rules', () => {
    expect(css).toContain(
      `@media (max-width: ${OD_RAIL_COLLAPSE_MAX}px) {\n  .entry-shell--no-header .entry.entry--rail-open {\n    grid-template-columns: 0 minmax(0, 1fr);\n  }\n  .entry--rail-open .entry-nav-rail {\n    overflow: hidden;\n    pointer-events: none;\n  }`,
    );
    expect(css).toContain('  .entry-shell--no-header .entry.entry--rail-open .entry-main--scroll {\n    margin-left: 12px;\n  }');
  });
  it('its wide-window values for an open rail are the ones the stylesheet puts back', () => {
    expect(css).toContain('.entry-shell--no-header .entry.entry--rail-open {\n  /* Expand is immediate');
    expect(css).toContain('  grid-template-columns: var(--entry-rail-width, 56px) minmax(0, 1fr);\n}');
    expect(css).toContain('.entry-nav-rail.is-open {\n  pointer-events: auto;\n}');
    expect(css).toContain('.entry--rail-open .entry-nav-rail {\n  overflow: visible;\n}');
    // Open, the main panel has no left gutter of its own: only the collapsed rule adds one.
    expect(css).toContain('.entry:not(.entry--rail-open) .entry-main--scroll {\n  margin-left: 12px;\n}');
  });
  it('the JS query in EntryNavRail.tsx is the one the rewrite expects', () => {
    const tsx = readFileSync(ENTRY_CSS.replace('styles/home/entry-layout.css', 'components/EntryNavRail.tsx'), 'utf8');
    expect(tsx).toContain(QUERY(OD_RAIL_COLLAPSE_MAX));
  });
});
