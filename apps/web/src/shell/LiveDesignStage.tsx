import { FilesTab, StagePartTab } from '../stage-layout/FilesTab';
import { type ReactNode } from 'react';
import { useEffect } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router';
import { installShareHeader } from '../data/frame-board';
import { type LiveChat } from '../data/chat';
import type { LiveProject } from '../data/live';
import { LiveDesignSystemScreen } from '../design-system/LiveDesignSystemScreen';
import { liveReferences, type LiveReferences } from '../intake/live-references';
import { LiveReferencesScreen } from '../intake/LiveReferencesScreen';
import { liveStyle, type LiveStyle } from '../style/live-style';
import { LiveStyleScreen } from '../style/LiveStyleScreen';
import { designPath, type DesignTab } from './designPath';
import { LiveDesign } from './LiveDesign';

// The Design stage of a real project: the frames (card OD-A3) and, beside them, S28 references,
// S30 style and S14 design system (card OD-A5). Which one shows is in the address, so a reload keeps
// it. Sample mode never draws this.

const TABS: { id: DesignTab; name: string; does: string }[] = [
  { id: 'frames', name: 'Design frames', does: 'Shows the pages the agent drew' },
  { id: 'references', name: 'References', does: 'Shows the reference images of this project' },
  { id: 'style', name: 'Style', does: 'Shows the style learned from the references' },
  { id: 'system', name: 'Design system', does: 'Shows the DESIGN.md of this project' },
];

function DesignTabs({ projectId, tab }: { projectId: string; tab: DesignTab }) {
  const navigate = useNavigate();
  return (
    <div className="sp-tabs" role="tablist" aria-label="Design artifacts" data-feature="F104">
      {TABS.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          className="sp-tab"
          aria-selected={t.id === tab}
          data-does={t.does + '; tabs are artifacts, not stages'}
          data-feature="F104"
          onClick={() => navigate(designPath(projectId, t.id))}
        >
          {t.name}
        </button>
      ))}
      <FilesTab />
      <StagePartTab onClick={() => navigate('/p/' + encodeURIComponent(projectId) + '/design?tab=part')} />
      <span className="sp-fill" />
    </div>
  );
}

export function LiveDesignStage({
  project,
  chat,
  banner,
  references = liveReferences,
  styles = liveStyle,
}: {
  project: LiveProject;
  chat: LiveChat;
  /** The shell's own banner for the work area (stage readiness). */
  banner?: ReactNode;
  references?: (projectId: string) => LiveReferences;
  styles?: (projectId: string) => LiveStyle;
}) {
  const location = useLocation();
  const [search] = useSearchParams();
  const asked = search.get('artifact');
  const share = search.get('share');
  useEffect(() => {
    if (!share) return;
    return installShareHeader(share);
  }, [share]);
  const tab: DesignTab = location.pathname.endsWith('/design/system')
    ? 'system'
    : asked === 'references' || asked === 'style' || asked === 'frames'
      ? asked
      : 'frames';
  const top = (
    <>
      <DesignTabs projectId={project.id} tab={tab} />
      {banner}
    </>
  );
  if (tab === 'frames') return <LiveDesign project={project} chat={chat} banner={top} canWrite={share ? false : undefined} />;
  const props = { project, chat, banner: top };
  if (tab === 'references') return <LiveReferencesScreen {...props} references={references(project.id)} style={styles(project.id)} />;
  if (tab === 'style') return <LiveStyleScreen {...props} references={references(project.id)} style={styles(project.id)} />;
  return <LiveDesignSystemScreen {...props} style={styles(project.id)} />;
}
