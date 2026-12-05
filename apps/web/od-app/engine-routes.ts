// OD-B5: the switch SPEKIN_ENGINE_ROUTES=daemon|rust. With "rust", the live app's proxy sends the
// ported reads of the engine's API to Spekin's Rust server; everything else stays with OpenDesign's
// daemon. Pure, with no Node imports, so the web tests load it; vite-od.ts applies it.
//
// The rules (docs/handoff/real-app.md, "OD-B5"):
// - Reads of the ported groups (health, agents, projects, files, previews, conversations, runs) and
//   preview renewal go to Rust. Every change stays with the daemon: one writer for the records and
//   the files. Runs are started, streamed while they work, stopped and steered by the daemon alone,
//   except with OD-B9's SPEKIN_ENGINE_RUNS=rust (od-app/run-starts.ts): then Rust starts the runs it
//   writes at parity, and a stop (POST .../cancel) or, since OD-B13, a steer (POST .../steer) is
//   offered to Rust first, which takes only its own.
// - OD-B8: a run is Rust's only once it has been over long enough that the daemon too reads it back
//   from its folder (Rust says so); until then the daemon's memory knows more than the disk.
// - Conversations moved in OD-B7. A run's turns are written by the daemon into the same database, so
//   Rust reads them as they land; a conversation the engine answers with more is left to it.
// - Agents moved in OD-B6, when Rust began asking each CLI for its models as the daemon does. Only
//   the list is a read: its actions (sign-in launch, companion install) stay with the daemon.
// - A project's calls go to Rust only when Rust says it serves that project (and preview scope).
// - Anything the two servers could answer differently stays with the daemon, as does anything
//   not from the app's own origin: the daemon applies its own origin rule to it.

export type EngineRoutes = 'daemon' | 'rust';

// `npm run app` always sets the switch, and its default (tools/app/lib.mjs) is "rust". A web server
// started without it leaves everything with the daemon.

export function engineRoutes(value: string | undefined): EngineRoutes {
  if (!value || value === 'daemon') return 'daemon';
  if (value === 'rust') return 'rust';
  throw new Error('SPEKIN_ENGINE_ROUTES must be "daemon" or "rust", not "' + value + '"');
}

export type RouteRequest = { method: string; url: string; headers: Record<string, unknown> };
/** A call Rust may answer: the URL to send it, and what to ask Rust first. */
export type Candidate = { url: string; project?: string; scope?: string; conversation?: string; run?: { id: string; view: 'status' | 'events' | 'cancel' | 'steer' }; runs?: string };

const header = (r: RouteRequest, name: string) => {
  const value = r.headers[name];
  return typeof value === 'string' ? value : '';
};

const decoded = (part: string) => {
  try {
    return decodeURIComponent(part);
  } catch {
    return null;
  }
};

/** A path part both servers read the same way: not empty, not a step up or down, decodable. */
const plain = (part: string) => {
  const text = decoded(part);
  return text !== null && text !== '' && text !== '.' && text !== '..';
};

/** A project's powered preview runs on od-<hash>.localhost; the daemon refuses it other routes. */
const fromPoweredPreview = (r: RouteRequest) => /^[a-z]+:\/\/od-[^/:]*\.localhost(:|\/|$)/i.test(header(r, 'referer'));

/** Cloud workspaces are not ported: the daemon checks membership and rewrites page addresses. */
const forAWorkspace = (r: RouteRequest, query: URLSearchParams) =>
  query.has('workspaceId') || query.has('workspaceMemberId') || Object.keys(r.headers).some((h) => h.startsWith('x-od-workspace'));

/** OD-B9: with `runs: 'rust'` (SPEKIN_ENGINE_RUNS=rust) a run's stop may go to Rust too, for a run Rust started. */
export function rustCandidate(r: RouteRequest, o: { runs?: 'daemon' | 'rust' } = {}): Candidate | null {
  const { method } = r;
  if (method !== 'GET' && method !== 'HEAD' && method !== 'POST') return null;
  const read = method !== 'POST';
  const mark = r.url.indexOf('?');
  const path = mark < 0 ? r.url : r.url.slice(0, mark);
  const query = new URLSearchParams(mark < 0 ? '' : r.url.slice(mark + 1));
  // A bridged page's own <base> is written without the proxy's /od.
  const bare = path.startsWith('/api/projects/');
  if (!bare && !path.startsWith('/od/api/')) return null;
  const parts = path.slice(bare ? '/api/'.length : '/od/api/'.length).split('/');
  if (!parts.every(plain)) return null;
  const [group, id, kind, ...rest] = parts;
  const preview = group === 'projects' && kind === 'preview' && rest.length >= 2;
  if (bare && !preview) return null;
  if (forAWorkspace(r, query) || fromPoweredPreview(r)) return null;
  if ([...query.keys()].some((key) => key.startsWith('odPreviewBridge['))) return null;
  // A sandboxed preview frame has the origin "null" and may read under a preview scope only.
  const origin = header(r, 'origin');
  if (origin && origin !== 'http://' + header(r, 'host') && !(origin === 'null' && preview && read)) return null;

  const url = bare ? '/od' + r.url : r.url;
  if (group === 'runs') return method === 'GET' ? runRead(url, parts, query) : o.runs === 'rust' ? runControl(url, parts) : null;
  if (parts.length === 1) return method === 'GET' && (group === 'health' || group === 'agents') ? { url } : null;
  if (group !== 'projects' || id === undefined) return null;
  const project = decoded(id) as string;
  if (preview) {
    const [scope, ...file] = rest as [string, ...string[]];
    const renew = method === 'POST' && file.length === 1 && file[0] === 'renew';
    return read || renew ? { url, project, scope: decoded(scope) as string } : null;
  }
  const found = { url, project };
  if (kind === 'raw') return read && rest.length > 0 ? found : null;
  if (method !== 'GET') return null;
  if (kind === undefined) return found;
  if (kind === 'conversations') {
    if (rest.length === 0) return found;
    const [conversation, part, , cards] = rest;
    const messagesOrComments = rest.length === 2 && (part === 'messages' || part === 'comments');
    const messageCards = rest.length === 4 && part === 'messages' && cards === 'artifacts';
    return messagesOrComments || messageCards ? { ...found, conversation: decoded(conversation as string) as string } : null;
  }
  if (rest.length === 0) return ['workspace-scope', 'tabs', 'files', 'folders', 'search', 'preview-url'].includes(kind) ? found : null;
  if (kind !== 'files') return null;
  // files/<name>/preview is the engine's document preview.
  if (rest.length === 2 && rest[1] === 'preview') return null;
  // Listing a file's versions makes its first one unless bootstrap=0 says not to.
  if (rest.length >= 2 && rest[rest.length - 1] === 'versions' && query.get('bootstrap') !== '0') return null;
  return found;
}

/** The run list's own filters. Anything else in the query is the daemon's. */
const RUN_FILTERS = ['projectId', 'conversationId', 'status'];

/** OD-B8: a project's run list, a run's status and its event replay. Starting, stopping and the rest
 * of a run are the daemon's. */
function runRead(url: string, parts: string[], query: URLSearchParams): Candidate | null {
  const [, id, kind, ...rest] = parts;
  if (id === undefined) {
    const keys = [...query.keys()];
    const filters = keys.every((key) => RUN_FILTERS.includes(key)) && new Set(keys).size === keys.length;
    // Without a project the daemon lists what it holds in memory, which only it knows.
    return filters && query.get('projectId') ? { url, runs: query.toString() } : null;
  }
  // The engine's other words in this place, and a part that decodes to a path.
  const run = decoded(id) as string;
  if (rest.length > 0 || run === 'active-count' || run === 'by-plugin-workflow' || /[/\\]/.test(run)) return null;
  if (kind === undefined) return { url, run: { id: run, view: 'status' } };
  return kind === 'events' ? { url, run: { id: run, view: 'events' } } : null;
}

/** OD-B9: POST /od/api/runs/<id>/cancel, and (OD-B13) .../steer, for a run Rust started (Rust says which). */
function runControl(url: string, parts: string[]): Candidate | null {
  const [, id, kind, ...rest] = parts;
  if (id === undefined || (kind !== 'cancel' && kind !== 'steer') || rest.length > 0) return null;
  const run = decoded(id) as string;
  return /[/\\]/.test(run) ? null : { url, run: { id: run, view: kind } };
}

export type RouteDeps = { api: string; fetch: (url: string) => Promise<{ ok: boolean; json: () => Promise<unknown> }> };

/** What to ask Rust before a call goes to it; null when nothing needs asking. */
function servedQuestion({ project, scope, conversation, run, runs }: Candidate): string | null {
  if (run) return 'served-run?id=' + encodeURIComponent(run.id) + '&view=' + run.view;
  if (runs !== undefined) return 'served-runs?' + runs;
  if (project === undefined) return null;
  const preview = scope === undefined ? '' : '&scope=' + encodeURIComponent(scope);
  const talk = conversation === undefined ? '' : '&conversation=' + encodeURIComponent(conversation);
  return 'served?project=' + encodeURIComponent(project) + preview + talk;
}

/** The URL to send Rust, or null for the daemon. Asking Rust about a project fails to the daemon. */
export async function rustUrl(r: RouteRequest, d: RouteDeps, o: { runs?: 'daemon' | 'rust' } = {}): Promise<string | null> {
  const candidate = rustCandidate(r, o);
  if (!candidate) return null;
  const question = servedQuestion(candidate);
  if (question === null) return candidate.url;
  try {
    const answer = await d.fetch(d.api + '/od/api/spekin/' + question);
    if (!answer.ok) return null;
    const body = (await answer.json()) as { served?: unknown } | null;
    return body?.served === true ? candidate.url : null;
  } catch {
    return null;
  }
}
