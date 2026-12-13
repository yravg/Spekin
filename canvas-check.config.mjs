// The shared yravg canvas check (yravg-extensions docs/standards/canvas-boards.md; Spekin is adopter 2, card EXT-013),
// checked against yravg-extensions 4fa0285. yravg-extensions is private and Spekin is public, so it is not a
// dependency: run it from a sibling checkout, from this folder, with the boards served (they load ./support.js):
//   npm run canvas:serve &        # boards on http://127.0.0.1:5180/
//   BOARDS_URL=http://127.0.0.1:5180/ PLAYWRIGHT_MODULE=node_modules/playwright/index.mjs \
//     node ../yravg-extensions/js/canvas/check.mjs http://127.0.0.1:5173/ --config canvas-check.config.mjs
// npm run harness stays Spekin's CI gate until the two agree state for state (docs/handoff/gaps-canvas-parity.md).
import fs from 'node:fs';
const read = (f) => JSON.parse(fs.readFileSync(new URL(f, import.meta.url), 'utf8'));
const manifest = read('./docs/design/spekin-canvas/canvas-states.json');
const live = read('./tools/harness/live-only.json');
// Boards kept as history after Item 91 (S59, S60): the shared stage layout S65-S72 replaced their screens.
const history = read('./tools/harness/history.json');
// Drawn, not built yet (open: null in the registry, e.g. S60 to S63 while they wait for the owner): no app screen to
// compare, so their states are skipped until the build gives them an open route and a scene.
const notBuilt = [...fs.readFileSync(new URL('./apps/web/src/workspace/screens.ts', import.meta.url), 'utf8').matchAll(/\{ n: '(S\d+)'[^\n]*open: null/g)].map((m) => m[1]);
const root = '.sp-app, .int-app, .gpa-pub, .gpa-iv';
// Which device frame a T01 / T02 state is measured on: the same "frame" index the harness paths use.
const frameOf = Object.fromEntries(
  // T01 and T02, and the boards drawn with phone frames (S61, S62): the frame each state is measured on.
  ['T01', 'T02', 'S61', 'S62'].filter((id) => fs.existsSync(new URL(`./tools/harness/paths/${id}.json`, import.meta.url))).map((id) => [id, Object.fromEntries(Object.entries(read(`./tools/harness/paths/${id}.json`).states).map(([s, p]) => [s, p.frame ? p.frame.index || 0 : null]))]),
);

export default {
  manifest: 'docs/design/spekin-canvas/canvas-states.json',
  boards: 'docs/design/spekin-canvas/project',
  boardsUrl: process.env.BOARDS_URL || '',
  registry: 'apps/web/src/workspace/screens.ts',
  lock: 'apps/web/src/workspace/screens.lock.json',
  contiguous: false, // S01, S03 ... were never drawn; the next free number is in screens.lock.json
  ready: root + ', [data-screen]',
  paletteInput: '[role="dialog"][aria-label="Command palette"] input',
  boardWindow: root,
  boardInset: 0, // Spekin's app window has no border
  // Spekin marks some drawn text aria-hidden (the sign-in preview card, a composer's placeholder span); the boards
  // show it, so the app's text keeps it. Only screen-reader text is left out.
  appHidden: '.sr-only',
  frames: {
    selector: '.mod-dsc, .sp-dframe',
    hide: '.mod-sbar, .mod-ph-bar, .mod-hb',
    others: '.mod-dv, .mod-spec, .mod-st',
    window: '.spwin',
    of: (screen, state) => frameOf[screen]?.[state] ?? null,
  },
  startUrls: true, // the click paths (tools/harness/paths) start with one deep link, then input only
  scenes: 'tools/canvas-check/scenes',
  out: 'tools/canvas-check/out',
  // Live-only boards (OpenDesign's S42-S48 and the live captures S49-S57) are not in a sample-mode run; nor are the
  // history boards (S59, S60, tools/harness/history.json) or boards
  // drawn but not built (notBuilt above).
  skip: manifest.filter((b) => live.boards.includes(b.board) || history.boards.includes(b.board) || notBuilt.includes(b.screen)).flatMap((b) => b.states.map((s) => b.screen + ':' + s.state)),
};
