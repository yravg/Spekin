import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import type { FileContentView, OutgoingCommit } from '@spekin/contracts';
import { linkedProjectSource, viewTones, type LinkedProjectSource, type LinkedProjectView, type RailData } from '../data/linked-project';
import { SPEKIN_ALL_PROJECTS } from '../home-path';
import { NavMark } from '../shell/NavMark';
import { Icon, type IconName } from '../ui/Icon';
import { Pill } from '../ui/Pill';
import { copyText, ScreenChip } from '../workspace/ScreenChip';
import {
  allLinkedFiles,
  LinkedBuildStageView,
  LinkedDesignView,
  LinkedFilesExplorer,
  LinkedFileViewer,
  LinkedPlanningView,
  LinkedSpecView,
} from './LinkedStageViews';
import { cleanFiles, plural, STAGES_META, stageShortStatus } from './linked-helpers';
import { OPill, OrganiseView, type OrganiseStatus } from '../organise/OrganiseView';
import { organiseSource } from '../organise/organise-source';

// S59 Linked project (Item 71, 13 Dec 2026; board docs/design/spekin-canvas/project/S59-linked-project.dc.html):
// opens in the full 8-stage Spekin project workspace shell (TopBar with ScreenChip + FavStar + Cmd/Ctrl+K,
// 01 Planning -> 08 Deployment StageBar, left workspace rail, structured stage views, Readiness Inspector),
// backed by the linked folder's real files read in place. Route /l/:link, ?stage=, ?tab= and ?file=.

const SITE: Record<string, [string, string]> = {
  up: ['ok', 'Up'],
  slow: ['warn', 'Slow'],
  down: ['bad', 'Down'],
  not_set: ['mute', 'Not set'],
};

const day = (ms: number) =>
  new Date(ms).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

const said = (error: unknown) => (error instanceof Error ? error.message : String(error));

function openPalette() {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true, cancelable: true }));
}

function Btn(props: {
  label: string;
  icon?: IconName;
  cls?: 'ink' | 'ghost' | 'plain';
  sm?: boolean;
  does?: string;
  f?: string;
  later?: string;
  disabled?: boolean;
  onClick?: () => void;
}) {
  const { label, icon, cls = 'ghost', sm, does, f, later, disabled, onClick } = props;
  const className = 'sp-btn ' + cls + (sm ? ' sm' : '');
  if (later) {
    return (
      <button type="button" className={className} data-later={later} disabled title={'Later: ' + later}>
        {icon ? <Icon name={icon} size={14} /> : null}
        {label}
      </button>
    );
  }
  return (
    <button type="button" className={className} data-does={does} data-feature={f} disabled={disabled} onClick={onClick}>
      {icon ? <Icon name={icon} size={14} /> : null}
      {label}
    </button>
  );
}

function readyLine(v: LinkedProjectView): string {
  const latest = v.releases[0];
  const site = ['up', 'slow', 'down'].includes(v.site.status) ? ', site ' + v.site.status : '';
  return (v.stages.find((s) => s.id === v.currentStage)?.name ?? v.currentStage) + ': ' + (latest ? 'released ' + latest.tag : 'no release yet') + site;
}

function primaryTabMeta(stageId: string): { label: string; icon: IconName } {
  if (stageId === 'planning') return { label: 'Overview', icon: 'doc' };
  if (stageId === 'spec') return { label: 'Spec', icon: 'doc' };
  if (stageId === 'design') return { label: 'Boards & Assets', icon: 'frame' };
  if (stageId === 'deploy') return { label: 'Deployment', icon: 'globe' };
  return { label: 'Overview', icon: 'grid' };
}

export function LinkedProjectScreen({ source: given }: { source?: LinkedProjectSource }) {
  const source = useMemo(() => given ?? linkedProjectSource(), [given]);
  // S64 Codebase organiser: its own module and source; the shell only hosts the tab.
  const organise = useMemo(() => organiseSource(), []);
  const [orgStatus, setOrgStatus] = useState<OrganiseStatus | null>(null);
  const { link = '' } = useParams();
  const [search, setSearch] = useSearchParams();
  const navigate = useNavigate();
  const [view, setView] = useState<LinkedProjectView | null | undefined>(undefined);
  const [rail, setRail] = useState<RailData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<FileContentView | null>(null);
  const [push, setPush] = useState<OutgoingCommit[] | null>(null);
  const [pushNote, setPushNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  const [writing, setWriting] = useState<string | null>(null);
  const [committing, setCommitting] = useState<string | null>(null);
  const [statusMenu, setStatusMenu] = useState(false);
  const [relinking, setRelinking] = useState<string | null>(null);
  const [readinessOpen, setReadinessOpen] = useState(true);
  const [inspTab, setInspTab] = useState<'Overview' | 'Files'>('Overview');
  const [filesFilter, setFilesFilter] = useState('');

  const read = useCallback(async () => {
    try {
      setView(await source.open(link));
      setError(null);
    } catch (e) {
      setError(said(e));
      setView(null);
    }
  }, [source, link]);

  useEffect(() => {
    setView(undefined);
    setWriting(null);
    setFilesFilter('');
    void read();
    void source.rail().then(setRail, () => setRail({ projects: 0, recent: [], deleted: 0 }));
  }, [read, source]);

  const stage = search.get('stage') ?? view?.currentStage ?? 'planning';
  const tabParam = search.get('tab');
  const activeTab: 'overview' | 'files' | 'organise' = tabParam === 'files' ? 'files' : tabParam === 'organise' ? 'organise' : 'overview';
  const filePath = search.get('file');

  const go = useCallback(
    (next: { stage?: string; tab?: 'overview' | 'files' | 'organise'; file?: string | null }) => {
      const p = new URLSearchParams(search);
      if (next.stage !== undefined) {
        p.set('stage', next.stage);
        p.delete('tab');
        p.delete('file');
      }
      if (next.tab !== undefined) {
        if (next.tab === 'overview') p.delete('tab');
        else p.set('tab', next.tab);
        p.delete('file');
      }
      if (next.file === null) p.delete('file');
      else if (next.file) p.set('file', next.file);
      setSearch(p);
    },
    [search, setSearch],
  );

  // The file named in ?file=, read from the linked folder.
  useEffect(() => {
    if (!view?.present || !filePath) {
      setFile(null);
      return;
    }
    let live = true;
    source.content(view.id, filePath).then(
      (f) => live && setFile(f),
      (e) =>
        live &&
        setFile({
          path: filePath,
          content: 'Could not read the file: ' + said(e),
          truncated: false,
          binary: true,
        }),
    );
    return () => {
      live = false;
    };
  }, [source, view?.id, view?.present, filePath]);

  // The Deployment view checks the live site when it opens (D-1).
  useEffect(() => {
    if (!view?.present || stage !== 'deploy' || !view.site.url) return;
    let live = true;
    source.check(view.id).then(
      () => live && void source.open(view.id).then((v) => live && v && setView(v)),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [source, view?.id, view?.present, view?.site.url, stage]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (push) setPush(null);
      else if (relinking !== null) setRelinking(null);
      else if (statusMenu) setStatusMenu(false);
      else if (filePath) go({ file: null });
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [push, relinking, statusMenu, filePath, go]);

  const openRail = (id: string, isLink: boolean) =>
    isLink ? navigate('/l/' + encodeURIComponent(id)) : navigate('/p/' + encodeURIComponent(id) + '/planning');

  const act = async (run: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    setNote(null);
    try {
      await run();
      if (done) setNote({ tone: 'ok', text: done });
      await read();
    } catch (e) {
      setNote({ tone: 'bad', text: said(e) });
    } finally {
      setBusy(false);
    }
  };

  const doUnlink = (id: string) => {
    setBusy(true);
    source.unlink(id).then(
      () => navigate(SPEKIN_ALL_PROJECTS),
      (e) => {
        setBusy(false);
        setNote({ tone: 'bad', text: said(e) });
      },
    );
  };

  if (view === undefined) {
    return (
      <div className="ap-root" data-screen="S59" data-linked-project="loading">
        <div className="sp-app" data-screen="S59">
          <header className="sp-top">
            <NavMark feature="F103" />
            <div className="ap-grp" data-feature="F626">
              <button type="button" className="sp-proj" data-does="Opens the quick project switcher (Cmd/Ctrl+K)" data-feature="F103" onClick={openPalette}>
                <b>{link}</b>
                <span>/</span>
                <span>linked</span>
                <kbd className="sp-kbd">⌘K</kbd>
              </button>
              <ScreenChip n="S59" />
            </div>
            <span className="sp-fill" />
          </header>
          <div className="sp-body">
            <section className="sp-main" aria-label="Linked project" aria-busy="true" />
          </div>
        </div>
      </div>
    );
  }

  if (view === null) {
    return (
      <div className="ap-root" data-screen="S59" data-linked-project="missing">
        <div className="sp-app" data-screen="S59">
          <header className="sp-top">
            <NavMark feature="F103" />
            <div className="ap-grp" data-feature="F626">
              <button type="button" className="sp-proj" data-does="Opens the quick project switcher (Cmd/Ctrl+K)" data-feature="F103" onClick={openPalette}>
                <b>{link}</b>
                <span>/</span>
                <span>linked</span>
                <kbd className="sp-kbd">⌘K</kbd>
              </button>
              <ScreenChip n="S59" />
            </div>
            <span className="sp-fill" />
          </header>
          <div className="sp-body">
            <section className="sp-main" aria-label="Linked project">
              <div className="sp-work">
                <div className="lp-work">
                  <p className="lp-empty">{error ? 'The linked folder could not be read: ' + error : 'No folder is linked under “' + link + '”.'}</p>
                  <div>
                    <Btn label="Projects" does="Goes back to All projects" f="F626" onClick={() => navigate(SPEKIN_ALL_PROJECTS)} />
                  </div>
                </div>
              </div>
            </section>
          </div>
        </div>
      </div>
    );
  }

  const v = view;
  const gone = !v.present;
  const tones = viewTones(v);
  const ready = tones.filter((t) => t === 'ok').length;
  const open = v.stages.find((s) => s.id === stage) ?? v.stages[0]!;
  const stageFiles = gone ? [] : cleanFiles(open.files);
  const allFiles = gone ? [] : allLinkedFiles(v);
  const [siteTone, siteWord] = SITE[v.site.status] ?? ['mute', v.site.status];
  const headPill = (v.stages.find((s) => s.id === v.currentStage)?.name ?? v.currentStage) + (v.site.status === 'up' ? ' · live' : '');
  const primaryTab = primaryTabMeta(open.id);
  const organising = activeTab === 'organise' && !filePath && !gone;
  const screenNo = organising ? 'S64' : 'S59';
  const openPush = () => {
    setPushNote(null);
    void source.outgoing(v.id).then(setPush, (e) => setNote({ tone: 'bad', text: said(e) }));
  };
  const gitSummary = v.git
    ? v.git.branch + ' · ' + v.git.dirty + ' uncommitted' + (v.git.ahead ? ' · ' + v.git.ahead + ' ahead' : '')
    : 'No git';
  const totalTasks = v.tasks.reduce((acc, t) => acc + t.items.length, 0);
  const doneTasks = v.tasks.reduce((acc, t) => acc + t.items.filter((i) => i.done).length, 0);

  const onStageKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const next = (idx + (e.key === 'ArrowRight' ? 1 : -1) + STAGES_META.length) % STAGES_META.length;
    const target = e.currentTarget.closest('ol')?.querySelectorAll<HTMLButtonElement>('button.sp-stage')[next];
    target?.focus();
  };

  const banner = note ? (
    <div className={'sp-banner ' + (note.tone === 'ok' ? 'ok' : 'bad') + ' ap-link-msg'} role={note.tone === 'ok' ? 'status' : 'alert'} data-lp-hint="">
      <p>{note.text}</p>
    </div>
  ) : null;

  // ---- Deployment: status summary, then releases newest first (D-6) ----
  const latest = v.releases[0];
  const kv = (k: string, val: React.ReactNode, sub?: React.ReactNode) => (
    <div className="lp-kv">
      <span>{k}</span>
      <b>{val}</b>
      {sub ? <em>{sub}</em> : null}
    </div>
  );
  const ahead = v.git?.ahead ?? 0;
  const deploySummary = (
    <div className="lp-sum" data-feature="F632">
      {kv(
        'Live site',
        <>
          <span className={'pill ' + siteTone}>{siteWord}</span>
          {['up', 'slow'].includes(v.site.status) && v.site.responseMs ? ' ' + v.site.responseMs + ' ms' : null}
        </>,
        v.site.url ? (
          <>
            <a href={v.site.url} target="_blank" rel="noreferrer" data-does="Opens the live site in a new tab" data-feature="F632">
              {v.site.url.replace(/^https?:\/\//, '')}
            </a>
            {v.site.checked ? ' · checked ' + day(v.site.checked) : ' · not checked yet'}
            {v.site.overridden ? ' · set by you' : ''}
          </>
        ) : (
          'No site address in the folder'
        ),
      )}
      {kv(
        'Latest release',
        latest ? latest.tag : 'None yet',
        latest ? day(latest.date) + ' · ' + latest.commit : 'a version tag (v1.2 or v1.2.3) is a release',
      )}
      {kv('Last push', v.lastPush ? day(v.lastPush) : 'Never', v.git?.upstream ? 'newest commit on ' + v.git.upstream : 'no upstream branch')}
      {kv(
        'Uncommitted',
        v.git ? plural(v.git.dirty, 'file') : 'No git',
        v.git ? v.git.branch + ' · ' + (ahead ? plural(ahead, 'commit') + ' not pushed' : 'nothing waiting to push') : 'Commit and Push stay off',
      )}
      <div className="lp-sumacts">
        <Btn
          label="Check now"
          sm
          icon="globe"
          does="Checks the live site once (POST live/check, 10 s): up, slow or down"
          f="F632"
          disabled={busy || !v.site.url}
          onClick={() => void act(() => source.check(v.id))}
        />
        <span style={{ position: 'relative', display: 'inline-flex' }}>
          <Btn
            label="Set status…"
            sm
            does="Sets the site status by hand; it shows as an override until cleared (PUT live/override)"
            f="F632"
            onClick={() => setStatusMenu((x) => !x)}
          />
          {statusMenu ? (
            <span className="ap-menu ap-live-menu" role="menu" aria-label="Set the site status" data-feature="F632">
              {(['up', 'slow', 'down'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  role="menuitem"
                  className="ap-menu-it"
                  data-does={'Sets the site status to ' + SITE[s]![1] + ' by hand'}
                  data-feature="F632"
                  onClick={() => {
                    setStatusMenu(false);
                    void act(() => source.override(v.id, s));
                  }}
                >
                  {SITE[s]![1]}
                </button>
              ))}
              <button
                type="button"
                role="menuitem"
                className="ap-menu-it"
                data-does="Clears the status set by hand; the last check shows again"
                data-feature="F632"
                onClick={() => {
                  setStatusMenu(false);
                  void act(() => source.override(v.id, null));
                }}
              >
                Clear
              </button>
            </span>
          ) : null}
        </span>
        <Btn
          label="Commit…"
          sm
          does="Commits every change in the folder with your message (git add -A, git commit)"
          f="F634"
          disabled={!v.git}
          onClick={() => setCommitting('')}
        />
        <Btn
          label="Push"
          sm
          cls="ink"
          does="Asks you first, then pushes main to its own upstream; never forced"
          f="F634"
          disabled={!v.git || !ahead}
          onClick={() => {
            setPushNote(null);
            void source.outgoing(v.id).then(setPush, (e) => setNote({ tone: 'bad', text: said(e) }));
          }}
        />
      </div>
      {committing !== null ? (
        <form
          className="lp-commit"
          onSubmit={(e) => {
            e.preventDefault();
            if (committing.trim())
              void act(async () => {
                const r = await source.commit(v.id, committing.trim());
                if (!r.ok) throw new Error(r.output || 'git commit failed');
              }, 'Committed.').then(() => setCommitting(null));
          }}
        >
          <input
            className="ap-live-idea"
            aria-label="Commit message"
            placeholder="What changed"
            value={committing}
            autoFocus
            onChange={(e) => setCommitting(e.target.value)}
          />
          <Btn label="Cancel" sm cls="plain" does="Closes without committing" f="F634" onClick={() => setCommitting(null)} />
          <button type="submit" className="sp-btn ink sm" disabled={busy || !committing.trim()} data-does="Commits with this message" data-feature="F634">
            Commit
          </button>
        </form>
      ) : null}
    </div>
  );

  const deployReleases = (
    <div className="lp-card" data-feature="F633">
      <div className="lp-sh">
        <b>Releases</b>
        <span>version tags, newest first; a release moves the project into Deployment</span>
      </div>
      {v.releases.length ? (
        <ol className="lp-rel">
          {v.releases.map((r, i) => (
            <li key={r.tag} className={i === 0 ? 'latest' : undefined}>
              <b>{r.tag}</b>
              <span>{r.notes}</span>
              <em>
                {day(r.date)} · {r.commit}
              </em>
            </li>
          ))}
        </ol>
      ) : (
        <p className="lp-empty">No releases yet. A version tag (v1.2 or v1.2.3) is a release.</p>
      )}
    </div>
  );

  const branch = v.git?.branch ?? '';
  const upstream = v.git?.upstream || 'its upstream';
  const pushDialog = push ? (
    <>
      <div className="int-scrim" onClick={() => setPush(null)} />
      <div className="int-mod lp-push" role="dialog" aria-label="Push to origin">
        <div className="int-mh">
          <b>Push to origin?</b>
          <span className="sp-fill" />
          <button type="button" className="sp-ibtn sm" aria-label="Close" data-does="Closes without pushing" data-feature="F634" onClick={() => setPush(null)}>
            <Icon name="x" size={16} />
          </button>
        </div>
        <div className="int-mb">
          <p>
            Pushes <b>{branch}</b> to <b>{upstream}</b>: {plural(ahead, 'commit')}. Never forced; a branch without an upstream is not pushed.
          </p>
          <ul role="list" className="lp-commits">
            {push.map((c) => (
              <li key={c.hash}>
                <code>{c.hash}</code>
                {c.subject}
              </li>
            ))}
          </ul>
          {v.git?.dirty ? (
            <p className="lp-hint">{plural(v.git.dirty, 'uncommitted file')} stay on this computer. Commit them first if they should go too.</p>
          ) : null}
          {pushNote ? (
            <div className="sp-banner bad ap-link-msg" role="alert">
              <p>{pushNote}</p>
            </div>
          ) : null}
        </div>
        <div className="int-mf">
          <span className="sp-fill" />
          <Btn label="Cancel" cls="plain" does="Closes without pushing" f="F634" onClick={() => setPush(null)} />
          <Btn
            label={'Push ' + plural(ahead, 'commit')}
            cls="ink"
            does="Pushes main to origin/main (POST git/push with the branch and count shown here)"
            f="F634"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              source.push(v.id, branch, ahead).then(
                (r) => {
                  setBusy(false);
                  if (!r.ok) return setPushNote(r.output || 'git push failed');
                  setPush(null);
                  setNote({
                    tone: 'ok',
                    text: 'Pushed ' + plural(ahead, 'commit') + ' to ' + upstream + '.',
                  });
                  void read();
                },
                (e) => {
                  setBusy(false);
                  setPushNote(said(e));
                },
              );
            }}
          />
        </div>
      </div>
    </>
  ) : null;

  const relinkDialog =
    relinking !== null ? (
      <>
        <div className="int-scrim" onClick={() => setRelinking(null)} />
        <div className="int-mod lp-push" role="dialog" aria-label="Relink">
          <div className="int-mh">
            <b>Relink {v.name}</b>
            <span className="sp-fill" />
          </div>
          <form
            className="int-mb"
            onSubmit={(e) => {
              e.preventDefault();
              const at = relinking.trim();
              if (at) void act(() => source.relink(v.id, at), 'Relinked.').then(() => setRelinking(null));
            }}
          >
            <label className="int-fl">
              <span className="lb">Folder where the project is now</span>
              <span className="int-fi">
                <input
                  className="ap-live-idea"
                  aria-label="Folder where the project is now"
                  value={relinking}
                  autoFocus
                  onChange={(e) => setRelinking(e.target.value)}
                />
              </span>
            </label>
            <p className="lp-hint">Only a folder of the same repository is accepted. Nothing searches for it by itself.</p>
            <button type="submit" hidden data-does="Lets Enter press Relink" data-feature="F635" />
          </form>
          <div className="int-mf">
            <span className="sp-fill" />
            <Btn label="Cancel" cls="plain" does="Closes without relinking" f="F635" onClick={() => setRelinking(null)} />
            <Btn
              label="Relink"
              cls="ink"
              does="Points the link at this folder (POST relink)"
              f="F635"
              disabled={busy || !relinking.trim()}
              onClick={() => void act(() => source.relink(v.id, relinking.trim()), 'Relinked.').then(() => setRelinking(null))}
            />
          </div>
        </div>
      </>
    ) : null;

  const showFiles = (filter = '') => {
    setFilesFilter(filter);
    go({ tab: 'files' });
  };

  let stageBody: React.ReactNode;
  if (gone) {
    stageBody = (
      <>
        <div className="sp-banner bad lp-gone" role="alert" data-feature="F635">
          <span className="ib">
            <Icon name="alert" size={16} />
          </span>
          <p>
            <b>Folder not found.</b> <code>{v.path}</code> is not there any more. Relink points this project at the folder where it is now; its stages, words and
            history stay.
          </p>
          <Btn
            label="Relink…"
            sm
            cls="ink"
            does="Asks for the folder where the project is now (Choose in Finder or a path) and relinks it; only the same repository is accepted"
            f="F635"
            onClick={() => setRelinking('')}
          />
          <Btn
            label="Unlink"
            sm
            does="Removes the link record; the folder, wherever it is, is not touched"
            f="F635"
            disabled={busy}
            onClick={() => doUnlink(v.id)}
          />
        </div>
        <p className="lp-empty">The stages, files and Deployment view come back once the folder is found.</p>
      </>
    );
  } else if (filePath) {
    stageBody = (
      <LinkedFileViewer
        filePath={filePath}
        file={file}
        onClose={() => go({ file: null })}
      />
    );
  } else if (activeTab === 'files') {
    stageBody = (
      <LinkedFilesExplorer
        view={v}
        stageId={open.id}
        initialFolder={filesFilter}
        selectedFile={filePath}
        busy={busy}
        onRefresh={() => void act(() => source.refresh(v.path), 'Read again.')}
        onOpenFile={(f) => go({ file: f })}
      />
    );
  } else if (open.id === 'planning') {
    stageBody = (
      <LinkedPlanningView
        view={v}
        files={stageFiles}
        source={source}
        onOpenFile={(f) => go({ file: f })}
        onShowFiles={showFiles}
      />
    );
  } else if (open.id === 'spec') {
    stageBody = (
      <LinkedSpecView
        view={v}
        files={stageFiles}
        source={source}
        onOpenFile={(f) => go({ file: f })}
        onShowFiles={() => showFiles('')}
      />
    );
  } else if (open.id === 'design') {
    stageBody = <LinkedDesignView files={stageFiles} allFiles={allFiles} onOpenFile={(f) => go({ file: f })} />;
  } else if (open.id === 'deploy') {
    stageBody = (
      <>
        <div className="lp-shd">
          <div className="lp-shd-t">
            <div className="lp-shd-row">
              <h1>08 Deployment</h1>
              <Pill tone={v.site.status === 'up' ? 'ok' : 'mute'} label={headPill} />
            </div>
            <p>The live site is checked when this tab opens. Status summary first, then release tags newest first.</p>
          </div>
        </div>
        <div className="lp-dep">
          {deploySummary}
          {deployReleases}
        </div>
      </>
    );
  } else {
    stageBody = (
      <LinkedBuildStageView
        view={v}
        stageId={open.id}
        stageName={open.name}
        files={stageFiles}
        onOpenFile={(f) => go({ file: f })}
        onShowFiles={showFiles}
      />
    );
  }

  return (
    <div className="ap-root" data-screen={screenNo} data-linked-project="ready">
      <div className="sp-app" data-screen={screenNo}>
        <header className="sp-top">
          <NavMark feature="F103" />
          <div className="ap-grp" data-feature="F626">
            <button
              type="button"
              className="sp-proj"
              data-does="Opens the quick project switcher (Cmd/Ctrl+K), most recent first"
              data-feature="F103"
              onClick={openPalette}
            >
              <b>{v.name}</b>
              <span>/</span>
              <span>linked</span>
              <kbd className="sp-kbd">⌘K</kbd>
            </button>
            <ScreenChip n={screenNo} />
            <span className="sp-sep" />
            <button
              type="button"
              className="sp-chip lp-path-chip"
              title={v.path + ' — click to copy'}
              data-does="Copies the linked folder path"
              data-feature="F626"
              onClick={() => {
                copyText(v.path);
                setNote({ tone: 'ok', text: 'Path copied.' });
              }}
            >
              <Icon name="link" size={12} />
              <code>{v.path}</code>
            </button>
            {gone ? <Pill tone="bad" label="Folder not found" /> : <span className="sp-chip lp-git-chip">{organising && orgStatus ? orgStatus.git : gitSummary}</span>}
          </div>
          <span className="sp-fill" />
          {gone ? (
            <Btn label="Refresh" sm icon="history" later="Reads the folder again; off while the folder is not at its path" />
          ) : (
            <Btn
              label="Refresh"
              sm
              icon="history"
              does="Reads the folder again: files, task lists, hosting and git (POST /api/links with its path)"
              f="F626"
              disabled={busy}
              onClick={() => void act(() => source.refresh(v.path), 'Read again.')}
            />
          )}
          <Btn
            label="Unlink"
            sm
            cls="plain"
            does="Removes the link record; the folder on disk is never touched"
            f="F635"
            disabled={busy}
            onClick={() => doUnlink(v.id)}
          />
        </header>

        <nav className="sp-stagebar" aria-label="Workflow stages">
          <ol className="sp-stl" data-feature="F627">
            {STAGES_META.map(([num, id, name], idx) => {
              const t = tones[idx] ?? 'ring';
              return (
                <li key={id} style={{ display: 'contents' }}>
                  <button
                    type="button"
                    className="sp-stage"
                    data-stage={id}
                    aria-current={!gone && id === open.id ? 'page' : undefined}
                    disabled={gone}
                    title={gone ? 'Off while the folder is not at its path' : undefined}
                    data-does={'Switches the main workspace to ' + name + ' in place, no reload'}
                    data-feature="F627"
                    onClick={() => go({ stage: id })}
                    onKeyDown={(e) => onStageKeyDown(e, idx)}
                  >
                    <span className="nm">
                      <i>{num}</i>
                      {name}
                    </span>
                    <span className="ss">
                      <span className={'dot ' + t} />
                      {stageShortStatus(v, id, gone)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
          <Btn
            label="Readiness"
            icon="flag"
            does="Toggles the stage readiness inspector beside the work area"
            f="F101"
            onClick={() => setReadinessOpen((x) => !x)}
          />
        </nav>

        <div className="sp-body">
          <aside className="lp-rail" aria-label="Linked project navigation">
            {organising ? (
              <div className="lp-rsec">
                <div className="lp-rhead">
                  <b>Organiser rules</b>
                  <span>read-only first</span>
                </div>
                <div className="lp-rbox">
                  <p>
                    Proposes a deep-module move plan per <code>/mattpo-mode</code>. Applies only after your explicit approval; push always asks separately.
                  </p>
                </div>
              </div>
            ) : (
            <div className="lp-rsec">
              <div className="lp-rhead">
                <b>About {open.name}</b>
                <span>your words</span>
              </div>
              <div className="lp-rbox" data-feature="F630">
                {gone ? (
                  <p>Stage notes return once the folder is relinked.</p>
                ) : writing !== null ? (
                  <>
                    <textarea
                      className="ap-live-idea"
                      aria-label={'About ' + open.name}
                      rows={4}
                      value={writing}
                      autoFocus
                      onChange={(e) => setWriting(e.target.value)}
                    />
                    <div className="lp-racts">
                      <Btn label="Cancel" sm cls="plain" does="Closes the text box; nothing changes" f="F630" onClick={() => setWriting(null)} />
                      <Btn
                        label="Save"
                        sm
                        cls="ink"
                        does="Keeps these words with the link (PATCH /api/links/{id})"
                        f="F630"
                        disabled={busy}
                        onClick={() => void act(() => source.writeSummary(v, open.id, writing.trim())).then(() => setWriting(null))}
                      />
                    </div>
                  </>
                ) : (
                  <>
                    <p>{open.summary || 'Nothing written yet. Say what ' + open.name + ' holds in this folder; the files stay as they are.'}</p>
                    <div className="lp-racts">
                      <Btn
                        label={open.summary ? 'Edit the summary' : 'Write a summary'}
                        sm
                        does="Opens a text box for the stage summary (PATCH /api/links/{id}); only the record changes, never the folder"
                        f="F630"
                        onClick={() => setWriting(open.summary)}
                      />
                    </div>
                  </>
                )}
              </div>
            </div>
            )}

            <div className="lp-rsec">
              <div className="lp-rhead">
                <b>Recent</b>
                <span>newest first</span>
              </div>
              {(rail?.recent ?? []).map((r) => (
                <button
                  key={(r.link ? 'link:' : '') + r.id}
                  type="button"
                  className="int-rp"
                  aria-current={r.link && r.id === v.id ? 'page' : undefined}
                  data-link-recent={r.link ? r.id : undefined}
                  data-does={'Opens ' + r.name}
                  data-feature={r.link ? 'F626' : 'F121'}
                  onClick={() => openRail(r.id, r.link)}
                >
                  <i className={'dot ' + r.tone} />
                  <span>{r.name}</span>
                </button>
              ))}
            </div>

            <div className="lp-rfoot">
              <button
                type="button"
                className="int-nav"
                data-does="Opens All projects"
                data-feature="F121"
                onClick={() => navigate(SPEKIN_ALL_PROJECTS)}
              >
                <Icon name="list" size={15} />
                All projects
              </button>
            </div>
          </aside>

          <section className="sp-main" aria-label={v.name}>
            <div className="sp-tabs" role="tablist" aria-label="Stage views" data-feature="F104">
              <button
                type="button"
                role="tab"
                className="sp-tab"
                aria-selected={activeTab === 'overview' && !filePath}
                disabled={gone}
                data-does={'Shows the structured ' + primaryTab.label + ' view for this stage'}
                data-feature="F104"
                onClick={() => go({ tab: 'overview' })}
              >
                <Icon name={primaryTab.icon} size={14} />
                {primaryTab.label}
              </button>
              <button
                type="button"
                role="tab"
                className="sp-tab"
                aria-selected={activeTab === 'files' && !filePath}
                disabled={gone}
                data-does="Shows grouped, searchable files in this stage"
                data-feature="F628"
                onClick={() => showFiles('')}
              >
                <Icon name="layers" size={14} />
                Files
                <span className="lp-tab-n">{stageFiles.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                className="sp-tab"
                aria-selected={organising}
                disabled={gone}
                data-does="Opens the AI codebase organiser for this linked folder"
                data-feature="F671"
                onClick={() => go({ tab: 'organise' })}
              >
                <Icon name="spark" size={14} />
                Organise
              </button>
              {filePath ? (
                <button
                  type="button"
                  role="tab"
                  className="sp-tab"
                  aria-selected="true"
                  data-does={'Viewing ' + filePath + ' read-only'}
                  data-feature="F631"
                  onClick={() => undefined}
                >
                  <Icon name="doc" size={14} />
                  {filePath}
                </button>
              ) : null}
              <span className="sp-fill" />
              {organising && orgStatus ? (
                <OPill tone={orgStatus.pill[0]} label={orgStatus.pill[1]} />
              ) : (
                <Pill tone={gone ? 'bad' : ready === 8 ? 'ok' : 'mute'} label={gone ? 'Folder not found' : ready + ' of 8 ready'} />
              )}
            </div>

            <div className="sp-work">
              {organising ? (
                <OrganiseView
                  linkId={v.id}
                  name={v.name}
                  path={v.path}
                  source={organise}
                  inspector={readinessOpen}
                  onOpenFiles={() => showFiles('')}
                  onPush={openPush}
                  onReadiness={() => go({ tab: 'overview' })}
                  onStatus={setOrgStatus}
                  onChanged={() => void read()}
                />
              ) : (
              <div className="lp-work">
                {banner}
                {stageBody}
              </div>
              )}

              {readinessOpen && !organising ? (
                <aside className="sp-insp" aria-label="Inspector" data-feature="F108">
                  <div className="sp-ih">
                    <div className="a">
                      <b>{open.name} readiness</b>
                      <Pill tone={gone ? 'bad' : ready === 8 ? 'ok' : 'mute'} label={gone ? 'Missing' : ready + ' of 8 ready'} />
                      <span className="sp-fill" />
                    </div>
                    <div className="s">{gone ? 'Folder not found on disk' : readyLine(v)}</div>
                  </div>
                  <div className="sp-itabs" role="tablist">
                    {(['Overview', 'Files'] as const).map((t) => (
                      <button
                        key={t}
                        type="button"
                        role="tab"
                        aria-selected={inspTab === t}
                        data-does={'Shows ' + t.toLowerCase() + ' for ' + open.name}
                        data-feature="F108"
                        onClick={() => setInspTab(t)}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                  <div className="sp-ib">
                    {inspTab === 'Overview' ? (
                      <div className="lp-insp-list">
                        <div className="lp-insp-stat">
                          <span>Stage files</span>
                          <b>{stageFiles.length}</b>
                        </div>
                        <div className="lp-insp-stat">
                          <span>Task progress</span>
                          <b>{gone ? '–' : totalTasks ? doneTasks + ' / ' + totalTasks + ' done' : 'None'}</b>
                        </div>
                        <div className="lp-insp-stat">
                          <span>Branch</span>
                          <b>{gone ? '–' : (v.git?.branch ?? 'No git')}</b>
                        </div>
                        <div className="lp-insp-stat">
                          <span>Uncommitted</span>
                          <b>{gone ? '–' : v.git ? plural(v.git.dirty, 'file') : '–'}</b>
                        </div>
                      </div>
                    ) : stageFiles.length ? (
                      <ul role="list" className="lp-flist">
                        {stageFiles.slice(0, 15).map((f) => (
                          <li key={f}>
                            <button
                              type="button"
                              className={'lp-file' + (f === filePath ? ' on' : '')}
                              data-does={'Opens ' + f + ' read-only, from the folder itself'}
                              data-feature="F628"
                              onClick={() => go({ file: f })}
                            >
                              <Icon name="doc" size={13} />
                              <span>{f}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="lp-empty">No files in {open.name}.</p>
                    )}
                  </div>
                </aside>
              ) : null}
            </div>
          </section>

          {pushDialog}
          {relinkDialog}
        </div>
      </div>
    </div>
  );
}
