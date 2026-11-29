import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { DESIGN_RUN_ESTIMATE, takeAutoSend, type ChatFrame, type ChatProblem, type ChatState, type ChatTurn, type LiveChat } from '../data/chat';
import type { LiveProject } from '../data/live';
import { odRunClient } from '../data/od-run';
import { useWorkspace } from '../state/workspace';
import { Btn, IconBtn } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { Pill } from '../ui/Pill';
import { ChatPanel } from './ChatPanel';
import { ViewSwitch } from './ViewSwitch';

// The Design stage of a real project (card OD-A3): the S35 chat that runs a local agent through the
// engine, and the S29 canvas with one live frame per HTML file the agent wrote. A frame runs the
// agent's page, so it is sandboxed (scripts only, no origin) and it is a draft: only a person
// accepts. Same classes as the boards; sample mode never draws this.

type View = 'Canvas' | 'Preview' | 'Document';
const VIEWS: View[] = ['Canvas', 'Preview', 'Document'];
const SANDBOX = 'allow-scripts';
// A frame is the page at 1280 x 900, drawn at a quarter size on the board.
const PAGE = { w: 1280, h: 900 };
const ZOOM = 0.25;
const CELL = { w: PAGE.w * ZOOM, h: PAGE.h * ZOOM };
const GAP = { x: 32, y: 36, head: 29, top: 52, left: 32 };

const number = (n: number) => n.toLocaleString('en-US');
const size = (bytes: number) => (bytes < 1024 ? bytes + ' B' : (bytes / 1024).toFixed(1) + ' KB');
const when = (ms: number) => new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' });

function Turn({ turn, all }: { turn: ChatTurn; all: boolean }) {
  if (turn.role === 'user') return <div className="sp-ub ap-live-words">{turn.text}</div>;
  const going = turn.status === 'queued' || turn.status === 'running';
  const tokens = turn.tokens ? turn.tokens.input_tokens + turn.tokens.output_tokens : 0;
  const steps = all ? turn.steps : turn.steps.slice(-4);
  return (
    <div className="sp-ai" data-turn={turn.status ?? 'done'}>
      <div className="h">
        <span className="av">S</span>
        {turn.agentName ?? 'The agent'}
        {tokens ? <em>{number(tokens)} tokens</em> : null}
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
  const resend = (problem.kind === 'run-failed' || problem.kind === 'start-failed') && onResend;
  const reload = problem.kind === 'engine' || problem.kind === 'settle-failed';
  return (
    <div className="sp-banner bad ap-live-problem" role="alert" data-problem={problem.kind}>
      <p>
        <b>{problem.title}.</b> {problem.detail}
      </p>
      <div className="ap-live-actions">
        {problem.kind === 'agent-signin' ? <Btn label="Check again" sm cls="ink" does="Asks the engine again whether the agent is signed in" feature="F296" onClick={onCheck} /> : null}
        {resend ? <Btn label="Send again" sm cls="ink" does="Sends your last message again; its run reserves credits first" feature="F114" onClick={resend} /> : null}
        {reload ? <Btn label="Reload" sm cls="ink" does="Reloads the page and reads the conversation again" feature="F114" onClick={() => window.location.reload()} /> : null}
        {agent || resend || problem.kind === 'credits' ? (
          <Btn label="Models and usage" sm does="Opens Models and usage: the agents on this computer and the credits of this project" feature="F111" onClick={onModels} />
        ) : null}
      </div>
    </div>
  );
}

function runLine(run: NonNullable<ChatState['run']>, now: number): [string, string, string] {
  const title = { reserving: 'Reserving credits', starting: 'Starting ' + run.agentName, working: run.agentName + ' is working', stopping: 'Stopping' }[run.phase];
  const step = run.phase === 'reserving' ? 'Holding up to ' + DESIGN_RUN_ESTIMATE.reserve + ' cr' : run.step || 'Writing the reply';
  const seconds = Math.max(0, Math.round((now - run.startedAt) / 1000));
  return [title, step, (run.tokens ? number(run.tokens) + ' tokens · ' : '') + seconds + ' s'];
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

function Frames({ frames, selected, onSelect, onOpen }: { frames: ChatFrame[]; selected: string; onSelect: (path: string) => void; onOpen: (path: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [columns, setColumns] = useState(2);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const fit = () => setColumns(Math.max(1, Math.floor((el.clientWidth - GAP.left) / (CELL.w + GAP.x))));
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const rows = Math.ceil(frames.length / columns);
  return (
    <div className="ap-live-frames" ref={box}>
      <div className="can-world" style={{ minHeight: GAP.top + rows * (CELL.h + GAP.head + GAP.y) + 'px' }}>
        {frames.map((f, i) => (
          <div
            key={f.path}
            className={'can-fr draft' + (f.path === selected ? ' sel' : '')}
            data-frame={f.path}
            style={{ left: GAP.left + (i % columns) * (CELL.w + GAP.x) + 'px', top: GAP.top + Math.floor(i / columns) * (CELL.h + GAP.head + GAP.y) + 'px', width: CELL.w + 'px' }}
          >
            <div className="can-fh">
              <b>{f.title}</b>
              {f.title === f.path ? null : <span className="t">{f.path}</span>}
              {f.revision ? <span className="r">r{f.revision}</span> : null}
              <span className="dt">Draft</span>
              <span className="can-fill" />
              <IconBtn icon="eye" label={'Open ' + f.title} sm does={'Opens ' + f.path + ' in the Preview view'} feature="F105" onClick={() => onOpen(f.path)} />
            </div>
            <div className="can-fb" style={{ width: CELL.w + 'px', height: CELL.h + 'px' }}>
              <iframe key={f.src} className="ap-live-page" title={'Preview of ' + f.title} sandbox={SANDBOX} src={f.src} tabIndex={-1} style={{ width: PAGE.w + 'px', height: PAGE.h + 'px', transform: 'scale(' + ZOOM + ')' }} />
              <button
                type="button"
                className="ap-live-hit"
                aria-label={'Select ' + f.title}
                aria-pressed={f.path === selected}
                data-does={'Selects ' + f.path + '; Preview and Document then show it. Double click opens the Preview'}
                data-feature="F165"
                onClick={() => onSelect(f.path)}
                onDoubleClick={() => onOpen(f.path)}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Source({ frame, read }: { frame: ChatFrame; read: (path: string) => Promise<string> }) {
  const [source, setSource] = useState<{ of: string; text: string | null; error: string | null }>({ of: '', text: null, error: null });
  const reading = useRef(read);
  reading.current = read;
  const of = frame.path + '@' + frame.mtime;
  useEffect(() => {
    let current = true;
    reading.current(frame.path).then(
      (text) => current && setSource({ of, text, error: null }),
      (error: unknown) => current && setSource({ of, text: null, error: error instanceof Error ? error.message : String(error) }),
    );
    return () => {
      current = false;
    };
  }, [of, frame.path]);
  const mine = source.of === of ? source : null;
  return (
    <div className="sp-doc ap-live-doc">
      <div className="meta">
        <Pill tone="warn" label="Draft" />
        <span>
          {frame.path} · {size(frame.size)}
          {frame.revision ? ' · r' + frame.revision : ''} · changed {when(frame.mtime)}
        </span>
      </div>
      <h2>{frame.title}</h2>
      <h3>Source</h3>
      {mine?.error ? (
        <p role="alert">The source could not be read: {mine.error}</p>
      ) : mine?.text == null ? (
        <p role="status">Reading the file…</p>
      ) : (
        <pre className="ap-live-source">{mine.text}</pre>
      )}
    </div>
  );
}

export function LiveDesign({
  project,
  chat,
  readSource,
  banner,
}: {
  project: LiveProject;
  chat: LiveChat;
  readSource?: (path: string) => Promise<string>;
  /** The shell's own banner for the work area (stage readiness). */
  banner?: ReactNode;
}) {
  const state = useSyncExternalStore(chat.subscribe, chat.state, chat.state);
  const navigate = useNavigate();
  const chatWidth = useWorkspace((s) => s.chatWidth);
  const setChatWidth = useWorkspace((s) => s.setChatWidth);
  const [draft, setDraft] = useState('');
  const [view, setView] = useState<View>('Canvas');
  const [picked, setPicked] = useState<string | null>(null);
  const [allSteps, setAllSteps] = useState(false);
  const now = useClock(state.run !== null);

  useEffect(() => {
    void chat.load().then(() => {
      const { at, turns } = chat.state();
      // The Home composer's request starts as the first message, once.
      if (at === 'ready' && takeAutoSend(project.id) && !turns.length && project.idea) void chat.send(project.idea);
    });
  }, [chat, project.id, project.idea]);

  const end = useRef<HTMLDivElement>(null);
  const last = state.turns.at(-1);
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end' });
  }, [state.turns.length, last?.text, last?.steps.length]);

  const running = state.run !== null;
  const submit = async (text: string) => {
    if (running || !text.trim()) return;
    setDraft('');
    if (!(await chat.send(text))) setDraft((now) => now || text);
  };
  const lastAsked = [...state.turns].reverse().find((t) => t.role === 'user')?.text;
  // The picked frame, or the one changed last.
  const frame = state.frames.find((f) => f.path === picked) ?? [...state.frames].sort((a, b) => b.mtime - a.mtime)[0];
  const usage = () => navigate('/p/' + encodeURIComponent(project.id) + '/usage');
  const open = (path: string) => {
    setPicked(path);
    setView('Preview');
  };
  const drafts = state.frames.length + (state.frames.length === 1 ? ' draft frame' : ' draft frames');

  return (
    <>
      <ChatPanel
        title="Design chat"
        sub={frame ? frame.title + ' selected' : 'No frames yet'}
        placeholder={state.turns.length ? 'Ask for a change…' : 'Describe a screen to design…'}
        draft={draft}
        model={{ source: 'Local', name: state.agent?.name ?? 'Looking for an agent…', est: 'holds ' + DESIGN_RUN_ESTIMATE.reserve + ' cr' }}
        width={chatWidth}
        onResize={(delta) => setChatWidth((chatWidth ?? 344) + delta)}
        {...(state.run ? { run: runLine(state.run, now) } : {})}
        onShowSteps={() => setAllSteps((all) => !all)}
        onStopRun={() => void chat.stop()}
        onDraftChange={setDraft}
        onComposerKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void submit(draft);
          }
        }}
        onOpenModel={usage}
        onSend={() => void submit(draft)}
        sendDisabled={running || !draft.trim()}
        beforeComposer={
          state.problem ? (
            <Problem problem={state.problem} onModels={usage} onCheck={() => void chat.checkAgent()} onResend={lastAsked && !running ? () => void chat.send(lastAsked) : null} />
          ) : null
        }
      >
        {state.at === 'loading' ? (
          <p className="ap-live-wait" role="status">
            Reading the conversation…
          </p>
        ) : state.at === 'failed' ? (
          <div className="sp-banner bad ap-live-problem" role="alert">
            <p>
              <b>The conversation could not be read.</b> {state.failure} Check that npm run app is still running.
            </p>
            <div className="ap-live-actions">
              <Btn label="Try again" sm cls="ink" does="Reads the conversation again" feature="F114" onClick={() => void chat.load()} />
            </div>
          </div>
        ) : state.turns.length ? (
          state.turns.map((turn) => <Turn key={turn.id} turn={turn} all={allSteps} />)
        ) : (
          <div className="sp-ai">
            <div className="h">
              <span className="av">S</span>Spekin
            </div>
            <p>Describe a screen. Your own agent draws it as a page on this computer; it appears on the board as a draft.</p>
          </div>
        )}
        <div ref={end} />
      </ChatPanel>
      <section className="sp-main" aria-label="Work area">
        {banner}
        <div className="sp-tool">
          <ViewSwitch current={view} only={VIEWS} onChange={(v) => setView(v as View)} />
          <span className="sp-crumb">
            Design
            <Icon name="chevR" size={12} />
            <b>{view !== 'Canvas' && frame ? frame.title : 'Design frames'}</b>
          </span>
          <span className="sp-fill" />
        </div>
        {state.framesProblem ? (
          <div className="sp-banner bad" role="alert">
            <p>
              <b>The files could not be read.</b> {state.framesProblem} The board shows what was read last.
            </p>
          </div>
        ) : null}
        {view !== 'Canvas' && state.frames.length > 1 ? (
          <div className="ap-live-pick" role="group" aria-label="Frame">
            {state.frames.map((f) => (
              <button
                key={f.path}
                type="button"
                className="sp-btn ghost sm"
                aria-pressed={f.path === frame?.path}
                data-does={'Shows ' + f.path}
                data-feature="F165"
                onClick={() => setPicked(f.path)}
              >
                {f.title}
              </button>
            ))}
          </div>
        ) : null}
        <div className="sp-work">
          {view === 'Canvas' || !frame ? (
            <div className="sp-cv" aria-label="Board: Design frames">
              <div className="sp-cvt">
                Design frames<span>{state.frames.length ? drafts + ' · nothing is accepted' : 'Drafts appear here'}</span>
              </div>
              {frame ? (
                <Frames frames={state.frames} selected={frame.path} onSelect={setPicked} onOpen={open} />
              ) : (
                <div className="ap-live-none">
                  <b>No frames yet.</b>
                  <span>{running ? 'The agent is working. Pages appear here as it writes them.' : 'Send a message; the pages the agent writes appear here as drafts.'}</span>
                </div>
              )}
            </div>
          ) : view === 'Preview' ? (
            <div className="ap-live-preview">
              <iframe key={frame.src} title={'Preview of ' + frame.title} sandbox={SANDBOX} src={frame.src} />
            </div>
          ) : (
            <Source frame={frame} read={readSource ?? ((path) => odRunClient.fileText(project.id, path))} />
          )}
        </div>
      </section>
    </>
  );
}
