// S58 screen chip and Favourite star (F619, F620, F624). Board: docs/design/spekin-canvas/project/S58-screen-chip-windows.dc.html.
// The chip shows the screen's permanent number only; its name is in the tooltip and the tab title. Clicking it copies
// the screen's link with r=<number>. The star adds or removes the screen from Favourites (shared with Cmd/Ctrl+K).
import { useEffect, useState } from 'react';
import { Icon } from '../ui/Icon';
import { screenByNumber, withScreenParam } from './screens';
import { useWins, wins } from './win-store';

/** Copies text; plain-HTTP origins (the Tailscale link) have no Clipboard API, so a textarea copy is the fallback. */
export function copyText(text: string): void {
  if (window.isSecureContext && navigator.clipboard?.writeText) {
    void navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
    return;
  }
  fallbackCopy(text);
}
function fallbackCopy(text: string) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand('copy');
  } catch {
    // Nothing more to try; the link is still in the address bar.
  }
  ta.remove();
}

export function FavStar({ n, name }: { n: string; name: string }) {
  const on = useWins().favs.includes(n);
  return (
    <button
      type="button"
      className={'sp-star' + (on ? ' on' : '')}
      aria-pressed={on}
      aria-label={(on ? 'Remove ' : 'Add ') + n + ' ' + name + (on ? ' from' : ' to') + ' favourites'}
      data-does={on ? 'Unstars this screen: it leaves Favourites in Cmd/Ctrl+K' : 'Stars this screen: it shows first under Favourites in Cmd/Ctrl+K'}
      data-feature="F620"
      onClick={() => wins.toggleFav(n)}
    >
      <Icon name="star" size={14} />
    </button>
  );
}

export function ScreenChip({ n }: { n: string }) {
  const s = screenByNumber(n);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!s) return;
    const before = document.title;
    document.title = s.n + ' ' + s.name + ' · Spekin';
    return () => {
      document.title = before;
    };
  }, [s]);
  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(t);
  }, [copied]);
  if (!s) return null;
  const link = () => window.location.origin + withScreenParam(window.location.pathname + window.location.search, s.n);
  return (
    <span className="sp-scrg" data-feature="F619">
      <button
        type="button"
        className="sp-scr"
        data-feature="F624"
        data-screen-chip={s.n}
        title={s.n + ' ' + s.name + '. Click to copy the link (r=' + s.n + ')'}
        aria-label={copied ? 'Link to ' + s.n + ' copied' : 'Screen ' + s.n + ' ' + s.name + ': copy its link'}
        data-does={"Copies this screen's link with r=" + s.n + '; opening it, or a reload, shows this screen'}
        data-copied={copied || undefined}
        onClick={() => {
          copyText(link());
          setCopied(true);
        }}
      >
        <b>{s.n}</b>
      </button>
      <FavStar n={s.n} name={s.name} />
    </span>
  );
}
