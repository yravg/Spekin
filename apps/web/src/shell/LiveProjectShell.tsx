import { SPEKIN_HOME } from '../home-path';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import type { PlanningArtifact } from '@spekin/contracts';
import { acceptArtifact } from '../data/api';
import { liveChat, type LiveChat } from '../data/chat';
import { liveProjects, type LiveOpened, type LiveProjects } from '../data/live';
import { odClient, type OdClient } from '../data/od';
import { odRunClient, type OdRunClient } from '../data/od-run';
import { isDemoProjectId, isStageId, REAL_SAMPLE_PROJECT_ID, SAMPLE_PROJECT_ID, type DataMode, type SampleStage, type StageId } from '../data/source';
import { LiveContractsStage, LiveDeploymentStage } from '../stages/LiveStageScreen';
import { LiveHandoffScreen } from '../delivery/LiveHandoffScreen';
import { LiveExportScreen } from '../export/LiveExportScreen';
import type { LiveReferences } from '../intake/live-references';
import type { LiveBundle } from '../delivery/live-bundle';
import { useLayoutTier } from '../mobile/layoutTier';
import { LiveMobileDesign, type MobileDesignDeps } from '../mobile/LiveMobileDesign';
import { LiveMobileHandoff } from '../mobile/LiveMobileHandoff';
import { LivePhoneTabs } from '../mobile/LivePhoneTabs';
import { phoneTabFor } from '../mobile/PhoneStageTabs';
import { LiveMobileShell, MobileStacked, type MobileChrome } from '../mobile/LiveMobileShell';
import type { MobileTab } from '../mobile/T01Parts';
import type { LiveStyle } from '../style/live-style';
import { LiveAgentsCard, LiveCliUsageCard } from '../models/LiveAgents';
import { ARTIFACTS, livePlanning, type LivePlanning } from '../planning/live-planning';
import { LiveBreakdownScreen } from '../planning/LiveBreakdownScreen';
import { LivePlanningScreen } from '../planning/LivePlanningScreen';
import { LivePrdInterviewScreen } from '../planning/LivePrdInterviewScreen';
import { LIVE_DOMAINS } from '../projects/ProjectsHome';
import { Btn } from '../ui/Button';
import { Pill } from '../ui/Pill';
import { LiveDesignStage } from './LiveDesignStage';
import { NavMark } from './NavMark';
import { NotFound } from './NotFound';
import { StageBar } from './StageBar';
import { InspectorRow } from './Inspector';
import { StageLayout, type StageLayoutContext } from '../stage-layout/StageLayout';
import { LinkedCanvasBoard } from '../stage-layout/LinkedCanvasBoard';
import { encodeRelPath } from '../stage-layout/parse-board-html';
import { allStageFiles } from '../stage-layout/StageParts';
import { classifyDesignFiles } from '../linked/linked-helpers';
import { StageColumn, AboutStage, ReadinessInspector } from '../stage-layout/StageMain';
import { StageHost, type OlderView } from '../stage-layout/StageHost';
import { LiveRunChat } from './LiveChatParts';
import { designPath } from './designPath';
import { FolderActions, SourceParts } from '../stage-layout/SourceParts';
import { STAGE_SCREEN } from '../stage-layout/stage-data';
import { countSpecRequirements, useNativeStageData } from '../stage-layout/native-stage';
import { keepLang, readLang, WORDS, type Lang, type LiveWords } from './live-words';
import { openPalette } from '../workspace/Palette';
import { Icon } from '../ui/Icon';
import { ScreenChip } from '../workspace/ScreenChip';

// S35 for a real project in live mode (cards OD-A2, OD-A3 and OD-A7): the project's own name and
// eight stages, from the engine and the Rust server; on Planning and Specification the artifacts a
// planning run writes (S04 to S07), on Design the chat that runs an agent with its frames and the
// style screens (S28, S30, S14; card OD-A5). A stage
// with no live data yet says so and offers the next action; nothing here comes from the sample.

export type LiveView = 'stage' | 'usage';

/** In live mode every project is a real one, except the seeded sample projects and the demo cards. */
export const isLiveProject = (mode: DataMode, id: string) =>
  mode === 'api' && id !== SAMPLE_PROJECT_ID && id !== REAL_SAMPLE_PROJECT_ID && !isDemoProjectId(id);

/** The one sentence for a project with nothing saved in Spekin (audit F-03). */
export const NOTHING_SAVED = WORDS.en.nothingSaved;

/** What a stage after Design waits for, in the order the work happens (audit F-01, F-02). */
export type StageGap = 'nothing' | 'spec' | 'frame' | 'results';

export function stageGap(facts: { nothing: boolean; specAccepted: boolean; frameAccepted: boolean }): StageGap {
  if (facts.nothing) return 'nothing';
  if (!facts.specAccepted) return 'spec';
  if (!facts.frameAccepted) return 'frame';
  return 'results';
}

type State = { at: 'loading' } | { at: 'failed'; detail: string } | { at: 'opened'; opened: LiveOpened };

function Message({ screen, title, children }: { screen: string; title: string; children: React.ReactNode }) {
  return (
    <div className="ap-root ap-live-message" data-screen={screen}>
      <div>
        <h1>{title}</h1>
        {children}
        <p>
          <Link to={SPEKIN_HOME} data-does="Goes to Projects home" data-feature="F103">
            Go to Projects home
          </Link>
        </p>
      </div>
    </div>
  );
}

function Stage({
  stage,
  gap,
  w,
  go,
  onAgents,
}: {
  stage: SampleStage;
  gap: StageGap;
  w: LiveWords;
  go: (to: 'planning' | 'spec' | 'design' | 'handoff' | 'link') => void;
  onAgents: () => void;
}) {
  const words = w.stages[stage.id];
  const missing = gap === 'nothing' ? w.nothingSaved : gap === 'spec' ? w.needSpec : gap === 'frame' ? w.needFrame : w.results(words.missing);
  return (
      <div className="sp-doc ap-live-doc" data-gap={gap}>
        <div className="meta">
          <Pill tone="mute" label={stage.text} />
          <span>
            {w.stage} {stage.n} · {w.stageNames[stage.id]}
          </span>
        </div>
        <h2>{w.stageNames[stage.id]}</h2>
        <p>
          <b>{w.nothingHere}</b> {words.what}
        </p>
        <h3>{w.whatIsMissing}</h3>
        <p>{missing}</p>
        <div className="ap-live-actions">
          {gap === 'nothing' ? (
            <>
              <Btn label={w.goPlanning} cls="ink" does="Opens the Planning stage of this project" feature="F102" onClick={() => go('planning')} />
              <Btn label={w.linkFolder} cls="ghost" does="Opens Link a folder on Projects home, to link the folder that holds this project's work" feature="LINK" onClick={() => go('link')} />
            </>
          ) : gap === 'spec' ? (
            <Btn label={w.goSpec} cls="ink" does="Opens the Specification stage of this project" feature="F102" onClick={() => go('spec')} />
          ) : gap === 'frame' ? (
            <Btn label={w.goDesign} cls="ink" does="Opens the Design stage of this project" feature="F102" onClick={() => go('design')} />
          ) : (
            <Btn label={w.openHandoff} cls="ink" does="Opens the Design hand-off: the accepted frames and spec your agent builds from" feature="F102" onClick={() => go('handoff')} />
          )}
          <Btn label={w.seeAgents} cls="ghost" does="Opens Models and usage: the agents the engine found and the credits of this project" feature="F111" onClick={onAgents} />
        </div>
      </div>
  );
}

/** S35's upstream list (F108), now the checklist of the shared Readiness inspector: each stage before this one, a way back to it. */
function Upstream({ stage, stages, w, go }: { stage: SampleStage; stages: SampleStage[]; w: LiveWords; go: (to: 'planning' | 'spec' | 'design') => void }) {
  const tone = (st: SampleStage['st']) => (st === 'ring' || st === 'half' ? 'mute' : st);
  return (
    <div className="spk-upstream" aria-label={w.upstream}>
      {stages
        .filter((s) => s.n < stage.n)
        .map((s) => (
          <InspectorRow
            key={s.id}
            id={String(s.n).padStart(2, '0')}
            name={w.stageNames[s.id]}
            sub={s.text}
            pill={[tone(s.st), s.text]}
            onClick={() => go(s.id === 'planning' ? 'planning' : s.id === 'spec' ? 'spec' : 'design')}
          />
        ))}
    </div>
  );
}

export function LiveProjectShell({
  view = 'stage',
  stage: fixedStage,
  projects = liveProjects,
  engine = odClient,
  chats = liveChat,
  choices = odRunClient,
  plannings,
  design = {},
}: {
  view?: LiveView;
  /** The stage of a route that has no `:stage` segment. */
  stage?: StageId;
  projects?: LiveProjects;
  engine?: OdClient;
  chats?: (projectId: string) => LiveChat;
  choices?: Pick<OdRunClient, 'agentChoice' | 'chooseAgent'>;
  plannings?: (projectId: string) => LivePlanning;
  /** The Design stage's stores; the app's own unless a test gives them. */
  design?: MobileDesignDeps & { bundle?: LiveBundle; references?: (projectId: string) => LiveReferences; styles?: (projectId: string) => LiveStyle };
}) {
  const { project: id = '', stage: stageParam } = useParams();
  const navigate = useNavigate();
  const [state, setState] = useState<State>({ at: 'loading' });
  const [readiness, setReadiness] = useState(false);
  const [lang, setLang] = useState<Lang>(readLang);
  const w = WORDS[lang];
  const tier = useLayoutTier();
  // Pages waiting for a decision, as the phone and tablet Review tab counted them last.
  const [pages, setPages] = useState({ of: '', waiting: 0 });
  const onWaiting = useCallback((waiting: number) => setPages({ of: id, waiting }), [id]);

  // Only the newest read may draw: switching projects drops an older answer.
  const reading = useRef(0);
  const read = useCallback(async (silent = false) => {
    const mine = ++reading.current;
    if (!silent) {
      setState((cur) => (cur.at === 'opened' && cur.opened.state === 'ready' && cur.opened.project.id === id ? cur : { at: 'loading' }));
    }
    try {
      const opened = await projects.open(id);
      if (mine === reading.current) setState({ at: 'opened', opened });
    } catch (error) {
      if (mine === reading.current && !silent) {
        setState({ at: 'failed', detail: error instanceof Error ? error.message : String(error) });
      }
    }
  }, [projects, id]);
  useEffect(() => {
    void read();
    return () => {
      reading.current += 1;
    };
  }, [read]);

  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [specAcceptBusy, setSpecAcceptBusy] = useState(false);
  const [specAcceptError, setSpecAcceptError] = useState<string | null>(null);
  // The project's chat: once it has read the ledger, its numbers are the newest.
  const chat = chats(id);
  const chatUsage = useSyncExternalStore(chat.subscribe, () => chat.state().usage);
  // The project's planning: it keeps the stage bar true on every screen, also while a run goes on.
  const planningStore = plannings ?? livePlanning;
  const legacyPlanning = plannings !== undefined;
  const planning = planningStore(id);
  const plan = useSyncExternalStore(planning.subscribe, planning.state);
  const openedId = state.at === 'opened' && state.opened.state === 'ready' ? state.opened.project.id : null;
  const openedProject = state.at === 'opened' && state.opened.state === 'ready' ? state.opened.project : null;
  // Item 91: the native project's files, tasks and folder for the shared stage layout (S65-S72).
  const nativeStage = useNativeStageData(
    id,
    openedProject?.name ?? '',
    openedProject?.linkId,
    // S60 Link (Aside review, 14 Dec): the chip opens the attach dialog of 08 Deployment, not Home's Link a folder.
    () => navigate('/p/' + encodeURIComponent(id) + '/deploy?link=1'),
    () => {
      void planning.load();
      void read(true);
    },
  );
  const refreshStages = useCallback(async () => {
    nativeStage.refresh();
    await Promise.all([planning.load(), read(true)]);
  }, [nativeStage, planning, read]);
  useEffect(() => {
    if (openedId === id) void planning.load();
  }, [planning, openedId, id]);
  const [search] = useSearchParams();
  const { pathname } = useLocation();

  // Loading draws nothing, as the sample shell does.
  if (state.at === 'loading') return null;
  if (state.at === 'failed') {
    return (
      <Message screen="S35" title="This project could not be read">
        <p role="alert">{state.detail} Check that npm run app is still running.</p>
        <Btn label="Try again" cls="ink" does="Reads the project again" feature="F103" onClick={() => void read()} />
      </Message>
    );
  }
  const { opened } = state;
  if (opened.state === 'missing') return <NotFound />;
  if (opened.state === 'deleted') {
    const p = opened.project;
    return (
      <Message screen="S35" title={p.name + ' is in Recently deleted'}>
        <p>{p.daysLeft > 0 ? 'It can be restored for ' + p.daysLeft + (p.daysLeft === 1 ? ' more day.' : ' more days.') : 'The 30-day restore window has closed.'}</p>
        {restoreError ? <p role="alert">{restoreError}</p> : null}
        {p.daysLeft > 0 ? (
          <Btn
            label="Restore project"
            cls="ink"
            does={'Restores ' + p.name + ' with its stages and history'}
            feature="F134"
            onClick={() => {
              setRestoreError(null);
              projects.restore(p.id).then(() => read(), (error: unknown) => setRestoreError(error instanceof Error ? error.message : String(error)));
            }}
          />
        ) : null}
      </Message>
    );
  }

  const { project } = opened;
  const usage = chatUsage ?? opened.usage;
  const current = fixedStage ?? stageParam ?? 'planning';
  const stages = plan.stages ?? project.stages;
  if (!isStageId(stages, current)) return <NotFound />;
  const stage = stages.find((s) => s.id === current)!;
  const planned = current === 'planning' || current === 'spec';
  const asked = search.get('artifact');
  const artifact: PlanningArtifact = current === 'spec' ? 'spec' : asked === 'decisions' || asked === 'pitch' ? asked : 'interview';
  const drafts = ARTIFACTS.filter((a) => plan.drafts[a.id]).length;
  const acceptedCount = ARTIFACTS.filter((a) => plan.accepted[a.id]).length;
  const useInterviewFlow = !legacyPlanning && drafts === 0;
  const base = '/p/' + encodeURIComponent(project.id) + '/';
  const used = usage?.used ?? 0;
  const cap = usage?.cap ?? 0;
  const pct = cap ? Math.round((used / cap) * 100) : 0;
  // Hosted credits apply only once a run reserved or spent some (audit F-20); runs on your own agent never do.
  const hosted = Boolean(usage && (usage.used || usage.reserved || usage.pending));
  // Runs on the user's own agent: measured in tokens, never charged.
  const outside = usage?.outside;
  const tokens = outside ? outside.input_tokens + outside.output_tokens : 0;
  const domain = LIVE_DOMAINS.find((d) => d.id === project.domain)?.name ?? 'Project';
  const designStage = stages.find((s) => s.id === 'design');
  const frameAccepted = designStage?.st === 'ok' || designStage?.st === 'half';
  const acceptedSpec = plan.accepted.spec ?? nativeStage.acceptedSpec;
  const specRevision = acceptedSpec?.n ?? null;
  const specDraftMarkdown = nativeStage.interview?.spec_draft_markdown ?? null;
  const prdAcceptedRev = nativeStage.interview?.accepted_revision ?? nativeStage.interview?.prd?.revision ?? null;
  const specDraftDiffers = Boolean(specDraftMarkdown && acceptedSpec && specDraftMarkdown.trim() !== acceptedSpec.content.trim());
  const specReviewStatus: 'none' | 'draft' | 'accepted' | 'changed' = acceptedSpec
    ? specDraftDiffers
      ? 'changed'
      : 'accepted'
    : specDraftMarkdown
      ? 'draft'
      : 'none';
  const activeSpecMarkdown = specReviewStatus === 'accepted' ? acceptedSpec?.content : (specDraftMarkdown ?? acceptedSpec?.content ?? null);
  const handleAcceptSpec = () => {
    const content = specDraftMarkdown ?? acceptedSpec?.content;
    if (!content || specAcceptBusy) return;
    setSpecAcceptBusy(true);
    setSpecAcceptError(null);
    void acceptArtifact(project.id, 'spec', { base: acceptedSpec?.n ?? 0, content })
      .then(async () => {
        await refreshStages();
      })
      .catch((err: unknown) => {
        setSpecAcceptError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => setSpecAcceptBusy(false));
  };
  // Nothing saved in Spekin: no idea, no planning draft or revision, no frame and no run (audit F-03).
  const nothing =
    !project.idea.trim() &&
    drafts === 0 &&
    acceptedCount === 0 &&
    !acceptedSpec &&
    !specDraftMarkdown &&
    designStage?.st === 'ring' &&
    !(usage?.used ?? 0) &&
    !(usage?.outside?.input_tokens ?? 0);
  const gap = stageGap({ nothing, specAccepted: Boolean(acceptedSpec), frameAccepted });
  const banner = readiness ? (
    <div className="sp-banner" role="status" data-feature="F101">
      <p>
        <b>{stage.name} readiness: {stage.text.toLowerCase()}.</b>{' '}
        {nothing
          ? NOTHING_SAVED
          : planned && (drafts || acceptedCount)
            ? drafts + ' of 4 planning drafts written, ' + acceptedCount + ' accepted.'
            : stage.id === 'design'
              ? stage.st === 'ring'
                ? 'No frames yet.'
                : 'Frames: ' + stage.text + '.'
              : planned
                ? 'No planning drafts yet.'
                : 'Missing: ' + WORDS.en.stages[stage.id].missing.charAt(0).toLowerCase() + WORDS.en.stages[stage.id].missing.slice(1) + '.'}
      </p>
    </div>
  ) : null;

  const usageView = (
    <div className="ap-live-usage">
      <h2>Models and usage</h2>
      {usage ? (
        hosted ? (
          <p>
            This project has used {used.toLocaleString('en-US')} of {cap.toLocaleString('en-US')} credits.
          </p>
        ) : (
          <p>No Spekin credits used: runs here are billed by your own agent&apos;s plan.</p>
        )
      ) : null}
      <LiveAgentsCard client={engine} choices={choices} onChosen={() => void chat.checkAgent()} />
      <LiveCliUsageCard usage={outside} />
    </div>
  );
  const empty = (
    <Stage
      stage={stage}
      w={w}
      gap={gap}
      go={(to) =>
        to === 'link'
          ? navigate(SPEKIN_HOME, { state: { dialog: 'link' } })
          : navigate(base + (to === 'handoff' ? 'design?artifact=handoff' : to))
      }
      onAgents={() => navigate(base + 'usage')}
    />
  );
  const exporting = stage.id === 'spec' && pathname.endsWith('/spec/export');
  // Item 91 (Aside review, 14 Dec): the stage bar opens Specification and Design in the shared stage view, as on
  // demo and linked projects; their older views (the spec document, design frames, references, style, design
  // system) are tabs inside it and keep their own addresses (?artifact=, /design/system).
  const sharedFirst =
    view !== 'usage' &&
    ((stage.id === 'spec' && !exporting && (!asked || useInterviewFlow)) ||
      (stage.id === 'design' && !asked && !pathname.endsWith('/design/system')));

  // Below 1024 px: T01's layouts, over the same stores (card OD-A9).
  // Item 91: below 1024 px the stages without a phone drawing of their own (04-08) open in the shared stage layout,
  // as on the desktop; Planning and Specification (S61 phone tabs, the interview) and Design (T01) keep theirs.
  // Specification opens the shared layout on a phone too (Aside review, 14 Dec); its older phone tabs stay
  // behind an explicit ?artifact=. Planning (S61, the interview) and Design (T01) keep their phone screens.
  const sharedOnPhone = view !== 'usage' && (!['planning', 'spec', 'design'].includes(stage.id) || (sharedFirst && stage.id === 'spec'));
  if (tier !== 'desktop' && !sharedOnPhone) {
    const tab: MobileTab | null =
      view === 'usage' || stage.id !== 'design'
        ? null
        : pathname.endsWith('/design/system') || asked === 'references' || asked === 'style'
          ? 'style'
          : asked === 'review' || asked === 'handoff'
            ? asked
            : 'frames';
    /** A screen without a phone drawing of its own: the desktop one, stacked, with touch targets. */
    const stacked = (chrome: MobileChrome, body: React.ReactNode, hasChat = false) => (
      // Keyed on the stage, so a sheet does not follow to the next one; the tabs inside a stage keep
      // what is typed, as on the desktop.
      <MobileStacked key={view + stage.id + (exporting ? ' export' : '')} chrome={chrome} chat={hasChat ? chat : undefined}>
        {body}
      </MobileStacked>
    );
    const shell = (waiting: number, children: (chrome: MobileChrome) => React.ReactNode) => (
      <LiveMobileShell
        tier={tier}
        project={project}
        subtitle={domain}
        stages={stages}
        stage={stage}
        usage={usage}
        tab={tab}
        waiting={waiting}
        onReadiness={() => setReadiness((open) => !open)}
      >
        {children}
      </LiveMobileShell>
    );
    // S61 (approved 13 Dec 2026): on a phone Planning and Specification show the asked tab, not Frames.
    const phoneTab = tier === 'phone' && view !== 'usage' ? phoneTabFor(stage.id, pathname, search.get('artifact')) : null;
    // The interview itself (bare Planning) keeps its own screen with the chat.
    if (phoneTab && (stage.id === 'spec' || (stage.id === 'planning' && search.get('artifact')))) {
      return (
        <LivePhoneTabs
          key={project.id + stage.id}
          projectId={project.id}
          projectName={project.name}
          stage={stage.id}
          tab={phoneTab}
          stages={stages}
          planning={planning}
          acceptedSpecFallback={acceptedSpec}
          specDraftFallback={specDraftMarkdown}
          onStagesChanged={() => void refreshStages()}
        />
      );
    }
    if (view !== 'usage' && (tab === 'frames' || tab === 'review')) {
      return (
        <LiveMobileDesign
          key={project.id}
          tier={tier}
          shell={shell}
          {...(design.review ? { review: design.review } : {})}
          {...(design.work ? { work: design.work } : {})}
          {...(design.readSource ? { readSource: design.readSource } : {})}
          project={project}
          chat={chat}
          tab={tab}
          onTab={(next) => navigate(base + 'design' + (next === 'frames' ? '' : '?artifact=' + next))}
          banner={banner}
          onWaiting={onWaiting}
        />
      );
    }
    return shell(pages.of === project.id ? pages.waiting : 0, (chrome) =>
      view === 'usage' ? (
        stacked(chrome, usageView)
      ) : tab === 'handoff' ? (
        <LiveMobileHandoff key={project.id} chrome={chrome} projectId={project.id} banner={banner} {...(design.bundle ? { bundle: design.bundle } : {})} />
      ) : tab === 'style' ? (
        stacked(
          chrome,
          <LiveDesignStage
            key={project.id}
            project={project}
            chat={chat}
            banner={banner}
            {...(design.references ? { references: design.references } : {})}
            {...(design.styles ? { styles: design.styles } : {})}
          />,
          true,
        )
      ) : exporting ? (
        stacked(chrome, <LiveExportScreen key={project.id} projectId={project.id} banner={banner} />)
      ) : stage.id === 'planning' && asked === 'tickets' ? (
        stacked(
          chrome,
          <LiveBreakdownScreen
            key={project.id + ':tickets'}
            project={project}
            chat={chat}
            banner={banner}
            specAcceptedRevision={specRevision}
            onStagesChanged={() => void refreshStages()}
          />,
          true,
        )
      ) : stage.id === 'planning' && useInterviewFlow ? (
        stacked(
          chrome,
          <LivePrdInterviewScreen
            key={project.id}
            project={project}
            chat={chat}
            banner={banner}
            specAcceptedRevision={specRevision}
            onStagesChanged={() => void refreshStages()}
          />,
          true,
        )
      ) : planned ? (
        stacked(
          chrome,
          <LivePlanningScreen
            key={project.id}
            project={project}
            chat={chat}
            planning={planning}
            artifact={artifact}
            banner={banner}
            acceptedFallback={acceptedSpec}
            draftFallback={specDraftMarkdown}
            onAcceptFallbackDraft={handleAcceptSpec}
          />,
          true,
        )
      ) : (
        stacked(
          chrome,
          <section className="sp-main" aria-label="Work area">
            {banner}
            {empty}
          </section>,
        )
      ),
    );
  }

  const screenNo = STAGE_SCREEN[stage.id];
  const boardPath = search.get('board');
  const filesAsked = sharedFirst || search.get('tab') === 'files' || search.get('tab') === 'part' || Boolean(search.get('file'));
  const nativeRawUrl = (p: string) =>
    project.linkId
      ? '/api/links/' + encodeURIComponent(project.linkId) + '/raw/' + encodeRelPath(p)
      : '/od/api/projects/' + encodeURIComponent(project.id) + '/raw/' + encodeRelPath(p);
  const nativeBoards = nativeStage.view ? classifyDesignFiles(allStageFiles(nativeStage.view)).boards : [];
  const olderViews: OlderView[] =
    stage.id === 'spec'
      ? useInterviewFlow
        ? []
        : [{ label: w.spec, icon: 'doc', go: () => navigate(base + 'spec?artifact=spec') }]
      : stage.id === 'design'
        ? [
            { label: 'Design frames', icon: 'frame', go: () => navigate(designPath(project.id, 'frames')) },
            { label: 'References', icon: 'image', go: () => navigate(designPath(project.id, 'references')) },
            { label: 'Style', icon: 'spark', go: () => navigate(designPath(project.id, 'style')) },
            { label: 'Design system', icon: 'grid', go: () => navigate(designPath(project.id, 'system')) },
          ]
        : [];
  const specReview = useInterviewFlow
    ? {
        status: specReviewStatus,
        prdRevision: prdAcceptedRev,
        acceptedRevision: specRevision,
        requirementCount: countSpecRequirements(activeSpecMarkdown),
        busy: specAcceptBusy,
        error: specAcceptError,
        onAccept: handleAcceptSpec,
        onOpenPlanning: () => navigate(base + 'planning'),
        onOpenContracts: () => navigate(base + 'frontend'),
      }
    : undefined;
  const layoutContext: StageLayoutContext = {
    kind: 'native',
    source: nativeStage.source,
    stage: stage.id,
    stageName: w.stageNames[stage.id],
    view: nativeStage.view,
    reader: nativeStage.reader,
    openFiles: (folder = '') => navigate(base + stage.id + '?tab=files' + (folder ? '&folder=' + encodeURIComponent(folder) : '')),
    openFile: (path) => navigate(base + stage.id + '?file=' + encodeURIComponent(path)),
    openBoard: (path) => navigate(base + stage.id + '?board=' + encodeURIComponent(path)),
    rawUrl: nativeRawUrl,
    ...(specReview ? { specReview } : {}),
  };
  const about = <AboutStage name={w.stageNames[stage.id]} summary={w.stages[stage.id].what} />;
  const upstream = (
    <Upstream
      stage={stage}
      stages={stages}
      w={w}
      go={(to) => navigate(base + to)}
    />
  );

  return (
    <StageLayout
      screen={view === 'usage' ? 'S36' : screenNo}
      context={layoutContext}
      top={
        <header className="sp-top">
          <NavMark feature="F103" />
          <div className="ap-grp" data-feature="F103">
            <button
              type="button"
              className="sp-proj"
              data-does="Opens the command palette (Cmd/Ctrl+K): switch to another project or screen"
              data-feature="F103"
              onClick={openPalette}
            >
              <b>{project.name}</b>
              <span>/</span>
              <span>{domain}</span>
              <kbd className="sp-kbd">⌘K</kbd>
            </button>
            <ScreenChip n={screenNo} />
            <SourceParts source={nativeStage.source} />
            <span className="sp-sep" />
            <button
              type="button"
              className="sp-chip"
              data-does={useInterviewFlow ? 'Opens 01 Planning: the PRD and next steps for this increment' : 'Opens the pitch: what this first increment of the project covers'}
              data-feature="F103"
              onClick={() => navigate(base + (useInterviewFlow ? 'planning' : 'planning?artifact=pitch'))}
            >
              <span className="k">{w.increment}</span>
              <span className="ap-chip-v">{w.firstVersion}</span>
              <Icon name="chev" size={12} />
            </button>
            <button
              type="button"
              className="sp-chip"
              data-does="Opens the Specification stage: the accepted spec revision, or the draft waiting for review"
              data-feature="F103"
              onClick={() => navigate(base + (useInterviewFlow ? 'spec' : 'spec?artifact=spec'))}
            >
              <Icon name="lock" size={12} />
              <span className="k">{w.spec}</span>
              {specRevision ? (
                <>
                  <span className="r">r{specRevision}</span>
                  {w.accepted}
                </>
              ) : specDraftMarkdown ? (
                'Draft'
              ) : (
                w.notAccepted
              )}
            </button>
          </div>
          <span className="sp-fill" />
          <FolderActions source={nativeStage.source} />
          <span className="sp-save" data-save="saved" data-feature="F112" role="status">
            <span className="dot ok" />
            {w.saved}
          </span>
          {usage ? (
            <button
              type="button"
              className="sp-meter"
              aria-pressed={view === 'usage'}
              data-does="Opens Models and usage: the credits and agent tokens of this project and the agents on this computer"
              data-feature="F111"
              title={tokens ? (hosted ? 'Credits, and t' : 'T') + "he tokens of runs billed by your agent's plan" : undefined}
              onClick={() => navigate(base + 'usage')}
            >
              {hosted ? (
                <>
                  Credits
                  <i>
                    <u style={{ width: pct + '%' }} />
                  </i>
                  <b>{used.toLocaleString('en-US')}</b> of {cap.toLocaleString('en-US')} cr
                </>
              ) : tokens ? null : (
                'Usage'
              )}
              {tokens ? (
                <span className={'ap-live-tokens' + (hosted ? '' : ' alone')}>
                  <b>{tokens.toLocaleString('en-US')}</b>{' '}
                  <span>
                    tokens<span className="by">, billed by your agent&apos;s plan</span>
                  </span>
                </span>
              ) : null}
            </button>
          ) : null}
          <div className="sp-lang" role="group" aria-label="Language">
            {(['en', 'id'] as const).map((l) => (
              <button
                key={l}
                type="button"
                aria-pressed={lang === l}
                data-does={l === 'en' ? 'Shows this project screen in English' : 'Shows this project screen in Bahasa Indonesia'}
                data-feature="F115"
                onClick={() => {
                  keepLang(l);
                  setLang(l);
                }}
              >
                {l.toUpperCase()}
              </button>
            ))}
          </div>
        </header>
      }
      stageBar={
        <StageBar
          stages={stages.map((s) => ({ ...s, name: w.stageNames[s.id] }))}
          current={stage.id}
          onSwitch={(next) => {
            void refreshStages();
            navigate(base + next);
          }}
          onReadiness={() => setReadiness((open) => !open)}
        />
      }
    >
          {view === 'usage' ? (
            <section className="sp-main" aria-label="Models and usage">
              {usageView}
            </section>
          ) : boardPath ? (
            <LinkedCanvasBoard
              projectId={project.linkId ?? project.id}
              projectName={project.name}
              initialBoard={boardPath}
              allBoards={nativeBoards}
              reader={nativeStage.reader}
              rawUrl={nativeRawUrl}
              onCloseAll={() => navigate(base + stage.id)}
              onOpenFiles={() => navigate(base + stage.id + '?tab=files')}
              onOpenRawFile={(p) => navigate(base + stage.id + '?file=' + encodeURIComponent(p))}
            />
          ) : filesAsked ? (
            <>
              {/* The same left column as every stage: About this stage, then the stage chat (Aside review, 14 Dec). */}
              <LiveRunChat
                scope={stage.id === 'planning' ? 'planning' : 'design'}
                chat={chat}
                projectId={project.id}
                title={w.stageNames[stage.id] + ' chat'}
                sub="this stage only"
                placeholder={'Ask about ' + w.stageNames[stage.id] + '…'}
                intro={'No messages in ' + w.stageNames[stage.id] + ' yet. Ask about this stage or one of its files.'}
                onSubmit={(text) => chat.send(text)}
                onResend={(text) => void chat.send(text)}
              />
              <StageHost label={w.stageNames[stage.id]} banner={banner} checklist={upstream} views={olderViews} />
            </>
          ) : stage.id === 'design' && asked === 'handoff' ? (
            <LiveHandoffScreen key={project.id} projectId={project.id} banner={banner} />
          ) : exporting ? (
            <LiveExportScreen key={project.id} projectId={project.id} banner={banner} />
          ) : stage.id === 'design' ? (
            <>
              <LiveDesignStage key={project.id} project={project} chat={chat} banner={banner} />
              <ReadinessInspector checklist={upstream} />
            </>
          ) : stage.id === 'planning' && asked === 'tickets' ? (
            <LiveBreakdownScreen
              key={project.id + ':tickets'}
              project={project}
              chat={chat}
              banner={banner}
              specAcceptedRevision={specRevision}
              onStagesChanged={() => void refreshStages()}
            />
          ) : stage.id === 'planning' && useInterviewFlow ? (
            <LivePrdInterviewScreen
              key={project.id}
              project={project}
              chat={chat}
              banner={banner}
              specAcceptedRevision={specRevision}
              onStagesChanged={() => void refreshStages()}
            />
          ) : planned ? (
            <>
              <LivePlanningScreen
                key={project.id}
                project={project}
                chat={chat}
                planning={planning}
                artifact={artifact}
                banner={banner}
                acceptedFallback={acceptedSpec}
                draftFallback={specDraftMarkdown}
                onAcceptFallbackDraft={handleAcceptSpec}
              />
              <ReadinessInspector checklist={upstream} />
            </>
          ) : stage.id === 'deploy' ? (
            <LiveDeploymentStage
              key={project.id}
              project={project}
              chat={chat}
              banner={banner}
              onProjectUpdated={() => void refreshStages()}
            />
          ) : stage.id === 'frontend' || stage.id === 'backend' || stage.id === 'integration' || stage.id === 'testing' ? (
            <LiveContractsStage
              key={project.id + ':' + stage.id}
              project={project}
              stage={stage.id}
              chat={chat}
              banner={banner}
              onStagesChanged={() => void refreshStages()}
            />
          ) : (
            <>
              <StageColumn>{about}</StageColumn>
              <StageHost label={w.stageNames[stage.id]} banner={banner} checklist={upstream} primary={{ label: 'Overview', icon: 'doc', feature: 'F102' }}>
                {empty}
              </StageHost>
            </>
          )}
    </StageLayout>
  );
}
