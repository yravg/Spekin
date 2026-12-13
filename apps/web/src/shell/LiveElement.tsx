import { useEffect, useRef, useState } from 'react';
import type { ChatFrame } from '../data/chat';
import { readTarget, type PickedElement } from '../data/frame-edit';
import { Btn } from '../ui/Button';
import { PAGE, SANDBOX } from './live-frame';

// The Preview of one page, with S32's element picking (card OD-A4). Picking uses the selection bridge
// the engine adds to a page on request (`?odPreviewBridge=selection`, as OpenDesign's file viewer asks
// for it), loaded into the frame's srcdoc: the page stays sandboxed with no origin, and only posts
// messages. A message counts only from this frame's own window, and only bounded plain text of it is
// kept (data/frame-edit.ts).

const ASK = { w: 360, h: 156 };

export function LivePreview({
  frame,
  picking,
  pickable,
  onSend,
}: {
  frame: ChatFrame;
  picking: boolean;
  /** The page with the engine's selection bridge. */
  pickable: (path: string) => Promise<string>;
  onSend: (element: PickedElement, instruction: string) => void;
}) {
  const page = useRef<HTMLIFrameElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<{ of: string; element: PickedElement } | null>(null);
  const [words, setWords] = useState('');
  const src = frame.src;
  // A selection belongs to the page it was made on.
  const element = picking && picked?.of === src ? picked.element : null;
  const [bridged, setBridged] = useState<{ of: string; html: string | null; error: string | null }>({ of: '', html: null, error: null });
  const loading = useRef(pickable);
  loading.current = pickable;
  useEffect(() => {
    if (!picking) return;
    let live = true;
    loading.current(frame.path).then(
      (html) => live && setBridged({ of: src, html, error: null }),
      (error: unknown) => live && setBridged({ of: src, html: null, error: error instanceof Error ? error.message : String(error) }),
    );
    return () => {
      live = false;
    };
  }, [picking, src, frame.path]);
  const mine = picking && bridged.of === src ? bridged : null;

  // Fit to width (finding 7): a frame is drawn 1280 wide; in a narrower work area the page keeps
  // its 1280 px layout and is scaled down to the width there is, so nothing is cut at either edge.
  const [room, setRoom] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => el.clientWidth && setRoom({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const scale = room && room.w < PAGE.w ? room.w / PAGE.w : 1;
  const fit = scale < 1 && room ? { width: PAGE.w + 'px', height: Math.ceil(room.h / scale) + 'px', transform: 'scale(' + scale + ')' } : undefined;
  const fitClass = fit ? 'fit' : undefined;

  const ask = () => page.current?.contentWindow?.postMessage({ type: 'od:comment-mode', enabled: true, mode: 'picker' }, '*');
  useEffect(() => {
    if (!picking) return;
    setPicked(null);
    setWords('');
    const heard = (e: MessageEvent) => {
      if (!page.current || e.source !== page.current.contentWindow) return;
      if ((e.data as { type?: unknown } | null)?.type === 'od:url-selection-bridge-ready') ask();
      const target = readTarget(e.data);
      if (target) setPicked({ of: src, element: target });
    };
    window.addEventListener('message', heard);
    return () => window.removeEventListener('message', heard);
  }, [picking, src]);

  // The bridge measures in the page's own pixels; the outline and the ask box are drawn in ours.
  const shown = (at: PickedElement['position']) => ({ x: at.x * scale, y: at.y * scale, width: at.width * scale, height: at.height * scale });
  const close = () => {
    setPicked(null);
    setWords('');
  };
  const send = () => {
    if (!element || !words.trim()) return;
    onSend(element, words);
    close();
  };
  // Below the element when there is room, else above it, always inside the preview.
  const place = () => {
    const room = { w: box.current?.clientWidth || 800, h: box.current?.clientHeight || 600 };
    const at = shown(element!.position);
    const below = at.y + at.height + 8;
    const top = below + ASK.h <= room.h ? below : at.y - ASK.h - 8;
    const inside = (v: number, max: number) => Math.max(8, Math.min(v, max));
    return { left: inside(at.x, room.w - ASK.w - 8) + 'px', top: inside(top, room.h - ASK.h - 8) + 'px', width: ASK.w + 'px' };
  };

  return (
    <div className="ap-live-preview" ref={box}>
      {mine?.html ? (
        <iframe key={'pick ' + src} ref={page} className={fitClass} style={fit} title={'Preview of ' + frame.title} sandbox={SANDBOX} srcDoc={mine.html} onLoad={ask} />
      ) : (
        <iframe key={src} ref={page} className={fitClass} style={fit} title={'Preview of ' + frame.title} sandbox={SANDBOX} src={src} />
      )}
      {mine?.error ? (
        <p className="ap-live-pickhint bad" role="alert">
          {mine.error}
        </p>
      ) : picking && !element ? (
        <p className="ap-live-pickhint" role="status">
          {mine?.html ? 'Click a part of the page.' : 'Getting the page ready…'}
        </p>
      ) : null}
      {element ? (
        <>
          <div className="ap-live-outline" aria-hidden="true" style={{ left: shown(element.position).x + 'px', top: shown(element.position).y + 'px', width: shown(element.position).width + 'px', height: shown(element.position).height + 'px' }} />
          <div
            className="ap-live-ask"
            role="dialog"
            aria-label="Change this element"
            style={place()}
            onKeyDown={(e) => {
              if (e.key === 'Escape') close();
              else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }}
          >
            <p>
              <b>{element.label}</b>
              {element.text ? <span> “{element.text}”</span> : null}
            </p>
            <textarea
              autoFocus
              rows={2}
              value={words}
              aria-label="What should change about this element?"
              placeholder="What should change about this element?"
              data-does="Holds your instruction for the selected element"
              data-feature="F223"
              onChange={(e) => setWords(e.target.value)}
            />
            <div className="ap-live-actions">
              <button type="button" className="sp-btn ink sm" disabled={!words.trim()} data-does="Runs your agent on the selected element only; the result is a draft you apply or dismiss" data-feature="F224" onClick={send}>
                Send change
              </button>
              <Btn label="Close" sm does="Closes this question without a run" feature="F234" onClick={close} />
              <span className="ap-live-wait">Local CLI: no Spekin credits</span>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
