import { SPEKIN_ALL_PROJECTS, SPEKIN_HOME } from '../home-path';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import type { PlanningArtifact } from '@spekin/contracts';
import { liveChat, type LiveChat } from '../data/chat';
import { liveProjects, type LiveOpened, type LiveProjects } from '../data/live';
import { odClient, type OdClient } from '../data/od';
import { odRunClient, type OdRunClient } from '../data/od-run';
import { isStageId, SAMPLE_PROJECT_ID, type DataMode, type SampleStage, type StageId } from '../data/source';
import { LiveHandoffScreen } from '../delivery/LiveHandoffScreen';
import { LiveExportScreen } from '../export/LiveExportScreen';
import type { LiveReferences } from '../intake/live-references';
import type { LiveBundle } from '../delivery/live-bundle';
import { useLayoutTier } from '../mobile/layoutTier';
import { LiveMobileDesign, type MobileDesignDeps } from '../mobile/LiveMobileDesign';
import { LiveMobileHandoff } from '../mobile/LiveMobileHandoff';
import { LiveMobileShell, MobileStacked, type MobileChrome } from '../mobile/LiveMobileShell';
import type { MobileTab } from '../mobile/T01Parts';
import type { LiveStyle } from '../style/live-style';
import { LiveAgentsCard, LiveCliUsageCard } from '../models/LiveAgents';
import { ARTIFACTS, livePlanning, type LivePlanning } from '../planning/live-planning';
import { LivePlanningScreen } from '../planning/LivePlanningScreen';
import { DOMAINS } from '../projects/ProjectsHome';
import { Btn } from '../ui/Button';
import { Pill } from '../ui/Pill';
import { LiveDesignStage } from './LiveDesignStage';
import { NavMark } from './NavMark';
import { NotFound } from './NotFound';
import { StageBar } from './StageBar';
import { ScreenChip } from '../workspace/ScreenChip';

// S35 for a real project in live mode (cards OD-A2, OD-A3 and OD-A7): the project's own name and
// eight stages, from the engine and the Rust server; on Planning and Specification the artifacts a
// planning run writes (S04 to S07), on Design the chat that runs an agent with its frames and the
// style screens (S28, S30, S14; card OD-A5). A stage
// with no live data yet says so and offers the next action; nothing here comes from the sample.

export type LiveView = 'stage' | 'usage';

/** In live mode every project is a real one, except the sample the Rust server is seeded with. */
export const isLiveProject = (mode: DataMode, id: string) => mode === 'api' && id !== SAMPLE_PROJECT_ID;

/** What each stage will hold. Stages 04 to 08 also name what they are missing (audit F-01). */
const EMPTY: Record<StageId, { what: string; missing: string }> = {
  // Planning, Specification and Design have their own views; these stay for the type.
  planning: { what: 'The planning artifacts appear here.', missing: 'Planning artifacts' },
  spec: { what: 'The specification appears here.', missing: 'A specification' },
  design: { what: 'Frames appear here.', missing: 'Frames' },
  frontend: { what: 'Frontend build contracts and their evidence appear here.', missing: 'Frontend build contracts and their evidence' },
  backend: { what: 'Backend build contracts and their evidence appear here.', missing: 'Backend build contracts and their evidence' },
  integration: { what: 'Integration checks and release readiness appear here.', missing: 'Integration checks and release readiness' },
  testing: { what: 'Verification results and the review report appear here.', missing: 'Verification results and the review report' },
  deploy: { what: 'Release readiness and deployments appear here.', missing: 'A release and its deployment' },
};

/** The one sentence for a project with nothing saved in Spekin (audit F-03). */
export const NOTHING_SAVED = 'Nothing saved in Spekin yet: plan it or link its folder.';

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
  go,
  onAgents,
}: {
  stage: SampleStage;
  gap: StageGap;
  go: (to: 'planning' | 'spec' | 'design' | 'handoff' | 'link') => void;
  onAgents: () => void;
}) {
  const empty = EMPTY[stage.id];
  const missing =
    gap === 'nothing'
      ? NOTHING_SAVED
      : gap === 'spec'
        ? 'An accepted specification. Accept spec.md in Specification first.'
        : gap === 'frame'
          ? 'An accepted Design frame. Accept a frame in Design first.'
          : empty.missing + ' for this project. Your agent builds from the Design hand-off; its results are not read back into this stage.';
  return (
    <div className="sp-doc ap-live-doc" data-gap={gap}>
      <div className="meta">
        <Pill tone="mute" label={stage.text} />
        <span>
          Stage {stage.n} · {stage.name}
        </span>
      </div>
      <h2>{stage.name}</h2>
      <p>
        <b>Nothing saved for this stage.</b> {empty.what}
      </p>
      <h3>What is missing</h3>
      <p>{missing}</p>
      <div className="ap-live-actions">
        {gap === 'nothing' ? (
          <>
            <Btn label="Go to Planning" cls="ink" does="Opens the Planning stage of this project" feature="F102" onClick={() => go('planning')} />
            <Btn label="Link its folder" cls="ghost" does="Opens Link a folder on Projects home, to link the folder that holds this project's work" feature="LINK" onClick={() => go('link')} />
          </>
        ) : gap === 'spec' ? (
          <Btn label="Go to Specification" cls="ink" does="Opens the Specification stage of this project" feature="F102" onClick={() => go('spec')} />
        ) : gap === 'frame' ? (
          <Btn label="Go to Design" cls="ink" does="Opens the Design stage of this project" feature="F102" onClick={() => go('design')} />
        ) : (
          <Btn label="Open Hand-off" cls="ink" does="Opens the Design hand-off: the accepted frames and spec your agent builds from" feature="F102" onClick={() => go('handoff')} />
        )}
        <Btn
          label="See the agents on this computer"
          cls="ghost"
          does="Opens Models and usage: the agents the engine found and the credits of this project"
          feature="F111"
          onClick={onAgents}
        />
      </div>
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
  plannings = livePlanning,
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
  const tier = useLayoutTier();
  // Pages waiting for a decision, as the phone and tablet Review tab counted them last.
  const [pages, setPages] = useState({ of: '', waiting: 0 });
  const onWaiting = useCallback((waiting: number) => setPages({ of: id, waiting }), [id]);

  // Only the newest read may draw: switching projects drops an older answer.
  const reading = useRef(0);
  const read = useCallback(async () => {
    const mine = ++reading.current;
    setState({ at: 'loading' });
    try {
      const opened = await projects.open(id);
      if (mine === reading.current) setState({ at: 'opened', opened });
    } catch (error) {
      if (mine === reading.current) setState({ at: 'failed', detail: error instanceof Error ? error.message : String(error) });
    }
  }, [projects, id]);
  useEffect(() => {
    void read();
    return () => {
      reading.current += 1;
    };
  }, [read]);

  const [restoreError, setRestoreError] = useState<string | null>(null);
  // The project's chat: once it has read the ledger, its numbers are the newest.
  const chat = chats(id);
  const chatUsage = useSyncExternalStore(chat.subscribe, () => chat.state().usage);
  // The project's planning: it keeps the stage bar true on every screen, also while a run goes on.
  const planning = plannings(id);
  const plan = useSyncExternalStore(planning.subscribe, planning.state);
  const openedId = state.at === 'opened' && state.opened.state === 'ready' ? state.opened.project.id : null;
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
              projects.restore(p.id).then(read, (error: unknown) => setRestoreError(error instanceof Error ? error.message : String(error)));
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
  const base = '/p/' + encodeURIComponent(project.id) + '/';
  const used = usage?.used ?? 0;
  const cap = usage?.cap ?? 0;
  const pct = cap ? Math.round((used / cap) * 100) : 0;
  // Runs on the user's own agent: measured in tokens, never charged.
  const outside = usage?.outside;
  const tokens = outside ? outside.input_tokens + outside.output_tokens : 0;
  const domain = DOMAINS.find((d) => d.id === project.domain)?.name ?? 'Project';
  const designStage = stages.find((s) => s.id === 'design');
  const frameAccepted = designStage?.st === 'ok' || designStage?.st === 'half';
  // Nothing saved in Spekin: no idea, no planning draft or revision, no frame and no run (audit F-03).
  const nothing =
    !project.idea.trim() && drafts === 0 && acceptedCount === 0 && designStage?.st === 'ring' && !(usage?.used ?? 0) && !(usage?.outside?.input_tokens ?? 0);
  const gap = stageGap({ nothing, specAccepted: Boolean(plan.accepted.spec), frameAccepted });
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
                : 'Missing: ' + EMPTY[stage.id].missing.charAt(0).toLowerCase() + EMPTY[stage.id].missing.slice(1) + '.'}
      </p>
    </div>
  ) : null;

  const usageView = (
    <div className="ap-live-usage">
      <h2>Models and usage</h2>
      {usage ? (
        <p>
          This project has used {used.toLocaleString('en-US')} of {cap.toLocaleString('en-US')} credits.
        </p>
      ) : null}
      <LiveAgentsCard client={engine} choices={choices} onChosen={() => void chat.checkAgent()} />
      <LiveCliUsageCard usage={outside} />
    </div>
  );
  const empty = (
    <Stage
      stage={stage}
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

  // Below 1024 px: T01's layouts, over the same stores (card OD-A9).
  if (tier !== 'desktop') {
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
      ) : planned ? (
        stacked(chrome, <LivePlanningScreen key={project.id} project={project} chat={chat} planning={planning} artifact={artifact} banner={banner} />, true)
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

  return (
    <div className="ap-root" data-screen={view === 'usage' ? 'S36' : 'S35'}>
      <div className="sp-app">
        <header className="sp-top">
          <NavMark feature="F103" />
          <div className="ap-grp" data-feature="F103">
            <button type="button" className="sp-proj" data-does="Opens All projects to switch to another one" data-feature="F103" onClick={() => navigate(SPEKIN_ALL_PROJECTS)}>
              <b>{project.name}</b>
              <span>/</span>
              <span>{domain}</span>
            </button>
            <ScreenChip n={view === 'usage' ? 'S52' : stage.id === 'design' ? 'S51' : stage.id === 'planning' ? 'S53' : 'S50'} />
          </div>
          <span className="sp-fill" />
          <span className="sp-save" data-save="saved" data-feature="F112" role="status">
            <span className="dot ok" />
            Saved on this computer
          </span>
          {usage ? (
            <button
              type="button"
              className="sp-meter"
              aria-pressed={view === 'usage'}
              data-does="Opens Models and usage: the credits and agent tokens of this project and the agents on this computer"
              data-feature="F111"
              title={tokens ? "Credits, and the tokens of runs billed by your agent's plan" : undefined}
              onClick={() => navigate(base + 'usage')}
            >
              Credits
              <i>
                <u style={{ width: pct + '%' }} />
              </i>
              <b>{used.toLocaleString('en-US')}</b> of {cap.toLocaleString('en-US')} cr
              {tokens ? (
                <span className="ap-live-tokens">
                  <b>{tokens.toLocaleString('en-US')}</b>{' '}
                  <span>
                    tokens<span className="by">, billed by your agent&apos;s plan</span>
                  </span>
                </span>
              ) : null}
            </button>
          ) : null}
        </header>
        <StageBar
          stages={stages}
          current={stage.id}
          onSwitch={(next) => navigate(base + next)}
          onReadiness={() => setReadiness((open) => !open)}
        />
        <div className="sp-body">
          {view === 'usage' ? (
            <section className="sp-main" aria-label="Models and usage">
              {usageView}
            </section>
          ) : stage.id === 'design' && asked === 'handoff' ? (
            <LiveHandoffScreen key={project.id} projectId={project.id} banner={banner} />
          ) : exporting ? (
            <LiveExportScreen key={project.id} projectId={project.id} banner={banner} />
          ) : stage.id === 'design' ? (
            <LiveDesignStage key={project.id} project={project} chat={chat} banner={banner} />
          ) : planned ? (
            <LivePlanningScreen key={project.id} project={project} chat={chat} planning={planning} artifact={artifact} banner={banner} />
          ) : (
            <section className="sp-main" aria-label="Work area">
              {banner}
              {empty}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
