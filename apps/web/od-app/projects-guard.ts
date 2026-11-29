// OD-C12 (29 Nov 2026, raised by the engine-track lead): OpenDesign's own screens must respect Spekin's
// soft delete. OD-A2 keeps deletes in the Rust server (30-day restore, GET /api/projects marks them
// `deleted`) and never calls the daemon's DELETE, which is permanent. OpenDesign's mounted All projects
// screen would otherwise still list soft-deleted projects and delete them for good, so a later Restore in
// Spekin would fail. This guard sits in front of the /od proxy (live mode only) and, without editing
// OpenDesign's code:
//   - drops soft-deleted projects from both of OpenDesign's project lists (plain and per workspace);
//   - answers 404 when OpenDesign opens a soft-deleted project;
//   - turns OpenDesign's Delete into Spekin's soft delete (POST /api/projects/{id}/delete), first
//     registering a project the Rust server has not seen (POST /api/projects/{id}/init, name only);
//   - fails closed (503) when the Rust server cannot be read, never showing or destroying a project.
// Pure: the caller passes fetch and the two base URLs, so tests run without servers.

export type GuardRoute = 'list' | 'get' | 'delete' | 'share-state';
type Fetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; headers: { get(name: string): string | null }; text(): Promise<string> }>;
export type GuardDeps = { fetch: Fetch; api: string; od: string };
export type GuardRequest = { method: string; url: string; headers: Record<string, string> };
export type GuardReply = { status: number; body: string; type: string };

const LIST = /^\/od\/api\/projects$/;
const WORKSPACE_LIST = /^\/od\/api\/workspaces\/[^/]+\/projects$/;
const ONE = /^\/od\/api\/projects\/([^/]+)$/;
const SHARE_STATE = /^\/od\/api\/projects\/([^/]+)\/share-state$/;

/** Set by od-app/main.tsx on OpenDesign's own calls only; Spekin's S27 live client (data/live.ts) reads the
 * engine's full list, deleted projects included, to build Recently deleted, so it must never be guarded. */
export const SURFACE_HEADER = 'x-spekin-surface';
export const fromOdScreens = (headers: Record<string, string | string[] | undefined>) => headers[SURFACE_HEADER] === 'od';

/** Which guarded call this is, or null to let the /od proxy pass it through untouched. */
export function guardRoute(method: string, url: string): { route: GuardRoute; id?: string } | null {
  const path = url.split(/[?#]/)[0] ?? '';
  if (method === 'GET' && (LIST.test(path) || WORKSPACE_LIST.test(path))) return { route: 'list' };
  const share = method === 'GET' ? SHARE_STATE.exec(path) : null;
  if (share?.[1]) return { route: 'share-state', id: decodeURIComponent(share[1]) };
  const one = ONE.exec(path);
  if (!one?.[1]) return null;
  const id = decodeURIComponent(one[1]);
  if (method === 'GET') return { route: 'get', id };
  if (method === 'DELETE') return { route: 'delete', id };
  return null;
}

type LiveRow = { record?: { id?: string }; deleted?: boolean };
/** Ids the Rust server knows, and which of them sit in Recently deleted. */
export function liveIds(rows: unknown): { known: Set<string>; deleted: Set<string> } {
  const known = new Set<string>();
  const deleted = new Set<string>();
  for (const row of Array.isArray(rows) ? (rows as LiveRow[]) : []) {
    const id = row?.record?.id;
    if (typeof id !== 'string') continue;
    known.add(id);
    if (row.deleted === true) deleted.add(id);
  }
  return { known, deleted };
}

/** OpenDesign's list bodies are `{ projects: [...] }`; rows carry `id` (or `projectId` on workspace summaries). */
export function withoutDeleted(body: string, deleted: Set<string>): string {
  if (!deleted.size) return body;
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return body;
  }
  if (!json || typeof json !== 'object' || !Array.isArray((json as { projects?: unknown }).projects)) return body;
  const o = json as { projects: Array<Record<string, unknown>> };
  o.projects = o.projects.filter((p) => !deleted.has(String(p?.id ?? p?.projectId ?? '')));
  return JSON.stringify(o);
}

const reply = (status: number, value: unknown): GuardReply => ({ status, body: JSON.stringify(value), type: 'application/json; charset=utf-8' });
const fail = (status: number, code: string, message: string) => reply(status, { error: { code, message }, code, message });
// Headers the daemon reads (Origin check, workspace context) go through; hop-by-hop ones do not.
const forwardHeaders = (h: Record<string, string>) => Object.fromEntries(Object.entries(h).filter(([k]) => !['host', 'connection', 'content-length', 'accept-encoding', SURFACE_HEADER].includes(k.toLowerCase())));

async function readLive(d: GuardDeps) {
  const r = await d.fetch(d.api + '/api/projects');
  if (!r.ok) throw new Error('spekin projects ' + r.status);
  return liveIds(JSON.parse(await r.text()));
}

/** Handles a guarded call; null means "not guarded, pass it on". */
export async function guard(req: GuardRequest, d: GuardDeps): Promise<GuardReply | null> {
  const hit = guardRoute(req.method, req.url);
  if (!hit) return null;
  if (hit.route === 'share-state') return shareState(req, d, hit.id ?? '');
  let live: { known: Set<string>; deleted: Set<string> };
  try {
    live = await readLive(d);
  } catch {
    return fail(503, 'spekin_projects_unavailable', 'Spekin cannot read its project list right now, so projects are not shown or deleted. Try again in a moment.');
  }
  if (hit.route === 'get') return hit.id && live.deleted.has(hit.id) ? fail(404, 'project_deleted', 'This project is in Recently deleted. Restore it from Spekin\'s Projects page.') : null;
  if (hit.route === 'list') {
    const r = await d.fetch(d.od + req.url.replace(/^\/od/, ''), { headers: forwardHeaders(req.headers) });
    const body = await r.text();
    return { status: r.status, body: r.ok ? withoutDeleted(body, live.deleted) : body, type: r.headers.get('content-type') ?? 'application/json; charset=utf-8' };
  }
  const id = hit.id ?? '';
  const path = '/api/projects/' + encodeURIComponent(id);
  if (live.deleted.has(id)) return reply(200, { ok: true });
  if (!live.known.has(id)) {
    // A project made in OpenDesign's own screens: register it first so the delete can be restored.
    const got = await d.fetch(d.od + path, { headers: forwardHeaders(req.headers) });
    if (!got.ok) return fail(got.status === 404 ? 404 : 502, 'project_not_found', 'The engine does not know this project.');
    const name = String((JSON.parse(await got.text()) as { project?: { name?: unknown } }).project?.name ?? id);
    const init = await d.fetch(d.api + path + '/init', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
    if (!init.ok) return fail(init.status, 'spekin_init_failed', 'Spekin could not take this project in, so it was not deleted.');
  }
  // Spekin's API takes POST only as JSON (crates/spekin-server/src/hardening.rs), as its own client sends it.
  const del = await d.fetch(d.api + path + '/delete', { method: 'POST', headers: { 'content-type': 'application/json' } });
  if (!del.ok) return fail(del.status, 'spekin_delete_failed', 'Spekin could not move this project to Recently deleted, so nothing was deleted.');
  return reply(200, { ok: true });
}

/**
 * OD-C13 (30 Nov 2026, found by the OD-B2 worker): OpenDesign's Delete dialog first reads the project's
 * public-share history (GET /api/projects/{id}/share-state) and keeps Delete disabled when that read fails.
 * With no cloud sign-in the engine answers 409 WORKSPACE_IDENTITY_REQUIRED, so Delete could never be
 * confirmed. Spekin cannot publish public links yet (Share to community is OD-C8 phase 2), and its delete
 * is a soft delete that keeps the engine project, so no link can break. For exactly that answer the guard
 * reports "never shared"; every other answer passes through unchanged. Set SPEKIN_CAN_SHARE to true when
 * OD-C8 phase 2 adds sharing.
 */
export const SPEKIN_CAN_SHARE = false;
export const neverShared = (projectId: string) => ({ projectId, bindingExists: false, hasEverShared: false, publications: [] as never[] });
async function shareState(req: GuardRequest, d: GuardDeps, id: string): Promise<GuardReply> {
  const r = await d.fetch(d.od + req.url.replace(/^\/od/, ''), { headers: forwardHeaders(req.headers) });
  const body = await r.text();
  if (r.status === 409 && !SPEKIN_CAN_SHARE) {
    let code = '';
    try {
      code = String((JSON.parse(body) as { error?: unknown }).error ?? '');
    } catch {
      code = '';
    }
    if (code === 'WORKSPACE_IDENTITY_REQUIRED') return reply(200, neverShared(id));
  }
  return { status: r.status, body, type: r.headers.get('content-type') ?? 'application/json; charset=utf-8' };
}
