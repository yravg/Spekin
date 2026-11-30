// Copies the canvas stylesheet, its font files and the icon map into packages/design. --check fails when they differ.
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const check = process.argv.includes('--check');
const CANVAS = ROOT + 'docs/design/spekin-canvas/project/';
const css = readFileSync(CANVAS + 'spekin.css');
const { ICONS } = await import(pathToFileURL(ROOT + 'docs/design/spekin-canvas/kit.mjs').href);
const icons = JSON.stringify(ICONS, null, 1) + '\n';
const fonts = readdirSync(CANVAS + 'fonts').map((f) => ['packages/design/fonts/' + f, readFileSync(CANVAS + 'fonts/' + f)]);
const out = [['packages/design/spekin.css', css], ['packages/design/icons.json', Buffer.from(icons)], ...fonts];
if (!check) mkdirSync(ROOT + 'packages/design/fonts', { recursive: true });
let bad = 0;
for (const [p, s] of out) {
  if (check) { if (!existsSync(ROOT + p) || !readFileSync(ROOT + p).equals(s)) { bad++; console.log('OUT OF SYNC', p, '(run npm run canvas:build && npm run sync:design)'); } }
  else writeFileSync(ROOT + p, s);
}
console.log(check ? (bad ? bad + ' file(s) out of sync' : 'design in sync') : 'design synced');
process.exit(bad ? 1 : 0);
