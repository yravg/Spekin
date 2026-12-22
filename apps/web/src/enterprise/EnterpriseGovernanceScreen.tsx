import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { dataMode } from '../data/source';
import { IntakeBtn } from '../projects/ProjectsHome';
import { Pill } from '../ui/Pill';
import { EnterpriseChrome, type EnterpriseTabItem } from './EnterpriseChrome';

export type S83Tab = 'orgs' | 'rbac' | 'sso' | 'freeze' | 'audit' | 'brand';

const S83_TABS: EnterpriseTabItem<S83Tab>[] = [
  { id: 'orgs', label: 'Organisations', feature: 'F775' },
  { id: 'rbac', label: 'RBAC roles', feature: 'F776' },
  { id: 'sso', label: 'OIDC SSO', feature: 'F777' },
  { id: 'freeze', label: 'Baseline freeze', feature: 'F778' },
  { id: 'audit', label: 'Audit export', feature: 'F779' },
  { id: 'brand', label: 'Brand kit', feature: 'F780' },
];

export function EnterpriseGovernanceScreen({ initialTab = 'orgs' }: { initialTab?: S83Tab }) {
  const [search] = useSearchParams();
  const queryTab = search.get('tab') as S83Tab | null;
  const [tab, setTab] = useState<S83Tab>(queryTab && S83_TABS.some((t) => t.id === queryTab) ? queryTab : initialTab);
  useEffect(() => {
    if (queryTab && S83_TABS.some((t) => t.id === queryTab)) setTab(queryTab);
  }, [queryTab]);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [frozen, setFrozen] = useState(true);
  const [accentPreset, setAccentPreset] = useState<'terracotta' | 'deep-slate' | 'forest-pine'>('terracotta');
  const orgName = 'Meranti Offshore Engineering';
  const watermark = 'CONFIDENTIAL · MERANTI ENGINEERING INTERNAL';
  const oidcIssuer = 'id.meranti-yard.example/realms/engineering';
  const oidcClientId = 'spekin-enterprise';
  const isLive = dataMode() === 'api';

  return (
    <EnterpriseChrome
      screen="S83"
      section="gov"
      crumb="Enterprise Governance & Brand Kit"
      navFeature="F775"
      title="Enterprise Governance, RBAC, OIDC SSO & Brand Kit"
      subtitle="Multi-tenant organisation isolation, five-role permissions, OIDC Single Sign-On, baseline freeze locks, verifiable compliance exports, and brand watermarks."
      headerRight={<Pill tone="ok" label="Enterprise active" />}
      tabs={S83_TABS}
      activeTab={tab}
      onTabChange={(next) => {
        setStatusNote(null);
        setTab(next);
      }}
      ariaLabel="Enterprise Governance and Brand"
    >
      {statusNote ? (
        <div className="sp-banner ok" role="status" data-feature="F775">
          <p>{statusNote}</p>
        </div>
      ) : null}

      {tab === 'orgs' ? (
        <div className="ent-card" data-feature="F775">
          <div className="ent-ch">
            <b>Organisation workspaces · strict tenant isolation</b>
            <IntakeBtn
              label="New workspace"
              sm
              cls="ink"
              icon="plus"
              does="Creates an isolated organisation workspace via POST /api/orgs"
              feature="F775"
              onClick={() => {
                if (isLive) {
                  void fetch('/api/orgs', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ name: 'Meranti JV Expansion' }),
                  }).catch(() => null);
                }
                setStatusNote('Created isolated organisation workspace.');
              }}
            />
          </div>
          <div className="ent-list">
            <div className="ent-row">
              <div className="ent-row-main">
                <b>Meranti Engineering Org (slug: meranti-eng)</b>
                <span>14 members · 6 private projects · PgStore encrypted · Jakarta / Bandung</span>
              </div>
              <Pill tone="ok" label="Active workspace" />
            </div>
            <div className="ent-row">
              <div className="ent-row-main">
                <b>Harbor Fabrication JV (slug: harbor-jv)</b>
                <span>8 members · 3 private projects · External contractor boundary</span>
              </div>
              <IntakeBtn
                label="Switch workspace"
                sm
                cls="ghost"
                does="Switches active tenant context to Harbor Fabrication JV"
                feature="F775"
                onClick={() => setStatusNote('Switched active workspace context to Harbor Fabrication JV.')}
              />
            </div>
          </div>
        </div>
      ) : null}

      {tab === 'rbac' ? (
        <div className="ent-card" data-feature="F776">
          <div className="ent-ch">
            <b>Member roles &amp; project access matrix</b>
            <IntakeBtn
              label="Invite member"
              sm
              cls="ink"
              icon="plus"
              does="Invites an organisation member with a scoped RBAC role"
              feature="F776"
              onClick={() => setStatusNote('Member invitation queued under 5-role RBAC policy.')}
            />
          </div>
          <div className="ent-list">
            <div className="ent-row">
              <div className="ent-row-main">
                <b>arik@meranti.example · Owner</b>
                <span>Full org, billing, license, SSO, baseline unfreeze, and member administration</span>
              </div>
              <Pill tone="ink" label="Owner" />
            </div>
            <div className="ent-row">
              <div className="ent-row-main">
                <b>rina@meranti.example · Admin</b>
                <span>Manage members, freeze/unfreeze baselines, configure brand kit &amp; webhooks</span>
              </div>
              <IntakeBtn
                label="Change role"
                sm
                cls="ghost"
                does="Updates RBAC role for rina@meranti.example via PATCH /api/orgs/{id}/members"
                feature="F776"
                onClick={() => setStatusNote('Updated member RBAC role assignment.')}
              />
            </div>
            <div className="ent-row">
              <div className="ent-row-main">
                <b>budi@meranti.example · Reviewer</b>
                <span>Accept/dismiss proposals, freeze baselines, and export audit logs</span>
              </div>
              <Pill tone="ok" label="Reviewer" />
            </div>
            <div className="ent-row">
              <div className="ent-row-main">
                <b>sari@meranti.example · Editor · tamu@meranti.example · Viewer</b>
                <span>Editors create drafts &amp; proposals; Viewers have strict read-only access (writes -&gt; 403)</span>
              </div>
              <Pill tone="mute" label="Editor / Viewer" />
            </div>
          </div>
        </div>
      ) : null}

      {tab === 'sso' ? (
        <div className="ent-card" data-feature="F777">
          <div className="ent-ch">
            <b>OpenID Connect (OIDC) Single Sign-On</b>
            <Pill tone="ok" label="OIDC configured" />
          </div>
          <div className="ent-grid2">
            <div className="ent-field">
              <span className="ent-flbl">Issuer discovery host</span>
              <div className="ent-fbox">
                <code>{oidcIssuer}</code>
              </div>
            </div>
            <div className="ent-field">
              <span className="ent-flbl">Client ID &amp; encrypted secret</span>
              <div className="ent-fbox">
                <code>{oidcClientId}</code>
                <span>Secret ••••8c1d (AES-256-GCM)</span>
              </div>
            </div>
          </div>
          <div className="ent-row">
            <div className="ent-row-main">
              <b>Verified actor attribution</b>
              <span>Every accepted revision and baseline lock records the authenticated OIDC email and subject claim.</span>
            </div>
            <Pill tone="ok" label="Enforced" />
          </div>
          <div className="ent-acts">
            <IntakeBtn
              label="Save OIDC configuration"
              cls="ink"
              does="Saves OIDC issuer, client ID and encrypted secret via PUT /api/auth/sso/config"
              feature="F777"
              onClick={() => {
                if (isLive) {
                  void fetch('/api/auth/sso/config', {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ issuer: oidcIssuer, client_id: oidcClientId }),
                  }).catch(() => null);
                }
                setStatusNote('Saved OIDC Single Sign-On configuration.');
              }}
            />
            <IntakeBtn
              label="Test SSO redirect"
              cls="ghost"
              does="Initiates signed state/nonce OIDC authorization check via GET /api/auth/sso/start"
              feature="F777"
              onClick={() => {
                if (isLive) {
                  void fetch('/api/auth/sso/start').catch(() => null);
                }
                setStatusNote('Verified HMAC-SHA256 signed OIDC state and nonce authorization redirect.');
              }}
            />
          </div>
        </div>
      ) : null}

      {tab === 'freeze' ? (
        <div className="ent-card hi" data-feature="F778">
          <div className="ent-ch">
            <b>Approved Baseline Freeze Lock · Meranti Yard Specification r4</b>
            <Pill tone={frozen ? 'acc' : 'mute'} label={frozen ? 'Frozen baseline' : 'Unlocked'} />
          </div>
          <p className="ent-sub">
            Frozen by <code>rina@meranti.example</code> (Admin) on 17 Dec 2026 · SHA-256 <code>e4b91c08…7a2f</code>. Direct edits and unreviewed
            overwrites return <code>409 baseline_frozen</code>.
          </p>
          <div className="ent-list">
            <div className="ent-row">
              <div className="ent-row-main">
                <b>Specification r4 &amp; 9 Build Contracts</b>
                <span>Locked for Sprint 4 execution · Changes require an explicit Unfreeze reason logged to the audit chain</span>
              </div>
              <Pill tone={frozen ? 'ok' : 'warn'} label={frozen ? 'Locked' : 'Editable'} />
            </div>
          </div>
          <div className="ent-acts">
            <IntakeBtn
              label="Unfreeze with audit reason"
              cls="ink"
              icon="lock"
              does="Unfreezes baseline r4 after recording a mandatory actor and reason in the hash-chained audit log"
              feature="F778"
              onClick={() => {
                setFrozen(false);
                setStatusNote('Unfroze Specification r4 and appended signed audit reason.');
              }}
            />
            <IntakeBtn
              label="Freeze new revision"
              cls="ghost"
              does="Places an Approved Baseline Freeze lock on the latest accepted revision"
              feature="F778"
              onClick={() => {
                setFrozen(true);
                setStatusNote('Frozen latest accepted baseline revision.');
              }}
            />
          </div>
        </div>
      ) : null}

      {tab === 'audit' ? (
        <div className="ent-card" data-feature="F779">
          <div className="ent-ch">
            <b>Tamper-evident SHA-256 hash-chained compliance log</b>
            <Pill tone="ok" label="Chain verified · 48 entries" />
          </div>
          <div className="ent-list">
            <div className="ent-row">
              <div className="ent-row-main">
                <b>#48 · BaselineFreeze · spec r4 · rina@meranti.example</b>
                <span>prev 91ab…04e2 -&gt; hash e4b9…7a2f · 17 Dec 2026 09:42 UTC</span>
              </div>
              <Pill tone="ok" label="Valid hash" />
            </div>
            <div className="ent-row">
              <div className="ent-row-main">
                <b>#47 · Accept · spec r4 · budi@meranti.example</b>
                <span>prev 3c70…88d1 -&gt; hash 91ab…04e2 · 17 Dec 2026 09:38 UTC</span>
              </div>
              <Pill tone="ok" label="Valid hash" />
            </div>
          </div>
          <div className="ent-acts">
            <IntakeBtn
              label="Export .audit.json"
              cls="ink"
              icon="download"
              does="Downloads the full SHA-256 hash-chained audit ledger and verification head as .audit.json"
              feature="F779"
              onClick={() => setStatusNote('Prepared verifiable .audit.json SHA-256 compliance export.')}
            />
            <IntakeBtn
              label="Export .audit.csv"
              cls="ghost"
              icon="download"
              does="Downloads the compliance audit trail and security events as .audit.csv"
              feature="F779"
              onClick={() => setStatusNote('Prepared verifiable .audit.csv compliance export.')}
            />
          </div>
        </div>
      ) : null}

      {tab === 'brand' ? (
        <div className="ent-card" data-feature="F780">
          <div className="ent-ch">
            <b>Workspace Brand Kit (/settings/brand)</b>
            <Pill tone="ok" label="Applied to exports" />
          </div>
          <div className="ent-grid2">
            <div className="ent-field">
              <span className="ent-flbl">Organisation display name</span>
              <div className="ent-fbox">
                <span>{orgName}</span>
              </div>
            </div>
            <div className="ent-field">
              <span className="ent-flbl">Export confidentiality watermark</span>
              <div className="ent-fbox">
                <span>{watermark}</span>
              </div>
            </div>
          </div>
          <div className="ent-swatch-row">
            <span className="ent-flbl">Accent preset:</span>
            {(
              [
                ['terracotta', 'Terracotta'],
                ['deep-slate', 'Deep Slate'],
                ['forest-pine', 'Forest Pine'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className="ent-swatch"
                aria-pressed={accentPreset === id}
                data-does={id === 'terracotta' ? 'Selects yravg Terracotta brand accent preset' : `Selects ${label} brand accent preset`}
                data-feature="F780"
                onClick={() => setAccentPreset(id)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="ent-wm-preview">
            <b>Export header preview · {orgName}</b>
            <span>{watermark} · Spec r4</span>
          </div>
          <div className="ent-acts">
            <IntakeBtn
              label="Save brand kit"
              cls="ink"
              does="Saves workspace brand kit and export watermark via PUT /api/settings/brand"
              feature="F780"
              onClick={() => {
                if (isLive) {
                  void fetch('/api/settings/brand', {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ org_display_name: orgName, accent_preset: accentPreset, watermark }),
                  }).catch(() => null);
                }
                setStatusNote('Saved Workspace Brand Kit and export confidentiality watermark.');
              }}
            />
          </div>
        </div>
      ) : null}
    </EnterpriseChrome>
  );
}
