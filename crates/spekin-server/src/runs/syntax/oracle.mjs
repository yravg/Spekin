// OD-B16: the parsers OpenDesign's deliverable syntax check (web-syntax@1) and its safe fixer
// (host-safe-fixer@2) call, answered for the Rust port in crates/spekin-server/src/runs/syntax/.
// Every rule around them (which scripts, which options, which diagnostics, the fixer, the
// finalizer) is Rust's; this file only runs the daemon's own pinned libraries (@babel/parser,
// cheerio with parse5, acorn) on what Rust asks, so their messages and positions are the daemon's.
// One JSON request per line on stdin, one JSON answer per line on stdout. The first argument is
// the daemon's package.json, whose dependencies are resolved. Offsets are UTF-16 code units.
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline';

const require = createRequire(process.argv[process.argv.length - 1]);
const { parse: babel } = require('@babel/parser');
const { load } = require('cheerio');
const { parse: acorn } = require('acorn');

const units = (s) => Array.from({ length: s.length }, (_, i) => s.charCodeAt(i));

function html(text) {
  const errors = [];
  try {
    const $ = load(text, {
      sourceCodeLocationInfo: true,
      onParseError(error) {
        errors.push({ code: error.code, startLine: error.startLine ?? null, startCol: error.startCol ?? null });
      },
    });
    const scripts = $('script').toArray().map((node) => {
      const script = $(node);
      const location = node.sourceCodeLocation;
      const type = script.attr('type');
      return {
        src: script.attr('src') !== undefined,
        type: type === undefined ? null : type,
        startTag: location?.startTag
          ? { endOffset: location.startTag.endOffset, endLine: location.startTag.endLine, endCol: location.startTag.endCol }
          : null,
        endTag: location?.endTag ? { startOffset: location.endTag.startOffset } : null,
      };
    });
    return { errors, scripts };
  } catch {
    return { throws: true };
  }
}

function parseJs(text, options) {
  try {
    babel(text, options);
    return { ok: true };
  } catch (error) {
    if (!(error instanceof Error)) return { other: true };
    const loc = error.loc;
    return {
      error: {
        line: typeof loc?.line === 'number' ? loc.line : null,
        column: typeof loc?.column === 'number' ? loc.column : null,
        finite: Number.isFinite(loc?.line) && Number.isFinite(loc?.column),
        reasonCode: typeof error.reasonCode === 'string' ? error.reasonCode : null,
        message: error.message,
      },
    };
  }
}

function tokens(text) {
  const found = [];
  let errorPos = null;
  try {
    acorn(text, { ecmaVersion: 'latest', sourceType: 'module', allowReturnOutsideFunction: true, onToken: found });
  } catch (error) {
    errorPos = error instanceof SyntaxError ? error.pos ?? -1 : -1;
  }
  return {
    errorPos,
    tokens: found.map((t) => ({
      start: t.start,
      end: t.end,
      label: t.type.label,
      ...(t.type.label === 'string' && typeof t.value === 'string' ? { value: units(t.value) } : {}),
    })),
  };
}

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
for await (const line of lines) {
  if (!line) continue;
  let answer;
  try {
    const ask = JSON.parse(line);
    if (ask.op === 'html') answer = html(ask.text);
    else if (ask.op === 'babel') answer = parseJs(ask.text, ask.options);
    else if (ask.op === 'acorn') answer = tokens(ask.text);
    else answer = { failed: 'unknown op' };
  } catch (error) {
    answer = { failed: String(error && error.message) };
  }
  process.stdout.write(JSON.stringify(answer) + '\n');
}
