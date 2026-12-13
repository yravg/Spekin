import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router';
import { takeAutoSend, type ChatFrame, type ChatImage, type ChatProblem, type ChatState, type ChatTurn, type LiveChat } from '../data/chat';
import { frameWork, type FrameWork, type PendingEdit } from '../data/frame-edit';
import { frameReview, type FrameReview } from '../data/frame-review';
import type { LiveProject } from '../data/live';
import { odRawUrl, odRunClient } from '../data/od-run';
import { takeName } from '../data/takes';
import { useWorkspace } from '../state/workspace';
import { spekinLabel } from '../style/style-prompts';
import { Btn, IconBtn } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { Markdown } from '../ui/Markdown';
import { Pill } from '../ui/Pill';
import { ChatPanel } from './ChatPanel';
import { CELL, PAGE, SANDBOX, ZOOM, pageHeight, sizedSrc } from './live-frame';
import { LivePreview } from './LiveElement';
import { LiveReview } from './LiveReview';
import { LiveTakes } from './LiveTakes';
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
}: {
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
              <b>{f.title}</b>
              {f.title === f.path ? null : <span className="t">{f.path}</span>}
              {f.revision ? <span className="r">r{f.revision}</span> : null}
              <span className={'dt' + (accepted[f.path]?.current ? ' ok' : '')}>{accepted[f.path]?.current ? 'Accepted r' + accepted[f.path]!.n : 'Draft'}</span>
              {accepted[f.path] && !accepted[f.path]!.current ? <span className="t">r{accepted[f.path]!.n} accepted</span> : null}
              <span className="can-fill" />
              {takes.get(f.path) ? (
                <button type="button" className="sp-btn ghost sm" aria-label={'Open takes of ' + f.title} data-does={'Shows the takes of ' + f.path + ' beside its current draft'} data-feature="F201" onClick={() => onTakes(f.path)}>
                  {takes.get(f.path)} takes
                </button>
              ) : null}
              <IconBtn icon="eye" label={'Open ' + f.title} sm does={'Opens ' + f.path + ' in the Preview view'} feature="F105" onClick={() => onOpen(f.path)} />
            </div>
            <div className="can-fb" style={{ width: CELL.w + 'px', height: Math.round(pageH(f) * ZOOM) + 'px' }}>
              <iframe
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

/** Copy text, with the textarea fallback a plain HTTP address needs. */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Falls through to the textarea.
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  let done = false;
  try {
    done = document.execCommand('copy');
  } catch {
    done = false;
  }
  area.remove();
  return done;
}

const kb = (size: number) => (size < 1024 * 1024 ? Math.max(1, Math.round(size / 1024)) + ' KB' : (size / (1024 * 1024)).toFixed(1) + ' MB');

/**
 * Images uploaded to the project (finding 14): files, not frames. Each shows small with its name and
 * folder; opening one shows it whole with its path to copy. Pairing an image with a frame is S73
 * (F700), held for the owner: nothing here makes a pair.
 */
function ProjectImages({ images, projectId }: { images: ChatImage[]; projectId: string }) {
  const [open, setOpen] = useState<string | null>(null);
  const [copied, setCopied] = useState<'' | 'yes' | 'no'>('');
  const shown = images.find((i) => i.path === open) ?? null;
  const src = (i: ChatImage) => odRawUrl(projectId, i.path, i.mtime);
  const close = () => {
    setOpen(null);
    setCopied('');
  };
  return (
    <section className="ap-live-images" aria-label="Images in this project">
      <div className="ap-live-images-h">
        <b>Images</b>
        <span>
          {images.length === 1 ? '1 file' : images.length + ' files'} · uploaded to this project, not frames
        </span>
      </div>
      <div className="ap-live-images-grid">
        {images.map((i) => (
          <button
            key={i.path}
            type="button"
            className="ap-live-image"
            aria-label={'Open image ' + i.path}
            aria-pressed={i.path === open}
            data-image={i.path}
            data-does={'Shows ' + i.path + ' whole, with its path to copy'}
            onClick={() => {
              setOpen(i.path);
              setCopied('');
            }}
          >
            <span className="th">
              <img src={src(i)} alt="" loading="lazy" />
            </span>
            <span className="nm">{i.name}</span>
            <span className="fd">{i.folder ? i.folder + '/' : 'project top'}</span>
          </button>
        ))}
      </div>
      {/* Over the whole window: the board clips anything fixed inside it. */}
      {shown ? createPortal(
        <div
          className="ap-live-imgview"
          role="dialog"
          aria-label={'Image ' + shown.path}
          onKeyDown={(e) => {
            if (e.key === 'Escape') close();
          }}
        >
          <div className="hd">
            <b>{shown.name}</b>
            <code>{shown.path}</code>
            <span className="t">{kb(shown.size)}</span>
            <span className="can-fill" />
            <button
              type="button"
              className="sp-btn ghost sm"
              autoFocus
              data-does={'Copies the path ' + shown.path + ', as a page refers to it'}
              onClick={() => void copyText(shown.path).then((done) => setCopied(done ? 'yes' : 'no'))}
            >
              {copied === 'yes' ? 'Path copied' : 'Copy path'}
            </button>
            <a className="sp-btn ghost sm" href={src(shown)} target="_blank" rel="noreferrer" data-does={'Opens ' + shown.path + ' by itself in a new tab'}>
              Open
            </a>
            <button type="button" className="sp-btn ghost sm" data-does="Closes the image" onClick={close}>
              Close
            </button>
          </div>
          {copied === 'no' ? (
            <p className="ap-live-pickhint bad" role="alert">
              The path could not be copied here. Select it above and copy it.
            </p>
          ) : null}
          <div className="bd">
            <img src={src(shown)} alt={shown.path} />
          </div>
        </div>,
        document.body,
      ) : null}
    </section>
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
    if (!(await chat.send(text))) setDraft((now) => now || text);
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
}: {
  project: LiveProject;
  chat: LiveChat;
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
            <div className="sp-cv" aria-label="Board: Design frames">
              <div className="sp-cvt">
                Design frames<span>{boardLine}</span>
              </div>
              {frame || state.images?.length ? (
                <Frames frames={state.frames} images={state.images ?? []} projectId={project.id} accepted={accepted} takes={takes} selected={frame?.path ?? ''} onSelect={setPicked} onOpen={open} onTakes={openTakes} />
              ) : (
                <div className="ap-live-none">
                  <b>No frames yet.</b>
                  <span>{running ? 'The agent is working. Pages appear here as it writes them.' : 'Send a message; the pages the agent writes appear here as drafts.'}</span>
                </div>
              )}
            </div>
          ) : view === 'Preview' ? (
            <LivePreview
              key={frame.path}
              frame={frame}
              picking={picking && !busy}
              pickable={readPickable ?? ((path) => odRunClient.pickablePage(project.id, path))}
              onSend={(element, instruction) => {
                setPicking(false);
                void work.edit(frame.path, element, instruction);
              }}
            />
          ) : view === 'Compare' ? (
            <LiveReview key={frame.path} frame={frame} review={review} running={running} />
          ) : (
            <Source frame={frame} accepted={accepted[frame.path]} read={read} />
          )}
        </div>
      </section>
    </>
  );
}
