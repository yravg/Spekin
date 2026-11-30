// `npm run e2e:live`: every live proof (od-a<n>.mjs, then od-b<n>.mjs), in card order, so each card
// re-checks the earlier ones (docs/handoff/real-app.md). Stops at the first failure.
// `--both` (`npm run e2e:live:both`, card OD-B5) runs them all with SPEKIN_ENGINE_ROUTES=daemon and
// again with =rust. Without it the proofs run in the mode the environment names, else the default.
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const scripts = readdirSync(here)
  .filter((f) => /^od-[ab]\d+\.mjs$/.test(f))
  .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
if (!scripts.length) {
  console.error('no od-a<n>.mjs live proof found');
  process.exit(1);
}
const modes = process.argv.includes('--both') ? ['daemon', 'rust'] : [undefined];
for (const mode of modes) {
  const env = mode ? { ...process.env, SPEKIN_ENGINE_ROUTES: mode } : process.env;
  const named = mode ? ' (SPEKIN_ENGINE_ROUTES=' + mode + ')' : '';
  for (const script of scripts) {
    console.log('--- ' + script + named);
    const result = spawnSync(process.execPath, [join(here, script)], { stdio: 'inherit', env });
    if (result.status !== 0) {
      console.error('--- ' + script + named + ' failed (' + (result.signal ?? 'exit ' + result.status) + ')');
      process.exit(result.status || 1);
    }
  }
  console.log('--- all ' + scripts.length + ' live proof(s) passed' + named);
}
