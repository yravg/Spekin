// OD-A14: an OpenDesign screens build that was cut short is never served as up to date (docs/handoff/real-app.md).
// Once a vite restart mid-build left a 0-byte bundle stamped as built, and every OpenDesign screen was blank.
// @ts-ignore - node:fs has no type declarations in this web tsconfig (same as od-mount.test.ts)
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { odBuildBroken } from '../od-app/build-guard';

const PAGE = '<!doctype html><link rel="icon" href="/logo-mark.svg"><script type="module" crossorigin src="/od-web/assets/od-a1.js"></script><link rel="stylesheet" crossorigin href="/od-web/assets/od-b2.css"><div id="root"></div>';
const build = (files: Record<string, string>) => odBuildBroken(files['od.html'] ?? null, (f) => (f in files ? (files[f] as string).length : null));

describe('OD-A14 a cut-short OpenDesign build is not served', () => {
  it('accepts a whole build', () => {
    expect(build({ 'od.html': PAGE, 'assets/od-a1.js': 'x()', 'assets/od-b2.css': 'a{}' })).toBeNull();
  });
  it('refuses the case seen on 4 Dec: the script is there but 0 bytes', () => {
    expect(build({ 'od.html': PAGE, 'assets/od-a1.js': '', 'assets/od-b2.css': 'a{}' })).toBe('assets/od-a1.js missing or empty');
  });
  it('refuses a missing or empty page, a missing stylesheet, and a page that names no script', () => {
    expect(build({})).toBe('od.html missing or empty');
    expect(build({ 'od.html': '' })).toBe('od.html missing or empty');
    expect(build({ 'od.html': PAGE, 'assets/od-a1.js': 'x()' })).toBe('assets/od-b2.css missing or empty');
    expect(build({ 'od.html': '<div id="root"></div>' })).toBe('od.html names no script');
  });
  it('the up-to-date check and the stamp write both go through the guard', () => {
    const src = readFileSync(decodeURIComponent(new URL('../vite-od.ts', import.meta.url).pathname), 'utf8');
    expect(src).toContain("readFileSync(stamp, 'utf8') === commit && !builtBroken(o.outDir)) return false;");
    expect(src.indexOf('broken = builtBroken(o.outDir);')).toBeGreaterThan(0);
    expect(src.indexOf('broken = builtBroken(o.outDir);')).toBeLessThan(src.indexOf('writeFileSync(stamp, commit);'));
  });
});
