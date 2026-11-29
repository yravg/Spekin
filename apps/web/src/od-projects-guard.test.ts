// OD-C12: OpenDesign's mounted screens respect Spekin's soft delete (od-app/projects-guard.ts).
import { describe, expect, it } from 'vitest';
import { fromOdScreens, guard, guardRoute, liveIds, neverShared, withoutDeleted, type GuardDeps } from '../od-app/projects-guard';

const API = 'http://api';
const OD = 'http://od';
type Call = { url: string; method: string; body?: string };
function deps(routes: Record<string, [number, unknown]>): GuardDeps & { calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    api: API,
    od: OD,
    fetch: async (url, init) => {
      const method = init?.method ?? 'GET';
      calls.push({ url, method, body: init?.body });
      const hit = routes[method + ' ' + url];
      if (!hit) throw new Error('unexpected ' + method + ' ' + url);
      const [status, value] = hit;
      return { ok: status < 400, status, headers: { get: () => 'application/json' }, text: async () => JSON.stringify(value) };
    },
  };
}
const LIVE = [
  { record: { id: 'p-live' }, deleted: false },
  { record: { id: 'p-gone' }, deleted: true },
];
const req = (method: string, url: string) => ({ method, url, headers: { origin: 'http://127.0.0.1:5173', host: '127.0.0.1:5173' } });

describe('who is guarded', () => {
  it("only OpenDesign's screens (tagged by od-app/main.tsx); Spekin's S27 client must still see deleted projects", () => {
    expect(fromOdScreens({ 'x-spekin-surface': 'od' })).toBe(true);
    expect(fromOdScreens({})).toBe(false);
    expect(fromOdScreens({ 'x-spekin-surface': 'spekin' })).toBe(false);
  });
});

describe('which calls are guarded', () => {
  it('takes both project lists, opening one project and deleting one', () => {
    expect(guardRoute('GET', '/od/api/projects')).toEqual({ route: 'list' });
    expect(guardRoute('GET', '/od/api/workspaces/w1/projects?view=all')).toEqual({ route: 'list' });
    expect(guardRoute('GET', '/od/api/projects/a%20b')).toEqual({ route: 'get', id: 'a b' });
    expect(guardRoute('DELETE', '/od/api/projects/p1')).toEqual({ route: 'delete', id: 'p1' });
  });
  it('leaves everything else to the proxy', () => {
    for (const [m, u] of [['POST', '/od/api/projects'], ['GET', '/od/api/projects/p1/files'], ['DELETE', '/od/api/projects/p1/folders'], ['GET', '/api/projects'], ['PATCH', '/od/api/projects/p1']] as const) expect(guardRoute(m, u), m + ' ' + u).toBeNull();
  });
});

describe('lists', () => {
  it('reads known and deleted ids from the Rust list', () => {
    const { known, deleted } = liveIds(LIVE);
    expect([...known]).toEqual(['p-live', 'p-gone']);
    expect([...deleted]).toEqual(['p-gone']);
    expect(liveIds({ not: 'a list' }).known.size).toBe(0);
  });
  it('drops soft-deleted projects by id or projectId, and keeps other fields', () => {
    const body = JSON.stringify({ projects: [{ id: 'p-live' }, { id: 'p-gone' }, { projectId: 'p-gone' }], next: 'c1' });
    expect(JSON.parse(withoutDeleted(body, new Set(['p-gone'])))).toEqual({ projects: [{ id: 'p-live' }], next: 'c1' });
    expect(withoutDeleted('not json', new Set(['x']))).toBe('not json');
  });
  it("filters the daemon's answer", async () => {
    const d = deps({ ['GET ' + API + '/api/projects']: [200, LIVE], ['GET ' + OD + '/api/projects']: [200, { projects: [{ id: 'p-live' }, { id: 'p-gone' }, { id: 'p-od-only' }] }] });
    const r = await guard(req('GET', '/od/api/projects'), d);
    expect(r?.status).toBe(200);
    expect(JSON.parse(r?.body ?? '{}').projects.map((p: { id: string }) => p.id)).toEqual(['p-live', 'p-od-only']);
  });
});

describe('open and delete', () => {
  it('answers 404 for a soft-deleted project and passes others on', async () => {
    const d = deps({ ['GET ' + API + '/api/projects']: [200, LIVE] });
    expect((await guard(req('GET', '/od/api/projects/p-gone'), d))?.status).toBe(404);
    expect(await guard(req('GET', '/od/api/projects/p-live'), d)).toBeNull();
  });
  it("routes Delete to Spekin's soft delete, never the daemon's", async () => {
    const d = deps({ ['GET ' + API + '/api/projects']: [200, LIVE], ['POST ' + API + '/api/projects/p-live/delete']: [200, {}] });
    const r = await guard(req('DELETE', '/od/api/projects/p-live'), d);
    expect(r?.status).toBe(200);
    expect(d.calls.some((c) => c.method === 'DELETE')).toBe(false);
  });
  it('registers a project made in OpenDesign first, so it can be restored', async () => {
    const d = deps({
      ['GET ' + API + '/api/projects']: [200, LIVE],
      ['GET ' + OD + '/api/projects/p-od-only']: [200, { project: { id: 'p-od-only', name: 'Pelita Clinic' } }],
      ['POST ' + API + '/api/projects/p-od-only/init']: [200, {}],
      ['POST ' + API + '/api/projects/p-od-only/delete']: [200, {}],
    });
    expect((await guard(req('DELETE', '/od/api/projects/p-od-only'), d))?.status).toBe(200);
    expect(d.calls.map((c) => c.method + ' ' + c.url.replace(/^http:\/\/\w+/, ''))).toEqual(['GET /api/projects', 'GET /api/projects/p-od-only', 'POST /api/projects/p-od-only/init', 'POST /api/projects/p-od-only/delete']);
    expect(JSON.parse(d.calls[2]?.body ?? '{}')).toEqual({ name: 'Pelita Clinic' });
  });
  it('deletes nothing when Spekin refuses', async () => {
    const d = deps({ ['GET ' + API + '/api/projects']: [200, LIVE], ['POST ' + API + '/api/projects/p-live/delete']: [409, {}] });
    expect((await guard(req('DELETE', '/od/api/projects/p-live'), d))?.status).toBe(409);
    expect(d.calls.some((c) => c.method === 'DELETE')).toBe(false);
  });
  it('fails closed when the Rust list cannot be read', async () => {
    const d = deps({ ['GET ' + API + '/api/projects']: [500, {}] });
    for (const [m, u] of [['GET', '/od/api/projects'], ['DELETE', '/od/api/projects/p-live'], ['GET', '/od/api/projects/p-live']] as const) expect((await guard(req(m, u), d))?.status, m + ' ' + u).toBe(503);
    expect(d.calls.every((c) => c.url.startsWith(API))).toBe(true);
  });
});

describe("OD-C13: the Delete dialog's share check", () => {
  const url = '/od/api/projects/p-live/share-state';
  it('is guarded as its own route', () => {
    expect(guardRoute('GET', url)).toEqual({ route: 'share-state', id: 'p-live' });
    expect(guardRoute('POST', url)).toBeNull();
  });
  it('answers "never shared" when the engine needs a cloud sign-in', async () => {
    const d = deps({ ['GET ' + OD + '/api/projects/p-live/share-state']: [409, { error: 'WORKSPACE_IDENTITY_REQUIRED', message: 'sign in' }] });
    const r = await guard(req('GET', url), d);
    expect(r?.status).toBe(200);
    expect(JSON.parse(r?.body ?? '{}')).toEqual(neverShared('p-live'));
    // The same shape OpenDesign's isProjectShareHistory() accepts.
    expect(neverShared('p-live')).toMatchObject({ projectId: 'p-live', hasEverShared: false, bindingExists: false, publications: [] });
  });
  it('passes every other answer through unchanged, and does not read the Rust list', async () => {
    for (const [status, body] of [[200, { projectId: 'p-live', hasEverShared: true, bindingExists: true, publications: [] }], [409, { error: 'OTHER' }], [503, { error: 'SHARE_STATE_UNAVAILABLE' }]] as const) {
      const d = deps({ ['GET ' + OD + '/api/projects/p-live/share-state']: [status, body] });
      const r = await guard(req('GET', url), d);
      expect(r?.status).toBe(status);
      expect(JSON.parse(r?.body ?? '{}')).toEqual(body);
      expect(d.calls.map((c) => c.url)).toEqual([OD + '/api/projects/p-live/share-state']);
    }
  });
});
