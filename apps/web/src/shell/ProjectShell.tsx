import { lazy, Suspense, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { DemoProvider, useLocalize } from './demo-design';
import { sampleData, isStageId, type SampleStage, type StageId } from '../data/source';
const { MODEL, MODELS_USAGE } = sampleData;
import { useProjectData, useConnection } from '../data/provider';
import { useWorkspace, type SaveState } from '../state/workspace';
import { TopBar } from './TopBar';
import { StageBar } from './StageBar';
import { NotFound } from './NotFound';
import { DesignWorkArea } from './DesignWorkArea';
import { BackendWorkArea } from './BackendWorkArea';
import { PitchWorkArea, PITCH_SAVE } from '../planning/PitchWorkArea';
import { SkillsWorkArea } from '../skills/SkillsWorkArea';
import { SpecDepthWorkArea, isSpecDepthView } from '../spec/SpecDepthWorkArea';
import { DecisionLogWorkArea, type PlanningShellOverride } from '../planning/DecisionLogWorkArea';
import { TicketBoardWorkArea } from '../tickets/TicketBoardWorkArea';
import { AdrsGlossaryWorkArea, isRecordsView, type RecordsView } from '../records/AdrsGlossaryWorkArea';
import type { CanvasShellOverride } from '../canvas/FramesCanvasWorkArea';
const FramesCanvasWorkArea = lazy(() =>
  import('../canvas/FramesCanvasWorkArea').then((m) => ({ default: m.FramesCanvasWorkArea })),
);
import { CanvasStepWorkArea } from '../canvas/CanvasStepWorkArea';
import { ReviewAcceptWorkArea, type ReviewShellOverride } from '../review/ReviewAcceptWorkArea';
import { ReviewReportWorkArea, isReportView, type ReportShellOverride } from '../review/ReviewReportWorkArea';
import { TargetedChangeWorkArea } from '../review/TargetedChangeWorkArea';
import { StyleReviewWorkArea, type StyleShellOverride } from '../style/StyleReviewWorkArea';
import { ReferenceIntakeWorkArea, type IntakeShellOverride } from '../intake/ReferenceIntakeWorkArea';
import { CodingHandoffWorkArea, type HandoffMode, type HandoffShellOverride } from '../delivery/CodingHandoffWorkArea';
import { GenUiWorkArea, type GenUiMode, type GenUiShellOverride } from '../genui/GenUiWorkArea';
import { EnhancePromptWorkArea, type EnhanceShellOverride } from '../enhance/EnhancePromptWorkArea';
import { useLayoutTier } from '../mobile/layoutTier';
import { ResponsiveProjectShell } from '../mobile/ResponsiveProjectShell';
import { phoneTabFor } from '../mobile/PhoneStageTabs';
import { SamplePhoneTabs } from '../mobile/SamplePhoneTabs';
import { ModelsUsageWorkArea, isUsageMoment, isUsageSection, usagePct, type UsageMoment, type UsageSection } from '../models/ModelsUsageWorkArea';
import { DeliveryWorkArea, deliveryStageView, deliveryViewStage, isDeliveryView } from '../delivery/DeliveryWorkArea';
import { DesignSystemWorkArea, isDesignSystemState } from '../design-system/DesignSystemWorkArea';
import { ExportWorkArea, type ExportFormat, type ExportMode } from '../export/ExportWorkArea';
import { TicketDetailWorkArea } from '../tickets/TicketDetailWorkArea';
import { AgentInboxWorkArea, defaultInboxBusy, type AgentInboxShellOverride, type InboxMoment } from '../inbox/AgentInboxWorkArea';
import { ChatPanel } from './ChatPanel';
import { StageLayout, useStageLayout, type StageLayoutContext } from '../stage-layout/StageLayout';
import { StageWorkspace } from '../stage-layout/StageWorkspace';
import { OpenArtifactMenu } from '../stage-layout/StageMain';
import { STAGE_SCREEN } from '../stage-layout/stage-data';
import { demoReader, demoStageView } from '../stage-layout/demo-stage';
import { DEMO_SOURCE } from './TopBar';

// Item 91: the demo's stage screen (S65-S72) in the shared layout. It replaces the S35 stage placeholder;
// Release readiness, the planning tickets and Hand off stay reachable from it.
function DemoStageWorkArea({
  stage,
  tab,
  file,
  folder,
  onTab,
  onCloseFile,
  onOpenDelivery,
  onOpenTicket,
}: {
  stage: SampleStage;
  tab: string;
  file: string | null;
  folder: string;
  onTab: (id: string) => void;
  onCloseFile: () => void;
  onOpenDelivery?: (stage: SampleStage) => void;
  onOpenTicket?: (ticketId: string) => void;
}) {
  const view = useWorkspace((s) => s.view(stage.id));
  const setView = useWorkspace((s) => s.setView);
  const chatWidth = useWorkspace((s) => s.chatWidth);
  const chatCollapsed = useWorkspace((s) => s.chatCollapsed);
  const setChatWidth = useWorkspace((s) => s.setChatWidth);
  const toggleChatCollapsed = useWorkspace((s) => s.toggleChatCollapsed);
  const recordIntent = useWorkspace((s) => s.recordIntent);
  const layout = useStageLayout();
  const summary = layout?.view?.stages.find((s) => s.id === stage.id)?.summary ?? stage.text;
  const tone = stage.st === 'ring' || stage.st === 'half' ? 'mute' : stage.st;

  return (
    <StageWorkspace
      summary={summary}
      tab={tab}
      file={file}
      folder={folder}
      onTab={onTab}
      onCloseFile={onCloseFile}
      pill={[tone, stage.text]}
      extraTabs={
        stage.id === 'integration' || stage.id === 'deploy' || (stage.id === 'planning' && onOpenTicket) ? (
          <OpenArtifactMenu
            items={
              stage.id === 'planning' && onOpenTicket
                ? [
                    { icon: 'doc', name: 'T-05 Variance table flags', onSelect: () => onOpenTicket('T-05') },
                    { icon: 'doc', name: 'T-08 Drill down to cost lines', onSelect: () => onOpenTicket('T-08') },
                  ]
                : [{ icon: 'flag', name: 'Release readiness', onSelect: () => (onOpenDelivery ? onOpenDelivery(stage) : recordIntent('F104:release-readiness')) }]
            }
          />
        ) : null
      }
      checklist={
        <div className="sp-ready">
          <div className="t">{stage.name} stage</div>
          <p>Status: {stage.text}.</p>
        </div>
      }
      chat={(about) =>
        !chatCollapsed ? (
          <ChatPanel
            title={stage.name + ' chat'}
            sub={stage.text}
            ctxItems={[]}
            ctxFoot="Add artifacts to include them in the next run"
            placeholder={'Ask about ' + stage.name + '…'}
            draft={view.draft}
            model={MODEL}
            width={chatWidth}
            onResize={(delta) => setChatWidth((chatWidth ?? 344) + delta)}
            onHistory={() => recordIntent('F114:history')}
            onNewChat={() => setView(stage.id, { draft: '' })}
            onCollapse={toggleChatCollapsed}
            onRemoveCtx={() => {}}
            onAddCtx={() => recordIntent('F106:add')}
            onDraftChange={(draft) => setView(stage.id, { draft })}
            onAttach={() => recordIntent('F114:attach')}
            onMention={() => recordIntent('F106:mention')}
            onOpenModel={() => recordIntent('F107:model')}
            onSend={() => recordIntent('F114:send')}
          >
            {about}
            <div className="sp-ai">
              <div className="h">
                <span className="av">S</span>Spekin
              </div>
              <p>
                {stage.name} stage ({stage.text}). The stage part, Files and Readiness are the same in every project; sample data here.
              </p>
            </div>
          </ChatPanel>
        ) : null
      }
    />
  );
}

// S35 Project shell. Board: docs/design/spekin-canvas/project/S35-project-shell.dc.html (data-screen="S35").
type ProjectShellProps = Parameters<typeof ProjectShellView>[0];

/** S35 for one project. A demo card's project draws its own data in every stage (owner, 13 Dec 2026). */
export function ProjectShell(props: ProjectShellProps) {
  const { project: projectId = '' } = useParams();
  return (
    <DemoProvider projectId={projectId}>
      <ProjectShellView {...props} />
    </DemoProvider>
  );
}

function ProjectShellView({
  usageView = false,
  designSystemView = false,
  reportView = false,
  exportView = false,
  recordsView = false,
  planningView = false,
}: {
  usageView?: boolean;
  designSystemView?: boolean;
  reportView?: boolean;
  exportView?: boolean;
  recordsView?: boolean;
  /** /p/:project/planning has no :stage segment (routes.tsx PlanningRoute). */
  planningView?: boolean;
} = {}) {
  const { project: projectId = '', stage: stageParam } = useParams();
  const stage = planningView ? 'planning' : reportView ? 'testing' : exportView ? 'spec' : (stageParam ?? (recordsView ? 'spec' : 'design'));
  const navigate = useNavigate();
  const [search, setSearch] = useSearchParams();
  const section: UsageSection = isUsageSection(search.get('section')) ? (search.get('section') as UsageSection) : 'models';
  const moment: UsageMoment = isUsageMoment(search.get('moment')) ? (search.get('moment') as UsageMoment) : 'calm';
  const dsTab = search.get('tab');
  const designSystemState = isDesignSystemState(dsTab) ? dsTab : 'kit';
  const reportRev = search.get('rev');
  const initialReportView = isReportView(reportRev) ? reportRev : 'report';
  const exportFormatParam = search.get('format');
  const exportInitialMode: ExportMode =
    exportFormatParam === 'yb' ? 'yb' : exportFormatParam === 'zip' ? 'left' : 'md';
  const recordsType = search.get('type');
  const recordsMode: RecordsView = isRecordsView(recordsType) ? recordsType : 'glossary';
  // S37 keeps its artifact view in the query (never draft text): /p/meranti-yard/backend?view=contracts.
  const viewParam = search.get('view');
  const delivery = isDeliveryView(viewParam) ? viewParam : null;
  const depthParam = search.get('depth');
  const specDepth = stage === 'spec' && isSpecDepthView(depthParam) ? depthParam : null;
  // S21 Canvas step lives at /p/:project/design?artifact=canvas-step (frame id in the query; never comment text).
  const isCanvasStep = stage === 'design' && search.get('artifact') === 'canvas-step';
  // Planning artifacts live in the query (never prompt text): ?artifact=decisions (S05), pitch (S06), tickets (S15),
  // ticket-T-05 (S16). The bare /p/:project/planning URL is Decisions here; S04 is ?artifact=feature (routes.tsx PlanningRoute).
  const artifactParam = search.get('artifact');
  const ticketId = stage === 'planning' && artifactParam?.startsWith('ticket-') ? artifactParam.slice('ticket-'.length) : null;
  const planningArtifact =
    stage !== 'planning' || ticketId ? null : artifactParam === 'pitch' ? 'pitch' : artifactParam === 'tickets' ? 'tickets' : 'decisions';
  // S20 Agent inbox opens as a docked panel on any stage: /p/meranti-yard/:stage?inbox=1 (run id in query).
  const inboxOpen = !usageView && search.get('inbox') === '1';
  const inboxRun = search.get('run') ?? undefined;
  const inboxMomentParam = search.get('moment');
  const inboxMoment: InboxMoment | undefined =
    inboxMomentParam === 'cap' || inboxMomentParam === 'empty' ? inboxMomentParam : undefined;
  const [lang, setLang] = useState<'en' | 'id'>('en');
  const [panel, setPanel] = useState<string | null>(null);
  const [planningOverride, setPlanningOverride] = useState<PlanningShellOverride>({});
  const [pitchOverride, setPitchOverride] = useState<{ save?: SaveState }>({});
  const [specOverride, setSpecOverride] = useState<{ save?: SaveState; busy?: string }>({});
  const [reportOverride, setReportOverride] = useState<ReportShellOverride>({});
  const [inboxOverride, setInboxOverride] = useState<AgentInboxShellOverride | null>(null);
  const [designSub, setDesignSub] = useState<'shell' | 'canvas' | 'review' | 'targeted' | 'style' | 'intake' | 'handoff' | 'genui' | 'enhance'>('shell');
  const [handoffInitialMode, setHandoffInitialMode] = useState<HandoffMode>('select');
  const [genUiInitialMode, setGenUiInitialMode] = useState<GenUiMode>('stream');
  const [canvasOverride, setCanvasOverride] = useState<CanvasShellOverride>({});
  const [reviewOverride, setReviewOverride] = useState<ReviewShellOverride>({});
  const [styleOverride, setStyleOverride] = useState<StyleShellOverride>({});
  const [intakeOverride, setIntakeOverride] = useState<IntakeShellOverride>({});
  const [handoffOverride, setHandoffOverride] = useState<HandoffShellOverride>({});
  const [genUiOverride, setGenUiOverride] = useState<GenUiShellOverride>({});
  const [enhanceOverride, setEnhanceOverride] = useState<EnhanceShellOverride>({});
  const layoutTier = useLayoutTier();
  const save = useWorkspace((s) => s.save);
  const conflict = useWorkspace((s) => s.conflict);
  const setView = useWorkspace((s) => s.setView);
  const recordIntent = useWorkspace((s) => s.recordIntent);
  const { project, stages, usage, loading } = useProjectData(projectId);
  const connection = useConnection();
  // Loading draws nothing: the boards draw no spinner. In api mode the fetch resolves within the harness wait.
  const localizeStage = useLocalize();
  if (loading) return null;
  if (!project || !usage || !isStageId(stages, stage)) return <NotFound />;
  const currentStage = stages.find((s) => s.id === stage)!;
  // Item 91: the stage screens S65-S72 of the shared layout. The demo's own artifact screens (S04-S41) keep
  // their numbers; ?view=stage opens the shared stage screen of any stage, and Frontend, Integration and
  // Deployment (no artifact board of their own) open it by default.
  const stageScreen =
    !usageView && !designSystemView && !reportView && !exportView && !recordsView && !inboxOpen && !delivery && !ticketId &&
    (search.get('view') === 'stage' || stage === 'frontend' || stage === 'integration' || stage === 'deploy');
  const stageTab = search.get('tab') ?? 'part';
  const stageFile = search.get('file');
  const stageFolder = search.get('folder') ?? '';
  const stageHref = (params: Record<string, string>) => '/p/' + projectId + '/' + stage + '?' + new URLSearchParams({ view: 'stage', ...params }).toString();
  const layoutContext: StageLayoutContext = {
    kind: 'demo',
    source: DEMO_SOURCE,
    stage,
    stageName: currentStage.name,
    // A demo card's own words in its stage files and summaries (Meranti Yard maps to itself).
    view: localizeStage(demoStageView(projectId, project.name)),
    reader: demoReader,
    openFiles: (folder = '') => navigate(stageHref(folder ? { tab: 'files', folder } : { tab: 'files' })),
    openFile: (path) => navigate(stageHref({ file: path })),
  };
  const screenId = stageScreen
    ? STAGE_SCREEN[stage]
    : usageView
    ? 'S36'
    : designSystemView
      ? 'S14'
    : exportView
      ? 'S25'
    : recordsView
      ? 'S19'
    : inboxOpen
      ? 'S20'
    : delivery
      ? 'S37'
      : ticketId
        ? 'S16'
      : planningArtifact === 'tickets'
        ? 'S15'
      : planningArtifact === 'pitch'
        ? 'S06'
      : planningArtifact === 'decisions'
        ? (planningOverride.screen ?? 'S05')
      : isCanvasStep
        ? 'S21'
      : stage === 'spec'
        ? (specDepth ? 'S07' : 'S40')
      : stage === 'testing'
        ? 'S18'
      : stage === 'design' && designSub === 'canvas'
        ? (canvasOverride.screen ?? 'S29')
        : stage === 'design' && designSub === 'review'
          ? 'S33'
          : stage === 'design' && designSub === 'targeted'
            ? 'S32'
            : stage === 'design' && designSub === 'style'
              ? 'S30'
              : stage === 'design' && designSub === 'intake'
                ? 'S28'
                : stage === 'design' && designSub === 'handoff'
                  ? 'S34'
                  : stage === 'design' && designSub === 'genui'
                    ? 'S38'
                    : stage === 'design' && designSub === 'enhance'
                      ? 'S41'
                      : 'S35';
  const s36Usage = MODELS_USAGE[moment];
  const activeSave: SaveState =
    usageView || exportView
      ? save
      : designSystemView
        ? { status: 'saved' as const, tone: 'ok' as const, text: 'Saved 12:44' }
      : recordsView
        ? { status: 'saved', tone: 'ok', text: 'Saved 12:52' }
      : planningArtifact === 'pitch'
        ? (pitchOverride.save ?? PITCH_SAVE.proposal)
      : planningArtifact === 'decisions'
        ? (planningOverride.save ?? { status: 'saved', tone: 'ok', text: 'Saved 12:06' })
      : stage === 'spec' && specOverride.save
      ? specOverride.save
      : stage === 'design' && designSub === 'canvas' && canvasOverride.save
        ? canvasOverride.save
        : stage === 'design' && designSub === 'review' && reviewOverride.save
          ? reviewOverride.save
          : stage === 'design' && designSub === 'style' && styleOverride.save
            ? styleOverride.save
            : stage === 'design' && designSub === 'intake' && intakeOverride.save
              ? intakeOverride.save
              : stage === 'design' && designSub === 'handoff' && handoffOverride.save
                ? handoffOverride.save
                : stage === 'design' && designSub === 'genui' && genUiOverride.save
                  ? genUiOverride.save
                  : save;
  const activeBusy =
    usageView || designSystemView || exportView || recordsView || isCanvasStep
      ? undefined
      : inboxOpen
        ? (inboxOverride ? inboxOverride.busy : defaultInboxBusy(inboxMoment))
      : stage === 'spec'
      ? specOverride.busy
      : stage === 'testing'
      ? reportOverride.busy
      : stage === 'design' && designSub === 'shell' && !conflict
        ? '1 designing · 1 waiting'
        : undefined;
  const activeBusyNode = stage === 'design' && designSub === 'canvas' ? canvasOverride.busyNode : undefined;
  // IMP-39: with the server offline the shell says so in the save chip and draws no busy chip.
  const offline = connection.offline;
  const shownSave: SaveState = offline
    ? { status: 'conflict', tone: 'bad', text: 'Offline · kept on this device' }
    : activeSave;
  const shownBusy = offline ? undefined : activeBusy;
  const displayStage = stage === 'design' && designSub === 'review' && reviewOverride.stage ? reviewOverride.stage : stage;
  const displayProject =
    stage === 'design' && designSub === 'review' && reviewOverride.specRev
      ? { ...project, spec: reviewOverride.specRev }
      : stage === 'design' && designSub === 'style' && styleOverride.specRev
        ? { ...project, spec: styleOverride.specRev }
        : project;
  const displayStages =
    stage === 'design' && designSub === 'review' && reviewOverride.specRev === 'r15'
      ? stages.map((s) => (s.id === 'spec' ? { ...s, text: 'Ready · r15' } : s))
      : stages;
  const openDelivery = (from: StageId) => navigate('/p/' + projectId + '/' + from + '?view=' + deliveryStageView(from));

  // S61 (approved 13 Dec 2026): on a phone the link decides the tab; Spec, Records, Export and the Planning tabs are
  // drawn there, Design keeps T01.
  const phoneTab = layoutTier === 'phone' ? phoneTabFor(stage, exportView ? '/spec/export' : recordsView ? '/spec/records' : '', search.get('artifact')) : null;
  // Item 91: the stage screens (S65-S72) are the shared layout at every width; the approved phone drawings (S61 tabs,
  // T01 Design) stay for the demo's own artifact screens.
  if (phoneTab && !stageScreen && (stage === 'planning' || stage === 'spec')) {
    return <SamplePhoneTabs key={stage} projectId={projectId} projectName={project.name} stage={stage} tab={phoneTab} stages={stages} />;
  }
  if (layoutTier !== 'desktop' && !stageScreen) {
    return (
      <ResponsiveProjectShell
        tier={layoutTier}
        project={displayProject}
        usage={usage}
        stages={displayStages}
        currentStage={currentStage}
        onSwitchStage={(id) => {
          if (id === 'design') setDesignSub('shell');
          navigate('/p/' + projectId + '/' + id);
        }}
      />
    );
  }

  return (
    <StageLayout
      screen={screenId}
      panel={panel}
      context={layoutContext}
      top={
        <TopBar
          screen={screenId}
          project={displayProject}
          usage={
            usageView
              ? { ...usage, used: s36Usage.used, cap: s36Usage.cap }
              : stage === 'design' && designSub === 'enhance' && enhanceOverride.usage
                ? enhanceOverride.usage
                : usage
          }
          save={shownSave}
          busy={shownBusy}
          busyNode={activeBusyNode}
          plain={usageView}
          usagePct={usageView ? usagePct(s36Usage) : undefined}
          onOpenSwitcher={() => setPanel('switcher')}
          onOpenIncrement={() => setPanel('increment')}
          onOpenSpec={() => navigate('/p/' + projectId + '/spec?depth=detailed')}
          onOpenUsage={() => {
            if (usageView) setSearch({ section: 'limits', moment });
            else navigate('/p/' + projectId + '/usage?section=models');
          }}
          onOpenInbox={() => {
            const next = new URLSearchParams(search);
            if (inboxOpen) {
              next.delete('inbox');
              next.delete('run');
            } else {
              next.set('inbox', '1');
            }
            setInboxOverride(null);
            if (usageView) navigate('/p/' + projectId + '/spec?' + next.toString());
            else setSearch(next);
          }}
          lang={lang}
          onLang={setLang}
        />
      }
      stageBar={
        <StageBar
          stages={displayStages}
          current={displayStage}
          onSwitch={(id) => {
            if (id === 'design') setDesignSub('shell');
            // Item 91 (Aside review, 14 Dec): from a stage screen the stage bar opens the next stage's stage screen.
            navigate('/p/' + projectId + '/' + id + (stageScreen ? '?view=stage' : ''));
          }}
          onReadiness={() => setPanel('readiness')}
        />
      }
    >
          {stageScreen ? (
            <DemoStageWorkArea
              key={stage}
              stage={currentStage}
              tab={stageTab}
              file={stageFile}
              folder={stageFolder}
              onTab={(id) => navigate(stageHref(id === 'part' ? {} : { tab: id }))}
              onCloseFile={() => navigate(stageHref({}))}
              onOpenDelivery={(s) => openDelivery(s.id)}
              onOpenTicket={(id) => navigate('/p/' + projectId + '/planning?artifact=ticket-' + id)}
            />
          ) : usageView ? (
            <ModelsUsageWorkArea
              key={section + ':' + moment}
              section={section}
              moment={moment}
              onSection={(next) => setSearch({ section: next, moment })}
              onExit={(tab) => {
                setView('design', { tab });
                navigate('/p/' + projectId + '/design');
              }}
              onIntent={recordIntent}
            />
          ) : designSystemView ? (
            <DesignSystemWorkArea
              state={designSystemState}
              onStateChange={(next) => setSearch(next === 'gap' ? { tab: next, gap: 'GAP-01' } : { tab: next })}
              onOpenReview={() => {
                setDesignSub('review');
                navigate('/p/' + projectId + '/design');
              }}
              onOpenCanvas={() => {
                setDesignSub('canvas');
                navigate('/p/' + projectId + '/design');
              }}
              onOpenUsage={() => navigate('/p/' + projectId + '/usage?section=models')}
            />
          ) : exportView ? (
            <ExportWorkArea
              initialMode={exportInitialMode}
              onFormatChange={(next: ExportFormat) => setSearch({ format: next }, { replace: true })}
              onCloseExport={() => navigate('/p/' + projectId + '/spec')}
              onOpenHandoff={() => {
                setHandoffInitialMode('select');
                setDesignSub('handoff');
                navigate('/p/' + projectId + '/design');
              }}
              onOpenReview={() => {
                setDesignSub('review');
                navigate('/p/' + projectId + '/design');
              }}
            />
          ) : recordsView ? (
            <AdrsGlossaryWorkArea
              key={recordsMode}
              view={recordsMode}
              onView={(next) => setSearch({ type: next })}
              onOpenSpec={() => navigate('/p/' + projectId + '/spec')}
              onIntent={recordIntent}
            />
          ) : inboxOpen ? (
            <AgentInboxWorkArea
              key={inboxMoment ?? 'live'}
              initialOpenRun={inboxRun}
              moment={inboxMoment}
              onClose={() => {
                const next = new URLSearchParams(search);
                next.delete('inbox');
                next.delete('run');
                setInboxOverride(null);
                setSearch(next);
              }}
              onSelectRun={(runId) => {
                const next = new URLSearchParams(search);
                next.set('inbox', '1');
                if (runId) next.set('run', runId);
                else next.delete('run');
                setSearch(next, { replace: true });
              }}
              onOpenUsage={() => navigate('/p/' + projectId + '/usage?section=limits')}
              onOpenReview={() => {
                setDesignSub('review');
                navigate('/p/' + projectId + '/design');
              }}
              onOpenHandoff={() => {
                setHandoffInitialMode('select');
                setDesignSub('handoff');
                navigate('/p/' + projectId + '/design');
              }}
              onShellOverride={setInboxOverride}
            />
          ) : delivery ? (
            <DeliveryWorkArea
              view={delivery}
              onView={(next) => navigate('/p/' + projectId + '/' + deliveryViewStage(next) + '?view=' + next)}
              onIntent={recordIntent}
            />
          ) : stage === 'design' ? (
            isCanvasStep ? (
              <CanvasStepWorkArea
                onOpenTickets={() => navigate('/p/' + projectId + '/planning?artifact=tickets')}
                onOpenHandoff={() => {
                  setHandoffInitialMode('select');
                  setDesignSub('handoff');
                  navigate('/p/' + projectId + '/design');
                }}
              />
            ) : designSub === 'canvas' ? (
              <Suspense fallback={<div className="sp-main" />}><FramesCanvasWorkArea onShellOverride={setCanvasOverride} /></Suspense>
            ) : designSub === 'review' ? (
              <ReviewAcceptWorkArea
                onShellOverride={setReviewOverride}
                onOpenHandoff={(stale) => {
                  setHandoffInitialMode(stale ? 'stale' : 'select');
                  setDesignSub('handoff');
                }}
              />
            ) : designSub === 'targeted' ? (
              <TargetedChangeWorkArea onLeaveTargeted={() => setDesignSub('shell')} />
            ) : designSub === 'style' ? (
              <StyleReviewWorkArea onShellOverride={setStyleOverride} />
            ) : designSub === 'intake' ? (
              <ReferenceIntakeWorkArea
                onShellOverride={setIntakeOverride}
                onOpenShell={() => setDesignSub('shell')}
                onOpenStyle={() => setDesignSub('style')}
              />
            ) : designSub === 'handoff' ? (
              <CodingHandoffWorkArea
                key={handoffInitialMode}
                initialMode={handoffInitialMode}
                onShellOverride={setHandoffOverride}
                onOpenShell={() => setDesignSub('shell')}
                onOpenReview={() => setDesignSub('review')}
              />
            ) : designSub === 'genui' ? (
              <GenUiWorkArea
                key={genUiInitialMode}
                initialMode={genUiInitialMode}
                onShellOverride={setGenUiOverride}
                onOpenReview={() => setDesignSub('review')}
                onOpenStyle={() => setDesignSub('style')}
                onOpenHandoff={() => {
                  setHandoffInitialMode('select');
                  setDesignSub('handoff');
                }}
              />
            ) : designSub === 'enhance' ? (
              <EnhancePromptWorkArea
                capped={moment === 'capped' || usage.used >= usage.cap}
                onShellOverride={setEnhanceOverride}
                onOpenShell={() => setDesignSub('shell')}
                onOpenStyle={() => setDesignSub('style')}
                onOpenUsage={() => navigate('/p/' + projectId + '/usage?section=models')}
              />
            ) : (
              <DesignWorkArea
                onOpenCanvas={() => setDesignSub('canvas')}
                onOpenReview={() => setDesignSub('review')}
                onOpenTargeted={() => setDesignSub('targeted')}
                onOpenStyle={() => setDesignSub('style')}
                onOpenIntake={() => setDesignSub('intake')}
                onOpenHandoff={() => {
                  setHandoffInitialMode('select');
                  setDesignSub('handoff');
                }}
                onOpenGenUi={(m) => {
                  setGenUiInitialMode(m);
                  setDesignSub('genui');
                }}
                onOpenUsage={() => navigate('/p/' + projectId + '/usage?section=models')}
                onOpenDesignSystem={() => navigate('/p/' + projectId + '/design/system')}
                onOpenEnhance={() => setDesignSub('enhance')}
              />
            )
          ) : ticketId ? (
            <TicketDetailWorkArea
              key={ticketId}
              ticketId={ticketId}
              onSelectTicket={(id) => navigate('/p/' + projectId + '/planning?artifact=ticket-' + id)}
              onBackToBoard={() => navigate('/p/' + projectId + '/planning?artifact=tickets')}
              onIntent={recordIntent}
            />
          ) : planningArtifact === 'tickets' ? (
            <TicketBoardWorkArea
              onOpenTicket={(id) => navigate('/p/' + projectId + '/planning?artifact=ticket-' + id)}
              onOpenCanvasStep={() => navigate('/p/' + projectId + '/design?artifact=canvas-step')}
            />
          ) : planningArtifact === 'pitch' ? (
            <PitchWorkArea onShellOverride={setPitchOverride} />
          ) : planningArtifact === 'decisions' ? (
            <DecisionLogWorkArea onShellOverride={setPlanningOverride} />
          ) : stage === 'backend' ? (
            <BackendWorkArea onOpenDelivery={() => openDelivery('backend')} />
          ) : stage === 'spec' ? (
            specDepth ? (
              <SpecDepthWorkArea
                initialView={specDepth}
                onDepthChange={(next) => setSearch({ depth: next })}
              />
            ) : (
              <SkillsWorkArea
                onShellOverride={setSpecOverride}
                onOpenExport={() => navigate('/p/' + projectId + '/spec/export')}
                onOpenRecords={() => navigate('/p/' + projectId + '/spec/records?type=glossary')}
              />
            )
          ) : stage === 'testing' ? (
            <ReviewReportWorkArea
              initialView={initialReportView}
              onShellOverride={setReportOverride}
              onOpenReview={() => {
                setDesignSub('review');
                navigate('/p/' + projectId + '/design');
              }}
            />
          ) : (
            <DemoStageWorkArea
              key={stage}
              stage={currentStage}
              tab={stageTab}
              file={stageFile}
              folder={stageFolder}
              onTab={(id) => navigate(stageHref(id === 'part' ? {} : { tab: id }))}
              onCloseFile={() => navigate(stageHref({}))}
              onOpenDelivery={(s) => openDelivery(s.id)}
              onOpenTicket={(id) => navigate('/p/' + projectId + '/planning?artifact=ticket-' + id)}
            />
          )}
    </StageLayout>
  );
}
