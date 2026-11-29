// `npm run e2e:live`: every live proof (od-a<n>.mjs), in card order, so each card re-checks the earlier
// ones (docs/handoff/real-app.md). Stops at the first failure.
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const scripts = readdirSync(here)
  .filter((f) => /^od-a\d+\.mjs$/.test(f))
  .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
if (!scripts.length) {
  console.error('no od-a<n>.mjs live proof found');
  process.exit(1);
}
for (const script of scripts) {
  console.log('--- ' + script);
  const result = spawnSync(process.execPath, [join(here, script)], { stdio: 'inherit' });
  if (result.status !== 0) {
    console.error('--- ' + script + ' failed (' + (result.signal ?? 'exit ' + result.status) + ')');
    process.exit(result.status || 1);
  }
}
console.log('--- all ' + scripts.length + ' live proof(s) passed');
