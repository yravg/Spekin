import { useEffect, useRef, useState } from 'react';
import { PAGE, SANDBOX } from '../shell/live-frame';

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

/** The single-frame viewer. */
export function LiveViewer({ source, title }: { source: PageSource; title: string }) {
  const box = useRef<HTMLDivElement>(null);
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
    <div className="mod-pvw ap-t01-pvw" ref={box} style={{ height: Math.round(PAGE.h * scale) + 'px' }}>
      <span className="in" style={{ width: PAGE.w + 'px', height: PAGE.h + 'px', transform: 'scale(' + scale + ')' }}>
        <iframe key={'src' in source ? source.src : title} title={title} sandbox={SANDBOX} {...attrs(source)} />
      </span>
    </div>
  );
}
