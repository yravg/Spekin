// Shared content thumbnail component promoted out of stage-layout (Wave A) + Wave C hover/focus zoom magnifier:
// - image: lazy-loaded real image thumbnail with aspect-ratio preservation and icon+extension fallback.
// - iframe-preview: visibility-gated (IntersectionObserver, unmounts when off-screen), scaled,
//   sandboxed non-interactive HTML preview iframe with pointer-events shield.
// - markdown-snippet: structured markdown excerpt (title + first heading + status) rendered via ui/Markdown.
// - optional magnified preview pane on hover/focus (keyboard-accessible, Escape dismisses, viewport-clamped).
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon, type IconName } from './Icon';
import { Markdown } from './Markdown';
import { baseName } from '../linked/linked-helpers';

export type ThumbMode = 'image' | 'iframe-preview' | 'markdown-snippet';

export interface MarkdownSnippet {
  title: string;
  heading: string | null;
  status: string | null;
  excerpt: string;
}

export interface ThumbProps {
  mode: ThumbMode;
  path: string;
  src?: string | null;
  markdown?: string | null;
  loading?: boolean;
  ariaLabel?: string;
  fallbackLabel?: string;
  fallbackIcon?: IconName;
  does?: string;
  feature?: string;
  className?: string;
  pageWidth?: number;
  pageHeight?: number;
  /** Optional magnified preview pane on hover/focus (defaults to true when previewable content exists). */
  magnify?: boolean;
  onOpen?: () => void;
}

export interface MagnifierLayout {
  left: number;
  top: number;
  width: number;
  bodyHeight: number;
}

const DEFAULT_PAGE_W = 1280;
const DEFAULT_PAGE_H = 800;
const DEFAULT_THUMB_W = 240;
const ZOOM_MARGIN = 12;
const ZOOM_HEAD_H = 34;

/** Compute a viewport-clamped fixed layout for the magnified preview pane (zero horizontal overflow at 2040x1000 & 390px). */
export function computeMagnifierLayout(opts: {
  mode: ThumbMode;
  viewportWidth: number;
  viewportHeight: number;
  rect: { left: number; top: number; right: number; bottom: number; width: number; height: number } | null;
  cursorX: number | null;
  cursorY: number | null;
  pageWidth: number;
  pageHeight: number;
}): MagnifierLayout {
  const vw = opts.viewportWidth > 0 ? opts.viewportWidth : 1440;
  const vh = opts.viewportHeight > 0 ? opts.viewportHeight : 900;
  const maxW = Math.max(160, vw - ZOOM_MARGIN * 2);
  const targetW = opts.mode === 'markdown-snippet' ? 380 : 420;
  const width = Math.min(targetW, maxW);

  const rawBodyH =
    opts.mode === 'markdown-snippet'
      ? 240
      : Math.round((width * opts.pageHeight) / Math.max(1, opts.pageWidth));
  const maxBodyH = Math.max(110, Math.min(340, vh - ZOOM_MARGIN * 2 - ZOOM_HEAD_H));
  const bodyHeight = Math.min(rawBodyH, maxBodyH);
  const totalH = bodyHeight + ZOOM_HEAD_H;

  let x = ZOOM_MARGIN;
  if (opts.cursorX !== null) {
    x = opts.cursorX + 16;
    if (x + width > vw - ZOOM_MARGIN) {
      x = opts.cursorX - width - 16;
    }
  } else if (opts.rect) {
    x = opts.rect.right + 12;
    if (x + width > vw - ZOOM_MARGIN) {
      x = opts.rect.left - width - 12 >= ZOOM_MARGIN ? opts.rect.left - width - 12 : opts.rect.left;
    }
  }

  let y = ZOOM_MARGIN;
  if (opts.cursorY !== null) {
    y = opts.cursorY - 24;
  } else if (opts.rect) {
    const placedBeside = x >= opts.rect.right || x + width <= opts.rect.left;
    if (placedBeside) {
      y = opts.rect.top;
    } else {
      y = opts.rect.bottom + 8;
      if (y + totalH > vh - ZOOM_MARGIN && opts.rect.top - totalH - 8 >= ZOOM_MARGIN) {
        y = opts.rect.top - totalH - 8;
      }
    }
  }

  const left = Math.max(ZOOM_MARGIN, Math.min(vw - width - ZOOM_MARGIN, Math.round(x)));
  const top = Math.max(ZOOM_MARGIN, Math.min(vh - totalH - ZOOM_MARGIN, Math.round(y)));

  return { left, top, width, bodyHeight };
}

/** Extract a concise title, first heading, status, and body excerpt from markdown text. */
export function extractMarkdownSnippet(
  text: string,
  fallbackTitle = 'Document',
  options?: { maxLines?: number; maxChars?: number },
): MarkdownSnippet {
  const maxLines = options?.maxLines ?? 3;
  const maxChars = options?.maxChars ?? 220;
  const normalized = text.replace(/\r\n?/g, '\n');
  let body = normalized;
  let fmTitle: string | null = null;
  let status: string | null = null;

  // Parse optional YAML frontmatter at top of file.
  const fm = /^---\n([\s\S]*?)\n---\n?/.exec(body);
  if (fm) {
    const block = fm[1] ?? '';
    const tMatch = /^title\s*:\s*["']?(.+?)["']?\s*$/im.exec(block);
    const sMatch = /^status\s*:\s*["']?(.+?)["']?\s*$/im.exec(block);
    if (tMatch?.[1]) fmTitle = tMatch[1].trim();
    if (sMatch?.[1]) status = sMatch[1].trim();
    body = body.slice(fm[0].length);
  }

  let h1: string | null = null;
  let firstSubheading: string | null = null;
  const excerptLines: string[] = [];
  let inFence = false;

  for (const rawLine of body.split('\n')) {
    const line = rawLine.trim();
    if (/^(`{3,}|~{3,})/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence || !line) continue;

    const hMatch = /^(#{1,6})\s+(.+?)\s*#*$/.exec(line);
    if (hMatch) {
      const level = hMatch[1]!.length;
      const textHeading = hMatch[2]!.trim();
      if (level === 1 && !h1) {
        h1 = textHeading;
      } else if (!firstSubheading) {
        firstSubheading = textHeading;
      }
      continue;
    }

    if (!status) {
      const statusMatch = /^(?:>\s*)?(?:\*\*|__)?status(?:\*\*|__)?\s*[:\-–—]\s*(.+)$/i.exec(line);
      if (statusMatch?.[1]) {
        status = statusMatch[1].replace(/^[*_`]+|[*_`]+$/g, '').trim();
        continue;
      }
    }

    if (/^[-*_]{3,}$/.test(line)) continue;

    if (excerptLines.length < maxLines) {
      excerptLines.push(line);
    }
  }

  const title = fmTitle || h1 || fallbackTitle;
  const heading = firstSubheading || (fmTitle && h1 && h1 !== fmTitle ? h1 : null);
  const rawExcerpt = excerptLines.join('\n');
  const excerpt =
    rawExcerpt.length > maxChars ? rawExcerpt.slice(0, Math.max(1, maxChars - 3)).trimEnd() + '…' : rawExcerpt;

  return { title, heading, status, excerpt };
}

export function Thumb({
  mode,
  path,
  src = null,
  markdown = null,
  loading = false,
  ariaLabel,
  fallbackLabel,
  fallbackIcon,
  does,
  feature,
  className,
  pageWidth = DEFAULT_PAGE_W,
  pageHeight = DEFAULT_PAGE_H,
  magnify = true,
  onOpen,
}: ThumbProps) {
  const hostRef = useRef<HTMLElement | null>(null);
  const zoomId = useId();
  const [inView, setInView] = useState(() => typeof IntersectionObserver === 'undefined');
  const [thumbW, setThumbW] = useState(DEFAULT_THUMB_W);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [hasOuterControl, setHasOuterControl] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [anchor, setAnchor] = useState<{
    x: number | null;
    y: number | null;
    rect: DOMRect | null;
  }>({ x: null, y: null, rect: null });
  const [, setViewportTick] = useState(0);

  useEffect(() => {
    setLoaded(false);
    setFailed(false);
  }, [src, mode]);

  useEffect(() => {
    if (mode !== 'iframe-preview' || !src) return;
    if (typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const el = hostRef.current;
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
  }, [mode, src]);

  useEffect(() => {
    if (mode !== 'iframe-preview') return;
    const el = hostRef.current;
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
  }, [mode]);

  const name = baseName(path);
  const ext =
    path.split('.').pop()?.toUpperCase() ||
    (mode === 'markdown-snippet' ? 'MD' : mode === 'iframe-preview' ? 'HTML' : 'IMG');
  const isCanvas = path.toLowerCase().endsWith('.dc.html');
  const defaultFallbackLabel =
    fallbackLabel ?? (mode === 'iframe-preview' ? (isCanvas ? 'Canvas board' : 'HTML wireframe') : ext);
  const defaultFallbackIcon: IconName =
    fallbackIcon ?? (mode === 'iframe-preview' ? 'frame' : mode === 'markdown-snippet' ? 'doc' : 'image');

  const snippet = useMemo(
    () => (mode === 'markdown-snippet' && markdown ? extractMarkdownSnippet(markdown, name) : null),
    [mode, markdown, name],
  );

  const zoomSnippet = useMemo(
    () =>
      mode === 'markdown-snippet' && markdown
        ? extractMarkdownSnippet(markdown, name, { maxLines: 12, maxChars: 720 })
        : null,
    [mode, markdown, name],
  );

  const canMagnify =
    magnify &&
    (mode === 'markdown-snippet'
      ? Boolean(markdown && !loading && zoomSnippet)
      : Boolean(src && !failed));

  const zoomOpen = canMagnify && !dismissed && (hovered || focused);

  useLayoutEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const outer = !onOpen ? (el.closest('button, a') as HTMLElement | null) : null;
    setHasOuterControl(Boolean(outer));
    if (!canMagnify) {
      setHovered(false);
      setFocused(false);
      setDismissed(false);
      return;
    }

    const target = outer ?? el;
    const onEnter = (e: MouseEvent) => {
      setDismissed(false);
      setHovered(true);
      setAnchor({
        x: Number.isFinite(e.clientX) && (e.clientX !== 0 || e.clientY !== 0) ? e.clientX : null,
        y: Number.isFinite(e.clientY) && (e.clientX !== 0 || e.clientY !== 0) ? e.clientY : null,
        rect: target.getBoundingClientRect(),
      });
    };
    const onMove = (e: MouseEvent) => {
      if (!Number.isFinite(e.clientX) || !Number.isFinite(e.clientY)) return;
      if (e.clientX === 0 && e.clientY === 0) return;
      setAnchor({
        x: e.clientX,
        y: e.clientY,
        rect: target.getBoundingClientRect(),
      });
    };
    const onLeave = () => {
      setHovered(false);
      setDismissed(false);
    };
    const onFocus = () => {
      setDismissed(false);
      setFocused(true);
      setAnchor({
        x: null,
        y: null,
        rect: target.getBoundingClientRect(),
      });
    };
    const onBlur = () => {
      setFocused(false);
      setDismissed(false);
    };
    const onClick = () => {
      setHovered(false);
      setFocused(false);
      setDismissed(true);
    };

    target.addEventListener('mouseenter', onEnter);
    target.addEventListener('mousemove', onMove);
    target.addEventListener('mouseleave', onLeave);
    target.addEventListener('focus', onFocus);
    target.addEventListener('blur', onBlur);
    target.addEventListener('click', onClick);
    return () => {
      target.removeEventListener('mouseenter', onEnter);
      target.removeEventListener('mousemove', onMove);
      target.removeEventListener('mouseleave', onLeave);
      target.removeEventListener('focus', onFocus);
      target.removeEventListener('blur', onBlur);
      target.removeEventListener('click', onClick);
    };
  }, [canMagnify, onOpen]);

  useLayoutEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const outer = !onOpen ? (el.closest('button, a') as HTMLElement | null) : null;
    if (!outer || !zoomOpen) return;
    const prev = outer.getAttribute('aria-describedby');
    const next = prev ? `${prev} ${zoomId}` : zoomId;
    outer.setAttribute('aria-describedby', next);
    return () => {
      if (prev) outer.setAttribute('aria-describedby', prev);
      else outer.removeAttribute('aria-describedby');
    };
  }, [onOpen, zoomId, zoomOpen]);

  useEffect(() => {
    if (!zoomOpen || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setDismissed(true);
      }
    };
    const onViewportChange = () => {
      const el = hostRef.current;
      const target = (!onOpen && el ? (el.closest('button, a') as HTMLElement | null) : null) ?? el;
      if (target) {
        setAnchor((prev) => ({ ...prev, rect: target.getBoundingClientRect() }));
      }
      setViewportTick((n) => n + 1);
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('scroll', onViewportChange, true);
    };
  }, [onOpen, zoomOpen]);

  const label =
    ariaLabel ??
    (mode === 'iframe-preview'
      ? `${defaultFallbackLabel}: ${name}`
      : mode === 'markdown-snippet'
        ? `Preview of ${name}`
        : `Open visual asset ${name}`);

  const baseClass = [
    'lp-dthumb',
    onOpen ? 'lp-dthumb-btn' : '',
    'lp-dthumb-media',
    mode === 'markdown-snippet' ? 'lp-dthumb-md-wrap' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  let content: React.ReactNode;
  if (mode === 'image') {
    content =
      src && !failed ? (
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
          <Icon name={defaultFallbackIcon} size={16} />
          <span>{defaultFallbackLabel}</span>
        </span>
      );
  } else if (mode === 'iframe-preview') {
    const showFrame = Boolean(src && inView && !failed);
    const scale = thumbW / pageWidth;
    content = (
      <>
        <span className={'lp-dthumb-fallback' + (showFrame && loaded ? ' is-hidden' : '')}>
          <Icon name={defaultFallbackIcon} size={16} />
          <span>{defaultFallbackLabel}</span>
        </span>
        {showFrame && src ? (
          <iframe
            className={'lp-dthumb-frame' + (loaded ? ' is-ready' : '')}
            src={src}
            data-board-peek={path}
            title={'Preview of ' + name}
            sandbox="allow-scripts allow-same-origin"
            loading="lazy"
            tabIndex={-1}
            aria-hidden="true"
            onLoad={() => setLoaded(true)}
            onError={() => setFailed(true)}
            style={{
              width: pageWidth,
              height: pageHeight,
              transform: `scale(${scale})`,
            }}
          />
        ) : null}
        <span className="lp-dthumb-shield" aria-hidden="true" />
      </>
    );
  } else {
    content = snippet ? (
      <div className="lp-dthumb-md">
        <div className="lp-dthumb-md-head">
          <b className="lp-dthumb-md-title">{snippet.title}</b>
          {snippet.status ? <span className="lp-dthumb-md-status">{snippet.status}</span> : null}
        </div>
        {snippet.heading ? <div className="lp-dthumb-md-h">{snippet.heading}</div> : null}
        {snippet.excerpt ? (
          <div className="lp-dthumb-md-body">
            <Markdown text={snippet.excerpt} />
          </div>
        ) : null}
      </div>
    ) : (
      <span className="lp-dthumb-fallback">
        <Icon name={defaultFallbackIcon} size={16} />
        <span>{loading ? 'Loading…' : defaultFallbackLabel}</span>
      </span>
    );
  }

  let zoomPortal: React.ReactNode = null;
  if (zoomOpen && typeof document !== 'undefined') {
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 900;
    const layout = computeMagnifierLayout({
      mode,
      viewportWidth: vw,
      viewportHeight: vh,
      rect: anchor.rect,
      cursorX: anchor.x,
      cursorY: anchor.y,
      pageWidth,
      pageHeight,
    });

    let zoomBody: React.ReactNode = null;
    if (mode === 'image' && src) {
      zoomBody = (
        <img
          className="lp-dthumb-zoom-img"
          src={src}
          alt={'Magnified preview of ' + name}
          decoding="async"
        />
      );
    } else if (mode === 'iframe-preview' && src) {
      const zoomScale = layout.width / pageWidth;
      zoomBody = (
        <>
          <iframe
            className="lp-dthumb-zoom-frame"
            src={src}
            title={'Magnified preview of ' + name}
            sandbox="allow-scripts allow-same-origin"
            tabIndex={-1}
            aria-hidden="true"
            style={{
              width: pageWidth,
              height: pageHeight,
              transform: `scale(${zoomScale})`,
            }}
          />
          <span className="lp-dthumb-shield" aria-hidden="true" />
        </>
      );
    } else if (mode === 'markdown-snippet' && zoomSnippet) {
      zoomBody = (
        <div className="lp-dthumb-zoom-md">
          <div className="lp-dthumb-md-head">
            <b className="lp-dthumb-zoom-title">{zoomSnippet.title}</b>
            {zoomSnippet.status ? <span className="lp-dthumb-md-status">{zoomSnippet.status}</span> : null}
          </div>
          {zoomSnippet.heading ? <div className="lp-dthumb-zoom-h">{zoomSnippet.heading}</div> : null}
          {zoomSnippet.excerpt ? (
            <div className="lp-dthumb-zoom-md-body">
              <Markdown text={zoomSnippet.excerpt} />
            </div>
          ) : null}
        </div>
      );
    }

    zoomPortal = createPortal(
      <div
        id={zoomId}
        role="tooltip"
        aria-label={'Magnified preview of ' + name}
        className="lp-dthumb-zoom"
        data-thumb-zoom={mode}
        data-thumb-zoom-path={path}
        style={{
          left: layout.left,
          top: layout.top,
          width: layout.width,
        }}
      >
        <div className="lp-dthumb-zoom-hd">
          <Icon name={defaultFallbackIcon} size={13} />
          <b className="lp-dthumb-zoom-name">{name}</b>
          <span className="lp-dthumb-zoom-ext">{defaultFallbackLabel}</span>
          <kbd className="sp-kbd lp-dthumb-zoom-kbd">Esc</kbd>
        </div>
        <div
          className={'lp-dthumb-zoom-bd' + (mode === 'markdown-snippet' ? ' is-md' : '')}
          style={mode === 'markdown-snippet' ? { maxHeight: layout.bodyHeight } : { height: layout.bodyHeight }}
        >
          {zoomBody}
        </div>
      </div>,
      document.body,
    );
  }

  const setHostRef = (el: HTMLElement | null) => {
    hostRef.current = el;
  };

  if (onOpen) {
    return (
      <>
        <button
          ref={setHostRef}
          type="button"
          className={baseClass}
          aria-label={label}
          aria-describedby={zoomOpen ? zoomId : undefined}
          data-thumb-mode={mode}
          data-asset-thumb={mode === 'image' ? path : undefined}
          data-does={does ?? `Opens ${path} read-only`}
          data-feature={feature}
          onClick={onOpen}
        >
          {content}
        </button>
        {zoomPortal}
      </>
    );
  }

  return (
    <>
      <div
        ref={setHostRef}
        className={baseClass}
        role="img"
        aria-label={label}
        aria-describedby={zoomOpen && !hasOuterControl ? zoomId : undefined}
        tabIndex={canMagnify && !hasOuterControl ? 0 : undefined}
        data-thumb-mode={mode}
      >
        {content}
      </div>
      {zoomPortal}
    </>
  );
}

/** Lazy-loaded real image thumbnail for visual assets (03 Design & shared cards). */
export function AssetThumb({
  path,
  src,
  magnify = true,
  onOpen,
}: {
  path: string;
  src: string | null;
  magnify?: boolean;
  onOpen: () => void;
}) {
  return (
    <Thumb
      mode="image"
      path={path}
      src={src}
      magnify={magnify}
      does={'Opens ' + path + ' read-only, from the folder itself'}
      feature="F628"
      onOpen={onOpen}
    />
  );
}

/** Visibility-gated, scaled, non-interactive HTML preview thumbnail for design boards/wireframes. */
export function BoardThumb({
  path,
  src,
  magnify = true,
  onOpen,
}: {
  path: string;
  src: string | null;
  magnify?: boolean;
  onOpen: () => void;
}) {
  return (
    <Thumb
      mode="iframe-preview"
      path={path}
      src={src}
      magnify={magnify}
      does={'Opens ' + path + ' on the infinite canvas board'}
      feature="F726"
      onOpen={onOpen}
    />
  );
}
