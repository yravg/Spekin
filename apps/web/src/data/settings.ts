// Workspace settings client (S79, Item 105 P1.4): talks to Rust GET/PUT /api/settings.
// Raw API keys are write-only and never returned by the server.

export type SettingsProvider = 'anthropic' | 'openai' | 'local' | 'openrouter';
export type HandoffFormat = 'markdown' | 'cursor' | 'claude' | 'all';
export type RepoStructure = 'monorepo' | 'standard' | 'custom';

export interface WorkspaceSettings {
  provider: SettingsProvider;
  model_id: string;
  has_api_key: boolean;
  api_key_hint: string | null;
  local_endpoint: string;
  handoff_format: HandoffFormat;
  include_cursor_rules: boolean;
  include_claude_rules: boolean;
  repo_structure: RepoStructure;
  default_storage_path: string;
}

export interface WorkspaceSettingsUpdate {
  provider?: SettingsProvider;
  model_id?: string;
  api_key?: string;
  clear_api_key?: boolean;
  local_endpoint?: string;
  handoff_format?: HandoffFormat;
  include_cursor_rules?: boolean;
  include_claude_rules?: boolean;
  repo_structure?: RepoStructure;
  default_storage_path?: string;
}

export interface ProviderModelOption {
  id: string;
  label: string;
}

export interface ProviderModelsResponse {
  provider: SettingsProvider;
  source: 'live' | 'fallback';
  models: ProviderModelOption[];
  note: string | null;
}

export const DEFAULT_MODEL_BY_PROVIDER: Record<SettingsProvider, string> = {
  anthropic: 'claude-sonnet-5-5',
  openai: 'gpt-5.4',
  openrouter: 'anthropic/claude-sonnet-5-5',
  local: 'Qwen4-35B-A3B-4bit',
};

const SAMPLE_MODELS_BY_PROVIDER: Record<SettingsProvider, ProviderModelOption[]> = {
  anthropic: [
    { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
    { id: 'claude-opus-5', label: 'Claude Opus 5' },
    { id: 'claude-fable-5', label: 'Claude Fable 5' },
    { id: 'claude-haiku-5', label: 'Claude Haiku 5' },
  ],
  openai: [
    { id: 'gpt-5.4', label: 'GPT-5.4' },
    { id: 'gpt-5.4-mini', label: 'GPT-5.4 mini' },
    { id: 'o3', label: 'o3' },
  ],
  openrouter: [
    { id: 'anthropic/claude-sonnet-5-5', label: 'Anthropic: Claude Sonnet 5.5' },
    { id: 'anthropic/claude-opus-5', label: 'Anthropic: Claude Opus 5' },
    { id: 'openai/gpt-5.4', label: 'OpenAI: GPT-5.4' },
  ],
  local: [{ id: 'Qwen4-35B-A3B-4bit', label: 'Qwen4-35B-A3B-4bit (local)' }],
};

export interface WorkspaceSettingsClient {
  get(): Promise<WorkspaceSettings>;
  save(patch: WorkspaceSettingsUpdate): Promise<WorkspaceSettings>;
  models?(provider?: SettingsProvider, localEndpoint?: string): Promise<ProviderModelsResponse>;
}

export const DEFAULT_SETTINGS: WorkspaceSettings = {
  provider: 'anthropic',
  model_id: DEFAULT_MODEL_BY_PROVIDER.anthropic,
  has_api_key: false,
  api_key_hint: null,
  local_endpoint: '',
  handoff_format: 'markdown',
  include_cursor_rules: true,
  include_claude_rules: true,
  repo_structure: 'monorepo',
  default_storage_path: '',
};

async function readError(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: { message?: string } | string };
    if (typeof body.error === 'string') return body.error;
    if (body.error?.message) return body.error.message;
  } catch {
    // ignore
  }
  return `Settings request failed (${res.status})`;
}

export const liveSettings: WorkspaceSettingsClient = {
  async get() {
    const res = await fetch('/api/settings', { headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error(await readError(res));
    return (await res.json()) as WorkspaceSettings;
  },
  async save(patch) {
    const res = await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(patch),
    });
    if (!res.ok) throw new Error(await readError(res));
    return (await res.json()) as WorkspaceSettings;
  },
  async models(provider, localEndpoint) {
    const qs = new URLSearchParams();
    if (provider) qs.set('provider', provider);
    if (localEndpoint?.trim()) qs.set('local_endpoint', localEndpoint.trim());
    const url = '/api/settings/models' + (qs.toString() ? '?' + qs.toString() : '');
    const res = await fetch(url, { headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error(await readError(res));
    return (await res.json()) as ProviderModelsResponse;
  },
};

export function sampleSettings(initial: Partial<WorkspaceSettings> = {}): WorkspaceSettingsClient {
  let state: WorkspaceSettings = { ...DEFAULT_SETTINGS, ...initial };
  return {
    async get() {
      return { ...state };
    },
    async models(provider) {
      const p = provider ?? state.provider;
      return {
        provider: p,
        source: 'fallback',
        models: SAMPLE_MODELS_BY_PROVIDER[p] ?? [],
        note: null,
      };
    },
    async save(patch) {
      const next: WorkspaceSettings = {
        ...state,
        ...(patch.provider ? { provider: patch.provider } : {}),
        ...(patch.model_id !== undefined ? { model_id: patch.model_id.trim() } : {}),
        ...(patch.local_endpoint !== undefined ? { local_endpoint: patch.local_endpoint.trim() } : {}),
        ...(patch.handoff_format ? { handoff_format: patch.handoff_format } : {}),
        ...(patch.include_cursor_rules !== undefined ? { include_cursor_rules: patch.include_cursor_rules } : {}),
        ...(patch.include_claude_rules !== undefined ? { include_claude_rules: patch.include_claude_rules } : {}),
        ...(patch.repo_structure ? { repo_structure: patch.repo_structure } : {}),
        ...(patch.default_storage_path !== undefined ? { default_storage_path: patch.default_storage_path.trim() } : {}),
      };
      if (patch.clear_api_key) {
        next.has_api_key = false;
        next.api_key_hint = null;
      } else if (patch.api_key && patch.api_key.trim()) {
        const t = patch.api_key.trim();
        next.has_api_key = true;
        next.api_key_hint = '••••' + t.slice(-4);
      }
      state = next;
      return { ...state };
    },
  };
}
