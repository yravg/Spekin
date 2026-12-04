// OD-B9: the switch SPEKIN_ENGINE_RUNS=daemon|rust (default daemon). With "rust" (it needs
// SPEKIN_ENGINE_ROUTES=rust too, which carries a run's status, events and cancel to the server that
// owns the run), a run start, POST /od/api/runs, is offered to Spekin's Rust server first. Rust takes
// only the turn it writes at parity with the daemon (the first turn of a plain project, agent claude;
// docs/handoff/real-app.md, OD-B9) and says so on POST /od/api/spekin/served-run-start; every other
// start goes to the daemon unchanged. The body has to be read to decide, so this module forwards the
// start itself rather than leaving it to the proxy. Pure, with no Node imports, so the web tests load it.

export type EngineRuns = 'daemon' | 'rust';

export function engineRuns(value: string | undefined): EngineRuns {
  if (!value || value === 'daemon') return 'daemon';
  if (value === 'rust') return 'rust';
  throw new Error('SPEKIN_ENGINE_RUNS must be "daemon" or "rust", not "' + value + '"');
}

/** A run start: POST /od/api/runs, nothing after it. The chat start (/od/api/chat) stays the daemon's. */
export function isRunStart(method: string, url: string): boolean {
  const mark = url.indexOf('?');
  const path = mark < 0 ? url : url.slice(0, mark);
  return method === 'POST' && path === '/od/api/runs';
}

type Answer = { ok: boolean; status: number; headers: { get: (name: string) => string | null }; text: () => Promise<string> };
export type StartDeps = {
  api: string;
  od: string;
  fetch: (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<Answer>;
};
export type StartRequest = { url: string; headers: Record<string, string>; body: string };
export type StartReply = { status: number; body: string; type: string; engine: 'rust' | 'daemon' };

// Headers the servers read (Origin check, client type, workspace context) go through; hop-by-hop ones do not.
const forwardHeaders = (h: Record<string, string>) =>
  Object.fromEntries(Object.entries(h).filter(([k]) => !['host', 'connection', 'content-length', 'accept-encoding', 'transfer-encoding'].includes(k.toLowerCase())));

/** Whether Rust takes this start; any doubt (no answer, an error) leaves it to the daemon. */
async function rustTakes(req: StartRequest, d: StartDeps): Promise<boolean> {
  try {
    const r = await d.fetch(d.api + '/od/api/spekin/served-run-start', { method: 'POST', headers: forwardHeaders(req.headers), body: req.body });
    if (!r.ok) return false;
    const answer = JSON.parse(await r.text()) as { served?: unknown } | null;
    return answer?.served === true;
  } catch {
    return false;
  }
}

/** Send the start to the server that takes it and hand back its answer as it is. */
export async function startRun(req: StartRequest, d: StartDeps): Promise<StartReply> {
  const rust = await rustTakes(req, d);
  const target = rust ? d.api + req.url : d.od + req.url.replace(/^\/od/, '');
  const r = await d.fetch(target, { method: 'POST', headers: forwardHeaders(req.headers), body: req.body });
  return { status: r.status, body: await r.text(), type: r.headers.get('content-type') ?? 'application/json; charset=utf-8', engine: rust ? 'rust' : 'daemon' };
}
