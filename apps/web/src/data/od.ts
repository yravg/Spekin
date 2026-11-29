// The client for the engine in live mode (card OD-A1, ADR 0009): OpenDesign's daemon, reached
// through the dev proxy under /od. Sample mode never calls it.
import type { AgentInfo, AgentsResponse, AppVersionInfo, AppVersionResponse, HealthResponse } from './od-types';

export type { AgentInfo, AppVersionInfo, HealthResponse } from './od-types';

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

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export function createOdClient(fetchImpl: Fetch = (url, init) => fetch(url, init), base: string = OD_BASE): OdClient {
  async function get(path: string): Promise<unknown> {
    let res: Response;
    let text: string;
    try {
      res = await fetchImpl(base + path, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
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
  };
}

export const odClient: OdClient = createOdClient();
