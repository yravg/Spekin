import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { SignOutButton } from '../auth/SignOutButton';
import { refreshAllLiveChats } from '../data/chat';
import {
  DEFAULT_MODEL_BY_PROVIDER,
  DEFAULT_SETTINGS,
  liveSettings,
  type HandoffFormat,
  type ProviderModelOption,
  type RepoStructure,
  type SettingsProvider,
  type WorkspaceSettings,
  type WorkspaceSettingsClient,
} from '../data/settings';
import { SPEKIN_HOME } from '../home-path';
import { IntakeBtn } from '../projects/ProjectsHome';
import { IntakeIcon } from '../projects/IntakeIcon';
import { Icon } from '../ui/Icon';

type SettingsTab = 'models' | 'handoff' | 'storage';

const PROVIDERS: { id: SettingsProvider; label: string; sub: string }[] = [
  { id: 'anthropic', label: 'Anthropic', sub: 'Claude API key' },
  { id: 'openai', label: 'OpenAI', sub: 'GPT API key' },
  { id: 'local', label: 'Local endpoint', sub: 'Ollama / llama-server / oMLX' },
  { id: 'openrouter', label: 'OpenRouter', sub: 'Multi-model gateway' },
];

const HANDOFF_FORMATS: { id: HandoffFormat; label: string }[] = [
  { id: 'markdown', label: 'Markdown + Tickets' },
  { id: 'cursor', label: 'Cursor rules' },
  { id: 'claude', label: 'Claude rules' },
  { id: 'all', label: 'All formats' },
];

const REPO_STRUCTURES: { id: RepoStructure; label: string }[] = [
  { id: 'monorepo', label: 'Monorepo (apps/ + crates/ + docs/)' },
  { id: 'standard', label: 'Standard (src/ + tests/ + docs/)' },
  { id: 'custom', label: 'Custom (match linked folder)' },
];

export function WorkspaceSettingsScreen({
  client = liveSettings,
  onAgentRefresh,
}: {
  client?: WorkspaceSettingsClient;
  onAgentRefresh?: () => Promise<unknown>;
}) {
  const navigate = useNavigate();
  const [tab, setTab] = useState<SettingsTab>('models');
  const [form, setForm] = useState<WorkspaceSettings>(DEFAULT_SETTINGS);
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [modelOptions, setModelOptions] = useState<ProviderModelOption[]>([]);
  const [modelSource, setModelSource] = useState<'live' | 'fallback' | null>(null);
  const [modelNote, setModelNote] = useState<string | null>(null);
  const [loadingModels, setLoadingModels] = useState(false);

  const loadModels = useCallback(
    async (provider: SettingsProvider, endpoint: string) => {
      if (!client.models) return;
      setLoadingModels(true);
      try {
        const res = await client.models(provider, endpoint);
        setModelOptions(res.models);
        setModelSource(res.source);
        setModelNote(res.note);
      } catch (err: unknown) {
        setModelSource('fallback');
        setModelNote(err instanceof Error ? err.message : String(err));
      } finally {
        setLoadingModels(false);
      }
    },
    [client],
  );

  useEffect(() => {
    let active = true;
    void client
      .get()
      .then((data) => {
        if (!active) return;
        setForm(data);
        setLoading(false);
        void loadModels(data.provider, data.local_endpoint);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [client, loadModels]);

  async function save(extra: { clear_api_key?: boolean } = {}) {
    if (saving) return;
    setSaving(true);
    setError(null);
    setSavedMsg(null);
    try {
      const updated = await client.save({
        provider: form.provider,
        model_id: form.model_id,
        local_endpoint: form.local_endpoint,
        handoff_format: form.handoff_format,
        include_cursor_rules: form.include_cursor_rules,
        include_claude_rules: form.include_claude_rules,
        repo_structure: form.repo_structure,
        default_storage_path: form.default_storage_path,
        ...(extra.clear_api_key ? { clear_api_key: true } : apiKeyDraft.trim() ? { api_key: apiKeyDraft.trim() } : {}),
      });
      setForm(updated);
      setApiKeyDraft('');
      // Re-fetch provider models and re-run agent detection immediately after saving.
      void loadModels(updated.provider, updated.local_endpoint);
      let agentNote = '';
      if (onAgentRefresh) {
        await onAgentRefresh();
        agentNote = ' Agent detection refreshed.';
      } else if (client === liveSettings) {
        const agents = await refreshAllLiveChats();
        if (agents) {
          const found = agents.filter((a) => a.available).length;
          agentNote = ` Agent detection refreshed (${found} ${found === 1 ? 'agent' : 'agents'} ready).`;
        }
      }
      setSavedMsg(
        extra.clear_api_key
          ? 'Saved API key cleared.' + agentNote
          : 'Settings saved on this computer.' + agentNote,
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="ap-root" data-screen="S79">
      <div className="int-app">
        <header className="sp-top">
          <button
            type="button"
            className="sp-mark"
            aria-label="Back to Spekin Home"
            data-does="Returns to Projects home"
            data-feature="F743"
            onClick={() => navigate(SPEKIN_HOME)}
          >
            S
          </button>
          <span className="int-crumb" data-feature="F737">
            Spekin
          </span>
          <span className="sp-sep" />
          <span className="int-crumb">Settings</span>
          <span className="sp-fill" />
          <SignOutButton showEmail />
          <IntakeBtn label="Back to Home" sm cls="plain" does="Returns to Projects home" feature="F743" onClick={() => navigate(SPEKIN_HOME)} />
        </header>

        <div className="int-body">
          <nav className="int-rail" aria-label="Settings navigation">
            <button
              type="button"
              className="int-nav"
              aria-current={tab === 'models' ? 'page' : undefined}
              data-does="Shows LLM provider, API keys and local model endpoint configuration"
              data-feature="F744"
              onClick={() => setTab('models')}
            >
              <IntakeIcon name="sliders" size={16} />
              AI &amp; Models
            </button>
            <button
              type="button"
              className="int-nav"
              aria-current={tab === 'handoff' ? 'page' : undefined}
              data-does="Shows coding hand-off export preferences"
              data-feature="F745"
              onClick={() => setTab('handoff')}
            >
              <Icon name="code" size={16} />
              Coding hand-off
            </button>
            <button
              type="button"
              className="int-nav"
              aria-current={tab === 'storage' ? 'page' : undefined}
              data-does="Shows default local storage path settings"
              data-feature="F745"
              onClick={() => setTab('storage')}
            >
              <IntakeIcon name="folder" size={16} />
              Storage
            </button>
            <div className="int-rfoot">
              <button
                type="button"
                className="int-nav"
                data-does="Opens People and access (S62)"
                data-feature="F743"
                onClick={() => navigate('/settings/people')}
              >
                <IntakeIcon name="shield" size={16} />
                People &amp; access
              </button>
              <div className="int-user">
                <IntakeIcon name="lock" size={16} />
                <span>
                  <b>This computer</b>Keys stored locally (0600)
                </span>
              </div>
            </div>
          </nav>

          <section className="int-main" aria-label="Workspace settings">
            <div className="ap-live-scroll ap-set-wrap">
              <div className="int-ph">
                <div>
                  <h1>Workspace settings</h1>
                  <p>Configure AI providers, coding hand-off export defaults, and local storage. API keys are write-only and never returned to the browser.</p>
                </div>
              </div>

              {error ? (
                <div className="sp-banner bad" role="alert">
                  <span className="ib">
                    <Icon name="alert" size={16} />
                  </span>
                  <p>
                    <b>Could not save settings.</b> {error}
                  </p>
                </div>
              ) : null}

              {savedMsg ? (
                <div className="sp-banner ok" role="status" data-settings-saved="">
                  <p>
                    <b>Saved.</b> {savedMsg}
                  </p>
                </div>
              ) : null}

              {loading ? (
                <p className="ap-live-hint" role="status">
                  Reading workspace settings…
                </p>
              ) : (
                <div className="ap-set-card">
                  {tab === 'models' ? (
                    <div className="ap-set-sec" data-feature="F744">
                      <div className="int-fl">
                        <div className="lb">
                          LLM provider<span>Default model source for runs</span>
                        </div>
                        <div className="int-chips ap-set-chips" role="group" aria-label="LLM provider">
                          {PROVIDERS.map((p) => (
                            <button
                              key={p.id}
                              type="button"
                              className="int-chip"
                              aria-pressed={form.provider === p.id}
                              data-does={'Selects ' + p.label + ' as the active LLM provider'}
                              data-feature="F744"
                              onClick={() => {
                                setForm((f) => ({ ...f, provider: p.id }));
                                void loadModels(p.id, form.local_endpoint);
                              }}
                            >
                              {p.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="int-fl">
                        <span className="lb">
                          Model ID
                          <span>
                            {loadingModels
                              ? 'Fetching available models from provider…'
                              : modelSource === 'live'
                                ? `Fetched ${modelOptions.length} live models from ${form.provider}`
                                : modelNote || 'Pick from the current lineup or type any model ID'}
                          </span>
                        </span>
                        <span className="int-fi">
                          <input
                            className="ap-live-name"
                            aria-label="Model ID"
                            list="spk-provider-models"
                            placeholder={DEFAULT_MODEL_BY_PROVIDER[form.provider]}
                            value={form.model_id}
                            onChange={(e) => setForm((f) => ({ ...f, model_id: e.target.value }))}
                          />
                          <datalist id="spk-provider-models">
                            {modelOptions.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.label}
                              </option>
                            ))}
                          </datalist>
                          <div className="int-chips ap-set-chips" role="group" aria-label="Available models" data-models-source={modelSource ?? 'idle'}>
                            {modelOptions.slice(0, 6).map((m) => (
                              <button
                                key={m.id}
                                type="button"
                                className="int-chip"
                                aria-pressed={form.model_id === m.id}
                                data-does={'Uses ' + m.id + ' as the default model ID'}
                                data-feature="F744"
                                onClick={() => setForm((f) => ({ ...f, model_id: m.id }))}
                              >
                                {m.id}
                              </button>
                            ))}
                            <button
                              type="button"
                              className="int-chip"
                              disabled={loadingModels}
                              data-does="Fetches available model IDs from the selected provider"
                              data-feature="F744"
                              onClick={() => void loadModels(form.provider, form.local_endpoint)}
                            >
                              {loadingModels ? 'Fetching…' : 'Fetch models'}
                            </button>
                          </div>
                        </span>
                      </div>

                      <label className="int-fl">
                        <span className="lb">
                          API key
                          <span>{form.has_api_key ? `Saved (${form.api_key_hint ?? '••••'}) · enter a new key to replace` : 'Write-only · stored safely on this computer'}</span>
                        </span>
                        <span className="int-fi">
                          <input
                            type="password"
                            autoComplete="off"
                            className="ap-live-name"
                            aria-label="API key"
                            placeholder={form.has_api_key ? '•••••••• (saved on server)' : 'Paste API key (stored server-side only)'}
                            value={apiKeyDraft}
                            onChange={(e) => setApiKeyDraft(e.target.value)}
                          />
                        </span>
                      </label>

                      <label className="int-fl">
                        <span className="lb">
                          Local model endpoint<span>Optional OpenAI-compatible base URL (Ollama, llama-server, oMLX)</span>
                        </span>
                        <span className="int-fi">
                          <input
                            className="ap-live-name"
                            aria-label="Local model endpoint"
                            placeholder="http://127.0.0.1:8080/v1"
                            value={form.local_endpoint}
                            onChange={(e) => setForm((f) => ({ ...f, local_endpoint: e.target.value }))}
                          />
                        </span>
                      </label>
                    </div>
                  ) : null}

                  {tab === 'handoff' ? (
                    <div className="ap-set-sec" data-feature="F745">
                      <div className="int-fl">
                        <div className="lb">
                          Default hand-off export format<span>Used when generating coding hand-off bundles</span>
                        </div>
                        <div className="int-chips ap-set-chips" role="group" aria-label="Hand-off format">
                          {HANDOFF_FORMATS.map((h) => (
                            <button
                              key={h.id}
                              type="button"
                              className="int-chip"
                              aria-pressed={form.handoff_format === h.id}
                              data-does={'Sets default coding hand-off format to ' + h.label}
                              data-feature="F745"
                              onClick={() => setForm((f) => ({ ...f, handoff_format: h.id }))}
                            >
                              {h.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="int-fl">
                        <div className="lb">
                          Agent rule files<span>Include coding-agent instructions in exports</span>
                        </div>
                        <div className="ap-set-checks">
                          <label className="ap-set-chk">
                            <input
                              type="checkbox"
                              checked={form.include_cursor_rules}
                              onChange={(e) => setForm((f) => ({ ...f, include_cursor_rules: e.target.checked }))}
                            />
                            <span>Include Cursor rules (.cursor/rules)</span>
                          </label>
                          <label className="ap-set-chk">
                            <input
                              type="checkbox"
                              checked={form.include_claude_rules}
                              onChange={(e) => setForm((f) => ({ ...f, include_claude_rules: e.target.checked }))}
                            />
                            <span>Include Claude / agent instructions (CLAUDE.md &amp; AGENTS.md)</span>
                          </label>
                        </div>
                      </div>

                      <div className="int-fl">
                        <div className="lb">
                          Default repository structure<span>Folder layout for exported specs and code scaffolds</span>
                        </div>
                        <div className="int-chips ap-set-chips" role="group" aria-label="Repository structure">
                          {REPO_STRUCTURES.map((r) => (
                            <button
                              key={r.id}
                              type="button"
                              className="int-chip"
                              aria-pressed={form.repo_structure === r.id}
                              data-does={'Sets default repo structure to ' + r.label}
                              data-feature="F745"
                              onClick={() => setForm((f) => ({ ...f, repo_structure: r.id }))}
                            >
                              {r.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  ) : null}

                  {tab === 'storage' ? (
                    <div className="ap-set-sec" data-feature="F745">
                      <label className="int-fl">
                        <span className="lb">
                          Default local storage path<span>Base directory suggested for new local projects and exports</span>
                        </span>
                        <span className="int-fi">
                          <input
                            className="ap-live-name"
                            aria-label="Default local storage path"
                            placeholder="/Users/you/SpekinProjects"
                            value={form.default_storage_path}
                            onChange={(e) => setForm((f) => ({ ...f, default_storage_path: e.target.value }))}
                          />
                        </span>
                      </label>
                      <p className="int-priv">
                        <IntakeIcon name="lock" size={13} />
                        Changing the default path only applies to future exports and projects. Existing linked folders are never moved.
                      </p>
                    </div>
                  ) : null}

                  <div className="int-mf ap-set-foot">
                    {tab === 'models' && form.has_api_key ? (
                      <IntakeBtn
                        label="Clear saved key"
                        cls="plain"
                        does="Removes the saved API key from server settings"
                        feature="F744"
                        onClick={() => void save({ clear_api_key: true })}
                      />
                    ) : null}
                    <span className="sp-fill" />
                    <button
                      type="button"
                      className="sp-btn ink"
                      disabled={saving}
                      data-does="Saves workspace settings on this computer via PUT /api/settings"
                      data-feature={tab === 'models' ? 'F744' : 'F745'}
                      onClick={() => void save()}
                    >
                      {saving ? 'Saving…' : 'Save settings'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
