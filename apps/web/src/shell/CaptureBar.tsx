// Design canvas capture & feedback bar powered by the generated yravgCapture engine
// (vendor/yravg-capture/{orca-main,orca-format,feedback}.js).
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  armOrcaPicker,
  cancelOrcaPicker,
  classifyCapturePaste,
  copyCaptureText,
  elementLabel,
  formatDesignFeedback,
  formatGrabText,
  grabElementDirectly,
  referencedItems,
  type ArmPickerHandle,
  type CaptureIntent,
  type FeedbackItem,
  type OrcaPayload,
} from '../capture/yravg-engine';
import { captureDrawFrame, captureViewport, intakeWebCapture, queueContext } from '../data/frame-board';

type FrameRef = { path: string; title: string };
type PickMode = 'annotate' | 'grab' | 'sub-element' | 'sub-refer' | null;
type DrawTool = 'pen' | 'rect';
type DrawShape = { kind: 'pen'; points: [number, number][] } | { kind: 'rect'; x0: number; y0: number; x1: number; y1: number };

interface ComposerDraft {
  id?: string;
  comment: string;
  intent: CaptureIntent;
  targets: OrcaPayload[];
}

const INTENTS: CaptureIntent[] = ['fix', 'change', 'question', 'approve', 'context'];

function tokenColor(name: string, fallback: string): string {
  try {
    const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return value || fallback;
  } catch {
    return fallback;
  }
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function CaptureBar({
  projectId,
  frames,
  selected,
  readSource,
  writeFile,
  onRefresh,
  onReload,
  onStatus,
}: {
  projectId: string;
  frames: FrameRef[];
  selected: string;
  readSource: (path: string) => Promise<string>;
  writeFile: (name: string, content: string) => Promise<void>;
  onRefresh: () => void;
  onReload: () => void;
  onStatus: (text: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [pickMode, setPickMode] = useState<PickMode>(null);
  const [items, setItems] = useState<FeedbackItem[]>([]);
  const [itemsOpen, setItemsOpen] = useState(false);
  const [draft, setDraft] = useState<ComposerDraft | null>(null);
  const [webOpen, setWebOpen] = useState(false);
  const [webText, setWebText] = useState('');
  const [drawOpen, setDrawOpen] = useState(false);
  const [drawTool, setDrawTool] = useState<DrawTool>('pen');
  const [shapes, setShapes] = useState<DrawShape[]>([]);

  const nextN = useRef(1);
  const activePick = useRef<ArmPickerHandle | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeShape = useRef<DrawShape | null>(null);

  const stopPick = useCallback(() => {
    activePick.current?.cancel();
    activePick.current = null;
    cancelOrcaPicker();
    setPickMode(null);
  }, []);

  useEffect(() => () => stopPick(), [stopPick]);

  const appendItem = useCallback((fields: { comment: string; intent: CaptureIntent; targets: OrcaPayload[] }) => {
    const item: FeedbackItem = {
      id: 'cap_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
      n: nextN.current++,
      createdAt: new Date().toISOString(),
      ...fields,
    };
    setItems((prev) => [...prev, item]);
    return item;
  }, []);

  // 1. Capture from screen (real DOM/frame capture via yravgCapture engine)
  const captureScreen = useCallback(async () => {
    setBusy(true);
    try {
      const path = selected || frames[0]?.path || '';
      let html = '';
      if (path) {
        html = await readSource(path);
      } else {
        const boardEl = document.querySelector('.sp-cv') || document.querySelector('main') || document.body;
        const grabbed = boardEl ? grabElementDirectly(boardEl) : null;
        if (grabbed?.target.htmlSnippet) {
          html = `<section data-yravg-selector="${escapeHtml(grabbed.target.selector)}">${grabbed.target.htmlSnippet}</section>`;
        } else {
          html = `<section data-yravg-viewport="${window.innerWidth}x${window.innerHeight}"><h1>${escapeHtml(document.title || 'Screen capture')}</h1></section>`;
        }
      }
      const title = (frames.find((f) => f.path === path)?.title || 'Screen') + ' from screen';
      const made = await captureViewport(projectId, title, html, writeFile);
      onStatus(made ? made + ' is in the next run.' : 'The screen could not be captured.');
      if (made) onRefresh();
      onReload();
    } finally {
      setBusy(false);
    }
  }, [frames, onRefresh, onReload, onStatus, projectId, readSource, selected, writeFile]);

  // 2 & 3. Annotate (Alt+Shift+A) & Grab (Alt+Shift+G) via generated orca-main.js
  const startPick = useCallback(
    (mode: 'annotate' | 'grab' | 'sub-element' | 'sub-refer', currentDraft?: ComposerDraft) => {
      stopPick();
      setWebOpen(false);
      setDrawOpen(false);
      setPickMode(mode);
      const handle = armOrcaPicker();
      activePick.current = handle;
      void handle.promise.then(async (picked) => {
        activePick.current = null;
        setPickMode(null);
        if (!picked) {
          if (currentDraft) setDraft(currentDraft);
          return;
        }
        const { payload, contextMenu } = picked;
        if (mode === 'sub-element' && currentDraft) {
          setDraft({ ...currentDraft, targets: [...currentDraft.targets, payload] });
          return;
        }
        if (mode === 'sub-refer' && currentDraft) {
          const refItem = appendItem({ comment: '', intent: 'context', targets: [payload] });
          const nextComment = currentDraft.comment.trim()
            ? currentDraft.comment.replace(/\s*$/, ' ') + '#' + refItem.n + ' '
            : '#' + refItem.n + ' ';
          setDraft({ ...currentDraft, comment: nextComment });
          return;
        }
        if (mode === 'grab' && !contextMenu) {
          const item = appendItem({ comment: '', intent: 'context', targets: [payload] });
          const text = formatGrabText(payload);
          await copyCaptureText(text);
          queueContext(text + '\n');
          onStatus(`Grabbed #${item.n} (${elementLabel(payload)}) — copied and queued for next run.`);
          return;
        }
        setDraft({ comment: '', intent: 'fix', targets: [payload] });
      });
    },
    [appendItem, onStatus, stopPick],
  );

  const saveDraft = useCallback(async () => {
    if (!draft) return;
    const fields = { comment: draft.comment.trim(), intent: draft.intent, targets: draft.targets };
    let nextList: FeedbackItem[];
    if (draft.id) {
      nextList = items.map((it) => (it.id === draft.id ? { ...it, ...fields } : it));
      setItems(nextList);
    } else {
      const made = appendItem(fields);
      nextList = [...items, made];
    }
    setDraft(null);
    const md = formatDesignFeedback(nextList);
    if (md) {
      queueContext(md + '\n');
      await copyCaptureText(md);
    }
    onStatus(`Design feedback saved (${nextList.length} item${nextList.length === 1 ? '' : 's'}) and queued for next run.`);
  }, [appendItem, draft, items, onStatus]);

  // 4. Draw on screenshot (Alt+Shift+D)
  const repaintCanvas = useCallback((list: DrawShape[], preview?: DrawShape | null) => {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    const bg = tokenColor('--surface', 'white');
    const ink = tokenColor('--ink', 'black');
    const line = tokenColor('--line', 'gray');
    const stroke = tokenColor('--bad', 'crimson');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.strokeStyle = line;
    ctx.lineWidth = 1;
    ctx.strokeRect(12, 12, cv.width - 24, cv.height - 24);
    ctx.fillStyle = ink;
    ctx.font = '600 14px system-ui, sans-serif';
    ctx.fillText(`Spekin Draw · ${window.innerWidth}×${window.innerHeight} · ${document.title || 'Design canvas'}`, 24, 36);
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const all = preview ? [...list, preview] : list;
    for (const s of all) {
      ctx.beginPath();
      if (s.kind === 'rect') {
        ctx.strokeRect(s.x0, s.y0, s.x1 - s.x0, s.y1 - s.y0);
      } else {
        s.points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.stroke();
      }
    }
  }, []);

  useEffect(() => {
    if (!drawOpen) return;
    const cv = canvasRef.current;
    if (!cv) return;
    cv.width = Math.min(1280, Math.max(320, window.innerWidth - 32));
    cv.height = Math.min(720, Math.max(240, window.innerHeight - 140));
    repaintCanvas(shapes, null);
  }, [drawOpen, repaintCanvas, shapes]);

  const openDraw = useCallback(() => {
    stopPick();
    setDraft(null);
    setWebOpen(false);
    setShapes([]);
    setDrawOpen(true);
  }, [stopPick]);

  const saveDrawAsFrame = useCallback(async () => {
    const cv = canvasRef.current;
    if (!cv) return;
    setBusy(true);
    try {
      const dataUrl = cv.toDataURL('image/png');
      const made = await captureDrawFrame(projectId, 'Drawn markup', dataUrl, cv.width, cv.height, writeFile);
      onStatus(made ? made + ' (drawn screenshot) is in the next run.' : 'Could not save drawn screenshot.');
      if (made) {
        onRefresh();
        onReload();
        setDrawOpen(false);
      }
    } finally {
      setBusy(false);
    }
  }, [onRefresh, onReload, onStatus, projectId, writeFile]);

  const downloadDrawPng = useCallback(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const a = document.createElement('a');
    a.href = cv.toDataURL('image/png');
    a.download = 'yravg-capture-' + Date.now() + '.png';
    a.click();
    onStatus('Saved drawn PNG.');
  }, [onStatus]);

  // 5. <web-capture> & extension paste intake
  const submitWebCapture = useCallback(async () => {
    const raw = webText.trim();
    if (!raw) {
      onStatus('Paste a <web-capture> block, Design Feedback Markdown, or grabbed browser context.');
      return;
    }
    const kind = classifyCapturePaste(raw);
    if (kind === 'design-feedback' || kind === 'browser-context') {
      queueContext(raw + '\n');
      setWebText('');
      setWebOpen(false);
      onStatus(
        kind === 'design-feedback'
          ? 'Queued Design Feedback from yravgCapture for the next run.'
          : 'Queued grabbed browser context from yravgCapture for the next run.',
      );
      return;
    }
    setBusy(true);
    try {
      const made = await intakeWebCapture(projectId, raw, writeFile);
      if (!made) {
        onStatus('Invalid <web-capture> JSON. Paste output from yravgCapture Robo mode.');
        return;
      }
      setWebText('');
      setWebOpen(false);
      onStatus(`Imported ${made.path} (${made.itemsCount} element${made.itemsCount === 1 ? '' : 's'}) into the next run.`);
      onRefresh();
      onReload();
    } finally {
      setBusy(false);
    }
  }, [onRefresh, onReload, onStatus, projectId, webText, writeFile]);

  // Global yravgCapture keyboard shortcuts (Alt+Shift+A / G / D, Escape)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (pickMode) {
          stopPick();
          return;
        }
        if (drawOpen) {
          setDrawOpen(false);
          return;
        }
        if (webOpen) {
          setWebOpen(false);
          return;
        }
        if (draft) {
          setDraft(null);
          return;
        }
      }
      if (!e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey) return;
      const k = e.key.toLowerCase();
      if (k === 'a') {
        e.preventDefault();
        startPick('annotate');
      } else if (k === 'g') {
        e.preventDefault();
        startPick('grab');
      } else if (k === 'd') {
        e.preventDefault();
        openDraw();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [draft, drawOpen, openDraw, pickMode, startPick, stopPick, webOpen]);

  const highlightItem = (it: FeedbackItem) => {
    let found = 0;
    for (const p of it.targets) {
      try {
        const node = document.querySelector(p.target.selector);
        if (node) {
          if (!found++) node.scrollIntoView({ block: 'center' });
        }
      } catch {
        // Ignore invalid selector on changed DOM.
      }
    }
    onStatus(found ? `Highlighted #${it.n} on page.` : `Item #${it.n} not found on current page.`);
  };

  return (
    <div className="ap-cap-wrap" data-capture-engine="yravgCapture">
      <button
        type="button"
        className="sp-btn ghost sm"
        disabled={busy}
        data-does="Captures the live viewport into a new design frame and includes it in the next run"
        onClick={() => void captureScreen()}
      >
        Add frame from screen
      </button>
      <button
        type="button"
        className="sp-btn ghost sm"
        aria-pressed={pickMode === 'annotate'}
        disabled={busy}
        data-does="Arms the yravgCapture Annotate picker (Alt+Shift+A) to attach structured design feedback to page elements"
        onClick={() => (pickMode === 'annotate' ? stopPick() : startPick('annotate'))}
      >
        {pickMode === 'annotate' ? 'Pick element…' : 'Annotate'}
      </button>
      <button
        type="button"
        className="sp-btn ghost sm"
        aria-pressed={pickMode === 'grab'}
        disabled={busy}
        data-does="Arms the yravgCapture Grab picker (Alt+Shift+G) to copy and queue Orca element context"
        onClick={() => (pickMode === 'grab' ? stopPick() : startPick('grab'))}
      >
        {pickMode === 'grab' ? 'Picking…' : 'Grab'}
      </button>
      <button
        type="button"
        className="sp-btn ghost sm"
        aria-pressed={drawOpen}
        disabled={busy}
        data-does="Opens Draw on screenshot (Alt+Shift+D) to sketch pen or box markup and save as a design frame"
        onClick={() => (drawOpen ? setDrawOpen(false) : openDraw())}
      >
        Draw
      </button>
      <button
        type="button"
        className="sp-btn ghost sm"
        aria-pressed={webOpen}
        disabled={busy}
        data-does="Imports a yravgCapture web-capture JSON block or pasted Design Feedback into the board"
        onClick={() => {
          stopPick();
          setDrawOpen(false);
          setWebOpen((v) => !v);
        }}
      >
        Web capture
      </button>
      {pickMode ? (
        <button
          type="button"
          className="sp-btn ghost sm"
          data-does="Cancels the active yravgCapture element picker"
          onClick={stopPick}
        >
          Cancel pick
        </button>
      ) : null}
      {items.length ? (
        <>
          <button
            type="button"
            className="sp-btn ghost sm"
            aria-expanded={itemsOpen}
            data-does="Shows or hides stored yravgCapture feedback items"
            onClick={() => setItemsOpen((v) => !v)}
          >
            Items ({items.length})
          </button>
          <button
            type="button"
            className="sp-btn ghost sm"
            data-does="Copies all yravgCapture feedback items as Orca Design Feedback Markdown"
            onClick={() =>
              void copyCaptureText(formatDesignFeedback(items)).then((ok) =>
                onStatus(ok ? 'Copied Design Feedback Markdown.' : 'Copy blocked by browser.'),
              )
            }
          >
            Copy feedback
          </button>
          <button
            type="button"
            className="sp-btn ghost sm"
            data-does="Clears all stored yravgCapture feedback items"
            onClick={() => {
              setItems([]);
              nextN.current = 1;
              setItemsOpen(false);
              onStatus('Cleared captured items.');
            }}
          >
            Clear items
          </button>
        </>
      ) : null}

      {draft ? (
        <div className="ap-cap-panel" role="dialog" aria-label="Annotate element">
          <div className="ap-cap-targets">
            {draft.targets.map((t, i) => (
              <div key={t.target.selector + i} className="ap-cap-target">
                <span>
                  {draft.targets.length > 1 ? String.fromCharCode(97 + (i % 26)) + '. ' : ''}
                  {elementLabel(t)} · {t.target.selector}
                </span>
                {draft.targets.length > 1 ? (
                  <button
                    type="button"
                    className="sp-btn ghost sm"
                    data-does="Removes this element from the feedback item"
                    onClick={() => setDraft({ ...draft, targets: draft.targets.filter((_, idx) => idx !== i) })}
                  >
                    ✕
                  </button>
                ) : null}
              </div>
            ))}
          </div>
          <textarea
            aria-label="Design feedback comment"
            placeholder="What should change? Type #N or click Refer to point at another item. (Ctrl+Enter to save)"
            value={draft.comment}
            onChange={(e) => setDraft({ ...draft, comment: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                void saveDraft();
              } else if (e.key === 'Escape') {
                setDraft(null);
              }
            }}
          />
          {items.length ? (
            <div className="ap-cap-chips">
              <span>Refer to:</span>
              {items.slice(-10).map((it) => (
                <button
                  key={it.id}
                  type="button"
                  className="sp-btn ghost sm"
                  data-does={'Inserts reference #' + it.n + ' into this feedback'}
                  onClick={() => setDraft({ ...draft, comment: (draft.comment ? draft.comment + ' ' : '') + '#' + it.n + ' ' })}
                >
                  #{it.n}
                </button>
              ))}
            </div>
          ) : null}
          <div className="ap-cap-row">
            <select
              aria-label="Feedback intent"
              value={draft.intent}
              onChange={(e) => setDraft({ ...draft, intent: e.target.value as CaptureIntent })}
            >
              {INTENTS.map((intent) => (
                <option key={intent} value={intent}>
                  {intent}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="sp-btn ghost sm"
              data-does="Picks another element to attach to this same feedback item"
              onClick={() => startPick('sub-element', draft)}
            >
              + Element
            </button>
            <button
              type="button"
              className="sp-btn ghost sm"
              data-does="Picks a reference element and inserts its #N link into the comment"
              onClick={() => startPick('sub-refer', draft)}
            >
              Refer…
            </button>
            <button
              type="button"
              className="sp-btn ink sm"
              data-does="Saves this annotation and queues Design Feedback Markdown for the next run"
              onClick={() => void saveDraft()}
            >
              {draft.id ? 'Save' : 'Add feedback'}
            </button>
            <button
              type="button"
              className="sp-btn ghost sm"
              data-does="Discards this unsaved annotation"
              onClick={() => setDraft(null)}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}

      {itemsOpen && items.length ? (
        <div className="ap-cap-panel" role="list" aria-label="Captured feedback items">
          {items.map((it) => (
            <div key={it.id} className="ap-cap-item" role="listitem">
              <b>#{it.n}</b>
              <div className="ap-cap-item-body">
                <span>
                  {it.intent} · {elementLabel(it.targets[0]!)}
                  {it.targets.length > 1 ? ` (+${it.targets.length - 1} more)` : ''}
                </span>
                <p>{it.comment || '(reference only)'}</p>
              </div>
              <div className="ap-cap-row">
                <button
                  type="button"
                  className="sp-btn ghost sm"
                  data-does={'Scrolls to item #' + it.n}
                  onClick={() => highlightItem(it)}
                >
                  Show
                </button>
                <button
                  type="button"
                  className="sp-btn ghost sm"
                  data-does={'Copies item #' + it.n + ' and any referenced items as Markdown'}
                  onClick={() => {
                    const refs = referencedItems(it.comment);
                    const subset = items.filter((x) => x.id === it.id || refs.includes(x.n));
                    void copyCaptureText(formatDesignFeedback(subset)).then((ok) =>
                      onStatus(ok ? `Copied #${it.n}.` : 'Copy blocked by browser.'),
                    );
                  }}
                >
                  Copy
                </button>
                <button
                  type="button"
                  className="sp-btn ghost sm"
                  aria-label={'Delete item ' + it.n}
                  data-does={'Deletes captured item #' + it.n}
                  onClick={() => setItems((prev) => prev.filter((x) => x.id !== it.id))}
                >
                  ✕
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {webOpen ? (
        <div className="ap-cap-panel" role="dialog" aria-label="Web capture intake">
          <textarea
            aria-label="Paste web-capture JSON or yravgCapture Markdown"
            placeholder="Paste <web-capture>[...]</web-capture> JSON from yravgCapture Robo mode, or ## Design Feedback / Attached browser context..."
            value={webText}
            onChange={(e) => setWebText(e.target.value)}
          />
          <div className="ap-cap-row">
            <button
              type="button"
              className="sp-btn ink sm"
              disabled={busy}
              data-does="Imports the pasted web-capture JSON as a design frame or queues pasted feedback"
              onClick={() => void submitWebCapture()}
            >
              Import capture
            </button>
            <button
              type="button"
              className="sp-btn ghost sm"
              data-does="Closes the web-capture intake panel"
              onClick={() => setWebOpen(false)}
            >
              Close
            </button>
          </div>
        </div>
      ) : null}

      {drawOpen ? (
        <div className="ap-cap-draw" role="dialog" aria-label="Draw on screenshot">
          <div className="ap-cap-row">
            <button
              type="button"
              className="sp-btn ghost sm"
              aria-pressed={drawTool === 'pen'}
              data-does="Selects freehand pen markup tool"
              onClick={() => setDrawTool('pen')}
            >
              Pen
            </button>
            <button
              type="button"
              className="sp-btn ghost sm"
              aria-pressed={drawTool === 'rect'}
              data-does="Selects rectangle box markup tool"
              onClick={() => setDrawTool('rect')}
            >
              Box
            </button>
            <button
              type="button"
              className="sp-btn ghost sm"
              disabled={!shapes.length}
              data-does="Undoes the last drawn mark"
              onClick={() => setShapes((prev) => prev.slice(0, -1))}
            >
              Undo
            </button>
            <button
              type="button"
              className="sp-btn ink sm"
              disabled={busy}
              data-does="Saves the drawn markup as a design frame and includes it in the next run"
              onClick={() => void saveDrawAsFrame()}
            >
              Add as frame
            </button>
            <button
              type="button"
              className="sp-btn ghost sm"
              data-does="Downloads the drawn markup as a PNG file"
              onClick={downloadDrawPng}
            >
              Save PNG
            </button>
            <button
              type="button"
              className="sp-btn ghost sm"
              data-does="Closes Draw on screenshot without saving"
              onClick={() => setDrawOpen(false)}
            >
              Close
            </button>
          </div>
          <canvas
            ref={canvasRef}
            className="ap-cap-canvas"
            onPointerDown={(e) => {
              const cv = canvasRef.current;
              if (!cv) return;
              const r = cv.getBoundingClientRect();
              const x = ((e.clientX - r.left) / Math.max(1, r.width)) * cv.width;
              const y = ((e.clientY - r.top) / Math.max(1, r.height)) * cv.height;
              activeShape.current = drawTool === 'rect' ? { kind: 'rect', x0: x, y0: y, x1: x, y1: y } : { kind: 'pen', points: [[x, y]] };
              repaintCanvas(shapes, activeShape.current);
            }}
            onPointerMove={(e) => {
              const cur = activeShape.current;
              const cv = canvasRef.current;
              if (!cur || !cv) return;
              const r = cv.getBoundingClientRect();
              const x = ((e.clientX - r.left) / Math.max(1, r.width)) * cv.width;
              const y = ((e.clientY - r.top) / Math.max(1, r.height)) * cv.height;
              if (cur.kind === 'rect') {
                cur.x1 = x;
                cur.y1 = y;
              } else {
                cur.points.push([x, y]);
              }
              repaintCanvas(shapes, cur);
            }}
            onPointerUp={() => {
              if (!activeShape.current) return;
              const finished = activeShape.current;
              activeShape.current = null;
              setShapes((prev) => [...prev, finished]);
            }}
          />
        </div>
      ) : null}
    </div>
  );
}
