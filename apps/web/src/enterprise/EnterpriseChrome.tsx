import type { ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { SPEKIN_HOME } from '../home-path';
import { IntakeBtn } from '../projects/ProjectsHome';
import { Icon, type IconName } from '../ui/Icon';

export type EnterpriseSection = 'ai' | 'worktree' | 'gov' | 'billing';

export interface EnterpriseTabItem<T extends string = string> {
  id: T;
  label: string;
  feature: string;
}

export function EnterpriseChrome<T extends string>({
  screen,
  section,
  crumb,
  navFeature,
  title,
  subtitle,
  headerRight,
  tabs,
  activeTab,
  onTabChange,
  ariaLabel,
  children,
}: {
  screen: 'S81' | 'S82' | 'S83' | 'S84';
  section: EnterpriseSection;
  crumb: string;
  navFeature: string;
  title: string;
  subtitle: string;
  headerRight: ReactNode;
  tabs: EnterpriseTabItem<T>[];
  activeTab: T;
  onTabChange: (id: T) => void;
  ariaLabel: string;
  children: ReactNode;
}) {
  const navigate = useNavigate();
  const navItems: { id: EnterpriseSection; path: string; label: string; icon: IconName; does: string }[] = [
    {
      id: 'ai',
      path: '/settings/ai',
      label: 'AI Runner & MCP',
      icon: 'spark',
      does: 'Opens AI Runner, live planning artifacts, skills library and MCP connector (S81)',
    },
    {
      id: 'worktree',
      path: '/settings/worktree',
      label: 'Worktree & Gate',
      icon: 'code',
      does: 'Opens Worktree coding proposals, real check runner and release tags (S82)',
    },
    {
      id: 'gov',
      path: '/settings/enterprise',
      label: 'Governance & Brand',
      icon: 'lock',
      does: 'Opens Organisation workspaces, RBAC, OIDC SSO, baseline freeze and brand kit (S83)',
    },
    {
      id: 'billing',
      path: '/settings/billing',
      label: 'Billing & Legal',
      icon: 'layers',
      does: 'Opens Plans, 14-day evaluation, SPK1 license verification and bilingual legal pages (S84)',
    },
  ];

  return (
    <div className="ap-root" data-screen={screen}>
      <div className="int-app">
        <header className="sp-top">
          <button
            type="button"
            className="sp-mark"
            aria-label="Back to Spekin Home"
            data-does="Returns to Projects home"
            data-feature={navFeature}
            onClick={() => navigate(SPEKIN_HOME)}
          >
            S
          </button>
          <span className="int-crumb">Spekin</span>
          <span className="sp-sep" />
          <span className="int-crumb">{crumb}</span>
          <span className="sp-fill" />
          <IntakeBtn label="Back to Home" sm cls="plain" does="Returns to Projects home" feature={navFeature} onClick={() => navigate(SPEKIN_HOME)} />
        </header>

        <div className="int-body">
          <nav className="int-rail" aria-label="Enterprise workspace navigation">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                className="int-nav"
                aria-current={section === item.id ? 'page' : undefined}
                data-does={item.does}
                data-feature={navFeature}
                onClick={() => navigate(item.path)}
              >
                <Icon name={item.icon} size={15} />
                {item.label}
              </button>
            ))}
            <div className="int-rfoot">
              <button
                type="button"
                className="int-nav"
                data-does="Opens Workspace Settings (S79)"
                data-feature={navFeature}
                onClick={() => navigate('/settings')}
              >
                <Icon name="server" size={15} />
                Settings
              </button>
              <div className="int-user">
                <Icon name="lock" size={15} />
                <span>
                  <b>Meranti Org</b>Hybrid FsStore + PgStore
                </span>
              </div>
            </div>
          </nav>

          <section className="int-main" aria-label={ariaLabel}>
            <div className="ent-wrap">
              <div className="ent-head">
                <div>
                  <h1>{title}</h1>
                  <p>{subtitle}</p>
                </div>
                <div className="ent-head-acts">{headerRight}</div>
              </div>

              <div className="ent-tabs" role="tablist">
                {tabs.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    className="ent-tab"
                    aria-selected={activeTab === t.id}
                    data-does={`Switches view to ${t.label}`}
                    data-feature={t.feature}
                    onClick={() => onTabChange(t.id)}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {children}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
