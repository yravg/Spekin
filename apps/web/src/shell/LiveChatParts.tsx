import { StageAbout } from '../stage-layout/StageMain';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { type ChatProblem, type ChatState, type ChatTurn, type LiveChat } from '../data/chat';
import { useWorkspace } from '../state/workspace';
import { spekinLabel } from '../style/style-prompts';
import { Btn } from '../ui/Button';
import { ChatPanel } from './ChatPanel';
import { scopeTurns, type ChatScope } from './chat-scope';

// The project's chat beside a live screen other than the Design frames: the same runs as there
// (data/chat.ts), shown on Planning, Specification (card OD-A7) and the style screens (OD-A5).
// A prompt Spekin wrote shows as the words that were asked.

function Turn({ turn, all }: { turn: ChatTurn; all: boolean }) {
  if (turn.role === 'user') return <div className="sp-ub ap-live-words">{spekinLabel(turn.text)}</div>;
  const going = turn.status === 'queued' || turn.status === 'running';
  const steps = all ? turn.steps : turn.steps.slice(-4);
  return (
    <div className="sp-ai" data-turn={turn.status ?? 'done'}>
      <div className="h">
        <span className="av">S</span>
        {turn.agentName ?? 'The agent'}
        {turn.tokens ? <em>{(turn.tokens.input_tokens + turn.tokens.output_tokens).toLocaleString('en-US')} tokens</em> : null}
      </div>
      {steps.length ? (
        <ul className="ap-live-steps">
          {steps.length < turn.steps.length ? <li>{turn.steps.length - steps.length} earlier steps</li> : null}
          {steps.map((step, i) => (
            <li key={i + step}>{step}</li>
          ))}
        </ul>
      ) : null}
      {turn.text ? <p className="ap-live-words">{turn.text}</p> : going ? <p className="ap-live-wait">Waiting for the first words…</p> : null}
      {turn.status === 'canceled' ? <p className="ap-live-state">Stopped. Files already written stay as drafts.</p> : null}
      {turn.status === 'failed' ? <p className="ap-live-state bad">This run failed.</p> : null}
    </div>
  );
}

function Problem({ problem, onModels, onResend, onCheck }: { problem: ChatProblem; onModels: () => void; onResend: (() => void) | null; onCheck: () => void }) {
  const agent = problem.kind === 'agent-missing' || problem.kind === 'agent-signin';
  const resend = problem.kind === 'run-failed' || problem.kind === 'start-failed' ? onResend : null;
  const reload = problem.kind === 'engine' || problem.kind === 'settle-failed';
  return (
    <div className="sp-banner bad ap-live-problem" role="alert" data-problem={problem.kind}>
      <p>
        <b>{problem.title}.</b> {problem.detail}
      </p>
      <div className="ap-live-actions">
        {problem.kind === 'agent-signin' ? <Btn label="Check again" sm cls="ink" does="Asks the engine again whether the agent is signed in" feature="F296" onClick={onCheck} /> : null}
        {resend ? <Btn label="Send again" sm cls="ink" does="Sends your last message again as a new run of your agent" feature="F114" onClick={resend} /> : null}
        {reload ? <Btn label="Reload" sm cls="ink" does="Reloads the page and reads the conversation again" feature="F114" onClick={() => window.location.reload()} /> : null}
        {agent || resend || problem.kind === 'ledger' ? (
          <Btn label="Models and usage" sm does="Opens Models and usage: the agents on this computer and the usage of this project" feature="F111" onClick={onModels} />
        ) : null}
      </div>
    </div>
  );
}

function runLine(run: NonNullable<ChatState['run']>, now: number): [string, string, string] {
  const title = { reserving: 'Recording the run', starting: 'Starting ' + run.agentName, working: run.agentName + ' is working', stopping: 'Stopping' }[run.phase];
  const step = run.phase === 'reserving' ? "Billed by your agent's plan" : run.step || 'Writing the reply';
  const seconds = Math.max(0, Math.round((now - run.startedAt) / 1000));
  return [title, step, (run.tokens ? run.tokens.toLocaleString('en-US') + ' tokens · ' : '') + seconds + ' s'];
}

/** Ticks once a second while `on`, for the run's elapsed time. */
function useClock(on: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [on]);
  return now;
}

export function LiveRunChat({
  chat,
  projectId,
  title,
  sub,
  placeholder,
  intro,
  disabled = false,
  onSubmit,
  onResend,
  scope,
}: {
  /** Only this stage's talk (audit F-16); all of it when left out. */
  scope?: ChatScope;
  chat: LiveChat;
  projectId: string;
  title: string;
  sub: string;
  placeholder: string;
  /** What the panel says before the first message. */
  intro: ReactNode;
  /** The screen cannot take a message yet. */
  disabled?: boolean;
  /** Sends the composer's words; false when nothing was sent, and the words come back. */
  onSubmit: (text: string) => Promise<boolean>;
  /** Sends the last message again. */
  onResend: (text: string) => void;
}) {
  // Item 91 F720: inside the shared stage layout the chat column opens with About this stage.
  const about = <StageAbout />;
  const whole = useSyncExternalStore(chat.subscribe, chat.state, chat.state);
  const talk = useMemo(() => (scope ? { ...whole, turns: scopeTurns(whole.turns, scope) } : whole), [whole, scope]);
  const navigate = useNavigate();
  const chatWidth = useWorkspace((s) => s.chatWidth);
  const setChatWidth = useWorkspace((s) => s.setChatWidth);
  const [draft, setDraft] = useState('');
  const [allSteps, setAllSteps] = useState(false);
  const now = useClock(talk.run !== null);

  const end = useRef<HTMLDivElement>(null);
  const last = talk.turns.at(-1);
  useEffect(() => {
    void chat.load();
  }, [chat]);
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end' });
  }, [talk.turns.length, last?.text, last?.steps.length]);

  const busy = disabled || talk.run !== null;
  const agentBlocked = talk.problem?.kind === 'agent-missing' || talk.problem?.kind === 'agent-signin';
  const sendReason =
    talk.run !== null
      ? 'A run is already in progress — wait for it to finish or press Stop.'
      : disabled
        ? 'Waiting for this stage to finish loading.'
        : agentBlocked && talk.problem
          ? talk.problem.title + ' — click the agent selector to configure.'
          : !talk.agent && talk.at === 'loading'
            ? 'Detecting local agent…'
            : !draft.trim()
              ? 'Type a message to send.'
              : undefined;
  const showSendReason = Boolean(sendReason && (talk.run !== null || disabled || agentBlocked || (!talk.agent && talk.at === 'loading')));
  const models = () => navigate('/p/' + encodeURIComponent(projectId) + '/usage');
  const submit = async () => {
    const asked = draft.trim();
    if (busy || !asked) return;
    setDraft('');
    if (!(await onSubmit(asked))) setDraft((now) => now || asked);
  };
  const lastAsked = [...talk.turns].reverse().find((t) => t.role === 'user')?.text;

  return (
    <ChatPanel
      title={title}
      sub={sub}
      placeholder={placeholder}
      draft={draft}
      model={{ source: 'Local', name: talk.agent?.name ?? 'Looking for an agent…', est: 'no Spekin credits' }}
      width={chatWidth}
      onResize={(delta) => setChatWidth((chatWidth ?? 344) + delta)}
      {...(talk.run ? { run: runLine(talk.run, now) } : {})}
      onShowSteps={() => setAllSteps((all) => !all)}
      onStopRun={() => void chat.stop()}
      onDraftChange={setDraft}
      onComposerKeyDown={(e) => {
        if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
          e.preventDefault();
          void submit();
        }
      }}
      onOpenModel={models}
      onSend={() => void submit()}
      sendDisabled={busy || !draft.trim()}
      sendReason={sendReason}
      showSendReason={showSendReason}
      beforeComposer={
        talk.problem ? (
          <Problem problem={talk.problem} onModels={models} onCheck={() => void chat.checkAgent()} onResend={lastAsked && !busy ? () => onResend(lastAsked) : null} />
        ) : null
      }
    >
      {about}
      {talk.at === 'loading' ? (
        <p className="ap-live-wait" role="status">
          Reading the conversation…
        </p>
      ) : talk.at === 'failed' ? (
        <div className="sp-banner bad ap-live-problem" role="alert">
          <p>
            <b>The conversation could not be read.</b> {talk.failure} Check that npm run app is still running.
          </p>
          <div className="ap-live-actions">
            <Btn label="Try again" sm cls="ink" does="Reads the conversation again" feature="F114" onClick={() => void chat.load()} />
          </div>
        </div>
      ) : talk.turns.length ? (
        talk.turns.map((turn) => <Turn key={turn.id} turn={turn} all={allSteps} />)
      ) : (
        <div className="sp-ai">
          <div className="h">
            <span className="av">S</span>Spekin
          </div>
          <p>{intro}</p>
        </div>
      )}
      <div ref={end} />
    </ChatPanel>
  );
}
