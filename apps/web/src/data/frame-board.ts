// Item 103: the design board's groups, a frame captured from the screen, and a read-only share.

export type FrameGroup = { id: string; name: string; collapsed: boolean; paths: string[]; x: number; y: number };
export type DesignBoard = { groups: FrameGroup[]; shares: { token: string }[]; pending: string[] };

const API = '/api/projects/';

async function send(path: string, body?: unknown): Promise<Response> {
  return fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

export async function loadBoard(projectId: string): Promise<DesignBoard | null> {
  const r = await send(API + encodeURIComponent(projectId) + '/frames/board').catch(() => null);
  if (!r?.ok) return null;
  const board = (await r.json()) as DesignBoard;
  return { groups: board.groups ?? [], shares: board.shares ?? [], pending: board.pending ?? [] };
}

export async function groupFrames(projectId: string, paths: string[]): Promise<FrameGroup | null> {
  const r = await send(API + encodeURIComponent(projectId) + '/frames/board/groups', { paths });
  return r.ok ? ((await r.json()) as FrameGroup) : null;
}

export async function renameGroup(projectId: string, id: string, name: string): Promise<boolean> {
  const r = await send(API + encodeURIComponent(projectId) + '/frames/board/groups/' + encodeURIComponent(id) + '/rename', { name });
  return r.ok || r.status === 204;
}

export async function collapseGroup(projectId: string, id: string, collapsed: boolean): Promise<boolean> {
  const r = await send(API + encodeURIComponent(projectId) + '/frames/board/groups/' + encodeURIComponent(id) + '/collapse', { collapsed });
  return r.ok || r.status === 204;
}

export async function moveGroup(projectId: string, id: string, dx: number, dy: number): Promise<FrameGroup | null> {
  const r = await send(API + encodeURIComponent(projectId) + '/frames/board/groups/' + encodeURIComponent(id) + '/move', { dx, dy });
  return r.ok ? ((await r.json()) as FrameGroup) : null;
}

/** Wrap the live viewport's page and store it, then remember it for the next design run. */
export async function captureViewport(
  projectId: string,
  title: string,
  html: string,
  writeFile: (name: string, content: string) => Promise<void>,
): Promise<string | null> {
  const r = await send(API + encodeURIComponent(projectId) + '/frames/board/capture', {
    title,
    html,
    width: window.innerWidth,
    height: window.innerHeight,
  });
  if (!r.ok) return null;
  const made = (await r.json()) as { path: string; html: string };
  await writeFile(made.path, made.html);
  const kept = await send(API + encodeURIComponent(projectId) + '/frames/board/captured', { path: made.path });
  if (!kept.ok) return null;
  queueContext('Frames captured from the screen. Include them in this run:\n- ' + made.path + '\n');
  return made.path;
}

/** Parse and store a yravgCapture `<web-capture>` JSON block as a design frame, then queue it for the next run. */
export async function intakeWebCapture(
  projectId: string,
  raw: string,
  writeFile: (name: string, content: string) => Promise<void>,
  title?: string,
): Promise<{ path: string; itemsCount: number; labels: string[] } | null> {
  const r = await send(API + encodeURIComponent(projectId) + '/frames/board/web-capture', {
    raw,
    title: title?.trim() || null,
  });
  if (!r.ok) return null;
  const made = (await r.json()) as { path: string; html: string; items_count: number; labels: string[] };
  await writeFile(made.path, made.html);
  const kept = await send(API + encodeURIComponent(projectId) + '/frames/board/captured', { path: made.path });
  if (!kept.ok) return null;
  const summary = made.labels.length ? ` (${made.labels.slice(0, 4).join(', ')})` : '';
  queueContext('Web-capture frame imported via yravgCapture. Include it in this run:\n- ' + made.path + summary + '\n');
  return { path: made.path, itemsCount: made.items_count, labels: made.labels };
}

/** Store a drawn screenshot (PNG data URL) as a design frame and queue it for the next run. */
export async function captureDrawFrame(
  projectId: string,
  title: string,
  dataUrl: string,
  width: number,
  height: number,
  writeFile: (name: string, content: string) => Promise<void>,
): Promise<string | null> {
  const safeUrl = dataUrl.startsWith('data:image/png;base64,') ? dataUrl : '';
  if (!safeUrl) return null;
  const html = `<figure data-draw-capture="1"><img src="${safeUrl}" alt="${title.replace(/"/g, '')}" width="${Math.round(width)}" height="${Math.round(height)}" style="max-width:100%;height:auto;display:block" /></figure>`;
  return captureViewport(projectId, title, html, writeFile);
}

let queued = '';
export function queueContext(text: string) {
  queued = queued ? queued + text : text;
}
export function takeQueuedContext(): string {
  const text = queued;
  queued = '';
  return text;
}

export async function shareLink(projectId: string, scope: 'project' | 'frame', path?: string): Promise<string | null> {
  const r = await send(API + encodeURIComponent(projectId) + '/frames/board/share', { scope, path: path ?? null });
  if (!r.ok) return null;
  const body = (await r.json()) as { href: string };
  return body.href;
}

export async function openShare(token: string): Promise<{ project_id: string; frame: string | null; read_only: boolean } | null> {
  const r = await send('/api/share/' + encodeURIComponent(token));
  if (!r.ok) return null;
  return (await r.json()) as { project_id: string; frame: string | null; read_only: boolean };
}

/** Attach the share token so the server refuses every write from this view. */
export function installShareHeader(token: string): () => void {
  const orig = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!url.includes('/api/') && !url.includes('/od/')) return orig(input, init);
    const headers = new Headers(init?.headers);
    headers.set('x-spekin-share', token);
    return orig(input, { ...init, headers });
  };
  return () => {
    window.fetch = orig;
  };
}
