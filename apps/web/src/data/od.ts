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
  constructor(kind: OdErrorKind, message: string, status?: number) {
    super(message);
    this.name = 'OdError';
    this.kind = kind;
    this.status = status;
  }
}

export interface OdClient {
  health(): Promise<HealthResponse>;
  version(): Promise<AppVersionInfo>;
  agents(): Promise<AgentInfo[]>;
}

/** The engine's projects (OD-A2). There is no delete here: the engine's delete is permanent, so
 *  Spekin keeps deletion itself (the Rust server) and the engine's files stay. */
export interface OdProjectClient {
  projects(): Promise<OdProject[]>;
  /** `null`: the engine has no project with this id. */
  project(id: string): Promise<OdProject | null>;
  createProject(input: { id: string; name: string; pendingPrompt: string }): Promise<OdProject>;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The daemon's error body is `{ error: "…" }` or `{ error: { message: "…" } }`. */
function errorText(body: unknown): string | null {
  if (!isObject(body)) return null;
  const error = body.error;
  if (typeof error === 'string') return error;
  return isObject(error) && typeof error.message === 'string' ? error.message : null;
}

const isAgent = (v: unknown): v is AgentInfo =>
  isObject(v) && typeof v.id === 'string' && typeof v.name === 'string' && typeof v.bin === 'string' && typeof v.available === 'boolean';

const isProject = (v: unknown): v is OdProject =>
  isObject(v) && typeof v.id === 'string' && typeof v.name === 'string' && typeof v.createdAt === 'number' && typeof v.updatedAt === 'number';

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export function createOdClient(fetchImpl: Fetch = (url, init) => fetch(url, init), base: string = OD_BASE): OdClient & OdProjectClient {
  const get = (path: string) => call(path);
  async function call(path: string, post?: unknown): Promise<unknown> {
    let res: Response;
    let text: string;
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (post !== undefined) headers['Content-Type'] = 'application/json';
    try {
      res = await fetchImpl(base + path, {
        headers,
        signal: AbortSignal.timeout(TIMEOUT_MS),
        ...(post !== undefined ? { method: 'POST', body: JSON.stringify(post) } : {}),
      });
      text = await res.text();
    } catch (error) {
      throw new OdError('down', error instanceof Error ? error.message : String(error));
    }
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      body = undefined;
    }
    if (!res.ok) {
      const said = errorText(body);
      // A 5xx with no error body is the proxy saying it cannot reach the daemon.
      if (!said && res.status >= 500) throw new OdError('down', 'no answer from the engine (HTTP ' + res.status + ')', res.status);
      throw new OdError('refused', said ?? 'HTTP ' + res.status, res.status);
    }
    if (body === undefined) throw new OdError('invalid', 'the engine answered with something that is not JSON', res.status);
    return body;
  }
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
    async agents() {
      const body = await get('/api/agents');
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
    async createProject({ id, name, pendingPrompt }) {
      // `prototype` is the engine's plain design project.
      const body = await call('/api/projects', { id, name, pendingPrompt, metadata: { kind: 'prototype' } });
      if (!isObject(body) || !isProject(body.project)) throw invalid('/api/projects');
      return (body as unknown as OdProjectResponse).project;
    },
  };
}

export const odClient: OdClient & OdProjectClient = createOdClient();
