// The engine's run, stream, stop, conversation and file routes (card OD-A3), as OpenDesign's own web
// app calls them (vendor/open-design apps/web/src/providers/daemon.ts, sse.ts and registry.ts).
// Sample mode never calls them.
import { createOdCall, OD_BASE, OdError, odFailure, type Fetch } from './od';
import type { OdConversation, OdFile, OdMessage, OdRun, OdRunCreated, OdRunRequest } from './od-types';

export type { OdCommentAttachment, OdConversation, OdFile, OdMessage, OdRun, OdRunCreated, OdRunRequest, OdRunStatus, OdStoredEvent, OdStrategyTask } from './od-types';

/** One server-sent event of a run: `start`, `agent`, `stdout`, `stderr`, `error`, `end`, and others. */
export interface OdRunEvent {
  id?: string;
  event: string;
  data: Record<string, unknown>;
}

/** One version the engine keeps of a file: a draft revision of a frame. */
export interface OdFileVersion {
  id: string;
  version: number;
  current?: boolean;
  /** Who wrote it: "ai", "manual" or "restore". */
  source?: string;
  /** Milliseconds. */
  createdAt?: number;
}

export interface OdRunClient {
  conversations(projectId: string): Promise<OdConversation[]>;
  createConversation(projectId: string): Promise<OdConversation>;
  messages(projectId: string, conversationId: string): Promise<OdMessage[]>;
  startRun(request: OdRunRequest): Promise<OdRunCreated>;
  run(runId: string): Promise<OdRun>;
  /** The project's runs that have not ended. */
  activeRuns(projectId: string): Promise<OdRun[]>;
  cancelRun(runId: string): Promise<void>;
  /** Reads one connection to the run's event stream until it closes. */
  runEvents(runId: string, onEvent: (event: OdRunEvent) => void, options?: { after?: string; signal?: AbortSignal }): Promise<void>;
  files(projectId: string): Promise<OdFile[]>;
  /** The current version number of a file, or null when the engine keeps none. */
  fileRevision(projectId: string, name: string): Promise<number | null>;
  /**
   * Asks the engine to keep an HTML file as it is on disk and resolves its version number. Records
   * nothing when the current version already holds that text. The engine does this itself only for
   * a run that succeeded.
   */
  keepFileVersion(projectId: string, name: string): Promise<number>;
  fileText(projectId: string, name: string): Promise<string>;
  /** The versions the engine keeps of an HTML file, oldest first; none are made by asking. */
  fileVersions(projectId: string, name: string): Promise<OdFileVersion[]>;
  versionText(projectId: string, name: string, versionId: string): Promise<string>;
  /** Writes an older version back over the file, as a new version; resolves that version's number. */
  restoreVersion(projectId: string, name: string, versionId: string): Promise<number>;
  /** Writes a file of the project, replacing what is there. */
  writeFile(projectId: string, name: string, content: string): Promise<void>;
  /**
   * A page with the engine's own element selection bridge, to put in a sandboxed frame's srcdoc. Its
   * relative files load from the engine's preview scope.
   */
  pickablePage(projectId: string, name: string): Promise<string>;
  /** An address for a sandboxed preview of one file, with its relative assets. */
  previewUrl(projectId: string, name: string): Promise<{ src: string; expiresAt: number }>;
  /** The agent saved in the engine's settings; OpenDesign's own Settings writes the same one. */
  agentChoice(): Promise<string | null>;
  chooseAgent(agentId: string): Promise<void>;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const STATUSES = ['queued', 'running', 'succeeded', 'failed', 'canceled'];

const isConversation = (v: unknown): v is OdConversation => isObject(v) && typeof v.id === 'string' && typeof v.updatedAt === 'number';
const isMessage = (v: unknown): v is OdMessage =>
  isObject(v) && typeof v.id === 'string' && (v.role === 'user' || v.role === 'assistant') && typeof v.content === 'string';
const isRun = (v: unknown): v is OdRun => isObject(v) && typeof v.id === 'string' && STATUSES.includes(v.status as string);
const isFile = (v: unknown): v is OdFile =>
  isObject(v) && typeof v.name === 'string' && typeof v.kind === 'string' && typeof v.size === 'number' && typeof v.mtime === 'number';

type Version = { id?: string; version: number; current?: boolean };
const isVersion = (v: unknown): v is Version => isObject(v) && typeof v.version === 'number';
const isFileVersion = (v: unknown): v is OdFileVersion => isVersion(v) && typeof v.id === 'string';
/** The version the engine marks current, else the highest. */
const currentOf = (versions: Version[]) => versions.find((v) => v.current) ?? [...versions].sort((a, b) => b.version - a.version)[0];
/** The text reader drops a byte order mark; a kept version still has it. */
const unmarked = (text: string) => text.replace(/^\uFEFF/, '');

/** One server-sent event frame; null for a comment, an empty frame or data that is not a JSON object. */
export function parseSseFrame(frame: string): OdRunEvent | null {
  let event = 'message';
  let id: string | undefined;
  const data: string[] = [];
  for (const line of frame.split('\n').map((l) => l.replace(/\r$/, ''))) {
    if (line.startsWith('event: ')) event = line.slice(7).trim();
    else if (line.startsWith('id: ')) id = line.slice(4).trim();
    else if (line.startsWith('data: ')) data.push(line.slice(6));
  }
  if (!data.length) return null;
  try {
    const parsed: unknown = JSON.parse(data.join('\n'));
    return isObject(parsed) ? { event, data: parsed, ...(id ? { id } : {}) } : null;
  } catch {
    return null;
  }
}

const segments = (name: string) => name.split('/').map(encodeURIComponent).join('/');

/** Where the app reads a project file as stored, for an <img> of an uploaded image (finding 14). */
export const odRawUrl = (projectId: string, name: string, mtime: number, base: string = OD_BASE) =>
  base + '/api/projects/' + encodeURIComponent(projectId) + '/raw/' + segments(name) + '?v=' + Math.round(mtime);

export function createOdRunClient(fetchImpl: Fetch = (url, init) => fetch(url, init), base: string = OD_BASE): OdRunClient {
  const call = createOdCall(fetchImpl, base);
  const project = (id: string) => '/api/projects/' + encodeURIComponent(id);
  const invalid = (path: string) => new OdError('invalid', 'unexpected answer from ' + base + path);
  async function list<T>(path: string, key: string, is: (v: unknown) => v is T): Promise<T[]> {
    const body = await call(path);
    const items = isObject(body) ? body[key] : undefined;
    if (!Array.isArray(items) || !items.every(is)) throw invalid(path);
    return items;
  }
  const versionsPath = (id: string, name: string) => project(id) + '/files/' + segments(name) + '/versions';
  const versionsOf = (id: string, name: string) => list(versionsPath(id, name) + '?bootstrap=0', 'versions', isVersion);
  /** The text a raw file route answers, never a cached one. */
  async function rawText(path: string): Promise<string> {
    let res: Response;
    let text: string;
    try {
      res = await fetchImpl(base + path, { cache: 'no-store', signal: AbortSignal.timeout(30_000) });
      text = await res.text();
    } catch (error) {
      throw new OdError('down', error instanceof Error ? error.message : String(error));
    }
    if (!res.ok) throw odFailure(res.status, text);
    return text;
  }
  const client: OdRunClient = {
    conversations: (id) => list(project(id) + '/conversations', 'conversations', isConversation),
    async createConversation(id) {
      const path = project(id) + '/conversations';
      const body = await call(path, { method: 'POST', body: { sessionMode: 'design' } });
      if (!isObject(body) || !isConversation(body.conversation)) throw invalid(path);
      return body.conversation;
    },
    messages: (id, conversationId) => list(project(id) + '/conversations/' + encodeURIComponent(conversationId) + '/messages', 'messages', isMessage),
    async startRun(request) {
      const body = await call('/api/runs', { method: 'POST', body: request });
      if (!isObject(body) || typeof body.runId !== 'string') throw invalid('/api/runs');
      return body as unknown as OdRunCreated;
    },
    async run(runId) {
      const path = '/api/runs/' + encodeURIComponent(runId);
      const body = await call(path);
      if (!isRun(body)) throw invalid(path);
      return body;
    },
    activeRuns: (id) => list('/api/runs?projectId=' + encodeURIComponent(id) + '&status=active', 'runs', isRun),
    async cancelRun(runId) {
      await call('/api/runs/' + encodeURIComponent(runId) + '/cancel', { method: 'POST', body: {} });
    },
    async runEvents(runId, onEvent, options = {}) {
      const query = options.after ? '?after=' + encodeURIComponent(options.after) : '';
      const url = base + '/api/runs/' + encodeURIComponent(runId) + '/events' + query;
      let res: Response;
      try {
        // No timeout: the stream stays open for as long as the run does.
        res = await fetchImpl(url, { headers: { Accept: 'text/event-stream' }, ...(options.signal ? { signal: options.signal } : {}) });
        if (!res.ok) throw odFailure(res.status, await res.text());
        const reader = res.body?.getReader();
        if (!reader) throw new OdError('invalid', 'the engine sent no event stream');
        const decoder = new TextDecoder();
        let buffer = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split(/\r?\n\r?\n/);
          buffer = frames.pop() ?? '';
          for (const frame of frames) {
            const event = parseSseFrame(frame);
            if (event) onEvent(event);
          }
        }
      } catch (error) {
        if (error instanceof OdError) throw error;
        throw new OdError('down', error instanceof Error ? error.message : String(error));
      }
    },
    files: (id) => list(project(id) + '/files', 'files', isFile),
    async fileRevision(id, name) {
      return currentOf(await versionsOf(id, name))?.version ?? null;
    },
    async keepFileVersion(id, name) {
      const path = versionsPath(id, name);
      const current = currentOf(await versionsOf(id, name));
      if (current?.id) {
        const [disk, kept] = await Promise.all([client.fileText(id, name), call(path + '/' + encodeURIComponent(current.id))]);
        if (isObject(kept) && typeof kept.content === 'string' && unmarked(kept.content) === unmarked(disk)) return current.version;
      }
      // "ai": the agent wrote it, as the engine marks a successful run's versions.
      const made = await call(path, { method: 'POST', body: { source: 'ai' } });
      if (!isObject(made) || !isVersion(made.version)) throw invalid(path);
      return made.version.version;
    },
    async fileVersions(id, name) {
      const versions = await list(versionsPath(id, name) + '?bootstrap=0', 'versions', isFileVersion);
      return [...versions].sort((a, b) => a.version - b.version);
    },
    async versionText(id, name, versionId) {
      const path = versionsPath(id, name) + '/' + encodeURIComponent(versionId);
      const body = await call(path);
      if (!isObject(body) || typeof body.content !== 'string') throw invalid(path);
      return body.content;
    },
    async restoreVersion(id, name, versionId) {
      const path = versionsPath(id, name) + '/' + encodeURIComponent(versionId) + '/restore';
      const body = await call(path, { method: 'POST', body: {} });
      if (!isObject(body) || !isVersion(body.version)) throw invalid(path);
      return body.version.version;
    },
    async writeFile(id, name, content) {
      const path = project(id) + '/files';
      const body = await call(path, { method: 'POST', body: { name, content } });
      if (!isObject(body) || !isObject(body.file)) throw invalid(path);
    },
    fileText: (id, name) => rawText(project(id) + '/raw/' + segments(name)),
    async pickablePage(id, name) {
      const html = await rawText(project(id) + '/raw/' + segments(name) + '?odPreviewBridge=selection&spkPageSize=1');
      if (!html.includes('data-od-url-selection-bridge')) throw new OdError('invalid', name + ' cannot be picked from: the engine added no selection script, as for a very large page');
      // The engine writes its base without our proxy's prefix; "/api" alone is Spekin's own server.
      return html.replace(/(<base href=")(\/api\/projects\/)/, '$1' + base + '$2');
    },
    async previewUrl(id, name) {
      const path = project(id) + '/preview-url?' + new URLSearchParams({ file: name }).toString();
      const body = await call(path);
      // Only an address inside this project's own preview scope is ever put in a frame.
      if (!isObject(body) || typeof body.url !== 'string' || !body.url.startsWith(project(id) + '/preview/') || body.url.includes('..')) throw invalid(path);
      return { src: base + body.url, expiresAt: typeof body.expiresAt === 'number' ? body.expiresAt : 0 };
    },
    async agentChoice() {
      const body = await call('/api/app-config');
      if (!isObject(body) || !isObject(body.config)) throw invalid('/api/app-config');
      return typeof body.config.agentId === 'string' && body.config.agentId ? body.config.agentId : null;
    },
    async chooseAgent(agentId) {
      await call('/api/app-config', { method: 'PUT', body: { agentId } });
    },
  };
  return client;
}

export const odRunClient: OdRunClient = createOdRunClient();
