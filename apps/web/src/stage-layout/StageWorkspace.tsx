// Item 91: the stage screen S65-S72 (chat column with About this stage, the stage part tab, Files,
// viewer, Readiness with Tasks) for adapters whose stage has no richer screen of its own.
import type { ReactNode } from 'react';
import { cleanFiles } from '../linked/linked-helpers';
import { DeploymentSummaryCard } from '../stages/RealStageViews';
import { BoardsPart, ModulesPart, PlansPart, SpecPart, allStageFiles } from './StageParts';
import { useStageLayout } from './StageLayout';
import { AboutStage, StageMain } from './StageMain';
import { branchLabel, STAGE_PART_TAB, type StageView } from './stage-data';

/** The stage's own part (F723-F734) over the project's files, the same component for every type. */
export function StagePart({ view }: { view: StageView }) {
  const layout = useStageLayout();
  if (!layout || !layout.reader) return null;
  const { stage, stageName, reader, openFile, openFiles, openBoard } = layout;
  const files = cleanFiles(view.stages.find((s) => s.id === stage)?.files ?? []);
  if (stage === 'planning') return <PlansPart view={view} files={files} source={reader} onOpenFile={openFile} onShowFiles={openFiles} />;
  if (stage === 'spec') return <SpecPart view={view} files={files} source={reader} onOpenFile={openFile} onShowFiles={() => openFiles('')} />;
  if (stage === 'design') return <BoardsPart files={files} allFiles={allStageFiles(view)} onOpenFile={openFile} onOpenBoard={openBoard} />;
  if (stage === 'deploy') {
    const latest = view.releases[0];
    return (
      <div className="lp-dep" data-feature="F734">
        <DeploymentSummaryCard
          hostLabel={view.site.url ? view.site.url.replace(/^https?:\/\//, '') : 'No site address set'}
          siteState={view.site.status === 'up' || view.site.status === 'slow' || view.site.status === 'down' ? view.site.status : 'checking'}
          version={latest ? latest.tag : 'None yet'}
          versionSub={latest ? latest.commit : 'a version tag is a release'}
          mergesText={view.git ? String(view.git.ahead) : '–'}
          mergesSub="commits not pushed"
          linked={Boolean(view.path)}
          folderText={view.path || 'No folder linked'}
          {...(view.path ? { folderPath: view.path } : {})}
          folderSub={view.git ? branchLabel(view.git) : 'No git'}
        />
      </div>
    );
  }
  return <ModulesPart view={view} stageId={stage} stageName={stageName} files={files} onOpenFile={openFile} onShowFiles={openFiles} />;
}

export function StageWorkspace({
  chat,
  summary,
  tab,
  file,
  folder,
  onTab,
  onCloseFile,
  checklist,
  pill,
  banner,
  primary,
  extraTabs,
}: {
  /** The project's own chat panel for this stage; About this stage (F720) is placed above its messages. */
  chat: (about: ReactNode) => ReactNode;
  summary: string;
  tab: string;
  file: string | null;
  folder?: string;
  onTab: (id: string) => void;
  onCloseFile: () => void;
  checklist?: ReactNode;
  pill?: [string, string];
  banner?: ReactNode;
  /** Extra controls after the Files tab (e.g. the Open an artifact menu). */
  extraTabs?: ReactNode;
  /** A richer first tab the project already has for this stage (e.g. native contracts); the part tab follows. */
  primary?: { label: string; icon: 'doc' | 'grid' | 'check' | 'globe' | 'frame' | 'list'; feature: string; body: ReactNode };
}) {
  const layout = useStageLayout();
  if (!layout) return null;
  const part = STAGE_PART_TAB[layout.stage];
  const tabs = [...(primary ? [{ id: 'primary', label: primary.label, icon: primary.icon, feature: primary.feature }] : []), { id: 'part', ...part }];
  const active = tab === 'files' ? 'files' : primary && tab !== 'part' ? 'primary' : 'part';
  return (
    <>
      {chat(<AboutStage name={layout.stageName} summary={summary} />)}
      <StageMain
        label={layout.stageName}
        tabs={tabs}
        active={active}
        onTab={onTab}
        file={file}
        folder={folder}
        onCloseFile={onCloseFile}
        banner={banner}
        extraTabs={extraTabs}
        checklist={checklist}
        pill={pill}
      >
        {active === 'primary' && primary ? primary.body : layout.view ? <StagePart view={layout.view} /> : null}
      </StageMain>
    </>
  );
}
