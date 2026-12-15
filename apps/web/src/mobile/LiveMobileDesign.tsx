import { ProjectImages } from '../shell/ProjectImages';
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { installShareHeader } from '../data/frame-board';
import { GapBatch } from '../shell/GapBatch';
import type { ChatFrame, LiveChat } from '../data/chat';
import { diffLines } from '../data/diff';
import { frameWork, type FrameWork } from '../data/frame-edit';
import { frameReview, type FrameReview } from '../data/frame-review';
import type { LiveProject } from '../data/live';
import { odRunClient, type OdFileVersion } from '../data/od-run';
import { takeName } from '../data/takes';
import { DesignChat, Pending, useAccepted, useDesignChat, type Accepted } from '../shell/LiveDesign';
import { folder, withBase } from '../shell/LiveReview';
import { Pill } from '../ui/Pill';
import { DeviceIcon } from './DeviceIcon';
import { LiveThumb, LiveViewer, type PageSource } from './LiveFramePage';
import { MobilePage, type MobileChrome, type MobileTier } from './LiveMobileShell';
import { Sheet } from './T01Parts';
import { usePhoneNotes } from './LivePhoneNotes';
import { frameNotes, writeAccess, type FrameNotes } from '../data/frame-notes';

// T01's Frames and Review tabs for a real project (card OD-A9): the list and one sandboxed frame,
// the Design chat in a sheet (phone) or in place of the list (tablet), and the review queue with
// Original and Changed, Dismiss and Apply. A run only makes drafts; Apply asks first, Cancel is the
// default, and only that confirmation accepts a revision on the Rust server.

export interface MobileDesignDeps {
  review?: FrameReview;
  work?: FrameWork;
  readSource?: (path: string) => Promise<string>;
}

type Tone = ['ok' | 'warn' | 'mute', string];
type Filter = 'All' | 'Accepted' | 'Draft';
const FILTERS: Filter[] = ['All', 'Accepted', 'Draft'];
type SheetId = 'chat' | 'actions' | 'filter' | 'confirm' | null;

const size = (bytes: number) => (bytes < 1024 ? bytes + ' B' : (bytes / 1024).toFixed(1) + ' KB');
const said = (error: unknown) => (error instanceof Error ? error.message : String(error));
const keyOf = (f: ChatFrame) => f.path + '@' + f.mtime + '@' + (f.revision ?? '');

/** The engine's drafts of each page, read again when the page changes. */
function useDrafts(frames: ChatFrame[], review: FrameReview) {
  const [read, setRead] = useState<Record<string, { list: OdFileVersion[]; error: string | null }>>({});
  const keys = frames.map(keyOf).join('\n');
  useEffect(() => {
    let live = true;
    for (const frame of frames) {
      const key = keyOf(frame);
      if (read[key] && !read[key].error) continue;
      review.drafts(frame.path).then(
        (list) => live && setRead((kept) => ({ ...kept, [key]: { list, error: null } })),
        (error: unknown) => live && setRead((kept) => ({ ...kept, [key]: { list: [], error: said(error) } })),
      );
    }
    return () => {
      live = false;
    };
    // The keys name everything that is read.
  }, [keys, review]);
  return (frame: ChatFrame) => read[keyOf(frame)] ?? null;
}

/** The text of one draft. */
function useDraftText(review: FrameReview, path: string | null, id: string | null) {
  const [read, setRead] = useState<Record<string, { text: string | null; error: string | null }>>({});
  const key = path && id ? path + '|' + id : null;
  useEffect(() => {
    if (!key || !path || !id || read[key]?.text != null) return;
    let live = true;
    review.draftText(path, id).then(
      (text) => live && setRead((kept) => ({ ...kept, [key]: { text, error: null } })),
      (error: unknown) => live && setRead((kept) => ({ ...kept, [key]: { text: null, error: said(error) } })),
    );
    return () => {
      live = false;
    };
  }, [review, key]);
  return key ? (read[key] ?? { text: null, error: null }) : { text: null, error: null };
}

export function LiveMobileDesign({
  tier,
  shell,
  project,
  chat,
  tab,
  onTab,
  banner,
  onWaiting,
  review: givenReview,
  work: givenWork,
  readSource,
  notes: givenNotes,
}: MobileDesignDeps & {
  /** Item 94: threads, marks and pairs; the app's own unless a test gives them. */
  notes?: FrameNotes;
  tier: MobileTier;
  /** The live shell around a body, given how many pages wait for a decision. */
  shell: (waiting: number, body: (chrome: MobileChrome) => ReactNode) => ReactNode;
  project: LiveProject;
  chat: LiveChat;
  tab: 'frames' | 'review';
  onTab: (tab: 'frames' | 'review') => void;
  banner?: ReactNode;
  /** Told how many pages wait, so the other tabs can show it too. */
  onWaiting?: (waiting: number) => void;
}) {
  const talk = useDesignChat(project, chat);
  const { state, running, loaded } = talk;
  const review = givenReview ?? frameReview(project.id, chat);
  const reviewed = useSyncExternalStore(review.subscribe, review.state, review.state);
  const work = givenWork ?? frameWork(project.id, chat);
  const working = useSyncExternalStore(work.subscribe, work.state, work.state);
  const read = readSource ?? ((path: string) => odRunClient.fileText(project.id, path));
  const phone = tier === 'phone';

  useEffect(() => {
    void review.load();
  }, [review]);
  useEffect(() => {
    if (loaded && !state.run) void work.resume();
  }, [work, loaded, state.run]);

  const [picked, setPicked] = useState<string | null>(null);
  const [viewing, setViewing] = useState(false);
  const [chatting, setChatting] = useState(false);
  const [sheet, setSheet] = useState<SheetId>(null);
  const [actionPath, setActionPath] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('All');
  const [original, setOriginal] = useState(false);
  const [shownRev, setShownRev] = useState<{ path: string; n: number } | null>(null);
  useEffect(() => {
    setSheet(null);
    setViewing(false);
    setOriginal(false);
    if (tab === 'review') setChatting(false);
  }, [tab]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setSheet(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const accepted: Accepted = useAccepted(state.frames, reviewed.view.frames, read);
  const draftsOf = useDrafts(state.frames, review);
  const latestOf = (f: ChatFrame) => draftsOf(f)?.list.at(-1) ?? null;
  const isAccepted = (f: ChatFrame) => accepted[f.path]?.current === true;
  const isDismissed = (f: ChatFrame) => {
    const draft = latestOf(f);
    return !!draft && reviewed.view.log.some((e) => e.target_id === 'frame:' + f.path && e.reason.startsWith('rejected draft r' + draft.version + ' '));
  };
  const status = (f: ChatFrame): Tone => {
    if (isAccepted(f)) return ['ok', 'Accepted r' + accepted[f.path]!.n];
    const draft = latestOf(f);
    if (isDismissed(f)) return ['mute', 'Dismissed r' + draft!.version];
    return ['warn', draft ? 'Draft r' + draft.version : 'Draft'];
  };
  const waiting = state.frames.filter((f) => !isAccepted(f) && !isDismissed(f));
  useEffect(() => {
    onWaiting?.(waiting.length);
  }, [onWaiting, waiting.length]);
  // The pages that wait for a decision come first.
  const queue = [...waiting, ...state.frames.filter((f) => !waiting.includes(f))];
  const newest = [...state.frames].sort((a, b) => b.mtime - a.mtime)[0];
  const frame = state.frames.find((f) => f.path === picked) ?? (tab === 'review' ? queue[0] : newest) ?? null;
  // Item 94 (rule 5): threads to read, reply and resolve; marks and pairs read-only.
  const noteStore = givenNotes ?? frameNotes(project.id);
  const [shareParams] = useSearchParams();
  const shared = shareParams.get('share');
  useEffect(() => {
    if (!shared) return;
    return installShareHeader(shared);
  }, [shared]);
  const [canWrite, setCanWrite] = useState(!shared);
  useEffect(() => {
    void noteStore.load();
    const unwatch = noteStore.watch();
    let live = true;
    void writeAccess().then((ok) => live && setCanWrite(ok && !shared));
    return () => {
      live = false;
      unwatch();
    };
  }, [noteStore]);
  const phoneNotes = usePhoneNotes({
    notes: noteStore,
    projectId: project.id,
    path: frame?.path ?? '',
    current: frame ? (reviewed.view.frames.find((f) => f.path === frame.path)?.revisions.at(-1)?.n ?? 0) : 0,
    canWrite,
  });
  const index = frame ? queue.findIndex((f) => f.path === frame.path) : -1;

  // The review of the page that is picked.
  const revisions = frame ? (reviewed.view.frames.find((f) => f.path === frame.path)?.revisions ?? []) : [];
  const current = revisions.at(-1) ?? null;
  const drafts = frame ? draftsOf(frame) : null;
  const draft = drafts?.list.at(-1) ?? null;
  const previous = drafts?.list.at(-2) ?? null;
  const changed = useDraftText(review, frame?.path ?? null, tab === 'review' ? (draft?.id ?? null) : null);
  const before = useDraftText(review, frame?.path ?? null, tab === 'review' && !current ? (previous?.id ?? null) : null);
  const beforeText = current ? current.content : before.text;
  const hasBefore = !!current || !!previous;
  const lines = beforeText !== null && changed.text !== null ? diffLines(beforeText, changed.text) : null;
  const added = lines?.filter((l) => l.kind === 'add').length ?? 0;
  const removed = lines?.filter((l) => l.kind === 'del').length ?? 0;
  const blocked = running || reviewed.busy || reviewed.at !== 'ready';
  const nextRev = (current?.n ?? 0) + 1;
  const canApply = !blocked && !!draft && changed.text !== null && changed.text !== current?.content;
  const canDismiss = !blocked && !!draft && !!frame && !isDismissed(frame) && !isAccepted(frame);
  const takes = frame ? state.takes.filter((t) => takeName(t.path)?.base === frame.path) : [];
  const showOriginal = original && hasBefore;
  const source: PageSource | null = !frame
    ? null
    : tab === 'review'
      ? showOriginal
        ? // Empty while the earlier draft is still being read: never another page under its name.
          { html: beforeText === null ? '' : withBase(beforeText, folder(frame.src)) }
        : changed.text === null
          ? { src: frame.src }
          : { html: withBase(changed.text, folder(frame.src)) }
      : shownRev?.path === frame.path
        ? { html: withBase(revisions.find((r) => r.n === shownRev.n)?.content ?? '', folder(frame.src)) }
        : { src: frame.src };

  const openChat = () => {
    if (phone) setSheet('chat');
    else {
      setChatting(true);
      if (tab !== 'frames') onTab('frames');
    }
  };
  const openReview = (path: string) => {
    setPicked(path);
    setChatting(false);
    setSheet(null);
    onTab('review');
  };
  const openFrame = (path: string) => {
    setPicked(path);
    setShownRev(null);
    setSheet(null);
    setViewing(true);
  };

  const chatPanel = (
    <DesignChat project={project} chat={chat} talk={talk} sub={frame ? frame.title : 'No frames yet'} width={null} onResize={() => {}} />
  );

  const notices = (
    <>
      {banner}
      {state.run ? (
        <div className="ap-mod-callout ap-t01-row" role="status" data-run>
          <span className="ap-t01-grow">
            <b>{state.run.agentName} is working.</b> {state.run.step}
          </span>
          <button type="button" className="mod-chb" data-does="Stops this run at its next step; files already written stay as drafts" data-feature="F109" onClick={() => void chat.stop()}>
            Stop
          </button>
        </div>
      ) : null}
      {state.at === 'failed' ? (
        <div className="ap-mod-callout ap-t01-row" role="alert">
          <span className="ap-t01-grow">
            <b>The conversation could not be read.</b> {state.failure} Check that npm run app is still running.
          </span>
          <button type="button" className="mod-chb" data-does="Reads the conversation again" data-feature="F114" onClick={() => void chat.load()}>
            Try again
          </button>
        </div>
      ) : null}
      {state.problem ? (
        <div className="ap-mod-callout ap-t01-row" role="alert">
          <span className="ap-t01-grow">
            <b>{state.problem.title}.</b> {state.problem.detail}
          </span>
          <button type="button" className="mod-chb" data-does="Opens the Design chat, where the next action is" data-feature="F114" onClick={openChat}>
            Open chat
          </button>
        </div>
      ) : null}
      {[reviewed.problem, working.problem, state.framesProblem, drafts?.error, changed.error, before.error]
        .filter((p): p is string => !!p)
        .map((problem) => (
          <div key={problem} className="ap-mod-callout" role="alert">
            <span>{problem}</span>
          </div>
        ))}
      {[reviewed.notice, working.notice]
        .filter((n): n is string => !!n)
        .map((notice) => (
          <div key={notice} className="ap-mod-callout" role="status">
            <span>{notice}</span>
          </div>
        ))}
    </>
  );

  const desktopNote = (
    <div className="ap-mod-callout">
      <DeviceIcon name="monitor" size={18} />
      <span>Canvas editing, element edits and new takes are on desktop. Review and hand off work here.</span>
    </div>
  );

  const none = (
    <div className="ap-mod-callout">
      <DeviceIcon name="grid" size={18} />
      <span>
        <b>{state.at === 'loading' ? 'Reading the project…' : 'No frames yet.'}</b>{' '}
        {running ? 'The agent is working. Pages appear here as it writes them.' : 'Send a message; the pages the agent writes appear here as drafts.'}
      </span>
    </div>
  );

  const meta = (f: ChatFrame) => (
    <div className="mod-meta">
      <div>
        Status<b>{status(f)[1]}</b>
      </div>
      <div>
        File<b>{f.path}</b>
      </div>
      <div>
        Size<b>{size(f.size)}</b>
      </div>
    </div>
  );

  const revisionRows = (f: ChatFrame) =>
    revisions.length ? (
      <div className="mod-revs" data-feature="F342">
        <button type="button" className="mod-rv" aria-pressed={shownRev?.path !== f.path} data-does={'Shows ' + f.path + ' as it is on disk'} data-feature="F342" onClick={() => setShownRev(null)}>
          <b>now</b>
          <span>On disk</span>
          <Pill tone={status(f)[0]} label={status(f)[1]} />
        </button>
        {[...revisions].reverse().map((r) => (
          <button
            key={r.n}
            type="button"
            className="mod-rv"
            aria-pressed={shownRev?.path === f.path && shownRev.n === r.n}
            data-does={'Shows revision r' + r.n + ' of ' + f.path + ' in the viewer'}
            data-feature="F342"
            onClick={() => setShownRev({ path: f.path, n: r.n })}
          >
            <b>r{r.n}</b>
            <span>Accepted</span>
            <Pill tone={r === current ? 'ok' : 'mute'} label={r === current ? 'Current' : 'Earlier'} />
          </button>
        ))}
      </div>
    ) : null;

  const versions = (
    <div className="mod-tg" role="group" aria-label="Version">
      <button
        type="button"
        aria-pressed={showOriginal}
        disabled={!hasBefore}
        data-does={current ? 'Shows the page as accepted in r' + current.n : previous ? 'Shows the draft before this one; nothing is accepted yet' : 'There is nothing earlier to show: nothing is accepted yet'}
        data-feature="F347"
        onClick={() => setOriginal(true)}
      >
        {current ? 'Original r' + current.n : previous ? 'Previous r' + previous.version : 'Original'}
      </button>
      <button type="button" aria-pressed={!showOriginal} data-does="Shows the page with the draft change" data-feature="F347" onClick={() => setOriginal(false)}>
        {draft ? 'Changed r' + draft.version : 'Changed'}
      </button>
    </div>
  );

  const finding = frame ? (
    <div className="mod-fnd" data-finding>
      <span className="k">
        {index + 1} of {queue.length}
      </span>
      <h4>{!draft ? (drafts ? 'No draft of ' + frame.path : 'Reading the drafts…') : (isAccepted(frame) ? 'Draft r' + draft.version + ' is accepted' : isDismissed(frame) ? 'Draft r' + draft.version + ' was dismissed' : 'Draft r' + draft.version + ' needs review')}</h4>
      <p>
        {current
          ? (lines ? '+' + added + ' −' + removed + ' lines against r' + current.n + '. ' : '') + 'The accepted revision stays r' + current.n + ' until you apply.'
          : 'Nothing is accepted yet. It stays that way until you apply. Dismissing is not a pass.'}
      </p>
    </div>
  ) : null;

  const history = frame ? (
    <>
      {revisions.length ? (
        <div className="mod-pl" data-feature="F191">
          {[...revisions].reverse().map((r) => (
            <div key={r.n} className="mod-ck2" data-revision={r.n}>
              <span className="tx ap-t01-grow">
                r{r.n}
                <small>{r === current ? 'Accepted · current' : 'Accepted earlier'}</small>
              </span>
              {r === current ? null : (
                <button
                  type="button"
                  className="mod-chb"
                  disabled={blocked || r.content === current?.content}
                  data-does={'Makes a new revision holding r' + r.n + ' again and puts that page back'}
                  data-feature="F191"
                  onClick={() => void review.revert(frame.path, r.n)}
                >
                  Revert to r{r.n}
                </button>
              )}
            </div>
          ))}
        </div>
      ) : null}
      {takes.length ? (
        <div className="mod-pl" data-takes>
          {takes.map((take) => (
            <div key={take.path} className="mod-ck2">
              <LiveThumb source={{ src: take.src }} title={take.path} />
              <span className="tx ap-t01-grow">
                Take {takeName(take.path)!.n}
                <small>{take.path}</small>
              </span>
              <button
                type="button"
                className="mod-chb"
                disabled={running || working.busy !== null}
                data-does={'Makes ' + take.path + ' the next draft of ' + frame.path + '; nothing is accepted'}
                data-feature="F201"
                onClick={() => void work.pickTake(take.path)}
              >
                Use take
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </>
  ) : null;

  const pending = Object.values(working.pending).map((edit) => (
    <Pending key={edit.path} edit={edit} busy={working.busy !== null} running={running} onApply={() => work.apply(edit.path)} onDismiss={() => void work.dismiss(edit.path)} />
  ));

  const dismiss = (
    <button
      type="button"
      className="mod-b ghost grow"
      disabled={!canDismiss}
      data-does="Dismisses this draft; it stays on record and dismissal is not a pass"
      data-feature="F252"
      onClick={() => frame && draft && void review.reject(frame.path, draft.version)}
    >
      Dismiss
    </button>
  );
  const apply = (
    <button
      type="button"
      className="mod-b ink grow"
      disabled={!canApply}
      data-does={'Opens a confirm sheet; r' + nextRev + ' is accepted only after you confirm'}
      data-feature="F348"
      onClick={() => setSheet('confirm')}
    >
      Apply change
    </button>
  );

  const actionFrame = state.frames.find((f) => f.path === actionPath) ?? null;
  const sheets = (
    <>
      {sheet === 'chat' && phone ? (
        <Sheet label="Design chat" feature="F353" className="ap-t01-chatsheet" onClose={() => setSheet(null)}>
          <div className="mod-rh">
            <span className="fl" />
            <button type="button" className="mod-chb" data-does="Closes the chat sheet; a run goes on" data-feature="F353" onClick={() => setSheet(null)}>
              Close chat
            </button>
          </div>
          {chatPanel}
        </Sheet>
      ) : null}
      {sheet === 'actions' && actionFrame ? (
        <Sheet label="Frame actions" feature="F353" onClose={() => setSheet(null)}>
          <h4>{actionFrame.title}</h4>
          <span className="sm">
            {actionFrame.path} · {status(actionFrame)[1]}
          </span>
          <button type="button" className="mod-sa" data-does={'Opens ' + actionFrame.path + ' in the single-frame viewer'} data-feature="F346" onClick={() => openFrame(actionFrame.path)}>
            <DeviceIcon name="arrowR" size={22} />
            Open frame
          </button>
          <button type="button" className="mod-sa" data-does={'Compares the draft of ' + actionFrame.path + ' with what is accepted'} data-feature="F346" onClick={() => openReview(actionFrame.path)}>
            <DeviceIcon name="cols" size={22} />
            Review changes
          </button>
          <button
            type="button"
            className="mod-sa"
            data-does={'Opens the chat to describe a change to ' + actionFrame.path}
            data-feature="F348"
            onClick={() => {
              setPicked(actionFrame.path);
              openChat();
            }}
          >
            <DeviceIcon name="up" size={22} />
            Send a change
          </button>
          <div className="btns">
            <button type="button" className="mod-b ghost grow" data-does="Closes the sheet; nothing changes" data-feature="F353" onClick={() => setSheet(null)}>
              Cancel
            </button>
          </div>
        </Sheet>
      ) : null}
      {sheet === 'filter' ? (
        <Sheet label="Filter by status" feature="F345" onClose={() => setSheet(null)}>
          <h4>Filter by status</h4>
          {FILTERS.map((option) => (
            <button
              key={option}
              type="button"
              className="mod-sa"
              aria-pressed={filter === option}
              data-does={'Filters frames by status: ' + option}
              data-feature="F345"
              onClick={() => {
                setFilter(option);
                setSheet(null);
              }}
            >
              {option}
              {filter === option ? <small>Active</small> : null}
            </button>
          ))}
          <div className="btns">
            <button type="button" className="mod-b ghost grow" data-does="Closes the filter sheet" data-feature="F353" onClick={() => setSheet(null)}>
              Cancel
            </button>
          </div>
        </Sheet>
      ) : null}
      {sheet === 'confirm' && frame && draft ? (
        <Sheet label="Confirm apply change" feature="F348" onClose={() => setSheet(null)}>
          <h4>Apply change to {frame.title}?</h4>
          <div className="mod-kvs">
            <span>Accepted now</span>
            <b>{current ? 'r' + current.n : 'Nothing'}</b>
            <span>After you confirm</span>
            <b>r{nextRev}</b>
            <span>Draft</span>
            <b>r{draft.version}</b>
          </div>
          <div className="btns">
            <button type="button" className="mod-b ghost grow foc" autoFocus data-does="Closes the sheet and changes nothing; this is the default choice" data-feature="F348" onClick={() => setSheet(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="mod-b ink grow"
              disabled={!canApply}
              data-does={'Accepts draft r' + draft.version + ' of ' + frame.path + ' as r' + nextRev + ' and records the decision'}
              data-feature="F251"
              onClick={() => {
                setSheet(null);
                if (changed.text !== null) void review.accept(frame.path, changed.text);
              }}
            >
              Apply r{nextRev}
            </button>
          </div>
        </Sheet>
      ) : null}
    </>
  );

  const query = search.trim().toLowerCase();
  const listed = state.frames.filter(
    (f) => (!query || (f.title + ' ' + f.path).toLowerCase().includes(query)) && (filter === 'All' || (filter === 'Accepted') === isAccepted(f)),
  );
  const row = (f: ChatFrame, rail: boolean) => (
    <div key={f.path} className={(rail ? 'mod-fr' : 'mod-pr') + (rail && f.path === frame?.path ? ' sel' : '')} data-frame={f.path}>
      {phoneNotes.rowThumb(f.path) ?? <LiveThumb source={{ src: f.src }} title={f.title} />}
      <button
        type="button"
        className="go"
        aria-pressed={rail ? f.path === frame?.path : undefined}
        data-does={'Opens ' + f.path + ' in the single-frame viewer'}
        data-feature="F345"
        onClick={() => (rail ? setPicked(f.path) : openFrame(f.path))}
      >
        <span className="tx">
          {f.title}
          <small>
            <Pill tone={status(f)[0]} label={status(f)[1]} />
          </small>
        </span>
      </button>
      {rail ? null : phoneNotes.rowSwitch(f.path)}
      {rail ? null : (
        <button
          type="button"
          className="mo"
          aria-label={'Actions for ' + f.title}
          data-does="Opens a bottom sheet of actions for this frame: open, review, send a change"
          data-feature="F346"
          onClick={() => {
            setActionPath(f.path);
            setSheet('actions');
          }}
        >
          <DeviceIcon name="more" size={22} />
        </button>
      )}
    </div>
  );
  const gap = (
    <GapBatch
      projectId={project.id}
      frames={state.frames.map((f) => ({ path: f.path, title: f.title }))}
      selected={frame?.path ?? ''}
      canWrite={canWrite}
      readSource={read}
      writeFile={(name, content) => odRunClient.writeFile(project.id, name, content)}
      onRefresh={() => void chat.refresh()}
    />
  );
  const frameTools = (
    <div className="mod-sr">
      <div className="mod-sf ap-sf-wrap">
        <DeviceIcon name="search" size={18} />
        {search ? null : <span className="ap-sf-ph">Search frames</span>}
        <input type="search" className="ap-sf-input" aria-label="Search frames" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <button type="button" className="mod-ib" aria-label="Filter by status" data-does="Opens a bottom sheet to filter frames by status" data-feature="F345" onClick={() => setSheet('filter')}>
        <DeviceIcon name="layers" size={20} />
      </button>
    </div>
  );

  const body = (chrome: MobileChrome) => {
  if (chrome.tier === 'tablet') {
    return (
      <>
        <MobilePage chrome={chrome}>
          <div className="ap-t01-notices">
            {notices}
            {pending}
          </div>
          <div className="mod-bd">
            {tab === 'review' ? (
              <div className="mod-r mod-pn ap-t01-scroll" data-feature="F343">
                <div className="mod-rh">
                  Review
                  <span>{waiting.length} waiting</span>
                  <span className="fl" />
                  <button type="button" className="mod-chb" data-does="Closes the review panel and shows the frame list again; the viewer keeps its frame" data-feature="F343" onClick={() => onTab('frames')}>
                    <DeviceIcon name="back" size={16} />
                    Frames
                  </button>
                </div>
                {queue.map((f, i) => (
                  <button
                    key={f.path}
                    type="button"
                    className={'mod-it' + (f.path === frame?.path ? ' sel' : '')}
                    data-frame={f.path}
                    data-does={'Shows ' + f.path + ' in the viewer'}
                    data-feature="F343"
                    onClick={() => {
                      setPicked(f.path);
                      setOriginal(false);
                    }}
                  >
                    <i>{i + 1}</i>
                    <span>
                      <b>{f.title}</b>
                      <span>{status(f)[1]}</span>
                    </span>
                  </button>
                ))}
                {queue.length ? null : none}
              </div>
            ) : chatting ? (
              <div className="mod-r mod-pn ap-t01-chat" data-feature="F343">
                <div className="mod-rh">
                  Chat
                  <span className="fl" />
                  <button type="button" className="mod-chb" data-does="Closes the chat and shows the frame list again; the viewer keeps its frame" data-feature="F343" onClick={() => setChatting(false)}>
                    <DeviceIcon name="back" size={16} />
                    Frames
                  </button>
                </div>
                {chatPanel}
              </div>
            ) : (
              <div className="mod-rail ap-t01-scroll" data-feature="F342">
                <div className="mod-rh">
                  Frames<span>{state.frames.length}</span>
                </div>
                {frameTools}
                {gap}
                {listed.map((f) => row(f, true))}
                {state.images?.length ? <ProjectImages images={state.images} projectId={project.id} inList /> : null}
                <button type="button" className="mod-add" data-does="Opens the Design chat in place of the list: describe a screen or a change" data-feature="F114" onClick={openChat}>
                  <DeviceIcon name="up" size={18} />
                  Open chat
                </button>
              </div>
            )}
            {frame && source ? (
              <div className="mod-r mod-vw ap-t01-scroll" data-feature={tab === 'review' ? 'F347' : 'F342'}>
                <div className="mod-vh">
                  <h3>{frame.title}</h3>
                  <Pill tone={status(frame)[0]} label={status(frame)[1]} />
                </div>
                {tab === 'review' ? versions : null}
                <LiveViewer source={source} title={'Preview of ' + frame.title} overlay={phoneNotes.overlay} />
                {phoneNotes.bar}
                {tab === 'review' ? (
                  <>
                    {finding}
                    {history}
                    <div className="mod-acts">
                      {dismiss}
                      <button type="button" className="mod-b ghost grow" disabled={!hasBefore} data-does="Switches the whole frame between the original and the change" data-feature="F347" onClick={() => setOriginal((v) => !v)}>
                        Compare frame
                      </button>
                      {apply}
                    </div>
                  </>
                ) : (
                  <>
                    {desktopNote}
                    {meta(frame)}
                    {revisionRows(frame)}
                    <div className="mod-acts">
                      <button type="button" className="mod-b ghost grow" data-does={'Compares the draft of ' + frame.path + ' with what is accepted'} data-feature="F347" onClick={() => openReview(frame.path)}>
                        Compare
                      </button>
                      <button type="button" className="mod-b ink grow" data-does={'Opens the chat to describe a change to ' + frame.path + '; the result is a draft you review'} data-feature="F348" onClick={openChat}>
                        Propose change
                      </button>
                    </div>
                  </>
                )}
              </div>
            ) : (
              <div className="mod-vw">{tab === 'review' ? null : none}</div>
            )}
          </div>
        </MobilePage>
        {sheets}
      </>
    );
  }

  // Phone: the list, then one frame, then sheets.
  if (tab === 'review' && frame && source) {
    return (
      <>
        <header className="mod-pa">
          <button type="button" className="mod-ib" aria-label="Back to frames" data-does="Goes back to the frame list; nothing is decided" data-feature="F347" onClick={() => onTab('frames')}>
            <DeviceIcon name="back" size={20} />
          </button>
          <span className="ttl">
            Review · {index + 1} of {queue.length}
          </span>
          <button
            type="button"
            className="mod-ib"
            aria-label="Next frame"
            disabled={queue.length < 2}
            data-does="Shows the next page in the review queue"
            data-feature="F347"
            onClick={() => {
              setPicked(queue[(index + 1) % queue.length]!.path);
              setOriginal(false);
            }}
          >
            <DeviceIcon name="chevR" size={20} />
          </button>
        </header>
        <div className="mod-pb ap-t01-scroll">
          {notices}
          {pending}
          <div className="mod-vh">
            <h3 className="h3s">{frame.title}</h3>
            <span className="fl" />
            <Pill tone={status(frame)[0]} label={status(frame)[1]} />
          </div>
          {versions}
          <div className="mod-r" data-feature="F347">
            <LiveViewer source={source} title={'Preview of ' + frame.title} />
          </div>
          {finding}
          <button type="button" className="mod-b plain" disabled={!hasBefore} data-does="Switches the whole frame between the original and the change" data-feature="F347" onClick={() => setOriginal((v) => !v)}>
            <DeviceIcon name="arrowR" size={18} />
            Compare the whole frame
          </button>
          {history}
        </div>
        <div className="mod-bar2 mod-r" data-feature="F348">
          {dismiss}
          {apply}
        </div>
        {sheets}
      </>
    );
  }

  if (tab === 'frames' && viewing && frame && source) {
    return (
      <>
        <header className="mod-pa">
          <button type="button" className="mod-ib" aria-label="Back to frames" data-does="Goes back to the frame list; nothing is decided" data-feature="F346" onClick={() => setViewing(false)}>
            <DeviceIcon name="back" size={20} />
          </button>
          <span className="ttl">{frame.title}</span>
          <button
            type="button"
            className="mod-ib"
            aria-label={'Actions for ' + frame.title}
            data-does="Opens a bottom sheet of actions for this frame"
            data-feature="F346"
            onClick={() => {
              setActionPath(frame.path);
              setSheet('actions');
            }}
          >
            <DeviceIcon name="more" size={20} />
          </button>
        </header>
        <div className="mod-pb ap-t01-scroll">
          {notices}
          <div className="mod-vh">
            <Pill tone={status(frame)[0]} label={status(frame)[1]} />
          </div>
          <div className="mod-r" data-feature="F342">
            <LiveViewer source={source} title={'Preview of ' + frame.title} overlay={phoneNotes.overlay} />
          </div>
          {phoneNotes.bar}
          {meta(frame)}
          {revisionRows(frame)}
          {desktopNote}
        </div>
        <div className="mod-bar2 mod-r">
          <button type="button" className="mod-b ghost grow" data-does={'Compares the draft of ' + frame.path + ' with what is accepted'} data-feature="F347" onClick={() => openReview(frame.path)}>
            Review
          </button>
          <button type="button" className="mod-b ink grow" data-does={'Opens the chat sheet to describe a change to ' + frame.path + '; the result is a draft you review'} data-feature="F348" onClick={openChat}>
            Send a change
          </button>
        </div>
        {sheets}
      </>
    );
  }

  return (
    <>
      <MobilePage chrome={chrome}>
        <div className="mod-pb ap-t01-scroll">
          <h3>{tab === 'review' ? 'Review' : 'Frames'}</h3>
          <div className="sub">
            <DeviceIcon name="monitor" size={18} />
            <span>Canvas editing is on desktop. Review and hand off work here.</span>
          </div>
          {notices}
          {pending}
          {tab === 'frames' && state.frames.length ? (
            <>
              {frameTools}
              {gap}
              <div className="mod-pl mod-r" data-feature="F345">
                {listed.map((f) => row(f, false))}
              </div>
              {listed.length ? null : <p className="sub">No frame matches.</p>}
            </>
          ) : (
            none
          )}
          {tab === 'frames' && state.images?.length ? <ProjectImages images={state.images} projectId={project.id} inList /> : null}
        </div>
        <div className="mod-bar2">
          <button type="button" className="mod-b ink grow" data-does="Opens the Design chat as a sheet: describe a screen or a change" data-feature="F114" onClick={openChat}>
            <DeviceIcon name="up" size={18} />
            {state.frames.length ? 'Send a change' : 'Describe a screen'}
          </button>
        </div>
      </MobilePage>
      {sheets}
    </>
  );
  };
  return <>{shell(waiting.length, body)}</>;
}
