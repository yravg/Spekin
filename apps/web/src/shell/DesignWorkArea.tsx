import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router';
import { dataMode, sampleData } from '../data/source';
import { sendStageChat, type StageChatTurn } from '../data/stage-chat';
import { SAMPLES_READ_ONLY, useScope } from '../auth/scope';
import { keyClick } from '../ui/keyClick';
import { Markdown } from '../ui/Markdown';
import { useDemo, useDemoDesign, useLocalize } from './demo-design';
const { MODEL } = sampleData;
import type { ContextItem, ContextKind, PillTuple, SampleConflict, SampleFrame } from '../data/source';
import { useConnection } from '../data/provider';
import { useWorkspace } from '../state/workspace';
import { Icon, type IconName } from '../ui/Icon';
import { Btn, IconBtn } from '../ui/Button';
import { Pill } from '../ui/Pill';
import { ChatPanel } from './ChatPanel';
import { ArtifactTabs, type ArtifactOpenItem, type ArtifactTabItem } from './ArtifactTabs';
import { ViewSwitch } from './ViewSwitch';
import { Inspector, InspectorRow } from './Inspector';
import { MiniDashboard } from './MiniDashboard';
import { OfflineBanner } from './OfflineBanner';
import { routeGenUiPrompt, type GenUiMode } from '../genui/GenUiWorkArea';

// The workspace store keeps Meranti Yard's tab names as keys (view.tab, dirtyTabs); a demo card shows
// its own names in the same five places (owner, 13 Dec 2026).
const TAB_KEYS = ['Variance flows', 'F-03 Variance table', 'F-04 Alert drawer', 'DESIGN.md', 'Spec §3'] as const;
const TAB_ICONS: ArtifactTabItem['icon'][] = ['grid', 'frame', 'frame', 'doc', 'req'];
function designTabs(board: string, f03: SampleFrame, f04: SampleFrame): string[] {
  return [board, f03.id + ' ' + f03.name, f04.id + ' ' + f04.name, 'DESIGN.md', 'Spec §3'];
}

type FrameKey = 'F-01' | 'F-03' | 'F-04' | 'alt' | 'ref';
type HandleCorner = 'nw' | 'ne' | 'sw' | 'se';
interface FrameBox {
  x: number;
  y: number;
  w: number;
  h: number;
}
type FrameBoxes = Record<FrameKey, FrameBox>;

const INITIAL_BOXES: FrameBoxes = {
  'F-01': { x: 28, y: 60, w: 230, h: 150 },
  'F-03': { x: 296, y: 60, w: 262, h: 176 },
  'F-04': { x: 296, y: 296, w: 262, h: 176 },
  alt: { x: 600, y: 60, w: 160, h: 104 },
  ref: { x: 28, y: 296, w: 230, h: 150 },
};

const MIN_W = 140;
const MIN_H = 90;

const TOKEN_WEIGHT: Record<ContextKind, number> = {
  frame: 2.8,
  doc: 2.2,
  req: 1.4,
  image: 3.4,
  server: 2.0,
  db: 1.8,
};

function estimateCtxFooter(items: ContextItem[]): string {
  if (!items.length) return '0 tokens · add artifacts to include them';
  const total = items.reduce((sum, [kind]) => sum + (TOKEN_WEIGHT[kind] ?? 2.0), 0);
  return '≈ ' + total.toFixed(1) + 'k tokens · the whole board is never sent';
}

interface LiveChatMsg {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  meta?: string;
}

interface SavedChatThread {
  id: string;
  title: string;
  seeded: boolean;
  messages: LiveChatMsg[];
  at: string;
}

const S38_PROMPTS = [
  'check f-04 against the 3% threshold',
  'draw an alert drawer',
  'show cost variance by package as a card',
  'draw 3 more takes of f-04',
];

function isS38HarnessPrompt(text: string): boolean {
  const lower = text.trim().toLowerCase();
  return S38_PROMPTS.includes(lower);
}

function CanvasFrame(props: {
  frameKey: FrameKey;
  frame: { id: string; name: string; rev?: string; takes?: number };
  box: FrameBox;
  selected?: boolean;
  draft?: boolean;
  pill?: PillTuple;
  panMode?: boolean;
  rawBody?: boolean;
  onSelect: () => void;
  onDoubleClick?: () => void;
  onStartDrag: (e: React.PointerEvent) => void;
  onStartResize: (corner: HandleCorner, e: React.PointerEvent) => void;
  children: React.ReactNode;
}) {
  const { frameKey, frame, box, selected, draft, pill, panMode, rawBody, onSelect, onDoubleClick, onStartDrag, onStartResize, children } = props;
  const cls = ['sp-fr', selected ? 'sel' : '', draft ? 'draft' : ''].filter(Boolean).join(' ');
  return (
    <div
      className={cls}
      data-canvas-frame={frameKey}
      style={{
        left: box.x + 'px',
        top: box.y + 'px',
        width: box.w + 'px',
        cursor: panMode ? 'grab' : 'move',
      }}
      onPointerDown={(e) => {
        if (panMode || e.button !== 0) return;
        e.stopPropagation();
        onSelect();
        onStartDrag(e);
      }}
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onDoubleClick?.();
      }}
      {...keyClick(onSelect, 'Select ' + frame.id + ' ' + frame.name)}
    >
      <div className="sp-frl">
        <b>{frame.id}</b>
        {frame.name}
        {frame.rev ? <span className="r">{frame.rev}</span> : null}
        {frame.takes ? <span className="r">{frame.takes} takes</span> : null}
        {pill ? <Pill tone={pill[0]} label={pill[1]} /> : null}
      </div>
      {rawBody ? (
        children
      ) : (
        <div className="sp-frb" style={{ height: box.h + 'px' }}>
          {children}
        </div>
      )}
      {selected ? (
        <>
          <span
            className="hdl"
            data-handle="nw"
            style={{ left: '-4px', top: '19px', cursor: 'nwse-resize' }}
            onPointerDown={(e) => {
              e.stopPropagation();
              onStartResize('nw', e);
            }}
          />
          <span
            className="hdl"
            data-handle="ne"
            style={{ right: '-4px', top: '19px', cursor: 'nesw-resize' }}
            onPointerDown={(e) => {
              e.stopPropagation();
              onStartResize('ne', e);
            }}
          />
          <span
            className="hdl"
            data-handle="sw"
            style={{ left: '-4px', bottom: '-4px', cursor: 'nesw-resize' }}
            onPointerDown={(e) => {
              e.stopPropagation();
              onStartResize('sw', e);
            }}
          />
          <span
            className="hdl"
            data-handle="se"
            style={{ right: '-4px', bottom: '-4px', cursor: 'nwse-resize' }}
            onPointerDown={(e) => {
              e.stopPropagation();
              onStartResize('se', e);
            }}
          />
        </>
      ) : null}
    </div>
  );
}

export function ConflictBanner(props: {
  conflict: SampleConflict;
  onCompare: () => void;
  onKeepProposal: () => void;
  onDiscard: () => void;
}) {
  const { onCompare, onKeepProposal, onDiscard } = props;
  // The conflicting frame in the demo's own words (Meranti Yard's passes through unchanged).
  const conflict = useLocalize()(props.conflict);
  return (
    <div className="sp-banner bad" role="alert" data-feature="F112">
      <Icon name="alert" size={16} />
      <p>
        <b>{conflict.frame} changed elsewhere</b> ({conflict.rev}, {conflict.by}, {conflict.at}). Your edit is kept as a local draft.
      </p>
      <Btn
        label="Compare"
        sm
        cls="ink"
        does="Opens Compare: r8 on the left, your local draft on the right"
        feature="F112"
        onClick={onCompare}
      />
      <Btn
        label="Keep as proposal"
        sm
        does="Saves your draft as a proposal on top of r8, for review in S08"
        feature="F112"
        onClick={onKeepProposal}
      />
      <Btn
        label="Discard draft"
        sm
        cls="plain"
        does="Asks to confirm, then drops the local draft and shows r8"
        feature="F112"
        onClick={onDiscard}
      />
    </div>
  );
}

// Mirrors boards-shell.mjs Design stage: chat, artifact tabs, canvas with frames, inspector.
export function DesignWorkArea(
  props: {
    onOpenCanvas?: () => void;
    onOpenReview?: () => void;
    onOpenTargeted?: () => void;
    onOpenStyle?: () => void;
    onOpenIntake?: () => void;
    onOpenHandoff?: () => void;
    onOpenGenUi?: (mode: GenUiMode) => void;
    onOpenUsage?: () => void;
    onOpenDesignSystem?: () => void;
    onOpenEnhance?: () => void;
  } = {},
) {
  const { project: projectId = 'meranti-yard' } = useParams();
  const demoProject = useDemo();
  const scope = useScope();
  const mode = dataMode();
  const isMerantiSample = mode === 'sample' && projectId === 'meranti-yard';

  const view = useWorkspace((s) => s.view('design'));
  const setView = useWorkspace((s) => s.setView);
  const chatWidth = useWorkspace((s) => s.chatWidth);
  const chatCollapsed = useWorkspace((s) => s.chatCollapsed);
  const setChatWidth = useWorkspace((s) => s.setChatWidth);
  const toggleChatCollapsed = useWorkspace((s) => s.toggleChatCollapsed);
  const recordIntent = useWorkspace((s) => s.recordIntent);
  const conflict = useWorkspace((s) => s.conflict);
  const connection = useConnection();
  const dirtyTabs = useWorkspace((s) => s.dirtyTabs);
  const triggerConflict = useWorkspace((s) => s.triggerConflict);
  const resolveConflict = useWorkspace((s) => s.resolveConflict);

  const demo = useDemoDesign();
  const FRAMES = demo.frames;
  const projectName = demoProject?.PROJECT.name ?? 'Meranti Yard';

  // ---- Dynamic open artifact tabs (Feedback A.3) ----
  const defaultTabNames = useMemo(() => designTabs(demo.board, FRAMES.f03, FRAMES.f04), [demo.board, FRAMES.f03, FRAMES.f04]);
  const defaultTabItems: ArtifactTabItem[] = useMemo(
    () =>
      defaultTabNames.map((name, i) => ({
        icon: TAB_ICONS[i]!,
        name,
      })),
    [defaultTabNames],
  );
  const [openTabs, setOpenTabs] = useState<ArtifactTabItem[]>(defaultTabItems);
  useEffect(() => {
    setOpenTabs(defaultTabItems);
  }, [projectId, defaultTabItems]);

  const keyIndex = TAB_KEYS.indexOf((view.tab ?? TAB_KEYS[0]) as (typeof TAB_KEYS)[number]);
  const resolvedTab = keyIndex >= 0 ? defaultTabNames[keyIndex]! : (view.tab ?? demo.board);
  const activeTab = openTabs.some((t) => t.name === resolvedTab) ? resolvedTab : (openTabs[0]?.name ?? demo.board);
  const tabKey = (name: string) => {
    const idx = defaultTabNames.indexOf(name);
    return idx >= 0 ? TAB_KEYS[idx]! : name;
  };
  const tabsWithDirty: ArtifactTabItem[] = openTabs.map((t) => ({
    ...t,
    dirty: dirtyTabs.includes(tabKey(t.name)),
  }));

  const activateOrCreateTab = (name: string, icon: IconName = 'frame') => {
    setOpenTabs((prev) => (prev.some((t) => t.name === name) ? prev : [...prev, { icon, name }]));
    setView('design', { tab: tabKey(name) });
  };

  const closeTab = (name: string) => {
    const idx = openTabs.findIndex((t) => t.name === name);
    if (idx < 0) return;
    const next = openTabs.filter((t) => t.name !== name);
    setOpenTabs(next);
    if (name === activeTab) {
      const fallback = next[Math.min(idx, next.length - 1)]?.name ?? null;
      setView('design', { tab: fallback ? tabKey(fallback) : null });
    }
  };

  // ---- Context chips + token estimate (Feedback A.1) ----
  const [addedCtx, setAddedCtx] = useState<ContextItem[]>([]);
  const [ctxPicker, setCtxPicker] = useState<'add' | 'mention' | null>(null);
  const allPossibleCtx: ContextItem[] = useMemo(() => {
    const base = [...demo.ctx];
    const extras: ContextItem[] = [
      ['frame', FRAMES.f01.id + ' ' + FRAMES.f01.name, FRAMES.f01.rev],
      ['frame', FRAMES.f04.id + ' ' + FRAMES.f04.name, FRAMES.f04.rev],
      ['req', 'Spec §3', 'r14'],
    ];
    for (const item of extras) {
      if (!base.some(([, n]) => n === item[1])) base.push(item);
    }
    return base;
  }, [demo.ctx, FRAMES.f01, FRAMES.f04]);

  const ctxItems: ContextItem[] = useMemo(() => {
    const kept = demo.ctx.filter(([, name]) => !view.removedCtx.includes(name));
    const extras = addedCtx.filter(([, name]) => !kept.some(([, k]) => k === name) && !view.removedCtx.includes(name));
    return [...kept, ...extras];
  }, [demo.ctx, addedCtx, view.removedCtx]);

  const ctxFoot = useMemo(() => estimateCtxFooter(ctxItems), [ctxItems]);
  const addableCtx = useMemo(() => allPossibleCtx.filter(([, name]) => !ctxItems.some(([, c]) => c === name)), [allPossibleCtx, ctxItems]);

  const addContextItem = (item: ContextItem) => {
    if (view.removedCtx.includes(item[1])) {
      setView('design', { removedCtx: view.removedCtx.filter((n) => n !== item[1]) });
    }
    if (!demo.ctx.some(([, n]) => n === item[1])) {
      setAddedCtx((prev) => (prev.some(([, n]) => n === item[1]) ? prev : [...prev, item]));
    }
  };

  // ---- Real Design Chat state (Feedback A.1) ----
  const [showSeeded, setShowSeeded] = useState(true);
  const [messages, setMessages] = useState<LiveChatMsg[]>([]);
  const [threads, setThreads] = useState<SavedChatThread[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [chatBusy, setChatBusy] = useState<{ startedAt: number; elapsed: number } | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);
  const [readOnlyAlert, setReadOnlyAlert] = useState(false);
  const [lastFailedText, setLastFailedText] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const msgEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setShowSeeded(true);
    setMessages([]);
    setThreads([]);
    setHistoryOpen(false);
    setChatError(null);
    setReadOnlyAlert(false);
    setLastFailedText(null);
    abortRef.current?.abort();
    setChatBusy(null);
  }, [projectId]);

  useEffect(() => {
    if (!chatBusy) return;
    const timer = setInterval(() => {
      setChatBusy((prev) => (prev ? { ...prev, elapsed: Math.max(0, Math.round((Date.now() - prev.startedAt) / 1000)) } : null));
    }, 1000);
    return () => clearInterval(timer);
  }, [chatBusy !== null]);

  useEffect(() => {
    if (messages.length > 0) {
      msgEndRef.current?.scrollIntoView?.({ block: 'end' });
    }
  }, [messages.length]);

  const sendMessage = async (rawText: string) => {
    const text = rawText.trim();
    if (!text || chatBusy) return;
    setChatError(null);
    setReadOnlyAlert(false);
    setLastFailedText(null);

    if (scope === 'samples') {
      setReadOnlyAlert(true);
      return;
    }

    if (isMerantiSample && props.onOpenGenUi && isS38HarnessPrompt(text)) {
      const nextMode = routeGenUiPrompt(text);
      setView('design', { draft: '' });
      props.onOpenGenUi(nextMode);
      return;
    }

    const userMsg: LiveChatMsg = { id: 'u-' + Date.now(), role: 'user', text };
    const priorHistory: StageChatTurn[] = [
      ...(showSeeded
        ? [
            { role: 'user' as const, text: demo.chat.ask },
            { role: 'assistant' as const, text: demo.chat.reply.join('') },
          ]
        : []),
      ...messages.map((m) => ({ role: m.role, text: m.text })),
    ];

    setMessages((prev) => [...prev, userMsg]);
    setView('design', { draft: '' });
    const ac = new AbortController();
    abortRef.current = ac;
    setChatBusy({ startedAt: Date.now(), elapsed: 0 });

    try {
      const answer = await sendStageChat(
        {
          projectId,
          projectName,
          stage: 'Design',
          message: text,
          context: ctxItems.map(([, name]) => name),
          history: priorHistory,
          allowEdits: false,
        },
        ac.signal,
      );
      const secs = Math.max(1, Math.round(answer.elapsedMs / 1000));
      setMessages((prev) => [
        ...prev,
        {
          id: 'a-' + Date.now(),
          role: 'assistant',
          text: answer.reply,
          meta: answer.model + ' · ' + secs + ' s',
        },
      ]);
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        setChatError(err instanceof Error ? err.message : String(err));
        setLastFailedText(text);
      }
    } finally {
      abortRef.current = null;
      setChatBusy(null);
    }
  };

  const startNewChat = () => {
    if (showSeeded || messages.length > 0) {
      const title = messages[0]?.text ?? demo.chat.ask;
      setThreads((prev) => [
        {
          id: 't-' + Date.now(),
          title: title.length > 48 ? title.slice(0, 48) + '…' : title,
          seeded: showSeeded,
          messages,
          at: new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }),
        },
        ...prev,
      ]);
    }
    abortRef.current?.abort();
    setChatBusy(null);
    setChatError(null);
    setReadOnlyAlert(false);
    setShowSeeded(false);
    setMessages([]);
    setHistoryOpen(false);
    setView('design', { draft: '' });
  };

  const restoreThread = (thread: SavedChatThread) => {
    abortRef.current?.abort();
    setChatBusy(null);
    setChatError(null);
    setShowSeeded(thread.seeded);
    setMessages(thread.messages);
    setHistoryOpen(false);
  };

  // ---- Infinite canvas state: drag, resize, pan, zoom, undo/redo (Feedback A.2) ----
  const [boxes, setBoxes] = useState<FrameBoxes>(INITIAL_BOXES);
  const [past, setPast] = useState<FrameBoxes[]>([]);
  const [future, setFuture] = useState<FrameBoxes[]>([]);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [spaceDown, setSpaceDown] = useState(false);
  const boxesRef = useRef(boxes);
  boxesRef.current = boxes;

  useEffect(() => {
    setBoxes(INITIAL_BOXES);
    setPast([]);
    setFuture([]);
    setPan({ x: 0, y: 0 });
  }, [projectId]);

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

  const selectedFrame = (view.selection[0] ?? 'F-03') as FrameKey;
  const scale = view.zoom / 0.64;
  const panMode = view.tool === 'hand' || spaceDown;

  const commitBoxes = (before: FrameBoxes, after: FrameBoxes) => {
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

  const startDragFrame = (key: FrameKey, e: React.PointerEvent) => {
    const startX = e.clientX;
    const startY = e.clientY;
    const before = boxesRef.current;
    const orig = before[key];
    let moved = false;

    const onMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - startX) / scale;
      const dy = (ev.clientY - startY) / scale;
      if (!moved && Math.hypot(dx, dy) < 2) return;
      moved = true;
      setBoxes((curr) => ({
        ...curr,
        [key]: { ...orig, x: Math.round(orig.x + dx), y: Math.round(orig.y + dy) },
      }));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (moved) commitBoxes(before, boxesRef.current);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startResizeFrame = (key: FrameKey, corner: HandleCorner, e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const before = boxesRef.current;
    const orig = before[key];
    let moved = false;

    const onMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - startX) / scale;
      const dy = (ev.clientY - startY) / scale;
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
      setBoxes((curr) => ({ ...curr, [key]: { x, y, w, h } }));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (moved) commitBoxes(before, boxesRef.current);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startPanCanvas = (e: React.PointerEvent) => {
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

  // Dynamic arrow connector geometry computed from live frame boxes.
  const b01 = boxes['F-01'];
  const b03 = boxes['F-03'];
  const b04 = boxes['F-04'];
  const a1x1 = b01.x + b01.w;
  const a1y1 = Math.round(b01.y + b01.h / 2);
  const a1x2 = b03.x - 2;
  const a1y2 = Math.round(b03.y + b03.h / 2 + 2);
  const a1mx = Math.round((a1x1 + a1x2) / 2);
  const arrow1 = `M${a1x1} ${a1y1} C ${a1mx} ${a1y1}, ${a1mx} ${a1y2}, ${a1x2} ${a1y2}`;

  const a2x1 = Math.round(b03.x + b03.w / 2);
  const a2y1 = b03.y + b03.h + 22;
  const a2x2 = Math.round(b04.x + b04.w / 2);
  const a2y2 = b04.y - 6;
  const arrow2 = `M${a2x1} ${a2y1} L ${a2x2} ${a2y2}`;

  const svgW = Math.max(782, ...Object.values(boxes).map((b) => b.x + b.w + 80));
  const svgH = Math.max(694, ...Object.values(boxes).map((b) => b.y + b.h + 80));

  // ---- Inspector details reflecting selected frame ----
  const selectedBox = boxes[selectedFrame] ?? boxes['F-03'];
  const boxMoved =
    selectedBox.x !== INITIAL_BOXES[selectedFrame]?.x ||
    selectedBox.y !== INITIAL_BOXES[selectedFrame]?.y ||
    selectedBox.w !== INITIAL_BOXES[selectedFrame]?.w ||
    selectedBox.h !== INITIAL_BOXES[selectedFrame]?.h;

  const inspectorMeta = useMemo(() => {
    if (selectedFrame === 'F-01') {
      return {
        title: FRAMES.f01.id + ' ' + FRAMES.f01.name,
        pill: ['ok', 'Accepted ' + FRAMES.f01.rev] as PillTuple,
        sub: 'Frame · Design stage · ' + selectedBox.w + ' × ' + selectedBox.h + ' px',
      };
    }
    if (selectedFrame === 'F-04') {
      return {
        title: FRAMES.f04.id + ' ' + FRAMES.f04.name,
        pill: ['warn', 'Draft ' + FRAMES.f04.rev] as PillTuple,
        sub: 'Draft frame · not accepted · ' + selectedBox.w + ' × ' + selectedBox.h + ' px',
      };
    }
    if (selectedFrame === 'alt') {
      return {
        title: FRAMES.alt.id + ' ' + FRAMES.alt.name,
        pill: ['acc', FRAMES.alt.takes + ' takes'] as PillTuple,
        sub: 'Take stack · ' + selectedBox.w + ' × ' + selectedBox.h + ' px',
      };
    }
    if (selectedFrame === 'ref') {
      return {
        title: FRAMES.ref.id + ' ' + FRAMES.ref.name,
        pill: ['mute', 'Reference'] as PillTuple,
        sub: 'Reference image · ' + FRAMES.ref.kind + ' · ' + selectedBox.w + ' × ' + selectedBox.h + ' px',
      };
    }
    return {
      title: FRAMES.f03.id + ' ' + FRAMES.f03.name,
      pill: [demo.inspector.pill.startsWith('Accepted') ? 'ok' : 'acc', demo.inspector.pill] as PillTuple,
      sub: boxMoved ? demo.inspector.edited + ' · ' + selectedBox.w + ' × ' + selectedBox.h + ' px' : demo.inspector.edited,
    };
  }, [selectedFrame, FRAMES, demo.inspector, selectedBox, boxMoved]);

  // ---- Open artifact menu items (Feedback A.3) ----
  const openItems: ArtifactOpenItem[] = useMemo(
    () => [
      { icon: 'grid', name: demo.board, onSelect: () => activateOrCreateTab(demo.board, 'grid') },
      { icon: 'frame', name: FRAMES.f01.id + ' ' + FRAMES.f01.name, onSelect: () => { setView('design', { selection: ['F-01'] }); activateOrCreateTab(FRAMES.f01.id + ' ' + FRAMES.f01.name, 'frame'); } },
      { icon: 'frame', name: FRAMES.f03.id + ' ' + FRAMES.f03.name, onSelect: () => { setView('design', { selection: ['F-03'] }); activateOrCreateTab(FRAMES.f03.id + ' ' + FRAMES.f03.name, 'frame'); } },
      { icon: 'frame', name: FRAMES.f04.id + ' ' + FRAMES.f04.name, onSelect: () => { setView('design', { selection: ['F-04'] }); activateOrCreateTab(FRAMES.f04.id + ' ' + FRAMES.f04.name, 'frame'); } },
      { icon: 'doc', name: 'DESIGN.md', onSelect: () => activateOrCreateTab('DESIGN.md', 'doc') },
      { icon: 'req', name: 'Spec §3', onSelect: () => activateOrCreateTab('Spec §3', 'req') },
      { icon: 'image', name: FRAMES.ref.id + ' ' + FRAMES.ref.name, onSelect: () => { setView('design', { selection: ['ref'] }); activateOrCreateTab(FRAMES.ref.id + ' ' + FRAMES.ref.name, 'image'); } },
    ],
    [demo.board, FRAMES],
  );

  // Determine what the work area renders based on activeTab and view.viewMode.
  const isBoardTab = openTabs.length > 0 && activeTab === demo.board;
  const activeFrameFromTab: FrameKey | null =
    activeTab === FRAMES.f01.id + ' ' + FRAMES.f01.name
      ? 'F-01'
      : activeTab === FRAMES.f03.id + ' ' + FRAMES.f03.name
        ? 'F-03'
        : activeTab === FRAMES.f04.id + ' ' + FRAMES.f04.name
          ? 'F-04'
          : activeTab === FRAMES.ref.id + ' ' + FRAMES.ref.name
            ? 'ref'
            : null;

  const right = (
    <>
      <Btn label="Share" icon="share" later="Share and comment links (deferred in the browser MVP, R-WS-3)" />
      <Btn
        label="Hand off"
        cls="ink"
        icon="download"
        does="Opens S34: downloads only accepted revisions with a fixed revision manifest"
        feature="F104"
        onClick={() => {
          if (props.onOpenHandoff) props.onOpenHandoff();
          else recordIntent('F104:handoff');
        }}
      />
    </>
  );

  const renderFocusedFrame = (fk: FrameKey) => {
    if (fk === 'F-01') return <MiniDashboard title={FRAMES.f01.name} chart table={false} h={320} />;
    if (fk === 'F-04') return <MiniDashboard title={FRAMES.f03.name} rows={4} drawer h={320} />;
    if (fk === 'ref') {
      return (
        <div className="sp-frb sp-ref" style={{ height: '280px' }}>
          <div>
            <Icon name="image" size={28} stroke={1.5} />
            <span>
              Reference image · {FRAMES.ref.kind}
              <br />
              not an editable frame
            </span>
          </div>
        </div>
      );
    }
    return <MiniDashboard title={FRAMES.f03.name} rows={4} h={320} />;
  };

  return (
    <>
      {!chatCollapsed ? (
        <ChatPanel
          title="Design chat"
          sub={selectedFrame + ' selected'}
          ctxItems={ctxItems}
          ctxFoot={ctxFoot}
          placeholder="Ask for a change to F-03, or @ another frame…"
          draft={view.draft}
          model={MODEL}
          width={chatWidth}
          run={
            chatBusy
              ? ['Claude is answering', 'Design chat · ' + ctxItems.length + ' context items', chatBusy.elapsed + ' s']
              : isMerantiSample
                ? ['F-06 take 2 of 3', 'Step 3 of 4 · self-check', '1.2k · 14 s']
                : undefined
          }
          onResize={(delta) => setChatWidth((chatWidth ?? 344) + delta)}
          onHistory={() => setHistoryOpen((v) => !v)}
          onNewChat={startNewChat}
          onCollapse={toggleChatCollapsed}
          onRemoveCtx={(name) => setView('design', { removedCtx: [...view.removedCtx, name] })}
          onAddCtx={() => setCtxPicker((v) => (v === 'add' ? null : 'add'))}
          onSelectCtx={(name) => {
            const match = openItems.find((i) => i.name === name);
            if (match) match.onSelect();
            else activateOrCreateTab(name, 'doc');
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
                  <p className="ap-chat-empty">No earlier chats yet. Use New chat (+) to archive this thread and start a fresh one.</p>
                ) : (
                  <ul className="ap-chat-list">
                    {threads.map((th) => (
                      <li key={th.id}>
                        <button
                          type="button"
                          className="ap-chat-item"
                          data-does={'Opens earlier chat: ' + th.title}
                          data-feature="F114"
                          onClick={() => restoreThread(th)}
                        >
                          <b>{th.title}</b>
                          <span>
                            {th.at} · {(th.seeded ? 2 : 0) + th.messages.length} msgs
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
                {(ctxPicker === 'mention' ? allPossibleCtx : addableCtx).length === 0 ? (
                  <p className="ap-chat-empty">All available artifacts are already in context.</p>
                ) : (
                  <div className="ap-chat-chips">
                    {(ctxPicker === 'mention' ? allPossibleCtx : addableCtx).map((item) => (
                      <button
                        key={item[1]}
                        type="button"
                        role="menuitem"
                        className="sp-cchip add"
                        data-does={'Adds ' + item[1] + ' to context'}
                        data-feature="F106"
                        onClick={() => {
                          addContextItem(item);
                          if (ctxPicker === 'mention') {
                            const prefix = view.draft && !view.draft.endsWith(' ') ? view.draft + ' ' : view.draft;
                            setView('design', { draft: prefix + '@' + item[1] + ' ' });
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
          onShowSteps={() => recordIntent('F109:steps')}
          onStopRun={() => {
            if (abortRef.current) {
              abortRef.current.abort();
              setChatBusy(null);
            } else {
              recordIntent('F109:stop');
            }
          }}
          onDraftChange={(draft) => setView('design', { draft })}
          onComposerKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void sendMessage(view.draft);
            }
          }}
          onAttach={() => recordIntent('F114:attach')}
          onMention={() => setCtxPicker((v) => (v === 'mention' ? null : 'mention'))}
          onOpenModel={() => {
            recordIntent('F107:model');
            props.onOpenUsage?.();
          }}
          sendDisabled={chatBusy !== null}
          onSend={() => void sendMessage(view.draft)}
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
                {lastFailedText ? (
                  <div className="ap-live-actions">
                    <Btn
                      label="Try again"
                      sm
                      cls="ink"
                      does="Sends your last message again"
                      feature="F114"
                      onClick={() => void sendMessage(lastFailedText)}
                    />
                  </div>
                ) : null}
              </div>
            ) : null
          }
        >
          {showSeeded ? (
            <>
              <div className="sp-ub">{demo.chat.ask}</div>
              <div className="sp-ai">
                <div className="h">
                  <span className="av">S</span>Spekin<em>Sonnet 5.5 · 34 s · 22 cr</em>
                </div>
                <p>
                  {demo.chat.reply[0]}
                  <b>{demo.chat.reply[1]}</b>
                  {demo.chat.reply[2]}
                </p>
                <div className="sp-gg" data-feature="F110">
                  <div className="gh">
                    <span>Requirement cards · 1 gap</span>
                    <button
                      type="button"
                      data-does="Shows the same cards as a plain table (text fallback)"
                      data-feature="F110"
                      onClick={() => setView('design', { tableMode: !view.tableMode })}
                    >
                      Show as table
                    </button>
                  </div>
                  <div className="sp-gc">
                    <div className="k">
                      <Icon name="req" size={12} />
                      Requirement
                      <span className="tag">
                        <Pill tone={demo.chat.card.rev.startsWith('Accepted') ? 'ok' : 'acc'} label={demo.chat.card.rev} />
                      </span>
                    </div>
                    <div className="tt">{demo.chat.card.id + ' · ' + demo.chat.card.t}</div>
                    <div className="bd">{demo.chat.card.bd}</div>
                    <div className="ft">
                      <span className="s">{demo.chat.card.src}</span>
                      <Btn
                        label="Details"
                        sm
                        does="Expands the card in place: criteria, sources and linked frames; focus stays on the card"
                        feature="F110"
                        onClick={() => (props.onOpenGenUi ? props.onOpenGenUi('cards') : recordIntent('F110:details'))}
                      />
                    </div>
                  </div>
                  <div className="sp-gc prop">
                    <div className="k">
                      <Icon name="alert" size={12} />
                      Gap
                      <span className="tag">
                        <Pill tone="acc" label="Proposal" />
                      </span>
                    </div>
                    <div className="tt">{demo.chat.gap.t}</div>
                    <div className="bd">{demo.chat.gap.bd}</div>
                    <div className="ft">
                      <span className="s">Not in spec · needs review</span>
                      <Btn
                        label="Edit"
                        sm
                        does="Edits the proposed criterion as a draft; the spec is unchanged"
                        feature="F110"
                        onClick={() => recordIntent('F110:edit')}
                      />
                      <Btn
                        label="Send to review"
                        sm
                        cls="ink"
                        does="Adds this proposal to S08 review with its exact diff"
                        feature="F110"
                        onClick={() => recordIntent('F110:send-review')}
                      />
                    </div>
                  </div>
                </div>
              </div>
              <div className="sp-sugg">
                <button
                  type="button"
                  data-does="Puts this prompt in the composer; nothing runs until Send"
                  data-feature="F114"
                  onClick={() => setView('design', { draft: 'Compare F-04 with F-03' })}
                >
                  <Icon name="spark" size={13} />
                  Compare F-04 with F-03
                </button>
              </div>
            </>
          ) : messages.length === 0 ? (
            <div className="sp-ai">
              <div className="h">
                <span className="av">S</span>Spekin
              </div>
              <p>New chat in Design. Your context list is kept above — ask a question about {projectName} or any frame on the board.</p>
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
          <div ref={msgEndRef} />
        </ChatPanel>
      ) : null}

      <section className="sp-main" aria-label="Work area">
        <ArtifactTabs
          tabs={tabsWithDirty}
          activeTab={activeTab}
          openItems={isMerantiSample ? undefined : openItems}
          onSelect={(label) => {
            const tab = tabKey(label);
            if (isMerantiSample) {
              if (tab === 'F-04 Alert drawer') {
                triggerConflict();
                return;
              } else if (tab === 'F-03 Variance table' && props.onOpenEnhance) {
                props.onOpenEnhance();
                return;
              } else if (tab === 'DESIGN.md' && props.onOpenStyle) {
                props.onOpenStyle();
                return;
              } else if (tab === 'Variance flows' && activeTab === defaultTabNames[0] && props.onOpenCanvas) {
                props.onOpenCanvas();
                return;
              }
            }
            if (label === FRAMES.f01.id + ' ' + FRAMES.f01.name) setView('design', { tab, selection: ['F-01'] });
            else if (label === FRAMES.f03.id + ' ' + FRAMES.f03.name) setView('design', { tab, selection: ['F-03'] });
            else if (label === FRAMES.f04.id + ' ' + FRAMES.f04.name) setView('design', { tab, selection: ['F-04'] });
            else if (label === FRAMES.ref.id + ' ' + FRAMES.ref.name) setView('design', { tab, selection: ['ref'] });
            else setView('design', { tab });
          }}
          onClose={closeTab}
          onOpenArtifact={() => {
            if (props.onOpenIntake) props.onOpenIntake();
            else recordIntent('F104:open');
          }}
          right={right}
        />
        {connection.offline ? <OfflineBanner lastLoadedAt={connection.lastLoadedAt} /> : null}
        {conflict ? (
          <ConflictBanner
            conflict={conflict}
            onCompare={() => resolveConflict('compare')}
            onKeepProposal={() => resolveConflict('proposal')}
            onDiscard={() => resolveConflict('discard')}
          />
        ) : null}
        <div className="sp-tool">
          {chatCollapsed ? (
            <IconBtn
              icon="panel"
              label="Expand chat"
              does="Shows the Design chat panel beside the board"
              sm
              feature="F114"
              onClick={toggleChatCollapsed}
            />
          ) : null}
          <ViewSwitch current={view.viewMode} onChange={(viewMode) => setView('design', { viewMode })} />
          <span className="sp-crumb">
            Design
            <Icon name="chevR" size={12} />
            <b>{openTabs.length ? activeTab : demo.board}</b>
          </span>
          <span className="sp-fill" />
          <IconBtn
            icon="undo"
            label="Undo"
            does="Undoes the last draft edit on this board"
            sm
            feature="F116"
            onClick={past.length ? handleUndo : () => recordIntent('F116:undo')}
          />
          <IconBtn
            icon="redo"
            label="Redo"
            does="Redoes the last undone draft edit"
            sm
            feature="F116"
            onClick={future.length ? handleRedo : () => recordIntent('F116:redo')}
          />
          <IconBtn
            icon="history"
            label="Revisions"
            does="Opens the revision list of the selected artifact"
            sm
            feature="F108"
            onClick={() => setView('design', { inspTab: 'Revisions' })}
          />
        </div>
        <div className="sp-work">
          {openTabs.length === 0 ? (
            <div className="sp-cv ap-empty-tabs" aria-label={'Board: ' + demo.board}>
              <div className="ap-empty-card">
                <b>No artifact tabs open</b>
                <p>Reopen the Design board or pick an artifact from the + menu above.</p>
                <Btn
                  label={'Open ' + demo.board}
                  cls="ink"
                  sm
                  does={'Reopens the ' + demo.board + ' board tab'}
                  feature="F104"
                  onClick={() => activateOrCreateTab(demo.board, 'grid')}
                />
              </div>
            </div>
          ) : activeTab === 'DESIGN.md' ? (
            <div className="sp-doc ap-tab-doc" aria-label="DESIGN.md">
              <div className="meta">
                <Pill tone="ok" label="Accepted r3" />
                <span>DESIGN.md · Design system tokens and type scale</span>
              </div>
              <h2>DESIGN.md · {projectName}</h2>
              <p>Accepted r3 · 18 design tokens governing surfaces, typography, spacing and status pills across all frames.</p>
              <div className="ap-live-actions">
                <Btn
                  label={'Back to ' + demo.board}
                  cls="ghost"
                  sm
                  does={'Switches back to the ' + demo.board + ' canvas board'}
                  feature="F104"
                  onClick={() => activateOrCreateTab(demo.board, 'grid')}
                />
                {props.onOpenDesignSystem ? (
                  <Btn
                    label="Open full Design System"
                    cls="ink"
                    sm
                    does="Opens the full Design System screen (S14)"
                    feature="F104"
                    onClick={props.onOpenDesignSystem}
                  />
                ) : null}
              </div>
            </div>
          ) : activeTab === 'Spec §3' ? (
            <div className="sp-doc ap-tab-doc" aria-label="Spec §3">
              <div className="meta">
                <Pill tone="ok" label="Accepted r14" />
                <span>Spec §3 · Linked requirements for {projectName}</span>
              </div>
              <h2>Spec §3 · Requirements</h2>
              {demo.reqs.map((r) => (
                <InspectorRow key={r.id} id={r.id} name={r.t} sub={r.sub} pill={r.pill} />
              ))}
              <div className="ap-live-actions" style={{ marginTop: '14px' }}>
                <Btn
                  label={'Back to ' + demo.board}
                  cls="ghost"
                  sm
                  does={'Switches back to the ' + demo.board + ' canvas board'}
                  feature="F104"
                  onClick={() => activateOrCreateTab(demo.board, 'grid')}
                />
              </div>
            </div>
          ) : !isBoardTab && activeFrameFromTab ? (
            <div className="sp-doc ap-tab-doc" aria-label={'Frame: ' + activeTab}>
              <div className="meta">
                <Pill tone={inspectorMeta.pill[0]} label={inspectorMeta.pill[1]} />
                <span>{activeTab} · Focused frame preview</span>
              </div>
              <div className="ap-tab-frame-preview">{renderFocusedFrame(activeFrameFromTab)}</div>
              <div className="ap-live-actions" style={{ marginTop: '14px' }}>
                <Btn
                  label={'Back to ' + demo.board}
                  cls="ink"
                  sm
                  does={'Returns to the ' + demo.board + ' infinite canvas'}
                  feature="F104"
                  onClick={() => activateOrCreateTab(demo.board, 'grid')}
                />
              </div>
            </div>
          ) : view.viewMode === 'Preview' ? (
            <div className="sp-doc ap-tab-doc" aria-label={'Preview: ' + inspectorMeta.title}>
              <div className="meta">
                <Pill tone={inspectorMeta.pill[0]} label={inspectorMeta.pill[1]} />
                <span>Preview · {inspectorMeta.title}</span>
              </div>
              <div className="ap-tab-frame-preview">{renderFocusedFrame(selectedFrame)}</div>
            </div>
          ) : view.viewMode === 'Document' ? (
            <div className="sp-doc ap-tab-doc" aria-label={'Document: ' + inspectorMeta.title}>
              <div className="meta">
                <Pill tone={inspectorMeta.pill[0]} label={inspectorMeta.pill[1]} />
                <span>Document · {inspectorMeta.title}</span>
              </div>
              <h2>{inspectorMeta.title}</h2>
              <p>{inspectorMeta.sub}</p>
              <h3>Linked requirements</h3>
              {demo.reqs.map((r) => (
                <InspectorRow key={r.id} id={r.id} name={r.t} sub={r.sub} pill={r.pill} />
              ))}
            </div>
          ) : view.viewMode === 'Compare' ? (
            <div className="sp-doc ap-tab-doc" aria-label="Compare frames">
              <div className="meta">
                <Pill tone="acc" label="Compare" />
                <span>
                  {FRAMES.f03.id} {FRAMES.f03.name} vs {FRAMES.f04.id} {FRAMES.f04.name}
                </span>
              </div>
              <div className="ap-cmp-grid">
                <div>
                  <h3>
                    {FRAMES.f03.id} {FRAMES.f03.name} (Accepted)
                  </h3>
                  <MiniDashboard title={FRAMES.f03.name} rows={4} h={220} />
                </div>
                <div>
                  <h3>
                    {FRAMES.f04.id} {FRAMES.f04.name} (Draft)
                  </h3>
                  <MiniDashboard title={FRAMES.f03.name} rows={4} drawer h={220} />
                </div>
              </div>
            </div>
          ) : (
            <div
              className="sp-cv"
              aria-label={'Board: ' + demo.board}
              style={{ cursor: panMode ? 'grab' : undefined }}
              onPointerDown={startPanCanvas}
              onWheel={(e) => {
                if (e.ctrlKey || e.metaKey) {
                  e.preventDefault();
                  const delta = e.deltaY < 0 ? 0.08 : -0.08;
                  const next = Math.min(2, Math.max(0.25, Math.round((view.zoom + delta) * 100) / 100));
                  setView('design', { zoom: next });
                } else if (Math.abs(e.deltaX) > 0 || Math.abs(e.deltaY) > 0) {
                  setPan((p) => ({ x: Math.round(p.x - e.deltaX * 0.5), y: Math.round(p.y - e.deltaY * 0.5) }));
                }
              }}
            >
              <div className="sp-cvt">
                {demo.board}
                <span>{demo.boardSub}</span>
              </div>
              <div
                className="ap-cv-stage"
                style={{
                  transform: pan.x === 0 && pan.y === 0 && scale === 1 ? undefined : `translate(${pan.x}px, ${pan.y}px) scale(${scale})`,
                  transformOrigin: '0 0',
                }}
              >
                <svg className="sp-arrows" width={svgW} height={svgH} aria-hidden="true">
                  <defs>
                    <marker id="ah" viewBox="0 0 8 8" refX={7} refY={4} markerWidth={7} markerHeight={7} orient="auto">
                      <path d="M0 0L8 4L0 8z" fill="rgba(31,31,31,.35)" />
                    </marker>
                  </defs>
                  <path
                    d={arrow1}
                    fill="none"
                    stroke="rgba(31,31,31,.35)"
                    strokeWidth={1.5}
                    markerEnd="url(#ah)"
                  />
                  <path
                    d={arrow2}
                    fill="none"
                    stroke="rgba(31,31,31,.35)"
                    strokeWidth={1.5}
                    strokeDasharray="4 4"
                    markerEnd="url(#ah)"
                  />
                </svg>
                <CanvasFrame
                  frameKey="F-01"
                  frame={FRAMES.f01}
                  box={boxes['F-01']}
                  selected={selectedFrame === 'F-01'}
                  pill={['ok', 'Accepted']}
                  panMode={panMode}
                  onSelect={() => setView('design', { selection: ['F-01'] })}
                  onDoubleClick={() => activateOrCreateTab(FRAMES.f01.id + ' ' + FRAMES.f01.name, 'frame')}
                  onStartDrag={(e) => startDragFrame('F-01', e)}
                  onStartResize={(c, e) => startResizeFrame('F-01', c, e)}
                >
                  <MiniDashboard title={FRAMES.f01.name} chart table={false} h={boxes['F-01'].h} />
                </CanvasFrame>
                <CanvasFrame
                  frameKey="F-03"
                  frame={FRAMES.f03}
                  box={boxes['F-03']}
                  selected={selectedFrame === 'F-03'}
                  pill={['ok', 'Accepted']}
                  panMode={panMode}
                  onSelect={() => setView('design', { selection: ['F-03'] })}
                  onDoubleClick={() => activateOrCreateTab(FRAMES.f03.id + ' ' + FRAMES.f03.name, 'frame')}
                  onStartDrag={(e) => startDragFrame('F-03', e)}
                  onStartResize={(c, e) => startResizeFrame('F-03', c, e)}
                >
                  <MiniDashboard title={FRAMES.f03.name} rows={4} h={boxes['F-03'].h} />
                </CanvasFrame>
                <CanvasFrame
                  frameKey="F-04"
                  frame={FRAMES.f04}
                  box={boxes['F-04']}
                  selected={selectedFrame === 'F-04'}
                  draft
                  pill={['warn', 'Draft · not accepted']}
                  panMode={panMode}
                  onSelect={() => setView('design', { selection: ['F-04'] })}
                  onDoubleClick={() => activateOrCreateTab(FRAMES.f04.id + ' ' + FRAMES.f04.name, 'frame')}
                  onStartDrag={(e) => startDragFrame('F-04', e)}
                  onStartResize={(c, e) => startResizeFrame('F-04', c, e)}
                >
                  <MiniDashboard title={FRAMES.f03.name} rows={4} drawer h={boxes['F-04'].h} />
                </CanvasFrame>
                <CanvasFrame
                  frameKey="alt"
                  frame={{ id: FRAMES.alt.id, name: FRAMES.alt.name, takes: FRAMES.alt.takes }}
                  box={boxes.alt}
                  selected={selectedFrame === 'alt'}
                  panMode={panMode}
                  rawBody
                  onSelect={() => setView('design', { selection: ['alt'] })}
                  onStartDrag={(e) => startDragFrame('alt', e)}
                  onStartResize={(c, e) => startResizeFrame('alt', c, e)}
                >
                  <div className="sp-stack" style={{ position: 'relative', height: boxes.alt.h + 'px' }}>
                    <span className="bk" style={{ transform: 'translate(10px,10px)' }} />
                    <span className="bk" style={{ transform: 'translate(5px,5px)' }} />
                    <div className="sp-frb" style={{ height: Math.max(60, boxes.alt.h - 4) + 'px' }}>
                      <MiniDashboard title="Take 1 of 3" rows={3} kpi={false} h={Math.max(60, boxes.alt.h - 4)} />
                    </div>
                  </div>
                </CanvasFrame>
                <CanvasFrame
                  frameKey="ref"
                  frame={{ id: FRAMES.ref.id, name: FRAMES.ref.name }}
                  box={boxes.ref}
                  selected={selectedFrame === 'ref'}
                  panMode={panMode}
                  rawBody
                  onSelect={() => setView('design', { selection: ['ref'] })}
                  onDoubleClick={() => activateOrCreateTab(FRAMES.ref.id + ' ' + FRAMES.ref.name, 'image')}
                  onStartDrag={(e) => startDragFrame('ref', e)}
                  onStartResize={(c, e) => startResizeFrame('ref', c, e)}
                >
                  <div className="sp-frb sp-ref" style={{ height: boxes.ref.h + 'px' }}>
                    <div>
                      <Icon name="image" size={22} stroke={1.5} />
                      <span>
                        Reference image · {FRAMES.ref.kind}
                        <br />
                        not an editable frame
                      </span>
                    </div>
                  </div>
                </CanvasFrame>
              </div>
              <div className="sp-ftool" role="toolbar" aria-label="Canvas tools" onPointerDown={(e) => e.stopPropagation()}>
                <IconBtn
                  icon="pointer"
                  label="Select (V)"
                  does="Select and move frames"
                  pressed={view.tool === 'pointer'}
                  sm
                  feature="F113"
                  onClick={() => setView('design', { tool: 'pointer' })}
                />
                <IconBtn
                  icon="hand"
                  label="Pan (H)"
                  does="Pans the board; Space-drag does the same"
                  pressed={view.tool === 'hand'}
                  sm
                  feature="F113"
                  onClick={() => setView('design', { tool: 'hand' })}
                />
                <IconBtn
                  icon="frame"
                  label="New frame (F)"
                  does="Starts an empty frame; asks for a prompt or a reference"
                  pressed={view.tool === 'frame'}
                  sm
                  feature="F113"
                  onClick={() => setView('design', { tool: 'frame' })}
                />
                <IconBtn
                  icon="type"
                  label="Text (T)"
                  does="Adds a text note to the board"
                  pressed={view.tool === 'type'}
                  sm
                  feature="F113"
                  onClick={() => setView('design', { tool: 'type' })}
                />
                <IconBtn
                  icon="comment"
                  label="Nitpick pin (C)"
                  does="Drops a nitpick pin on a frame region (S33)"
                  pressed={view.tool === 'comment'}
                  sm
                  feature="F113"
                  onClick={() => setView('design', { tool: 'comment' })}
                />
                <IconBtn
                  icon="image"
                  label="Import reference"
                  does="Imports a PNG, JPEG or WebP the user picks as a reference image (S28)"
                  sm
                  feature="F113"
                  onClick={() => {
                    if (props.onOpenIntake) props.onOpenIntake();
                    else recordIntent('F113:import');
                  }}
                />
                <span className="div" />
                <Btn
                  label="Ask on select"
                  cls="plain"
                  sm
                  icon="spark"
                  does="When on, selecting a frame region opens the part-instruction popover (S32)"
                  feature="F113"
                  onClick={() => {
                    if (props.onOpenTargeted) props.onOpenTargeted();
                    else recordIntent('F113:ask-on-select');
                  }}
                />
              </div>
              <button
                type="button"
                className="sp-offm"
                style={{ right: '14px', top: '262px' }}
                data-does="Pans to F-06, which is being designed off screen; the selection does not change"
                data-feature="F113"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => setPan({ x: -180, y: 0 })}
              >
                F-06 designing
                <Icon name="chevR" size={13} />
              </button>
              <div className="sp-zoom" role="group" aria-label="Zoom" onPointerDown={(e) => e.stopPropagation()}>
                <IconBtn
                  icon="minus"
                  label="Zoom out"
                  does="Zooms the board out; UI text keeps its size"
                  sm
                  feature="F113"
                  onClick={() => setView('design', { zoom: Math.max(0.25, Math.round((view.zoom - 0.1) * 100) / 100) })}
                />
                <span>{Math.round(view.zoom * 100)}%</span>
                <IconBtn
                  icon="plus"
                  label="Zoom in"
                  does="Zooms the board in"
                  sm
                  feature="F113"
                  onClick={() => setView('design', { zoom: Math.min(2, Math.round((view.zoom + 0.1) * 100) / 100) })}
                />
                <IconBtn
                  icon="fit"
                  label="Fit selection"
                  does="Fits the selected frames in view"
                  sm
                  feature="F113"
                  onClick={() => {
                    setPan({ x: 0, y: 0 });
                    setView('design', { zoom: 0.64 });
                  }}
                />
              </div>
            </div>
          )}

          <Inspector
            title={inspectorMeta.title}
            pill={inspectorMeta.pill}
            sub={inspectorMeta.sub}
            tabs={['Links', 'Contract', 'Revisions', 'Evidence']}
            activeTab={view.inspTab}
            onSelectTab={(inspTab) => setView('design', { inspTab })}
            onMore={() => recordIntent('F108:more')}
          >
            <div className="sp-sec">
              <h4>
                Requirements<span>3</span>
              </h4>
              {demo.reqs.map((r) => (
                <InspectorRow key={r.id} id={r.id} name={r.t} sub={r.sub} pill={r.pill} />
              ))}
            </div>
            <div className="sp-sec">
              <h4>
                Design<span>1</span>
              </h4>
              <InspectorRow
                id="DESIGN.md"
                name="Tokens and type scale"
                sub="Accepted r3 · 18 tokens"
                pill={['ok', 'Accepted']}
                onClick={() => (isMerantiSample && props.onOpenDesignSystem ? props.onOpenDesignSystem() : activateOrCreateTab('DESIGN.md', 'doc'))}
              />
            </div>
            <div className="sp-sec">
              <h4>
                Task and test<span>2</span>
              </h4>
              <InspectorRow id={demo.inspector.task[0]} name={demo.inspector.task[1]} sub={demo.inspector.task[2]} pill={demo.inspector.task[3]} />
              <InspectorRow
                id={demo.inspector.ac[0]}
                name={demo.inspector.ac[1]}
                sub="No evidence on a pinned build"
                pill={['mute', 'Untested']}
              />
            </div>
            <div className="sp-ready">
              <div className="t">
                Design stage
                <Pill tone={demo.ready.tone} label={demo.ready.label} />
              </div>
              <p>{demo.ready.text}</p>
              <Btn
                label="Open review"
                cls="ink"
                sm
                does="Opens S08 review with the 3 pending items for this stage"
                feature="F108"
                onClick={() => {
                  if (props.onOpenReview) props.onOpenReview();
                  else recordIntent('F108:open-review');
                }}
              />
            </div>
          </Inspector>
        </div>
      </section>
    </>
  );
}
