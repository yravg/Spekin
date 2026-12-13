import { useEffect, useRef, useState, type ReactNode } from 'react';
import { PAGE, SANDBOX, pageHeight, sizedSrc } from '../shell/live-frame';

// The pages of a real project on a tablet or phone (card OD-A9): the whole page drawn at 1280 x 900
// and scaled to the room there is. A page is the agent's, so it is sandboxed (scripts only, no
// origin), from its preview address or from the text of one revision.

export type PageSource = { src: string } | { html: string };

const attrs = (source: PageSource) => ('src' in source ? { src: source.src } : { srcDoc: source.html });

/** The small picture in a frame row. A tap goes to the row, not into the page. */
export function LiveThumb({ source, title }: { source: PageSource; title: string }) {
  return (
    <span className="mod-th" aria-hidden="true">
      <span className="in" style={{ width: PAGE.w + 'px', height: PAGE.h + 'px', transform: 'scale(' + 68 / PAGE.w + ')' }}>
        <iframe title={'Thumbnail of ' + title} sandbox={SANDBOX} tabIndex={-1} {...attrs(source)} />
      </span>
    </span>
  );
}

/**
 * The single-frame viewer: the page at 1280 px scaled to the screen width, as tall as the page says
 * it is (finding 7), so it never scrolls inside its frame and its right edge is never cut.
 */
export function LiveViewer({ source, title, overlay }: { source: PageSource; title: string; /** Item 94: comment and mark pins over the page, read on the phone. */ overlay?: (box: { w: number; h: number }) => ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLIFrameElement>(null);
  const key = 'src' in source ? source.src : title;
  const [told, setTold] = useState<{ of: string; height: number } | null>(null);
  useEffect(() => {
    const heard = (e: MessageEvent) => {
      if (!page.current || e.source !== page.current.contentWindow) return;
      const height = pageHeight(e.data);
      if (height !== null) setTold({ of: key, height });
    };
    window.addEventListener('message', heard);
    return () => window.removeEventListener('message', heard);
  }, [key]);
  const pageH = told?.of === key ? told.height : PAGE.h;
  const [width, setWidth] = useState(358);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const fit = () => el.clientWidth && setWidth(el.clientWidth);
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const scale = width / PAGE.w;
  return (
    <div className="mod-pvw ap-t01-pvw" ref={box} data-scale={scale.toFixed(4)} data-page-height={pageH} style={{ height: Math.round(pageH * scale) + 'px', ...(overlay ? { position: 'relative' as const } : {}) }}>
      <span className="in" style={{ width: PAGE.w + 'px', height: pageH + 'px', transform: 'scale(' + scale + ')' }}>
        <iframe key={key} ref={page} title={title} sandbox={SANDBOX} {...('src' in source ? { src: sizedSrc(source.src) } : { srcDoc: source.html })} />
      </span>
      {overlay ? overlay({ w: width, h: Math.round(pageH * scale) }) : null}
    </div>
  );
}
