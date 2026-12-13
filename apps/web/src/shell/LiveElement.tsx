import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ChatFrame } from "../data/chat";
import { readTarget, type PickedElement } from "../data/frame-edit";
import { Btn } from "../ui/Button";
import {
  MOST_PAGE_H,
  PAGE,
  SANDBOX,
  pageSize,
  sizedSrc,
  type PageSize,
} from "./live-frame";

// The Preview of one page, with S32's element picking (card OD-A4). Picking uses the selection bridge
// the engine adds to a page on request (`?odPreviewBridge=selection`, as OpenDesign's file viewer asks
// for it), loaded into the frame's srcdoc: the page stays sandboxed with no origin, and only posts
// messages. A message counts only from this frame's own window, and only bounded plain text of it is
// kept (data/frame-edit.ts).

const ASK = { w: 360, h: 156 };

/** Where a pin lands (Item 94): the element and its place as a share of the page, 0 to 100. */
export interface PinPlace {
  element: PickedElement;
  xPct: number;
  yPct: number;
}

export function LivePreview({
  frame,
  picking,
  pickable,
  onSend,
  pinning = false,
  onPin,
  overlay,
}: {
  frame: ChatFrame;
  picking: boolean;
  /** The page with the engine's selection bridge. */
  pickable: (path: string) => Promise<string>;
  onSend: (element: PickedElement, instruction: string) => void;
  /** Item 94: a click on the page places a comment or a mark there instead of asking for a change. */
  pinning?: boolean;
  onPin?: (at: PinPlace) => void;
  /** Item 94: comment and mark pins, drawn over the page in its own scaled box. */
  overlay?: (box: { w: number; h: number }) => ReactNode;
}) {
  // Edit element and pin placing share the engine's selection bridge; only one is on at a time.
  const bridging = picking || pinning;
  const page = useRef<HTMLIFrameElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<{
    of: string;
    element: PickedElement;
  } | null>(null);
  const [words, setWords] = useState("");
  const src = frame.src;
  // A selection belongs to the page it was made on.
  const element = picking && picked?.of === src ? picked.element : null;
  const [bridged, setBridged] = useState<{
    of: string;
    html: string | null;
    error: string | null;
  }>({ of: "", html: null, error: null });
  const loading = useRef(pickable);
  loading.current = pickable;
  useEffect(() => {
    if (!bridging) return;
    let live = true;
    loading.current(frame.path).then(
      (html) => live && setBridged({ of: src, html, error: null }),
      (error: unknown) =>
        live &&
        setBridged({
          of: src,
          html: null,
          error: error instanceof Error ? error.message : String(error),
        }),
    );
    return () => {
      live = false;
    };
  }, [bridging, src, frame.path]);
  const mine = bridging && bridged.of === src ? bridged : null;

  // Fit to width (finding 7): a frame is drawn 1280 wide. By default the page keeps its 1280 px
  // layout and is scaled to the work area's width; "100 %" shows it at its own size and scrolls
  // sideways. The frame is always as tall as the page says it is, so the page never scrolls inside
  // its frame (an inner scrollbar would take width and cut the right edge); the work area scrolls.
  const scroller = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const el = scroller.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () =>
      el.clientWidth && setRoom({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const [actual, setActual] = useState(false);
  const [size, setSize] = useState<{ of: string; size: PageSize } | null>(null);
  useEffect(() => {
    const heard = (e: MessageEvent) => {
      if (!page.current || e.source !== page.current.contentWindow) return;
      const said = pageSize(e.data);
      if (said) setSize({ of: src, size: said });
    };
    window.addEventListener("message", heard);
    return () => window.removeEventListener("message", heard);
  }, [src]);
  const narrow = !!room && room.w < PAGE.w;
  const scale = narrow && !actual ? room.w / PAGE.w : 1;
  const frameW = room ? Math.max(PAGE.w, scale < 1 ? PAGE.w : room.w) : PAGE.w;
  const told = size?.of === src ? size.size : null;
  const frameH = Math.min(
    MOST_PAGE_H,
    Math.max(told?.height ?? 0, room ? Math.ceil(room.h / scale) : PAGE.h),
  );
  const fit = {
    width: frameW + "px",
    height: frameH + "px",
    transform: scale < 1 ? "scale(" + scale + ")" : undefined,
  };
  const sizer = {
    width: Math.round(frameW * scale) + "px",
    height: Math.round(frameH * scale) + "px",
  };

  const ask = () =>
    page.current?.contentWindow?.postMessage(
      { type: "od:comment-mode", enabled: true, mode: "picker" },
      "*",
    );
  // A pin's place is a share of the page as drawn (its own pixels), so it lands the same at any zoom.
  const basis = useRef({ w: frameW, h: frameH });
  basis.current = { w: frameW, h: frameH };
  const pinTo = useRef(onPin);
  pinTo.current = onPin;
  useEffect(() => {
    if (!bridging) return;
    setPicked(null);
    setWords("");
    const heard = (e: MessageEvent) => {
      if (!page.current || e.source !== page.current.contentWindow) return;
      if (
        (e.data as { type?: unknown } | null)?.type ===
        "od:url-selection-bridge-ready"
      )
        ask();
      const target = readTarget(e.data);
      if (!target) return;
      if (pinning) {
        const share = (v: number, of: number) =>
          Math.max(0, Math.min(100, Math.round((v / Math.max(1, of)) * 1000) / 10));
        const p = target.position;
        pinTo.current?.({
          element: target,
          xPct: share(p.x + p.width / 2, basis.current.w),
          yPct: share(p.y + Math.min(p.height / 2, 12), basis.current.h),
        });
      } else setPicked({ of: src, element: target });
    };
    window.addEventListener("message", heard);
    return () => window.removeEventListener("message", heard);
  }, [bridging, pinning, src]);

  // The bridge measures in the page's own pixels; the outline and the ask box are drawn in ours.
  const shown = (at: PickedElement["position"]) => ({
    x: at.x * scale,
    y: at.y * scale,
    width: at.width * scale,
    height: at.height * scale,
  });
  const close = () => {
    setPicked(null);
    setWords("");
  };
  const send = () => {
    if (!element || !words.trim()) return;
    onSend(element, words);
    close();
  };
  // Below the element when there is room, else above it, always inside the preview.
  const place = () => {
    const view = scroller.current;
    const seen = {
      x: view?.scrollLeft ?? 0,
      y: view?.scrollTop ?? 0,
      w: view?.clientWidth || 800,
      h: view?.clientHeight || 600,
    };
    const at = shown(element!.position);
    const below = at.y + at.height + 8;
    const top = below + ASK.h <= seen.y + seen.h ? below : at.y - ASK.h - 8;
    const inside = (v: number, min: number, max: number) =>
      Math.max(min + 8, Math.min(v, max));
    return {
      left: inside(at.x, seen.x, seen.x + seen.w - ASK.w - 8) + "px",
      top: inside(top, seen.y, seen.y + seen.h - ASK.h - 8) + "px",
      width: ASK.w + "px",
    };
  };

  return (
    <div
      className="ap-live-preview"
      ref={box}
      data-scale={scale.toFixed(4)}
      data-page-height={told?.height ?? ""}
      data-page-width={told?.width ?? ""}
      data-page-view={told?.view ?? ""}
      data-pinning={pinning ? "true" : undefined}
    >
      <div className="ap-live-scroll" ref={scroller}>
        <div className="ap-live-sizer" style={sizer}>
          {mine?.html ? (
            <iframe
              key={"pick " + src}
              ref={page}
              className="fit"
              style={fit}
              title={"Preview of " + frame.title}
              sandbox={SANDBOX}
              srcDoc={mine.html}
              onLoad={ask}
            />
          ) : (
            <iframe
              key={src}
              ref={page}
              className="fit"
              style={fit}
              title={"Preview of " + frame.title}
              sandbox={SANDBOX}
              src={sizedSrc(src)}
            />
          )}
          {overlay ? overlay({ w: Math.round(frameW * scale), h: Math.round(frameH * scale) }) : null}
          {element ? (
            <>
              <div
                className="ap-live-outline"
                aria-hidden="true"
                style={{
                  left: shown(element.position).x + "px",
                  top: shown(element.position).y + "px",
                  width: shown(element.position).width + "px",
                  height: shown(element.position).height + "px",
                }}
              />
              <div
                className="ap-live-ask"
                role="dialog"
                aria-label="Change this element"
                style={place()}
                onKeyDown={(e) => {
                  if (e.key === "Escape") close();
                  else if (
                    e.key === "Enter" &&
                    !e.shiftKey &&
                    !e.nativeEvent.isComposing
                  ) {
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
                  <button
                    type="button"
                    className="sp-btn ink sm"
                    disabled={!words.trim()}
                    data-does="Runs your agent on the selected element only; the result is a draft you apply or dismiss"
                    data-feature="F224"
                    onClick={send}
                  >
                    Send change
                  </button>
                  <Btn
                    label="Close"
                    sm
                    does="Closes this question without a run"
                    feature="F234"
                    onClick={close}
                  />
                  <span className="ap-live-wait">
                    Local CLI: no Spekin credits
                  </span>
                </div>
              </div>
            </>
          ) : null}
        </div>
      </div>
      {narrow ? (
        <div className="ap-live-zoom" role="group" aria-label="Preview size">
          <button
            type="button"
            className="sp-btn ghost sm"
            aria-pressed={!actual}
            data-does="Scales the 1280 px page to the width of the work area, so its whole width shows"
            onClick={() => setActual(false)}
          >
            Fit width
          </button>
          <button
            type="button"
            className="sp-btn ghost sm"
            aria-pressed={actual}
            data-does="Shows the page at its own size, 1280 px wide; the work area scrolls sideways"
            onClick={() => setActual(true)}
          >
            100 %
          </button>
        </div>
      ) : null}
      {mine?.error ? (
        <p className="ap-live-pickhint bad" role="alert">
          {mine.error}
        </p>
      ) : picking && !element ? (
        <p className="ap-live-pickhint" role="status">
          {mine?.html ? "Click a part of the page." : "Getting the page ready…"}
        </p>
      ) : null}
    </div>
  );
}
