// The client for the engine in live mode (card OD-A1, ADR 0009): OpenDesign's daemon, reached
// through the dev proxy under /od. Sample mode never calls it.
import type {
  AgentInfo,
  AgentsResponse,
  AppVersionInfo,
  AppVersionResponse,
  HealthResponse,
  OdProject,
  OdProjectResponse,
  OdProjectsResponse,
} from './od-types';

export type { AgentInfo, AppVersionInfo, HealthResponse, OdProject } from './od-types';

export const OD_BASE = '/od';
// Detection runs every CLI's version probe, so the first answer can take a few seconds.
const TIMEOUT_MS = 30_000;

/** `down`: nothing answered. `refused`: the engine answered with an error. `invalid`: not the contract. */
export type OdErrorKind = 'down' | 'refused' | 'invalid';

export class OdError extends Error {
  readonly kind: OdErrorKind;
  readonly status: number | undefined;
  /** The engine's own error code, such as `AGENT_UNAVAILABLE`, when it sends one. */
  readonly code: string | undefined;
  constructor(kind: OdErrorKind, message: string, status?: number, code?: string) {
    super(message);
    this.name = 'OdError';
    this.kind = kind;
    this.status = status;
    this.code = code;
  }
}

export interface OdClient {
  health(): Promise<HealthResponse>;
  version(): Promise<AppVersionInfo>;
  /** The server reuses its list for a few seconds; `fresh` probes again now (audit F-12). */
  agents(opts?: { fresh?: boolean }): Promise<AgentInfo[]>;
}

/** The engine's projects (OD-A2). There is no delete here: the engine's delete is permanent, so
 *  Spekin keeps deletion itself (the Rust server) and the engine's files stay. */
export interface OdProjectClient {
  projects(): Promise<OdProject[]>;
  /** `null`: the engine has no project with this id. */
  project(id: string): Promise<OdProject | null>;
  createProject(input: { id: string; name: string; pendingPrompt: string }): Promise<OdProject>;
  /** A new name for a project (audit F-15). */
  renameProject(id: string, name: string): Promise<OdProject>;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The daemon's error body is `{ error: "…" }` or `{ error: { code, message: "…" } }`. */
function errorText(body: unknown): string | null {
  if (!isObject(body)) return null;
  const error = body.error;
  if (typeof error === 'string') return error;
  return isObject(error) && typeof error.message === 'string' ? error.message : null;
}
function errorCode(body: unknown): string | undefined {
  const error = isObject(body) ? body.error : undefined;
  return isObject(error) && typeof error.code === 'string' ? error.code : undefined;
}

const isAgent = (v: unknown): v is AgentInfo =>
  isObject(v) && typeof v.id === 'string' && typeof v.name === 'string' && typeof v.bin === 'string' && typeof v.available === 'boolean';

const isProject = (v: unknown): v is OdProject =>
  isObject(v) && typeof v.id === 'string' && typeof v.name === 'string' && typeof v.createdAt === 'number' && typeof v.updatedAt === 'number';

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** The error a failed answer stands for. */
export function odFailure(status: number, text: string): OdError {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = undefined;
  }
  const said = errorText(body);
  // A 5xx with no error body is the proxy saying it cannot reach the daemon.
  if (!said && status >= 500) return new OdError('down', 'no answer from the engine (HTTP ' + status + ')', status);
  return new OdError('refused', said ?? 'HTTP ' + status, status, errorCode(body));
}

/** One JSON request to the engine; `send` adds a method and a JSON body. */
export function createOdCall(fetchImpl: Fetch, base: string) {
  return async function call(path: string, send?: { method: 'POST' | 'PUT' | 'PATCH'; body: unknown }): Promise<unknown> {
    let res: Response;
    let text: string;
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (send) headers['Content-Type'] = 'application/json';
    try {
      res = await fetchImpl(base + path, {
        headers,
        signal: AbortSignal.timeout(TIMEOUT_MS),
        ...(send ? { method: send.method, body: JSON.stringify(send.body) } : {}),
      });
      text = await res.text();
    } catch (error) {
      throw new OdError('down', error instanceof Error ? error.message : String(error));
    }
    if (!res.ok) throw odFailure(res.status, text);
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new OdError('invalid', 'the engine answered with something that is not JSON', res.status);
    }
  };
}

export function createOdClient(fetchImpl: Fetch = (url, init) => fetch(url, init), base: string = OD_BASE): OdClient & OdProjectClient {
  const call = createOdCall(fetchImpl, base);
  const get = (path: string) => call(path);
  const invalid = (path: string) => new OdError('invalid', 'unexpected answer from ' + base + path);
  return {
    async health() {
      const body = await get('/api/health');
      if (!isObject(body) || body.ok !== true) throw invalid('/api/health');
      return body as unknown as HealthResponse;
    },
    async version() {
      const body = await get('/api/version');
      if (!isObject(body) || !isObject(body.version) || typeof body.version.version !== 'string') throw invalid('/api/version');
      return (body as unknown as AppVersionResponse).version;
    },
    async agents(opts) {
      const body = await get(opts?.fresh ? '/api/agents?fresh=1' : '/api/agents');
      if (!isObject(body) || !Array.isArray(body.agents) || !body.agents.every(isAgent)) throw invalid('/api/agents');
      return (body as unknown as AgentsResponse).agents;
    },
    async projects() {
      const body = await get('/api/projects');
      if (!isObject(body) || !Array.isArray(body.projects) || !body.projects.every(isProject)) throw invalid('/api/projects');
      return (body as unknown as OdProjectsResponse).projects;
    },
    async project(id) {
      const path = '/api/projects/' + encodeURIComponent(id);
      let body: unknown;
      try {
        body = await get(path);
      } catch (error) {
        if (error instanceof OdError && error.status === 404 && error.kind === 'refused') return null;
        throw error;
      }
      if (!isObject(body) || !isProject(body.project)) throw invalid(path);
      return (body as unknown as OdProjectResponse).project;
    },
    async renameProject(id, name) {
      const path = '/api/projects/' + encodeURIComponent(id);
      const body = await call(path, { method: 'PATCH', body: { name } });
      if (!isObject(body) || !isProject(body.project)) throw invalid(path);
      return body.project as OdProject;
    },
    async createProject({ id, name, pendingPrompt }) {
      // `prototype` is the engine's plain design project. `skipDiscoveryBrief` (the engine's own
      // option) tells the agent to build from the idea instead of first asking the user a form
      // that Spekin does not draw: Spekin's questions belong to the Planning stage.
      const body = await call('/api/projects', {
        method: 'POST',
        body: { id, name, pendingPrompt, metadata: { kind: 'prototype' }, skipDiscoveryBrief: true },
      });
      if (!isObject(body) || !isProject(body.project)) throw invalid('/api/projects');
      return (body as unknown as OdProjectResponse).project;
    },
  };
}

export const odClient: OdClient & OdProjectClient = createOdClient();
