// The engine's own preview functions, compiled from the vendor sources (card OD-B4), for the bridge
// copies and the golden answers of the Rust port. Nothing of the engine runs but these pure pieces.
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';

export const engineRoot = (root) => root.replace(/\/$/, '') + '/vendor/open-design/packages/contracts/src/runtime';
const routes = (root) => root.replace(/\/$/, '') + '/vendor/open-design/apps/daemon/src/routes/project/index.ts';

/** The source from `from` up to `to` (not included; `keep` includes it). Both must be there. */
function slice(source, from, to, keep = false) {
  const start = source.indexOf(from);
  const end = source.indexOf(to, start + from.length);
  if (start < 0 || end < 0) throw new Error('the engine source no longer has: ' + (start < 0 ? from : to));
  return source.slice(start, keep ? end + to.length : end);
}

const BRIDGES = ['URL_PREVIEW_SCROLL_BRIDGE', 'URL_PREVIEW_SELECTION_BRIDGE', 'URL_PREVIEW_SNAPSHOT_BRIDGE'];

export async function loadOracle(root) {
  const daemon = readFileSync(routes(root), 'utf8');
  const from = (module, names) => 'import { ' + names.join(', ') + " } from './" + module + "';\nexport { " + names.join(', ') + ' };';
  const exported = ['applyUrlPreviewBridgesToHtml', 'injectProjectPreviewBase', 'isViteDevHtmlEntry', 'rewriteViteDistAssetUrlsForPreview', ...BRIDGES];
  const contents = [
    "import path from 'node:path';",
    from('preview-observability', ['PREVIEW_OBSERVABILITY_BRIDGE_MARKER', 'buildPreviewBaseHrefBridge', 'buildPreviewObservabilityBridge']),
    from('preview-build-focus', ['PREVIEW_BUILD_FOCUS_BRIDGE_MARKER', 'buildPreviewBuildFocusBridge']),
    from('preview-guards', ['buildPreviewFocusGuard', 'buildPreviewVisibilityGuard', 'buildPreviewRedirectGuard', 'buildPreviewSandboxShim', 'previewHtmlHasLoadTimeLocationNavigation']),
    from('html-injection-points', ['endOfTag', 'findRealElementRange', 'findRealTagEnd', 'findRealTagOffset', 'HTML_TAG_PATTERNS', 'prependAfterDoctype']),
    from('motion-source-player', ['injectMotionSourcePlayer', 'isMotionVideoComposition', 'markMotionHostedPreview']),
    "import { ANNOTATED_SELECTOR_HELPERS } from './annotated-selector';",
    "import { COMMENT_IDENTITY_HELPERS } from './comment-identity-helpers';",
    "import { PREVIEW_RUNTIME_STATE_LIMITS, PREVIEW_RUNTIME_STATE_VERSION } from './preview-runtime-state';",
    // The one piece that parses a whole document (a <base> inside <svg> or <math>) is not loaded.
    "const load = () => { throw new Error('this document needs the HTML parser'); };",
    ...BRIDGES.map((name) => slice(daemon, 'const ' + name + ' = `', '\n</script>`;', true)),
    slice(daemon, 'function previewBridgeTokens(', '// Teams-safe title sanitization').replace(/\/\/ -+\s*$/, ''),
    slice(daemon, 'const DAEMON_NAMED_ENTITY_MAP', 'function normalizeChatSessionMode('),
    slice(daemon, '  function encodeProjectPathForUrl(', '\n  }\n', true),
    slice(daemon, '  function hasAuthoredHtmlBase(', '  function rewriteWorkspaceScopedHtmlAssetUrls('),
    slice(daemon, '  function isViteDevHtmlEntry(', '  // Project files. Each project'),
    'export { ' + exported.join(', ') + ' };',
  ].join('\n');
  const out = await build({
    stdin: { contents, resolveDir: engineRoot(root), loader: 'ts', sourcefile: 'preview-oracle.ts' },
    bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'silent',
  });
  return import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
}
