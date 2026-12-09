// OD-C11: rebrand user-facing "OpenDesign" / "Open Design" text in /od/api/* responses (JSON and SSE)
// at the /od proxy boundary. OpenDesign's daemon (vendor/open-design) is never edited, and Spekin's Rust
// engine port stays byte-equal with the daemon for the parity gate, so both still emit "OpenDesign" in
// agent diagnostics, auth hints, run failures and error messages.
//
// Pure, with no Node imports, so web unit tests and typecheck load it directly; vite-od.ts wires it
// into the live Vite dev server in front of the /od proxy.
import { rebrandText } from './rules';

export type RebrandScope = 'agents' | 'runs' | 'api-error-only';

/**
 * Which /od/api/* path this is, or null to pass through untouched.
 * - `/od/api/agents` (and subpaths): agent list JSON, `?stream=1` SSE, companion/action errors.
 * - `/od/api/runs` (and subpaths): run status/list JSON and `/events` SSE error frames.
 * - Any other `/od/api/*` path: rebranded only when the response is an HTTP error (>= 400),
 *   so 2xx user files, conversations, plugins and community credits are never modified.
 */
export function rebrandScope(url: string): RebrandScope | null {
  const path = (url.split(/[?#]/)[0] ?? '').replace(/\/+$/, '');
  if (!path.startsWith('/od/api/')) return null;
  if (path === '/od/api/agents' || path.startsWith('/od/api/agents/')) return 'agents';
  if (path === '/od/api/runs' || path.startsWith('/od/api/runs/')) return 'runs';
  return 'api-error-only';
}

export function isJsonContentType(contentType: string | undefined): boolean {
  if (!contentType) return false;
  const mime = (contentType.split(';')[0] ?? '').trim().toLowerCase();
  return mime === 'application/json' || mime.endsWith('+json');
}

export function isSseContentType(contentType: string | undefined): boolean {
  if (!contentType) return false;
  const mime = (contentType.split(';')[0] ?? '').trim().toLowerCase();
  return mime === 'text/event-stream';
}

export function shouldRebrandJson(scope: RebrandScope, statusCode: number): boolean {
  if (scope === 'api-error-only') return statusCode >= 400;
  return true;
}

export function shouldRebrandSse(scope: RebrandScope): boolean {
  return scope === 'agents' || scope === 'runs';
}

type JsonObject = Record<string, unknown>;
const isObject = (v: unknown): v is JsonObject => typeof v === 'object' && v !== null && !Array.isArray(v);

function rebrandStringProp(obj: JsonObject, key: string): boolean {
  const val = obj[key];
  if (typeof val !== 'string') return false;
  const next = rebrandText(val);
  if (next === val) return false;
  obj[key] = next;
  return true;
}

function rebrandDiagnosticsArray(arr: unknown): boolean {
  if (!Array.isArray(arr)) return false;
  let changed = false;
  for (const item of arr) {
    if (!isObject(item)) continue;
    if (rebrandStringProp(item, 'message')) changed = true;
    if (rebrandStringProp(item, 'detail')) changed = true;
  }
  return changed;
}

function rebrandErrorFields(obj: JsonObject): boolean {
  let changed = false;
  for (const key of ['message', 'detail', 'authMessage', 'errorMessage']) {
    if (rebrandStringProp(obj, key)) changed = true;
  }
  if (typeof obj.error === 'string') {
    if (rebrandStringProp(obj, 'error')) changed = true;
  } else if (isObject(obj.error)) {
    if (rebrandErrorFields(obj.error)) changed = true;
  }
  if (isObject(obj.details)) {
    if (rebrandErrorFields(obj.details)) changed = true;
  }
  if (rebrandDiagnosticsArray(obj.diagnostics)) changed = true;
  return changed;
}

function rebrandAgentObject(obj: JsonObject): boolean {
  let changed = false;
  if (rebrandStringProp(obj, 'authMessage')) changed = true;
  if (rebrandDiagnosticsArray(obj.diagnostics)) changed = true;
  return changed;
}

function rebrandRunObject(obj: JsonObject): boolean {
  let changed = false;
  if (rebrandStringProp(obj, 'errorMessage')) changed = true;
  if (typeof obj.error === 'string') {
    if (rebrandStringProp(obj, 'error')) changed = true;
  } else if (isObject(obj.error)) {
    if (rebrandErrorFields(obj.error)) changed = true;
  }
  if (rebrandDiagnosticsArray(obj.diagnostics)) changed = true;
  return changed;
}

/**
 * Rebrands user-facing diagnostic and error fields in a parsed JSON value in place.
 * Returns true if any string changed.
 */
export function rebrandJsonValue(value: unknown, scope: RebrandScope, statusCode: number): boolean {
  if (!isObject(value)) return false;
  const isError = statusCode >= 400;
  let changed = false;

  if (scope === 'agents') {
    if (Array.isArray(value.agents)) {
      for (const a of value.agents) {
        if (isObject(a) && rebrandAgentObject(a)) changed = true;
      }
    }
    if (rebrandAgentObject(value)) changed = true;
    if (isError || value.error !== undefined) {
      if (rebrandErrorFields(value)) changed = true;
    }
    return changed;
  }

  if (scope === 'runs') {
    if (Array.isArray(value.runs)) {
      for (const r of value.runs) {
        if (isObject(r) && rebrandRunObject(r)) changed = true;
      }
    }
    if (isObject(value.run) && rebrandRunObject(value.run)) changed = true;
    if (rebrandRunObject(value)) changed = true;
    if (isError) {
      if (rebrandErrorFields(value)) changed = true;
    }
    return changed;
  }

  // scope === 'api-error-only'
  if (isError) {
    if (rebrandErrorFields(value)) changed = true;
  }
  return changed;
}

/**
 * Rebrands a JSON response body string. Returns the original string untouched if it is not valid JSON
 * or if no targeted field changed.
 */
export function rebrandJsonBody(body: string, scope: RebrandScope, statusCode: number): string {
  if (!shouldRebrandJson(scope, statusCode)) return body;
  if (!/Open ?Design/.test(body)) return body;
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return body;
  }
  return rebrandJsonValue(parsed, scope, statusCode) ? JSON.stringify(parsed) : body;
}

/**
 * Rebrands one complete SSE event frame (lines without the trailing blank-line separator).
 * - For `agents`: rebrands `agent` (or unnamed) JSON data frames.
 * - For `runs`: rebrands only `error` event frames so assistant/tool text deltas are never altered.
 */
export function rebrandSseEvent(frame: string, scope: RebrandScope): string {
  if (!shouldRebrandSse(scope) || !/Open ?Design/.test(frame)) return frame;
  const sep = frame.includes('\r\n') ? '\r\n' : '\n';
  const lines = frame.split(/\r?\n/);
  let eventName = '';
  const dataLines: string[] = [];
  for (const line of lines) {
    if (line.startsWith('event:')) eventName = line.slice(6).trim();
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).replace(/^ /, ''));
  }
  if (dataLines.length === 0) return frame;
  if (scope === 'runs' && eventName !== 'error') return frame;
  if (scope === 'agents' && eventName && eventName !== 'agent' && eventName !== 'error') return frame;

  const rawData = dataLines.join('\n');
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawData);
  } catch {
    return frame;
  }
  const statusCode = eventName === 'error' ? 500 : 200;
  if (!rebrandJsonValue(parsed, scope, statusCode)) return frame;

  const rewritten = JSON.stringify(parsed);
  const out: string[] = [];
  let wroteData = false;
  for (const line of lines) {
    if (line.startsWith('data:')) {
      if (!wroteData) {
        out.push('data: ' + rewritten);
        wroteData = true;
      }
    } else {
      out.push(line);
    }
  }
  return out.join(sep);
}

/**
 * Stateful SSE frame splitter/rebrander for chunked streams.
 * Preserves exact `\n\n` or `\r\n\r\n` separators and flushes each complete event immediately.
 */
export function createSseRebrander(scope: RebrandScope) {
  let pending = '';
  const push = (chunk: string): string => {
    pending += chunk;
    let out = '';
    const re = /\r?\n\r?\n/g;
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = re.exec(pending)) !== null) {
      const frame = pending.slice(lastIndex, match.index);
      out += rebrandSseEvent(frame, scope) + match[0];
      lastIndex = match.index + match[0].length;
    }
    pending = pending.slice(lastIndex);
    return out;
  };
  const flush = (): string => {
    if (!pending) return '';
    const tail = pending;
    pending = '';
    return rebrandSseEvent(tail, scope);
  };
  return { push, flush };
}
