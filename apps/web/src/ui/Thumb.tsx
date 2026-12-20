// Shared content thumbnail component promoted out of stage-layout (Wave A):
// - image: lazy-loaded real image thumbnail with aspect-ratio preservation and icon+extension fallback.
// - iframe-preview: visibility-gated (IntersectionObserver, unmounts when off-screen), scaled,
//   sandboxed non-interactive HTML preview iframe with pointer-events shield.
// - markdown-snippet: structured markdown excerpt (title + first heading + status) rendered via ui/Markdown.
import { useEffect, useMemo, useRef, useState } from 'react';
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
  onOpen?: () => void;
}

const DEFAULT_PAGE_W = 1280;
const DEFAULT_PAGE_H = 800;
const DEFAULT_THUMB_W = 240;

/** Extract a concise title, first heading, status, and body excerpt from markdown text. */
export function extractMarkdownSnippet(text: string, fallbackTitle = 'Document'): MarkdownSnippet {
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

    if (excerptLines.length < 3) {
      excerptLines.push(line);
    }
  }

  const title = fmTitle || h1 || fallbackTitle;
  const heading = firstSubheading || (fmTitle && h1 && h1 !== fmTitle ? h1 : null);
  const rawExcerpt = excerptLines.join('\n');
  const excerpt = rawExcerpt.length > 220 ? rawExcerpt.slice(0, 217).trimEnd() + '…' : rawExcerpt;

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
  onOpen,
}: ThumbProps) {
  const hostRef = useRef<HTMLElement | null>(null);
  const [inView, setInView] = useState(() => typeof IntersectionObserver === 'undefined');
  const [thumbW, setThumbW] = useState(DEFAULT_THUMB_W);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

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
  const ext = path.split('.').pop()?.toUpperCase() || (mode === 'markdown-snippet' ? 'MD' : mode === 'iframe-preview' ? 'HTML' : 'IMG');
  const isCanvas = path.toLowerCase().endsWith('.dc.html');
  const defaultFallbackLabel =
    fallbackLabel ?? (mode === 'iframe-preview' ? (isCanvas ? 'Canvas board' : 'HTML wireframe') : ext);
  const defaultFallbackIcon: IconName =
    fallbackIcon ?? (mode === 'iframe-preview' ? 'frame' : mode === 'markdown-snippet' ? 'doc' : 'image');

  const snippet = useMemo(
    () => (mode === 'markdown-snippet' && markdown ? extractMarkdownSnippet(markdown, name) : null),
    [mode, markdown, name],
  );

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

  const setHostRef = (el: HTMLElement | null) => {
    hostRef.current = el;
  };

  if (onOpen) {
    return (
      <button
        ref={setHostRef}
        type="button"
        className={baseClass}
        aria-label={label}
        data-thumb-mode={mode}
        data-does={does ?? `Opens ${path} read-only`}
        data-feature={feature}
        onClick={onOpen}
      >
        {content}
      </button>
    );
  }

  return (
    <div
      ref={setHostRef}
      className={baseClass}
      role="img"
      aria-label={label}
      data-thumb-mode={mode}
    >
      {content}
    </div>
  );
}

/** Lazy-loaded real image thumbnail for visual assets (03 Design & shared cards). */
export function AssetThumb({
  path,
  src,
  onOpen,
}: {
  path: string;
  src: string | null;
  onOpen: () => void;
}) {
  return (
    <Thumb
      mode="image"
      path={path}
      src={src}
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
  onOpen,
}: {
  path: string;
  src: string | null;
  onOpen: () => void;
}) {
  return (
    <Thumb
      mode="iframe-preview"
      path={path}
      src={src}
      does={'Opens ' + path + ' on the infinite canvas board'}
      feature="F726"
      onOpen={onOpen}
    />
  );
}
