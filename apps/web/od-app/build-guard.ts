// OD-A14: is a built OpenDesign page whole? Pure (no node imports) so the web tests can check it; vite-od.ts
// gives it the page text and a size lookup. Once a vite restart in the middle of a build (a config edit during
// `npm run app`) left a 0-byte bundle stamped up to date, and every OpenDesign screen came up blank until the
// stamp was deleted by hand. The page must exist and every /od-web/ file it names (at least one script) must
// exist and not be empty.

/** Why the page cannot be served, or null when it can. `page` is od.html's text (null when missing); `size` gives a built file's bytes (null when missing). */
export function odBuildBroken(page: string | null, size: (file: string) => number | null): string | null {
  if (!page) return 'od.html missing or empty';
  const named = [...page.matchAll(/(?:src|href)="\/od-web\/([^"?#]+)"/g)].map((m) => m[1] as string);
  if (!named.some((f) => f.endsWith('.js'))) return 'od.html names no script';
  for (const f of named) if (!size(f)) return `${f} missing or empty`;
  return null;
}
