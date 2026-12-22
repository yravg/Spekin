// S58 Floating windows and their dock (F622, F623, F625). Board: docs/design/spekin-canvas/project/S58-screen-chip-windows.dc.html.
// Shift+Enter in Cmd/Ctrl+K opens a screen in a window over the current one. A window moves (drag the title), resizes
// (drag the corner), minimises to the dock, maximises, docks on the right and closes; its title carries the number and
// the star. One window per screen. The link carries the front window as r=<number>, so a reload reopens it.
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { dataMode, sampleData, SAMPLE_PROJECT_ID } from '../data/source';
import { Btn, IconBtn } from '../ui/Button';
import { FavStar } from './ScreenChip';
import { screenByNumber, screenPath, shortName, withScreenParam, type Screen } from './screens';
import { useWins, wins } from './win-store';
import { frontOf, layerOf, type Win } from './wins';

const projectInPath = (path: string) => /^\/p\/([^/]+)/.exec(path)?.[1] ?? null;
const inFrame = () => {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
};

/** Where a screen opens for this page: the live project in the path, else the demo project. */
function pathFor(s: Screen, path: string): string | null {
  const live = dataMode() === 'api';
  const here = projectInPath(path);
  const raw = here ? decodeURIComponent(here) : null;
  const project = !s.live && raw ? raw : raw && raw !== SAMPLE_PROJECT_ID ? raw : null;
  return screenPath(s, { live, project, demo: here === SAMPLE_PROJECT_ID });
}

/** The link without r=, to compare a screen's path with the page. */
const plain = (pathSearch: string) => {
  const [p, q = ''] = pathSearch.split('?');
  const sp = new URLSearchParams(q);
  sp.delete('r');
  const s = sp.toString();
  return p + (s ? '?' + s : '');
};

/** S36 in a window: the short usage view the board draws (sample data). Other screens show their page in a frame. */
function UsageBody({ onFull }: { onFull: () => void }) {
  const u = sampleData.USAGE;
  return (
    <div className="spk-win-body">
      <div className="spk-win-row">
        <span>Source</span>
        <b>{u.source}</b>
      </div>
      <div className="spk-win-row">
        <span>Used this month</span>
        <b>
          {u.used.toLocaleString('en-US')} of {u.cap.toLocaleString('en-US')} cr
        </b>
      </div>
      <div className="spk-win-meter" aria-hidden="true">
        <u style={{ width: Math.round((u.used / u.cap) * 100) + '%' }} />
      </div>
      <div className="spk-win-row">
        <span>Model for chat</span>
        <b>Sonnet 5.5</b>
      </div>
      <div className="spk-win-row">
        <span>Cap per job</span>
        <b>40 cr</b>
      </div>
      <Btn label="Open the full page" sm does="Opens S36 as a page in this tab (r=S36); the window closes" feature="F622" onClick={onFull} />
    </div>
  );
}

function FloatingWindow({ n, w, z, path }: { n: string; w: Win; z: number; path: string }) {
  const s = screenByNumber(n);
  const navigate = useNavigate();
  const drag = useRef<{ x: number; y: number; wx: number; wy: number; ww: number; wh: number; kind: 'move' | 'size' } | null>(null);
  const [sized, setSized] = useState(false);
  if (!s) return null;
  const to = pathFor(s, path);
  const summary = n === 'S36' && dataMode() !== 'api';
  const openFull = () => {
    wins.close(n);
    if (to) navigate(withScreenParam(to, n));
  };
  const start = (kind: 'move' | 'size') => (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0 || w.mode !== 'float') return;
    if (kind === 'move' && (e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, wx: w.x, wy: w.y, ww: w.w, wh: w.h, kind };
    wins.focus(n);
  };
  const onMove = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d) return;
    if (d.kind === 'move') wins.move(n, d.wx + e.clientX - d.x, d.wy + e.clientY - d.y);
    else {
      setSized(true);
      wins.resize(n, d.ww + e.clientX - d.x, d.wh + e.clientY - d.y);
    }
  };
  const end = () => {
    drag.current = null;
  };
  const style =
    w.mode === 'float'
      ? { left: w.x, top: w.y, width: w.w, height: summary && !sized ? undefined : w.h, zIndex: z }
      : { zIndex: z };
  const name = s.n + ' ' + shortName(s);
  return (
    <section
      className={'spk-win' + (w.mode === 'max' ? ' max' : w.mode === 'dock' ? ' docked' : '')}
      role="dialog"
      aria-label={name}
      data-feature="F622"
      data-win={n}
      data-mode={w.mode}
      style={style}
      onPointerDown={() => wins.focus(n)}
    >
      <header className="spk-win-h" data-does="Drag to move the window; drag an edge or corner to resize it" data-feature="F622" onPointerDown={start('move')} onPointerMove={onMove} onPointerUp={end} onPointerCancel={end}>
        <span className="sp-scr" data-screen-chip={n}>
          <b>{n}</b>
          {shortName(s)}
        </span>
        <FavStar n={n} name={shortName(s)} />
        <span className="sp-fill" />
        <div className="spk-win-ctl" data-feature="F623">
          <IconBtn icon="minus" label={'Minimise ' + name} sm does="Minimises the window to the dock at the bottom; the screen keeps its state" feature="F623" onClick={() => wins.minimise(n)} />
          <IconBtn icon="max" label={(w.mode === 'max' ? 'Restore ' : 'Maximise ') + name} sm pressed={w.mode === 'max'} does="Fills the work area; press again to restore the size and place" feature="F623" onClick={() => wins.toggleMax(n)} />
          <IconBtn icon="panelR" label={(w.mode === 'dock' ? 'Undock ' : 'Dock ') + name + (w.mode === 'dock' ? '' : ' on the right')} sm pressed={w.mode === 'dock'} does="Docks the window as a panel on the right of the work area; undock floats it again" feature="F623" onClick={() => wins.toggleDock(n)} />
          <IconBtn icon="x" label={'Close ' + name} sm does="Closes the window; the screen under it is unchanged" feature="F623" onClick={() => wins.close(n)} />
        </div>
      </header>
      {summary ? (
        <UsageBody onFull={openFull} />
      ) : to ? (
        <iframe className="spk-win-frame" title={name} src={withScreenParam(to, n)} />
      ) : (
        <div className="spk-win-body">
          <p>{s.name} cannot open here: it needs one of your own projects (live mode).</p>
        </div>
      )}
      {w.mode === 'float' ? <span className="spk-win-grip" aria-hidden="true" onPointerDown={start('size')} onPointerMove={onMove} onPointerUp={end} onPointerCancel={end} /> : null}
    </section>
  );
}

/** Mounted once in AppFrame: the open windows, the dock, and the r=<front window> link. */
export function FloatingWindows() {
  const st = useWins();
  const location = useLocation();
  const navigate = useNavigate();
  const path = location.pathname;
  const here = path + location.search;
  const front = frontOf(st);
  const pageR = useRef<string | null>(null);
  const restored = useRef(false);
  const top = !inFrame();

  // A reload (or a shared link) whose r= names a screen other than this page reopens it as the front window.
  useEffect(() => {
    if (!top || restored.current) return;
    restored.current = true;
    const r = new URLSearchParams(location.search).get('r');
    const s = screenByNumber(r);
    if (!s) return;
    const to = pathFor(s, path);
    if (to && plain(to) === plain(here)) return;
    // Closing the last window gives the link back to the page's own number (its chip), or no r= at all.
    pageR.current = document.querySelector<HTMLElement>('.sp-top [data-screen-chip]')?.dataset.screenChip ?? '';
    wins.open(s.n);
  }, [top, location.search, path, here]);

  // The link follows the front window; with none open it goes back to the page's own r=.
  useEffect(() => {
    if (!top) return;
    const sp = new URLSearchParams(location.search);
    const r = sp.get('r');
    if (front) {
      if (r === front) return;
      if (pageR.current === null) pageR.current = r ?? '';
      sp.set('r', front);
    } else {
      if (pageR.current === null) return;
      if (pageR.current) sp.set('r', pageR.current);
      else sp.delete('r');
      pageR.current = null;
    }
    const q = sp.toString();
    navigate(path + (q ? '?' + q : ''), { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [front, top]);

  if (!top) return null;
  const list = Object.entries(st.wins);
  const minimised = list.filter(([, w]) => w.mode === 'min');
  return (
    <>
      {list
        .filter(([, w]) => w.mode !== 'min')
        .map(([n, w]) => (
          <FloatingWindow key={n} n={n} w={w} z={layerOf(st, n)} path={path} />
        ))}
      {minimised.length ? (
        <div className="spk-dock" role="toolbar" aria-label="Minimised windows" data-feature="F625">
          {minimised.map(([n]) => {
            const s = screenByNumber(n);
            return (
              <button key={n} type="button" className="spk-dock-w" data-does="Restores the window to its last size and place" data-feature="F625" onClick={() => wins.restore(n)}>
                <b>{n}</b>
                {s ? shortName(s) : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </>
  );
}
