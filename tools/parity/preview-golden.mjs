#!/usr/bin/env node
// Golden answers of the engine's preview functions on awkward pages, for the Rust port (card OD-B4):
//   node tools/parity/preview-golden.mjs                       writes the committed file
//   node tools/parity/preview-golden.mjs <file> <count> <seed> <words>  a larger one-off run; then
//   SPEKIN_PREVIEW_GOLDEN=<file> cargo test -p spekin-server --lib golden
// The pages are made up. A script the server holds as data is written as «name» in the answers.
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadOracle } from './preview-oracle.mjs';
import { bridgeFiles } from './preview-bridges.mjs';

export const goldenFile = (root) => root.replace(/\/$/, '') + '/crates/spekin-server/tests/fixtures/preview_golden.json';

const VIDEO = '<meta name="od-motion-output" content="video">';
const PAGE = '<!doctype html><html><head><title>Gate log</title></head><body><h1>Gate</h1></body></html>';

/** Pages that have broken an injector, or could. */
export const PAGES = [
  PAGE,
  '',
  'plain words, no tags: 3 < 4 > 2',
  '<h1>Berth board</h1>',
  '<html><body><p>No head</p></body></html>',
  '<HTML><HEAD></HEAD><BODY></BODY></HTML>',
  '\uFEFF<!doctype html><h1>mark</h1>',
  '<!-- first --><?xml version="1.0"?><!doctype html><p>after prologue</p>',
  '<!--> <!---> <!-- a --!> <!doctype html><p>short comments</p>',
  '<!doctype html><!-- </head></body> -->',
  '<head><script>var s = "</body><head>";</script></head><body></body>',
  '<body><div data-x="</body>"></div></body>',
  '<head data=="><script>"></body>"</script></head><body></body>',
  '<script><!--<script></script>--></script><body></body>',
  '<script><!-- <script> --></body></script><body></body>',
  '<style></body></style><textarea></body></textarea><title></body></title><iframe></body></iframe><body></body>',
  '<template><body></body></template><body></body>',
  '<template><template></template></body></template></body>',
  '<template><select><svg></select></template></body>',
  '<body><plaintext></body></html>',
  '<body><!-- never closed </body>',
  '<body><script>never closed </body>',
  '<svg><![CDATA[ > </body>]]></svg></body>',
  '<svg><foreignObject><script>"</body>"</script></foreignObject></svg></body>',
  '<svg><title><b></title></svg></body>',
  '<svg><desc><svg></desc></svg></body>',
  '<math><mi><mglyph></mi></math></body>',
  '<math><annotation-xml encoding="text&#47;html"><script></body></script></annotation-xml></math></body>',
  '<math><annotation-xml encoding="x" ENCODING="text/html"><script></body></script></annotation-xml></math></body>',
  '<math><annotation-xml encoding="text/html" encoding="x"><script></body></script></annotation-xml></math></body>',
  '<math><annotation-xml><svg><foreignObject><script></body></script></foreignObject></svg></annotation-xml></math></body>',
  '<svg><p></svg></body>',
  '<svg></p></svg></body>',
  '<svg><font color="red"></body></svg>',
  '<svg><font></font></svg></body>',
  '<svg/><svg/ ></svg></body>',
  '<select><svg></select><script></body></script></body>',
  '<table><select><td></select></table></body>',
  '<select><input><svg></svg></body>',
  '<div a\u0000b="</body>" =x="y" c=d/></div></body>',
  '</ body></1></body>',
  '<bodyx></bodyx></body >',
  '<head></head><body><p>漢字 é İ \u212A</p></body>',
  '<head><title>~$~$ Yard: #1 / "A" <b> &amp; &eacute; &Eacute; &#35; &#x7C; &#99999999999; &#xD800; &bogus; a|b?c*d%e{f}g\\h+i</title></head><body></body>',
  '<head><title data-a=">">  A  </title></head>',
  '<head><title></title ></head>',
  '<head><title>x</title-page></title></head>',
  '<head></head><body><svg><title>a:b</title></svg></body>',
  '<body><title>late: title</title></body>',
  '<head><!-- <title>no:</title> --><script><title>no:</title></script><title>yes:</title></head>',
  '<head><title data-od-preview-hidden-guard>a:b</title></head>',
  PAGE.replace('<h1>', '<script data-od-url-selection-bridge></script><h1>'),
  PAGE.replace('Gate</h1>', 'data-od-url-scroll-bridge</h1>'),
  '<head></head><body><script>location.replace("a")</script></body>',
  '<head></head><body><script>window.location = "a"; if (location.href == 1) {}</script></body>',
  '<head></head><body><script>location . href="a"</script></body>',
  '<head></head><body>mylocation.reload() relocation = 1</body>',
  '<head>' + VIDEO + '</head><body><div data-composition-id="gate"></div></body>',
  '<head>' + VIDEO + '</head><div data-composition-id="gate"></div>',
  '<head>' + VIDEO + '</head><body><p>no composition</p></body>',
  "<head><META NAME='od-motion-output' CONTENT=video></head><body><div data-composition-id='a'></div><script data-od-motion-source-player=\"1\">old()</script></body>",
  '<head>' + VIDEO + '</head><body><div data-composition-id="a"></div><script data-od-motion-source-player="11">kept()</script></body>',
  '<head>' + VIDEO + '</head><body><div data-composition-id="a"></div><script data-od-motion-source-player>never closed</body>',
  '<head><meta name="od-motion-output" content="videos"></head><body><div data-composition-id="a"></div></body>',
  '<script>"' + VIDEO + '"</script><div data-composition-id="a"></div>',
  '<head><base href="https://example.invalid/"></head><body></body>',
  '<head><script>"<base>"</script></head><body></body>',
  '<script type="module" crossorigin src="/src/main.tsx"></script>',
  "<SCRIPT TYPE='module' SRC='/src/app.js'>  </SCRIPT><link HREF = \"/assets/a.css\"><img src='/assets/b.png' data-src=\"/assets/c\"><a href=/assets/d>x</a>",
];

const WORDS = ['<', '>', '/', '"', "'", '=', ' ', ' ', '\n', '\t', '\f', 'x', 'y z', 'é', '漢', 'İ', '\u212A', '\u0000', '-', '!', '[', ']', '&', ':', '#',
  '<!--', '-->', '--!>', '<!', '<?', '<![CDATA[', ']]>', '</', '<!doctype html>', '<html>', '<head>', '</head>', '<head', '<body>', '</body>', '</body', '<script>', '</script>', '<script', '</script', '<style>', '</style>',
  '<svg>', '</svg>', '<svg', '<math>', '</math>', '<template>', '</template>', '<title>', '</title>', '<select>', '</select>', '<table>', '</table>', '<td>', '<input>', '<foreignObject>', '</foreignObject>', '<desc>', '</desc>',
  '<mi>', '</mi>', '<mglyph>', '<annotation-xml', ' encoding="text/html"', '<p>', '</p>', '<br>', '</br>', '<font', ' color', '<div>', '</div>', '<plaintext>', '<textarea>', '</textarea>', '<iframe>', '<noscript>', '<base', ' href="a"',
  VIDEO, ' data-composition-id="c"', 'location.reload(', 'window.location=', '&amp;', '&#58;', '~$', '<!-- -->'];

/** A small seeded generator (mulberry32), so the file is the same on every run. */
function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The values of `odPreviewBridge` asked for, in turn. */
const ASKED = [['selection'], ['scroll'], ['snapshot'], ['scroll', 'selection', 'snapshot', 'observability'], ['sandbox,focus redirect'], ['buildfocus'], ['comment'], ['1'], ['true image errors storage'], ['build-focus', 'annotation'], ['capture, diagnostics ,redirect'], [''], ['nothing'], []];

export async function goldenText(root, count = 300, seed = 20261130, words = 18) {
  const engine = await loadOracle(root);
  const scripts = Object.entries(await bridgeFiles(root))
    .filter(([name]) => name !== 'base-bridge.html')
    .sort((a, b) => b[1].length - a[1].length);
  const baseParts = (await bridgeFiles(root))['base-bridge.html'].split('__OD_INITIAL_SCOPE__');
  const short = (text) => {
    for (const [name, script] of scripts) text = text.split(script).join('«' + name + '»');
    return text.split(baseParts[0]).join('«base:').split(baseParts[1]).join(':base»');
  };
  const next = random(seed);
  const pick = (list) => list[Math.floor(next() * list.length)];
  const made = Array.from({ length: count }, () => Array.from({ length: 1 + Math.floor(next() * words) }, () => pick(WORDS)).join(''));
  const pages = [...PAGES, ...made];
  const patterns = Object.entries(engine.HTML_TAG_PATTERNS).sort();
  const bytes = (html, units) => (units < 0 ? -1 : Buffer.byteLength(html.slice(0, units)));
  const cases = pages.map((html, i) => {
    // Every hand-written page is asked several ways, a made-up one in two.
    const asks = i < PAGES.length ? ASKED : [ASKED[i % ASKED.length], ASKED[3]];
    const entry = {
      html,
      offsets: Object.fromEntries(patterns.map(([name, pattern]) => [name, bytes(html, engine.findRealTagOffset(html, pattern))])),
      prepended: engine.prependAfterDoctype(html, '«p»'),
      title: engine.daemonSanitizeTitleInDoc(html),
      vite: engine.isViteDevHtmlEntry(html) ? engine.rewriteViteDistAssetUrlsForPreview(html) : null,
      apply: asks.flatMap((bridge, n) => {
        const motion = n % 5 === 4 || bridge.length === 0;
        const asked = bridge.length === 0 ? undefined : bridge;
        const out = engine.applyUrlPreviewBridgesToHtml(html, 'text/html; charset=utf-8', asked, motion ? '1' : undefined);
        return [{ bridge, motion, out: out === html ? null : short(String(out)) }];
      }),
    };
    if (!/<(svg|math)[\t\n\f\r />]/i.test(html)) {
      const owner = ['index.html', 'screens/a b/(é).html', "it's/x.html"][i % 3];
      const out = engine.injectProjectPreviewBase(html, 'meranti-yard', owner, 'scope-123456', 1795000000000);
      entry.base = { owner, out: out === html ? null : short(out) };
    }
    return entry;
  });
  // A lone surrogate cannot be held in a Rust string; it only comes out of `&#xD800;` and is sent as U+FFFD.
  // One page per line.
  return '[\n' + cases.map((c) => JSON.stringify(c)).join(',\n').replace(/\\ud[89a-f][0-9a-f]{2}/g, '\uFFFD') + '\n]\n';
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const [file = goldenFile(root), ...sizes] = process.argv.slice(2);
  const text = await goldenText(root, ...sizes.map(Number));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  console.log('[preview-golden] ' + file + ' ' + Buffer.byteLength(text) + ' bytes');
}
