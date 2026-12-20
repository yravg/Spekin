// Command palette (yravg canvas board standard; Milestonium app/src/ui/Palette.jsx as the reference).
// Cmd+K (macOS) or Ctrl+K opens it from any page; Esc closes it and returns focus. It lists every screen by number,
// name and keywords (screens.ts), plus commands and projects. Opening a screen adds r=<number> to the link, so a
// reload or a shared link reopens it, and the tab title carries the number.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { Outlet, useLocation, useNavigate } from 'react-router';
import { useSession } from '../auth/scope';
import { liveProjects, type LiveProject } from '../data/live';
import { dataMode, SAMPLE_PROJECT_ID } from '../data/source';
import { SPEKIN_ALL_PROJECTS, SPEKIN_HOME } from '../home-path';
import { IntakeIcon } from '../projects/IntakeIcon';
import { Icon } from '../ui/Icon';
import { GROUP_LABEL, groupPalette, isPaletteKey, pushRecent, rankPalette, type PaletteEntry } from './palette-order';
import { useWins, wins } from './win-store';
import { FloatingWindows } from './FloatingWindows';
import { liveTarget, SCREENS, screenByNumber, screenNumber, screenPath, withScreenParam } from './screens';
import { DemoBadge, isDemoPath } from './DemoBadge';

const RECENT_KEY = 'spk.palette.recent';
const readList = (key: string): string[] => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
};
const writeList = (key: string, v: string[]) => {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    // Private mode or a full store: the palette still works, it only forgets.
  }
};

/** Sample S27 Projects home draws its own Cmd+K switcher (F128); it keeps the key there. */
const ownsKey = (live: boolean, path: string) => !live && ['/', '/projects', '/welcome'].includes(path);
const projectInPath = (path: string) => /^\/p\/([^/]+)/.exec(path)?.[1] ?? null;

interface Target {
  entry: PaletteEntry;
  to?: string;
  action?: () => void;
}

export function CommandPalette({ onClose, live, current }: { onClose: () => void; live: boolean; current: string }) {
  const navigate = useNavigate();
  const session = useSession();
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const favs = useWins().favs;
  const [recent, setRecent] = useState(() => readList(RECENT_KEY));
  const [mine, setMine] = useState<LiveProject[]>([]);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    input.current?.focus();
    if (!live) return;
    let on = true;
    liveProjects
      .list()
      .then((l) => on && setMine(l.live))
      .catch(() => undefined);
    return () => {
      on = false;
    };
  }, [live]);

  const here = projectInPath(current);
  const project = here && here !== SAMPLE_PROJECT_ID ? decodeURIComponent(here) : (mine[0]?.id ?? null);
  const demo = here === SAMPLE_PROJECT_ID;

  const targets = useMemo(() => {
    const t: Target[] = [];
    for (const s of SCREENS) {
      const to = screenPath(s, { live, project, demo });
      const as = liveTarget(s, { live, demo });
      if (to) t.push({ entry: { id: 'scr:' + s.n, kind: 'screen', n: s.n, label: s.name, kw: s.kw, fav: favs.includes(s.n), sub: s.live || as !== s ? 'your project' : undefined }, to: withScreenParam(to, as.n) });
    }
    t.push({ entry: { id: 'cmd:home', kind: 'command', label: 'Go to Projects home', kw: 'start home' }, to: SPEKIN_HOME });
    t.push({ entry: { id: 'cmd:all', kind: 'command', label: 'Show all projects', kw: 'list projects' }, to: SPEKIN_ALL_PROJECTS });
    t.push({ entry: { id: 'cmd:new', kind: 'command', label: 'New project', kw: 'create start idea' }, to: SPEKIN_HOME });
    t.push({ entry: { id: 'prj:' + SAMPLE_PROJECT_ID, kind: 'project', label: 'Meranti Yard', sub: 'Demo project', kw: 'demo sample' }, to: '/p/' + SAMPLE_PROJECT_ID + '/design' });
    for (const p of mine) t.push({ entry: { id: 'prj:' + p.id, kind: 'project', label: p.name, sub: p.idea || 'Your project' }, to: '/p/' + encodeURIComponent(p.id) + '/planning' });
    const usageAt = live && project ? '/p/' + encodeURIComponent(project) + '/usage' : '/p/' + SAMPLE_PROJECT_ID + '/usage?section=models';
    t.push({ entry: { id: 'set:usage', kind: 'setting', label: 'Models and usage', kw: 'settings models agents credits api key' }, to: usageAt });
    if (live) {
      t.push({ entry: { id: 'set:workspace', kind: 'setting', label: 'Workspace settings', kw: 'settings provider api key local endpoint handoff storage' }, to: '/settings' });
    }
    if (!session.local && session.signedIn) {
      t.push({
        entry: { id: 'cmd:sign-out', kind: 'command', label: 'Sign out', sub: session.email ?? 'End session on this device', kw: 'logout sign out signout exit account' },
        action: () => void session.signOut(),
      });
    }
    return t;
  }, [demo, favs, live, mine, project, session]);

  const exact = screenNumber(q);
  const exactId = exact && targets.some((t) => t.entry.id === 'scr:' + exact) ? 'scr:' + exact : null;
  const ranked = rankPalette(
    targets.map((t) => t.entry),
    exactId ? '' : q,
    recent,
    exactId,
  );
  const shown = exactId ? ranked.filter((e) => e.id === exactId) : ranked;
  const groups = groupPalette(shown, recent, exactId);
  const flat = groups.flatMap(([, es]) => es);
  const active = flat[Math.min(sel, flat.length - 1)];

  // Enter opens the page; Shift+Enter opens a screen in a Floating window over this one (S58, F622).
  const run = useCallback(
    (e: PaletteEntry | undefined, inWindow = false) => {
      const t = e && targets.find((x) => x.entry.id === e.id);
      if (!t) return;
      if (t.action) {
        onClose();
        t.action();
        return;
      }
      const next = pushRecent(recent, t.entry.id);
      setRecent(next);
      writeList(RECENT_KEY, next);
      onClose();
      if (inWindow && t.entry.kind === 'screen' && t.entry.n) wins.open(t.entry.n);
      else if (t.to) navigate(t.to);
    },
    [navigate, onClose, recent, targets],
  );
  const star = (n: string) => wins.toggleFav(n);

  const onKey = (e: ReactKeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const d = e.key === 'ArrowDown' ? 1 : -1;
      setSel((s) => (flat.length ? (Math.min(s, flat.length - 1) + d + flat.length) % flat.length : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      run(active, e.shiftKey);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  let i = -1;
  return (
    <div className="spk-pal-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="spk-pal" role="dialog" aria-modal="true" aria-label="Command palette" data-screen="PALETTE">
        <div className="int-pq">
          <IntakeIcon name="search" size={18} />
          <input
            ref={input}
            className="spk-pal-in"
            role="combobox"
            aria-expanded="true"
            aria-controls="spk-pal-list"
            aria-activedescendant={active ? 'spk-pi-' + flat.indexOf(active) : undefined}
            aria-label="Find a screen by number, name or keyword, a command or a project"
            placeholder="Type a screen number (S05), a name or a keyword"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setSel(0);
            }}
            onKeyDown={onKey}
          />
          <span className="sp-fill" />
          <span className="int-k">esc</span>
        </div>
        <div className="spk-pal-list" id="spk-pal-list" role="listbox" aria-label="Results">
          {groups.length === 0 ? <p className="spk-pal-none">Nothing matches. Try a screen number such as S05, or a word such as pitch.</p> : null}
          {groups.map(([g, es]) => (
            <div key={g} role="group" aria-label={GROUP_LABEL[g]}>
              <div className="int-pg">{GROUP_LABEL[g]}</div>
              {es.map((e) => {
                i += 1;
                const idx = i;
                return (
                  <div key={e.id} className="spk-pal-row">
                    <button
                      type="button"
                      id={'spk-pi-' + idx}
                      role="option"
                      aria-selected={active === e}
                      className={'int-pr spk-pal-pr' + (active === e ? ' sel' : '')}
                      data-does={'Opens ' + (e.n ? e.n + ' ' : '') + e.label + '; Enter does the same on the highlighted row'}
                      onMouseMove={() => setSel(idx)}
                      onClick={(ev) => run(e, ev.shiftKey)}
                    >
                      <span className="spk-pal-n">{e.n ?? ''}</span>
                      <span className="t">
                        {e.label}
                        {e.sub ? <small>{e.sub}</small> : null}
                      </span>
                    </button>
                    {e.kind === 'screen' && e.n ? (
                      <button
                        type="button"
                        className={'spk-pal-star' + (e.fav ? ' on' : '')}
                        aria-pressed={!!e.fav}
                        aria-label={(e.fav ? 'Remove ' : 'Add ') + e.n + ' ' + (e.fav ? 'from' : 'to') + ' favourites'}
                        data-does="Stars the screen: starred screens show first under Favourites"
                        onClick={() => star(e.n!)}
                      >
                        <Icon name="star" size={14} />
                      </button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        <div className="spk-pal-foot">
          <span>
            <span className="int-k">↑↓</span> move
          </span>
          <span>
            <span className="int-k">↵</span> open
          </span>
          <span>
            <span className="int-k">⇧↵</span> open in a window
          </span>
          <span>
            <span className="int-k">esc</span> close
          </span>
        </div>
      </div>
    </div>
  );
}

/** The root of every route: holds the Cmd/Ctrl+K palette and the r=<number> link. */
/** Opens the Cmd/Ctrl+K palette from a control (the live S35 header's project button). */
export const PALETTE_EVENT = 'spk-open-palette';
export function openPalette() {
  window.dispatchEvent(new Event(PALETTE_EVENT));
}

export function AppFrame() {
  const live = dataMode() === 'api';
  const location = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const back = useRef<HTMLElement | null>(null);
  const path = location.pathname;
  const pathNow = useRef(path);
  pathNow.current = path;

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!isPaletteKey(e) || e.defaultPrevented || ownsKey(live, pathNow.current)) return;
      e.preventDefault();
      setOpen((o) => {
        if (!o) back.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        return !o;
      });
    }
    function onAsk() {
      back.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setOpen(true);
    }
    window.addEventListener('keydown', onKey);
    window.addEventListener(PALETTE_EVENT, onAsk);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener(PALETTE_EVENT, onAsk);
    };
  }, [live]);

  // r=<number>: the tab title names the screen, and a link that is only "?r=S05" opens the screen's page.
  const r = new URLSearchParams(location.search).get('r');
  // Only the first page of a visit follows a bare "/?r=S05" to the screen; later r= changes come from the front window.
  const first = useRef(location.key);
  useEffect(() => {
    const s = screenByNumber(r);
    if (!s) return;
    document.title = s.n + ' ' + s.name + ' · Spekin';
    const to = screenPath(s, { live, project: projectInPath(path) });
    if (to && first.current === location.key && (path === '/' || path === SPEKIN_HOME) && to.split('?')[0] !== path) navigate(withScreenParam(to, s.n), { replace: true });
    return () => {
      document.title = 'Spekin';
    };
  }, [r, path, live, navigate, location.key]);

  // The palette and windows sit inside the project window (.sp-app), as the S58 board draws them; elsewhere on the body.
  const [host, setHost] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const el = document.querySelector<HTMLElement>('.sp-app');
    setHost((h) => (h === el ? h : el));
  });

  const close = useCallback(() => {
    setOpen(false);
    const el = back.current;
    back.current = null;
    if (el && el.isConnected) requestAnimationFrame(() => el.focus());
  }, []);

  return (
    <>
      <Outlet />
      {live && isDemoPath(path) ? <DemoBadge /> : null}
      {createPortal(
        <>
          <FloatingWindows />
          {open ? <CommandPalette onClose={close} live={live} current={path} /> : null}
        </>,
        host ?? document.body,
      )}
    </>
  );
}
