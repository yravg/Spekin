// The shared yravg canvas check (yravg-extensions docs/standards/canvas-boards.md; Spekin is adopter 2, card EXT-013).
// yravg-extensions is private and Spekin is public, so it is not a dependency: run it from a sibling checkout,
//   node ../yravg-extensions/js/canvas/check.mjs http://127.0.0.1:5173/
// npm run harness stays Spekin's CI gate until the two agree state for state (docs/handoff/gaps-canvas-parity.md).
import fs from 'node:fs';
const manifest = JSON.parse(fs.readFileSync(new URL('./docs/design/spekin-canvas/canvas-states.json', import.meta.url), 'utf8'));
const live = JSON.parse(fs.readFileSync(new URL('./tools/harness/live-only.json', import.meta.url), 'utf8'));
const root = '.sp-app, .int-app, .gpa-pub, .gpa-iv';

export default {
  manifest: 'docs/design/spekin-canvas/canvas-states.json',
  boards: 'docs/design/spekin-canvas/project',
  registry: 'apps/web/src/workspace/screens.ts',
  lock: 'apps/web/src/workspace/screens.lock.json',
  contiguous: false, // S01, S03 ... were never drawn; next free numbers are S58 and T03
  start: '',
  ready: root + ', [data-screen]',
  paletteKey: 'ControlOrMeta+k',
  paletteInput: '[role="dialog"][aria-label="Command palette"] input',
  boardWindow: root,
  // Spekin marks some drawn text aria-hidden (the sign-in preview card, a composer's placeholder span); the boards
  // show it, so the app's text keeps it. Only screen-reader text is left out.
  appHidden: '.sr-only',
  scenes: 'tools/canvas-check/scenes',
  out: 'tools/canvas-check/out',
  // Live-only boards (OpenDesign's S42-S48 and the live captures S49-S57) are not in a sample-mode run.
  skip: manifest.filter((b) => live.boards.includes(b.board)).flatMap((b) => b.states.map((s) => b.screen + ':' + s.state)),
};
