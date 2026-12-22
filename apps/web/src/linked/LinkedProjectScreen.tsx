import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { SignOutButton } from '../auth/SignOutButton';
import type { OutgoingCommit } from '@spekin/contracts';
import { linkedProjectSource, viewTones, type LinkedProjectSource, type LinkedProjectView } from '../data/linked-project';
import { SPEKIN_ALL_PROJECTS } from '../home-path';
import { NavMark } from '../shell/NavMark';
import { Icon, type IconName } from '../ui/Icon';
import { Pill } from '../ui/Pill';
import { openPalette } from '../workspace/Palette';
import { ScreenChip } from '../workspace/ScreenChip';

const STAGE_IDS: readonly string[] = ['planning', 'spec', 'design', 'frontend', 'backend', 'integration', 'testing', 'deploy'];
import { allStageFiles, BoardsPart, ModulesPart, PlansPart, SpecPart } from '../stage-layout/StageParts';
const LinkedCanvasBoard = lazy(() =>
  import('../stage-layout/LinkedCanvasBoard').then((m) => ({ default: m.LinkedCanvasBoard })),
);
import { encodeRelPath } from '../stage-layout/parse-board-html';
import { StageLayout, type StageLayoutContext } from '../stage-layout/StageLayout';
import { AboutStage, StageMain } from '../stage-layout/StageMain';
import { ChatPanel } from '../shell/ChatPanel';
import { FolderActions, SourceParts } from '../stage-layout/SourceParts';
import { STAGE_PART_TAB, STAGE_SCREEN, type StageSourceInfo } from '../stage-layout/stage-data';
import { StageBar } from '../shell/StageBar';
import { dataMode, isDemoProjectId, type SampleStage, type StageId } from '../data/source';
import { LocalAutodeployCard, type AutodeployClient } from '../stages/LocalAutodeployCard';

const SAMPLE_CHAT_LATER = 'Chat comes when linked folders can run agents';
const LINKED_CHAT_LATER = 'Folder not found — relink to resume stage chat & worktree runs';
const SAMPLE_LINKED_IDS = new Set(['meranti-site', 'old-site']);
import { classifyDesignFiles, cleanFiles, plural, STAGES_META, stageShortStatus } from './linked-helpers';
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

export function LinkedProjectScreen({ source: given, autodeploy }: { source?: LinkedProjectSource; autodeploy?: AutodeployClient }) {
  const source = useMemo(() => given ?? linkedProjectSource(), [given]);
  // S64 Codebase organiser: its own module and source; the shell only hosts the tab.
  const organise = useMemo(() => organiseSource(), []);
  const [orgStatus, setOrgStatus] = useState<OrganiseStatus | null>(null);
  const { link = '' } = useParams();
  const [search, setSearch] = useSearchParams();
  const navigate = useNavigate();
  const [view, setView] = useState<LinkedProjectView | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [push, setPush] = useState<OutgoingCommit[] | null>(null);
  const [pushNote, setPushNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  const [committing, setCommitting] = useState<string | null>(null);
  const [statusMenu, setStatusMenu] = useState(false);
  const [relinking, setRelinking] = useState<string | null>(null);
  const [readinessOpen, setReadinessOpen] = useState(true);
  const [filesFilter, setFilesFilter] = useState('');
  const [chatDraft, setChatDraft] = useState('');
  const [chatSending, setChatSending] = useState(false);
  const [chatTurns, setChatTurns] = useState<{ role: 'user' | 'ai'; text: string }[]>([]);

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
    setFilesFilter('');
    void read();
  }, [read, source]);

  const stage = search.get('stage') ?? view?.currentStage ?? 'planning';
  const tabParam = search.get('tab');
  const activeTab: 'overview' | 'files' | 'organise' = tabParam === 'files' ? 'files' : tabParam === 'organise' ? 'organise' : 'overview';
  const filePath = search.get('file');
  const boardPath = search.get('board');

  const go = useCallback(
    (next: { stage?: string; tab?: 'overview' | 'files' | 'organise'; file?: string | null; board?: string | null }) => {
      const p = new URLSearchParams(search);
      if (next.stage !== undefined) {
        p.set('stage', next.stage);
        p.delete('tab');
        p.delete('file');
        p.delete('board');
      }
      if (next.tab !== undefined) {
        if (next.tab === 'overview') p.delete('tab');
        else p.set('tab', next.tab);
        p.delete('file');
        p.delete('board');
      }
      if (next.file === null) p.delete('file');
      else if (next.file) {
        p.set('file', next.file);
        p.delete('board');
      }
      if (next.board === null) p.delete('board');
      else if (next.board) {
        p.set('board', next.board);
        p.delete('file');
        p.delete('tab');
      }
      setSearch(p);
    },
    [search, setSearch],
  );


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
      else if (boardPath) go({ board: null });
      else if (filePath) go({ file: null });
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [push, relinking, statusMenu, boardPath, filePath, go]);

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
  const allFiles = gone ? [] : allStageFiles(v);
  const [siteTone, siteWord] = SITE[v.site.status] ?? ['mute', v.site.status];
  const headPill = (v.stages.find((s) => s.id === v.currentStage)?.name ?? v.currentStage) + (v.site.status === 'up' ? ' · live' : '');
  const organising = activeTab === 'organise' && !filePath && !gone;
  const openPush = () => {
    setPushNote(null);
    void source.outgoing(v.id).then(setPush, (e) => setNote({ tone: 'bad', text: said(e) }));
  };
  const gitSummary = v.git
    ? v.git.branch + ' · ' + v.git.dirty + ' uncommitted' + (v.git.ahead ? ' · ' + v.git.ahead + ' ahead' : '')
    : 'No git';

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
          'No site address set'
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
  } else if (open.id === 'planning') {
    stageBody = <PlansPart view={v} files={stageFiles} source={source} onOpenFile={(f) => go({ file: f })} onShowFiles={showFiles} />;
  } else if (open.id === 'spec') {
    stageBody = <SpecPart view={v} files={stageFiles} source={source} onOpenFile={(f) => go({ file: f })} onShowFiles={() => showFiles('')} />;
  } else if (open.id === 'design') {
    stageBody = <BoardsPart files={stageFiles} allFiles={allFiles} onOpenFile={(f) => go({ file: f })} onOpenBoard={(f) => go({ board: f })} />;
  } else if (open.id === 'deploy') {
    // F734 deploy cards: the folder's live site, releases and safe push, inside the shared stage layout.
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
        <div className="lp-dep" data-feature="F734">
          {deploySummary}
          {dataMode() === 'api' || autodeploy ? (
            <LocalAutodeployCard
              linkId={v.id}
              projectName={v.name}
              folderPresent={!gone}
              {...(autodeploy ? { client: autodeploy } : {})}
              onDeployed={() => void read()}
            />
          ) : null}
          {deployReleases}
        </div>
      </>
    );
  } else {
    stageBody = <ModulesPart view={v} stageId={open.id} stageName={open.name} files={stageFiles} onOpenFile={(f) => go({ file: f })} onShowFiles={showFiles} />;
  }

  // Item 91: the linked folder is a thin adapter of the shared stage layout (S65-S72).
  const stageId = (STAGE_IDS.includes(open.id) ? open.id : 'planning') as StageId;
  const screenNo = organising ? 'S64' : STAGE_SCREEN[stageId];
  const sourceInfo: StageSourceInfo = {
    kind: 'linked',
    path: v.path,
    branch: gone ? 'Folder not found' : organising && orgStatus ? orgStatus.git : gitSummary,
    busy,
    ...(gone ? {} : { onRefresh: () => void act(() => source.refresh(v.path), 'Read again.') }),
    onUnlink: () => doUnlink(v.id),
  };
  const linkRawUrl = (p: string) => '/api/links/' + encodeURIComponent(v.id) + '/raw/' + encodeRelPath(p);
  const detectedBoards = gone ? [] : classifyDesignFiles(allFiles).boards;
  const context: StageLayoutContext = {
    kind: 'linked',
    source: sourceInfo,
    stage: stageId,
    stageName: open.name,
    view: gone ? null : v,
    reader: source,
    openFiles: (folder = '') => showFiles(folder),
    openFile: (f) => go({ file: f }),
    openBoard: (f) => go({ board: f }),
    rawUrl: linkRawUrl,
  };
  const top = (
    <header className="sp-top">
      <NavMark feature="F103" />
      <div className="ap-grp" data-feature="F626">
        <button type="button" className="sp-proj" data-does="Opens the quick project switcher (Cmd/Ctrl+K), most recent first" data-feature="F103" onClick={openPalette}>
          <b>{v.name}</b>
          <span>/</span>
          <span>linked</span>
          <kbd className="sp-kbd">⌘K</kbd>
        </button>
        <ScreenChip n={screenNo} />
        <SourceParts source={sourceInfo} onCopied={() => setNote({ tone: 'ok', text: 'Path copied.' })} />
        {gone ? <Pill tone="bad" label="Folder not found" /> : null}
      </div>
      <span className="sp-fill" />
      <FolderActions source={sourceInfo} />
      <SignOutButton />
    </header>
  );
  const stageBar = (
    <StageBar
      stages={STAGES_META.map(([num, id, name], idx) => ({
        id: id as StageId,
        n: num,
        name,
        st: (tones[idx] ?? 'ring') as SampleStage['st'],
        text: stageShortStatus(v, id, gone),
      }))}
      current={stageId}
      disabled={gone ? 'Off while the folder is not at its path' : undefined}
      onSwitch={(id) => go({ stage: id })}
      onReadiness={() => setReadinessOpen((x) => !x)}
    />
  );
  const organiseTab = (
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
  );

  return (
    <StageLayout screen={screenNo} context={context} top={top} stageBar={stageBar} rootAttrs={{ 'data-linked-project': 'ready' }}>
      {boardPath && !gone ? (
        <Suspense fallback={<div className="lp-card" data-feature="F726" />}>
        <LinkedCanvasBoard
          projectId={v.id}
          projectName={v.name}
          initialBoard={boardPath}
          allBoards={detectedBoards}
          reader={source}
          rawUrl={linkRawUrl}
          onCloseAll={() => go({ board: null })}
          onOpenFiles={() => showFiles('')}
          onOpenRawFile={(f: string) => go({ file: f })}
        />
        </Suspense>
      ) : (
        <>
          {(() => {
            const sampleParity = dataMode() !== 'api' && (SAMPLE_LINKED_IDS.has(v.id) || isDemoProjectId(v.id));
            return (
              <ChatPanel
                className={sampleParity || gone ? 'spk-chat-off' : undefined}
                title={open.name + ' chat'}
                sub={sampleParity ? 'this stage only' : 'isolated worktree'}
                placeholder={sampleParity ? SAMPLE_CHAT_LATER : gone ? LINKED_CHAT_LATER : 'Ask about ' + open.name + ' or propose a worktree diff…'}
                draft={sampleParity ? '' : chatDraft}
                model={
                  sampleParity
                    ? { source: 'Local', name: 'No agent for folders yet', est: '' }
                    : { source: 'Local', name: gone ? 'Folder missing' : 'Worktree Agent', est: '~1 cr' }
                }
                onResize={() => undefined}
                onDraftChange={sampleParity ? () => undefined : setChatDraft}
                onOpenModel={sampleParity ? () => undefined : () => navigate('/settings/worktree')}
                onSend={
                  sampleParity
                    ? () => undefined
                    : () => {
                        const text = chatDraft.trim();
                        if (!text || gone || chatSending) return;
                        setChatDraft('');
                        setChatSending(true);
                        setChatTurns((prev) => [...prev, { role: 'user', text }]);
                        void fetch('/api/chat/stage', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ project_id: v.id, project_name: v.name, project: v.name, stage: open.id, message: text, context: stageFiles.slice(0, 12), files: stageFiles.slice(0, 12) }),
                        })
                          .then(async (r) => {
                            const body = (await r.json().catch(() => null)) as { reply?: string; message?: string } | null;
                            const reply = body?.reply ?? body?.message ?? 'Ready to run in an isolated git worktree.';
                            setChatTurns((prev) => [...prev, { role: 'ai', text: reply }]);
                          })
                          .catch((e) => setChatTurns((prev) => [...prev, { role: 'ai', text: said(e) }]))
                          .finally(() => setChatSending(false));
                      }
                }
                sendDisabled={sampleParity || gone || chatSending || !chatDraft.trim()}
                composer={
                  sampleParity ? (
                    <div className="sp-comp" data-feature="F720">
                      <div className="ta ap-ta-wrap">
                        <textarea className="ap-ta-input" aria-label={open.name + ' chat'} placeholder={SAMPLE_CHAT_LATER} disabled rows={2} />
                      </div>
                    </div>
                  ) : undefined
                }
              >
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
                ) : gone ? (
                  <div className="spk-about" data-feature="F720">
                    <div className="lp-rhead">
                      <b>About {open.name}</b>
                      <span>your words</span>
                    </div>
                    <div className="lp-rbox">
                      <p>Stage notes return once the folder is relinked.</p>
                    </div>
                  </div>
                ) : (
                  <AboutStage
                    key={open.id}
                    name={open.name}
                    summary={open.summary}
                    empty={'Nothing written yet. Say what ' + open.name + ' holds in this folder; the files stay as they are.'}
                    busy={busy}
                    onSave={(text) => act(() => source.writeSummary(v, open.id, text))}
                  />
                )}
                {!sampleParity && !gone ? (
                  <div className="lp-rsec" data-feature="F764">
                    <div className="lp-rhead">
                      <b>Isolated worktree</b>
                      <span>dirty tree safe</span>
                    </div>
                    <div className="lp-rbox">
                      <Btn
                        label="Propose worktree diff"
                        sm
                        icon="spark"
                        does="Generates a reviewable git diff proposal inside an isolated worktree without touching uncommitted local edits"
                        f="F764"
                        disabled={busy || chatSending}
                        onClick={() => {
                          const title = chatDraft.trim() || `Update ${open.name} stage`;
                          void act(
                            () =>
                              fetch('/api/links/' + encodeURIComponent(v.id) + '/worktree/propose', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ title, prompt: title }),
                              }).then(async (r) => {
                                const body = (await r.json().catch(() => null)) as { id?: string; message?: string } | null;
                                if (!r.ok) throw new Error(body?.message ?? 'Worktree proposal failed');
                                return body;
                              }),
                            'Created isolated worktree diff proposal.',
                          );
                        }}
                      />
                      <Btn
                        label="Worktree console"
                        sm
                        cls="plain"
                        does="Opens the S82 Worktree proposals, real check gate and releases screen"
                        f="F764"
                        onClick={() => navigate('/settings/worktree')}
                      />
                    </div>
                  </div>
                ) : null}
                {chatTurns.map((turn, idx) => (
                  <div key={idx} className={turn.role === 'user' ? 'sp-usr' : 'sp-ai'} data-feature="F765">
                    {turn.role === 'ai' ? (
                      <div className="h">
                        <span className="av">S</span>Spekin
                      </div>
                    ) : null}
                    <p>{turn.text}</p>
                  </div>
                ))}
                {sampleParity ? (
                  <div className="sp-ai">
                    <div className="h">
                      <span className="av">S</span>Spekin
                    </div>
                    <p>{SAMPLE_CHAT_LATER}.</p>
                  </div>
                ) : gone ? (
                  <div className="sp-ai">
                    <div className="h">
                      <span className="av">S</span>Spekin
                    </div>
                    <p>{LINKED_CHAT_LATER}.</p>
                  </div>
                ) : null}
              </ChatPanel>
            );
          })()}
      <StageMain
        label={v.name}
        tabs={gone ? [] : [{ id: 'overview', ...STAGE_PART_TAB[stageId] }]}
        active={activeTab}
        onTab={(id) => (id === 'files' ? showFiles('') : go({ tab: 'overview' }))}
        file={gone ? null : filePath}
        folder={filesFilter}
        onCloseFile={() => go({ file: null })}
        extraTabs={organiseTab}
        right={
          organising && orgStatus ? (
            <OPill tone={orgStatus.pill[0]} label={orgStatus.pill[1]} />
          ) : (
            <Pill tone={gone ? 'bad' : ready === 8 ? 'ok' : 'mute'} label={gone ? 'Folder not found' : ready + ' of 8 ready'} />
          )
        }
        banner={banner}
        inspector={readinessOpen && !gone}
        pill={[ready === 8 ? 'ok' : 'mute', ready + ' of 8 ready']}
        checklist={<p className="lp-insp-line">{readyLine(v)}</p>}
        replaceWork={
          organising ? (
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
          ) : undefined
        }
      >
        {stageBody}
      </StageMain>
        </>
      )}
      {pushDialog}
      {relinkDialog}
    </StageLayout>
  );
}
