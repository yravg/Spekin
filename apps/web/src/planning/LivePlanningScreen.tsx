import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import type { PlanningArtifact } from '@spekin/contracts';
import { type ChatProblem, type ChatState, type ChatTurn, type LiveChat } from '../data/chat';
import type { LiveProject } from '../data/live';
import { DOMAINS } from '../projects/ProjectsHome';
import { ChatPanel } from '../shell/ChatPanel';
import { useWorkspace } from '../state/workspace';
import { Btn } from '../ui/Button';
import { Pill } from '../ui/Pill';
import { ARTIFACTS, draftState, type LivePlanning, type PlanningState } from './live-planning';
import { changePrompt, isAnswersPrompt, parseInterview, promptLabel, revisePrompt, startPrompt, type ChangedAnswer, type PlanningBrief } from './live-prompts';
import { Markdown } from './Markdown';

// S04 interview, S05 decision log, S06 pitch and S07 spec of a real project (card OD-A7): the
// planning chat that runs the agent, and the Markdown files it wrote, each with its draft state.
// Only the Accept button accepts. Sample mode never draws this.

function Turn({ turn, all }: { turn: ChatTurn; all: boolean }) {
  if (turn.role === 'user') return <div className="sp-ub ap-live-words">{promptLabel(turn.text)}</div>;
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
          <Btn label="Models and usage" sm does="Opens Models and usage: the agents on this computer and the credits of this project" feature="F111" onClick={onModels} />
        ) : null}
      </div>
    </div>
  );
}

function runLine(run: NonNullable<ChatState['run']>, now: number): [string, string, string] {
  const title = { reserving: 'Reserving credits', starting: 'Starting ' + run.agentName, working: run.agentName + ' is working', stopping: 'Stopping' }[run.phase];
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

const changedWords = (n: number) => n + (n === 1 ? ' changed answer' : ' changed answers');

function status(state: PlanningState, artifact: PlanningArtifact): ['mute' | 'warn' | 'ok', string] {
  const n = state.accepted[artifact]?.n;
  const kind = draftState(state, artifact);
  if (kind === 'missing') return ['mute', 'Not written'];
  if (kind === 'draft') return ['warn', 'Draft'];
  if (kind === 'accepted') return ['ok', 'Accepted r' + n];
  return ['warn', 'Draft changed since r' + n];
}

function Interview({ text, edits, onAnswer }: { text: string; edits: PlanningState['edits']; onAnswer: (id: string, value: string, proposed: string) => void }) {
  const { intro, questions, rest } = parseInterview(text);
  if (!questions.length) return <Markdown text={text} />;
  return (
    <>
      <Markdown text={intro} />
      {questions.map((q) => (
        <div className="ap-live-q" key={q.id} data-question={q.id}>
          <h3>
            {q.id}. {q.question}
          </h3>
          <textarea
            aria-label={'Answer to ' + q.id}
            rows={Math.min(8, Math.max(2, Math.ceil((edits[q.id] ?? q.answer).length / 70)))}
            value={edits[q.id] ?? q.answer}
            onChange={(e) => onAnswer(q.id, e.target.value, q.answer)}
          />
          {q.assumption ? <p className="ap-live-state">Assumption: {q.assumption}</p> : null}
        </div>
      ))}
      {rest ? <Markdown text={rest} /> : null}
    </>
  );
}

/** The answers that differ from what interview.md proposes. */
function changedAnswers(state: PlanningState): ChangedAnswer[] {
  return parseInterview(state.drafts.interview?.text ?? '').questions.flatMap((q) => {
    const answer = state.edits[q.id]?.trim();
    return answer && answer !== q.answer ? [{ id: q.id, question: q.question, answer }] : [];
  });
}

export function LivePlanningScreen({
  project,
  chat,
  planning,
  artifact,
  banner,
}: {
  project: LiveProject;
  chat: LiveChat;
  planning: LivePlanning;
  artifact: PlanningArtifact;
  /** The shell's own banner for the work area (stage readiness). */
  banner?: ReactNode;
}) {
  const talk = useSyncExternalStore(chat.subscribe, chat.state, chat.state);
  const state = useSyncExternalStore(planning.subscribe, planning.state, planning.state);
  const navigate = useNavigate();
  const chatWidth = useWorkspace((s) => s.chatWidth);
  const setChatWidth = useWorkspace((s) => s.setChatWidth);
  const [draft, setDraft] = useState('');
  const [allSteps, setAllSteps] = useState(false);
  const now = useClock(talk.run !== null);
  useEffect(() => {
    void planning.load();
  }, [planning]);

  const end = useRef<HTMLDivElement>(null);
  const last = talk.turns.at(-1);
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end' });
  }, [talk.turns.length, last?.text, last?.steps.length]);

  const base = '/p/' + encodeURIComponent(project.id) + '/';
  const here = ARTIFACTS.find((a) => a.id === artifact)!;
  const brief: PlanningBrief = { idea: project.idea, domain: DOMAINS.find((d) => d.id === project.domain)?.name ?? null };
  const busy = state.running || talk.run !== null;
  const ready = state.at === 'ready';
  const written = ARTIFACTS.filter((a) => state.drafts[a.id] || state.accepted[a.id]);
  const text = state.drafts[artifact]?.text ?? state.accepted[artifact]?.content;
  const [tone, words] = status(state, artifact);
  const kind = draftState(state, artifact);
  const changed = changedAnswers(state);
  const unsent = artifact === 'interview' && changed.length > 0;
  const accepted = state.accepted[artifact];
  const requirements = artifact === 'spec' && text ? new Set(text.match(/^#{2,4}\s+R-\d+\b/gm)?.map((m) => m.replace(/^#+\s+/, ''))).size : 0;

  const models = () => navigate(base + 'usage');
  const start = () => void planning.start(startPrompt(brief));
  const update = () => void planning.start(revisePrompt({ ...brief, answers: changed }), { clearEdits: true });
  const writeMissing = () => void planning.start(changePrompt('Write ' + here.file + ', which is missing.', brief));
  const submit = async () => {
    const asked = draft.trim();
    if (busy || !ready || !asked) return;
    setDraft('');
    if (!(await planning.start(changePrompt(asked, brief)))) setDraft((now) => now || asked);
  };
  const lastAsked = [...talk.turns].reverse().find((t) => t.role === 'user')?.text;

  return (
    <>
      <ChatPanel
        title="Planning chat"
        sub={busy ? 'Working' : written.length ? written.length + ' of ' + ARTIFACTS.length + ' written' : 'Nothing written yet'}
        placeholder={written.length ? 'Ask for a change to the plan…' : 'Add something the plan should consider…'}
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
        sendDisabled={busy || !ready || !draft.trim()}
        beforeComposer={
          talk.problem ? (
            <Problem
              problem={talk.problem}
              onModels={models}
              onCheck={() => void chat.checkAgent()}
              onResend={lastAsked && !busy ? () => void planning.start(lastAsked, { clearEdits: isAnswersPrompt(lastAsked) }) : null}
            />
          ) : null
        }
      >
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
            <p>Start planning: your own agent writes an interview, a decision log, a pitch and a specification from your idea, as drafts.</p>
          </div>
        )}
        <div ref={end} />
      </ChatPanel>
      <section className="sp-main" aria-label="Work area" data-screen={here.screen}>
        {banner}
        <div className="sp-tabs" role="tablist" aria-label="Planning artifacts" data-feature="F104">
          {ARTIFACTS.map((a) => (
            <button
              key={a.id}
              type="button"
              role="tab"
              className="sp-tab"
              aria-selected={a.id === artifact}
              data-does={'Shows ' + a.name + ' in the work area'}
              data-feature="F104"
              onClick={() => navigate(base + (a.id === 'spec' ? 'spec' : a.id === 'interview' ? 'planning' : 'planning?artifact=' + a.id))}
            >
              {a.name}
            </button>
          ))}
          <span className="sp-fill" />
          <Btn label="Export" sm icon="download" does="Opens the export: the accepted planning files and DESIGN.md as a zip of Markdown" feature="F521" onClick={() => navigate(base + 'spec/export')} />
        </div>
        {ready && state.readProblem ? (
          <div className="sp-banner bad ap-live-problem" role="alert">
            <p>
              <b>The planning files could not be read.</b> {state.readProblem} The screen shows what was read last.
            </p>
          </div>
        ) : null}
        {state.problem ? (
          <div className="sp-banner bad ap-live-problem" role="alert">
            <p>
              <b>Not accepted.</b> {state.problem} Read the draft again, then accept it.
            </p>
          </div>
        ) : null}
        <div className="sp-work">
          <div className="sp-doc ap-live-doc">
            {state.at === 'loading' ? (
              <p className="ap-live-wait" role="status">
                Reading the planning files…
              </p>
            ) : state.at === 'failed' ? (
              <>
                <p role="alert">The planning of this project could not be read: {state.failure} Check that npm run app is still running.</p>
                <div className="ap-live-actions">
                  <Btn label="Try again" cls="ink" does="Reads the planning files again" feature="F103" onClick={() => void planning.load()} />
                </div>
              </>
            ) : (
              <>
                <div className="meta" data-draft-state={kind}>
                  <Pill tone={tone} label={words} />
                  <span>{here.file}</span>
                  {requirements ? <span>{requirements + (requirements === 1 ? ' requirement' : ' requirements')}</span> : null}
                </div>
                {text !== undefined ? (
                  <>
                    <div className="ap-live-actions">
                      {state.drafts[artifact] && kind !== 'accepted' ? (
                        <button
                          type="button"
                          className="sp-btn ink"
                          disabled={busy || unsent || state.accepting !== null}
                          data-does={'Accepts ' + here.file + ' exactly as shown and records it as ' + 'r' + ((accepted?.n ?? 0) + 1)}
                          data-feature="F432"
                          onClick={() => void planning.accept(artifact)}
                        >
                          {accepted ? 'Accept as r' + (accepted.n + 1) : 'Accept draft'}
                        </button>
                      ) : null}
                      {artifact === 'interview' && parseInterview(text).questions.length ? (
                        <button
                          type="button"
                          className="sp-btn ghost"
                          disabled={busy || !changed.length}
                          data-does="Runs your agent with the changed answers; it rewrites the four drafts"
                          data-feature="F411"
                          onClick={update}
                        >
                          {changed.length ? 'Update planning (' + changedWords(changed.length) + ')' : 'Update planning'}
                        </button>
                      ) : null}
                    </div>
                    {busy ? (
                      <p className="ap-live-state" role="status">
                        {(talk.run?.agentName ?? 'The agent') + ' is working. Accept is possible when the run has ended.'}
                      </p>
                    ) : null}
                    {unsent ? <p className="ap-live-state">Your changed answers are not in the files yet. Update planning first, then accept.</p> : null}
                    {artifact === 'interview' && state.drafts.interview ? (
                      <Interview text={text} edits={state.edits} onAnswer={planning.setAnswer} />
                    ) : (
                      <Markdown text={text} />
                    )}
                  </>
                ) : (
                  <>
                    <h2>{here.name}</h2>
                    {state.running ? (
                      <p role="status">{(talk.run?.agentName ?? 'The agent') + ' is writing the planning files. ' + here.file + ' appears here when it is written.'}</p>
                    ) : written.length ? (
                      <>
                        <p>{here.file} is not written yet.</p>
                        <div className="ap-live-actions">
                          <button type="button" className="sp-btn ink" disabled={busy} data-does={'Runs your agent to write ' + here.file + ' from the other planning files'} data-feature="F411" onClick={writeMissing}>
                            Write {here.file}
                          </button>
                        </div>
                      </>
                    ) : (
                      <>
                        <p>Planning writes an interview, a decision log, a pitch and a specification from your idea. They are drafts until you accept them.</p>
                        <h3>Your idea</h3>
                        <p className="ap-live-quote">{project.idea || 'No idea was recorded for this project.'}</p>
                        <div className="ap-live-actions">
                          <button type="button" className="sp-btn ink" disabled={busy} data-does="Runs your agent to write the four planning drafts; the run holds credits first" data-feature="F411" onClick={start}>
                            Start planning
                          </button>
                          <Btn label="Go to Design" cls="ghost" does="Opens the Design stage of this project, where your agent draws screens" feature="F102" onClick={() => navigate(base + 'design')} />
                          <Btn label="See the agents on this computer" cls="ghost" does="Opens Models and usage: the agents the engine found and the credits of this project" feature="F111" onClick={models} />
                        </div>
                      </>
                    )}
                  </>
                )}
              </>
            )}
          </div>
        </div>
      </section>
    </>
  );
}
