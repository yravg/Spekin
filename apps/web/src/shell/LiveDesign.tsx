import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { takeAutoSend, type ChatFrame, type ChatImage, type ChatProblem, type ChatState, type ChatTurn, type LiveChat } from '../data/chat';
import { takeQueuedContext } from '../data/frame-board';
import { frameWork, type FrameWork, type PendingEdit } from '../data/frame-edit';
import { frameReview, type FrameReview } from '../data/frame-review';
import type { LiveProject } from '../data/live';
import { carryPlan, finds, frameNotes, pairHealth, writeAccess, type Anchor, type FrameNotes, type FramePair, type Mark } from '../data/frame-notes';
import { odRawUrl, odRunClient } from '../data/od-run';
import { takeName } from '../data/takes';
import { useWorkspace } from '../state/workspace';
import { spekinLabel } from '../style/style-prompts';
import { Btn, IconBtn } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { Markdown } from '../ui/Markdown';
import { Pill } from '../ui/Pill';
import { ChatPanel } from './ChatPanel';
import { StageAbout } from '../stage-layout/StageMain';
import { CELL, PAGE, SANDBOX, ZOOM, pageHeight, sizedSrc } from './live-frame';
import { LivePreview, type PinPlace } from './LiveElement';
import { BoardMarks, CommentsPane, elementName, MarksPane, NewMark, OpenCount, PairDialog, PairHealth, PairSwitch, PinLayer } from './LiveFrameNotes';
import { LiveReview, type PairBefore } from './LiveReview';
import { LiveTakes } from './LiveTakes';
import { ProjectImages } from './ProjectImages';
import { GapBatch } from './GapBatch';
import { ViewSwitch } from './ViewSwitch';
import { scopeTurns } from './chat-scope';

// The Design stage of a real project (card OD-A3): the S35 chat that runs a local agent through the
// engine, and the S29 canvas with one live frame per HTML file the agent wrote. A frame runs the
// agent's page, so it is sandboxed (scripts only, no origin) and it is a draft: only a person
// accepts. OD-A4 adds changing one element (S32, in Preview), takes of a page (S31) and the Compare
// view with Accept, Reject and Revert (S33). Same classes as the boards; sample mode never draws this.

type View = 'Canvas' | 'Preview' | 'Document' | 'Compare';
const VIEWS: View[] = ['Canvas', 'Preview', 'Document', 'Compare'];
/** What is accepted of a frame, and whether the page on disk is that revision. */
export type Accepted = Record<string, { n: number; current: boolean }>;

/** What the board shows of Item 94 on each frame head: open threads (F710) and pairs (S73). */
interface BoardNotes {
  canWrite: boolean;
  /** S74: the marks layer is on; heads show "n marks" and thumbnails grouped counts. */
  marksOn: boolean;
  marks: (path: string) => Mark[];
  open: (path: string) => number;
  all: (path: string) => number;
  pairOf: (path: string) => FramePair | undefined;
  side: (path: string) => 'before' | 'after';
  setSide: (path: string, side: 'before' | 'after') => void;
  health: (path: string) => { moved: number | null; gone: boolean };
  before: (path: string) => ReactNode;
  onPair: (path: string) => void;
}

/** Where a click on the page goes (Item 94): a new thread or mark, or moving one that exists. */
type Placing = { kind: 'thread' | 'mark' } | { kind: 'move-mark' | 'place-thread'; id: string };
const anchorOf = (at: PinPlace): Anchor => ({ selector: at.element.selector || null, dx: 0, dy: 0, x_pct: at.xPct, y_pct: at.yPct });
const GAP = { x: 32, y: 36, head: 29, top: 52, left: 32 };

const number = (n: number) => n.toLocaleString('en-US');
const size = (bytes: number) => (bytes < 1024 ? bytes + ' B' : (bytes / 1024).toFixed(1) + ' KB');
const when = (ms: number) => new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' });

function Turn({ turn, all }: { turn: ChatTurn; all: boolean }) {
  if (turn.role === 'user') return <div className="sp-ub ap-live-words">{spekinLabel(turn.text)}</div>;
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
      {turn.text ? <Markdown text={turn.text} /> : going ? <p className="ap-live-wait">Waiting for the first words…</p> : null}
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
        {resend ? <Btn label="Send again" sm cls="ink" does="Sends your last message again as a new run of your agent" feature="F114" onClick={resend} /> : null}
        {reload ? <Btn label="Reload" sm cls="ink" does="Reloads the page and reads the conversation again" feature="F114" onClick={() => window.location.reload()} /> : null}
        {agent || resend ? (
          <Btn label="Models and usage" sm does="Opens Models and usage: the agents on this computer and the usage of this project" feature="F111" onClick={onModels} />
        ) : null}
      </div>
    </div>
  );
}

export function runLine(run: NonNullable<ChatState['run']>, now: number): [string, string, string] {
  const title = { reserving: 'Recording the run', starting: 'Starting ' + run.agentName, working: run.agentName + ' is working', stopping: 'Stopping' }[run.phase];
  const step = run.phase === 'reserving' ? "Billed by your agent's plan" : run.step || 'Writing the reply';
  const seconds = Math.max(0, Math.round((now - run.startedAt) / 1000));
  return [title, step, (run.tokens ? number(run.tokens) + ' tokens · ' : '') + seconds + ' s'];
}

/** Ticks once a second while `on`, for the run's elapsed time. */
export function useClock(on: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [on]);
  return now;
}

/** Compares each accepted frame's page on disk with its current revision, once per change. */
export function useAccepted(frames: ChatFrame[], revisions: { path: string; revisions: { n: number; content: string }[] }[], read: (path: string) => Promise<string>): Accepted {
  const [same, setSame] = useState<Record<string, boolean>>({});
  const reading = useRef(read);
  reading.current = read;
  const wanted = frames.flatMap((frame) => {
    const current = revisions.find((f) => f.path === frame.path)?.revisions.at(-1);
    return current ? [{ frame, current, key: frame.path + '@' + frame.mtime + '@r' + current.n }] : [];
  });
  const keys = wanted.map((w) => w.key).join('\n');
  useEffect(() => {
    let live = true;
    for (const { frame, current, key } of wanted) {
      if (same[key] !== undefined) continue;
      reading.current(frame.path).then(
        (text) => live && setSame((kept) => ({ ...kept, [key]: text === current.content })),
        () => {
          // Unread, the frame stays marked as a draft.
        },
      );
    }
    return () => {
      live = false;
    };
    // The keys name everything the comparison reads.
  }, [keys]);
  return Object.fromEntries(wanted.map(({ frame, current, key }) => [frame.path, { n: current.n, current: same[key] === true }]));
}

export function Pending({ edit, busy, running, onApply, onDismiss }: { edit: PendingEdit; busy: boolean; running: boolean; onApply: () => void; onDismiss: () => void }) {
  const waiting = edit.after === null;
  return (
    <div className="sp-banner ap-live-pending" data-pending={edit.path} role="status">
      <p>
        <b>{waiting ? 'Changing ' + edit.label + ' in ' + edit.path + '…' : edit.path + ': draft r' + edit.after + ' from your edit.'}</b> “{edit.instruction}”
        {waiting ? '' : ' Nothing is accepted.'}
      </p>
      {waiting ? null : (
        <div className="ap-live-actions">
          <button type="button" className="sp-btn ink sm" disabled={busy} data-does={'Keeps draft r' + edit.after + ' of ' + edit.path} data-feature="F229" onClick={onApply}>
            Apply
          </button>
          <button type="button" className="sp-btn ghost sm" disabled={busy || running} data-does={'Puts draft r' + edit.before.version + ' of ' + edit.path + ' back'} data-feature="F229" onClick={onDismiss}>
            Dismiss
          </button>
        </div>
      )}
    </div>
  );
}

function Frames({
  frames,
  images,
  projectId,
  accepted,
  takes,
  selected,
  onSelect,
  onOpen,
  onTakes,
  notes,
}: {
  /** Item 94: open-thread counts (F710) and Before / After pairs (S73) on each frame head. */
  notes: BoardNotes;
  frames: ChatFrame[];
  images: ChatImage[];
  projectId: string;
  accepted: Accepted;
  takes: Map<string, number>;
  selected: string;
  onSelect: (path: string) => void;
  onOpen: (path: string) => void;
  onTakes: (path: string) => void;
}) {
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
  // Each page says how tall it is, so its thumbnail shows the whole page (finding 8). A height
  // counts only from that frame's own window, and only for the address it was sent for.
  const pages = useRef(new Map<string, HTMLIFrameElement>());
  const [heights, setHeights] = useState<Record<string, number>>({});
  useEffect(() => {
    const heard = (e: MessageEvent) => {
      const height = pageHeight(e.data);
      if (height === null) return;
      for (const [src, page] of pages.current) {
        if (page.contentWindow && e.source === page.contentWindow) {
          setHeights((had) => (had[src] === height ? had : { ...had, [src]: height }));
          return;
        }
      }
    };
    window.addEventListener('message', heard);
    return () => window.removeEventListener('message', heard);
  }, []);
  const pageH = (f: ChatFrame) => heights[f.src] ?? PAGE.h;
  // A row is as tall as its tallest frame.
  const tops: number[] = [];
  let top = GAP.top;
  for (let i = 0; i < frames.length; i += columns) {
    const row = frames.slice(i, i + columns);
    row.forEach(() => tops.push(top));
    top += Math.round(Math.max(...row.map(pageH)) * ZOOM) + GAP.head + GAP.y;
  }
  return (
    <div className="ap-live-frames" ref={box}>
      <div className="can-world" style={{ minHeight: top + 'px' }}>
        {frames.map((f, i) => (
          <div
            key={f.path}
            className={'can-fr draft' + (f.path === selected ? ' sel' : '')}
            data-frame={f.path}
            data-page-height={pageH(f)}
            style={{ left: GAP.left + (i % columns) * (CELL.w + GAP.x) + 'px', top: tops[i] + 'px', width: CELL.w + 'px' }}
          >
            <div className="can-fh">
              <b title={f.title}>{f.title}</b>
              {f.title === f.path ? null : <span className="t" title={f.path}>{f.path}</span>}
              {f.revision ? <span className="r">r{f.revision}</span> : null}
              <span className={'dt' + (accepted[f.path]?.current ? ' ok' : '')} title={accepted[f.path]?.current ? 'Accepted r' + accepted[f.path]!.n : 'Draft'}>
                {accepted[f.path]?.current ? (notes.pairOf(f.path) ? '✓ r' : 'Accepted r') + accepted[f.path]!.n : 'Draft'}
              </span>
              {accepted[f.path] && !accepted[f.path]!.current ? <span className="t">r{accepted[f.path]!.n} accepted</span> : null}
              {notes.pairOf(f.path) ? (
                <PairSwitch pair={notes.pairOf(f.path)!} side={notes.side(f.path)} onSide={(side) => notes.setSide(f.path, side)} />
              ) : notes.canWrite ? (
                <button type="button" className="sp-btn ghost sm" data-does={'Pairs ' + f.path + ' with a Before: a frame, an image under before/, or an upload'} data-feature="F700" onClick={() => notes.onPair(f.path)}>
                  ⇄ Pair
                </button>
              ) : null}
              <OpenCount open={notes.open(f.path)} all={notes.all(f.path)} />
              {notes.marksOn && notes.marks(f.path).length ? (
                <span className="ap-rv-count mk" data-feature="F703">
                  {notes.marks(f.path).length} marks
                </span>
              ) : null}
              <span className="can-fill" />
              {takes.get(f.path) ? (
                <button type="button" className="sp-btn ghost sm" aria-label={'Open takes of ' + f.title} data-does={'Shows the takes of ' + f.path + ' beside its current draft'} data-feature="F201" onClick={() => onTakes(f.path)}>
                  {takes.get(f.path)} takes
                </button>
              ) : null}
              <IconBtn icon="eye" label={'Open ' + f.title} sm does={'Opens ' + f.path + ' in the Preview view'} feature="F105" onClick={() => onOpen(f.path)} />
            </div>
            <div className="can-fb" style={{ width: CELL.w + 'px', height: Math.round(pageH(f) * ZOOM) + 'px' }}>
              {notes.pairOf(f.path) && notes.side(f.path) === 'before' ? notes.before(f.path) : null}
              {notes.pairOf(f.path) ? <PairHealth pair={notes.pairOf(f.path)!} {...notes.health(f.path)} /> : null}
              {notes.marksOn ? <BoardMarks marks={notes.marks(f.path)} w={CELL.w} h={Math.round(pageH(f) * ZOOM)} /> : null}
              <iframe
                hidden={!!notes.pairOf(f.path) && notes.side(f.path) === 'before'}
                key={f.src}
                ref={(page) => {
                  if (page) pages.current.set(f.src, page);
                  else pages.current.delete(f.src);
                }}
                className="ap-live-page"
                title={'Preview of ' + f.title}
                sandbox={SANDBOX}
                src={sizedSrc(f.src)}
                tabIndex={-1}
                style={{ width: PAGE.w + 'px', height: pageH(f) + 'px', transform: 'scale(' + ZOOM + ')' }}
              />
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
      {images.length ? <ProjectImages images={images} projectId={projectId} /> : null}
    </div>
  );
}

function Source({ frame, accepted, read }: { frame: ChatFrame; accepted: Accepted[string] | undefined; read: (path: string) => Promise<string> }) {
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
        {accepted?.current ? <Pill tone="ok" label={'Accepted r' + accepted.n} /> : <Pill tone="warn" label="Draft" />}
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

/** The Design chat's own state: the conversation, what is typed, and the run. The desktop stage and
 *  the tablet and phone shell (card OD-A9) both use it, so the Home composer's first message is sent
 *  on whichever is showing. */
export function useDesignChat(project: LiveProject, chat: LiveChat) {
  const whole = useSyncExternalStore(chat.subscribe, chat.state, chat.state);
  // Design's chat shows Design's talk only, never the Planning runs (audit F-16).
  const state = useMemo(() => ({ ...whole, turns: scopeTurns(whole.turns, 'design') }), [whole]);
  const [draft, setDraft] = useState('');
  const [allSteps, setAllSteps] = useState(false);
  const now = useClock(state.run !== null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    void chat.load().then(() => {
      const { at, turns } = chat.state();
      setLoaded(at === 'ready');
      // The Home composer's request starts as the first message, once.
      if (at === 'ready' && takeAutoSend(project.id) && !turns.length && project.idea) void chat.send(project.idea);
    });
  }, [chat, project.id, project.idea]);

  const running = state.run !== null;
  const submit = async (text: string) => {
    if (running || !text.trim()) return;
    setDraft('');
    const context = takeQueuedContext();
    const sent = context ? await chat.send(text, { context }) : await chat.send(text);
    if (!sent) setDraft((now) => now || text);
  };
  const lastAsked = [...state.turns].reverse().find((t) => t.role === 'user')?.text;
  return { state, draft, setDraft, allSteps, setAllSteps, now, loaded, running, submit, lastAsked };
}

export function DesignChat({
  project,
  chat,
  talk,
  sub,
  width,
  onResize,
}: {
  project: LiveProject;
  chat: LiveChat;
  talk: ReturnType<typeof useDesignChat>;
  sub: string;
  width: number | null;
  onResize: (delta: number) => void;
}) {
  const { state, draft, setDraft, allSteps, setAllSteps, now, running, submit, lastAsked } = talk;
  const navigate = useNavigate();
  const usage = () => navigate('/p/' + encodeURIComponent(project.id) + '/usage');
  const end = useRef<HTMLDivElement>(null);
  const last = state.turns.at(-1);
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end' });
  }, [state.turns.length, last?.text, last?.steps.length]);
  const agentBlocked = state.problem?.kind === 'agent-missing' || state.problem?.kind === 'agent-signin';
  const sendReason = running
    ? 'A run is already in progress — wait for it to finish or press Stop.'
    : agentBlocked && state.problem
      ? state.problem.title + ' — click the agent selector to configure.'
      : !state.agent && state.at === 'loading'
        ? 'Detecting local agent…'
        : !draft.trim()
          ? 'Type a message to send.'
          : undefined;
  const showSendReason = Boolean(sendReason && (running || agentBlocked || (!state.agent && state.at === 'loading')));
  return (
    <ChatPanel
      title="Design chat"
      sub={sub}
      placeholder={state.turns.length ? 'Ask for a change…' : 'Describe a screen to design…'}
      draft={draft}
      model={{ source: 'Local', name: state.agent?.name ?? 'Looking for an agent…', est: 'no Spekin credits' }}
      width={width}
      onResize={onResize}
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
      sendReason={sendReason}
      showSendReason={showSendReason}
      beforeComposer={
        state.problem ? (
          <Problem problem={state.problem} onModels={usage} onCheck={() => void chat.checkAgent()} onResend={lastAsked && !running ? () => void chat.send(lastAsked) : null} />
        ) : null
      }
    >
      <StageAbout />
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
  );
}

export function LiveDesign({
  project,
  chat,
  work: givenWork,
  review: givenReview,
  readSource,
  readPickable,
  banner,
  notes: givenNotes,
  canWrite: givenCanWrite,
}: {
  project: LiveProject;
  chat: LiveChat;
  /** Item 94: threads, marks and pairs; the app's own unless a test gives them. */
  notes?: FrameNotes;
  /** Item 94: false for a "samples" person, who only reads (rule 6). */
  canWrite?: boolean;
  /** The project's element edits and takes, and its frame review; the app's own unless a test gives them. */
  work?: FrameWork;
  review?: FrameReview;
  readSource?: (path: string) => Promise<string>;
  /** A page with the engine's element selection bridge. */
  readPickable?: (path: string) => Promise<string>;
  /** The shell's own banner for the work area (stage readiness). */
  banner?: ReactNode;
}) {
  const talk = useDesignChat(project, chat);
  const { state, running, loaded } = talk;
  const navigate = useNavigate();
  const chatWidth = useWorkspace((s) => s.chatWidth);
  const setChatWidth = useWorkspace((s) => s.setChatWidth);
  const [view, setView] = useState<View>('Canvas');
  const [picked, setPicked] = useState<string | null>(null);
  const work = givenWork ?? frameWork(project.id, chat);
  const working = useSyncExternalStore(work.subscribe, work.state, work.state);
  const review = givenReview ?? frameReview(project.id, chat);
  const reviewed = useSyncExternalStore(review.subscribe, review.state, review.state);
  const [picking, setPicking] = useState(false);
  const [takesOpen, setTakesOpen] = useState(false);
  const read = readSource ?? ((path: string) => odRunClient.fileText(project.id, path));
  // Item 94 (S73-S75): what people left on the frames.
  const noteStore = givenNotes ?? frameNotes(project.id);
  const noted = useSyncExternalStore(noteStore.subscribe, noteStore.state, noteStore.state);
  const [canWriteNow, setCanWriteNow] = useState(givenCanWrite ?? true);
  useEffect(() => {
    void noteStore.load();
    const unwatch = noteStore.watch();
    if (givenCanWrite !== undefined) return unwatch;
    let live = true;
    void writeAccess().then((ok) => live && setCanWriteNow(ok));
    return () => {
      live = false;
      unwatch();
    };
  }, [noteStore, givenCanWrite]);
  const canWrite = givenCanWrite ?? canWriteNow;
  const [commentsOn, setCommentsOn] = useState(false);
  const [marksOn, setMarksOn] = useState(false);
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [placing, setPlacing] = useState<Placing | null>(null);
  const [draft, setDraft] = useState<{ kind: 'thread' | 'mark'; anchor: Anchor; name: string } | null>(null);
  const [chosenNote, setChosenNote] = useState<string | null>(null);
  const [sides, setSides] = useState<Record<string, 'before' | 'after'>>({});
  const [pairing, setPairing] = useState<string | null>(null);
  const [compareFrom, setCompareFrom] = useState<number | null>(null);
  const [pageText, setPageText] = useState<{ of: string; text: string } | null>(null);
  const asked = useRef<{ thread: string; turns: number } | null>(null);

  useEffect(() => {
    void review.load();
  }, [review]);
  // An edit whose run ended while no page was watching gets its Apply or Dismiss. Only once the chat
  // has read the project: by then it has joined a run that is still going.
  useEffect(() => {
    if (loaded && !state.run) void work.resume();
  }, [work, loaded, state.run]);

  // The picked frame, or the one changed last.
  const frame = state.frames.find((f) => f.path === picked) ?? [...state.frames].sort((a, b) => b.mtime - a.mtime)[0];
  const open = (path: string) => {
    setPicked(path);
    setPicking(false);
    setTakesOpen(false);
    setView('Preview');
  };
  const openTakes = (path: string) => {
    setPicked(path);
    setPicking(false);
    setTakesOpen(true);
  };
  // The frame picker is one row that scrolls sideways (finding 13); the chosen frame stays in view.
  const pickRow = useRef<HTMLDivElement>(null);
  const pickedPath = frame?.path;
  useEffect(() => {
    const on = pickRow.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (on && typeof on.scrollIntoView === 'function') on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [pickedPath, view, takesOpen]);
  const accepted = useAccepted(state.frames, reviewed.view.frames, read);
  const acceptedNow = state.frames.filter((f) => accepted[f.path]?.current).length;
  const takes = new Map<string, number>();
  for (const take of state.takes) {
    const base = takeName(take.path)!.base;
    takes.set(base, (takes.get(base) ?? 0) + 1);
  }
  const mine = frame ? state.takes.filter((t) => takeName(t.path)!.base === frame.path) : [];
  const busy = running || working.busy !== null;
  const drafts = state.frames.length + (state.frames.length === 1 ? ' draft frame' : ' draft frames');
  const boardLine = !state.frames.length
    ? 'Drafts appear here'
    : acceptedNow
      ? state.frames.length + (state.frames.length === 1 ? ' frame · ' : ' frames · ') + acceptedNow + ' accepted'
      : drafts + ' · nothing is accepted';

  // ---------- Item 94 (S73-S75) ----------
  const { threads: allThreads, marks: allMarks, pairs, suggested } = noted.view;
  const currentOf = (path: string) => reviewed.view.frames.find((f) => f.path === path)?.revisions.at(-1)?.n ?? 0;
  const current = frame ? currentOf(frame.path) : 0;
  const threads = frame ? allThreads.filter((t) => t.path === frame.path) : [];
  const marks = frame ? allMarks.filter((m) => m.path === frame.path) : [];
  const openHere = threads.filter((t) => t.status === 'open').length;
  // The page as written at its current revision: which pins lost their element (F707, F711).
  const textOf = frame ? frame.path + '@' + frame.mtime + '@' + current : '';
  const wantsText = !!frame && (threads.length > 0 || marks.length > 0);
  useEffect(() => {
    if (!wantsText || !frame) return;
    let live = true;
    read(frame.path).then(
      (text) => live && setPageText({ of: textOf, text }),
      () => live && setPageText(null),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantsText, textOf]);
  const text = pageText?.of === textOf ? pageText.text : null;
  const gone = new Set(text === null ? [] : threads.filter((t) => t.status === 'open' && t.revision < current && !finds(text, t.anchor.selector)).map((t) => t.id));
  // F707: after a new revision, every mark of the frame is carried or listed as lost, once.
  const carried = useRef('');
  useEffect(() => {
    if (!canWrite || !frame || text === null || noted.busy || noted.at !== 'ready') return;
    const plan = carryPlan(allMarks, frame.path, current, text);
    const key = textOf + ':' + (plan ? plan.found.join(',') + '|' + plan.lost.join(',') : '');
    if (!plan || carried.current === key) return;
    carried.current = key;
    void noteStore.carry(frame.path, current, plan.found, plan.lost);
  }, [canWrite, frame, text, textOf, current, allMarks, noted.busy, noted.at, noteStore]);
  // F712: the agent's answer to an ask goes back to its thread when the run ends.
  useEffect(() => {
    const ask = asked.current;
    if (!ask || state.run) return;
    const reply = state.turns.slice(ask.turns).filter((t) => t.role === 'assistant' && t.text.trim()).at(-1);
    if (!reply) return;
    asked.current = null;
    void noteStore.answer(ask.thread, reply.text.trim());
  }, [state.run, state.turns, noteStore]);
  const askAgent = async (id: string) => {
    const request = await noteStore.ask(id);
    if (!request) return;
    asked.current = { thread: id, turns: state.turns.length };
    await chat.send(request);
  };
  const filesNow = new Set([...state.frames.map((f) => f.path), ...(state.images ?? []).map((i) => i.path)]);
  const pairOf = (path: string) => pairs.find((p) => p.after === path);
  const board: BoardNotes = {
    canWrite,
    marksOn,
    marks: (path) => allMarks.filter((m) => m.path === path),
    open: (path) => allThreads.filter((t) => t.path === path && t.status === 'open').length,
    all: (path) => allThreads.filter((t) => t.path === path).length,
    pairOf,
    side: (path) => sides[path] ?? 'after',
    setSide: (path, side) => setSides((had) => ({ ...had, [path]: side })),
    health: (path) => {
      const pair = pairOf(path);
      return pair ? pairHealth(pair, Object.fromEntries(reviewed.view.frames.map((f) => [f.path, f.revisions.at(-1)])), filesNow) : { moved: null, gone: false };
    },
    before: (path) => {
      const pair = pairOf(path)!;
      if (!filesNow.has(pair.before.path)) {
        return (
          <div className="ap-rv-gone" data-feature="F702">
            <b>{pair.before.path} was deleted</b>
            <span>The After side is safe.</span>
            {canWrite ? (
              <span className="ap-rv-acts">
                <button type="button" className="sp-btn ghost sm" data-does="Opens the pair dialog to choose another Before" data-feature="F702" onClick={() => void noteStore.unpair(pair.id).then((ok) => ok && setPairing(path))}>
                  Pick another Before
                </button>
                <button type="button" className="sp-btn ghost sm" data-does="Removes the pair; both sides stay as files" data-feature="F702" onClick={() => void noteStore.unpair(pair.id)}>
                  Unpair
                </button>
              </span>
            ) : null}
          </div>
        );
      }
      if (pair.before.kind === 'image') {
        const image = (state.images ?? []).find((i) => i.path === pair.before.path);
        return <img className="ap-rv-before" src={odRawUrl(project.id, pair.before.path, image?.mtime ?? 0)} alt={'Before: ' + pair.before.path} />;
      }
      const other = state.frames.find((f) => f.path === pair.before.path)!;
      return <iframe className="ap-live-page" title={'Before: ' + other.title} sandbox={SANDBOX} src={sizedSrc(other.src)} tabIndex={-1} style={{ width: PAGE.w + 'px', height: PAGE.h + 'px', transform: 'scale(' + ZOOM + ')' }} />;
    },
    onPair: (path) => setPairing(path),
  };
  const shownFrames = onlyOpen ? state.frames.filter((f) => board.open(f.path) > 0) : state.frames;
  const pinFor: Placing | null = !canWrite || draft || noted.busy ? null : (placing ?? (commentsOn ? { kind: 'thread' } : marksOn ? { kind: 'mark' } : null));
  const onPin = (at: PinPlace) => {
    const anchor = anchorOf(at);
    const how = pinFor;
    setPlacing(null);
    if (!how || !frame) return;
    if (how.kind === 'thread' || how.kind === 'mark') setDraft({ kind: how.kind, anchor, name: elementName(at.element) });
    else if ('id' in how && how.kind === 'move-mark') void noteStore.patchMark(how.id, { anchor, revision: current });
    else if ('id' in how) void noteStore.place(how.id, current, anchor);
  };
  const reviewing = commentsOn || marksOn;
  // S73 Compare: the pair's Before is offered as a side; a frame side is read as text.
  const framePair = frame ? pairOf(frame.path) : undefined;
  const [pairText, setPairText] = useState<{ of: string; text: string } | null>(null);
  const pairFramePath = framePair?.before.kind === 'frame' && filesNow.has(framePair.before.path) ? framePair.before.path : null;
  useEffect(() => {
    if (!pairFramePath || view !== 'Compare') return;
    let live = true;
    read(pairFramePath).then(
      (text) => live && setPairText({ of: pairFramePath, text }),
      () => {},
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pairFramePath, view]);
  const pairBefore: PairBefore | null =
    framePair && filesNow.has(framePair.before.path)
      ? {
          path: framePair.before.path,
          label: framePair.labels.before,
          image: framePair.before.kind === 'image' ? odRawUrl(project.id, framePair.before.path, (state.images ?? []).find((i) => i.path === framePair.before.path)?.mtime ?? 0) : null,
          text: pairText?.of === framePair.before.path ? pairText.text : null,
        }
      : null;

  return (
    <>
      <DesignChat
        project={project}
        chat={chat}
        talk={talk}
        sub={frame ? frame.title + ' selected' : 'No frames yet'}
        width={chatWidth}
        onResize={(delta) => setChatWidth((chatWidth ?? 344) + delta)}
      />
      <section className="sp-main" aria-label="Work area">
        {banner}
        <div className="sp-tool">
          <ViewSwitch
            current={view}
            only={VIEWS}
            onChange={(v) => {
              setPicking(false);
              setTakesOpen(false);
              setView(v as View);
            }}
          />
          <span className="sp-crumb">
            Design
            <Icon name="chevR" size={12} />
            <b>{(view !== 'Canvas' || takesOpen) && frame ? frame.title + (takesOpen ? ' · takes' : '') : 'Design frames'}</b>
          </span>
          <span className="sp-fill" />
          {view === 'Preview' && frame && !takesOpen ? (
            <button
              type="button"
              className="sp-btn ghost sm"
              aria-pressed={picking}
              disabled={busy || !!working.pending[frame.path]}
              data-does="Lets you click one part of the page and say what should change about it"
              data-feature="F221"
              onClick={() => setPicking((on) => !on)}
            >
              Edit element
            </button>
          ) : null}
          {view === 'Preview' && frame && !takesOpen ? (
            <>
              <button
                type="button"
                className={'sp-btn ghost sm' + (commentsOn ? ' ap-rv-on' : '')}
                aria-pressed={commentsOn}
                data-does="Shows comment pins and the Comments pane; click the page to start a thread"
                data-feature="F708"
                onClick={() => {
                  setPicking(false);
                  setDraft(null);
                  setPlacing(null);
                  setCommentsOn((on) => !on);
                }}
              >
                ✉ Comments {openHere}
              </button>
              <button
                type="button"
                className={'sp-btn ghost sm' + (marksOn ? ' ap-rv-on' : '')}
                aria-pressed={marksOn}
                data-does="Shows the NEW / PARTIAL marks and notes layer; click the page to add one"
                data-feature="F703"
                onClick={() => {
                  setPicking(false);
                  setDraft(null);
                  setPlacing(null);
                  setMarksOn((on) => !on);
                }}
              >
                ◈ Marks {marks.length}
              </button>
            </>
          ) : null}
          {view === 'Canvas' && !takesOpen && allMarks.length ? (
            <button
              type="button"
              className={'sp-btn ghost sm' + (marksOn ? ' ap-rv-on' : '')}
              aria-pressed={marksOn}
              data-does="Shows how many marks each frame has, grouped by area of its thumbnail"
              data-feature="F703"
              onClick={() => setMarksOn((on) => !on)}
            >
              ◈ Marks
            </button>
          ) : null}
          {view === 'Canvas' && !takesOpen && allThreads.length ? (
            <button
              type="button"
              className="sp-btn ghost sm"
              aria-pressed={onlyOpen}
              data-does="Shows only the frames that have open comment threads"
              data-feature="F710"
              onClick={() => setOnlyOpen((on) => !on)}
            >
              Open comments only
            </button>
          ) : null}
          {frame ? (
            <button
              type="button"
              className="sp-btn ghost sm"
              aria-pressed={takesOpen}
              data-does={'Shows the takes of ' + frame.path + ', where you can ask for new ones'}
              data-feature="F201"
              onClick={() => (takesOpen ? setTakesOpen(false) : openTakes(frame.path))}
            >
              {mine.length ? 'Takes (' + mine.length + ')' : 'Takes'}
            </button>
          ) : null}
          <Btn
            label="Hand off"
            sm
            cls="ink"
            icon="download"
            does="Opens the coding hand-off: the accepted frames as a zip or as text for a coding agent"
            feature="F261"
            onClick={() => navigate('/p/' + encodeURIComponent(project.id) + '/design?artifact=handoff')}
          />
        </div>
        {working.problem ? (
          <div className="sp-banner bad" role="alert">
            <p>{working.problem}</p>
          </div>
        ) : null}
        {noted.problem ? (
          <div className="sp-banner bad" role="alert">
            <p>{noted.problem}</p>
          </div>
        ) : null}
        {noted.notice ? (
          <div className="sp-banner ap-rv-carried" role="status" data-feature="F707">
            <p>{noted.notice}</p>
          </div>
        ) : null}
        {working.notice ? (
          <div className="sp-banner" role="status">
            <p>{working.notice}</p>
          </div>
        ) : null}
        {Object.values(working.pending).map((edit) => (
          <Pending key={edit.path} edit={edit} busy={working.busy !== null} running={running} onApply={() => work.apply(edit.path)} onDismiss={() => void work.dismiss(edit.path)} />
        ))}
        {state.framesProblem ? (
          <div className="sp-banner bad" role="alert">
            <p>
              <b>The files could not be read.</b> {state.framesProblem} The board shows what was read last.
            </p>
          </div>
        ) : null}
        {(view !== 'Canvas' || takesOpen) && state.frames.length > 1 ? (
          <div className="ap-live-pick" role="group" aria-label="Frame" ref={pickRow}>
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
          {pairing && state.frames.some((f) => f.path === pairing) ? (
            <div className="ap-rv-modal">
              <PairDialog
                frame={state.frames.find((f) => f.path === pairing)!}
                frames={state.frames}
                images={(state.images ?? []).filter((i) => /\.(png|jpe?g|webp)$/i.test(i.path))}
                suggested={suggested.find((x) => x.after === pairing)?.before ?? null}
                busy={noted.busy}
                onCancel={() => setPairing(null)}
                onPair={(before, labels) => void noteStore.pair(pairing, before, labels).then((ok) => ok && setPairing(null))}
              />
            </div>
          ) : null}
          {takesOpen && frame ? (
            <LiveTakes
              key={frame.path}
              frame={frame}
              takes={mine}
              disabled={busy}
              onMake={(count, note) => void work.makeTakes(frame.path, count, note)}
              onPick={(take) => void work.pickTake(take)}
            />
          ) : view === 'Canvas' || !frame ? (
            <>
            <GapBatch
              projectId={project.id}
              frames={state.frames.map((f) => ({ path: f.path, title: f.title }))}
              selected={frame?.path ?? ''}
              canWrite={canWrite}
              readSource={read}
              writeFile={(name, content) => odRunClient.writeFile(project.id, name, content)}
              onRefresh={() => void chat.refresh()}
            />
            <div className="sp-cv" aria-label="Board: Design frames">
              <div className="sp-cvt">
                Design frames<span>{boardLine}</span>
              </div>
              {frame || state.images?.length ? (
                <Frames notes={board} frames={shownFrames} images={state.images ?? []} projectId={project.id} accepted={accepted} takes={takes} selected={frame?.path ?? ''} onSelect={setPicked} onOpen={open} onTakes={openTakes} />
              ) : (
                <div className="ap-live-none">
                  <b>No frames yet.</b>{' '}
                  <span>{running ? 'The agent is working. Pages appear here as it writes them.' : 'Send a message; the pages the agent writes appear here as drafts.'}</span>
                  {running ? null : (
                    <div className="ap-live-prompts" role="group" aria-label="Example prompts">
                      {[
                        'Design the home screen for this project',
                        'Sketch a simple list with filters',
                        'Draft an empty state with a clear next action',
                      ].map((prompt) => (
                        <button
                          key={prompt}
                          type="button"
                          className="sp-btn ghost sm"
                          data-does="Fills the Design chat with this example so you can send or edit it"
                          data-feature="F114"
                          onClick={() => talk.setDraft(prompt)}
                        >
                          {prompt}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
            </>
          ) : view === 'Preview' ? (
            <div className={reviewing ? 'ap-rv-wrap' : 'ap-rv-solo'}>
              {pinFor ? (
                <p className="ap-rv-hint" role="status">
                  {pinFor.kind === 'thread'
                    ? 'Click a point of the page to start a thread on r' + current + '.'
                    : pinFor.kind === 'mark'
                      ? 'Click a point of the page to add a mark; nothing is sent to the agent.'
                      : 'Click the page where it should go now.'}
                </p>
              ) : null}
              <LivePreview
                key={frame.path}
                frame={frame}
                picking={picking && !busy && !pinFor}
                pickable={readPickable ?? ((path) => odRunClient.pickablePage(project.id, path))}
                onSend={(element, instruction) => {
                  setPicking(false);
                  void work.edit(frame.path, element, instruction);
                }}
                pinning={!!pinFor && !picking}
                onPin={onPin}
                overlay={
                  reviewing
                    ? (box) => (
                        <>
                          <PinLayer
                            box={box}
                            threads={commentsOn ? threads : []}
                            marks={marksOn ? marks.filter((m) => m.lost_on === null || m.lost_on === undefined) : []}
                            selected={chosenNote}
                            onSelect={setChosenNote}
                            {...(canWrite && marksOn ? { onMove: (id: string, x: number, y: number) => void noteStore.patchMark(id, { anchor: { selector: null, dx: 0, dy: 0, x_pct: x, y_pct: y }, revision: current }) } : {})}
                          />
                          {draft?.kind === 'mark' ? (
                            <div className="ap-rv-at" style={{ left: Math.min(Math.round((draft.anchor.x_pct / 100) * box.w), Math.max(0, box.w - 300)) + 'px', top: Math.min(Math.round((draft.anchor.y_pct / 100) * box.h) + 16, Math.max(0, box.h - 330)) + 'px' }}>
                              <NewMark
                                current={current}
                                name={draft.name}
                                selector={draft.anchor.selector}
                                busy={noted.busy}
                                onCancel={() => setDraft(null)}
                                onAdd={(m) => void noteStore.newMark({ path: frame.path, revision: current, anchor: draft.anchor, ...m }).then((made) => made && setDraft(null))}
                              />
                            </div>
                          ) : null}
                        </>
                      )
                    : undefined
                }
              />
              {reviewing ? (
                <aside className="ap-rv-side" aria-label="Review notes">
                  {commentsOn ? (
                    <CommentsPane
                      frame={frame}
                      current={current}
                      threads={threads}
                      gone={gone}
                      selected={chosenNote}
                      canWrite={canWrite}
                      busy={noted.busy}
                      placing={pinFor?.kind === 'thread'}
                      draft={draft?.kind === 'thread' ? { selector: draft.anchor.selector, name: draft.name } : null}
                      onSelect={setChosenNote}
                      onStart={(body) => draft && void noteStore.newThread(frame.path, current, draft.anchor, body).then((t) => t && (setDraft(null), setChosenNote(t.id)))}
                      onCancel={() => setDraft(null)}
                      onReply={(id, body) => void noteStore.reply(id, body)}
                      onResolve={(id) => void noteStore.resolve(id)}
                      onReopen={(id) => void noteStore.reopen(id)}
                      onAsk={(id) => void askAgent(id)}
                      onPlace={(id) => setPlacing({ kind: 'place-thread', id })}
                      onCompare={(revision) => {
                        setCompareFrom(revision);
                        setView('Compare');
                      }}
                    />
                  ) : null}
                  {marksOn ? (
                    <MarksPane
                      marks={marks}
                      current={current}
                      selected={chosenNote}
                      canWrite={canWrite}
                      busy={noted.busy}
                      onSelect={setChosenNote}
                      onPlace={(id) => setPlacing({ kind: 'move-mark', id })}
                      onDelete={(id) => void noteStore.deleteMark(id)}
                    />
                  ) : null}
                </aside>
              ) : null}
            </div>
          ) : view === 'Compare' ? (
            <LiveReview key={frame.path + '@' + (compareFrom ?? '')} frame={frame} review={review} running={running} openThreads={openHere} from={compareFrom} pairBefore={pairBefore} />
          ) : (
            <Source frame={frame} accepted={accepted[frame.path]} read={read} />
          )}
        </div>
      </section>
    </>
  );
}
