#!/usr/bin/env node
// Copies the engine's preview bridge scripts into the Rust server as data (card OD-B4):
//   node tools/parity/preview-bridges.mjs
// Apache-2.0 material of OpenDesign; the NOTICE file names it. Run again after the engine moves.
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadOracle } from './preview-oracle.mjs';

export const bridgeDir = (root) => root.replace(/\/$/, '') + '/crates/spekin-server/src/files/bridges';

/** Each copy and the marker its script carries. */
export const MARKERS = {
  'base-bridge.html': 'data-od-preview-base-bridge',
  'buildfocus.html': 'data-od-preview-build-focus',
  'focus.html': 'data-od-preview-focus-guard',
  'motion-player.html': 'data-od-motion-source-player',
  'observability.html': 'data-od-preview-observability',
  'redirect.html': 'data-od-preview-redirect-guard',
  'redirect-blocking.html': 'data-od-preview-redirect-guard',
  'sandbox.html': 'data-od-sandbox-shim',
  'scroll.html': 'data-od-url-scroll-bridge',
  'selection.html': 'data-od-url-selection-bridge',
  'snapshot.html': 'data-od-url-snapshot-bridge',
  'visibility.html': 'data-od-preview-hidden-guard',
};

/** The scripts as the engine's own functions give them: file name -> text. */
export async function bridgeFiles(root) {
  const engine = await loadOracle(root);
  const video = '<meta name="od-motion-output" content="video"><div data-composition-id="x">';
  const base = engine.buildPreviewBaseHrefBridge();
  const empty = 'var initialScope = null;';
  if (!base.includes(empty)) throw new Error('the base bridge no longer starts with ' + empty);
  return {
    'base-bridge.html': base.replace(empty, () => 'var initialScope = __OD_INITIAL_SCOPE__;'),
    'buildfocus.html': engine.buildPreviewBuildFocusBridge(),
    'focus.html': engine.buildPreviewFocusGuard(),
    'motion-player.html': engine.injectMotionSourcePlayer(video).slice(video.length),
    'observability.html': engine.buildPreviewObservabilityBridge(),
    'redirect.html': engine.buildPreviewRedirectGuard({ blockLoadTimeScriptRedirect: false }),
    'redirect-blocking.html': engine.buildPreviewRedirectGuard({ blockLoadTimeScriptRedirect: true }),
    'sandbox.html': engine.buildPreviewSandboxShim(),
    'scroll.html': engine.URL_PREVIEW_SCROLL_BRIDGE,
    'selection.html': engine.URL_PREVIEW_SELECTION_BRIDGE,
    'snapshot.html': engine.URL_PREVIEW_SNAPSHOT_BRIDGE,
    'visibility.html': engine.buildPreviewVisibilityGuard(),
  };
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  mkdirSync(bridgeDir(root), { recursive: true });
  for (const [name, text] of Object.entries(await bridgeFiles(root))) {
    writeFileSync(bridgeDir(root) + '/' + name, text);
    console.log('[preview-bridges] ' + name + ' ' + Buffer.byteLength(text) + ' bytes');
  }
}
