// Production JS chunk budget check: every emitted .js chunk in apps/web/dist/assets must stay under 500 kB
// (500,000 bytes, stricter than Vite's default 500 KiB = 512,000-byte warning threshold).
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_MAX_CHUNK_BYTES = 500_000;

export function checkChunkBudget(assetsDir, maxBytes = DEFAULT_MAX_CHUNK_BYTES) {
  const entries = readdirSync(assetsDir)
    .filter((f) => f.endsWith('.js'))
    .map((file) => ({ file, bytes: statSync(join(assetsDir, file)).size }))
    .sort((a, b) => b.bytes - a.bytes);
  if (entries.length === 0) {
    return { ok: false, entries, oversized: [], reason: 'no .js chunks found in ' + assetsDir };
  }
  const oversized = entries.filter((e) => e.bytes > maxBytes);
  return {
    ok: oversized.length === 0,
    entries,
    oversized,
    reason: oversized.length
      ? oversized.map((e) => `${e.file} (${(e.bytes / 1000).toFixed(2)} kB > ${(maxBytes / 1000).toFixed(0)} kB)`).join(', ')
      : '',
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const dir = process.argv[2] || join(root, 'apps/web/dist/assets');
  const res = checkChunkBudget(dir);
  if (!res.ok) {
    console.error('chunk budget failed:', res.reason);
    process.exit(1);
  }
  const top = res.entries[0];
  console.log(`chunks ok (${res.entries.length} js chunks, max ${top.file} ${(top.bytes / 1000).toFixed(2)} kB < 500 kB)`);
}
