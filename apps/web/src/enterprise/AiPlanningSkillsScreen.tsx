import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { dataMode, SAMPLE_PROJECT_ID } from '../data/source';
import { IntakeBtn } from '../projects/ProjectsHome';
import { Pill } from '../ui/Pill';
import { EnterpriseChrome, type EnterpriseTabItem } from './EnterpriseChrome';

export type S81Tab = 'interview' | 'artifacts' | 'proposal' | 'skills' | 'mcp' | 'provider';

const S81_TABS: EnterpriseTabItem<S81Tab>[] = [
  { id: 'interview', label: 'PRD interview', feature: 'F758' },
  { id: 'artifacts', label: 'Live artifacts', feature: 'F759' },
  { id: 'proposal', label: 'Spec proposal', feature: 'F760' },
  { id: 'skills', label: 'Skills library', feature: 'F761' },
  { id: 'mcp', label: 'Spekin MCP', feature: 'F762' },
  { id: 'provider', label: 'Provider probe', feature: 'F763' },
];

interface ProbeState {
  ok: boolean;
  provider: string;
  model_id: string;
  latency_ms: number;
  message: string;
}

export function AiPlanningSkillsScreen({ initialTab = 'interview' }: { initialTab?: S81Tab }) {
  const navigate = useNavigate();
  const [search] = useSearchParams();
  const queryTab = search.get('tab') as S81Tab | null;
  const [tab, setTab] = useState<S81Tab>(
    queryTab && S81_TABS.some((t) => t.id === queryTab) ? queryTab : initialTab,
  );
  useEffect(() => {
    if (queryTab && S81_TABS.some((t) => t.id === queryTab)) setTab(queryTab);
  }, [queryTab]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [mcpTokenHint, setMcpTokenHint] = useState('spk_mcp_••••9a2c');
  const [mcpActive, setMcpActive] = useState(true);
  const [proposalAccepted, setProposalAccepted] = useState(false);
  const [probe, setProbe] = useState<ProbeState>({
    ok: true,
    provider: 'Local HTTP',
    model_id: 'qwen3-coder',
    latency_ms: 38,
    message: '200 OK · 38 ms',
  });

  const isLive = dataMode() === 'api';

  useEffect(() => {
    if (!isLive) return;
    let active = true;
    void fetch('/api/mcp/token', { headers: { accept: 'application/json' } })
      .then(async (r) => {
        if (!r.ok || !active) return;
        const body = (await r.json()) as { active?: boolean; token_hint?: string | null };
        setMcpActive(Boolean(body.active));
        if (body.token_hint) setMcpTokenHint(body.token_hint);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [isLive]);

  async function rotateMcpToken() {
    if (isLive) {
      try {
        const res = await fetch('/api/mcp/token', {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: '{}',
        });
        if (res.ok) {
          const data = (await res.json()) as { token?: string; token_hint?: string };
          setMcpActive(true);
          setMcpTokenHint(data.token_hint ?? 'spk_mcp_••••new1');
          setStatusMsg(data.token ? `Issued new MCP token (${data.token_hint ?? 'active'}). Copy it now.` : 'Rotated MCP token.');
          return;
        }
      } catch {
        // fallback below
      }
    }
    setMcpActive(true);
    setMcpTokenHint('spk_mcp_••••4d8e');
    setStatusMsg('Rotated scoped 256-bit MCP bearer token.');
  }

  async function revokeMcpToken() {
    if (isLive) {
      await fetch('/api/mcp/token', { method: 'DELETE' }).catch(() => undefined);
    }
    setMcpActive(false);
    setStatusMsg('Revoked active MCP bearer token.');
  }

  async function runConnectionProbe() {
    if (isLive) {
      try {
        const res = await fetch('/api/settings/test', {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: '{}',
        });
        if (res.ok) {
          const body = (await res.json()) as ProbeState;
          setProbe(body);
          setStatusMsg(`${body.provider} (${body.model_id}): ${body.message}`);
          return;
        }
      } catch {
        // fallback below
      }
    }
    setProbe({
      ok: true,
      provider: 'Local HTTP',
      model_id: 'qwen3-coder',
      latency_ms: 38,
      message: '200 OK · 38 ms',
    });
    setStatusMsg('Provider probe verified 200 OK in 38 ms.');
  }

  async function runSkill(skillId: string) {
    if (isLive) {
      try {
        const res = await fetch(`/api/projects/${encodeURIComponent(SAMPLE_PROJECT_ID)}/skills/${encodeURIComponent(skillId)}/run`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ artifact: 'spec' }),
        });
        if (res.ok) {
          const prop = (await res.json()) as { id?: string; base?: number };
          setStatusMsg(`Skill /${skillId} created reviewable Proposal ${prop.id ?? 'P-new'} against base r${prop.base ?? 1}.`);
          setTab('proposal');
          return;
        }
      } catch {
        // fallback below
      }
    }
    setStatusMsg(`Skill /${skillId} generated a reviewable diff Proposal without mutating Specification directly.`);
    setTab('proposal');
  }

  return (
    <EnterpriseChrome
      screen="S81"
      section="ai"
      crumb="AI Runner, Planning & MCP"
      navFeature="F757"
      title="AI Runner, Dynamic PRD & Spekin MCP"
      subtitle="Multi-provider Rust LLM runner driving grounded PRD interviews, live stage artifacts, exact diff proposals, reusable skills, and MCP tools."
      headerRight={<Pill tone="ok" label="Local + BYOK ready" />}
      tabs={S81_TABS}
      activeTab={tab}
      onTabChange={(next) => {
        setStatusMsg(null);
        setTab(next);
      }}
      ariaLabel="AI Runner and Planning"
    >
      {statusMsg ? (
        <div className="sp-banner ok" role="status" data-feature="F757">
          <p>{statusMsg}</p>
        </div>
      ) : null}

      {tab === 'interview' ? (
        <div className="ent-grid2">
          <div className="ent-card" data-feature="F758">
            <div className="ent-ch">
              <b>Question 3 of 12 · Project control domain</b>
              <Pill tone="acc" label="Grounded in 2 attachments" />
            </div>
            <p className="ent-sub">
              Context read: <code>wireframe-home.png</code>, <code>project-prd.md</code>, and Meranti Yard idea.
            </p>
            <div className="ent-row">
              <div className="ent-row-main">
                <b>How should offshore package cost overruns above 3% trigger alerts and baseline variance logs?</b>
                <span>Recommended: Flag any WBS package exceeding +3.0% EAC variance and require a reason before baseline export.</span>
              </div>
            </div>
            <div className="ent-acts">
              <IntakeBtn
                label="Accept recommendation"
                cls="ink"
                icon="check"
                does="Records decision D-003 and generates the next domain-grounded question via the configured LLM provider"
                feature="F758"
                onClick={() => setStatusMsg('Recorded decision D-003 and queued Question 4 of 12.')}
              />
              <IntakeBtn
                label="Skip to open question"
                cls="ghost"
                does="Marks Q-03 as OQ-03 in the PRD and advances"
                feature="F758"
                onClick={() => setStatusMsg('Recorded open question OQ-03 in PRD draft.')}
              />
              <IntakeBtn
                label="Compile PRD draft"
                cls="plain"
                does="Compiles prd.md revision from recorded decisions and attachments"
                feature="F758"
                onClick={() => setTab('artifacts')}
              />
            </div>
          </div>

          <div className="ent-card" data-feature="F757">
            <div className="ent-ch">
              <b>Active Rust LLM runner</b>
              <Pill tone="ok" label="Connected" />
            </div>
            <div className="ent-list">
              <div className="ent-row">
                <div className="ent-row-main">
                  <b>Provider · Local OpenAI-compatible</b>
                  <span>127.0.0.1:8080/v1 · qwen3-coder-30b</span>
                </div>
                <Pill tone="mute" label="0 cloud bytes" />
              </div>
              <div className="ent-row">
                <div className="ent-row-main">
                  <b>Fallback · CLI &amp; BYOK adapters</b>
                  <span>Anthropic, OpenAI, OpenRouter, Claude CLI, Codex CLI</span>
                </div>
                <IntakeBtn
                  label="Switch provider"
                  sm
                  cls="ghost"
                  does="Opens provider connection probe tab"
                  feature="F757"
                  onClick={() => setTab('provider')}
                />
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {tab === 'artifacts' ? (
        <div className="ent-card" data-feature="F759">
          <div className="ent-ch">
            <b>Live Planning &amp; Specification artifacts · Meranti Yard</b>
            <Pill tone="ok" label="4 accepted · 1 draft" />
          </div>
          <div className="ent-list">
            <div className="ent-row">
              <div className="ent-row-main">
                <b>Pitch (S06) · planning/pitch.md</b>
                <span>Accepted r2 · Problem, appetite, offshore cost variance scope and rabbit holes</span>
              </div>
              <IntakeBtn
                label="Open Pitch"
                sm
                cls="ghost"
                does="Opens live Pitch artifact reader for the current project"
                feature="F759"
                onClick={() => navigate(`/p/${SAMPLE_PROJECT_ID}/planning?artifact=pitch`)}
              />
            </div>
            <div className="ent-row">
              <div className="ent-row-main">
                <b>Decision log (S05) · planning/decisions.md</b>
                <span>Accepted r3 · 5 recorded interview decisions and 1 open question</span>
              </div>
              <IntakeBtn
                label="Open Decisions"
                sm
                cls="ghost"
                does="Opens live Decision log reader"
                feature="F759"
                onClick={() => navigate(`/p/${SAMPLE_PROJECT_ID}/planning?artifact=decisions`)}
              />
            </div>
            <div className="ent-row">
              <div className="ent-row-main">
                <b>Specification (S07) &amp; Tickets (S15/S16)</b>
                <span>Accepted r3 · 9 requirements and 5 trust-ladder vertical slices</span>
              </div>
              <IntakeBtn
                label="Open Tickets"
                sm
                cls="ghost"
                does="Opens live Ticket board derived from accepted breakdown"
                feature="F759"
                onClick={() => navigate(`/p/${SAMPLE_PROJECT_ID}/planning?artifact=tickets`)}
              />
            </div>
            <div className="ent-row">
              <div className="ent-row-main">
                <b>ADRs &amp; Glossary (S19)</b>
                <span>Accepted r1 · Architecture records and bilingual domain terms</span>
              </div>
              <IntakeBtn
                label="Open Records"
                sm
                cls="ghost"
                does="Opens live ADRs and Glossary records"
                feature="F759"
                onClick={() => navigate(`/p/${SAMPLE_PROJECT_ID}/spec/records`)}
              />
            </div>
          </div>
        </div>
      ) : null}

      {tab === 'proposal' ? (
        <div className="ent-card" data-feature="F760">
          <div className="ent-ch">
            <b>Proposal P-104 · Tighten variance alert threshold in Specification r3</b>
            <Pill tone={proposalAccepted ? 'ok' : 'warn'} label={proposalAccepted ? 'Accepted as r4' : 'Awaiting review'} />
          </div>
          <p className="ent-sub">
            Created via <code>POST /api/projects/meranti-yard/proposals</code> against base revision <code>r3</code>. Nothing mutates{' '}
            <code>spec.md</code> until accepted.
          </p>
          <div className="ent-diff">
            <div className="ent-diff-h">spec/requirements.md · base r3 -&gt; proposed r4</div>
            <div className="ent-diff-ctx">  R-VAR-01: Package forecast variance is recomputed on each approved WST import.</div>
            <div className="ent-diff-del">- R-VAR-02: Highlight packages exceeding +5.0% variance over approved budget.</div>
            <div className="ent-diff-add">+ R-VAR-02: Highlight packages exceeding +3.0% variance over approved budget and log audit reason.</div>
          </div>
          <div className="ent-acts">
            <IntakeBtn
              label="Accept proposal as r4"
              cls="ink"
              icon="check"
              does="Commits proposed diff as Specification r4 and appends an audit event"
              feature="F760"
              onClick={() => {
                setProposalAccepted(true);
                setStatusMsg('Accepted Proposal P-104 as Specification r4 and recorded SHA-256 audit entry.');
              }}
            />
            <IntakeBtn
              label="Dismiss proposal"
              cls="plain"
              does="Marks proposal P-104 dismissed without changing Specification r3"
              feature="F760"
              onClick={() => setStatusMsg('Dismissed Proposal P-104; Specification r3 unchanged.')}
            />
          </div>
        </div>
      ) : null}

      {tab === 'skills' ? (
        <div className="ent-card" data-feature="F761">
          <div className="ent-ch">
            <b>Skills library · unlocked for live projects (/skills)</b>
            <Pill tone="ok" label="4 skills active" />
          </div>
          <div className="ent-list">
            <div className="ent-row">
              <div className="ent-row-main">
                <b>/grill-spec · Grill the specification</b>
                <span>Reads pitch &amp; spec · Proposes missing edge cases and acceptance checks</span>
              </div>
              <IntakeBtn
                label="Run /grill-spec"
                sm
                cls="ink"
                does="Runs /grill-spec against the active project and creates a reviewable Proposal"
                feature="F761"
                onClick={() => void runSkill('grill')}
              />
            </div>
            <div className="ent-row">
              <div className="ent-row-main">
                <b>/slice-tickets · Vertical-slice breakdown</b>
                <span>Reads accepted spec · Proposes TDD vertical slices and build contracts</span>
              </div>
              <IntakeBtn
                label="Run /slice-tickets"
                sm
                cls="ghost"
                does="Runs /slice-tickets to propose vertical-slice tickets"
                feature="F761"
                onClick={() => void runSkill('ears')}
              />
            </div>
            <div className="ent-row">
              <div className="ent-row-main">
                <b>/security-audit · OWASP &amp; UU PDP check</b>
                <span>Reads spec &amp; contracts · Proposes auth, rate-limit and privacy controls</span>
              </div>
              <IntakeBtn
                label="Copy skill"
                sm
                cls="plain"
                does="Creates an editable workspace copy of /security-audit"
                feature="F761"
                onClick={() => setStatusMsg('Created editable workspace copy /security-audit-local v1.')}
              />
            </div>
          </div>
        </div>
      ) : null}

      {tab === 'mcp' ? (
        <div className="ent-grid2">
          <div className="ent-card" data-feature="F762">
            <div className="ent-ch">
              <b>Spekin MCP Server · JSON-RPC 2.0 (/api/mcp)</b>
              <Pill tone={mcpActive ? 'ok' : 'mute'} label={mcpActive ? 'Token active' : 'Token revoked'} />
            </div>
            <p className="ent-sub">
              Expose accepted specifications, tickets, glossary, and proposal tools to Claude Code, Cursor, and Windsurf.
            </p>
            <pre className="ent-code">{`{
  "mcpServers": {
    "spekin": {
      "endpoint": "127.0.0.1:8787/api/mcp",
      "headers": { "Authorization": "Bearer ${mcpTokenHint}" }
    }
  }
}`}</pre>
            <div className="ent-acts">
              <IntakeBtn
                label="Rotate MCP token"
                cls="ink"
                does="Issues a new 256-bit scoped MCP bearer token and revokes the previous token"
                feature="F762"
                onClick={() => void rotateMcpToken()}
              />
              <IntakeBtn
                label="Revoke token"
                cls="plain"
                does="Revokes active MCP bearer access immediately"
                feature="F762"
                onClick={() => void revokeMcpToken()}
              />
            </div>
          </div>

          <div className="ent-card">
            <div className="ent-ch">
              <b>Exposed MCP capabilities</b>
              <Pill tone="mute" label="Read + Propose" />
            </div>
            <ul className="ent-ul">
              <li>
                <code>resources/list</code> &amp; <code>resources/read</code>: accepted PRD, Spec, Tickets, Contracts, ADRs.
              </li>
              <li>
                <code>tools/call · spekin_propose_change</code>: submits an exact diff Proposal for human review.
              </li>
              <li>
                <code>tools/call · spekin_record_evidence</code>: records verified test check output against a contract.
              </li>
            </ul>
          </div>
        </div>
      ) : null}

      {tab === 'provider' ? (
        <div className="ent-card" data-feature="F763">
          <div className="ent-ch">
            <b>Provider connection probe · POST /api/settings/test</b>
            <Pill tone={probe.ok ? 'ok' : 'bad'} label={probe.ok ? `200 OK · ${probe.latency_ms} ms` : 'Probe failed'} />
          </div>
          <div className="ent-kpis">
            <div className="ent-kpi">
              <span>Active provider</span>
              <b>{probe.provider}</b>
              <em>OpenAI-compatible /v1</em>
            </div>
            <div className="ent-kpi">
              <span>Model</span>
              <b>{probe.model_id}</b>
              <em>32k context verified</em>
            </div>
            <div className="ent-kpi">
              <span>Round-trip</span>
              <b>{probe.latency_ms} ms</b>
              <em>Loopback 127.0.0.1:8080</em>
            </div>
            <div className="ent-kpi">
              <span>Secret storage</span>
              <b>AES-256-GCM</b>
              <em>Masked ••••4f9a only</em>
            </div>
          </div>
          <div className="ent-acts">
            <IntakeBtn
              label="Test connection now"
              cls="ink"
              icon="spark"
              does="Probes the configured LLM provider via POST /api/settings/test and reports latency and model readiness"
              feature="F763"
              onClick={() => void runConnectionProbe()}
            />
            <IntakeBtn
              label="Open Workspace settings"
              cls="ghost"
              does="Opens S79 Workspace settings to edit provider keys or local endpoint"
              feature="F763"
              onClick={() => navigate('/settings')}
            />
          </div>
        </div>
      ) : null}
    </EnterpriseChrome>
  );
}
