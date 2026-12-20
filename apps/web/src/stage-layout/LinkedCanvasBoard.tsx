// Infinite-canvas board viewer for .dc.html boards and HTML wireframes in linked and native projects
// (Enrico 14-Dec feedback B). The canvas is a view of the project file; the local Design chat can
// answer questions and make explicitly requested edits in that project's folder, with file tools only.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { FileContentView } from '@spekin/contracts';
import type { ContextItem } from '../data/source';
import { sendStageChat, type StageChatTurn } from '../data/stage-chat';
import { SAMPLES_READ_ONLY, useScope } from '../auth/scope';
import { baseName } from '../linked/linked-helpers';
import { ArtifactTabs, type ArtifactOpenItem, type ArtifactTabItem } from '../shell/ArtifactTabs';
import { ChatPanel } from '../shell/ChatPanel';
import { Inspector, InspectorRow } from '../shell/Inspector';
import { ViewSwitch } from '../shell/ViewSwitch';
import { Btn, IconBtn } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { Markdown } from '../ui/Markdown';
import { Pill } from '../ui/Pill';
import { keyClick } from '../ui/keyClick';
import { parseBoardHtml, type ParsedBoard, type ParsedBoardFrame } from './parse-board-html';
import type { StageReader } from './stage-data';
import { DocViewer } from './StageParts';
import { StageAbout } from './StageMain';

type BoardViewMode = 'Canvas' | 'Preview' | 'Document';
type HandleCorner = 'nw' | 'ne' | 'sw' | 'se';
interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
type BoxMap = Record<string, Box>;

interface LiveMsg {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  meta?: string;
}

interface SavedThread {
  id: string;
  title: string;
  messages: LiveMsg[];
  at: string;
}

const MIN_W = 180;
const MIN_H = 120;
const PAGE_W = 1280;
const PAGE_H = 860;

function estimateTokens(items: ContextItem[]): string {
  if (!items.length) return '0 tokens · add artifacts to include them';
  const total = items.length * 2.4;
  return '≈ ' + total.toFixed(1) + 'k tokens · project context';
}

export function LinkedCanvasBoard({
  projectId,
  projectName,
  initialBoard,
  allBoards,
  reader,
  rawUrl,
  onCloseAll,
  onOpenFiles,
  onOpenRawFile,
}: {
  projectId: string;
  projectName: string;
  initialBoard: string;
  allBoards: string[];
  reader: StageReader | null;
  rawUrl?: (path: string) => string;
  onCloseAll: () => void;
  onOpenFiles: () => void;
  onOpenRawFile: (path: string) => void;
}) {
  const scope = useScope();

  // ---- Open board tabs ----
  const [openPaths, setOpenPaths] = useState<string[]>([initialBoard]);
  const [activePath, setActivePath] = useState<string>(initialBoard);

  useEffect(() => {
    setOpenPaths((prev) => (prev.includes(initialBoard) ? prev : [...prev, initialBoard]));
    setActivePath(initialBoard);
  }, [initialBoard]);

  const tabItems: ArtifactTabItem[] = useMemo(
    () => openPaths.map((p) => ({ icon: p.toLowerCase().endsWith('.dc.html') ? 'grid' : 'frame', name: baseName(p) })),
    [openPaths],
  );

  const openBoardPath = (path: string) => {
    setOpenPaths((prev) => (prev.includes(path) ? prev : [...prev, path]));
    setActivePath(path);
    setViewMode('Canvas');
  };

  const closeTabByName = (name: string) => {
    const idx = openPaths.findIndex((p) => baseName(p) === name);
    if (idx < 0) return;
    const closing = openPaths[idx]!;
    const next = openPaths.filter((_, i) => i !== idx);
    if (next.length === 0) {
      onCloseAll();
      return;
    }
    setOpenPaths(next);
    if (closing === activePath) {
      setActivePath(next[Math.min(idx, next.length - 1)]!);
    }
  };

  const openMenuItems: ArtifactOpenItem[] = useMemo(() => {
    const unique = Array.from(new Set([initialBoard, ...allBoards]));
    return unique.map((p) => ({
      icon: p.toLowerCase().endsWith('.dc.html') ? 'grid' : 'frame',
      name: baseName(p),
      onSelect: () => openBoardPath(p),
    }));
  }, [initialBoard, allBoards]);

  // ---- Load active board HTML (read-only) ----
  const [rawHtml, setRawHtml] = useState<{ path: string; text: string; truncated: boolean; error: string | null } | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    const load = async () => {
      try {
        if (rawUrl) {
          const res = await fetch(rawUrl(activePath));
          if (res.ok) {
            const text = await res.text();
            if (!alive) return;
            setRawHtml({ path: activePath, text, truncated: false, error: null });
            setLoading(false);
            return;
          }
        }
        if (reader) {
          const data = await reader.content(projectId, activePath);
          if (!alive) return;
          setRawHtml({ path: activePath, text: data.content, truncated: data.truncated, error: null });
          setLoading(false);
          return;
        }
        if (!alive) return;
        setRawHtml({ path: activePath, text: '', truncated: false, error: 'No reader available for this project.' });
        setLoading(false);
      } catch (err) {
        if (!alive) return;
        setRawHtml({ path: activePath, text: '', truncated: false, error: err instanceof Error ? err.message : String(err) });
        setLoading(false);
      }
    };
    void load();
    return () => {
      alive = false;
    };
  }, [activePath, projectId, reader, rawUrl, reloadToken]);

  const parsed: ParsedBoard = useMemo(
    () => parseBoardHtml(rawHtml?.path === activePath ? rawHtml.text : '', activePath),
    [rawHtml, activePath],
  );

  // ---- Infinite canvas geometry, drag, resize, pan, zoom, undo/redo ----
  const [viewMode, setViewMode] = useState<BoardViewMode>('Canvas');
  const [tool, setTool] = useState<'pointer' | 'hand'>('pointer');
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [spaceDown, setSpaceDown] = useState(false);
  const [boxes, setBoxes] = useState<BoxMap>({});
  const [, setPast] = useState<BoxMap[]>([]);
  const [, setFuture] = useState<BoxMap[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [inspTab, setInspTab] = useState<string>('Frames');
  const boxesRef = useRef(boxes);
  boxesRef.current = boxes;

  useEffect(() => {
    const init: BoxMap = {};
    for (const f of parsed.frames) {
      init[f.id] = { x: f.x, y: f.y, w: f.w, h: f.h };
    }
    setBoxes(init);
    setPast([]);
    setFuture([]);
    setPan({ x: 0, y: 0 });
    setZoom(1);
    setSelectedId(parsed.frames[0]?.id ?? '');
  }, [activePath, parsed.frames.length]);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) {
        setSpaceDown(true);
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpaceDown(false);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  const panMode = tool === 'hand' || spaceDown;

  const commitBoxes = (before: BoxMap, after: BoxMap) => {
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    setPast((p) => [...p.slice(-29), before]);
    setFuture([]);
  };

  const handleUndo = () => {
    setPast((p) => {
      if (!p.length) return p;
      const prev = p[p.length - 1]!;
      setFuture((f) => [boxesRef.current, ...f]);
      setBoxes(prev);
      return p.slice(0, -1);
    });
  };

  const handleRedo = () => {
    setFuture((f) => {
      if (!f.length) return f;
      const next = f[0]!;
      setPast((p) => [...p, boxesRef.current]);
      setBoxes(next);
      return f.slice(1);
    });
  };

  const startDragFrame = (id: string, e: React.PointerEvent) => {
    const startX = e.clientX;
    const startY = e.clientY;
    const before = boxesRef.current;
    const orig = before[id];
    if (!orig) return;
    let moved = false;
    const onMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - startX) / zoom;
      const dy = (ev.clientY - startY) / zoom;
      if (!moved && Math.hypot(dx, dy) < 2) return;
      moved = true;
      setBoxes((curr) => ({ ...curr, [id]: { ...orig, x: Math.round(orig.x + dx), y: Math.round(orig.y + dy) } }));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (moved) commitBoxes(before, boxesRef.current);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startResizeFrame = (id: string, corner: HandleCorner, e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const before = boxesRef.current;
    const orig = before[id];
    if (!orig) return;
    let moved = false;
    const onMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - startX) / zoom;
      const dy = (ev.clientY - startY) / zoom;
      if (!moved && Math.hypot(dx, dy) < 2) return;
      moved = true;
      let { x, y, w, h } = orig;
      if (corner === 'se' || corner === 'ne') w = Math.max(MIN_W, Math.round(orig.w + dx));
      if (corner === 'sw' || corner === 'nw') {
        const nextW = Math.max(MIN_W, Math.round(orig.w - dx));
        x = Math.round(orig.x + (orig.w - nextW));
        w = nextW;
      }
      if (corner === 'se' || corner === 'sw') h = Math.max(MIN_H, Math.round(orig.h + dy));
      if (corner === 'ne' || corner === 'nw') {
        const nextH = Math.max(MIN_H, Math.round(orig.h - dy));
        y = Math.round(orig.y + (orig.h - nextH));
        h = nextH;
      }
      setBoxes((curr) => ({ ...curr, [id]: { x, y, w, h } }));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (moved) commitBoxes(before, boxesRef.current);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startPan = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.button !== 1) return;
    const startX = e.clientX;
    const startY = e.clientY;
    const origPan = pan;
    const onMove = (ev: PointerEvent) => {
      setPan({ x: Math.round(origPan.x + (ev.clientX - startX)), y: Math.round(origPan.y + (ev.clientY - startY)) });
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const selectedFrame: ParsedBoardFrame | undefined =
    parsed.frames.find((f) => f.id === selectedId) ?? parsed.frames[0];
  const selectedBox = selectedFrame ? (boxes[selectedFrame.id] ?? selectedFrame) : null;

  // ---- Design chat (local Claude, explicitly requested project-file edits, no shell tools) ----
  const [chatCollapsed, setChatCollapsed] = useState(false);
  const [chatWidth, setChatWidth] = useState<number>(344);
  const [draft, setDraft] = useState('');
  const [editEnabled, setEditEnabled] = useState(false);
  const [removedCtx, setRemovedCtx] = useState<string[]>([]);
  const [extraCtx, setExtraCtx] = useState<ContextItem[]>([]);
  const [ctxPicker, setCtxPicker] = useState<'add' | 'mention' | null>(null);
  const [messages, setMessages] = useState<LiveMsg[]>([]);
  const [threads, setThreads] = useState<SavedThread[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [chatBusy, setChatBusy] = useState<{ startedAt: number; elapsed: number } | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);
  const [readOnlyAlert, setReadOnlyAlert] = useState(false);
  const [lastFailed, setLastFailed] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!chatBusy) return;
    const t = setInterval(() => {
      setChatBusy((prev) => (prev ? { ...prev, elapsed: Math.max(0, Math.round((Date.now() - prev.startedAt) / 1000)) } : null));
    }, 1000);
    return () => clearInterval(t);
  }, [chatBusy !== null]);

  const baseCtx: ContextItem[] = useMemo(() => {
    const list: ContextItem[] = [['frame', baseName(activePath), parsed.isDcBoard ? 'board' : 'html']];
    if (selectedFrame && selectedFrame.title !== baseName(activePath)) {
      list.push(['doc', selectedFrame.title, selectedFrame.id]);
    }
    return list;
  }, [activePath, parsed.isDcBoard, selectedFrame]);

  const ctxItems = useMemo(() => {
    const kept = baseCtx.filter(([, n]) => !removedCtx.includes(n));
    const extras = extraCtx.filter(([, n]) => !kept.some(([, k]) => k === n) && !removedCtx.includes(n));
    return [...kept, ...extras];
  }, [baseCtx, extraCtx, removedCtx]);

  const allCtxChoices: ContextItem[] = useMemo(() => {
    const map = new Map<string, ContextItem>();
    for (const item of baseCtx) map.set(item[1], item);
    for (const p of allBoards.slice(0, 10)) {
      const name = baseName(p);
      if (!map.has(name)) map.set(name, ['frame', name, p.toLowerCase().endsWith('.dc.html') ? 'board' : 'html']);
    }
    return [...map.values()];
  }, [baseCtx, allBoards]);

  const addableCtx = useMemo(() => allCtxChoices.filter(([, n]) => !ctxItems.some(([, c]) => c === n)), [allCtxChoices, ctxItems]);

  const sendChat = async (rawText: string) => {
    const text = rawText.trim();
    if (!text || chatBusy) return;
    setChatError(null);
    setReadOnlyAlert(false);
    setLastFailed(null);
    if (scope === 'samples') {
      setReadOnlyAlert(true);
      return;
    }
    const allowEdits = editEnabled;
    setEditEnabled(false);
    const userMsg: LiveMsg = { id: 'u-' + Date.now(), role: 'user', text };
    const prior: StageChatTurn[] = messages.map((m) => ({ role: m.role, text: m.text }));
    setMessages((prev) => [...prev, userMsg]);
    setDraft('');
    const ac = new AbortController();
    abortRef.current = ac;
    setChatBusy({ startedAt: Date.now(), elapsed: 0 });
    try {
      const ans = await sendStageChat(
        {
          projectId,
          projectName,
          stage: 'Design (' + baseName(activePath) + ')',
          message: text,
          context: ctxItems.map(([, n]) => n),
          history: prior,
          allowEdits,
        },
        ac.signal,
      );
      const secs = Math.max(1, Math.round(ans.elapsedMs / 1000));
      setMessages((prev) => [...prev, { id: 'a-' + Date.now(), role: 'assistant', text: ans.reply, meta: ans.model + ' · ' + secs + ' s' }]);
      setReloadToken((prev) => prev + 1);
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        setChatError(err instanceof Error ? err.message : String(err));
        setLastFailed(text);
      }
    } finally {
      abortRef.current = null;
      setChatBusy(null);
    }
  };

  const startNewChat = () => {
    if (messages.length > 0) {
      const first = messages[0]!.text;
      setThreads((prev) => [
        {
          id: 't-' + Date.now(),
          title: first.length > 48 ? first.slice(0, 48) + '…' : first,
          messages,
          at: new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }),
        },
        ...prev,
      ]);
    }
    abortRef.current?.abort();
    setChatBusy(null);
    setChatError(null);
    setMessages([]);
    setHistoryOpen(false);
    setDraft('');
  };

  const frameHref = rawUrl ? rawUrl(activePath) : null;
  const docFile: FileContentView | null =
    rawHtml?.path === activePath
      ? { path: activePath, content: rawHtml.text, truncated: rawHtml.truncated, binary: false }
      : null;

  const activateIframeState = (iframe: HTMLIFrameElement | null, stateId?: string) => {
    if (!iframe || !stateId) return;
    try {
      const btn = iframe.contentDocument?.querySelector(`button[data-state="${stateId}"]`) as HTMLButtonElement | null;
      btn?.click();
    } catch {
      // Sandboxed or cross-origin: ignore.
    }
  };

  const rightTabsSlot = (
    <>
      <Btn
        label="Boards"
        sm
        cls="ghost"
        icon="grid"
        does="Returns to the 03 Design boards list"
        feature="F726"
        onClick={onCloseAll}
      />
      <Btn
        label="Raw source"
        sm
        cls="ghost"
        icon="doc"
        does={'Opens ' + activePath + ' in the read-only source viewer'}
        feature="F716"
        onClick={() => onOpenRawFile(activePath)}
      />
    </>
  );

  return (
    <>
      {!chatCollapsed ? (
        <ChatPanel
          title="Design chat"
          sub={selectedFrame ? selectedFrame.title : baseName(activePath)}
          ctxItems={ctxItems}
          ctxFoot={estimateTokens(ctxItems)}
          placeholder={'Ask about ' + baseName(activePath) + '…'}
          draft={draft}
          model={{
            source: 'Local',
            name: 'Claude',
            est: scope === 'samples' ? 'read-only' : editEnabled ? 'can edit' : 'ask only',
          }}
          width={chatWidth}
          run={chatBusy ? ['Claude is answering', baseName(activePath), chatBusy.elapsed + ' s'] : undefined}
          onResize={(d) => setChatWidth((w) => Math.min(520, Math.max(300, w + d)))}
          onHistory={() => setHistoryOpen((v) => !v)}
          onNewChat={startNewChat}
          onCollapse={() => setChatCollapsed(true)}
          onRemoveCtx={(n) => setRemovedCtx((prev) => (prev.includes(n) ? prev : [...prev, n]))}
          onAddCtx={() => setCtxPicker((v) => (v === 'add' ? null : 'add'))}
          onSelectCtx={(name) => {
            const match = allBoards.find((p) => baseName(p) === name);
            if (match) openBoardPath(match);
          }}
          afterHeader={
            historyOpen ? (
              <div className="ap-chat-pop" role="region" aria-label="Chat history">
                <div className="ap-chat-poph">
                  <b>Chat history</b>
                  <button
                    type="button"
                    className="sp-ibtn sm"
                    aria-label="Close chat history"
                    data-does="Closes the chat history list"
                    data-feature="F114"
                    onClick={() => setHistoryOpen(false)}
                  >
                    <Icon name="x" size={12} />
                  </button>
                </div>
                {threads.length === 0 ? (
                  <p className="ap-chat-empty">No earlier chats yet. Start a new chat (+) to archive the current thread.</p>
                ) : (
                  <ul className="ap-chat-list">
                    {threads.map((th) => (
                      <li key={th.id}>
                        <button
                          type="button"
                          className="ap-chat-item"
                          data-does={'Opens earlier chat: ' + th.title}
                          data-feature="F114"
                          onClick={() => {
                            setMessages(th.messages);
                            setHistoryOpen(false);
                          }}
                        >
                          <b>{th.title}</b>
                          <span>
                            {th.at} · {th.messages.length} msgs
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : null
          }
          afterCtx={
            ctxPicker ? (
              <div className="ap-chat-pop" role="menu" aria-label={ctxPicker === 'mention' ? 'Mention artifact' : 'Add to context'}>
                <div className="ap-chat-poph">
                  <b>{ctxPicker === 'mention' ? 'Mention an artifact' : 'Add to context'}</b>
                  <button
                    type="button"
                    className="sp-ibtn sm"
                    aria-label="Close picker"
                    data-does="Closes the artifact context picker"
                    data-feature="F106"
                    onClick={() => setCtxPicker(null)}
                  >
                    <Icon name="x" size={12} />
                  </button>
                </div>
                {(ctxPicker === 'mention' ? allCtxChoices : addableCtx).length === 0 ? (
                  <p className="ap-chat-empty">All detected boards are already in context.</p>
                ) : (
                  <div className="ap-chat-chips">
                    {(ctxPicker === 'mention' ? allCtxChoices : addableCtx).map((item) => (
                      <button
                        key={item[1]}
                        type="button"
                        role="menuitem"
                        className="sp-cchip add"
                        data-does={'Adds ' + item[1] + ' to context'}
                        data-feature="F106"
                        onClick={() => {
                          setRemovedCtx((prev) => prev.filter((x) => x !== item[1]));
                          setExtraCtx((prev) => (prev.some(([, n]) => n === item[1]) ? prev : [...prev, item]));
                          if (ctxPicker === 'mention') {
                            setDraft((d) => (d && !d.endsWith(' ') ? d + ' ' : d) + '@' + item[1] + ' ');
                          }
                          setCtxPicker(null);
                        }}
                      >
                        <Icon name="plus" size={11} />
                        {item[1]}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : null
          }
          onStopRun={() => {
            abortRef.current?.abort();
            setChatBusy(null);
          }}
          onDraftChange={setDraft}
          editEnabled={editEnabled}
          onToggleEdit={() => setEditEnabled((enabled) => !enabled)}
          onComposerKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void sendChat(draft);
            }
          }}
          onMention={() => setCtxPicker((v) => (v === 'mention' ? null : 'mention'))}
          onOpenModel={() => undefined}
          sendDisabled={chatBusy !== null}
          onSend={() => void sendChat(draft)}
          beforeComposer={
            readOnlyAlert ? (
              <div className="sp-banner bad" role="alert" data-read-only="samples">
                <p>{SAMPLES_READ_ONLY}</p>
              </div>
            ) : chatError ? (
              <div className="sp-banner bad ap-live-problem" role="alert">
                <p>
                  <b>Chat error.</b> {chatError}
                </p>
                {lastFailed ? (
                  <div className="ap-live-actions">
                    <Btn label="Try again" sm cls="ink" does="Sends your last message again" feature="F114" onClick={() => void sendChat(lastFailed)} />
                  </div>
                ) : null}
              </div>
            ) : null
          }
        >
          <StageAbout />
          {messages.length === 0 ? (
            <div className="sp-ai">
              <div className="h">
                <span className="av">S</span>Spekin
              </div>
              <p>
                Viewing <b>{baseName(activePath)}</b> on the infinite canvas ({parsed.frames.length}{' '}
                {parsed.frames.length === 1 ? 'frame' : 'frames'}).{' '}
                {scope === 'samples'
                  ? 'Sample projects are read-only.'
                  : 'Ask questions in read-only mode, or choose Allow edits before sending to let Claude change files in this project for that message. Edit access resets after each send.'}
              </p>
            </div>
          ) : null}
          {messages.map((m) =>
            m.role === 'user' ? (
              <div key={m.id} className="sp-ub ap-live-words">
                {m.text}
              </div>
            ) : (
              <div key={m.id} className="sp-ai">
                <div className="h">
                  <span className="av">S</span>Spekin{m.meta ? <em>{m.meta}</em> : null}
                </div>
                <Markdown text={m.text} />
              </div>
            ),
          )}
        </ChatPanel>
      ) : null}

      <section className="sp-main" aria-label={'Canvas board: ' + parsed.title} data-feature="F726">
        <ArtifactTabs
          tabs={tabItems}
          activeTab={baseName(activePath)}
          openItems={openMenuItems}
          onSelect={(name) => {
            const match = openPaths.find((p) => baseName(p) === name);
            if (match) setActivePath(match);
          }}
          onClose={closeTabByName}
          onOpenArtifact={onOpenFiles}
          right={rightTabsSlot}
        />
        <div className="sp-tool">
          {chatCollapsed ? (
            <IconBtn
              icon="panel"
              label="Expand chat"
              does="Shows the Design chat panel beside the canvas"
              sm
              feature="F114"
              onClick={() => setChatCollapsed(false)}
            />
          ) : null}
          <ViewSwitch current={viewMode} only={['Canvas', 'Preview', 'Document']} onChange={(m) => setViewMode(m as BoardViewMode)} />
          <span className="sp-crumb">
            Design
            <Icon name="chevR" size={12} />
            <b>{baseName(activePath)}</b>
          </span>
          <span className="sp-fill" />
          <IconBtn icon="undo" label="Undo" does="Undoes the last frame move or resize" sm feature="F116" onClick={handleUndo} />
          <IconBtn icon="redo" label="Redo" does="Redoes the last undone frame move or resize" sm feature="F116" onClick={handleRedo} />
        </div>

        <div className="sp-work">
          {viewMode === 'Document' ? (
            <div className="lp-work spk-work">
              <DocViewer filePath={activePath} file={docFile} onClose={() => setViewMode('Canvas')} />
            </div>
          ) : viewMode === 'Preview' ? (
            <div className="ap-cvb-preview" aria-label={'Preview: ' + parsed.title}>
              {frameHref ? (
                <iframe
                  key={activePath + ':' + (selectedFrame?.stateId ?? 'main')}
                  className="ap-cvb-preview-iframe"
                  title={'Preview of ' + parsed.title}
                  sandbox="allow-scripts allow-same-origin"
                  src={frameHref}
                  onLoad={(e) => activateIframeState(e.currentTarget, selectedFrame?.stateId)}
                />
              ) : rawHtml?.text ? (
                <iframe
                  key={activePath + ':doc'}
                  className="ap-cvb-preview-iframe"
                  title={'Preview of ' + parsed.title}
                  sandbox="allow-scripts"
                  srcDoc={rawHtml.text}
                />
              ) : (
                <p className="lp-empty">{loading ? 'Loading board…' : (rawHtml?.error ?? 'Could not load board preview.')}</p>
              )}
            </div>
          ) : (
            <div
              className="sp-cv"
              aria-label={'Board: ' + parsed.title}
              style={{ cursor: panMode ? 'grab' : undefined }}
              onPointerDown={startPan}
              onWheel={(e) => {
                if (e.ctrlKey || e.metaKey) {
                  e.preventDefault();
                  const delta = e.deltaY < 0 ? 0.1 : -0.1;
                  setZoom((z) => Math.min(2, Math.max(0.25, Math.round((z + delta) * 100) / 100)));
                } else if (Math.abs(e.deltaX) > 0 || Math.abs(e.deltaY) > 0) {
                  setPan((p) => ({ x: Math.round(p.x - e.deltaX * 0.5), y: Math.round(p.y - e.deltaY * 0.5) }));
                }
              }}
            >
              <div className="sp-cvt">
                {parsed.title}
                <span>
                  {parsed.frames.length} {parsed.frames.length === 1 ? 'frame' : 'frames'} · {parsed.isDcBoard ? 'Canvas board' : 'HTML wireframe'} · read-only
                </span>
              </div>
              {loading && !frameHref ? (
                <p className="lp-empty" style={{ margin: '72px 32px' }}>
                  Reading {activePath}…
                </p>
              ) : (
                <div
                  className="ap-cv-stage"
                  style={{
                    transform: pan.x === 0 && pan.y === 0 && zoom === 1 ? undefined : `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                    transformOrigin: '0 0',
                  }}
                >
                  {parsed.frames.map((f) => {
                    const box = boxes[f.id] ?? f;
                    const isSel = selectedFrame?.id === f.id;
                    const iframeScale = Math.min(box.w / PAGE_W, box.h / PAGE_H);
                    return (
                      <div
                        key={activePath + ':' + f.id}
                        className={'sp-fr' + (isSel ? ' sel' : '')}
                        data-canvas-frame={f.id}
                        style={{
                          left: box.x + 'px',
                          top: box.y + 'px',
                          width: box.w + 'px',
                          cursor: panMode ? 'grab' : 'move',
                        }}
                        onPointerDown={(e) => {
                          if (panMode || e.button !== 0) return;
                          e.stopPropagation();
                          setSelectedId(f.id);
                          startDragFrame(f.id, e);
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedId(f.id);
                        }}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          setSelectedId(f.id);
                          setViewMode('Preview');
                        }}
                        {...keyClick(() => setSelectedId(f.id), 'Select frame ' + f.title)}
                      >
                        <div className="sp-frl">
                          <b>{f.id}</b>
                          {f.title}
                          <Pill tone="ok" label={parsed.isDcBoard ? 'Board' : 'HTML'} />
                        </div>
                        <div className="sp-frb ap-cvb-frb" style={{ height: box.h + 'px' }}>
                          {frameHref ? (
                            <iframe
                              className="ap-cvb-iframe"
                              title={f.title}
                              sandbox="allow-scripts allow-same-origin"
                              src={frameHref}
                              tabIndex={-1}
                              style={{
                                width: PAGE_W + 'px',
                                height: Math.round(box.h / Math.max(0.1, iframeScale)) + 'px',
                                transform: `scale(${iframeScale})`,
                              }}
                              onLoad={(e) => activateIframeState(e.currentTarget, f.stateId)}
                            />
                          ) : rawHtml?.text ? (
                            <iframe
                              className="ap-cvb-iframe"
                              title={f.title}
                              sandbox="allow-scripts"
                              srcDoc={rawHtml.text}
                              tabIndex={-1}
                              style={{
                                width: PAGE_W + 'px',
                                height: Math.round(box.h / Math.max(0.1, iframeScale)) + 'px',
                                transform: `scale(${iframeScale})`,
                              }}
                            />
                          ) : (
                            <div className="ap-cvb-loading">Loading frame…</div>
                          )}
                          <div className="ap-cvb-shield" aria-hidden="true" />
                        </div>
                        {isSel ? (
                          <>
                            <span
                              className="hdl"
                              data-handle="nw"
                              style={{ left: '-4px', top: '19px', cursor: 'nwse-resize' }}
                              onPointerDown={(e) => {
                                e.stopPropagation();
                                startResizeFrame(f.id, 'nw', e);
                              }}
                            />
                            <span
                              className="hdl"
                              data-handle="ne"
                              style={{ right: '-4px', top: '19px', cursor: 'nesw-resize' }}
                              onPointerDown={(e) => {
                                e.stopPropagation();
                                startResizeFrame(f.id, 'ne', e);
                              }}
                            />
                            <span
                              className="hdl"
                              data-handle="sw"
                              style={{ left: '-4px', bottom: '-4px', cursor: 'nesw-resize' }}
                              onPointerDown={(e) => {
                                e.stopPropagation();
                                startResizeFrame(f.id, 'sw', e);
                              }}
                            />
                            <span
                              className="hdl"
                              data-handle="se"
                              style={{ right: '-4px', bottom: '-4px', cursor: 'nwse-resize' }}
                              onPointerDown={(e) => {
                                e.stopPropagation();
                                startResizeFrame(f.id, 'se', e);
                              }}
                            />
                          </>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="sp-ftool" role="toolbar" aria-label="Canvas tools" onPointerDown={(e) => e.stopPropagation()}>
                <IconBtn
                  icon="pointer"
                  label="Select (V)"
                  does="Select and move frames"
                  pressed={tool === 'pointer'}
                  sm
                  feature="F113"
                  onClick={() => setTool('pointer')}
                />
                <IconBtn
                  icon="hand"
                  label="Pan (H)"
                  does="Pans the board; Space-drag does the same"
                  pressed={tool === 'hand'}
                  sm
                  feature="F113"
                  onClick={() => setTool('hand')}
                />
                <span className="div" />
                <Btn
                  label="Interact / Preview"
                  cls="plain"
                  sm
                  icon="eye"
                  does="Opens the selected frame full-size so you can click inside it"
                  feature="F105"
                  onClick={() => setViewMode('Preview')}
                />
              </div>

              <div className="sp-zoom" role="group" aria-label="Zoom" onPointerDown={(e) => e.stopPropagation()}>
                <IconBtn
                  icon="minus"
                  label="Zoom out"
                  does="Zooms the board out"
                  sm
                  feature="F113"
                  onClick={() => setZoom((z) => Math.max(0.25, Math.round((z - 0.1) * 100) / 100))}
                />
                <span>{Math.round(zoom * 100)}%</span>
                <IconBtn
                  icon="plus"
                  label="Zoom in"
                  does="Zooms the board in"
                  sm
                  feature="F113"
                  onClick={() => setZoom((z) => Math.min(2, Math.round((z + 0.1) * 100) / 100))}
                />
                <IconBtn
                  icon="fit"
                  label="Fit selection"
                  does="Resets pan and zoom to fit the board"
                  sm
                  feature="F113"
                  onClick={() => {
                    setPan({ x: 0, y: 0 });
                    setZoom(1);
                  }}
                />
              </div>
            </div>
          )}

          <Inspector
            title={selectedFrame ? selectedFrame.id + ' ' + selectedFrame.title : parsed.title}
            pill={['ok', parsed.isDcBoard ? 'Canvas board' : 'HTML wireframe']}
            sub={
              activePath +
              (selectedBox ? ' · ' + selectedBox.w + ' × ' + selectedBox.h + ' px' : '')
            }
            tabs={['Frames', 'Details']}
            activeTab={inspTab}
            onSelectTab={setInspTab}
            onMore={() => setViewMode('Document')}
          >
            {inspTab === 'Frames' ? (
              <div className="sp-sec">
                <h4>
                  Frames on board<span>{parsed.frames.length}</span>
                </h4>
                {parsed.frames.map((f) => (
                  <InspectorRow
                    key={f.id}
                    id={f.id}
                    name={f.title}
                    sub={(boxes[f.id]?.w ?? f.w) + ' × ' + (boxes[f.id]?.h ?? f.h) + ' px'}
                    pill={f.id === selectedFrame?.id ? ['acc', 'Selected'] : ['mute', 'Frame']}
                    onClick={() => setSelectedId(f.id)}
                  />
                ))}
              </div>
            ) : (
              <div className="sp-sec">
                <h4>
                  File<span>1</span>
                </h4>
                <InspectorRow
                  id="PATH"
                  name={baseName(activePath)}
                  sub={activePath}
                  pill={['ok', 'Read-only']}
                  onClick={() => setViewMode('Document')}
                />
                {selectedBox ? (
                  <InspectorRow
                    id="BOX"
                    name={selectedBox.w + ' × ' + selectedBox.h + ' px'}
                    sub={'Position X ' + selectedBox.x + ', Y ' + selectedBox.y}
                    pill={['mute', 'Geometry']}
                  />
                ) : null}
              </div>
            )}
            <div className="sp-ready">
              <div className="t">
                Board actions
                <Pill tone="ok" label="Read-only" />
              </div>
              <p>Rendered directly from the project folder. Nothing in the folder is modified.</p>
              <div className="ap-live-actions">
                <Btn
                  label={viewMode === 'Preview' ? 'Back to canvas' : 'Preview full size'}
                  cls="ink"
                  sm
                  does="Switches between the infinite canvas and full-size interactive preview"
                  feature="F105"
                  onClick={() => setViewMode((m) => (m === 'Preview' ? 'Canvas' : 'Preview'))}
                />
                <Btn
                  label="View source"
                  cls="ghost"
                  sm
                  does={'Views the raw source of ' + activePath}
                  feature="F716"
                  onClick={() => setViewMode('Document')}
                />
              </div>
            </div>
          </Inspector>
        </div>
      </section>
    </>
  );
}
