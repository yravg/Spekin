import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { liveChat, type LiveChat } from '../data/chat';
import { liveProjects, type LiveOpened, type LiveProject, type LiveProjects } from '../data/live';
import { odClient, type OdClient } from '../data/od';
import { odRunClient, type OdRunClient } from '../data/od-run';
import { isStageId, SAMPLE_PROJECT_ID, type DataMode, type SampleStage, type StageId } from '../data/source';
import { LiveAgentsCard, LiveCliUsageCard } from '../models/LiveAgents';
import { DOMAINS } from '../projects/ProjectsHome';
import { Btn } from '../ui/Button';
import { Pill } from '../ui/Pill';
import { LiveDesign } from './LiveDesign';
import { NavMark } from './NavMark';
import { NotFound } from './NotFound';
import { StageBar } from './StageBar';

// S35 for a real project in live mode (cards OD-A2 and OD-A3): the project's own name and eight
// stages, from the engine and the Rust server, and on Design the chat that runs an agent with its
// frames. A stage with no live data yet says so and offers the next action; nothing here comes from
// the sample.

export type LiveView = 'stage' | 'usage';

/** In live mode every project is a real one, except the sample the Rust server is seeded with. */
export const isLiveProject = (mode: DataMode, id: string) => mode === 'api' && id !== SAMPLE_PROJECT_ID;

/** What each stage will hold, and the honest next step today. */
const EMPTY: Record<StageId, { what: string; next: string }> = {
  planning: {
    what: 'The planning interview, the decision log and the pitch will be written from your idea.',
    next: 'Planning runs are not connected in this version. Design runs are: open Design and describe a screen, or check which agent on this computer is ready.',
  },
  spec: { what: 'The specification is written from accepted planning decisions.', next: 'Planning comes first.' },
  // Design has its own view (LiveDesign); this stays for the type.
  design: { what: 'Frames appear here.', next: 'Describe a screen in the Design chat.' },
  frontend: { what: 'Frontend build contracts and their evidence appear here.', next: 'Planning comes first.' },
  backend: { what: 'Backend build contracts and their evidence appear here.', next: 'Planning comes first.' },
  integration: { what: 'Integration checks and release readiness appear here.', next: 'Planning comes first.' },
  testing: { what: 'Verification results and the review report appear here.', next: 'Planning comes first.' },
  deploy: { what: 'Release readiness and deployments appear here.', next: 'Planning comes first.' },
};

type State = { at: 'loading' } | { at: 'failed'; detail: string } | { at: 'opened'; opened: LiveOpened };

function Message({ screen, title, children }: { screen: string; title: string; children: React.ReactNode }) {
  return (
    <div className="ap-root ap-live-message" data-screen={screen}>
      <div>
        <h1>{title}</h1>
        {children}
        <p>
          <Link to="/" data-does="Goes to Projects home" data-feature="F103">
            Go to Projects home
          </Link>
        </p>
      </div>
    </div>
  );
}

function Stage({ stage, project, onPlanning, onDesign, onAgents }: { stage: SampleStage; project: LiveProject; onPlanning: () => void; onDesign: () => void; onAgents: () => void }) {
  const empty = EMPTY[stage.id];
  return (
    <div className="sp-doc ap-live-doc">
      <div className="meta">
        <Pill tone="mute" label={stage.text} />
        <span>
          Stage {stage.n} · {stage.name}
        </span>
      </div>
      <h2>{stage.name}</h2>
      <p>
        <b>Nothing here yet.</b> {empty.what}
      </p>
      {stage.id === 'planning' ? (
        <>
          <h3>Your idea</h3>
          <p className="ap-live-quote">{project.idea || 'No idea was recorded for this project.'}</p>
        </>
      ) : null}
      <h3>Next</h3>
      <p>{empty.next}</p>
      <div className="ap-live-actions">
        {stage.id === 'planning' ? (
          <Btn label="Go to Design" cls="ink" does="Opens the Design stage of this project, where your agent draws screens" feature="F102" onClick={onDesign} />
        ) : (
          <Btn label="Go to Planning" cls="ink" does="Opens the Planning stage of this project" feature="F102" onClick={onPlanning} />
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
}: {
  view?: LiveView;
  /** The stage of a route that has no `:stage` segment. */
  stage?: StageId;
  projects?: LiveProjects;
  engine?: OdClient;
  chats?: (projectId: string) => LiveChat;
  choices?: Pick<OdRunClient, 'agentChoice' | 'chooseAgent'>;
}) {
  const { project: id = '', stage: stageParam } = useParams();
  const navigate = useNavigate();
  const [state, setState] = useState<State>({ at: 'loading' });
  const [readiness, setReadiness] = useState(false);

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
  if (!isStageId(project.stages, current)) return <NotFound />;
  const stage = project.stages.find((s) => s.id === current)!;
  const base = '/p/' + encodeURIComponent(project.id) + '/';
  const used = usage?.used ?? 0;
  const cap = usage?.cap ?? 0;
  const pct = cap ? Math.round((used / cap) * 100) : 0;
  // Runs on the user's own agent: measured in tokens, never charged.
  const outside = usage?.outside;
  const tokens = outside ? outside.input_tokens + outside.output_tokens : 0;
  const domain = DOMAINS.find((d) => d.id === project.domain)?.name ?? 'Project';
  const banner = readiness ? (
    <div className="sp-banner" role="status" data-feature="F101">
      <p>
        <b>{stage.name} readiness: {stage.text.toLowerCase()}.</b> No artifacts, approvals or evidence yet.
      </p>
    </div>
  ) : null;

  return (
    <div className="ap-root" data-screen={view === 'usage' ? 'S36' : 'S35'}>
      <div className="sp-app">
        <header className="sp-top">
          <NavMark feature="F103" />
          <div className="ap-grp" data-feature="F103">
            <button type="button" className="sp-proj" data-does="Opens All projects to switch to another one" data-feature="F103" onClick={() => navigate('/projects')}>
              <b>{project.name}</b>
              <span>/</span>
              <span>{domain}</span>
            </button>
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
          stages={project.stages}
          current={stage.id}
          onSwitch={(next) => navigate(base + next)}
          onReadiness={() => setReadiness((open) => !open)}
        />
        <div className="sp-body">
          {view === 'usage' ? (
            <section className="sp-main" aria-label="Models and usage">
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
            </section>
          ) : stage.id === 'design' ? (
            <LiveDesign key={project.id} project={project} chat={chat} banner={banner} />
          ) : (
            <section className="sp-main" aria-label="Work area">
              {banner}
              <Stage stage={stage} project={project} onPlanning={() => navigate(base + 'planning')} onDesign={() => navigate(base + 'design')} onAgents={() => navigate(base + 'usage')} />
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
