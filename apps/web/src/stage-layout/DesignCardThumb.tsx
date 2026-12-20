// Content thumbnails for 03 Design cards (.lp-dgrid):
// - AssetThumb: lazy-loaded real image thumbnail with aspect-ratio preservation and icon fallback.
// - BoardThumb: visibility-gated (IntersectionObserver), scaled, non-interactive HTML preview iframe.
import { useEffect, useRef, useState } from 'react';
import { Icon } from '../ui/Icon';
import { baseName } from '../linked/linked-helpers';

const THUMB_PAGE_W = 1280;
const THUMB_PAGE_H = 800;
const DEFAULT_THUMB_W = 240;

export function AssetThumb({
  path,
  src,
  onOpen,
}: {
  path: string;
  src: string | null;
  onOpen: () => void;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [src]);

  const name = baseName(path);
  const ext = path.split('.').pop()?.toUpperCase() || 'IMG';

  return (
    <button
      type="button"
      className="lp-dthumb lp-dthumb-btn lp-dthumb-media"
      aria-label={'Open visual asset ' + name}
      data-does={'Opens ' + path + ' read-only, from the folder itself'}
      data-feature="F628"
      onClick={onOpen}
    >
      {src && !failed ? (
        <img
          className="lp-dthumb-img"
          src={src}
          alt={name}
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="lp-dthumb-fallback">
          <Icon name="image" size={16} />
          <span>{ext}</span>
        </span>
      )}
    </button>
  );
}

export function BoardThumb({
  path,
  src,
  onOpen,
}: {
  path: string;
  src: string | null;
  onOpen: () => void;
}) {
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const [inView, setInView] = useState(() => typeof IntersectionObserver === 'undefined');
  const [thumbW, setThumbW] = useState(DEFAULT_THUMB_W);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setLoaded(false);
    setFailed(false);
  }, [src]);

  useEffect(() => {
    if (!src) return;
    if (typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const el = btnRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        if (!entry) return;
        const visible = entry.isIntersecting;
        setInView(visible);
        if (!visible) setLoaded(false);
      },
      { rootMargin: '120px 0px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [src]);

  useEffect(() => {
    const el = btnRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.getBoundingClientRect().width;
      if (w > 0) setThumbW(w);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const name = baseName(path);
  const isCanvas = path.toLowerCase().endsWith('.dc.html');
  const kindLabel = isCanvas ? 'Canvas board' : 'HTML wireframe';
  const showFrame = Boolean(src && inView && !failed);
  const scale = thumbW / THUMB_PAGE_W;

  return (
    <button
      ref={btnRef}
      type="button"
      className="lp-dthumb lp-dthumb-btn lp-dthumb-media"
      aria-label={kindLabel + ': ' + name}
      data-does={'Opens ' + path + ' on the infinite canvas board'}
      data-feature="F726"
      onClick={onOpen}
    >
      <span className={'lp-dthumb-fallback' + (showFrame && loaded ? ' is-hidden' : '')}>
        <Icon name="frame" size={16} />
        <span>{kindLabel}</span>
      </span>
      {showFrame && src ? (
        <iframe
          className={'lp-dthumb-frame' + (loaded ? ' is-ready' : '')}
          src={src}
          title={'Preview of ' + name}
          sandbox="allow-scripts allow-same-origin"
          loading="lazy"
          tabIndex={-1}
          aria-hidden="true"
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
          style={{
            width: THUMB_PAGE_W,
            height: THUMB_PAGE_H,
            transform: `scale(${scale})`,
          }}
        />
      ) : null}
      <span className="lp-dthumb-shield" aria-hidden="true" />
    </button>
  );
}
